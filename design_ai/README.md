# Forma3D local AI design · phase 1

[Current gallery](products.html) · [Original command planner](gallery.html) · [Machine-readable attempt metrics](audit.json)

A local CLI can generate actual parametric CadQuery designs and regenerate exports. The initial five complex product requests did **not** yield a verified functional success. Use this module for experimentation. The standalone pipeline is disconnected from the editor and database.

## Windows commands

Run in PowerShell. The local model and binary installation is already complete. Docker Desktop needs the existing local forma-cq:1 image with the digest in sandbox.py. No downloads occur during inference or CAD execution. Use unique names for new outputs.

```powershell
Set-Location C:\Users\hp\Forma3D
$py = '.\backend\.venv\Scripts\python.exe'
docker desktop start
docker image inspect forma-cq:1 --format '{{.Id}}'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\design_ai\server.ps1 start
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\design_ai\server.ps1 status
& $py -B -m design_ai.cli generate --name sample01 --prompt "Make a solid cylindrical paperweight for my desk, flat on both ends and without holes."
& $py -B -m design_ai.cli gallery
Start-Process -FilePath (Resolve-Path .\design_ai\products.html).Path
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\design_ai\server.ps1 stop
```

The next example edits the saved successful weight without inference. Use Docker. In the gallery open the STL with a local 3D viewer or STEP with a CAD viewer. The HTML provides static previews. The edit command writes a new version and returns an error if geometry or regeneration checks fail.

```powershell
Get-Content .\design_ai\products\weight\attempt-0\parameters.json
& $py -B -m design_ai.cli edit --name weight --output weight55 --set height=55
& $py -B -m design_ai.cli gallery
Start-Process -FilePath (Resolve-Path .\design_ai\products.html).Path
Get-Content .\design_ai\products\weight55\validation.json
& $py -B -m unittest design_ai.test_design
```

Use --port with the CLI and -Port with server.ps1 to change 8193. The tuned startup defaults are -Layers 20 -Context 5120 -Threads 6. The server binds 127.0.0.1, one slot, localhost CORS, no web UI, no context shifting, no prompt cache RAM, 128 batch / 64 microbatch. Keep this unauthenticated endpoint on a trusted local machine. The installed server was stopped after testing. To recheck the public downloads locally run the installer command below. It fetches missing archives or weights. It does not train or request remote inference.

```powershell
& $py -B -m design_ai.install
& .\models\q35-b13520\llama-server.exe --version
& .\models\q35-b13520\llama-server.exe --list-devices
```

## Pins, measurements and isolation

