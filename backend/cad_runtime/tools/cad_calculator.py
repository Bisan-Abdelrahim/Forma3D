
import math
import operator


class CADCalculator:

    def __init__(self):

        self.operations = {
            "add": (operator.add, 2),
            "subtract": (operator.sub, 2),
            "multiply": (operator.mul, 2),
            "divide": (operator.truediv, 2),

            "diameter_to_radius": (
                lambda d: d / 2, 1
            ),

            "radius_to_diameter": (
                lambda r: r * 2, 1
            ),

            "percentage_to_scale": (
                lambda p: p / 100, 1
            ),

            "increase_percentage": (
                lambda v, p: v * (1 + p / 100),
                2
            ),

            "decrease_percentage": (
                lambda v, p: v * (1 - p / 100),
                2
            ),

            "box_volume": (
                lambda x, y, z: x * y * z,
                3
            ),

            "cylinder_volume": (
                lambda r, h: math.pi * r**2 * h,
                2
            )
        }

    def calculate(self, operation, values):

        if operation not in self.operations:
            raise ValueError(
                f"Unsupported operation: {operation}"
            )

        if not isinstance(values, (list, tuple)):
            raise ValueError("Expected a list of values")

        function, required_count = self.operations[
            operation
        ]

        if len(values) != required_count:
            raise ValueError(
                f"{operation} requires "
                f"{required_count} values"
            )

        numbers = []

        for value in values:

            if isinstance(value, bool):
                raise ValueError("Invalid numeric value")

            number = float(value)

            if not math.isfinite(number):
                raise ValueError("Value must be finite")

            numbers.append(number)

        if operation in [
            "diameter_to_radius",
            "radius_to_diameter",
            "box_volume",
            "cylinder_volume",
            "percentage_to_scale"
        ]:

            if any(v <= 0 for v in numbers):
                raise ValueError(
                    "Values must be positive"
                )

        if (
            operation == "divide"
            and numbers[1] == 0
        ):
            raise ValueError("Division by zero")

        result = function(*numbers)

        if not math.isfinite(result):
            raise ValueError("Invalid calculation result")

        return {
            "operation": operation,
            "inputs": numbers,
            "result": result
        }
