from __future__ import annotations

from pathlib import Path
import tempfile
import threading
import time
import unittest

from worker.proxytalk.models import SourceMessage
from worker.proxytalk.errors import ProxyTalkError
from worker.proxytalk.runtime import DraftRuntime
from worker.proxytalk.store import RuntimeStore
from worker.proxytalk.vault import MemoryVault


class FakeSource:
    def inspect(self): return {"ready": True}
    def list_chats(self): return []
    def poll(self, projects, backlog): return [], []
    def enrich_for_model(self, project, messages, **_options): return messages
    def materialize_media(self, project, message, destination): return []
    def image_preview(self, project, message):
        return {"available": True, "mimeType": "image/png", "dataBase64": "aW1hZ2U=", "reason": ""}


class FakeModel:
    def test(self, provider, api_key): return {"ok": True, "sample": "连接成功"}
    def plan_tools(self, provider, api_key, project, messages, tools): return []
    def generate(self, provider, api_key, project, messages, skills, evidence, instruction=""):
        return "可以，我确认一下安排后回复你。"


class FakeMcp:
    def discover(self, server, secrets): return []
    def call(self, server, secrets, tool_name, arguments, timeout=60): return {}


class RuntimeTests(unittest.TestCase):
    def test_image_preview_uses_a_project_scoped_message_id(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RuntimeStore(root / "runtime.sqlite3")
            runtime = DraftRuntime(root, root / "temp", store=store, vault=MemoryVault(), source=FakeSource(), model=FakeModel(), mcp=FakeMcp(), autostart=False)
            try:
                runtime.handle({"kind": "project.save", "project": {"id": "p1", "accountId": "me", "chatId": "friend", "name": "朋友", "kind": "direct"}})
                runtime.handle({"kind": "project.save", "project": {"id": "p2", "accountId": "me", "chatId": "other", "name": "同事", "kind": "direct"}})
                store.ingest([
                    SourceMessage("p1", "image-1", "message/message_0.db", 8, 0, 8, 100, "friend", "朋友", "incoming", "image", "[图片]", media=[{"kind": "image"}]),
                ], [])

                preview = runtime.handle({"kind": "media.image", "projectId": "p1", "messageId": "image-1"})
                self.assertTrue(preview["available"])
                with self.assertRaises(ProxyTalkError) as raised:
                    runtime.handle({"kind": "media.image", "projectId": "p2", "messageId": "image-1"})
                self.assertEqual(raised.exception.code, "MESSAGE_NOT_FOUND")
            finally:
                runtime.close()

    def test_manual_generation_persists_one_editable_draft(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RuntimeStore(root / "runtime.sqlite3")
            vault = MemoryVault()
            runtime = DraftRuntime(root, root / "temp", store=store, vault=vault, source=FakeSource(), model=FakeModel(), mcp=FakeMcp(), autostart=False)
            try:
                runtime.handle({"kind": "provider.save", "provider": {"id": "p1", "name": "测试", "kind": "openai_compatible", "baseUrl": "http://localhost:9999/v1", "model": "fake"}})
                runtime.handle({"kind": "project.save", "project": {"id": "x", "accountId": "me", "chatId": "friend", "name": "朋友", "kind": "direct", "providerId": "p1"}})
                store.ingest([SourceMessage("x", "m1", "message/message_0.db", 1, 0, 1, 100, "friend", "朋友", "incoming", "text", "周末有空吗？")], [])
                runtime.handle({"kind": "draft.generate", "projectId": "x"})
                deadline = time.time() + 2
                while time.time() < deadline and store.draft("x")["status"] == "generating":
                    time.sleep(0.02)
                draft = store.draft("x")
                self.assertEqual(draft["status"], "ready")
                self.assertIn("确认", draft["content"])
                updated = runtime.handle({"kind": "draft.update", "projectId": "x", "content": "我晚点确认。"})["draft"]
                self.assertEqual(updated["content"], "我晚点确认。")
            finally:
                runtime.close()

    def test_group_rules_do_not_treat_every_message_as_trigger(self):
        project = {"kind": "group", "trigger": {"mode": "rules", "keywords": ["排期"], "senderIds": [], "mentionMe": True}}
        base = {"direction": "incoming", "backlog": False, "senderId": "someone", "mentionedMe": False}
        self.assertFalse(DraftRuntime._should_generate(project, {**base, "text": "大家早上好"}))
        self.assertTrue(DraftRuntime._should_generate(project, {**base, "text": "请问排期如何"}))
        self.assertTrue(DraftRuntime._should_generate(project, {**base, "text": "你好", "mentionedMe": True}))
        self.assertFalse(DraftRuntime._should_generate(project, {**base, "text": "排期", "backlog": True}))

    def test_manual_project_context_change_invalidates_tool_approval_without_generating(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RuntimeStore(root / "runtime.sqlite3")
            runtime = DraftRuntime(root, root / "temp", store=store, vault=MemoryVault(), source=FakeSource(), model=FakeModel(), mcp=FakeMcp(), autostart=False)
            try:
                project = runtime.handle({"kind": "project.save", "project": {
                    "id": "manual", "accountId": "me", "chatId": "friend",
                    "name": "朋友", "kind": "direct", "trigger": {"mode": "manual"},
                }})["project"]
                digest = runtime._arguments_hash({"value": 1})
                store.approve_tool("manual", "server", "write", digest)
                store.save_draft(
                    "manual", status="awaiting_tool_approval",
                    toolTrace=[{"serverId": "server", "toolName": "write", "arguments": {"value": 1}}],
                )
                runtime._context_changed(project, schedule=False)
                draft = store.draft("manual")
                self.assertTrue(draft["stale"])
                self.assertEqual(draft["status"], "idle")
                self.assertEqual(draft["toolTrace"], [])
                self.assertFalse(store.tool_is_approved("manual", "server", "write", digest))
                self.assertEqual(runtime._runtime_status()["queuedGenerations"], 0)
            finally:
                runtime.close()

    def test_new_context_marks_in_flight_draft_stale_and_queues_regeneration(self):
        class SlowModel(FakeModel):
            def __init__(self):
                self.started = threading.Event()
                self.release = threading.Event()

            def generate(self, provider, api_key, project, messages, skills, evidence, instruction=""):
                self.started.set()
                self.release.wait(2)
                return "第一版"

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RuntimeStore(root / "runtime.sqlite3")
            model = SlowModel()
            runtime = DraftRuntime(root, root / "temp", store=store, vault=MemoryVault(), source=FakeSource(), model=model, mcp=FakeMcp(), autostart=False)
            try:
                runtime.handle({"kind": "provider.save", "provider": {"id": "p1", "name": "测试", "kind": "openai_compatible", "baseUrl": "http://localhost:9999/v1", "model": "fake"}})
                runtime.handle({"kind": "project.save", "project": {"id": "x", "accountId": "me", "chatId": "friend", "name": "朋友", "kind": "direct", "providerId": "p1"}})
                store.ingest([SourceMessage("x", "m1", "message/message_0.db", 1, 0, 1, 100, "friend", "朋友", "incoming", "text", "第一条")], [])
                runtime.handle({"kind": "draft.generate", "projectId": "x"})
                self.assertTrue(model.started.wait(1))
                store.ingest([SourceMessage("x", "m2", "message/message_0.db", 2, 0, 2, 101, "friend", "朋友", "incoming", "text", "补充一条")], [])
                model.release.set()
                deadline = time.time() + 2
                while time.time() < deadline and runtime._runtime_status()["activeGenerations"]:
                    time.sleep(0.02)
                draft = store.draft("x")
                self.assertTrue(draft["stale"])
                self.assertEqual(runtime._runtime_status()["queuedGenerations"], 1)
            finally:
                model.release.set()
                runtime.close()

    def test_project_revision_change_invalidates_in_flight_generation(self):
        class SlowModel(FakeModel):
            def __init__(self):
                self.started = threading.Event()
                self.release = threading.Event()

            def generate(self, provider, api_key, project, messages, skills, evidence, instruction=""):
                self.started.set()
                self.release.wait(2)
                return "旧设置生成的草稿"

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RuntimeStore(root / "runtime.sqlite3")
            model = SlowModel()
            runtime = DraftRuntime(root, root / "temp", store=store, vault=MemoryVault(), source=FakeSource(), model=model, mcp=FakeMcp(), autostart=False)
            try:
                runtime.handle({"kind": "provider.save", "provider": {"id": "p1", "name": "测试", "kind": "openai_compatible", "baseUrl": "http://localhost:9999/v1", "model": "fake"}})
                saved = runtime.handle({"kind": "project.save", "project": {"id": "x", "accountId": "me", "chatId": "friend", "name": "朋友", "kind": "direct", "providerId": "p1", "prompt": "旧口吻"}})["project"]
                store.ingest([SourceMessage("x", "m1", "message/message_0.db", 1, 0, 1, 100, "friend", "朋友", "incoming", "text", "第一条")], [])
                runtime.handle({"kind": "draft.generate", "projectId": "x"})
                self.assertTrue(model.started.wait(1))
                runtime.handle({"kind": "project.save", "project": {**saved, "prompt": "新口吻"}})
                model.release.set()
                deadline = time.time() + 2
                while time.time() < deadline and runtime._runtime_status()["activeGenerations"]:
                    time.sleep(0.02)
                self.assertTrue(store.draft("x")["stale"])
                self.assertEqual(runtime._runtime_status()["queuedGenerations"], 1)
            finally:
                model.release.set()
                runtime.close()

    def test_side_effect_mcp_tool_requires_fresh_approval_each_time(self):
        class PlanningModel(FakeModel):
            def plan_tools(self, provider, api_key, project, messages, tools):
                return [{"serverId": "m1", "toolName": "write_item", "arguments": {"value": 1}}]

        class RecordingMcp(FakeMcp):
            def __init__(self):
                self.calls = []

            def call(self, server, secrets, tool_name, arguments, timeout=60):
                self.calls.append((tool_name, arguments))
                return {"ok": True}

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RuntimeStore(root / "runtime.sqlite3")
            mcp = RecordingMcp()
            runtime = DraftRuntime(root, root / "temp", store=store, vault=MemoryVault(), source=FakeSource(), model=PlanningModel(), mcp=mcp, autostart=False)
            try:
                runtime.handle({"kind": "provider.save", "provider": {"id": "p1", "name": "测试", "kind": "openai_compatible", "baseUrl": "http://localhost:9999/v1", "model": "fake"}})
                runtime.handle({"kind": "mcp.save", "server": {"id": "m1", "name": "写入服务", "transport": "stdio", "command": "fake"}})
                store.update_mcp_catalog("m1", [{"name": "write_item", "title": "write", "description": "writes", "inputSchema": {"type": "object"}, "readOnly": False}])
                runtime.handle({"kind": "project.save", "project": {"id": "x", "accountId": "me", "chatId": "friend", "name": "朋友", "kind": "direct", "providerId": "p1", "mcpServerIds": ["m1"]}})
                store.ingest([SourceMessage("x", "m1", "message/message_0.db", 1, 0, 1, 100, "friend", "朋友", "incoming", "text", "请查一下")], [])
                runtime.handle({"kind": "draft.generate", "projectId": "x"})
                self._wait_for_draft(store, runtime, "x", "awaiting_tool_approval")
                trace = store.draft("x")["toolTrace"][0]
                runtime.handle({"kind": "tool.approve", "projectId": "x", "serverId": trace["serverId"], "toolName": trace["toolName"], "arguments": trace["arguments"]})
                self._wait_for_draft(store, runtime, "x", "ready")
                self.assertEqual(len(mcp.calls), 1)
                runtime.handle({"kind": "draft.generate", "projectId": "x"})
                self._wait_for_draft(store, runtime, "x", "awaiting_tool_approval")
                self.assertEqual(len(mcp.calls), 1)
            finally:
                runtime.close()

    @staticmethod
    def _wait_for_draft(store, runtime, project_id, status):
        deadline = time.time() + 2
        while time.time() < deadline:
            draft = store.draft(project_id)
            if draft["status"] == status and runtime._runtime_status()["activeGenerations"] == 0:
                return draft
            time.sleep(0.02)
        raise AssertionError(f"draft did not reach {status}: {store.draft(project_id)}")


if __name__ == "__main__":
    unittest.main()
