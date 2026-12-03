import hashlib
import unittest

from backend import security


class PasswordHashingTests(unittest.TestCase):
    def test_hash_password_uses_current_format_and_verifies(self):
        password = "StrongPass1"
        salt, stored_hash = security.hash_password(password)

        self.assertTrue(stored_hash.startswith("pbkdf2_sha256$600000$"))
        self.assertTrue(security.verify_password(password, salt, stored_hash))
        self.assertFalse(security.verify_password("WrongPass1", salt, stored_hash))
        self.assertFalse(security.needs_rehash(stored_hash))

    def test_legacy_hash_verifies_and_needs_rehash(self):
        password = "StrongPass1"
        salt = "0123456789abcdef0123456789abcdef"
        stored_hash = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            security._LEGACY_ITERATIONS,
        ).hex()

        self.assertTrue(security.verify_password(password, salt, stored_hash))
        self.assertTrue(security.needs_rehash(stored_hash))

    def test_malformed_hashes_are_rejected(self):
        for stored_hash in ("pbkdf2_sha256$abc$00", "pbkdf2_sha256$600000"):
            with self.subTest(stored_hash=stored_hash):
                self.assertFalse(
                    security.verify_password("StrongPass1", "salt", stored_hash)
                )


if __name__ == "__main__":
    unittest.main()
