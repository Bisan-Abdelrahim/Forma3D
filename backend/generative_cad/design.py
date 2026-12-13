"""Validate versioned SCAD manifests and render explicit components."""

import json
import math
import re
import time

from .mesh import MAX_TRIANGLES
from .runner import (
    EXECUTION_SECONDS, MAX_LOG_BYTES, MAX_MESH_BYTES, MAX_SOURCE_BYTES, MAX_STL_BYTES,
    ScadError, _SOURCE_TOKENS, discover_executable, enforce_response_limit,
    render_component, validate_source,
)


MAX_COMPONENTS = 12
MAX_PARAMETERS = 32
NUMBER_LIMIT = 1_000_000
IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,47}\Z")
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z", re.IGNORECASE)
_UNSET = object()


def _record(value, required, optional, description):
    if not isinstance(value, dict) or not required <= value.keys() <= required | optional:
        raise ScadError("invalid_manifest", f"Invalid fields in {description}.")


def _identifier(value):
    return isinstance(value, str) and IDENTIFIER.fullmatch(value) is not None


def _text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        return False
    return all(ord(char) >= 32 and not 0xD800 <= ord(char) <= 0xDFFF for char in value)


def _component_name(value):
    return _text(value, 120) and len(value.encode("utf-16-le")) <= 300


def _number(value):
    return type(value) in (int, float) and -NUMBER_LIMIT <= value <= NUMBER_LIMIT and math.isfinite(value)


def _parameter(parameter, value):
    kind = parameter["type"]
    minimum, maximum = parameter.get("min", -NUMBER_LIMIT), parameter.get("max", NUMBER_LIMIT)
    values = value if kind == "number[]" and isinstance(value, list) else [value]
    if kind in ("number", "number[]"):
        valid = (
            _number(minimum) and _number(maximum) and minimum <= maximum
            and (kind != "number[]" or isinstance(value, list) and 1 <= len(value) <= 32)
            and all(_number(item) and minimum <= item <= maximum for item in values)
        )
    elif kind == "boolean":
        valid = type(value) is bool
    elif kind == "string":
        valid = value == "" or _text(value, 256)
    else:
        valid = False
    if not valid or kind not in ("number", "number[]") and ("min" in parameter or "max" in parameter):
        raise ScadError("invalid_parameter", f"Invalid {kind} value or range for parameter {parameter['id']}.")


def _without_comments_or_strings(source):
    return _SOURCE_TOKENS.sub(
        lambda match: " " if match.group().startswith(("//", "/*", '"')) else match.group(),
        source,
    )


def _validate_program(source):
    data = validate_source(source)
    tokens = _without_comments_or_strings(source)
    if re.search(r"(?<![\w$])\$forma_[A-Za-z_][A-Za-z0-9_]*\s*=(?!=)", tokens):
        raise ScadError("invalid_parameter", "The reserved $forma_ parameters are read-only in source.")
    return data


def _declared_modules(source):
    modules = set()
    depth = 0
    for token in re.finditer(r"(?<![\w$])module\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(|[{}]",
                             _without_comments_or_strings(source)):
        if token.group() == "{":
            depth += 1
        elif token.group() == "}":
            depth -= 1
        elif depth == 0:
            modules.add(token[1])
    return modules


