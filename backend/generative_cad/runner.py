"""Run self-contained OpenSCAD in a bounded local development workspace."""

import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import time

from .mesh import read_mesh


MAX_SOURCE_BYTES = 64 * 1024
MAX_STL_BYTES = 12 * 1024 * 1024
MAX_MESH_BYTES = 16 * 1024 * 1024
MAX_LOG_BYTES = 64 * 1024
EXECUTION_SECONDS = 30

_SOURCE_TOKENS = re.compile(
    r'//[^\r\n]*|/\*[\s\S]*?\*/|"(?:[^"\\]|\\[\s\S])*"|[A-Za-z_$][A-Za-z_0-9$]*|/\*|"'
)
_EXTERNAL_TOKENS = {
    "include", "use", "import", "import_dxf", "import_stl", "surface",
    "dxf_dim", "dxf_cross",
}


class ScadError(Exception):
    def __init__(self, code, message, *, execution=None):
        super().__init__(message)
        self.code = code
        self.execution = execution


def validate_source(source):
    if not isinstance(source, str) or not source.strip() or "\0" in source:
        raise ScadError("invalid_source", "Provide nonempty OpenSCAD source text.")
    try:
        data = source.encode("utf-8")
    except UnicodeEncodeError as error:
        raise ScadError("invalid_source", "OpenSCAD source must be valid UTF-8.") from error
    if len(data) > MAX_SOURCE_BYTES:
        raise ScadError("source_limit", "OpenSCAD source exceeds 64 KiB.")
    for match in _SOURCE_TOKENS.finditer(source):
        token = match.group()
        if token in {'"', '/*'}:
            raise ScadError("invalid_source", "Unterminated string or block comment.")
        if token in _EXTERNAL_TOKENS:
            raise ScadError("external_dependency", f"External OpenSCAD directive or function is disabled: {token}.")
    return data


def discover_executable():
    configured = os.environ.get("FORMA3D_OPENSCAD_EXECUTABLE", "").strip()
    if configured:
        candidate = Path(configured)
        candidates = [candidate] if candidate.is_absolute() else []
    elif os.name == "nt":
        candidates = [shutil.which("openscad.com"), shutil.which("openscad.exe")]
        for variable in ("ProgramFiles", "ProgramFiles(x86)"):
            if directory := os.environ.get(variable):
                candidates.extend(Path(directory) / "OpenSCAD" / name for name in ("openscad.com", "openscad.exe"))
    else:
        candidates = [shutil.which("openscad")]
    for candidate in candidates:
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            path = Path(candidate).resolve()
            if os.name != "nt" or path.suffix.lower() in {".exe", ".com"}:
                return path
    raise ScadError("executable_unavailable", "Install OpenSCAD or set FORMA3D_OPENSCAD_EXECUTABLE to its absolute executable path.")


def _execution_environment(workspace):
    # Keep OS/locale support while omitting application credentials, user
    # OpenSCAD library paths, and other ambient application settings.
    allowed = {"SYSTEMROOT", "WINDIR", "PATH", "LANG", "LC_ALL", "LC_CTYPE"}
    if os.name == "nt":
        # The Windows CLI asks the shell for Local AppData during startup.
        allowed.update({"USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOMEDRIVE", "HOMEPATH"})
    env = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    env.update({key: str(workspace) for key in (
        "HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME",
        "TEMP", "TMP", "TMPDIR",
    )})
    if os.name != "nt":
        env["QT_QPA_PLATFORM"] = "offscreen"
    return env


