# Frozen bilingual paired results

Observed completions: base **12/12**, Stage 3 **12/12**.

Conditional metrics use the measured denominator. Placement applies to three assembly cases. The frozen success rows retain the original assertions.

| Metric | Qwen base | Stage 3 LoRA |
| --- | ---: | ---: |
| Strict JSON | 9/12 | 10/12 |
| Valid manifest | 7/12 | 5/12 |
| Verified OpenSCAD syntax | 7/7 | 5/5 |
| Rendered | 7/12 | 5/12 |
| Validated mesh | 7/12 | 5/12 |
| Correct component count | 7/12 | 5/12 |
| Correct component IDs | 7/12 | 4/12 |
| Dimensions within tolerance | 5/7 | 4/5 |
| Correct declared parameter | 7/12 | 5/12 |
| Override changed expected geometry | 6/7 | 4/4 |
| Correct declared placement | 1/3 | 1/3 |
| Preserved checked edit requirements | 3/4 | 4/4 |
| Passed frozen engineering checks | 3/12 | 4/12 |
| Modification pass | 2/4 | 4/4 |
| Recovered valid geometry on repair | 3/4 | 1/4 |
| Repair engineering pass | 1/4 | 0/4 |

## Per-case output

| Case | Language | Qwen base | Stage 3 LoRA |
| --- | --- | --- | --- |
| twisted_duct.generate | en | Fail (invalid source) · 322 tokens, 29.5 s | Fail (truncated json) · 640 tokens, 120.1 s |
| twisted_duct.modify | ar | Pass · 193 tokens, 17.7 s | Pass · 142 tokens, 20.7 s |
| twisted_duct.repair | en | Pass · 413 tokens, 45.9 s | Fail (invalid manifest, repair did not recover valid geometry) · 462 tokens, 60.5 s |
| revolved_bushing.generate | ar | Fail (truncated json) · 640 tokens, 67.6 s | Fail (invalid source) · 234 tokens, 31.4 s |
| revolved_bushing.modify | en | Pass · 185 tokens, 20.0 s | Pass · 98 tokens, 12.8 s |
| revolved_bushing.repair | ar | Fail (invalid manifest, repair did not recover valid geometry) · 439 tokens, 46.9 s | Fail (incorrect component identity, component identity check failed, incorrect dimensions, failed sampled feature, repair lost engineering requirements) · 305 tokens, 38.5 s |
| soft_jaw_set.generate | en | Fail (truncated json) · 640 tokens, 91.5 s | Fail (invalid manifest) · 510 tokens, 108.6 s |
| soft_jaw_set.modify | ar | Fail (incorrect declared placement, incorrect assembly relationship) · 346 tokens, 40.2 s | Pass · 167 tokens, 56.3 s |
| soft_jaw_set.repair | en | Fail (incorrect assembly relationship, repair lost engineering requirements) · 327 tokens, 35.6 s | Fail (invalid manifest, repair did not recover valid geometry) · 206 tokens, 73.3 s |
| lattice_beam.generate | ar | Fail (truncated json) · 640 tokens, 67.3 s | Fail (truncated json) · 640 tokens, 230.4 s |
| lattice_beam.modify | en | Fail (incorrect dimensions, failed preservation check) · 263 tokens, 26.3 s | Pass · 137 tokens, 45.0 s |
| lattice_beam.repair | ar | Fail (incorrect parameter dependency, incorrect dimensions, repair lost engineering requirements) · 261 tokens, 26.1 s | Fail (invalid manifest, repair did not recover valid geometry) · 279 tokens, 93.1 s |

## Frozen engineering passes by group

| Group | Qwen base | Stage 3 LoRA |
| --- | ---: | ---: |
| task · generate | 0/4 | 0/4 |
| task · modify | 2/4 | 4/4 |
| task · repair | 1/4 | 0/4 |
| language · ar | 1/6 | 2/6 |
| language · en | 2/6 | 2/6 |
| complexity · assembly | 0/3 | 1/3 |
| complexity · single solid | 3/9 | 3/9 |

## Timing, lengths, and allocator peaks

| Metric | Qwen base | Stage 3 LoRA |
| --- | ---: | ---: |
| P50 latency | 35.61 s | 56.26 s |
| Total measured latency | 514.72 s | 890.75 s |
| P50 output length | 327.00 tokens | 234.00 tokens |
| Max dimension error among measured components | 3.00 mm | 0.00 mm |
| Peak allocated GPU memory | 2753.08 MiB | 2880.30 MiB |
| Peak reserved GPU memory | 2904.00 MiB | 3048.00 MiB |
| Output cap reached | 3 | 2 |

The scored JSONL includes per-check errors, actual and expected measurements, and CUDA telemetry. Language and complexity groups are small and use different prompts. Treat differences as case-level diagnostics.