def normalize_design(design, overrides):
    _record(design, {"schemaVersion", "id", "name", "language", "version", "source", "parameters", "components"}, set(), "design")
    if (
        type(design["schemaVersion"]) is not int or design["schemaVersion"] != 1
        or design["language"] != "openscad"
        or not isinstance(design["id"], str) or not UUID.fullmatch(design["id"])
        or not _text(design["name"], 120)
        or type(design["version"]) is not int or not 1 <= design["version"] < 2**53
        or not isinstance(design["source"], str)
    ):
        raise ScadError("invalid_manifest", "Invalid design identity, language, source, or version.")

    if not isinstance(overrides, dict):
        raise ScadError("invalid_parameter", "Parameter overrides must be an object.")
    if not isinstance(design["parameters"], list) or len(design["parameters"]) > MAX_PARAMETERS:
        raise ScadError("invalid_manifest", f"Declare at most {MAX_PARAMETERS} parameters.")
    parameters = {}
    for parameter in design["parameters"]:
        _record(parameter, {"id", "name", "type", "value"}, {"unit", "min", "max"}, "parameter")
        key = parameter["id"]
        if not _identifier(key) or key in parameters or not _text(parameter["name"], 80):
            raise ScadError("invalid_manifest", "Parameter identifiers must be unique and have display names.")
        if not isinstance(parameter["type"], str) or ("unit" in parameter and not _text(parameter["unit"], 20)):
            raise ScadError("invalid_manifest", f"Invalid metadata for parameter {key}.")
        _parameter(parameter, parameter["value"])
        value = overrides.get(key, parameter["value"])
        _parameter(parameter, value)
        parameters[key] = {**parameter, "value": value}
    if overrides.keys() - parameters.keys():
        raise ScadError("invalid_parameter", "Overrides contain an undeclared parameter.")

    source = _validate_program(design["source"]) if design["source"] else b""
    modules = _declared_modules(design["source"])
    source_bytes = len(source)
    if not isinstance(design["components"], list) or not 1 <= len(design["components"]) <= MAX_COMPONENTS:
        raise ScadError("invalid_manifest", f"Declare between 1 and {MAX_COMPONENTS} components.")
    components = {}
    for component in design["components"]:
        _record(component, {"id", "name"}, {"source", "module", "transform"}, "component")
        key = component["id"]
        if not _identifier(key) or key in components or not _component_name(component["name"]):
            raise ScadError("invalid_manifest", "Component identifiers must be unique and have display names.")
        if ("source" in component) == ("module" in component):
            raise ScadError("invalid_manifest", f"Component {key} must declare either source or a module.")
        if "source" in component:
            source_bytes += len(_validate_program(component["source"]))
        elif not _identifier(component["module"]) or component["module"] not in modules:
            raise ScadError("invalid_manifest", f"Component {key} must name a top-level module in the shared source.")
        transform = component.get("transform", {})
        _record(transform, set(), {"translation", "rotation"}, f"transform for {key}")
        transform = {axis: transform.get(axis, [0, 0, 0]) for axis in ("translation", "rotation")}
        if any(not isinstance(vector, list) or len(vector) != 3 or not all(map(_number, vector))
               for vector in transform.values()):
            raise ScadError("invalid_manifest", f"Component {key} needs finite XYZ translation and rotation.")
        components[key] = {**component, "transform": transform}
    if source_bytes > MAX_SOURCE_BYTES:
        raise ScadError("source_limit", "The combined OpenSCAD sources exceed 64 KiB.")
    return {**design, "parameters": list(parameters.values()), "components": list(components.values())}


def run_design(design, overrides=_UNSET, *, timeout=EXECUTION_SECONDS):
    design = normalize_design(design, {} if overrides is _UNSET else overrides)
    executable = discover_executable()
    started = time.monotonic()
    prelude = "".join(f"$forma_{p['id']} = {json.dumps(p['value'], ensure_ascii=False)};\n"
                      for p in design["parameters"]).encode("utf-8")
    shared_source = design["source"].encode("utf-8")
    results = []
    stl_bytes = log_bytes = triangles = 0
    response_bytes = enforce_response_limit({"design": design}, None)
    for component in design["components"]:
        key = component["id"]
        elapsed = time.monotonic() - started
        if elapsed >= timeout:
            raise ScadError("timeout", "OpenSCAD exceeded the assembly execution limit.",
                            execution={"engine": "openscad", "component_id": key})
        library = None
        if "module" in component:
            # Both the path and call syntax are server-generated. OpenSCAD
            # use imports definitions while suppressing top-level geometry.
            library = shared_source
            source = prelude + f"use <components.scad>\n{component['module']}();\n".encode("ascii")
        else:
            source = prelude + component["source"].encode("utf-8")
        try:
            mesh, execution = render_component(
                source, library=library, executable=executable, timeout=timeout - elapsed,
                stl_limit=MAX_STL_BYTES - stl_bytes, log_limit=MAX_LOG_BYTES - log_bytes,
            )
        except ScadError as error:
            raise ScadError(error.code, f"Component {key}: {error}",
                            execution={**(error.execution or {}), "engine": "openscad", "component_id": key}) from error
        if time.monotonic() - started >= timeout:
            raise ScadError("timeout", "OpenSCAD exceeded the assembly execution limit.",
                            execution={**execution, "component_id": key})
        stl_bytes += execution["stl_bytes"]
        log_bytes += execution["log_bytes"]
        triangles += len(mesh["triangles"])
        result = {"id": key, "name": component["name"], "transform": component["transform"],
                  "mesh": mesh, "execution": execution}
        response_bytes += enforce_response_limit(result, execution) + 1
        if triangles > MAX_TRIANGLES or response_bytes > MAX_MESH_BYTES:
            raise ScadError("output_limit", "The assembly exceeds its triangle or response budget.",
                            execution={**execution, "component_id": key})
        results.append(result)

    execution = {"engine": "openscad", "duration_ms": round((time.monotonic() - started) * 1000),
                 "component_count": len(results), "stl_bytes": stl_bytes, "log_bytes": log_bytes}
    response = {"design": design, "components": results, "execution": execution}
    enforce_response_limit(response, execution)
    return response
