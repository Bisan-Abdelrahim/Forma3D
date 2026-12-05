
import http.client
import ipaddress
import json
import logging
import os
import re

from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from .cad_runtime.validation.plan_repair import repair_plan, validate_plan


SYSTEM_PROMPT = (
    Path(__file__).parent
    / "cad_runtime"
    / "prompts"
    / "system_prompt.txt"
)

MAX_INSTRUCTION = 2000
MAX_MODEL_RESPONSE = 64 * 1024
MAX_STL = 16 * 1024 * 1024
MAX_MESH_RESPONSE = 16 * 1024 * 1024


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

        self.model = os.environ.get(
            "FORMA3D_MODEL_ID", ""
        ).strip()

        url = os.environ.get(
            "FORMA3D_MODEL_URL", ""
        ).strip()

        if not url or not self.model:
            raise PreviewUnavailable(
                "Set FORMA3D_MODEL_URL and FORMA3D_MODEL_ID for Stage 3."
            )

        try:
            self.endpoint = urlsplit(url)
            self.host = self.endpoint.hostname
            self.port = self.endpoint.port

        except ValueError as error:
            raise PreviewUnavailable(
                "Invalid Stage 3 model URL."
            ) from error

        if (
            self.endpoint.scheme not in {"https", "http"}
            or not self.host
            or self.endpoint.username is not None
            or self.endpoint.fragment
        ):
            raise PreviewUnavailable(
                "Use a full HTTP(S) chat completions URL without embedded credentials."
            )

        self.key = os.environ.get(
            "FORMA3D_MODEL_API_KEY", ""
        ).strip()

        if (
            self.key
            and self.endpoint.scheme == "http"
            and not _is_loopback(self.host)
        ):
            raise PreviewUnavailable(
                "A remote model API key requires HTTPS."
            )

        self.failure = None

    def complete(self, system_prompt, message):

        if self.failure is not None:
            raise self.failure

        payload = json.dumps({
            "model": self.model,
            "messages": [
                {
                    "role": "system",
                    "content": system_prompt
                },
                {
                    "role": "user",
                    "content": message
                }
            ],
            "temperature": 0,
            "max_tokens": 1024,
            "stream": False
        }, ensure_ascii=False).encode("utf-8")

        if len(payload) > 32 * 1024:
            raise PreviewRejected(
                "CAD correction feedback exceeds the preview request limit."
            )

        try:
            return self._request(payload)

        except PreviewUnavailable as error:
            self.failure = error
            raise

    def _request(self, payload):

        connection_type = (
            http.client.HTTPSConnection
            if self.endpoint.scheme == "https"
            else http.client.HTTPConnection
        )

        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json"
        }

        if self.key:
            headers["Authorization"] = "Bearer " + self.key

        target = self.endpoint.path or "/"

        if self.endpoint.query:
            target += "?" + self.endpoint.query

        try:

            with closing(
                connection_type(
                    self.host,
                    self.port,
                    timeout=60
                )
            ) as connection:

                connection.request(
                    "POST",
                    target,
                    body=payload,
                    headers=headers
                )

                with connection.getresponse() as response:

                    if response.status != 200:
                        raise PreviewUnavailable(
                            f"Stage 3 model endpoint returned HTTP {response.status}."
                        )

                    body = response.read(
                        MAX_MODEL_RESPONSE + 1
                    )

            if len(body) > MAX_MODEL_RESPONSE:
                raise PreviewUnavailable(
                    "Stage 3 model response exceeds the preview limit."
                )

            message = json.loads(body)[
                "choices"
            ][0]["message"]["content"]

            if not isinstance(message, str) or not message.strip():
                raise ValueError("Missing assistant content")

            return message

        except (OSError, http.client.HTTPException) as error:
            raise PreviewUnavailable(
                "Could not reach the Stage 3 model endpoint."
            ) from error

        except (
            ValueError,
            TypeError,
            KeyError,
            IndexError,
            RecursionError
        ) as error:
            raise PreviewUnavailable(
                "Invalid Stage 3 endpoint configuration or chat response."
            ) from error


def _extract_json_text(raw):
    """Strip optional <think> blocks or markdown code fences around a JSON object."""
    text = raw.strip()
    if text.startswith("<think>"):
        end_think = text.find("</think>")
        if end_think != -1:
            text = text[end_think + len("</think>"):].strip()
    fence = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", text, flags=re.DOTALL | re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    return text


