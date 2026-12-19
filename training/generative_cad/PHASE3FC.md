# Forma3D Phase 3F-C engineering evaluation

This is a local evaluation record. All paths start at C:\Users\hp\Forma3D unless absolute. No adapter was deployed or trained here. The independent AI-authored 40-case English holdout stayed outside this work. Only its supplied commitment was compared with the approval record. No private files were sought, opened or run.

## Artifact and release verification

- Original C:\Users\hp\Downloads\forma3d-v2-adapter-and-reports.zip retained. SHA-256 4cf7d35515b2ece54980df996e5176540f7da36f2262438616dffeb77e7bc14e.
- Imported into models/v2-3fc-4cf7d35515b2. The complete 25-member allowlist, size and path checks, CRC and extracted byte comparisons passed. See backend/outputs/phase3fc-v1/audit.json for every file hash, including states, configuration, diagnostics, tokenizer and loss plot. Optimizer states were excluded upstream. Local hashes establish identity, without proving external provenance.
- Dataset report 6f5fbdefed7971c3d21d5acffab8fdc6d59c77ca4835554d0068f37d649e53aa and experiment ddb4c2a82d11cde318167dc50679d86dd97e3d1407d39b22adc63bfb8993ebcf matched the release, referenced files and separate affirmative approval. The approval binds 684f46867e4eebb8366cf678fd7a2bc12239c707797580d0bc113a8f2489e648. Only the independent owner can verify the underlying private bytes.
- Qwen/Qwen3-4B-Instruct-2507 revision cdbee75f17c01a7cc42f958dc650907174af0554 matched the plan, adapters and local model. Cached shard fingerprints are in structure.json. The offline cache lacks three ancillary repository files (.gitattributes, LICENSE, README.md). All three weight shards are present.
- Each V2 copy and the V1 baseline passed shape, rank, key and finiteness checks across 504 tensors and 33,030,144 LoRA parameters. Rank 16, alpha 32, dropout 0.05, causal LM, seven projections. All V2 adapter configurations hash to 88c27e13912aaa07e77fbc66757ba6a48c433e96ad52619297bf133e37855c1f.

| Adapter location | adapter_model.safetensors SHA-256 |
|---|---|
| models/forma3d_generative_cad_v1_lora | 52298d19561c5a5ca5a452f32eb258c9673bbd59718ae293cecbd6e3bc342275 |
| checkpoints/checkpoint-72 under import | f6fbbc2121c1d85609729623bdce2bc7209b9454a2325c204400cc720cdae72b |
| checkpoints/checkpoint-144 | 23224046c90b0b7228c28bb99a72788e3f4af77c068b7202580316fbc63aa959 |
| checkpoints/checkpoint-216 | 5e27f01df83a4f2da2ded74b18a1f7b985135e30155478730df496c0e4d51a34 |
| forma3d_generative_cad_v2_lora under import | 23224046c90b0b7228c28bb99a72788e3f4af77c068b7202580316fbc63aa959 |

The export matches 144 byte for byte on weights and configuration. Stage 3, V1 and the original export remain separate.

## Training audit

The archived T4 run used NF4 QLoRA, FP16 compute, 1,280 tokens, three epochs, microbatch one, accumulation eight, seed 309, cosine schedule, 11 warmup steps and learning rate 0.0001. All 216 logged updates matched the checkpoint histories through each save. No nonfinite metrics, invalid losses or bad LoRA weights were reported. The trainer recorded about 3,452 seconds versus the supplied 57m19s. Timing boundaries may differ. Smoke success and dry-run loss and memory figures are owner-reported. A standalone smoke or dry-run trace was unavailable.

| Step | Last logged loss | Mean of 72 updates | Median | Validation |
|---|---:|---:|---:|---:|
|72|0.175200|0.312748|0.222211|0.187755|
|144|0.000957|0.063482|0.053848|0.177913|
|216|0.000224|0.039820|0.036413|0.203821|

The headline training losses describe the last update only. The unweighted 216-update mean 0.13868313 agrees with trainer loss. These means differ from token-weighted losses. The final accumulation group is shorter (575 modulo 8 is 7). Validation rose 14.6% from the minimum as the training mean fell further. This supports overfitting risk without proving memorization.

