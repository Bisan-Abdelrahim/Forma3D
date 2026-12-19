# Phase 3F-A full V2 dataset release

Release `v2-full-1` expands the approved 251-record review corpus to **805 English records**. The tokenizer and QA preparation are complete. Fine-tuning is gated on human review and an independent private-set commitment.

| Split | Records | Families | Generation | Modification | Repair |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 575 | 80 | 368 | 119 | 88 |
| Validation | 230 | 23 | 157 | 41 | 32 |
| Total | 805 | 103 | 525 | 160 | 120 |

The final mix is 65.2% generation, 19.9% modification and 14.9% repair. It includes 57 simple, 442 intermediate, 285 complex and 21 unrated inherited pilot examples. There are 190 strategy labels, 332 coarse operation signatures, 241 multi-component records and 805 verified alternative settings. Every generation instruction in the release omits synthetic component-ID hints. All 251 inherited records retain their accepted conversations and original split. The approved review release, V1 data, V1 and Stage 3 weights, and frozen benchmark files were preserved.

## Coverage and review

New recipes combine thirteen stock profiles with distinct machining operations and functional arrangements. The combinations teach changed engineering requirements, such as a through-slot versus a measured floor, a counterseat versus a drain, integral pads versus a separate rotated gauge, and end access versus an offset register. The companion mechanical exercises include a tapered cup with flats, a spoked wheel, an L-shaped spotting bridge, a crank brace and stepped packing ribs. Modification preserves IDs and checks unaffected geometry. Repair targets correct the actual renderable input fault observed by the verifier. Underspecified requests record chosen dimensions as discretionary assumptions.

The four isolated batches accepted 136, 146, 136 and 136 records. Each recipe rendered the original, the alternate, and a negative. **434 valid-mesh negatives** in the full release passed component count and local dimensions, then failed functional assertions. The full corpus passed **15,303 assertions**, including 8,774 section checks. Negative coverage includes translated features, suppressed features, a swapped slot axis, wrong fixed seat depths, reversed floor heights, and shifted mates with wrong clearance.

The first expansion review rejected 29 hex-hole negatives because their displacements left all witnesses unchanged. Increasing the displacement strengthened the counterexample and all 29 passed the negative-fixture gate on selective replay. Completed accepted recipes were reused. The first merge also surfaced brief repeated edit instructions and source matches between the two rounded stock groups. The edit audit now considers the actual starting design supplied with the edit, and both rounded groups are kept together in validation. The final audit reports zero cross-partition lexical matches at the 0.90 threshold and 30 coarse structural groups for inspection. Coarse structural signatures cannot prove geometric novelty. The corpus is still weighted toward fixture stock and machining, and its assembly configurations are narrower than general mechanical CAD. Independent blind evaluation is essential.

The report records original batch checkpoint digests, final release file digests and the protected datasets. The history file retains rejected attempts and their dispositions. Re-merging the same sealed checkpoints produced matching bytes. The earlier approved review batch remains separately available. If a batch is interrupted before its checkpoint is sealed, restart that incomplete batch. Preserve the sealed others and pass `-Resume` to recheck only failed recipes or add later authored fixtures.

All six SFT and plan files matched on a fresh tokenizer run. The full backend suite passed 80 tests, including the pinned-tokenizer replay, family separation, checkpoint tamper rejection, private freeze guard, notebook syntax, and bundle allowlist.

## Windows build and preparation

Run from the repository root in PowerShell with Docker Desktop in Linux mode and the existing backend environment. The stored checkpoints from this release are under `backend/outputs/phase3f/`: `full-batch-1` through `full-batch-4` are the original attempts, and `corrected-1` through `corrected-4` are their validated continuations. Use fresh directories on future builds.

```powershell
Set-Location C:\Users\hp\Forma3D
$py = '.\backend\.venv\Scripts\python.exe'
docker.exe build -t forma3d-phase3b-scorer:1 -f training/generative_cad/phase3b/Dockerfile training/generative_cad/phase3b
$root = 'backend/outputs/phase3f'
$approvedBatches = 1..4 | ForEach-Object { "$root/corrected-$_" }
$reviewBatches = 1..4 | ForEach-Object { "$root/full-batch-$_" }
& $py -m training.generative_cad.phase3f.full merge "$root/rebuild-full" @approvedBatches --history @reviewBatches
& $py -m training.generative_cad.phase3f.prepare "$root/rebuild-full" "$root/rebuild-full-sft" --local-files-only
& $py -m training.generative_cad.phase3f.colab "$root/forma3d-v2-copy.zip"
& $py -m unittest discover -s backend/tests -p 'test_generative_cad*.py' -v
```

