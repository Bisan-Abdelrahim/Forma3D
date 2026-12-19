from collections import Counter
import unittest

import trimesh

from training.generative_cad.contract import MODEL_KEYS, strict_json
from training.generative_cad.dataset import read_jsonl
from training.generative_cad.phase3c.build import FROZEN, ROOT, audit, equivalent_mesh, fingerprint, frozen_hashes
from training.generative_cad.prepare_sft import ARABIC_SCRIPT


class Phase3CDatasetTests(unittest.TestCase):
    def setUp(self):
        self.data = ROOT / "phase3c" / "data"
        self.train = list(read_jsonl(self.data / "train.jsonl"))
        self.validation = list(read_jsonl(self.data / "validation.jsonl"))
        self.report = strict_json((self.data / "report.json").read_text(encoding="utf-8"))

    def test_release_rows_and_fingerprints(self):
        rows = self.train + self.validation
        self.assertEqual(len({row["sample_id"] for row in rows}), len(rows))
        self.assertEqual(len(rows), self.report["accepted"])
        self.assertGreaterEqual(len(rows), 200)
        self.assertGreaterEqual(len({row["family"] for row in rows}), 40)
        self.assertEqual(frozen_hashes(), FROZEN)
        for file, digest in self.report["sha256"].items():
            self.assertEqual(fingerprint(self.data / file), digest)
        repair_codes = Counter()
        for row in rows:
            messages = row["messages"]
            self.assertEqual([item["role"] for item in messages], ["system", "user", "assistant"])
            self.assertEqual(strict_json(messages[-1]["content"]).keys(), MODEL_KEYS)
            user = strict_json(messages[1]["content"])
            self.assertEqual(row["language"], "en")
            self.assertIsNone(ARABIC_SCRIPT.search(user["instruction"]))
            for checks in (row["validation"]["checks"], row["validation"]["alternative"]["checks"]):
                self.assertTrue(checks)
                self.assertTrue(all(check["passed"] for check in checks))
            if row["task"] == "repair":
                self.assertNotEqual(user["design"], strict_json(messages[-1]["content"]))
                self.assertTrue(user["execution_feedback"])
                observed = row["validation"].get("repair_feedback")
                if observed:
                    self.assertEqual(observed, user["execution_feedback"])
                    repair_codes[observed["code"]] += 1
        self.assertGreaterEqual(len(repair_codes), 4)

    def test_groups_and_evaluation_holdouts(self):
        benchmarks = [row for path in ("data/test.jsonl", "phase3b/data/english-eval.jsonl")
                      for row in read_jsonl(ROOT / path)]
        for key in ("family", "strategy"):
            self.assertFalse({row[key] for row in self.train} & {row[key] for row in self.validation})
        self.assertFalse({row["family"] for row in self.train + self.validation} &
                         {row["family"] for row in benchmarks})
        findings = audit(self.train + self.validation, benchmarks)
        self.assertFalse([match for match in findings if match["cross_partition"]])

    def test_unchanged_surfaces_allow_retriangulation_and_reject_shape_or_pose_changes(self):
        mesh = trimesh.creation.box(extents=[16, 8, 3])
        def component(vertices, faces, translation=(0, 0, 0)):
            return {"mesh": {"vertices": vertices, "triangles": faces},
                    "transform": {"translation": translation, "rotation": (0, 0, 0)}}

        original = component(mesh.vertices, mesh.faces)
        vertices, faces = trimesh.remesh.subdivide(mesh.vertices, mesh.faces)
        self.assertTrue(equivalent_mesh(original, component(vertices, faces)))
        vertices[:, 2] *= 1.1
        self.assertFalse(equivalent_mesh(original, component(vertices, faces)))
        self.assertFalse(equivalent_mesh(original, component(mesh.vertices, mesh.faces, (1, 0, 0))))

    def test_sft_labels_and_export_fingerprints(self):
        output = self.data.parent / "sft"
        plan = strict_json((output / "qlora-plan.json").read_text(encoding="utf-8"))
        self.assertEqual(plan["assistant_masking_checked"], len(self.train) + len(self.validation))
        self.assertEqual(plan["sequence_ids_over_context"], [])
        for name, digest in plan["sft_sha256"].items():
            self.assertEqual(fingerprint(output / name), digest)
        for split, samples in (("train", self.train), ("validation", self.validation)):
            masked = list(read_jsonl(output / f"{split}.masked.jsonl"))
            pairs = list(read_jsonl(output / f"{split}.jsonl"))
            self.assertEqual(len(masked), len(samples))
            self.assertEqual(len(pairs), len(samples))
            for sample, tokens, pair in zip(samples, masked, pairs, strict=True):
                self.assertEqual(tokens["sample_id"], sample["sample_id"])
                self.assertEqual(pair["prompt"] + pair["completion"], sample["messages"])
                sequence, labels = tokens["input_ids"], tokens["labels"]
                boundary = labels.index(next(label for label in labels if label != -100))
                self.assertGreater(boundary, 0)
                self.assertEqual(labels[:boundary], [-100] * boundary)
                self.assertEqual(labels[boundary:], sequence[boundary:])
                self.assertEqual(tokens["attention_mask"], [1] * len(sequence))
                self.assertIn(plan["eos_token_id"], labels[boundary:])


if __name__ == "__main__":
    unittest.main()