- [Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) and [Unsloth GGUF](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/tree/3885219b6810b007914f3a7950a8d1b469d598a5) list Apache 2.0. The only model downloaded was Qwen3.5-9B-Q4_K_M.gguf, 5,680,522,464 bytes, SHA-256 03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8. No vision projector.
- [llama.cpp b13520](https://github.com/ggml-org/llama.cpp/releases/tag/b13520) reports 1.2.0-dev commit 37ef73b56. Windows x64 CUDA 12.4 plus corresponding CUDA runtime. Both archive SHA-256 values verified in install.py. [MIT runtime license](https://github.com/ggml-org/llama.cpp/blob/master/LICENSE). NVIDIA runtime components have separate terms. Binaries and weights live under ignored models/q35-b13520. No redistribution included.
- [Server API](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) uses embedded Jinja chat template with reasoning off and enable_thinking false. The response_format JSON schema constrains the output. Strict Pydantic and the limited arithmetic parser validate again. The local client rejects incomplete responses. CAPS are 2100 tokens for numeric features and 2304 for command plans. Each run has an initial request plus at most two repairs with structured errors. Original attempts are retained separately.
- Verified i7-11800H, 8 cores, 16 threads, 15.65 GiB visible RAM, RTX 3050 Ti Laptop 4096 MiB, driver 610.91 and CUDA compatibility 13.3. Initial free disk 278.67 GB as reported by PowerShell. Runtime detected CUDA0. First short test with 19 GPU layers and 6144 context measured 7.20 decode tokens/s, 22.01 s, 3440 MiB GPU and a low of 147 MiB available RAM. The selected 20-layer configuration measured 7.96 tokens/s, 20.56 s, 3546 MiB GPU and minimum 810 MiB free. The rest uses CPU and mapped model pages. Conditions and answer lengths differed.
- On 14 numeric-feature attempts for the five requests, median decode was 12.58 tokens/s and median latency was 61.45 s. Peak sampled process RSS was 2157 MiB, total device memory used 3574 MiB, minimum available system RAM 397 MiB. Earlier command planner peaked at 3723 MiB RSS. Sampling every three seconds may miss spikes. RSS includes resident mapped pages. Page fault counts include soft faults. Low available memory remains a concern. No proof of sustained paging-free operation.
- Docker uses the existing pinned local image sha256:6fd729a60047a681ee9f832094ba6f3e870395468f57df9b87c21043a2e38c24 with CadQuery 2.8.0 and OCP 7.9.3.1.1. The fixed worker receives structured data over stdin. No host mounts, no network, unprivileged user, read-only root, temporary memory, dropped capabilities, process/time/output limits. A separate worker renders the exported STL. The saved design.py.txt contains reproducible trusted parametric source plus data. Do not run it on the host. Use the CLI for isolated regeneration.

## Architecture and evidence

The direct command planner (--planner commands) supports sketch extrusion, solids, boolean addition/subtraction, translations, rotations, linear/circular patterns, chamfers and fillets, expressions and independent components. The model struggled to count positional arguments, declare used parameters and avoid truncation. All five original trials in outputs/ failed within the repair budget. The phone had wrong cut_box arity, jewelry exhausted the token budget, headphones had an intersection and 40 mm support gap, desk and plant had unused dimensions. The second implementation was an independent run of all five under products/, with the same prompt and inspection hashes. It uses named numerical features and lowers them to validated primitive commands. It provides a smaller generation vocabulary with centered stock, upright cylinders, corner rounding and repeated pockets. The component geometry is model-composed. No product template is in the compiler. The evaluator has specific acceptance proxies keyed by the five exact descriptions. Arbitrary prompts get common geometric checks and a limited set of explicit text checks. The model's free-form checks are advisory.

| Product | Attempts | Total inference s | Final CAD and preview s | STEP / STL | Review |
|---|---:|---:|---:|---|---|
| Phone |3|279.6|5.76|yes / yes|100 × 100 × 150 solid block. No long base or usable support.|
| Jewelry |3|178.1|8.40|yes / no|Overlapping through cuts, no three recesses or verified sliding travel.|
| Headphones |2|87.9|6.95|yes / yes|150 × 80 × 260. Coarse checks passed but a straight post replaced the cable loop. Rejected on review.|
| Desk |3|484.3|6.22|yes / no|One recess, missing shallow tray.|
| Plant |3|143.5|4.75|yes / yes|Drain hole but no planting cavity, open tray and 85 mm gap.|

STEP success means valid solid count and volume after reimport. STL requires a closed oriented mesh and volume agreement. Touching component faces can invalidate a combined mesh. Neither establishes functional suitability. All final models, including failures, have diagnostic source, plan, specification, parameters, STL, STEP, image and measurements in products/<name>/attempt-N. Failed outputs must not be promoted. The gallery includes the original automated status plus review notes. Additional checks introduced after these runs flag the false cable and solid-bottom passes. No original scores were rewritten.

Additional arbitrary requests tested end-to-end operation. A coaster exhausted the fillet radius checks. The paper-clip container lost its bottom. A cutting board initially lost its specified corner radius during compilation. The generic compiler was corrected and the unchanged saved response recompiled into board_radius, with a source hash in input.json. Eight circular edges and the expected volume change confirmed rounding. A solid paperweight passed and matched the cylinder volume. These are supplementary simple successes outside the five requested demonstrations.

- board_radius 300 × 200 × 20 mm, radius 15, automatic width replay 330, explicit board_wide 350 × 200 × 20. Volume increased from 1196137.17 to 1396137.17 mm³.
- weight diameter 60, height 40 mm, automatic diameter replay 66, explicit weight_taller height 50 mm. Volume increased from 113097.34 to 141371.67 mm³. Both explicit edits passed STL and STEP checks. Exact dimensions use per-solid bounds before tessellation.
- Headphone replay changed height from 260 to 286 mm. This is geometry evidence only.

16 tests passed including isolated controls, invalid expression and reference rejection, relationships, disconnection, pattern operations, replay, compiler provenance and both edit results. The generated numeric parameters scale stock coordinates, with fixed fillet radii and cylinder diameter tied to width. There is no general constraint solver. Sampled recesses, cable indicators and sliding positions can miss violations. Before editor use, establish semantic requirements independent of wording, enforce mating and retention constraints, validate each mesh separately, add continuous motion/interference checks, map stable per-part identities and history to editor parameters, and require user review. No load, fit, thermal, safety or manufacturing guarantees. No production migration, training or database changes.
