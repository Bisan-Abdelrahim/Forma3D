
import math

from ..geometry.geometry_inspector import GeometryInspector


class PlacementSolver:

    def __init__(self):

        self.inspector = GeometryInspector()

    def place_on_top(
        self,
        reference,
        target,
        x=None,
        y=None,
        overlap=0.0
    ):

        reference_info = self.inspector.inspect(
            reference
        )

        target_info = self.inspector.inspect(
            target
        )

        if not reference_info["is_valid"]:
            raise ValueError("Invalid reference geometry")

        if not target_info["is_valid"]:
            raise ValueError("Invalid target geometry")

        ref_bbox = reference_info["bounding_box"]

        target_bbox = target_info["bounding_box"]

        ref_height = reference_info["dimensions"]["z"]

        target_height = target_info["dimensions"]["z"]

        overlap = float(overlap)

        if not math.isfinite(overlap):
            raise ValueError("Overlap must be finite")

        if overlap < 0:
            raise ValueError("Overlap cannot be negative")

        if overlap >= min(ref_height, target_height):
            raise ValueError("Overlap is too large")

        # Default horizontal alignment

        desired_x = (
            ref_bbox["center"]["x"]
            if x is None
            else float(x)
        )

        desired_y = (
            ref_bbox["center"]["y"]
            if y is None
            else float(y)
        )

        if not all(
            math.isfinite(v)
            for v in [desired_x, desired_y]
        ):
            raise ValueError("Invalid coordinates")

        # Calculate required target position

        reference_top = ref_bbox["max"]["z"]

        desired_bottom = reference_top - overlap

        desired_z = (
            desired_bottom + target_height / 2
        )

        # Calculate relative movement

        current_center = target_bbox["center"]

        offset = [
            desired_x - current_center["x"],
            desired_y - current_center["y"],
            desired_z - current_center["z"]
        ]

        return {
            "offset": offset,

            "desired_center": {
                "x": desired_x,
                "y": desired_y,
                "z": desired_z
            },

            "reference_top_z": reference_top,

            "target_bottom_z": desired_bottom,

            "overlap": overlap,

            "units": "mm"
        }
