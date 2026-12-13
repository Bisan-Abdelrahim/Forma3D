import json
import os
import unittest
from unittest.mock import MagicMock, patch

from backend import cad_preview as preview
from backend.cad_runtime.agent.cad_agent_v34 import (
    CADAgentV34,
    GeometryFeatureVerifierV34,
    RequirementExtractorV34,
)
from backend.cad_runtime.exporters.stl_exporter import STLExporter
from backend.cad_runtime.geometry.operation_registry import (
    OPERATIONS,
    build_plan_schema,
    build_tool_plan_schema,
)
from backend.cad_runtime.validation.plan_repair import repair_plan, validate_plan


def _mock_http_response(content, status=200):
    resp = MagicMock()
    resp.__enter__.return_value = resp
    resp.status = status
    resp.read.return_value = (
        json.dumps({"choices": [{"message": {"content": content}}]}).encode("utf-8")
        if status == 200
        else b'{"error":"bad request"}'
    )
    return resp


class ConstrainedSchemaAndClientTests(unittest.TestCase):
    def test_strict_plan_schema_covers_all_20_ops_and_excludes_position(self):
        schema = build_plan_schema(allow_position=False)
        op_variants = schema["anyOf"][0]["properties"]["operations"]["items"]["anyOf"]
        schema_op_names = {next(iter(v["properties"].keys())) for v in op_variants}
        self.assertEqual(schema_op_names, set(OPERATIONS.keys()))
        self.assertEqual(len(schema_op_names), 20)

        for variant in op_variants:
            op_name, spec = next(iter(variant["properties"].items()))
            self.assertNotIn("position", spec["properties"], f"position leaked into {op_name}")
            self.assertFalse(spec["additionalProperties"])

        # Tool plan schema covers all 4 engineering tools
        tool_schema = build_tool_plan_schema()
        tool_names = {
            item["properties"]["tool"]["const"]
            for item in tool_schema["properties"]["steps"]["items"]["anyOf"]
        }
        self.assertEqual(tool_names, {"calculate", "cylindrical_cut", "rectangular_cut", "place_on_top"})

    def test_client_sends_json_schema_and_falls_back_gracefully_on_http_400(self):
        with patch.dict(
            os.environ,
            {
                "FORMA3D_MODEL_URL": "http://127.0.0.1:8091/v1/chat/completions",
                "FORMA3D_MODEL_ID": "forma3d-stage3",
            },
            clear=True,
        ), patch.object(preview.http.client, "HTTPConnection") as conn_cls:
            conn = conn_cls.return_value
            conn.getresponse.side_effect = [
                _mock_http_response("", status=400),
                _mock_http_response('{"operations":[{"create_box":{"id":"b","length":10,"width":10,"height":10}}],"result":"b"}', status=200),
            ]
            client = preview.Stage3Client()
            self.assertTrue(client.use_json_schema)
            out = client.complete(
                "sys",
                "usr",
                response_schema=build_plan_schema(allow_position=False),
                schema_name="cad_plan",
            )
            self.assertIn("create_box", out)
            self.assertFalse(client.use_json_schema)
            self.assertEqual(conn.request.call_count, 2)
            first_body = json.loads(conn.request.call_args_list[0].kwargs["body"])
            second_body = json.loads(conn.request.call_args_list[1].kwargs["body"])
            self.assertEqual(first_body["response_format"]["type"], "json_schema")
            self.assertNotIn("response_format", second_body)


class StructuralPlanRepairTests(unittest.TestCase):
    def test_repair_plan_normalizes_position_and_result_safely(self):
        with_pos = {
            "operations": [
                {"create_box": {"id": "body", "length": 80, "width": 60, "height": 10}},
                {"create_cylinder": {"id": "c", "radius": 6, "height": 12, "position": [15, 0, 0]}},
                {"subtract": {"target": "body", "tool": "c"}},
            ],
            "result": {"id": "body"},
        }
        repaired, repairs = repair_plan(with_pos)
        self.assertIn("unwrapped_result_id", repairs)
        self.assertIn("converted_position_to_move", repairs)
        self.assertTrue(validate_plan(repaired))
        self.assertEqual(repaired["result"], "body")
        self.assertEqual(
            repaired["operations"][2],
            {"move": {"target": "c", "offset": [15, 0, 0]}},
        )

    def test_repair_plan_preserves_error_object(self):
        err = {"error": "Hole exceeds plate width"}
        repaired, repairs = repair_plan(err)
        self.assertEqual(repaired, err)
        self.assertEqual(repairs, [])


