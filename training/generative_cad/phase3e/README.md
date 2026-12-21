# Phase 3E local adapter import and engineering evaluation

The Windows workstation uses the existing cached Qwen base, the archived Stage 3 adapter, and the imported Generative CAD V1 adapter. OpenSCAD execution stays inside the restricted Phase 3B Docker image. These steps perform inference and evaluation only.

## Imported artifacts

- `models/forma3d_generative_cad_v1_lora/` holds the adapter and original exported files. Validation checked all 504 LoRA tensor keys, shapes, and all 33,030,144 finite values.
- `backend/outputs/phase3e/import/` holds the original standalone predictions, metrics, warnings, loss plot and SHA-256 index. The ZIP and its sibling downloads remain in `C:\Users\hp\Downloads`. The standalone metrics and loss plot matched their ZIP members byte for byte.
- The archive configuration and fingerprints matched the original Phase 3D run configuration and all 13 frozen/release files. The imported tokenizer and chat template reproduced all 207 prepared records. The archive identifies Qwen revision `cdbee75f17c01a7cc42f958dc650907174af0554`. The adapter safetensors SHA-256 is `52298d19561c5a5ca5a452f32eb258c9673bbd59718ae293cecbd6e3bc342275`.

## Reproducibility and numerical diagnostics

The loader resolves the immutable Hugging Face commit and checks the snapshot directory, config and complete numbered safetensors shard set before loading by local path. It checks CUDA-only placement, architecture, target shapes, NF4 and nested quantization. This avoids dependence on Transformers filling its private `_commit_hash` field. The phase uses the same recorded greedy inference protocol, with optional Hub kernels disabled as in Phase 3B. [Hugging Face snapshot documentation](https://huggingface.co/docs/huggingface_hub/guides/download)

Future training reports serialize non-finite diagnostics as JSON `null` and record their source paths and values in `numerical_warnings.json`. Non-finite training or validation losses and invalid LoRA weights block export. The notebook prints the numerical diagnostics, and the PEFT setup uses the pinned API's `activation_checkpointing_kwargs`. The original recovered metrics and warnings are preserved.

The supplied Colab export records 60 Trainer steps over three epochs and validation loss of 0.340052, 0.251445 and 0.237256. Checkpoint 60 had the lowest loss. The exported Trainer runtime is 887.82 seconds; the reported notebook display was 14m36s. Peak GPU allocation and reservation during training were 10.52 GiB and 13.83 GiB. The warning at `log[16].grad_norm` corresponds to logged step 17. The following norm was finite and the learning rate repeated across those two log entries. An FP16 scaled-gradient overflow or another non-finite backward operation is consistent with this pattern. The archived logs lack a per-step scaler trace or optimizer outcome, so the exact cause and whether an update was skipped remain unresolved. [PyTorch mixed precision documentation](https://docs.pytorch.org/docs/2.15/notes/amp_examples.html)

## Existing Colab development predictions

| Case | Geometry | Requirements | Parameter replay or main failure |
| --- | --- | --- | --- |
| dome_shield.generate.base | Valid | Failed | 16 × 16 × 2 mm versus a 32 × 32 × 16 mm target; named parameter missing |
| dovetail_gauge.generate.base | Valid | Failed | X/Y dimensions reversed and feature probes failed; requested override rejected |
| flared_hopper.generate.base | Empty | Failed | OpenSCAD produced empty geometry |
| fluted_post.modify.dimension | Valid | Passed | Alternate setting passed |
| hinge_leaf.modify | Valid | Passed | Alternate setting passed |
| hose_clamp_blank.modify.dimension | Valid | Failed | X dimension 44 mm versus 38 mm; alternate failed |
| marker_stand.repair | Valid | Passed | Alternate setting passed |
| paint_well.repair | Valid | Passed | Alternate setting passed |
| pedal_display.repair | Valid | Passed | Alternate setting passed |

All nine passed strict JSON, the assistant contract, manifest validation, and component membership. The existing scorer counted eight meshes as valid and five passing all original engineering checks. The separate parameter replay applied the released parameter ID and alternate setting to the original candidate, with five full alternate passes. The median Colab development generation time was 31.48 seconds. These examples come from development validation.

## Frozen bilingual comparison

| Model | All checks | Generation | Modification | Repair | English | Arabic, exploratory |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen base | 3/12 | 0/4 | 2/4 | 1/4 | 2/6 | 1/6 |
| Stage 3 LoRA | 4/12 | 0/4 | 4/4 | 0/4 | 2/6 | 2/6 |
| Generative CAD V1 | 4/12 | 0/4 | 3/4 | 1/4 | 3/6 | 1/6 |

V1 passed the soft-jaw repair and failed the soft-jaw modification where Stage 3 showed the reverse pattern. V1 produced 11 strict JSON objects, 10 valid manifests and 6 valid geometries. Failures included three render errors, one empty repair, one invalid manifest, a misplaced jaw, and one repair response truncated at the 640-token cap. The archived scorer reports overlapping failure categories per case. The bilingual benchmark has four correlated design families and cannot isolate a language advantage.

The Phase 3B scorer's reported p50 was 18.28 seconds for V1, with a peak of 3.00 GiB reserved during generation. The archived base and Stage 3 p50 values were 35.61 and 56.26 seconds on the same RTX 3050 Ti. Different completion lengths and run conditions affect those timings.

## Frozen English comparison and Phase 4 decision

| Model | Valid geometry | All checks | Generation | Modification | Repair | Median seconds | Peak reserved GiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen base | 3/12 | 1/12 | 0/4 | 1/4 | 0/4 | 35.43 | 2.83 |
| Stage 3 LoRA | 5/12 | 3/12 | 0/4 | 3/4 | 0/4 | 38.15 | 3.03 |
| Generative CAD V1 | 12/12 | 7/12 | 1/4 | 4/4 | 2/4 | 22.64 | 3.00 |

V1's only fully correct new design was the transition shroud. All four modifications passed. The remaining English failures were missing or misplaced flange bores, shroud and counterbored-seat repair features, wrong coaxial component identity or placement, and a counterbored-seat dimension mismatch. All 12 V1 responses were strict JSON and valid manifests and ran within the token budget. See the generated comparison report for all model and case results.

V1 shows meaningful improvement on this small frozen English set, particularly for modifications. New-design reliability remains weak across the development and bilingual sets and is 1/4 on frozen English. The recommended next step is to improve engineering-focused generation data and run another controlled experiment after establishing the private holdout. Use the development failures to design evaluation and training coverage, keeping both frozen benchmarks fixed. Mesh validation and sampled engineering witnesses leave physical fit, strength, safety and manufacturability for independent review.

## Windows reproduction

Run from `C:\Users\hp\Forma3D` on `feature/generative-cad`. The benchmark script uses the existing cached GPU model files and checks the original paired run metadata. Docker Desktop needs the Linux `forma3d-phase3b-scorer:1` image. Use unused output paths for reruns.

```powershell
Set-Location C:\Users\hp\Forma3D
$phase3ePython = '.\backend\.venv\Scripts\python.exe'
& $phase3ePython -m training.generative_cad.phase3e.import_adapter "$env:USERPROFILE\Downloads" models backend/outputs/phase3e/import
powershell.exe -NoProfile -ExecutionPolicy Bypass -File training/generative_cad/phase3d/score-isolated.ps1 -Predictions backend/outputs/phase3e/import/development-predictions.jsonl -OutputDirectory backend/outputs/phase3e/development-replay
powershell.exe -NoProfile -ExecutionPolicy Bypass -File training/generative_cad/phase3e/compare.ps1 -OutputDirectory backend/outputs/phase3e/comparison
$phase3eComparison = 'backend/outputs/phase3e/comparison'
& .\training\generative_cad\phase3b\score-isolated.ps1 -Benchmark bilingual -Conditions v1 -PredictionsDirectory "$phase3eComparison/bilingual" -OutputDirectory "$phase3eComparison/bilingual-scores"
& .\training\generative_cad\phase3b\score-isolated.ps1 -Benchmark english -Conditions base,stage3,v1 -PredictionsDirectory "$phase3eComparison/english" -OutputDirectory "$phase3eComparison/english-scores"
& $phase3ePython -m training.generative_cad.phase3e.audit $phase3eComparison
```

Reference hashes and the banned-family and canonical-source overlap checks run before inference. The archive intentionally uses two different reporting protocols. The bilingual benchmark keeps its original Phase 3B scoring, including the supplementary parameter probe. The English benchmark uses its original engineering assertions for all three conditions. Keep each benchmark's denominator and scorer intact when comparing models.

## Private blind holdout

Have a teammate with no role in model selection independently author prompts and engineering acceptance criteria for new families, create reference manifests, and test them using the isolated scorer. The teammate checks family and canonical-source overlap against the development corpus, freezes the blind set with SHA-256 fingerprints, and keeps prompts, solutions, and assertions under separate access. Freeze the adapter, inference settings and scoring procedure before the blind run. Share aggregate results after scoring; preserve the hidden references for future comparisons. Do not use the private targets for training or prompt tuning.
