> Current data integration: see [SUPABASE.md](./SUPABASE.md). Auth and projects now use Supabase, and scene saves require the reviewed atomic-save migration. The old Phase 1 memory-only platform description below is historical.

# Forma3D — modular Vanilla JavaScript editor

The editor uses HTML, CSS, vanilla JavaScript, Three.js and Vite. The default
Ollama assistant returns one JSON command, checked by `validateCommand` before
`executeCommand` changes the scene. The optional Python CAD preview uses the
trained Qwen3 Stage 3 adapter and CAD Agent V3.4 to produce a verified STL.

## Run locally (Windows)

1. Install [Ollama](https://ollama.com/) and run `ollama pull llama3.2`.
2. Keep Ollama available at `http://localhost:11434`. If the browser reports a
   CORS error, quit the Ollama tray application, then in PowerShell run:

   ```powershell
   $env:OLLAMA_ORIGINS="http://localhost:5173"
   ollama serve
   ```

   Keep its default loopback binding; do not expose it to the network.
3. In the project directory run `npm.cmd ci`, then
   `npm.cmd run dev -- --host localhost --port 5173 --strictPort`.
4. Open `http://localhost:5173`. A different installed local model can be selected
   with `VITE_OLLAMA_MODEL` in `.env.local`; restart Vite after changing it.

API reference: [Ollama chat](https://docs.ollama.com/api/chat),
[origin configuration](https://docs.ollama.com/faq).

The Ollama integration uses a local AI service with no provider secret. It requires
Ollama and a downloaded model; it is not a cloud-provider integration.
`VITE_*` variables are public browser configuration. Keep provider credentials
in the Python service's environment.

## Optional Stage 3 CAD preview

The preview sends the design instruction to a loopback Python service. Each
request gets its own `CADAgentV34`. The agent uses the original training prompt
for CAD plans and its tool prompt for repairs. Once the agent verifies the
requested geometry and the exporter validates the STL mesh, the editor can
display and download the result. The preview is separate from saved scene
objects and undo history. A request outside the agent's supported wording can
produce an executable plan and still be rejected for preview.

To enable this path after choosing an inference host:

1. Configure a chat-completions endpoint serving **Qwen3-4B-Instruct-2507
   with the Forma3D Stage 3 LoRA adapter active**. The local adapter config
   identifies the training base as `unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit`.
   Use its tokenizer/chat template and the training reference's 4096-token
   context, including room for up to 1024 output tokens. The host handles
   inference. Colab sessions are temporary, and local inference on the 4 GB
   RTX 3050 has not been verified.
2. From the repository root, substitute the host's full URL and adapter alias
   in the Python process environment. If the host requires authentication, set
   `FORMA3D_MODEL_API_KEY` there too. The existing `backend\.venv` supplies
   the CAD dependencies.

   ```powershell
   $env:FORMA3D_MODEL_URL = 'https://YOUR-HOST/v1/chat/completions'
   $env:FORMA3D_MODEL_ID = 'YOUR-STAGE-3-ADAPTER-ALIAS'
   .\backend\.venv\Scripts\python.exe -m backend.preview_server
   ```

3. Set `VITE_CAD_PREVIEW_URL=http://127.0.0.1:8765/api/cad/preview` in
   `.env.local` and restart Vite. Open the editor at `http://localhost:5173`
   or `http://127.0.0.1:5173`. Use the CAD preview action for a new design.
   The downloaded STL uses millimetres and CAD Z-up coordinates.

The HTTP service is for local development and accepts one job at a time.
Each preview allows up to 64 CAD operations, 100 patterned holes in total,
and a 16 MiB STL.
Its `POST /api/cad/preview` accepts `{"instruction":"…"}` and returns
`model/stl` on success. Verification failures return 422. A missing or
unavailable inference service returns 503. Run the offline integration tests
from the repository root with
`backend\.venv\Scripts\python.exe -m unittest discover -s backend/tests`.

## Try five prompts in order

1. `Create a cube with width 4, height 2 and depth 3 at x 0, y 0, z 0.`
2. `Move the selected object to x 3, y 1, z 0.`
3. `Rotate the selected object to x 0, y 90, z 0 degrees.`
4. `Set the selected object's scale to x 2, y 1, z 1.`
5. `Delete the selected object.`

After each, check Objects, selection/gizmo and Properties; try Undo and Redo.
For the create prompt, base cube dimensions are 2×2×2, so Properties shows scale
2×1×1. Scaling sets absolute factors relative to the editor's base geometry.
Also try `Create a sphere with radius 2` and `Create a cylinder with radius 1
and height 4` as alternatives to prompt 1.

Move/rotate/scale set absolute transforms; rotation is in degrees. Targets are
`selected` or an existing numeric editor ID. Missing selections, unsupported
commands, extra fields, invalid numbers, arrays, and markdown/code are rejected.
If scene or selection changes during the request, resend the instruction.
AI interpretation depends on the local model; API failures leave the scene unchanged.
AI moves use explicit coordinates, independent of the manual gizmo's snap setting.

## Verify

`npm.cmd test`

`npm.cmd run build`


## Modular editor and mesh editing

### First-visit mode tips

Small English notes point to the relevant tools the first time you enter Object
Mode, mesh selection modes, transform modes or a shaping tool. One note is shown
at a time; **Next** advances, **Got it** finishes, and **×** dismisses the entire
explanation for that mode. Notes are nonmodal, do not take keyboard focus, and
get out of the way when a modeling drag begins. Escape closes a note when an
existing tool or menu has not already handled the key.

Visits are stored in browser `localStorage` under `forma3d:mode-guides:v1`, keyed
by mode rather than object or project. Switching objects, adding new objects,
revisiting modes and reloading the same browser origin do not restart tips that
were already shown. Unseen modes still get their own explanations. Clearing site
data or using another browser starts fresh. If browser storage is unavailable,
tips retain first-visit behavior for the current page session. `ModeGuide.js`
owns this UI behavior separately from modeling and history services.

`src/main.js` now only loads CSS and starts `EditorApp`. See
[ARCHITECTURE.md](./ARCHITECTURE.md) for service responsibilities, history rules,
and a concrete path for adding geometry tools.

The current GitHub mesh-editing features are included: select a cube, choose
**Edit Mode**, then **Vertex**, **Edge**, or **Face**. Ctrl/Shift-click toggles
multiple components; an ordinary click replaces the selection. **M/R/S** and
the toolbar choose Move/Rotate/Scale in both Object and Edit Mode. Component
transforms act around the average of the selected physical vertices, with each
shared corner transformed once. **Tab** switches modes when the canvas is
focused; **1/2/3** switch mesh selection. Editing supports cube-derived quad
meshes, including Extrude/Inset/Bevel results; other primitive topology and
Boolean operations remain future work. See [ROADMAP.md](./ROADMAP.md).

World/Local controls the component gizmo axes. Rotation and scale are baked
into the selected geometry while keeping the object's position, rotation and
scale unchanged, including under transformed parents. Snapping applies to the
chosen transform. Each complete drag records one undo action; returning to the
starting transform creates no history. Choosing M/R/S exits a face shaping tool;
Extrude and Inset still operate on one selected face.

The inspector switches between **Object transform** and **Selection transform**.
In Edit Mode it shows the last edit's move offset, rotation in degrees and scale
factors in the chosen World/Local axes. Values update while dragging and remain
visible after release. Enter a number and press Enter or leave the field to
adjust that same edit; changing 45 degrees to 60 degrees replaces the angle.
Each numeric commit is one undo action. Numeric entries use the precise entered
value independently of gizmo snapping. A new selection, axis space or gizmo drag
starts a fresh edit (offset/rotation zero, scale one). These are operation values,
not an absolute orientation stored on each face or vertex. Selection values are
unavailable during Extrude/Inset; exit the face tool to use them.

Deformed vertices survive Duplicate and Undo/Redo. Undo/Redo restores objects and
selection and exits Edit Mode. Grid snap applies to manual gizmo translation.
AI commands remain object-level and are rejected during a drag or Edit Mode.


### Manual Skew (Object Mode)
Select a cube, press **Skew**, then drag the yellow **↔ Skew** handle above it
left or right. Release to commit one undo action. **Escape** during the drag
restores the exact original geometry; Escape again exits the tool. M/R/S or
Edit Mode also exit the tool. Clicking another object exits it normally.

The minimal gesture is intentionally screen-horizontal: 120 pixels = 1 unit
of shear on the selected local axes, clamped to ±10. Use the compact Tilt/along selectors shown while Skew is active to choose any of the six distinct axis pairs. Choosing the other axis swaps the pair automatically; selectors lock during dragging. This remains usable when
the local axis points toward the camera. It tilts both ends around local zero,
matching the AI skew formula; it does not pin the bottom face. Object transforms
and editor ID are preserved. The handle follows the positive reference-axis bounding-box face center.
Orbit remains available outside the handle and is suspended only while dragging.

`tools/SkewTool.js` owns the gesture/overlay and abortable listeners;
`ModifierService` owns preview/commit/cancel transactions; `SkewModifier`
owns geometry math. Preview always uses the original geometry. Intermediate
geometries are disposed; cancel retains the original, commit releases it only
when unshared. `skewTool.dispose()` cancels, removes the overlay and its listeners.
History uses the existing scene snapshot restore with stable editor IDs.


### Taper (Object Mode)
Select a cube and press **Taper**. Choose local **Axis X/Y/Z** and **End +/−**.
Drag the handle left to narrow that end, right to widen; release commits one undo
step. Escape cancels, a second Escape exits. The opposite end remains fixed.
120 horizontal pixels changes the end scale by 1: -60 px halves its width/depth,
+120 px doubles them. Scale is clamped to 0.05..4 to prevent collapse/inversion.
The two perpendicular coordinates scale around the current local bounding-box
center; the selected axis length stays unchanged. Operations compose with existing
deformations. Currently supports cubes only, matching snapshot history support.

AI supports `{"action":"taper","target":"selected","axis":"y","end":"positive","amount":-0.5}`.
TaperModifier owns geometry math, TaperTool owns its axis/end settings, and
ModifierDragTool shares pointer capture, cancellation, control isolation, projection
and disposal with SkewTool. ModifierService retains transaction/history ownership.


### Extrude (Edit Mode)
Select a cube → Edit Mode → Face → click a face → **Extrude**.
Drag its yellow handle right to extend outward along the local face normal,
left for negative extrusion. 120 screen pixels = 1 local unit; range ±10.
Release records one undo step; Escape cancels without adding history, and a
second Escape exits. A click/release without movement adds no walls or undo step.
Select another face (including a newly created wall) to repeat. Switch selection
mode or exit Edit Mode to leave the tool. Orbit works outside the handle.

The existing cap moves and four new quad walls connect it to the original rim;
this keeps the same scene object/editor ID. Vertex and edge editing, duplication,
undo/redo, Skew and Taper support the resulting quad topology. History now stores
positions, indices and UVs and rebuilds correctly sized normals on restore.
ExtrudeModifier owns topology changes, QuadTopology reads quad boundaries,
ExtrudeTool owns the selected-face gesture and marker refresh, and ModifierService
owns preview transactions. No dependencies were added. This is a manual tool;
it does not add an AI face-selection command.

Negative extrusion is a signed face extrusion, not a Boolean cut. Deep inward
moves or extrusion of already folded/nonplanar faces can intersect other surfaces;
there is no collision or self-intersection solver in this minimal version.
Validation: `npm test` includes boundary closure/orientation on all six cube faces,
repeated extrusion of a new side wall, cancel/no-op, history, duplicate, edge/face
selection, normal sizes on restore, and subsequent Skew/Taper operations.


### Bend (Object Mode)
Select a cube → **Bend** → choose **Along** (length axis) and **Toward** (different
local axis). Drag the handle horizontally: 120 pixels = 90°, signed range ±180°.
The minimum-axis end stays fixed. Release commits one undo step; Escape cancels
and restores the exact original geometry, including topology. A click or zero-angle
release adds no subdivisions/history. Options lock during dragging.

BendModifier uses cylindrical cross-section rotation in local coordinates.
QuadSubdivision refines the current quad surface along the bend axis (target 16
segments across the current length); it preserves prior Skew/Taper/Extrude edits,
UV interpolation and quad selection. It never replaces the mesh object/ID.
Subdivision is bounded at 8192 quads to limit repeated-operation memory growth.
Normals remain per-quad, so the curve is geometrically segmented rather than a
smooth shading surface. Tight bends on thick meshes may fold/intersect; there is
no collision solver. Current support is cube-derived editable meshes only.

AI example: `{"action":"bend","target":"selected","axis":"y","direction":"x","angle":90}`.
Tests cover all six axis pairs, anchored end, source preservation, automatic
refinement, cancel/no-op, single undo/redo, duplication and subsequent Extrude/Bend.


### Inset (Edit Mode)
Select a cube → Edit Mode → Face → select a face → **Inset**.
Drag right to shrink the inner face and add a four-quad border; drag back left to
reduce the inset. 60 pixels leaves the inner face at half size; maximum inset is
95% to avoid collapse. Release records one undo step, Escape restores the exact
original geometry. No movement adds no geometry/history. The inner face keeps
its selection: switch directly to **Extrude** and drag left for a recess or right
for a raised panel. New border faces can also be selected and edited.

This minimal Inset is proportional scaling about a planar convex quad's center,
not a constant-width offset on irregular faces. Nonplanar/concave/degenerate faces
are rejected with a toolbar status message and the original geometry restored.
InsetModifier owns topology/UV changes; FaceModifierTool shares selected-face
projection, marker refresh and lifecycle between InsetTool and ExtrudeTool.
The same object and editor ID are preserved, with topology-aware history and
duplication. No new dependencies; this tool is manual only.


### Bevel (Object Mode, all edges)
Select a cube → **Bevel** → drag the yellow corner handle right to widen the
chamfer, left to reduce it. 120 pixels = 25% of adjacent local edge lengths;
maximum is 45%. Release records one undo step; Escape cancels exactly. A
zero-width release preserves the original topology and creates no history.

This first version is a single-segment, all-edge chamfer on a closed convex cube
with six planar quad faces/eight corners. It supports original cubes and flat-faced
Skew/Taper results. It rejects subdivided, extruded, inset, already bevelled,
nonplanar or nonconvex meshes with a toolbar message and restores the original.
Rounded multi-segment bevels are not implemented. Selected-edge chamfering is
available through the Edit Mode workflow below.
The bevel is proportional to adjacent edge lengths, not a constant world-space
width. Object transforms/editor ID are preserved. Output uses independent quads
for face patches, twelve chamfer strips and eight corner patches, preserving
compatibility with selection/history/duplicate and subsequent mesh editing.
BevelModifier owns validation/topology, BevelTool owns the gesture, and the
existing ModifierDragTool/ModifierService provide preview, cleanup and history.
This tool is manual only. Tests cover closure, orientation, nondegenerate faces,
bounds, source preservation, cancel/no-op, undo/redo, duplicate and edit selection.

### Bevel selected edges (Edit Mode)

Select a cube-derived object → Edit Mode → Edge → select one or more edges with
Ctrl/Shift-click → **Bevel**. Drag the yellow **Bevel edges** handle right to
widen the chamfer, left to reduce it. As in Object Mode, 120 pixels corresponds
to 25% of the adjacent local edge lengths; the maximum is 45%. The operation is
a single-segment proportional chamfer, rather than a fixed world-space width.

Adjacent edges share their corner treatment, and a lone bevel ends cleanly in
the neighboring faces. The surface remains connected, using editable quads.
On release, the new rim segments are selected so they can be bevelled again or
moved/rotated/scaled. M/R/S, clicking Bevel again, or switching selection mode
exits the tool. While previewing, old topology helpers are hidden; releasing or
cancelling rebuilds them. Escape/capture loss restores the original geometry
and source edge selection. A drag is one undo action; zero width adds no history.

This path supports closed, consistently oriented quad meshes with flat convex
individual faces, including compatible Skew/Taper, Extrude/Inset and previous
Bevel results. The overall object may be concave. Invalid/nonplanar source faces
are rejected with a status message and the original mesh restored. Output is
limited to 8192 quads, matching the editor's bounded subdivision policy. There
is no general self-intersection solver for extreme shapes or widths. Sphere
and Cylinder editing remain future work.

`EdgeBevelModifier` owns selected-edge topology; `BevelTool` chooses the existing
Object Mode modifier or the new Edit Mode modifier. Preview/commit/cancel and
history still belong to `ModifierService`. The operation preserves object ID
and transforms, regenerates per-quad UVs, and retains topology-aware history and
duplication. No dependencies were added.

## Frontend platform (Phase 1)

The root URL now opens the Forma3D landing page. The original modeling editor is
available at `/editor/demo`; dashboard and project-management previews are at
`/dashboard` and `/projects`. Authentication forms are intentionally disconnected.
Project metadata is memory-only, and editor scenes are not saved or loaded.
See [PLATFORM.md](./PLATFORM.md) for routes, lifecycle cleanup, service boundaries,
changed files, limitations and manual checks. The editor is lazy-loaded to keep
Three.js off the landing-page startup path.
