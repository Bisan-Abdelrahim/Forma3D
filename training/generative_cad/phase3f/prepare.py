"""Prepare and measure V2 assistant-only artifacts without starting training."""

import argparse
import math
from pathlib import Path

from ..contract import strict_json
from ..dataset import read_jsonl
from ..phase3c.build import fingerprint
from ..phase3c.sft import prepare
from ..phase3d.data import BASE, REVISION, verify_files
from ..phase3d.workflow import save_json, trainer_settings


def experiment(data, output, tokenizer):
    release = strict_json((data / "report.json").read_text(encoding="utf-8"))
    if release["version"] not in {"v2-review-batch-1", "v2-full-1"} or release["protected_sha256"] != verify_files():
        raise ValueError("Unexpected V2 or protected V1 release.")
    for filename, digest in release["sha256"].items():
        if fingerprint(data / filename) != digest:
            raise ValueError(f"Release fingerprint mismatch: {filename}")
    output.mkdir(parents=True, exist_ok=False)
    plan = prepare(data, output, tokenizer)
    published = strict_json((Path(__file__).resolve().parents[1] /
                             "phase3c/sft/qlora-plan.json").read_text(encoding="utf-8"))
    if plan["tokenizer_sha256"] != published["tokenizer_sha256"]:
        raise ValueError("The pinned tokenizer differs from the validated V1 tokenizer.")
    train = list(read_jsonl(output / "train.masked.jsonl"))
    old = list(read_jsonl(Path(__file__).resolve().parents[1] / "phase3c/sft/train.masked.jsonl"))
    train_tokens = sum(len(row["input_ids"]) for row in train)
    old_tokens = sum(len(row["input_ids"]) for row in old)
    settings = trainer_settings({"dtype": "float16"})
    optimizer_steps = math.ceil(len(train) / settings["gradient_accumulation_steps"])
    budget = plan["token_statistics"]
    save_json(output / "v2-experiment.json", {
        "version": release["version"], "status": "prepared_only", "base": BASE, "base_revision": REVISION,
        "tokenizer_revision": REVISION, "adapter": "forma3d_generative_cad_v2_lora",
        "initialize_from": "pinned base with fresh LoRA", "quantization": plan["quantization"],
        "data_sha256": release["sha256"], "sft_sha256": plan["sft_sha256"], "lora": plan["lora"],
        "trainer": {**settings, "warmup_steps": max(1, round(.05 * optimizer_steps * 3)),
                    "train_context": budget["recommended_training_max_length"],
                    "completion_only_loss": True, "packing": False},
        "recommended_generation_max_new_tokens": budget["recommended_max_new_tokens"],
        "recommended_generation_context": budget["recommended_context_limit"],
        "comparison_max_new_tokens_floor": 640,
        "optimizer_steps_per_epoch_estimate": optimizer_steps,
        "training_tokens_per_epoch": train_tokens, "v1_training_tokens_per_epoch": old_tokens,
        "rough_three_epoch_t4_minutes": round(887.8216 / 60 * train_tokens / old_tokens, 1),
        "estimation_note": "Token-proportional projection from V1 T4 runtime; validation, checkpoints and session speed vary.",
        "private_holdout_status": "Pending independent authoring and freeze",
        "accepted_for_training": False,
    })
    return plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--local-files-only", action="store_true")
    args = parser.parse_args()
    from transformers import AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(BASE, revision=REVISION, local_files_only=args.local_files_only,
                                               trust_remote_code=False)
    print(experiment(args.data, args.output, tokenizer)["token_statistics"])


if __name__ == "__main__":
    main()
