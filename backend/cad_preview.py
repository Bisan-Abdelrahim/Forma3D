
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

from .cad_runtime.geometry.operation_registry import (
    build_plan_schema,
    build_tool_plan_schema,
)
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


class _SchemaUnsupportedError(Exception):
    """Internal signal that the model server rejected response_format json_schema."""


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

        self.use_json_schema = os.environ.get(
            "FORMA3D_JSON_SCHEMA", "1"
        ).strip().lower() not in {"0", "false", "off", "no"}

        self.failure = None

    def _build_payload(
        self,
        system_prompt,
        message,
        response_schema=None,
        schema_name="cad_plan",
        max_tokens=1024,
    ):
        messages = [
            {
                "role": "system",
                "content": system_prompt,
            },
            {
                "role": "user",
                "content": message,
            },
        ]

        messages_bytes = len(
            json.dumps(messages, ensure_ascii=False).encode("utf-8")
        )
        if messages_bytes > 32 * 1024:
            raise PreviewRejected(
                "CAD correction feedback exceeds the preview request limit."
            )

        body = {
            "model": self.model,
            "messages": messages,
            "temperature": 0,
            "max_tokens": max_tokens,
            "stream": False,
        }

        if self.use_json_schema and response_schema is not None:
            body["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": schema_name,
                    "strict": True,
                    "schema": response_schema,
                },
            }

        return json.dumps(
            body,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")

    def complete(
        self,
        system_prompt,
        message,
        response_schema=None,
        schema_name="cad_plan",
        max_tokens=1024,
    ):

        if self.failure is not None:
            raise self.failure

        using_schema = (
            self.use_json_schema and response_schema is not None
        )
        payload = self._build_payload(
            system_prompt,
            message,
            response_schema=response_schema if using_schema else None,
            schema_name=schema_name,
            max_tokens=max_tokens,
        )

        try:
            return self._request(
                payload,
                allow_schema_fallback=using_schema,
            )

        except _SchemaUnsupportedError:
            logging.warning(
                "Stage 3 endpoint rejected json_schema response_format; "
                "falling back to unconstrained completion."
            )
            self.use_json_schema = False
            fallback_payload = self._build_payload(
                system_prompt,
                message,
                response_schema=None,
                schema_name=schema_name,
                max_tokens=max_tokens,
            )
            try:
                return self._request(
                    fallback_payload,
                    allow_schema_fallback=False,
                )
            except PreviewUnavailable as error:
                self.failure = error
                raise

        except PreviewUnavailable as error:
            self.failure = error
            raise

    def _request(self, payload, allow_schema_fallback=False):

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
                    timeout=120
                )
            ) as connection:

                connection.request(
                    "POST",
                    target,
                    body=payload,
                    headers=headers
                )

                with connection.getresponse() as response:

                    if (
                        allow_schema_fallback
                        and response.status in (400, 422)
                    ):
                        response.read(4096)
                        raise _SchemaUnsupportedError(
                            f"HTTP {response.status}"
                        )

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
    top_errors = report.get("errors") or []
    parts = [str(err) for err in top_errors if err]
    attempts = report.get("attempts") or []
    if attempts:
        last = attempts[-1]
        errors = last.get("errors") or []
        for err in errors:
            if isinstance(err, dict):
                msg = err.get("message") or err.get("type")
                if msg and str(msg) not in parts:
                    parts.append(str(msg))
            elif err and str(err) not in parts:
                parts.append(str(err))
        verification = last.get("verification") or {}
        for err in verification.get("errors") or []:
            if err and str(err) not in parts:
                parts.append(str(err))
    if not parts:
        return None
    summary = "; ".join(parts[:3])
    return summary[:240]


