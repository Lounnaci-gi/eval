from fastapi import FastAPI, Depends, HTTPException, Cookie, Response, Request, status
from starlette.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from pydantic import BaseModel
import sqlite3
import contextlib
import hashlib
import secrets
from dbfread import DBF
import os
import itertools
import json
import math
import unicodedata
from datetime import date, datetime, timedelta, timezone
import pickle  # nosec B403 - Utilisé uniquement pour le cache interne contrôlé
import tempfile
import time
import threading
import anyio.to_thread
from urllib.parse import unquote_plus
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Callable

try:
    from .security import (
        build_safe_user_update_assignments,
        hash_password,
        needs_rehash,
        validate_password,
        validate_username,
        verify_password,
    )
    from .payer_classification import _classify_payment_history, _parse_payment_date
except ImportError:  # pragma: no cover - support when running the file directly
    from security import (
        build_safe_user_update_assignments,
        hash_password,
        needs_rehash,
        validate_password,
        validate_username,
        verify_password,
    )
    from payer_classification import _classify_payment_history, _parse_payment_date

_hash_password = hash_password
_verify_password = verify_password

from contextlib import asynccontextmanager

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifespan context manager: replaces deprecated on_event startup/shutdown."""
    thread_tokens = int(
        os.environ.get(
            "EPEOR_THREADPOOL_TOKENS",
            min(128, max(40, (os.cpu_count() or 4) * 8)),
        )
    )
    anyio.to_thread.current_default_thread_limiter().total_tokens = thread_tokens
    print(f"[INFO] Blocking route thread pool: {thread_tokens} tokens")
    _init_auth_db()
    yield
    print("[INFO] Server is stopping. Cache is preserved for fast restart.")

def _api_docs_urls() -> tuple[str | None, str | None, str | None]:
    production_values = {"prod", "production"}
    is_production = any(
        os.environ.get(name, "").strip().lower() in production_values
        for name in ("EPEOR_ENV", "APP_ENV", "ENVIRONMENT", "VERCEL_ENV", "NODE_ENV")
    )
    if is_production:
        return None, None, None
    return "/docs", "/redoc", "/openapi.json"


_docs_url, _redoc_url, _openapi_url = _api_docs_urls()
app = FastAPI(
    lifespan=lifespan,
    docs_url=_docs_url,
    redoc_url=_redoc_url,
    openapi_url=_openapi_url,
)

# Compression gzip for all JSON responses
app.add_middleware(GZipMiddleware, minimum_size=1000)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Cache-Control", "no-store")
        return response


app.add_middleware(SecurityHeadersMiddleware)


class SecuritySignalMiddleware(BaseHTTPMiddleware):
    """Record suspicious paths and common HTTP failure signals without IP addresses."""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
        except Exception:
            if path != "/api/visitors/track":
                await run_in_threadpool(
                    _record_http_failure, path, request.method, status_code
                )
            raise

        is_suspicious_path = _is_suspicious_request(path, request.url.query)
        is_failure_signal = status_code in {401, 403, 404, 405, 429}
        if path != "/api/visitors/track":
            if is_suspicious_path:
                await run_in_threadpool(
                    _record_scan_attempt, path, request.method, status_code
                )
            if is_failure_signal:
                await run_in_threadpool(
                    _record_http_failure, path, request.method, status_code
                )
        return response


app.add_middleware(SecuritySignalMiddleware)


def _cors_origins() -> list[str]:
    default = (
        "http://localhost:3000,http://127.0.0.1:3000,"
        "http://localhost:3001,http://127.0.0.1:3001"
    )
    raw = os.environ.get("CORS_ORIGINS", default)
    return [o.strip() for o in raw.split(",") if o.strip()]


def _cors_origin_regex() -> str | None:
    pattern = os.environ.get("CORS_ORIGIN_REGEX", "").strip()
    return pattern or None


app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_origin_regex=_cors_origin_regex(),
    # Keep this list aligned with the API routes exposed to browser clients.
    # In particular, the administration screen updates and deletes users.
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

def _normalize_data_dir(path: str) -> str:
    return os.path.normpath(str(path or "").strip())


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(BASE_DIR, "epeor_config.json")
CACHE_DIR = os.path.join(BASE_DIR, "cache")


def _read_config_file() -> dict:
    try:
        if os.path.isfile(CONFIG_PATH):
            with open(CONFIG_PATH, encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, dict) else {}
        else:
            default_cfg = {"data_dir": r"d:\epeor"}
            _save_config_file(default_cfg)
            return default_cfg
    except Exception as e:
        print(f"[WARNING] Impossible de lire ou initialiser {CONFIG_PATH}: {e}")
    return {}


def _save_config_file(data: dict) -> None:
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


def _is_valid_data_dir(path: str) -> bool:
    normalized = _normalize_data_dir(path)
    if not normalized or not os.path.isdir(normalized):
        return False
    try:
        for entry in os.listdir(normalized):
            if entry.lower() == "abonne.dbf":
                return True
    except Exception:
        pass
    return False


def _resolve_initial_data_dir() -> str:
    env = os.environ.get("EPEOR_DATA_DIR", "").strip()
    if env and _is_valid_data_dir(env):
        return _normalize_data_dir(env)
    saved = _read_config_file().get("data_dir", "")
    if saved and str(saved).strip():
        return _normalize_data_dir(saved)
    return ""


def _env_overrides_data_dir() -> bool:
    env = os.environ.get("EPEOR_DATA_DIR", "").strip()
    return bool(env and _is_valid_data_dir(env))


def _count_dbf_files(data_dir: str | None = None) -> int:
    root = data_dir or DATA_DIR
    if not os.path.isdir(root):
        return 0
    return len([f for f in os.listdir(root) if f.lower().endswith(".dbf")])


def _validate_data_dir(path: str) -> tuple[bool, str]:
    normalized = _normalize_data_dir(path)
    if not normalized:
        return False, "Veuillez indiquer un chemin de dossier."
    if not os.path.isdir(normalized):
        return False, f"Dossier introuvable : {normalized}"
    has_abonne = False
    try:
        for entry in os.listdir(normalized):
            if entry.lower() == "abonne.dbf":
                has_abonne = True
                break
    except OSError as e:
        return False, f"Impossible de lire le dossier : {e}"
    if not has_abonne:
        n = _count_dbf_files(normalized)
        return (
            False,
            f"Fichier ABONNE.DBF introuvable dans ce dossier ({n} fichier(s) DBF détecté(s)).",
        )
    return True, ""


DATA_DIR = _resolve_initial_data_dir()
if not os.path.isdir(DATA_DIR):
    print(f"[WARNING] EPEOR data directory not found: {DATA_DIR}")
    print("          Définissez le chemin dans Paramètres ou via EPEOR_DATA_DIR.")
if not os.path.exists(CACHE_DIR):
    os.makedirs(CACHE_DIR)

AUTH_DB_PATH = os.path.join(BASE_DIR, "users.db")
SESSION_LIFETIME_HOURS = int(os.environ.get("SESSION_LIFETIME_HOURS", "24"))
_AUTH_ENABLED = os.environ.get("EPEOR_AUTH_ENABLED", "1").strip() not in ("0", "false", "no")

# ──────────────────────────────────────────────────────────────────────────────
# AUTH DATABASE — SQLite (stdlib, pas de dépendance supplémentaire)
# ──────────────────────────────────────────────────────────────────────────────

@contextlib.contextmanager
def _get_auth_conn():
    conn = sqlite3.connect(AUTH_DB_PATH, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def _init_auth_db() -> None:
    """Crée les tables auth si elles n'existent pas, et un admin par défaut."""
    with _get_auth_conn() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                username     TEXT    NOT NULL UNIQUE,
                username_hash TEXT   NOT NULL DEFAULT '',
                display_name TEXT    NOT NULL DEFAULT '',
                salt         TEXT    NOT NULL,
                password     TEXT    NOT NULL,
                is_admin     INTEGER NOT NULL DEFAULT 0,
                created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token      TEXT NOT NULL PRIMARY KEY,
                user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
            CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
            CREATE TABLE IF NOT EXISTS visitor_daily_counts (
                visit_date TEXT PRIMARY KEY,
                total_visits INTEGER NOT NULL DEFAULT 0,
                human_visits INTEGER NOT NULL DEFAULT 0,
                bot_visits INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS visitor_scan_attempts (
                visit_date TEXT NOT NULL,
                path TEXT NOT NULL,
                method TEXT NOT NULL,
                response_status INTEGER NOT NULL DEFAULT 0,
                attempt_count INTEGER NOT NULL DEFAULT 0,
                last_seen TEXT NOT NULL,
                PRIMARY KEY (visit_date, path, method)
            );
            CREATE TABLE IF NOT EXISTS visitor_security_events (
                visit_date TEXT NOT NULL,
                path TEXT NOT NULL,
                method TEXT NOT NULL,
                response_status INTEGER NOT NULL DEFAULT 0,
                event_type TEXT NOT NULL,
                attempt_count INTEGER NOT NULL DEFAULT 0,
                last_seen TEXT NOT NULL,
                PRIMARY KEY (visit_date, path, method, response_status, event_type)
            );
            CREATE TABLE IF NOT EXISTS login_rate_limits (
                ip_key TEXT PRIMARY KEY,
                failure_count INTEGER NOT NULL,
                first_failure_at REAL NOT NULL,
                blocked_until REAL
            );
            CREATE TABLE IF NOT EXISTS legal_status (
                numab TEXT PRIMARY KEY,
                is_contentieux INTEGER NOT NULL DEFAULT 0,
                date_transmission TEXT
            );
            CREATE TABLE IF NOT EXISTS sent_notice_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                numab TEXT NOT NULL,
                date_edition TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sent_notice_history_numab_date
                ON sent_notice_history(numab, date_edition DESC, id DESC);
            CREATE TABLE IF NOT EXISTS dossiers_juridiques (
                numab TEXT PRIMARY KEY,
                statut_abonne TEXT NOT NULL DEFAULT 'Actif',
                etape_recouvrement TEXT NOT NULL DEFAULT 'Amiable',
                volet_recouvrement TEXT NOT NULL DEFAULT 'Actif',
                dette_verifiee INTEGER NOT NULL DEFAULT 0,
                priorite_recouvrement TEXT NOT NULL DEFAULT 'Normale',
                prochaine_action TEXT NOT NULL DEFAULT '',
                prochaine_action_date TEXT,
                derniere_action TEXT NOT NULL DEFAULT '',
                historique_actions TEXT,
                has_mise_en_demeure INTEGER DEFAULT 0,
                has_echeancier INTEGER DEFAULT 0,
                transmis_huissier INTEGER DEFAULT 0,
                transmis_cours INTEGER DEFAULT 0,
                execution_jugement INTEGER DEFAULT 0,
                reglement_conciliation INTEGER DEFAULT 0,
                jugement_definitif TEXT,
                appel INTEGER DEFAULT 0,
                dossier_en_delibere INTEGER DEFAULT 0,
                prononce_jugement INTEGER DEFAULT 0,
                dossier_en_delibere_appel INTEGER DEFAULT 0,
                rendu_arret INTEGER DEFAULT 0,
                notification_jugement INTEGER DEFAULT 0,
                notification_arret INTEGER DEFAULT 0,
                nom_notaire TEXT,
                coordonnees_notaire TEXT,
                liste_heritiers TEXT,
                date_declaration_creance TEXT,
                motif TEXT,
                echeancier_plan TEXT,
                heritiers TEXT,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(numab) REFERENCES legal_status(numab)
            );
        """)
        scan_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(visitor_scan_attempts)")
        }
        if "response_status" not in scan_columns:
            conn.execute(
                "ALTER TABLE visitor_scan_attempts "
                "ADD COLUMN response_status INTEGER NOT NULL DEFAULT 0"
            )
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN transmis_huissier INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN motif TEXT")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN execution_jugement INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN echeancier_plan TEXT")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN heritiers TEXT")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN reglement_conciliation INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN jugement_definitif TEXT")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN appel INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN dossier_en_delibere INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN prononce_jugement INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN dossier_en_delibere_appel INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN rendu_arret INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN notification_jugement INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE dossiers_juridiques ADD COLUMN notification_arret INTEGER DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        for column_sql in (
            "ALTER TABLE dossiers_juridiques ADD COLUMN volet_recouvrement TEXT NOT NULL DEFAULT 'Actif'",
            "ALTER TABLE dossiers_juridiques ADD COLUMN dette_verifiee INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE dossiers_juridiques ADD COLUMN priorite_recouvrement TEXT NOT NULL DEFAULT 'Normale'",
            "ALTER TABLE dossiers_juridiques ADD COLUMN prochaine_action TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE dossiers_juridiques ADD COLUMN prochaine_action_date TEXT",
            "ALTER TABLE dossiers_juridiques ADD COLUMN derniere_action TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE dossiers_juridiques ADD COLUMN historique_actions TEXT",
        ):
            try:
                conn.execute(column_sql)
            except sqlite3.OperationalError:
                pass
        try:
            conn.execute("ALTER TABLE users ADD COLUMN username_hash TEXT DEFAULT ''")
        except sqlite3.OperationalError:
            pass
        rows = conn.execute(
            "SELECT id, username FROM users WHERE username_hash IS NULL OR username_hash = ''"
        ).fetchall()
        for row in rows:
            conn.execute(
                "UPDATE users SET username_hash = ? WHERE id = ?",
                (_hash_username(row["username"]), row["id"]),
            )
        conn.commit()
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_hash ON users(username_hash)")
        # Migration: ajouter allowed_sectors à users si elle n'existe pas
        try:
            conn.execute("ALTER TABLE users ADD COLUMN allowed_sectors TEXT DEFAULT NULL")
            conn.commit()
        except sqlite3.OperationalError:
            pass  # La colonne existe déjà

        # Migration: liste vide = accès complet (NULL), pas « aucun secteur »
        conn.execute(
            "UPDATE users SET allowed_sectors = NULL WHERE allowed_sectors IN ('[]', '')"
        )

        # Effacer toutes les sessions au démarrage → reconnexion obligatoire
        deleted = conn.execute("DELETE FROM sessions").rowcount
        if deleted:
            print(f"[AUTH] {deleted} session(s) effacée(s) au démarrage — reconnexion requise.")
        # Créer un admin par défaut si la table est vide
        count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if count == 0:
            default_pass = secrets.token_urlsafe(12)
            _create_user_in_db(conn, "admin", "Administrateur", default_pass, is_admin=True)
            print("=" * 60)
            print("[AUTH] Aucun utilisateur trouvé — compte admin créé :")
            print("[AUTH] Définissez son mot de passe avec create_user.py avant la connexion.")
            print("=" * 60)


# ──────────────────────────────────────────────────────────────────────────────
# AUTH HELPERS — hachage PBKDF2, sessions
# ──────────────────────────────────────────────────────────────────────────────

def _hash_username(username: str) -> str:
    normalized = username.strip().lower()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _normalize_allowed_sectors(sectors: list[str] | None) -> list[str] | None:
    """Normalise les codes secteur. None ou liste vide = accès à tous les secteurs."""
    if sectors is None:
        return None
    cleaned = [str(s).strip().zfill(2) for s in sectors if str(s).strip()]
    return cleaned or None


def _allowed_sectors_to_db(sectors: list[str] | None) -> str | None:
    normalized = _normalize_allowed_sectors(sectors)
    return json.dumps(normalized) if normalized else None


def _create_user_in_db(
    conn: sqlite3.Connection,
    username: str,
    display_name: str,
    password: str,
    is_admin: bool = False,
    allowed_sectors: str | None = None,
) -> None:
    normalized = username.strip().lower()
    username_hash = _hash_username(normalized)
    salt, hashed = _hash_password(password)
    conn.execute(
        "INSERT INTO users (username, username_hash, display_name, salt, password, is_admin, allowed_sectors) VALUES (?,?,?,?,?,?,?)",
        (normalized, username_hash, display_name.strip(), salt, hashed, int(is_admin), allowed_sectors),
    )


def _create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(hours=SESSION_LIFETIME_HOURS)).isoformat()
    with _get_auth_conn() as conn:
        conn.execute(
            "INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)",
            (token, user_id, expires_at),
        )
    return token


def _get_user_by_session(token: str | None) -> dict | None:
    if not token:
        return None
    now = datetime.now(timezone.utc).isoformat()
    with _get_auth_conn() as conn:
        row = conn.execute(
            """SELECT u.id, u.username, u.display_name, u.is_admin, u.allowed_sectors
               FROM sessions s JOIN users u ON s.user_id = u.id
               WHERE s.token = ? AND s.expires_at > ?""",
            (token, now),
        ).fetchone()
    if not row:
        return None
    d = dict(row)
    if d.get("allowed_sectors") is not None:
        try:
            d["allowed_sectors"] = json.loads(d["allowed_sectors"])
        except Exception:
            d["allowed_sectors"] = None
    return d


def _delete_session(token: str) -> None:
    with _get_auth_conn() as conn:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))


def _purge_expired_sessions() -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _get_auth_conn() as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))


_SESSION_PURGE_INTERVAL_SECONDS = 300
_last_session_purge_at = 0.0
_session_purge_lock = threading.Lock()


def _purge_expired_sessions_if_due() -> None:
    """Purge at most once every five minutes instead of on every login."""
    global _last_session_purge_at
    now = time.monotonic()
    if now - _last_session_purge_at < _SESSION_PURGE_INTERVAL_SECONDS:
        return
    if not _session_purge_lock.acquire(blocking=False):
        return
    try:
        now = time.monotonic()
        if now - _last_session_purge_at >= _SESSION_PURGE_INTERVAL_SECONDS:
            _purge_expired_sessions()
            _last_session_purge_at = now
    finally:
        _session_purge_lock.release()


# ──────────────────────────────────────────────────────────────────────────────
# RATE-LIMITER PERSISTANT (anti brute-force login)
# ──────────────────────────────────────────────────────────────────────────────

_MAX_FAILED_ATTEMPTS = 3     # tentatives max avant blocage
_BLOCK_DURATION = 600.0     # blocage de 10 minutes

_audit_log: list[dict[str, object]] = []
_audit_lock = threading.Lock()


def _log_audit(action: str, user_id: int | None, details: dict[str, object] | None = None) -> None:
    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "action": action,
        "user_id": user_id,
        "details": details or {},
    }
    with _audit_lock:
        _audit_log.append(entry)
        if len(_audit_log) > 100:
            _audit_log.pop(0)


def _get_audit_log() -> list[dict[str, object]]:
    with _audit_lock:
        return list(_audit_log)


def _login_ip_key(ip: str) -> str:
    return hashlib.sha256(ip.encode("utf-8")).hexdigest()


def _begin_login_rate_limit_transaction(
    conn: sqlite3.Connection, now: float
) -> None:
    conn.execute("BEGIN IMMEDIATE")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS login_rate_limits (
            ip_key TEXT PRIMARY KEY,
            failure_count INTEGER NOT NULL,
            first_failure_at REAL NOT NULL,
            blocked_until REAL
        )
        """
    )
    conn.execute(
        """
        DELETE FROM login_rate_limits
        WHERE (blocked_until IS NOT NULL AND blocked_until <= ?)
           OR (blocked_until IS NULL AND first_failure_at <= ?)
        """,
        (now, now - _BLOCK_DURATION),
    )


def _get_login_status(ip: str) -> dict[str, int | bool]:
    now = time.time()
    ip_key = _login_ip_key(ip)
    with _get_auth_conn() as conn:
        try:
            row = conn.execute(
                "SELECT failure_count, first_failure_at, blocked_until "
                "FROM login_rate_limits WHERE ip_key = ?",
                (ip_key,),
            ).fetchone()
        except sqlite3.OperationalError as exc:
            if "no such table" in str(exc).lower():
                return {"blocked": False, "remaining_attempts": _MAX_FAILED_ATTEMPTS}
            raise
        if row is None:
            return {"blocked": False, "remaining_attempts": _MAX_FAILED_ATTEMPTS}

        blocked_until = row["blocked_until"]
        if blocked_until is not None and now < blocked_until:
            return {
                "blocked": True,
                "retry_after": int(blocked_until - now),
            }
        if (
            blocked_until is not None
            or now - row["first_failure_at"] >= _BLOCK_DURATION
        ):
            return {"blocked": False, "remaining_attempts": _MAX_FAILED_ATTEMPTS}
        return {
            "blocked": False,
            "remaining_attempts": max(
                0, _MAX_FAILED_ATTEMPTS - row["failure_count"]
            ),
        }


def _record_failed_login(ip: str) -> dict[str, int | bool]:
    now = time.time()
    ip_key = _login_ip_key(ip)
    with _get_auth_conn() as conn:
        _begin_login_rate_limit_transaction(conn, now)
        row = conn.execute(
            "SELECT failure_count, first_failure_at, blocked_until "
            "FROM login_rate_limits WHERE ip_key = ?",
            (ip_key,),
        ).fetchone()
        if row is not None:
            blocked_until = row["blocked_until"]
            if blocked_until is not None and now < blocked_until:
                return {
                    "blocked": True,
                    "retry_after": int(blocked_until - now),
                }
            if (
                blocked_until is not None
                or now - row["first_failure_at"] >= _BLOCK_DURATION
            ):
                conn.execute("DELETE FROM login_rate_limits WHERE ip_key = ?", (ip_key,))
                row = None

        failure_count = (row["failure_count"] if row is not None else 0) + 1
        first_failure_at = row["first_failure_at"] if row is not None else now
        if failure_count >= _MAX_FAILED_ATTEMPTS:
            blocked_until = now + _BLOCK_DURATION
            conn.execute(
                """
                INSERT INTO login_rate_limits
                    (ip_key, failure_count, first_failure_at, blocked_until)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(ip_key) DO UPDATE SET
                    failure_count = excluded.failure_count,
                    first_failure_at = excluded.first_failure_at,
                    blocked_until = excluded.blocked_until
                """,
                (ip_key, failure_count, first_failure_at, blocked_until),
            )
            return {"blocked": True, "retry_after": int(_BLOCK_DURATION)}

        conn.execute(
            """
            INSERT INTO login_rate_limits
                (ip_key, failure_count, first_failure_at, blocked_until)
            VALUES (?, ?, ?, NULL)
            ON CONFLICT(ip_key) DO UPDATE SET
                failure_count = excluded.failure_count,
                first_failure_at = excluded.first_failure_at,
                blocked_until = NULL
            """,
            (ip_key, failure_count, first_failure_at),
        )
        return {
            "blocked": False,
            "remaining_attempts": max(0, _MAX_FAILED_ATTEMPTS - failure_count),
        }


def _clear_login_attempts(ip: str) -> None:
    ip_key = _login_ip_key(ip)
    with _get_auth_conn() as conn:
        try:
            row = conn.execute(
                "SELECT 1 FROM login_rate_limits WHERE ip_key = ?", (ip_key,)
            ).fetchone()
        except sqlite3.OperationalError as exc:
            if "no such table" in str(exc).lower():
                return
            raise
        if row is not None:
            conn.execute("DELETE FROM login_rate_limits WHERE ip_key = ?", (ip_key,))


def _require_auth_enabled() -> None:
    if not _AUTH_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentification désactivée ; accès refusé.",
        )


# ──────────────────────────────────────────────────────────────────────────────
# DÉPENDANCE FastAPI — protection des routes
# ──────────────────────────────────────────────────────────────────────────────

def get_current_user(
    epeor_session: str | None = Cookie(default=None),
) -> dict:
    """Dépendance FastAPI : retourne l'utilisateur courant ou lève 401."""
    _require_auth_enabled()
    user = _get_user_by_session(epeor_session)
    if user is None:
        raise HTTPException(status_code=401, detail="Non authentifié")
    _start_data_load_after_auth()
    return user


def _enforce_sector(user: dict, secteur: str | None) -> str | None:
    """Valide le paramètre secteur géographique (sans auto-sélection depuis allowed_sectors)."""
    if not _AUTH_ENABLED or user.get("is_admin"):
        return secteur

    allowed = _normalize_allowed_sectors(user.get("allowed_sectors"))
    if allowed is None:
        return secteur

    if secteur and str(secteur).strip():
        clean_sec = str(secteur).strip().zfill(2)
        if clean_sec not in allowed:
            raise HTTPException(status_code=403, detail="Vous n'êtes pas autorisé à accéder à ce secteur.")
        return clean_sec

    return None


def _get_user_abonne_sectors(user: dict) -> list[str] | None:
    """Secteurs autorisés pour filtrer ABONNE.SECTEUR (utilisateurs restreints)."""
    if not _AUTH_ENABLED or user.get("is_admin"):
        return None
    return _normalize_allowed_sectors(user.get("allowed_sectors"))


def _enforce_abonne(user: dict, abonne_rec: dict | None) -> None:
    """Enforce access to a specific subscriber based on allowed sectors."""
    if not _AUTH_ENABLED or user.get("is_admin"):
        return

    allowed = _normalize_allowed_sectors(user.get("allowed_sectors"))
    if allowed is None:
        return
    if not abonne_rec:
        raise HTTPException(
            status_code=403,
            detail="Vous n'êtes pas autorisé à accéder aux données de cet abonné.",
        )

    rec_secteur = str(abonne_rec.get('SECTEUR', '')).strip().zfill(2)
    if rec_secteur not in allowed:
        raise HTTPException(status_code=403, detail="Vous n'êtes pas autorisé à accéder aux données de cet abonné.")


_load_retry_count = 0

_MAX_LOAD_RETRIES = 3

# Bump this when the set of kept columns changes, to force cache rebuild.
_CACHE_VERSION = "v3"
_CACHE_CHUNK_SIZE = 10000

# Columns actually used in code for FACTURES and AVOIR (excludes GUICHET,
# CAISSIER, SAISI_PAR, RELEVEUR, NORME_CONS, TAUX_EVOL, TIMBPOS, MODECALCUL,
# CODE, PENALITE, ECHEANCE, DIAMETRE, CAISSE, CENTRE, TOURNEE, UNITE).
_FACTURE_KEEP_COLUMNS: frozenset[str] = frozenset({
    'NUMAB', 'DATFACT', 'MONTTC', 'PAIEMENT', 'PERIODE',
    'ANCIENX', 'NOUVELX', 'QTE', 'TIMBRE', 'MODALITE', 'NUMREC',
    'TYPE', 'TYPABON', 'ETATCPT', 'DATREG', 'DATERELEVE', 'DATSAISIE', 'CHEQUE',
    'QE11', 'PE11', 'QE12', 'PE12', 'QE13', 'PE13', 'QE14', 'PE14', 'QEUN', 'PEUN',
    'PA11', 'PA12', 'PA13', 'PA14', 'PAUN',
    'RFA', 'TVRFA', 'RFASS', 'TVEAU', 'TVASS', 'ASS', 'RQE', 'REE', 'RDG',
})

# Per-table optional column whitelist (None = keep all)
_TABLE_COLUMN_FILTER: dict[str, frozenset[str] | None] = {
    'FACTURES.DBF': _FACTURE_KEEP_COLUMNS,
    'AVOIR.DBF':    _FACTURE_KEEP_COLUMNS,
}

# Libellés affichés à l'utilisateur (jamais les noms de fichiers sources)
_DATASET_LABELS = {
    "ABONNE.DBF": "référentiel abonnés",
    "FACTURES.DBF": "historique de facturation",
    "AVOIR.DBF": "avoirs et régularisations",
    "ABONMENT.DBF": "contrats et compteurs",
    "TABCODE.DBF": "codes et libellés",
    "COMMUNE.DBF": "communes",
    "QUARTIER.DBF": "quartiers",
    "RUE.DBF": "voies",
    "CLASSE.DBF": "classes tarifaires",
    "UNITE.DBF": "unités",
    "CAISSE.DBF": "caisses",
    "ABINSTIT.DBF": "liens institutionnels",
    "INSTIT.DBF": "organismes payeurs",
}


def _dataset_label(filename: str) -> str:
    return _DATASET_LABELS.get(str(filename or "").upper(), "jeu de données")


def _set_loading_status(message: str) -> None:
    global db_loading_status
    db_loading_status = message


_data_load_diagnostics: dict[str, dict[str, object]] = {}
_data_load_diagnostics_lock = threading.Lock()


def _record_data_load_result(
    filename: str,
    status: str,
    record_count: int = 0,
    source: str | None = None,
    error: str | None = None,
) -> None:
    entry: dict[str, object] = {
        "file": str(filename).upper(),
        "status": status,
        "record_count": record_count,
    }
    if source:
        entry["source"] = source
    if error:
        entry["error"] = error
    with _data_load_diagnostics_lock:
        _data_load_diagnostics[str(filename).upper()] = entry


def _data_load_diagnostics_payload() -> dict[str, object]:
    with _data_load_diagnostics_lock:
        entries = [dict(value) for _, value in sorted(_data_load_diagnostics.items())]
    issues = [entry for entry in entries if entry["status"] in {"missing", "error"}]
    loaded_tables = sum(entry["status"] == "loaded" for entry in entries)
    total_tables = max(len(_DATASET_LABELS), 1)
    table_progress = min(85, round((loaded_tables / total_tables) * 85))
    status_text = str(db_loading_status or "").lower()
    if is_db_ready:
        step_index = 5
        progress = 100
    elif "statistique" in status_text or "calcul" in status_text:
        step_index = 4
        progress = max(table_progress, 97)
    elif "recherche" in status_text:
        step_index = 3
        progress = max(table_progress, 94)
    elif "indexation de l'historique" in status_text:
        step_index = 2
        progress = max(table_progress, 90)
    elif "construction des index" in status_text:
        step_index = 1
        progress = max(table_progress, 87)
    else:
        step_index = 0
        progress = table_progress
    return {
        "status": "partial" if issues else "complete",
        "loaded_tables": loaded_tables,
        "total_tables": total_tables,
        "progress": progress,
        "step_index": step_index,
        "issue_count": len(issues),
        "issues": issues,
        "tables": entries,
    }


def resolve_dbf_path(filename: str) -> str:
    """Résout un fichier DBF (insensible à la casse sous Windows)."""
    direct = os.path.join(DATA_DIR, filename)
    if os.path.isfile(direct):
        return direct
    if os.path.isdir(DATA_DIR):
        target = filename.lower()
        for entry in os.listdir(DATA_DIR):
            if entry.lower() == target:
                return os.path.join(DATA_DIR, entry)
    return direct


def diagnose_data_dir() -> str:
    """Message de diagnostic utilisateur (sans noms de tables)."""
    if not os.path.isdir(DATA_DIR):
        return f"Le dossier de données configuré est introuvable ({DATA_DIR})."
    abonne_path = resolve_dbf_path("ABONNE.DBF")
    if not os.path.isfile(abonne_path):
        data_files = len([f for f in os.listdir(DATA_DIR) if f.lower().endswith(".dbf")])
        return (
            f"Le référentiel abonnés est absent dans {DATA_DIR} "
            f"({data_files} fichier(s) de données détecté(s)). Vérifiez EPEOR_DATA_DIR."
        )
    size = os.path.getsize(abonne_path)
    if size < 100:
        return f"Le référentiel abonnés est vide ou illisible ({size} octets)."
    return f"Référentiel abonnés détecté ({size:,} octets)."

# -------------------------------------------------------------
# CACHE AND IN-MEMORY DATABASE STRUCTURES
# -------------------------------------------------------------
def load_dbf(filename, load_all=False):
    """Dynamic disk loader (keeps compatibility and allows reading tiny PROV*.DBF files)"""
    path = os.path.join(DATA_DIR, filename)
    if not os.path.exists(path):
        return None
    try:
        table = DBF(path, load=load_all, encoding='cp1256', char_decode_errors='ignore')
        return table
    except Exception as e:
        print(f"Error opening {filename}: {e}")
        return None


def _tournee_value(value) -> str:
    value = str(value or "").strip()
    return "" if value in ("", "00000000") else value


def _is_tournee_date(value) -> bool:
    value = _tournee_value(value)
    if len(value) != 8 or not value.isdigit():
        return False
    try:
        datetime.strptime(value, "%Y%m%d")
        return True
    except ValueError:
        return False


TOURNEE_MINIMUM_DELAY_DAYS = {1: 5, 2: 2, 3: 1, 4: 3, 5: 1}
_TOURNEE_CENTRE_NAMES = {
    "01": "MEDEA AGENCE TAHTOUH",
    "02": "BERROUAGHIA",
}


def _tournee_date_as_of(value, today: str) -> str:
    value = _tournee_value(value)
    return value if _is_tournee_date(value) and value <= today else ""


def _classify_tournee_status(record: dict, today: str) -> int | None:
    datereleve = _tournee_date_as_of(record.get("DATERELEVE"), today)
    dateprevue = _tournee_date_as_of(record.get("DATEPREVUE"), today)
    deb_saisie = _tournee_date_as_of(record.get("DEB_SAISIE"), today)
    editctl = _tournee_date_as_of(record.get("EDITCTL"), today)
    editfac = _tournee_date_as_of(record.get("EDITFAC"), today)

    if not datereleve and dateprevue and dateprevue < today:
        return 1
    if datereleve and not deb_saisie:
        return 2
    if deb_saisie and not editctl:
        return 3
    if editctl and not editfac:
        return 4
    return None


def _tournee_identity(record: dict) -> tuple[str, str, str]:
    return (
        _tournee_value(record.get("UNITE")),
        _tournee_value(record.get("CENTRE")).zfill(2),
        _tournee_value(record.get("TOURNEE")),
    )


def _format_tournee_bilan(tournees: list[dict]) -> str:
    categories = {
        1: ("1️⃣", "DATE PREVUE DEPASSEE"),
        2: ("2️⃣", "RELEVE EN ATTENTE DE SAISIE"),
        3: ("3️⃣", "RELEVE EN ATTENTE DE CONTROLE"),
        4: ("4️⃣", "EN ATTENTE D'EDITION"),
        5: ("5️⃣", "EN ATTENTE DE PAIEMENT"),
    }
    by_centre: dict[str, dict[int, list[dict]]] = {}
    for tour in tournees:
        centre = _tournee_value(tour.get("CENTRE")).zfill(2)
        by_centre.setdefault(centre, {}).setdefault(tour["code"], []).append(tour)

    def tournee_sort_key(tour: dict) -> tuple[bool, int | str]:
        value = _tournee_value(tour.get("TOURNEE"))
        return (not value.isdigit(), int(value) if value.isdigit() else value)

    blocks = []
    for centre in sorted(by_centre):
        lines = [
            f"Centre {centre} : {_TOURNEE_CENTRE_NAMES.get(centre, f'CENTRE {centre}')}"
        ]
        for code in sorted(categories):
            entries = by_centre[centre].get(code, [])
            if not entries:
                continue
            emoji, label = categories[code]
            lines.append(f"  {emoji} {code}. {label} !")
            formatted = [
                f"{tour['TOURNEE']}({tour['RELEVEUR']})/{tour['jours_retard']}J"
                for tour in sorted(entries, key=tournee_sort_key)
            ]
            lines.append(f"     🚶 Tournees : {', '.join(formatted)} ({len(entries)})")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def _analyze_tournee_records(
    records: list[dict],
    today: str | None = None,
    allowed_centers: list[str] | None = None,
    selected_datfact: str | list[str] | None = None,
    minimum_delay_days: dict[int, int] | None = None,
    abonne_records: list[dict] | None = None,
    facture_records: list[dict] | None = None,
    invoice_records_by_numab: dict[str, list[dict]] | None = None,
) -> dict:
    today = today or date.today().strftime("%Y%m%d")
    if not _is_tournee_date(today):
        raise ValueError("La date du bilan doit être au format AAAAMMJJ.")
    delay_thresholds = dict(TOURNEE_MINIMUM_DELAY_DAYS)
    if minimum_delay_days:
        delay_thresholds.update(minimum_delay_days)
    if any(
        code not in range(1, 6) or not isinstance(days, int) or days < 0
        for code, days in delay_thresholds.items()
    ):
        raise ValueError("Les seuils de retard doivent être des nombres positifs par catégorie.")

    available_datfacts = sorted(
        {
            _tournee_value(record.get("DATFACT"))
            for record in records
            if _is_tournee_date(record.get("DATFACT"))
        },
        reverse=True,
    )
    requested_datfacts = (
        {period.strip() for period in selected_datfact.split(",") if period.strip()}
        if isinstance(selected_datfact, str)
        else set(selected_datfact or [])
    )
    selected_datfacts = sorted(
        requested_datfacts.intersection(available_datfacts), reverse=True
    )
    if not requested_datfacts:
        selected_datfacts = available_datfacts[:1]
    active_datfact = selected_datfacts[0] if selected_datfacts else ""
    active_records = [
        record
        for record in records
        if _tournee_value(record.get("DATFACT")) in selected_datfacts
    ]
    allowed = (
        {str(center).strip().zfill(2) for center in allowed_centers}
        if allowed_centers is not None
        else None
    )
    if allowed is not None:
        active_records = [
            record
            for record in active_records
            if _tournee_value(record.get("CENTRE")).zfill(2) in allowed
        ]

    active_tour_identities = {_tournee_identity(record) for record in active_records}
    subscribers_by_tour: dict[tuple[str, str, str], set[str]] = {}
    tours_by_subscriber: dict[str, set[tuple[str, str, str]]] = {}
    if abonne_records is not None:
        for abonne in abonne_records:
            identity = (
                _tournee_value(abonne.get("UNITE")),
                _tournee_value(abonne.get("SECTEUR")).zfill(2),
                _tournee_value(abonne.get("TOURNEE")),
            )
            numab = _tournee_value(abonne.get("NUMAB")).upper()
            if identity in active_tour_identities and numab:
                subscribers_by_tour.setdefault(identity, set()).add(numab)
                tours_by_subscriber.setdefault(numab, set()).add(identity)

    relevant_numabs = {
        numab
        for subscribers in subscribers_by_tour.values()
        for numab in subscribers
    }
    paid_tour_periods: set[tuple[tuple[str, str, str], str]] = set()

    def record_paid_invoice(invoice: dict) -> None:
        numab = _tournee_value(invoice.get("NUMAB")).upper()
        datfact = _tournee_value(invoice.get("DATFACT"))
        if (
            numab not in relevant_numabs
            or datfact not in selected_datfacts
            or _tournee_value(invoice.get("PAIEMENT")).upper() != "C"
        ):
            return
        paid_tour_periods.update(
            (identity, datfact) for identity in tours_by_subscriber.get(numab, ())
        )

    if relevant_numabs and invoice_records_by_numab is not None:
        for numab in relevant_numabs:
            for invoice in invoice_records_by_numab.get(numab, []):
                record_paid_invoice(invoice)
    elif relevant_numabs and facture_records is not None:
        for invoice in facture_records:
            if _tournee_value(invoice.get("NUMAB")).upper() in relevant_numabs:
                record_paid_invoice(invoice)

    tours = []
    counts = {code: 0 for code in range(1, 6)}
    for record in active_records:
        dateprevue = _tournee_date_as_of(record.get("DATEPREVUE"), today)
        if not dateprevue:
            continue
        code = _classify_tournee_status(record, today)
        if code is None and _tournee_date_as_of(record.get("EDITFAC"), today):
            identity = _tournee_identity(record)
            datfact = _tournee_value(record.get("DATFACT"))
            if subscribers_by_tour.get(identity) and (
                identity,
                datfact,
            ) not in paid_tour_periods and (
                facture_records is not None or invoice_records_by_numab is not None
            ):
                code = 5
        if code is None:
            continue
        start_date = {
            1: dateprevue,
            2: _tournee_date_as_of(record.get("DATERELEVE"), today),
            3: _tournee_date_as_of(record.get("DEB_SAISIE"), today),
            4: _tournee_date_as_of(record.get("EDITCTL"), today),
            5: _tournee_date_as_of(record.get("EDITFAC"), today),
        }[code]
        jours_retard = (datetime.strptime(today, "%Y%m%d") - datetime.strptime(start_date, "%Y%m%d")).days
        if jours_retard < delay_thresholds[code]:
            continue
        counts[code] += 1
        tours.append({
            "UNITE": _tournee_value(record.get("UNITE")),
            "CENTRE": _tournee_value(record.get("CENTRE")),
            "TOURNEE": _tournee_value(record.get("TOURNEE")),
            "RELEVEUR": _tournee_value(record.get("RELEVEUR")),
            "DATFACT": _tournee_value(record.get("DATFACT")),
            "DATEPREVUE": _tournee_value(record.get("DATEPREVUE")),
            "DATERELEVE": _tournee_value(record.get("DATERELEVE")),
            "DEB_SAISIE": _tournee_value(record.get("DEB_SAISIE")),
            "EDITCTL": _tournee_value(record.get("EDITCTL")),
            "EDITFAC": _tournee_value(record.get("EDITFAC")),
            "jours_retard": jours_retard,
            "code": code,
        })

    tours.sort(key=lambda tour: (tour["UNITE"], tour["CENTRE"], tour["TOURNEE"]))
    return {
        "date_systeme": today,
        "active_datfact": active_datfact,
        "selected_datfacts": selected_datfacts,
        "available_datfacts": available_datfacts,
        "total_tournees": len(records),
        "tournees_periode_active": len(active_records),
        "counts": counts,
        "tournees": tours,
        "bilan_tournees": _format_tournee_bilan(tours),
    }