All 805 token sequences matched the prepared data. System, user and assistant prefix labels were masked to -100, completion labels matched tokens including EOS, and attention covered each unpadded example. Causal teacher forcing includes prior answer tokens during training. Inference strips the final message. No unexpected user keys, exact target in the user payload, or identical starting design was found. No sequence exceeded context (maxima 1,139 train and 1,011 validation). The exported tokenizer vocabulary and template digest was 3541ab92295fac8b4f105bcd6b99e172c0d9bf61452b84dab6aaa301db31827c. Both tokenizers produced identical prefixes and full sequences. Padding IDs differ (151643 export, 151654 historical). Batch-one unpadded evaluation uses the historical tokenizer throughout.

Train and validation had 80 and 23 disjoint families, 575 and 230 unique prompts, 471 and 196 distinct answers. There were zero shared prompts, answers or canonical source signatures. Answers were unique within each task, so reuse occurred across tasks. Two operation skeletons were shared across partitions, covering eight validation rows. Training has 217 skeletons, validation 117. The largest five training families cover 221/575 and the largest four validation families 173/230. Repeated syntax, related edits and repairs, and concentration can make next-token prediction easy even when novel designs fail. This audit checks artifacts and code, without reconstructing the original GPU batches.

## Public design and scoring

The dev/protocol.json SHA-256 a5e96da9f8b8772ac9ca72b09d20e44e82dbcdd7a3e1afcc4e85ad08b8605122 was frozen before prediction. It records exact IDs, hashes, scoring definition and selection. The scorer implementation was sealed before model scoring in dev/scorer.json (dc0c6e69c9ec601eb26880d46c13f455211c563f6dd3ba5534af14af5a7c77a2). All 24 public references passed primary plus alternate validation in the sandbox.

Full validation would require 920 decodes. The fixed 24-case challenge panel represents all 23 validation families plus an additional complex assembly repair. It includes spatial checks, rotations, parametric changes, six assemblies and varying complexity. Family balancing deliberately changes prevalence. These are small, previously available development cases and results have selection bias.

All four models used one RTX 3050 Ti Laptop GPU serially with the pinned base, shared Stage 3 tokenizer, double-quantized NF4, BF16 compute, greedy batch one and 640 new tokens. Sampling-only flags had no effect. Context was 1,536 to accommodate a longest 706-token prefix. Frozen historical evaluations use 1,280 and their original scoring. Times are median synchronized generation excluding model loading. Peaks are PyTorch allocated and reserved bytes, excluding other device consumers.

The local Phase 3B image runs read-only with network disabled, UID 65534, no capabilities, no privilege escalation, bounded CPU, memory, processes and temporary storage. OpenSCAD ran only there. Outputs must parse as strict JSON with exactly the four model keys, normalize, render valid solids, bind all parts and preserve requested and surviving IDs. Exact component IDs bind first. A single remaining pair binds directly. Larger unmatched sets need a unique perfect matching of local XYZ dimensions within published tolerance. No axis permutations or repeated attempts. Overrides use exact parameter ID and type first, otherwise a unique type, compatible unit and original value. A missing unit is allowed in alias lookup. Ambiguity fails. Binding changes assertion identifiers only.

Full success requires every primary check and all checks after changing one exposed parameter with an observable geometry change, without token exhaustion. Assembly counts cover component, dimension and applicable placement, bounds and gap checks. Explicit unchanged checks have their own denominator. Modification preservation additionally requires surviving IDs and all primary checks. A section or ray mismatch can indicate a missing, misplaced or wrongly sized feature. It cannot distinguish all causes. Failed prerequisites prevent downstream measurements. Sparse witnesses and single overrides cannot prove general design correctness, physical strength, tolerance, material suitability, actual fit, safety or manufacturability.


## Public results and immutable choice

Counts out of 24 unless a row specifies otherwise. Primary and replay are independent checks. A replay pass alone cannot rescue a failed primary case.

| Measure | V1 | 72 | 144 | 216 |
|---|---:|---:|---:|---:|
| Strict JSON |24|24|24|23|
| Exact output keys |24|24|24|23|
| Manifest |20|24|24|22|
| OpenSCAD execution |19|18|18|17|
| Valid geometry |17|16|17|17|
| Component roles resolved |15|15|17|17|
| All primary assertions |9|6|8|9|
| Parameter replay |9|6|8|9|
| Full |9|6|8|9|
| Generate /13 |0|0|0|1|
| Modify /6 |6|4|5|5|
| Repair /5 |3|2|3|3|
| Assembly relationships /6 |3|4|4|4|
| Full assemblies /6 |3|3|3|3|
| Explicit unchanged /2 |2|2|2|2|
| Modification preservation /6 |6|4|5|5|
| Simple /3 |1|2|2|2|
| Intermediate /5 |2|0|0|1|
| Complex /14 |5|4|5|5|
| Unrated pilot /2 |1|0|1|1|
| Median seconds |26.412|26.328|26.091|84.906|
| Peak allocated bytes |3161651200|3161652224|3161651200|3156303872|
| Peak reserved bytes |3414163456|3414163456|3414163456|3422552064|

