# Phase 3B · Baseline and English-first data audit

Phase 3B keeps the existing Arabic pilot and bilingual regression benchmark intact. Initial fine-tuning data and the new evaluation set use English. The instruction language is a corpus choice. The shared manifest, OpenSCAD runtime, verifier, and editor remain language-independent.

## Pilot audit

All 54 authored references rerendered and passed their existing automatic assertions. The audit confirmed 18 named families and strategies across three disjoint splits. It found no exact duplicate chats or cross-split matches at the existing normalized source-similarity threshold. The 54 chats have 36 distinct target designs because repair deliberately returns to the generation target. The checks found all 18 intended bad inputs, six empty, six disconnected or invalid meshes, and six render failures. [Machine audit](./data/pilot-audit.json)

| Area | What the pilot establishes | What it leaves open |
| --- | --- | --- |
| Geometry diversity | Rotational, polygon, boolean, hull, repeating, support, shell, and assembly constructions appear in the code | Most examples have one body. Nine assembly rows come from three families, so they are correlated rather than nine distinct mechanisms. Complex lofts, irregular transitions, realistic fasteners, and several interacting clearances need more coverage. |
| Reference correctness | 54 component-ID assertions, 63 dimensional checks, 58 segment probes, 9 gap checks, and 2 unchanged-mesh comparisons passed | Angle supports and dome fixtures use only dimensions and component IDs. A segment proves occupancy along one path. It does not prove full hole diameter, wall thickness, curve profile, material distribution, or functional fit. |
| Instructions | English and Arabic each have 27 instructions. Arabic is readable and mixes technical phrasing with occasional conversational wording. Lengths and axes are usually explicit. | Most instructions are short, dimensioned, and single-turn. This cannot establish dialect coverage or performance on underspecified briefs. Some part parameters are underspecified, including nozzle bore profile and jaw Y placement. |
| Parameters | Each revision changes a numeric value. Numeric arrays, strings, and booleans appear in a few examples. Source visibly uses the exposed values in reference designs. | Most cases have one numeric control. Parameter coupling, array-length changes, derived thickness, and broad valid-range sweeps are rare. A correct scalar in JSON alone proves no geometry effect. |
| Assemblies | Named components, a two-part gap, local transforms, and phase-compatible module selection are represented. | AABB separation is not contact, concentricity, collision-free travel, fit over tolerances, or assembly order. Rotation and placement deserve explicit measurement. |
| Edits and repairs | All 18 modifications preserve a source-linked workflow. One revises SCAD structure and one changes placement in addition to parameter edits. | The three repair families are synthetic full-component corruption patterns. Add realistic local faults such as a short cutter, incorrect datum, stale parameter, bad module selector, detached boss, or missing clearance. Require preservation of the correct features. |

The frozen jaw generation target has an authored `Y=34` default. Its 6 mm Y-gap is scored by the existing benchmark even though the prompt specifies only the X offset and rotation. Both checkpoints keep the same frozen score. The supplemental placement check measures the stated X and rotation and adds the requested Y for the modification. The twisted duct bounds and axial probe also do not independently prove the 30° twist. These weaknesses should be corrected in future family-separated examples while preserving this regression benchmark byte for byte.

## Evaluation protocol

The frozen bilingual file has 12 cases, six English and six Arabic, with four generation, four modification, and four repair cases. The benchmark SHA-256 is `a52498012dd77b704ed40bcb52d644c2f8f4ab22572cc3f0a544a6965a6ca4a0`. Generation uses the same exact prompts, Stage 3 tokenizer and template, Qwen base revision `cdbee75f17c01a7cc42f958dc650907174af0554`, greedy batch-one decoding, and NF4 double quantization. The Windows run uses BF16 compute, GPU-only placement, and sequential checkpoint loading.

Both models completed the separate `hinge_leaf.modify` validation case at 640 output tokens and 1,280 context. They emitted 332 and 259 tokens. The frozen baseline retains that ceiling for both conditions and records each token cap hit, timing, CUDA allocator peak, and configuration. [Development calibration](./data/calibration.json)

The CPU scoring container has a read-only root and input mounts, no network, 2 GiB RAM, two CPUs, 64 processes, an unprivileged user, and a small temporary filesystem. Only its separate results mount is writable. OpenSCAD and Python dependency versions are recorded by the [container definition](./Dockerfile). This is an offline evaluation setup. A production worker requires its own isolation review.