To run a fresh independent validation batch, use `powershell.exe -NoProfile -ExecutionPolicy Bypass -File training/generative_cad/phase3f/build-isolated.ps1 -Batch 1 -OutputDirectory backend/outputs/phase3f/new-batch-1`, and similarly for batches 2–4. To resume a sealed batch with rejected recipes, also pass `-Resume` with that checkpoint directory. The same container and source revision produce the engineering data independently of whether successful recipes came from a sealed checkpoint. The report retains the checkpoint lineage, so provenance can differ in a fresh run.

## Tokens and proposed free-GPU experiment

| Tokens | P50 | P90 | P95 | P99 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prompt | 374 | 589 | 655 | 720 | 786 |
| Completion with EOS | 212 | 270 | 301 | 343 | 353 |
| Full sequence | 596 | 831 | 897 | 995 | 1,139 |

Use the pinned `Qwen/Qwen3-4B-Instruct-2507` base and tokenizer at `cdbee75f17c01a7cc42f958dc650907174af0554`, fresh V2 rank-16 LoRA, alpha 32, dropout 0.05, double-quantized NF4, learning rate 0.0001, accumulation eight, batch one, cosine schedule, seed 309 and activation checkpointing. Sequence measurements support 1,280 training context, 512 generation tokens and 1,536 inference context tokens. Comparisons use a shared one-shot budget of at least 640 completion tokens. All labels retain EOS and prompts are masked. The loader rejects context overflow instead of truncating.

The release contains 364,656 training tokens per epoch and an estimated 72 optimizer steps. The up-to-three-epoch plan uses 11 warmup steps and projects **49.9 T4 minutes** from V1's measured runtime, before session variability. V1 reported about 13.83 GiB peak reserved and the V2 maximum input length is unchanged, so a 16 GB-class T4 remains the target and requires a real longest-example dry run. Estimate at least 12 GiB available disk for base cache and about 1–2 GiB for persistent LoRA checkpoints and reports. Keep epoch checkpoints on persistent Drive when using Colab. Free GPU availability and session duration vary. Prefer sequential one- and two-epoch comparisons on development data when time is limited, preserving complete sequences and resumable optimizer state.

## Open and inspect in Colab

1. Upload `training/generative_cad/phase3f/colab_v2.ipynb` using **File → Upload notebook**.
2. Use the Files panel to place `backend/outputs/phase3f/forma3d-v2.zip` at `/content/forma3d-v2.zip`. Use a T4 GPU for any later reviewed training run.
3. Run sections 1–3 to verify the release files, pinned tokenizer and every assistant mask. This is the preparation path. The ZIP contains code, SFT and development records. It excludes private cases, frozen targets, weights, and standalone negative fixtures.
4. For a later approved run, the owner adds `/content/v2-approval.json` with `approved: true`, `reviewed_by`, and lowercase `dataset_report_sha256`, `experiment_sha256`, and `blind_manifest_sha256`. The private evaluator sends only their commitment. Keep both controls disabled until review. Then run the gated memory and smoke cells on the chosen GPU. The notebook discards the smoke model before a fresh training or resume run.
5. Use a `phase3f-train-*` output directory and set `RESUME_FROM` to its full `checkpoints/checkpoint-N` path after a disconnect. Keep dependencies, dataset, config, dtype and approval record consistent. The export is a **provisional lowest-loss checkpoint**, named `forma3d_generative_cad_v2_lora`. Select the final candidate using development engineering scores from retained checkpoints before any private inference.

The independent authoring and acceptance procedure is in [BLIND_EVALUATION.md](BLIND_EVALUATION.md). The private cases remain pending independent authorship. Local geometry verification samples functional sections and clearances. It cannot establish load strength, manufacturing tolerances, actual fit, or physical safety.

## File inventory

- Added this report and `BLIND_EVALUATION.md`, `recipes.py`, `full.py`, `colab.py`, `colab_v2.ipynb`, `blind.py`, and `blind-isolated.ps1` under `training/generative_cad/phase3f/`.
- Added `full-data/{train.jsonl,validation.jsonl,negative-fixtures.jsonl,rejected.jsonl,review-history.jsonl,report.json}` and `full-sft/{train.jsonl,validation.jsonl,train.masked.jsonl,validation.masked.jsonl,qlora-plan.json,v2-experiment.json}` under Phase 3F.
- Updated `phase3f/.gitattributes`, `README.md`, `build.py`, `build-isolated.ps1`, and `prepare.py`. Extended `phase3d/data.py` and `phase3d/workflow.py` with configurable context, run naming and export settings. The V1 defaults were preserved.
- Added `backend/tests/test_generative_cad_phase3f_full.py`. The Colab ZIP, sealed checkpoints, replays, and regression logs are local artifacts under `backend/outputs/phase3f/`.
