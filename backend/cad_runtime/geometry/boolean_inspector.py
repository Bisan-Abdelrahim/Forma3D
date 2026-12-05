
import math

from ..geometry.geometry_inspector import GeometryInspector


class BooleanInspector:

    def __init__(self, tolerance=0.0001):

        self.inspector = GeometryInspector()
        self.tolerance = float(tolerance)

        if (
            not math.isfinite(self.tolerance)
            or self.tolerance <= 0
        ):
            raise ValueError("Invalid tolerance")

    def _volume(self, shape):

        if shape is None:
            return 0.0

        if isinstance(shape, (list, tuple)):
            return sum(
                self._volume(item)
                for item in shape
            )

        return float(shape.volume)

    def inspect(
        self,
        operation,
        before,
        tool,
        after
    ):

        if operation not in [
            "union",
            "subtract",
            "intersect"
        ]:
            raise ValueError(
                f"Unsupported boolean: {operation}"
            )

        before_info = self.inspector.inspect(before)
        tool_info = self.inspector.inspect(tool)
        after_info = self.inspector.inspect(after)

        if not before_info["is_valid"]:
            raise ValueError("Invalid input geometry")

        if not tool_info["is_valid"]:
            raise ValueError("Invalid tool geometry")

        before_volume = before_info["volume"]
        tool_volume = tool_info["volume"]
        after_volume = after_info["volume"]

        # Calculate actual geometric intersection

        intersection = before & tool

        intersection_volume = self._volume(
            intersection
        )

        has_overlap = (
            intersection_volume > self.tolerance
        )

        volume_change = (
            after_volume - before_volume
        )

        errors = []
        warnings = []

        # Expected volume based on boolean operation

        if operation == "union":

            expected_volume = (
                before_volume
                + tool_volume
                - intersection_volume
            )

            if not has_overlap:
                warnings.append(
                    "No positive-volume overlap "
                    "between the two bodies."
                )

            if volume_change <= self.tolerance:
                warnings.append(
                    "Union did not increase volume."
                )

        elif operation == "subtract":

            expected_volume = (
                before_volume
                - intersection_volume
            )

            if not has_overlap:
                errors.append(
                    "Cutting tool does not intersect "
                    "the target material."
                )

            if volume_change >= -self.tolerance:
                errors.append(
                    "Subtraction did not remove material."
                )

        else:

            expected_volume = intersection_volume

            if not has_overlap:
                errors.append(
                    "Bodies have no positive-volume "
                    "intersection."
                )

        volume_matches = math.isclose(
            after_volume,
            expected_volume,
            rel_tol=1e-7,
            abs_tol=self.tolerance
        )

        if not volume_matches:
            errors.append(
                "Boolean result volume does not "
                "match the expected volume."
            )

        if not after_info["is_valid"]:
            errors.append("Invalid resulting geometry.")

        if not after_info["has_positive_volume"]:
            errors.append(
                "Result has no positive volume."
            )

        return {
            "operation": operation,

            "before_volume": before_volume,
            "tool_volume": tool_volume,

            "intersection_volume": intersection_volume,

            "after_volume": after_volume,
            "expected_volume": expected_volume,

            "volume_change": volume_change,

            "has_overlap": has_overlap,

            "volume_matches": volume_matches,

            "geometry_valid": after_info["is_valid"],

            "solid_count": after_info["solid_count"],

            "errors": errors,
            "warnings": warnings,

            "passed": len(errors) == 0
        }
