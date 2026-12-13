"""Deterministic CAD plan repair from unambiguously extracted user requirements.

Used ONLY during self-correction (Attempt 2+) when an earlier model plan failed
validation, execution, or independent B-Rep verification AND user requirements
were unambiguously extracted (status == "extracted").

Every repaired plan uses only the existing 20-operation vocabulary, relies on
existing geometry solvers (ThroughCutSolver / PlacementSolver via CADToolRegistry),
and is revalidated with validate_plan() before being returned.
"""

from copy import deepcopy

from ..tools.cad_tool_registry import CADToolRegistry
from ..validation.plan_repair import validate_plan


def _clean_number(value):
    val = float(value)
    return int(val) if val.is_integer() else val


class DeterministicPlanRepairer:
    """Translates unambiguously extracted requirements into a valid 20-op CAD plan."""

    def __init__(self, registry=None):
        self.registry = registry or CADToolRegistry()

    def _apply_cylindrical_cut(self, plan, cutter_id, diameter, x, y):
        response = self.registry.call(
            "cylindrical_cut",
            {
                "plan": plan,
                "cutter_id": cutter_id,
                "diameter": _clean_number(diameter),
                "x": _clean_number(x),
                "y": _clean_number(y),
            },
        )
        if not response["success"]:
            raise ValueError(f"cylindrical_cut failed: {response['error']}")
        return response["result"]["updated_plan"]

    def _apply_rectangular_cut(self, plan, cutter_id, length, width, x, y):
        response = self.registry.call(
            "rectangular_cut",
            {
                "plan": plan,
                "cutter_id": cutter_id,
                "length": _clean_number(length),
                "width": _clean_number(width),
                "x": _clean_number(x),
                "y": _clean_number(y),
            },
        )
        if not response["success"]:
            raise ValueError(f"rectangular_cut failed: {response['error']}")
        return response["result"]["updated_plan"]

    def _apply_boss(self, plan, boss_id, boss_create_op, x, y, overlap):
        body_id = plan["result"]
        boss_plan = {
            "operations": [boss_create_op],
            "result": boss_id,
        }
        updated = deepcopy(plan)
        if x == 0 and y == 0 and overlap == 0:
            updated["operations"].extend([
                boss_create_op,
                {"place_on_top": {"target": boss_id, "reference": body_id}},
                {"union": {"target": body_id, "tool": boss_id}},
            ])
            return updated

        response = self.registry.call(
            "place_on_top",
            {
                "reference_plan": plan,
                "target_plan": boss_plan,
                "x": _clean_number(x),
                "y": _clean_number(y),
                "overlap": _clean_number(overlap),
            },
        )
        if not response["success"]:
            raise ValueError(f"place_on_top solver failed: {response['error']}")

        offset = [_clean_number(v) for v in response["result"]["offset"]]
        updated["operations"].extend([
            boss_create_op,
            {"move": {"target": boss_id, "offset": offset}},
            {"union": {"target": body_id, "tool": boss_id}},
        ])
        return updated

    def _build_from_general_spec(self, spec):
        if spec["kind"] == "explicit_boolean":
            ops = []
            for obj_id, obj in spec["objects"].items():
                if obj["kind"] == "box":
                    ops.append({
                        "create_box": {
                            "id": obj_id,
                            "length": _clean_number(obj["length"]),
                            "width": _clean_number(obj["width"]),
                            "height": _clean_number(obj["height"]),
                        }
                    })
                elif obj["kind"] == "cylinder":
                    ops.append({
                        "create_cylinder": {
                            "id": obj_id,
                            "radius": _clean_number(obj["radius"]),
                            "height": _clean_number(obj["height"]),
                        }
                    })
            for mv in spec["moves"]:
                ops.append({
                    "move": {
                        "target": mv["target"],
                        "offset": [_clean_number(v) for v in mv["offset"]],
                    }
                })
            for b in spec["booleans"]:
                ops.append({
                    b["op"]: {
                        "target": b["target"],
                        "tool": b["tool"],
                    }
                })
            return {"operations": ops, "result": spec["result"]}

        base = spec["base"]
        kind = base["kind"]
        body_id = "body"

        if kind == "box":
            base_op = {
                "create_box": {
                    "id": body_id,
                    "length": _clean_number(base["length"]),
                    "width": _clean_number(base["width"]),
                    "height": _clean_number(base["height"]),
                }
            }
        elif kind == "cylinder":
            base_op = {
                "create_cylinder": {
                    "id": body_id,
                    "radius": _clean_number(base["radius"]),
                    "height": _clean_number(base["height"]),
                }
            }
        elif kind == "sphere":
            base_op = {
                "create_sphere": {
                    "id": body_id,
                    "radius": _clean_number(base["radius"]),
                }
            }
        elif kind == "cone":
            base_op = {
                "create_cone": {
                    "id": body_id,
                    "bottom_radius": _clean_number(base["bottom_radius"]),
                    "top_radius": _clean_number(base["top_radius"]),
                    "height": _clean_number(base["height"]),
                }
            }
        else:
            return None

        plan = {"operations": [base_op], "result": body_id}
        counter = 0

        for feat in spec["features"]:
            ftype = feat["type"]
            counter += 1

            if ftype == "hollow_box":
                plan["operations"].append({
                    "hollow_box": {
                        "target": body_id,
                        "wall_thickness": _clean_number(feat["wall_thickness"]),
                        "bottom_thickness": _clean_number(feat["bottom_thickness"]),
                    }
                })

            elif ftype == "chamfer":
                plan["operations"].append({
                    "chamfer": {
                        "target": body_id,
                        "distance": _clean_number(feat["distance"]),
                        "edges": feat["edges"],
                    }
                })

            elif ftype == "fillet":
                plan["operations"].append({
                    "fillet": {
                        "target": body_id,
                        "radius": _clean_number(feat["radius"]),
                        "edges": feat["edges"],
                    }
                })

            elif ftype in ("cylindrical_through_hole", "floor_drain"):
                plan = self._apply_cylindrical_cut(
                    plan,
                    cutter_id=f"hole_{counter}",
                    diameter=feat["diameter"],
                    x=feat["x"],
                    y=feat["y"],
                )

            elif ftype == "rectangular_through_slot":
                plan = self._apply_rectangular_cut(
                    plan,
                    cutter_id=f"slot_{counter}",
                    length=feat["length"],
                    width=feat["width"],
                    x=feat["x"],
                    y=feat["y"],
                )

            elif ftype == "rectangular_hole_pattern":
                plan["operations"].append({
                    "rectangular_hole_pattern": {
                        "target": body_id,
                        "diameter": _clean_number(feat["diameter"]),
                        "count_x": int(feat["count_x"]),
                        "count_y": int(feat["count_y"]),
                        "edge_offset_x": _clean_number(feat["edge_offset_x"]),
                        "edge_offset_y": _clean_number(feat["edge_offset_y"]),
                    }
                })

            elif ftype == "boss_cylinder":
                boss_id = f"boss_{counter}"
                boss_op = {
                    "create_cylinder": {
                        "id": boss_id,
                        "radius": _clean_number(feat["radius"]),
                        "height": _clean_number(feat["height"]),
                    }
                }
                plan = self._apply_boss(
                    plan,
                    boss_id=boss_id,
                    boss_create_op=boss_op,
                    x=feat["x"],
                    y=feat["y"],
                    overlap=feat["overlap"],
                )

            elif ftype == "boss_box":
                boss_id = f"upper_{counter}"
                boss_op = {
                    "create_box": {
                        "id": boss_id,
                        "length": _clean_number(feat["length"]),
                        "width": _clean_number(feat["width"]),
                        "height": _clean_number(feat["height"]),
                    }
                }
                plan = self._apply_boss(
                    plan,
                    boss_id=boss_id,
                    boss_create_op=boss_op,
                    x=feat["x"],
                    y=feat["y"],
                    overlap=feat["overlap"],
                )

            else:
                return None

        return plan

    def repair_from_requirements(self, extracted):
        """Build and validate a deterministic CAD plan from extracted requirements, or return None."""
        if not isinstance(extracted, dict) or extracted.get("status") != "extracted":
            return None

        design_type = extracted.get("design_type")
        plan = None

        if design_type == "general_spec":
            plan = self._build_from_general_spec(extracted["spec"])

        elif design_type == "plate_with_boss":
            p = extracted["plate"]
            b = extracted["boss"]
            base_plan = {
                "operations": [{
                    "create_box": {
                        "id": "body",
                        "length": _clean_number(p["length"]),
                        "width": _clean_number(p["width"]),
                        "height": _clean_number(p["height"]),
                    }
                }],
                "result": "body",
            }
            boss_op = {
                "create_cylinder": {
                    "id": "boss",
                    "radius": _clean_number(b["radius"]),
                    "height": _clean_number(b["height"]),
                }
            }
            plan = self._apply_boss(
                base_plan,
                boss_id="boss",
                boss_create_op=boss_op,
                x=b["x"],
                y=b["y"],
                overlap=b["overlap"],
            )

        elif design_type == "container_with_drain":
            c = extracted["container"]
            base_plan = {
                "operations": [
                    {
                        "create_box": {
                            "id": "body",
                            "length": _clean_number(c["length"]),
                            "width": _clean_number(c["width"]),
                            "height": _clean_number(c["height"]),
                        }
                    },
                    {
                        "hollow_box": {
                            "target": "body",
                            "wall_thickness": _clean_number(c["wall_thickness"]),
                            "bottom_thickness": _clean_number(c["floor_thickness"]),
                        }
                    },
                ],
                "result": "body",
            }
            plan = self._apply_cylindrical_cut(
                base_plan,
                cutter_id="drain_cutter",
                diameter=c["drain_diameter"],
                x=c["drain_x"],
                y=c["drain_y"],
            )

        elif design_type == "chamfered_plate_with_cuts":
            p = extracted["plate"]
            c = extracted["chamfer"]
            s = extracted["slot"]
            h = extracted["hole"]
            base_plan = {
                "operations": [
                    {
                        "create_box": {
                            "id": "body",
                            "length": _clean_number(p["length"]),
                            "width": _clean_number(p["width"]),
                            "height": _clean_number(p["height"]),
                        }
                    },
                    {
                        "chamfer": {
                            "target": "body",
                            "distance": _clean_number(c["distance"]),
                            "edges": c["edges"],
                        }
                    },
                ],
                "result": "body",
            }
            plan = self._apply_rectangular_cut(
                base_plan,
                cutter_id="slot_cutter",
                length=s["length"],
                width=s["width"],
                x=s["x"],
                y=s["y"],
            )
            plan = self._apply_cylindrical_cut(
                plan,
                cutter_id="hole_cutter",
                diameter=h["diameter"],
                x=h["x"],
                y=h["y"],
            )

        elif design_type is None and extracted.get("requirements"):
            # Legacy RequirementExtractor (box + optional cylindrical_through_hole)
            dims = {
                row["path"]: row["expected"]
                for row in extracted["requirements"]
                if row.get("source") == "geometry"
            }
            if all(k in dims for k in ("dimensions.x", "dimensions.y", "dimensions.z")):
                plan = {
                    "operations": [{
                        "create_box": {
                            "id": "body",
                            "length": _clean_number(dims["dimensions.x"]),
                            "width": _clean_number(dims["dimensions.y"]),
                            "height": _clean_number(dims["dimensions.z"]),
                        }
                    }],
                    "result": "body",
                }
                for idx, feat in enumerate(extracted.get("features") or [], start=1):
                    if feat.get("type") == "cylindrical_through_hole":
                        x = feat["center"]["x"]
                        y = feat["center"]["y"]
                        if x == 0 and y == 0:
                            plan["operations"].append({
                                "through_hole": {
                                    "target": "body",
                                    "diameter": _clean_number(feat["diameter"]),
                                    "location": "center",
                                }
                            })
                        else:
                            plan = self._apply_cylindrical_cut(
                                plan,
                                cutter_id=f"hole_{idx}",
                                diameter=feat["diameter"],
                                x=x,
                                y=y,
                            )

        if plan is None:
            return None

        # Always revalidate the repaired plan against the strict CAD plan schema.
        validate_plan(plan)
        return plan
