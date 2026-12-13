
import json
import re
import math

from copy import deepcopy

from build123d import Box, Cylinder, Pos

from ..agent.advanced_cad_agent import ToolAssistedCADAgent
from ..agent.compound_verification import (
    RequirementExtractorV3,
    GeometryFeatureVerifierV3
)
from ..geometry.geometry_inspector import GeometryInspector
from ..validation.general_requirements import (
    GeneralRequirementExtractor,
    GeneralGeometryVerifier,
)
from ..validation.deterministic_repair import DeterministicPlanRepairer


N = r"([-+]?(?:\d+(?:\.\d+)?|\.\d+))"

# Explicit supported wording variants.
# Full matching prevents silently ignoring
# additional requirements.

VARIANTS = [

    (
        rf"Build a solid rectangular block centered "
        rf"at the origin, {N} mm along X, "
        rf"{N} mm along Y and {N} mm along Z\.",

        "Create a centered box measuring "
        "{} x {} x {} mm."
    ),

    (
        rf"Make a rectangular plate centered at "
        rf"the origin, with dimensions "
        rf"{N} x {N} x {N} mm\. "
        rf"Remove a circular opening of "
        rf"{N} mm diameter through its entire "
        rf"thickness at \({N}, {N}\) in the XY plane\.",

        "Create a centered plate measuring "
        "{} x {} x {} mm. "
        "Drill a vertical through-hole of "
        "diameter {} mm at X={}, Y={}."
    ),

    (
        rf"Create a centered rectangular tray with "
        rf"outside dimensions {N} x {N} x {N} mm\. "
        rf"Leave the top open, use side walls "
        rf"{N} mm thick and a base {N} mm thick\. "
        rf"Add a circular drain, diameter {N} mm, "
        rf"through the bottom at X={N}, Y={N}\.",

        "Make an open-top container measuring "
        "{} x {} x {} mm with {} mm walls "
        "and a {} mm floor. "
        "Cut a vertical drain of diameter {} mm "
        "at X={} and Y={} through the floor."
    ),

    (
        rf"Create a centered mounting plate of "
        rf"{N} x {N} x {N} mm\. "
        rf"Chamfer the four upper perimeter "
        rf"edges by {N} mm\. "
        rf"Make a rectangular opening "
        rf"{N} x {N} mm through the full thickness "
        rf"at X={N}, Y={N}, and a circular "
        rf"through-hole of diameter {N} mm "
        rf"at X={N}, Y={N}\.",

        "Make a {} x {} x {} mm plate. "
        "First bevel its four top perimeter "
        "edges by {} mm. "
        "Cut a rectangular through-slot measuring "
        "{} x {} mm at X={}, Y={}. "
        "Also drill a vertical hole of diameter "
        "{} mm at X={}, Y={}."
    )
]


def normalize_wording(prompt):

    clean = " ".join(prompt.split())

    for pattern, template in VARIANTS:

        match = re.fullmatch(
            pattern, clean, re.IGNORECASE
        )

        if match:

            return template.format(*match.groups())

    return clean


class RequirementExtractorV34(RequirementExtractorV3):

    def __init__(self):
        super().__init__()
        self.general_extractor = GeneralRequirementExtractor()

    def extract(self, prompt):

        normalized = normalize_wording(prompt)

        pattern = (
            rf"(?:Create|Make) a centered plate "
            rf"measuring {N} x {N} x {N} mm\. "
            rf"Add a cylindrical boss of radius "
            rf"{N} mm and height {N} mm on top "
            rf"of the plate at X={N}, Y={N}, "
            rf"with {N} mm overlap\. "
            rf"Join both objects into one solid\."
        )

        match = re.fullmatch(
            pattern,
            normalized,
            re.IGNORECASE
        )

        if not match:

            legacy = super().extract(normalized)
            if legacy.get("status") == "extracted":
                return legacy
            return self.general_extractor.extract(prompt)

        values = list(map(float, match.groups()))

        L, W, H, r, bh, x, y, overlap = values

        valid = (
            all(math.isfinite(v) for v in values)
            and min(L, W, H, r, bh) > 0
            and 0 < overlap < min(H, bh)
            and abs(x) + r < L / 2
            and abs(y) + r < W / 2
        )

        if not valid:

            return {
                "status": "invalid_requirements",
                "requirements": [],
                "features": [],
                "message": "Invalid plate or cylindrical boss dimensions/coordinates."
            }

        return {
            "status": "extracted",
            "design_type": "plate_with_boss",
            "units": "mm",
            "plate": {
                "length": L,
                "width": W,
                "height": H
            },
            "boss": {
                "radius": r,
                "height": bh,
                "x": x,
                "y": y,
                "overlap": overlap
            },
            "requirements": [],
            "features": [
                {"type": "cylindrical_boss"}
            ],
            "ready_for_existing_checker": False
        }


