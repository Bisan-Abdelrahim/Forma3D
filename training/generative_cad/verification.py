"""Independent checks on rendered dimensions, placement, passages and edits."""

import numpy as np

from backend.generative_cad.design import run_design
from .contract import json_text


def _vertices(component):
    points = np.asarray(component["mesh"]["vertices"])
    transform = component["transform"]
    x, y, z = np.radians(transform["rotation"])
    cx, cy, cz = np.cos([x, y, z])
    sx, sy, sz = np.sin([x, y, z])
    rx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]]
    ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]
    rz = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]
    return points @ (np.asarray(rz) @ ry @ rx).T + transform["translation"]


def _segment_hits(component, start, end):
    """Test a finite segment against face interiors and edges."""
    triangles = _vertices(component)[component["mesh"]["triangles"]]
    a, b, c = np.moveaxis(triangles, 1, 0)
    direction = np.subtract(end, start)
    e1, e2 = b - a, c - a
    p = np.cross(direction, e2)
    det = np.einsum("ij,ij->i", e1, p)
    valid = np.abs(det) > 1e-9
    a, e1, e2, p, det = (item[valid] for item in (a, e1, e2, p, det))
    relative = start - a
    u = np.einsum("ij,ij->i", relative, p) / det
    q = np.cross(relative, e1)
    v = q @ direction / det
    distance = np.einsum("ij,ij->i", e2, q) / det
    eps = 1e-7
    return bool(np.any((u >= -eps) & (v >= -eps) & (u + v <= 1 + eps)
                       & (distance >= -eps) & (distance <= 1 + eps)))


def _check(rule, components, previous):
    kind = rule["kind"]
    if kind == "components":
        return sorted(components), sorted(rule["ids"]), None
    component = components[rule["id"]]
    mesh = component["mesh"]
    if kind == "dimensions":
        return list(mesh["geometry"]["dimensions_mm"].values()), rule["mm"], rule.get("tol", 0.05)
    if kind == "volume":
        value = mesh["geometry"]["volume_mm3"]
        return rule["min"] <= value <= rule["max"], True, None
    if kind == "bounds":
        vertices = _vertices(component)
        return [vertices.min(axis=0).tolist(), vertices.max(axis=0).tolist()], rule["mm"], rule.get("tol", 0.05)
    if kind == "gap":
        axis = "xyz".index(rule["axis"])
        value = _vertices(components[rule["other"]])[:, axis].min() - _vertices(component)[:, axis].max()
        return float(value), rule["mm"], rule.get("tol", 0.05)
    if kind == "segment_hits":
        # A clear finite segment is a sampled witness, not a proof of full clearance.
        return _segment_hits(component, np.asarray(rule["start"]), rule["end"]), rule["expected"], None
    if kind == "unchanged":
        before = previous[rule["id"]]
        def faces(data):
            # Ignore export order and cyclic triangle-corner order.
            return sorted(tuple(sorted(face)) for face in data["triangles"])
        return (component["transform"] == before["transform"]
                and mesh["vertices"] == before["mesh"]["vertices"]
                and faces(mesh) == faces(before["mesh"])), True, None
    raise ValueError(f"Unknown requirement kind: {kind}")


def verify(preview, assertions, previous=None):
    components = {component["id"]: component for component in preview["components"]}
    checks = []
    for rule in assertions:
        try:
            actual, expected, tolerance = _check(rule, components, previous or {})
            passed = actual == expected if tolerance is None else bool(
                np.allclose(actual, expected, atol=tolerance, rtol=0))
            absolute_error = None if tolerance is None else float(
                np.max(np.abs(np.asarray(actual) - expected)))
            checks.append({"kind": rule["kind"], "id": rule.get("id"), "passed": bool(passed),
                           "actual": actual, "expected": expected, "max_abs_error_mm": absolute_error})
        except KeyError as error:
            checks.append({"kind": rule["kind"], "id": rule.get("id"), "passed": False,
                           "error": f"Missing expected component {error}"})
    return checks


class RenderCache:
    def __init__(self, capacity=8):
        self.capacity = capacity
        self.results = {}

    def render(self, manifest):
        key = json_text({k: v for k, v in manifest.items() if k not in {"id", "version"}})
        if key not in self.results:
            result = run_design(manifest)
            if len(self.results) >= self.capacity:
                del self.results[next(iter(self.results))]
            self.results[key] = result
        return self.results[key]
