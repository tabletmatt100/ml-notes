#!/usr/bin/env python3
"""Local HTTP/NDJSON bridge between ml-notes and the local `agy` CLI.

Serves ml-notes static files and exposes POST /api/agy on 127.0.0.1:8766.
Keeps a pre-warmed idle `agy` stream-json worker plus an LRU cache of live
conversation workers so both new prompts and follow-ups skip cold startup.

Usage:
    python3 bridge.py [--host 127.0.0.1] [--port 8766] [--cwd /path]
"""

from __future__ import annotations

import argparse
import atexit
import json
import mimetypes
import signal
import subprocess
import sys
import threading
import time
from collections import OrderedDict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

APP_DIR = Path(__file__).resolve().parent
DEFAULT_AGY_MODEL = "gemini-4-hydrogen-low"
MAX_WARM_CONVS = 1
CONV_IDLE_TTL_SEC = 300.0
REAP_INTERVAL_SEC = 30.0


def extract_tool_detail(tool_info: dict | None) -> str:
    if not isinstance(tool_info, dict):
        return ""
    args = tool_info.get("args") or tool_info.get("arguments") or tool_info
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except Exception:
            return args[:60]
    if not isinstance(args, dict):
        return ""
    for key in ("query", "Query", "url", "Url", "Path", "path", "CommandLine", "toolSummary", "Prompt"):
        val = args.get(key)
        if isinstance(val, str) and val.strip():
            s = " ".join(val.strip().split())
            return s[:64] + ("…" if len(s) > 64 else "")
    return ""


class AgyWorker:
    """Persistent `agy --input-format stream-json --output-format stream-json` process."""

    def __init__(self, cwd: str, model: str, resume_conv_id: str = "") -> None:
        self.cwd = cwd
        self.model = model
        self.conv_id = resume_conv_id
        self.last_used = time.monotonic()
        self.lock = threading.Lock()
        self._closed = False

        cmd = [
            "agy",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--mode",
            "auto",
            "--model",
            model,
            "--disable-slash-commands",
        ]
        if resume_conv_id:
            cmd.extend(["--resume", resume_conv_id])

        self.proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self._stderr_lines: deque[str] = deque(maxlen=64)
        self._stderr_lock = threading.Lock()
        self._stderr_thread = threading.Thread(target=self._drain_stderr, daemon=True)
        self._stderr_thread.start()

    def _drain_stderr(self) -> None:
        err = self.proc.stderr
        if err is None:
            return
        try:
            for line in err:
                text = line.rstrip()
                if text:
                    with self._stderr_lock:
                        self._stderr_lines.append(text[:500])
        except Exception:
            pass
        finally:
            try:
                err.close()
            except Exception:
                pass

    def get_stderr(self) -> str:
        with self._stderr_lock:
            return "\n".join(self._stderr_lines).strip()

    def is_alive(self) -> bool:
        return not self._closed and self.proc.poll() is None

    def send_turn(self, prompt: str, emit=None) -> dict:
        with self.lock:
            if not self.is_alive():
                raise RuntimeError("agy worker process is not running")
            assert self.proc.stdin is not None
            assert self.proc.stdout is not None

            user_msg = {"event": "user", "message": {"content": prompt}}
            try:
                self.proc.stdin.write(json.dumps(user_msg, ensure_ascii=False) + "\n")
                self.proc.stdin.flush()
            except OSError as exc:
                self.close()
                raise RuntimeError(f"Failed writing to agy worker: {exc}") from exc

            final_conv_id = self.conv_id
            final_response = ""
            fallback_chunks: list[str] = []
            seen_tools: set[tuple[int | None, str, str]] = set()
            got_result = False
            result_error = ""

            for line in self.proc.stdout:
                line = line.strip()
                if not line or not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue

                ev = obj.get("event", "")
                if ev == "init":
                    cid = obj.get("conversation_id", "")
                    if cid:
                        final_conv_id = cid
                elif ev == "step_update":
                    su = obj.get("step_update") or {}
                    cid = su.get("conversation_id", "")
                    if cid:
                        final_conv_id = cid
                    if su.get("text_delta"):
                        fallback_chunks.append(su["text_delta"])

                    tool_name = (su.get("tool_name") or "").strip()
                    step_type = (su.get("step_type") or "").strip()
                    if emit and (tool_name or step_type == "tool"):
                        detail = extract_tool_detail(su.get("tool_info"))
                        step_idx = su.get("step_index")
                        key = (step_idx, tool_name or "tool", detail)
                        if key not in seen_tools:
                            seen_tools.add(key)
                            emit({
                                "event": "tool",
                                "tool_name": tool_name or "tool",
                                "detail": detail,
                                "state": su.get("state", ""),
                            })
                elif ev == "result":
                    got_result = True
                    res = obj.get("result") or {}
                    cid = res.get("conversation_id", "")
                    if cid:
                        final_conv_id = cid
                    if res.get("status") == "ERROR" and res.get("error"):
                        result_error = str(res["error"])
                    final_response = (res.get("response") or "").strip()
                    break

            self.last_used = time.monotonic()
            if final_conv_id:
                self.conv_id = final_conv_id

            if not got_result or result_error:
                err_out = result_error
                self.close()
                if not err_out:
                    self._stderr_thread.join(timeout=0.5)
                    err_out = self.get_stderr()
                raise RuntimeError(err_out or "agy process exited unexpectedly")

            text = final_response or "".join(fallback_chunks).strip()
            if not text:
                self.close()
                raise RuntimeError("Empty response from agy")

            return {"text": text, "conversation_id": final_conv_id, "model": self.model}

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            if self.proc.stdin:
                self.proc.stdin.close()
        except Exception:
            pass
        if self.proc.poll() is None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=2)
            except Exception:
                try:
                    self.proc.kill()
                    self.proc.wait(timeout=2)
                except Exception:
                    pass
        try:
            if self.proc.stdout:
                self.proc.stdout.close()
        except Exception:
            pass


