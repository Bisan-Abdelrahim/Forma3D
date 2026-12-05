
import math
import re

from copy import deepcopy
from ..tools.cad_tool_registry import CADToolRegistry

registry = CADToolRegistry()

ARITY = {
    "diameter_to_radius": 1,
    "radius_to_diameter": 1,
    "percentage_to_scale": 1,
    "add": 2,
    "subtract": 2,
    "multiply": 2,
    "divide": 2
}

NUMBER_PATTERN = re.compile(
    r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)"
    r"(?:[eE][-+]?\d+)?",
    flags=re.ASCII
)


def normalize_calculation_plan(plan):

    normalized = deepcopy(plan)
    repairs = []

    if not isinstance(normalized, dict):
        raise ValueError("Expected a JSON object")

    steps = normalized.get("steps")

    if not isinstance(steps, list):
        raise ValueError("Steps must be a list")

    for index, step in enumerate(steps, start=1):

        if not isinstance(step, dict):
            raise ValueError("Invalid step")

        values = step.get("values")

        if not isinstance(values, list):
            raise ValueError("Expected values list")

        for position, value in enumerate(values):

            if isinstance(value, str):

                clean = value.strip()

                if (
                    len(clean) > 64
                    or not NUMBER_PATTERN.fullmatch(clean)
                ):
                    raise ValueError(
                        f"Invalid numeric string: {value!r}"
                    )

                converted = float(clean)

                if not math.isfinite(converted):
                    raise ValueError("Non-finite number")

                values[position] = converted

                repairs.append({
                    "step": index,
                    "value_index": position,
                    "original": value,
                    "normalized": converted
                })

    return normalized, repairs


def execute_calculation_plan(plan):

    if not isinstance(plan, dict):
        raise ValueError("Expected a JSON object")

    if set(plan) != {"steps"}:
        raise ValueError("Expected only the steps key")

    steps = plan["steps"]

    if not isinstance(steps, list):
        raise ValueError("Steps must be a list")

    if not 1 <= len(steps) <= 6:
        raise ValueError("Expected 1 to 6 steps")

    dependencies = {}

    # Validate the complete plan before execution.

    for index, step in enumerate(steps, start=1):

        if not isinstance(step, dict):
            raise ValueError("Invalid step")

        if set(step) != {"operation", "values"}:
            raise ValueError("Invalid step keys")

        operation = step["operation"]

        if operation not in ARITY:
            raise ValueError(
                f"Unsupported operation: {operation}"
            )

        values = step["values"]

        if not isinstance(values, list):
            raise ValueError("Values must be a list")

        if len(values) != ARITY[operation]:
            raise ValueError(
                f"{operation} requires "
                f"{ARITY[operation]} values"
            )

        dependencies[index] = set()

        for value in values:

            if isinstance(value, dict):

                if set(value) != {"ref"}:
                    raise ValueError("Invalid reference")

                ref = value["ref"]

                if type(ref) is not int:
                    raise ValueError(
                        "Reference must be an integer"
                    )

                if not 1 <= ref < index:
                    raise ValueError(
                        "Reference must point to an earlier step"
                    )

                dependencies[index].add(ref)

            elif (
                type(value) not in (int, float)
                or not math.isfinite(value)
            ):

                raise ValueError(
                    "Expected a finite number or reference"
                )

    # Reject redundant or disconnected calculations.

    required_steps = set()

    def visit(index):

        if index in required_steps:
            return

        required_steps.add(index)

        for ref in dependencies[index]:
            visit(ref)

    visit(len(steps))

    if len(required_steps) != len(steps):

        raise ValueError(
            "Every step must contribute to the final result"
        )

    # Execute the validated calculation plan.

    trace = []

    for index, step in enumerate(steps, start=1):

        resolved = []

        for value in step["values"]:

            if isinstance(value, dict):

                resolved.append(
                    trace[value["ref"] - 1]["result"]
                )

            else:

                resolved.append(value)

        response = registry.call(
            "calculate",
            {
                "operation": step["operation"],
                "values": resolved
            }
        )

        if not response["success"]:

            raise ValueError(
                f"Step {index}: {response['error']}"
            )

        actual = response["result"]["result"]

        trace.append({
            "step": index,
            "operation": step["operation"],
            "resolved_values": resolved,
            "result": actual
        })

        print(
            "EXECUTED STEP:", index,
            step["operation"],
            resolved,
            "=>", actual
        )

    return {
        "result": trace[-1]["result"],
        "trace": trace,
        "step_count": len(trace)
    }


def execute_normalized_plan(plan):

    normalized, repairs = (
        normalize_calculation_plan(plan)
    )

    execution = execute_calculation_plan(
        normalized
    )

    return {
        "normalized_plan": normalized,
        "repairs": repairs,
        **execution
    }
