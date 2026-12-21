"""Prepare deterministic English-only SFT artifacts, including explicit loss labels."""

import argparse
from hashlib import sha256
from pathlib import Path

from ..contract import json_text, strict_json
from ..dataset import read_jsonl, write_jsonl
from ..evaluate import BASE, DEFAULT_TOKENIZER, token_ids, token_report_rows, tokenizer_for
from ..prepare_sft import ARABIC_SCRIPT


def prepare(data, output, tokenizer):
    if data.resolve() == output.resolve():
        raise ValueError("Choose a separate SFT output directory.")
    partitions = {split: list(read_jsonl(data / f"{split}.jsonl")) for split in ("train", "validation")}
    rows = partitions["train"] + partitions["validation"]
    if not all(partitions.values()):
        raise ValueError("Both development splits must be nonempty.")
    groups = {}
    for split, selected in partitions.items():
        for row in selected:
            if row["split"] != split or groups.setdefault(row["family"], split) != split:
                raise ValueError(f"Invalid family split for {row['sample_id']}")
            instruction = strict_json(row["messages"][1]["content"])["instruction"]
            if row["language"] != "en" or ARABIC_SCRIPT.search(instruction):
                raise ValueError(f"Non-English record {row['sample_id']}")
    stats = token_report_rows(rows, tokenizer)
    lengths = {"prompt": [], "completion_with_eos": [], "full": []}
    output.mkdir(parents=True, exist_ok=True)
    for split, selected in partitions.items():
        labeled = []
        for row in selected:
            messages = row["messages"]
            prefix = token_ids(tokenizer, messages[:-1], generation=True)
            sequence = token_ids(tokenizer, messages)
            boundary = len(prefix)
            suffix = sequence[boundary:]
            labels = [-100] * boundary + suffix
            if (sequence[:boundary] != prefix or tokenizer.eos_token_id not in suffix or
                    labels[:boundary] != [-100] * boundary or labels[boundary:] != suffix):
                raise ValueError(f"Invalid assistant boundary or EOS for {row['sample_id']}")
            lengths["prompt"].append((row["sample_id"], boundary))
            lengths["completion_with_eos"].append((row["sample_id"], len(suffix)))
            lengths["full"].append((row["sample_id"], len(sequence)))
            labeled.append({"sample_id": row["sample_id"], "input_ids": sequence,
                            "attention_mask": [1] * len(sequence), "labels": labels})
        write_jsonl(output / f"{split}.masked.jsonl", labeled)
        write_jsonl(output / f"{split}.jsonl", (
            {"prompt": row["messages"][:-1], "completion": row["messages"][-1:]} for row in selected
        ))
    for field, values in lengths.items():
        counts = sorted(length for _, length in values)
        for percentile in (90, 99):
            stats[field][f"p{percentile}"] = counts[(len(counts)*percentile + 99)//100 - 1]
    plan = {
        "base": BASE, "new_adapter": True, "quantization": "4-bit NF4 with double quantization",
        "lora": {"r": 16, "lora_alpha": 32, "lora_dropout": 0.05,
                 "target_modules": ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]},
        "trainer": {"per_device_train_batch_size": 1, "gradient_accumulation_steps": 8,
                    "gradient_checkpointing": True, "packing": False, "completion_only_loss": True,
                    "max_length": stats["recommended_training_max_length"], "seed": 309},
        "assistant_masking_checked": len(rows),
        "eos_token_id": tokenizer.eos_token_id,
        "tokenizer_sha256": sha256(json_text({
            "chat_template": tokenizer.chat_template,
            "vocabulary": sorted(tokenizer.get_vocab().items()),
        }).encode("utf-8")).hexdigest(),
        "sft_sha256": {name: sha256((output / name).read_bytes()).hexdigest()
                       for split in partitions for name in (f"{split}.jsonl", f"{split}.masked.jsonl")},
        "token_statistics": stats,
        "sequence_ids_over_context": [name for name, count in lengths["full"]
                                      if count > stats["recommended_training_max_length"]],
    }
    (output / "qlora-plan.json").write_text(json_text(plan) + "\n", encoding="utf-8", newline="\n")
    return plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--tokenizer", default=DEFAULT_TOKENIZER)
    parser.add_argument("--local-files-only", action="store_true")
    args = parser.parse_args()
    print(json_text(prepare(args.data, args.output, tokenizer_for(args.tokenizer, args.local_files_only))))


if __name__ == "__main__":
    main()
