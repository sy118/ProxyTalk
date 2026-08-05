from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from worker.proxytalk.errors import ProxyTalkError
from worker.proxytalk.exporter import ChatExporter
from worker.proxytalk.skills import SkillReader
from worker.proxytalk.store import RuntimeStore


class FakeSource:
    def materialize_media(self, project, message, destination): return []


class SkillAndExportTests(unittest.TestCase):
    def test_skill_reader_stays_inside_skill_root(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            skill = root / "skill"
            skill.mkdir()
            (skill / "SKILL.md").write_text("---\nname: 礼貌回复\n---\n参考 [语气](tone.md) 和 [越界](../secret.md)。", encoding="utf-8")
            (skill / "tone.md").write_text("避免过度承诺。", encoding="utf-8")
            (root / "secret.md").write_text("不应读取", encoding="utf-8")
            text = SkillReader().load([str(skill)])
            self.assertIn("避免过度承诺", text)
            self.assertNotIn("不应读取", text)

    def test_export_writes_markdown_and_json(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RuntimeStore(root / "state.sqlite3")
            try:
                store.save_project({"id": "x", "accountId": "me", "chatId": "friend", "name": "朋友", "kind": "direct"})
                exporter = ChatExporter(store, FakeSource())
                result = exporter.export("x", str(root))
                target = Path(result["path"])
                self.assertTrue((target / "chat.md").is_file())
                self.assertTrue((target / "chat.json").is_file())
                self.assertTrue((target / "media").is_dir())
            finally:
                store.close()


if __name__ == "__main__":
    unittest.main()
