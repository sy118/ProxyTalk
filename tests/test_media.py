from __future__ import annotations

import hashlib
import json
from pathlib import Path
import struct
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from Crypto.Cipher import AES
from Crypto.Util.Padding import pad

from worker.proxytalk.vault import MemoryVault
from worker.proxytalk.wechat_image import (
    derive_image_key_pair,
    resolve_derived_image_key,
    resolve_memory_image_key,
)
from worker.proxytalk.wechat_source import IMAGE_KEY_VAULT_NAME, LocalWeChatSource


class FakeStore:
    def settings(self):
        return {"voiceTranscription": False, "voiceCommand": ""}

    def get_setting(self, _key, fallback=None):
        return fallback


class MediaTests(unittest.TestCase):
    @staticmethod
    def _v2_image(raw: bytes, aes_key: str, xor_key: int) -> bytes:
        aes_size = 16
        xor_size = 2
        encrypted_head = AES.new(aes_key.encode("ascii"), AES.MODE_ECB).encrypt(
            pad(raw[:aes_size], 16)
        )
        return (
            b"\x07\x08V2\x08\x07"
            + struct.pack("<LL", aes_size, xor_size)
            + b"\0"
            + encrypted_head
            + raw[aes_size:-xor_size]
            + bytes(value ^ xor_key for value in raw[-xor_size:])
        )

    def test_image_key_is_derived_and_verified_against_a_real_v2_image(self):
        code = 0x1234A5
        wxid = "wxid_fixture"
        pair = derive_image_key_pair(code, wxid)
        raw = b"\xff\xd8\xff\xe0" + bytes(range(1, 65)) + b"\xff\xd9"
        template = self._v2_image(raw, pair.aes_key, pair.xor_key)

        resolved = resolve_derived_image_key([code], [wxid], [template])

        self.assertEqual(resolved, pair)

    def test_image_key_memory_candidate_must_pass_v2_image_verification(self):
        code = 0x4321B6
        wxid = "wxid_memory_fixture"
        digest = hashlib.md5(f"{code}{wxid}".encode("utf-8")).hexdigest()
        pair = derive_image_key_pair(code, wxid)
        raw = b"\xff\xd8\xff\xe1" + bytes(range(1, 65)) + b"\xff\xd9"
        template = self._v2_image(raw, pair.aes_key, pair.xor_key)

        resolved = resolve_memory_image_key(
            [b"prefix:" + digest.encode("ascii") + b":suffix"],
            [template],
        )

        self.assertEqual(resolved, pair)

    def test_v2_image_uses_the_verified_xor_and_aes_key_pair(self):
        source = object.__new__(LocalWeChatSource)
        source.vault = MemoryVault()
        aes_key = "0123456789abcdef"
        xor_key = 0xA5
        source.vault.put_text(
            IMAGE_KEY_VAULT_NAME,
            json.dumps(
                {"aesKey": aes_key, "xorKey": xor_key, "verified": True},
                separators=(",", ":"),
            ),
        )
        raw = b"\xff\xd8\xff\xe0" + bytes(range(1, 65)) + b"\xff\xd9"
        encoded = self._v2_image(raw, aes_key, xor_key)

        self.assertEqual(source._decode_image_dat(encoded), (raw, "jpg"))

    def test_v2_image_alignment_keeps_full_padding_block(self):
        source = object.__new__(LocalWeChatSource)
        source.vault = MemoryVault()
        key = "0123456789abcdef"
        source.vault.put_text(IMAGE_KEY_VAULT_NAME, key)
        raw = b"\x89PNG\r\n\x1a\n" + bytes(range(1, 65))
        aes_size = 16
        xor_size = 5
        encrypted_head = AES.new(key.encode("ascii"), AES.MODE_ECB).encrypt(pad(raw[:aes_size], 16))
        encoded_tail = bytes(value ^ 0x88 for value in raw[-xor_size:])
        data = (
            b"\x07\x08V2\x08\x07"
            + struct.pack("<LL", aes_size, xor_size)
            + b"\0"
            + encrypted_head
            + raw[aes_size:-xor_size]
            + encoded_tail
        )
        decoded = source._decode_image_dat(data)
        self.assertEqual(decoded, (raw, "png"))

    def test_non_visual_provider_receives_local_ocr_instead_of_image_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            source = LocalWeChatSource(FakeStore(), MemoryVault(), Path(directory))
            message = {"kind": "image", "localId": 1, "text": "[图片]"}
            image = b"\x89PNG\r\n\x1a\nsmall"
            with patch.object(source, "_resolve_image", return_value=(image, "png", Path("image.dat"))), patch.object(source, "_windows_ocr", return_value="会议改到周五"):
                enriched = source.enrich_for_model({"chatId": "friend"}, [message], supports_vision=False)
            self.assertIn("会议改到周五", enriched[0]["text"])
            self.assertNotIn("images", enriched[0])

    def test_visual_provider_receives_bounded_base64_image(self):
        with tempfile.TemporaryDirectory() as directory:
            source = LocalWeChatSource(FakeStore(), MemoryVault(), Path(directory))
            image = b"\x89PNG\r\n\x1a\nsmall"
            with patch.object(source, "_resolve_image", return_value=(image, "png", Path("image.dat"))):
                enriched = source.enrich_for_model({"chatId": "friend"}, [{"kind": "image", "localId": 1}], supports_vision=True)
            self.assertEqual(enriched[0]["images"][0]["mimeType"], "image/png")

    def test_voice_command_uses_explicit_argument_template_and_stdout(self):
        with tempfile.TemporaryDirectory() as directory:
            source = LocalWeChatSource(FakeStore(), MemoryVault(), Path(directory))
            settings = {
                "voiceCommand": "transcribe.exe",
                "voiceModelPath": "C:/models/local.bin",
                "voiceArguments": ["-m", "{model}", "-f", "{input}"],
            }
            completed = SimpleNamespace(returncode=0, stdout="明天下午可以", stderr="")
            with patch("worker.proxytalk.wechat_source.shutil.which", return_value="C:/tools/transcribe.exe"), patch.object(source, "_resolve_voice", return_value=(b"fake-silk", 1)), patch.object(source, "_decode_silk_to_wav"), patch("worker.proxytalk.wechat_source.subprocess.run", return_value=completed) as run:
                text = source._transcribe_voice(
                    {"chatId": "friend"},
                    {"localId": 7, "sourceDb": "message/message_1.db", "createTime": 10},
                    settings,
                )
            self.assertEqual(text, "明天下午可以")
            command = run.call_args.args[0]
            self.assertEqual(command[:4], ["C:/tools/transcribe.exe", "-m", "C:/models/local.bin", "-f"])
            self.assertTrue(command[4].endswith("voice.wav"))


if __name__ == "__main__":
    unittest.main()
