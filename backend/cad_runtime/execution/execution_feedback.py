
from copy import deepcopy

from ..geometry.geometry_engine import GeometryEngine
from ..geometry.geometry_inspector import GeometryInspector
from ..execution.operation_feedback import OperationFeedback
from ..validation.plan_repair import validate_plan


class ExecutionFeedback:

    def __init__(self):

        self.inspector = GeometryInspector()

    def execute(self, plan, trace=False):

        report = {
            "success": False,
            "schema_valid": False,
            "execution_success": False,
            "geometry_valid": False,
            "failed_stage": None,
            "geometry": None,
            "errors": [],
            "warnings": []
        }

        observer = OperationFeedback() if trace else None

        if observer is not None:
            report["operations"] = observer.operations

        # Stage 1: Schema validation

        try:

            validate_plan(plan)
            report["schema_valid"] = True

        except Exception as error:

            report["failed_stage"] = "schema_validation"

            report["errors"].append({
                "type": type(error).__name__,
                "message": str(error)
            })

            return report

        # Stage 2: Geometry execution

        try:

            engine = GeometryEngine()

            shape = engine.execute(
                deepcopy(plan),
                observer=observer
            )

            report["execution_success"] = True

        except Exception as error:

            report["failed_stage"] = "geometry_execution"

            report["errors"].append({
                "type": type(error).__name__,
                "message": str(error)
            })

            return report

        # Stage 3: Final geometry inspection

        try:

            geometry = self.inspector.inspect(shape)

            report["geometry"] = geometry

            if not geometry["is_valid"]:
                raise ValueError("Invalid geometry")

            if not geometry["has_positive_volume"]:
                raise ValueError("No positive volume")

            if geometry["solid_count"] == 0:
                raise ValueError("Result contains no solids")

            if geometry["solid_count"] > 1:

                report["warnings"].append(
                    "Result contains multiple solids"
                )

            report["geometry_valid"] = True

        except Exception as error:

            report["failed_stage"] = "geometry_inspection"

            report["errors"].append({
                "type": type(error).__name__,
                "message": str(error)
            })

            return report

        # Stage 4: Per-operation inspection

        if observer is not None:

            for row in observer.operations:

                for warning in row["warnings"]:

                    report["warnings"].append(
                        f'Step {row["step"]}: {warning}'
                    )

                for error in row["errors"]:

                    report["errors"].append({
                        "type": "OperationInspectionError",
                        "step": row["step"],
                        "operation": row["operation"],
                        "message": error
                    })

            if report["errors"]:

                report["failed_stage"] = (
                    "operation_inspection"
                )

                return report

        report["success"] = True

        return report
