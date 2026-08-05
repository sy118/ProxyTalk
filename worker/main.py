from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys


if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def _utf8_stream(stream):
    reconfigure = getattr(stream, "reconfigure", None)
    if callable(reconfigure):
        reconfigure(encoding="utf-8", errors="strict")
    return stream


def _roots() -> tuple[Path, Path]:
    roaming = Path(os.environ.get("APPDATA") or (Path.home() / "AppData/Roaming"))
    local = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData/Local"))
    return roaming / "ProxyTalk", local / "ProxyTalk" / "Temp"


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="ProxyTalk local reply runtime")
    parser.add_argument("--runtime", action="store_true")
    parser.add_argument("--self-check", action="store_true")
    args = parser.parse_args(argv)
    if args.self_check:
        import Crypto
        import mcp
        import pysilk
        import zstandard

        from worker.proxytalk import PROTOCOL_VERSION
        from worker.proxytalk.runtime import DraftRuntime

        required = (Crypto, mcp, zstandard, DraftRuntime)
        if not callable(getattr(pysilk, "decode", None)) or not all(required):
            raise RuntimeError("ProxyTalk worker dependencies are incomplete")
        print(f"ProxyTalk worker protocol {PROTOCOL_VERSION}; dependencies OK")
        return 0
    if not args.runtime:
        parser.error("use --runtime")
    from worker.proxytalk.protocol import serve
    from worker.proxytalk.runtime import DraftRuntime

    state_root, temporary_root = _roots()
    runtime = DraftRuntime(state_root, temporary_root)
    return serve(runtime, _utf8_stream(sys.stdin), _utf8_stream(sys.stdout))


if __name__ == "__main__":
    raise SystemExit(main())
