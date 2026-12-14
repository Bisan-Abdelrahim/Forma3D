# Forma3D — AI-Powered 3D Modeling & 3D-Printing Platform

Forma3D is a browser-based 3D modeling platform built with **HTML, CSS, Vanilla JavaScript (ES Modules), Three.js, Vite, Supabase**, and a **Python Build123d + OpenCASCADE** CAD backend powered by Forma3D's trained **Stage 3 Qwen3-4B LoRA** model.

Users describe 3D parts in natural language, generate verified watertight CAD geometry directly in the editor (`CADSolid`), modify generated and primitive models with full manual editing tools, save projects to Supabase, and export validated Binary STL files ready for 3D printing.

> Database & auth details: see [SUPABASE.md](./SUPABASE.md).  
> Architecture overview: see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Formi

*A little wonder, endless possibilities.*

Formi is the interactive blue wizard owl that guides creators through Forma3D. **Let's make magic!** opens the demo editor without signing in. On the home page, choose **Meet Formi** in the owl's menu to see the introduction again.

- Drag Formi or use the arrow keys to move the owl. Open the menu to reset its position, reduce motion, minimize or hide it.
- Formi covers its eyes when a password field has focus and looks away while a password is visible. Only focus and visibility flags control these reactions.
- The first time you select an editing tool, Formi explains how to use it. Choose **Replay this tip** to reopen the instructions. During CAD generation Formi waits for the result, celebrates a successful insertion or offers a retry on failure.

The animated model lives in [public/formi](public/formi) alongside 19 transparent poses used for reduced motion and as a fallback. The [animation manifest](src/companion/animations.json) maps the states to clips and poses. Display names **Creator** and **Formi** leave the stored conversation roles unchanged.

## Project Resources & Trained AI Model Downloads

Model weights are excluded from Git (`.gitignore` ignores `/models/` and `*.safetensors`). Download the trained model artifacts from Google Drive:

- **Google Drive (Trained Model, Datasets & Evaluation Artifacts):**  
  https://drive.google.com/drive/u/0/folders/1WZdh9pfYiklsGrChOD5j1wCaAvOHBO4U
- **Google Colab Training Notebook (`Forma3D_Stage3_Training.ipynb`):**  
  https://colab.research.google.com/drive/12jHHbwtxhUM-sbKAax0hS693RNUpt4y5

### What to Download from Google Drive
Inside the `Forma3D_Training` Google Drive folder, download **`forma3d_stage3_lora/`** (all 11 files, ~148 MB total):
- `adapter_model.safetensors` (~126 MB PEFT LoRA weights, `r=16`, `lora_alpha=16`)
- `adapter_config.json` (base model: `unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit`)
- `tokenizer.json`, `tokenizer_config.json`, `vocab.json`, `merges.txt`, `chat_template.jinja`, `added_tokens.json`, `special_tokens_map.json`, `training_args.bin`, `README.md`

Place the downloaded folder at:
```text
models/forma3d_stage3_lora/
```
*(Or keep it mounted in Google Drive when hosting inference on Google Colab / a remote GPU server.)*

---

## Prerequisites (What to Install First)

1. **Git** — https://git-scm.com/
2. **Node.js (v20+ LTS)** (includes `npm`) — https://nodejs.org/
3. **Python 3.11–3.13** (tested on Python 3.13) — https://www.python.org/
4. **GPU / Inference Host for the Stage 3 LoRA Model** (required for AI CAD generation):
   - The trained model is a **PEFT LoRA adapter** on top of **`Qwen/Qwen3-4B-Instruct-2507`** (`unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit`).
   - It must be served behind an OpenAI-compatible **`/v1/chat/completions`** endpoint (for example: Google Colab GPU with `unsloth` / `transformers`+`peft`, or a GPU server running vLLM with the Stage 3 LoRA adapter enabled).
   - Required serving settings: Qwen3 ChatML tokenizer/template from `forma3d_stage3_lora`, **`4096`-token context window**, and room for **`1024` output tokens** (`temperature=0` deterministic decoding).
   - *Note: Local inference on a 4 GB VRAM GPU has not been verified; a T4 (16 GB) or cloud GPU host is recommended.*

---

## Step-by-Step Setup & Activation

### Step 1 — Clone the Repository & Install Frontend Dependencies

```powershell
git clone https://github.com/Bisan-Abdelrahim/Forma3D.git
cd Forma3D
npm.cmd ci
```

*(On macOS/Linux, use `npm ci` instead of `npm.cmd ci`.)*

---

### Step 2 — Configure `.env.local`

Copy `.env.example` to `.env.local`:

```powershell
Copy-Item .env.example .env.local
```

Edit `.env.local`:

