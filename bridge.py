#!/usr/bin/env python3
"""Local HTTP bridge between ml-notes and the local `agy` CLI.

Serves ml-notes static files and exposes POST /api/agy on 127.0.0.1:8766.
Usage:
    python3 bridge.py [--host 127.0.0.1] [--port 8766] [--cwd /path]
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

APP_DIR = Path(__file__).resolve().parent


def run_agy(prompt: str, cwd: str, conv_id: str = "", model: str = "") -> dict:
    cmd = [
        "agy",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--mode",
        "auto",
    ]
    if model:
        cmd.extend(["--model", model])
    if conv_id:
        cmd.extend(["--resume", conv_id])

    proc = subprocess.Popen(
        cmd,
        cwd=cwd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
    )

    assert proc.stdin is not None
    assert proc.stdout is not None

    user_msg = {"event": "user", "message": {"content": prompt}}
    proc.stdin.write(json.dumps(user_msg, ensure_ascii=False) + "\n")
    proc.stdin.flush()

    final_conv_id = conv_id
    final_response = ""
    fallback_chunks: list[str] = []

    try:
        for line in proc.stdout:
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
            elif ev == "result":
                res = obj.get("result") or {}
                cid = res.get("conversation_id", "")
                if cid:
                    final_conv_id = cid
                final_response = (res.get("response") or "").strip()
                try:
                    proc.stdin.close()
                except OSError:
                    pass
                break
    finally:
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.terminate()

    text = final_response or "".join(fallback_chunks).strip()
    if not text:
        err_out = ""
        if proc.stderr:
            try:
                err_out = proc.stderr.read().strip()
            except Exception:
                pass
        raise RuntimeError(err_out or "Empty response from agy")

    return {"text": text, "conversation_id": final_conv_id}


def make_handler(cwd: str):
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
                self._send_json(200, {"ok": True, "service": "ml-notes-agy-bridge"})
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
            if not prompt:
                self._send_json(400, {"error": "Missing prompt"})
                return

            try:
                result = run_agy(prompt, cwd=cwd, conv_id=conv_id, model=model)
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

    server = ThreadingHTTPServer((args.host, args.port), make_handler(args.cwd))
    sys.stderr.write(f"[ml-notes] Bridge listening on http://{args.host}:{args.port}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
