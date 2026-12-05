
from copy import deepcopy

from ..geometry.geometry_inspector import GeometryInspector
from ..geometry.boolean_inspector import BooleanInspector


class OperationFeedback:

    def __init__(self):

        self.geometry_inspector = GeometryInspector()
        self.boolean_inspector = BooleanInspector()

        self.operations = []

    def describe(self, engine, object_id):

        if object_id is None:
            return None

        if object_id not in engine.objects:
            return None

        shape = engine.objects[object_id]

        # A 2D sketch does not need solid volume.

        if object_id in engine.sketch_ids:

            return {
                "geometry_type": "sketch",
                "is_valid": bool(shape.is_valid),
                "area": float(shape.area)
            }

        report = self.geometry_inspector.inspect(shape)

        report["geometry_type"] = "solid"

        return report

    def run_operation(
        self,
        engine,
        name,
        params,
        handler
    ):

        object_id = params.get(
            "target", params.get("id")
        )

        tool_id = params.get("tool")

        row = {
            "step": len(self.operations) + 1,
            "operation": name,
            "parameters": deepcopy(params),
            "object_id": object_id,
            "status": "pending",
            "execution_success": False,
            "before": None,
            "after": None,
            "boolean_check": None,
            "errors": [],
            "warnings": []
        }

        self.operations.append(row)

        # Store shapes before execution.

        before_shape = engine.objects.get(object_id)
        tool_shape = engine.objects.get(tool_id)

        try:

            row["before"] = self.describe(
                engine, object_id
            )

        except Exception as error:

            row["errors"].append(
                f"Before inspection failed: {error}"
            )

        # Execute the original operation.

        try:

            handler(params)

            row["execution_success"] = True

        except Exception as error:

            row["status"] = "failed"

            row["errors"].append(
                f"{type(error).__name__}: {error}"
            )

            raise

        # Inspect the resulting geometry.

        try:

            row["after"] = self.describe(
                engine, object_id
            )

            after = row["after"]

            if after is None:

                row["errors"].append(
                    "Operation produced no geometry."
                )

            elif not after["is_valid"]:

                row["errors"].append(
                    "Operation produced invalid geometry."
                )

            elif after["geometry_type"] == "sketch":

                if after["area"] <= 0:

                    row["errors"].append(
                        "Sketch has no positive area."
                    )

            else:

                if not after["has_positive_volume"]:

                    row["errors"].append(
                        "Solid has no positive volume."
                    )

                if after["solid_count"] == 0:

                    row["errors"].append(
                        "Result contains no solids."
                    )

            # Inspect explicit boolean operations.

            if name in [
                "union",
                "subtract",
                "intersect"
            ]:

                boolean_report = (
                    self.boolean_inspector.inspect(
                        operation=name,
                        before=before_shape,
                        tool=tool_shape,
                        after=engine.objects[object_id]
                    )
                )

                row["boolean_check"] = boolean_report

                row["errors"].extend(
                    boolean_report["errors"]
                )

                row["warnings"].extend(
                    boolean_report["warnings"]
                )

            # Check other material removal operations.

            if name in [
                "through_hole",
                "rectangular_hole_pattern",
                "hollow_box"
            ]:

                before = row["before"]

                if before and after:

                    removed_volume = (
                        before["volume"]
                        - after["volume"]
                    )

                    row["removed_volume"] = removed_volume

                    if removed_volume <= 0.0001:

                        row["errors"].append(
                            "Operation did not remove material."
                        )

        except Exception as error:

            row["errors"].append(
                f"Operation inspection failed: {error}"
            )

        row["status"] = (
            "failed"
            if row["errors"]
            else "passed"
        )
