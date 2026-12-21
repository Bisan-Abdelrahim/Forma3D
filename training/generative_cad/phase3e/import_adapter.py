"""Validate and import the owner-supplied Colab export without replacing a model."""

import argparse
from hashlib import file_digest
import json
from pathlib import Path
from shutil import copy2, copyfileobj
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from ..phase3d.data import ADAPTER, BASE, CONTEXT, REVISION, SEED, SIZES, TARGETS, load_prepared, verify_files
from ..phase3d.workflow import adapter_size, dimensions, save_json, trainer_settings


ARCHIVE_FILES = {
    "README.md", "adapter_model.safetensors", "adapter_config.json", "chat_template.jinja",
    "tokenizer_config.json", "tokenizer.json", "training_config.json", "training_metrics.json",
    "loss.png", "dataset_fingerprints.json", "gpu_diagnostics.json", "reload_check.json",
}
DOWNLOAD_FILES = {"adapter-and-reports.zip", "development-predictions.jsonl", "training_metrics.json",
                  "numerical_warnings.json", "loss.png"}


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def load_json(path):
    def unique(pairs):
        result = dict(pairs)
        if len(result) != len(pairs):
            raise ValueError(f"Duplicate keys in {path.name}.")
        return result

    def invalid(value):
        raise ValueError(f"Nonfinite JSON constant in {path.name}: {value}")

    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique, parse_constant=invalid)


def extract(archive, destination):
    with ZipFile(archive) as bundle:
        members = bundle.infolist()
        expected = {f"{ADAPTER}/{name}" for name in ARCHIVE_FILES}
        names = [member.filename for member in members if not member.is_dir()]
        if len(names) != len(expected) or set(names) != expected:
            raise ValueError("Unexpected, missing, or duplicate ZIP members.")
        if any(member.is_dir() and member.filename != f"{ADAPTER}/" for member in members):
            raise ValueError("Unexpected ZIP directory.")
        if sum(member.file_size for member in members) > 170 * 1024**2:
            raise ValueError("ZIP exceeds the expected expanded size.")
        for member in members:
            if not member.is_dir():
                # Materialize regular files under the allowlisted names, including CRC verification.
                with bundle.open(member) as source, (destination / member.filename.rsplit("/", 1)[-1]).open("xb") as target:
                    copyfileobj(source, target)


def verify_weights(path, config):
    from safetensors import safe_open
    import torch

    shapes = {}
    for layer in range(config.num_hidden_layers):
        for target, (inputs, outputs) in dimensions(config).items():
            block = "self_attn" if target in TARGETS[:4] else "mlp"
            prefix = f"base_model.model.model.layers.{layer}.{block}.{target}"
            shapes[f"{prefix}.lora_A.weight"] = (16, inputs)
            shapes[f"{prefix}.lora_B.weight"] = (outputs, 16)
    count = 0
    with safe_open(path, framework="pt", device="cpu") as archive:
        if set(archive.keys()) != shapes.keys():
            raise ValueError("Unexpected LoRA tensor keys.")
        torch.set_num_threads(min(torch.get_num_threads(), 4))
        for name, expected in shapes.items():
            value = archive.get_tensor(name)
            if tuple(value.shape) != expected or not value.is_floating_point() or not torch.isfinite(value).all().item():
                raise ValueError(f"Invalid LoRA tensor: {name}")
            count += value.numel()
    if count != adapter_size(config):
        raise ValueError("Unexpected LoRA parameter count.")
    return {"tensors": len(shapes), "finite_parameters": count}


def validate(path):
    from transformers import AutoConfig, AutoTokenizer

    model_config = AutoConfig.from_pretrained(BASE, revision=REVISION, local_files_only=True, trust_remote_code=False)
    adapter = load_json(path / "adapter_config.json")
    train = load_json(path / "training_config.json")
    count = adapter_size(model_config)
    adapter_expected = {"base_model_name_or_path": BASE, "revision": REVISION, "peft_type": "LORA",
                        "task_type": "CAUSAL_LM", "r": 16, "lora_alpha": 32, "lora_dropout": .05, "bias": "none"}
    if (any(adapter.get(key) != value for key, value in adapter_expected.items())
            or set(adapter["target_modules"]) != set(TARGETS)
            or any(adapter.get(key) for key in ("rank_pattern", "alpha_pattern", "modules_to_save", "use_dora",
                                               "use_rslora", "use_qalora", "lora_bias", "target_parameters"))):
        raise ValueError("Unexpected adapter configuration.")
    fingerprints = verify_files()
    original_settings = trainer_settings({"dtype": "float16"})
    original_settings.pop("logging_nan_inf_filter")
    expected = {"base": BASE, "revision": REVISION, "tokenizer": BASE, "tokenizer_revision": REVISION,
                "trainable_parameters": count, "dataset": fingerprints, "sizes": SIZES, "seed": SEED,
                "context": CONTEXT, "dtype": "float16",
                "quantization": {"bits": 4, "type": "nf4", "double_quantization": True},
                "lora": {"rank": 16, "alpha": 32, "dropout": .05},
                "training": original_settings}
    if (any(train.get(key) != value for key, value in expected.items())
            or set(train["targets"]) != set(TARGETS)
            or load_json(path / "dataset_fingerprints.json") != fingerprints):
        raise ValueError("Training metadata or dataset fingerprints differ from Phase 3D.")
    tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=True, trust_remote_code=False)
    load_prepared(tokenizer)
    return {"base": BASE, "revision": REVISION, "verified_tokenized_records": sum(SIZES.values()),
            **verify_weights(path / "adapter_model.safetensors", model_config)}


def import_adapter(downloads, models, reports):
    destination = models / ADAPTER
    if destination.exists() or reports.exists():
        raise FileExistsError("Choose new model and report destinations.")
    models.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=models, prefix="phase3e-validate-") as temp:
        validated = Path(temp) / ADAPTER
        validated.mkdir()
        extract(downloads / "adapter-and-reports.zip", validated)
        integrity = validate(validated)
        for name in ("training_metrics.json", "loss.png"):
            if digest(downloads / name) != digest(validated / name):
                raise ValueError(f"Standalone file differs from archive: {name}")
        for name in ("numerical_warnings.json", "training_metrics.json"):
            load_json(downloads / name)
        integrity["download_sha256"] = {name: digest(downloads / name) for name in sorted(DOWNLOAD_FILES)}
        integrity["adapter_sha256"] = {name: digest(validated / name) for name in sorted(ARCHIVE_FILES)}
        reports.mkdir(parents=True, exist_ok=False)
        for name in sorted(DOWNLOAD_FILES - {"adapter-and-reports.zip"}):
            copy2(downloads / name, reports / name)
        save_json(reports / "import-integrity.json", integrity)
        validated.rename(destination)
    return integrity


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("downloads", type=Path)
    parser.add_argument("models", type=Path)
    parser.add_argument("reports", type=Path)
    print(import_adapter(**vars(parser.parse_args())))