Execution includes successful OpenSCAD completion when the subsequent final mesh check fails. Empty geometry counts as an execution failure. Metrics are gated by earlier checks. Failure categories below overlap. Zero indicates no recorded occurrence, including when an earlier failure prevented measurement.

| Cases with failure or diagnostic | V1 | 72 | 144 | 216 |
|---|---:|---:|---:|---:|
| Token cap / invalid JSON |0|0|0|1|
| Manifest rejected after parsing |4|0|0|1|
| Render error |0|1|1|0|
| Empty geometry |1|5|5|5|
| Invalid mesh |2|2|1|0|
| Fewer parts than required |1|2|1|0|
| Unresolved roles |2|1|0|0|
| Different component ID set, including allowed aliases |8|11|10|8|
| Primary dimension error |4|4|4|4|
| Primary section or segment feature mismatch |6|7|8|7|
| Override unresolved or already at requested value |2|2|2|1|
| Alternate parameter rejected |1|0|0|0|
| Alternate geometry mismatch |3|7|7|7|
| Alternate dimension mismatch |2|2|2|3|

The system clock jumped during 216 and the scoring watcher timed out. Inference finished normally. Scoring resumed on the original sealed predictions. The fifth generation lasted 4,529.36 seconds by the timer. The device also ran slower afterwards. The median excluding just that sample is 83.234 seconds. All original rows remain in the primary figures. Speed differences cannot be attributed to adapter choice. Memory stayed within the 4 GiB class.

Selection was restricted to V2. Add full and generation passes, subtract two per lost modification or repair beyond one per task versus V1. Break ties by more full passes, higher minimum of modification and repair counts, more replay passes, fewer truncations, then earlier step. Scores were 4, 8 and 10. **Checkpoint-216** won on engineering outcomes despite higher validation loss. Candidate path models/v2-3fc-4cf7d35515b2/checkpoints/checkpoint-216, weight SHA-256 5e27f01df83a4f2da2ded74b18a1f7b985135e30155478730df496c0e4d51a34. The public selection.json digest is 7c85580f62b1a6c92692d8530a84ed890fc5db86c70174e7ac1d75a97fd86625. It was written before regression inference and is pinned in the owner entrypoint.

Against V1, 216 gained roller_scraper.generate.base and filleted_corner_diagonal_pair_raised_lands.repair, lost spring_saddle.modify.dimension and dovetail_gauge.repair, and tied on 20. The generated scraper passed as swept_corner_scraper with length bound to span and a genuine change to 47. The lost edit failed dimensions and the lost repair failed a segment witness. Overall success tied V1. The public generation gain is one case and too small to justify deployment. The one capped output occurred on calibration_wedge_pair.generate.

Raw predictions, run metadata and score records are under backend/outputs/phase3fc-v1/{dev,english,bilingual}. The sealed selection includes per-case transitions and all development score hashes. The V1 frozen predictions were preserved separately in their original Phase 3E location.

## Independent owner's later run

The private launcher was prepared only after selection. It has not run on any private data. It verifies the committed manifest and the digest covering every byte of cases.jsonl, records individual row digests, and checks the 24/8/8 split. The public manifest format commits a single combined case-file digest. Individual row hashes are additional run records. The owner must independently compare the recorded role policy with dev/protocol.json and phase3fc_score.py. The public manifest schema has no machine-readable mapping policy. The confirmation switch attests that the policies match. **If they differ or are unknown, do not confirm or run.** Preserve the earlier independent policy and have the owner review compatibility before any predictions. Never adjust mapping in response to predictions.

On the local Windows machine with the verified public artifacts and cached model, Docker running locally and the same pinned image, use local non-synced directories on disk outside the checkout. Enter the frozen folder first and a new sibling output path second. Use the same stable power state throughout. These commands are for the owner only after protocol review.

