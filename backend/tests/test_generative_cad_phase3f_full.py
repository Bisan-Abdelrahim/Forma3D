from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest
from zipfile import ZipFile

from training.generative_cad.phase3d.data import verify_files
from training.generative_cad.phase3f import blind, colab, full


class FullV2Tests(unittest.TestCase):
    def test_full_release_groups_and_immutable_inputs(self):
        report, _, _ = colab.verify_release(colab.RELEASE, colab.PREPARED)
        self.assertEqual(report["protected_sha256"], verify_files())
        self.assertEqual(colab.digest(full.APPROVED / "report.json"), full.APPROVED_SHA)
        self.assertEqual(report["accepted"], 805)
        self.assertEqual(report["alternatives_verified"], report["accepted"])
        self.assertEqual(report["negative_fixtures"], 434)
        self.assertEqual(report["historical_rejections"], 29)
        self.assertEqual(report["rejected_recipes"], 0)
        self.assertEqual(sum(item["accepted"] for item in report["batches"]), report["expanded"])
        self.assertTrue(all(100 <= item["accepted"] <= 150 for item in report["batches"]))
        self.assertFalse(any(item["cross_partition"] for item in report["audit"]["lexical"]))
        for split in ("train", "validation"):
            records = colab.rows(colab.RELEASE / f"{split}.jsonl")
            for row in records:
                if row["task"] == "generate":
                    self.assertNotIn("component_ids", json.loads(row["messages"][1]["content"]))
        self.assertTrue(all(row["valid_mesh"] and row["rejected"]
                            for row in colab.rows(colab.RELEASE / "negative-fixtures.jsonl")))

    def test_resume_requires_untampered_checkpoint(self):
        with TemporaryDirectory() as temporary:
            path = Path(temporary)
            names = ("records.jsonl","negatives.jsonl","rejected.jsonl")
            for name in names:
                (path / name).write_bytes(b"")
            full.save_json(path / "batch.json", {"version":full.VERSION,"batch":2,
                                               "sha256":{name: colab.digest(path/name) for name in names}})
            self.assertEqual(full.verify_batch(path,2)["batch"],2)
            (path / "records.jsonl").write_bytes(b"{}")
            with self.assertRaisesRegex(ValueError,"fingerprint mismatch"):
                full.verify_batch(path,2)

    def test_notebook_compiles_and_bundle_has_no_frozen_or_private_targets(self):
        source = Path(colab.__file__).parent / "colab_v2.ipynb"
        notebook = json.loads(source.read_text(encoding="utf-8"))
        code = [cell for cell in notebook["cells"] if cell["cell_type"] == "code"]
        for cell in code:
            compile("".join(cell["source"]), cell["id"], "exec")
        self.assertTrue(any("ALLOW_TRAINING = False" in "".join(cell["source"]) for cell in code))
        with TemporaryDirectory() as temporary:
            output = Path(temporary) / "v2.zip"
            colab.bundle(output)
            with ZipFile(output) as archive:
                self.assertIsNone(archive.testzip())
                for name in archive.namelist():
                    self.assertNotIn("private",name)
                    self.assertNotIn("english-eval",name)
                    self.assertFalse(name.endswith((".safetensors","negative-fixtures.jsonl")))

    def test_training_approval_must_bind_both_hashes_and_independent_commitment(self):
        with TemporaryDirectory() as temporary:
            document = Path(temporary) / "approval.json"
            with self.assertRaisesRegex(ValueError,"independent blind-set"):
                colab.require_approval(document)
            full.save_json(document, {"approved":True,"reviewed_by":"reviewer",
                                     "dataset_report_sha256":"0"*64,"experiment_sha256":"0"*64})
            with self.assertRaisesRegex(ValueError,"commit"):
                colab.require_approval(document)

    def test_actual_tokenizer_replays_every_assistant_mask(self):
        from transformers import AutoTokenizer

        try:
            tokenizer = AutoTokenizer.from_pretrained(colab.BASE,revision=colab.REVISION,local_files_only=True)
        except OSError:
            self.skipTest("Cache the published pinned tokenizer to run this offline check.")
        groups, masks, plan = colab.load(tokenizer)
        self.assertEqual(sum(map(len,groups.values())),805)
        self.assertEqual(sum(map(len,masks.values())),805)
        self.assertFalse(plan["accepted_for_training"])

    def test_private_holdout_cannot_freeze_empty_input(self):
        with TemporaryDirectory() as temporary:
            path = Path(temporary)
            (path / "cases.jsonl").write_bytes(b"")
            with self.assertRaisesRegex(ValueError,"30–50"):
                blind.freeze(path/"cases.jsonl",colab.RELEASE,path/"freeze-manifest.json")
            self.assertFalse((path/"freeze-manifest.json").exists())
