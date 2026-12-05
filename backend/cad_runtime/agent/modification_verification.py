
import re
import math

from build123d import Box, Cylinder, Pos

from ..tools.cad_tool_registry import CADToolRegistry
from ..geometry.geometry_inspector import GeometryInspector

from ..agent.unified_cad_agent import UnifiedCADAgent


NUMBER = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)"


class ModificationVerifier:

    def __init__(self, tolerance=0.001):

        self.tolerance = tolerance
        self.registry = CADToolRegistry()

    @staticmethod
    def extract_primitive(plan, operation):

        if not isinstance(plan, dict):
            return None

        operations = plan.get("operations", [])

        if len(operations) != 1:
            return None

        params = operations[0].get(operation)

        if not isinstance(params, dict):
            return None

        if params.get("id") != plan.get("result"):
            return None

        required = {
            "create_box": {
                "id", "length", "width", "height"
            },
            "create_cylinder": {
                "id", "radius", "height"
            }
        }

        if set(params) != required[operation]:
            return None

        for key, value in params.items():

            if key == "id":
                continue

            if (
                type(value) not in (int, float)
                or not math.isfinite(value)
                or value <= 0
            ):
                return None

        return params

    def extract(self, prompt, base_plan, boss_plan=None):

        unsupported = {
            "status": "unsupported",
            "message": (
                "Modification requirements are "
                "not supported by this verifier."
            )
        }

        base = self.extract_primitive(
            base_plan,
            "create_box"
        )

        if base is None:
            return unsupported

        L = base["length"]
        W = base["width"]
        H = base["height"]

        slot_pattern = (
            rf"Cut a rectangular through-slot "
            rf"measuring ({NUMBER}) x ({NUMBER}) mm "
            rf"at X=({NUMBER}), Y=({NUMBER}) "
            rf"in the existing plate\."
        )

        compound_pattern = (
            rf"Drill a vertical through-hole with "
            rf"radius ({NUMBER}) mm at "
            rf"X=({NUMBER}), Y=({NUMBER})\.\s*"
            rf"Then place and join the existing "
            rf"cylindrical boss on top of the plate "
            rf"at X=({NUMBER}), Y=({NUMBER}), "
            rf"with ({NUMBER}) mm overlap\."
        )

        slot_match = re.fullmatch(
            slot_pattern,
            prompt.strip(),
            flags=re.IGNORECASE
        )

        compound_match = re.fullmatch(
            compound_pattern,
            prompt.strip(),
            flags=re.IGNORECASE
        )

        requirements = {
            "status": "extracted",
            "base": {
                "length": L,
                "width": W,
                "height": H
            }
        }

        if slot_match:

            if boss_plan is not None:
                return unsupported

            length, width, x, y = map(
                float,
                slot_match.groups()
            )

            if not all(
                math.isfinite(v)
                for v in [length, width, x, y]
            ):
                return unsupported

            if (
                min(length, width) <= 0
                or abs(x) + length / 2 >= L / 2
                or abs(y) + width / 2 >= W / 2
            ):
                return unsupported

            requirements.update({
                "design_type": "rectangular_slot",
                "slot": {
                    "length": length,
                    "width": width,
                    "x": x,
                    "y": y
                }
            })

            return requirements

        if compound_match:

            boss = self.extract_primitive(
                boss_plan,
                "create_cylinder"
            )

            if boss is None:
                return unsupported

            radius, x, y, bx, by, overlap = map(
                float,
                compound_match.groups()
            )

            br = boss["radius"]
            bh = boss["height"]

            if not all(
                math.isfinite(v)
                for v in [
                    radius, x, y,
                    bx, by, overlap
                ]
            ):
                return unsupported

            if (
                radius <= 0
                or abs(x) + radius >= L / 2
                or abs(y) + radius >= W / 2
                or abs(bx) + br >= L / 2
                or abs(by) + br >= W / 2
                or not 0 < overlap < min(H, bh)
                or math.hypot(x - bx, y - by)
                    <= radius + br
            ):
                return unsupported

            requirements.update({
                "design_type": "hole_and_boss",
                "hole": {
                    "radius": radius,
                    "x": x,
                    "y": y
                },
                "boss": {
                    "radius": br,
                    "height": bh,
                    "x": bx,
                    "y": by,
                    "overlap": overlap
                }
            })

            return requirements

        return unsupported

    @staticmethod
    def volume_of(shape):

        if shape is None:
            return 0.0

        if isinstance(shape, (list, tuple)):

            return sum(
                ModificationVerifier.volume_of(s)
                for s in shape
            )

        return float(shape.volume)

    def build_reference(self, requirements):

        base = requirements["base"]

        L = base["length"]
        W = base["width"]
        H = base["height"]

        expected = Box(L, W, H)

        if requirements["design_type"] == "rectangular_slot":

            slot = requirements["slot"]

            cutter = Pos(
                slot["x"],
                slot["y"],
                0
            ) * Box(
                slot["length"],
                slot["width"],
                H + 2
            )

            return expected - cutter

        if requirements["design_type"] == "hole_and_boss":

            hole = requirements["hole"]
            boss = requirements["boss"]

            cutter = Pos(
                hole["x"],
                hole["y"],
                0
            ) * Cylinder(
                hole["radius"],
                H + 2
            )

            expected = expected - cutter

            boss_z = (
                H / 2
                + boss["height"] / 2
                - boss["overlap"]
            )

            target = Pos(
                boss["x"],
                boss["y"],
                boss_z
            ) * Cylinder(
                boss["radius"],
                boss["height"]
            )

            return expected + target

        raise ValueError("Unsupported design type")

    def verify(
        self,
        prompt,
        base_plan,
        candidate_plan,
        boss_plan=None
    ):

        requirements = self.extract(
            prompt,
            base_plan,
            boss_plan
        )

        if requirements["status"] != "extracted":

            return {
                "success": False,
                "status": "unsupported",
                "requirements": requirements
            }

        expected = self.build_reference(
            requirements
        )

        actual = self.registry.build_shape(
            candidate_plan
        )

        geometry = GeometryInspector().inspect(
            actual
        )

        actual_volume = self.volume_of(actual)

        expected_volume = self.volume_of(expected)

        shared = self.volume_of(
            actual & expected
        )

        union = (
            actual_volume
            + expected_volume
            - shared
        )

        missing = max(
            0, expected_volume - shared
        )

        extra = max(
            0, actual_volume - shared
        )

        expected_geometry = (
            GeometryInspector().inspect(expected)
        )

        checks = {
            "valid_geometry": geometry["is_valid"],

            "single_solid": (
                geometry["solid_count"] == 1
            ),

            "correct_dimensions": all(
                abs(
                    geometry["dimensions"][axis]
                    - expected_geometry["dimensions"][axis]
                ) <= self.tolerance
                for axis in ["x", "y", "z"]
            ),

            "correct_volume": (
                abs(actual_volume - expected_volume)
                <= self.tolerance
            ),

            "geometry_match": (
                missing <= self.tolerance
                and extra <= self.tolerance
            )
        }

        success = all(checks.values())

        return {
            "success": success,
            "status": (
                "verified" if success
                else "verification_failed"
            ),
            "requirements": requirements,
            "checks": checks,
            "geometry": geometry,
            "material_comparison": {
                "strict_iou": (
                    shared / union if union > 0 else 0
                ),
                "actual_volume": actual_volume,
                "expected_volume": expected_volume,
                "missing_material": missing,
                "extra_material": extra
            }
        }


class VerifiedCADAgent(UnifiedCADAgent):

    def __init__(self, *args, **kwargs):

        super().__init__(*args, **kwargs)

        self.modification_verifier = (
            ModificationVerifier()
        )

    def modify(
        self,
        prompt,
        base_plan,
        boss_plan=None
    ):

        report = super().modify(
            prompt,
            base_plan,
            boss_plan
        )

        report["agent_version"] = "V3.1"
        report["final_plan"] = None

        if not report["execution_success"]:
            return report

        try:

            verification = (
                self.modification_verifier.verify(
                    prompt,
                    base_plan,
                    report["candidate_plan"],
                    boss_plan
                )
            )

        except Exception as error:

            report["status"] = "verification_error"
            report["success"] = False
            report["verification_error"] = str(error)

            return report

        report["verification"] = verification

        if verification["status"] == "unsupported":

            report["status"] = "unverified"
            report["success"] = False

            return report

        report["success"] = verification["success"]

        report["status"] = verification["status"]

        if report["success"]:

            report["final_plan"] = (
                report["candidate_plan"]
            )

            report["message"] = (
                "Modification independently verified."
            )

        else:

            report["message"] = (
                "Geometry does not satisfy "
                "the modification requirements."
            )

        return report
