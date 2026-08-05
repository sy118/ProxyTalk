from __future__ import annotations

import csv
import ctypes
from ctypes import wintypes
import hashlib
import hmac
import io
from pathlib import Path
import re
import shutil
import struct
import subprocess
import time
from typing import Callable

from Crypto.Cipher import AES

from .errors import ProxyTalkError


PAGE_SIZE = 4096
SALT_SIZE = 16
RESERVE_SIZE = 80
IV_SIZE = 16
HMAC_SIZE = 64
SQLITE_HEADER = b"SQLite format 3\x00"


def derive_hmac_key(encryption_key: bytes, salt: bytes) -> bytes:
    mac_salt = bytes(value ^ 0x3A for value in salt)
    return hashlib.pbkdf2_hmac("sha512", encryption_key, mac_salt, 2, dklen=32)


def page_hmac_is_valid(encryption_key: bytes, salt: bytes, encrypted_page: bytes, page_no: int) -> bool:
    if len(encrypted_page) != PAGE_SIZE or len(encryption_key) != 32:
        return False
    body_start = SALT_SIZE if page_no == 1 else 0
    authenticated = encrypted_page[body_start : PAGE_SIZE - HMAC_SIZE]
    expected = encrypted_page[PAGE_SIZE - HMAC_SIZE :]
    digest = hmac.new(derive_hmac_key(encryption_key, salt), authenticated, hashlib.sha512)
    digest.update(struct.pack("<I", page_no))
    return hmac.compare_digest(digest.digest(), expected)


def decrypt_page(encryption_key: bytes, salt: bytes, encrypted_page: bytes, page_no: int) -> bytes:
    if not page_hmac_is_valid(encryption_key, salt, encrypted_page, page_no):
        raise ProxyTalkError(
            "WECHAT_KEY_INVALID",
            "微信数据库密钥校验失败，可能需要重新扫描密钥。",
            details={"page": page_no},
        )
    body_start = SALT_SIZE if page_no == 1 else 0
    body_end = PAGE_SIZE - RESERVE_SIZE
    iv = encrypted_page[body_end : body_end + IV_SIZE]
    plaintext = AES.new(encryption_key, AES.MODE_CBC, iv).decrypt(
        encrypted_page[body_start:body_end]
    )
    if page_no == 1:
        return SQLITE_HEADER + plaintext + (b"\x00" * RESERVE_SIZE)
    return plaintext + (b"\x00" * RESERVE_SIZE)