is_db_ready = False
indexes_ready = False
db_loading_status = "Initialisation du serveur backend..."
cached_dashboard_stats = None
_data_load_lock = threading.Lock()
_data_load_start_lock = threading.Lock()
_data_load_started = False


def _start_data_load_after_auth() -> None:
    """Démarre le chargement métier une seule fois, après une authentification valide."""
    global _data_load_started
    with _data_load_start_lock:
        if _data_load_started or is_db_ready:
            return
        _data_load_started = True
        threading.Thread(target=load_all_data_to_memory, daemon=True).start()

# Global caches of all database files
MEM_ABONNES = []
MEM_FACTURES = []
MEM_AVOIRS = []
MEM_ABONMENTS = []
MEM_TABCODES = []
MEM_COMMUNES = []
MEM_QUARTIERS = []
MEM_RUES = []
MEM_CLASSES = []
MEM_UNITES = []
MEM_CAISSES = []
MEM_ABINSTIT = []
MEM_INSTIT = []

# Mappings built for O(1) high-speed lookups
abonnes_by_numab = {}       # NUMAB -> record dict
rues_by_codrue = {}         # CODRUE -> record dict
tabcodes_by_code = {}       # CODE_AFFEC -> record dict
abonments_by_numab = {}     # NUMAB -> record dict
abonnes_by_quartier: dict[str, list[dict]] = {}
abonnes_by_typabon: dict[str, list[dict]] = {}
abonnes_by_commune: dict[str, list[dict]] = {}
factures_by_numab = {}      # NUMAB -> list of record dicts
avoirs_by_numab = {}        # NUMAB -> list of record dicts
unites_by_code = {}         # UNITE -> record dict
caisses_by_code = {}        # CODCAIS -> record dict
communes_by_code = {}       # CODCOM -> record dict
quartier_to_commune = {}    # QUART -> CODCOM
quartier_names = {}         # QUART -> LIBQUART
classe_map = {}             # (CLASSE, S_CLASSE) -> DESIGN
instit_by_codinstit = {}    # CODINSTIT (upper) -> INSTIT record
instit_by_unite_cod = {}    # (UNITE, CODINSTIT upper) -> INSTIT record

# Caches invalidated on each data reload
_secteur_stats_cache: dict = {}
_subscribers_evolution_cache: dict = {}
_invoice_state_history_cache: dict[str, dict[tuple[int, int], str]] = {}
_commune_codcoms_cache: dict[str | None, set[str] | None] = {}
_creances_abonnes_cache: dict[tuple, dict] = {}
_abonment_dates_by_numab: dict[str, str] = {}
_abonment_state_by_numab: dict[str, str] = {}
search_index_list: list = []
_search_response_cache: dict[tuple, list[dict]] = {}
_search_response_cache_locks: dict[tuple, threading.Lock] = {}
_search_response_cache_guard = threading.Lock()
_SEARCH_RESPONSE_CACHE_MAX_ENTRIES = 32
_SEARCH_RESPONSE_CACHE_MAX_RESULTS = 1000


def _normalize_search_text(value: object) -> str:
    decomposed = unicodedata.normalize("NFD", str(value or "")).casefold()
    return "".join(char for char in decomposed if not unicodedata.combining(char)).strip()


def _search_item_matches_term(item: dict, term: str) -> bool:
    searchable_fields = (
        "numab_lower",
        "raisoc_lower",
        "nom_lower",
        "numser_lower",
        "tournee_lower",
        "etatcpt_lower",
        "etat_label_lower",
    )
    if any(term in item[field] for field in searchable_fields):
        return True

    tokens = term.split()
    return (
        all(token in item["payment_references_lower"] for token in tokens)
        or all(token in item["adresse_lower"] for token in tokens)
    )


def _build_search_index_entry(record: dict) -> dict:
    numab = str(record.get('NUMAB', '') or '').strip()
    raisoc = str(record.get('RAISOC', '') or '').strip()
    nom = str(record.get('NOM', '') or '').strip()
    secteur = str(record.get('SECTEUR', '') or '').strip().zfill(2)
    codrue = str(record.get('CODRUE', '') or '').strip()
    street_record = rues_by_codrue.get(codrue) or rues_by_codrue.get(codrue.lstrip('0'))
    street = str(street_record.get('NOUVNOM', '') or '').strip() if street_record else ''
    address = ' '.join(filter(None, (
        street,
        str(record.get('BLOC', '') or '').strip(),
        str(record.get('NDOM', '') or '').strip(),
    )))
    abonment_info = abonments_by_numab.get(numab.upper(), {})
    invoices = factures_by_numab.get(numab.upper(), [])
    payment_references = ' '.join(
        str(invoice.get('CHEQUE', '') or '').strip()
        for invoice in invoices
    )
    etatcpt = str(abonment_info.get('ETATCPT') or '').strip()
    etat_record = tabcodes_by_code.get('E' + etatcpt, {})
    etat_label = str(etat_record.get('LIBELLE', '') or '').strip()
    if etatcpt == '41':
        etat_label = f'{etat_label} NON BRANCHÉ'

    return {
        'record': record,
        'numab_lower': _normalize_search_text(numab),
        'nom_lower': _normalize_search_text(nom),
        'raisoc_lower': _normalize_search_text(raisoc),
        'numser_lower': _normalize_search_text(abonment_info.get('NUMSER', '')),
        'tournee_lower': _normalize_search_text(record.get('TOURNEE', '')),
        'etatcpt_lower': _normalize_search_text(etatcpt),
        'etat_label_lower': _normalize_search_text(etat_label),
        'adresse_lower': _normalize_search_text(address),
        'bloc_lower': _normalize_search_text(record.get('BLOC', '')),
        'ndom_lower': _normalize_search_text(record.get('NDOM', '')),
        'payment_references_lower': _normalize_search_text(payment_references),
        'secteur': secteur,
    }


def _build_search_results(
    search_terms: tuple[str, ...],
    allowed_sectors: tuple[str, ...] | None,
    secteur_filter: str | None,
    etatcpt_filter: str,
    field_terms: tuple[tuple[str, str], ...] = (),
) -> list[dict]:
    search_source = search_index_list
    if not search_source and MEM_ABONNES:
        search_source = [_build_search_index_entry(record) for record in MEM_ABONNES]

    results = []
    for item in search_source:
        rec_secteur = item['secteur']
        if allowed_sectors is not None and rec_secteur not in allowed_sectors:
            continue
        if secteur_filter and rec_secteur != secteur_filter:
            continue
        if etatcpt_filter and item['etatcpt_lower'] != etatcpt_filter:
            continue
        if any(
            not (
                item[field].startswith(term)
                if field == 'numab_lower'
                else term in item[field]
            )
            for field, term in field_terms
        ):
            continue
        if not all(_search_item_matches_term(item, term) for term in search_terms):
            continue

        record = item['record']
        numab = str(record.get('NUMAB', '')).strip()
        raisoc = str(record.get('RAISOC', '')).strip()
        nom = str(record.get('NOM', '')).strip()
        result = dict(record)
        result['NOM'] = raisoc or nom

        codrue = str(record.get('CODRUE', '')).strip()
        street_rec = rues_by_codrue.get(codrue)
        street = street_rec.get('NOUVNOM', '') if street_rec else f"Code: {codrue}"
        result['ADRESSE'] = street
        result['BLOC'] = str(record.get('BLOC', '')).strip()
        result['NDOM'] = str(record.get('NDOM', '')).strip()
        result['TOURNEE'] = str(record.get('TOURNEE', '')).strip()
        result['NUMORDRE'] = str(record.get('NUMORDRE', '')).strip()

        abonment_info = abonments_by_numab.get(numab.upper(), {})
        result['NUMSER'] = abonment_info.get('NUMSER', '---')
        etatcpt = abonment_info.get('ETATCPT', '')
        result['ETATCPT'] = etatcpt
        etat_record = tabcodes_by_code.get('E' + etatcpt) if etatcpt else None
        result['ETAT_LABEL'] = (
            etat_record.get('LIBELLE', '')
            if etat_record
            else (etatcpt if etatcpt else '---')
        )

        sub_invoices = factures_by_numab.get(numab.upper(), [])
        latest_invoice = _latest_invoice_record(sub_invoices)
        raw_nouvelx = latest_invoice.get('NOUVELX') if latest_invoice else 0
        try:
            result['NOUVELX'] = float(raw_nouvelx) if raw_nouvelx is not None else 0
        except (TypeError, ValueError):
            result['NOUVELX'] = 0

        t_code = str(record.get('TYPABON', '')).strip()
        type_record = tabcodes_by_code.get('T' + t_code)
        result['TYPE_LABEL'] = (
            type_record.get('LIBELLE', '')
            if type_record
            else (f"Autre ({t_code})" if t_code else 'Inconnu')
        )
        results.append(result)
    return results


def _cached_search_results(
    cache_key: tuple,
    search_terms: tuple[str, ...],
    allowed_sectors: tuple[str, ...] | None,
    secteur_filter: str | None,
    etatcpt_filter: str,
    field_terms: tuple[tuple[str, str], ...] = (),
) -> list[dict]:
    with _search_response_cache_guard:
        cached = _search_response_cache.get(cache_key)
        if cached is not None:
            return cached
        compute_lock = _search_response_cache_locks.setdefault(
            cache_key, threading.Lock()
        )

    try:
        with compute_lock:
            with _search_response_cache_guard:
                cached = _search_response_cache.get(cache_key)
                if cached is not None:
                    return cached

            results = _build_search_results(
                search_terms,
                allowed_sectors,
                secteur_filter,
                etatcpt_filter,
                field_terms,
            )
            if len(results) <= _SEARCH_RESPONSE_CACHE_MAX_RESULTS:
                with _search_response_cache_guard:
                    _search_response_cache[cache_key] = results
                    while len(_search_response_cache) > _SEARCH_RESPONSE_CACHE_MAX_ENTRIES:
                        oldest_key = next(iter(_search_response_cache))
                        _search_response_cache.pop(oldest_key, None)
            return results
    finally:
        with _search_response_cache_guard:
            if _search_response_cache_locks.get(cache_key) is compute_lock:
                _search_response_cache_locks.pop(cache_key, None)


def _clear_search_response_cache() -> None:
    with _search_response_cache_guard:
        _search_response_cache.clear()
        _search_response_cache_locks.clear()


def _invalidate_runtime_caches() -> None:
    global _secteur_stats_cache, _subscribers_evolution_cache, _invoice_state_history_cache
    global _commune_codcoms_cache, _creances_abonnes_cache, _abonment_dates_by_numab, _abonment_state_by_numab
    global search_index_list, abonnes_by_quartier, abonnes_by_typabon, abonnes_by_commune
    _secteur_stats_cache = {}
    _subscribers_evolution_cache = {}
    _invoice_state_history_cache = {}
    _commune_codcoms_cache = {}
    _creances_abonnes_cache = {}
    _abonment_dates_by_numab = {}
    _abonment_state_by_numab = {}
    search_index_list = []
    abonnes_by_quartier = {}
    abonnes_by_typabon = {}
    abonnes_by_commune = {}
    _clear_search_response_cache()


def _build_abonment_lookup_maps() -> None:
    global _abonment_dates_by_numab, _abonment_state_by_numab
    dates: dict[str, str] = {}
    states: dict[str, str] = {}
    for numab, record in abonments_by_numab.items():
        install_date = str(record.get('DATEINST') or '').strip()
        dates[numab] = install_date if install_date and len(install_date) == 8 and install_date.isdigit() else ''
        states[numab] = str(record.get('ETATCPT') or '').strip()
    _abonment_dates_by_numab = dates
    _abonment_state_by_numab = states


def _current_period_bounds() -> tuple[int, int]:
    now = datetime.now()
    return now.year, now.month


def _write_pickle_cache(path: str, data: list[dict]) -> None:
    temporary_path = None
    stage = "création du fichier temporaire"
    try:
        with tempfile.NamedTemporaryFile(
            mode='wb',
            dir=os.path.dirname(path),
            prefix='.cache-',
            suffix='.tmp',
            delete=False,
        ) as cache_file:
            temporary_path = cache_file.name
            pickle.dump(
                (_CACHE_VERSION, "chunked", len(data)),
                cache_file,
                protocol=pickle.HIGHEST_PROTOCOL,
            )
            for start in range(0, len(data), _CACHE_CHUNK_SIZE):
                stage = f"sérialisation des enregistrements à partir de {start}"
                pickle.dump(
                    data[start:start + _CACHE_CHUNK_SIZE],
                    cache_file,
                    protocol=pickle.HIGHEST_PROTOCOL,
                )
        stage = "remplacement atomique du cache"
        os.replace(temporary_path, path)
    except OSError as error:
        raise OSError(f"{error!r} pendant {stage}") from error
    finally:
        if temporary_path and os.path.exists(temporary_path):
            os.unlink(temporary_path)


def _read_pickle_cache(cache_file):
    raw = pickle.load(cache_file)  # nosec B301 - Cache interne contrôlé
    if (
        isinstance(raw, tuple)
        and len(raw) == 3
        and raw[0] == _CACHE_VERSION
        and raw[1] == "chunked"
    ):
        record_count = raw[2]
        if not isinstance(record_count, int) or record_count < 0:
            raise ValueError("En-tête de cache invalide")
        data = []
        while len(data) < record_count:
            chunk = pickle.load(cache_file)  # nosec B301 - Cache interne contrôlé
            if not isinstance(chunk, list) or not chunk:
                raise ValueError("Fragment de cache invalide")
            data.extend(chunk)
            if len(data) > record_count:
                raise ValueError("Nombre d'enregistrements incohérent dans le cache")
        return (_CACHE_VERSION, data)
    return raw


def load_table_cached(filename, encoding='cp1256'):
    """Checks cache validation and loads DBF or Pickle binary for maximum speed.

    For large tables (FACTURES, AVOIR), only columns listed in
    _TABLE_COLUMN_FILTER are kept both in-memory and in the cache file,
    reducing the pickle size by ~30 % and cutting load time by ~50 %.
    A cache-version tag (first element of the stored list) forces automatic
    rebuild whenever _CACHE_VERSION or the column set changes.
    """
    global db_loading_status
    dbf_path = resolve_dbf_path(filename)
    if not os.path.isfile(dbf_path):
        print(f"[WARNING] {filename} does not exist at {dbf_path}")
        _record_data_load_result(filename, "missing", error="Fichier DBF introuvable")
        return []

    fname_upper = str(filename).upper()
    keep_cols = _TABLE_COLUMN_FILTER.get(fname_upper)  # None = keep all
    pkl_path = os.path.join(CACHE_DIR, filename.lower().replace('.dbf', '.pkl'))

    # Check if cache is valid (pkl exists and is newer than the actual DBF file)
    if os.path.exists(pkl_path):
        dbf_mtime = os.path.getmtime(dbf_path)
        pkl_mtime = os.path.getmtime(pkl_path)
        if pkl_mtime >= dbf_mtime:
            try:
                _set_loading_status(f"Chargement ({_dataset_label(filename)}) depuis le cache…")
                t0 = time.time()
                import gc
                gc.disable()
                try:
                    with open(pkl_path, 'rb') as f:
                        raw = _read_pickle_cache(f)
                finally:
                    gc.enable()
                # raw may be a plain list[dict] (old format) or
                # (_CACHE_VERSION, list[dict]) (new versioned format).
                if isinstance(raw, tuple) and len(raw) == 2 and raw[0] == _CACHE_VERSION:
                    data = raw[1]
                    if len(data) > 0:
                        print(f"[CACHE] Loaded {filename} in {time.time()-t0:.2f}s ({len(data)} records)")
                        _record_data_load_result(filename, "loaded", len(data), "cache")
                        return data
                    print(f"[CACHE] Cache vide pour {filename}, reconstruction...")
                elif isinstance(raw, list) and len(raw) > 0:
                    # Old format without version tag — rebuild to benefit from
                    # column filtering and versioned header.
                    print(f"[CACHE] Cache ancien format pour {filename}, reconstruction filtrée...")
                else:
                    print(f"[CACHE] Cache vide ou invalide pour {filename}, reconstruction...")
            except Exception as e:
                print(f"Error reading cache for {filename}: {e}. Rebuilding...")

    # Missing or invalid cache -> Load from DBF
    try:
        _set_loading_status(f"Import ({_dataset_label(filename)}) — préparation du cache…")
        t0 = time.time()
        print(f"[DISK] Parsing {filename} from DBF file (this runs once)...")
        dbf = DBF(dbf_path, load=False, encoding=encoding, char_decode_errors='ignore')
        if keep_cols:
            records = [{k: v for k, v in dict(r).items() if k in keep_cols} for r in dbf]
        else:
            records = [dict(r) for r in dbf]
        print(f"[SUCCESS] Loaded {len(records)} records from {filename} in {time.time()-t0:.2f}s")
        _record_data_load_result(filename, "loaded", len(records), "dbf")

        # Save versioned filtered list to pickle
        try:
            _write_pickle_cache(pkl_path, records)
            print(f"[CACHE] Saved binary cache for {filename}.")
        except Exception as ce:
            print(f"Error writing cache for {filename}: {ce!r}")

        return records
    except Exception as e:
        print(f"Error loading {filename} from DBF: {e}")
        _record_data_load_result(filename, "error", error=str(e))
        return []

def build_invoice_indexes():
    """Builds per-subscriber invoice indexes (slow; runs after dashboard is ready)."""
    global factures_by_numab, avoirs_by_numab, indexes_ready, db_loading_status

    _set_loading_status("Indexation de l'historique de facturation par abonné…")
    print("[INFO] Building invoice indexes...")
    t0 = time.time()

    factures_by_numab = {}
    for r in MEM_FACTURES:
        numab = str(r.get('NUMAB', '')).strip().upper()
        if numab:
            if numab not in factures_by_numab:
                factures_by_numab[numab] = []
            factures_by_numab[numab].append(r)

    avoirs_by_numab = {}
    for r in MEM_AVOIRS:
        numab = str(r.get('NUMAB', '')).strip().upper()
        if numab:
            if numab not in avoirs_by_numab:
                avoirs_by_numab[numab] = []
            avoirs_by_numab[numab].append(r)

    indexes_ready = True
    _set_loading_status("Indexation de l'historique de facturation terminée.")
    print(f"[SUCCESS] Invoice indexes ready in {time.time()-t0:.2f}s")


def _latest_invoice_record(records: list[dict]) -> dict | None:
    """Return the newest record without sorting the whole subscriber history."""
    if not records:
        return None
    return max(
        records,
        key=lambda record: str(record.get("DATFACT", "") or "").strip(),
    )


def _secteur_numabs_set(secteur: str | None):
    """NUMAB (upper) des abonnés du secteur/centre, ou None = toute l'unité."""
    if not secteur or not str(secteur).strip():
        return None
    secteur_zfill = str(secteur).strip().zfill(2)
    return {
        str(a.get('NUMAB', '')).strip().upper()
        for a in MEM_ABONNES
        if str(a.get('SECTEUR', '')).strip().zfill(2) == secteur_zfill
    }


def _centre_code_zfill(secteur: str | None) -> str | None:
    if not secteur or not str(secteur).strip():
        return None
    return str(secteur).strip().zfill(2)


def _commune_codcoms_for_centre(secteur: str | None) -> set[str] | None:
    """CODCOM des communes rattachées au centre (COMMUNE.SECTEUR = code centre, ou ayant un quartier rattaché au secteur)."""
    centre = _centre_code_zfill(secteur)
    cache_key = centre
    if cache_key in _commune_codcoms_cache:
        return _commune_codcoms_cache[cache_key]

    if centre is None:
        _commune_codcoms_cache[cache_key] = None
        return None
    
    allowed = set()
    # 1. Rattachement direct
    for codcom, r in communes_by_code.items():
        if str(r.get('SECTEUR', '')).strip().zfill(2) == centre:
            allowed.add(codcom)
            
    # 2. Rattachement via les quartiers
    for r in MEM_QUARTIERS:
        q_secteur = str(r.get('SECTEUR', '')).strip().zfill(2)
        if q_secteur == centre:
            q_commune = str(r.get('COMMUNE', '')).strip().zfill(2)
            if q_commune in communes_by_code:
                allowed.add(q_commune)

    _commune_codcoms_cache[cache_key] = allowed
    return allowed


def _commune_map_for_centre(secteur: str | None) -> dict[str, str]:
    """CODCOM -> libellé commune pour un centre, ou toutes les communes si secteur absent."""
    centre = _centre_code_zfill(secteur)
    if centre is None:
        return {
            codcom: str(r.get('LIBCOM', '')).strip()
            for codcom, r in communes_by_code.items()
        }
    allowed_codcoms = _commune_codcoms_for_centre(secteur) or set()
    return {
        codcom: str(r.get('LIBCOM', '')).strip()
        for codcom, r in communes_by_code.items()
        if codcom in allowed_codcoms
    }


def _commune_codcoms_for_user_sectors(user: dict) -> set[str] | None:
    if not _AUTH_ENABLED or user.get("is_admin"):
        return None
    allowed_secs = _normalize_allowed_sectors(user.get("allowed_sectors"))
    if allowed_secs is None:
        return None
    
    allowed_coms = set()
    for sec in allowed_secs:
        coms = _commune_codcoms_for_centre(sec)
        if coms:
            allowed_coms.update(coms)
    return allowed_coms

def _commune_map_for_user_sectors(user: dict) -> dict[str, str]:
    if not _AUTH_ENABLED or user.get("is_admin"):
        return {
            codcom: str(r.get('LIBCOM', '')).strip()
            for codcom, r in communes_by_code.items()
        }
    allowed_coms = _commune_codcoms_for_user_sectors(user)
    if allowed_coms is None:
        return {
            codcom: str(r.get('LIBCOM', '')).strip()
            for codcom, r in communes_by_code.items()
        }
    return {
        codcom: str(r.get('LIBCOM', '')).strip()
        for codcom, r in communes_by_code.items()
        if codcom in allowed_coms
    }

def _secteur_numabs_set_for_user(user: dict, secteur: str | None) -> set[str] | None:
    if secteur and str(secteur).strip():
        return _secteur_numabs_set(secteur)
    if not _AUTH_ENABLED or user.get("is_admin"):
        return None
    allowed_secs = _normalize_allowed_sectors(user.get("allowed_sectors"))
    if allowed_secs is None:
        return None
    return {
        str(a.get('NUMAB', '')).strip().upper()
        for a in MEM_ABONNES
        if str(a.get('SECTEUR', '')).strip().zfill(2) in allowed_secs
    }


def _abonne_codcom(numab: str) -> str:
    prefix = str(numab or '').strip()[:2]
    return quartier_to_commune.get(prefix, '02')


def _resolve_typabon_category(typabon: str) -> tuple[str, int, str, str]:
    if typabon == '15':
        ordre, categorie = 5, 'VENTE EN GROS'
    elif '10' <= typabon <= '19':
        ordre, categorie = 1, 'MENAGES'
    elif '20' <= typabon <= '29':
        ordre, categorie = 2, 'ADMINISTRATIONS'
    elif '30' <= typabon <= '39':
        ordre, categorie = 3, 'SERVICES'
    elif '40' <= typabon <= '49':
        ordre, categorie = 4, 'INDUSTRIE & TOURISME'
    else:
        ordre, categorie = 6, f'AUTRE EAU ({typabon})'
    return ('EAU', ordre, 'E', categorie)


def _is_cut_penalty_class(record: dict) -> bool:
    class_code = str(record.get('TYPE') or '').strip().upper()
    subclass_code = str(record.get('PERIODE') or '').strip().zfill(4)
    if class_code == '7' and subclass_code == '0005':
        return True
    if class_code == 'A' and subclass_code in {'0005', '0009'}:
        return True

    design = classe_map.get((class_code, subclass_code), '')
    if not design:
        design = classe_map.get((class_code, subclass_code.lstrip('0') or '0'), '')
    normalized_design = ''.join(
        character
        for character in unicodedata.normalize('NFKD', design).casefold()
        if not unicodedata.combining(character)
    )
    return 'coupure' in normalized_design or 'penalit' in normalized_design


def _is_cut_penalty_invoice(
    record: dict,
    start_date: str | None,
    end_date: str | None,
) -> bool:
    if not _is_cut_penalty_class(record):
        return False
    datfact = str(record.get('DATFACT') or '').strip()
    if start_date and (not datfact or datfact < start_date):
        return False
    if end_date and (not datfact or datfact > end_date):
        return False
    return True


def _is_cut_penalty_created_in_period(
    record: dict,
    start_date: str | None,
    end_date: str | None,
) -> bool:
    if not _is_cut_penalty_class(record):
        return False
    if _is_cut_penalty_invoice(record, start_date, end_date):
        return True
    date_created = str(record.get('DATSAISIE') or '').strip()
    if start_date and (not date_created or date_created < start_date):
        return False
    if end_date and (not date_created or date_created > end_date):
        return False
    return True


def _collect_paid_subscribers_with_cut_created(
    records: list[dict],
    numabs: set[str],
    start_date: str | None,
    end_date: str | None,
) -> dict[str, float]:
    if not start_date or not end_date:
        return {}

    start_day = _parse_payment_date(start_date)
    end_day = _parse_payment_date(end_date)
    if not start_day or not end_day:
        return {}

    subscribers_with_cut = {
        str(record.get('NUMAB') or '').strip().upper()
        for record in records
        if str(record.get('NUMAB') or '').strip().upper() in numabs
        and _is_cut_penalty_created_in_period(record, start_date, end_date)
    }
    paid_amount_by_numab: dict[str, float] = {}
    for record in records:
        numab = str(record.get('NUMAB') or '').strip().upper()
        if numab not in subscribers_with_cut:
            continue
        payment_date = _parse_payment_date(record.get('DATREG'))
        if (
            payment_date
            and start_day <= payment_date <= end_day
            and not _is_cut_penalty_class(record)
        ):
            paid_amount_by_numab[numab] = paid_amount_by_numab.get(numab, 0.0) + float(record.get('MONTTC') or 0)

    return {
        numab: round(amount, 2)
        for numab, amount in paid_amount_by_numab.items()
        if numab in subscribers_with_cut
    }


def _collect_paid_amounts_outside_period_after_cut_created(
    records: list[dict],
    numabs: set[str],
    start_date: str | None,
    end_date: str | None,
) -> dict[str, float]:
    if not start_date or not end_date:
        return {}

    start_day = _parse_payment_date(start_date)
    end_day = _parse_payment_date(end_date)
    if not start_day or not end_day:
        return {}

    subscribers_with_cut = {
        str(record.get('NUMAB') or '').strip().upper()
        for record in records
        if str(record.get('NUMAB') or '').strip().upper() in numabs
        and _is_cut_penalty_created_in_period(record, start_date, end_date)
    }
    paid_amount_by_numab: dict[str, float] = {}
    for record in records:
        numab = str(record.get('NUMAB') or '').strip().upper()
        if numab not in subscribers_with_cut:
            continue
        payment_date = _parse_payment_date(record.get('DATREG'))
        if (
            payment_date
            and payment_date > end_day
            and not _is_cut_penalty_class(record)
        ):
            paid_amount_by_numab[numab] = paid_amount_by_numab.get(numab, 0.0) + float(record.get('MONTTC') or 0)

    return {
        numab: round(amount, 2)
        for numab, amount in paid_amount_by_numab.items()
    }


def _collect_paid_dates_with_cut_created(
    records: list[dict],
    numabs: set[str],
    start_date: str | None,
    end_date: str | None,
) -> dict[str, str]:
    if not start_date or not end_date:
        return {}

    start_day = _parse_payment_date(start_date)
    end_day = _parse_payment_date(end_date)
    if not start_day or not end_day:
        return {}

    subscribers_with_cut = {
        str(record.get('NUMAB') or '').strip().upper()
        for record in records
        if str(record.get('NUMAB') or '').strip().upper() in numabs
        and _is_cut_penalty_created_in_period(record, start_date, end_date)
    }
    eligible_numabs = numabs & subscribers_with_cut
    latest_payment_by_numab = {}
    for record in records:
        numab = str(record.get('NUMAB') or '').strip().upper()
        if numab not in eligible_numabs:
            continue
        payment_date = _parse_payment_date(record.get('DATREG'))
        if (
            not payment_date
            or payment_date < start_day
            or _is_cut_penalty_created_in_period(record, start_date, end_date)
        ):
            continue
        if numab not in latest_payment_by_numab or payment_date > latest_payment_by_numab[numab]:
            latest_payment_by_numab[numab] = payment_date

    return {
        numab: payment_date.isoformat()
        for numab, payment_date in latest_payment_by_numab.items()
    }


def _collect_settled_previous_cuts(
    records: list[dict],
    abonnes: dict[str, dict],
    allowed_numabs: set[str] | None,
    current_period_numabs: set[str],
    start_date: str | None,
    end_date: str | None,
) -> list[dict]:
    if not start_date or not end_date:
        return []

    start_day = _parse_payment_date(start_date)
    end_day = _parse_payment_date(end_date)
    if not start_day or not end_day:
        return []

    records_by_numab: dict[str, list[dict]] = {}
    latest_previous_cut_by_numab: dict[str, tuple[date, date, dict]] = {}
    for record in records:
        numab = str(record.get('NUMAB') or '').strip().upper()
        if not numab or (allowed_numabs is not None and numab not in allowed_numabs):
            continue

        records_by_numab.setdefault(numab, []).append(record)
        if (
            numab in current_period_numabs
            or not _is_cut_penalty_class(record)
            or _is_cut_penalty_created_in_period(record, start_date, end_date)
        ):
            continue

        cut_date = _parse_payment_date(record.get('DATFACT')) or _parse_payment_date(record.get('DATSAISIE'))
        if not cut_date or cut_date >= start_day:
            continue

        cut_event_date = cut_date
        cut_payment_date = _parse_payment_date(record.get('DATREG'))
        if cut_payment_date and cut_payment_date < cut_event_date:
            cut_event_date = cut_payment_date
        cut_period_start = date(cut_date.year, cut_date.month, 1)
        if cut_event_date < cut_period_start:
            cut_period_start = cut_event_date

        previous_cut = latest_previous_cut_by_numab.get(numab)
        if previous_cut is None or cut_date > previous_cut[0]:
            latest_previous_cut_by_numab[numab] = (cut_date, cut_period_start, record)

    settlements = []
    for numab, (cut_date, cut_period_start, cut_record) in latest_previous_cut_by_numab.items():
        subscriber_records = records_by_numab[numab]
        if any(
            not _is_cut_penalty_class(record)
            and (payment_date := _parse_payment_date(record.get('DATREG'))) is not None
            and cut_period_start <= payment_date < start_day
            for record in subscriber_records
        ):
            continue

        paid_records = [
            (payment_date, record)
            for record in subscriber_records
            if not _is_cut_penalty_class(record)
            and (payment_date := _parse_payment_date(record.get('DATREG'))) is not None
            and start_day <= payment_date <= end_day
            and payment_date > cut_date
            and (
                (invoice_date := _parse_payment_date(record.get('DATFACT'))) is None
                or invoice_date <= end_day
            )
        ]
        if not paid_records:
            continue

        paid_penalty_records = [
            (payment_date, record)
            for record in subscriber_records
            if _is_cut_penalty_class(record)
            and (payment_date := _parse_payment_date(record.get('DATREG'))) is not None
            and start_day <= payment_date <= end_day
            and payment_date > cut_date
            and (
                (penalty_date := _parse_payment_date(record.get('DATFACT'))
                or _parse_payment_date(record.get('DATSAISIE'))) is not None
            )
            and penalty_date < start_day
        ]
        settled_records = paid_records + paid_penalty_records

        subscriber = abonnes.get(numab, {})
        typabon = str(cut_record.get('TYPABON') or subscriber.get('TYPABON') or '').strip()
        latest_payment_date = max(payment_date for payment_date, _ in settled_records)
        settlements.append({
            "numab": numab,
            "name": str(subscriber.get('RAISOC') or subscriber.get('NOM') or '').strip() or "Nom inconnu",
            "nom": str(subscriber.get('NOM') or '').strip(),
            "prenom": str(subscriber.get('PRENOM') or '').strip(),
            "raison_sociale": str(subscriber.get('RAISOC') or '').strip(),
            "address": resolve_rue_adresse(subscriber),
            "tournee": str(subscriber.get('TOURNEE') or '').strip(),
            "bloc": str(subscriber.get('BLOC') or '').strip(),
            "ndom": str(subscriber.get('NDOM') or '').strip(),
            "commune_id": _abonne_codcom(numab),
            "subscriber_type_code": typabon,
            "subscriber_type": _resolve_typabon_category(typabon)[3],
            "cut_date": str(cut_record.get('DATFACT') or '').strip()
            or str(cut_record.get('DATSAISIE') or '').strip(),
            "creance": 0.0,
            "paid_amount": round(sum(float(record.get('MONTTC') or 0) for _, record in settled_records), 2),
            "invoice_details": [
                {
                    **record,
                    "creance": 0.0,
                    "paid_amount_in_period": float(record.get('MONTTC') or 0),
                    "paid_amount_outside_period": 0.0,
                    "paid_amount": float(record.get('MONTTC') or 0),
                    "is_avoir": False,
                }
                for _, record in settled_records
            ],
            "paid_date": latest_payment_date.isoformat(),
            "settled_previous_cut": True,
        })

    return settlements


def _collect_type_7_subscribers(
    records: list[dict],
    abonnes: dict[str, dict],
    allowed_numabs: set[str] | None,
    start_date: str | None,
    end_date: str | None,
) -> dict[tuple[str, tuple[str, int, str, str]], dict[str, dict[str, object]]]:
    subscribers_by_group: dict[tuple[str, tuple[str, int, str, str]], dict[str, dict[str, object]]] = {}
    for record in records:
        if not _is_cut_penalty_invoice(record, start_date, end_date):
            continue

        numab = str(record.get('NUMAB') or '').strip().upper()
        if not numab or (allowed_numabs is not None and numab not in allowed_numabs):
            continue

        datfact = str(record.get('DATFACT') or '').strip()

        codcom = _abonne_codcom(numab)
        abonne = abonnes.get(numab, {})
        typabon = str(record.get('TYPABON') or abonne.get('TYPABON') or '').strip()
        category = _resolve_typabon_category(typabon)
        group = subscribers_by_group.setdefault((codcom, category), {})
        subscriber = group.setdefault(numab, {
            "numab": numab,
            "name": str(abonne.get('RAISOC') or abonne.get('NOM') or '').strip() or "Nom inconnu",
            "nom": str(abonne.get('NOM') or '').strip(),
            "prenom": str(abonne.get('PRENOM') or '').strip(),
            "raison_sociale": str(abonne.get('RAISOC') or '').strip(),
            "address": resolve_rue_adresse(abonne),
            "tournee": str(abonne.get('TOURNEE') or '').strip(),
            "bloc": str(abonne.get('BLOC') or '').strip(),
            "ndom": str(abonne.get('NDOM') or '').strip(),
            "invoices": [],
        })
        invoices = subscriber["invoices"]
        if isinstance(invoices, list):
            invoices.append({
                "datfact": datfact,
                "monttc": float(record.get('MONTTC') or 0),
                "type": str(record.get('TYPE') or '').strip(),
            })
    return subscribers_by_group


def _abonne_in_centre(numab: str, allowed_communes: set[str] | None) -> bool:
    if allowed_communes is None:
        return True
    return _abonne_codcom(numab) in allowed_communes


