"""Single-GPU QLoRA preparation, training, and adapter export."""

from functools import partial
from importlib.metadata import version
import gc
import json
from pathlib import Path
import platform
import re
import time

from .data import (ADAPTER, BASE, CONTEXT, REVISION, SEED, SIZES, TARGETS, development_subset,
                   json_text, pad_batch, token_ids, verify_files)
from .numerics import invalid_adapter_weights, sanitize_metrics
from .snapshot import resolve_snapshot


def gpu():
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("Select a CUDA GPU runtime in Colab, then rerun setup.")
    device = torch.cuda.get_device_properties(0)
    if device.major < 7 or device.total_memory < 14 * 1024**3:
        raise RuntimeError("Use a 16 GB-class NVIDIA T4 or better for this configuration.")
    free, total = torch.cuda.mem_get_info()
    return {"name": device.name, "capability": [device.major, device.minor],
            "total_bytes": total, "free_bytes": free, "cuda": torch.version.cuda,
            "dtype": "bfloat16" if torch.cuda.is_bf16_supported(including_emulation=False) else "float16"}


def dimensions(config):
    expected = {"model_type": "qwen3", "hidden_size": 2560, "intermediate_size": 9728,
                "num_hidden_layers": 36, "num_attention_heads": 32, "num_key_value_heads": 8,
                "head_dim": 128, "vocab_size": 151936, "eos_token_id": 151645}
    if any(getattr(config, key, None) != value for key, value in expected.items()):
        raise ValueError("Unexpected pinned Qwen architecture.")
    hidden, inner = config.hidden_size, config.intermediate_size
    attention = config.num_attention_heads * config.head_dim
    kv = config.num_key_value_heads * config.head_dim
    return dict(zip(TARGETS, ((hidden, attention), (hidden, kv), (hidden, kv),
                              (attention, hidden), (hidden, inner), (hidden, inner), (inner, hidden)), strict=True))


def adapter_size(config):
    return config.num_hidden_layers * 16 * sum(in_size + out_size for in_size, out_size in dimensions(config).values())


def quantized_base(hardware):
    import bitsandbytes as bnb
    import torch
    from transformers import AutoConfig, AutoModelForCausalLM, BitsAndBytesConfig, set_seed

    set_seed(SEED)
    snapshot = resolve_snapshot(BASE, REVISION)
    config = AutoConfig.from_pretrained(snapshot, local_files_only=True, trust_remote_code=False)
    shapes = dimensions(config)
    dtype = getattr(torch, hardware["dtype"])
    quantization = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                                      bnb_4bit_use_double_quant=True, bnb_4bit_compute_dtype=dtype)
    base = AutoModelForCausalLM.from_pretrained(snapshot, local_files_only=True, trust_remote_code=False,
                                               quantization_config=quantization, device_map={"": 0},
                                               dtype=dtype, attn_implementation="sdpa", use_kernels=False)
    if not base.is_loaded_in_4bit or any(parameter.device != torch.device("cuda:0")
                                       for parameter in base.parameters()):
        raise RuntimeError("Expected the pinned CUDA 4-bit base.")
    for layer in base.model.layers:
        for name, shape in shapes.items():
            module = getattr(layer.self_attn if name in TARGETS[:4]
                             else layer.mlp, name)
            if (not isinstance(module, bnb.nn.Linear4bit) or (module.in_features, module.out_features) != shape
                    or module.weight.quant_state.quant_type != "nf4" or not module.weight.quant_state.nested):
                raise RuntimeError(f"Unexpected quantization, shape or target: {name}")
    base.config.use_cache = False
    return base, config


def fresh_model(hardware):
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training

    base, config = quantized_base(hardware)
    base = prepare_model_for_kbit_training(base, activation_checkpointing_kwargs={"use_reentrant": False})
    model = get_peft_model(base, LoraConfig(task_type="CAUSAL_LM", target_modules=list(TARGETS),
                                          r=16, lora_alpha=32, lora_dropout=.05, bias="none", revision=REVISION))
    model.peft_config["default"].base_model_name_or_path = BASE
    trained = [(name, p.numel()) for name, p in model.named_parameters() if p.requires_grad]
    count = sum(size for _, size in trained)
    if (count != adapter_size(config) or not all(re.search(r"\.lora_[AB]\.default\.weight$", name)
                                                for name, _ in trained)):
        raise RuntimeError("Unexpected trainable parameters.")
    return model, count


def reload_adapter(path, hardware):
    from peft import PeftModel

    base, _ = quantized_base(hardware)
    return PeftModel.from_pretrained(base, path, is_trainable=False)


def peaks():
    import torch

    torch.cuda.synchronize()
    return {"peak_allocated_bytes": torch.cuda.max_memory_allocated(),
            "peak_reserved_bytes": torch.cuda.max_memory_reserved()}


