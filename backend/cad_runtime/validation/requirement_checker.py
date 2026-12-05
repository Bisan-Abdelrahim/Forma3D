
import math


class RequirementChecker:

    def __init__(self, tolerance=0.001):

        self.tolerance = float(tolerance)

        if (
            not math.isfinite(self.tolerance)
            or self.tolerance <= 0
        ):
            raise ValueError("Invalid tolerance")

    @staticmethod
    def get_value(data, path):

        value = data

        for key in path.split("."):

            if not isinstance(value, dict):
                raise KeyError(path)

            if key not in value:
                raise KeyError(path)

            value = value[key]

        return value

    def matches(self, actual, expected):

        if isinstance(expected, bool):

            return (
                isinstance(actual, bool)
                and actual == expected
            )

        if isinstance(expected, (int, float)):

            if isinstance(actual, bool):
                return False

            if not isinstance(actual, (int, float)):
                return False

            return math.isclose(
                actual,
                expected,
                rel_tol=0,
                abs_tol=self.tolerance
            )

        return actual == expected

    def check_requirement(self, report, requirement):

        source = requirement["source"]
        path = requirement["path"]
        expected = requirement["expected"]

        result = {
            "name": requirement["name"],
            "expected": expected,
            "actual": None,
            "status": "not_evaluated",
            "message": None
        }

        if source == "geometry":

            geometry = report.get("geometry")

            if geometry is None:

                result["message"] = (
                    "Final geometry is unavailable."
                )

                return result

            candidates = [geometry]

        elif source == "operation":

            operations = report.get("operations")

            if operations is None:

                result["message"] = (
                    "Operation trace is unavailable."
                )

                return result

            candidates = []

            for row in operations:

                if row["operation"] != requirement["operation"]:
                    continue

                object_id = requirement.get("object_id")

                if object_id is not None:

                    if row["object_id"] != object_id:
                        continue

                if row["status"] != "passed":
                    continue

                candidates.append(row)

            if not candidates:

                result["status"] = "failed"

                result["message"] = (
                    "Required successful operation not found."
                )

                return result

        else:

            raise ValueError(
                f"Unsupported requirement source: {source}"
            )

        observed = []

        for candidate in candidates:

            try:

                actual = self.get_value(
                    candidate,
                    path
                )

            except KeyError:
                continue

            observed.append(actual)

            if self.matches(actual, expected):

                result["actual"] = actual
                result["status"] = "passed"
                result["message"] = "Requirement satisfied."

                return result

        if not observed:

            result["message"] = (
                "Required measurement is unavailable."
            )

            return result

        result["actual"] = (
            observed[0]
            if len(observed) == 1
            else observed
        )

        result["status"] = "failed"

        result["message"] = (
            f"Expected {expected}, "
            f"but observed {result['actual']}."
        )

        return result

    def check(self, execution_report, requirements):

        if not requirements:
            raise ValueError("No requirements provided")

        results = []

        for requirement in requirements:

            result = self.check_requirement(
                execution_report,
                requirement
            )

            results.append(result)

        passed = sum(
            row["status"] == "passed"
            for row in results
        )

        failed = sum(
            row["status"] == "failed"
            for row in results
        )

        not_evaluated = sum(
            row["status"] == "not_evaluated"
            for row in results
        )

        return {
            "success": (
                execution_report["success"]
                and failed == 0
                and not_evaluated == 0
            ),

            "total_requirements": len(results),

            "passed_requirements": passed,

            "failed_requirements": failed,

            "not_evaluated_requirements": not_evaluated,

            "accuracy": (
                passed / len(results) * 100
            ),

            "requirements": results
        }
