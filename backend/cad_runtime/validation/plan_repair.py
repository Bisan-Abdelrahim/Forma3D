
from copy import deepcopy

from ..geometry.operation_registry import validate_operation


def validate_plan(plan):

    if not isinstance(plan, dict):
        raise ValueError("Plan must be a dictionary")

    if set(plan) != {"operations", "result"}:
        raise ValueError("Invalid root structure")

    operations = plan["operations"]

    if not isinstance(operations, list) or not operations:
        raise ValueError("Invalid operations list")

    created = set()

    for operation in operations:

        if not isinstance(operation, dict) or len(operation) != 1:
            raise ValueError("Invalid operation structure")

        name, params = next(iter(operation.items()))

        validate_operation(name, params)

        if "position" in params:
            raise ValueError("Absolute position is not allowed")

        for key in ("target", "tool", "reference"):

            if key in params and params[key] not in created:

                raise ValueError(
                    f"Unknown reference: {params[key]}"
                )

        if "id" in params:

            object_id = params["id"]

            if object_id in created:
                raise ValueError(
                    f"Duplicate object ID: {object_id}"
                )

            created.add(object_id)

        if name == "rectangular_hole_pattern":

            if params["count_x"] * params["count_y"] > 100:
                raise ValueError("Too many holes")

    result = plan["result"]

    if not isinstance(result, str) or result not in created:
        raise ValueError("Invalid result reference")

    return True


def repair_plan(plan):

    repaired = deepcopy(plan)
    repairs = []

    if not isinstance(repaired, dict):
        return repaired, repairs

    # Repair only the known structural error:
    # result incorrectly placed as the last operation.

    if set(repaired) != {"operations"}:
        return repaired, repairs

    operations = repaired["operations"]

    if not isinstance(operations, list):
        return repaired, repairs

    if len(operations) < 2:
        return repaired, repairs

    last_operation = operations[-1]

    if not isinstance(last_operation, dict):
        return repaired, repairs

    if set(last_operation) != {"result"}:
        return repaired, repairs

    result_id = last_operation["result"]

    if not isinstance(result_id, str) or not result_id.strip():
        return repaired, repairs

    candidate = {
        "operations": operations[:-1],
        "result": result_id
    }

    # Accept repair only if the corrected plan is valid.

    try:
        validate_plan(candidate)

    except ValueError:
        return repaired, repairs

    repairs.append("moved_result_to_root")

    return candidate, repairs
