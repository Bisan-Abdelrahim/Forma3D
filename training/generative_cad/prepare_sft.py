"""Export conversational prompt/completion splits and a future QLoRA plan."""

import argparse
from pathlib import Path
import re

from .contract import json_text, strict_json
from .dataset import DEFAULT_OUTPUT, read_jsonl, write_jsonl
from .evaluate import BASE, DEFAULT_TOKENIZER, tokenizer_for, token_report_rows


ARABIC_SCRIPT = re.compile(r"[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]")


def prepare(data, output, tokenizer, language="en"):
    if data.resolve() == output.resolve():
        raise ValueError("Use a separate output directory for SFT exports.")
    output.mkdir(parents=True, exist_ok=True)
    partitions = {split: list(read_jsonl(data / f"{split}.jsonl"))
                  for split in ("train", "validation", "test")}
    if any(not rows or any(row["split"] != split for row in rows) for split, rows in partitions.items()):
        raise ValueError("Expected nonempty train, validation, and test files with matching split metadata.")
    groups = {split: {row["family"] for row in rows} for split, rows in partitions.items()}
    if groups["train"] & (groups["validation"] | groups["test"]) or groups["validation"] & groups["test"]:
        raise ValueError("Cannot prepare SFT files with overlapping design families.")
    benchmarks = [DEFAULT_OUTPUT / "test.jsonl", DEFAULT_OUTPUT.parent / "phase3b" / "data" / "english-eval.jsonl"]
    reserved = {row["family"] for path in benchmarks if path.is_file() for row in read_jsonl(path)}
    overlap = reserved & (groups["train"] | groups["validation"])
    if overlap:
        raise ValueError(f"Reserved evaluation families in development data: {', '.join(sorted(overlap))}")
    selected = {split: [row for row in partitions[split] if language == "all" or row["language"] == language]
                for split in ("train", "validation")}
    if not all(selected.values()):
        raise ValueError("Each exported partition must contain matching language samples.")
    if language == "en":
        for rows in selected.values():
            for row in rows:
                instruction = strict_json(row["messages"][1]["content"])["instruction"]
                if ARABIC_SCRIPT.search(instruction):
                    raise ValueError(f"Arabic script in English-labeled instruction: {row['sample_id']}")
    # Token statistics must match the material actually exported.
    token_inputs = []
    for split, rows in selected.items():
        write_jsonl(output / f"{split}.jsonl", (
            {"prompt": row["messages"][:-1], "completion": row["messages"][-1:]}
            for row in rows
        ))
        token_inputs.extend(rows)
    tokens = token_report_rows(token_inputs, tokenizer)
    plan = {
        "base": BASE, "quantization": "NF4 double-quantization", "new_adapter": True,
        "instruction_language": language,
        "split_sizes": {split: len(rows) for split, rows in selected.items()},
        "lora": {"r": 16, "lora_alpha": 32, "lora_dropout": 0.05,
                 "target_modules": ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]},
        "trainer": {"max_length": tokens["recommended_training_max_length"], "completion_only_loss": True,
                    "per_device_train_batch_size": 1, "gradient_accumulation_steps": 8,
                    "gradient_checkpointing": True, "packing": False, "seed": 309,
                    "save_strategy": "epoch", "save_total_limit": 2, "report_to": "none"},
        "token_statistics": tokens,
        "prospective_checkpoint_directory": "phase3a-results/checkpoints",
        "prospective_adapter_directory": "phase3a-results/generative-cad-adapter",
    }
    (output / "qlora-plan.json").write_text(json_text(plan) + "\n", encoding="utf-8")
    return plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--tokenizer", default=DEFAULT_TOKENIZER)
    parser.add_argument("--language", choices=("en", "all"), default="en",
                        help="Defaults to the initial English-only training strategy; all preserves multilingual research exports.")
    parser.add_argument("--local-files-only", action="store_true")
    args = parser.parse_args()
    print(json_text(prepare(args.data, args.output, tokenizer_for(args.tokenizer, args.local_files_only), args.language)))


if __name__ == "__main__":
    main()
