
import math

from ..geometry.geometry_inspector import GeometryInspector


class ThroughCutSolver:

    def __init__(self):

        self.inspector = GeometryInspector()

    def calculate(self, shape, margin=1.0):

        info = self.inspector.inspect(shape)

        if not info["is_valid"]:
            raise ValueError("Invalid target geometry")

        if not info["has_positive_volume"]:
            raise ValueError("Target must be a solid")

        margin = float(margin)

        if not math.isfinite(margin) or margin <= 0:
            raise ValueError("Margin must be positive")

        bbox = info["bounding_box"]

        min_z = bbox["min"]["z"]
        max_z = bbox["max"]["z"]

        cutter_height = max_z - min_z + 2 * margin

        center_z = (min_z + max_z) / 2

        return {
            "height": cutter_height,
            "center_z": center_z,
            "min_z": min_z - margin,
            "max_z": max_z + margin,
            "margin": margin,
            "units": "mm"
        }

    @staticmethod
    def _positive(value, name):

        value = float(value)

        if not math.isfinite(value) or value <= 0:
            raise ValueError(f"Invalid {name}")

        return value

    @staticmethod
    def _validate_coordinates(x, y):

        x = float(x)
        y = float(y)

        if not all(math.isfinite(v) for v in [x, y]):
            raise ValueError("Invalid coordinates")

        return x, y

    def cylindrical_cut(
        self,
        shape,
        target_id,
        cutter_id,
        diameter,
        x=0,
        y=0,
        margin=1.0
    ):

        diameter = self._positive(
            diameter, "diameter"
        )

        x, y = self._validate_coordinates(x, y)

        if target_id == cutter_id:
            raise ValueError("Cutter ID must differ from target")

        cut = self.calculate(shape, margin)

        return {
            "cut_info": cut,

            "operations": [
                {
                    "create_cylinder": {
                        "id": cutter_id,
                        "radius": diameter / 2,
                        "height": cut["height"]
                    }
                },
                {
                    "move": {
                        "target": cutter_id,
                        "offset": [
                            x,
                            y,
                            cut["center_z"]
                        ]
                    }
                },
                {
                    "subtract": {
                        "target": target_id,
                        "tool": cutter_id
                    }
                }
            ]
        }

    def rectangular_cut(
        self,
        shape,
        target_id,
        cutter_id,
        length,
        width,
        x=0,
        y=0,
        margin=1.0
    ):

        length = self._positive(length, "length")
        width = self._positive(width, "width")

        x, y = self._validate_coordinates(x, y)

        if target_id == cutter_id:
            raise ValueError("Cutter ID must differ from target")

        cut = self.calculate(shape, margin)

        return {
            "cut_info": cut,

            "operations": [
                {
                    "create_box": {
                        "id": cutter_id,
                        "length": length,
                        "width": width,
                        "height": cut["height"]
                    }
                },
                {
                    "move": {
                        "target": cutter_id,
                        "offset": [
                            x,
                            y,
                            cut["center_z"]
                        ]
                    }
                },
                {
                    "subtract": {
                        "target": target_id,
                        "tool": cutter_id
                    }
                }
            ]
        }
