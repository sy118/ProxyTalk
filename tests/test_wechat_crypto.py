from __future__ import annotations

import hashlib
import hmac
from pathlib import Path
import struct
import tempfile
import unittest

from Crypto.Cipher import AES

from worker.proxytalk.wechat_crypto import (
    PAGE_SIZE,
    RESERVE_SIZE,
    SQLITE_HEADER,
    decrypt_database,
    decrypt_page,
    derive_hmac_key,
    page_hmac_is_valid,
)
from worker.proxytalk.errors import ProxyTalkError


KEY = bytes(range(32))
SALT = bytes(range(16, 32))


def encrypted_page(page_no: int, plaintext: bytes) -> bytes:
    start = 16 if page_no == 1 else 0
    end = PAGE_SIZE - RESERVE_SIZE
    iv = hashlib.sha256(f"iv:{page_no}".encode()).digest()[:16]
    prefix = SALT if page_no == 1 else b""
    encrypted = AES.new(KEY, AES.MODE_CBC, iv).encrypt(plaintext[start:end])
    authenticated = encrypted + iv
    digest = hmac.new(derive_hmac_key(KEY, SALT), authenticated, hashlib.sha512)
    digest.update(struct.pack("<I", page_no))
    return prefix + authenticated + digest.digest()


class WechatCryptoTests(unittest.TestCase):
    def test_page_hmac_and_decryption_are_bound_to_page_number(self):
        plain = SQLITE_HEADER + bytes((index % 251 for index in range(PAGE_SIZE - 16 - RESERVE_SIZE))) + (b"\0" * RESERVE_SIZE)
        encrypted = encrypted_page(1, plain)
        self.assertTrue(page_hmac_is_valid(KEY, SALT, encrypted, 1))
        self.assertFalse(page_hmac_is_valid(KEY, SALT, encrypted, 2))
        self.assertEqual(decrypt_page(KEY, SALT, encrypted, 1), plain)

    def test_database_decrypt_never_writes_the_source(self):
        plain = SQLITE_HEADER + bytes((index % 239 for index in range(PAGE_SIZE - 16 - RESERVE_SIZE))) + (b"\0" * RESERVE_SIZE)
        encrypted = encrypted_page(1, plain)
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.db"
            target = Path(directory) / "target.db"
            source.write_bytes(encrypted)
            decrypt_database(source, target, KEY)
            self.assertEqual(source.read_bytes(), encrypted)
            self.assertEqual(target.read_bytes(), plain)

    def test_committed_wal_frame_is_folded_but_uncommitted_tail_is_ignored(self):
        first_plain = SQLITE_HEADER + bytes((index % 239 for index in range(PAGE_SIZE - 16 - RESERVE_SIZE))) + (b"\0" * RESERVE_SIZE)
        original_second = bytes((index % 197 for index in range(PAGE_SIZE - RESERVE_SIZE))) + (b"\0" * RESERVE_SIZE)
        committed_second = bytes(((index + 17) % 193 for index in range(PAGE_SIZE - RESERVE_SIZE))) + (b"\0" * RESERVE_SIZE)
        uncommitted_second = bytes(((index + 29) % 191 for index in range(PAGE_SIZE - RESERVE_SIZE))) + (b"\0" * RESERVE_SIZE)
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.db"
            target = Path(directory) / "target.db"
            source.write_bytes(encrypted_page(1, first_plain) + encrypted_page(2, original_second))
            salts = b"12345678"
            header = struct.pack(">IIII", 0x377F0682, 3007000, PAGE_SIZE, 0) + salts + (b"\0" * 8)
            commit = struct.pack(">II", 2, 2) + salts + (b"\0" * 8) + encrypted_page(2, committed_second)
            tail = struct.pack(">II", 2, 0) + salts + (b"\0" * 8) + encrypted_page(2, uncommitted_second)
            Path(f"{source}-wal").write_bytes(header + commit + tail)
            decrypt_database(source, target, KEY)
            self.assertEqual(target.read_bytes()[PAGE_SIZE : PAGE_SIZE * 2], committed_second)

    def test_wrong_key_is_reported_without_creating_plaintext(self):
        plain = SQLITE_HEADER + bytes(PAGE_SIZE - 16 - RESERVE_SIZE) + (b"\0" * RESERVE_SIZE)
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.db"
            target = Path(directory) / "target.db"
            source.write_bytes(encrypted_page(1, plain))
            with self.assertRaises(ProxyTalkError) as raised:
                decrypt_database(source, target, bytes(reversed(KEY)))
            self.assertEqual(raised.exception.code, "WECHAT_KEY_INVALID")


if __name__ == "__main__":
    unittest.main()
