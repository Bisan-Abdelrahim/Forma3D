import json
import os
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

from backend import cad_preview as preview


PLAN = {"operations": [{"create_sphere": {"id": "part", "radius": 9}}], "result": "part"}
VERIFIED = {"status": "verified", "success": True, "final_plan": PLAN}


def model_response(content, status=200):
    response = MagicMock()
    response.__enter__.return_value = response
    response.status = status
    response.read.return_value = json.dumps({"choices": [{"message": {"content": content}}]}).encode()
    return response


class Stage3PreviewTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "FORMA3D_MODEL_URL": "https://model.example/v1/chat/completions",
            "FORMA3D_MODEL_ID": "stage3-alias",
            "FORMA3D_MODEL_API_KEY": "test-key",
        }, clear=True))
        connection = self.enterContext(patch.object(preview.http.client, "HTTPSConnection"))
        self.connection = connection.return_value
        self.agent = Mock()
        self.agent.parse_json = json.loads
        self.export = Mock()
        self.enterContext(patch.object(preview, "_load_cad_runtime",
                                       return_value=(self.agent, "tool instructions", self.export)))

    def test_callbacks_and_verified_export(self):
        incomplete_plan = {"operations": PLAN["operations"]}
        self.connection.getresponse.side_effect = [
            model_response(json.dumps(incomplete_plan)), model_response(json.dumps(PLAN)), model_response('{"steps":[]}'),
        ]
        instruction = "Test instruction"
        feedback = {"errors": ["Invalid root structure"], "previous_plan": incomplete_plan}

        def run_callbacks(prompt):
            callbacks = self.agent.call_args.kwargs
            self.assertEqual(callbacks["plan_generator"](prompt, None), incomplete_plan)
            self.assertEqual(callbacks["plan_generator"](prompt, feedback), PLAN)
            self.assertEqual(callbacks["tool_generator"]("repair request"), '{"steps":[]}')
            return VERIFIED

        def write_verified(report, output):
            self.assertEqual(report, VERIFIED)
            output.write_bytes(b"exported mesh")
            return {"success": True, "status": "exported"}

        self.agent.return_value.create.side_effect = run_callbacks
        self.export.return_value.export_verified.side_effect = write_verified
        self.assertEqual(preview.create_preview(instruction), b"exported mesh")
        requests = self.connection.request.call_args_list
        payloads = [json.loads(call.kwargs["body"]) for call in requests]
        self.assertEqual(requests[0].args, ("POST", "/v1/chat/completions"))
        self.assertEqual(requests[0].kwargs["headers"]["Authorization"], "Bearer test-key")
        self.assertEqual(payloads[0]["model"], "stage3-alias")
        self.assertEqual(payloads[0]["messages"], [
            {"role": "system", "content": preview.SYSTEM_PROMPT.read_bytes().decode("utf-8")},
            {"role": "user", "content": instruction},
        ])
        self.assertIn("Invalid root structure", payloads[1]["messages"][1]["content"])
        self.assertIn(json.dumps(incomplete_plan), payloads[1]["messages"][1]["content"])
        self.assertEqual(payloads[2]["messages"][0]["content"], "tool instructions")
        output = self.export.return_value.export_verified.call_args.args[1]
        self.assertFalse(Path(output).exists())

    def test_never_publishes_a_candidate_or_failed_export(self):
        self.agent.return_value.create.return_value = {"status": "unverified", "candidate_plan": PLAN}
        with self.assertRaises(preview.PreviewRejected):
            preview.create_preview("Test instruction")
        self.export.assert_not_called()
        self.agent.return_value.create.return_value = VERIFIED
        for exported in [{"success": False}, {"success": True, "status": "mesh_validation_failed"}]:
            with self.subTest(exported=exported):
                self.export.return_value.export_verified.return_value = exported
                with self.assertRaises(preview.PreviewRejected):
                    preview.create_preview("Test instruction")

    def test_rechecks_final_plan_before_export(self):
        self.agent.return_value.create.return_value = {
            **VERIFIED, "final_plan": {"operations": PLAN["operations"], "result": "missing"}
        }
        with self.assertRaises(preview.PreviewRejected):
            preview.create_preview("Test instruction")
        self.export.assert_not_called()

    def test_provider_failure_survives_agent_retries_without_redirect_or_duplicate_request(self):
        self.connection.getresponse.return_value = model_response("", status=307)

        def consume_exception(prompt):
            for _ in range(2):
                with self.assertRaises(preview.PreviewUnavailable):
                    self.agent.call_args.kwargs["plan_generator"](prompt, None)
            return {"success": False, "status": "attempt_limit_reached"}

        self.agent.return_value.create.side_effect = consume_exception
        with self.assertRaisesRegex(preview.PreviewUnavailable, "HTTP 307"):
            preview.create_preview("Test instruction")
        self.connection.request.assert_called_once()
        self.export.assert_not_called()

    def test_validates_configuration_before_calling_provider(self):
        for url in ["http://remote.example/chat", "https://someone:pass@example.org", "file:///secret", ""]:
            with self.subTest(url=url), patch.dict(os.environ, FORMA3D_MODEL_URL=url):
                with self.assertRaises(preview.PreviewUnavailable):
                    preview.create_preview("Test instruction")
        with patch.dict(os.environ, FORMA3D_MODEL_URL="http://127.0.0.1:8000/v1/chat/completions"):
            self.assertEqual(preview.Stage3Client().port, 8000)
        with patch.dict(os.environ, FORMA3D_MODEL_ID=""):
            with self.assertRaises(preview.PreviewUnavailable):
                preview.Stage3Client()
        self.connection.request.assert_not_called()

    def test_rejects_oversized_model_output_and_excessive_plans(self):
        self.connection.getresponse.return_value = model_response("x" * preview.MAX_MODEL_RESPONSE)
        with self.assertRaises(preview.PreviewUnavailable):
            preview.Stage3Client().complete("system", "user")
        with self.assertRaises(ValueError):
            preview._check_plan_cost({"operations": PLAN["operations"] * 65, "result": "part"})
        holes = {"rectangular_hole_pattern": {"target": "part", "diameter": 1, "count_x": 8, "count_y": 8,
                                               "edge_offset_x": 1, "edge_offset_y": 1}}
        with self.assertRaisesRegex(ValueError, "100"):
            preview._check_plan_cost({"operations": PLAN["operations"] + [holes, holes], "result": "part"})

    def test_mesh_format_accepts_geometry_verified_general_prompt_and_rejects_failed_execution(self):
        import numpy as np

        fake_mesh = Mock()
        fake_mesh.vertices = np.array([[0.0, 0.0, 0.0], [10.0, 0.0, 0.0], [0.0, 10.0, 0.0]])
        fake_mesh.faces = np.array([[0, 1, 2]])
        fake_geometry = {"dimensions": {"x": 10.0, "y": 10.0, "z": 5.0}, "volume": 250.0, "solid_count": 1}
        fake_validation = {"success": True, "checks": {"watertight": True}}
        self.export.return_value.mesh_from_shape.return_value = (fake_mesh, fake_geometry, fake_validation)

        # General prompt outside the 5 regex templates: execution succeeded -> accepted for mesh mode.
        self.agent.return_value.create.return_value = {
            "status": "unverified",
            "success": False,
            "candidate_plan": PLAN,
            "attempts": [{"execution": {"success": True}}],
        }
        result = preview.create_preview("Create a sphere of radius 9 mm", output_format="mesh")
        self.assertEqual(result["format"], "indexed-triangular-mesh")
        self.assertEqual(result["verification_level"], "geometry_verified")
        self.assertEqual(result["geometry"]["solid_count"], 1)

        # Still rejects when execution did not succeed.
        self.agent.return_value.create.return_value = {
            "status": "unverified",
            "success": False,
            "candidate_plan": PLAN,
            "attempts": [{"execution": {"success": False}}],
        }
        with self.assertRaises(preview.PreviewRejected):
            preview.create_preview("Bad prompt", output_format="mesh")

    def test_strips_fences_think_blocks_repairs_root_result_and_surfaces_detail(self):
        from backend.cad_runtime.execution.tool_plan_normalizer import normalize_tool_plan

        self.assertEqual(
            preview._extract_json_text("<think>reasoning</think>\n```json\n{\"a\":1}\n```"),
            '{"a":1}',
        )

        # Single tool call gets wrapped into steps cleanly.
        norm = normalize_tool_plan({"tool": "cylindrical_cut", "arguments": {"diameter": 8, "x": 0, "y": 0}})
        self.assertEqual(len(norm["plan"]["steps"]), 1)
        self.assertEqual(norm["plan"]["steps"][0]["tool"], "cylindrical_cut")

        # Failure detail surfaces in PreviewRejected message.
        self.agent.return_value.create.return_value = {
            "status": "attempt_limit_reached",
            "success": False,
            "attempt_count": 3,
            "attempts": [{"attempt": 3, "status": "failed", "errors": ["Generation error: Extra data"]}],
        }
        with self.assertRaisesRegex(preview.PreviewRejected, "Generation error: Extra data"):
            preview.create_preview("Test instruction", output_format="mesh")


