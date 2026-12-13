import json
from pathlib import Path
import unittest
from unittest.mock import patch

from backend.generative_cad import ScadError, runner
from backend.generative_cad.design import normalize_design, run_design


def fixture(name):
    path = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "scad" / f"{name}.json"
    return json.loads(path.read_text(encoding="utf-8"))


class ManifestTests(unittest.TestCase):
    def assert_code(self, code, function, *args, **kwargs):
        with self.assertRaises(ScadError) as captured:
            function(*args, **kwargs)
        self.assertEqual(captured.exception.code, code)
        return captured.exception

    def test_invalid_manifest_is_rejected_before_launch(self):
        design = fixture("shared")
        first, second = design["components"]
        invalid = [
            {"components": []},
            {"components": [first, {**second, "id": first["id"]}]},
            {"components": [{**first, "module": "cube"}]},
            {"components": [{**first, "module": "panel(); cube"}]},
            {"components": [{**first, "source": "cube(2);"}]},
            {"components": [{**first, "transform": {"translation": [0, 0, float("inf")]}}]},
            {"components": [{**first, "transform": {"rotation": [0, 0]}}]},
            {"components": [first] * 13},
        ]
        with patch("backend.generative_cad.design.discover_executable") as discover:
            for override in invalid:
                with self.subTest(override=override):
                    self.assert_code("invalid_manifest", run_design, {**design, **override})
            bad = fixture("independent")
            bad["components"][1]["source"] = 'import("local.stl");'
            self.assert_code("external_dependency", run_design, bad)
            bad["components"][1]["source"] = "$forma_profile = 2; cube(2);"
            self.assert_code("invalid_parameter", run_design, bad)
            discover.assert_not_called()

    def test_type_range_and_unknown_overrides(self):
        design = fixture("independent")
        for overrides in (
            None, {"unknown": 8}, {"bore": 1}, {"profile": ["round"]}, {"profile": "\x00"},
            {"size": []}, {"size": [1, False, 3]}, {"size": [31, 4, 4]},
            {"size": [float("nan")]}, {"size": [10**500]},
        ):
            with self.subTest(overrides=overrides):
                self.assert_code("invalid_parameter", normalize_design, design, overrides)
        normalized = normalize_design(design, {"size": [16, 8, 4], "bore": False, "profile": 'quote " and \\'})
        self.assertEqual(normalized["parameters"][0]["value"], [16, 8, 4])
        self.assertEqual(design["parameters"][0]["value"], [12, 8, 4])

    def test_combined_source_budget_and_execution_budget(self):
        design = fixture("independent")
        for component in design["components"]:
            component["source"] += "\n//" + ("x" * 35_000)
        self.assert_code("source_limit", run_design, design)
        design = fixture("mixed")
        with (
            patch("backend.generative_cad.design.discover_executable"),
            patch("backend.generative_cad.design.render_component") as render,
        ):
            self.assert_code("timeout", run_design, design, timeout=0)
            render.assert_not_called()
            render.return_value = ({"triangles": [None]}, {"stl_bytes": 30, "log_bytes": 20})
            run_design(design)
            self.assertEqual(render.call_args.kwargs["stl_limit"], runner.MAX_STL_BYTES - 30)
            self.assertEqual(render.call_args.kwargs["log_limit"], runner.MAX_LOG_BYTES - 20)
            with patch("backend.generative_cad.design.MAX_TRIANGLES", 1):
                self.assert_code("output_limit", run_design, design)

    def test_legacy_disconnected_source_remains_explicitly_rejected(self):
        source = "cube(1); translate([5,0,0]) cube(1);"
        try:
            runner.discover_executable()
        except ScadError as error:
            self.skipTest(str(error))
        self.assert_code("invalid_mesh", runner.run_preview, source)


class DesignCliTests(unittest.TestCase):
    assert_code = ManifestTests.assert_code
    @classmethod
    def setUpClass(cls):
        try:
            runner.discover_executable()
        except ScadError as error:
            raise unittest.SkipTest(str(error)) from error

    def test_shared_and_independent_programs_regenerate(self):
        shared = fixture("shared")
        before = run_design(shared)
        after = run_design({**shared, "version": 2}, {"span": 21})
        self.assertEqual([component["id"] for component in after["components"]], ["panel", "pin"])
        self.assertEqual(before["components"][0]["mesh"]["geometry"]["dimensions_mm"]["x"], 30)
        self.assertEqual(after["components"][0]["mesh"]["geometry"]["dimensions_mm"]["x"], 42)
        self.assertEqual(before["components"][1]["mesh"], after["components"][1]["mesh"])
        self.assertEqual(after["components"][1]["transform"]["translation"], [40, 5, 2])
        self.assertEqual(after["components"][1]["transform"]["rotation"], [90, 0, 0])
        independent = run_design(fixture("independent"), {"size": [16, 8, 4], "bore": False, "profile": "square"})
        self.assertEqual(independent["components"][0]["mesh"]["geometry"]["volume_mm3"], 512)
        self.assertEqual(independent["components"][1]["mesh"]["geometry"]["volume_mm3"], 240)
        self.assertEqual(run_design(fixture("mixed"))["execution"]["component_count"], 2)

    def test_failed_second_component_cleans_first_and_second_workspace(self):
        design = fixture("mixed")
        design["components"][1]["source"] = "cube(["
        paths = []
        original = runner._execute

        def execute(executable, workspace, timeout, **limits):
            paths.append(workspace)
            return original(executable, workspace, timeout, **limits)

        with patch.object(runner, "_execute", side_effect=execute):
            error = self.assert_code("render_failed", run_design, design)
        self.assertEqual(error.execution["component_id"], "spacer")
        self.assertEqual(len(set(paths)), 2)
        self.assertTrue(all(not path.exists() for path in paths))
