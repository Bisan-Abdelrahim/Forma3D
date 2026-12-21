"""Load the V2 release and gate checkpoint creation on explicit review."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

from ..phase3d.data import BASE, REVISION, ROOT, check_groups, json_text, rows, token_ids, verify_labels

ADAPTER = "forma3d_generative_cad_v2_lora"
RELEASE = ROOT / "phase3f/full-data"
PREPARED = ROOT / "phase3f/full-sft"


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def verify_map(path, hashes):
    for filename, expected in hashes.items():
        if Path(filename).name != filename or digest(path / filename) != expected:
            raise ValueError(f"Fingerprint failed: {filename}")


def verify_release(data, prepared):
    report = json.loads((data / "report.json").read_text(encoding="utf-8"))
    plan = json.loads((prepared / "v2-experiment.json").read_text(encoding="utf-8"))
    token_plan = json.loads((prepared / "qlora-plan.json").read_text(encoding="utf-8"))
    if (report["version"] != "v2-full-1" or plan["version"] != report["version"]
            or plan["base"] != BASE or plan["base_revision"] != REVISION or plan["tokenizer_revision"] != REVISION
            or plan["adapter"] != ADAPTER or plan["data_sha256"] != report["sha256"]
            or plan["sft_sha256"] != token_plan["sft_sha256"]):
        raise ValueError("V2 release identity mismatch.")
    verify_map(data, {name: report["sha256"][name] for name in ("train.jsonl","validation.jsonl")})
    verify_map(prepared, plan["sft_sha256"])
    return report, plan, token_plan


def load(tokenizer, data=RELEASE, prepared=PREPARED):
    report, plan, token_plan = verify_release(data, prepared)
    actual = sha256(json_text({"chat_template": tokenizer.chat_template,
                               "vocabulary": sorted(tokenizer.get_vocab().items())}).encode()).hexdigest()
    if actual != token_plan["tokenizer_sha256"] or tokenizer.eos_token_id != token_plan["eos_token_id"]:
        raise ValueError("Unexpected tokenizer or chat template.")
    groups = {split: rows(data / f"{split}.jsonl") for split in ("train","validation")}
    check_groups(groups)
    masked = {}
    for split, records in groups.items():
        mask = rows(prepared / f"{split}.masked.jsonl")
        if len(records) != report["splits"][split]["count"] or len(mask) != len(records):
            raise ValueError(f"Unexpected {split} size.")
        for row,item in zip(records, mask, strict=True):
            if row["split"] != split or row["language"] != "en" or item["sample_id"] != row["sample_id"]:
                raise ValueError("Unexpected split, language or sample alias.")
            verify_labels(item, token_ids(tokenizer,row["messages"][:-1],True),
                          token_ids(tokenizer,row["messages"]), tokenizer.eos_token_id,
                          context=plan["trainer"]["train_context"])
        masked[split] = mask
    return groups, masked, plan


def require_approval(path, data=RELEASE, prepared=PREPARED):
    if not path.is_file():
        raise ValueError("Obtain dataset review approval and the independent blind-set commitment before enabling training.")
    metadata = json.loads(path.read_text(encoding="utf-8"))
    if (metadata.get("approved") is not True or not str(metadata.get("reviewed_by","")).strip()
            or not re.fullmatch(r"[0-9a-f]{64}", str(metadata.get("blind_manifest_sha256","")))
            or metadata.get("dataset_report_sha256") != digest(data / "report.json")
            or metadata.get("experiment_sha256") != digest(prepared / "v2-experiment.json")):
        raise ValueError("Approval must name a reviewer and commit to this release and an independent blind manifest.")
    return metadata


def settings(plan, hardware):
    result = {key:value for key,value in plan["trainer"].items()
              if key not in {"train_context","completion_only_loss","packing"}}
    result.update(fp16=hardware["dtype"]=="float16", bf16=hardware["dtype"]=="bfloat16")
    return result


def bundle(output, data=RELEASE, prepared=PREPARED):
    report, plan, _ = verify_release(data,prepared)
    verify_map(data, report["sha256"])
    package_files = ("__init__.py","requirements-colab.txt","phase3d/data.py","phase3d/workflow.py",
                     "phase3d/numerics.py","phase3d/snapshot.py","phase3f/colab.py")
    with ZipFile(output,"x",compression=ZIP_DEFLATED) as archive:
        prefix = "training/generative_cad/"
        for name in package_files:
            archive.write(ROOT/name,prefix+name)
        for folder, path, names in (("full-data",data,["train.jsonl","validation.jsonl","report.json"]),
                                    ("full-sft",prepared,list(plan["sft_sha256"])+["qlora-plan.json","v2-experiment.json"])):
            for name in names:
                archive.write(path/name,f"{prefix}phase3f/{folder}/{name}")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path)
    bundle(parser.parse_args().output)
