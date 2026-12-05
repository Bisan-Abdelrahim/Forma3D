
import json
from ..execution.tool_plan_normalizer import normalize_tool_plan

from copy import deepcopy

from ..agent.cad_agent import CADAgent
from ..execution.multi_tool_controller import MultiToolController

from ..validation.container_verification import (
    RequirementExtractorV2,
    GeometryFeatureVerifierV2
)


TOOL_SYSTEM = """
You are a CAD engineering tool planner.

Generate a complete structured tool plan
for an existing CAD model.

Available tools:

calculate:
arguments: operation, values

Supported operations:
diameter_to_radius: [diameter]
radius_to_diameter: [radius]
percentage_to_scale: [percentage]
add: [a,b]
subtract: [a,b]
multiply: [a,b]
divide: [a,b]

cylindrical_cut:
arguments: diameter, x, y
optional: margin (strictly positive)

rectangular_cut:
arguments: length, width, x, y
optional: margin (strictly positive)

place_on_top:
arguments: x, y, overlap

The host supplies the existing CAD model
and optional target object.

Cutting tools calculate the required
cutting height and Z coordinate.

place_on_top calculates the placement
offset and joins the supplied target object.

Use {"ref":1} to reference a numerical
result from an earlier calculate step.

All references are 1-based.

Return exactly one JSON object:

{
  "steps": [
    {
      "tool": "cylindrical_cut",
      "arguments": {
        "diameter": 8,
        "x": 0,
        "y": 0
      }
    }
  ]
}

This is a format example only.

Use tools appropriate to the actual request.
Follow any tool restrictions in the task.
Maximum 6 steps.
Do not return explanations or markdown.
"""