```env
# Required only for user accounts, cloud project saving, and collaboration.
# You can still use /editor/demo without Supabase credentials.
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_public_key
VITE_PROFILE_AVATARS_ENABLED=false

# Local Forma3D Stage 3 CAD backend service
VITE_CAD_PREVIEW_URL=http://127.0.0.1:8765/api/cad/preview
```

> Never put `FORMA3D_MODEL_API_KEY` or secret provider tokens in `VITE_*` variables — `VITE_*` variables are exposed to the browser. Keep model credentials in the Python backend terminal environment only.

---

### Step 3 — Create & Activate the Python CAD Backend Environment

Create `backend\.venv`, activate it, and install the exact CAD/mesh dependencies from [backend/requirements.txt](./backend/requirements.txt):

**Windows PowerShell:**
```powershell
python -m venv backend\.venv
.\backend\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
```

**macOS / Linux:**
```bash
python3 -m venv backend/.venv
source backend/.venv/bin/activate
pip install -r backend/requirements.txt
```

This installs `build123d==0.14.0` (with OpenCASCADE), `trimesh==5.2.2`, `numpy==2.4.6`, and `scipy==1.18.1`.

---

### Step 4 — Start the Python Stage 3 CAD Backend (Terminal 1)

Make sure your Stage 3 model endpoint (`Qwen3-4B-Instruct-2507` + `forma3d_stage3_lora`) is running, then set the environment variables and start `backend.preview_server`:

**Windows PowerShell:**
```powershell
.\backend\.venv\Scripts\Activate.ps1
$env:FORMA3D_MODEL_URL = "https://YOUR-STAGE3-HOST/v1/chat/completions"
$env:FORMA3D_MODEL_ID  = "YOUR-STAGE3-ADAPTER-MODEL-ID"
# Optional — set only if your model endpoint requires Bearer authentication:
# $env:FORMA3D_MODEL_API_KEY = "YOUR-API-KEY"

python -m backend.preview_server
```

**macOS / Linux:**
```bash
source backend/.venv/bin/activate
export FORMA3D_MODEL_URL="https://YOUR-STAGE3-HOST/v1/chat/completions"
export FORMA3D_MODEL_ID="YOUR-STAGE3-ADAPTER-MODEL-ID"
# Optional:
# export FORMA3D_MODEL_API_KEY="YOUR-API-KEY"

python -m backend.preview_server
```

You should see:
```text
Forma3D CAD preview: http://127.0.0.1:8765/api/cad/preview
```

*Security note:* `backend.preview_server` binds strictly to `127.0.0.1:8765` and only accepts browser requests from `http://localhost:5173` or `http://127.0.0.1:5173`. If `FORMA3D_MODEL_API_KEY` is set on a non-loopback URL, `https://` is required.

---

### Step 5 — Start the Vite Frontend Server (Terminal 2)

Open a second terminal in the repository root and run:

```powershell
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Open **http://localhost:5173** in your browser:
- Go straight to **http://localhost:5173/editor/demo** to try modeling + AI CAD generation + STL export immediately with no login required.
- Or sign in to create and save private cloud projects.

---

### Step 6 — Supabase Database Migration (Only for Cloud Project Saving)

If you have connected a Supabase project and want to save scenes containing AI-generated `CADSolid` objects:
1. Apply `supabase/schema.sql` and existing migrations in order (see [SUPABASE.md](./SUPABASE.md)).
2. Run **[supabase/migrations/20261207_allow_cadsolid_scene_objects.sql](./supabase/migrations/20261207_allow_cadsolid_scene_objects.sql)** once in the Supabase SQL Editor so `commit_forma_scene` accepts `CADSolid` alongside `Cube`, `Sphere`, `Cylinder`, and `Group`.

---

## OpenSCAD Developer Preview

The optional developer panel compiles self-contained OpenSCAD source into one verified, editable `CADSolid`. For multiple components and parameter editing, use the [Phase 2 design manifest and test fixtures](./docs/openscad-phase-2.md). Both workflows work in the demo editor independently of model inference and Supabase. Install the OpenSCAD CLI and the Python dependencies from `backend/requirements.txt`. On Windows the service prefers `openscad.com` for console diagnostics and checks PATH and the default Program Files locations. On Linux it looks for `openscad` on PATH. An absolute `FORMA3D_OPENSCAD_EXECUTABLE` overrides discovery on either platform.

From the repository root, use two PowerShell terminals. Stop earlier copies of the CAD server and Vite if those ports are occupied.

**Terminal 1**

```powershell
$env:FORMA3D_ENABLE_SCAD_PREVIEW = '1'
# Optional if the installation is not discovered automatically:
# $env:FORMA3D_OPENSCAD_EXECUTABLE = 'C:\Program Files\OpenSCAD\openscad.com'
.\backend\.venv\Scripts\python.exe -m backend.preview_server
```

**Terminal 2**

```powershell
$env:VITE_SCAD_PREVIEW_URL = 'http://127.0.0.1:8765/api/cad/scad/preview'
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

