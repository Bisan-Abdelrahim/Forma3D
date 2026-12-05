"""Create a verified STL using CAD Agent V3.4 and a configured Stage 3 model."""

import http.client
import ipaddress
import json
import os
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from .cad_runtime.validation.plan_repair import validate_plan


SYSTEM_PROMPT = Path(__file__).parent / "cad_runtime" / "prompts" / "system_prompt.txt"
MAX_INSTRUCTION = 2000
MAX_MODEL_RESPONSE = 64 * 1024
MAX_STL = 16 * 1024 * 1024


class PreviewUnavailable(Exception):
    """The CAD runtime or inference provider could not serve this request."""


class PreviewRejected(Exception):
    """The instruction did not produce a verified, exportable CAD model."""


def _is_loopback(host):
    if host.rstrip(".").lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


class Stage3Client:
    def __init__(self):
        self.model = os.environ.get("FORMA3D_MODEL_ID", "").strip()
        url = os.environ.get("FORMA3D_MODEL_URL", "").strip()
        if not url or not self.model:
            raise PreviewUnavailable("Set FORMA3D_MODEL_URL and FORMA3D_MODEL_ID for Stage 3.")
        try:
            self.endpoint = urlsplit(url)
            self.host = self.endpoint.hostname
            self.port = self.endpoint.port
        except ValueError as error:
            raise PreviewUnavailable("Invalid Stage 3 model URL.") from error
        if (self.endpoint.scheme not in {"https", "http"} or not self.host
                or self.endpoint.username is not None or self.endpoint.fragment):
            raise PreviewUnavailable("Use a full HTTP(S) chat completions URL without embedded credentials.")
        self.key = os.environ.get("FORMA3D_MODEL_API_KEY", "").strip()
        if self.key and self.endpoint.scheme == "http" and not _is_loopback(self.host):
            raise PreviewUnavailable("A remote model API key requires HTTPS.")
        # CAD Agent catches generator exceptions and retries them as plan errors.
        self.failure = None

    def complete(self, system_prompt, message):
        if self.failure is not None:
            raise self.failure
        payload = json.dumps({
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": message},
            ],
            "temperature": 0,
            "max_tokens": 1024,
            "stream": False,
        }, ensure_ascii=False).encode("utf-8")
        if len(payload) > 32 * 1024:
            raise PreviewRejected("CAD correction feedback exceeds the preview request limit.")
        try:
            return self._request(payload)
        except PreviewUnavailable as error:
            self.failure = error
            raise

    def _request(self, payload):
        connection_type = (http.client.HTTPSConnection if self.endpoint.scheme == "https"
                           else http.client.HTTPConnection)
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self.key:
            headers["Authorization"] = "Bearer " + self.key
        target = self.endpoint.path or "/"
        if self.endpoint.query:
            target += "?" + self.endpoint.query
        try:
            # A single request to the configured host. Redirects are never followed.
            with closing(connection_type(self.host, self.port, timeout=60)) as connection:
                connection.request("POST", target, body=payload, headers=headers)
                with connection.getresponse() as response:
                    if response.status != 200:
                        raise PreviewUnavailable(f"Stage 3 model endpoint returned HTTP {response.status}.")
                    body = response.read(MAX_MODEL_RESPONSE + 1)
            if len(body) > MAX_MODEL_RESPONSE:
                raise PreviewUnavailable("Stage 3 model response exceeds the preview limit.")
            message = json.loads(body)["choices"][0]["message"]["content"]
            if not isinstance(message, str) or not message.strip():
                raise ValueError("Missing assistant content")
            return message
        except (OSError, http.client.HTTPException) as error:
            raise PreviewUnavailable("Could not reach the Stage 3 model endpoint.") from error
        except (ValueError, TypeError, KeyError, IndexError, RecursionError) as error:
            raise PreviewUnavailable("Invalid Stage 3 endpoint configuration or chat response.") from error