class GeneralizedExtractionVerificationAndRepairTests(unittest.TestCase):
    def setUp(self):
        self.extractor = RequirementExtractorV34()
        self.verifier = GeometryFeatureVerifierV34()
        self.exporter = STLExporter()

    def test_extracts_diverse_supported_prompts_and_rejects_unrecognized_clauses(self):
        supported_prompts = [
            "Create a centered plate measuring 80 x 60 x 10 mm. Drill a vertical through-hole of diameter 12 mm at the center.",
            "Create a centered plate measuring 80 x 60 x 10 mm. Drill a vertical through-hole of diameter 12 mm at X=15, Y=0.",
            "Make a 90 x 50 x 8 mm plate with two 8 mm vertical through-holes at X=-20, Y=0 and X=20, Y=0.",
            "Create a centered plate measuring 80 x 60 x 8 mm with a 2x2 rectangular hole pattern of diameter 6 mm, edge_offset_x 10 mm and edge_offset_y 10 mm.",
            "Create a 70 x 50 x 10 mm plate. Bevel its top edges by 2 mm. Cut a rectangular through-slot measuring 18 x 6 mm at X=0, Y=0.",
            "Create a cylinder with radius 15 mm and height 40 mm.",
            "Create a sphere of radius 12 mm.",
            "Create a cone with bottom radius 15 mm, top radius 5 mm, and height 25 mm.",
            "Create a rectangular solid named body measuring 80 x 60 x 10 mm, centered at the origin. Create a cylinder named cutter with radius 6 mm and height 20 mm. Move the cutter by [15, 0, 0] mm. Subtract the cutter from the body. Return the body as the final solid.",
        ]
        for prompt in supported_prompts:
            with self.subTest(prompt=prompt):
                extracted = self.extractor.extract(prompt)
                self.assertEqual(extracted["status"], "extracted")

        # Unrecognized additional requirement must NOT be silently dropped!
        unrecognized = self.extractor.extract(
            "Create a centered plate measuring 80 x 60 x 10 mm. Engrave serial number 42 on the top face."
        )
        self.assertEqual(unrecognized["status"], "unsupported")

    def test_invalid_requirements_are_rejected_without_altering_dimensions(self):
        invalid_prompts = [
            # Hole extends outside plate bounds
            "Create a centered plate measuring 80 x 60 x 10 mm. Drill a vertical through-hole of diameter 12 mm at X=38, Y=0.",
            # Wall too thick for container
            "Make an open-top container measuring 40 x 20 x 20 mm with 12 mm walls and a 4 mm floor.",
            # Pattern count below 2
            "Create a centered plate measuring 80 x 60 x 10 mm with a 1x1 rectangular hole pattern of diameter 8 mm, edge_offset_x 15 mm and edge_offset_y 10 mm.",
            # Chamfer larger than thickness
            "Make a 80 x 50 x 4 mm plate. First bevel its four top perimeter edges by 5 mm.",
            # Overlapping holes
            "Make a 80 x 50 x 10 mm plate with two 12 mm vertical through-holes at X=0, Y=0 and X=5, Y=0.",
        ]
        for prompt in invalid_prompts:
            with self.subTest(prompt=prompt):
                extracted = self.extractor.extract(prompt)
                self.assertEqual(extracted["status"], "invalid_requirements")

                called = []
                agent = CADAgentV34(
                    plan_generator=lambda p, f: called.append(p),
                    tool_generator=lambda m: '{"steps":[]}',
                )
                report = agent.create(prompt)
                self.assertFalse(report["success"])
                self.assertEqual(report["status"], "invalid_requirements")
                self.assertEqual(len(called), 0)

    def test_recovers_offcenter_hole_from_centered_hole_and_pattern_mistakes(self):
        prompt = (
            "Create a centered plate measuring 80 x 60 x 10 mm. "
            "Drill a vertical through-hole of diameter 12 mm at X=15, Y=0."
        )
        wrong_plans = [
            {
                "operations": [
                    {"create_box": {"id": "body", "length": 80, "width": 60, "height": 10}},
                    {"through_hole": {"target": "body", "diameter": 12, "location": "center"}},
                ],
                "result": "body",
            },
            {
                "operations": [
                    {"create_box": {"id": "body", "length": 80, "width": 60, "height": 10}},
                    {
                        "rectangular_hole_pattern": {
                            "target": "body",
                            "diameter": 12,
                            "count_x": 1,
                            "count_y": 1,
                            "edge_offset_x": 15,
                            "edge_offset_y": 0,
                        }
                    },
                ],
                "result": "body",
            },
        ]
        for bad_plan in wrong_plans:
            with self.subTest(bad_op=list(bad_plan["operations"][1].keys())[0]):
                agent = CADAgentV34(
                    plan_generator=lambda _p, _f, bp=bad_plan: bp,
                    tool_generator=lambda _m: '{"steps":[]}',
                )
                report = agent.create(prompt)
                self.assertTrue(report["success"])
                self.assertEqual(report["status"], "verified")
                self.assertEqual(report["attempt_count"], 2)
                mesh_resp = preview._create_mesh_response(self.exporter, report["final_plan"])
                self.assertTrue(mesh_resp["mesh_validation"]["success"])

    def test_recovers_complex_chamfer_slot_hole_even_after_attempt1_json_error(self):
        prompt = (
            "Make a 80 x 50 x 10 mm plate. "
            "First bevel its four top perimeter edges by 2 mm. "
            "Cut a rectangular through-slot measuring 20 x 8 mm at X=-15, Y=0. "
            "Also drill a vertical hole of diameter 10 mm at X=20, Y=0."
        )

        def failing_attempt1(_p, _f):
            raise ValueError("Malformed JSON (Extra data: line 1 column 329)")

        agent = CADAgentV34(
            plan_generator=failing_attempt1,
            tool_generator=lambda _m: '{"steps":[]}',
        )
        report = agent.create(prompt)
        self.assertTrue(report["success"])
        self.assertEqual(report["status"], "verified")
        self.assertEqual(report["attempt_count"], 2)
        mesh_resp = preview._create_mesh_response(self.exporter, report["final_plan"])
        self.assertTrue(mesh_resp["mesh_validation"]["success"])

    def test_duplicate_plan_detection_and_actionable_feedback(self):
        prompt = (
            "Create a centered plate measuring 80 x 60 x 10 mm. "
            "Drill a vertical through-hole of diameter 12 mm at X=15, Y=0."
        )
        centered_plan = {
            "operations": [
                {"create_box": {"id": "body", "length": 80, "width": 60, "height": 10}},
                {"through_hole": {"target": "body", "diameter": 12, "location": "center"}},
            ],
            "result": "body",
        }
        seen_feedback = []

        def stubborn_generator(_p, fb):
            seen_feedback.append(fb)
            return centered_plan

        # With deterministic repair disabled, CADAgent must detect duplicate plans and emit actionable feedback
        agent = CADAgentV34(
            plan_generator=stubborn_generator,
            tool_generator=lambda _m: '{"steps":[]}',
            enable_deterministic_repair=False,
        )
        report = agent.create(prompt)
        self.assertFalse(report["success"])
        self.assertEqual(report["status"], "attempt_limit_reached")
        # Attempt 2 is flagged as duplicate without re-executing Build123d
        self.assertIsNone(report["attempts"][1]["execution"])
        self.assertIn("Duplicate failed plan", report["attempts"][1]["errors"][0])
        self.assertTrue(seen_feedback[2]["duplicate_plan_detected"])

        # Actionable feedback must diagnose both off-center through_hole and duplicate repetition
        msg_attempt2 = preview._correction_message(prompt, seen_feedback[1])
        self.assertIn("through_hole ONLY drills at the center", msg_attempt2)
        self.assertIn("create_cylinder", msg_attempt2)
        msg_attempt3 = preview._correction_message(prompt, seen_feedback[2])
        self.assertIn("repeated an identical failing plan", msg_attempt3)

    def test_model_error_json_rejects_unsupported_and_recovers_supported(self):
        # Unsupported prompt: model returns {"error": ...} -> rejected immediately on attempt 1
        unsupported_prompt = "Create a helical M8 screw thread of pitch 1.25 mm."
        agent = CADAgentV34(
            plan_generator=lambda _p, _f: {"error": "Helical threads are not supported."},
            tool_generator=lambda _m: '{"steps":[]}',
        )
        report = agent.create(unsupported_prompt)
        self.assertFalse(report["success"])
        self.assertEqual(report["status"], "rejected_unsupported")
        self.assertEqual(report["attempt_count"], 1)

        # Supported prompt falsely refused on attempt 1 -> recovered on attempt 2
        supported_prompt = "Create a centered plate measuring 60 x 40 x 8 mm. Drill a vertical through-hole of diameter 10 mm at X=10, Y=0."
        agent2 = CADAgentV34(
            plan_generator=lambda _p, _f: {"error": "Cannot place off-center hole."},
            tool_generator=lambda _m: '{"steps":[]}',
        )
        report2 = agent2.create(supported_prompt)
        self.assertTrue(report2["success"])
        self.assertEqual(report2["status"], "verified")
        self.assertEqual(report2["attempt_count"], 2)


if __name__ == "__main__":
    unittest.main()
