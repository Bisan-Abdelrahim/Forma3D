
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


def _is_valid_offset(value):
    return (
        isinstance(value, list)
        and len(value) == 3
        and all(type(v) in (int, float) for v in value)
    )


def repair_plan(plan):

    repaired = deepcopy(plan)
    repairs = []

    if not isinstance(repaired, dict):
        return repaired, repairs

    # Preserve explicit unsupported/error responses without altering them.
    if set(repaired) == {"error"}:
        return repaired, repairs

    candidate = deepcopy(repaired)
    candidate_repairs = []

    # 1. Repair result incorrectly placed as the last element of operations.
    if set(candidate) == {"operations"}:
        operations = candidate.get("operations")
        if (
            isinstance(operations, list)
            and len(operations) >= 2
            and isinstance(operations[-1], dict)
            and set(operations[-1]) == {"result"}
        ):
            result_id = operations[-1]["result"]
            if isinstance(result_id, str) and result_id.strip():
                candidate = {
                    "operations": operations[:-1],
                    "result": result_id,
                }
                candidate_repairs.append("moved_result_to_root")

    if set(candidate) != {"operations", "result"}:
        return repaired, repairs

    # 2. Unwrap {"id": "..."} in result field to a plain string ID.
    result_val = candidate.get("result")
    if (
        isinstance(result_val, dict)
        and set(result_val) == {"id"}
        and isinstance(result_val["id"], str)
        and result_val["id"].strip()
    ):
        candidate["result"] = result_val["id"]
        candidate_repairs.append("unwrapped_result_id")

    # 3. Convert disallowed primitive "position" parameter into origin creation + move.
    operations = candidate.get("operations")
    if isinstance(operations, list):
        expanded_ops = []
        converted_pos = False
        for op in operations:
            if isinstance(op, dict) and len(op) == 1:
                name, params = next(iter(op.items()))
                if (
                    name in ("create_box", "create_cylinder", "create_sphere", "create_cone")
                    and isinstance(params, dict)
                    and "position" in params
                    and _is_valid_offset(params["position"])
                    and isinstance(params.get("id"), str)
                    and params["id"].strip()
                ):
                    new_params = deepcopy(params)
                    pos = new_params.pop("position")
                    expanded_ops.append({name: new_params})
                    if any(v != 0 for v in pos):
                        expanded_ops.append({
                            "move": {
                                "target": new_params["id"],
                                "offset": pos,
                            }
                        })
                    converted_pos = True
                    continue
            expanded_ops.append(op)
        if converted_pos:
            candidate["operations"] = expanded_ops
            candidate_repairs.append("converted_position_to_move")

    if not candidate_repairs:
        return repaired, repairs

    # Accept repair ONLY if the corrected plan strictly passes validate_plan().
    try:
        validate_plan(candidate)
    except ValueError:
        return repaired, repairs

    repairs.extend(candidate_repairs)
    return candidate, repairs
