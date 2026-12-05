
import math

from copy import deepcopy
from ..tools.cad_tool_registry import CADToolRegistry

from ..tools.structured_calculator import (
    execute_normalized_plan,
    NUMBER_PATTERN
)


class MultiToolController:

    def __init__(self, max_steps=6):

        self.registry = CADToolRegistry()
        self.max_steps = max_steps

    def resolve_value(self, value, trace):

        if isinstance(value, dict):

            if set(value) != {"ref"}:
                raise ValueError("Invalid reference")

            ref = value["ref"]

            if type(ref) is not int:
                raise ValueError("Reference must be integer")

            if not 1 <= ref <= len(trace):
                raise ValueError("Invalid step reference")

            if trace[ref - 1]["tool"] != "calculate":
                raise ValueError(
                    "Only calculator results can be referenced"
                )

            value = trace[ref - 1]["result"]

        if isinstance(value, str):

            value = value.strip()

            if (
                len(value) > 64
                or not NUMBER_PATTERN.fullmatch(value)
            ):
                raise ValueError("Invalid numeric string")

            value = float(value)

        if (
            type(value) not in (int, float)
            or not math.isfinite(value)
        ):
            raise ValueError("Expected finite numeric value")

        return value

    def execute(self, tool_plan, base_plan, boss_plan=None):

        if not isinstance(tool_plan, dict):
            raise ValueError("Expected tool plan object")

        if set(tool_plan) != {"steps"}:
            raise ValueError("Expected only steps key")

        steps = tool_plan["steps"]

        if not isinstance(steps, list):
            raise ValueError("Steps must be a list")

        if not 1 <= len(steps) <= self.max_steps:
            raise ValueError("Invalid number of steps")

        current_plan = deepcopy(base_plan)

        trace = []
        boss_placed = False

        for index, step in enumerate(steps, start=1):

            if (
                not isinstance(step, dict)
                or set(step) != {"tool", "arguments"}
            ):
                raise ValueError("Invalid tool step")

            name = step["tool"]
            args = deepcopy(step["arguments"])

            if not isinstance(args, dict):
                raise ValueError("Invalid arguments")

            print("\nEXECUTING TOOL:", index, name)

            if name == "calculate":

                if set(args) != {"operation", "values"}:
                    raise ValueError(
                        "Invalid calculator arguments"
                    )

                if not isinstance(args["values"], list):
                    raise ValueError("Expected values list")

                values = [
                    self.resolve_value(v, trace)
                    for v in args["values"]
                ]

                calculation = execute_normalized_plan({
                    "steps": [{
                        "operation": args["operation"],
                        "values": values
                    }]
                })

                result = calculation["result"]

            elif name in (
                "cylindrical_cut",
                "rectangular_cut"
            ):

                required = {"x", "y"}

                if name == "cylindrical_cut":
                    required.add("diameter")
                else:
                    required.update(["length", "width"])

                if not required <= set(args):
                    raise ValueError("Missing cut arguments")

                if not set(args) <= (
                    required | {"margin"}
                ):
                    raise ValueError("Unexpected cut arguments")

                args = {
                    key: self.resolve_value(value, trace)
                    for key, value in args.items()
                }

                used_ids = {
                    params["id"]
                    for op in current_plan["operations"]
                    for params in op.values()
                    if isinstance(params, dict)
                    and "id" in params
                }

                cutter_id = f"tool_cutter_{index}"

                while cutter_id in used_ids:
                    cutter_id += "_new"

                response = self.registry.call(
                    name,
                    {
                        "plan": current_plan,
                        "cutter_id": cutter_id,
                        **args
                    }
                )

                if not response["success"]:
                    raise ValueError(response["error"])

                current_plan = response[
                    "result"
                ]["updated_plan"]

                result = response["result"]

            elif name == "place_on_top":

                if boss_plan is None:
                    raise ValueError("No target object supplied")

                if boss_placed:
                    raise ValueError("Target already placed")

                if set(args) != {"x", "y", "overlap"}:
                    raise ValueError(
                        "Invalid placement arguments"
                    )

                args = {
                    key: self.resolve_value(value, trace)
                    for key, value in args.items()
                }

                response = self.registry.call(
                    "place_on_top",
                    {
                        "reference_plan": current_plan,
                        "target_plan": boss_plan,
                        **args
                    }
                )

                if not response["success"]:
                    raise ValueError(response["error"])

                result = response["result"]

                body_id = current_plan["result"]
                boss_id = boss_plan["result"]

                current_plan["operations"].extend(
                    deepcopy(boss_plan["operations"])
                )

                current_plan["operations"].extend([
                    {
                        "move": {
                            "target": boss_id,
                            "offset": result["offset"]
                        }
                    },
                    {
                        "union": {
                            "target": body_id,
                            "tool": boss_id
                        }
                    }
                ])

                boss_placed = True

            else:

                raise ValueError(
                    f"Unsupported tool: {name}"
                )

            trace.append({
                "step": index,
                "tool": name,
                "result": result
            })

        execution = self.registry.call(
            "execute_plan",
            {"plan": current_plan}
        )

        if not execution["success"]:
            raise ValueError(execution["error"])

        if not execution["result"]["success"]:
            raise ValueError(
                execution["result"]["errors"]
            )

        return {
            "success": True,
            "final_plan": current_plan,
            "tool_trace": trace,
            "tool_count": len(trace),
            "execution": execution["result"]
        }
