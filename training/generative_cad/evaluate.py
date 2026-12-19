"""Measure token budgets, generate model outputs, and score them offline."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from statistics import mean
import math
import re
import time

from backend.generative_cad.runner import ScadError, discover_executable
from .contract import json_text, normalize, strict_json
from .dataset import read_jsonl, write_jsonl
from .verification import RenderCache, verify


BASE = "Qwen/Qwen3-4B-Instruct-2507"
DEFAULT_TOKENIZER = "models/forma3d_stage3_lora"
MAX_PREDICTION_BYTES = 192 * 1024


def tokenizer_for(path, local_files_only):
    from transformers import AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=local_files_only, trust_remote_code=False)
    if not tokenizer.chat_template or tokenizer.eos_token_id is None:
        raise ValueError("Use a Qwen tokenizer with a chat template and EOS token.")
    return tokenizer


def token_ids(tokenizer, messages, generation=False):
    return tokenizer.apply_chat_template(
        messages, add_generation_prompt=generation, tokenize=True, return_dict=True,
    )["input_ids"]


def summary(values):
    if not values:
        return None
    ordered = sorted(values)
    quantile = lambda p: ordered[math.ceil(len(ordered) * p) - 1]
    return {"count": len(values), "p50": quantile(0.50), "p95": quantile(0.95),
            "max": ordered[-1], "mean": round(mean(ordered), 3)}


def token_report(datasets, tokenizer):
    return token_report_rows((row for path in datasets for row in read_jsonl(path)), tokenizer)


def token_report_rows(rows, tokenizer):
    prompt, completion, full = [], [], []
    for row in rows:
        messages = row["messages"]
        prefix = token_ids(tokenizer, messages[:-1], generation=True)
        sequence = token_ids(tokenizer, messages)
        if sequence[:len(prefix)] != prefix or tokenizer.eos_token_id not in sequence[len(prefix):]:
            raise ValueError(f"Template lacks stable completion boundary or EOS for {row['sample_id']}.")
        prompt.append(len(prefix))
        completion.append(len(sequence) - len(prefix))
        full.append(len(sequence))
    if not full:
        raise ValueError("No samples to tokenize.")
    aligned = lambda n, step: math.ceil(n / step) * step
    return {
        "prompt": summary(prompt), "completion_with_eos": summary(completion), "full": summary(full),
        "recommended_max_new_tokens": aligned(max(completion) + 64, 128),
        "recommended_context_limit": aligned(max(max(full), max(prompt) + aligned(max(completion) + 64, 128)), 256),
        "recommended_training_max_length": aligned(max(full), 256),
    }


def generate(args):
    import torch
    import transformers
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, BitsAndBytesConfig, GenerationConfig
    from .phase3d.snapshot import resolve_snapshot

    if not torch.cuda.is_available():
        raise RuntimeError("A CUDA GPU is required for the comparable 4-bit baseline.")
    gpu = torch.cuda.get_device_properties(0)
    memory_before_load = torch.cuda.mem_get_info()[0]
    load_started = time.perf_counter()
    tokenizer = tokenizer_for(args.tokenizer, args.local_files_only)
    dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                              bnb_4bit_use_double_quant=True, bnb_4bit_compute_dtype=dtype)
    snapshot = (resolve_snapshot(args.base, args.revision, local_files_only=args.local_files_only)
                if re.fullmatch(r"[0-9a-f]{40}", args.revision or "") else None)
    model = AutoModelForCausalLM.from_pretrained(
        snapshot or args.base, revision=None if snapshot else args.revision,
        dtype=dtype, device_map={"": 0}, use_kernels=False,
        quantization_config=quant, local_files_only=args.local_files_only,
        trust_remote_code=False,
    )
    if args.adapter:
        adapter = Path(args.adapter)
        if not (adapter / "adapter_model.safetensors").is_file():
            raise ValueError("Provide a trusted local PEFT adapter directory with safetensors weights.")
        model = PeftModel.from_pretrained(model, str(adapter), is_trainable=False, local_files_only=True)
    model.eval()
    torch.cuda.synchronize()
    load_seconds = time.perf_counter() - load_started
    if max(tokenizer.get_vocab().values()) >= model.get_input_embeddings().num_embeddings:
        raise ValueError("The chosen tokenizer cannot address this base model's embeddings.")
    eos = model.generation_config.eos_token_id or tokenizer.eos_token_id
    config = GenerationConfig(do_sample=False, max_new_tokens=args.max_new_tokens, eos_token_id=eos,
                              pad_token_id=tokenizer.pad_token_id or tokenizer.eos_token_id)
    context = min(args.context_limit, model.config.max_position_embeddings)
    rows = list(read_jsonl(args.dataset))
    if args.sample_id:
        rows = [row for row in rows if row["sample_id"] in args.sample_id]
        if len(rows) != len(set(args.sample_id)):
            raise ValueError("At least one requested sample ID was not in the dataset.")
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    metadata = {
        "created_utc": datetime.now(timezone.utc).isoformat(), "base": args.base,
        "requested_revision": args.revision, "loaded_revision": snapshot.name if snapshot else None,
        "adapter": args.adapter, "tokenizer": args.tokenizer, "gpu": gpu.name, "transformers": transformers.__version__,
        "torch": torch.__version__, "dtype": str(dtype), "context_limit": context,
        "max_new_tokens": args.max_new_tokens, "decoding": "greedy 4-bit NF4",
        "sample_ids": [row["sample_id"] for row in rows],
        "dataset_sha256": sha256(Path(args.dataset).read_bytes()).hexdigest(),
        "cuda_device_total_bytes": gpu.total_memory,
        "cuda_free_before_load_bytes": memory_before_load,
        "cuda_model_allocated_bytes": torch.cuda.memory_allocated(),
        "cuda_model_reserved_bytes": torch.cuda.memory_reserved(),
        "model_load_seconds": load_seconds,
        "generation": {"do_sample": False, "batch_size": 1, "eos_token_id": eos,
                       "pad_token_id": config.pad_token_id, "quantization": quant.to_dict()},
    }
    output.with_suffix(".run.json").write_text(json_text(metadata) + "\n", encoding="utf-8")
    with output.open("w", encoding="utf-8", newline="\n") as stream, torch.inference_mode():
        for row in rows:
            ids = token_ids(tokenizer, row["messages"][:-1], generation=True)
            if len(ids) + args.max_new_tokens > context:
                prediction = {"error": "context_limit", "input_tokens": len(ids)}
            else:
                tokens = torch.tensor([ids], device="cuda:0")
                torch.cuda.synchronize()
                torch.cuda.reset_peak_memory_stats()
                started = time.perf_counter()
                result = model.generate(input_ids=tokens, attention_mask=torch.ones_like(tokens), generation_config=config)
                torch.cuda.synchronize()
                duration = time.perf_counter() - started
                output_ids = result[0, len(ids):].tolist()
                prediction = {
                    "text": tokenizer.decode(output_ids, skip_special_tokens=True),
                    "input_tokens": len(ids), "output_tokens": len(output_ids), "generation_seconds": duration,
                    "cuda_peak_allocated_bytes": torch.cuda.max_memory_allocated(),
                    "cuda_peak_reserved_bytes": torch.cuda.max_memory_reserved(),
                    "hit_token_limit": len(output_ids) >= args.max_new_tokens
                    and output_ids[-1] not in (eos if isinstance(eos, list) else [eos]),
                }
            stream.write(json_text({"sample_id": row["sample_id"], **prediction}) + "\n")
            stream.flush()
            print(json_text({"sample_id": row["sample_id"], **{k: v for k, v in prediction.items() if k != "text"}}), flush=True)


def score_record(row, prediction, render, check_preview=None):
    report = {"sample_id": row["sample_id"], "task": row["task"], "language": row["language"],
              "json_valid": False, "manifest_valid": False, "openscad_syntax_valid": None, "execution_success": False,
              "geometry_valid": False, "component_correct": False, "automatic_requirements_pass": False,
              "manual_review": row["requirements"]["manual_review"], "checks": []}
    if prediction is None or "text" not in prediction:
        return {**report, "status": prediction.get("error", "missing") if prediction else "missing"}
    report.update({key: prediction[key] for key in ("output_tokens", "generation_seconds", "hit_token_limit") if key in prediction})
    try:
        text = prediction["text"]
        if not isinstance(text, str) or len(text.encode()) > MAX_PREDICTION_BYTES:
            raise ValueError("Prediction exceeds the output text limit or is not text.")
        candidate = strict_json(text)
    except (ValueError, RecursionError) as error:
        return {**report, "status": "invalid_json", "error": str(error)}
    report["json_valid"] = True
    try:
        manifest = normalize(candidate, row["family"], 2 if row["task"] == "modify" else 1)
    except ScadError as error:
        return {**report, "status": error.code, "error": str(error)}
    report["manifest_valid"] = True
    expected_ids = next(rule["ids"] for rule in row["requirements"]["assertions"] if rule["kind"] == "components")
    report["component_correct"] = sorted(component["id"] for component in manifest["components"]) == sorted(expected_ids)
    try:
        preview = render.render(manifest)
    except ScadError as error:
        # Rendering an STL can succeed even when it fails geometry checks.
        # For an early component validation failure, later renders are unknown.
        if error.code == "invalid_mesh":
            last = manifest["components"][-1]["id"]
            report["execution_success"] = True if (error.execution or {}).get("component_id") == last else None
        if "parser error" in str(error).lower():
            report["openscad_syntax_valid"] = False
        elif error.code in {"invalid_mesh", "empty_geometry"} and (error.execution or {}).get("component_id") == manifest["components"][-1]["id"]:
            report["openscad_syntax_valid"] = True
        return {**report, "status": error.code, "error": str(error)}
    previous = None
    if row["task"] == "modify":
        prior = strict_json(row["messages"][1]["content"])["design"]
        previous = {item["id"]: item for item in render.render(normalize(prior, row["family"]))["components"]}
    checks = (verify(preview, row["requirements"]["assertions"], previous) if check_preview is None
              else check_preview(render, row["family"], candidate, row["requirements"]["assertions"], previous)[1])
    return {**report, "openscad_syntax_valid": True, "execution_success": True, "geometry_valid": True, "checks": checks,
            "automatic_requirements_pass": all(check["passed"] for check in checks), "status": "scored"}


def score(dataset, predictions, output, check_preview=None):
    discover_executable()
    rows = list(read_jsonl(dataset))
    indexed = {}
    ids = {row["sample_id"] for row in rows}
    for prediction in read_jsonl(predictions):
        key = prediction["sample_id"]
        if key not in ids or key in indexed:
            raise ValueError(f"Unexpected or duplicate prediction: {key}")
        indexed[key] = prediction
    cache = RenderCache()
    results = [score_record(row, indexed.get(row["sample_id"]), cache, check_preview) for row in rows]
    if not results:
        raise ValueError("The benchmark has no rows.")
    keys = ("json_valid", "manifest_valid", "openscad_syntax_valid", "execution_success", "geometry_valid",
            "component_correct", "automatic_requirements_pass")
    def metrics(subset):
        if not subset:
            return None
        return {key: {"passed": sum(row[key] is True for row in subset), "total": len(subset),
                      "unknown": sum(row[key] is None for row in subset),
                      "rate": round(sum(row[key] is True for row in subset) / len(subset), 4)} for key in keys}

    totals = {
        "samples": len(results), "metrics": metrics(results),
        "by_task": {task: metrics([row for row in results if row["task"] == task])
                    for task in ("generate", "modify", "repair")},
        "by_language": {language: metrics([row for row in results if row["language"] == language])
                        for language in sorted({row["language"] for row in results})},
        "failures": dict(Counter(item["status"] for item in results if item["status"] != "scored")),
        "manual_review_samples": sum(bool(row["manual_review"]) for row in results),
        "dimension_max_abs_error_mm": summary([check["max_abs_error_mm"] for row in results for check in row["checks"]
                                              if check["kind"] == "dimensions" and check.get("max_abs_error_mm") is not None]),
        "output_tokens": summary([row["output_tokens"] for row in results if "output_tokens" in row]),
        "generation_seconds": summary([row["generation_seconds"] for row in results if "generation_seconds" in row]),
    }
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    write_jsonl(output, results)
    output.with_suffix(".summary.json").write_text(json_text(totals) + "\n", encoding="utf-8")
    return totals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    tokens = commands.add_parser("tokens")
    tokens.add_argument("datasets", nargs="+")
    tokens.add_argument("--output", type=Path)
    inference = commands.add_parser("generate")
    inference.add_argument("dataset")
    inference.add_argument("output")
    inference.add_argument("--base", default=BASE)
    inference.add_argument("--revision")
    inference.add_argument("--adapter")
    inference.add_argument("--sample-id", action="append", help="Select a case for smoke testing. Repeat for multiple cases.")
    inference.add_argument("--context-limit", type=int, required=True)
    inference.add_argument("--max-new-tokens", type=int, required=True)
    for command in (tokens, inference):
        command.add_argument("--tokenizer", default=DEFAULT_TOKENIZER)
        command.add_argument("--local-files-only", action="store_true")
    scoring = commands.add_parser("score")
    scoring.add_argument("dataset")
    scoring.add_argument("predictions")
    scoring.add_argument("output")
    scoring.add_argument("--isolated", action="store_true", required=True,
                         help="Confirm execution occurs in a disposable environment with no secrets or mounted private files.")
    args = parser.parse_args()
    if args.command == "tokens":
        data = json_text(token_report(args.datasets, tokenizer_for(args.tokenizer, args.local_files_only)))
        if args.output:
            args.output.write_text(data + "\n", encoding="utf-8")
        print(data)
    elif args.command == "generate":
        generate(args)
    else:
        print(json_text(score(args.dataset, args.predictions, args.output)))


if __name__ == "__main__":
    main()