def _abonne_sector_allowed(numab: str, allowed_abonne_sectors: set[str] | None) -> bool:
    if allowed_abonne_sectors is None:
        return True
    rec = abonnes_by_numab.get(str(numab or "").strip())
    if rec is None:
        return False
    rec_sec = str(rec.get("SECTEUR", "")).strip().zfill(2)
    return rec_sec in allowed_abonne_sectors


def _build_unconnected_breakdowns(
    subscribers: list[dict],
    abonment_state_map: dict[str, str],
    commune_map: dict[str, str],
    type_labels: dict[str, str],
    allowed_abonne_sectors: set[str] | None = None,
) -> tuple[int, list[dict], list[dict]]:
    commune_counts: dict[str, int] = {codcom: 0 for codcom in commune_map}
    type_counts: dict[str, int] = {}

    for record in subscribers:
        numab = str(record.get("NUMAB", "")).strip()
        if allowed_abonne_sectors is not None:
            rec_sec = str(record.get("SECTEUR", "")).strip().zfill(2)
            if rec_sec not in allowed_abonne_sectors:
                continue

        codcom = _abonne_codcom(numab)
        if codcom not in commune_map:
            continue

        type_code = str(record.get("TYPABON", "")).strip()
        type_counts.setdefault(type_code, 0)
        if abonment_state_map.get(numab) == "41":
            commune_counts[codcom] += 1
            type_counts[type_code] += 1

    total = sum(commune_counts.values())
    communes = [
        {
            "id": codcom,
            "name": commune_map[codcom] or f"Commune {codcom}",
            "value": count,
            "percentage": round((count / total) * 100, 2) if total else 0,
        }
        for codcom, count in commune_counts.items()
    ]
    types = [
        {
            "code": type_code,
            "name": type_labels.get(
                type_code,
                f"Autre ({type_code})" if type_code else "Inconnu",
            ),
            "value": count,
            "percentage": round((count / total) * 100, 2) if total else 0,
        }
        for type_code, count in type_counts.items()
    ]
    communes.sort(key=lambda item: (-item["value"], item["name"]))
    types.sort(key=lambda item: (-item["value"], item["name"]))
    return total, communes, types


