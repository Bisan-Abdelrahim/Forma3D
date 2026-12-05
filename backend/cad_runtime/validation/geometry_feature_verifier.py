
import math

from build123d import Box, Cylinder, Pos

from ..geometry.geometry_inspector import GeometryInspector
from ..validation.requirement_checker import RequirementChecker


class GeometryFeatureVerifier:

    def __init__(self, tolerance=0.001):

        self.tolerance = float(tolerance)

        if (
            not math.isfinite(self.tolerance)
            or self.tolerance <= 0
        ):
            raise ValueError("Invalid tolerance")

        self.inspector = GeometryInspector()
        self.checker = RequirementChecker()

    def _volume(self, shape):

        if shape is None:
            return 0.0

        if isinstance(shape, (list, tuple)):
            return sum(
                self._volume(item)
                for item in shape
            )

        return float(shape.volume)

    def verify(self, shape, extracted):

        report = {
            "success": False,
            "status": "not_evaluated",
            "geometry": None,
            "requirements": None,
            "features": [],
            "material_comparison": None,
            "errors": []
        }

        if extracted.get("status") != "extracted":

            report["errors"].append(
                "Requirements are unavailable or unsupported."
            )

            return report

        try:

            actual = self.inspector.inspect(shape)

            report["geometry"] = actual

            valid = (
                actual["is_valid"]
                and actual["has_positive_volume"]
                and actual["solid_count"] == 1
            )

            if not valid:
                raise ValueError("Invalid final solid")

            # Check dimensions and volume.

            requirements = extracted["requirements"]

            report["requirements"] = self.checker.check(
                {
                    "success": valid,
                    "geometry": actual
                },
                requirements
            )

            # Obtain dimensions from user requirements,
            # not from the generated CAD plan.

            measurements = {
                row["path"]: row["expected"]
                for row in requirements
                if row["source"] == "geometry"
            }

            length = measurements["dimensions.x"]
            width = measurements["dimensions.y"]
            height = measurements["dimensions.z"]

            # Reconstruct independently expected material.

            base = Box(length, width, height)

            expected_shape = base

            for feature in extracted["features"]:

                if feature["type"] != "cylindrical_through_hole":

                    raise ValueError(
                        "Unsupported geometry feature"
                    )

                if feature["axis"] != "Z":

                    raise ValueError(
                        "Unsupported hole axis"
                    )

                radius = feature["diameter"] / 2

                x = feature["center"]["x"]
                y = feature["center"]["y"]

                # Create an independent inspection probe.

                probe = Pos(x, y, 0) * Cylinder(
                    radius=radius,
                    height=height + 2
                )

                expected_void = base & probe

                # Any material inside the expected
                # void indicates an incomplete hole.

                remaining_material = self._volume(
                    shape & expected_void
                )

                hole_passed = (
                    remaining_material <= self.tolerance
                )

                report["features"].append({
                    "type": feature["type"],
                    "diameter": feature["diameter"],
                    "center": feature["center"],
                    "expected_void_volume": (
                        self._volume(expected_void)
                    ),
                    "remaining_material_volume": (
                        remaining_material
                    ),
                    "passed": hole_passed
                })

                expected_shape = expected_shape - probe

            # Compare actual and expected material
            # to detect oversized or extra holes.

            expected_volume = self._volume(
                expected_shape
            )

            actual_volume = self._volume(shape)

            shared_volume = self._volume(
                shape & expected_shape
            )

            missing_material = max(
                0.0,
                expected_volume - shared_volume
            )

            extra_material = max(
                0.0,
                actual_volume - shared_volume
            )

            union_volume = (
                expected_volume
                + actual_volume
                - shared_volume
            )

            iou = (
                min(1.0, max(0.0,
                    shared_volume / union_volume
                ))
                if union_volume > 0
                else 0.0
            )

            material_passed = (
                missing_material <= self.tolerance
                and extra_material <= self.tolerance
            )

            report["material_comparison"] = {
                "expected_volume": expected_volume,
                "actual_volume": actual_volume,
                "shared_volume": shared_volume,
                "missing_material": missing_material,
                "extra_material": extra_material,
                "strict_iou": iou,
                "passed": material_passed
            }

            features_passed = all(
                row["passed"]
                for row in report["features"]
            )

            report["success"] = (
                report["requirements"]["success"]
                and features_passed
                and material_passed
            )

            report["status"] = (
                "passed"
                if report["success"]
                else "failed"
            )

        except Exception as error:

            report["errors"].append(
                f"{type(error).__name__}: {error}"
            )

            report["status"] = "not_evaluated"

        return report
