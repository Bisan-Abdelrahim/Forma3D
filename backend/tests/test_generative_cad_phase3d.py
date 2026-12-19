from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import json
import unittest
from zipfile import ZipFile

from training.generative_cad.phase3d import data, workflow
from training.generative_cad.phase3d.bundle import bundle


class Phase3DTests(unittest.TestCase):
    def test_release_files_and_tokenizer(self):
        from transformers import AutoTokenizer

        self.assertEqual(data.verify_files(), data.FINGERPRINTS)
        try:
            tokenizer = AutoTokenizer.from_pretrained(data.BASE, revision=data.REVISION, local_files_only=True)
        except OSError:
            if not Path("models/forma3d_stage3_lora/tokenizer.json").is_file():
                self.skipTest("Cache the pinned tokenizer to verify its 207 prepared records offline.")
            tokenizer = AutoTokenizer.from_pretrained("models/forma3d_stage3_lora", local_files_only=True)
        groups, masked = data.load_prepared(tokenizer)
        self.assertEqual({key: len(rows) for key, rows in masked.items()}, data.SIZES)
        subset = data.development_subset(groups["validation"])
        self.assertEqual(len(subset), 9)
        self.assertEqual(len({row["family"] for row in subset}), 9)

    def test_fingerprints_fail_closed(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            first = root / next(iter(data.FINGERPRINTS))
            first.parent.mkdir(parents=True)
            first.write_text("changed", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Fingerprint mismatch"):
                data.verify_files(root)

    def test_labels_and_context(self):
        valid = {"input_ids": [3, 4, 5], "attention_mask": [1, 1, 1], "labels": [-100, 4, 5]}
        data.verify_labels(valid, [3], [3, 4, 5], 5)
        for changed in ({"attention_mask": [0, 1, 1]}, {"labels": [3, 4, 5]}, {"input_ids": [3, 5, 5]}):
            with self.assertRaises(ValueError):
                data.verify_labels(dict(valid, **changed), [3], [3, 4, 5], 5)
        with self.assertRaisesRegex(ValueError, "context"):
            data.verify_labels(valid, [3], [3, 4, 5], 5, context=2)
        with self.assertRaisesRegex(ValueError, "EOS"):
            data.verify_labels(valid, [3], [3, 4, 5], 7)

    def test_padding_can_share_the_eos_id_without_masking_real_eos(self):
        records = [
            {"input_ids": [3, 9], "attention_mask": [1, 1], "labels": [-100, 9]},
            {"input_ids": [3, 4, 9], "attention_mask": [1, 1, 1], "labels": [-100, 4, 9]},
        ]
        batch = data.pad_batch(records, 9)
        self.assertEqual(batch["input_ids"].tolist(), [[3, 9, 9], [3, 4, 9]])
        self.assertEqual(batch["labels"].tolist(), [[-100, 9, -100], [-100, 4, 9]])
        self.assertEqual(batch["attention_mask"].tolist(), [[1, 1, 0], [1, 1, 1]])

    def test_split_overlap(self):
        record = {"family": "a", "strategy": "b", "sample_id": "c"}
        for field in record:
            other = {key: value + "1" for key, value in record.items()}
            other[field] = record[field]
            with self.assertRaisesRegex(ValueError, field):
                data.check_groups({"train": [record], "validation": [other]})

    def test_qwen_configuration(self):
        from transformers import TrainingArguments

        cfg = SimpleNamespace(model_type="qwen3", hidden_size=2560, intermediate_size=9728,
                              num_hidden_layers=36, num_attention_heads=32, num_key_value_heads=8,
                              head_dim=128, vocab_size=151936, eos_token_id=151645)
        expected = 36 * 16 * (2 * (2560 + 4096) + 2 * (2560 + 1024) + 3 * (2560 + 9728))
        self.assertEqual(workflow.adapter_size(cfg), expected)
        cfg.num_key_value_heads = 16
        with self.assertRaisesRegex(ValueError, "architecture"):
            workflow.dimensions(cfg)
        settings = workflow.trainer_settings({"dtype": "float32"})
        args = TrainingArguments(use_cpu=True, **settings)
        self.assertEqual(args.warmup_steps, 3)
        self.assertEqual(args.metric_for_best_model, "eval_loss")

    def test_output_and_resume_protection(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            with self.assertRaises(ValueError):
                workflow.run_directory(root / "models", "phase3d-test")
            with self.assertRaises(ValueError):
                workflow.run_directory(root, "../escape")
            run = workflow.run_directory(root, "phase3d-test")
            with self.assertRaises(FileExistsError):
                workflow.run_directory(root, run.name)
            checkpoint = run / "checkpoints/checkpoint-20"
            checkpoint.mkdir(parents=True)
            config = {"revision": data.REVISION}
            workflow.save_json(run / "training_config.json", config)
            with self.assertRaisesRegex(ValueError, "incomplete"):
                workflow.require_checkpoint(run, checkpoint, config)
            for name in ("adapter_config.json", "adapter_model.safetensors", "trainer_state.json",
                         "optimizer.pt", "scheduler.pt", "rng_state.pth"):
                (checkpoint / name).touch()
            workflow.save_json(checkpoint / "trainer_state.json", {"global_step": 20})
            self.assertEqual(workflow.require_checkpoint(run, checkpoint, config), checkpoint.resolve())
            workflow.save_json(checkpoint / "trainer_state.json", {"global_step": 10})
            with self.assertRaisesRegex(ValueError, "step"):
                workflow.require_checkpoint(run, checkpoint, config)
            with self.assertRaisesRegex(ValueError, "differ"):
                workflow.require_checkpoint(run, checkpoint, {"revision": "main"})

    def test_notebook_and_bundle(self):
        path = data.ROOT / "phase3d/colab_finetune.ipynb"
        notebook = json.loads(path.read_text(encoding="utf-8"))
        code = [cell for cell in notebook["cells"] if cell["cell_type"] == "code"]
        self.assertEqual(len(code), 19)
        for cell in code:
            compile("".join(cell["source"]), cell["id"], "exec")
        with TemporaryDirectory() as temporary:
            path = Path(temporary) / "upload.zip"
            bundle(path)
            with ZipFile(path) as archive:
                self.assertIsNone(archive.testzip())
                for name in archive.namelist():
                    self.assertTrue(name.startswith("training/generative_cad/"))
                    self.assertFalse(name.endswith(".safetensors"))