If the Vite development page stalls loading modules, use a fresh production build for local testing. Run the following in terminal 2 with the same environment variable set and port 5300 available.

```powershell
npm.cmd run build
npm.cmd run preview -- --host 127.0.0.1 --port 5300 --strictPort
```

Open [the demo editor on port 5173](http://localhost:5173/editor/demo) or [the built preview on port 5300](http://127.0.0.1:5300/editor/demo). Expand **OpenSCAD developer preview**, paste the following source or load it as a UTF-8 `.scad` file, and select **Generate Preview**.

```openscad
difference() {
    cube([30, 20, 6], center = true);
    cylinder(h = 10, r = 4, center = true, $fn = 48);
}
```

Expect a selected `CADSolid` with one through-hole. Undo and redo its insertion, move it, or select **Object → Export STL (3D Print)**. For a failure case, submit `include <external.scad>` or an incomplete statement such as `cube([`.

`POST /api/cad/scad/preview` accepts JSON with one `source` property for the single-solid workflow. Success returns one named mesh in `components` and execution metadata. Errors include a machine-readable `code`, a displayable `error`, and execution metadata when available. The runner is independent of HTTP and returns Z-up millimeter geometry. The editor applies its existing Y-up conversion at insertion.

**Local development only.** The route is off by default and shares the server's loopback and browser-origin restrictions. It processes one SCAD request at a time with unique temporary directories, an allowlisted child environment, fixed CLI arguments, a 64 KiB source limit, a 30-second render deadline, and STL, log, triangle, and response size limits. File-loading directives and built-ins are blocked. Child termination uses a POSIX process group or Windows process-tree termination. These controls still run the native executable with the service account's OS privileges. Size polling can overshoot between checks, and self-intersection testing is outside the mesh checks. Use trusted local source. Public workloads require isolated workers with a least-privilege identity, restricted filesystem and network access, enforceable resource quotas, and supervised process cleanup before enabling execution. Each rendered component requires one connected, closed mesh. A raw program with disconnected solids must be expressed as individually declared components.

---

## How to Write AI CAD Prompts (Rules & Examples)

All AI prompts in the **AI CAD Assistant (`Stage 3 CAD`)** panel are translated by the fine-tuned Stage 3 model into ordered Build123d CAD operations ([system_prompt.txt](./backend/cad_runtime/prompts/system_prompt.txt)), executed in OpenCASCADE, verified for watertightness/manifoldness/volume, and inserted into the viewport as a first-class editable `CADSolid`.

### Prompt Writing Rules
1. **Always specify dimensions in millimeters (`mm`)** using strictly positive numbers (e.g., `60 x 40 x 10 mm`, `diameter 8 mm`, `radius 10 mm`).
2. **State exact coordinates and feature dimensions**: use `X=...`, `Y=...`, `wall thickness`, `floor thickness`, `overlap`, `edge_offset_x`, `edge_offset_y`.
3. **Origin & axis convention**: CAD parts are created centered at `(0, 0, 0)` in **Z-up mm** (`X` = length, `Y` = width, `Z` = height). Forma3D automatically converts Z-up → editor Y-up on import and converts Y-up → slicer Z-up mm on STL export.
4. **Request a single connected solid**: when combining multiple primitives (such as a plate + boss), explicitly ask to **join / merge them into one solid**. Disconnected floating solids are rejected (`solid_count` must equal `1`).
5. **Keep cuts strictly inside outer bounds**: through-holes, slots, drains, and hole patterns must fit inside the outer perimeter (and inside the inner walls/chamfer margin) so walls remain positive thickness.
6. **Stay within supported operations** (the 20 operations trained into Stage 3):
   - **Primitives:** `create_box`, `create_cylinder`, `create_sphere`, `create_cone`
   - **Booleans:** `union` (merge/join), `subtract` (cut/remove), `intersect`
   - **Holes & Shells:** `through_hole` (vertical centered), `rectangular_hole_pattern` (at least `2x2`, max `100` holes), `hollow_box` (open-top box with wall & bottom thickness)
   - **Placement & Transforms:** `place_on_top`, `move`, `rotate` (`X`/`Y`/`Z`, degrees), `scale` (uniform)
   - **Finishing:** `fillet` (`all`, `vertical`, `top`, `bottom`), `chamfer` (`all`, `vertical`, `top`, `bottom`)
   - **2D Sketches + Extrude:** `sketch_rectangle`, `sketch_circle`, `sketch_polygon` (3–64 ordered `[x, y]` points, including concave L/T shapes), `extrude` (along `+Z`)
7. **Request limits:** Prompt length `1–2000` characters, max `64` CAD operations per plan, max `100` patterned holes, max `16 MiB` mesh response.

---

### Verified High-Reliability Prompt Templates (Full B-Rep IoU Verification + Auto-Repair)

These 5 prompt formats trigger full independent B-Rep volume/IoU verification (`requirement_verified`) and automatic tool-assisted repair in `CADAgentV34`:

1. **Rectangular Box / Plate:**
   ```text
   Create a centered box measuring 60 x 40 x 10 mm.
   ```
2. **Plate with Vertical Through-Hole:**
   ```text
   Create a centered plate measuring 70 x 40 x 8 mm. Drill a vertical through-hole of diameter 14 mm at X=12, Y=-5.
   ```
3. **Open-Top Container with Floor Drain:**
   ```text
   Make an open-top container measuring 50 x 30 x 20 mm with 3 mm walls and a 4 mm floor. Cut a vertical drain of diameter 8 mm at X=0 and Y=0 through the floor.
   ```
4. **Chamfered Mounting Plate with Slot & Circular Hole:**
   ```text
   Make a 80 x 50 x 10 mm plate. First bevel its four top perimeter edges by 2 mm. Cut a rectangular through-slot measuring 20 x 8 mm at X=-15, Y=0. Also drill a vertical hole of diameter 10 mm at X=20, Y=0.
   ```
5. **Plate with Cylindrical Boss:**
   ```text
   Create a centered plate measuring 60 x 40 x 8 mm. Add a cylindrical boss of radius 8 mm and height 15 mm on top of the plate at X=10, Y=0, with 2 mm overlap. Join both objects into one solid.
   ```

### General CAD Prompt Examples (`geometry_verified`)

Free-form prompts using any of the 20 supported CAD operations are also accepted when they pass schema validation, Build123d execution, boolean checks, and all 10 `trimesh` watertight/manifold printability checks:

```text
Create a rectangular base measuring 40 x 40 x 8 mm with a cylinder of radius 10 mm and height 20 mm placed on top and merged into one solid.
```
```text
Create a box measuring 60 x 40 x 8 mm with a 2x2 rectangular hole pattern of diameter 6 mm, edge_offset_x 8 mm and edge_offset_y 8 mm.
```
```text
Create a cylinder with radius 15 mm and height 40 mm.
```

---

## Manual Editing Tools & 3D-Printing Workflow

AI-generated `CADSolid` objects and manual primitives (`Cube`, `Sphere`, `Cylinder`) share the same editing workflow, preserving object IDs, transforms, Undo/Redo, Duplicate, Group/Ungroup, and scene persistence:

- **Transform Modes (Object Mode & Edit Mode):**
  - `M` (**Move**), `R` (**Rotate**), `S` (**Scale**), **World / Local** axes, translation/rotation/scale **Snap**, and **Uniform** scale lock in the inspector.
  - `F` frames the selected object(s). `Ctrl` / `Shift` + click toggles multi-selection.
- **Object-Mode Shape Modifiers** (drag yellow handle; `Esc` cancels; release commits one Undo step):
  - **Skew**: shear along any local axis pair.
  - **Taper**: linearly narrow or widen one end along X/Y/Z.
  - **Bend**: bends along any local axis pair with automatic watertight subdivision (quad subdivision for Cube; global plane-slicing triangle subdivision for `CADSolid`/Sphere/Cylinder).
  - **Bevel**: chamfers all sharp edges on `CADSolid` (or all edges on unsubdivided Cube / Sphere / Cylinder).
- **Edit Mode (`Tab` or `Object Mode` button):**
  - `1` (**Vertex**), `2` (**Edge** — filters flat diagonals on `CADSolid` to expose sharp feature edges), `3` (**Face** — groups coplanar triangles on `CADSolid` so clicking a flat face selects the whole planar region).
  - **Bevel (Edge Mode):** chamfers selected edges cleanly on both Cube and `CADSolid`.
  - **Inset (Face Mode):** creates a proportional inset on flat convex faces (Cube or `CADSolid`).
  - **Extrude (Face Mode):** extrudes selected faces outward or inward, including planar `CADSolid` faces with through-holes.
- **3D-Print Validation & STL Export (`Object → Export STL (3D Print)`):**
  - Exports the selected object(s) (or all visible scene objects) as a standard **Binary STL** in **millimeters, Z-up** coordinates.
  - Automatically checks finite vertices, nondegenerate faces, watertightness (open/non-manifold edges), consistent winding (auto-correcting negative-scale mirroring), and positive enclosed volume, reporting the dimensions and watertight status in the viewport status bar.

---

## Running Tests & Production Build

```powershell
# Frontend unit, geometry, CADSolid editing, and PGlite Postgres migration tests
npm.cmd test

# Backend Stage 3 CAD, Build123d mesh validation, and HTTP server tests
.\backend\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v

# Production frontend build
npm.cmd run build
```