class GeometryFeatureVerifierV34(
    GeometryFeatureVerifierV3
):

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.general_verifier = GeneralGeometryVerifier()

    def verify(self, shape, extracted):

        if extracted.get("design_type") == "general_spec":
            return self.general_verifier.verify(shape, extracted)

        if extracted.get("design_type") != "plate_with_boss":

            return super().verify(shape, extracted)

        p = extracted["plate"]
        b = extracted["boss"]

        z = (
            p["height"] / 2
            + b["height"] / 2
            - b["overlap"]
        )

        # Reference constructed directly from
        # extracted user requirements.

        expected = Box(
            p["length"],
            p["width"],
            p["height"]
        ) + (
            Pos(b["x"], b["y"], z)
            * Cylinder(b["radius"], b["height"])
        )

        inspector = GeometryInspector()

        actual_info = inspector.inspect(shape)
        expected_info = inspector.inspect(expected)

        actual_volume = self.volume_of(shape)
        expected_volume = self.volume_of(expected)

        shared = self.volume_of(shape & expected)

        missing = max(0, expected_volume - shared)
        extra = max(0, actual_volume - shared)

        union = actual_volume + expected_volume - shared

        checks = {

            "valid_geometry": actual_info["is_valid"],

            "single_solid": (
                actual_info["solid_count"] == 1
            ),

            "correct_dimensions": all(
                abs(
                    actual_info["dimensions"][axis]
                    - expected_info["dimensions"][axis]
                ) <= 0.001
                for axis in ["x", "y", "z"]
            ),

            "correct_volume": (
                abs(actual_volume - expected_volume)
                <= 0.001
            ),

            "geometry_match": (
                missing <= 0.001
                and extra <= 0.001
            )
        }

        success = all(checks.values())

        return {
            "success": success,
            "status": "passed" if success else "failed",
            "requirements": checks,
            "features": extracted["features"],
            "geometry": actual_info,
            "material_comparison": {
                "strict_iou": shared / union if union > 0 else 0,
                "actual_volume": actual_volume,
                "expected_volume": expected_volume,
                "missing_material": missing,
                "extra_material": extra
            },
            "errors": [
                f"Geometry check failed: {name}"
                for name, passed in checks.items()
                if not passed
            ]
        }


