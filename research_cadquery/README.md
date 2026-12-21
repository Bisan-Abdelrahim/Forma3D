# Forma3D · local Text-to-CadQuery evaluation

**Decision — stop here.** The specialized model generated readable code and eight valid individual solids, yet matched none of ten millimeter specifications. Both existing adapters met two. This small public challenge cannot rank general CAD capability or establish significance. It provides no basis for replacing the production path. No training, editor, data, database or private holdout work was performed.

[Open the local gallery](gallery.html) for all 30 raw answers, corresponding requests, checks, measured dimensions, timings, previews, logs and CAD links. Previews are independently framed projections with approximate depth sorting. Inspect measurements for size. Treat all generated artifacts as untrusted. Do not execute the source files locally.

## Sources and licensing

- [Xie and Ju, arXiv 2505.06507](https://arxiv.org/abs/2505.06507) studies directly predicting CadQuery programs. Its dataset and similarity metrics differ from this absolute-dimension challenge.
- Official [repository snapshot](https://github.com/Text-to-CadQuery/Text-to-CadQuery/tree/9a05eea6ef91bbbaf13d0cbfd80c300a4192b46e), [training prompt](https://github.com/Text-to-CadQuery/Text-to-CadQuery/blob/9a05eea6ef91bbbaf13d0cbfd80c300a4192b46e/train/train_qwen25_sft.py), [inference](https://github.com/Text-to-CadQuery/Text-to-CadQuery/blob/9a05eea6ef91bbbaf13d0cbfd80c300a4192b46e/inference/generate_qwen25.py) and [annotation exporter](https://github.com/Text-to-CadQuery/Text-to-CadQuery/blob/9a05eea6ef91bbbaf13d0cbfd80c300a4192b46e/data_annotation/convert_cadvec_to_cq.py) establish the instruction/response format, completion-only decode, strip and result convention. No chat wrapper or output repair. The disposable directory includes the numeric stlcq shard folder expected by the native exporter. This directory handling was added after observing its path and rechecked with a control. Original Python and engineering checks stayed fixed.
- [ricemonster/Text-to-CadQuery-Qwen2.5-3B](https://huggingface.co/ricemonster/Text-to-CadQuery-Qwen2.5-3B/tree/476f6247f2f0eb41b15deaf1dae7ace5945c6ecc) was downloaded at 476f6247f2f0eb41b15deaf1dae7ace5945c6ecc to ignored models/cq-476f6247. The two safetensor shard hashes and tokenizer digest were verified against the Hub metadata in verify_weights.py. [1.5B fallback](https://huggingface.co/ricemonster/Text-to-CadQuery-Qwen2.5-1.5B/tree/c681b5856f8356146c1481881925017884e2d530) was verified by metadata only. The 3B ran all ten requests on CUDA.
- [Qwen2.5-3B-Instruct terms](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE) cover noncommercial research and evaluation, require requesting a license for commercial use, and impose redistribution and notice obligations. The [1.5B base](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct) lists Apache 2.0. Neither specialized card declared a separate license, and the inspected project snapshot lacked a top-level license. The upstream research permission supports this academic evaluation. Independent permission for fine-tuned contributions and repository reuse remains unclear. Obtain written clarification before redistribution or deployment. No upstream implementation was vendored.

## Protocol

[panel.json](panel.json) SHA-256 c7857d018a577141dcbf151d2c3342a6627454e593fdc729fd350dbb0c4a0acf freezes ten English instructions, analytic volumes, dimensions and expected occupied and empty points before inference. [freeze.json](freeze.json) also binds the input generator and Forma prompts. All models received the same description. Each model ran once per case, serially on a 4 GB RTX 3050 Ti Laptop GPU using double-quantized NF4, BF16 compute, greedy batch one and no CPU fallback. Torch 2.11.0+cu128, Transformers 5.27.0 and bitsandbytes 0.50.2. V1 and V2-216 used their existing Qwen3-4B-Instruct-2507 pin, historical tokenizer and manifest contract with 640 new tokens within 1536. CQ used the native Qwen2.5 prompt, model defaults with sampling off and 2048 new tokens within a 4096 guard. No prompt truncation. The larger CQ allowance follows its model card. Three V2 responses reached 640. No second attempts.

Geometry is scored independently of editor metadata. For Forma, parse strict JSON and extract component sources or declared shared modules. Supply declared parameter values and transforms even if metadata validation fails. No guessed code for missing modules or incomplete JSON. For CQ extract the stripped completion and run as-is in Docker. A script must finish, a single connected closed positive-volume STL must result, and CQ must also pass kernel validity and solid count. Mesh coordinates are translated to bounding-box minimum, without rotating or changing scale. Each extent has 0.25 mm tolerance and volume 3% to allow tessellation differences. Non-axis-aligned ray parity checks every listed material and void point. Full passes require all checks without truncation. Features include location, wall thickness, cutouts and shoulder witnesses. They are sampled, so extra features between probes could escape detection. The independent post-score handle counts in results/topology.json use Euler characteristic to check through openings on valid meshes. They neither identify blind recesses nor prove placement and had no effect on selection. STEP validity requires successful reimport as a valid single solid and volume agreement within 0.001% of original B-rep.

## Observations

| Per ten | V1 | V2-216 | CQ 3B |
|---|---:|---:|---:|
| Extracted |9|7|10|
| Executed |9|6|9|
| Valid geometry |9|4|8|
| Valid and XYZ within tolerance |4|3|0|
| Valid and volume within tolerance |3|2|0|
| Valid and feature witnesses pass |2|2|0|
| Through-opening count matches, supplementary |6|4|5|
| Full |2|2|0|
| Capped |0|3|0|
| Forma manifest |3|7|N/A|
| Median generation seconds |39.091|33.222|15.824|
| Peak allocated bytes |2966376448|3024020480|2140523008|
| Peak reserved bytes |3110076416|3183476736|2172649472|

Latency excludes loading and CAD execution. Run order was V1, V2, CQ while model downloads, image building and some CPU scoring overlapped parts of the experiment. Local load and power conditions varied. Treat observed speed as descriptive. Absolute geometry comparisons use each engine's native tessellation. Tiny CQ dimensions mean placement probes also fail at the requested scale.

| Case and target XYZ mm | V1 | V2-216 | CQ 3B measured XYZ mm or failure |
|---|---|---|---|
| Plate 60×40×5 | holes at x42 instead of 52 | pass | 0.602×0.403×0.0469, four holes |
| Sleeve 30×30×40 | pass, manifest rejected | pass | 0.303×0.303×0.398 |
| Shaft 32×32×40 | missing shoulder | parse error in SCAD | 0.249×0.249×0.398, equal radii and shifted axis |
| L bracket 40×30×32 | height 4 | capped | 0.398×0.1875×0.0391 |
| Flange 60×60×8 | absent module source | seven bodies | 59.8×59.79×0.0781, repeated concentric circles, invalid B-rep |
| Enclosure 50×36×24 | height 12 | corner cuts instead of cavity | 0.5×0.359×0.242, open bottom |
| Slotted guide 48×24×12 | unit cube | capped | 0.477×0.239×0.117, channel absent |
| Pocket 60×30×10 | 40×12×10 | two bodies | 0.602×0.302×0.102, through openings absent |
| Derived spacer 36×36×18 | pass | height 1.317 | 0.358×0.358×0.5 |
| Bearing mount 60×40×20 | height 6 | capped | BRep_API command not done |

Eight of ten CQ programs yielded valid single-solid STEP round trips. Nine STEP files are preserved, including the failed flange. The 24 primary STL files and 24 previews include invalid or mismatched designs. Frequent near-hundredth dimensions suggest scale mismatch. A global multiplier cannot correct inconsistent axes, missing cuts, invalid geometry or misplaced features. No rescaling was tried for scoring.

## Editing

All ten CQ sources use inline geometry literals. No top-level numeric parameter declarations were observed. Programs used transient part variables, translations and Boolean operations, ending in a single result. They demonstrate intermediate shapes, without an independently addressable assembly or stable semantic IDs. STEP preserves the resulting solid here. It cannot recover the author's construction history or Forma parameter schema.

After scoring, isolated copies of the valid CQ sleeve and plate had just one extrusion literal increased by 20% (0.3984 to 0.47808 and 0.0469 to 0.05628). XY stayed fixed and volume increased by 20% in both. Both STEP round trips succeeded. These demonstrate source edits only and retain the wrong scale. The four passing Forma designs regenerated by overriding exposed height or thickness. Sleeve height 40 to 48 on each, V1 spacer height 18 to 24 and V2 plate thickness 5 to 7. Scaled Z witnesses and expected volume passed. This tests changing one dimension, without claiming preservation of every derived rule. V1 sleeve remains incompatible with strict manifest validation. See results/edits. Editor compatibility would require bounded parameters and dependencies, stable component IDs and transforms, isolated deterministic replay and validation. No integration is recommended.

## Reproduction on Windows

From the project root with the existing backend environment, pinned local Forma adapters and cached base. The original local Phase 3B image had ID sha256:e06ed83af4870e27a381700b5f9f7069fa98ca22ccf32426af1d97f8c828765b. The derived image is sha256:6fd729a60047a681ee9f832094ba6f3e870395468f57df9b87c21043a2e38c24. Python 3.13, OpenSCAD 2021.01, CadQuery 2.8.0 and cadquery-ocp 7.9.3.1.1 (OCCT 7.9.3 family). See environment.txt and build.log. The original install used the compatible 7.x range and the Dockerfile now pins the resolved OCP version. Transitive packages may vary on rebuild. No host CadQuery installation needed.

Commands below describe a fresh experiment with empty output paths. The saved panel and predictions use exclusive creation. Keep this completed run intact. To verify the current results run just the last test command.

```powershell
Set-Location C:\Users\hp\Forma3D
$py = '.\backend\.venv\Scripts\python.exe'
$env:HF_HUB_DISABLE_XET='1'
$env:HF_HUB_DOWNLOAD_TIMEOUT='180'
& $py -B research_cadquery/fetch.py
& $py -B -m research_cadquery.verify_weights
docker image inspect forma3d-phase3b-scorer:1 --format '{{.Id}}'
Get-Content -Raw research_cadquery/Dockerfile | docker build -t forma-cq:1 -
docker run --rm --network none --read-only forma-cq:1 python -m pip freeze > research_cadquery/environment.txt
& $py -B -m research_cadquery.panel
& $py -B -m research_cadquery.generate v1 v2
& $py -B -m research_cadquery.generate cq
& $py -B -m research_cadquery.run controls v1 v2 cq
& $py -B -m research_cadquery.edit
& $py -B -m research_cadquery.literal_edit
& $py -B -m research_cadquery.topology
& $py -B -m research_cadquery.summary
& $py -B -m unittest research_cadquery.test_audit
```

The Hub transfer paused and a parallel HTTP range recovery was attempted with research_cadquery.resume. The original transfer completed and the redundant partial file was removed. Only verified files were loaded.

## Isolation and checks

Each trusted wrapper receives JSON over stdin with no host bind mounts. Generated Python runs only in Docker under UID/GID 65534, read-only root, zero capabilities, no privilege escalation, no network, private 96 MiB noexec tmpfs, 2 CPUs, 1500 MiB memory without additional swap, 48 processes, 60 second timeout and 6 MB per artifact. OpenSCAD subprocess timeout is 15 seconds. The parent caps combined output near 18 MB and persists at most 64 KB of console logs. Only fixed filenames are written. A separate restricted process reads geometry and produces measurements. AST restrictions are additional filtering. This remains research isolation and does not constitute a hardened multi-tenant service.

Five controls passed before generated source execution (valid CQ box with STEP, forbidden import, Python exception, valid SCAD box, SCAD parser failure). The preview array issue was fixed, shard directory support was added and controls and Forma scores rerun. Seven offline audit tests passed. Per-case logs can be empty on clean execution. Findings exclude strength, fit, tolerancing, manufacturability and safety.

All experiment code, inputs, reports, logs and outputs are new under research_cadquery. fetch.py and verify_weights.py manage the model, resume.py is a transfer fallback, panel.py and generate.py prepare and decode, run.py and worker.py isolate and score, edit.py and literal_edit.py verify changes, topology.py and topology_worker.py inspect handles and render, summary.py writes the gallery, and test_audit.py checks the completed run. Model files remain under ignored models/cq-476f6247. No prior project file was edited.