class UnifiedCADAgent:

    def __init__(
        self,
        plan_generator,
        tool_generator,
        max_attempts=3,
        max_tool_attempts=3
    ):

        self.plan_generator = plan_generator
        self.tool_generator = tool_generator

        self.max_attempts = max_attempts
        self.max_tool_attempts = max_tool_attempts

        self.controller = MultiToolController()

        self.extractor = RequirementExtractorV2()
        self.verifier = GeometryFeatureVerifierV2()

        self.tool_history = []

    @staticmethod
    def parse_json(raw):

        def unique_keys(pairs):

            result = {}

            for key, value in pairs:

                if key in result:
                    raise ValueError(
                        f"Duplicate key: {key}"
                    )

                result[key] = value

            return result

        def reject_constant(value):

            raise ValueError(
                f"Invalid JSON constant: {value}"
            )

        return json.loads(
            raw,
            object_pairs_hook=unique_keys,
            parse_constant=reject_constant
        )

    def execute_tool_request(
        self,
        prompt,
        base_plan,
        boss_plan=None,
        repair_mode=False
    ):

        message = (
            "User request:\n"
            + prompt
            + "\nExisting CAD model:\n"
            + json.dumps(base_plan)
            + "\nOptional target object:\n"
            + json.dumps(boss_plan)
        )

        if repair_mode:

            message += (
                "\nRepair only the failed cutting operation. "
                "Use exactly one cutting tool, with optional "
                "calculator steps. Do not recreate the base "
                "model or place a target object."
            )

        feedback = None

        for attempt in range(
            1, self.max_tool_attempts + 1
        ):

            current_message = message

            if feedback is not None:

                current_message += (
                    "\nPrevious tool plan failed:\n"
                    + json.dumps(feedback)
                    + "\nCorrect the complete tool plan."
                )

            entry = {
                "attempt": attempt,
                "repair_mode": repair_mode,
                "success": False
            }

            self.tool_history.append(entry)

            try:

                raw = self.tool_generator(
                    current_message
                )

                entry["raw"] = raw

                print("\nTOOL PLAN:", raw)

                normalization = normalize_tool_plan(
                    self.parse_json(raw)
                )

                tool_plan = normalization["plan"]

                entry["normalization_repairs"] = (
                    normalization["repairs"]
                )

                print(
                    "NORMALIZATION:",
                    normalization["repairs"]
                )


                if repair_mode:

                    steps = tool_plan.get("steps", [])

                    names = [
                        step["tool"]
                        for step in steps
                    ]

                    allowed = {
                        "calculate",
                        "cylindrical_cut",
                        "rectangular_cut"
                    }

                    if not set(names) <= allowed:

                        raise ValueError(
                            "Unsupported repair tool"
                        )

                    cut_count = sum(
                        name in {
                            "cylindrical_cut",
                            "rectangular_cut"
                        }
                        for name in names
                    )

                    if cut_count != 1:

                        raise ValueError(
                            "Repair requires exactly one cut"
                        )

                execution = self.controller.execute(
                    tool_plan,
                    deepcopy(base_plan),
                    deepcopy(boss_plan)
                )

                entry["success"] = True
                entry["tool_plan"] = tool_plan

                return execution

            except Exception as error:

                entry["error"] = (
                    str(error)
                    or type(error).__name__
                )

                feedback = {
                    "previous_plan": entry.get("raw"),
                    "error": entry["error"]
                }

                print("TOOL ERROR:", entry["error"])

        return None

    @staticmethod
    def detect_cut_failure(feedback):

        if not isinstance(feedback, dict):
            return None

        plan = feedback.get("previous_plan")
        execution = feedback.get("execution")

        if not isinstance(plan, dict):
            return None

        if not isinstance(execution, dict):
            return None

        operations = plan.get("operations", [])

        if not operations:
            return None

        for error in execution.get("errors", []):

            if not isinstance(error, dict):
                continue

            if error.get("operation") != "subtract":
                continue

            message = error.get(
                "message", ""
            ).lower()

            if (
                "does not intersect" not in message
                and "did not remove material" not in message
            ):
                continue

            step = error.get("step")

            if type(step) is not int:
                continue

            if step != len(operations):
                continue

            failed = operations[-1].get(
                "subtract", {}
            )

            target = failed.get("target")

            if target != plan.get("result"):
                continue

            return {
                "base_plan": {
                    "operations": deepcopy(
                        operations[:-1]
                    ),
                    "result": target
                },
                "error": error,
                "failed_operation": failed
            }

        return None

    def generate(self, prompt, feedback):

        if feedback is None:

            print("\nMODE: DIRECT GENERATION")

            return self.plan_generator(
                prompt,
                None
            )

        context = self.detect_cut_failure(
            feedback
        )

        if context is not None:

            print("\nMODE: MULTI-TOOL REPAIR")

            repair_prompt = (
                prompt
                + "\nFailed operation:\n"
                + json.dumps(
                    context["failed_operation"]
                )
                + "\nEngineering error:\n"
                + json.dumps(context["error"])
            )

            execution = self.execute_tool_request(
                repair_prompt,
                context["base_plan"],
                repair_mode=True
            )

            if execution is not None:

                return execution["final_plan"]

        print("\nMODE: STANDARD CORRECTION")

        return self.plan_generator(
            prompt,
            feedback
        )

    def create(self, prompt):

        self.tool_history = []

        agent = CADAgent(
            generator=self.generate,
            max_attempts=self.max_attempts
        )

        agent.extractor = self.extractor
        agent.verifier = self.verifier

        report = agent.run(prompt)

        report["agent_version"] = "V3"
        report["mode"] = "create"
        report["rag_enabled"] = False

        report["tool_history"] = deepcopy(
            self.tool_history
        )

        return report

    def modify(
        self,
        prompt,
        base_plan,
        boss_plan=None
    ):

        self.tool_history = []

        execution = self.execute_tool_request(
            prompt,
            base_plan,
            boss_plan
        )

        if execution is None:

            return {
                "agent_version": "V3",
                "mode": "modify",
                "success": False,
                "status": "failed",
                "execution_success": False,
                "candidate_plan": None,
                "tool_history": deepcopy(
                    self.tool_history
                )
            }

        return {
            "agent_version": "V3",
            "mode": "modify",
            "success": False,
            "status": "unverified",
            "execution_success": True,
            "candidate_plan": execution["final_plan"],
            "execution": execution,
            "tool_history": deepcopy(
                self.tool_history
            ),
            "message": (
                "Execution succeeded. Independent "
                "requirement verification is still needed."
            )
        }
