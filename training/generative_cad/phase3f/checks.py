"""Orthogonal section witnesses for the isolated V2 dataset builder."""

import numpy as np

from ..phase3c.build import render_checks
from ..verification import _vertices


def crossings(component, axis, station):
    """Find surface intersections of an axis-aligned line at a fixed transverse station."""
    longitudinal = "xyz".index(axis)
    across = [i for i in range(3) if i != longitudinal]
    triangles = _vertices(component)[component["mesh"]["triangles"]]
    a, b, c = np.moveaxis(triangles, 1, 0)
    u, v = b - a, c - a
    i, j = across
    determinant = u[:, i] * v[:, j] - u[:, j] * v[:, i]
    usable = np.abs(determinant) > 1e-9
    a, u, v, determinant = (array[usable] for array in (a, u, v, determinant))
    delta_i, delta_j = station[0] - a[:, i], station[1] - a[:, j]
    s = (delta_i * v[:, j] - delta_j * v[:, i]) / determinant
    t = (u[:, i] * delta_j - u[:, j] * delta_i) / determinant
    hits = (s >= -1e-8) & (t >= -1e-8) & (s+t <= 1+1e-8)
    along = a[:, longitudinal] + s * u[:, longitudinal] + t * v[:, longitudinal]
    unique = []
    for distance in sorted(along[hits]):
        if not unique or distance - unique[-1] > 1e-5:
            unique.append(float(distance))
    return unique


def section(part, station, expected, axis="z"):
    return {"kind": "section", "id": part, "axis": axis, "transverse_mm": list(station),
            "mm": list(expected), "tol": 0.05}


def validate(cache, family, design, rules, previous=None):
    parts, results = render_checks(cache, family, design, [rule for rule in rules if rule["kind"] != "section"], previous)
    for rule in rules:
        if rule["kind"] == "section":
            part = parts.get(rule["id"])
            actual = crossings(part, rule["axis"], rule["transverse_mm"]) if part else None
            expected = rule["mm"]
            passed = actual is not None and len(actual) == len(expected) and bool(
                np.allclose(actual, expected, atol=rule["tol"], rtol=0))
            results.append({"kind": "section", "id": rule["id"], "axis": rule["axis"],
                            "transverse_mm": rule["transverse_mm"], "passed": passed,
                            "actual": None if actual is None else [round(item, 7) for item in actual],
                            "expected": expected})
    return parts, results