class CADAgentV34(ToolAssistedCADAgent):

    def __init__(self, *args, enable_deterministic_repair=True, **kwargs):

        super().__init__(*args, **kwargs)

        self.extractor = RequirementExtractorV34()

        self.verifier = GeometryFeatureVerifierV34()

        self.enable_deterministic_repair = bool(enable_deterministic_repair)

        self.deterministic_repairer = DeterministicPlanRepairer(
            registry=self.controller.registry
        )

        self.placement_repair_history = []

    def repair_boss(self, requirements, feedback):

        plan = feedback.get("previous_plan")

        if not isinstance(plan, dict):

            return None

        operations = plan.get("operations", [])

        if not isinstance(operations, list):

            return None

        if len(operations) < 2:

            return None

        first, second = operations[:2]

        if not isinstance(first, dict):

            return None

        if not isinstance(second, dict):

            return None

        if set(first) != {"create_box"}:

            return None

        if set(second) != {"create_cylinder"}:

            return None

        box = first["create_box"]
        cylinder = second["create_cylinder"]

        if not isinstance(box, dict):

            return None

        if not isinstance(cylinder, dict):

            return None

        p = requirements["plate"]
        b = requirements["boss"]

        if set(box) != {
            "id", "length", "width", "height"
        }:

            return None

        if set(cylinder) != {
            "id", "radius", "height"
        }:

            return None

        if not all(
            type(box[key]) in (int, float)
            and box[key] == p[key]
            for key in ("length", "width", "height")
        ):

            return None

        if not all(
            type(cylinder[key]) in (int, float)
            and cylinder[key] == b[key]
            for key in ("radius", "height")
        ):

            return None

        body_id = box["id"]
        boss_id = cylinder["id"]

        if not all(
            isinstance(v, str) and v
            for v in (body_id, boss_id)
        ):

            return None

        if body_id == boss_id:

            return None

        base_plan = {
            "operations": [deepcopy(first)],
            "result": body_id
        }

        boss_plan = {
            "operations": [deepcopy(second)],
            "result": boss_id
        }

        # Deterministic tool dispatch.
        # Values come only from user requirements.

        tool_plan = {
            "steps": [
                {
                    "tool": "place_on_top",
                    "arguments": {
                        "x": b["x"],
                        "y": b["y"],
                        "overlap": b["overlap"]
                    }
                }
            ]
        }

        entry = {
            "type": "deterministic_placement_repair",
            "tool_plan": tool_plan,
            "success": False
        }

        self.placement_repair_history.append(entry)

        print("\nMODE: PLACEMENT SOLVER REPAIR")

        try:

            execution = self.controller.execute(
                tool_plan,
                base_plan,
                boss_plan
            )

            entry["success"] = True

            entry["tool_trace"] = execution["tool_trace"]

            return execution["final_plan"]

        except Exception as error:

            entry["error"] = str(error)

            return None

    def repair_container(self, requirements, feedback):

        plan = feedback.get("previous_plan")

        if not isinstance(plan, dict):
            return None

        operations = plan.get("operations", [])

        if not isinstance(operations, list) or len(operations) < 2:
            return None

        first, second = operations[:2]

        if (
            not isinstance(first, dict)
            or not isinstance(second, dict)
            or set(first) != {"create_box"}
            or set(second) != {"hollow_box"}
        ):
            return None

        box = first["create_box"]
        hollow = second["hollow_box"]

        if not isinstance(box, dict) or not isinstance(hollow, dict):
            return None

        if set(box) != {"id", "length", "width", "height"}:
            return None

        if set(hollow) != {"target", "wall_thickness", "bottom_thickness"}:
            return None

        c = requirements["container"]

        if not all(
            type(box[k]) in (int, float) and box[k] == c[k]
            for k in ("length", "width", "height")
        ):
            return None

        body_id = box["id"]
        if not isinstance(body_id, str) or not body_id:
            return None

        if (
            hollow["target"] != body_id
            or type(hollow["wall_thickness"]) not in (int, float)
            or type(hollow["bottom_thickness"]) not in (int, float)
            or hollow["wall_thickness"] != c["wall_thickness"]
            or hollow["bottom_thickness"] != c["floor_thickness"]
        ):
            return None

        base_plan = {
            "operations": [deepcopy(first), deepcopy(second)],
            "result": body_id
        }

        validation = self.controller.registry.call(
            "execute_plan",
            {"plan": base_plan}
        )
        if not validation["success"] or not validation["result"]["success"]:
            return None

        tool_plan = {
            "steps": [
                {
                    "tool": "cylindrical_cut",
                    "arguments": {
                        "diameter": c["drain_diameter"],
                        "x": c["drain_x"],
                        "y": c["drain_y"]
                    }
                }
            ]
        }

        entry = {
            "type": "deterministic_container_drain_repair",
            "tool_plan": tool_plan,
            "success": False
        }
        self.placement_repair_history.append(entry)

        print("\nMODE: CONTAINER DRAIN SOLVER REPAIR")

        try:
            execution = self.controller.execute(tool_plan, base_plan)
            entry["success"] = True
            entry["tool_trace"] = execution["tool_trace"]
            return execution["final_plan"]
        except Exception as error:
            entry["error"] = str(error)
            return None

    def _is_previously_failed(self, plan, feedback):
        failed_sigs = set(feedback.get("failed_plan_signatures") or [])
        if not failed_sigs:
            return False
        try:
            sig = json.dumps(plan, sort_keys=True, separators=(",", ":"))
        except (TypeError, ValueError):
            return False
        return sig in failed_sigs

    def repair_deterministic(self, requirements, feedback):
        if requirements.get("status") != "extracted":
            return None

        entry = {
            "type": "deterministic_requirement_repair",
            "design_type": requirements.get("design_type"),
            "success": False,
        }
        self.placement_repair_history.append(entry)

        try:
            repaired = self.deterministic_repairer.repair_from_requirements(
                requirements
            )
            if repaired is None:
                entry["error"] = "No deterministic repair rule available"
                return None

            if self._is_previously_failed(repaired, feedback):
                entry["error"] = "Repaired plan matched an earlier failed attempt"
                return None

            entry["success"] = True
            print("\nMODE: DETERMINISTIC REQUIREMENT REPAIR")
            return repaired
        except Exception as error:
            entry["error"] = str(error)
            return None

    def generate(self, prompt, feedback):

        if isinstance(feedback, dict) and self.enable_deterministic_repair:

            requirements = self.extractor.extract(prompt)

            if requirements.get("design_type") == "plate_with_boss":

                repaired = self.repair_boss(
                    requirements,
                    feedback
                )

                if repaired is not None and not self._is_previously_failed(repaired, feedback):

                    return repaired

            if requirements.get("design_type") == "container_with_drain":

                repaired = self.repair_container(
                    requirements,
                    feedback
                )

                if repaired is not None and not self._is_previously_failed(repaired, feedback):

                    return repaired

            if requirements.get("status") == "extracted":

                repaired = self.repair_deterministic(
                    requirements,
                    feedback
                )

                if repaired is not None:

                    return repaired

        return super().generate(prompt, feedback)

    def create(self, prompt):

        self.placement_repair_history = []

        report = super().create(prompt)

        report["agent_version"] = "V3.4"

        report["placement_repair_history"] = deepcopy(
            self.placement_repair_history
        )

        return report

    def modify(self, prompt, base_plan, boss_plan=None):

        report = super().modify(
            prompt, base_plan, boss_plan
        )

        report["agent_version"] = "V3.4"

        return report
