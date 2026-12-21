# Phase 3F-A V2 review batch

See [the full V2 release](FULL_RELEASE.md) for the subsequent expansion and dedicated Colab workflow. This document describes the approved review batch.

This release is the first reviewed expansion batch, `v2-review-batch-1`. It is a development artifact and a starting point for review before scaling toward 800–1,000 records. It preserves the V1 corpus, Stage 3 and V1 adapters, the runtime, and both frozen benchmarks. The proposed V2 experiment remains gated on corpus review and an independently frozen blind set.

| Split | Records | Families | Generation | Modification | Repair |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 194 | 66 | 91 | 60 | 43 |
| Validation | 57 | 19 | 29 | 15 | 13 |
| Total | 251 | 85 | 120 | 75 | 56 |

The release combines 207 inherited records and 44 new records. The new batch contributes 29 generation, 8 modification, and 7 repair records. The complete review corpus is about 48% generation, 30% modification, and 22% repair. The 65/20/15 distribution applies to the intended larger corpus. To reach about 900 records near that mix, subsequent batches would add roughly 465 generation, 105 modification, and 79 repair records. Review novel functions and combined constraints at each batch boundary before admitting further examples.

The corpus includes 4 simple, 83 intermediate, 143 complex and 21 unrated inherited pilot records. It contains 85 strategy labels, 96 coarse structural signatures, 103 multi-component examples and 251 verified alternative settings. The new accepted rows and their alternatives passed 631 checks, including 400 section witnesses. All 29 valid-mesh negative fixtures were rejected by engineering assertions.

| Tokens | P50 | P90 | P95 | P99 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prompt | 375 | 592 | 658 | 720 | 786 |
| Completion with EOS | 208 | 317 | 331 | 353 | 353 |
| Full sequence | 614 | 894 | 969 | 1,070 | 1,139 |

All 251 examples fit the derived 1,280-token training context and retain their assistant labels and EOS. The measured sequence lengths suggest 512 completion tokens and a 1,536-token inference context for this batch. The rough three-epoch T4 projection for the review batch is 17.2 minutes, based on measured V1 runtime and relative train token count.

Two isolated builds matched byte for byte for the release dataset, negative controls, rejection log, and report. Two tokenizer preparations also matched for all conversational exports, masks, and experiment configuration. All 74 backend tests passed.

## Development evidence and changes

The nine V1 development predictions all passed strict JSON and manifest validation. Eight produced valid meshes. Zero of the three new-design cases passed all engineering checks. The dome had the wrong envelope and failed a sampled feature check, the dovetail reversed X and Y and failed groove probes, and the hopper produced empty geometry. One sound modification changed an unintended envelope dimension. Five predictions passed the released parameter replay. This points to spatial construction, scope preservation, and actual parameter behavior. The available tests leave the relative contributions of corpus coverage and model capability unresolved.

The inherited corpus already covered many operations and 93 multi-component rows. It relied largely on envelope checks and binary finite segments. The new families exercise fractional placement, floor depth, nesting, symmetry and hole count, crossed bores, slanted passage interpolation, shared-width dependencies, world-axis rotations, offset clearance, and unrelated features that must survive a dimension change. Examples include a staggered drill pattern, a stepped blind recess, a rotated registration coupon, and an independently positioned plug and collar. The new prompts use real part roles and anchors. One deliberately underspecified recess records a discretionary 5 mm pocket depth separately from its mandatory dimensions. No physical safety or strength assurances are included.

The output contract remains the four-key Forma3D contract. V2 generation copies omit the synthetic `component_ids` user hint and teach the model to assign valid IDs from part roles. Existing IDs remain in the supplied manifest on modification and repair. The V1 messages and frozen benchmark prompts remain intact. For a future natural-language evaluation arm, bind generated components to authored roles with a predeclared one-to-one mapping based on uniquely specified role labels and observable geometry or placement. Report missing or ambiguous assignments as failures. Freeze that mapping procedure before inference. Keep the existing benchmark comparisons on their released protocol.

