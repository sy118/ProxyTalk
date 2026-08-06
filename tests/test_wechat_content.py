from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from worker.proxytalk.wechat_content import parse_message, split_group_sender
from worker.proxytalk.wechat_source import KEY_VAULT_NAME, LocalWeChatSource
from worker.proxytalk.vault import MemoryVault


class _CursorStore:
    def __init__(self):
        self.values = {}

    def cursors(self, project_id):
        return self.values.get(project_id, {})


class _SettingsStore(_CursorStore):
    def __init__(self, db_dir: Path):
        super().__init__()
        self.db_dir = db_dir

    def get_setting(self, key, fallback=None):
        return str(self.db_dir) if key == "wechatDbDir" else fallback


class _FixtureSource(LocalWeChatSource):
    def __init__(self, store, root, connection):
        self.fixture_root = root
        self.fixture_connection = connection
        super().__init__(store, MemoryVault(), root / "temporary")

    def _configured_root(self):
        return self.fixture_root

    def _contacts(self, _root):
        return {"wxid_friend": "朋友", "wxid_me": "我"}

    @contextmanager
    def _open_database(self, _root, _relative):
        yield self.fixture_connection


class WechatContentTests(unittest.TestCase):
    def test_source_is_ready_only_when_every_encrypted_database_has_a_key(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "wxid_me" / "db_storage"
            (root / "session").mkdir(parents=True)
            (root / "message").mkdir()
            salts = [bytes([value]) * 16 for value in (1, 2)]
            (root / "session/session.db").write_bytes(salts[0] + bytes(4096 - 16))
            (root / "message/message_0.db").write_bytes(
                salts[1] + bytes(4096 - 16)
            )
            vault = MemoryVault()
            vault.put_text(KEY_VAULT_NAME, json.dumps({salts[0].hex(): "00" * 32}))
            source = LocalWeChatSource(
                _SettingsStore(root), vault, Path(directory) / "temporary"
            )

            with patch(
                "worker.proxytalk.wechat_source.discover_wechat_roots",
                return_value=[],
            ), patch(
                "worker.proxytalk.wechat_source.wechat_is_running",
                return_value=True,
            ):
                partial = source.inspect()
                vault.put_text(
                    KEY_VAULT_NAME,
                    json.dumps({salt.hex(): "00" * 32 for salt in salts}),
                )
                complete = source.inspect()

            self.assertEqual(partial["coveredDatabaseCount"], 1)
            self.assertFalse(partial["ready"])
            self.assertEqual(complete["coveredDatabaseCount"], 2)
            self.assertTrue(complete["ready"])

    def test_quote_link_image_and_voice_are_normalized(self):
        quote_xml = """<msg><appmsg><type>57</type><title>收到</title><refermsg><displayname>朋友</displayname><content>原消息</content></refermsg><atuserlist>wxid_me</atuserlist></appmsg></msg>"""
        kind, text, quote, media, mentioned = parse_message(49, quote_xml, "wxid_me")
        self.assertEqual((kind, text), ("quote", "收到"))
        self.assertEqual(quote, {"sender": "朋友", "text": "原消息"})
        self.assertEqual(media, [])
        self.assertTrue(mentioned)
        self.assertEqual(parse_message(3, "", "me")[0:2], ("image", "[图片]"))
        self.assertEqual(parse_message(34, "", "me")[0:2], ("voice", "[语音]"))

    def test_group_sender_prefix_handles_plain_and_xml_messages(self):
        self.assertEqual(split_group_sender("wxid_a:\n你好", True), ("wxid_a", "你好"))
        self.assertEqual(split_group_sender("wxid_a:<msg><x/></msg>", True), ("wxid_a", "<msg><x/></msg>"))

    def test_stable_source_key_deduplicates_cross_shard_server_ids(self):
        project = {"accountId": "account", "chatId": "friend"}
        first = LocalWeChatSource._source_key(
            project, server_id=42, local_id=1, sort_seq=2, create_time=3, local_type=1, content="hello"
        )
        moved = LocalWeChatSource._source_key(
            project, server_id=42, local_id=999, sort_seq=1000, create_time=4, local_type=49, content="changed"
        )
        other = LocalWeChatSource._source_key(
            project, server_id=43, local_id=1, sort_seq=2, create_time=3, local_type=1, content="hello"
        )
        self.assertEqual(first, moved)
        self.assertNotEqual(first, other)

    def test_account_directory_suffix_resolves_self_username(self):
        project = {"accountId": "wxid_me_a1b2"}
        self.assertEqual(LocalWeChatSource._self_username(project, {"wxid_me": "我"}), "wxid_me")
        self.assertEqual(LocalWeChatSource._self_username(project, {}), "wxid_me")

    def test_first_project_poll_is_backlog_and_blank_sender_is_outgoing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "xwechat_files" / "wxid_me" / "db_storage"
            (root / "message").mkdir(parents=True)
            shard = root / "message/message_0.db"
            shard.touch()
            connection = sqlite3.connect(":memory:")
            connection.row_factory = sqlite3.Row
            table = f"Msg_{hashlib.md5(b'wxid_friend').hexdigest()}"
            connection.execute("CREATE TABLE Name2Id(user_name TEXT)")
            connection.execute("INSERT INTO Name2Id(rowid,user_name) VALUES(1,'wxid_friend')")
            connection.execute(
                f"""CREATE TABLE {table}(
                    local_id INTEGER, server_id INTEGER, local_type INTEGER,
                    sort_seq INTEGER, real_sender_id INTEGER, create_time INTEGER,
                    message_content TEXT, WCDB_CT_message_content INTEGER
                )"""
            )
            connection.executemany(
                f"INSERT INTO {table} VALUES(?,?,?,?,?,?,?,0)",
                [
                    (1, 101, 1, 1, 1, 100, "收到吗"),
                    (2, 102, 1, 2, 0, 101, "收到了"),
                    (3, 103, 10000, 3, 0, 102, "系统消息"),
                ],
            )
            store = _CursorStore()
            source = _FixtureSource(store, root, connection)
            project = {
                "id": "p1", "accountId": "wxid_me", "chatId": "wxid_friend",
                "kind": "direct",
            }
            messages, cursors = source.poll([project], backlog=False)
            self.assertEqual([item.direction for item in messages], ["incoming", "outgoing", "system"])
            self.assertTrue(all(item.backlog for item in messages))
            self.assertEqual(len(cursors), 1)
            store.values["p1"] = {cursors[0].source_db: cursors[0]}
            connection.execute(
                f"INSERT INTO {table} VALUES(4,104,1,4,1,103,'新消息',0)"
            )
            shard.write_bytes(b"changed")
            live_messages, _ = source.poll([project], backlog=False)
            latest = next(item for item in live_messages if item.local_id == 4)
            self.assertFalse(latest.backlog)
            connection.close()


if __name__ == "__main__":
    unittest.main()
