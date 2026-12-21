from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from training.generative_cad.phase3d.data import ADAPTER, REVISION
from training.generative_cad.phase3d.numerics import sanitize_metrics
from training.generative_cad.phase3d.snapshot import verify_snapshot
from training.generative_cad.phase3d.workflow import save_json, save_training_metrics
from training.generative_cad.phase3e.audit import preflight
from training.generative_cad.phase3e.import_adapter import extract, load_json


class Phase3ETests(unittest.TestCase):
    def test_pinned_snapshot_requires_all_index_shards(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "snapshots" / REVISION
            path.mkdir(parents=True)
            save_json(path / "config.json", {})
            first, second = "model-00001-of-00002.safetensors", "model-00002-of-00002.safetensors"
            save_json(path / "model.safetensors.index.json", {"weight_map": {"a": first, "b": second}})
            (path / first).write_bytes(b"content")
            with self.assertRaisesRegex(ValueError, "Missing"):
                verify_snapshot(path, REVISION)
            (path / second).write_bytes(b"content")
            self.assertEqual(verify_snapshot(path, REVISION), path)
            with self.assertRaisesRegex(ValueError, "immutable"):
                verify_snapshot(path, "b" * 40)
            save_json(path / "model.safetensors.index.json", {"weight_map": {"a": first}})
            with self.assertRaisesRegex(ValueError, "complete"):
                verify_snapshot(path, REVISION)

    def test_metrics_keep_all_locations_and_flag_invalid_losses(self):
        actual, diagnostics, failures = sanitize_metrics(
            {"log": [{"grad_norm": float("nan"), "values": [float("inf"), -float("inf")]}],
             "eval_loss": float("inf"), "train_loss": .25})
        self.assertEqual(actual, {"log": [{"grad_norm": None, "values": [None, None]}],
                                  "eval_loss": None, "train_loss": .25})
        self.assertEqual([warning["path"] for warning in diagnostics],
                         ["root.log[0].grad_norm", "root.log[0].values[0]",
                          "root.log[0].values[1]", "root.eval_loss"])
        self.assertEqual(failures, diagnostics[-1:])

    def test_metrics_block_invalid_weights_and_loss_but_save_diagnostics(self):
        import torch

        class Adapter(torch.nn.Module):
            def __init__(self):
                super().__init__()
                self.adapter = torch.nn.Module()
                self.adapter.lora_A = torch.nn.ModuleDict({"default": torch.nn.Linear(1, 1, bias=False)})

        model = Adapter()
        with TemporaryDirectory() as directory:
            output = Path(directory)
            save_training_metrics(output, {"grad_norm": float("nan"), "loss": 0.2}, model)
            report = load_json(output / "numerical_warnings.json")
            self.assertEqual(report["nonfinite_metrics"][0]["path"], "root.grad_norm")
            with self.assertRaisesRegex(RuntimeError, "Invalid training loss"):
                save_training_metrics(output, {"eval_loss": float("inf")}, model)
            with torch.no_grad():
                model.adapter.lora_A["default"].weight.fill_(float("nan"))
            with self.assertRaisesRegex(RuntimeError, "LoRA weights"):
                save_training_metrics(output, {"loss": 0.2}, model)
            self.assertEqual(load_json(output / "numerical_warnings.json")["invalid_lora_weights"],
                             ["adapter.lora_A.default.weight"])

    def test_archive_rejects_non_allowlisted_members_before_extraction(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            archive = root / "import.zip"
            with ZipFile(archive, "w") as bundle:
                bundle.writestr(f"{ADAPTER}/../../private.txt", "unsafe entry")
            destination = root / "model"
            destination.mkdir()
            with self.assertRaisesRegex(ValueError, "ZIP members"):
                extract(archive, destination)
            self.assertEqual(list(destination.iterdir()), [])

    def test_frozen_comparison_fingerprints_and_exclusions(self):
        preflight()
