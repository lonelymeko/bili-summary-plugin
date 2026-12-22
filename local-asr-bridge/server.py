#!/usr/bin/env python3
"""Optional Local ASR Bridge for bili-summary-plugin.

Reuses existing local Bilibili skills when a video has no subtitles:
  - ~/.agents/skills/bili-watch/.venv/bin/python (yt-dlp + imageio-ffmpeg)
  - ~/.codex/skills/bilibili-video-parser/scripts/transcribe_faster_whisper.py

Usage:
    python3 local-asr-bridge/server.py
    python3 local-asr-bridge/server.py --port 18765 --model small
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from email.parser import BytesParser
from email.policy import default as email_default_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOME = Path.home()
BILI_WATCH_PYTHON = HOME / ".agents" / "skills" / "bili-watch" / ".venv" / "bin" / "python"
BILI_WATCH_YTDLP = HOME / ".agents" / "skills" / "bili-watch" / ".venv" / "bin" / "yt-dlp"
TRANSCRIBE_SCRIPT = HOME / ".codex" / "skills" / "bilibili-video-parser" / "scripts" / "transcribe_faster_whisper.py"


def detect_capabilities() -> dict:
    has_ytdlp = BILI_WATCH_YTDLP.exists() or shutil.which("yt-dlp") is not None
    has_script = TRANSCRIBE_SCRIPT.exists()
    has_uv = shutil.which("uv") is not None
    has_fw = False
    try:
        import faster_whisper  # noqa: F401
        has_fw = True
    except ImportError:
        has_fw = False

    return {
        "ok": bool(has_script and (has_fw or has_uv)),
        "yt_dlp": has_ytdlp,
        "bili_watch_python": str(BILI_WATCH_PYTHON) if BILI_WATCH_PYTHON.exists() else None,
        "transcribe_script": str(TRANSCRIBE_SCRIPT) if has_script else None,
        "faster_whisper": has_fw,
        "uv": has_uv,
    }


def download_audio_with_ytdlp(video_url: str, temp_dir: Path) -> Path:
    output_tpl = str(temp_dir / "audio.%(ext)s")
    if BILI_WATCH_PYTHON.exists():
        cmd = [str(BILI_WATCH_PYTHON), "-m", "yt_dlp"]
    elif shutil.which("yt-dlp"):
        cmd = [shutil.which("yt-dlp")]
    else:
        raise RuntimeError("yt-dlp not found (expected in ~/.agents/skills/bili-watch/.venv or PATH)")

    cmd += [
        "-f", "ba/b",
        "--no-playlist",
        "--add-header", "Referer:https://www.bilibili.com/",
        "-o", output_tpl,
        video_url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if res.returncode != 0:
        raise RuntimeError(f"yt-dlp failed: {res.stderr[-400:] or res.stdout[-400:]}")

    files = sorted(temp_dir.glob("audio.*"))
    if not files:
        raise RuntimeError("yt-dlp finished but no audio file was created")
    return files[0]


def run_transcribe(audio_path: Path, model_name: str, language: str, temp_dir: Path) -> dict:
    if not TRANSCRIBE_SCRIPT.exists():
        raise RuntimeError(f"Missing transcribe script: {TRANSCRIBE_SCRIPT}")

    out_json = temp_dir / "transcript.json"
    base_args = [
        str(TRANSCRIBE_SCRIPT),
        str(audio_path),
        "--json", str(out_json),
        "--model", model_name,
        "--language", language or "zh",
        "--device", "cpu",
    ]

    try:
        import faster_whisper  # noqa: F401
        cmd = [sys.executable] + base_args
    except ImportError:
        uv_bin = shutil.which("uv")
        if not uv_bin:
            raise RuntimeError("Neither faster-whisper nor uv is installed")
        cmd = [uv_bin, "run", "--with", "faster-whisper", "--python", "3.12"] + base_args

    res = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    if res.returncode != 0:
        raise RuntimeError(f"Transcription failed: {res.stderr[-500:] or res.stdout[-500:]}")

    if not out_json.exists():
        raise RuntimeError("Transcription finished without JSON output")
    return json.loads(out_json.read_text(encoding="utf-8"))


def parse_multipart_form(content_type: str, body: bytes) -> tuple[dict[str, str], tuple[str, bytes] | None]:
    """Parse multipart/form-data using stdlib email.parser (Python 3.13+ compatible)."""
    raw = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1") + body
    msg = BytesParser(policy=email_default_policy).parsebytes(raw)
    fields: dict[str, str] = {}
    uploaded: tuple[str, bytes] | None = None
    if not msg.is_multipart():
        return fields, uploaded
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        filename = part.get_filename()
        payload = part.get_payload(decode=True) or b""
        if name == "file" or filename:
            uploaded = (filename or "audio.m4a", payload)
        elif name:
            fields[name] = payload.decode("utf-8", errors="replace")
    return fields, uploaded


class BridgeHandler(BaseHTTPRequestHandler):
    default_model = "small"

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send_json(200, {"ok": True})

    def do_GET(self) -> None:  # noqa: N802
        if self.path.startswith("/health"):
            self._send_json(200, detect_capabilities())
            return
        self._send_json(404, {"ok": False, "message": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        if not self.path.startswith("/transcribe"):
            self._send_json(404, {"ok": False, "message": "Not found"})
            return

        content_type = self.headers.get("Content-Type", "")
        content_length = int(self.headers.get("Content-Length", "0") or 0)

        with tempfile.TemporaryDirectory(prefix="bili_asr_") as td:
            temp_dir = Path(td)
            language = "zh"
            audio_path: Path | None = None

            try:
                if "multipart/form-data" in content_type:
                    body = self.rfile.read(content_length)
                    fields, uploaded = parse_multipart_form(content_type, body)
                    language = fields.get("language") or "zh"
                    if not uploaded or not uploaded[1]:
                        self._send_json(400, {"ok": False, "message": "Missing file field"})
                        return
                    filename, file_bytes = uploaded
                    suffix = Path(filename).suffix or ".m4a"
                    audio_path = temp_dir / f"upload{suffix}"
                    audio_path.write_bytes(file_bytes)
                elif "application/json" in content_type:
                    body = self.rfile.read(content_length)
                    payload = json.loads(body.decode("utf-8") or "{}")
                    video_url = payload.get("url") or (
                        f"https://www.bilibili.com/video/{payload['bvid']}/" if payload.get("bvid") else ""
                    )
                    if not video_url:
                        self._send_json(400, {"ok": False, "message": "Missing url or bvid"})
                        return
                    language = str(payload.get("language") or "zh")
                    audio_path = download_audio_with_ytdlp(video_url, temp_dir)
                else:
                    body = self.rfile.read(content_length)
                    if not body:
                        self._send_json(400, {"ok": False, "message": "Empty request body"})
                        return
                    audio_path = temp_dir / "upload.m4a"
                    audio_path.write_bytes(body)

                result = run_transcribe(audio_path, self.default_model, language, temp_dir)
                result["ok"] = True
                self._send_json(200, result)
            except Exception as exc:  # noqa: BLE001
                self._send_json(500, {"ok": False, "message": str(exc)})

    def log_message(self, fmt: str, *args) -> None:
        print(f"[bili-asr-bridge] {self.address_string()} - {fmt % args}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Local faster-whisper ASR bridge for Bilibili summary plugin")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18765)
    parser.add_argument("--model", default="small", help="Whisper model size (tiny/base/small/medium)")
    args = parser.parse_args()

    BridgeHandler.default_model = args.model
    caps = detect_capabilities()
    print(f"[bili-asr-bridge] Capabilities: {json.dumps(caps, ensure_ascii=False)}")
    print(f"[bili-asr-bridge] Listening on http://{args.host}:{args.port} (model={args.model})")
    server = ThreadingHTTPServer((args.host, args.port), BridgeHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[bili-asr-bridge] Stopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