def _correction_message(instruction, feedback):
    if feedback is None:
        return instruction
    details = {"previous_plan": feedback.get("previous_plan"), "errors": feedback.get("errors")}
    execution = feedback.get("execution") or {}
    if execution:
        details["failed_stage"] = execution.get("failed_stage")
        details["failed_operations"] = [
            row for row in execution.get("operations", []) if row.get("status") == "failed"
        ]
    verification = feedback.get("verification") or {}
    if verification:
        details["verification"] = {key: verification.get(key) for key in
                                   ("requirements", "features", "material_comparison", "errors")}
    return (instruction + "\nYour previous CAD plan failed validation. Engineering feedback:\n"
            + json.dumps(details, ensure_ascii=False)
            + "\nReturn one complete corrected JSON CAD plan. Preserve all correct dimensions and operations.")


def _load_cad_runtime():
    try:
        from .cad_runtime.agent.cad_agent_v34 import CADAgentV34
        from .cad_runtime.agent.unified_cad_agent import TOOL_SYSTEM
        from .cad_runtime.exporters.stl_exporter import STLExporter
    except (ImportError, OSError) as error:
        raise PreviewUnavailable("Start the CAD backend with its existing CAD Python environment.") from error
    return CADAgentV34, TOOL_SYSTEM, STLExporter


def _check_plan_cost(plan):
    operations = plan.get("operations") if isinstance(plan, dict) else None
    # Let the agent's schema validator retain malformed plans for its correction feedback.
    if not isinstance(operations, list):
        return
    if len(operations) > 64:
        raise ValueError("A preview supports up to 64 CAD operations.")
    hole_count = 0
    for operation in operations:
        pattern = operation.get("rectangular_hole_pattern") if isinstance(operation, dict) else None
        if isinstance(pattern, dict):
            x, y = pattern.get("count_x"), pattern.get("count_y")
            if type(x) is int and type(y) is int and x > 0 and y > 0:
                hole_count += x * y
    if hole_count > 100:
        raise ValueError("A preview supports up to 100 patterned holes in total.")


def create_preview(instruction: str) -> bytes:
    """Generate and verify one CAD design, returning its validated binary STL."""
    if not isinstance(instruction, str) or not instruction.strip() or len(instruction) > MAX_INSTRUCTION:
        raise PreviewRejected(f"Provide a CAD instruction of 1 to {MAX_INSTRUCTION} characters.")
    client = Stage3Client()
    agent_type, tool_prompt, exporter_type = _load_cad_runtime()
    try:
        # The deployed adapter was tested with the exact prompt decoded from its archive.
        original_prompt = SYSTEM_PROMPT.read_bytes().decode("utf-8")
    except OSError as error:
        raise PreviewUnavailable("The original CAD planning prompt could not be read.") from error

    def generate_plan(prompt, feedback):
        content = client.complete(original_prompt, _correction_message(prompt, feedback))
        plan = agent_type.parse_json(content)
        _check_plan_cost(plan)
        return plan

    def generate_tools(message):
        return client.complete(tool_prompt, message)

    agent = agent_type(plan_generator=generate_plan, tool_generator=generate_tools)
    report = agent.create(instruction)
    if report.get("success") is not True or report.get("status") != "verified" or not report.get("final_plan"):
        if client.failure is not None:
            raise client.failure
        if report.get("status") == "unverified":
            raise PreviewRejected("CAD Agent could not verify these requirements. Specify supported geometry and dimensions in mm.")
        raise PreviewRejected("CAD Agent could not produce a verified plan for this instruction.")
    try:
        _check_plan_cost(report["final_plan"])
        validate_plan(report["final_plan"])
        with TemporaryDirectory() as directory:
            output = Path(directory) / "preview.stl"
            exported = exporter_type().export_verified(report, output)
            if exported.get("success") is not True or exported.get("status") != "exported":
                raise PreviewRejected("The STL mesh did not pass CAD export verification.")
            with output.open("rb") as file:
                data = file.read(MAX_STL + 1)
            if not data or len(data) > MAX_STL:
                raise PreviewRejected("The verified STL is empty or exceeds the 16 MiB preview limit.")
            return data
    except (ValueError, RuntimeError) as error:
        raise PreviewRejected("The CAD plan could not be exported as a verified STL.") from error
    except OSError as error:
        raise PreviewUnavailable("The CAD backend could not read or write its temporary STL.") from error