def compute_dashboard_stats(
    secteur: str | None = None,
    allowed_abonne_sectors: list[str] | None = None,
):
    """KPIs tableau de bord ; secteur optionnel = filtre par centre (COMMUNE.SECTEUR)."""
    allowed_communes = _commune_codcoms_for_centre(secteur) if is_db_ready else None
    abonne_sec_set = None
    if allowed_abonne_sectors is not None:
        abonne_sec_set = {
            str(s).strip().zfill(2) for s in allowed_abonne_sectors if str(s).strip()
        }
    mapping = {}
    for code_affec, r in tabcodes_by_code.items():
        if code_affec.startswith('T'):
            mapping[code_affec[1:]] = r.get('LIBELLE', '')

    stats = {
        "total_subscribers": 0,
        "resigned_subscribers": 0,
        "stopped_subscribers": 0,
        "forfait_subscribers": 0,
        "no_meter_subscribers": 0,
        "invoice_stopped_subscribers": 0,
        "total_debt": 0,
        "total_revenue": 0,
        "current_month_collections": 0,
        "recovery_rate": 0,
        "recent_invoices_count": 0,
        "subscriber_types": [],
        "unconnected_subscribers": 0,
        "unconnected_communes": [],
        "unconnected_types": [],
    }

    abonment_state_map = {}
    resigned = stopped = no_meter = forfait_subscribers = 0
    for record in MEM_ABONMENTS:
        numab = str(record.get('NUMAB', '')).strip()
        if not _abonne_in_centre(numab, allowed_communes):
            continue
        if not _abonne_sector_allowed(numab, abonne_sec_set):
            continue
        etat = str(record.get('ETATCPT', '')).strip()
        abonment_state_map[numab] = etat
        if etat == '40':
            resigned += 1
        elif etat == '20':
            stopped += 1
            # Keep stopped count from ABONMENT, but forfait (forfait_subscribers)
            # will be computed from FACTURES (latest invoice ETATCPT == '20')
        elif etat == '30':
            no_meter += 1

    stats["resigned_subscribers"] = resigned
    stats["stopped_subscribers"] = stopped
    # Compute forfait subscribers from latest invoice ETATCPT == '20'
    invoice_forfait_set: set[str] = set()
    for numab, invoices in factures_by_numab.items():
        if not _abonne_in_centre(numab, allowed_communes):
            continue
        if not _abonne_sector_allowed(numab, abonne_sec_set):
            continue
        latest_invoice = _latest_invoice_record(invoices)
        if latest_invoice:
            etat = _normalize_etatcpt_code(latest_invoice.get('ETATCPT'))
            if etat == '20':
                invoice_forfait_set.add(numab)
    forfait_subscribers = len(invoice_forfait_set)
    stats["forfait_subscribers"] = forfait_subscribers
    stats["no_meter_subscribers"] = no_meter

    type_counts = {}
    commune_counts = {}
    commune_map = _commune_map_for_centre(secteur)
    (
        stats["unconnected_subscribers"],
        stats["unconnected_communes"],
        stats["unconnected_types"],
    ) = _build_unconnected_breakdowns(
        MEM_ABONNES,
        abonment_state_map,
        commune_map,
        mapping,
        abonne_sec_set,
    )

    for record in MEM_ABONNES:
        numab = str(record.get('NUMAB', '')).strip()
        if not _abonne_in_centre(numab, allowed_communes):
            continue
        if abonne_sec_set is not None:
            rec_sec = str(record.get('SECTEUR', '')).strip().zfill(2)
            if rec_sec not in abonne_sec_set:
                continue
        t = str(record.get('TYPABON', '')).strip()
        # Count all unit subscribers that have a non-empty TYPABON
        if t == '':
            continue
        stats["total_subscribers"] += 1

        # Aggregate counts grouped by TYPABON (mimics SQL GROUP BY behavior)
        if t not in type_counts:
            type_counts[t] = {"total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0, "communes": {}}
        type_counts[t]["total"] += 1

        # Geographic breakdown per type (for drill-down by commune/quartier)
        codcom_t = _abonne_codcom(numab)
        in_centre_geo = (
            (allowed_communes is None or codcom_t in allowed_communes)
            and codcom_t in commune_map
        )
        if in_centre_geo:
            type_communes = type_counts[t]["communes"]
            if codcom_t not in type_communes:
                type_communes[codcom_t] = {
                    "total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0, "quartiers": {}
                }
            tc = type_communes[codcom_t]
            tc["total"] += 1
            state_t = abonment_state_map.get(numab)
            is_resigned_t = (state_t == '40')
            is_stopped_t = (state_t == '20')
            is_no_meter_t = (state_t == '30')
            is_forfait_invoice = str(numab).strip().upper() in invoice_forfait_set
            if is_resigned_t:
                tc["resigned"] += 1
            if is_stopped_t:
                tc["stopped"] += 1
            # Forfait counts are derived from invoice state, not abonment state
            if is_forfait_invoice:
                tc["forfait"] += 1
            if is_no_meter_t:
                tc["no_meter"] += 1
            prefix_t = numab[:2]
            if prefix_t not in tc["quartiers"]:
                tc["quartiers"][prefix_t] = {"total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0}
            tq = tc["quartiers"][prefix_t]
            tq["total"] += 1
            if is_resigned_t:
                tq["resigned"] += 1
            if is_stopped_t:
                tq["stopped"] += 1
            if is_forfait_invoice:
                tq["forfait"] += 1
            if is_no_meter_t:
                tq["no_meter"] += 1

        # Check if TYPABON maps to a category (only include mapped subscribers
        # in the commune/category breakdowns below)
        try:
            typ_num = int(t)
        except Exception:
            typ_num = None
        code_affec = ('T' + str(t)).upper() if t else ''
        
        is_mapped = (
            code_affec in ('T15', 'T60', 'T50') or
            code_affec == 'T80' or (typ_num is not None and 20 <= typ_num <= 29) or
            (typ_num is not None and 30 <= typ_num <= 39) or
            (typ_num is not None and 40 <= typ_num <= 49) or
            code_affec in ('T10', 'T11', 'T19')
        )
        
        codcom = _abonne_codcom(numab)
        if codcom not in commune_map:
            continue

        # Skip category assignment for unmapped types, but keep them in totals.
        if not is_mapped:
            if codcom not in commune_counts:
                commune_counts[codcom] = {
                    "total": 0,
                    "resigned": 0,
                    "stopped": 0,
                    "forfait": 0,
                    "no_meter": 0,
                    "quartiers": {},
                    "categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0},
                    "resigned_categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0}
                }
            commune_counts[codcom]["total"] += 1
            is_resigned = (abonment_state_map.get(numab) == '40')
            is_stopped = (abonment_state_map.get(numab) == '20')
            is_no_meter = (abonment_state_map.get(numab) == '30')
            if is_resigned:
                commune_counts[codcom]['resigned'] += 1
                type_counts[t]['resigned'] += 1
            if is_stopped:
                commune_counts[codcom]['stopped'] += 1
                type_counts[t]['stopped'] += 1
            if str(numab).strip().upper() in invoice_forfait_set:
                commune_counts[codcom]['forfait'] += 1
                type_counts[t]['forfait'] += 1
            if is_no_meter:
                commune_counts[codcom]['no_meter'] += 1
                type_counts[t]['no_meter'] += 1
            prefix = numab[:2]
            if prefix not in commune_counts[codcom]['quartiers']:
                commune_counts[codcom]['quartiers'][prefix] = {'total': 0, 'resigned': 0, 'stopped': 0, 'forfait': 0, 'no_meter': 0}
            commune_counts[codcom]['quartiers'][prefix]['total'] += 1
            if is_resigned:
                commune_counts[codcom]['quartiers'][prefix]['resigned'] += 1
            if is_stopped:
                commune_counts[codcom]['quartiers'][prefix]['stopped'] += 1
            if str(numab).strip().upper() in invoice_forfait_set:
                commune_counts[codcom]['quartiers'][prefix]['forfait'] += 1
            if is_no_meter:
                commune_counts[codcom]['quartiers'][prefix]['no_meter'] += 1
            continue

        if codcom not in commune_counts:
            commune_counts[codcom] = {
                "total": 0,
                "resigned": 0,
                "stopped": 0,
                "forfait": 0,
                "no_meter": 0,
                "quartiers": {},
                "categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0},
                "resigned_categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0}
            }
        commune_counts[codcom]["total"] += 1

        state = abonment_state_map.get(numab)
        is_resigned = (state == '40')
        is_stopped = (state == '20')
        is_no_meter = (state == '30')

        # Categorize by TYPABON into the five requested categories
        cats = commune_counts[codcom].setdefault("categories", {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0})
        res_cats = commune_counts[codcom].setdefault("resigned_categories", {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0})
        # Mapping per user specification:
        # Cat V: T15, T60, T50
        # Cat II: T20..T29 and T80
        # Cat III: T30..T39
        # Cat IV: T40..T49
        # Cat I: T10, T11, T19 (T15 excluded above)
        if code_affec in ('T15', 'T60', 'T50'):
            cats["vente_en_gros"] += 1
            if is_resigned:
                res_cats["vente_en_gros"] += 1
        elif code_affec == 'T80' or (typ_num is not None and 20 <= typ_num <= 29):
            cats["administrations"] += 1
            if is_resigned:
                res_cats["administrations"] += 1
        elif typ_num is not None and 30 <= typ_num <= 39:
            cats["commerce"] += 1
            if is_resigned:
                res_cats["commerce"] += 1
        elif typ_num is not None and 40 <= typ_num <= 49:
            cats["industriel"] += 1
            if is_resigned:
                res_cats["industriel"] += 1
        elif code_affec in ('T10', 'T11', 'T19'):
            cats["menages"] += 1
            if is_resigned:
                res_cats["menages"] += 1

        if is_resigned:
            commune_counts[codcom]["resigned"] += 1
            type_counts[t]["resigned"] += 1
        if is_stopped:
            commune_counts[codcom]["stopped"] += 1
            type_counts[t]["stopped"] += 1
        # Forfait increments use invoice-derived set
        if str(numab).strip().upper() in invoice_forfait_set:
            commune_counts[codcom]["forfait"] += 1
            type_counts[t]["forfait"] += 1
        if is_no_meter:
            commune_counts[codcom]["no_meter"] += 1
            type_counts[t]["no_meter"] += 1

        prefix = numab[:2]
        if prefix not in commune_counts[codcom]["quartiers"]:
            commune_counts[codcom]["quartiers"][prefix] = {"total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0}
        commune_counts[codcom]["quartiers"][prefix]["total"] += 1
        if is_resigned:
            commune_counts[codcom]["quartiers"][prefix]["resigned"] += 1
        if is_stopped:
            commune_counts[codcom]["quartiers"][prefix]["stopped"] += 1
        if str(numab).strip().upper() in invoice_forfait_set:
            commune_counts[codcom]["quartiers"][prefix]["forfait"] += 1
        if is_no_meter:
            commune_counts[codcom]["quartiers"][prefix]["no_meter"] += 1

    # Account for resigned subscribers not yet counted (no ABONNE record or empty TYPABON)
    abonne_numabs_seen = {str(r.get('NUMAB', '')).strip().upper() for r in MEM_ABONNES}
    for numab, abonment in abonments_by_numab.items():
        numab = str(numab).strip().upper()
        # Skip if already processed or not resigned
        if numab in abonne_numabs_seen:
            continue
        if not _abonne_in_centre(numab, allowed_communes):
            continue
        if not _abonne_sector_allowed(numab, abonne_sec_set):
            continue
        etat = str(abonment.get('ETATCPT', '')).strip()
        if etat != '40':
            continue
        
        # This is a resigned subscriber not in ABONNE (or with empty TYPABON)
        # Add it to the "Unmapped" type and its commune
        t_code = '__unmapped__'
        if t_code not in type_counts:
            type_counts[t_code] = {"total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0, "communes": {}}
        type_counts[t_code]["resigned"] += 1
        type_counts[t_code]["total"] += 1
        
        codcom = _abonne_codcom(numab)
        if codcom in commune_map:
            if codcom not in type_counts[t_code]["communes"]:
                type_counts[t_code]["communes"][codcom] = {
                    "total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0, "quartiers": {}
                }
            type_counts[t_code]["communes"][codcom]["resigned"] += 1
            type_counts[t_code]["communes"][codcom]["total"] += 1
            
            if codcom not in commune_counts:
                commune_counts[codcom] = {
                    "total": 0,
                    "resigned": 0,
                    "stopped": 0,
                    "forfait": 0,
                    "no_meter": 0,
                    "quartiers": {},
                    "categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0},
                    "resigned_categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0}
                }
            commune_counts[codcom]["resigned"] += 1
            commune_counts[codcom]["total"] += 1
            
            prefix = numab[:2]
            if prefix not in type_counts[t_code]["communes"][codcom]["quartiers"]:
                type_counts[t_code]["communes"][codcom]["quartiers"][prefix] = {"total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0}
            type_counts[t_code]["communes"][codcom]["quartiers"][prefix]["resigned"] += 1
            type_counts[t_code]["communes"][codcom]["quartiers"][prefix]["total"] += 1
            
            if prefix not in commune_counts[codcom]["quartiers"]:
                commune_counts[codcom]["quartiers"][prefix] = {"total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0}
            commune_counts[codcom]["quartiers"][prefix]["resigned"] += 1
            commune_counts[codcom]["quartiers"][prefix]["total"] += 1

    # Sans filtre centre : n'afficher que les communes ayant des abonnés
    if allowed_communes is None:
        commune_map = {
            codcom: commune_map.get(codcom) or communes_by_code.get(codcom, {}).get('LIBCOM', f'Commune {codcom}')
            for codcom in commune_counts
        }

    total = stats["total_subscribers"]

    for t_code, counts in type_counts.items():
        label = mapping.get(t_code, f"Autre ({t_code})" if t_code else "Inconnu")
        formatted_type_communes = []
        _empty_type_commune = {"total": 0, "resigned": 0, "stopped": 0, "forfait": 0, "no_meter": 0, "quartiers": {}}
        if allowed_communes is not None:
            type_commune_items = [
                (codcom, counts.get("communes", {}).get(codcom, _empty_type_commune))
                for codcom in commune_map
            ]
        else:
            type_commune_items = list(counts.get("communes", {}).items())

        for codcom, c_counts in type_commune_items:
            if allowed_communes is None and c_counts["total"] == 0:
                continue
            c_label = commune_map.get(codcom) or communes_by_code.get(codcom, {}).get('LIBCOM', f'Commune {codcom}')
            formatted_type_quartiers = []
            for q_id, q_counts in c_counts.get("quartiers", {}).items():
                q_label = quartier_names.get(q_id, f"Quartier {q_id}")
                formatted_type_quartiers.append({
                    "id": q_id,
                    "name": q_label,
                    "value": q_counts["total"],
                    "resigned": q_counts["resigned"],
                    "stopped": q_counts["stopped"],
                    "forfait_count": q_counts.get("forfait", q_counts.get("stopped", 0)),
                    "no_meter": q_counts["no_meter"],
                    "percentage": round((q_counts["total"] / c_counts["total"]) * 100, 2) if c_counts["total"] > 0 else 0
                })
            formatted_type_quartiers.sort(key=lambda x: x['value'], reverse=True)
            formatted_type_communes.append({
                "id": codcom,
                "name": c_label or f"Commune {codcom}",
                "value": c_counts["total"],
                "resigned": c_counts["resigned"],
                "stopped": c_counts["stopped"],
                "forfait_count": c_counts.get("forfait", c_counts.get("stopped", 0)),
                "no_meter": c_counts["no_meter"],
                "percentage": round((c_counts["total"] / counts["total"]) * 100, 2) if counts["total"] > 0 else 0,
                "quartiers": formatted_type_quartiers
            })
        formatted_type_communes.sort(key=lambda x: x['value'], reverse=True)
        stats["subscriber_types"].append({
            "code": t_code,
            "name": label,
            "value": counts["total"],
            "resigned": counts["resigned"],
            "stopped": counts["stopped"],
            "forfait_count": counts.get("forfait", counts.get("stopped", 0)),
            "no_meter": counts["no_meter"],
            "percentage": round((counts["total"] / total) * 100, 2) if total > 0 else 0,
            "communes": formatted_type_communes
        })
    stats["subscriber_types"].sort(key=lambda x: x['value'], reverse=True)

    stats["subscriber_communes"] = []
    for codcom, label in commune_map.items():
        counts = commune_counts.get(codcom, {
            "total": 0,
            "resigned": 0,
            "stopped": 0,
            "forfait": 0,
            "no_meter": 0,
            "quartiers": {},
            "categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0},
            "resigned_categories": {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0}
        })
        if allowed_communes is not None and counts["total"] == 0:
            # Centre choisi : garder les communes du centre même sans abonné
            pass
        elif allowed_communes is None and counts["total"] == 0:
            continue
        formatted_quartiers = []
        for q_id, q_counts in counts.get("quartiers", {}).items():
            q_label = quartier_names.get(q_id, f"Quartier {q_id}")
            formatted_quartiers.append({
                "id": q_id,
                "name": q_label,
                "value": q_counts["total"],
                "resigned": q_counts["resigned"],
                "stopped": q_counts["stopped"],
                "forfait_count": q_counts.get("forfait", q_counts.get("stopped", 0)),
                "no_meter": q_counts["no_meter"],
                "percentage": round((q_counts["total"] / counts["total"]) * 100, 2) if counts["total"] > 0 else 0
            })
        formatted_quartiers.sort(key=lambda x: x['value'], reverse=True)
        stats["subscriber_communes"].append({
            "id": codcom,
            "name": label or f"Commune {codcom}",
            "value": counts["total"],
            "resigned": counts["resigned"],
            "stopped": counts["stopped"],
            "forfait_count": counts.get("forfait", counts.get("stopped", 0)),
            "no_meter": counts["no_meter"],
            "percentage": round((counts["total"] / total) * 100, 2) if total > 0 else 0,
            "categories": counts.get("categories", {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0}),
            "resigned_categories": counts.get("resigned_categories", {"menages": 0, "administrations": 0, "commerce": 0, "industriel": 0, "vente_en_gros": 0}),
            "quartiers": formatted_quartiers
        })
    stats["subscriber_communes"].sort(key=lambda x: x['value'], reverse=True)

    # Group by sectors (centres)
    sector_counts = {}
    for r_tab in MEM_TABCODES:
        code_affec = str(r_tab.get('CODE_AFFEC', '')).strip().upper()
        if code_affec.startswith('S'):
            sec_code = code_affec[1:].strip().zfill(2)
            libelle = str(r_tab.get('LIBELLE', '')).strip()
            if sec_code and sec_code not in sector_counts:
                sector_counts[sec_code] = {
                    "id": sec_code,
                    "name": libelle or f"Secteur {sec_code}",
                    "value": 0,
                    "resigned": 0,
                    "stopped": 0,
                    "no_meter": 0
                }

    for codcom, counts in commune_counts.items():
        commune_rec = communes_by_code.get(codcom)
        secteur_code = str(commune_rec.get('SECTEUR', '')).strip().zfill(2) if commune_rec else None
        if not secteur_code:
            continue
        if secteur_code not in sector_counts:
            libcom = None
            for r_tab in MEM_TABCODES:
                code_affec = str(r_tab.get('CODE_AFFEC', '')).strip().upper()
                if code_affec == 'S' + secteur_code:
                    libcom = str(r_tab.get('LIBELLE', '')).strip()
                    break
            sector_counts[secteur_code] = {
                "id": secteur_code,
                "name": libcom or f"Secteur {secteur_code}",
                "value": 0,
                "resigned": 0,
                "stopped": 0,
                "no_meter": 0
            }
        sector_counts[secteur_code]["value"] += counts["total"]
        sector_counts[secteur_code]["resigned"] += counts["resigned"]
        sector_counts[secteur_code]["stopped"] += counts["stopped"]
        sector_counts[secteur_code]["no_meter"] += counts["no_meter"]

    stats["subscriber_sectors"] = []
    for sec_code, s_data in sector_counts.items():
        if s_data["value"] > 0:
            s_data["percentage"] = round((s_data["value"] / total) * 100, 2) if total > 0 else 0
            stats["subscriber_sectors"].append(s_data)
    stats["subscriber_sectors"].sort(key=lambda x: x['value'], reverse=True)

    stats["invoice_stopped_subscribers"] = count_latest_invoice_etatcpt(allowed_communes, '20')
    # Also expose invoice-derived count for "Sans Compteur" (ETATCPT == '30')
    stats["invoice_no_meter_subscribers"] = count_latest_invoice_etatcpt(allowed_communes, '30')

    months = {
        "01": "Janvier", "02": "Février", "03": "Mars", "04": "Avril",
        "05": "Mai", "06": "Juin", "07": "Juillet", "08": "Août",
        "09": "Septembre", "10": "Octobre", "11": "Novembre", "12": "Décembre"
    }

    def format_period(period_str):
        if not period_str or len(period_str) < 6:
            return "Période en cours"
        year = period_str[:4]
        month = period_str[4:6]
        return f"{months.get(month, month)} {year}"

    count = 0
    current_period_collections = 0.0
    current_period_ca_recouvre = 0.0
    total_debt = 0.0
    period_revenue: dict[str, float] = {}

    def _facture_in_scope(r):
        numab_r = str(r.get('NUMAB', '') or '').strip()
        if not _abonne_in_centre(numab_r, allowed_communes):
            return False
        return _abonne_sector_allowed(numab_r, abonne_sec_set)

    # Single pass: latest period, invoice count, recovery rate, and revenue by period
    current_ym = datetime.now().strftime("%Y%m")
    current_month_start = date(int(current_ym[:4]), int(current_ym[4:6]), 1)
    if current_month_start.month == 12:
        next_month = date(current_month_start.year + 1, 1, 1)
    else:
        next_month = date(current_month_start.year, current_month_start.month + 1, 1)
    current_month_end = (next_month - timedelta(days=1)).strftime("%Y%m%d")
    creance_date_arrete = _creance_date_arrete()
    _all_billing = [(r, False) for r in MEM_FACTURES] + [(r, True) for r in MEM_AVOIRS]
    for r, is_avoir in _all_billing:
        if not _facture_in_scope(r):
            continue
        if is_unpaid_creance(r, is_avoir, creance_date_arrete):
            try:
                total_debt += creance_monttc_delta(r, is_avoir)
            except (TypeError, ValueError):
                pass
        if not is_avoir:
            count += 1
            payment_date = str(r.get('DATREG') or '').strip()
            if payment_date not in EMPTY_DATE_VALUES and payment_date[:6] == current_ym:
                try:
                    payment_amount = float(r.get('MONTTC') or 0)
                    stamp_amount = float(r.get('TIMBRE') or 0)
                except (TypeError, ValueError):
                    payment_amount = 0.0
                    stamp_amount = 0.0
                current_period_collections += payment_amount + stamp_amount
        # Keep the same period basis as the financial analysis: DATSAISIE only.
        ds = str(r.get('DATSAISIE') or '').strip()
        if len(ds) >= 6:
            p = ds[:6]
            tp = str(r.get('TYPE') or '').strip()
            if tp in ('E', 'C', '6'):
                if not is_avoir:
                    try:
                        monttc = float(r.get('MONTTC') or 0)
                    except (TypeError, ValueError):
                        monttc = 0.0
                    period_revenue[p] = period_revenue.get(p, 0.0) + monttc
                    datreg = str(r.get('DATREG') or '').strip()
                    if (
                        p == current_ym
                        and datreg not in EMPTY_DATE_VALUES
                        and datreg.isdigit()
                        and len(datreg) == 8
                        and datreg <= current_month_end
                    ):
                        current_period_ca_recouvre += monttc

    target_period = current_ym
    total_rev = period_revenue.get(target_period, 0.0)

    stats["total_revenue"] = round(total_rev, 2)
    stats["ca_eau"] = round(total_rev, 2)
    stats["total_debt"] = round(total_debt, 2)
    stats["current_month_collections"] = round(current_period_collections, 2)
    stats["revenue_period"] = format_period(target_period) if target_period else "Juillet 2026"
    stats["revenue_period_key"] = target_period
    stats["recent_invoices_count"] = count
    stats["recovery_rate"] = (
        round((current_period_ca_recouvre / total_rev) * 100, 2)
        if total_rev > 0
        else 0
    )
    return stats


def load_all_data_to_memory():
    """Initializes and builds O(1) in-memory indexes on startup"""
    global MEM_ABONNES, MEM_FACTURES, MEM_AVOIRS, MEM_ABONMENTS, MEM_TABCODES
    global MEM_COMMUNES, MEM_QUARTIERS, MEM_RUES, MEM_CLASSES, MEM_UNITES, MEM_CAISSES
    global MEM_ABINSTIT, MEM_INSTIT
    global abonnes_by_numab, rues_by_codrue, tabcodes_by_code, abonments_by_numab
    global instit_by_codinstit, instit_by_unite_cod
    global factures_by_numab, avoirs_by_numab, unites_by_code, caisses_by_code
    global communes_by_code, quartier_to_commune, quartier_names, classe_map
    global abonnes_by_quartier, abonnes_by_typabon, abonnes_by_commune
    global is_db_ready, indexes_ready, db_loading_status, cached_dashboard_stats, search_index_list
    global _load_retry_count
    _invalidate_runtime_caches()

    acquired = _data_load_lock.acquire(blocking=True, timeout=900)
    if not acquired:
        print("[ERROR] Timeout en attente du verrou de chargement des données.")
        db_loading_status = "Chargement déjà en cours (timeout). Réessayez dans quelques instants."
        return

    try:
        with _data_load_diagnostics_lock:
            _data_load_diagnostics.clear()
        is_db_ready = False
        indexes_ready = False
        cached_dashboard_stats = None
        db_loading_status = "Initialisation de la base de données..."
        print(f"[INFO] Initializing EPEOR database from {DATA_DIR}")
        t_start = time.time()

        # Parallel DBF loading with ThreadPoolExecutor for faster startup
        _dbf_files = [
            ("ABONNE.DBF",   'cp1256'),
            ("FACTURES.DBF", 'cp1256'),
            ("AVOIR.DBF",    'cp1256'),
            ("ABONMENT.DBF", 'cp1256'),
            ("TABCODE.DBF",  'cp1256'),
            ("COMMUNE.DBF",  'cp1256'),
            ("QUARTIER.DBF", 'cp1256'),
            ("RUE.DBF",      'cp1256'),
            ("CLASSE.DBF",   'cp1256'),
            ("UNITE.DBF",    'cp1256'),
            ("CAISSE.DBF",   'cp1256'),
            ("ABINSTIT.DBF", 'cp1256'),
            ("INSTIT.DBF",   'cp1256'),
        ]
        _dbf_results = {}
        _set_loading_status("Chargement parallèle des données...")
        with ThreadPoolExecutor(max_workers=6) as executor:
            _futures = {executor.submit(load_table_cached, fname, enc): fname for fname, enc in _dbf_files}
            for future in as_completed(_futures):
                fname = _futures[future]
                try:
                    _dbf_results[fname] = future.result()
                except Exception as exc:
                    print(f"[ERROR] Failed loading {fname}: {exc}")
                    _record_data_load_result(fname, "error", error=str(exc))
                    _dbf_results[fname] = []

        MEM_ABONNES   = _dbf_results.get("ABONNE.DBF",   [])
        MEM_FACTURES  = _dbf_results.get("FACTURES.DBF", [])
        MEM_AVOIRS    = _dbf_results.get("AVOIR.DBF",    [])
        MEM_ABONMENTS = _dbf_results.get("ABONMENT.DBF", [])
        MEM_TABCODES  = _dbf_results.get("TABCODE.DBF",  [])
        MEM_COMMUNES  = _dbf_results.get("COMMUNE.DBF",  [])
        MEM_QUARTIERS = _dbf_results.get("QUARTIER.DBF", [])
        MEM_RUES      = _dbf_results.get("RUE.DBF",      [])
        MEM_CLASSES   = _dbf_results.get("CLASSE.DBF",   [])
        MEM_UNITES    = _dbf_results.get("UNITE.DBF",    [])
        MEM_CAISSES   = _dbf_results.get("CAISSE.DBF",   [])
        MEM_ABINSTIT  = _dbf_results.get("ABINSTIT.DBF", [])
        MEM_INSTIT    = _dbf_results.get("INSTIT.DBF",   [])

        if len(MEM_ABONNES) == 0:
            detail = diagnose_data_dir()
            db_loading_status = (
                f"Aucune donnée chargée depuis {DATA_DIR}. "
                f"{detail}"
            )
            print(f"[ERROR] {db_loading_status}")
            if _load_retry_count < _MAX_LOAD_RETRIES:
                _load_retry_count += 1
                wait_s = 3 * _load_retry_count
                print(f"[INFO] Nouvelle tentative de chargement ({_load_retry_count}/{_MAX_LOAD_RETRIES}) dans {wait_s}s...")
                db_loading_status = f"Échec du chargement — nouvelle tentative dans {wait_s}s… ({detail})"
                threading.Timer(wait_s, load_all_data_to_memory).start()
            return

        _load_retry_count = 0
        print("[INFO] Building indexes and hash mappings...")
        _set_loading_status("Construction des index du réseau...")

        abonnes_by_numab = {}
        for r in MEM_ABONNES:
            numab = str(r.get('NUMAB', '')).strip().upper()
            if numab:
                abonnes_by_numab[numab] = r

        rues_by_codrue = {}
        for r in MEM_RUES:
            codrue = str(r.get('CODRUE', '')).strip()
            if codrue:
                rues_by_codrue[codrue] = r
                rues_by_codrue[codrue.lstrip('0')] = r

        tabcodes_by_code = {}
        for r in MEM_TABCODES:
            code_affec = str(r.get('CODE_AFFEC', '')).strip().upper()
            if code_affec:
                tabcodes_by_code[code_affec] = r

        abonments_by_numab = {}
        for r in MEM_ABONMENTS:
            numab = str(r.get('NUMAB', '')).strip().upper()
            if numab:
                abonments_by_numab[numab] = r
        _build_abonment_lookup_maps()

        unites_by_code = {}
        for r in MEM_UNITES:
            code_unite = str(r.get('UNITE', '')).strip()
            if code_unite:
                unites_by_code[code_unite] = r
                unites_by_code[code_unite.lstrip('0')] = r

        caisses_by_code = {}
        for r in MEM_CAISSES:
            code_caisse = str(r.get('CODCAIS', '')).strip()
            if code_caisse:
                caisses_by_code[code_caisse] = r

        communes_by_code = {}
        for r in MEM_COMMUNES:
            codcom = str(r.get('CODCOM', '')).strip()
            if codcom:
                communes_by_code[codcom.zfill(2)] = r

        quartier_to_commune = {}
        quartier_names = {}
        for r in MEM_QUARTIERS:
            q_id = str(r.get('QUART', '')).strip()
            if q_id:
                quartier_to_commune[q_id] = str(r.get('COMMUNE', '')).strip().zfill(2)
                quartier_names[q_id] = str(r.get('LIBQUART', '')).strip()

        abonnes_by_quartier = {}
        abonnes_by_typabon = {}
        abonnes_by_commune = {}
        for record in MEM_ABONNES:
            numab = str(record.get('NUMAB', '') or '').strip()
            prefix = numab[:2]
            typabon = str(record.get('TYPABON', '') or '').strip()
            commune = quartier_to_commune.get(prefix, '02')
            abonnes_by_quartier.setdefault(prefix, []).append(record)
            abonnes_by_typabon.setdefault(typabon, []).append(record)
            abonnes_by_commune.setdefault(commune, []).append(record)

        classe_map = {}
        for r in MEM_CLASSES:
            c = str(r.get('CLASSE', '')).strip()
            sc = str(r.get('S_CLASSE', '')).strip()
            classe_map[(c, sc)] = str(r.get('DESIGN', '')).strip()

        instit_by_codinstit = {}
        instit_by_unite_cod = {}
        for r in MEM_INSTIT:
            cod = str(r.get('CODINSTIT', '')).strip().upper()
            unite = str(r.get('UNITE', '')).strip()
            if cod:
                instit_by_codinstit[cod] = r
            if unite and cod:
                instit_by_unite_cod[(unite, cod)] = r

        print("[INFO] Building invoice indexes...")
        build_invoice_indexes()

        _set_loading_status("Préparation de l'index de recherche...")
        print("[INFO] Building search index list...")
        search_index_list = [_build_search_index_entry(record) for record in MEM_ABONNES]
        _clear_search_response_cache()
        print(f"[INFO] Search index list ready with {len(search_index_list)} entries.")

        _set_loading_status("Calcul des statistiques du tableau de bord...")
        print("[INFO] Computing dashboard statistics...")
        cached_dashboard_stats = compute_dashboard_stats()
        is_db_ready = True
        _set_loading_status("Prêt")
        print("[INFO] Dashboard stats ready.")

        print(
            f"[SUCCESS] Dashboard ready in {time.time()-t_start:.2f}s "
            f"({cached_dashboard_stats['total_subscribers']} abonnés, "
            f"{len(MEM_FACTURES)} factures)"
        )
    except Exception as e:
        db_loading_status = f"Erreur lors du chargement : {e}"
        print(f"[ERROR] {db_loading_status}")
        import traceback
        traceback.print_exc()
        if _load_retry_count < _MAX_LOAD_RETRIES:
            _load_retry_count += 1
            wait_s = 5 * _load_retry_count
            db_loading_status = f"Erreur : {e} — nouvelle tentative dans {wait_s}s…"
            threading.Timer(wait_s, load_all_data_to_memory).start()
    finally:
        _data_load_lock.release()

def clear_cache_directory():
    if os.path.exists(CACHE_DIR):
        print(f"[INFO] Clearing all cached files in {CACHE_DIR}...")
        for f in os.listdir(CACHE_DIR):
            file_path = os.path.join(CACHE_DIR, f)
            try:
                if os.path.isfile(file_path):
                    os.unlink(file_path)
            except Exception as e:
                print(f"Error deleting file {file_path}: {e}")

# ──────────────────────────────────────────────────────────────────────────────
# AUTH ENDPOINTS
# ──────────────────────────────────────────────────────────────────────────────

class LoginRequest(BaseModel):
    username: str
    password: str


def _session_cookie_secure() -> bool:
    return os.environ.get("EPEOR_SECURE_COOKIE", "1").strip().lower() not in (
        "0",
        "false",
        "no",
    )


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key="epeor_session",
        value=token,
        httponly=True,
        samesite="lax",
        secure=_session_cookie_secure(),
        max_age=SESSION_LIFETIME_HOURS * 3600,
        path="/",
    )


def _delete_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key="epeor_session",
        path="/",
        httponly=True,
        samesite="lax",
        secure=_session_cookie_secure(),
    )


@app.post("/api/auth/login")
def auth_login(body: LoginRequest, request: Request, response: Response):
    """Authentifie l'utilisateur et crée une session sécurisée."""
    _require_auth_enabled()
    ip = request.client.host if request.client else "unknown"
    status_info = _get_login_status(ip)
    if status_info["blocked"]:
        retry_after = status_info["retry_after"]
        minutes = int(math.ceil(retry_after / 60))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Trop de tentatives. Réessayez dans {minutes} minute(s). Retry-After: {retry_after}",
        )
    username = body.username.strip().lower()
    username_hash = _hash_username(username)
    with _get_auth_conn() as conn:
        row = conn.execute(
            "SELECT id, salt, password FROM users WHERE username_hash = ?", (username_hash,)
        ).fetchone()
    if row is None or not _verify_password(body.password, row["salt"], row["password"]):
        failed_info = _record_failed_login(ip)
        if failed_info["blocked"]:
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                content={"detail": "Trop de tentatives. Le site est bloqué pendant 10 minutes."},
                headers={"Retry-After": str(failed_info["retry_after"])},
            )
        remaining = failed_info["remaining_attempts"]
        detail_msg = f"Identifiant ou mot de passe incorrect. Tentatives restantes: {remaining}"
        raise HTTPException(
            status_code=401,
            detail=detail_msg,
        )
    if needs_rehash(row["password"]):
        new_salt, new_hash = hash_password(body.password)
        with _get_auth_conn() as conn:
            conn.execute(
                "UPDATE users SET salt = ?, password = ? WHERE id = ?",
                (new_salt, new_hash, row["id"]),
            )
    if status_info["remaining_attempts"] < _MAX_FAILED_ATTEMPTS:
        _clear_login_attempts(ip)
    _purge_expired_sessions_if_due()
    token = _create_session(row["id"])
    _set_session_cookie(response, token)
    response.headers.setdefault("Cache-Control", "no-store")
    _start_data_load_after_auth()
    return {"status": "ok", "username": username}

@app.post("/api/auth/logout")
def auth_logout(response: Response, epeor_session: str | None = Cookie(default=None)):
    """Détruit la session courante et efface le cookie."""
    if epeor_session:
        _delete_session(epeor_session)
    _delete_session_cookie(response)
    response.headers.setdefault("Cache-Control", "no-store")
    return {"status": "ok"}

@app.get("/api/auth/me")
def auth_me(epeor_session: str | None = Cookie(default=None)):
    """Retourne les infos de l'utilisateur connecté, ou 401."""
    _require_auth_enabled()
    user = _get_user_by_session(epeor_session)
    if user is None:
        raise HTTPException(status_code=401, detail="Non authentifié")
    _start_data_load_after_auth()
    return {
        "username": user["username"],
        "display_name": user["display_name"],
        "is_admin": bool(user["is_admin"]),
        "auth_enabled": True,
        "allowed_sectors": user.get("allowed_sectors"),
    }


class ChangeUserRequest(BaseModel):
    current_password: str
    new_username: str | None = None
    new_display_name: str | None = None
    new_password: str | None = None


@app.post("/api/auth/change")
def auth_change(body: ChangeUserRequest, _user: dict = Depends(get_current_user)):
    """Permet à l'utilisateur authentifié de changer son nom d'utilisateur et/ou mot de passe.
    Exige la confirmation du mot de passe courant pour toute modification.
    """
    if not body.current_password:
        raise HTTPException(status_code=400, detail="Mot de passe actuel requis")

    user_id = _user.get("id")
    with _get_auth_conn() as conn:
        row = conn.execute("SELECT id, username, salt, password FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Utilisateur introuvable")

        if not _verify_password(body.current_password, row["salt"], row["password"]):
            raise HTTPException(status_code=401, detail="Mot de passe actuel incorrect")

        updates: list[tuple[str, object]] = []
        if body.new_display_name is not None:
            updates.append(("display_name", body.new_display_name.strip()))

        if body.new_username:
            try:
                newu = validate_username(body.new_username)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            if newu and newu != row["username"]:
                username_hash = _hash_username(newu)
                exists = conn.execute(
                    "SELECT 1 FROM users WHERE username_hash = ?", (username_hash,)
                ).fetchone()
                if exists:
                    raise HTTPException(status_code=400, detail="Nom d'utilisateur déjà utilisé")
                updates.append(("username", newu))
                updates.append(("username_hash", username_hash))

        if body.new_password:
            try:
                validate_password(body.new_password)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            salt, hashed = _hash_password(body.new_password)
            updates.append(("salt", salt))
            updates.append(("password", hashed))

        if updates:
            assignments = build_safe_user_update_assignments(dict(updates))
            set_clause = ", ".join(f"{column} = ?" for column, _ in assignments)  # nosec B608 - Colonnes whitelistées
            params = [value for _, value in assignments] + [user_id]
            conn.execute(f"UPDATE users SET {set_clause} WHERE id = ?", params)  # nosec B608
            conn.commit()

    return {"status": "ok", "username": body.new_username or row["username"]}


class CreateUserRequest(BaseModel):
    username: str
    display_name: str
    password: str
    is_admin: bool = False
    allowed_sectors: list[str] | None = None


class UpdateUserRequest(BaseModel):
    username: str | None = None
    display_name: str | None = None
    password: str | None = None
    is_admin: bool | None = None
    allowed_sectors: list[str] | None = None


@app.get("/api/admin/users")
def list_users(current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")
    
    with _get_auth_conn() as conn:
        rows = conn.execute(
            "SELECT id, username, display_name, is_admin, allowed_sectors, created_at FROM users ORDER BY username ASC"
        ).fetchall()
        
    users = []
    for r in rows:
        d = dict(r)
        d["is_admin"] = bool(d["is_admin"])
        # Parse allowed_sectors from JSON
        if d["allowed_sectors"] is not None:
            try:
                d["allowed_sectors"] = json.loads(d["allowed_sectors"])
            except Exception:
                d["allowed_sectors"] = None
        users.append(d)
    return users


@app.post("/api/admin/users")
def create_user(body: CreateUserRequest, current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")
        
    try:
        username = validate_username(body.username)
        validate_password(body.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
        
    if body.is_admin:
        raise HTTPException(
            status_code=400,
            detail="Un seul administrateur est autorisé — les nouveaux utilisateurs ne peuvent pas être admin",
        )

    with _get_auth_conn() as conn:
        username_hash = _hash_username(username)
        exists = conn.execute("SELECT 1 FROM users WHERE username_hash = ?", (username_hash,)).fetchone()
        if exists:
            raise HTTPException(status_code=400, detail="Nom d'utilisateur déjà utilisé")
            
        allowed_sectors_str = _allowed_sectors_to_db(body.allowed_sectors)
            
        _create_user_in_db(
            conn,
            username=username,
            display_name=body.display_name,
            password=body.password,
            is_admin=False,
            allowed_sectors=allowed_sectors_str
        )
        conn.commit()
        
    _log_audit(
        "create_user",
        current_user.get("id"),
        {"target_username": username, "is_admin": body.is_admin},
    )
    return {"status": "success", "message": "Utilisateur créé avec succès"}


@app.put("/api/admin/users/{user_id}")
def update_user(user_id: int, body: UpdateUserRequest, current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")
        
    with _get_auth_conn() as conn:
        row = conn.execute(
            "SELECT id, username, is_admin FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Utilisateur introuvable")

        target_is_admin = bool(row["is_admin"])

        if body.is_admin is True and not target_is_admin:
            raise HTTPException(
                status_code=400,
                detail="Un seul administrateur est autorisé — impossible de promouvoir un utilisateur",
            )
        if body.is_admin is False and target_is_admin:
            raise HTTPException(
                status_code=400,
                detail="Le compte administrateur ne peut pas être rétrogradé",
            )
            
        updates = []
        
        if body.username is not None:
            username = validate_username(body.username)
            username_hash = _hash_username(username)
            conflict = conn.execute(
                "SELECT 1 FROM users WHERE username_hash = ? AND id != ?",
                (username_hash, user_id),
            ).fetchone()
            if conflict:
                raise HTTPException(status_code=400, detail="Nom d'utilisateur déjà utilisé")
            updates.append(("username", username))
            updates.append(("username_hash", username_hash))

        if body.display_name is not None:
            updates.append(("display_name", body.display_name.strip()))
            
        if body.password is not None and body.password.strip():
            try:
                validate_password(body.password)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            salt, hashed = _hash_password(body.password)
            updates.append(("salt", salt))
            updates.append(("password", hashed))
            
        if body.allowed_sectors is not None:
            if target_is_admin:
                raise HTTPException(
                    status_code=400,
                    detail="Les secteurs ne s'appliquent pas au compte administrateur",
                )
            updates.append(("allowed_sectors", _allowed_sectors_to_db(body.allowed_sectors)))
            
        if updates:
            assignments = build_safe_user_update_assignments(dict(updates))
            set_clause = ", ".join(f"{column} = ?" for column, _ in assignments)  # nosec B608 - Colonnes whitelistées
            params = [value for _, value in assignments] + [user_id]
            conn.execute(f"UPDATE users SET {set_clause} WHERE id = ?", params)  # nosec B608
            conn.commit()
            
    _log_audit(
        "update_user",
        current_user.get("id"),
        {"target_user_id": user_id, "changes": list(updates)},
    )
    return {"status": "success", "message": "Utilisateur mis à jour avec succès"}


@app.delete("/api/admin/users/{user_id}")
def delete_user(user_id: int, current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")
        
    if user_id == current_user["id"]:
        raise HTTPException(status_code=400, detail="Vous ne pouvez pas supprimer votre propre compte")
        
    with _get_auth_conn() as conn:
        row = conn.execute(
            "SELECT id, is_admin FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Utilisateur introuvable")
        if row["is_admin"]:
            raise HTTPException(
                status_code=400,
                detail="Le compte administrateur ne peut pas être supprimé",
            )
            
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        
    _log_audit(
        "delete_user",
        current_user.get("id"),
        {"target_user_id": user_id},
    )
    return {"status": "success", "message": "Utilisateur supprimé avec succès"}


@app.post("/api/clear_cache")
def clear_cache_endpoint(current_user: dict = Depends(get_current_user)):
    if _AUTH_ENABLED and not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")

    print("[INFO] Clearing cache requested...")
    clear_cache_directory()
    global is_db_ready, cached_dashboard_stats, indexes_ready
    is_db_ready = False
    cached_dashboard_stats = None
    indexes_ready = False
    _invalidate_runtime_caches()
    threading.Thread(target=load_all_data_to_memory, daemon=True).start()
    return {"status": "success", "message": "Cache vidé, rechargement en cours..."}


@app.get("/api/admin/audit")
def audit_log(current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")
    return {"entries": _get_audit_log()}


_BOT_USER_AGENT_MARKERS = (
    "bot", "crawler", "spider", "slurp", "headless", "facebookexternalhit",
    "preview", "curl/", "wget/", "python-requests", "python-urllib", "httpx/",
    "go-http-client", "node-fetch", "axios/", "scrapy", "selenium", "playwright",
    "puppeteer",
)
_BOT_SCAN_PATH_MARKERS = (
    "/wp-admin", "/wp-login", "/xmlrpc.php", "/.env", "/.git/", "/.svn/",
    "/phpmyadmin", "/pma/", "/cgi-bin/", "/actuator", "/vendor/phpunit/",
    "/server-status", "/.aws/credentials", "/manager/html", "/.ds_store",
    "/composer.json", "/composer.lock", "/config.php", "/backup", "/.docker/",
    "/.ssh/", "/id_rsa", "/debug/default/view", "/solr/admin/",
)
_REQUEST_ATTACK_SIGNATURES = (
    "../", "..\\", "%2e%2e", "<script", "union select", "information_schema",
    "sleep(", "benchmark(", "javascript:", "${jndi:", "/etc/passwd",
    "file://", "gopher://", "powershell", "cmd=",
)


def _is_suspicious_request(path: str, query: str = "") -> bool:
    normalized_path = path.lower()
    if any(marker in normalized_path for marker in _BOT_SCAN_PATH_MARKERS):
        return True
    normalized_target = unquote_plus(f"{path}?{query}").lower()
    return any(signature in normalized_target for signature in _REQUEST_ATTACK_SIGNATURES)


class VisitorTrackRequest(BaseModel):
    path: str
    user_agent: str = ""
    method: str = "GET"
    count_page_view: bool = True
    response_status: int = 0
    is_scan_attempt: bool = False


def _record_security_event(
    path: str,
    method: str,
    response_status: int,
    event_type: str,
) -> None:
    normalized_path = path[:256].lower()
    normalized_method = method[:12].upper()
    today = datetime.now(timezone.utc).date().isoformat()
    with _get_auth_conn() as conn:
        conn.execute(
            """
            INSERT INTO visitor_security_events
                (visit_date, path, method, response_status, event_type, attempt_count, last_seen)
            VALUES (?, ?, ?, ?, ?, 1, ?)
            ON CONFLICT(visit_date, path, method, response_status, event_type) DO UPDATE SET
                attempt_count = attempt_count + 1,
                last_seen = excluded.last_seen
            """,
            (
                today,
                normalized_path,
                normalized_method,
                response_status,
                event_type,
                datetime.now(timezone.utc).isoformat(),
            ),
        )


def _record_scan_attempt(path: str, method: str, response_status: int = 0) -> None:
    _record_security_event(path, method, response_status, "scan")


def _record_http_failure(path: str, method: str, response_status: int) -> None:
    _record_security_event(path, method, response_status, "http_failure")


@app.post("/api/visitors/track", status_code=204)
def track_page_visit(body: VisitorTrackRequest):
    """Agrège les visites et les sondes suspectes, sans conserver de données personnelles."""
    if not body.path.startswith("/") or body.path.startswith("//"):
        raise HTTPException(status_code=400, detail="Chemin de page invalide")

    user_agent = body.user_agent[:512].lower()
    path = body.path[:256].lower()
    method = body.method[:12].upper()
    is_scan_attempt = body.is_scan_attempt or _is_suspicious_request(path)
    is_bot = (
        any(marker in user_agent for marker in _BOT_USER_AGENT_MARKERS)
        or is_scan_attempt
    )
    if is_scan_attempt:
        _record_scan_attempt(body.path, method, body.response_status)
    with _get_auth_conn() as conn:
        if body.count_page_view:
            today = datetime.now(timezone.utc).date().isoformat()
            conn.execute(
                """
                INSERT INTO visitor_daily_counts
                    (visit_date, total_visits, human_visits, bot_visits)
                VALUES (?, 1, ?, ?)
                ON CONFLICT(visit_date) DO UPDATE SET
                    total_visits = total_visits + 1,
                    human_visits = human_visits + excluded.human_visits,
                    bot_visits = bot_visits + excluded.bot_visits
                """,
                (today, 0 if is_bot else 1, 1 if is_bot else 0),
            )
    return Response(status_code=204)


@app.get("/api/admin/visitor-stats")
def visitor_stats(current_user: dict = Depends(get_current_user), days: int = 14):
    if not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")

    days = max(1, min(days, 90))
    today = datetime.now(timezone.utc).date()
    today_key = today.isoformat()
    start_30_days = (today - timedelta(days=29)).isoformat()
    daily_start = (today - timedelta(days=days - 1)).isoformat()

    with _get_auth_conn() as conn:
        totals = conn.execute(
            """
            SELECT
                COALESCE(SUM(total_visits), 0) AS total,
                COALESCE(SUM(human_visits), 0) AS humans,
                COALESCE(SUM(bot_visits), 0) AS bots
            FROM visitor_daily_counts
            """
        ).fetchone()
        today_counts = conn.execute(
            """
            SELECT total_visits AS total, human_visits AS humans, bot_visits AS bots
            FROM visitor_daily_counts WHERE visit_date = ?
            """,
            (today_key,),
        ).fetchone()
        month_counts = conn.execute(
            """
            SELECT
                COALESCE(SUM(total_visits), 0) AS total,
                COALESCE(SUM(human_visits), 0) AS humans,
                COALESCE(SUM(bot_visits), 0) AS bots
            FROM visitor_daily_counts WHERE visit_date >= ?
            """,
            (start_30_days,),
        ).fetchone()
        daily = conn.execute(
            """
            SELECT visit_date AS date, total_visits AS total,
                   human_visits AS humans, bot_visits AS bots
            FROM visitor_daily_counts
            WHERE visit_date >= ? AND visit_date <= ?
            ORDER BY visit_date ASC
            """,
            (daily_start, today_key),
        ).fetchall()
        today_scans = conn.execute(
            "SELECT COALESCE(SUM(attempt_count), 0) FROM visitor_security_events "
            "WHERE event_type = 'scan' AND visit_date = ?",
            (today_key,),
        ).fetchone()[0]
        month_scans = conn.execute(
            "SELECT COALESCE(SUM(attempt_count), 0) FROM visitor_security_events "
            "WHERE event_type = 'scan' AND visit_date >= ?",
            (start_30_days,),
        ).fetchone()[0]
        today_failures = conn.execute(
            "SELECT COALESCE(SUM(attempt_count), 0) FROM visitor_security_events "
            "WHERE event_type = 'http_failure' AND visit_date = ?",
            (today_key,),
        ).fetchone()[0]
        month_failures = conn.execute(
            "SELECT COALESCE(SUM(attempt_count), 0) FROM visitor_security_events "
            "WHERE event_type = 'http_failure' AND visit_date >= ?",
            (start_30_days,),
        ).fetchone()[0]
        recent_scans = conn.execute(
            """
            SELECT path, method, response_status AS status,
                   SUM(attempt_count) AS attempts, MAX(last_seen) AS last_seen
            FROM visitor_security_events
            WHERE event_type = 'scan' AND visit_date >= ?
            GROUP BY path, method, response_status
            ORDER BY last_seen DESC
            LIMIT 50
            """,
            (start_30_days,),
        ).fetchall()
        recent_failures = conn.execute(
            """
            SELECT path, method, response_status AS status,
                   SUM(attempt_count) AS attempts, MAX(last_seen) AS last_seen
            FROM visitor_security_events
            WHERE event_type = 'http_failure' AND visit_date >= ?
            GROUP BY path, method, response_status
            ORDER BY last_seen DESC
            LIMIT 50
            """,
            (start_30_days,),
        ).fetchall()
        legacy_signals = conn.execute(
            """
            SELECT path, method, response_status AS status,
                   SUM(attempt_count) AS attempts, MAX(last_seen) AS last_seen
            FROM visitor_scan_attempts
            WHERE visit_date >= ?
            GROUP BY path, method, response_status
            ORDER BY last_seen DESC
            LIMIT 50
            """,
            (start_30_days,),
        ).fetchall()
        legacy_count = conn.execute(
            "SELECT COALESCE(SUM(attempt_count), 0) FROM visitor_scan_attempts WHERE visit_date >= ?",
            (start_30_days,),
        ).fetchone()[0]

    return {
        "today": dict(today_counts) if today_counts else {"total": 0, "humans": 0, "bots": 0},
        "last_30_days": dict(month_counts),
        "all_time": dict(totals),
        "daily": [dict(row) for row in daily],
        "scan_attempts": {
            "today": today_scans,
            "last_30_days": month_scans,
            "recent": [dict(row) for row in recent_scans],
        },
        "http_failures": {
            "today": today_failures,
            "last_30_days": month_failures,
            "recent": [dict(row) for row in recent_failures],
        },
        "legacy_signals": {
            "last_30_days": legacy_count,
            "recent": [dict(row) for row in legacy_signals],
        },
    }

# -------------------------------------------------------------
# TABCODE / RUE lookup helpers
# -------------------------------------------------------------
def resolve_typabon_label(typabon_code: str) -> str:
    """LIBELLE from TABCODE (CODE_AFFEC = T + TYPABON)."""
    raw = str(typabon_code or '').strip()
    if not raw or raw == '—':
        return '—'
    lookup = raw.upper()
    if not lookup.startswith('T'):
        lookup = 'T' + lookup
    t_rec = tabcodes_by_code.get(lookup)
    if t_rec:
        lib = str(t_rec.get('LIBELLE', '')).strip()
        if lib:
            return lib
    return f"Autre ({raw})"


def resolve_etatcpt_label(etat_code: str) -> str:
    """LIBELLE from TABCODE (CODE_AFFEC = E + ETATCPT)."""
    raw = str(etat_code or '').strip()
    if not raw or raw == '—':
        return '—'
    lookup = raw.upper()
    if not lookup.startswith('E'):
        lookup = 'E' + lookup
    t_rec = tabcodes_by_code.get(lookup)
    if t_rec:
        lib = str(t_rec.get('LIBELLE', '')).strip()
        if lib:
            return lib
    return raw


def _normalize_etatcpt_code(val) -> str:
    s = str(val or '').strip()
    if not s:
        return ''
    try:
        return str(int(float(s)))
    except (ValueError, TypeError):
        return s


def _invoice_period_key(r) -> tuple:
    """Clé (année, mois) extraite de DATFACT pour tri chronologique par période."""
    d = str(r.get('DATFACT', '')).strip()
    if len(d) >= 6 and d[:4].isdigit() and d[4:6].isdigit():
        return (int(d[:4]), int(d[4:6]))
    return (0, 0)


def _invoices_newest_first(invoices: list) -> list:
    """Une facture par période (année-mois), la plus récente en premier."""
    by_period: dict[tuple, dict] = {}
    for inv in invoices:
        key = _invoice_period_key(inv)
        if key == (0, 0):
            continue
        prev = by_period.get(key)
        if prev is None or str(inv.get('DATFACT', '')).strip() >= str(prev.get('DATFACT', '')).strip():
            by_period[key] = inv
    return sorted(by_period.values(), key=_invoice_period_key, reverse=True)


def _invoice_state_history_by_period(numab: str) -> dict[tuple[int, int], str]:
    """Returns the latest ETATCPT value for each invoice period of a subscriber."""
    key = str(numab or '').strip().upper()
    cached = _invoice_state_history_cache.get(key)
    if cached is not None:
        return cached

    invoices = factures_by_numab.get(key, [])
    if not invoices:
        _invoice_state_history_cache[key] = {}
        return {}

    state_by_period: dict[tuple[int, int], str] = {}
    for inv in _invoices_newest_first(invoices):
        period_key = _invoice_period_key(inv)
        if period_key == (0, 0):
            continue
        etat = _normalize_etatcpt_code(inv.get('ETATCPT'))
        if etat:
            state_by_period[period_key] = etat
    _invoice_state_history_cache[key] = state_by_period
    return state_by_period



def count_latest_invoice_etatcpt(allowed_communes: set[str] | None = None, target_etat: str = '20') -> int:
    """Count distinct subscribers whose latest invoice ETATCPT equals the target state.
    Uses prebuilt factures_by_numab index (one invoice list per subscriber)."""
    target = _normalize_etatcpt_code(target_etat)
    if not target:
        return 0

    count = 0
    for numab, invoices in factures_by_numab.items():
        if not _abonne_in_centre(numab, allowed_communes):
            continue
        latest_invoice = _latest_invoice_record(invoices)
        if latest_invoice:
            etat = _normalize_etatcpt_code(latest_invoice.get('ETATCPT'))
            if etat == target:
                count += 1
    return count


def count_consecutive_etatcpt(invoices: list, target_etat: str = '20') -> int:
    """
    Nombre de périodes de facturation consécutives (les plus récentes) avec ETATCPT = target_etat.
    Parcourt de la dernière facture vers les plus anciennes et s'arrête dès qu'une période
    n'a pas cet état (ex. T1–T3 2025=20, T4 2025≠20, T1 2026=20 → 1, pas 4).
    """
    target = _normalize_etatcpt_code(target_etat)
    if not target:
        return 0
    ordered = _invoices_newest_first(invoices)
    count = 0
    for inv in ordered:
        if _normalize_etatcpt_code(inv.get('ETATCPT')) == target:
            count += 1
        else:
            break
    return count


EMPTY_DATE_VALUES = frozenset({'', '        ', '19000101', '00000000', None})


def _creance_date_arrete() -> str:
    """Date d'arrêté pour le calcul des créances en cours (aujourd'hui)."""
    return datetime.now().strftime('%Y%m%d')


@app.get("/payer_classification")
def get_payer_classification(secteur: str = None, _user: dict = Depends(get_current_user)):
    secteur = _enforce_sector(_user, secteur)
    if not is_db_ready or not indexes_ready:
        raise HTTPException(status_code=503, detail="Les données de facturation ne sont pas encore prêtes.")

    allowed_numabs = _secteur_numabs_set_for_user(_user, secteur)
    records = []
    seen_numabs = set()
    # load_table_cached iterates DBF records with dbfread, which skips deleted rows.
    for subscriber in MEM_ABONNES:
        numab = str(subscriber.get('NUMAB') or '').strip().upper()
        if not numab or numab in seen_numabs or (allowed_numabs is not None and numab not in allowed_numabs):
            continue
        seen_numabs.add(numab)

        payment_dates = {
            payment_date
            for invoice in factures_by_numab.get(numab, [])
            if (payment_date := _parse_payment_date(invoice.get('DATREG'))) is not None
        }
        payment_history = _classify_payment_history(payment_dates)
        codcom = _abonne_codcom(numab)
        commune_name = str(communes_by_code.get(codcom, {}).get('LIBCOM') or '').strip()
        records.append({
            "numab": numab,
            "name": str(subscriber.get('RAISOC') or subscriber.get('NOM') or '').strip() or "Nom inconnu",
            "commune": commune_name or f"Commune {codcom}",
            **payment_history,
        })

    records.sort(key=lambda record: (record["level"], record["name"].casefold(), record["numab"]))
    return {"ready": True, "records": records}


def is_unpaid_creance(r, is_avoir: bool, date_arrete: str | None = None) -> bool:
    """
    Créance impayée à la date d'arrêté — même règles que get_creance / creance_detaillee.
    Facture : saisie avant arrêté et non réglée (DATREG vide ou après arrêté).
    Avoir : validé après l'arrêté (DATANUL > arrêté) et non réglé — les anciens avoirs
    déjà validés (DATANUL passé) ne sont pas des créances ouvertes.
    """
    if date_arrete is None:
        date_arrete = _creance_date_arrete()
    datsaisie = str(r.get('DATSAISIE') or '').strip()
    datreg = str(r.get('DATREG') or '').strip()
    if not datsaisie or datsaisie > date_arrete:
        return False
    if not is_avoir:
        return datreg in EMPTY_DATE_VALUES or datreg > date_arrete
    datanul = str(r.get('DATANUL') or '').strip()
    if not datanul or datanul <= date_arrete:
        return False
    return datreg in EMPTY_DATE_VALUES or datreg > date_arrete


def creance_monttc_delta(r, is_avoir: bool) -> float:
    """Contribution signée au solde créance (factures +, avoirs -)."""
    monttc = float(r.get('MONTTC') or 0)
    return -monttc if is_avoir else monttc


def _collect_current_creance_invoice_details_by_numab(
    factures: list[dict],
    avoirs: list[dict],
    numabs: set[str],
    date_arrete: str,
    start_date: str | None,
    end_date: str | None,
) -> dict[str, list[dict]]:
    end_day = _parse_payment_date(end_date)
    date_arrete_day = _parse_payment_date(date_arrete)
    payment_month_start = None
    payment_month_end = None
    if end_day:
        payment_month_start = date(end_day.year, end_day.month, 1)
        month_after_end = date(
            end_day.year + (end_day.month == 12),
            end_day.month % 12 + 1,
            1,
        )
        payment_month_end = date(
            month_after_end.year + (month_after_end.month == 12),
            month_after_end.month % 12 + 1,
            1,
        )

    subscribers_with_cut = {
        str(record.get('NUMAB') or '').strip().upper()
        for record in factures
        if str(record.get('NUMAB') or '').strip().upper() in numabs
        and _is_cut_penalty_created_in_period(record, start_date, end_date)
    }
    cut_penalty_saisie_by_numab: dict[str, date] = {}
    for record in factures:
        numab = str(record.get('NUMAB') or '').strip().upper()
        if numab not in numabs or not _is_cut_penalty_created_in_period(record, start_date, end_date):
            continue
        penalty_saisie = _parse_payment_date(record.get('DATSAISIE'))
        if penalty_saisie and (
            numab not in cut_penalty_saisie_by_numab
            or penalty_saisie < cut_penalty_saisie_by_numab[numab]
        ):
            cut_penalty_saisie_by_numab[numab] = penalty_saisie

    details_by_numab: dict[str, list[dict]] = {}
    start_day = _parse_payment_date(start_date)
    for records, is_avoir in ((factures, False), (avoirs, True)):
        for record in records:
            numab = str(record.get('NUMAB') or '').strip().upper()
            invoice_saisie = _parse_payment_date(record.get('DATSAISIE'))
            penalty_saisie = cut_penalty_saisie_by_numab.get(numab)
            if (
                not is_avoir
                and invoice_saisie
                and penalty_saisie
                and invoice_saisie >= penalty_saisie
            ):
                continue
            if not is_avoir and (
                _is_cut_penalty_invoice(record, start_date, end_date)
                or _is_cut_penalty_created_in_period(record, start_date, end_date)
            ):
                continue
            if numab not in numabs:
                continue

            amount = 0.0
            if is_unpaid_creance(record, is_avoir, date_arrete):
                amount = creance_monttc_delta(record, is_avoir)
            elif not is_avoir and payment_month_start and payment_month_end and date_arrete_day:
                payment_date = _parse_payment_date(record.get('DATREG'))
                if (
                    payment_date
                    and payment_month_start <= payment_date < payment_month_end
                    and payment_date <= date_arrete_day
                ):
                    amount = creance_monttc_delta(record, False)

            paid_amount_in_period = 0.0
            paid_amount_outside_period = 0.0
            payment_date = _parse_payment_date(record.get('DATREG'))
            if not is_avoir and numab in subscribers_with_cut and not _is_cut_penalty_class(record):
                if payment_date and start_day and end_day and start_day <= payment_date <= end_day:
                    paid_amount_in_period = float(record.get('MONTTC') or 0)
                elif payment_date and end_day and payment_date > end_day:
                    paid_amount_outside_period = float(record.get('MONTTC') or 0)

            if amount or paid_amount_in_period or paid_amount_outside_period:
                details_by_numab.setdefault(numab, []).append({
                    **record,
                    "creance": amount,
                    "paid_amount_in_period": paid_amount_in_period,
                    "paid_amount_outside_period": paid_amount_outside_period,
                    "paid_amount": paid_amount_in_period + paid_amount_outside_period,
                    "is_avoir": is_avoir,
                })

    return details_by_numab


def _collect_current_creances_by_numab(
    factures: list[dict],
    avoirs: list[dict],
    numabs: set[str],
    date_arrete: str,
    start_date: str | None,
    end_date: str | None,
) -> dict[str, float]:
    details = _collect_current_creance_invoice_details_by_numab(
        factures, avoirs, numabs, date_arrete, start_date, end_date
    )
    return {
        numab: sum(float(invoice["creance"]) for invoice in invoices)
        for numab, invoices in details.items()
        if any(float(invoice["creance"]) for invoice in invoices)
    }


def resolve_instit_record(codinstit: str, unite: str = ""):
    """INSTIT.DBF row from CODINSTIT, with optional UNITE fallback."""
    cod = str(codinstit or '').strip().upper()
    if not cod:
        return None
    inst = instit_by_codinstit.get(cod)
    if inst:
        return inst
    u = str(unite or '').strip()
    if u:
        return instit_by_unite_cod.get((u, cod))
    return None


def is_valid_institution_link(link: dict) -> bool:
    """A DBF link is usable only when it resolves to a real INSTIT record."""
    codinstit = str(link.get("CODINSTIT", "") or "").strip()
    unite = str(link.get("UNITE", "") or "").strip()
    return bool(codinstit and resolve_instit_record(codinstit, unite))


def resolve_unite_label(unite_code: str) -> str:
    """DENOM from UNITE.DBF."""
    raw = str(unite_code or '').strip()
    if not raw or raw == '—':
        return '—'
    u_rec = unites_by_code.get(raw) or unites_by_code.get(raw.lstrip('0'))
    if u_rec:
        denom = str(u_rec.get('DENOM', '')).strip()
        if denom:
            return denom
    return raw


def resolve_rue_adresse(abonne_rec) -> str:
    """Street name from RUE.DBF NOUVNOM via CODRUE."""
    if not abonne_rec:
        return '—'
    codrue = str(abonne_rec.get('CODRUE', '')).strip()
    if not codrue:
        return '—'
    street_rec = rues_by_codrue.get(codrue) or rues_by_codrue.get(codrue.lstrip('0'))
    if street_rec:
        nom = str(street_rec.get('NOUVNOM', '')).strip()
        if nom:
            return nom
    return f"Code rue: {codrue}"


# -------------------------------------------------------------
# API HANDLERS (Blazing Fast In-Memory Processing)
# -------------------------------------------------------------
@app.get("/stats")
def get_stats(secteur: str = None, _user: dict = Depends(get_current_user)):
    global cached_dashboard_stats
    current_period = datetime.now().strftime("%Y%m")
    cached_period = cached_dashboard_stats.get("revenue_period_key") if cached_dashboard_stats else None
    if cached_period and cached_period != current_period:
        cached_dashboard_stats = compute_dashboard_stats()
        _secteur_stats_cache.clear()

    secteur = _enforce_sector(_user, secteur)
    data_quality = _data_load_diagnostics_payload()
    if not is_db_ready or cached_dashboard_stats is None:
        msg = db_loading_status or "Chargement en cours..."
        is_error = (
            "Aucune donnée chargée" in msg
            or "introuvable" in msg.lower()
            or msg.startswith("Erreur")
        ) and _load_retry_count >= _MAX_LOAD_RETRIES
        return {
            "status": "error" if is_error else "loading",
            "message": msg,
            "ready": False,
            "data_dir": DATA_DIR,
            "can_reload": True,
            "progress": data_quality.get("progress", 0),
            "data_quality": data_quality,
        }
    if len(MEM_ABONNES) == 0:
        return {
            "status": "error",
            "ready": False,
            "error": db_loading_status or f"Aucune donnée dans {DATA_DIR}. Redémarrez le backend.",
            "message": db_loading_status,
            "data_dir": DATA_DIR,
            "can_reload": True,
            "data_quality": data_quality,
        }
    if secteur and str(secteur).strip():
        _sec_key = str(secteur).strip()
        if _sec_key not in _secteur_stats_cache:
            _secteur_stats_cache[_sec_key] = compute_dashboard_stats(secteur=_sec_key)
        scoped = _secteur_stats_cache[_sec_key]
        return {
            **scoped,
            "ready": True,
            "data_dir": DATA_DIR,
            "secteur": _sec_key,
            "data_quality": data_quality,
        }

    abonne_sectors = _get_user_abonne_sectors(_user)
    if abonne_sectors is not None:
        cache_key = ("abonne", tuple(abonne_sectors))
        if cache_key not in _secteur_stats_cache:
            _secteur_stats_cache[cache_key] = compute_dashboard_stats(
                secteur=None,
                allowed_abonne_sectors=abonne_sectors,
            )
        scoped = _secteur_stats_cache[cache_key]
        return {
            **scoped,
            "ready": True,
            "data_dir": DATA_DIR,
            "allowed_sectors": abonne_sectors,
            "data_quality": data_quality,
        }

    if cached_dashboard_stats.get("total_subscribers", 0) == 0:
        return {
            "status": "error",
            "ready": False,
            "error": db_loading_status or f"Aucune donnée dans {DATA_DIR}. Redémarrez le backend.",
            "message": db_loading_status,
            "data_dir": DATA_DIR,
            "can_reload": True,
            "data_quality": data_quality,
        }
    return {
        **cached_dashboard_stats,
        "ready": True,
        "data_dir": DATA_DIR,
        "data_quality": data_quality,
    }


def _format_period_label(start_date: str | None, end_date: str | None) -> str:
    months = {
        "01": "Janvier", "02": "Février", "03": "Mars", "04": "Avril",
        "05": "Mai", "06": "Juin", "07": "Juillet", "08": "Août",
        "09": "Septembre", "10": "Octobre", "11": "Novembre", "12": "Décembre"
    }
    if start_date and len(start_date) >= 6 and end_date and len(end_date) >= 6:
        start_label = f"{months.get(start_date[4:6], start_date[4:6])} {start_date[:4]}"
        end_label = f"{months.get(end_date[4:6], end_date[4:6])} {end_date[:4]}"
        return start_label if start_label == end_label else f"{start_label} → {end_label}"
    if end_date and len(end_date) >= 6:
        return f"Jusqu'au {months.get(end_date[4:6], end_date[4:6])} {end_date[:4]}"
    if start_date and len(start_date) >= 6:
        return f"À partir de {months.get(start_date[4:6], start_date[4:6])} {start_date[:4]}"
    return "Période calculée"


def _typabon_to_category(typabon: str) -> tuple[str, str] | None:
    code = ('T' + str(typabon).strip()).upper()
    try:
        typ_num = int(str(typabon).strip())
    except Exception:
        typ_num = None

    if code in ('T15', 'T60', 'T50'):
        return 'vente_en_gros', 'Cat V'
    if code == 'T80' or (typ_num is not None and 20 <= typ_num <= 29):
        return 'administrations', 'Cat II'
    if typ_num is not None and 30 <= typ_num <= 39:
        return 'commerce', 'Cat III'
    if typ_num is not None and 40 <= typ_num <= 49:
        return 'industriel', 'Cat IV'
    if code in ('T10', 'T11', 'T19'):
        return 'menages', 'Cat I'
    return None


def _is_subscriber_counted_for_evolution(abonne_rec: dict[str, str] | None, type_abon: str | None = None) -> bool:
    if abonne_rec is None:
        return False
    typabon = str(abonne_rec.get('TYPABON') or '').strip()
    if not typabon:
        return False
    if type_abon and str(type_abon).strip() and typabon != str(type_abon).strip():
        return False
    return True


def _resolve_subscriber_join_date(numab: str, abonne_rec: dict[str, str] | None, abonment_dates: dict[str, str]) -> str | None:
    candidates = [
        str(abonne_rec.get('DATEPRISE') or '').strip() if abonne_rec else '',
        str(abonne_rec.get('DATECRE') or '').strip() if abonne_rec else '',
        str(abonne_rec.get('FIRSTFACT') or '').strip() if abonne_rec else '',
        abonment_dates.get(numab, ''),
    ]
    for date_value in candidates:
        if date_value and len(date_value) == 8 and date_value.isdigit():
            year = int(date_value[:4])
            max_year, _ = _current_period_bounds()
            if 1980 <= year <= max_year:
                return date_value
    return None


@app.get("/subscriber_category_counts")
def get_subscriber_category_counts(_user: dict = Depends(get_current_user), start_date: str = None, end_date: str = None, secteur: str = None):
    secteur = _enforce_sector(_user, secteur)
    if not is_db_ready or len(MEM_ABONNES) == 0:
        return {"ready": False, "message": db_loading_status or "Données indisponibles", "communes": []}

    if secteur and str(secteur).strip():
        allowed_communes = _commune_codcoms_for_centre(secteur)
    else:
        allowed_communes = _commune_codcoms_for_user_sectors(_user)
    
    abonment_dates = {
        str(r.get('NUMAB') or '').strip().upper(): str(r.get('DATEINST') or '').strip()
        for r in MEM_ABONMENTS
        if str(r.get('NUMAB') or '').strip() and str(r.get('DATEINST') or '').strip()
    }
    # Map NUMAB -> ETATCPT from ABONMENT
    abonment_state_map = {
        str(r.get('NUMAB') or '').strip().upper(): str(r.get('ETATCPT') or '').strip()
        for r in MEM_ABONMENTS
        if str(r.get('NUMAB') or '').strip() and str(r.get('ETATCPT') or '').strip()
    }

    cutoff_date = end_date if end_date else start_date if start_date else None
    earliest_known_date = None
    for abonne_rec in MEM_ABONNES:
        numab = str(abonne_rec.get('NUMAB') or '').strip().upper()
        if not numab or not _abonne_in_centre(numab, allowed_communes):
            continue
        # Only count subscribers with a non-empty TYPABON
        if not str(abonne_rec.get('TYPABON', '')).strip():
            continue
        resolved = _resolve_subscriber_join_date(numab, abonne_rec, abonment_dates)
        if resolved:
            earliest_known_date = resolved if earliest_known_date is None else min(earliest_known_date, resolved)

    subscribers_seen = set()
    commune_counts: dict[str, dict] = {}
    total = 0

    for abonne_rec in MEM_ABONNES:
        numab = str(abonne_rec.get('NUMAB') or '').strip().upper()
        if not numab:
            continue
        if not _abonne_in_centre(numab, allowed_communes):
            continue

        # Only count subscribers with a non-empty TYPABON (matches ABONNE.DBF TYPABON <> '')
        typabon = str(abonne_rec.get('TYPABON', '')).strip()
        if not typabon:
            continue

        join_date = _resolve_subscriber_join_date(numab, abonne_rec, abonment_dates)
        if cutoff_date:
            if join_date:
                if join_date > cutoff_date:
                    continue
            else:
                if earliest_known_date and cutoff_date < earliest_known_date:
                    continue

        if numab in subscribers_seen:
            continue

        category_info = _typabon_to_category(typabon)

        state = abonment_state_map.get(numab, '')
        resigned = state == '40'
        stopped = state == '20'

        category_key = None
        if category_info is not None:
            category_key, _ = category_info
        else:
            # Skip subscribers with TYPABON not mapped to any category
            continue

        subscribers_seen.add(numab)
        total += 1

        codcom = _abonne_codcom(numab)
        commune_label = communes_by_code.get(codcom, {}).get('LIBCOM', f'Commune {codcom}')

        if codcom not in commune_counts:
            commune_counts[codcom] = {
                "id": codcom,
                "name": commune_label,
                "total": 0,
                "resigned": 0,
                "stopped": 0,
                "categories": {
                    "menages": 0,
                    "administrations": 0,
                    "commerce": 0,
                    "industriel": 0,
                    "vente_en_gros": 0,
                },
                "resigned_categories": {
                    "menages": 0,
                    "administrations": 0,
                    "commerce": 0,
                    "industriel": 0,
                    "vente_en_gros": 0,
                }
            }

        commune_counts[codcom]["total"] += 1
        if category_key is not None:
            commune_counts[codcom]["categories"][category_key] += 1
            if resigned:
                commune_counts[codcom]["resigned_categories"][category_key] += 1
        if resigned:
            commune_counts[codcom]["resigned"] += 1
        if stopped:
            commune_counts[codcom]["stopped"] += 1

    communes_list = []
    for codcom, counts in commune_counts.items():
        communes_list.append({
            "id": codcom,
            "name": counts["name"],
            "value": counts["total"],
            "total": counts["total"],
            "resigned": counts["resigned"],
            "stopped": counts["stopped"],
            "categories": counts["categories"],
            "resigned_categories": counts["resigned_categories"],
        })
    communes_list.sort(key=lambda x: x["value"], reverse=True)

    return {
        "ready": True,
        "message": "Données prêtes",
        "total": total,
        "period_label": _format_period_label(start_date, end_date),
        "communes": communes_list,
    }


def _evolution_cache_key(secteur: str | None, commune: str | None, type_abon: str | None, allowed_communes: set[str] | None = None) -> tuple:
    return (
        str(secteur or '').strip(),
        str(commune or '').strip(),
        str(type_abon or '').strip(),
        tuple(sorted(allowed_communes)) if allowed_communes is not None else None,
    )


def _compute_subscribers_evolution(secteur: str | None = None, commune: str | None = None, type_abon: str | None = None, allowed_communes: set[str] | None = None):
    # allowed_communes est passé depuis l'endpoint pour sécuriser l'accès
    if allowed_communes is None and secteur and str(secteur).strip():
        allowed_communes = _commune_codcoms_for_centre(secteur)
        
    commune_filter = str(commune).strip() if commune and str(commune).strip() else ''
    current_year, current_month = _current_period_bounds()

    join_dates: list[str] = []
    missing_count = 0
    resigned_join_dates: list[str] = []
    missing_resigned_count = 0

    for record in MEM_ABONNES:
        numab = str(record.get('NUMAB') or '').strip().upper()
        if not numab or not _abonne_in_centre(numab, allowed_communes):
            continue
        if commune_filter and _abonne_codcom(numab) != commune_filter:
            continue
        if not _is_subscriber_counted_for_evolution(record, type_abon):
            continue

        resolved_date = _resolve_subscriber_join_date(numab, record, _abonment_dates_by_numab)
        if resolved_date:
            join_dates.append(resolved_date)
        else:
            missing_count += 1

        if _abonment_state_by_numab.get(numab) == '40':
            if resolved_date:
                resigned_join_dates.append(resolved_date)
            else:
                missing_resigned_count += 1

    if not join_dates and missing_count == 0:
        return {"ready": True, "evolution": [], "total": 0, "missing_dates_handled": 0}

    min_date = min(join_dates) if join_dates else "20100101"
    min_year = int(min_date[:4])
    if min_year < 2000:
        min_year = 2000

    monthly_counts: dict[str, int] = {}
    monthly_resigned_counts: dict[str, int] = {}
    year_ptr = min_year
    month_ptr = 1
    while year_ptr < current_year or (year_ptr == current_year and month_ptr <= current_month):
        period_str = f"{year_ptr}-{month_ptr:02d}"
        monthly_counts[period_str] = 0
        monthly_resigned_counts[period_str] = 0
        month_ptr += 1
        if month_ptr > 12:
            month_ptr = 1
            year_ptr += 1

    def normalize_period(date_str: str) -> str:
        yr = int(date_str[:4])
        mo = int(date_str[4:6])
        if yr < min_year:
            return f"{min_year}-01"
        if yr > current_year or (yr == current_year and mo > current_month):
            return f"{current_year}-{current_month:02d}"
        return f"{yr}-{mo:02d}"

    for date_value in join_dates:
        period_str = normalize_period(date_value)
        if period_str in monthly_counts:
            monthly_counts[period_str] += 1
        else:
            monthly_counts[f"{min_year}-01"] += 1

    for date_value in resigned_join_dates:
        period_str = normalize_period(date_value)
        if period_str in monthly_resigned_counts:
            monthly_resigned_counts[period_str] += 1
        else:
            monthly_resigned_counts[f"{min_year}-01"] += 1

    first_period = f"{min_year}-01"
    if first_period in monthly_counts:
        monthly_counts[first_period] += missing_count
    if first_period in monthly_resigned_counts:
        monthly_resigned_counts[first_period] += missing_resigned_count

    monthly_stopped_counts = {period: 0 for period in monthly_counts}
    period_list = sorted(monthly_stopped_counts.keys())
    period_key_list = [tuple(map(int, period.split('-'))) for period in period_list]

    for numab in factures_by_numab:
        if not _abonne_in_centre(numab, allowed_communes):
            continue
        state_history = _invoice_state_history_by_period(numab)
        if not state_history:
            continue
        current_state = None
        for period_key, period_str in zip(period_key_list, period_list):
            if period_key in state_history:
                current_state = state_history[period_key]
            if current_state == '20':
                monthly_stopped_counts[period_str] += 1

    evolution = []
    cumulative = 0
    resigned_cumulative = 0
    for period in sorted(monthly_counts.keys()):
        new_regs = monthly_counts[period]
        cumulative += new_regs
        resigned_cumulative += monthly_resigned_counts.get(period, 0)
        evolution.append({
            "period": period,
            "count": cumulative,
            "new_registrations": new_regs,
            "resigned_count": resigned_cumulative,
            "stopped_count": monthly_stopped_counts.get(period, 0),
        })

    return {
        "ready": True,
        "evolution": evolution,
        "total": cumulative,
        "missing_dates_handled": missing_count,
    }


@app.get("/api/subscribers_evolution")
def get_subscribers_evolution(_user: dict = Depends(get_current_user), secteur: str = None, commune: str = None, type_abon: str = None):
    secteur = _enforce_sector(_user, secteur)
    if not is_db_ready or not indexes_ready or len(MEM_ABONNES) == 0:
        return {"ready": False, "evolution": [], "total": 0, "missing_dates_handled": 0}

    if secteur and str(secteur).strip():
        allowed_communes = _commune_codcoms_for_centre(secteur)
    else:
        allowed_communes = _commune_codcoms_for_user_sectors(_user)

    cache_key = _evolution_cache_key(secteur, commune, type_abon, allowed_communes)
    cached = _subscribers_evolution_cache.get(cache_key)
    if cached is not None:
        return cached

    result = _compute_subscribers_evolution(secteur, commune, type_abon, allowed_communes=allowed_communes)
    _subscribers_evolution_cache[cache_key] = result
    return result


class DataDirUpdate(BaseModel):
    data_dir: str


@app.get("/api/data_dir")
def get_data_dir_settings(_user: dict = Depends(get_current_user)):
    """Chemin actuel du dossier EPEOR (DBF) et diagnostic."""
    abonne_path = resolve_dbf_path("ABONNE.DBF")
    primary_ok = os.path.isfile(abonne_path) and os.path.getsize(abonne_path) >= 100
    dir_ok = os.path.isdir(DATA_DIR)
    needs_configuration = (not dir_ok) or (not primary_ok)
    return {
        "data_dir": DATA_DIR,
        "data_dir_exists": dir_ok,
        "primary_source_ready": primary_ok,
        "needs_configuration": needs_configuration,
        "dbf_count": _count_dbf_files(),
        "diagnostic": diagnose_data_dir(),
        "locked_by_env": _env_overrides_data_dir(),
        "config_path": CONFIG_PATH,
        "is_db_ready": is_db_ready,
        "loading_status": db_loading_status,
        "data_quality": _data_load_diagnostics_payload(),
    }


@app.post("/api/data_dir")
def update_data_dir_settings(body: DataDirUpdate, current_user: dict = Depends(get_current_user)):
    """Change le dossier des données, enregistre la config et recharge les DBF."""
    global DATA_DIR, is_db_ready, cached_dashboard_stats, indexes_ready, _load_retry_count, db_loading_status

    if _AUTH_ENABLED and not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")

    if _env_overrides_data_dir():
        return {
            "status": "error",
            "message": (
                "Le chemin est imposé par la variable d'environnement EPEOR_DATA_DIR. "
                "Modifiez-la dans start.bat ou les variables système, puis redémarrez le backend."
            ),
            "data_dir": DATA_DIR,
            "locked_by_env": True,
        }

    ok, err = _validate_data_dir(body.data_dir)
    if not ok:
        return {"status": "error", "message": err, "data_dir": DATA_DIR}

    new_dir = _normalize_data_dir(body.data_dir)
    changed = new_dir != DATA_DIR
    DATA_DIR = new_dir

    cfg = _read_config_file()
    if not isinstance(cfg, dict):
        cfg = {}
    cfg["data_dir"] = DATA_DIR
    _save_config_file(cfg)
    print(f"[INFO] Dossier données EPEOR défini sur : {DATA_DIR}")

    is_db_ready = False
    cached_dashboard_stats = None
    indexes_ready = False
    _load_retry_count = 0
    db_loading_status = "Changement de dossier données — rechargement..."
    if changed:
        clear_cache_directory()
    threading.Thread(target=load_all_data_to_memory, daemon=True).start()

    return {
        "status": "success",
        "message": "Dossier enregistré. Rechargement des données en cours...",
        "data_dir": DATA_DIR,
        "changed": changed,
    }


@app.post("/api/reload_data")
def reload_data_endpoint(current_user: dict = Depends(get_current_user)):
    """Force un rechargement des données en mémoire."""
    if _AUTH_ENABLED and not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")

    global is_db_ready, cached_dashboard_stats, indexes_ready, _load_retry_count, db_loading_status
    is_db_ready = False
    cached_dashboard_stats = None
    indexes_ready = False
    _load_retry_count = 0
    db_loading_status = "Rechargement demandé..."
    threading.Thread(target=load_all_data_to_memory, daemon=True).start()
    return {"status": "started", "message": "Rechargement des données en cours...", "data_dir": DATA_DIR}

@app.get("/api/unites_settings")
def get_unites_settings(_user: dict = Depends(get_current_user)):
    try:
        if not is_db_ready:
            return []
        unites_list = []
        for r_unite in MEM_UNITES:
            code_unite = str(r_unite.get('UNITE', '')).strip()
            denom = str(r_unite.get('DENOM', '')).strip()
            adr = str(r_unite.get('ADR', '')).strip()
            tel = str(r_unite.get('TEL', '')).strip()
            identfisc = str(r_unite.get('IDENTFISC', '')).strip()
            nartfisc = str(r_unite.get('NARTFISC', '')).strip()
            ncompte = str(r_unite.get('NCOMPTE', '')).strip()
            dombanq = str(r_unite.get('DOMBANQ', '')).strip()

            sectors_list = []
            for r_tab in MEM_TABCODES:
                code_affec = str(r_tab.get('CODE_AFFEC', '')).strip()
                if code_affec.startswith('S'):
                    sec_unite = str(r_tab.get('UNITE', '')).strip()
                    if sec_unite == code_unite or sec_unite.lstrip('0') == code_unite.lstrip('0'):
                        sectors_list.append({
                            "code": code_affec[1:],
                            "libelle": str(r_tab.get('LIBELLE', '')).strip(),
                            "unite": sec_unite
                        })
            
            sectors_list.sort(key=lambda x: x["code"])

            unites_list.append({
                "code": code_unite,
                "denom": denom,
                "adresse": adr,
                "telephone": tel,
                "identfisc": identfisc,
                "nartfisc": nartfisc,
                "ncompte": ncompte,
                "dombanq": dombanq,
                "sectors": sectors_list
            })
        return unites_list
    except Exception as e:
        return {"error": str(e)}

@app.get("/search")
def search_subscribers(
    _user: dict = Depends(get_current_user),
    query: str = None,
    q: str = None,
    numab: str = None,
    raisoc: str = None,
    adresse: str = None,
    bloc: str = None,
    ndom: str = None,
    tournee: str = None,
    numser: str = None,
    cheque: str = None,
    secteur: str = None,
    etatcpt: str = None,
):
    search_term = query or q
    field_terms = tuple(
        (field, _normalize_search_text(value))
        for field, value in (
            ('numab_lower', numab),
            ('raisoc_lower', raisoc),
            ('adresse_lower', adresse),
            ('bloc_lower', bloc),
            ('ndom_lower', ndom),
            ('tournee_lower', tournee),
            ('numser_lower', numser),
            ('payment_references_lower', cheque),
        )
        if value and _normalize_search_text(value)
    )
    if (not search_term or len(search_term.strip()) < 2) and not field_terms:
        return []

    allowed_sectors = None
    if _AUTH_ENABLED and not _user.get("is_admin"):
        allowed_sectors = _normalize_allowed_sectors(_user.get("allowed_sectors"))
    try:
        search_terms = [
            _normalize_search_text(term)
            for term in (search_term or '').split(",")
            if term.strip()
        ]
        search_terms = [term for term in search_terms if term]
        if not search_terms and not field_terms:
            return []
        etatcpt_filter = _normalize_search_text(etatcpt)
        allowed_sectors_key = (
            tuple(sorted(allowed_sectors)) if allowed_sectors is not None else None
        )
        secteur_filter = str(secteur).strip().zfill(2) if secteur and secteur.strip() else None
        cache_key = (
            tuple(search_terms),
            allowed_sectors_key,
            secteur_filter,
            etatcpt_filter,
            field_terms,
        )
        return _cached_search_results(
            cache_key,
            tuple(search_terms),
            allowed_sectors_key,
            secteur_filter,
            etatcpt_filter,
            field_terms,
        )
    except Exception as e:
        return {"error": str(e)}

@app.get("/subscribers")
def get_subscribers(_user: dict = Depends(get_current_user), quartier: str = None, etat: str = None, secteur: str = None, typabon: str = None, commune: str = None):
    secteur = _enforce_sector(_user, secteur)
    if not quartier and typabon is None and not commune:
        return {"error": "Missing parameters"}
    
    try:
        type_map = {}
        etat_map = {}
        for code_affec, r in tabcodes_by_code.items():
            libelle = str(r.get('LIBELLE', '')).strip()
            if code_affec.startswith('T'):
                type_map[code_affec[1:]] = libelle
            elif code_affec.startswith('E'):
                etat_map[code_affec[1:]] = libelle

        if secteur and str(secteur).strip():
            allowed_communes = _commune_codcoms_for_centre(secteur)
        else:
            allowed_communes = _commune_codcoms_for_user_sectors(_user)

        candidate_lists = []
        if quartier and abonnes_by_quartier:
            candidate_lists.append(abonnes_by_quartier.get(str(quartier), []))
        if commune and abonnes_by_commune:
            candidate_lists.append(abonnes_by_commune.get(str(commune).strip(), []))
        if typabon is not None and abonnes_by_typabon:
            target_typabon = "" if typabon == "__EMPTY__" else str(typabon).strip()
            candidate_lists.append(abonnes_by_typabon.get(target_typabon, []))

        records_to_scan = min(candidate_lists, key=len) if candidate_lists else MEM_ABONNES
        results = []
        for record in records_to_scan:
            numab = str(record.get('NUMAB', '')).strip()
            prefix = numab[:2]
            
            # Filter by Quartier when requested; omitting it allows filtered
            # nominative lists across the selected sector.
            if quartier and prefix != quartier:
                continue

            codcom = _abonne_codcom(numab)
            if commune and codcom != str(commune).strip():
                continue

            # Filtre centre : commune géographique (COMMUNE.SECTEUR)
            if not _abonne_in_centre(numab, allowed_communes):
                continue
                
            # Filter by ETATCPT
            abonment_info = abonments_by_numab.get(numab, {})
            state = abonment_info.get('ETATCPT')
            if etat and etat.lower() != 'all' and state != etat:
                continue

            t_code = str(record.get('TYPABON', '')).strip()
            if typabon is not None and t_code != ("" if typabon == "__EMPTY__" else str(typabon).strip()):
                continue
            type_label = type_map.get(t_code, f"Autre ({t_code})" if t_code else "Inconnu")
            
            raisoc = str(record.get('RAISOC', '')).strip()
            nom = str(record.get('NOM', '')).strip()
            display_name = raisoc if raisoc else nom
            if not display_name:
                display_name = "Nom inconnu"
                
            codrue = str(record.get('CODRUE', '')).strip()
            street_rec = rues_by_codrue.get(codrue)
            adresse = street_rec.get('NOUVNOM', '') if street_rec else (f"Code: {codrue}" if codrue else "")
            
            bloc = str(record.get('BLOC', '')).strip()
            ndom = str(record.get('NDOM', '')).strip()
            numordre = str(record.get('NUMORDRE', '')).strip()
            numser   = abonment_info.get('NUMSER', '---')
            etatcpt  = abonment_info.get('ETATCPT', '')
            tournee  = str(record.get('TOURNEE', '')).strip()
            etat_label = etat_map.get(etatcpt, etatcpt if etatcpt else '—')
            
            sub_invoices = factures_by_numab.get(numab, [])
            latest_invoice = _latest_invoice_record(sub_invoices)
            raw_nouvelx = latest_invoice.get('NOUVELX') if latest_invoice else 0
            try:
                nouvelx = float(raw_nouvelx) if raw_nouvelx is not None else 0
            except:
                nouvelx = 0

            consecutive_etat20 = count_consecutive_etatcpt(sub_invoices, '20')
            consecutive_etat30 = count_consecutive_etatcpt(sub_invoices, '30')
                
            results.append({
                "numab":      numab,
                "name":       display_name,
                "type":       type_label,
                "typabon":    t_code,
                "numser":     numser,
                "etatcpt":    etatcpt,
                "etat_label": etat_label,
                "adresse":    adresse,
                "bloc":       bloc,
                "ndom":       ndom,
                "tournee":    tournee,
                "numordre":   numordre,
                "nouvelx":    nouvelx,
                "consecutive_etat20": consecutive_etat20,
                "consecutive_etat30": consecutive_etat30,
            })
            
        return results
    except Exception as e:
        return {"error": str(e)}

@app.get("/institution_subscribers")
def get_institution_subscribers(_user: dict = Depends(get_current_user), secteur: str = None):
    secteur = _enforce_sector(_user, secteur)
    if not is_db_ready:
        return {"status": "loading", "message": db_loading_status, "ready": False}

    try:
        allowed_communes = (
            _commune_codcoms_for_centre(secteur)
            if secteur
            else _commune_codcoms_for_user_sectors(_user)
        )
        commune_map = _commune_map_for_user_sectors(_user)
        if secteur:
            commune_map = _commune_map_for_centre(secteur)

        rows = []
        for link in MEM_ABINSTIT:
            numab = str(link.get('NUMAB', '') or '').strip()
            numab_key = numab.upper()
            if not numab_key:
                continue
            if not is_valid_institution_link(link):
                continue

            codcom = _abonne_codcom(numab)
            if allowed_communes is not None and codcom not in allowed_communes:
                continue

            abonne = abonnes_by_numab.get(numab_key)
            if not abonne:
                continue

            codinstit = str(link.get('CODINSTIT', '') or '').strip()
            inst_rec = resolve_instit_record(codinstit, str(link.get('UNITE', '') or '').strip())
            if not inst_rec:
                continue

            abonment = abonments_by_numab.get(numab_key, {})
            typabon = str(abonne.get('TYPABON', '') or '').strip()
            etatcpt = str(abonment.get('ETATCPT', '') or '').strip()
            name = str(link.get('RAISOC', '') or abonne.get('RAISOC', '') or abonne.get('NOM', '') or '').strip()
            if not name:
                name = 'Nom inconnu'
            latest_invoice = _latest_invoice_record(factures_by_numab.get(numab_key, []))
            raw_nouvelx = latest_invoice.get('NOUVELX') if latest_invoice else 0
            try:
                nouvelx = float(raw_nouvelx) if raw_nouvelx is not None else 0
            except (TypeError, ValueError):
                nouvelx = 0

            rows.append({
                "numab": numab,
                "name": name,
                "type": resolve_typabon_label(typabon),
                "typabon": typabon,
                "numser": str(abonment.get('NUMSER', '') or '').strip() or '—',
                "etatcpt": etatcpt,
                "etat_label": resolve_etatcpt_label(etatcpt),
                "adresse": resolve_rue_adresse(abonne),
                "bloc": str(abonne.get('BLOC', '') or '').strip() or '—',
                "ndom": str(abonne.get('NDOM', '') or '').strip() or '—',
                "tournee": str(abonne.get('TOURNEE', '') or '').strip() or '—',
                "numordre": str(abonne.get('NUMORDRE', '') or '').strip() or '—',
                "nouvelx": nouvelx,
                "codcom": codcom,
                "commune_name": commune_map.get(codcom) or str(communes_by_code.get(codcom, {}).get('LIBCOM', '')).strip() or f"Commune {codcom}",
                "codinstit": codinstit,
                "lib_instit": str(inst_rec.get('LIBINSTIT', '') or '').strip() or '—',
            })

        return rows
    except Exception as e:
        return {"error": str(e)}

@app.get("/subscriber_network")
def get_subscriber_network(_user: dict = Depends(get_current_user), secteur: str = None):
    secteur = _enforce_sector(_user, secteur)
    if not is_db_ready:
        return {"status": "loading", "message": db_loading_status, "ready": False}

    try:
        allowed_numabs = _secteur_numabs_set_for_user(_user, secteur)
        commune_map = _commune_map_for_centre(secteur) if secteur else _commune_map_for_user_sectors(_user)

        rows = []
        for record in MEM_ABONNES:
            numab = str(record.get("NUMAB", "") or "").strip()
            numab_key = numab.upper()
            if not numab_key or (allowed_numabs is not None and numab_key not in allowed_numabs):
                continue

            codcom = _abonne_codcom(numab)
            raison_sociale = str(record.get("RAISOC", "") or "").strip()
            name = raison_sociale or str(record.get("NOM", "") or "").strip() or "Nom inconnu"
            typabon = str(record.get("TYPABON", "") or "").strip()
            abonment_info = abonments_by_numab.get(numab_key, {})
            etatcpt = str(abonment_info.get("ETATCPT") or "").strip()
            etat_record = tabcodes_by_code.get("E" + etatcpt, {})
            latest_invoices = factures_by_numab.get(numab_key, [])
            latest_invoice = _latest_invoice_record(latest_invoices)
            latest_payment_date = _parse_payment_date(latest_invoice.get("DATREG")) if latest_invoice else None
            invoice_status = (
                "inconnue" if latest_invoice is None
                else "payee" if latest_payment_date is not None and latest_payment_date <= date.today()
                else "impayee"
            )
            meter_status = {
                "20": "en_marche",
                "40": "resilie",
                "41": "non_branche",
            }.get(etatcpt, "a_arret" if etatcpt else "inconnu")
            rows.append({
                "numab": numab,
                "name": name,
                "raison_sociale": raison_sociale,
                "codcom": codcom,
                "commune": commune_map.get(codcom) or str(communes_by_code.get(codcom, {}).get("LIBCOM", "")).strip() or f"Commune {codcom}",
                "typabon": typabon,
                "type_abonne": resolve_typabon_label(typabon),
                "adresse": resolve_rue_adresse(record),
                "bloc": str(record.get("BLOC", "") or "").strip(),
                "ndom": str(record.get("NDOM", "") or "").strip(),
                "tournee": str(record.get("TOURNEE", "") or "").strip(),
                "etatcpt": etatcpt,
                "etat_label": str(etat_record.get("LIBELLE") or "").strip() or etatcpt or "Inconnu",
                "statut_compteur": meter_status,
                "statut_facture": invoice_status,
                "date_derniere_facture": str(latest_invoice.get("DATFACT") or "").strip() if latest_invoice else "",
                "date_dernier_paiement": latest_payment_date.isoformat() if latest_payment_date else "",
            })
        return rows
    except Exception as e:
        return {"error": str(e)}

def get_official_ca(period_name: str):
    """Scans PROV*.DBF files to find official CA for a given period"""
    try:
        files = [f for f in os.listdir(DATA_DIR) if f.startswith("PROV") and f.endswith(".DBF")]
        for f in sorted(files, reverse=True):
            table = load_dbf(f, load_all=True)
            if table is None: continue
            
            first = next(iter(table))
            p_compta = str(first.get('PER_COMPTA', '')).strip()
            
            if period_name.lower() in p_compta.lower() or p_compta.lower() in period_name.lower():
                res = {"ca_eau": 0.0, "rfa": 0.0, "assainis": 0.0, "tva": 0.0}
                for r in table:
                    if r.get('IMPUTATION') == 'Exercice/Total.':
                        res["ca_eau"] = float(r.get('M_TTC') or 0)
                        res["rfa"] = float(r.get('RFA') or 0)
                        res["assainis"] = float(r.get('TOTAL_ASS') or 0)
                        res["tva"] = float(r.get('TVA_EAU', 0)) + float(r.get('TVARFA', 0)) + float(r.get('TVAASS', 0))
                        return res
    except:
        pass
    return None


def _sum_distribu_produced_volume(
    start_date: str | None,
    end_date: str | None,
    secteur: str | None = None,
) -> float:
    """Sum water volumes produced from DISTRIBU.DBF for the selected period."""
    try:
        rows = load_dbf("DISTRIBU.DBF", load_all=True)
        if rows is None:
            return 0.0

        period_start = str(start_date or "").strip()
        period_end = str(end_date or "").strip()
        selected_sector = str(secteur or "").strip().zfill(2)
        total = 0.0

        for row in rows:
            mois = str(row.get("MOIS") or "").strip()
            saisie = str(row.get("DATSAISIE") or "").strip()
            period_key = mois if len(mois) >= 6 else saisie[:6] if len(saisie) >= 6 else ""
            if period_start and period_key and period_key < period_start[:6]:
                continue
            if period_end and period_key and period_key > period_end[:6]:
                continue
            if period_start and len(period_start) == 8 and saisie and saisie < period_start:
                continue
            if period_end and len(period_end) == 8 and saisie and saisie > period_end:
                continue

            row_sector = str(row.get("SECTEUR") or "").strip().zfill(2)
            if selected_sector and row_sector and row_sector != selected_sector:
                continue

            field_name = "VOL_SECT" if selected_sector and row.get("VOL_SECT") is not None else "VOLUME"
            try:
                total += float(row.get(field_name) or 0)
            except (TypeError, ValueError):
                continue
        return round(total, 2)
    except Exception:
        return 0.0


def _collect_forfait_records_from_abonments(
    abonments: dict[str, dict],
    abonnes: dict[str, dict],
    secteur: str | None = None,
    progress_callback: Callable[[int, int], None] | None = None,
) -> list[dict]:
    """Collecte les abonnés forfait à partir de ABONMENT.DBF, où ETATCPT='20'."""
    secteur_zfill = str(secteur).strip().zfill(2) if secteur else None
    records: list[dict] = []

    total = len(abonments)
    for processed, (numab, abonment) in enumerate(abonments.items(), start=1):
        if progress_callback:
            progress_callback(processed, total)
        etatcpt = str(abonment.get('ETATCPT') or '').strip()
        if etatcpt != '20':
            continue

        abonne = abonnes.get(numab)
        if not abonne:
            continue

        centre = str(abonne.get('SECTEUR') or abonment.get('CENTRE') or '').strip().zfill(2)
        if secteur_zfill is not None and centre != secteur_zfill:
            continue

        typabon = str(abonne.get('TYPABON') or abonment.get('TYPABON') or '').strip()
        if not typabon:
            continue

        records.append({
            'NUMAB': str(numab).strip().upper(),
            'TYPABON': typabon,
            'CENTRE': centre,
        })

    return records


def get_forfait_date_bounds(target_date_str: str) -> tuple[str | None, str | None]:
    import calendar
    if not target_date_str or len(target_date_str) != 8 or not target_date_str.isdigit():
        return None, None
    try:
        y = int(target_date_str[:4])
        m = int(target_date_str[4:6])
        
        # 1. Lower bound (end of previous quarter)
        if m in [1, 2, 3]:
            prev_q_y = y - 1
            prev_q_m = 12
        elif m in [4, 5, 6]:
            prev_q_y = y
            prev_q_m = 3
        elif m in [7, 8, 9]:
            prev_q_y = y
            prev_q_m = 6
        else:
            prev_q_y = y
            prev_q_m = 9
        _, prev_q_last_day = calendar.monthrange(prev_q_y, prev_q_m)
        lower_bound = f"{prev_q_y:04d}{prev_q_m:02d}{prev_q_last_day:02d}"

        # 2. Upper bound (max of next_month_end and quarter_end)
        next_m_y = y
        next_m_m = m + 1
        if next_m_m > 12:
            next_m_y += 1
            next_m_m = 1
        _, next_m_last_day = calendar.monthrange(next_m_y, next_m_m)
        next_month_end = f"{next_m_y:04d}{next_m_m:02d}{next_m_last_day:02d}"

        is_q_end = (m in [3, 6, 9, 12])
        if is_q_end:
            if m == 3:
                q_y, q_m = y, 6
            elif m == 6:
                q_y, q_m = y, 9
            elif m == 9:
                q_y, q_m = y, 12
            else:
                q_y, q_m = y + 1, 3
        else:
            if m in [1, 2]:
                q_y, q_m = y, 3
            elif m in [4, 5]:
                q_y, q_m = y, 6
            elif m in [7, 8]:
                q_y, q_m = y, 9
            else:
                q_y, q_m = y, 12
                
        _, q_last_day = calendar.monthrange(q_y, q_m)
        quarter_end = f"{q_y:04d}{q_m:02d}{q_last_day:02d}"

        upper_bound = max(next_month_end, quarter_end)
        
        return lower_bound, upper_bound
    except Exception:
        return None, None


_CREANCE_PROGRESS_STEPS = [
    "Indexation des factures",
    "Comptage des abonnés actifs",
    "Comptage des abonnés au forfait",
    "Détection des abonnés sans compteur",
    "Détection des abonnés résiliés",
    "Consolidation des statuts d'abonnement",
    "Agrégation des indicateurs financiers",
    "Mise en forme des résultats",
    "Calcul de l'historique financier",
    "Ventilation détaillée des créances",
]
_creance_progress_states: dict[str, dict] = {}
_creance_progress_lock = threading.Lock()
_CREANCE_PROGRESS_TTL_SECONDS = 3600


def _purge_creance_progress_states(now: float | None = None) -> None:
    current_time = now if now is not None else time.monotonic()
    expired_ids = [
        progress_id
        for progress_id, state in _creance_progress_states.items()
        if current_time - state["updated_at"] > _CREANCE_PROGRESS_TTL_SECONDS
    ]
    for progress_id in expired_ids:
        del _creance_progress_states[progress_id]


def _create_creance_progress(user_id: int) -> str:
    progress_id = secrets.token_urlsafe(24)
    with _creance_progress_lock:
        _purge_creance_progress_states()
        _creance_progress_states[progress_id] = {
            "user_id": user_id,
            "steps": _CREANCE_PROGRESS_STEPS,
            "step_index": 0,
            "step": "Préparation du calcul...",
            "progress": 0,
            "processed": 0,
            "total": 0,
            "status": "running",
            "updated_at": time.monotonic(),
        }
    return progress_id


def _update_creance_progress(
    progress_id: str | None,
    user_id: int,
    step_index: int,
    progress: int,
    step: str | None = None,
    status: str = "running",
    processed: int | None = None,
    total: int | None = None,
) -> None:
    if not progress_id:
        return
    with _creance_progress_lock:
        state = _creance_progress_states.get(progress_id)
        if not state or state["user_id"] != user_id:
            return
        if step_index < state["step_index"]:
            if status == "running":
                return
            step_index = state["step_index"]
        elif step_index > state["step_index"]:
            state["processed"] = 0
            state["total"] = 0
        state.update({
            "step_index": step_index,
            "step": step or _CREANCE_PROGRESS_STEPS[step_index],
            "progress": max(0, min(100, int(progress))),
            "status": status,
            "updated_at": time.monotonic(),
        })
        if processed is not None:
            state["processed"] = max(0, int(processed))
        if total is not None:
            state["total"] = max(0, int(total))


def _report_creance_loop_progress(
    progress_id: str | None,
    user_id: int,
    step_index: int,
    processed: int,
    total: int,
    progress_start: int = 0,
    progress_end: int = 100,
) -> None:
    if total <= 0:
        _update_creance_progress(
            progress_id,
            user_id,
            step_index,
            progress_end,
            processed=processed,
            total=total,
        )
        return
    interval = max(1, total // 100)
    if processed == total or processed % interval == 0:
        _update_creance_progress(
            progress_id,
            user_id,
            step_index,
            round(progress_start + (processed / total) * (progress_end - progress_start)),
            processed=processed,
            total=total,
        )


@app.post("/creance/progress")
def start_creance_progress(_user: dict = Depends(get_current_user)):
    progress_id = _create_creance_progress(_user["id"])
    with _creance_progress_lock:
        state = dict(_creance_progress_states[progress_id])
    state.pop("user_id", None)
    state.pop("updated_at", None)
    return {"progress_id": progress_id, **state}


@app.get("/creance/progress/{progress_id}")
def get_creance_progress(progress_id: str, _user: dict = Depends(get_current_user)):
    with _creance_progress_lock:
        _purge_creance_progress_states()
        state = _creance_progress_states.get(progress_id)
        if not state or state["user_id"] != _user["id"]:
            raise HTTPException(status_code=404, detail="Suivi de calcul introuvable")
        payload = dict(state)
    payload.pop("user_id", None)
    payload.pop("updated_at", None)
    return payload


def _commune_items_for_period_invoices(
    commune_map: dict[str, str], invoice_commune_codes: set[str]
) -> list[tuple[str, str]]:
    return [
        (code, label)
        for code, label in commune_map.items()
        if code in invoice_commune_codes
    ]


@app.get("/creance")
def get_creance(_user: dict = Depends(get_current_user), 
    start_date: str = None,
    end_date: str = None,
    hist_type: str = "monthly_12",
    hist_start: str = None,
    hist_end: str = None,
    secteur: str = None,
    progress_id: str | None = None,
):
    secteur = _enforce_sector(_user, secteur)
    progress_user_id = int(_user.get("id", 0))
    _update_creance_progress(progress_id, progress_user_id, 0, 0)
    try:
        # Build period name for PROV lookup
        months_fr = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"]
        period_label = ""
        if start_date and len(start_date) >= 6:
            year = start_date[:4]
            month_idx = int(start_date[4:6]) - 1
            if 0 <= month_idx < 12:
                period_label = f"Mois de {months_fr[month_idx]} {year}"
        
        official = get_official_ca(period_label) if period_label else None

        # Build commune map: CODCOM -> label, filtered by sector if provided
        if secteur and str(secteur).strip():
            commune_map = _commune_map_for_centre(secteur)
        else:
            commune_map = _commune_map_for_user_sectors(_user)

        total_ca_eau        = 0.0
        total_ca_prestation = 0.0
        total_volume_facture = 0.0
        total_creance       = 0.0
        total_creance_eau_period = 0.0
        total_creance_resilie = 0.0
        total_recouvre      = 0.0
        total_ca_recouvre   = 0.0
        commune_ca          = {}   # codcom -> {ca_eau, ca_prestation, creance, recouvre, ca_recouvre}
        type_ca             = {}   # typabon -> {label, ca_eau, ca_prestation, creance, recouvre, ca_recouvre}
        commune_type_ca     = {}   # codcom -> {cat_key -> {section, ordre, type_code, label, ca_eau, ca_prestation, creance, recouvre, ca_recouvre}}
        raw_type_ca         = {}   # type -> {creance, count}
        invoice_commune_codes = set()

        EMPTY_DATE_VALUES = {'', '        ', '19000101', '00000000', None}
        target_date = end_date if end_date else '99991231'

        secteur_numabs = _secteur_numabs_set(secteur)
        # Precompute active subscribers count inspired by SQL:
        # Select CENTRE, Min(DATFACT) as Min_DATFACT, NUMAB From FACTURES.DBF
        # Where TYPABON <> ''
        # Group By CENTRE, NUMAB, TYPABON
        # Having Min(DATFACT) <= target_date
        min_datfact_map = {}
        facture_count = len(MEM_FACTURES)
        _update_creance_progress(
            progress_id,
            progress_user_id,
            0,
            0,
            "Indexation des factures",
        )
        _report_creance_loop_progress(
            progress_id, progress_user_id, 0, 0, facture_count
        )
        for processed, r in enumerate(MEM_FACTURES, start=1):
            numab = str(r.get('NUMAB') or '').strip().upper()
            typabon = str(r.get('TYPABON') or '').strip()
            centre = str(r.get('CENTRE') or '').strip().zfill(2)
            datfact = str(r.get('DATFACT') or '').strip()
            
            if numab and typabon and datfact and len(datfact) == 8 and datfact.isdigit():
                key = (centre, numab, typabon)
                if key not in min_datfact_map or datfact < min_datfact_map[key]:
                    min_datfact_map[key] = datfact
            _report_creance_loop_progress(
                progress_id, progress_user_id, 0, processed, facture_count
            )

        sub_counts_commune_type = {}  # (codcom, cat_key) -> set((numab, typabon))
        sub_counts_type = {}          # cat_key -> set((numab, typabon))
        sub_counts_commune = {}       # codcom -> set((numab, typabon))
        sub_counts_global = set()     # set((numab, typabon))

        # Forfait (à l'arrêt) parallel counters
        forfait_counts_commune_type = {}  # (codcom, cat_key) -> set((numab, typabon))
        forfait_counts_type = {}          # cat_key -> set((numab, typabon))
        forfait_counts_commune = {}       # codcom -> set((numab, typabon))
        forfait_counts_global = set()     # set((numab, typabon))

        # Sans Compteur (ETATCPT = '30') parallel counters
        sc_counts_commune_type = {}  # (codcom, cat_key) -> set((numab, typabon))
        sc_counts_type = {}          # cat_key -> set((numab, typabon))
        sc_counts_commune = {}       # codcom -> set((numab, typabon))
        sc_counts_global = set()     # set((numab, typabon))

        # Résiliés (ETATCPT = '40') parallel counters
        resigned_counts_commune_type = {}  # (codcom, cat_key) -> set((numab, typabon))
        resigned_counts_type = {}          # cat_key -> set((numab, typabon))
        resigned_counts_commune = {}       # codcom -> set((numab, typabon))
        resigned_counts_global = set()     # set((numab, typabon))

        secteur_zfill = str(secteur).strip().zfill(2) if secteur else None

        active_subscriber_count = len(min_datfact_map)
        _update_creance_progress(
            progress_id,
            progress_user_id,
            1,
            0,
            "Comptage des abonnés actifs",
        )
        _report_creance_loop_progress(
            progress_id,
            progress_user_id,
            1,
            0,
            active_subscriber_count,
        )
        for processed, ((centre, numab, typabon), min_datfact) in enumerate(min_datfact_map.items(), start=1):
            _report_creance_loop_progress(
                progress_id,
                progress_user_id,
                1,
                processed,
                active_subscriber_count,
            )
            # Use secteur_numabs (ABONNES.SECTEUR) for filtering, consistent with the
            # main financial loop. FACTURES.CENTRE can be blank ('00'), which would
            # cause sub_count to be 0 for any selected secteur.
            if secteur_numabs is not None and numab not in secteur_numabs:
                continue
            if min_datfact > target_date:
                continue

            codcom = _abonne_codcom(numab)
            cat_key = _resolve_typabon_category(typabon)
            
            sub_tuple = (numab, typabon)

            if (codcom, cat_key) not in sub_counts_commune_type:
                sub_counts_commune_type[(codcom, cat_key)] = set()
            sub_counts_commune_type[(codcom, cat_key)].add(sub_tuple)
            
            if cat_key not in sub_counts_type:
                sub_counts_type[cat_key] = set()
            sub_counts_type[cat_key].add(sub_tuple)
            
            if codcom not in sub_counts_commune:
                sub_counts_commune[codcom] = set()
            sub_counts_commune[codcom].add(sub_tuple)
            
            sub_counts_global.add(sub_tuple)

        # Count forfait subscribers based on ABONMENT.DBF ETATCPT = '20'
        _update_creance_progress(
            progress_id,
            progress_user_id,
            2,
            0,
            "Comptage des abonnés au forfait",
        )
        _report_creance_loop_progress(
            progress_id, progress_user_id, 2, 0, len(abonments_by_numab)
        )
        winning_forfait_records = _collect_forfait_records_from_abonments(
            abonments_by_numab,
            abonnes_by_numab,
            secteur=secteur,
            progress_callback=lambda processed, total: _report_creance_loop_progress(
                progress_id, progress_user_id, 2, processed, total
            ),
        )

        lower_bound, upper_bound = get_forfait_date_bounds(target_date)
        if not lower_bound or not upper_bound:
            lower_bound = '19000101'
            upper_bound = target_date

        # Count sans compteur subscribers (ETATCPT = '30') using the same priority-based method
        winning_sc_records = []
        factures_by_numab_count = len(factures_by_numab)
        _update_creance_progress(
            progress_id,
            progress_user_id,
            3,
            0,
            "Détection des abonnés sans compteur",
        )
        _report_creance_loop_progress(
            progress_id, progress_user_id, 3, 0, factures_by_numab_count
        )
        for processed, (numab, r_list) in enumerate(factures_by_numab.items(), start=1):
            _report_creance_loop_progress(
                progress_id, progress_user_id, 3, processed, factures_by_numab_count
            )
            candidates = []
            for r in r_list:
                etatcpt = str(r.get('ETATCPT') or '').strip()
                if etatcpt != '30':
                    continue
                datsaisie = str(r.get('DATSAISIE') or '').strip()
                if not (lower_bound <= datsaisie <= upper_bound):
                    continue
                typabon = str(r.get('TYPABON') or '').strip()
                if not typabon:
                    continue
                candidates.append(r)
            
            if candidates:
                def get_prio_key(rec):
                    ds = str(rec.get('DATSAISIE') or '').strip()
                    if ds == target_date:
                        prio = 0
                    elif ds > target_date:
                        prio = 1
                    else:
                        prio = 2
                    return (prio, ds)
                
                winning_rec = min(candidates, key=get_prio_key)
                winning_sc_records.append(winning_rec)

        # Count résiliés subscribers (ETATCPT = '40'):
        # SQL logic:
        #   ABONNE Inner Join ABONMENT (ETATCPT='40')
        #   Left Join FACTURES on NUMAB
        #   Having Max(DATSAISIE) <= target_date OR Max(DATSAISIE) IS NULL
        # "Left Join" means abonnés with NO invoices at all are included (counted as resigned).
        # "IS NULL" means: if the abonné has no valid DATSAISIE, they are still resigned.
        winning_resigned_records = []
        # Iterate over all abonnés with ETATCPT='40' in ABONMENT (not just those with invoices)
        abonment_count = len(abonments_by_numab)
        _update_creance_progress(
            progress_id,
            progress_user_id,
            4,
            0,
            "Détection des abonnés résiliés",
        )
        _report_creance_loop_progress(
            progress_id, progress_user_id, 4, 0, abonment_count
        )
        for processed, (numab, abonment) in enumerate(abonments_by_numab.items(), start=1):
            _report_creance_loop_progress(
                progress_id, progress_user_id, 4, processed, abonment_count
            )
            # Check ETATCPT from ABONMENT
            etatcpt = str(abonment.get('ETATCPT') or '').strip()
            if etatcpt != '40':
                continue
            abonne = abonnes_by_numab.get(numab)
            if not abonne:
                continue

            # Left Join: get invoices if they exist, otherwise treat as NULL
            r_list = factures_by_numab.get(numab, [])
            datsaisies = [str(r.get('DATSAISIE') or '').strip() for r in r_list]
            valid_datsaisies = [ds for ds in datsaisies if len(ds) == 8 and ds.isdigit()]

            if valid_datsaisies:
                max_datsaisie = max(valid_datsaisies)
                # Having Max(DATSAISIE) <= target_date
                if max_datsaisie > target_date:
                    continue
            # else: Max(DATSAISIE) IS NULL → include (Left Join with no invoices)

            # Keep this record for resigned subscriber count
            winning_resigned_records.append({
                'NUMAB': numab,
                'TYPABON': str(abonne.get('TYPABON') or '').strip(),
                'CENTRE': str(abonne.get('SECTEUR') or '').strip()
            })

        status_record_count = (
            len(winning_sc_records)
            + len(winning_resigned_records)
            + len(winning_forfait_records)
        )
        status_processed = 0
        _update_creance_progress(
            progress_id,
            progress_user_id,
            5,
            0,
            "Consolidation des statuts d'abonnement",
        )
        _report_creance_loop_progress(
            progress_id, progress_user_id, 5, 0, status_record_count
        )
        for r in winning_sc_records:
            status_processed += 1
            _report_creance_loop_progress(
                progress_id, progress_user_id, 5, status_processed, status_record_count
            )
            numab = str(r.get('NUMAB') or '').strip().upper()
            typabon = str(r.get('TYPABON') or '').strip()
            
            if secteur_numabs is not None and numab not in secteur_numabs:
                continue

            codcom = _abonne_codcom(numab)
            cat_key = _resolve_typabon_category(typabon)
            
            sub_tuple = (numab, typabon)

            if (codcom, cat_key) not in sc_counts_commune_type:
                sc_counts_commune_type[(codcom, cat_key)] = set()
            sc_counts_commune_type[(codcom, cat_key)].add(sub_tuple)
            
            if cat_key not in sc_counts_type:
                sc_counts_type[cat_key] = set()
            sc_counts_type[cat_key].add(sub_tuple)
            
            if codcom not in sc_counts_commune:
                sc_counts_commune[codcom] = set()
            sc_counts_commune[codcom].add(sub_tuple)
            
            sc_counts_global.add(sub_tuple)

        for r in winning_resigned_records:
            status_processed += 1
            _report_creance_loop_progress(
                progress_id, progress_user_id, 5, status_processed, status_record_count
            )
            numab = str(r.get('NUMAB') or '').strip().upper()
            typabon = str(r.get('TYPABON') or '').strip()
            
            if secteur_numabs is not None and numab not in secteur_numabs:
                continue

            codcom = _abonne_codcom(numab)
            cat_key = _resolve_typabon_category(typabon)
            
            sub_tuple = (numab, typabon)

            if (codcom, cat_key) not in resigned_counts_commune_type:
                resigned_counts_commune_type[(codcom, cat_key)] = set()
            resigned_counts_commune_type[(codcom, cat_key)].add(sub_tuple)
            
            if cat_key not in resigned_counts_type:
                resigned_counts_type[cat_key] = set()
            resigned_counts_type[cat_key].add(sub_tuple)
            
            if codcom not in resigned_counts_commune:
                resigned_counts_commune[codcom] = set()
            resigned_counts_commune[codcom].add(sub_tuple)
            
            resigned_counts_global.add(sub_tuple)

        for r in winning_forfait_records:
            status_processed += 1
            _report_creance_loop_progress(
                progress_id, progress_user_id, 5, status_processed, status_record_count
            )
            numab = str(r.get('NUMAB') or '').strip().upper()
            typabon = str(r.get('TYPABON') or '').strip()
            
            if secteur_numabs is not None and numab not in secteur_numabs:
                continue

            codcom = _abonne_codcom(numab)
            cat_key = _resolve_typabon_category(typabon)
            
            sub_tuple = (numab, typabon)

            if (codcom, cat_key) not in forfait_counts_commune_type:
                forfait_counts_commune_type[(codcom, cat_key)] = set()
            forfait_counts_commune_type[(codcom, cat_key)].add(sub_tuple)
            
            if cat_key not in forfait_counts_type:
                forfait_counts_type[cat_key] = set()
            forfait_counts_type[cat_key].add(sub_tuple)
            
            if codcom not in forfait_counts_commune:
                forfait_counts_commune[codcom] = set()
            forfait_counts_commune[codcom].add(sub_tuple)
            
            forfait_counts_global.add(sub_tuple)

        # Chain all records in memory
        records = itertools.chain(
            ((r, False) for r in MEM_FACTURES),
            ((r, True) for r in MEM_AVOIRS)
        )

        financial_record_count = len(MEM_FACTURES) + len(MEM_AVOIRS)
        _update_creance_progress(
            progress_id,
            progress_user_id,
            6,
            0,
            "Agrégation des indicateurs financiers",
        )
        _report_creance_loop_progress(
            progress_id, progress_user_id, 6, 0, financial_record_count
        )
        for processed, (r, is_avoir) in enumerate(records, start=1):
            _report_creance_loop_progress(
                progress_id,
                progress_user_id,
                6,
                processed,
                financial_record_count,
            )
            numab_r = str(r.get('NUMAB', '') or '').strip().upper()
            if secteur_numabs is not None and numab_r not in secteur_numabs:
                continue

            datsaisie = str(r.get('DATSAISIE') or '').strip()
            datreg  = str(r.get('DATREG') or '').strip()
            
            # 1. Activity filters
            is_in_saisie = True
            if start_date and datsaisie < start_date:
                is_in_saisie = False
            if end_date and datsaisie > end_date:
                is_in_saisie = False

            is_in_reg = True
            if datreg in EMPTY_DATE_VALUES:
                is_in_reg = False
            else:
                if start_date and datreg < start_date:
                    is_in_reg = False
                if end_date and datreg > end_date:
                    is_in_reg = False

            # 2. "Créance arrêtée" condition
            is_creance_arretee = False
            if not is_avoir:
                if datsaisie and datsaisie <= target_date:
                    if datreg in EMPTY_DATE_VALUES or datreg > target_date:
                        is_creance_arretee = True
            else:
                datanul = str(r.get('DATANUL') or '').strip()
                if datsaisie and datsaisie <= target_date:
                    if datanul and datanul > target_date:
                        if datreg in EMPTY_DATE_VALUES or datreg > target_date:
                            is_creance_arretee = True

            # Skip if doesn't match any criteria
            if not is_in_saisie and not is_in_reg and not is_creance_arretee:
                continue

            tp = str(r.get('TYPE') or '').strip()
            periode = str(r.get('PERIODE') or '').strip()
            monttc  = float(r.get('MONTTC') or 0)
            timbre  = float(r.get('TIMBRE') or 0)
            
            numab   = str(r.get('NUMAB', '') or '').strip()
            typabon = str(r.get('TYPABON', '') or '').strip()
            codcom  = _abonne_codcom(numab)

            if not is_avoir and is_in_saisie and len(datsaisie) == 8 and datsaisie.isdigit():
                invoice_commune_codes.add(codcom)

            # Category determination
            section = None
            ordre = 0
            type_code = tp
            categorie = ""

            if tp == 'E':
                section = 'EAU'
                type_code = 'E'
                if typabon == '15':
                    ordre = 5
                    categorie = 'VENTE EN GROS'
                elif '10' <= typabon <= '19':
                    ordre = 1
                    categorie = 'MENAGES'
                elif '20' <= typabon <= '29':
                    ordre = 2
                    categorie = 'ADMINISTRATIONS'
                elif '30' <= typabon <= '39':
                    ordre = 3
                    categorie = 'SERVICES'
                elif '40' <= typabon <= '49':
                    ordre = 4
                    categorie = 'INDUSTRIE & TOURISME'
                else:
                    ordre = 6
                    categorie = f'AUTRE EAU ({typabon})'
            elif tp == 'C' and periode == '0002':
                section = 'EAU'
                ordre = 7
                type_code = 'C'
                categorie = 'E/CITERNE'
            elif tp == '6':
                section = 'EAU'
                ordre = 9
                type_code = '6'
                categorie = 'E/MANQUE A GAGNER'
            elif tp != '':
                section = 'PRESTATIONS'
                ordre = 100
                cl_design = classe_map.get((tp, '****'), tp)
                cs_design = classe_map.get((tp, periode), periode)
                categorie = f"{cl_design} / {cs_design}"

            cat_key = (section, ordre, type_code, categorie)
            
            # Aggregation logic
            if codcom not in commune_ca:
                commune_ca[codcom] = {
                    "ca_eau": 0.0,
                    "ca_prestation": 0.0,
                    "creance": 0.0,
                    "creance_resilie": 0.0,
                    "creance_eau": 0.0,
                    "creance_prestation": 0.0,
                    "recouvre": 0.0,
                    "recouvre_eau": 0.0,
                    "recouvre_prestation": 0.0,
                    "ca_recouvre": 0.0,
                    "ca_recouvre_eau": 0.0,
                    "ca_recouvre_prestation": 0.0
                }
            if codcom not in commune_type_ca:
                commune_type_ca[codcom] = {}
            if section and cat_key not in commune_type_ca[codcom]:
                commune_type_ca[codcom][cat_key] = {"section": section, "ordre": ordre, "type_code": type_code, "label": categorie, "ca_eau": 0.0, "ca_prestation": 0.0, "creance": 0.0, "creance_resilie": 0.0, "recouvre": 0.0, "ca_recouvre": 0.0}
            if section and cat_key not in type_ca:
                type_ca[cat_key] = {"section": section, "ordre": ordre, "type_code": type_code, "label": categorie, "ca_eau": 0.0, "ca_prestation": 0.0, "creance": 0.0, "creance_resilie": 0.0, "recouvre": 0.0, "ca_recouvre": 0.0}

            # CA logic (within range)
            if is_in_saisie:
                if not is_avoir:
                    if tp in ['E', 'C', '6']:
                        try:
                            total_volume_facture += float(r.get('QTE') or 0)
                        except (TypeError, ValueError):
                            pass
                    if tp in ['E', 'C', '6']:
                        total_ca_eau += monttc
                        commune_ca[codcom]["ca_eau"] += monttc
                        if section:
                            type_ca[cat_key]["ca_eau"] += monttc
                            commune_type_ca[codcom][cat_key]["ca_eau"] += monttc
                    else:
                        total_ca_prestation += monttc
                        commune_ca[codcom]["ca_prestation"] += monttc
                        if section:
                            type_ca[cat_key]["ca_prestation"] += monttc
                            commune_type_ca[codcom][cat_key]["ca_prestation"] += monttc

            # Recouvrement logic (within range)
            if is_in_reg and not is_avoir:
                m_rec = monttc + timbre
                total_recouvre += m_rec
                commune_ca[codcom]["recouvre"] += m_rec
                if section == 'EAU':
                    commune_ca[codcom]["recouvre_eau"] += m_rec
                else:
                    commune_ca[codcom]["recouvre_prestation"] += m_rec
                if section:
                    type_ca[cat_key]["recouvre"] += m_rec
                    commune_type_ca[codcom][cat_key]["recouvre"] += m_rec

            # CA Recouvré logic (portion of current water CA that is paid by target_date)
            if is_in_saisie and not is_avoir and tp in ('E', 'C', '6'):
                is_paid = datreg not in EMPTY_DATE_VALUES and datreg <= target_date
                if is_paid:
                    total_ca_recouvre += monttc
                    commune_ca[codcom]["ca_recouvre"] += monttc
                    if section == 'EAU':
                        commune_ca[codcom]["ca_recouvre_eau"] += monttc
                    else:
                        commune_ca[codcom]["ca_recouvre_prestation"] += monttc
                    if section:
                        type_ca[cat_key]["ca_recouvre"] += monttc
                        commune_type_ca[codcom][cat_key]["ca_recouvre"] += monttc

            # Créance arrêtée logic
            if is_creance_arretee:
                total_creance += monttc
                if not is_avoir and section == 'EAU' and is_in_saisie:
                    total_creance_eau_period += monttc
                commune_ca[codcom]["creance"] += monttc
                if section == 'EAU':
                    commune_ca[codcom]["creance_eau"] += monttc
                else:
                    commune_ca[codcom]["creance_prestation"] += monttc
                if section:
                    type_ca[cat_key]["creance"] += monttc
                    commune_type_ca[codcom][cat_key]["creance"] += monttc
                
                if tp not in raw_type_ca:
                    raw_type_ca[tp] = {"creance": 0.0, "count": 0}
                raw_type_ca[tp]["creance"] += monttc
                raw_type_ca[tp]["count"] += 1

                # Créance résilié : même condition + ETATCPT='40' dans ABONMENT
                abonment_rec = abonments_by_numab.get(numab_r)
                etatcpt = str(abonment_rec.get('ETATCPT') or '').strip() if abonment_rec else ''
                if etatcpt == '40':
                    total_creance_resilie += monttc
                    commune_ca[codcom]["creance_resilie"] += monttc
                    if section:
                        type_ca[cat_key]["creance_resilie"] += monttc
                        commune_type_ca[codcom][cat_key]["creance_resilie"] += monttc

        # Format communes
        commune_items = _commune_items_for_period_invoices(
            commune_map, invoice_commune_codes
        )
        format_work_total = len(commune_items) + len(type_ca) + len(raw_type_ca)
        format_work_processed = 0
        _update_creance_progress(
            progress_id,
            progress_user_id,
            7,
            0,
            "Mise en forme des résultats",
        )
        _report_creance_loop_progress(
            progress_id, progress_user_id, 7, 0, format_work_total
        )
        communes_list = []
        for codcom, label in commune_items:
            format_work_processed += 1
            _report_creance_loop_progress(
                progress_id,
                progress_user_id,
                7,
                format_work_processed,
                format_work_total,
            )
            d = commune_ca.get(codcom, {
                "ca_eau": 0.0,
                "ca_prestation": 0.0,
                "creance": 0.0,
                "creance_resilie": 0.0,
                "creance_eau": 0.0,
                "creance_prestation": 0.0,
                "recouvre": 0.0,
                "recouvre_eau": 0.0,
                "recouvre_prestation": 0.0,
                "ca_recouvre": 0.0,
                "ca_recouvre_eau": 0.0,
                "ca_recouvre_prestation": 0.0
            })
            tot_ca = d["ca_eau"] + d["ca_prestation"]
            ca_rec = d.get("ca_recouvre", 0.0)
            taux = (ca_rec / tot_ca * 100) if tot_ca > 0 else 0
            
            # calculate rates for sections
            ca_rec_eau = d.get("ca_recouvre_eau", 0.0)
            tot_ca_eau = d["ca_eau"]
            taux_eau = (ca_rec_eau / tot_ca_eau * 100) if tot_ca_eau > 0 else 0
            
            ca_rec_prest = d.get("ca_recouvre_prestation", 0.0)
            tot_ca_prest = d["ca_prestation"]
            taux_prest = (ca_rec_prest / tot_ca_prest * 100) if tot_ca_prest > 0 else 0

            commune_types = []
            if codcom in commune_type_ca:
                for type_key, td in commune_type_ca[codcom].items():
                    tot_ca_type = td["ca_eau"] + td["ca_prestation"]
                    if tot_ca_type != 0 or td["recouvre"] != 0 or td["ca_recouvre"] != 0 or td["creance"] != 0:
                        sub_count = len(sub_counts_commune_type.get((codcom, type_key), set()))
                        forfait_count = len(forfait_counts_commune_type.get((codcom, type_key), set()))
                        sc_count = len(sc_counts_commune_type.get((codcom, type_key), set()))
                        resigned_count = len(resigned_counts_commune_type.get((codcom, type_key), set()))
                        commune_types.append({
                            "section": td["section"],
                            "ordre": td["ordre"],
                            "type_code": td["type_code"],
                            "name": td["label"],
                            "ca_eau": round(td["ca_eau"], 2),
                            "ca_prestation": round(td["ca_prestation"], 2),
                            "ca": round(tot_ca_type, 2),
                            "ca_recouvre": round(td["ca_recouvre"], 2),
                            "recouvre": round(td["recouvre"], 2),
                            "creance": round(td["creance"], 2),
                            "creance_resilie": round(td.get("creance_resilie", 0.0), 2),
                            "taux": round((td["ca_recouvre"] / tot_ca_type * 100) if tot_ca_type > 0 else 0, 2),
                            "sub_count": sub_count,
                            "forfait_count": forfait_count,
                            "sc_count": sc_count,
                            "resigned_count": resigned_count
                        })
                commune_types.sort(key=lambda x: (0 if x["section"] == 'EAU' else 1, x["ordre"], x["name"]))

            commune_secteur = str(communes_by_code.get(codcom, {}).get("SECTEUR", "")).strip().zfill(2) if communes_by_code.get(codcom) else (secteur_zfill or "")
            communes_list.append({
                "id": codcom,
                "name": label,
                "secteur": commune_secteur,
                "ca_eau": round(d["ca_eau"], 2),
                "ca_prestation": round(d["ca_prestation"], 2),
                "ca": round(tot_ca, 2),
                "creance": round(d["creance"], 2),
                "creance_resilie": round(d.get("creance_resilie", 0.0), 2),
                "recouvre": round(d["recouvre"], 2),
                "ca_recouvre": round(ca_rec, 2),
                "taux": round(taux, 2),
                # Details EAU
                "creance_eau": round(d.get("creance_eau", 0.0), 2),
                "recouvre_eau": round(d.get("recouvre_eau", 0.0), 2),
                "ca_recouvre_eau": round(ca_rec_eau, 2),
                "taux_eau": round(taux_eau, 2),
                # Details PRESTATIONS
                "creance_prestation": round(d.get("creance_prestation", 0.0), 2),
                "recouvre_prestation": round(d.get("recouvre_prestation", 0.0), 2),
                "ca_recouvre_prestation": round(ca_rec_prest, 2),
                "taux_prestation": round(taux_prest, 2),
                "by_type": commune_types,
                "sub_count": len(sub_counts_commune.get(codcom, set())),
                "forfait_count": len(forfait_counts_commune.get(codcom, set())),
                "sc_count": len(sc_counts_commune.get(codcom, set())),
                "resigned_count": len(resigned_counts_commune.get(codcom, set()))
            })
        communes_list.sort(key=lambda x: x["creance"], reverse=True)

        # Format types
        types_list = []
        for cat_key, d in type_ca.items():
            format_work_processed += 1
            _report_creance_loop_progress(
                progress_id,
                progress_user_id,
                7,
                format_work_processed,
                format_work_total,
            )
            tot_ca = d["ca_eau"] + d["ca_prestation"]
            if tot_ca < 100 and d["recouvre"] < 100 and d["creance"] < 100: continue
            ca_rec = d.get("ca_recouvre", 0.0)
            taux = (ca_rec / tot_ca * 100) if tot_ca > 0 else 0
            sub_count = len(sub_counts_type.get(cat_key, set()))
            forfait_count = len(forfait_counts_type.get(cat_key, set()))
            sc_count = len(sc_counts_type.get(cat_key, set()))
            resigned_count = len(resigned_counts_type.get(cat_key, set()))
            types_list.append({
                "section": d["section"],
                "ordre": d["ordre"],
                "type_code": d["type_code"],
                "name": d["label"],
                "ca_eau": round(d["ca_eau"], 2),
                "ca_prestation": round(d["ca_prestation"], 2),
                "ca": round(tot_ca, 2),
                "creance": round(d["creance"], 2),
                "creance_resilie": round(d.get("creance_resilie", 0.0), 2),
                "recouvre": round(d["recouvre"], 2),
                "ca_recouvre": round(ca_rec, 2),
                "taux": round(taux, 2),
                "sub_count": sub_count,
                "forfait_count": forfait_count,
                "sc_count": sc_count,
                "resigned_count": resigned_count
            })
        types_list.sort(key=lambda x: (0 if x["section"] == 'EAU' else 1, x["ordre"], x["name"]))

        total_ca = total_ca_eau + total_ca_prestation

        # Format raw types
        raw_types_list = []
        for tp_code, d in raw_type_ca.items():
            format_work_processed += 1
            _report_creance_loop_progress(
                progress_id,
                progress_user_id,
                7,
                format_work_processed,
                format_work_total,
            )
            raw_types_list.append({
                "type": tp_code,
                "creance": round(d["creance"], 2),
                "count": d["count"]
            })
        raw_types_list.sort(key=lambda x: x["creance"], reverse=True)

        # Historical Data Calculation (Eau & Prestations) - Support custom intervals
        history_list = []
        try:
            hist_target = target_date
            if not hist_target or hist_target == '99991231' or len(hist_target) < 8:
                latest_ds = "20240831"
                for r in MEM_FACTURES:
                    ds = str(r.get('DATSAISIE') or '').strip()
                    if ds and ds > latest_ds and len(ds) == 8 and ds < '9999':
                        latest_ds = ds
                hist_target = latest_ds

            import calendar
            intervals = []

            if hist_type == "years":
                # Year interval, e.g. 2001 to 2015
                y_start = int(hist_start) if hist_start else 2015
                y_end = int(hist_end) if hist_end else datetime.now().year
                if y_start > y_end:
                    y_start, y_end = y_end, y_start

                for y in range(y_start, y_end + 1):
                    intervals.append({
                        "year": y,
                        "month": 12,
                        "start": f"{y}0101",
                        "end": f"{y}1231",
                        "label": f"{y}",
                        "short_label": f"{y}",
                        "ca_eau": 0.0,
                        "ca_prest": 0.0,
                        "recouvre_eau": 0.0,
                        "recouvre_prest": 0.0,
                        "ca_recouvre_eau": 0.0,
                        "ca_recouvre_prest": 0.0,
                        "creance_eau": 0.0,
                        "creance_prest": 0.0
                    })
            elif hist_type == "days":
                # Day interval, max 31 days
                if hist_start and len(hist_start) == 8:
                    try:
                        d_start = datetime.strptime(hist_start, "%Y%m%d")
                    except ValueError:
                        d_start = datetime.now() - timedelta(days=30)
                else:
                    d_start = datetime.now() - timedelta(days=30)

                if hist_end and len(hist_end) == 8:
                    try:
                        d_end = datetime.strptime(hist_end, "%Y%m%d")
                    except ValueError:
                        d_end = datetime.now()
                else:
                    d_end = datetime.now()

                if d_start > d_end:
                    d_start, d_end = d_end, d_start
                    
                # Max 31 days
                if (d_end - d_start).days > 31:
                    d_end = d_start + timedelta(days=31)
                    
                cur_d = d_start
                while cur_d <= d_end:
                    ds_str = cur_d.strftime("%Y%m%d")
                    intervals.append({
                        "year": cur_d.year,
                        "month": cur_d.month,
                        "start": ds_str,
                        "end": ds_str,
                        "label": cur_d.strftime("%d/%m/%Y"),
                        "short_label": cur_d.strftime("%d/%m"),
                        "ca_eau": 0.0,
                        "ca_prest": 0.0,
                        "recouvre_eau": 0.0,
                        "recouvre_prest": 0.0,
                        "ca_recouvre_eau": 0.0,
                        "ca_recouvre_prest": 0.0,
                        "creance_eau": 0.0,
                        "creance_prest": 0.0
                    })
                    cur_d += timedelta(days=1)
            elif hist_type == "months":
                # Month interval, e.g. Mars 2015 (201503) to Avril 2020 (202004)
                if hist_start and len(hist_start) == 6:
                    y_start = int(hist_start[:4])
                    m_start = int(hist_start[4:6])
                else:
                    y_start = 2015
                    m_start = 1

                if hist_end and len(hist_end) == 6:
                    y_end = int(hist_end[:4])
                    m_end = int(hist_end[4:6])
                else:
                    y_end = int(hist_target[:4])
                    m_end = int(hist_target[4:6])

                start_val = y_start * 12 + (m_start - 1)
                end_val = y_end * 12 + (m_end - 1)
                if start_val > end_val:
                    start_val, end_val = end_val, start_val

                for val in range(start_val, end_val + 1):
                    y = val // 12
                    m = (val % 12) + 1
                    last_day = calendar.monthrange(y, m)[1]
                    intervals.append({
                        "year": y,
                        "month": m,
                        "start": f"{y}{m:02d}01",
                        "end": f"{y}{m:02d}{last_day:02d}",
                        "label": f"{months_fr[m-1]} {y}",
                        "short_label": f"{m:02d}/{y}",
                        "ca_eau": 0.0,
                        "ca_prest": 0.0,
                        "recouvre_eau": 0.0,
                        "recouvre_prest": 0.0,
                        "ca_recouvre_eau": 0.0,
                        "ca_recouvre_prest": 0.0,
                        "creance_eau": 0.0,
                        "creance_prest": 0.0
                    })
            else: # Default: monthly_12 (last 12 months)
                y_end = int(hist_target[:4])
                m_end = int(hist_target[4:6])

                # Generate 12 months backwards
                months_list = []
                cur_y, cur_m = y_end, m_end
                for _ in range(12):
                    months_list.append((cur_y, cur_m))
                    cur_m -= 1
                    if cur_m == 0:
                        cur_m = 12
                        cur_y -= 1
                months_list.reverse()

                for y, m in months_list:
                    last_day = calendar.monthrange(y, m)[1]
                    intervals.append({
                        "year": y,
                        "month": m,
                        "start": f"{y}{m:02d}01",
                        "end": f"{y}{m:02d}{last_day:02d}",
                        "label": f"{months_fr[m-1]} {y}",
                        "short_label": f"{m:02d}/{y}",
                        "ca_eau": 0.0,
                        "ca_prest": 0.0,
                        "recouvre_eau": 0.0,
                        "recouvre_prest": 0.0,
                        "ca_recouvre_eau": 0.0,
                        "ca_recouvre_prest": 0.0,
                        "creance_eau": 0.0,
                        "creance_prest": 0.0
                    })

            records_hist = list(itertools.chain(
                ((r, False) for r in MEM_FACTURES),
                ((r, True) for r in MEM_AVOIRS)
            ))
            _update_creance_progress(
                progress_id,
                progress_user_id,
                8,
                0,
                "Calcul de l'historique financier",
            )

            def compute_objectif_rate(encaissement_total: float, creance_total: float, ca_eau: float) -> float:
                denominator = creance_total + ca_eau
                if denominator <= 0:
                    return 0.0
                return round((encaissement_total * 12 * 100) / denominator, 2)

            monthly_stats_by_year = None

            def _build_monthly_stats_for_years(years_set: set[int]) -> dict[tuple[int, int], dict[str, float]]:
                stats: dict[tuple[int, int], dict[str, float]] = {
                    (y, m): {
                        "ca_eau": 0.0,
                        "ca_prest": 0.0,
                        "recouvre_eau": 0.0,
                        "recouvre_prest": 0.0,
                        "creance_eau": 0.0,
                        "creance_prest": 0.0,
                    }
                    for y in years_set
                    for m in range(1, 13)
                }
                if not years_set:
                    return stats

                y_min, y_max = min(years_set), max(years_set)

                history_record_count = len(records_hist)
                history_work_count = history_record_count * 2
                _report_creance_loop_progress(
                    progress_id,
                    progress_user_id,
                    8,
                    history_record_count,
                    history_work_count,
                )
                for processed, (r, is_avoir) in enumerate(records_hist, start=1):
                    _report_creance_loop_progress(
                        progress_id,
                        progress_user_id,
                        8,
                        history_record_count + processed,
                        history_work_count,
                    )
                    numab_r = str(r.get('NUMAB', '') or '').strip().upper()
                    if secteur_numabs is not None and numab_r not in secteur_numabs:
                        continue

                    datsaisie = str(r.get('DATSAISIE') or '').strip()
                    datreg = str(r.get('DATREG') or '').strip()
                    tp = str(r.get('TYPE') or '').strip()
                    monttc = float(r.get('MONTTC') or 0)
                    timbre = float(r.get('TIMBRE') or 0)
                    is_eau = tp in ['E', 'C', '6']
                    m_rec = monttc + timbre

                    if len(datsaisie) == 8 and datsaisie.isdigit():
                        ca_key = (int(datsaisie[:4]), int(datsaisie[4:6]))
                        bucket = stats.get(ca_key)
                        if bucket is not None:
                            if is_eau:
                                bucket["ca_eau"] += monttc
                            else:
                                bucket["ca_prest"] += monttc

                    if not is_avoir and datreg not in EMPTY_DATE_VALUES and len(datreg) == 8 and datreg.isdigit():
                        rec_key = (int(datreg[:4]), int(datreg[4:6]))
                        bucket = stats.get(rec_key)
                        if bucket is not None:
                            if is_eau:
                                bucket["recouvre_eau"] += m_rec
                            else:
                                bucket["recouvre_prest"] += m_rec

                    if len(datsaisie) != 8 or not datsaisie.isdigit():
                        continue

                    cy, cm = int(datsaisie[:4]), int(datsaisie[4:6])
                    if cy > y_max or (cy == y_max and cm > 12):
                        continue

                    while cy < y_min or (cy == y_min and cm < 1):
                        cm += 1
                        if cm > 12:
                            cm = 1
                            cy += 1
                        if cy > y_max:
                            break

                    while cy <= y_max:
                        month_last_day = calendar.monthrange(cy, cm)[1]
                        month_end_str = f"{cy}{cm:02d}{month_last_day:02d}"
                        if datsaisie > month_end_str:
                            break

                        is_creance_arretee = False
                        if not is_avoir:
                            if datreg in EMPTY_DATE_VALUES or datreg > month_end_str:
                                is_creance_arretee = True
                        else:
                            datanul = str(r.get('DATANUL') or '').strip()
                            if datanul and datanul > month_end_str:
                                if datreg in EMPTY_DATE_VALUES or datreg > month_end_str:
                                    is_creance_arretee = True

                        if is_creance_arretee:
                            bucket = stats.get((cy, cm))
                            if bucket is not None:
                                if is_eau:
                                    bucket["creance_eau"] += monttc
                                else:
                                    bucket["creance_prest"] += monttc

                        if not is_avoir and datreg not in EMPTY_DATE_VALUES and datreg <= month_end_str:
                            break

                        cm += 1
                        if cm > 12:
                            cm = 1
                            cy += 1

                return stats

            def compute_yearly_average_objectif(year: int) -> float:
                nonlocal monthly_stats_by_year
                if monthly_stats_by_year is None:
                    years_set = {interval["year"] for interval in intervals if hist_type == "years"}
                    monthly_stats_by_year = _build_monthly_stats_for_years(years_set)

                monthly_rates = []
                for month in range(1, 13):
                    bucket = monthly_stats_by_year.get((year, month))
                    if bucket is None:
                        continue
                    month_encaissement_total = bucket["recouvre_eau"] + bucket["recouvre_prest"]
                    month_creance_total = bucket["creance_eau"] + bucket["creance_prest"]
                    rate = compute_objectif_rate(
                        month_encaissement_total,
                        month_creance_total,
                        bucket["ca_eau"],
                    )
                    monthly_rates.append(rate)

                if not monthly_rates:
                    return 0.0
                return round(sum(monthly_rates) / len(monthly_rates), 2)

            history_record_count = len(records_hist)
            history_work_count = history_record_count * (2 if hist_type == "years" else 1)
            _report_creance_loop_progress(
                progress_id,
                progress_user_id,
                8,
                0,
                history_work_count,
            )
            for processed, (r, is_avoir) in enumerate(records_hist, start=1):
                _report_creance_loop_progress(
                    progress_id,
                    progress_user_id,
                    8,
                    processed,
                    history_work_count,
                )
                numab_r = str(r.get('NUMAB', '') or '').strip().upper()
                if secteur_numabs is not None and numab_r not in secteur_numabs:
                    continue

                datsaisie = str(r.get('DATSAISIE') or '').strip()
                datreg = str(r.get('DATREG') or '').strip()
                tp = str(r.get('TYPE') or '').strip()
                monttc = float(r.get('MONTTC') or 0)
                timbre = float(r.get('TIMBRE') or 0)

                is_eau = tp in ['E', 'C', '6']
                m_rec = monttc + timbre

                for interval in intervals:
                    start_str = interval["start"]
                    end_str = interval["end"]

                    if start_str <= datsaisie <= end_str:
                        if is_eau:
                            interval["ca_eau"] += monttc
                        else:
                            interval["ca_prest"] += monttc

                    if not is_avoir and datreg not in EMPTY_DATE_VALUES and start_str <= datreg <= end_str:
                        if is_eau:
                            interval["recouvre_eau"] += m_rec
                        else:
                            interval["recouvre_prest"] += m_rec

                    if not is_avoir and start_str <= datsaisie <= end_str:
                        if datreg not in EMPTY_DATE_VALUES and datreg <= hist_target:
                            if is_eau:
                                interval["ca_recouvre_eau"] += monttc
                            else:
                                interval["ca_recouvre_prest"] += monttc

                    is_creance_arretee = False
                    if not is_avoir:
                        if datsaisie and datsaisie <= end_str:
                            if datreg in EMPTY_DATE_VALUES or datreg > end_str:
                                is_creance_arretee = True
                    else:
                        datanul = str(r.get('DATANUL') or '').strip()
                        if datsaisie and datsaisie <= end_str:
                            if datanul and datanul > end_str:
                                if datreg in EMPTY_DATE_VALUES or datreg > end_str:
                                    is_creance_arretee = True

                    if is_creance_arretee:
                        if is_eau:
                            interval["creance_eau"] += monttc
                        else:
                            interval["creance_prest"] += monttc

            for interval in intervals:
                ca_total = interval["ca_eau"] + interval["ca_prest"]
                recouvre_total = interval["recouvre_eau"] + interval["recouvre_prest"]
                ca_recouvre_total = interval["ca_recouvre_eau"] + interval["ca_recouvre_prest"]
                creance_total = interval["creance_eau"] + interval["creance_prest"]

                taux_objectif_atteint = (
                    compute_yearly_average_objectif(interval["year"])
                    if hist_type == "years"
                    else compute_objectif_rate(recouvre_total, creance_total, interval["ca_eau"])
                )

                history_list.append({
                    "month": interval["short_label"],
                    "label": interval["label"],
                    "ca_eau": round(interval["ca_eau"], 2),
                    "ca_prest": round(interval["ca_prest"], 2),
                    "ca_total": round(ca_total, 2),
                    "encaissement_eau": round(interval["recouvre_eau"], 2),
                    "encaissement_prest": round(interval["recouvre_prest"], 2),
                    "encaissement_total": round(recouvre_total, 2),
                    "ca_recouvre_eau": round(interval["ca_recouvre_eau"], 2),
                    "ca_recouvre_prest": round(interval["ca_recouvre_prest"], 2),
                    "ca_recouvre_total": round(ca_recouvre_total, 2),
                    "creance_eau": round(interval["creance_eau"], 2),
                    "creance_prest": round(interval["creance_prest"], 2),
                    "creance_total": round(creance_total, 2),
                    "taux_objectif_atteint": taux_objectif_atteint
                })
        except Exception as ex:
            print("Error computing history:", ex)
            history_list = []
            _update_creance_progress(
                progress_id,
                progress_user_id,
                8,
                100,
                "Historique indisponible — poursuite du calcul",
            )

        if not history_list:
            try:
                if hist_type == "years":
                    y_start = int(hist_start) if hist_start else 2015
                    y_end = int(hist_end) if hist_end else datetime.now().year
                    if y_start > y_end:
                        y_start, y_end = y_end, y_start
                    history_list = [
                        {
                            "month": str(y),
                            "label": str(y),
                            "ca_eau": 0.0,
                            "ca_prest": 0.0,
                            "ca_total": 0.0,
                            "encaissement_eau": 0.0,
                            "encaissement_prest": 0.0,
                            "encaissement_total": 0.0,
                            "ca_recouvre_eau": 0.0,
                            "ca_recouvre_prest": 0.0,
                            "ca_recouvre_total": 0.0,
                            "creance_eau": 0.0,
                            "creance_prest": 0.0,
                            "creance_total": 0.0,
                            "taux_objectif_atteint": 0.0,
                        }
                        for y in range(y_start, y_end + 1)
                    ]
                else:
                    history_list = []
            except Exception:
                history_list = []

        _update_creance_progress(
            progress_id,
            progress_user_id,
            9,
            0,
            "Ventilation détaillée des créances",
        )
        result = {
            "total_ca_eau": round(total_ca_eau, 2),
            "total_ca_prestation": round(total_ca_prestation, 2),
            "total_ca": round(total_ca, 2),
            "total_volume_facture": round(total_volume_facture, 2),
            "total_volume_produit": _sum_distribu_produced_volume(start_date, end_date, secteur),
            "total_creance": round(total_creance, 2),
            "total_creance_eau_period": round(total_creance_eau_period, 2),
            "total_creance_resilie": round(total_creance_resilie, 2),
            "total_recouvre": round(total_recouvre, 2),
            "total_ca_recouvre": round(total_ca_recouvre, 2),
            "total_sub_count": len(sub_counts_global),
            "total_forfait_count": len(forfait_counts_global),
            "total_sc_count": len(sc_counts_global),
            "total_resigned_count": len(resigned_counts_global),
            "by_commune": communes_list,
            "by_type": types_list,
            "by_raw_type": raw_types_list,
            "is_official": official is not None,
            "history": history_list
        }
        return result

    except Exception as e:
        _update_creance_progress(
            progress_id,
            progress_user_id,
            0,
            0,
            f"Échec du calcul : {e}",
            "failed",
        )
        return {
            "error": str(e),
            "history": [],
            "total_ca_eau": 0.0,
            "total_ca_prestation": 0.0,
            "total_ca": 0.0,
            "total_volume_facture": 0.0,
            "total_volume_produit": 0.0,
            "total_creance": 0.0,
            "total_creance_eau_period": 0.0,
            "total_creance_resilie": 0.0,
            "total_recouvre": 0.0,
            "total_ca_recouvre": 0.0,
            "total_sub_count": 0,
            "total_forfait_count": 0,
            "total_sc_count": 0,
            "total_resigned_count": 0,
            "by_commune": [],
            "by_type": [],
            "by_raw_type": [],
            "is_official": False,
        }


@app.get("/api/analyses_releve")
def get_analyses_releve(
    _user: dict = Depends(get_current_user),
    secteur: str = None,
    datfact: str = None,
    today: str = None,
):
    secteur = _enforce_sector(_user, secteur)
    bilan_date = today or date.today().strftime("%Y%m%d")
    if not _is_tournee_date(bilan_date):
        raise HTTPException(status_code=400, detail="La date du bilan doit être au format AAAAMMJJ.")
    dbf_path = resolve_dbf_path("TOURNEE.DBF")
    if not os.path.isfile(dbf_path):
        raise HTTPException(status_code=404, detail="Fichier TOURNEE.DBF introuvable.")

    try:
        table = DBF(dbf_path, load=True, encoding="cp1256", char_decode_errors="ignore")
        required_fields = {
            "UNITE", "CENTRE", "TOURNEE", "DATFACT", "DATEPREVUE",
            "DATERELEVE", "DEB_SAISIE", "EDITCTL", "EDITFAC", "RELEVEUR",
        }
        missing_fields = required_fields.difference(table.field_names)
        if missing_fields:
            raise HTTPException(
                status_code=500,
                detail="Champs absents de TOURNEE.DBF : " + ", ".join(sorted(missing_fields)),
            )
        records = [dict(record) for record in table]
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=500, detail="Impossible de lire TOURNEE.DBF.") from error

    allowed_centers = [secteur] if secteur else _get_user_abonne_sectors(_user)
    requested_datfacts = [period.strip() for period in datfact.split(",") if period.strip()] if datfact else []
    available_datfacts = {
        _tournee_value(record.get("DATFACT"))
        for record in records
        if _is_tournee_date(record.get("DATFACT"))
    }
    if set(requested_datfacts).difference(available_datfacts):
        raise HTTPException(status_code=400, detail="Période DATFACT indisponible.")

    abonne_records = MEM_ABONNES or load_table_cached("ABONNE.DBF")
    if not abonne_records:
        raise HTTPException(status_code=503, detail="Les données des abonnés sont indisponibles pour le bilan.")
    invoice_records_by_numab = factures_by_numab if indexes_ready and factures_by_numab else None
    facture_records = None
    if invoice_records_by_numab is None:
        facture_records = MEM_FACTURES or load_table_cached("FACTURES.DBF")
        if not facture_records:
            raise HTTPException(status_code=503, detail="Les données de paiement sont indisponibles pour le bilan.")

    return _analyze_tournee_records(
        records,
        bilan_date,
        allowed_centers,
        requested_datfacts,
        abonne_records=abonne_records,
        facture_records=facture_records,
        invoice_records_by_numab=invoice_records_by_numab,
    )


@app.get("/type_7_subscribers")
def get_type_7_subscribers(
    _user: dict = Depends(get_current_user),
    start_date: str = None,
    end_date: str = None,
    secteur: str = None,
):
    secteur = _enforce_sector(_user, secteur)
    if not is_db_ready or not indexes_ready:
        return {
            "ready": False,
            "message": db_loading_status or "Données indisponibles",
            "total_subscriber_count": 0,
            "total_paid_with_cut_amount": 0,
            "previous_cut_settlements": [],
            "by_commune_type": [],
        }

    allowed_numabs = _secteur_numabs_set_for_user(_user, secteur)
    commune_map = (
        _commune_map_for_centre(secteur)
        if secteur
        else _commune_map_for_user_sectors(_user)
    )
    grouped_subscribers = _collect_type_7_subscribers(
        MEM_FACTURES,
        abonnes_by_numab,
        allowed_numabs,
        start_date,
        end_date,
    )
    report_numabs = {
        numab
        for subscribers in grouped_subscribers.values()
        for numab in subscribers
    }
    previous_cut_settlements = _collect_settled_previous_cuts(
        MEM_FACTURES,
        abonnes_by_numab,
        allowed_numabs,
        report_numabs,
        start_date,
        end_date,
    )
    current_creances = _collect_current_creances_by_numab(
        MEM_FACTURES,
        MEM_AVOIRS,
        report_numabs,
        _creance_date_arrete(),
        start_date,
        end_date,
    )
    paid_with_cut_numabs = _collect_paid_subscribers_with_cut_created(
        MEM_FACTURES,
        report_numabs,
        start_date,
        end_date,
    )
    paid_amounts_outside_period = _collect_paid_amounts_outside_period_after_cut_created(
        MEM_FACTURES,
        report_numabs,
        start_date,
        end_date,
    )
    paid_dates_with_cut = _collect_paid_dates_with_cut_created(
        MEM_FACTURES,
        report_numabs,
        start_date,
        end_date,
    )
    rows = [
        {
            "commune_id": codcom,
            "commune": commune_map[codcom],
            "subscriber_type_code": category[2],
            "subscriber_type": category[3],
            "count": len(subscribers),
            "paid_with_cut_count": len(set(subscribers) & paid_with_cut_numabs.keys()),
            "paid_with_cut_amount": round(sum(
                paid_with_cut_numabs.get(numab, 0.0)
                for numab in subscribers
            ), 2),
            "subscribers": sorted(
                [
                    {
                        **subscriber,
                        "creance": round(current_creances.get(numab, 0.0), 2),
                        "paid_amount": paid_with_cut_numabs.get(numab, 0.0),
                        "paid_amount_outside_period": paid_amounts_outside_period.get(numab, 0.0),
                        "paid_date": paid_dates_with_cut.get(numab),
                    }
                    for numab, subscriber in subscribers.items()
                ],
                key=lambda subscriber: (
                    str(subscriber["name"]).casefold(),
                    str(subscriber["numab"]),
                ),
            ),
        }
        for (codcom, category), subscribers in sorted(
            grouped_subscribers.items(),
            key=lambda item: (item[0][0], item[0][1][1], item[0][1][3]),
        )
        if codcom in commune_map
    ]
    total_subscriber_count = len({
        subscriber["numab"]
        for row in rows
        for subscriber in row["subscribers"]
    })
    total_paid_with_cut_count = len({
        subscriber["numab"]
        for row in rows
        for subscriber in row["subscribers"]
        if subscriber["numab"] in paid_with_cut_numabs
    })
    displayed_numabs = {
        subscriber["numab"]
        for row in rows
        for subscriber in row["subscribers"]
    }
    return {
        "ready": True,
        "total_subscriber_count": total_subscriber_count,
        "total_paid_with_cut_count": total_paid_with_cut_count,
        "total_paid_with_cut_amount": round(sum(
            paid_with_cut_numabs.get(numab, 0.0)
            for numab in displayed_numabs
        ), 2),
        "previous_cut_settlements": [
            {
                **settlement,
                "commune": commune_map[settlement["commune_id"]],
            }
            for settlement in previous_cut_settlements
            if settlement["commune_id"] in commune_map
        ],
        "by_commune_type": rows,
    }


@app.get("/creance_detaillee")
def get_creance_detaillee(
    date_arrete: str,
    secteur: str = None,
    progress_id: str | None = None,
    _user: dict = Depends(get_current_user),
):
    secteur = _enforce_sector(_user, secteur)
    progress_user_id = int(_user.get("id", 0))
    _update_creance_progress(
        progress_id,
        progress_user_id,
        9,
        0,
        "Ventilation détaillée des créances",
    )
    try:
        stats = {}
        EMPTY_DATE_VALUES = {'', '        ', '19000101', '00000000', None}
        secteur_numabs = _secteur_numabs_set(secteur)

        # Chain all records in memory
        records = itertools.chain(
            ((r, False) for r in MEM_FACTURES),
            ((r, True) for r in MEM_AVOIRS)
        )

        record_count = len(MEM_FACTURES) + len(MEM_AVOIRS)
        for processed, (r, is_avoir) in enumerate(records, start=1):
            _report_creance_loop_progress(
                progress_id,
                progress_user_id,
                9,
                processed,
                record_count,
            )
            numab_r = str(r.get('NUMAB', '') or '').strip().upper()
            if secteur_numabs is not None and numab_r not in secteur_numabs:
                continue

            datsaisie = str(r.get('DATSAISIE') or '').strip()
            datreg = str(r.get('DATREG') or '').strip()
            
            # Filter
            if not datsaisie or datsaisie > date_arrete:
                continue
            
            is_paid_before = False
            if datreg not in EMPTY_DATE_VALUES and datreg <= date_arrete:
                is_paid_before = True
            
            if is_paid_before:
                continue

            if is_avoir:
                datanul = str(r.get('DATANUL') or '').strip()
                if not datanul or datanul <= date_arrete:
                    continue
            
            tp = str(r.get('TYPE') or '').strip()
            typabon = str(r.get('TYPABON') or '').strip()
            periode = str(r.get('PERIODE') or '').strip()
            numab = str(r.get('NUMAB') or '').strip()
            monttc = float(r.get('MONTTC') or 0)
            amount = monttc

            section = None
            ordre = 0
            type_code = tp
            categorie = ""

            # Categorization logic
            if tp == 'E':
                section = 'EAU'
                type_code = 'E'
                if typabon == '15':
                    ordre = 5
                    categorie = '05:VENTE EN GROS'
                elif '10' <= typabon <= '19':
                    ordre = 1
                    categorie = '01:MENAGES'
                elif '20' <= typabon <= '29':
                    ordre = 2
                    categorie = '02:ADMINISTRATIONS'
                elif '30' <= typabon <= '39':
                    ordre = 3
                    categorie = '03:COMMERCE'
                elif '40' <= typabon <= '49':
                    ordre = 4
                    categorie = '04:INDUSTRIE & TOURISME'
                else:
                    ordre = 6
                    categorie = f'06:AUTRE EAU ({typabon})'
            elif tp == 'C' and periode == '0002':
                section = 'EAU'
                ordre = 7
                type_code = 'C'
                categorie = '07:E/CITERNE'
            elif tp == '6':
                section = 'EAU'
                ordre = 9
                type_code = '6'
                categorie = '09:E/MANQUE A GAGNER'
            elif tp != '':
                section = 'PRESTATIONS'
                ordre = 100
                cl_design = classe_map.get((tp, '****'), tp)
                cs_design = classe_map.get((tp, periode), periode)
                categorie = f"{cl_design} / {cs_design}"

            if section:
                key = (section, ordre, type_code, categorie)
                if key not in stats:
                    stats[key] = {"nbr_factures": 0, "numabs": set(), "creance": 0.0}
                
                stats[key]["nbr_factures"] += 1
                stats[key]["numabs"].add(numab)
                stats[key]["creance"] += amount

        # Format results
        final_list = []
        for (section, ordre, type_code, categorie), data in stats.items():
            final_list.append({
                "SECTION": section,
                "ORDRE": ordre,
                "TYPE_CODE": type_code,
                "CATEGORIE": categorie,
                "NBR_FACTURES": data["nbr_factures"],
                "NBR_ABONNES": len(data["numabs"]),
                "CREANCE": round(data["creance"], 2)
            })

        # Custom sort: PRESTATIONS first (P > E), then by ORDRE and CATEGORIE
        final_list.sort(key=lambda x: (0 if x["SECTION"] == 'PRESTATIONS' else 1, x["ORDRE"], x["CATEGORIE"]))
        
        _update_creance_progress(
            progress_id,
            progress_user_id,
            9,
            100,
            "Calcul terminé",
            "complete",
        )
        return final_list

    except Exception as e:
        _update_creance_progress(
            progress_id,
            progress_user_id,
            9,
            0,
            f"Échec du calcul : {e}",
            "failed",
        )
        return {"error": str(e)}

@app.get("/abonne_factures")
def get_abonne_factures(
    _user: dict = Depends(get_current_user),
    numab: str = None,
    cut_date: str = None,
    start_date: str = None,
    end_date: str = None,
    settled_previous_cut: bool = False,
    commercial_detail: bool = False,
):
    if not numab:
        return {"error": "numab parameter is required"}
    if not indexes_ready:
        return {"status": "loading", "message": "Indexation de l'historique de facturation en cours…"}
    try:
        numab_upper = numab.strip().upper()
        abonne_info = abonnes_by_numab.get(numab_upper)
        _enforce_abonne(_user, abonne_info)
        subscriber_invoices = factures_by_numab.get(numab_upper, [])
        subscriber_credits = avoirs_by_numab.get(numab_upper, [])
        if commercial_detail and settled_previous_cut and start_date and end_date and cut_date:
            cutoff_date = _parse_payment_date(cut_date)
            if cutoff_date is None:
                return {"error": "cut_date must be a valid date"}
            settlements = _collect_settled_previous_cuts(
                subscriber_invoices,
                abonnes_by_numab,
                {numab_upper},
                set(),
                start_date,
                end_date,
            )
            settlement = next((
                item for item in settlements
                if _parse_payment_date(item.get('cut_date')) == cutoff_date
            ), None)
            factures = settlement.get('invoice_details', []) if settlement else []
        elif commercial_detail:
            details_by_numab = _collect_current_creance_invoice_details_by_numab(
                subscriber_invoices,
                subscriber_credits,
                {numab_upper},
                _creance_date_arrete(),
                start_date,
                end_date,
            )
            factures = details_by_numab.get(numab_upper, [])
        else:
            factures = subscriber_invoices
            if cut_date:
                cutoff_date = _parse_payment_date(cut_date)
                if cutoff_date is None:
                    return {"error": "cut_date must be a valid date"}
                factures = [
                    facture for facture in factures
                    if not _is_cut_penalty_class(facture)
                    and (
                        (payment_date := _parse_payment_date(facture.get('DATREG'))) is None
                        or payment_date > cutoff_date
                    )
                ]

        results = []
        for f in factures:
            f_copy = dict(f)
            if abonne_info:
                raisoc = str(abonne_info.get('RAISOC', '')).strip()
                nom = str(abonne_info.get('NOM', '')).strip()
                f_copy["NOM"] = raisoc if raisoc else nom
                f_copy["ADRESSE"] = str(abonne_info.get('ADRESSE', '')).strip()
            else:
                f_copy["NOM"] = "Inconnu"
                f_copy["ADRESSE"] = ""
            results.append(f_copy)

        return results
    except Exception as e:
        return {"error": str(e)}

# -------------------------------------------------------------
# NEW ARABIC BILL & DETAILS API ENDPOINTS (NO TRANSLATIONS FILE)
# -------------------------------------------------------------
@app.get("/api/abonne/{numab}")
def get_abonne_api(numab: str, _user: dict = Depends(get_current_user)):
    if not indexes_ready:
        return {"status": "loading", "message": "Indexation de l'historique de facturation en cours…"}
    numab_upper = numab.strip().upper()
    abonne_rec = abonnes_by_numab.get(numab_upper)
    if not abonne_rec:
        return {"error": "Aucun abonné trouvé."}
    _enforce_abonne(_user, abonne_rec)
        
    raw_codrue = str(abonne_rec.get('CODRUE', '')).strip()
    codrue = raw_codrue.lstrip('0')
    
    rue_rec = rues_by_codrue.get(codrue)
    nom_rue = rue_rec.get('NOUVNOM', '?') if rue_rec else '?'
    nom_rue_arabe = rue_rec.get('NOUVNOMA', None) if rue_rec else None
    
    adresse_str = str(nom_rue).strip()
    bloc = str(abonne_rec.get('BLOC', '')).strip()
    ndom = str(abonne_rec.get('NDOM', '')).strip()
    if bloc: adresse_str += f" | BLOC: {bloc}"
    if ndom: adresse_str += f" | DOM: {ndom}"
    
    raw_typabon = str(abonne_rec.get('TYPABON', '')).strip()
    t_rec = tabcodes_by_code.get("T" + raw_typabon)
    type_abonne_str = t_rec.get('LIBELLE', f"Type {raw_typabon}") if t_rec else "Non spécifié"
    
    abonment_rec = abonments_by_numab.get(numab_upper)
    num_serie = str(abonment_rec.get('NUMSER', 'Inconnu')).strip() if abonment_rec else "Inconnu"
    
    code_unite = ""
    for k in ['UNITE', 'CODUNI', 'COD_UNI']:
        if abonne_rec.get(k):
            code_unite = str(abonne_rec.get(k)).strip()
            break
    if not code_unite:
        code_unite = "N/A"
        
    nom_unite = "N/A"
    if code_unite != "N/A":
        u_code = code_unite.lstrip('0')
        u_rec = unites_by_code.get(u_code)
        if u_rec:
            nom_unite = str(u_rec.get('DENOM', 'Nom manquant')).strip()
        else:
            nom_unite = f"Unité {u_code} non trouvée"
            
    code_secteur = str(abonne_rec.get('SECTEUR', 'N/A')).strip()
    nom_secteur = "N/A"
    if code_secteur != "N/A":
        s_rec = tabcodes_by_code.get("S" + code_secteur)
        if s_rec:
            nom_secteur = str(s_rec.get('LIBELLE', f"Secteur {code_secteur}")).strip()
            
    code_caisse = str(abonne_rec.get('CODCAIS', 'N/A')).strip()
    nom_caisse = "N/A"
    if code_caisse != "N/A":
        c_rec = caisses_by_code.get(code_caisse)
        if c_rec:
            nom_caisse = str(c_rec.get('LIBCAIS', 'Caisse inconnue')).strip()
            
    abonne = {
        "numab": numab_upper,
        "nom_prenom": abonne_rec.get('RAISOC', 'Nom inconnu'),
        "nom_arabe": abonne_rec.get('RAISOCA') or None,
        "adresse": adresse_str,
        "ville": "---",
        "rue_arabe": (nom_rue_arabe.strip() if nom_rue_arabe else None),
        "bloc_arabe": None,
        "ndom_arabe": None,
        "type_abonne": type_abonne_str,
        "raw_type_abonne": raw_typabon,
        "type_abonne_arabe": None,
        "num_serie": num_serie,
        "tournee": str(abonne_rec.get('TOURNEE', 'N/A')).strip(),
        "echelon": str(abonne_rec.get('ECHELON', 'N/A')).strip(),
        "code_unite": code_unite,
        "nom_unite": nom_unite,
        "code_secteur": code_secteur,
        "nom_secteur": nom_secteur,
        "nom_unite_arabe": None,
        "nom_secteur_arabe": None,
        "code_caisse": code_caisse,
        "nom_caisse": nom_caisse,
        "nom_caisse_arabe": None,
        "organisme_payeur_arabe": None,
    }
    
    raw_factures = factures_by_numab.get(numab_upper, [])
    factures_formatted = []
    
    for r in raw_factures:
        dFactRaw = str(r.get('DATFACT', '')).strip()
        dFact = ""
        periode_label = str(r.get('NUMREC', '')).strip()
        
        if len(dFactRaw) == 8:
            dFact = f"{dFactRaw[:4]}-{dFactRaw[4:6]}-{dFactRaw[6:8]}"
            year = dFactRaw[:4]
            month = dFactRaw[4:6]
            typeFact = str(r.get('TYPE', '')).strip()
            periode = str(r.get('PERIODE', '')).strip()
            
            monthNames = ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
            try:
                monthIndex = int(month) - 1
                monthName = monthNames[monthIndex] if 0 <= monthIndex < 12 else month
            except:
                monthName = month
                
            if typeFact != 'E':
                periode_label = f"{monthName} {year}"
            else:
                if periode == '1':
                    periode_label = f"{monthName} {year}"
                elif periode == '3':
                    trim = ""
                    if month == '03': trim = "الثلاثي الأول"
                    elif month == '06': trim = "الثلاثي الثاني"
                    elif month == '09': trim = "الثلاثي الثالث"
                    elif month == '12': trim = "الثلاثي الرابع"
                    else: trim = f"شهر {month}"
                    periode_label = f"{trim} {year}"
                    
        dReg = str(r.get('DATREG', '')).strip()
        if len(dReg) == 8:
            dReg = f"{dReg[:4]}-{dReg[4:6]}-{dReg[6:8]}"
        else:
            dReg = None
            
        dRelRaw = str(r.get('DATERELEVE', '')).strip()
        dRel = ""
        if len(dRelRaw) == 8:
            dRel = f"{dRelRaw[:4]}-{dRelRaw[4:6]}-{dRelRaw[6:8]}"
        else:
            dRel = dFact
            
        dSaisieRaw = str(r.get('DATSAISIE', '')).strip()
        dSaisie = ""
        if len(dSaisieRaw) == 8:
            dSaisie = f"{dSaisieRaw[:4]}-{dSaisieRaw[4:6]}-{dSaisieRaw[6:8]}"
        else:
            dSaisie = dFact
            
        raw_etat_cpt = str(r.get('ETATCPT', '')).strip()
        etatMap = {
            '10': 'في الخدمة', '11': 'بدون ماء', '12': 'خط غير مستخدم',
            '13': 'تجاوز المؤشر', '14': 'عداد مقطوع', '15': 'بئر',
            '16': 'قطعة أرض', '17': 'خزانة مغلقة', '18': 'منزل غير مسكون',
            '19': 'خط غير مستخدم', '20': 'متوقف', '30': 'بدون عداد',
            '40': 'ملغى', '41': 'غير موصول',
        }
        etat_cpt_str = "N/A"
        if raw_etat_cpt:
            t_lookup = "E" + raw_etat_cpt
            t_rec = tabcodes_by_code.get(t_lookup)
            etat_cpt_str = etatMap.get(raw_etat_cpt) or (t_rec.get('LIBELLE') if t_rec else f"حالة {raw_etat_cpt}")
            
        reference = f"{dFactRaw[:4]}-{dFactRaw[4:6]}/{str(r.get('TYPE', '')).strip()}"
        
        factures_formatted.append({
            "id": reference,
            "numab": numab_upper,
            "montant": float(r.get('MONTTC') or 0),
            "date_fact": dFact,
            "date_reglement": dReg,
            "date_releve": dRel,
            "date_saisie": dSaisie,
            "montant_paye": float(r.get('MONTTC') or 0) if r.get('PAIEMENT') == 'C' else 0,
            "etat_cpt": etat_cpt_str,
            "periode_label": periode_label,
            "raw_periode": str(r.get('PERIODE', '')).strip(),
            "ancien_index": float(r.get('ANCIENX') or 0),
            "nouveau_index": float(r.get('NOUVELX') or 0),
            "consommation": float(r.get('QTE') or 0),
            "timbre": float(r.get('TIMBRE') or 0),
            "paiement": str(r.get('MODALITE', '')).strip(),
            "numrec": str(r.get('NUMREC', '')).strip(),
            "calc_data": {
                "type": str(r.get('TYPE', '')).strip(),
                "typabon": int(r.get('TYPABON') or 0),
                "qe11": float(r.get('QE11') or 0), "pe11": float(r.get('PE11') or 0),
                "qe12": float(r.get('QE12') or 0), "pe12": float(r.get('PE12') or 0),
                "qe13": float(r.get('QE13') or 0), "pe13": float(r.get('PE13') or 0),
                "qe14": float(r.get('QE14') or 0), "pe14": float(r.get('PE14') or 0),
                "qeun": float(r.get('QEUN') or 0), "peun": float(r.get('PEUN') or 0),
                "pa11": float(r.get('PA11') or 0), "pa12": float(r.get('PA12') or 0),
                "pa13": float(r.get('PA13') or 0), "pa14": float(r.get('PA14') or 0),
                "paun": float(r.get('PAUN') or 0),
                "rfa": float(r.get('RFA') or 0),
                "tvrfa": float(r.get('TVRFA') or 0),
                "rfass": float(r.get('RFASS') or 0),
                "tveau": float(r.get('TVEAU') or 0),
                "tvass": float(r.get('TVASS') or 0),
                "ass": float(r.get('ASS') or 0),
                "rqe": float(r.get('RQE') or 0),
                "ree": float(r.get('REE') or 0),
                "rdg": float(r.get('RDG') or 0),
                "qte": float(r.get('QTE') or 0),
            }
        })
        
    factures_formatted.sort(key=lambda x: x["date_fact"])
    
    # Calculate intervals
    for i in range(len(factures_formatted)):
        if i > 0:
            factures_formatted[i]["date_releve_prec"] = factures_formatted[i-1]["date_releve"]
        else:
            if factures_formatted[i]["raw_periode"] == '3':
                try:
                    d = datetime.strptime(factures_formatted[i]["date_releve"], "%Y-%m-%d")
                    d_prec = d - timedelta(days=92)
                    factures_formatted[i]["date_releve_prec"] = d_prec.strftime("%Y-%m-%d")
                except:
                    factures_formatted[i]["date_releve_prec"] = factures_formatted[i]["date_releve"]
            else:
                factures_formatted[i]["date_releve_prec"] = factures_formatted[i]["date_releve"]
                
        try:
            d_rel = datetime.strptime(factures_formatted[i]["date_releve"], "%Y-%m-%d")
            next_rel = d_rel + timedelta(days=91)
            factures_formatted[i]["date_prochain_releve"] = next_rel.strftime("%Y-%m-%d")
        except:
            factures_formatted[i]["date_prochain_releve"] = factures_formatted[i]["date_releve"]
            
        try:
            d_saisie = datetime.strptime(factures_formatted[i]["date_saisie"], "%Y-%m-%d")
            next_fact = d_saisie + timedelta(days=91)
            factures_formatted[i]["date_prochaine_facture"] = next_fact.strftime("%Y-%m-%d")
        except:
            factures_formatted[i]["date_prochaine_facture"] = factures_formatted[i]["date_saisie"]
            
    return {
        "abonne": abonne,
        "factures": factures_formatted
    }

def _cache_key_for_creances_abonnes(user: dict, secteur: str | None, include_sans_creance: bool = False) -> tuple:
    sector_value = str(secteur or "").strip()
    if not _AUTH_ENABLED or user.get("is_admin"):
        return ("admin", sector_value, include_sans_creance)
    allowed_secs = _normalize_allowed_sectors(user.get("allowed_sectors"))
    if allowed_secs is None:
        return (user.get("username") or user.get("id") or "anon", sector_value, include_sans_creance)
    return (
        user.get("username") or user.get("id") or "anon",
        sector_value,
        tuple(sorted(allowed_secs)),
        include_sans_creance,
    )


def _finalize_creance_abonne_entry(d: dict, contentieux_map: dict, tribunal_map: dict = None) -> dict:
    ld = d["raw_last_payment"]
    if ld and len(ld) == 8:
        d["derniere_date_paiement"] = f"{ld[6:8]}/{ld[4:6]}/{ld[:4]}"
    else:
        d["derniere_date_paiement"] = "Aucun"
        d["raw_last_payment"] = None
    numab_key = d["numab"].upper()
    d["is_contentieux"] = (numab_key in contentieux_map)
    d["date_transmission"] = contentieux_map.get(numab_key)
    
    active_demarche = tribunal_map.get(numab_key) if tribunal_map is not None else None
    d["active_demarche"] = active_demarche
    d["transmis_cours"] = (active_demarche is not None)
    return d


def _build_creance_abonne_from_record(numab: str, abonne_rec, abonments_by_numab, quartier_names) -> dict:
    numab_key = numab.strip().upper()
    name = abonne_rec.get('RAISOC', '') or abonne_rec.get('NOM', '') if abonne_rec else 'Nom inconnu'
    if not name:
        name = 'Nom inconnu'
    tournee = str(abonne_rec.get('TOURNEE', '') if abonne_rec else '').strip()
    raw_typabon = str(abonne_rec.get('TYPABON', '') if abonne_rec else '').strip()
    bloc = str(abonne_rec.get('BLOC', '') if abonne_rec else '').strip() or '—'
    ndom = str(abonne_rec.get('NDOM', '') if abonne_rec else '').strip() or '—'

    abonment_rec = abonments_by_numab.get(numab_key)
    numser = str(abonment_rec.get('NUMSER', '') if abonment_rec else '').strip() or '—'
    raw_etat = str(abonment_rec.get('ETATCPT', '') if abonment_rec else '').strip()

    prefix = numab[:2]
    quart_name = quartier_names.get(prefix, f"Quartier {prefix}")
    return {
        "numab": numab,
        "name": name,
        "tournee": tournee if tournee else "—",
        "quartier_code": prefix,
        "quartier_name": quart_name,
        "type_abon": resolve_typabon_label(raw_typabon),
        "type_abon_code": raw_typabon or '—',
        "etat_cpt": resolve_etatcpt_label(raw_etat),
        "etat_cpt_code": raw_etat or '—',
        "adresse": resolve_rue_adresse(abonne_rec),
        "bloc": bloc,
        "ndom": ndom,
        "numser": numser,
        "raw_last_payment": None,
        "derniere_date_paiement": "Aucun",
        "nombre_creance": 0,
        "montant_creance": 0.0,
        "factures": [],
    }


def _compute_creances_abonnes_payload(user: dict, secteur: str | None, include_sans_creance: bool = False) -> dict:
    secteur = _enforce_sector(user, secteur)
    try:
        secteur_numabs = _secteur_numabs_set_for_user(user, secteur)
        date_arrete = _creance_date_arrete()
        debtors = {}
        tournees_set = set()

        with _get_auth_conn() as conn:
            rows = conn.execute("SELECT numab, date_transmission FROM legal_status WHERE is_contentieux = 1").fetchall()
            contentieux_map = {r["numab"].upper(): r["date_transmission"] for r in rows}
            
            rows_tribunal = conn.execute(
                "SELECT numab, has_mise_en_demeure, reglement_conciliation, transmis_cours, "
                "dossier_en_delibere, prononce_jugement, notification_jugement, appel, "
                "dossier_en_delibere_appel, rendu_arret, notification_arret, execution_jugement "
                "FROM dossiers_juridiques"
            ).fetchall()
            
            TRIBUNAL_STEPS_ORDERED = [
                ("execution_jugement", "Procédures d'exécution de l'arrêt"),
                ("notification_arret", "Notification de l'arrêt"),
                ("rendu_arret", "Rendu de l'arrêt"),
                ("dossier_en_delibere_appel", "Dossier en délibéré (Appel)"),
                ("appel", "Appel du jugement"),
                ("notification_jugement", "Notification du jugement"),
                ("prononce_jugement", "Prononcé du jugement"),
                ("dossier_en_delibere", "Dossier en délibéré"),
                ("transmis_cours", "Enregistrement au tribunal"),
                ("reglement_conciliation", "Échéancier accordé"),
                ("has_mise_en_demeure", "Mise en demeure"),
            ]
            
            tribunal_map = {}
            for r in rows_tribunal:
                for key, label in TRIBUNAL_STEPS_ORDERED:
                    if r[key]:
                        tribunal_map[r["numab"].upper()] = label
                        break

        records = itertools.chain(
            ((r, False) for r in MEM_FACTURES),
            ((r, True) for r in MEM_AVOIRS)
        )

        for r, is_avoir in records:
            numab = str(r.get('NUMAB', '') or '').strip()
            if not numab:
                continue
            if secteur_numabs is not None and numab.upper() not in secteur_numabs:
                continue

            datreg = str(r.get('DATREG') or '').strip()
            is_creance = is_unpaid_creance(r, is_avoir, date_arrete)

            if numab not in debtors:
                numab_key = numab.strip().upper()
                abonne_rec = abonnes_by_numab.get(numab_key)
                debtors[numab] = _build_creance_abonne_from_record(
                    numab, abonne_rec, abonments_by_numab, quartier_names
                )
                tournee = debtors[numab]["tournee"]
                if tournee and tournee != "—":
                    tournees_set.add(tournee)

            if datreg and datreg not in EMPTY_DATE_VALUES:
                cur_last = debtors[numab]["raw_last_payment"]
                if not cur_last or datreg > cur_last:
                    debtors[numab]["raw_last_payment"] = datreg

            if is_creance:
                delta = creance_monttc_delta(r, is_avoir)  # calculé une seule fois
                debtors[numab]["nombre_creance"] += 1
                debtors[numab]["montant_creance"] += delta
                periode_val = r.get('PERIODE')
                try:
                    periode = int(periode_val) if periode_val else 3
                except (ValueError, TypeError):
                    periode = 3
                debtors[numab]["factures"].append({
                    "date_fact": str(r.get('DATFACT', '') or '').strip(),
                    "montant": delta,
                    "periode": periode,
                })

        debtor_list = []
        seen_numabs = set()
        for d in debtors.values():
            d["montant_creance"] = round(d["montant_creance"], 2)
            has_creance = d["montant_creance"] >= 0.01
            sans_creance = d["nombre_creance"] == 0 and d["montant_creance"] < 0.01
            if has_creance or (include_sans_creance and sans_creance):
                debtor_list.append(_finalize_creance_abonne_entry(d, contentieux_map, tribunal_map))
                seen_numabs.add(d["numab"].strip().upper())

        if include_sans_creance:
            for abonne_rec in MEM_ABONNES:
                numab = str(abonne_rec.get('NUMAB', '') or '').strip()
                if not numab:
                    continue
                numab_key = numab.upper()
                if secteur_numabs is not None and numab_key not in secteur_numabs:
                    continue
                if numab_key in seen_numabs:
                    continue
                entry = _build_creance_abonne_from_record(
                    numab, abonne_rec, abonments_by_numab, quartier_names
                )
                tournee = entry["tournee"]
                if tournee and tournee != "—":
                    tournees_set.add(tournee)
                debtor_list.append(_finalize_creance_abonne_entry(entry, contentieux_map, tribunal_map))
                seen_numabs.add(numab_key)

        debtor_list.sort(key=lambda x: x["montant_creance"], reverse=True)

        tournees_list = sorted(tournees_set)

        quartiers_set = set()
        for d in debtor_list:
            q_code = d["quartier_code"]
            q_name = d["quartier_name"]
            quartiers_set.add((q_code, q_name))
        quartiers_list = [{"code": q_c, "name": q_n} for q_c, q_n in sorted(quartiers_set, key=lambda x: x[0])]

        return {
            "subscribers": debtor_list,
            "tournees": tournees_list,
            "quartiers": quartiers_list
        }

    except Exception as e:
        return {"error": str(e)}


@app.get("/creances_abonnes")
async def get_creances_abonnes(
    _user: dict = Depends(get_current_user),
    secteur: str = None,
    include_sans_creance: bool = False,
):
    cache_key = _cache_key_for_creances_abonnes(_user, secteur, include_sans_creance)
    cached = _creances_abonnes_cache.get(cache_key)
    if cached is not None:
        return cached

    # Exécution dans un thread pour ne pas bloquer la boucle d'événements
    payload = await run_in_threadpool(
        _compute_creances_abonnes_payload, _user, secteur, include_sans_creance
    )
    _creances_abonnes_cache[cache_key] = payload
    return payload


class LegalStatusUpdate(BaseModel):
    is_contentieux: bool

@app.post("/api/abonne/{numab}/legal_status")
def update_legal_status(numab: str, payload: LegalStatusUpdate, _user: dict = Depends(get_current_user)):
    numab_key = numab.strip().upper()
    _enforce_abonne(_user, abonnes_by_numab.get(numab_key))
    if not payload.is_contentieux:
        with _get_auth_conn() as conn:
            row = conn.execute(
                "SELECT has_mise_en_demeure, reglement_conciliation, transmis_cours, "
                "dossier_en_delibere, prononce_jugement, notification_jugement, appel, "
                "dossier_en_delibere_appel, rendu_arret, notification_arret, execution_jugement "
                "FROM dossiers_juridiques WHERE UPPER(numab) = ?",
                (numab_key,)
            ).fetchone()
            if row:
                TRIBUNAL_STEPS_ORDERED = [
                    ("execution_jugement", "Procédures d'exécution de l'arrêt"),
                    ("notification_arret", "Notification de l'arrêt"),
                    ("rendu_arret", "Rendu de l'arrêt"),
                    ("dossier_en_delibere_appel", "Dossier en délibéré (Appel)"),
                    ("appel", "Appel du jugement"),
                    ("notification_jugement", "Notification du jugement"),
                    ("prononce_jugement", "Prononcé du jugement"),
                    ("dossier_en_delibere", "Dossier en délibéré"),
                    ("transmis_cours", "Enregistrement au tribunal"),
                    ("reglement_conciliation", "Échéancier accordé"),
                    ("has_mise_en_demeure", "Mise en demeure"),
                ]
                for key, label in TRIBUNAL_STEPS_ORDERED:
                    if row[key]:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Impossible de retirer la transmission : le dossier a la démarche '{label}'."
                        )
    date_trans = datetime.now(timezone.utc).isoformat() if payload.is_contentieux else None
    try:
        with _get_auth_conn() as conn:
            conn.execute(
                "INSERT INTO legal_status (numab, is_contentieux, date_transmission) VALUES (?, ?, ?) ON CONFLICT(numab) DO UPDATE SET is_contentieux=excluded.is_contentieux, date_transmission=excluded.date_transmission",
                (numab_key, 1 if payload.is_contentieux else 0, date_trans)
            )
            if payload.is_contentieux:
                # Initialize dossier if not exists
                conn.execute(
                    "INSERT OR IGNORE INTO dossiers_juridiques (numab) VALUES (?)",
                    (numab_key,)
                )
            conn.commit()
        global _creances_abonnes_cache
        _creances_abonnes_cache.clear()
        return {"success": True}
    except Exception as e:
        print(f"Error updating legal status: {e}")
        raise HTTPException(status_code=500, detail="Database error")


@app.get("/api/abonne/{numab}/mises_en_demeure")
def get_mises_en_demeure_history(numab: str, _user: dict = Depends(get_current_user)):
    numab_key = numab.strip().upper()
    abonne = abonnes_by_numab.get(numab_key)
    _enforce_abonne(_user, abonne)
    if abonne is None:
        raise HTTPException(status_code=404, detail="Abonné introuvable.")
    with _get_auth_conn() as conn:
        rows = conn.execute(
            "SELECT id, date_edition FROM sent_notice_history "
            "WHERE numab = ? ORDER BY date_edition DESC, id DESC",
            (numab_key,),
        ).fetchall()
    return {"numab": numab_key, "history": [dict(row) for row in rows]}


@app.post("/api/abonne/{numab}/mises_en_demeure")
def record_sent_mise_en_demeure(numab: str, _user: dict = Depends(get_current_user)):
    numab_key = numab.strip().upper()
    abonne = abonnes_by_numab.get(numab_key)
    _enforce_abonne(_user, abonne)
    if abonne is None:
        raise HTTPException(status_code=404, detail="Abonné introuvable.")
    date_edition = datetime.now().date().isoformat()
    try:
        with _get_auth_conn() as conn:
            cursor = conn.execute(
                "INSERT INTO sent_notice_history (numab, date_edition) VALUES (?, ?)",
                (numab_key, date_edition),
            )
            conn.commit()
        return {
            "success": True,
            "entry": {"id": cursor.lastrowid, "date_edition": date_edition},
        }
    except sqlite3.Error as e:
        print(f"Error recording sent mise en demeure for {numab_key}: {e}")
        raise HTTPException(status_code=500, detail="Erreur lors de l'enregistrement de la mise en demeure.") from e

# --- Module Service Juridique (Dossiers & PDF) ---

class DossierJuridiqueUpdate(BaseModel):
    statut_abonne: str
    etape_recouvrement: str
    volet_recouvrement: str = "Actif"
    dette_verifiee: bool = False
    priorite_recouvrement: str = "Normale"
    prochaine_action: str = ""
    prochaine_action_date: str | None = None
    derniere_action: str = ""
    historique_actions: list | None = None
    has_mise_en_demeure: bool = False
    has_echeancier: bool = False
    transmis_huissier: bool = False
    transmis_cours: bool = False
    execution_jugement: bool = False
    reglement_conciliation: bool = False
    jugement_definitif: str | None = None
    appel: bool = False
    dossier_en_delibere: bool = False
    prononce_jugement: bool = False
    dossier_en_delibere_appel: bool = False
    rendu_arret: bool = False
    notification_jugement: bool = False
    notification_arret: bool = False
    nom_notaire: str | None = None
    coordonnees_notaire: str | None = None
    liste_heritiers: str | None = None
    date_declaration_creance: str | None = None
    motif: str | None = None
    echeancier_plan: list | None = None
    heritiers: list | None = None

@app.get("/api/abonne/{numab}/dossier")
def get_dossier_juridique(numab: str, _user: dict = Depends(get_current_user)):
    numab_key = numab.strip().upper()
    _enforce_abonne(_user, abonnes_by_numab.get(numab_key))
    try:
        with _get_auth_conn() as conn:
            row = conn.execute("SELECT * FROM dossiers_juridiques WHERE numab = ?", (numab_key,)).fetchone()
            if row:
                result = dict(row)
                # Parse JSON fields
                if result.get('echeancier_plan') and isinstance(result['echeancier_plan'], str):
                    result['echeancier_plan'] = json.loads(result['echeancier_plan'])
                if result.get('heritiers') and isinstance(result['heritiers'], str):
                    result['heritiers'] = json.loads(result['heritiers'])
                if result.get('historique_actions') and isinstance(result['historique_actions'], str):
                    result['historique_actions'] = json.loads(result['historique_actions'])
                elif not result.get('historique_actions'):
                    result['historique_actions'] = []
                return result
            else:
                return {
                    "numab": numab_key,
                    "statut_abonne": "Actif",
                    "etape_recouvrement": "Amiable",
                    "volet_recouvrement": "Actif",
                    "dette_verifiee": 0,
                    "priorite_recouvrement": "Normale",
                    "prochaine_action": "",
                    "prochaine_action_date": None,
                    "derniere_action": "",
                    "historique_actions": [],
                    "has_mise_en_demeure": 0,
                    "has_echeancier": 0,
                    "transmis_huissier": 0,
                    "transmis_cours": 0,
                    "execution_jugement": 0,
                    "reglement_conciliation": 0,
                    "jugement_definitif": None,
                    "appel": 0,
                    "dossier_en_delibere": 0,
                    "prononce_jugement": 0,
                    "dossier_en_delibere_appel": 0,
                    "rendu_arret": 0,
                    "notification_jugement": 0,
                    "notification_arret": 0,
                    "nom_notaire": None,
                    "coordonnees_notaire": None,
                    "liste_heritiers": None,
                    "date_declaration_creance": None,
                    "motif": None,
                    "echeancier_plan": [],
                    "heritiers": []
                }
    except Exception as e:
        print(f"Error getting dossier: {e}")
        raise HTTPException(status_code=500, detail="Database error")

@app.get("/api/dossiers")
def get_all_dossiers(_user: dict = Depends(get_current_user)):
    """Retourne tous les dossiers juridiques avec les infos abonnés enrichies."""
    try:
        with _get_auth_conn() as conn:
            rows = conn.execute("""
                SELECT l.numab, l.date_transmission, d.numab AS has_dossier, d.statut_abonne, d.etape_recouvrement,
                       d.volet_recouvrement, d.dette_verifiee, d.priorite_recouvrement,
                       d.prochaine_action, d.prochaine_action_date, d.derniere_action, d.historique_actions,
                       d.has_mise_en_demeure, d.has_echeancier, d.transmis_huissier, d.transmis_cours,
                       d.execution_jugement, d.reglement_conciliation, d.jugement_definitif, d.appel,
                       d.dossier_en_delibere, d.prononce_jugement, d.dossier_en_delibere_appel,
                       d.rendu_arret, d.notification_jugement, d.notification_arret,
                       d.updated_at, d.motif, d.echeancier_plan, d.heritiers
                FROM legal_status l
                LEFT JOIN dossiers_juridiques d ON UPPER(d.numab) = UPPER(l.numab)
                WHERE l.is_contentieux = 1
                ORDER BY COALESCE(d.updated_at, l.date_transmission) DESC
            """).fetchall()
            
            result = []
            allowed_sectors = _get_user_abonne_sectors(_user)
            for row in rows:
                d = dict(row)
                numab_key = d["numab"].strip().upper()
                # Enrich with abonné info
                abonne_rec = abonnes_by_numab.get(numab_key)
                if allowed_sectors is not None and (
                    not abonne_rec
                    or str(abonne_rec.get("SECTEUR", "")).strip().zfill(2)
                    not in allowed_sectors
                ):
                    continue
                d["name"] = abonne_rec.get("RAISOC") or abonne_rec.get("NOM") or "Inconnu" if abonne_rec else "Inconnu"
                d["adresse"] = resolve_rue_adresse(abonne_rec) if abonne_rec else "—"
                d["tournee"] = str(abonne_rec.get("TOURNEE", "") if abonne_rec else "").strip() or "—"
                raw_typabon = str(abonne_rec.get('TYPABON', '') if abonne_rec else '').strip()
                d["type_abon_code"] = raw_typabon or '—'
                d["type_abon"] = resolve_typabon_label(raw_typabon)
                d["secteur"] = str(abonne_rec.get("SECTEUR", "") if abonne_rec else "").strip().zfill(2) or "—"
                
                # Default empty values for dossiers that are not taken charge of yet
                if d.get("has_dossier") is None:
                    d["has_dossier"] = None
                    d["statut_abonne"] = "Actif"
                    d["etape_recouvrement"] = "Amiable"
                    d["volet_recouvrement"] = "Actif"
                    d["dette_verifiee"] = 0
                    d["priorite_recouvrement"] = "Normale"
                    d["prochaine_action"] = ""
                    d["prochaine_action_date"] = None
                    d["derniere_action"] = ""
                    d["historique_actions"] = []
                    d["has_mise_en_demeure"] = 0
                    d["has_echeancier"] = 0
                    d["transmis_huissier"] = 0
                    d["transmis_cours"] = 0
                    d["execution_jugement"] = 0
                    d["reglement_conciliation"] = 0
                    d["jugement_definitif"] = None
                    d["appel"] = 0
                    d["dossier_en_delibere"] = 0
                    d["prononce_jugement"] = 0
                    d["dossier_en_delibere_appel"] = 0
                    d["rendu_arret"] = 0
                    d["notification_jugement"] = 0
                    d["notification_arret"] = 0
                    d["updated_at"] = d["date_transmission"]
                else:
                    d["has_dossier"] = d["numab"]
                # Enrich with creance info from debtors
                result.append(d)
            
            return {"dossiers": result}
    except Exception as e:
        print(f"Error listing dossiers: {e}")
        raise HTTPException(status_code=500, detail="Database error")

@app.post("/api/abonne/{numab}/dossier")
def update_dossier_juridique(numab: str, payload: DossierJuridiqueUpdate, _user: dict = Depends(get_current_user)):
    numab_key = numab.strip().upper()
    _enforce_abonne(_user, abonnes_by_numab.get(numab_key))
    if payload.volet_recouvrement not in {"Actif", "Résilié"}:
        raise HTTPException(status_code=422, detail="Volet de recouvrement invalide.")
    if payload.priorite_recouvrement not in {"Faible", "Normale", "Élevée", "Critique"}:
        raise HTTPException(status_code=422, detail="Priorité de recouvrement invalide.")
    if payload.statut_abonne == "Suspendu" and not (payload.motif or "").strip():
        raise HTTPException(status_code=422, detail="Le motif de suspension est obligatoire.")
    if payload.prochaine_action and not payload.prochaine_action_date:
        raise HTTPException(status_code=422, detail="La date de la prochaine action est obligatoire.")
    if payload.prochaine_action_date:
        try:
            datetime.strptime(payload.prochaine_action_date, "%Y-%m-%d")
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Date de la prochaine action invalide.") from exc
    judicial_stage = any((
        payload.transmis_cours,
        payload.transmis_huissier,
        payload.execution_jugement,
        payload.dossier_en_delibere,
        payload.prononce_jugement,
        payload.notification_jugement,
        payload.appel,
        payload.rendu_arret,
    ))
    if judicial_stage and not payload.dette_verifiee:
        raise HTTPException(
            status_code=422,
            detail="La dette doit être vérifiée avant toute démarche judiciaire.",
        )
    try:
        with _get_auth_conn() as conn:
            conn.execute("""
                INSERT INTO dossiers_juridiques (
                    numab, statut_abonne, etape_recouvrement, has_mise_en_demeure,
                    volet_recouvrement, dette_verifiee, priorite_recouvrement,
                    prochaine_action, prochaine_action_date, derniere_action, historique_actions,
                    has_echeancier, transmis_huissier, transmis_cours, execution_jugement,
                    reglement_conciliation, jugement_definitif, appel,
                    dossier_en_delibere, prononce_jugement, dossier_en_delibere_appel,
                    rendu_arret, notification_jugement, notification_arret,
                    nom_notaire, coordonnees_notaire, liste_heritiers, date_declaration_creance,
                    motif, echeancier_plan, heritiers, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(numab) DO UPDATE SET
                    statut_abonne=excluded.statut_abonne,
                    etape_recouvrement=excluded.etape_recouvrement,
                    volet_recouvrement=excluded.volet_recouvrement,
                    dette_verifiee=excluded.dette_verifiee,
                    priorite_recouvrement=excluded.priorite_recouvrement,
                    prochaine_action=excluded.prochaine_action,
                    prochaine_action_date=excluded.prochaine_action_date,
                    derniere_action=excluded.derniere_action,
                    historique_actions=excluded.historique_actions,
                    has_mise_en_demeure=excluded.has_mise_en_demeure,
                    has_echeancier=excluded.has_echeancier,
                    transmis_huissier=excluded.transmis_huissier,
                    transmis_cours=excluded.transmis_cours,
                    execution_jugement=excluded.execution_jugement,
                    reglement_conciliation=excluded.reglement_conciliation,
                    jugement_definitif=excluded.jugement_definitif,
                    appel=excluded.appel,
                    dossier_en_delibere=excluded.dossier_en_delibere,
                    prononce_jugement=excluded.prononce_jugement,
                    dossier_en_delibere_appel=excluded.dossier_en_delibere_appel,
                    rendu_arret=excluded.rendu_arret,
                    notification_jugement=excluded.notification_jugement,
                    notification_arret=excluded.notification_arret,
                    nom_notaire=excluded.nom_notaire,
                    coordonnees_notaire=excluded.coordonnees_notaire,
                    liste_heritiers=excluded.liste_heritiers,
                    date_declaration_creance=excluded.date_declaration_creance,
                    motif=excluded.motif,
                    echeancier_plan=excluded.echeancier_plan,
                    heritiers=excluded.heritiers,
                    updated_at=CURRENT_TIMESTAMP
            """, (
                numab_key, payload.statut_abonne, payload.etape_recouvrement,
                1 if payload.has_mise_en_demeure else 0,
                payload.volet_recouvrement,
                1 if payload.dette_verifiee else 0,
                payload.priorite_recouvrement,
                payload.prochaine_action,
                payload.prochaine_action_date,
                payload.derniere_action,
                json.dumps(payload.historique_actions) if payload.historique_actions else None,
                1 if payload.has_echeancier else 0,
                1 if payload.transmis_huissier else 0,
                1 if payload.transmis_cours else 0,
                1 if payload.execution_jugement else 0,
                1 if payload.reglement_conciliation else 0,
                payload.jugement_definitif,
                1 if payload.appel else 0,
                1 if payload.dossier_en_delibere else 0,
                1 if payload.prononce_jugement else 0,
                1 if payload.dossier_en_delibere_appel else 0,
                1 if payload.rendu_arret else 0,
                1 if payload.notification_jugement else 0,
                1 if payload.notification_arret else 0,
                payload.nom_notaire, payload.coordonnees_notaire,
                payload.liste_heritiers, payload.date_declaration_creance,
                payload.motif,
                json.dumps(payload.echeancier_plan) if payload.echeancier_plan else None,
                json.dumps(payload.heritiers) if payload.heritiers else None
            ))
            conn.commit()
        return {"success": True}
    except Exception as e:
        print(f"Error updating dossier: {e}")
        raise HTTPException(status_code=500, detail="Database error")

from fastapi.responses import StreamingResponse
import io
try:
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
except ImportError:
    pass

@app.get("/api/abonne/{numab}/pdf_mise_en_demeure")
def generate_pdf_mise_en_demeure(numab: str, _user: dict = Depends(get_current_user)):
    numab_key = numab.strip().upper()
    _enforce_abonne(_user, abonnes_by_numab.get(numab_key))
    buffer = io.BytesIO()
    c = canvas.Canvas(buffer, pagesize=A4)
    height = A4[1]
    
    c.setFont("Helvetica-Bold", 16)
    c.drawString(50, height - 80, "MISE EN DEMEURE AVANT POURSUITES")
    
    c.setFont("Helvetica", 12)
    c.drawString(50, height - 130, f"À l'attention de l'abonné n° {numab_key}")
    c.drawString(50, height - 160, "Par la présente, nous vous mettons en demeure de bien vouloir")
    c.drawString(50, height - 180, "régulariser votre situation concernant vos factures impayées.")
    c.drawString(50, height - 220, "À défaut d'un paiement sous 8 jours, votre dossier sera transmis")
    c.drawString(50, height - 240, "à la juridiction compétente pour un recouvrement forcé.")
    
    c.drawString(50, height - 300, f"Fait le {datetime.now().strftime('%d/%m/%Y')}")
    c.drawString(50, height - 320, "Le Service Juridique")
    
    c.showPage()
    c.save()
    buffer.seek(0)
    return StreamingResponse(
        buffer, 
        media_type="application/pdf", 
        headers={"Content-Disposition": f"attachment; filename=mise_en_demeure_{numab_key}.pdf"}
    )

@app.get("/api/abonne/{numab}/pdf_declaration_creance")
def generate_pdf_declaration_creance(numab: str, _user: dict = Depends(get_current_user)):
    numab_key = numab.strip().upper()
    _enforce_abonne(_user, abonnes_by_numab.get(numab_key))
    
    with _get_auth_conn() as conn:
        dossier = conn.execute("SELECT * FROM dossiers_juridiques WHERE numab = ?", (numab_key,)).fetchone()
    
    notaire = dossier["nom_notaire"] if dossier and dossier["nom_notaire"] else "Maître Inconnu"
    
    buffer = io.BytesIO()
    c = canvas.Canvas(buffer, pagesize=A4)
    height = A4[1]
    
    c.setFont("Helvetica-Bold", 16)
    c.drawString(50, height - 80, "DÉCLARATION DE CRÉANCE - SUCCESSION")
    
    c.setFont("Helvetica", 12)
    c.drawString(50, height - 130, f"Dossier Abonné Décédé : {numab_key}")
    c.drawString(50, height - 160, f"Destinataire : Étude de {notaire}")
    c.drawString(50, height - 200, "Maître,")
    c.drawString(50, height - 220, "Nous vous prions de bien vouloir trouver ci-joint la déclaration")
    c.drawString(50, height - 240, "de créance de notre établissement dans le cadre de la succession")
    c.drawString(50, height - 260, "du titulaire de l'abonnement susmentionné.")
    
    c.drawString(50, height - 320, f"Fait le {datetime.now().strftime('%d/%m/%Y')}")
    c.drawString(50, height - 340, "Le Service Juridique")
    
    c.showPage()
    c.save()
    buffer.seek(0)
    return StreamingResponse(
        buffer, 
        media_type="application/pdf", 
        headers={"Content-Disposition": f"attachment; filename=declaration_creance_{numab_key}.pdf"}
    )



@app.get("/creances_institutions")
def get_creances_institutions(_user: dict = Depends(get_current_user), only_with_creance: bool = True, secteur: str = None):
    secteur = _enforce_sector(_user, secteur)
    """
    Créances liées aux institutions (liens institutionnels + organismes payeurs),
    enrichies via abonnés, contrats, adresses et factures impayées.
    """
    if not is_db_ready:
        return {"status": "loading", "message": db_loading_status, "ready": False}
    try:
        date_arrete = _creance_date_arrete()
        secteur_numabs = _secteur_numabs_set(secteur)

        abinstit_numabs = set()
        for link in MEM_ABINSTIT:
            numab = str(link.get('NUMAB', '') or '').strip().upper()
            if not numab or not is_valid_institution_link(link):
                continue
            if secteur_numabs is None or numab in secteur_numabs:
                abinstit_numabs.add(numab)

        debtors = {}
        records = itertools.chain(
            ((r, False) for r in MEM_FACTURES),
            ((r, True) for r in MEM_AVOIRS)
        )

        for r, is_avoir in records:
            numab = str(r.get('NUMAB', '') or '').strip()
            if not numab:
                continue
            numab_key = numab.upper()
            if numab_key not in abinstit_numabs:
                continue

            datreg = str(r.get('DATREG') or '').strip()
            is_creance = is_unpaid_creance(r, is_avoir, date_arrete)

            if numab_key not in debtors:
                debtors[numab_key] = {
                    "raw_last_payment": None,
                    "derniere_date_paiement": "Aucun",
                    "nombre_creance": 0,
                    "montant_creance": 0.0,
                    "factures": [],
                }

            if datreg and datreg not in EMPTY_DATE_VALUES:
                cur_last = debtors[numab_key]["raw_last_payment"]
                if not cur_last or datreg > cur_last:
                    debtors[numab_key]["raw_last_payment"] = datreg

            if is_creance:
                debtors[numab_key]["nombre_creance"] += 1
                debtors[numab_key]["montant_creance"] += creance_monttc_delta(r, is_avoir)
                periode_val = r.get('PERIODE')
                try:
                    periode = int(periode_val) if periode_val else 3
                except (ValueError, TypeError):
                    periode = 3
                debtors[numab_key]["factures"].append({
                    "date_fact": str(r.get('DATFACT', '') or '').strip(),
                    "montant": creance_monttc_delta(r, is_avoir),
                    "periode": periode,
                })

        rows = []
        for link in MEM_ABINSTIT:
            numab = str(link.get('NUMAB', '') or '').strip()
            if not numab:
                continue
            numab_key = numab.upper()
            if numab_key not in abinstit_numabs:
                continue

            codinstit = str(link.get('CODINSTIT', '') or '').strip()
            unite_link = str(link.get('UNITE', '') or '').strip()
            raisoc_link = str(link.get('RAISOC', '') or '').strip()
            agent = str(link.get('AGENT', '') or '').strip() or '—'

            inst_rec = resolve_instit_record(codinstit, unite_link)
            lib_instit = str(inst_rec.get('LIBINSTIT', '') if inst_rec else '').strip() or '—'
            adr_instit = str(inst_rec.get('ADR1', '') if inst_rec else '').strip()
            if inst_rec and str(inst_rec.get('ADR2', '')).strip():
                adr_instit = (adr_instit + ' — ' + str(inst_rec.get('ADR2', '')).strip()).strip(' —')

            abonne_rec = abonnes_by_numab.get(numab_key)
            abonment_rec = abonments_by_numab.get(numab_key)

            if raisoc_link:
                name = raisoc_link
            elif abonne_rec:
                name = str(abonne_rec.get('RAISOC', '') or abonne_rec.get('NOM', '') or '').strip()
            else:
                name = '—'
            if not name:
                name = '—'

            raw_typabon = str(abonne_rec.get('TYPABON', '') if abonne_rec else '').strip()
            bloc = str(abonne_rec.get('BLOC', '') if abonne_rec else '').strip() or '—'
            ndom = str(abonne_rec.get('NDOM', '') if abonne_rec else '').strip() or '—'
            tournee = str(abonne_rec.get('TOURNEE', '') if abonne_rec else '').strip() or '—'

            numser = str(abonment_rec.get('NUMSER', '') if abonment_rec else '').strip() or '—'
            raw_etat = str(abonment_rec.get('ETATCPT', '') if abonment_rec else '').strip()

            debt = debtors.get(numab_key, {
                "raw_last_payment": None,
                "nombre_creance": 0,
                "montant_creance": 0.0,
                "factures": [],
            })
            montant = round(float(debt.get("montant_creance") or 0), 2)
            nb_creance = int(debt.get("nombre_creance") or 0)
            if only_with_creance and (montant < 0.01 or nb_creance < 1):
                continue

            ld = debt.get("raw_last_payment")
            if ld and len(ld) == 8:
                derniere_date_paiement = f"{ld[6:8]}/{ld[4:6]}/{ld[:4]}"
            else:
                derniere_date_paiement = "Aucun"

            unite_code = unite_link or (str(inst_rec.get('UNITE', '')).strip() if inst_rec else '')
            rows.append({
                "codinstit": codinstit or '—',
                "lib_instit": lib_instit,
                "adr_instit": adr_instit or '—',
                "numab": numab,
                "raisoc": name,
                "adresse": resolve_rue_adresse(abonne_rec),
                "bloc": bloc,
                "ndom": ndom,
                "type_abon": resolve_typabon_label(raw_typabon),
                "etat_cpt": resolve_etatcpt_label(raw_etat),
                "numser": numser,
                "tournee": tournee,
                "agent": agent,
                "unite": resolve_unite_label(unite_code),
                "unite_code": unite_code or '—',
                "nombre_creance": nb_creance,
                "montant_creance": montant,
                "derniere_date_paiement": derniere_date_paiement,
                "raw_last_payment": ld if ld and len(ld) == 8 else None,
                "factures": debt.get("factures", []),
            })

        rows.sort(key=lambda x: (-x["montant_creance"], x["lib_instit"], x["numab"]))

        return {
            "rows": rows,
            "total_links": sum(1 for link in MEM_ABINSTIT if is_valid_institution_link(link)),
            "institutions_count": len(MEM_INSTIT),
            "with_creance_count": len(rows) if only_with_creance else sum(1 for r in rows if r["montant_creance"] >= 0.01),
        }

    except Exception as e:
        return {"error": str(e)}


@app.get("/creance_subscribers")
def get_creance_subscribers(_user: dict = Depends(get_current_user), start_date: str = None, end_date: str = None, target_name: str = None, column: str = None, secteur: str = None):
    secteur = _enforce_sector(_user, secteur)
    try:
        EMPTY_DATE_VALUES = {'', '        ', '19000101', '00000000', None}
        target_date = end_date if end_date else '99991231'
        secteur_numabs = _secteur_numabs_set(secteur)

        records = itertools.chain(
            ((r, False) for r in MEM_FACTURES),
            ((r, True) for r in MEM_AVOIRS)
        )

        def normalize_category_name(value):
            if value is None:
                return ''
            text = str(value)
            text = text.replace('–', '-').replace('—', '-')
            text = ''.join(ch for ch in text.lower() if ch.isalnum() or ch in ('-', ' '))
            text = text.replace('-', ' ')
            text = ' '.join(text.split())
            return text

        subscribers_data = {} # numab -> {numab, name, type_abonne, commune, amount, count}
        subscriber_ca_data: dict[str, dict[str, float]] = {}

        for r, is_avoir in records:
            numab_r = str(r.get('NUMAB', '') or '').strip().upper()
            if secteur_numabs is not None and numab_r not in secteur_numabs:
                continue

            datsaisie = str(r.get('DATSAISIE') or '').strip()
            datreg  = str(r.get('DATREG') or '').strip()
            
            # 1. Activity filters
            is_in_saisie = True
            if start_date and datsaisie < start_date:
                is_in_saisie = False
            if end_date and datsaisie > end_date:
                is_in_saisie = False

            is_in_reg = True
            if datreg in EMPTY_DATE_VALUES:
                is_in_reg = False
            else:
                if start_date and datreg < start_date:
                    is_in_reg = False
                if end_date and datreg > end_date:
                    is_in_reg = False

            is_creance_arretee = False
            if not is_avoir:
                if datsaisie and datsaisie <= target_date:
                    if datreg in EMPTY_DATE_VALUES or datreg > target_date:
                        is_creance_arretee = True
            else:
                datanul = str(r.get('DATANUL') or '').strip()
                if datsaisie and datsaisie <= target_date:
                    if datanul and datanul > target_date:
                        if datreg in EMPTY_DATE_VALUES or datreg > target_date:
                            is_creance_arretee = True

            # Skip if doesn't match any criteria
            if not is_in_saisie and not is_in_reg and not is_creance_arretee:
                continue

            tp = str(r.get('TYPE') or '').strip()
            periode = str(r.get('PERIODE') or '').strip()
            monttc  = float(r.get('MONTTC') or 0)
            timbre  = float(r.get('TIMBRE') or 0)
            
            numab   = str(r.get('NUMAB', '') or '').strip()
            typabon = str(r.get('TYPABON', '') or '').strip()
            codcom  = _abonne_codcom(numab)

            # Category determination
            section = None
            categorie = ""

            if tp == 'E':
                section = 'EAU'
                if typabon == '15':
                    categorie = 'VENTE EN GROS'
                elif '10' <= typabon <= '19':
                    categorie = 'MENAGES'
                elif '20' <= typabon <= '29':
                    categorie = 'ADMINISTRATIONS'
                elif '30' <= typabon <= '39':
                    categorie = 'SERVICES'
                elif '40' <= typabon <= '49':
                    categorie = 'INDUSTRIE & TOURISME'
                else:
                    categorie = f'AUTRE EAU ({typabon})'
            elif tp == 'C' and periode == '0002':
                section = 'EAU'
                categorie = 'E/CITERNE'
            elif tp == '6':
                section = 'EAU'
                categorie = 'E/MANQUE A GAGNER'
            elif tp != '':
                section = 'PRESTATIONS'
                cl_design = classe_map.get((tp, '****'), tp)
                cs_design = classe_map.get((tp, periode), periode)
                categorie = f"{cl_design} / {cs_design}"

            if not section:
                continue

            # Filter by category name (normalize exact display strings vs backend identifiers)
            if target_name:
                target_norm = normalize_category_name(target_name)
                category_norm = normalize_category_name(categorie)
                if target_norm and category_norm != target_norm:
                    target_baseless = target_norm.replace('0', '').replace('1', '').replace('2', '').replace('3', '').replace('4', '').replace('5', '').replace('6', '').replace('7', '').replace('8', '').replace('9', '').strip()
                    category_baseless = category_norm.replace('0', '').replace('1', '').replace('2', '').replace('3', '').replace('4', '').replace('5', '').replace('6', '').replace('7', '').replace('8', '').replace('9', '').strip()
                    if category_norm != target_norm and category_baseless != target_baseless:
                        continue

            if is_in_saisie and not is_avoir:
                ca_data = subscriber_ca_data.setdefault(
                    numab,
                    {"ca_eau": 0.0, "ca_prestation": 0.0},
                )
                if section == "EAU":
                    ca_data["ca_eau"] += monttc
                elif section == "PRESTATIONS":
                    ca_data["ca_prestation"] += monttc

            # Determine matching amount based on selected column
            amount = 0.0
            matched = False

            if column == 'ca_eau':
                if section == 'EAU' and is_in_saisie and not is_avoir:
                    amount = monttc
                    matched = True
            elif column == 'ca_prestation':
                if section == 'PRESTATIONS' and is_in_saisie and not is_avoir:
                    amount = monttc
                    matched = True
            elif column == 'ca': # Total CA
                if is_in_saisie and not is_avoir:
                    amount = monttc
                    matched = True
            elif column == 'ca_recouvre':
                if is_in_saisie and not is_avoir:
                    is_paid = datreg not in EMPTY_DATE_VALUES and datreg <= target_date
                    if is_paid:
                        amount = monttc
                        matched = True
            elif column == 'recouvre':
                if is_in_reg:
                    amount = monttc + timbre
                    matched = True
            elif column == 'creance':
                if is_creance_arretee:
                    amount = monttc
                    matched = True

            if matched and abs(amount) >= 0.01:
                if numab not in subscribers_data:
                    abonne_rec = abonnes_by_numab.get(numab)
                    name = abonne_rec.get('RAISOC', 'Nom inconnu') if abonne_rec else 'Nom inconnu'
                    raw_typabon = str(abonne_rec.get('TYPABON', '')).strip() if abonne_rec else typabon
                    t_rec = tabcodes_by_code.get("T" + raw_typabon)
                    type_abonne_str = t_rec.get('LIBELLE', f"Type {raw_typabon}") if t_rec else f"Type {raw_typabon}"

                    libcom = communes_by_code.get(codcom, {}).get('LIBCOM', codcom)

                    subscribers_data[numab] = {
                        "numab": numab,
                        "name": name,
                        "type_abonne": type_abonne_str,
                        "commune": libcom,
                        "amount": 0.0,
                        "count": 0
                    }
                
                subscribers_data[numab]["amount"] += amount
                subscribers_data[numab]["count"] += 1

        # Format list and sort by amount desc
        result_list = list(subscribers_data.values())
        for x in result_list:
            x["amount"] = round(x["amount"], 2)
            ca_data = subscriber_ca_data.get(x["numab"], {})
            x["ca_eau"] = round(ca_data.get("ca_eau", 0.0), 2)
            x["ca_prestation"] = round(ca_data.get("ca_prestation", 0.0), 2)
        result_list.sort(key=lambda x: abs(x["amount"]), reverse=True)

        return {"subscribers": result_list}

    except Exception as e:
        return {"error": str(e)}

# /api/nin_stats endpoint removed (NIN feature deprecated)


if __name__ == "__main__":
    import uvicorn
    host = os.environ.get("EPEOR_HOST", "127.0.0.1")
    port = int(os.environ.get("EPEOR_PORT", "8000"))
    print(f"[INFO] EPEOR API listening on http://{host}:{port}")
    uvicorn.run("main:app", host=host, port=port, reload=False)