The original engineering pass metric uses unchanged Phase 3A assertions. Supplemental diagnostics separate counts from component IDs, measure declared jaw placement and numeric parameter values, exercise a legal thickness/depth override in rendered geometry, and check preserved X/Y dimensions and available features during edits. Failed or unavailable checks are distinguished by measured counts. A render may produce a valid mesh and still fail engineering assertions. CUDA peaks are memory allocated or reserved by PyTorch, which excludes some driver and other-process use. Timing excludes checkpoint load and CAD execution, and should be read as observed local workstation time.

## Measured results and failure analysis

Both models completed inference on **all 12 cases**. The isolated scorer also passed all 12 authored reference targets. [Per-case results, breakdowns, and timing](./results/paired-report.md) · [Base raw outputs](./results/base.jsonl) · [Stage 3 raw outputs](./results/stage3.jsonl) · [Base detailed scores](./results/scored/base.scored.jsonl) · [Stage 3 detailed scores](./results/scored/stage3.scored.jsonl)

- **Generation** passed **0/4** for each model. Five answers stopped at the cap with incomplete JSON across the pair. The remaining generation failures included an empty independent source and invalid parameter metadata. These failure types cannot establish CAD syntax, mesh quality, or engineering correctness because execution was never reached.
- **Modification** passed **2/4 for the base and 4/4 for Stage 3**. The base's jaw edit grew the depth but left a 6 mm gap where the changed placement required 12 mm. Its truss grew to 56 mm rather than preserving 54 mm. Stage 3 preserved all four checked edit invariants. The calibration hinge passed for both models, although both repeated SCAD in the shared source and the independent component source. The runtime needs only the selected component source in that situation. Compact output and clear source ownership are useful development targets. [Calibration scores](./results/scored/)
- **Repair** passed **1/4 for the base and 0/4 for Stage 3**. The base recovered valid geometry in three cases but sometimes lost requirements. Its jaw repair overlapped the reference AABBs by 28 mm along Y, and its truss repair was 3 mm thick instead of 6 mm. Three Stage 3 repairs repeated input execution feedback in the output, which violated the manifest contract. Its remaining repair produced a valid body under the wrong component ID, so the expected bushing measurements were unavailable.
- **English and Arabic** each contributed six cases per model. English passed **2/6 for both models**. Arabic passed **1/6 for the base and 2/6 for Stage 3**. The language groups contain different requests and each family contributes three related tasks. These results establish specific failures, with too few comparable cases for a general language comparison.

Use a new adapter from the pinned Qwen base while keeping Stage 3 frozen. Stage 3's modification result motivates a later controlled initialization comparison. Its generation and repair results give no basis for selecting it as the initial OpenSCAD checkpoint. Neither checkpoint meets a practical launch threshold for new designs on this benchmark. Use validation examples and the audit's coverage gaps to select training improvements. Keep the inspected regression targets excluded from training.

## English-first expansion proposal

The separate **English-only evaluation set** has 12 validated authored examples from four new families. It includes a radial flange, tapered shroud, coaxial register assembly, and stepped counterbore. The set covers creation, revision, and repair. The builder audits its source structures against the bilingual pilot. The English set remains separate from training and receives no Phase 3B model inference. Reserve an additional privately authored, unseen-family final set before the first training run. The repository-visible English set can serve as a development checkpoint without compromising the later blind set. [English evaluation data](./data/english-eval.jsonl) · [Reference validation](./data/english-eval.report.json)

1. **First expansion after approval:** 200–300 accepted English examples across 40–60 families. Start with roughly 45% generation, 30% modification, and 25% correction. Allocate roughly 40% single-body straightforward cases, 40% feature-rich/dependent cases, and 20% longer assemblies and hard corrections. Across the last two tiers, target at least 30% multi-component examples overall.
2. **Scale after error review:** 800–1,500 accepted examples across 80–150 families. Add section lofts and sweeps, rotated patterns, bores and channels, mating profiles, thickness dependencies, force-fit versus running clearances, and nontrivial edit requests. Mix precise specifications with English briefs that require reasonable defaults or documented ranges. Keep correction examples local to realistic failures. Record the original error and verify changed and preserved features.
3. **Quality gates:** separate training, validation, and blind final evaluation by family and construction strategy. Reserve 60–100 private English examples from 15–25 families for the blind final test. Audit normalized near-copies before accepting new data. Render each component, check dimensions plus feature locations and meaningful clearance, and rerender at several parameter values. Review part relationships and ambiguous requirements before accepting a sample. Require two reviewers for unclear or safety-critical fit claims. Preserve all Arabic data for later work, and avoid translation-based augmentation until the English model and benchmark have been reviewed.