def _diagnose_feedback(feedback):
    """Produce targeted, actionable CAD engineering guidance for the failed attempt."""
    hints = []
    prev_plan = feedback.get("previous_plan") or {}
    prev_ops = prev_plan.get("operations") if isinstance(prev_plan, dict) else []
    if not isinstance(prev_ops, list):
        prev_ops = []

    op_names = [
        next(iter(op.keys()))
        for op in prev_ops
        if isinstance(op, dict) and len(op) == 1
    ]

    error_texts = []
    for err in feedback.get("errors") or []:
        if isinstance(err, dict):
            error_texts.append(str(err.get("message") or err))
        else:
            error_texts.append(str(err))

    verification = feedback.get("verification") or {}
    for err in verification.get("errors") or []:
        error_texts.append(str(err))

    joined = " | ".join(error_texts).lower()

    if feedback.get("duplicate_plan_detected") or "duplicate failed plan" in joined:
        hints.append(
            "CRITICAL: You repeated an identical failing plan. "
            "Do NOT output the same operations again; change the operation types, coordinates, or parameters."
        )

    if "malformed json" in joined or "extra data" in joined or "expecting" in joined:
        hints.append(
            "Return exactly ONE valid JSON object {\"operations\":[...],\"result\":\"...\"} "
            "with no extra closing braces, markdown fences, or trailing text."
        )

    if "count_x" in joined or "count_y" in joined or "below its minimum" in joined:
        hints.append(
            "rectangular_hole_pattern requires count_x >= 2 and count_y >= 2. "
            "Never use it for 1 hole. For an off-center hole of diameter D at (X, Y) in a plate of height H, "
            "use create_cylinder(radius=D/2, height=H+2) -> move([X, Y, 0]) -> subtract."
        )

    if "through_hole" in op_names and (
        "remaining material" in joined
        or "geometry_match" in joined
        or "feature not clear" in joined
        or "verified user requirements" in joined
    ):
        hints.append(
            "through_hole ONLY drills at the center (0, 0). "
            "To drill an off-center hole at (X, Y), replace through_hole with "
            "create_cylinder(radius=D/2, height=H+2) -> move([X, Y, 0]) -> subtract."
        )

    if "unknown reference" in joined:
        hints.append(
            "Every tool/target ID must be created first (create_box / create_cylinder) "
            "before referencing it in move, subtract, or union."
        )

    if "absolute position is not allowed" in joined:
        hints.append(
            "Do not use a 'position' parameter. Create primitives at the origin and translate them with move."
        )

    if "intersect" in op_names:
        hints.append(
            "Never use intersect to cut holes, slots, or drains; use subtract with a cutter moved to [X, Y, center_z]."
        )

    if "place_on_top" in op_names and (
        "geometry_match" in joined
        or "correct_dimensions" in joined
        or "verified user requirements" in joined
    ):
        hints.append(
            "place_on_top centers at (0, 0) with zero overlap. "
            "For an off-center or overlapping boss on a centered plate, compute "
            "dz = (plate_height + boss_height) / 2 - overlap and use move([X, Y, dz]) then union."
        )

    if "single_solid" in joined or "multiple solids" in joined:
        hints.append(
            "The model has disconnected solids. Position parts so they touch/overlap and merge them with union."
        )

    if "chamfer" in joined or "fillet" in joined or (
        ("chamfer" in op_names or "fillet" in op_names) and "geometry_match" in joined
    ):
        hints.append(
            "Verify chamfer/fillet distance and edges selector ('top', 'bottom', 'vertical', or 'all'). "
            "Apply outer chamfer/fillet BEFORE cutting interior slots or holes."
        )

    if "does not intersect" in joined or "did not remove material" in joined:
        hints.append(
            "The cutting tool missed the target solid. Ensure cutter height = target_height + 2 "
            "and move offset matches [X, Y, target_center_z]."
        )

    return hints


def _correction_message(instruction, feedback):

    if feedback is None:
        return instruction

    details = {
        "previous_plan": feedback.get("previous_plan"),
        "errors": feedback.get("errors"),
    }

    execution = feedback.get("execution") or {}

    if execution:
        details["failed_stage"] = execution.get("failed_stage")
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
        if failed_ops:
            details["failed_operations"] = failed_ops

    verification = feedback.get("verification") or {}

    if verification:
        compact_ver = {
            "requirements": verification.get("requirements"),
            "errors": verification.get("errors"),
        }
        failed_features = [
            f for f in (verification.get("features") or [])
            if isinstance(f, dict) and f.get("passed") is False
        ]
        if failed_features:
            compact_ver["failed_features"] = failed_features[:6]
        mat = verification.get("material_comparison")
        if isinstance(mat, dict):
            compact_ver["material_comparison"] = {
                k: round(float(mat[k]), 3)
                for k in ("strict_iou", "actual_volume", "expected_volume", "missing_material", "extra_material")
                if k in mat and isinstance(mat[k], (int, float))
            }
        details["verification"] = compact_ver

    serialized = json.dumps(details, ensure_ascii=False)
    if len(serialized) > 2200:
        details.pop("failed_operations", None)
        serialized = json.dumps(details, ensure_ascii=False, separators=(",", ":"))
    if len(serialized) > 2200:
        serialized = serialized[:2200] + "...}"

    hints = _diagnose_feedback(feedback)
    hint_block = ("\nActionable fixes:\n- " + "\n- ".join(hints)) if hints else ""

    guidance = (
        "\nReturn one complete corrected JSON CAD plan. "
        "Preserve all requested dimensions and coordinates. "
        "Do not repeat the failing plan."
    )

    return (
        instruction
        + "\nYour previous CAD plan failed validation. Engineering feedback:\n"
        + serialized
        + hint_block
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

    plan_schema = build_plan_schema(allow_position=False)
    tool_schema = build_tool_plan_schema()

    def generate_plan(prompt, feedback):

        content = client.complete(
            original_prompt,
            _correction_message(prompt, feedback),
            response_schema=plan_schema,
            schema_name="cad_plan",
            max_tokens=1024,
        )

        cleaned = _extract_json_text(content)
        try:
            plan = agent_type.parse_json(cleaned)
        except ValueError as error:
            snippet = cleaned[:240].replace("\n", " ")
            raise ValueError(
                f"Malformed JSON ({error}); snippet={snippet!r}"
            ) from error
        repaired, repairs = repair_plan(plan)
        if repairs:
            logging.info("Applied structural plan repairs: %s", repairs)
            plan = repaired

        _check_plan_cost(plan)

        return plan

    def generate_tools(message):

        content = client.complete(
            tool_prompt,
            message,
            response_schema=tool_schema,
            schema_name="cad_tool_plan",
            max_tokens=512,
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

        if report.get("status") == "invalid_requirements":
            raise PreviewRejected(
                detail or "The requested CAD dimensions or coordinates are geometrically invalid."
            )

        if report.get("status") == "rejected_unsupported":
            raise PreviewRejected(
                detail or "The requested CAD geometry is not supported."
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