def copy_stable_database(source: Path, destination: Path, *, attempts: int = 4) -> Path:
    """Copy a DB and its WAL while rejecting snapshots that visibly changed mid-copy."""
    if not source.is_file():
        raise ProxyTalkError("WECHAT_DB_MISSING", f"找不到微信数据库：{source.name}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    candidates = [source, Path(f"{source}-wal"), Path(f"{source}-shm")]
    for attempt in range(attempts):
        for stale in (destination, Path(f"{destination}-wal"), Path(f"{destination}-shm")):
            stale.unlink(missing_ok=True)
        before = {
            path: (path.stat().st_size, path.stat().st_mtime_ns)
            for path in candidates
            if path.is_file()
        }
        for path in before:
            shutil.copy2(path, destination if path == source else Path(f"{destination}{path.name[len(source.name):]}"))
        after = {
            path: (path.stat().st_size, path.stat().st_mtime_ns)
            for path in candidates
            if path.is_file()
        }
        if before == after:
            return destination
        time.sleep(0.08 * (attempt + 1))
    raise ProxyTalkError(
        "WECHAT_SNAPSHOT_BUSY",
        "微信正在快速写入数据库，未能取得一致快照；稍后会自动重试。",
        retryable=True,
    )


def decrypt_database(snapshot: Path, output: Path, encryption_key: bytes) -> None:
    """Decrypt a SQLCipher 4 database and directly fold committed WAL frames into it."""
    size = snapshot.stat().st_size
    if size < PAGE_SIZE or size % PAGE_SIZE:
        raise ProxyTalkError("WECHAT_DB_INVALID", "微信数据库大小不是有效的 SQLCipher 页大小。")
    with snapshot.open("rb") as handle:
        first = handle.read(PAGE_SIZE)
    salt = first[:SALT_SIZE]
    if not page_hmac_is_valid(encryption_key, salt, first, 1):
        raise ProxyTalkError("WECHAT_KEY_INVALID", "微信数据库密钥无效，请重新扫描。")

    output.parent.mkdir(parents=True, exist_ok=True)
    with snapshot.open("rb") as source, output.open("w+b") as target:
        for page_no in range(1, size // PAGE_SIZE + 1):
            encrypted = source.read(PAGE_SIZE)
            target.write(decrypt_page(encryption_key, salt, encrypted, page_no))

        wal_path = Path(f"{snapshot}-wal")
        if wal_path.is_file() and wal_path.stat().st_size >= 32:
            _fold_wal(target, wal_path, encryption_key, salt)
        target.flush()

    with output.open("rb") as handle:
        if handle.read(16) != SQLITE_HEADER:
            output.unlink(missing_ok=True)
            raise ProxyTalkError("WECHAT_DECRYPT_FAILED", "微信数据库解密结果无效。")


def _fold_wal(target, wal_path: Path, encryption_key: bytes, salt: bytes) -> None:
    raw_size = wal_path.stat().st_size
    with wal_path.open("rb") as wal:
        header = wal.read(32)
        magic = struct.unpack(">I", header[:4])[0]
        if magic not in {0x377F0682, 0x377F0683}:
            raise ProxyTalkError("WECHAT_WAL_INVALID", "微信数据库 WAL 头无效。", retryable=True)
        page_size = struct.unpack(">I", header[8:12])[0]
        if page_size == 1:
            page_size = 65536
        if page_size != PAGE_SIZE:
            raise ProxyTalkError("WECHAT_SCHEMA_UNSUPPORTED", f"暂不支持 {page_size} 字节的微信数据库页。")
        frame_size = 24 + page_size
        frame_count = (raw_size - 32) // frame_size
        frames: list[tuple[int, int, bytes]] = []
        last_commit = -1
        header_salts = header[16:24]
        for index in range(frame_count):
            frame_header = wal.read(24)
            encrypted_page = wal.read(page_size)
            if len(frame_header) != 24 or len(encrypted_page) != page_size:
                break
            if frame_header[8:16] != header_salts:
                break
            page_no, database_pages = struct.unpack(">II", frame_header[:8])
            if not page_no:
                break
            frames.append((page_no, database_pages, encrypted_page))
            if database_pages:
                last_commit = index
        if last_commit < 0:
            return
        final_size = 0
        for page_no, database_pages, encrypted_page in frames[: last_commit + 1]:
            decrypted = decrypt_page(encryption_key, salt, encrypted_page, page_no)
            target.seek((page_no - 1) * PAGE_SIZE)
            target.write(decrypted)
            if database_pages:
                final_size = database_pages * PAGE_SIZE
        if final_size:
            target.truncate(final_size)


def collect_encrypted_databases(root: Path) -> list[tuple[Path, str, bytes]]:
    result = []
    for path in root.rglob("*.db"):
        if path.name.endswith(("-wal", "-shm")) or not path.is_file():
            continue
        try:
            if path.stat().st_size < PAGE_SIZE:
                continue
            with path.open("rb") as handle:
                first = handle.read(PAGE_SIZE)
        except OSError:
            continue
        if len(first) == PAGE_SIZE and first[:16] != SQLITE_HEADER:
            result.append((path, first[:16].hex(), first))
    return result


def scan_wechat_process_keys(
    root: Path,
    *,
    progress: Callable[[dict], None] | None = None,
) -> dict[str, str]:
    """Find and HMAC-verify cached SQLCipher keys in running Weixin.exe processes."""
    if not sys_is_windows():
        raise ProxyTalkError("WECHAT_PLATFORM_UNSUPPORTED", "微信密钥扫描仅支持 Windows。")
    databases = collect_encrypted_databases(root)
    if not databases:
        raise ProxyTalkError("WECHAT_DB_NOT_FOUND", "所选目录中没有可识别的微信数据库。")
    by_salt: dict[str, list[tuple[Path, bytes]]] = {}
    for path, salt, page in databases:
        by_salt.setdefault(salt, []).append((path, page))
    remaining = set(by_salt)
    found: dict[str, str] = {}
    pids = _weixin_pids()
    if not pids:
        raise ProxyTalkError("WECHAT_NOT_RUNNING", "Weixin.exe 未运行，请先登录微信。")

    for pid in pids:
        scanned = 0
        for block in _readable_process_blocks(pid):
            scanned += len(block)
            for candidate in _key_candidates(block):
                key = bytes.fromhex(candidate)
                for salt in tuple(remaining):
                    if page_hmac_is_valid(key, bytes.fromhex(salt), by_salt[salt][0][1], 1):
                        found[salt] = candidate.lower()
                        remaining.remove(salt)
            if progress and scanned % (128 * 1024 * 1024) < len(block):
                progress({"pid": pid, "scannedBytes": scanned, "found": len(found), "total": len(by_salt)})
            if not remaining:
                break
        if not remaining:
            break
    if not found:
        raise ProxyTalkError(
            "WECHAT_KEY_SCAN_FAILED",
            "没有从微信进程中找到可验证的数据库密钥。请尝试以管理员身份运行 ProxyTalk。",
        )
    return found


def _key_candidates(data: bytes):
    seen: set[str] = set()
    for match in re.finditer(rb"x'([0-9a-fA-F]{64,192})'", data):
        text = match.group(1).decode("ascii")
        values = []
        if len(text) == 64:
            values.append(text)
        elif len(text) >= 96 and len(text) % 2 == 0:
            values.append(text[:64])
        for value in values:
            lowered = value.lower()
            if lowered not in seen:
                seen.add(lowered)
                yield lowered


def _weixin_pids() -> list[int]:
    completed = subprocess.run(
        ["tasklist.exe", "/FI", "IMAGENAME eq Weixin.exe", "/FO", "CSV", "/NH"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=0x08000000,
        check=False,
    )
    rows = csv.reader(io.StringIO(completed.stdout))
    values: list[tuple[int, int]] = []
    for row in rows:
        if len(row) < 5 or row[0].lower() != "weixin.exe":
            continue
        try:
            memory = int(re.sub(r"\D", "", row[4]) or "0")
            values.append((int(row[1]), memory))
        except ValueError:
            continue
    return [pid for pid, _ in sorted(values, key=lambda item: item[1], reverse=True)]


class _MemoryBasicInformation(ctypes.Structure):
    _fields_ = [
        ("BaseAddress", ctypes.c_uint64),
        ("AllocationBase", ctypes.c_uint64),
        ("AllocationProtect", wintypes.DWORD),
        ("_alignment1", wintypes.DWORD),
        ("RegionSize", ctypes.c_uint64),
        ("State", wintypes.DWORD),
        ("Protect", wintypes.DWORD),
        ("Type", wintypes.DWORD),
        ("_alignment2", wintypes.DWORD),
    ]


def _readable_process_blocks(pid: int):
    kernel32 = ctypes.windll.kernel32
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.VirtualQueryEx.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]
    kernel32.VirtualQueryEx.restype = ctypes.c_size_t
    kernel32.ReadProcessMemory.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
    kernel32.ReadProcessMemory.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    process = kernel32.OpenProcess(0x0010 | 0x0400, False, pid)
    if not process:
        return
    readable = {0x02, 0x04, 0x08, 0x20, 0x40, 0x80}
    try:
        address = 0
        info = _MemoryBasicInformation()
        while address < 0x7FFF_FFFF_FFFF:
            queried = kernel32.VirtualQueryEx(
                process,
                ctypes.c_void_p(address),
                ctypes.byref(info),
                ctypes.sizeof(info),
            )
            if not queried:
                break
            base = int(info.BaseAddress)
            region_size = int(info.RegionSize)
            if info.State == 0x1000 and (info.Protect & 0xFF) in readable and region_size:
                offset = 0
                overlap = b""
                while offset < region_size:
                    request_size = min(8 * 1024 * 1024, region_size - offset)
                    buffer = ctypes.create_string_buffer(request_size)
                    read = ctypes.c_size_t()
                    ok = kernel32.ReadProcessMemory(
                        process,
                        ctypes.c_void_p(base + offset),
                        buffer,
                        request_size,
                        ctypes.byref(read),
                    )
                    if ok and read.value:
                        block = overlap + buffer.raw[: read.value]
                        yield block
                        overlap = block[-256:]
                    else:
                        overlap = b""
                    offset += request_size
            next_address = base + region_size
            if next_address <= address:
                break
            address = next_address
    finally:
        kernel32.CloseHandle(process)


def sys_is_windows() -> bool:
    import sys

    return sys.platform == "win32"