class AgyPool:
    """Manages 1 pre-warmed idle worker + LRU cache of live conversation workers."""

    def __init__(self, cwd: str, default_model: str = DEFAULT_AGY_MODEL) -> None:
        self.cwd = cwd
        self.default_model = default_model
        self._lock = threading.Lock()
        self._idle_worker: AgyWorker | None = None
        self._warming = False
        self._conv_workers: OrderedDict[str, AgyWorker] = OrderedDict()
        self._shutting_down = False
        self._stop_event = threading.Event()
        threading.Thread(target=self._reaper_loop, daemon=True).start()
        self.ensure_warm_idle()

    def _reaper_loop(self) -> None:
        while not self._stop_event.wait(REAP_INTERVAL_SEC):
            with self._lock:
                if self._shutting_down:
                    return
                self._reap_expired_locked()

    def _reap_expired_locked(self) -> None:
        now = time.monotonic()
        if self._idle_worker and not self._idle_worker.is_alive():
            dead_idle = self._idle_worker
            self._idle_worker = None
            threading.Thread(target=dead_idle.close, daemon=True).start()

        dead_keys = [
            cid for cid, w in self._conv_workers.items()
            if not w.is_alive() or (now - w.last_used) > CONV_IDLE_TTL_SEC
        ]
        for cid in dead_keys:
            w = self._conv_workers.pop(cid, None)
            if w:
                threading.Thread(target=w.close, daemon=True).start()

    def ensure_warm_idle(self) -> None:
        dead_idle: AgyWorker | None = None
        with self._lock:
            if self._shutting_down or self._warming:
                return
            if self._idle_worker and self._idle_worker.is_alive():
                return
            dead_idle = self._idle_worker
            self._idle_worker = None
            self._warming = True

        if dead_idle:
            threading.Thread(target=dead_idle.close, daemon=True).start()

        def _spawn() -> None:
            worker: AgyWorker | None = None
            try:
                worker = AgyWorker(self.cwd, self.default_model)
            except Exception as exc:
                sys.stderr.write(f"[ml-notes] Failed to pre-warm agy worker: {exc}\n")
            with self._lock:
                self._warming = False
                if self._shutting_down:
                    if worker:
                        worker.close()
                elif worker and worker.is_alive() and self._idle_worker is None:
                    self._idle_worker = worker
                elif worker:
                    worker.close()

        threading.Thread(target=_spawn, daemon=True).start()

    def run_turn(self, prompt: str, conv_id: str = "", model: str = "", emit=None) -> dict:
        chosen_model = model or self.default_model
        worker: AgyWorker | None = None
        used_warm_conv = False

        with self._lock:
            self._reap_expired_locked()
            if conv_id:
                cached = self._conv_workers.pop(conv_id, None)
                if cached and cached.is_alive() and cached.model == chosen_model:
                    worker = cached
                    used_warm_conv = True
                elif cached:
                    threading.Thread(target=cached.close, daemon=True).start()
            elif chosen_model == self.default_model and self._idle_worker and self._idle_worker.is_alive():
                worker = self._idle_worker
                self._idle_worker = None

        if worker is None:
            worker = AgyWorker(self.cwd, chosen_model, resume_conv_id=conv_id)

        try:
            try:
                result = worker.send_turn(prompt, emit=emit)
            except Exception:
                worker.close()
                if used_warm_conv and conv_id:
                    # Retry once with a fresh --resume worker if the cached one broke
                    retry_worker = AgyWorker(self.cwd, chosen_model, resume_conv_id=conv_id)
                    try:
                        result = retry_worker.send_turn(prompt, emit=emit)
                    except Exception:
                        retry_worker.close()
                        raise
                    worker = retry_worker
                else:
                    raise

            res_cid = result.get("conversation_id") or conv_id
            if res_cid and worker.is_alive():
                with self._lock:
                    if self._shutting_down:
                        worker.close()
                    else:
                        old = self._conv_workers.pop(res_cid, None)
                        if old and old is not worker:
                            threading.Thread(target=old.close, daemon=True).start()
                        self._conv_workers[res_cid] = worker
                        while len(self._conv_workers) > MAX_WARM_CONVS:
                            _, evicted = self._conv_workers.popitem(last=False)
                            threading.Thread(target=evicted.close, daemon=True).start()
            else:
                worker.close()

            return result
        finally:
            self.ensure_warm_idle()

    def stats(self) -> dict:
        with self._lock:
            self._reap_expired_locked()
            return {
                "warm_idle": bool(self._idle_worker and self._idle_worker.is_alive()),
                "warm_convs": len(self._conv_workers),
            }

    def shutdown(self) -> None:
        self._stop_event.set()
        with self._lock:
            self._shutting_down = True
            workers = list(self._conv_workers.values())
            self._conv_workers.clear()
            if self._idle_worker:
                workers.append(self._idle_worker)
                self._idle_worker = None
        for w in workers:
            w.close()


