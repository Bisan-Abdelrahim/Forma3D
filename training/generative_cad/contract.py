"""Model-facing chat contract and bridge to the Phase 2 runtime."""

import json
import uuid

from backend.generative_cad.design import normalize_design
from backend.generative_cad.runner import ScadError


SYSTEM = """You write engineering CAD designs for Forma3D. Return exactly one JSON object with name, source, parameters, and components. No markdown or prose.
Use OpenSCAD in Z-up millimeters. Source is a complete shared OpenSCAD program or an empty string. Each component has a stable ASCII id, name, and either self-contained source or a zero-argument top-level module from the shared program. Components may have transform with translation and rotation XYZ arrays in mm and degrees (X then Y then Z). Model each component as one connected closed solid. Keep components separate.
Expose editable parameters as objects with id, name, type, value and optional unit, min, max. Types are number, boolean, string and number[] (flat numeric list). Reference exposed values as read-only $forma_<id> and compute dependent dimensions in OpenSCAD. No external file access, include, use, import, or surface. Honor requested component IDs. Keep existing component and parameter IDs on modifications or repairs unless the request changes membership. Use sensible defaults for unspecified dimensions."""
MODEL_KEYS = {"name", "source", "parameters", "components"}


def json_text(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def strict_json(text):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Duplicate JSON key: {key}")
            result[key] = value
        return result

    def reject_constant(value):
        raise ValueError(f"Nonfinite JSON constant: {value}")

    return json.loads(text, object_pairs_hook=unique, parse_constant=reject_constant)


def runtime_manifest(design, identity, revision=1):
    if not isinstance(design, dict) or design.keys() != MODEL_KEYS:
        raise ScadError("invalid_manifest", "Expected exactly name, source, parameters, and components.")
    return {
        **design, "schemaVersion": 1, "language": "openscad", "version": revision,
        "id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"forma3d:phase3a:{identity}")),
    }


def normalize(design, identity, revision=1):
    return normalize_design(runtime_manifest(design, identity, revision), {})


def chat(task, instruction, *, previous=None, feedback=None, target=None, component_ids=None):
    user = {"task": task, "instruction": instruction}
    if previous is not None:
        user["design"] = previous
    if feedback is not None:
        user["execution_feedback"] = feedback
    if component_ids is not None:
        user["component_ids"] = component_ids
    messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": json_text(user)}]
    if target is not None:
        messages.append({"role": "assistant", "content": json_text(target)})
    return messages
