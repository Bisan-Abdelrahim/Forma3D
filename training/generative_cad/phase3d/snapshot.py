"""Resolve the immutable Hub snapshot used for QLoRA and offline evaluation."""

import json
from pathlib import Path
import re


def verify_snapshot(path, revision):
    path = Path(path)
    if not re.fullmatch(r"[0-9a-f]{40}", revision) or path.name != revision or path.parent.name != "snapshots":
        raise ValueError("Expected the requested immutable Hub snapshot directory.")
    index = json.loads((path / "model.safetensors.index.json").read_text(encoding="utf-8"))
    weight_map = index["weight_map"]
    if not isinstance(weight_map, dict) or not weight_map:
        raise ValueError("Empty or invalid base weight index.")
    shards = set(weight_map.values())
    expected = {f"model-{index:05d}-of-{len(shards):05d}.safetensors" for index in range(1, len(shards) + 1)}
    if shards != expected:
        raise ValueError("The base weight index does not reference a complete numbered shard set.")
    for name in shards:
        if not (path / name).is_file() or not (path / name).stat().st_size:
            raise ValueError(f"Missing or empty base shard: {name}")
    if not (path / "config.json").is_file():
        raise ValueError("The pinned snapshot is missing config.json.")
    return path


def resolve_snapshot(model, revision, *, local_files_only=False):
    from huggingface_hub import snapshot_download

    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Pin a full Hugging Face commit SHA.")
    path = snapshot_download(model, revision=revision, local_files_only=local_files_only,
                             allow_patterns=["config.json", "generation_config.json",
                                             "model.safetensors.index.json", "model-*.safetensors"])
    return verify_snapshot(path, revision)
