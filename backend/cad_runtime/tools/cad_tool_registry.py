
import json

from copy import deepcopy

from ..tools.cad_calculator import CADCalculator
from ..geometry.geometry_engine import GeometryEngine
from ..geometry.geometry_inspector import GeometryInspector
from ..tools.placement_solver import PlacementSolver
from ..tools.through_cut_solver import ThroughCutSolver
from ..execution.execution_feedback import ExecutionFeedback
from ..validation.requirement_checker import RequirementChecker
from ..validation.plan_repair import validate_plan


class CADToolRegistry:

    def __init__(self):

        self.calculator = CADCalculator()
        self.inspector = GeometryInspector()
        self.placement = PlacementSolver()
        self.cutter = ThroughCutSolver()
        self.feedback = ExecutionFeedback()
        self.requirements = RequirementChecker()

        self.tools = {
            "calculate": self.calculator.calculate,
            "inspect_geometry": self.inspect_geometry,
            "place_on_top": self.place_on_top,
            "cylindrical_cut": self.cylindrical_cut,
            "rectangular_cut": self.rectangular_cut,
            "execute_plan": self.execute_plan,
            "check_requirements": self.check_requirements
        }

    def list_tools(self):

        return list(self.tools.keys())

    @staticmethod
    def build_shape(plan):

        validate_plan(plan)

        return GeometryEngine().execute(
            deepcopy(plan)
        )

    def inspect_geometry(self, plan):

        shape = self.build_shape(plan)

        return self.inspector.inspect(shape)

    def place_on_top(
        self,
        reference_plan,
        target_plan,
        x=None,
        y=None,
        overlap=0.0
    ):

        reference = self.build_shape(reference_plan)
        target = self.build_shape(target_plan)

        return self.placement.place_on_top(
            reference=reference,
            target=target,
            x=x,
            y=y,
            overlap=overlap
        )

    def cylindrical_cut(
        self,
        plan,
        cutter_id,
        diameter,
        x=0,
        y=0,
        margin=1.0
    ):

        shape = self.build_shape(plan)

        result = self.cutter.cylindrical_cut(
            shape=shape,
            target_id=plan["result"],
            cutter_id=cutter_id,
            diameter=diameter,
            x=x,
            y=y,
            margin=margin
        )

        updated_plan = deepcopy(plan)

        updated_plan["operations"].extend(
            result["operations"]
        )

        validate_plan(updated_plan)

        result["updated_plan"] = updated_plan

        return result

    def rectangular_cut(
        self,
        plan,
        cutter_id,
        length,
        width,
        x=0,
        y=0,
        margin=1.0
    ):

        shape = self.build_shape(plan)

        result = self.cutter.rectangular_cut(
            shape=shape,
            target_id=plan["result"],
            cutter_id=cutter_id,
            length=length,
            width=width,
            x=x,
            y=y,
            margin=margin
        )

        updated_plan = deepcopy(plan)

        updated_plan["operations"].extend(
            result["operations"]
        )

        validate_plan(updated_plan)

        result["updated_plan"] = updated_plan

        return result

    def execute_plan(self, plan):

        return self.feedback.execute(
            plan,
            trace=True
        )

    def check_requirements(
        self,
        plan,
        requirements
    ):

        execution = self.feedback.execute(
            plan,
            trace=True
        )

        return self.requirements.check(
            execution,
            requirements
        )

    def call(self, tool_name, arguments):

        response = {
            "tool": tool_name,
            "success": False,
            "result": None,
            "error": None
        }

        try:

            if not isinstance(tool_name, str):
                raise ValueError("Invalid tool name")

            if tool_name not in self.tools:
                raise ValueError(
                    f"Unknown tool: {tool_name}"
                )

            if not isinstance(arguments, dict):
                raise ValueError(
                    "Arguments must be a dictionary"
                )

            function = self.tools[tool_name]

            result = function(
                **deepcopy(arguments)
            )

            # Ensure the result is JSON serializable.
            json.dumps(result, allow_nan=False)

            response["success"] = True
            response["result"] = result

        except Exception as error:

            response["error"] = {
                "type": type(error).__name__,
                "message": str(error)
            }

        return response