def _terminate(process):
    if os.name == "nt":
        if process.poll() is not None:
            return
        taskkill = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "taskkill.exe"
        try:
            subprocess.run(
                [str(taskkill), "/PID", str(process.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        except (OSError, subprocess.TimeoutExpired):
            pass
        if process.poll() is None:
            process.kill()
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    process.wait()


def _file_size(path):
    try:
        return path.stat().st_size
    except FileNotFoundError:
        return 0


def _execute(executable, workspace, timeout, *, stl_limit=MAX_STL_BYTES, log_limit=MAX_LOG_BYTES):
    output = workspace / "preview.stl"
    log = workspace / "openscad.log"
    started = time.monotonic()
    options = (
        {"creationflags": subprocess.CREATE_NO_WINDOW}
        if os.name == "nt" else {"start_new_session": True}
    )
    failure = None
    with log.open("wb") as stream:
        try:
            process = subprocess.Popen(
                [str(executable), "--hardwarnings", "-o", output.name, "input.scad"],
                cwd=workspace, env=_execution_environment(workspace),
                stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
                shell=False, **options,
            )
        except OSError as error:
            raise ScadError("executable_unavailable", "OpenSCAD could not be started by the CAD service.") from error
        try:
            while True:
                exit_code = process.poll()
                if _file_size(output) > stl_limit or _file_size(log) > log_limit:
                    failure = ("output_limit", "OpenSCAD exceeded its STL or diagnostic output limit.")
                    break
                if exit_code is not None:
                    break
                if time.monotonic() - started >= timeout:
                    failure = ("timeout", f"OpenSCAD exceeded its {timeout:g}-second execution limit.")
                    break
                time.sleep(0.05)
        finally:
            if failure or process.poll() is None or process.returncode != 0:
                _terminate(process)

    execution = {
        "engine": "openscad",
        "duration_ms": round((time.monotonic() - started) * 1000),
        "exit_code": process.returncode,
        "stl_bytes": _file_size(output),
        "log_bytes": _file_size(log),
    }
    if failure:
        raise ScadError(*failure, execution=execution)
    with log.open("rb") as stream:
        diagnostics = stream.read(MAX_LOG_BYTES).decode("utf-8", errors="replace")
    if re.search(r"top level object is empty|not a 3D object", diagnostics, re.IGNORECASE):
        raise ScadError("empty_geometry", "OpenSCAD produced no 3D geometry.", execution=execution)
    if process.returncode or re.search(r"^ERROR:", diagnostics, re.MULTILINE):
        summary = next((line for line in diagnostics.splitlines() if line.startswith(("ERROR:", "WARNING:"))), "")
        message = "OpenSCAD could not render this source."
        if summary:
            message += " " + summary.replace(str(workspace), "<workspace>")[:300]
        raise ScadError("render_failed", message, execution=execution)
    if not execution["stl_bytes"]:
        raise ScadError("empty_geometry", "OpenSCAD produced no 3D geometry.", execution=execution)
    return output, execution


def render_component(source, *, library=None, executable=None, timeout=EXECUTION_SECONDS,
                     stl_limit=MAX_STL_BYTES, log_limit=MAX_LOG_BYTES):
    """Render prevalidated bytes and an optional internally generated library."""
    executable = executable or discover_executable()
    with tempfile.TemporaryDirectory(prefix="forma3d-scad-") as directory:
        workspace = Path(directory)
        (workspace / "input.scad").write_bytes(source)
        if library is not None:
            (workspace / "components.scad").write_bytes(library)
        limits = {}
        if stl_limit != MAX_STL_BYTES:
            limits["stl_limit"] = stl_limit
        if log_limit != MAX_LOG_BYTES:
            limits["log_limit"] = log_limit
        output, execution = _execute(executable, workspace, timeout, **limits)
        try:
            mesh = read_mesh(output)
        except (ValueError, TypeError, OSError, IndexError) as error:
            message = str(error) if str(error).startswith(("Mesh ", "The solid ", "OpenSCAD ")) else "OpenSCAD returned an invalid STL mesh."
            raise ScadError("invalid_mesh", message, execution=execution) from error
        return mesh, execution


def enforce_response_limit(response, execution):
    encoded = json.dumps(response, allow_nan=False, separators=(",", ":")).encode("utf-8")
    if len(encoded) > MAX_MESH_BYTES:
        raise ScadError("output_limit", "The indexed mesh response exceeds 16 MiB.", execution=execution)
    return len(encoded)


def run_preview(source, *, timeout=EXECUTION_SECONDS):
    mesh, execution = render_component(validate_source(source), timeout=timeout)
    execution.pop("log_bytes")
    response = {"components": [{"name": "Result", "mesh": mesh}], "execution": execution}
    enforce_response_limit(response, execution)
    return response
