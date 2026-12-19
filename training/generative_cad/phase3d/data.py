"""Pinned Phase 3C inputs and label-preserving batch preparation."""

from hashlib import sha256
import json
from pathlib import Path
import re

BASE = "Qwen/Qwen3-4B-Instruct-2507"
REVISION = "cdbee75f17c01a7cc42f958dc650907174af0554"
ADAPTER = "forma3d_generative_cad_v1_lora"
CONTEXT = 1280
SEED = 309
TARGETS = ("q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj")
ROOT = Path(__file__).resolve().parents[1]
SIZES = {"train": 158, "validation": 49}
FINGERPRINTS = {
    "phase3c/data/train.jsonl": "2b2bdde0333e9d1b32dfdfaf0a914cc6abbddae949e8b13ba4301301bc99c4c7",
    "phase3c/data/validation.jsonl": "23930320d1d0a5840a7bc3bda0fd697df89b57e592e4e951622e7c1eb851e8a1",
    "phase3c/data/rejected.jsonl": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "phase3c/data/report.json": "56b52d5024ccd350efd6a27a2a39439b2f9bdb3bef1de928f5b09bce3ff4db0f",
    "phase3c/sft/train.jsonl": "7627eaf4a6b6b32e061b749a87231a89ac74c22aa05d71abd775f9078d184132",
    "phase3c/sft/train.masked.jsonl": "dd1b2ccab706c89502f8cab460b27f1d7f47afbf6e6136b318bd9095a8c626bd",
    "phase3c/sft/validation.jsonl": "365d42dd2bbdede6219655ce7abf68a17471074607319e416286b1fd72ae6d75",
    "phase3c/sft/validation.masked.jsonl": "778c911df4d2c3db3520d9d3d20dbb547641295c646f9e289696b4bddb3c61ba",
    "phase3c/sft/qlora-plan.json": "4210e462193f6e63eae234be6db1b870ee79b55c0001c1e3f1b1a0d6709f4055",
    "data/train.jsonl": "1531afa62c0ff2bba342917099c795b653538b5ed821cd8a74134e9b761f4331",
    "data/validation.jsonl": "34c819d3a7be49d9f2c804286131f193a74cf1ab91582452d45766cdad7a1c80",
    "data/test.jsonl": "a52498012dd77b704ed40bcb52d644c2f8f4ab22572cc3f0a544a6965a6ca4a0",
    "phase3b/data/english-eval.jsonl": "224dcfeaba91ac30fee9a97547f0b3d6a842d2232e16d95809b335979706aa15",
}


def json_text(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def rows(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream]


def verify_files(root=ROOT):
    for file, expected in FINGERPRINTS.items():
        if sha256((root / file).read_bytes()).hexdigest() != expected:
            raise ValueError(f"Fingerprint mismatch: {file}")
    return dict(FINGERPRINTS)


def token_ids(tokenizer, messages, generation=False):
    return tokenizer.apply_chat_template(messages, tokenize=True, return_dict=True,
                                         add_generation_prompt=generation)["input_ids"]


def verify_labels(item, prefix, sequence, eos, context=CONTEXT):
    boundary = len(prefix)
    suffix = sequence[boundary:]
    if not 0 < boundary < len(sequence) <= context:
        raise ValueError("Invalid assistant boundary or context exceeded.")
    if prefix != sequence[:boundary] or eos not in suffix:
        raise ValueError("Chat template prefix or assistant EOS mismatch.")
    if (item["input_ids"] != sequence or item["attention_mask"] != [1] * len(sequence)
            or item["labels"] != [-100] * boundary + suffix):
        raise ValueError("Prepared input IDs, attention mask or assistant labels differ.")


def check_groups(groups):
    for field in ("family", "strategy", "sample_id"):
        if {row[field] for row in groups["train"]} & {row[field] for row in groups["validation"]}:
            raise ValueError(f"Train/validation overlap: {field}")
    for records in groups.values():
        if len({row["sample_id"] for row in records}) != len(records):
            raise ValueError("Duplicate sample IDs in a development split.")


def load_prepared(tokenizer, root=ROOT):
    verify_files(root)
    path = root / "phase3c"
    plan = json.loads((path / "sft/qlora-plan.json").read_text(encoding="utf-8"))
    fingerprint = sha256(json_text({"chat_template": tokenizer.chat_template,
                                   "vocabulary": sorted(tokenizer.get_vocab().items())}).encode()).hexdigest()
    if fingerprint != plan["tokenizer_sha256"] or tokenizer.eos_token_id != plan["eos_token_id"]:
        raise ValueError("Tokenizer or chat template differs from Phase 3C.")
    groups = {split: rows(path / "data" / f"{split}.jsonl") for split in SIZES}
    check_groups(groups)
    masked = {}
    for split, expected in SIZES.items():
        records = groups[split]
        prepared = rows(path / "sft" / f"{split}.masked.jsonl")
        chat_rows = rows(path / "sft" / f"{split}.jsonl")
        if [len(records), len(prepared), len(chat_rows)] != [expected] * 3:
            raise ValueError(f"Unexpected {split} size.")
        for record, item, chat in zip(records, prepared, chat_rows, strict=True):
            if (record["split"] != split or record["language"] != "en"
                    or re.search(r"[\u0600-\u06ff]", json.loads(record["messages"][1]["content"])["instruction"])
                    or item["sample_id"] != record["sample_id"]
                    or chat["prompt"] + chat["completion"] != record["messages"]):
                raise ValueError(f"Incorrect split, language or alignment: {record['sample_id']}")
            verify_labels(item, token_ids(tokenizer, chat["prompt"], True),
                          token_ids(tokenizer, record["messages"]), tokenizer.eos_token_id)
        masked[split] = prepared
    return groups, masked


def pad_batch(examples, pad_id, context=CONTEXT):
    if pad_id is None or not examples:
        raise ValueError("An explicit padding ID and a nonempty batch are required.")
    keys = {"input_ids": pad_id, "attention_mask": 0, "labels": -100}
    width = max(len(item["input_ids"]) for item in examples)
    if width > context:
        raise ValueError("Batch exceeds context. Truncation is disabled.")
    import torch

    return {key: torch.tensor([item[key] + [pad] * (width - len(item[key])) for item in examples],
                              dtype=torch.long) for key, pad in keys.items()}


def development_subset(records):
    selected = []
    families = set()
    for task in ("generate", "modify", "repair"):
        added = 0
        for row in sorted(records, key=lambda item: item["sample_id"]):
            if row["task"] == task and row["family"] not in families:
                selected.append(row)
                families.add(row["family"])
                added += 1
                if added == 3:
                    break
        if added != 3:
            raise ValueError(f"Insufficient development families for {task}")
    return selected
