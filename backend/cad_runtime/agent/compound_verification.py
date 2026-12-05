
import re
import math

from ..validation.container_verification import (
    RequirementExtractorV2,
    GeometryFeatureVerifierV2
)

from ..agent.modification_verification import VerifiedCADAgent
from ..tools.cad_tool_registry import CADToolRegistry
from ..geometry.geometry_inspector import GeometryInspector


NUMBER = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)"


class RequirementExtractorV3(RequirementExtractorV2):

    def extract(self, prompt):

        pattern = (
            rf"(?:Make|Create) a ({NUMBER}) x "
            rf"({NUMBER}) x ({NUMBER}) mm plate\.\s*"
            rf"First bevel its four top perimeter "
            rf"edges by ({NUMBER}) mm\.\s*"
            rf"Cut a rectangular through-slot "
            rf"measuring ({NUMBER}) x ({NUMBER}) mm "
            rf"at X=({NUMBER}), Y=({NUMBER})\.\s*"
            rf"Also drill a vertical hole of diameter "
            rf"({NUMBER}) mm at X=({NUMBER}), "
            rf"Y=({NUMBER})\."
        )

        match = re.fullmatch(
            pattern,
            prompt.strip(),
            flags=re.IGNORECASE
        )

        if not match:
            return super().extract(prompt)

        values = list(map(float, match.groups()))

        (
            L, W, H, chamfer,
            sl, sw, sx, sy,
            diameter, hx, hy
        ) = values

        radius = diameter / 2

        # Keep both cuts inside the chamfered perimeter.

        dx = max(abs(hx - sx) - sl / 2, 0)
        dy = max(abs(hy - sy) - sw / 2, 0)

        valid = (
            all(math.isfinite(v) for v in values)
            and min(L, W, H, chamfer, sl, sw, diameter) > 0
            and chamfer < min(H, L / 2, W / 2)
            and abs(sx) + sl / 2 < L / 2 - chamfer
            and abs(sy) + sw / 2 < W / 2 - chamfer
            and abs(hx) + radius < L / 2 - chamfer
            and abs(hy) + radius < W / 2 - chamfer
            and math.hypot(dx, dy) > radius
        )

        if not valid:

            return {
                "status": "unsupported",
                "requirements": [],
                "features": [],
                "message": "Unsupported compound dimensions."
            }

        return {
            "status": "extracted",
            "design_type": "chamfered_plate_with_cuts",
            "units": "mm",
            "plate": {
                "length": L,
                "width": W,
                "height": H
            },
            "chamfer": {
                "distance": chamfer,
                "edges": "top"
            },
            "slot": {
                "length": sl,
                "width": sw,
                "x": sx,
                "y": sy
            },
            "hole": {
                "diameter": diameter,
                "x": hx,
                "y": hy
            },
            "requirements": [
                {
                    "name": f"Plate dimension {axis}",
                    "source": "geometry",
                    "path": f"dimensions.{axis}",
                    "expected": value
                }
                for axis, value in {
                    "x": L,
                    "y": W,
                    "z": H
                }.items()
            ],
            "features": [
                {"type": "top_chamfer"},
                {"type": "rectangular_through_slot"},
                {"type": "cylindrical_through_hole"}
            ],
            "ready_for_existing_checker": False
        }


class GeometryFeatureVerifierV3(
    GeometryFeatureVerifierV2
):

    def build_reference_plan(self, extracted):

        p = extracted["plate"]
        c = extracted["chamfer"]
        s = extracted["slot"]
        h = extracted["hole"]

        cutter_height = p["height"] + 2

        return {
            "operations": [
                {
                    "create_box": {
                        "id": "body",
                        **p
                    }
                },
                {
                    "chamfer": {
                        "target": "body",
                        **c
                    }
                },
                {
                    "create_box": {
                        "id": "slot",
                        "length": s["length"],
                        "width": s["width"],
                        "height": cutter_height
                    }
                },
                {
                    "move": {
                        "target": "slot",
                        "offset": [s["x"], s["y"], 0]
                    }
                },
                {
                    "subtract": {
                        "target": "body",
                        "tool": "slot"
                    }
                },
                {
                    "create_cylinder": {
                        "id": "hole",
                        "radius": h["diameter"] / 2,
                        "height": cutter_height
                    }
                },
                {
                    "move": {
                        "target": "hole",
                        "offset": [h["x"], h["y"], 0]
                    }
                },
                {
                    "subtract": {
                        "target": "body",
                        "tool": "hole"
                    }
                }
            ],
            "result": "body"
        }

    def verify(self, shape, extracted):

        if (
            extracted.get("design_type")
            != "chamfered_plate_with_cuts"
        ):
            return super().verify(shape, extracted)

        registry = CADToolRegistry()

        reference_plan = self.build_reference_plan(
            extracted
        )

        expected = registry.build_shape(reference_plan)

        inspector = GeometryInspector()

        geometry = inspector.inspect(shape)

        reference_geometry = inspector.inspect(expected)

        actual_volume = self.volume_of(shape)

        expected_volume = self.volume_of(expected)

        shared = self.volume_of(shape & expected)

        missing = max(0, expected_volume - shared)

        extra = max(0, actual_volume - shared)

        union = actual_volume + expected_volume - shared

        tolerance = 0.001

        checks = {
            "valid_geometry": geometry["is_valid"],

            "single_solid": (
                geometry["solid_count"] == 1
            ),

            "correct_dimensions": all(
                abs(
                    geometry["dimensions"][axis]
                    - reference_geometry["dimensions"][axis]
                ) <= tolerance
                for axis in ["x", "y", "z"]
            ),

            "correct_volume": (
                abs(actual_volume - expected_volume)
                <= tolerance
            ),

            "geometry_match": (
                missing <= tolerance
                and extra <= tolerance
            )
        }

        success = all(checks.values())

        return {
            "success": success,
            "status": "passed" if success else "failed",
            "requirements": checks,
            "features": extracted["features"],
            "geometry": geometry,
            "material_comparison": {
                "strict_iou": (
                    shared / union if union > 0 else 0
                ),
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


class AdvancedCADAgent(VerifiedCADAgent):

    def __init__(self, *args, **kwargs):

        super().__init__(*args, **kwargs)

        self.extractor = RequirementExtractorV3()

        self.verifier = GeometryFeatureVerifierV3()

    def create(self, prompt):

        report = super().create(prompt)

        report["agent_version"] = "V3.2"

        return report

    def modify(self, prompt, base_plan, boss_plan=None):

        report = super().modify(
            prompt, base_plan, boss_plan
        )

        report["agent_version"] = "V3.2"

        return report