## Verification, provenance, and correction history

The isolated build reuses the Phase 3B network-disabled OpenSCAD runner and the Phase 3C mesh and geometry verifier. New section witnesses compare the ordered surface intersections along an axis-aligned line. They check both sides of pockets, bore floors and seats, and independently positioned parts. Each new family is rendered at two distinct parameter settings; acceptance requires a change in geometry measurements and all authored requirements at both settings. A physically renderable negative must pass part count and local dimensions while failing at least one engineering check. A repair example uses the exact negative's observed failure and restores the validated design. Scope-preserving edits compare unaffected part meshes where applicable.

The first isolated run rejected the diagonal drain because the axial witness omitted the one-millimeter cutter end caps. The corrected analytic witness accounts for those caps instead of widening tolerance. The final structural audit quarantined a separately authored indexing ring because its name- and number-stripped operation sequence also occurred in a frozen family. It is absent from the train, validation, and SFT records. See `data/review-history.jsonl` and `data/rejected.jsonl`.

Source and instruction shingle checks prevent cross-partition near-duplicates, and the manifest family's construction strategy stays in one partition. The operation sequence and block shape provide a second, coarse structural check beyond lexical matching. They flag some different functions with similar program skeletons, such as a blind pocket, a through-slot, and a scupper tray. Those reviewed cases have distinct functional geometry and probes. The check cannot prove geometric distinction under all equivalent program transformations. Related generation, edit, and repair rows can intentionally share the same correct assistant target within a family. The test rejects duplicate full conversations. The fingerprints cover all protected Phase 3C, bilingual, English evaluation, and SFT inputs.

New fixtures are original repository-authored exercises under the existing CC0-1.0 fixture convention. Treat the repository-held negative manifests as offline test artifacts, separate from the accepted assistant targets. Section witnesses and directional gaps are sampled evidence. Strength, manufacturing feasibility, tolerances, all-surface interference, and physical fit still require engineering review.

## Reproduce on Windows

Use the Phase 3B scorer image and a cached tokenizer for `Qwen/Qwen3-4B-Instruct-2507@cdbee75f17c01a7cc42f958dc650907174af0554`.

```powershell
Set-Location C:\Users\hp\Forma3D
git branch --show-current
docker.exe build -t forma3d-phase3b-scorer:1 -f training/generative_cad/phase3b/Dockerfile training/generative_cad/phase3b
powershell.exe -NoProfile -ExecutionPolicy Bypass -File training/generative_cad/phase3f/build-isolated.ps1 -OutputDirectory backend/outputs/phase3f/new-rebuild
$phase3fPython = '.\backend\.venv\Scripts\python.exe'
& $phase3fPython -m training.generative_cad.phase3f.prepare backend/outputs/phase3f/new-rebuild backend/outputs/phase3f/new-sft --local-files-only
& $phase3fPython -m unittest discover -s backend/tests -p 'test_generative_cad*.py' -v
foreach ($phase3fFile in @('train.jsonl','validation.jsonl','rejected.jsonl','negative-fixtures.jsonl','report.json')) {
    $published = (Get-FileHash "training/generative_cad/phase3f/data/$phase3fFile").Hash
    $rebuilt = (Get-FileHash "backend/outputs/phase3f/new-rebuild/$phase3fFile").Hash
    if ($published -ne $rebuilt) { throw "Rebuild mismatch: $phase3fFile" }
}
```

## Prepare SFT in free Colab

Transfer the checkout, including the hash-pinned datasets, and locate it at `/content/Forma3D`. The following cells only prepare token IDs, assistant-only masks and the experiment configuration. Run OpenSCAD validation on Windows through the isolated wrapper.

