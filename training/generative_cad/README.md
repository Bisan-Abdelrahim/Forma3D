# Forma3D Phase 3A

The [Phase 3B report](./phase3b/README.md) covers the full paired baseline, the separate English evaluation set, and the current English-first preparation strategy.

This directory builds a bilingual OpenSCAD pilot, prepares future SFT inputs, and compares model predictions offline. The pilot programs, prompts, and dataset records are repository-original material designated CC0-1.0. That designation applies to the pilot material. [CC0 dedication](https://creativecommons.org/publicdomain/zero/1.0/)

## Stage 3 assessment

The current server loads `Qwen/Qwen3-4B-Instruct-2507`. The local adapter identifies its training base as `unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit` and specifies PEFT causal-LM LoRA, rank 16, alpha 16, dropout 0, no bias, and targets `q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj`, and `down_proj`. The Stage 3 prompt teaches Build123d operation-plan JSON. Its Colab inference reference passes ChatML system/user messages and supplies previous plans and execution feedback on retries. The historical training rows and notebook were absent from the inspected checkout and model folder, so the exact historical JSONL, row counts, and training recipe remain unverified. The project README references the remote training materials.

The local adapter weights, tokenizer, Jinja template, and binary trainer arguments are present. The three base safetensor shards are cached at revision `cdbee75f17c01a7cc42f958dc650907174af0554`. The binary trainer arguments were left untouched. The Stage 3 inference reference uses 4-bit loading, greedy decoding, a 4,096-token context, and at most 1,024 output tokens. Its Windows server budgets 3,600 MiB on GPU with CPU memory available.

**Recommendation:** start a separate adapter from Instruct-2507 after pilot review. OpenSCAD synthesis adds complete programs, parameters, and assemblies to the objective. Keep the Stage 3 adapter as a frozen comparison. Test continuing from it later as a controlled experiment if comparative results justify it. [Qwen Instruct-2507 model card](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507)

## Contract

Each UTF-8 JSONL record has `sample_id`, `family`, `strategy`, `category`, `language`, `task`, `split`, `provenance`, `requirements`, `validation`, and `messages`. Each message is `{"role":"system|user|assistant","content":"string"}`. Only `messages` is model input or supervision. User and assistant content contain serialized JSON.

| Task | User message JSON | Assistant message JSON |
| --- | --- | --- |
| `generate` | `{task, instruction, component_ids}` | `{name, source, parameters, components}` |
| `modify` | `{task, instruction, design}` | Complete revised design body |
| `repair` | `{task, instruction, design, execution_feedback}` | Complete repaired design body |

The requested component IDs let engineering assertions refer to named parts. The model produces source, names, parameter declarations, source selectors, and placements. The wrapper adds `schemaVersion: 1`, a deterministic evaluation UUID, `language: "openscad"`, and the revision. The schema uses Phase 2 `$forma_<id>` parameters, independently renderable components, and XYZ millimeter translations and degree rotations. [Phase 2 manifest](../../docs/openscad-phase-2.md)

| File | Purpose |
| --- | --- |
| `contract.py` | Chat format, strict JSON parsing, and manifest bridge |
| `pilot.py` | Authored design families and independent assertions |
| `dataset.py` | Construction, rejection reports, split audit, and statistics |
| `verification.py` | Geometry, dimensional, position, and sampled clearance checks |
| `evaluate.py` | Tokenizer checks, baseline generation, and scoring |
| `prepare_sft.py` | Train/validation prompt-completion JSONL and future QLoRA plan |
| `colab.ipynb` | Colab setup, pilot preparation, and inference |
| `data/` | Validated splits, held-out benchmark, and measured reports |

## Dataset validation

The pilot uses 18 independently authored families with one generation, modification, and repair case each. English and Arabic are balanced. The held-out families cover twisted extrusion, profile revolution, a rotated jaw pair, and an open truss. Family and strategy IDs cannot cross splits. A normalized source audit compares both original and revised programs for exact and near-duplicate structure. It detects common copies and dimension variants. Semantic equivalence and pretraining overlap remain unverified.

OpenSCAD compiles each reference design, and the Phase 2 runtime validates each component mesh. Independent assertions measure dimensions, component identity, placements, gaps, sampled passages, and unchanged components where applicable. Sampled geometry checks do not establish load capacity, manufacturing tolerance, or fit throughout a mechanism's travel. Those requirements remain separate manual-review items. An initial run rejected three dome targets because tessellation missed the width tolerance and one spacer edit because STL triangle order changed. The dome resolution and order-independent triangle comparison were corrected and rerun. [Validation report](./data/report.json) · [Rejections](./data/rejected.jsonl) · [Measured token statistics](./data/tokens.json)

From the repository root on Windows:

```powershell
$python = '.\backend\.venv\Scripts\python.exe'
& $python -m training.generative_cad.dataset
& $python -m training.generative_cad.evaluate tokens training/generative_cad/data/train.jsonl training/generative_cad/data/validation.jsonl training/generative_cad/data/test.jsonl --local-files-only --output training/generative_cad/data/tokens.json
& $python -m training.generative_cad.prepare_sft training/generative_cad/data backend/outputs/phase3a/sft --local-files-only --language en
```

Use `--output` on the builder for a separate reproducible build. Set `FORMA3D_OPENSCAD_EXECUTABLE` if the CLI needs an absolute-path override.

## Baseline and Colab procedure

Each model receives the same frozen test prompts without their assistant targets. Both conditions use the same base revision, Qwen tokenizer, 4-bit NF4 configuration, greedy decoding, and token budgets. Generation records latency excluding model loading and CAD execution, output length, and whether the output cap was hit. The scorer reports strict JSON, manifest, syntax where observable, rendering, geometry, component correctness, dimensional error, and automatic requirements by task. Missing and invalid responses stay in the denominator. Modification success uses the edited-design assertions, including retention checks where specified. This benchmark is a 12-case pilot over four correlated families.

Use a clean Colab GPU runtime. Target a **16 GB T4 or larger** and allow roughly **15 GB of disk** for weights and outputs. GPU availability varies. Place a Phase 3A checkout at `/content/Forma3D` and copy trusted Stage 3 safetensors, PEFT configuration, and tokenizer files to `/content/stage3`. [Colab notebook](./colab.ipynb)

```bash
cd /content/Forma3D
apt-get update -qq
apt-get install -y openscad
python -m pip install -r training/generative_cad/requirements-colab.txt
export USE_HUB_KERNELS=NO DISABLE_KERNEL_MAPPING=1
OUT=/content/phase3a-results
DATA="$OUT/pilot"
REV=cdbee75f17c01a7cc42f958dc650907174af0554
python -m training.generative_cad.dataset --output "$DATA"
python -m training.generative_cad.evaluate tokens "$DATA/train.jsonl" "$DATA/validation.jsonl" --tokenizer /content/stage3 --local-files-only --output "$OUT/tokens.json"
python -m training.generative_cad.prepare_sft "$DATA" "$OUT/sft" --tokenizer /content/stage3 --local-files-only
python -m training.generative_cad.evaluate generate "$DATA/test.jsonl" "$OUT/base.jsonl" --tokenizer /content/stage3 --revision "$REV" --context-limit 1024 --max-new-tokens 512
python -m training.generative_cad.evaluate generate "$DATA/test.jsonl" "$OUT/stage3.jsonl" --tokenizer /content/stage3 --revision "$REV" --context-limit 1024 --max-new-tokens 512 --adapter /content/stage3
```

The pilot's measured maxima were 504 prompt tokens and 180 completion tokens. Those measurements support a 768-token training length and a 256-token reference-based output budget. Both models exhausted 256 tokens on the first local smoke case, so the paired baseline uses 512 output tokens and a 1,024-token context. The notebook sizes the budgets from train and validation with those baseline floors.

Score generated programs in a disposable environment with no credentials, private mounts, or outbound network. Use OS isolation and resource limits for untrusted OpenSCAD execution. With the same checkout, frozen test and prediction files staged at the paths above:

```bash
python -m training.generative_cad.evaluate score "$DATA/test.jsonl" "$OUT/base.jsonl" "$OUT/base.scored.jsonl" --isolated
python -m training.generative_cad.evaluate score "$DATA/test.jsonl" "$OUT/stage3.jsonl" "$OUT/stage3.scored.jsonl" --isolated
```

## Measured local comparison

The RTX 3050 Ti 4 GB completed one matched generation, modification, and repair case per checkpoint. Manifest-valid completions were reviewed before local OpenSCAD execution. Both models were run with greedy NF4 decoding and a 512-token output cap.

| Metric | Qwen base | Stage 3 LoRA |
| --- | ---: | ---: |
| Strict JSON | 2/3 | 3/3 |
| Valid manifest and rendered, validated geometry | 2/3 | 1/3 |
| All automatic engineering checks | 0/3 | 1/3 |
| Output tokens | 261–512 | 167–279 |
| Inference seconds per case | 20.93–38.18 | 21.07–41.32 |

The successful Stage 3 edit changed jaw depth and position. The base generated valid meshes for two cases but missed the required jaw placement or truss measurements. One base response hit the token cap and stopped mid-JSON. This is the historical Phase 3A smoke run. All 12 authored reference targets passed the separate scorer self-check. [Matched model scores](./data/local-baseline.json) · [Authored reference scores](./data/reference-score.json) · [Phase 3B baseline](./phase3b/README.md)

## Future QLoRA after pilot approval

`prepare_sft` exports conversational prompt/completion splits for train and validation and a proposed `qlora-plan.json`. It excludes the held-out data. Use completion-only loss to mask the instructions, microbatch one, gradient accumulation, gradient checkpointing, and a fresh adapter directory. On T4 use FP16. Use BF16 where supported. [TRL completion-only SFT](https://huggingface.co/docs/trl/sft_trainer) · [NF4 and QLoRA loading](https://huggingface.co/docs/transformers/en/quantization/bitsandbytes)

For a reviewed future run, load the pinned base with NF4, call `prepare_model_for_kbit_training`, and initialize `SFTTrainer` with `LoraConfig(task_type="CAUSAL_LM", **plan["lora"])`, `SFTConfig(output_dir=str(checkpoints), **plan["trainer"])`, the exported JSONL splits, and the same tokenizer as `processing_class`. Verify one optimizer step in the selected Colab environment before a full run. Save checkpoints per epoch, resume with `trainer.train(resume_from_checkpoint=checkpoint_path)`, and export with `trainer.save_model(adapter_path)` and `tokenizer.save_pretrained(adapter_path)`. Keep checkpoints, exported safetensors, and run reports separate from Stage 3. Evaluate the exported adapter with the same commands above and its own `--adapter` path.
