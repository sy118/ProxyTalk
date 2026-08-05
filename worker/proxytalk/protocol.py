from __future__ import annotations

import json
import sys
import threading

from . import PROTOCOL_VERSION
from .errors import ProxyTalkError


class NdjsonWriter:
    def __init__(self, stream) -> None:
        self.stream = stream
        self.lock = threading.Lock()

    def write(self, value: dict) -> None:
        encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        with self.lock:
            self.stream.write(encoded + "\n")
            self.stream.flush()


def serve(runtime, input_stream, output_stream) -> int:
    writer = NdjsonWriter(output_stream)
    runtime._event_sink = lambda seq, event: writer.write({"type": "event", "seq": seq, "event": event})
    try:
        for raw_line in input_stream:
            request_id = None
            try:
                request = json.loads(raw_line)
                if not isinstance(request, dict):
                    raise ProxyTalkError("INVALID_REQUEST", "JSONL 请求必须是对象。")
                request_id = request.get("id")
                if int(request.get("protocolVersion") or 0) != PROTOCOL_VERSION:
                    raise ProxyTalkError("PROTOCOL_MISMATCH", "桌面端与回复运行时协议版本不一致。")
                body = request.get("body")
                result = runtime.handle(body)
                writer.write({"id": request_id, "ok": True, "data": result})
            except ProxyTalkError as exc:
                writer.write({"id": request_id, "ok": False, "error": exc.as_dict()})
            except (json.JSONDecodeError, TypeError, ValueError):
                writer.write({"id": request_id, "ok": False, "error": {"code": "INVALID_REQUEST", "message": "请求不是有效的 JSONL 协议数据。", "retryable": False}})
            except Exception as exc:
                print(f"runtime request failed: {type(exc).__name__}", file=sys.stderr, flush=True)
                writer.write({"id": request_id, "ok": False, "error": {"code": "INTERNAL_ERROR", "message": "回复运行时发生内部错误。", "retryable": True}})
    finally:
        runtime.close()
    return 0