def make_handler(pool: AgyPool):
    class NotesBridgeHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args) -> None:
            sys.stderr.write("[ml-notes] " + (fmt % args) + "\n")

        def _send_cors(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")

        def _send_json(self, status: int, payload: dict) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self._send_cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = unquote(parsed.path)

            if path == "/api/health":
                self._send_json(200, {
                    "ok": True,
                    "service": "ml-notes-agy-bridge",
                    "model": DEFAULT_AGY_MODEL,
                    **pool.stats(),
                })
                return

            if path == "/" or path == "":
                rel = "index.html"
            else:
                rel = path.lstrip("/")

            target = (APP_DIR / rel).resolve()
            if not str(target).startswith(str(APP_DIR)) or not target.is_file():
                self.send_response(404)
                self._send_cors()
                self.end_headers()
                self.wfile.write(b"Not Found")
                return

            ctype, _ = mimetypes.guess_type(str(target))
            data = target.read_bytes()
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            if parsed.path != "/api/agy":
                self._send_json(404, {"error": "Not found"})
                return

            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                body = json.loads(raw.decode("utf-8") or "{}")
            except Exception as exc:
                self._send_json(400, {"error": f"Invalid JSON: {exc}"})
                return

            prompt = str(body.get("prompt") or "").strip()
            conv_id = str(body.get("conversation_id") or "").strip()
            model = str(body.get("model") or "").strip()
            want_stream = bool(body.get("stream", False))
            if not prompt:
                self._send_json(400, {"error": "Missing prompt"})
                return

            if want_stream:
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()

                def emit_ndjson(obj: dict) -> None:
                    try:
                        line = (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")
                        self.wfile.write(line)
                        self.wfile.flush()
                    except OSError:
                        pass

                try:
                    result = pool.run_turn(prompt, conv_id=conv_id, model=model, emit=emit_ndjson)
                    emit_ndjson({"event": "done", **result})
                except Exception as exc:
                    emit_ndjson({"event": "error", "error": str(exc)})
                return

            try:
                result = pool.run_turn(prompt, conv_id=conv_id, model=model)
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

    return NotesBridgeHandler


def main() -> None:
    parser = argparse.ArgumentParser(description="ml-notes local agy bridge")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--cwd", default=str(Path.home()))
    args = parser.parse_args()

    pool = AgyPool(cwd=args.cwd, default_model=DEFAULT_AGY_MODEL)
    atexit.register(pool.shutdown)

    server = ThreadingHTTPServer((args.host, args.port), make_handler(pool))

    def _handle_sigterm(_signum, _frame) -> None:
        pool.shutdown()
        sys.exit(0)

    signal.signal(signal.SIGTERM, _handle_sigterm)

    sys.stderr.write(f"[ml-notes] Bridge listening on http://{args.host}:{args.port} (model={DEFAULT_AGY_MODEL}, warm pool enabled)\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        pool.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
