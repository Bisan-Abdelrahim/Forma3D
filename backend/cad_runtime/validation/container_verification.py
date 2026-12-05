
import re
import math

from build123d import Box, Cylinder, Pos

from ..validation.requirement_extractor import RequirementExtractor
from ..validation.geometry_feature_verifier import GeometryFeatureVerifier
from ..geometry.geometry_inspector import GeometryInspector


NUMBER = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)"


class RequirementExtractorV2(RequirementExtractor):

    def extract(self, prompt):

        pattern = (
            rf"(?:Make|Create) an open-top container "
            rf"measuring ({NUMBER}) x ({NUMBER}) x "
            rf"({NUMBER}) mm with ({NUMBER}) mm walls "
            rf"and a ({NUMBER}) mm floor\.\s*"
            rf"Cut a vertical drain of diameter "
            rf"({NUMBER}) mm at X=({NUMBER}) "
            rf"(?:and|,) Y=({NUMBER}) through the floor\."
        )

        match = re.fullmatch(
            pattern,
            prompt.strip(),
            flags=re.IGNORECASE
        )

        if not match:
            return super().extract(prompt)

        L, W, H, wall, floor, diameter, x, y = (
            map(float, match.groups())
        )

        radius = diameter / 2

        valid = (
            all(
                math.isfinite(v)
                for v in [L, W, H, wall, floor,
                          diameter, x, y]
            )
            and min(L, W, H, wall, floor, diameter) > 0
            and wall * 2 < min(L, W)
            and floor < H
            and abs(x) + radius < L / 2 - wall
            and abs(y) + radius < W / 2 - wall
        )

        if not valid:

            return {
                "status": "unsupported",
                "requirements": [],
                "features": [],
                "message": "Invalid or unsupported container dimensions."
            }

        volume = (
            L * W * H
            - (L - 2 * wall)
            * (W - 2 * wall)
            * (H - floor)
            - math.pi * radius**2 * floor
        )

        return {
            "status": "extracted",
            "design_type": "container_with_drain",
            "units": "mm",
            "container": {
                "length": L,
                "width": W,
                "height": H,
                "wall_thickness": wall,
                "floor_thickness": floor,
                "drain_diameter": diameter,
                "drain_x": x,
                "drain_y": y
            },
            "requirements": [
                {
                    "name": "Length",
                    "source": "geometry",
                    "path": "dimensions.x",
                    "expected": L
                },
                {
                    "name": "Width",
                    "source": "geometry",
                    "path": "dimensions.y",
                    "expected": W
                },
                {
                    "name": "Height",
                    "source": "geometry",
                    "path": "dimensions.z",
                    "expected": H
                },
                {
                    "name": "Volume",
                    "source": "geometry",
                    "path": "volume",
                    "expected": volume
                }
            ],
            "features": [
                {
                    "type": "open_top_container",
                    "wall_thickness": wall,
                    "floor_thickness": floor
                },
                {
                    "type": "floor_drain",
                    "diameter": diameter,
                    "center": {"x": x, "y": y}
                }
            ],
            "ready_for_existing_checker": False
        }


class GeometryFeatureVerifierV2(GeometryFeatureVerifier):

    @staticmethod
    def volume_of(shape):

        if shape is None:
            return 0.0

        if isinstance(shape, (list, tuple)):
            return sum(
                GeometryFeatureVerifierV2.volume_of(s)
                for s in shape
            )

        return float(shape.volume)

    def verify(self, shape, extracted):

        if extracted.get("design_type") != "container_with_drain":
            return super().verify(shape, extracted)

        p = extracted["container"]

        L = p["length"]
        W = p["width"]
        H = p["height"]

        wall = p["wall_thickness"]
        floor = p["floor_thickness"]

        radius = p["drain_diameter"] / 2

        tolerance = 0.001

        outer = Box(L, W, H)

        inner = Pos(0, 0, floor / 2) * Box(
            L - 2 * wall,
            W - 2 * wall,
            H - floor
        )

        drain = Pos(
            p["drain_x"],
            p["drain_y"],
            0
        ) * Cylinder(radius, H + 2)

        expected = outer - inner - drain

        geometry = GeometryInspector().inspect(shape)

        actual_volume = self.volume_of(shape)

        expected_volume = (
            L * W * H
            - (L - 2 * wall)
            * (W - 2 * wall)
            * (H - floor)
            - math.pi * radius**2 * floor
        )

        reference_volume = self.volume_of(expected)

        shared = self.volume_of(shape & expected)

        union = (
            actual_volume
            + reference_volume
            - shared
        )

        missing = max(0, reference_volume - shared)
        extra = max(0, actual_volume - shared)

        remaining_drain = self.volume_of(
            shape & drain
        )

        remaining_cavity = self.volume_of(
            shape & inner
        )

        checks = {
            "valid_geometry": geometry["is_valid"],
            "single_solid": geometry["solid_count"] == 1,

            "correct_dimensions": all(
                abs(geometry["dimensions"][axis] - value)
                <= tolerance
                for axis, value in {
                    "x": L,
                    "y": W,
                    "z": H
                }.items()
            ),

            "correct_volume": (
                abs(actual_volume - expected_volume)
                <= tolerance
            ),

            "cavity_is_clear": (
                remaining_cavity <= tolerance
            ),

            "drain_is_clear": (
                remaining_drain <= tolerance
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
            "geometry": geometry,
            "features": [
                {
                    "type": "open_top_container",
                    "remaining_cavity_material": remaining_cavity
                },
                {
                    "type": "floor_drain",
                    "remaining_drain_material": remaining_drain
                }
            ],
            "material_comparison": {
                "expected_volume": expected_volume,
                "actual_volume": actual_volume,
                "strict_iou": shared / union if union > 0 else 0,
                "missing_material": missing,
                "extra_material": extra
            },
            "errors": [
                name for name, passed in checks.items()
                if not passed
            ]
        }
