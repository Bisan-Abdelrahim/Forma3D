# Phase 3D Colab QLoRA preparation

The experiment uses `Qwen/Qwen3-4B-Instruct-2507` at `cdbee75f17c01a7cc42f958dc650907174af0554` for both weights and tokenizer. The pinned tokenizer reproduces the released Phase 3C token IDs and assistant boundaries for all 207 examples. Its vocabulary and template fingerprint is `3541ab92295fac8b4f105bcd6b99e172c0d9bf61452b84dab6aaa301db31827c` and EOS is `151645`. The notebook downloads this public revision without a repository token. [Pinned model revision](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/tree/cdbee75f17c01a7cc42f958dc650907174af0554)

## 1. Transfer and open in Colab

From the Forma3D root in Windows PowerShell:

```powershell
Set-Location C:\Users\hp\Forma3D
git branch --show-current
New-Item -ItemType Directory -Force backend/outputs/phase3d/upload | Out-Null
.\backend\.venv\Scripts\python.exe -m training.generative_cad.phase3d.bundle backend/outputs/phase3d/upload/forma3d-phase3d.zip
```

The bundle is created once at the chosen path. It contains the two Python workflow modules, required package metadata, and hash-pinned release artifacts. The four frozen pilot and evaluation files are bundled solely for fingerprint verification. Only the Phase 3C development files supply prompts or labels. The archive excludes model weights, Git metadata, environment files, and secrets.

1. Go to [Google Colab](https://colab.research.google.com/). Select **File → Upload notebook** and open `training/generative_cad/phase3d/colab_finetune.ipynb`.
2. Select **Runtime → Change runtime type → T4 GPU** or a larger NVIDIA GPU.
3. In the **Files** sidebar, upload `forma3d-phase3d.zip` to `/content` at its original filename.
4. Run sections 1–12 in order. Restart if the dependency installation asks, then rerun from section 1. Turn on `USE_DRIVE` in section 4 if the run must survive a runtime reset.
5. Review the real dry-run and smoke-step memory reports. Section 13 discards the smoke adapter and builds a fresh adapter. In section 14, change `RUN_FULL_TRAINING` to `True` when ready.
6. Run the remaining sections for validation, export, reload and downloads. Enable `DOWNLOAD` in section 19 to download both the adapter package and raw validation predictions.

A checkout is an alternative to the ZIP. Set `ROOT` in section 3 to a checkout containing these exact Phase 3C files and the Phase 3D code. Upload from your local checkout if the branch contents have yet to be published.

## 2. Exact initial configuration

| Setting | Value |
| --- | --- |
| Dataset | 158 English train, 49 English validation, separated by family and strategy |
| Base weights | Frozen CUDA bitsandbytes 4-bit NF4, double quantization |
| Compute | FP16 on T4, BF16 only if natively supported |
| LoRA | Rank 16, alpha 32, dropout 0.05, no bias |
| Targets | `q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj`, `down_proj` in all 36 layers |
| Expected trainable count | 33,030,144 parameters; the notebook verifies the count and names after PEFT creation |
| Optimizer and schedule | Paged AdamW 8-bit, learning rate 0.0001, three warmup optimizer steps, cosine decay |
| Run | Three epochs maximum, batch 1, accumulation 8, gradient checkpointing, seed 309 |
| Loss | Causal LM loss on assistant completion labels with EOS; right padding masks labels with `-100` |
| Context | Maximum 1,280 tokens; longest released row 1,139; variable-length collation with no truncation or packing |

The pinned config has 2,560 hidden features, 9,728 MLP intermediate features, 32 query heads and 8 KV heads at 128 features each. The loader checks the shape and NF4 state of each target. The expected count sums `rank × (in_features + out_features)` across the seven projections and 36 layers. [Pinned architecture](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/cdbee75f17c01a7cc42f958dc650907174af0554/config.json)

The notebook pins Transformers 5.27.0, PEFT 0.22.0, Accelerate 1.16.0 and bitsandbytes 0.50.2 and keeps Colab's CUDA-compatible PyTorch. Torch, CUDA, dtype, library versions and device capacity are captured in the experiment reports. Fresh Colab dependency installation and GPU execution still require an actual Colab run.

## 3. Memory and experiment review

A 16 GB-class T4 is the target. Peak allocated and reserved memory are reported separately. The dry run performs forward and backward on the longest training example. The smoke step uses a fresh Trainer to exercise the optimizer, then its adapter is discarded. The full run records gradient norms where available, learning rate, training and validation loss, step and epoch, runtime and peak memory. The forward/backward peak does not include all optimizer and allocator costs. [bitsandbytes hardware and quantization](https://huggingface.co/docs/transformers/en/quantization/bitsandbytes)

If CUDA runs out of memory, restart the Colab runtime to clear stale allocations and rerun the checks, preferably on a GPU with more memory. Retain microbatch one, checkpointing, and the complete prepared examples. Record any changed memory settings in a new experiment. Keep free disk space for the public base download and up to three checkpoints.

Checkpoint selection is lowest assistant-only validation loss across all 49 rows, evaluated once per epoch. After selection, reload the adapter and generate raw predictions at a fixed budget of 512 completion tokens. The subset is fixed before training by sample-ID order, taking three cases per task across nine distinct validation families. JSON contract checks on reload are a first gate. The isolated scorer checks strict JSON, the manifest, execution, meshes, and engineering requirements.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File training/generative_cad/phase3d/score-isolated.ps1 -Predictions C:\path\development-predictions.jsonl -OutputDirectory backend/outputs/phase3d/experiment-scores
```

Reuse the Phase 3B scorer image `forma3d-phase3b-scorer:1`. Compare scores by task with a base run on the same nine prompts and generation settings if making improvement claims. Watch for training loss falling while validation loss rises, raw generations copying exact training solutions, or valid JSON paired with poor engineering scores. Nine development cases are a diagnostic and cannot establish general model improvement. Colab exports text only. It does not execute generated OpenSCAD.

The frozen bilingual and English evaluation sets remain reserved until after model selection. Before the final evaluation, a separate owner should privately author unseen-family prompts and engineering criteria, check them for overlap with development data, validate reference designs in isolation and record the release SHA-256. Keep the targets with that owner and select the model and inference settings before revealing any private scores.

## 4. Resume and export

Each new experiment creates a unique run directory. Checkpoints are saved after each epoch under `checkpoints/checkpoint-N`, including optimizer and scheduler state. For an interrupted run, restart the notebook, choose the same dtype and dependencies, and set `RESUME_FROM` in section 13 to the complete numbered checkpoint in the original run location. Use only trusted checkpoints from your own run. The workflow compares dataset hashes, revision, configuration, versions and checkpoint step before resuming. A failure before the first epoch save requires starting a new run. Drive is optional and provides persistent storage.

The selected adapter exports to `forma3d_generative_cad_v1_lora/` inside the run. It includes adapter safetensors and config, tokenizer, training configuration and metrics, fingerprints, memory diagnostics, loss plot, README and the reload JSON-contract report. The base weights are loaded separately at the pinned revision when reloading. The raw development predictions remain a sibling file for isolated scoring. A reload yielding zero contract-valid responses is reported as a failed inference check even if the weights load successfully.
