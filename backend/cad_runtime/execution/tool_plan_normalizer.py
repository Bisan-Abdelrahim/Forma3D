
from copy import deepcopy


ALLOWED_TOOLS = {
    "calculate",
    "cylindrical_cut",
    "rectangular_cut",
    "place_on_top"
}


def normalize_tool_plan(plan):

    plan = deepcopy(plan)

    if not isinstance(plan, dict):
        raise ValueError("Expected a tool plan object")

    repairs = []

    if set(plan) == {"tool", "arguments"}:
        plan = {"steps": [plan]}
        repairs.append({"type": "single_tool_wrapped"})

    if set(plan) != {"steps"}:
        raise ValueError("Expected only the steps key")

    steps = plan["steps"]

    if not isinstance(steps, list):
        raise ValueError("Steps must be a list")

    if not 1 <= len(steps) <= 6:
        raise ValueError("Expected 1 to 6 steps")

    normalized = []

    # Convert alternative syntax to canonical syntax.

    for index, step in enumerate(steps, start=1):

        if not isinstance(step, dict):
            raise ValueError("Invalid tool step")

        if set(step) == {"tool", "arguments"}:

            name = step["tool"]
            arguments = step["arguments"]

        elif len(step) == 1:

            name, arguments = next(
                iter(step.items())
            )

            repairs.append({
                "type": "tool_schema_normalization",
                "step": index,
                "tool": name
            })

        else:

            raise ValueError("Invalid tool step schema")

        if (
            not isinstance(name, str)
            or name not in ALLOWED_TOOLS
        ):
            raise ValueError(
                f"Unsupported tool: {name}"
            )

        if not isinstance(arguments, dict):
            raise ValueError("Invalid arguments")

        normalized.append({
            "tool": name,
            "arguments": arguments
        })

    # Discover and validate calculator references.

    dependencies = {}

    def find_references(value):

        if isinstance(value, dict):

            if set(value) != {"ref"}:
                raise ValueError("Invalid reference object")

            if type(value["ref"]) is not int:
                raise ValueError("Reference must be integer")

            yield value["ref"]

        elif isinstance(value, list):

            for item in value:
                yield from find_references(item)

    for index, step in enumerate(normalized, start=1):

        dependencies[index] = set()

        for value in step["arguments"].values():

            for ref in find_references(value):

                if not 1 <= ref < index:
                    raise ValueError(
                        "Reference must point backward"
                    )

                if normalized[ref - 1]["tool"] != "calculate":
                    raise ValueError(
                        "Reference must point to a calculator"
                    )

                dependencies[index].add(ref)

    # Keep geometry operations and all calculations
    # that contribute to those operations.

    required = set()

    def visit(index):

        if index in required:
            return

        required.add(index)

        for ref in dependencies[index]:
            visit(ref)

    for index, step in enumerate(normalized, start=1):

        if step["tool"] != "calculate":
            visit(index)

    if not required:
        raise ValueError(
            "No geometry modification tool supplied"
        )

    retained = sorted(required)

    mapping = {
        old: new
        for new, old in enumerate(retained, start=1)
    }

    # Rewrite references after removing unused steps.

    def remap(value):

        if isinstance(value, dict):

            return {
                "ref": mapping[value["ref"]]
            }

        if isinstance(value, list):
            return [remap(item) for item in value]

        return value

    final_steps = []

    for index, step in enumerate(normalized, start=1):

        if index not in required:

            repairs.append({
                "type": "unused_calculation_removed",
                "step": index
            })

            continue

        final_steps.append({
            "tool": step["tool"],
            "arguments": {
                key: remap(value)
                for key, value
                in step["arguments"].items()
            }
        })

    return {
        "plan": {"steps": final_steps},
        "repairs": repairs
    }
