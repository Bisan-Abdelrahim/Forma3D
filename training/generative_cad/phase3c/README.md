# Phase 3C English generative CAD development dataset

The Phase 3B baseline passed all engineering checks for 3/12 bilingual benchmark cases with Qwen3-4B and 4/12 with the frozen Stage 3 LoRA. Neither condition passed a new-design task on that set. This small benchmark motivated requirements on rendered geometry and safe modifications in the development data. Phase 3C does not run inference or training.

## Layout

- `spec.py`, `solids.py`, and `assemblies.py` contain authored programs, user instructions, edits, and independent geometric witnesses. They are offline fixtures. No external model, training source, or translation service was used. New fixtures follow the pilot's CC0-1.0 convention.
- `build.py` adapts the existing JSON contract, Phase 2 manifest validator, mesh runtime, and engineering verifier. `autobuild.ps1` runs it with the Phase 3B Docker image.
- `data` contains the English train and validation JSONL files, rejection log, release report, and SHA-256 fingerprints. OpenSCAD programs are serialized as JSON strings and are suitable for review without rendering.
- `sft.py` produces conversational SFT exports, token statistics, and explicit labels in `sft`. The tokenizer comes from the local Stage 3 bundle by default. The proposed QLoRA run uses a fresh adapter against the original base checkpoint.

## Release results

| Split | Families | Generation | Modification | Repair | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Training | 43 | 68 | 53 | 37 | 158 |
| Validation | 13 | 23 | 14 | 12 | 49 |
| Total | 56 | 91 | 67 | 49 | 207 |

The release uses 56 labeled construction strategies. It includes 186 new English records and 21 English pilot records. There are 4 simple, 52 intermediate, 130 complex, and 21 unrated pilot records. Ninety-three records contain multiple components. Every record has a validated alternate setting. The report counts 3,237 passing engineering assertions across the original and alternative settings.

Representative rows include `wedge_shim.generate.feature` for an extruded section with a tether bore, `v_pulley.modify.dimension` for a revolved V-groove remapped to a larger diameter, and `roller_fork.generate.feature` for a cross-axis roller, a fork with coaxial bores, and a separately positioned cap. `lab_sample_caddy.repair` repairs a malformed component orientation.

The release rejected zero rows. Authoring runs caught a fixed-radius pulley probe, a dovetail probe touching a groove boundary, and a dome bore that initially produced degenerate faces and then reduced the top dimension. The dome now uses an off-apex vent. A replay also exposed an unchanged-part check whose result depended on how OpenSCAD triangulated a coplanar surface.

| Token range | P50 | P90 | P95 | P99 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prompt including generation prefix | 428 | 602 | 667 | 720 | 786 |
| Completion including EOS | 223 | 318 | 331 | 353 | 353 |
| Full sequence | 649 | 921 | 981 | 1,070 | 1,139 |

The recommended training context is 1,280 tokens. The recommended inference context is 1,536 tokens with a 512-token completion budget. All 207 sequences fit the recommended training context.

## Validation and grouping

The builder checks strict JSON round trips and the exact four-key assistant contract. The runtime validates OpenSCAD selectors, parameters, transforms and program dependencies, then checks each isolated STL mesh. Independent conditions check the expected component list, local dimensions, finite-segment witnesses, world-space poses, directional assembly gaps and unchanged exported meshes. The alternative setting is re-rendered with its own geometry check set. Modified samples verify unaffected assembly members with exact mesh comparison first. If tessellation differs, the verifier checks identical poses, bounds and volume within tolerance, and compares vertices and face centers against the other surface in both directions. Membership edits supply complete designs with stable IDs and preserve each retained component.

The repair input is created from the original program or manifest. Its measured failure is recorded as runtime or engineering feedback, with engineering observations excluding the expected answer. The accepted target must pass its own full checks. Faults include syntax, undefined parameters, module lookup, incompatible component selectors, malformed transforms, disconnected and empty geometry, dimensions, missing geometry features, and misplaced assembly parts.

Families and labeled construction strategies remain within one development split. An independent hash assigns new strategies to partitions, preserving the released English pilot assignments. All four input fingerprints are checked before and after the build. Both frozen benchmarks are searched for reserved families and source/instruction similarity. The cross-family audit compares canonical source token 5-grams and normalized instruction token 3-grams for exact matches and Jaccard similarity at or above 0.90, reporting matches within development splits and rejecting any across partitions. Generation and repair can intentionally share the same target and instruction inside one family. Numeric variants and related sibling tasks remain in that family.

