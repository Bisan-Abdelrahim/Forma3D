
from copy import deepcopy

from ..agent.compound_verification import AdvancedCADAgent


class ToolAssistedCADAgent(AdvancedCADAgent):

    def __init__(self, *args, **kwargs):

        super().__init__(*args, **kwargs)

        self.compound_repair_history = []

    @staticmethod
    def recover_compound_base(plan, requirements):

        if not isinstance(plan, dict):
            return None

        operations = plan.get("operations", [])

        if not isinstance(operations, list):
            return None

        if len(operations) < 2:
            return None

        first = operations[0]
        second = operations[1]

        if not isinstance(first, dict):
            return None

        if not isinstance(second, dict):
            return None

        if set(first) != {"create_box"}:
            return None

        if set(second) != {"chamfer"}:
            return None

        box = first["create_box"]
        chamfer = second["chamfer"]

        if not isinstance(box, dict):
            return None

        if not isinstance(chamfer, dict):
            return None

        if set(box) != {
            "id", "length", "width", "height"
        }:
            return None

        body_id = box["id"]

        if not isinstance(body_id, str):
            return None

        if not body_id:
            return None

        expected_plate = requirements["plate"]

        for key in ["length", "width", "height"]:

            if type(box[key]) not in (int, float):
                return None

            if box[key] != expected_plate[key]:
                return None

        if set(chamfer) != {
            "target", "distance", "edges"
        }:
            return None

        if chamfer["target"] != body_id:
            return None

        expected_chamfer = requirements["chamfer"]

        if chamfer["distance"] != expected_chamfer["distance"]:
            return None

        # Preserve the base and correct only the
        # explicitly requested chamfer selector.

        base_plan = {
            "operations": [
                deepcopy(first),
                deepcopy(second)
            ],
            "result": body_id
        }

        repairs = []

        if chamfer["edges"] != expected_chamfer["edges"]:

            base_plan["operations"][1][
                "chamfer"
            ]["edges"] = expected_chamfer["edges"]

            repairs.append({
                "type": "chamfer_selector_correction",
                "before": chamfer["edges"],
                "after": expected_chamfer["edges"]
            })

        return {
            "base_plan": base_plan,
            "repairs": repairs
        }

    def repair_compound(self, prompt, feedback):

        requirements = self.extractor.extract(prompt)

        if requirements.get("status") != "extracted":
            return None

        if (
            requirements.get("design_type")
            != "chamfered_plate_with_cuts"
        ):
            return None

        recovered = self.recover_compound_base(
            feedback.get("previous_plan"),
            requirements
        )

        if recovered is None:
            return None

        base_plan = recovered["base_plan"]

        # Validate recovered geometry before reuse.

        validation = self.controller.registry.call(
            "execute_plan",
            {"plan": base_plan}
        )

        if not validation["success"]:
            return None

        if not validation["result"]["success"]:
            return None

        slot = requirements["slot"]
        hole = requirements["hole"]

        # All parameters are extracted from
        # the original user request.
        # No evaluation reference plan is used.

        remaining_request = (
            "The existing plate is already created "
            "and its top perimeter is chamfered. "
            "Preserve this geometry. "
            f"Cut a rectangular through-slot "
            f"measuring {slot['length']} x "
            f"{slot['width']} mm at "
            f"X={slot['x']}, Y={slot['y']}. "
            f"Then drill a vertical through-hole "
            f"of diameter {hole['diameter']} mm "
            f"at X={hole['x']}, Y={hole['y']}. "
            "Use engineering cutting tools. "
            "Both cuts must pass through "
            "the entire plate thickness. "
            "Do not recreate the plate."
        )

        entry = {
            "base_plan": base_plan,
            "repairs": recovered["repairs"],
            "remaining_request": remaining_request,
            "execution_success": False
        }

        self.compound_repair_history.append(entry)

        print("\nMODE: COMPOUND TOOL-ASSISTED REPAIR")

        print("BASE REPAIRS:", recovered["repairs"])

        execution = self.execute_tool_request(
            remaining_request,
            base_plan,
            boss_plan=None
        )

        if execution is None:

            entry["error"] = "Tool execution failed"

            return None

        entry["execution_success"] = True

        entry["tool_trace"] = execution["tool_trace"]

        return execution["final_plan"]

    def generate(self, prompt, feedback):

        if isinstance(feedback, dict):

            repaired = self.repair_compound(
                prompt,
                feedback
            )

            if repaired is not None:

                # The parent CADAgent performs
                # complete geometry verification.

                return repaired

        return super().generate(
            prompt,
            feedback
        )

    def create(self, prompt):

        self.compound_repair_history = []

        report = super().create(prompt)

        report["agent_version"] = "V3.3"

        report["compound_repair_history"] = deepcopy(
            self.compound_repair_history
        )

        return report

    def modify(self, prompt, base_plan, boss_plan=None):

        report = super().modify(
            prompt,
            base_plan,
            boss_plan
        )

        report["agent_version"] = "V3.3"

        return report
