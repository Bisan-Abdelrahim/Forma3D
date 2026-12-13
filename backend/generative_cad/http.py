"""HTTP adapter for the opt-in local OpenSCAD runner."""

import json
import logging
from threading import BoundedSemaphore

from .runner import MAX_SOURCE_BYTES, ScadError, run_preview
from .design import run_design


MAX_REQUEST_BYTES = 6 * MAX_SOURCE_BYTES + 96 * 1024
preview_slot = BoundedSemaphore(1)
ERROR_STATUSES = {
    "invalid_source": 400, "source_limit": 413, "external_dependency": 422,
    "executable_unavailable": 503, "timeout": 504, "output_limit": 422,
    "render_failed": 422, "empty_geometry": 422, "invalid_mesh": 422,
    "invalid_manifest": 400, "invalid_parameter": 400,
}


def send(handler, status, data):
    body = json.dumps(data, allow_nan=False, separators=(",", ":")).encode("utf-8")
    handler.reply(status, body, "application/json")


def fail(handler, status, code, message, execution=None):
    send(handler, status, {"code": code, "error": message, "execution": execution})


def post_preview(handler):
    if handler.headers.get_content_type() != "application/json":
        return fail(handler, 415, "unsupported_media_type", "Send OpenSCAD source as application/json.")
    lengths = handler.headers.get_all("Content-Length", [])
    if (
        len(lengths) != 1 or not lengths[0].isascii() or not lengths[0].isdigit()
        or handler.headers.get("Transfer-Encoding") is not None
    ):
        return fail(handler, 400, "invalid_request", "A valid Content-Length is required.")
    if len(lengths[0]) > 10 or int(lengths[0]) > MAX_REQUEST_BYTES:
        return fail(handler, 413, "source_limit", "The OpenSCAD request is too large.")
    if not preview_slot.acquire(blocking=False):
        return fail(handler, 429, "busy", "An OpenSCAD preview is already running.")
    try:
        try:
            body = json.loads(handler.rfile.read(int(lengths[0])).decode("utf-8"))
        except (ValueError, RecursionError):
            return fail(handler, 400, "invalid_request", "Invalid OpenSCAD request JSON.")
        except TimeoutError:
            return fail(handler, 408, "request_timeout", "The OpenSCAD request took too long to upload.")
        if not isinstance(body, dict) or set(body) not in ({"source"}, {"design"}, {"design", "overrides"}):
            return fail(handler, 400, "invalid_request", "Send source or a design with optional overrides.")
        try:
            result = (run_preview(body["source"]) if "source" in body
                      else run_design(body["design"], body.get("overrides", {})))
        except ScadError as error:
            return fail(handler, ERROR_STATUSES[error.code], error.code, str(error), error.execution)
        except OSError:
            return fail(handler, 500, "workspace_error", "The CAD service could not access its temporary workspace.")
        except Exception:
            logging.exception("OpenSCAD preview failed")
            return fail(handler, 500, "preview_failed", "The CAD service could not finish the OpenSCAD preview.")
        send(handler, 200, result)
    finally:
        preview_slot.release()