def _summarize_failure(report):
    """Return a concise, human-readable summary of the last CAD Agent attempt failure."""
    attempts = report.get("attempts") or []
    if not attempts:
        return None
    last = attempts[-1]
    errors = last.get("errors") or []
    parts = []
    for err in errors:
        if isinstance(err, dict):
            msg = err.get("message") or err.get("type")
            if msg:
                parts.append(str(msg))
        elif err:
            parts.append(str(err))
    verification = last.get("verification") or {}
    for err in verification.get("errors") or []:
        if err and str(err) not in parts:
            parts.append(str(err))
    if not parts:
        return None
    summary = "; ".join(parts[:3])
    return summary[:240]


def _correction_message(instruction, feedback):

    if feedback is None:
        return instruction

    details = {
        "previous_plan": feedback.get("previous_plan"),
        "errors": feedback.get("errors")
    }

    execution = feedback.get("execution") or {}

    if execution:

        details["failed_stage"] = execution.get(
            "failed_stage"
        )

        failed_ops = [
            {
                "step": row.get("step"),
                "operation": row.get("operation"),
                "parameters": row.get("parameters"),
                "errors": row.get("errors"),
            }
            for row in execution.get("operations", [])
            if row.get("status") == "failed" or row.get("errors")
        ]
        details["failed_operations"] = failed_ops

    verification = feedback.get("verification") or {}

    if verification:

        details["verification"] = {
            key: verification.get(key)
            for key in (
                "requirements",
                "features",
                "material_comparison",
                "errors"
            )
        }

    guidance = (
        "\nReturn one complete corrected JSON CAD plan. "
        "Preserve all correct dimensions and operations. "
        "Do not repeat the same failing operation."
    )
    prev_ops = (feedback.get("previous_plan") or {}).get("operations") or []
    if any(isinstance(op, dict) and "intersect" in op for op in prev_ops):
        guidance += (
            " To cut a hole, slot, or drain, use through_hole or subtract "
            "(never intersect or place_on_top)."
        )

    return (
        instruction
        + "\nYour previous CAD plan failed validation. Engineering feedback:\n"
        + json.dumps(details, ensure_ascii=False)
        + guidance
    )


def _load_cad_runtime():

    try:

        from .cad_runtime.agent.cad_agent_v34 import CADAgentV34

        from .cad_runtime.agent.unified_cad_agent import TOOL_SYSTEM

        from .cad_runtime.exporters.stl_exporter import STLExporter

    except (ImportError, OSError) as error:

        raise PreviewUnavailable(
            "Start the CAD backend with its existing CAD Python environment."
        ) from error

    return CADAgentV34, TOOL_SYSTEM, STLExporter


def _check_plan_cost(plan):

    operations = (
        plan.get("operations")
        if isinstance(plan, dict)
        else None
    )

    if not isinstance(operations, list):
        return

    if len(operations) > 64:
        raise ValueError(
            "A preview supports up to 64 CAD operations."
        )

    hole_count = 0

    for operation in operations:

        pattern = (
            operation.get("rectangular_hole_pattern")
            if isinstance(operation, dict)
            else None
        )

        if isinstance(pattern, dict):

            x = pattern.get("count_x")
            y = pattern.get("count_y")

            if (
                type(x) is int
                and type(y) is int
                and x > 0
                and y > 0
            ):
                hole_count += x * y

    if hole_count > 100:
        raise ValueError(
            "A preview supports up to 100 patterned holes in total."
        )


def _create_mesh_response(exporter, plan, verification_level="requirement_verified"):
    """
    Build the final verified CAD result and extract
    indexed triangular mesh data directly in memory.

    Coordinates:
        Units: millimeters
        Up axis: Z
    """

    # Build only the final result of the CAD plan.
    # Cutting tools are not returned as separate objects.

    shape = exporter.registry.build_shape(plan)

    # Tessellate and validate the final solid.

    mesh, geometry, validation = (
        exporter.mesh_from_shape(shape)
    )

    if not validation["success"]:
        raise PreviewRejected(
            "The generated CAD mesh failed validation."
        )

    # Return indexed geometry.
    # No STL file is created here.

    response = {

        "format": "indexed-triangular-mesh",

        "units": "mm",

        "up_axis": "Z",

        "verification_level": verification_level,

        "vertices": mesh.vertices.tolist(),

        "triangles": mesh.faces.tolist(),

        "geometry": {

            "dimensions_mm": {
                axis: float(
                    geometry["dimensions"][axis]
                )
                for axis in ("x", "y", "z")
            },

            "volume_mm3": float(
                geometry["volume"]
            ),

            "solid_count": int(
                geometry["solid_count"]
            )
        },

        "mesh_validation": validation
    }

    # Enforce a maximum response size.

    encoded = json.dumps(
        response,
        ensure_ascii=False,
        allow_nan=False,
        separators=(",", ":")
    ).encode("utf-8")

    if len(encoded) > MAX_MESH_RESPONSE:
        raise PreviewRejected(
            "The verified CAD mesh exceeds the 16 MiB preview limit."
        )

    return response


