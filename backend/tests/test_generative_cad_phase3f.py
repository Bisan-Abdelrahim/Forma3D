from pathlib import Path
import unittest

import trimesh

from training.generative_cad.contract import strict_json
from training.generative_cad.dataset import read_jsonl
from training.generative_cad.phase3c.build import fingerprint
from training.generative_cad.phase3d.data import FINGERPRINTS, verify_files
from training.generative_cad.phase3f.checks import crossings


class Phase3FTests(unittest.TestCase):
    data = Path("training/generative_cad/phase3f/data")

    def test_section_intersections_apply_rotation_and_ignore_triangle_seams(self):
        mesh = trimesh.creation.box(extents=[6, 4, 2])
        component = {"transform": {"translation": [10, 20, 30], "rotation": [0, 90, 0]},
                     "mesh": {"vertices": mesh.vertices, "triangles": mesh.faces}}
        self.assertEqual(crossings(component, "z", [10, 20]), [27., 33.])
        self.assertEqual(crossings(component, "z", [12, 20]), [])
        self.assertEqual(crossings(component, "x", [20, 30]), [9., 11.])

    def test_release_and_protected_inputs(self):
        report = strict_json((self.data / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(verify_files(), FINGERPRINTS)
        for name, expected in report["sha256"].items():
            self.assertEqual(fingerprint(self.data / name), expected)
        partitions = [list(read_jsonl(self.data / f"{split}.jsonl")) for split in ("train", "validation")]
        for key in ("family", "strategy", "sample_id"):
            self.assertFalse({row[key] for row in partitions[0]} & {row[key] for row in partitions[1]})
        rows = partitions[0] + partitions[1]
        self.assertEqual(len(rows), report["accepted"])
        self.assertEqual(len({tuple(message["content"] for message in row["messages"]) for row in rows}), len(rows))
        for row in rows:
            self.assertEqual(row["language"], "en")
            if row["task"] == "generate":
                self.assertNotIn("component_ids", strict_json(row["messages"][1]["content"]))
            for check in row["validation"]["alternative"]["checks"]:
                self.assertTrue(check["passed"])

    def test_all_negative_fixtures_pass_mesh_and_local_dimensions(self):
        report = strict_json((self.data / "report.json").read_text(encoding="utf-8"))
        negative = list(read_jsonl(self.data / "negative-fixtures.jsonl"))
        self.assertEqual(len(negative), report["negative_fixtures_rejected"])
        self.assertGreaterEqual(len(negative), 25)
        for fixture in negative:
            self.assertTrue(fixture["valid_mesh"])
            self.assertTrue(fixture["rejected"])
            self.assertTrue(fixture["failed_checks"])
            self.assertTrue(all(not check["passed"] and check["kind"] not in {"dimensions", "components"}
                                for check in fixture["failed_checks"]))
        self.assertTrue(any(row["code"] == "frozen_structure_overlap" for row in read_jsonl(self.data / "rejected.jsonl")))

    def test_prepared_assistant_masks_and_training_gate(self):
        output = self.data.parent / "sft"
        plan = strict_json((output / "v2-experiment.json").read_text(encoding="utf-8"))
        self.assertFalse(plan["accepted_for_training"])
        for name, digest in plan["sft_sha256"].items():
            self.assertEqual(fingerprint(output / name), digest)
        for split in ("train", "validation"):
            records = list(read_jsonl(self.data / f"{split}.jsonl"))
            tokens = list(read_jsonl(output / f"{split}.masked.jsonl"))
            for row, item in zip(records, tokens, strict=True):
                self.assertEqual(row["sample_id"], item["sample_id"])
                labels = item["labels"]
                boundary = next(i for i, value in enumerate(labels) if value != -100)
                self.assertGreater(boundary, 0)
                self.assertEqual(labels[boundary:], item["input_ids"][boundary:])
                self.assertIn(151645, labels[boundary:])
                self.assertLessEqual(len(labels), plan["trainer"]["train_context"])