The similarity audit is lexical. Human review is needed for geometrically equivalent but syntactically different programs, and strategy labels are authored. Finite segments and directional bounds give sampled evidence. They cannot certify all mating surfaces, contact or interference, strength, deflection, load capacity, manufacturability, tolerances or physical fit. Assembly poses may be inspection or exploded layouts. Reuse any components only after independent engineering review.

For a future private blind set, have an independent data owner register distinct families and related strategy groups, then author and validate the private prompts, checks, and reference programs outside this repository. The data owner can compare the private corpus with a fingerprinted export of this development set and record the holdout checksum. Freeze adapter, training recipe, and generation settings before scoring. Release aggregate scores and review notes while keeping prompts and target programs private until the holdout is retired.

## Windows PowerShell

Run these commands from the repository root with Docker Desktop in Linux container mode and the backend virtual environment installed. The Phase 3B image pins OpenSCAD and its mesh tooling. An existing image with this tag can be reused.

```powershell
Set-Location C:\Users\hp\Forma3D
git branch --show-current
docker.exe build -t forma3d-phase3b-scorer:1 -f training/generative_cad/phase3b/Dockerfile training/generative_cad/phase3b
powershell.exe -NoProfile -ExecutionPolicy Bypass -File training/generative_cad/phase3c/autobuild.ps1 -OutputDirectory backend/outputs/phase3c/rebuild
$phase3cPython = '.\backend\.venv\Scripts\python.exe'
& $phase3cPython -m training.generative_cad.phase3c.sft backend/outputs/phase3c/rebuild backend/outputs/phase3c/sft --tokenizer models/forma3d_stage3_lora --local-files-only
& $phase3cPython -m unittest discover -s backend/tests -p 'test_generative_cad*.py' -v
$phase3cFiles = 'train.jsonl', 'validation.jsonl', 'rejected.jsonl', 'report.json'
foreach ($phase3cFile in $phase3cFiles) {
    $expectedHash = (Get-FileHash "training/generative_cad/phase3c/data/$phase3cFile").Hash
    $actualHash = (Get-FileHash "backend/outputs/phase3c/rebuild/$phase3cFile").Hash
    if ($actualHash -ne $expectedHash) { throw "Fingerprint mismatch for $phase3cFile" }
}
```

The runner is unprivileged, network disabled, read-only except for the dedicated output mount and 128 MiB temporary filesystem, with capped memory, CPU and processes. The backend runtime enforces per-execution time and bounds for source, output, and component counts. Run dataset construction only through this isolated wrapper. This is an offline review setup for repository-authored data. Production execution still requires an independently secured worker and an unauthenticated or public endpoint must not mount the repository or data exports.

## Colab preparation, without training

Stage the Forma3D checkout in `/content/Forma3D` and its Stage 3 tokenizer files in `/content/phase3c-tokenizer`. The tokenizer directory needs tokenizer JSON, configuration, chat template, and associated vocabulary assets. Model weights are unnecessary for this command. Use the already validated dataset from the checkout.

```bash
cd /content/Forma3D
python -m pip install -r training/generative_cad/requirements-colab.txt
python -m training.generative_cad.phase3c.sft \
  training/generative_cad/phase3c/data /content/phase3c-sft \
  --tokenizer /content/phase3c-tokenizer --local-files-only
cat /content/phase3c-sft/qlora-plan.json
```

The mask exporter compares the actual tokenizer's generation prefix against the full chat template, checks EOS presence, assigns `-100` to every system/user/header token in that prefix, and retains every assistant completion label. No truncation or packing is applied. Use separate prompt/completion files with the compatible completion-only SFT loader, or use the masked files with a label-preserving collator and `-100` padding. The reported completion length includes EOS and template suffix.

For future QLoRA, start with 4-bit NF4 double quantization, LoRA rank 16, alpha 32, dropout 0.05, microbatch 1, gradient accumulation 8, checkpointing, and no packing. Use the training context and generation budget from `qlora-plan.json`. On a 16 GB T4, use FP16 compute and a memory-efficient optimizer such as paged AdamW 8-bit. Four billion 4-bit weights alone are roughly 2 GB before quantization metadata, higher-precision tensors, adapters, gradients, and activations. Run a memory and throughput dry run on the longest sequences before scheduling training. No GPU peak memory or training run was measured in this phase.
