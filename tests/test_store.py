from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from worker.proxytalk.models import Chat, SourceCursor, SourceMessage
from worker.proxytalk.errors import ProxyTalkError
from worker.proxytalk.store import RuntimeStore


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = RuntimeStore(Path(self.temp.name) / "runtime.sqlite3")
        self.store.save_project({
            "id": "project-1", "accountId": "wxid_me", "chatId": "wxid_friend", "name": "朋友",
            "kind": "direct", "enabled": True, "trigger": {"mode": "auto"},
        })

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    def test_ingest_is_durable_and_deduplicates_overlap(self):
        message = SourceMessage(
            project_id="project-1", source_key="stable-key", source_db="message/message_0.db",
            local_id=9, server_id=10, sort_seq=11, create_time=1710000000,
            sender_id="wxid_friend", sender_name="朋友", direction="incoming", kind="text", text="在吗",
        )
        cursor = SourceCursor("project-1", "message/message_0.db", 1710000000, 11, 9)
        self.assertEqual(len(self.store.ingest([message], [cursor])), 1)
        self.assertEqual(len(self.store.ingest([message], [cursor])), 0)
        self.assertEqual([item["text"] for item in self.store.messages("project-1")], ["在吗"])
        saved = self.store.cursors("project-1")["message/message_0.db"]
        self.assertEqual((saved.create_time, saved.sort_seq, saved.local_id), (1710000000, 11, 9))

    def test_inserted_event_uses_versioned_camel_case_shape(self):
        message = SourceMessage(
            "project-1", "event-key", "message/message_0.db", 3, 4, 5, 6,
            "wxid_friend", "朋友", "incoming", "text", "你好",
        )
        inserted = self.store.ingest([message], [])
        self.assertEqual(inserted[0]["projectId"], "project-1")
        self.assertEqual(inserted[0]["sourceDb"], "message/message_0.db")
        self.assertEqual(inserted[0]["localId"], 3)
        self.assertNotIn("project_id", inserted[0])

    def test_chat_list_shape_uses_the_same_camel_case_protocol(self):
        chat = Chat("account", "friend", "朋友", "direct", "你好", 100, 2).public()
        self.assertEqual(chat["accountId"], "account")
        self.assertEqual(chat["displayName"], "朋友")
        self.assertNotIn("account_id", chat)

    def test_same_second_messages_keep_distinct_source_keys(self):
        messages = [
            SourceMessage("project-1", f"key-{index}", "message/message_0.db", index, 0, index, 1710000000, "wxid_friend", "朋友", "incoming", "text", f"第{index}条")
            for index in (1, 2)
        ]
        self.store.ingest(messages, [])
        self.assertEqual([item["localId"] for item in self.store.messages("project-1")], [1, 2])

    def test_remote_service_urls_cannot_disguise_non_loopback_http_hosts(self):
        with self.assertRaises(ProxyTalkError):
            self.store.save_provider({
                "id": "unsafe", "name": "unsafe", "kind": "openai_compatible",
                "baseUrl": "http://localhost.attacker.invalid/v1", "model": "x",
            }, secret_ref="")
        provider = self.store.save_provider({
            "id": "safe", "name": "safe", "kind": "openai_compatible",
            "baseUrl": "http://127.0.0.1:11434/v1", "model": "x",
            "supportsVision": False,
        }, secret_ref="")
        self.assertFalse(provider["supportsVision"])

    def test_side_effect_tool_approval_is_consumed_once(self):
        digest = "arguments-hash"
        self.store.approve_tool("project-1", "server", "write", digest)
        self.assertTrue(self.store.tool_is_approved("project-1", "server", "write", digest))
        self.assertTrue(self.store.consume_tool_approval("project-1", "server", "write", digest))
        self.assertFalse(self.store.consume_tool_approval("project-1", "server", "write", digest))
        self.assertFalse(self.store.tool_is_approved("project-1", "server", "write", digest))

    def test_restart_recovers_interrupted_draft_and_discards_tool_approvals(self):
        digest = "arguments-hash"
        self.store.save_draft("project-1", content="旧草稿", status="generating")
        self.store.approve_tool("project-1", "server", "write", digest)
        path = self.store.path
        self.store.close()
        self.store = RuntimeStore(path)
        draft = self.store.draft("project-1")
        self.assertEqual(draft["status"], "ready")
        self.assertTrue(draft["stale"])
        self.assertEqual(draft["errorCode"], "DRAFT_INTERRUPTED")
        self.assertFalse(self.store.tool_is_approved("project-1", "server", "write", digest))


if __name__ == "__main__":
    unittest.main()
