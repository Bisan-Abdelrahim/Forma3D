import http.client
import json
import os
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from tempfile import TemporaryDirectory
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

import numpy as np
import trimesh

from backend import preview_server
from backend.generative_cad import ScadError, run_preview, runner
from backend.generative_cad import http as scad_http
from backend.generative_cad.mesh import read_mesh


COMPLEX_SOURCE = """
module holes() {
    for (x = [5, 15, 25]) {
        translate([x, 8, -1]) cylinder(h=8, r=2, $fn=24);
    }
}
difference() {
    union() {
        cube([30, 16, 6]);
        translate([2, 2, 5]) rotate([0, 0, 15]) cube([6, 4, 4]);
    }
    holes();
}
"""


class ScadRunnerTests(unittest.TestCase):
    def test_external_file_operations_are_rejected_before_launch(self):
        for source in (
            'include <local.scad>', 'use /* comment */ <local.scad>',
            'import("shape.stl");', 'surface(file="height.dat");',
            'import_stl("shape.stl");', 'import_dxf("shape.dxf");',
            'echo(dxf_dim("shape.dxf"));', 'echo(dxf_cross("shape.dxf"));',
        ):
            with self.subTest(source=source), patch.object(runner, "discover_executable") as discover:
                with self.assertRaises(ScadError) as caught:
                    run_preview(source)
                self.assertEqual(caught.exception.code, "external_dependency")
                discover.assert_not_called()
        runner.validate_source('// include <file>\n echo("import(); surface()"); cube(1);')

    def test_invalid_source_is_rejected_before_discovery(self):
        for source, code in (
            (" ", "invalid_source"), ('echo("abc', "invalid_source"),
            ("/* missing end", "invalid_source"), ("\0cube(1);", "invalid_source"),
            ("a" * (runner.MAX_SOURCE_BYTES + 1), "source_limit"),
        ):
            with self.subTest(source=source[:20]), patch.object(runner, "discover_executable") as discover:
                with self.assertRaises(ScadError) as caught:
                    run_preview(source)
                self.assertEqual(caught.exception.code, code)
                discover.assert_not_called()

    def test_missing_configured_executable(self):
        with TemporaryDirectory() as directory, patch.dict(
            os.environ, {"FORMA3D_OPENSCAD_EXECUTABLE": str(Path(directory) / "missing.exe")}
        ):
            with self.assertRaises(ScadError) as caught:
                run_preview("cube(1);")
            self.assertEqual(caught.exception.code, "executable_unavailable")

    def test_mesh_rejects_open_disconnected_inverted_and_nonfinite_geometry(self):
        box = trimesh.creation.box()
        open_box = box.copy()
        open_box.update_faces(np.arange(len(box.faces) - 1))
        inverted = box.copy()
        inverted.invert()
        nonfinite = box.copy()
        nonfinite.vertices[0, 0] = np.nan
        offset = box.copy()
        offset.apply_translation([3, 0, 0])
        touching = box.copy()
        touching.apply_translation([1, 1, 1])
        cases = (
            (open_box, "watertight"),
            (trimesh.util.concatenate([box, offset]), "single_connected_body"),
            (trimesh.util.concatenate([box, touching]), "manifold"),
            (inverted, "positive_volume"),
            (nonfinite, "finite"),
        )
        with TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.stl"
            for mesh, validation in cases:
                with self.subTest(validation=validation):
                    with np.errstate(invalid="ignore"):
                        path.write_bytes(mesh.export(file_type="stl"))
                    with self.assertRaisesRegex(ValueError, validation):
                        read_mesh(path)


class OpenScadCliTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            runner.discover_executable()
        except ScadError as error:
            raise unittest.SkipTest(str(error)) from error

    def test_general_program_preserves_z_up_mm_and_offset(self):
        preview = run_preview("translate([10, 20, -3]) cube([12, 7, 4]);")
        mesh = preview["components"][0]["mesh"]
        self.assertEqual(mesh["up_axis"], "Z")
        self.assertEqual(mesh["units"], "mm")
        self.assertEqual(mesh["geometry"], {
            "solid_count": 1, "dimensions_mm": {"x": 12, "y": 7, "z": 4}, "volume_mm3": 336,
        })
        self.assertEqual(np.min(mesh["vertices"], axis=0).tolist(), [10, 20, -3])
        self.assertTrue(all(mesh["mesh_validation"]["checks"].values()))
        self.assertEqual(preview["execution"]["exit_code"], 0)

    def test_modules_loops_transforms_and_booleans_render(self):
        result = run_preview(COMPLEX_SOURCE)
        mesh = result["components"][0]["mesh"]
        self.assertTrue(mesh["mesh_validation"]["success"])
        self.assertEqual(mesh["geometry"]["dimensions_mm"], {"x": 30, "y": 16, "z": 9})
        self.assertGreater(len(mesh["triangles"]), 100)

    def test_syntax_and_empty_geometry(self):
        for source, code in (
            ("cube([1, ;", "render_failed"),
            ("difference() { cube(1); cube(2); }", "empty_geometry"),
            ("square(2);", "empty_geometry"),
        ):
            with self.subTest(source=source), self.assertRaises(ScadError) as caught:
                run_preview(source)
            self.assertEqual(caught.exception.code, code)
            self.assertEqual(caught.exception.execution["engine"], "openscad")

    def test_parallel_calls_use_distinct_cleaned_workspaces(self):
        workspaces = []
        execute = runner._execute

        def record(executable, workspace, timeout):
            workspaces.append(workspace)
            self.assertTrue((workspace / "input.scad").is_file())
            return execute(executable, workspace, timeout)

        with patch.object(runner, "_execute", side_effect=record), ThreadPoolExecutor(2) as pool:
            volumes = [
                result["components"][0]["mesh"]["geometry"]["volume_mm3"]
                for result in pool.map(run_preview, ["cube(2);", "cube(3);"])
            ]
        self.assertEqual(volumes, [8, 27])
        self.assertEqual(len(set(workspaces)), 2)
        self.assertTrue(all(not path.exists() for path in workspaces))

    def test_timeout_terminates_and_cleans_workspace(self):
        with (
            patch.object(runner, "_terminate", wraps=runner._terminate) as terminate,
            patch.object(runner, "_execute", wraps=runner._execute) as execute,
        ):
            with self.assertRaises(ScadError) as caught:
                run_preview("minkowski() { cube(4); sphere(2, $fn=240); }", timeout=0)
        self.assertEqual(caught.exception.code, "timeout")
        self.assertFalse(execute.call_args.args[1].exists())
        process = terminate.call_args.args[0]
        self.assertIsNotNone(process.poll())


class ScadHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = ThreadingHTTPServer(("127.0.0.1", 0), preview_server.PreviewHandler)
        cls.address = server.server_address
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(server.shutdown)

    def request(self, method="POST", payload=None, origin="http://127.0.0.1:5300"):
        connection = http.client.HTTPConnection(*self.address, timeout=3)
        try:
            connection.request(method, preview_server.SCAD_PATH, json.dumps(payload), {
                "Content-Type": "application/json", "Origin": origin,
            })
            response = connection.getresponse()
            body = response.read()
            return response.status, response.headers, json.loads(body) if body else None
        finally:
            connection.close()

    def test_opt_in_origin_success_error_and_busy(self):
        source = {"source": "cube(1);"}
        fixture = {"components": [{"name": "Result", "mesh": {}}], "execution": {"exit_code": 0}}
        with patch.dict(os.environ, {"FORMA3D_ENABLE_SCAD_PREVIEW": "0"}):
            code, _, body = self.request(payload=source)
            self.assertEqual(code, 404)
            self.assertEqual(body["code"], "scad_unavailable")
        with patch.dict(os.environ, {"FORMA3D_ENABLE_SCAD_PREVIEW": "1"}):
            with patch.object(scad_http, "run_preview", return_value=fixture) as run:
                code, _, body = self.request(payload=source, origin="https://example.org")
                self.assertEqual(code, 403)
                self.assertEqual(body["code"], "forbidden_origin")
                self.assertEqual(self.request(payload={"source": "cube(1);", "args": []})[0], 400)
                code, headers, _ = self.request(method="OPTIONS")
                self.assertEqual(code, 204)
                self.assertEqual(headers["Access-Control-Allow-Origin"], "http://127.0.0.1:5300")
                self.assertEqual(self.request(payload=source)[2], fixture)
                run.assert_called_once_with(source["source"])
                run.side_effect = ScadError("timeout", "Timed out", execution={"exit_code": 1})
                code, _, body = self.request(payload=source)
                self.assertEqual(code, 504)
                self.assertEqual(body, {"code": "timeout", "error": "Timed out", "execution": {"exit_code": 1}})
                with scad_http.preview_slot:
                    self.assertEqual(self.request(payload=source)[2]["code"], "busy")

    def test_design_routes_to_assembly_executor_with_overrides(self):
        design = {"name": "Test assembly"}
        overrides = {"span": 12}
        fixture = {"design": design, "components": [], "execution": {"engine": "openscad"}}
        with (
            patch.dict(os.environ, {"FORMA3D_ENABLE_SCAD_PREVIEW": "1"}),
            patch.object(scad_http, "run_design", return_value=fixture) as render,
        ):
            self.assertEqual(self.request(payload={"design": design, "overrides": overrides})[2], fixture)
            render.assert_called_once_with(design, overrides)
            self.assertEqual(self.request(payload={"design": design, "source": "cube(1);"})[0], 400)
