from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from training.generative_cad.dataset import DEFAULT_OUTPUT, read_jsonl
from training.generative_cad.phase3b.english_eval import ENGLISH_CASES
from training.generative_cad.phase3b.score import assess, check_frozen, measure_parameter, probe_parameter
from training.generative_cad.prepare_sft import prepare


class Phase3BTests(unittest.TestCase):
    def test_frozen_bilingual_and_separate_english_cases(self):
        path = DEFAULT_OUTPUT / "test.jsonl"
        check_frozen(path)
        frozen = list(read_jsonl(path))
        self.assertEqual(len(frozen), 12)
        self.assertEqual(sum(row["language"] == "ar" for row in frozen), 6)
        old_families = {row["family"] for split in ("train", "validation", "test")
                        for row in read_jsonl(DEFAULT_OUTPUT / f"{split}.jsonl")}
        english_path = DEFAULT_OUTPUT.parent / "phase3b" / "data" / "english-eval.jsonl"
        english = list(read_jsonl(english_path))
        self.assertEqual(len(english), 12)
        self.assertEqual({row["family"] for row in english}, {case["family"] for case in ENGLISH_CASES})
        self.assertFalse({row["family"] for row in english} & old_families)
        self.assertEqual({row["language"] for row in english}, {"en"})
        self.assertEqual({row["split"] for row in english}, {"test"})
        self.assertTrue(all(row["validation"]["geometry_valid"] for row in english))

    def test_classifies_token_truncation_separately_from_bad_json(self):
        row = next(read_jsonl(DEFAULT_OUTPUT / "test.jsonl"))
        truncated = assess(row, {"text":"{", "hit_token_limit": True}, None)
        invalid = assess(row, {"text":"{", "hit_token_limit": False}, None)
        self.assertEqual(truncated["failure_categories"], ["truncated_json"])
        self.assertEqual(invalid["failure_categories"], ["invalid_json"])

    def test_probe_distinguishes_exposed_value_and_effect_on_geometry(self):
        manifest = {"parameters": [{"id": "length", "type": "number", "value": 22, "min": 20, "max": 28}]}
        reference = {"id": "length", "value": 22}
        parameter = measure_parameter(manifest, reference, "modify")
        self.assertEqual(parameter, manifest["parameters"][0])
        class Renderer:
            def __init__(self, linked):
                self.linked = linked

            def render(self, design):
                z = design["parameters"][0]["value"] if self.linked else 22
                return {"components": [{"id": "duct", "mesh": {"geometry": {"dimensions_mm": {"z": z}}}}]}
        current = Renderer(True).render(manifest)
        self.assertTrue(probe_parameter(Renderer(True), manifest, parameter, current)["passed"])
        self.assertFalse(probe_parameter(Renderer(False), manifest, parameter, current)["passed"])
        self.assertEqual(manifest["parameters"][0]["value"], 22)

    def test_default_sft_export_uses_only_english_development_splits(self):
        class Tokenizer:
            eos_token_id = 99

            def apply_chat_template(self, messages, **kwargs):
                return {"input_ids": [1, 2] if kwargs["add_generation_prompt"] else [1, 2, 3, 99]}
        with TemporaryDirectory() as directory:
            output = Path(directory)
            plan = prepare(DEFAULT_OUTPUT, output, Tokenizer())
            self.assertEqual(plan["instruction_language"], "en")
            for split in ("train", "validation"):
                rows = list(read_jsonl(DEFAULT_OUTPUT / f"{split}.jsonl"))
                english = [row for row in rows if row["language"] == "en"]
                written = list(read_jsonl(output / f"{split}.jsonl"))
                self.assertEqual(written, [{"prompt": row["messages"][:-1], "completion": row["messages"][-1:]}
                                           for row in english])
            self.assertFalse((output / "test.jsonl").exists())