Reserve a fresh Qwen3-4B-Instruct-2507 adapter for the first English QLoRA run. The existing LoRA remains a useful frozen comparison. A 16 GiB Colab GPU is a planning target. Start with NF4, batch size one, gradient accumulation and checkpointing, and measure actual throughput and peak memory on the expanded English data. A 1,024-token initial training cap is a workable planning starting point for compact samples. Recompute token lengths and increase to 1,536 or 2,048 only if the longer examples justify it and a short memory dry run passes. Bucket by length and reject silently truncated targets. Colab GPU access varies. [NF4 and QLoRA](https://huggingface.co/docs/transformers/en/quantization/bitsandbytes) · [Colab resource limits](https://research.google.com/colaboratory/faq.html#resource-limits)

## Reproduce on Windows

Run from the checkout root. Keep the same revision and budgets when comparing.

```powershell
$python = '.\backend\.venv\Scripts\python.exe'
$env:HF_HUB_OFFLINE = '1'
$env:USE_HUB_KERNELS = 'NO'
$env:DISABLE_KERNEL_MAPPING = '1'
$dataset = 'training/generative_cad/data/test.jsonl'
$revision = 'cdbee75f17c01a7cc42f958dc650907174af0554'
$flags = @('--revision', $revision, '--local-files-only', '--context-limit', '1280', '--max-new-tokens', '640')
$out = 'backend/outputs/phase3b/reproduction'
& $python -m training.generative_cad.evaluate generate $dataset "$out/base.jsonl" @flags
& $python -m training.generative_cad.evaluate generate $dataset "$out/stage3.jsonl" @flags --adapter models/forma3d_stage3_lora
docker.exe build -t forma3d-phase3b-scorer:1 training/generative_cad/phase3b
& .\training\generative_cad\phase3b\score-isolated.ps1 -PredictionsDirectory $out -OutputDirectory "$out/scores"
& $python -m training.generative_cad.phase3b.report "$out/scores" "$out/paired-report.md"
```

The calibration uses the same generation command with `training/generative_cad/data/validation.jsonl` and `--sample-id hinge_leaf.modify`. To rebuild the authored-only English evaluation set and the pilot audit:

```powershell
& $python -m training.generative_cad.phase3b.audit training/generative_cad/data backend/outputs/phase3b/pilot-audit.json
& $python -m training.generative_cad.phase3b.english_eval backend/outputs/phase3b/english-eval.jsonl
& $python -m training.generative_cad.prepare_sft training/generative_cad/data backend/outputs/phase3b/english-sft --local-files-only
```

The default SFT export selects English only, checks reserved families, and leaves source rows intact. `--language all` remains available for future multilingual research. For an English evaluation checkpoint, generate predictions with `training/generative_cad/phase3b/data/english-eval.jsonl` as input and run the isolated scoring script with `-Benchmark english`. Keep output as evaluation evidence.

## Colab reproduction

Place the checkout in `/content/Forma3D`, with the Stage 3 adapter and tokenizer in `/content/stage3`, and select a GPU runtime. Run the following from a shell cell. The T4 run can use FP16, so local and Colab token sequences need not match exactly. Within either system keep precision and all other settings matched across the pair. Transfer the prediction JSONLs and run metadata back to the isolated scoring machine.

```bash
cd /content/Forma3D
python -m pip install -r training/generative_cad/requirements-colab.txt
export USE_HUB_KERNELS=NO DISABLE_KERNEL_MAPPING=1
DATA=training/generative_cad/data/test.jsonl
REV=cdbee75f17c01a7cc42f958dc650907174af0554
OUT=/content/phase3b-results
python -m training.generative_cad.evaluate generate "$DATA" "$OUT/base.jsonl" --tokenizer /content/stage3 --revision "$REV" --context-limit 1280 --max-new-tokens 640
python -m training.generative_cad.evaluate generate "$DATA" "$OUT/stage3.jsonl" --tokenizer /content/stage3 --adapter /content/stage3 --revision "$REV" --context-limit 1280 --max-new-tokens 640
```