```powershell
Set-Location -LiteralPath 'C:\Users\hp\Forma3D'
$env:HF_HUB_OFFLINE='1'
$env:HF_HUB_DISABLE_TELEMETRY='1'
$env:WANDB_DISABLED='true'
$frozen = Read-Host 'Absolute folder containing freeze-manifest.json and cases.jsonl'
$output = Read-Host 'New absolute local output folder outside the checkout and frozen folder'
& .\backend\.venv\Scripts\python.exe -B -m training.generative_cad.phase3fc_private --frozen "$frozen" --output "$output" --confirm-identical-frozen-binding
if ($LASTEXITCODE -ne 0) { throw 'Comparison stopped. Preserve the output for owner review.' }
```

The launcher checks the selected adapter, baseline, scoring image and source, freezes prompt hashes, model settings, denominators and code before decoding, and rejects context overflow. It supplies only task, instruction and the prior design for edits or repairs. Expected errors, answers, assertions, alternatives and metadata stay out of prompts. Opaque IDs follow original line order. Only after both serial runs does it write scoring cases into the owner output. Preserve the entire output privately, including run-lock.json, predictions, scores and paired.json. No remote API is needed. The owner must review unresolved roles and applicability independently.

Acceptance requires at least 15 percentage points and three net generation wins (effectively four out of 24), an overall gain and losses of at most one each in modification, repair, applicable assembly relationships and replay. Require V2 JSON, manifest and geometry at least 36/40 each. The resource goals are 4 GiB and median latency at most 1.2 times V1 under comparable conditions. The automatic gate conservatively checks both allocated and reserved memory. No private acceptance claim follows from these public results.

## Frozen regressions after selection

English SHA-256 224dcfeaba91ac30fee9a97547f0b3d6a842d2232e16d95809b335979706aa15 and bilingual a52498012dd77b704ed40bcb52d644c2f8f4ab22572cc3f0a544a6965a6ca4a0 matched. These previously examined benchmarks use the original evaluate and Phase 3B scorers respectively, with historical identifier requirements and without the new development definition of full success. Both use the 640-token cap. V1 archived raw predictions were rescored alongside fresh 216 outputs in the same restricted image. Dataset hashes, IDs, revision, tokenizer, GPU, library versions, quantization, dtype, context and generation settings matched for each pair. V1 reproduced every historical pass/fail. No repeated V1 generation was needed for engineering comparisons. Runtime figures are descriptive only because the runs were at different times and power conditions varied. Historical base and Stage 3 are contextual baselines. Their bilingual metadata records the requested pin without separately confirming the loaded revision.

| Set | Base /12 | Stage 3 /12 | V1 /12 | 216 /12 |
|---|---:|---:|---:|---:|
| English |1|3|7|6|
| Bilingual |3|4|4|4|

| Set and model | Generate, modify, repair each /4 | JSON, manifest, geometry each /12 | Cap | Median s | Allocated, reserved bytes |
|---|---|---|---:|---:|---|
| English V1 |1,4,2|12,12,12|0|22.636|3043715584, 3217031168|
| English 216 |0,4,2|10,10,10|1|25.629|3042414080, 3219128320|
| Bilingual V1 |0,3,1|11,10,6|1|19.032|3034130432, 3221225472|
| Bilingual 216 |0,3,1|12,11,9|0|27.778|3018993664, 3152019456|

English lost transition_shroud.generate and coaxial_register.repair and gained counterbored_seat.repair. All bilingual pass/fail outcomes matched even with improved mesh validity. See regression.json for paired outcomes and fingerprints. No results were used to change the selection.

## Verification and scope

Eleven automated tests passed using the following command from the repository root.

```powershell
& .\backend\.venv\Scripts\python.exe -B -m unittest training.generative_cad.test_phase3fc
```

Coverage includes public seals, host render refusal, unique and ambiguous bindings, remapping, selection and penalties, prompt hygiene, directory separation, immutable choice and acceptance boundaries. Owner checks used synthetic objects only. Private end-to-end execution remains deliberately untested. Additionally, 24/24 reference controls passed, 96 public predictions were scored, and 24 new regression outputs were paired with 24 archived V1 predictions.

New files under training/generative_cad are phase3fc_import.py, phase3fc_report_audit.py, phase3fc_run.py, phase3fc_score.py, phase3fc_isolate.py, phase3fc_results.py, phase3fc_private.py, test_phase3fc.py and this report. Only new phase-specific files and ignored artifacts were produced. Existing UI, training files, datasets, historical reports and production code were left alone. No Git staging, commit or push.

Recommendation — retain V1 in place. Review the public failures, power conditions and pre-existing role policy before deciding whether to spend the independent comparison on the locked 216 candidate. Do not use private results to switch checkpoints. No Phase 4 work has begun.
