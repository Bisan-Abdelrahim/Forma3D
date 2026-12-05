"""Loopback HTTP entry point for the editor's optional, create-only CAD preview."""

import json
import logging
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore

from .cad_preview import PreviewRejected, PreviewUnavailable, create_preview


PREVIEW_PATH = "/api/cad/preview"
EDITOR_ORIGINS = {"http://localhost:5173", "http://127.0.0.1:5173"}
MAX_REQUEST_BYTES = 16 * 1024
preview_slot = BoundedSemaphore(1)


class PreviewHandler(BaseHTTPRequestHandler):
    timeout = 15

    def reply(self, status, body=b"", content_type=None):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Vary", "Origin")
        origin = self.headers.get("Origin")
        if origin in EDITOR_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
        if self.command == "OPTIONS" and status == 204:
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        if content_type:
            self.send_header("Content-Type", content_type)
        if status != 204:
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def error(self, status, message):
        self.reply(status, json.dumps({"error": message}).encode(), "application/json")

    def accepts_request(self):
        port = self.server.server_port
        if self.headers.get("Host") not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            self.error(403, "This CAD preview service accepts local requests only.")
            return False
        origin = self.headers.get("Origin")
        if origin is not None and origin not in EDITOR_ORIGINS:
            self.error(403, "Open the editor on localhost or 127.0.0.1, port 5173.")
            return False
        if self.path != PREVIEW_PATH:
            self.error(404, "Unknown CAD preview route.")
            return False
        return True

    def do_OPTIONS(self):
        if self.accepts_request():
            self.reply(204)

    def do_POST(self):
        if not self.accepts_request():
            return
        if self.headers.get_content_type() != "application/json":
            self.error(415, "Send the CAD instruction as application/json.")
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            length = -1
        if length < 0 or self.headers.get("Transfer-Encoding") is not None:
            self.error(400, "A valid Content-Length is required.")
            return
        if length > MAX_REQUEST_BYTES:
            self.error(413, "The CAD preview request is too large.")
            return
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, RecursionError):
            self.error(400, "Invalid JSON in the CAD preview request.")
            return
        if not isinstance(body, dict) or set(body) != {"instruction"}:
            self.error(400, "Send one instruction field.")
            return
        instruction = body["instruction"]
        if not isinstance(instruction, str) or not 1 <= len(instruction.strip()) <= 2000:
            self.error(400, "Enter an instruction of 1–2000 characters.")
            return
        if not preview_slot.acquire(blocking=False):
            self.error(429, "A CAD preview is already running. Try again when it finishes.")
            return
        try:
            stl = create_preview(instruction.strip())
        except PreviewUnavailable as error:
            self.error(503, str(error))
        except PreviewRejected as error:
            self.error(422, str(error))
        except Exception:
            logging.exception("CAD preview failed")
            self.error(500, "The CAD service could not finish the preview.")
        else:
            self.reply(200, stl, "model/stl")
        finally:
            preview_slot.release()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8765), PreviewHandler) as server:
        print(f"Forma3D CAD preview: http://127.0.0.1:8765{PREVIEW_PATH}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