class RealBuild123dMeshTests(unittest.TestCase):
    def test_real_build123d_mesh_extraction_is_watertight_and_valid(self):
        from backend.cad_runtime.exporters.stl_exporter import STLExporter

        exporter = STLExporter()
        plans = [
            {
                "operations": [
                    {"create_box": {"id": "plate", "length": 60, "width": 40, "height": 10}},
                    {"through_hole": {"target": "plate", "diameter": 12, "location": "center"}},
                ],
                "result": "plate",
            },
            {
                "operations": [
                    {"create_box": {"id": "tray", "length": 50, "width": 30, "height": 20}},
                    {"hollow_box": {"target": "tray", "wall_thickness": 3, "bottom_thickness": 4}},
                ],
                "result": "tray",
            },
        ]
        for plan in plans:
            response = preview._create_mesh_response(exporter, plan, verification_level="geometry_verified")
            self.assertEqual(response["format"], "indexed-triangular-mesh")
            self.assertEqual(response["units"], "mm")
            self.assertEqual(response["up_axis"], "Z")
            self.assertEqual(response["verification_level"], "geometry_verified")
            self.assertTrue(response["mesh_validation"]["success"])
            self.assertEqual(response["geometry"]["solid_count"], 1)
            self.assertGreater(len(response["vertices"]), 0)
            self.assertGreater(len(response["triangles"]), 0)

    def test_container_drain_repair_recovers_from_intersect_mistake(self):
        from backend.cad_runtime.agent.cad_agent_v34 import CADAgentV34
        from backend.cad_runtime.exporters.stl_exporter import STLExporter

        prompt = (
            "Make an open-top container measuring 50 x 30 x 20 mm "
            "with 3 mm walls and a 4 mm floor. "
            "Cut a vertical drain of diameter 8 mm at X=0 and Y=0 through the floor."
        )
        bad_attempt_1 = {
            "operations": [
                {"create_box": {"id": "body", "length": 50, "width": 30, "height": 20}},
                {"hollow_box": {"target": "body", "wall_thickness": 3, "bottom_thickness": 4}},
                {"create_cylinder": {"id": "drain", "radius": 4, "height": 24}},
                {"place_on_top": {"target": "drain", "reference": "body"}},
                {"intersect": {"target": "body", "tool": "drain"}},
            ],
            "result": "body",
        }

        agent = CADAgentV34(
            plan_generator=lambda _p, _f: bad_attempt_1,
            tool_generator=lambda _m: '{"steps":[]}',
        )
        report = agent.create(prompt)
        self.assertTrue(report["success"])
        self.assertEqual(report["status"], "verified")
        self.assertEqual(report["attempt_count"], 2)

        mesh_resp = preview._create_mesh_response(STLExporter(), report["final_plan"])
        self.assertTrue(mesh_resp["mesh_validation"]["success"])
        self.assertAlmostEqual(mesh_resp["geometry"]["dimensions_mm"]["x"], 50.0, places=2)
        self.assertAlmostEqual(mesh_resp["geometry"]["dimensions_mm"]["y"], 30.0, places=2)
        self.assertAlmostEqual(mesh_resp["geometry"]["dimensions_mm"]["z"], 20.0, places=2)


if __name__ == "__main__":
    unittest.main()