```bash
cd /content/Forma3D
python -m pip install -r training/generative_cad/requirements-colab.txt
python -m training.generative_cad.phase3f.prepare training/generative_cad/phase3f/data /content/forma3d-v2-sft
cat /content/forma3d-v2-sft/v2-experiment.json
```

The plan pins the V1 base and tokenizer revision, NF4 double quantization, fresh rank-16 LoRA, alpha 32, dropout 0.05, learning rate 0.0001, microbatch one, accumulation eight, cosine scheduling and checkpointing. Warmup is based on approximately 5% of the estimated steps for up to three epochs. Preserve assistant-only loss; derive the context and completion budget again after the next expansion. Keep 640 generation tokens as the comparison floor for V1 versus V2, with both models sharing the same budget and context.

The future training entry point must consume the versioned V2 config and verify V2 dataset and SFT fingerprints. Use the V2 isolated section verifier for development cases carrying those assertions. The existing Phase 3D notebook checks the V1 release and remains a V1 workflow. V2 is an experiment plan and prepared data in this phase. Run an actual longest-sequence forward/backward pass and optimizer smoke step on the chosen GPU before the future experiment. Colab T4 uses FP16 and Kaggle CUDA can select BF16 where native support exists. Activation memory depends on the longest sequence. A new run can compare one-epoch and two-epoch checkpoints using development metrics before committing to three. Save epoch checkpoints to owner-controlled persistent storage and resume with the same revision, dtype, dependencies, data fingerprint, and optimizer state. Reserve multiple GiB for checkpoint state and base cache. The V1 export was about 126 MiB for adapter weights alone. Extrapolating V1's actual T4 timing at comparable token lengths puts a 900-row, 80% training split at roughly 67 minutes for three epochs, before session variability. Free sessions can interrupt, so plan to resume.

## Independent blind evaluation and acceptance gates

Have a teammate with no role in corpus authoring or checkpoint selection independently create 30–50 English cases, ideally around 36, with roughly 20 generation, eight modification, and eight repair cases. Include parametric alternatives and assemblies as cross-cutting tags. Spread the cases across distinct unseen families; freeze the sample IDs, prompts, expected roles, fixture values, geometry assertions, manual review conditions, and agreed scoring rubric. Use original requirements and references, independently validated in the isolated scorer. Record SHA-256 for every file and a dated signed manifest under separate access. The dataset builder and training team must never receive those targets. Provide the independent owner with fingerprints and family/strategy inventories to check overlap without disclosing the private data. The independent owner should audit exact source, shingles, operation skeleton, and functional similarity and quarantine doubtful overlaps.

Before the blind run, choose V2 using a predefined development procedure, freeze V1 and V2 adapter digests, prompts, settings, scoring code, and resource measurement protocol. Use the same pinned base, tokenizer, one-shot greedy decoding, context, generation cap, and isolated scorer for both. Keep the inspected bilingual and English benchmarks as regression sets. Report paired case transitions and counts, with generation, modification, repair, parametric alternatives, assemblies, JSON, manifests, geometry, latency, and VRAM separate. Blind scores stay unavailable until model and settings decisions are locked.

Predeclare the following experimental gates before training:

- In development, require at least 95% strict-contract and manifest validity, monitor valid mesh rates, and select among checkpoints by engineering pass rate with generation as the primary tie-breaker.
- On the private set, require a gain of at least 15 percentage points on generation and at least three more paired generation wins than losses. Require an overall engineering pass gain and no more than one-case regression in either modification or repair.
- Require at least 90% valid geometry and strict JSON on the private set. Measure alternate-parameter and assembly success separately. Require no more than a one-case regression on each applicable subset.
- Use the same GPU and record peak allocated/reserved memory and median generation latency. Prefer a result that fits the existing 4 GiB inference workflow, with no more than 20% median latency increase at the same token budget. Escalate resource tradeoffs for separate review.
- Freeze a second independent blind set before reconsidering a failed gate. No private targets are authored in this phase, and acceptance is a gate for offline experimentation rather than production readiness.
