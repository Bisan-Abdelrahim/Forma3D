from copy import deepcopy
from pathlib import Path
import unittest

import trimesh

from backend.generative_cad.runner import ScadError
from training.generative_cad.contract import chat, json_text, normalize, strict_json
from training.generative_cad.dataset import DEFAULT_OUTPUT, SPLITS, leakage_audit, read_jsonl, validate_partitions
from training.generative_cad.evaluate import score_record, token_report
from training.generative_cad.pilot import CASES
from training.generative_cad.verification import verify


class TrainingDatasetTests(unittest.TestCase):
    def test_contract_bridges_metadata_without_teaching_application_fields(self):
        target = CASES[0]["before"]
        rendered = normalize(target, "fixture", revision=2)
        self.assertEqual(rendered["id"], normalize(target, "fixture")["id"])
        self.assertEqual(rendered["version"], 2)
        self.assertEqual(rendered["components"][0]["transform"]["translation"], [0, 0, 0])
        messages = chat("generate", "Create a rail", target=target)
        self.assertEqual([message["role"] for message in messages], ["system", "user", "assistant"])
        self.assertEqual(set(strict_json(messages[-1]["content"])), {"name", "source", "parameters", "components"})
        with self.assertRaises(ScadError):
            normalize({**target, "id": rendered["id"]}, "fixture")
        for bad in ('{"x":1,"x":2}', '{"x":NaN}'):
            with self.assertRaises(ValueError):
                strict_json(bad)

    def test_committed_dataset_partitions_and_reuse_guards(self):
        self.assertEqual(validate_partitions(CASES), [])
        renamed = {**deepcopy(CASES[0]), "family": "copied", "strategy": "different_label", "split": "test"}
        self.assertTrue(leakage_audit([CASES[0], renamed])[0]["cross_split"])
        with self.assertRaises(ValueError):
            validate_partitions([CASES[0], renamed])
        report = strict_json((DEFAULT_OUTPUT / "report.json").read_text(encoding="utf-8"))
        ids = set()
        for split in SPLITS:
            rows = list(read_jsonl(DEFAULT_OUTPUT / f"{split}.jsonl"))
            self.assertEqual(len(rows), report["splits"][split])
            for row in rows:
                self.assertEqual(row["split"], split)
                self.assertNotIn(row["sample_id"], ids)
                self.assertTrue(row["validation"]["geometry_valid"])
                self.assertTrue(all(item["passed"] for item in row["validation"]["checks"]))
                self.assertEqual(row["provenance"]["license"], "CC0-1.0")
                ids.add(row["sample_id"])
        self.assertEqual(len(ids), 54)

    def test_dimensions_transforms_and_segment_checks_are_independent(self):
        box = trimesh.creation.box(extents=(4, 2, 2))
        preview = {"components": [
            {"id": "box", "transform": {"translation": [10, 0, 0], "rotation": [0, 0, 90]},
             "mesh": {"vertices": box.vertices.tolist(), "triangles": box.faces.tolist(),
                      "geometry": {"dimensions_mm": {"x": 4, "y": 2, "z": 2}}}}
        ]}
        checks = verify(preview, [
            {"kind": "dimensions", "id": "box", "mm": [4, 2, 2]},
            {"kind": "bounds", "id": "box", "mm": [[9, -2, -1], [11, 2, 1]]},
            {"kind": "segment_hits", "id": "box", "start": [10, 0, -3], "end": [10, 0, 3], "expected": True},
            {"kind": "segment_hits", "id": "box", "start": [12, 0, -3], "end": [12, 0, 3], "expected": False},
            {"kind": "components", "ids": ["box", "lid"]},
        ])
        self.assertEqual([check["passed"] for check in checks], [True, True, True, True, False])

    def test_evaluation_reports_json_schema_and_render_failures_separately(self):
        row = next(read_jsonl(DEFAULT_OUTPUT / "test.jsonl"))
        target = strict_json(row["messages"][-1]["content"])
        class Failure:
            def render(self, manifest):
                raise ScadError("invalid_mesh", "Mesh validation failed.",
                                execution={"component_id": manifest["components"][-1]["id"]})
        self.assertEqual(score_record(row, {"text": "no json"}, Failure())["status"], "invalid_json")
        self.assertEqual(score_record(row, {"text": "{}"}, Failure())["status"], "invalid_manifest")
        failed = score_record(row, {"text": json_text(target)}, Failure())
        self.assertTrue(failed["manifest_valid"])
        self.assertTrue(failed["execution_success"])
        self.assertFalse(failed["geometry_valid"])

    def test_token_report_checks_template_boundary_and_keeps_headroom(self):
        class Tokenizer:
            eos_token_id = 99
            def apply_chat_template(self, messages, **kwargs):
                ids = [1, 2, 3] if kwargs["add_generation_prompt"] else [1, 2, 3, 4, 99]
                return {"input_ids": ids}
        result = token_report([Path(DEFAULT_OUTPUT) / "validation.jsonl"], Tokenizer())
        self.assertEqual(result["full"]["max"], 5)
        self.assertEqual(result["completion_with_eos"]["max"], 2)
        self.assertGreaterEqual(result["recommended_context_limit"], 3 + result["recommended_max_new_tokens"])
