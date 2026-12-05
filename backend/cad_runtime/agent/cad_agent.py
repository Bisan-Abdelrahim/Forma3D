
import json

from copy import deepcopy

from ..tools.cad_tool_registry import CADToolRegistry
from ..validation.requirement_extractor import RequirementExtractor
from ..validation.geometry_feature_verifier import GeometryFeatureVerifier


class CADAgent:

    def __init__(self, generator, max_attempts=3):

        if not callable(generator):
            raise ValueError("Generator must be callable")

        if type(max_attempts) is not int or max_attempts < 1:
            raise ValueError("Invalid number of attempts")

        self.generator = generator
        self.max_attempts = max_attempts

        self.registry = CADToolRegistry()
        self.extractor = RequirementExtractor()
        self.verifier = GeometryFeatureVerifier()

    @staticmethod
    def parse_plan(raw):

        if isinstance(raw, str):
            plan = json.loads(raw)

        elif isinstance(raw, dict):
            plan = deepcopy(raw)

        else:
            raise ValueError("Invalid generator output")

        if not isinstance(plan, dict):
            raise ValueError("Plan must be a JSON object")

        return plan

    def run(self, prompt):

        if not isinstance(prompt, str) or not prompt.strip():
            raise ValueError("Prompt must not be empty")

        extracted = self.extractor.extract(prompt)

        result = {
            "success": False,
            "status": "failed",
            "prompt": prompt,
            "requirements": extracted,
            "final_plan": None,
            "candidate_plan": None,
            "attempt_count": 0,
            "attempts": []
        }

        correction_feedback = None

        for number in range(1, self.max_attempts + 1):

            attempt = {
                "attempt": number,
                "plan": None,
                "execution": None,
                "verification": None,
                "errors": [],
                "status": "pending"
            }

            result["attempts"].append(attempt)
            result["attempt_count"] = number

            print(f"\nAGENT ATTEMPT {number}")

            try:

                raw = self.generator(
                    prompt,
                    deepcopy(correction_feedback)
                )

                plan = self.parse_plan(raw)

                attempt["plan"] = plan

            except Exception as error:

                attempt["status"] = "failed"

                attempt["errors"].append(
                    f"Generation error: {error}"
                )

                correction_feedback = {
                    "previous_plan": None,
                    "errors": attempt["errors"]
                }

                continue

            # Execute and inspect the generated plan.

            tool_response = self.registry.call(
                "execute_plan",
                {"plan": plan}
            )

            if not tool_response["success"]:

                attempt["status"] = "failed"

                attempt["errors"].append(
                    tool_response["error"]
                )

                correction_feedback = {
                    "previous_plan": plan,
                    "errors": attempt["errors"]
                }

                continue

            execution = tool_response["result"]

            attempt["execution"] = execution

            if not execution["success"]:

                attempt["status"] = "failed"

                attempt["errors"].extend(
                    execution["errors"]
                )

                correction_feedback = {
                    "previous_plan": plan,
                    "errors": attempt["errors"],
                    "execution": execution
                }

                continue

            # Save the executable candidate.

            result["candidate_plan"] = deepcopy(plan)

            # Unsupported requirements must not
            # be reported as successfully verified.

            if extracted["status"] != "extracted":

                attempt["status"] = "unverified"

                result["status"] = "unverified"

                return result

            # Verify the final geometry independently.

            try:

                shape = self.registry.build_shape(plan)

                verification = self.verifier.verify(
                    shape,
                    extracted
                )

                attempt["verification"] = verification

            except Exception as error:

                attempt["status"] = "failed"

                attempt["errors"].append(
                    f"Verification error: {error}"
                )

                correction_feedback = {
                    "previous_plan": plan,
                    "errors": attempt["errors"]
                }

                continue

            if verification["success"]:

                attempt["status"] = "passed"

                result["success"] = True
                result["status"] = "verified"

                result["final_plan"] = deepcopy(plan)

                return result

            # Send verification failures back
            # to the generator for correction.

            attempt["status"] = "failed"

            attempt["errors"].append(
                "Geometry does not satisfy all "
                "verified user requirements."
            )

            correction_feedback = {
                "previous_plan": plan,
                "errors": attempt["errors"],
                "verification": verification
            }

        result["status"] = "attempt_limit_reached"

        return result
