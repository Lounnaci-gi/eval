import os
import sqlite3
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from backend import main


class VisitorSecuritySignalTests(unittest.TestCase):
    def test_api_docs_are_disabled_in_production_and_enabled_locally(self):
        with patch.dict(os.environ, {"EPEOR_ENV": "production"}, clear=True):
            self.assertEqual(main._api_docs_urls(), (None, None, None))

        with patch.dict(os.environ, {"EPEOR_ENV": "development"}, clear=True):
            self.assertEqual(
                main._api_docs_urls(),
                ("/docs", "/redoc", "/openapi.json"),
            )

    def test_scan_http_failure_and_legacy_events_are_separate(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            db_path = os.path.join(temp_dir, "users.db")
            with patch.object(main, "AUTH_DB_PATH", db_path):
                main._init_auth_db()
                main._record_scan_attempt("/.env", "GET", 404)
                main._record_http_failure("/api/auth/me", "GET", 401)

                today = datetime.now(timezone.utc).date().isoformat()
                conn = sqlite3.connect(db_path)
                try:
                    conn.execute(
                        """
                        INSERT INTO visitor_scan_attempts
                            (visit_date, path, method, response_status, attempt_count, last_seen)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (today, "/search", "GET", 401, 3, datetime.now(timezone.utc).isoformat()),
                    )
                    conn.commit()
                finally:
                    conn.close()

                stats = main.visitor_stats(current_user={"is_admin": True}, days=14)

        self.assertEqual(stats["scan_attempts"]["today"], 1)
        self.assertEqual(stats["http_failures"]["today"], 1)
        self.assertEqual(stats["legacy_signals"]["last_30_days"], 3)
        self.assertEqual(stats["scan_attempts"]["recent"][0]["path"], "/.env")
        self.assertEqual(stats["http_failures"]["recent"][0]["status"], 401)
        self.assertEqual(stats["legacy_signals"]["recent"][0]["path"], "/search")


if __name__ == "__main__":
    unittest.main()
