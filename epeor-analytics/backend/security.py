import hashlib
import re
import secrets

ALLOWED_USER_UPDATE_COLUMNS = {
    "username",
    "username_hash",
    "display_name",
    "salt",
    "password",
    "allowed_sectors",
}

_USERNAME_RE = re.compile(r"^[a-z0-9_]{3,32}$")
_PASSWORD_RE = re.compile(r"^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$")
_PASSWORD_HASH_RE = re.compile(r"^pbkdf2_sha256\$([0-9]+)\$([0-9a-fA-F]{64})$")
_LEGACY_HASH_RE = re.compile(r"^[0-9a-fA-F]{64}$")

PBKDF2_ITERATIONS = 600_000
_LEGACY_ITERATIONS = 200_000


def hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
    if salt is None:
        salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        PBKDF2_ITERATIONS,
    )
    return salt, f"pbkdf2_sha256${PBKDF2_ITERATIONS}${key.hex()}"


def _parse_password_hash(stored_hash: str) -> tuple[int, str] | None:
    if not isinstance(stored_hash, str):
        return None

    match = _PASSWORD_HASH_RE.fullmatch(stored_hash)
    if match:
        try:
            iterations = int(match.group(1))
        except ValueError:
            return None
        if iterations > 0:
            return iterations, match.group(2)
        return None

    if _LEGACY_HASH_RE.fullmatch(stored_hash):
        return _LEGACY_ITERATIONS, stored_hash
    return None


def verify_password(password: str, salt: str, stored_hash: str) -> bool:
    parsed_hash = _parse_password_hash(stored_hash)
    if parsed_hash is None or not isinstance(password, str) or not isinstance(salt, str):
        return False

    iterations, expected_hash = parsed_hash
    try:
        computed_hash = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            iterations,
        ).hex()
    except (OverflowError, TypeError, UnicodeEncodeError, ValueError):
        return False
    return secrets.compare_digest(computed_hash, expected_hash)


def needs_rehash(stored_hash: str) -> bool:
    parsed_hash = _parse_password_hash(stored_hash)
    return parsed_hash is None or parsed_hash[0] < PBKDF2_ITERATIONS


def build_safe_user_update_assignments(values: dict[str, object]) -> list[tuple[str, object]]:
    """Construit des assignments SQL sûrs pour les mises à jour utilisateur.

    Seuls les champs explicitement autorisés sont acceptés. Toute tentative de
    fournir un nom de colonne non listé lève une exception.
    """
    assignments: list[tuple[str, object]] = []
    for column, value in values.items():
        if column not in ALLOWED_USER_UPDATE_COLUMNS:
            raise ValueError(f"Colonne non autorisée pour mise à jour utilisateur: {column}")
        assignments.append((column, value))
    return assignments


def validate_username(username: str) -> str:
    """Valide et normalise un nom d'utilisateur."""
    normalized = (username or "").strip().lower()
    if not normalized:
        raise ValueError("Nom d'utilisateur requis")
    if not _USERNAME_RE.fullmatch(normalized):
        raise ValueError("Le nom d'utilisateur ne doit contenir que lettres, chiffres, underscore et faire 3 à 32 caractères")
    return normalized


def validate_password(password: str) -> str:
    """Valide un mot de passe selon une politique minimale simple."""
    if not password or len(password) < 8:
        raise ValueError("Le mot de passe doit faire au moins 8 caractères")
    if not _PASSWORD_RE.fullmatch(password):
        raise ValueError("Le mot de passe doit contenir au moins une minuscule, une majuscule et un chiffre")
    return password
