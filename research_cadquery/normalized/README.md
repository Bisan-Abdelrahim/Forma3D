# Normalization compatibility · Text-to-CadQuery 3B

**Stop the adoption path.** Normalization recovered physical scale in a meaningful subset. Five valid shapes met XYZ tolerances, up from zero. Two met all frozen checks, tying each incumbent on these ten public cases. Eight normalized designs still failed. One of the two automatic passes also contains measurable axis drift.

[All 40 measurements with previews](cases.md) · [CSV](comparison.csv) · [Summary and diagnostics](comparison.json) · [Frozen protocol](protocol.json) · [Normalized descriptions](panel.json) · [Original panel](../panel.json) · [New predictions](cq.jsonl) · [Scoring details](scores.json)

## What the sources establish

- The [paper](https://arxiv.org/abs/2505.06507) and [released data](https://huggingface.co/datasets/ricemonster/Text-to-CadQuery/tree/07ab321a0014a75ebbfab76f4d62a86391fe4565) describe translation of Text2CAD vectors into CadQuery. Two public training examples inspected from the beginning of data/data_train.jsonl pair 0.0714 units with extrusion 0.0703 and height 0.73469388 with 0.7344. Descriptions and targets can differ. This is a spot check, not a distribution estimate.
- Text2CAD [constants](https://github.com/SadilKhan/Text2CAD/blob/669a81472ede2269837c22a4d00070eaac360c82/CadSeqProc/utility/macro.py) set 8 bits and 0.75. [CADSequence.normalize](https://github.com/SadilKhan/Text2CAD/blob/669a81472ede2269837c22a4d00070eaac360c82/CadSeqProc/cad_sequence.py) scales the original bounding box by 0.75 divided by its longest side at default size. Global scale is discarded. [Local sketches](https://github.com/SadilKhan/Text2CAD/blob/669a81472ede2269837c22a4d00070eaac360c82/CadSeqProc/sequence/sketch/sketchsequence.py) have an additional local transform with reconstruction from sketch size and the 255 intervals of the 8-bit grid.
- [Extrusion encoding](https://github.com/SadilKhan/Text2CAD/blob/669a81472ede2269837c22a4d00070eaac360c82/CadSeqProc/sequence/transformation/extrude_sequence.py) rounds and clips signed extents mapped into 0…255. Decoding is 2k/256 − 1, with small-extent special cases. Sketch size decodes to 2k/256. [Conversion](https://github.com/Text-to-CadQuery/Text-to-CadQuery/blob/9a05eea6ef91bbbaf13d0cbfd80c300a4192b46e/data_annotation/convert_cadvec_to_cq.py) uses CADSequence.from_vec with postprocessing and formats decimal coordinates. Neither this grid nor a single divisor of 100 applies to every emitted literal.
- [Official inference](https://github.com/Text-to-CadQuery/Text-to-CadQuery/blob/9a05eea6ef91bbbaf13d0cbfd80c300a4192b46e/inference/generate_qwen25.py) wraps the provided description directly. [Training](https://github.com/Text-to-CadQuery/Text-to-CadQuery/blob/9a05eea6ef91bbbaf13d0cbfd80c300a4192b46e/train/train_qwen25_sft.py) uses that prefix and the target program. There is no documented automatic inference-time conversion from arbitrary millimeters. Upstream source establishes the preprocessing convention, without independently proving the exact code revision used to create every released vector.

## Experiment and controls

The previous plate program directly encoded 0.6016 × 0.4026 and extruded 0.0469. STL extents agree. Original sleeve code extruded 0.3984 and its STL measured 0.39840001. Original STEP files declare millimeters. The mismatch starts in the model response. No unit conversion in extraction or measurement explains the original discrepancy. STL itself lacks units. The two isolated [mm](controls/mm/measurements.json) and [scaled](controls/normalized/measurements.json) box controls both measured 60 × 40 × 5 mm and 12000 mm³ after mesh export and STEP reimport.

Experimental workaround frozen before inference under SHA-256 b3286170646127d2a4cf1cad5bab5f3311f20c67c03bf5a82de8e990b3164d20. Use the longest span L inferred solely from each original instruction. For the shaft combine heights 12 and 28, for the mount consider 6 plus 14. Each numeric token in this particular English panel is a linear measurement. Counts, ratios, directions and ordinal words are preserved. There are no numeric angles or freestanding numeric counts here. The panel-specific converter must not be used as a general units parser. Replace each length d with 0.75d/L to eight decimal places, label units as normalized, retain the exact official template. No input snapping, post-hoc fitting or retries. The original model, NF4 settings, GPU, greedy 2048-token limit and inference code were reused. Previous raw results were read without re-inference. No new weights, training, private data or production changes.

The isolated worker runs the unedited completion. It applies L/0.75 once to the final OpenCASCADE shape before the measured exports. The generated export stays in disposable scratch space. Both actual exports come from the same restored shape. The separate measurement worker checks mesh validity, fixed-axis bounds after translation, analytic volume and frozen point tests. Tolerances remain 0.25 mm per axis and 3% volume. STEP round-trip checks a valid single solid and volume within 0.001%. STEP and supplementary handle counts remain outside the frozen pass rule.

| Arm | Valid STL | Valid STEP | XYZ | Witnesses | Volume | Full | Median s | Peak allocated / reserved bytes |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| V1 |9|N/A|4|2|3|2|39.091|2966376448 / 3110076416|
| V2-216 |4|N/A|3|2|2|2|33.222|3024020480 / 3183476736|
| Original CQ |8|8|0|0|0|0|15.824|2140523008 / 2172649472|
| Normalized CQ |8|8|5|2|3|2|17.700|2122985472 / 2164260864|

Counts out of ten. All ten normalized scripts executed without truncation. All ten exported both formats. Plate and mount failed the single-valid-solid requirement. V1/V2 have no STEP output. Historical timings were collected separately under variable load. No speedup claim follows.

## Failure attribution

| Request | mm per unit | Physical result and diagnosis |
|---|---:|---|
| Plate |80|60 × 40.232 × 5. Hole centers near 3.06 mm from the sides instead of 8. Upper circles cross the edge. Invalid B-rep and five mesh bodies.|
| Sleeve |53.3333|29.877 × 29.871 × 40. All frozen tests pass.|
| Shaft |53.3333|31.957 × 31.951 × 39.998. Automatic pass. The generated centers differ per axis by (0.1686 + 0.140625 − 0.302) × 53.3333, about 0.545 mm radially. The sparse witnesses miss this coaxiality defect.|
| Bracket |53.3333|40 × 40 × 4.165. Thin planar result with no 32 mm upright.|
| Flange |80|59.760 × 59.748 × 8.128. The Y error of 0.252 narrowly exceeds tolerance. The generated radius implies diameter 59.76. Tessellation contributes roughly 0.012 more Y loss. Five handles versus seven, oversized center cut.|
| Enclosure |66.6667|50 × 36.080 × 23.960. Frame has a through opening instead of a 4 mm floor.|
| Slot |64|48 × 24.096 × 12. Through window instead of an open-ended channel with a floor.|
| Pocket |80|60 × 30.120 × 10. Pocket moved to edge. Neither vertical through hole is present.|
| Derived spacer |48|35.856 × 35.849 × 24. Half the outer diameter should be 18. Inner diameter is 27.11 instead of 24. Wrong ratios despite passing volume.|
| Bearing mount |80|60 × 40 × 20.002. Two solids. Base extrusion 0.0781 versus boss start 0.078125 implies a 0.002 mm gap. Offset boss and cutters also miss the requested positions and depths.|

For this panel the extrusion grid corresponds to 0.375–0.625 mm. At L=60 the flange thickness request maps to 0.1 and its nearest grid point 0.1015625 appears as 0.1016, yielding an error of 0.128 mm. At L=50 the enclosure height maps to 0.36, near 0.359375 emitted as 0.3594. These are consistent with quantization. The bearing mount gap is consistent with inconsistent decimal precision. Causation cannot be proven from tokens alone. Wrong construction, topology, axes and ratios persist regardless of uniform scaling. Large physical scale errors improved, but no overall engineering advantage emerged. Stop here.

## Reproduction

Use the existing checkout and local image. The original run is preserved. Freeze and generation intentionally refuse overwrites. The following lists the sequence used for a fresh run. The final command verifies the existing outputs without regenerating them.

```powershell
Set-Location C:\Users\hp\Forma3D
$py = '.\backend\.venv\Scripts\python.exe'
& $py -B -m research_cadquery.normalize freeze
& $py -B -m research_cadquery.normalize infer
& $py -B -m research_cadquery.normalize score
& $py -B -m research_cadquery.normalized_report
& $py -B -m unittest research_cadquery.test_audit research_cadquery.test_normalized
```

13 tests passed including six new checks. New implementation files are normalize.py, normalized_report.py and test_normalized.py. All new run artifacts are in normalized/. The historical panel and original score document hashes were rechecked.