def dry_run(model, samples, pad_id, context=CONTEXT):
    import torch

    model.train()
    longest = max(samples, key=lambda sample: len(sample["input_ids"]))
    batch = {key: value.cuda() for key, value in pad_batch([longest], pad_id, context).items()}
    torch.cuda.reset_peak_memory_stats()
    try:
        with torch.autocast("cuda", dtype=model.config.quantization_config.bnb_4bit_compute_dtype):
            loss = model(**batch).loss
        loss.backward()
        grads = [p.grad for p in model.parameters() if p.requires_grad and p.grad is not None]
        if not (torch.isfinite(loss) and grads and all(torch.isfinite(g).all().item() for g in grads)):
            raise RuntimeError("Dry run produced invalid loss or gradients.")
        return {"loss": loss.item(), "sequence_tokens": len(longest["input_ids"]), **peaks()}
    finally:
        model.zero_grad(set_to_none=True)
        del batch


def run_directory(parent, name, prefix="phase3d"):
    parent = Path(parent).resolve()
    if (not re.fullmatch(re.escape(prefix) + r"-[a-zA-Z0-9_-]+", name) or
            {"models", "forma3d_stage3_lora", ADAPTER, "forma3d_generative_cad_v2_lora"}
            & {part.lower() for part in parent.parts}):
        raise ValueError(f"Use a dedicated experiment parent and a {prefix}-* run name.")
    path = parent / name
    path.mkdir(parents=True, exist_ok=False)
    return path


def manifest(hardware, count):
    return {"base": BASE, "revision": REVISION, "tokenizer": BASE, "tokenizer_revision": REVISION,
            "dataset": verify_files(), "sizes": SIZES, "trainable_parameters": count,
            "dtype": hardware["dtype"], "seed": SEED, "context": CONTEXT, "targets": TARGETS,
            "quantization": {"bits": 4, "type": "nf4", "double_quantization": True},
            "lora": {"rank": 16, "alpha": 32, "dropout": .05},
            "training": trainer_settings(hardware), "python": platform.python_version(),
            "dependencies": {name: version(name) for name in
                             ("torch", "transformers", "accelerate", "bitsandbytes", "peft")}}


def require_checkpoint(run, checkpoint, configuration):
    run, checkpoint = Path(run).resolve(), Path(checkpoint).resolve()
    if checkpoint.parent != (run / "checkpoints").resolve() or not re.fullmatch(r"checkpoint-[1-9]\d*", checkpoint.name):
        raise ValueError("Select a numbered checkpoint within this run.")
    saved = json.loads((run / "training_config.json").read_text(encoding="utf-8"))
    if saved != json.loads(json_text(configuration)):
        raise ValueError("Checkpoint configuration, dependencies or fingerprints differ.")
    for file in ("adapter_config.json", "adapter_model.safetensors", "trainer_state.json",
                 "optimizer.pt", "scheduler.pt", "rng_state.pth"):
        if not (checkpoint / file).is_file():
            raise ValueError(f"Checkpoint is incomplete: {file}")
    state = json.loads((checkpoint / "trainer_state.json").read_text(encoding="utf-8"))
    if state.get("global_step") != int(checkpoint.name.split("-")[1]):
        raise ValueError("Checkpoint step does not match Trainer state.")
    return checkpoint


def save_json(path, payload):
    Path(path).write_text(json_text(payload) + "\n", encoding="utf-8", newline="\n")


def save_training_metrics(run, metrics, model):
    cleaned, diagnostics, invalid_losses = sanitize_metrics(metrics)
    invalid_weights = invalid_adapter_weights(model)
    save_json(run / "training_metrics.json", cleaned)
    save_json(run / "numerical_warnings.json", {"nonfinite_metrics": diagnostics, "invalid_losses": invalid_losses,
                                                "invalid_lora_weights": invalid_weights})
    if diagnostics:
        print(f"{len(diagnostics)} nonfinite metric(s); see {run / 'numerical_warnings.json'}.")
    if invalid_weights or invalid_losses:
        raise RuntimeError("Invalid training loss or LoRA weights. Export is blocked.")
    return cleaned


def trainer_settings(hardware):
    return dict(num_train_epochs=3, per_device_train_batch_size=1, per_device_eval_batch_size=1,
                gradient_accumulation_steps=8, activation_checkpointing=True,
                activation_checkpointing_kwargs={"use_reentrant": False}, learning_rate=1e-4,
                warmup_steps=3, lr_scheduler_type="cosine", optim="paged_adamw_8bit",
                logging_steps=1, seed=SEED, data_seed=SEED, report_to="none", remove_unused_columns=False,
                logging_nan_inf_filter=False,
                bf16=hardware["dtype"] == "bfloat16", fp16=hardware["dtype"] == "float16",
                eval_strategy="epoch", save_strategy="epoch", load_best_model_at_end=True,
                metric_for_best_model="eval_loss", greater_is_better=False, prediction_loss_only=True,
                save_total_limit=3, dataloader_num_workers=0)