def create_preview(
    instruction: str,
    output_format: str = "stl"
):
    """
    Generate and verify one CAD design.

    output_format:
        stl  -> Existing binary STL response.
        mesh -> Indexed triangular mesh response.
    """

    if output_format not in ("stl", "mesh"):
        raise PreviewRejected(
            "Unsupported CAD preview output format."
        )

    if (
        not isinstance(instruction, str)
        or not instruction.strip()
        or len(instruction) > MAX_INSTRUCTION
    ):
        raise PreviewRejected(
            f"Provide a CAD instruction of 1 to {MAX_INSTRUCTION} characters."
        )

    client = Stage3Client()

    agent_type, tool_prompt, exporter_type = (
        _load_cad_runtime()
    )

    try:

        original_prompt = SYSTEM_PROMPT.read_bytes().decode(
            "utf-8"
        )

    except OSError as error:

        raise PreviewUnavailable(
            "The original CAD planning prompt could not be read."
        ) from error

    def generate_plan(prompt, feedback):

        content = client.complete(
            original_prompt,
            _correction_message(prompt, feedback)
        )

        cleaned = _extract_json_text(content)
        plan = agent_type.parse_json(cleaned)
        repaired, repairs = repair_plan(plan)
        if repairs:
            logging.info("Applied structural plan repairs: %s", repairs)
            plan = repaired

        _check_plan_cost(plan)

        return plan

    def generate_tools(message):

        content = client.complete(
            tool_prompt,
            message
        )
        return _extract_json_text(content)

    agent = agent_type(
        plan_generator=generate_plan,
        tool_generator=generate_tools
    )

    report = agent.create(instruction)

    # Determine whether the plan passed full requirement verification, or
    # (for interactive mesh generation on general prompts outside the 5 regex templates)
    # passed full CAD schema + Build123d execution + boolean + B-Rep validity checks.

    verified_plan = None
    verification_level = "requirement_verified"

    if (
        report.get("success") is True
        and report.get("status") == "verified"
        and report.get("final_plan")
    ):
        verified_plan = report["final_plan"]
    elif (
        output_format == "mesh"
        and report.get("status") == "unverified"
        and report.get("candidate_plan")
    ):
        attempts = report.get("attempts") or []
        last_execution = (attempts[-1].get("execution") if attempts else None) or {}
        if last_execution.get("success") is True:
            verified_plan = report["candidate_plan"]
            verification_level = "geometry_verified"

    if verified_plan is None:

        if client.failure is not None:
            raise client.failure

        detail = _summarize_failure(report)
        logging.warning(
            "CAD Agent did not verify prompt (status=%s, attempts=%s, detail=%s)",
            report.get("status"),
            report.get("attempt_count"),
            detail,
        )
        for attempt in report.get("attempts") or []:
            logging.warning(
                "  attempt %s: status=%s errors=%s verification=%s plan=%s",
                attempt.get("attempt"),
                attempt.get("status"),
                attempt.get("errors"),
                (attempt.get("verification") or {}).get("errors"),
                attempt.get("plan"),
            )

        if report.get("status") == "unverified":
            raise PreviewRejected(
                "CAD Agent could not verify these requirements. "
                "Specify supported geometry and dimensions in mm."
            )

        if detail:
            raise PreviewRejected(
                f"CAD Agent could not produce a verified plan: {detail}"
            )

        raise PreviewRejected(
            "CAD Agent could not produce a verified plan for this instruction."
        )

    try:

        plan = verified_plan

        _check_plan_cost(plan)

        validate_plan(plan)

        exporter = exporter_type()

        # NEW: Return the indexed mesh to the editor.

        if output_format == "mesh":

            return _create_mesh_response(
                exporter,
                plan,
                verification_level=verification_level
            )

        # OLD: Preserve existing STL functionality.

        with TemporaryDirectory() as directory:

            output = Path(directory) / "preview.stl"

            exported = exporter.export_verified(
                report,
                output
            )

            if (
                exported.get("success") is not True
                or exported.get("status") != "exported"
            ):
                raise PreviewRejected(
                    "The STL mesh did not pass CAD export verification."
                )

            with output.open("rb") as file:
                data = file.read(MAX_STL + 1)

            if not data or len(data) > MAX_STL:
                raise PreviewRejected(
                    "The verified STL is empty or exceeds the 16 MiB preview limit."
                )

            return data

    except PreviewRejected:
        raise

    except (TypeError, ValueError, RuntimeError) as error:

        raise PreviewRejected(
            "The CAD plan could not be converted into a verified preview."
        ) from error

    except OSError as error:

        raise PreviewUnavailable(
            "The CAD backend could not read or write its temporary STL."
        ) from error
