from __future__ import annotations

from pathlib import Path
import struct
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from Crypto.Cipher import AES
from Crypto.Util.Padding import pad

from worker.proxytalk.vault import MemoryVault
from worker.proxytalk.wechat_source import IMAGE_KEY_VAULT_NAME, LocalWeChatSource


class FakeStore:
    def settings(self):
        return {"voiceTranscription": False, "voiceCommand": ""}

    def get_setting(self, _key, fallback=None):
        return fallback


class MediaTests(unittest.TestCase):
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