def make_trainer(model, masked, tokenizer, hardware, output, smoke=False, *, settings=None, context=CONTEXT):
    from transformers import Trainer, TrainingArguments

    settings = dict(settings) if settings is not None else trainer_settings(hardware)
    if smoke:
        settings.update(max_steps=1, gradient_accumulation_steps=1, eval_strategy="no",
                        save_strategy="no", load_best_model_at_end=False)
    return Trainer(model, TrainingArguments(output_dir=str(output), **settings),
                   train_dataset=masked["train"], eval_dataset=masked["validation"],
                   data_collator=partial(pad_batch, pad_id=tokenizer.pad_token_id, context=context),
                   processing_class=tokenizer)


def train(trainer, run, configuration, resume=None):
    import torch

    run = Path(run)
    if resume:
        resume = require_checkpoint(run, resume, configuration)
    else:
        with (run / "training_config.json").open("x", encoding="utf-8", newline="\n") as stream:
            stream.write(json_text(configuration) + "\n")
    torch.cuda.reset_peak_memory_stats()
    started = time.monotonic()
    result = trainer.train(resume_from_checkpoint=str(resume) if resume else None)
    metrics = {"log": trainer.state.log_history, "best_checkpoint": trainer.state.best_model_checkpoint,
               "best_validation_loss": trainer.state.best_metric, "optimizer_step": trainer.state.global_step,
               "epoch": trainer.state.epoch, "invocation_seconds": time.monotonic() - started,
               "trainer_metrics": result.metrics, **peaks()}
    return save_training_metrics(run, metrics, trainer.model)


def export(trainer, tokenizer, run, hardware, diagnostics, *, adapter=ADAPTER, fingerprints=None, readme=None):
    if invalid_adapter_weights(trainer.model):
        raise RuntimeError("Invalid LoRA weights. Export is blocked.")
    path = Path(run) / adapter
    path.mkdir(exist_ok=False)
    trainer.save_model(str(path))
    tokenizer.save_pretrained(path)
    # Keep the export independent of the training-only binary args.
    (path / "training_args.bin").unlink(missing_ok=True)
    for report in ("training_config.json", "training_metrics.json", "numerical_warnings.json", "loss.png"):
        source = Path(run) / report
        (path / report).write_bytes(source.read_bytes())
    save_json(path / "dataset_fingerprints.json", verify_files() if fingerprints is None else fingerprints)
    save_json(path / "gpu_diagnostics.json", {"hardware": hardware, **diagnostics})
    (path / "README.md").write_text(readme or (
        f"# {ADAPTER}\n\nBase: `{BASE}` at `{REVISION}`.\n\n"
        "In the Phase 3D checkout on a supported CUDA GPU, install the pinned training dependencies and run:\n\n"
        "    from transformers import AutoTokenizer\n"
        "    from training.generative_cad.phase3d import data, workflow\n"
        f"    path = '/path/to/{ADAPTER}'\n"
        "    tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=True)\n"
        "    groups, _ = data.load_prepared(tokenizer)\n"
        "    model = workflow.reload_adapter(path, workflow.gpu())\n"
        "    workflow.predictions(model, tokenizer, groups['validation'], 'development-predictions.jsonl')\n\n"
        "Use score-isolated.ps1 to score these raw development predictions on Windows.\n"),
        encoding="utf-8", newline="\n")
    return path


def predictions(model, tokenizer, records, path):
    import torch

    model.eval()
    model.config.use_cache = True
    with Path(path).open("x", encoding="utf-8", newline="\n") as stream, torch.inference_mode():
        for row in development_subset(records):
            prefix = token_ids(tokenizer, row["messages"][:-1], True)
            if len(prefix) + 512 > 1536:
                raise ValueError("Development prompt exceeds the predeclared generation budget.")
            inputs = torch.tensor([prefix], device="cuda")
            start = time.monotonic()
            output = model.generate(input_ids=inputs, attention_mask=torch.ones_like(inputs), do_sample=False,
                                    max_new_tokens=512, pad_token_id=tokenizer.pad_token_id)[0, len(prefix):]
            result = {"sample_id": row["sample_id"], "text": tokenizer.decode(output, skip_special_tokens=True),
                      "output_tokens": len(output), "generation_seconds": time.monotonic() - start,
                      "hit_token_limit": len(output) == 512 and output[-1].item() != tokenizer.eos_token_id}
            try:
                candidate = json.loads(result["text"], object_pairs_hook=unique_keys, parse_constant=reject_constant)
                result["contract_keys_valid"] = isinstance(candidate, dict) and set(candidate) == {
                    "name", "source", "parameters", "components"}
            except ValueError:
                result["contract_keys_valid"] = False
            stream.write(json_text(result) + "\n")
            stream.flush()


def unique_keys(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON key.")
    return result


def reject_constant(value):
    raise ValueError(f"Nonfinite JSON constant: {value}")


def release_cuda():
    import torch

    gc.collect()
    torch.cuda.empty_cache()
