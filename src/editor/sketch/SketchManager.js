import * as THREE from 'three';
import { SketchPlane } from './SketchPlane.js';
import { SketchDocument } from './SketchDocument.js';
import { SketchSnapManager } from './SketchSnapManager.js';
import { ProfileDetector } from './ProfileDetector.js';
import { SketchConstraintManager } from './SketchConstraintManager.js';
import { SketchRenderer } from './SketchRenderer.js';
import { SketchHistoryManager } from './SketchHistoryManager.js';
import { SketchAssistantHooks } from './SketchAssistantHooks.js';
import { SketchInputController } from './SketchInputController.js';
import { SketchUI } from './SketchUI.js';
import { TOOL_BY_ID } from './SketchToolRegistry.js';
import {
  chamferTwoLines,
  circularPattern,
  deleteEntities,
  duplicateEntities,
  extendEntityAtPoint,
  filletTwoLines,
  getSelectionCenter,
  joinEntities,
  mirrorEntities,
  moveEntities,
  offsetEntities,
  project3DEdgesToSketch,
  rectangularPattern,
  rotateEntities,
  scaleEntities,
  splitEntityAtPoint,
  trimEntityAtPoint
} from './SketchModifyOps.js';
import {
  applyProfileBoolean,
  buildExtrudeSolid,
  buildLoftSolid,
  buildRevolveSolid,
  buildSweepSolid
} from './ProfileModelingEngine.js';
import { dist2D, pointInPolygon, sampleEntity } from './SketchMath.js';
import { collectCoplanarRegion, buildTriangleTopology } from '../MeshTopology.js';

/**
 * Top-level coordinator for Sketch Mode, 2D Sketch Documents, Snapping,
 * Constraints, Automatic Closed Profile Detection, and Profile-Based 3D Modeling.
 */
export class SketchManager {
  constructor(editor) {
    this.editor = editor;
    this.sketchMode = false;
    this.planeSelectionMode = false;
    this.activeSketchId = null;
    this.selectedSketchId = null;
    this.activeTool = 'select';
    this.constructionMode = false;

    this.selectedEntityIds = new Set();
    this.hoveredEntityId = null;
    this.selectedProfileIds = new Set();
    this.hoveredProfileId = null;

    this.detectedProfiles = [];
    this.diagnostics = { openEndpoints: [], openEntityIds: [], degenerateEntityIds: [], duplicateEntityIds: [], selfIntersectingEntityIds: [], warnings: [] };
    this.lastConstraintResult = { ok: true, status: 'solved', residual: 0, conflicts: [] };

    // Tool options configurable in contextual bar
    this.toolOptions = {
      sides: 6,
      rho: 0.5,
      smoothFreehand: true,
      simplifyEpsilon: 0.6,
      text: 'FORMA',
      textFont: 'sans',
      textSize: 10,
      textAlign: 'left',
      filletRadius: 3,
      chamferDist: 3,
      offsetDist: 3,
      patternCols: 3,
      patternRows: 2,
      patternDx: 20,
      patternDy: 20,
      patternCount: 6,
      patternAngleDeg: 360,
      rotateAngleDeg: 45,
      scaleFactor: 1.5
    };

    // Interactive 3D Extrude state
    this.modelingSession = null;

    // Saved 3D viewport camera/controls state before entering Sketch Mode
    this.savedCameraState = null;
    this.entrySnapshot = null;
    this.createdInCurrentSession = false;
    this.wasHiddenBeforeEdit = false;

    // Modular subsystems
    this.snapManager = new SketchSnapManager();
    this.profileDetector = new ProfileDetector();
    this.constraints = new SketchConstraintManager();
    this.renderer = new SketchRenderer(editor);
    this.historyManager = new SketchHistoryManager(editor);
    this.assistant = new SketchAssistantHooks(editor);
    this.input = new SketchInputController(editor, this);
    this.ui = new SketchUI(editor, this);
  }

  get sketches() {
    return this.editor.state.sketches;
  }

  get activeSketch() {
    return this.getSketchById(this.activeSketchId);
  }

  getSketchById(id) {
    if (id == null) return null;
    return this.sketches.find(s => s.id === id) ?? null;
  }

  getSketchByPersistentId(pid) {
    if (!pid) return null;
    return this.sketches.find(s => s.persistentId === pid) ?? null;
  }

  bind() {
    this.renderer.mount();
    this.ui.mount();
    this.ui.bind();
    this.input.bind();
    this.editor.listen(window, 'forma-theme', () => this.refreshVisuals());
    this.refreshVisuals();
  }

  /**
   * Compute approximate mm-per-pixel at the sketch plane for screen-consistent snap & handle radii.
   */
  getWorldPerPixel() {
    const vp = this.editor.viewport;
    const dom = vp?.renderer?.domElement;
    const h = Math.max(1, dom?.clientHeight || 600);
    const cam = vp?.camera;
    if (!cam) return 0.15;
    if (cam.isOrthographicCamera) {
      return (cam.top - cam.bottom) / (h * Math.max(0.05, cam.zoom || 1));
    }
    const sketch = this.activeSketch;
    const dist = sketch
      ? cam.position.distanceTo(sketch.plane.origin)
      : cam.position.distanceTo(vp.controls?.target ?? new THREE.Vector3());
    const fovRad = THREE.MathUtils.degToRad(cam.fov || 75);
    return (2 * dist * Math.tan(fovRad * 0.5)) / h;
  }

  /**
   * Create a new sketch on preset plane ('XY'|'XZ'|'YZ') or custom SketchPlane and enter Sketch Mode.
   */
  createSketch(planeOrPreset = 'XZ', { enter = true, name = null, offset = 0 } = {}) {
    const e = this.editor;
    if (e.readOnly) return null;
    if (this.sketchMode) this.finishSketch();
    if (e.mesh.editMode) e.mesh.toggleEditMode();

    const before = e.history.takeSnapshot();
    const plane = planeOrPreset instanceof SketchPlane
      ? planeOrPreset
      : SketchPlane.fromPreset(planeOrPreset, offset);

    e.state.nameCounts.Sketch = (e.state.nameCounts.Sketch ?? 0) + 1;
    const sketch = new SketchDocument({
      id: e.state.nextSketchId++,
      name: name ?? `Sketch ${e.state.nameCounts.Sketch}`,
      plane
    });

    this.sketches.push(sketch);
    this.selectedSketchId = sketch.id;
    e.history.recordAction(before);

    if (enter) {
      this.enterSketchMode(sketch, { createdNow: true, entrySnapshot: before });
    } else {
      this.recomputeProfiles(sketch);
      this.refreshVisuals();
      e.ui.updateOutliner();
      e.ui.updateButtons();
    }
    return sketch;
  }

  /**
   * Create a sketch directly on a planar face of a 3D mesh (from face hit or face index).
   */
  createSketchOnMeshFace(mesh, faceIndex, hitPoint = null) {
    if (!mesh?.isMesh || !mesh.geometry) return null;
    mesh.updateWorldMatrix(true, false);

    // Compute world normal of the clicked triangle (or coplanar face region)
    let normalWorld;
    let originWorld;
    try {
      const topo = buildTriangleTopology(mesh.geometry);
      const triIdx = Math.max(0, Math.min(topo.triangles.length - 1, faceIndex ?? 0));
      const region = collectCoplanarRegion(topo, triIdx, 3);
      const localNormal = region.normal.clone().normalize();
      const normalMat = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
      normalWorld = localNormal.applyMatrix3(normalMat).normalize();

      // Compute centroid of coplanar region in world space
      const sum = new THREE.Vector3();
      const verts = new Set();
      for (const t of region.triangles) {
        const [a, b, c] = topo.triangles[t];
        verts.add(a); verts.add(b); verts.add(c);
      }
      for (const vIdx of verts) {
        sum.add(topo.vertices[vIdx].clone().applyMatrix4(mesh.matrixWorld));
      }
      originWorld = verts.size ? sum.divideScalar(verts.size) : (hitPoint?.clone() ?? mesh.position.clone());
    } catch {
      const pos = mesh.geometry.getAttribute('position');
      const idx = mesh.geometry.getIndex();
      const read = i => (idx ? idx.getX(i) : i);
      const t = (faceIndex ?? 0) * 3;
      const a = new THREE.Vector3().fromBufferAttribute(pos, read(t)).applyMatrix4(mesh.matrixWorld);
      const b = new THREE.Vector3().fromBufferAttribute(pos, read(t + 1)).applyMatrix4(mesh.matrixWorld);
      const c = new THREE.Vector3().fromBufferAttribute(pos, read(t + 2)).applyMatrix4(mesh.matrixWorld);
      normalWorld = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
      originWorld = hitPoint ? hitPoint.clone() : a.clone().add(b).add(c).divideScalar(3);
    }

    const plane = SketchPlane.fromPlanarFace(mesh, normalWorld, originWorld, {
      objectName: mesh.name,
      faceIndex
    });
    this.planeSelectionMode = false;
    return this.createSketch(plane, { enter: true });
  }

  /**
   * Toggle interactive plane chooser (lets user pick XY, XZ, YZ, or click any planar 3D mesh face!).
   */
  startPlaneSelection() {
    if (this.editor.readOnly) return;
    if (this.sketchMode) return;
    if (this.editor.mesh.editMode) this.editor.mesh.toggleEditMode();
    for (const name of ['skewTool', 'taperTool', 'bendTool', 'twistTool', 'bevelTool', 'extrudeTool', 'insetTool', 'alignmentTool']) {
      if (this.editor[name]?.active) this.editor[name].setActive(false);
    }
    this.editor.alignmentTool?.clearPreview?.();
    this.planeSelectionMode = true;
    this.ui.showPlaneDialog(true);
    this.assistant.emit('sketch:plane-select');
    this.editor.ui.updateButtons();
  }

  cancelPlaneSelection() {
    this.planeSelectionMode = false;
    this.ui.showPlaneDialog(false);
    this.editor.ui.updateButtons();
  }

  /**
   * Enter Sketch Mode on an existing SketchDocument.
   */
  enterSketchMode(sketchOrId, { createdNow = false, entrySnapshot = null } = {}) {
    const sketch = typeof sketchOrId === 'object' ? sketchOrId : this.getSketchById(sketchOrId);
    if (!sketch || this.editor.readOnly) return false;
    if (this.modelingSession) this.cancelModelingSession();
    if (this.editor.mesh.editMode) this.editor.mesh.toggleEditMode();
    if (this.editor.alignmentTool?.active) this.editor.alignmentTool.setActive(false);
    this.editor.alignmentTool?.clearPreview?.();
    this.planeSelectionMode = false;
    this.ui.showPlaneDialog(false);

    // Deselect 3D objects & hide transform gizmo while sketching
    this.editor.selection.selectObject(null);
    this.editor.viewport.transformControls?.detach?.();

    this.saveCameraState();
    this.entrySnapshot = entrySnapshot ?? this.editor.history.takeSnapshot();
    this.createdInCurrentSession = !!createdNow;

    this.sketchMode = true;
    this.activeSketchId = sketch.id;
    this.selectedSketchId = sketch.id;
    this.wasHiddenBeforeEdit = !sketch.visible;
    sketch.visible = true;
    this.selectedEntityIds.clear();
    this.selectedProfileIds.clear();
    this.hoveredEntityId = null;
    this.hoveredProfileId = null;

    this.alignCameraToSketch(sketch, 90, { preserveProjection: false });
    this.setTool(createdNow ? 'line' : 'select');
    this.recomputeProfiles(sketch);
    this.refreshVisuals();

    this.assistant.emit('sketch:enter');
    this.ui.syncUI();
    this.editor.ui.updateOutliner();
    this.editor.ui.updateProperties();
    this.editor.ui.updateButtons();
    return true;
  }

  /**
   * Finish Sketch: solve constraints, detect final profiles, regenerate dependent 3D features,
   * keep sketch preserved & visible, and restore 3D editor camera & controls!
   */
  finishSketch() {
    if (!this.sketchMode) return;
    const sketch = this.activeSketch;
    this.input.cancelActiveDrawing();
    this.cancelModelingSession();

    const beforeRegen = this.editor.history.takeSnapshot();
    let regenSummary = null;
    if (sketch) {
      this.constraints.solve(sketch);
      this.recomputeProfiles(sketch);
      regenSummary = this.historyManager.regenerateDependentFeatures(sketch.id);
      if (this.wasHiddenBeforeEdit && this.shouldAutoHideSketch(sketch)) {
        sketch.visible = false;
      }
    }
    this.wasHiddenBeforeEdit = false;

    this.sketchMode = false;
    this.activeSketchId = null;
    this.selectedEntityIds.clear();
    this.selectedProfileIds.clear();
    this.hoveredEntityId = null;
    this.hoveredProfileId = null;

    if (regenSummary?.regenerated > 0) {
      this.editor.history.recordAction(beforeRegen);
    }

    this.restoreCameraState();
    this.renderer.renderPreview(null);
    this.refreshVisuals();
    this.ui.syncUI();
    this.editor.ui.updateOutliner();
    this.editor.ui.updateProperties();
    this.editor.ui.updateButtons();

    if (regenSummary?.regenerated > 0) {
      this.setStatus(`Finished ${sketch.name} · Regenerated ${regenSummary.regenerated} dependent 3D solid(s).`);
    } else if (regenSummary?.warnings?.length) {
      this.setStatus(regenSummary.warnings[0]);
    } else if (sketch && this.detectedProfiles.length > 0) {
      this.setStatus(`Finished ${sketch.name} · ${this.detectedProfiles.length} closed profile(s) ready for 3D modeling.`);
    } else if (sketch) {
      this.setStatus(`Finished ${sketch.name}.`);
    }
    this.assistant.emit('sketch:exit');
  }

  /**
   * Cancel Sketch: revert all edits made during this Sketch Mode session and restore 3D editor state.
   */
  cancelSketch() {
    if (!this.sketchMode) return;
    this.input.cancelActiveDrawing();
    this.cancelModelingSession();

    const snap = this.entrySnapshot;
    this.sketchMode = false;
    this.activeSketchId = null;
    this.wasHiddenBeforeEdit = false;
    this.selectedEntityIds.clear();
    this.selectedProfileIds.clear();
    this.hoveredEntityId = null;
    this.hoveredProfileId = null;

    if (snap) {
      this.editor.history.restoreSnapshot(snap);
    }
    this.restoreCameraState();
    this.renderer.renderPreview(null);
    this.refreshVisuals();
    this.ui.syncUI();
    this.editor.ui.updateOutliner();
    this.editor.ui.updateProperties();
    this.editor.ui.updateButtons();
    this.setStatus('Sketch cancelled.');
  }

  saveCameraState() {
    const vp = this.editor.viewport;
    if (!vp?.camera) return;
    this.savedCameraState = {
      isOrtho: !!vp.camera.isOrthographicCamera,
      position: vp.camera.position.clone(),
      up: vp.camera.up.clone(),
      zoom: vp.camera.zoom,
      orthoHeight: vp.orthoHeight ?? 10,
      target: vp.controls?.target?.clone() ?? new THREE.Vector3(),
      enableRotate: vp.controls?.enableRotate ?? true,
      mouseButtons: vp.controls?.mouseButtons ? { ...vp.controls.mouseButtons } : null
    };
  }

  alignCameraToSketch(sketch, orthoHeight = 90, { preserveProjection = false } = {}) {
    const vp = this.editor.viewport;
    if (!vp?.orthographicCamera || !sketch) return;
    vp.viewCube?.cancelTransition?.();
    const damping = vp.controls?.enableDamping;
    if (vp.controls) {
      vp.controls.enableDamping = false;
      vp.controls.update?.();
    }

    const usePersp = preserveProjection && vp.camera?.isPerspectiveCamera && vp.perspectiveCamera;
    const cam = usePersp ? vp.perspectiveCamera : vp.orthographicCamera;
    const dist = usePersp
      ? Math.max(40, (orthoHeight * 0.5) / Math.tan(THREE.MathUtils.degToRad((cam.fov || 75) * 0.5)))
      : 120;
    const pose = sketch.plane.getCameraPose(dist, { x: 0, y: 0 });
    if (!usePersp) {
      vp.orthoHeight = orthoHeight;
      cam.zoom = 1;
    }
    cam.position.copy(pose.position);
    cam.up.copy(pose.up);
    cam.near = 0.1;
    cam.far = Math.max(2000, dist * 8);
    cam.lookAt(pose.target);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);

    vp.camera = cam;
    if (vp.controls) {
      vp.controls.object = cam;
      vp.controls.target.copy(pose.target);
      // Keep orbiting, panning, zooming, and ViewCube fully available during sketching:
      // Left-click draws/selects on the sketch plane; Right-drag orbits; Middle-drag pans; Wheel zooms.
      vp.controls.enableRotate = true;
      vp.controls.enablePan = true;
      vp.controls.enableZoom = true;
      if (vp.controls.mouseButtons) {
        vp.controls.mouseButtons = {
          LEFT: null,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: THREE.MOUSE.ROTATE
        };
      }
      vp.controls.update?.();
      vp.controls.enableDamping = damping;
    }
    if (vp.transformControls) vp.transformControls.camera = cam;
    vp.resizeRenderer?.();
    vp.viewCube?.syncFromCamera?.(true);
    this.editor.views?._syncProjectionControl?.();
  }

  lookAtSketch() {
    if (this.activeSketch) {
      this.alignCameraToSketch(this.activeSketch, this.editor.viewport?.orthoHeight ?? 90, { preserveProjection: true });
    }
  }

  restoreCameraState() {
    const vp = this.editor.viewport;
    const saved = this.savedCameraState;
    if (!vp) return;
    if (!saved || !vp.perspectiveCamera) return;

    vp.viewCube?.cancelTransition?.();
    const damping = vp.controls?.enableDamping;
    if (vp.controls) {
      vp.controls.enableDamping = false;
      vp.controls.update?.();
    }
    const cam = saved.isOrtho ? vp.orthographicCamera : vp.perspectiveCamera;
    cam.position.copy(saved.position);
    cam.up.copy(saved.up);
    cam.zoom = saved.zoom;
    vp.orthoHeight = saved.orthoHeight;
    vp.camera = cam;
    if (vp.controls) {
      vp.controls.object = cam;
      vp.controls.target.copy(saved.target);
      vp.controls.enableRotate = saved.enableRotate;
      if (saved.mouseButtons) vp.controls.mouseButtons = { ...saved.mouseButtons };
      vp.controls.update?.();
      vp.controls.enableDamping = damping;
    }
    if (vp.transformControls) vp.transformControls.camera = cam;
    vp.resizeRenderer?.();
    vp.viewCube?.syncFromCamera?.(true);
    this.editor.views?._syncProjectionControl?.();
    this.savedCameraState = null;
  }

  // === SKETCH OUTLINER CRUD ===

  selectSketch(id) {
    const sketch = this.getSketchById(id);
    if (!sketch) return;
    this.selectedSketchId = sketch.id;
    if (this.sketchMode) {
      this.activeSketchId = sketch.id;
      this.recomputeProfiles(sketch);
    }
    this.refreshVisuals();
    this.ui.syncUI();
    this.editor.ui.updateOutliner();
    this.editor.ui.updateButtons();
  }

  renameSketch(id, newName) {
    const sketch = this.getSketchById(id);
    const trimmed = String(newName ?? '').trim();
    if (!sketch || !trimmed || this.editor.readOnly) return false;
    const before = this.editor.history.takeSnapshot();
    sketch.name = trimmed.slice(0, 80);
    this.editor.history.recordAction(before);
    this.editor.ui.updateOutliner();
    this.ui.syncUI();
    return true;
  }

  duplicateSketch(id, { planeOffset = 0 } = {}) {
    const src = this.getSketchById(id);
    if (!src || this.editor.readOnly) return null;
    const before = this.editor.history.takeSnapshot();
    this.editor.state.nameCounts.Sketch = (this.editor.state.nameCounts.Sketch ?? 0) + 1;
    const copy = src.clone({
      id: this.editor.state.nextSketchId++,
      persistentId: crypto.randomUUID(),
      name: `${src.name} Copy`,
      plane: planeOffset ? src.plane.offsetCopy(planeOffset) : src.plane.clone()
    });
    this.sketches.push(copy);
    this.selectedSketchId = copy.id;
    this.editor.history.recordAction(before);
    this.refreshVisuals();
    this.editor.ui.updateOutliner();
    this.editor.ui.updateButtons();
    return copy;
  }

  toggleSketchVisibility(id) {
    const sketch = this.getSketchById(id);
    if (!sketch || this.editor.readOnly) return;
    const before = this.editor.history.takeSnapshot();
    sketch.visible = !sketch.visible;
    this.editor.history.recordAction(before);
    this.refreshVisuals();
    this.editor.ui.updateOutliner();
  }

  deleteSketch(id) {
    const idx = this.sketches.findIndex(s => s.id === id);
    if (idx < 0 || this.editor.readOnly) return false;
    if (this.sketchMode && this.activeSketchId === id) {
      this.finishSketch();
    }
    const before = this.editor.history.takeSnapshot();
    this.sketches.splice(idx, 1);
    if (this.activeSketchId === id) this.activeSketchId = this.sketches[0]?.id ?? null;
    if (this.selectedSketchId === id) this.selectedSketchId = this.sketches[0]?.id ?? null;
    this.selectedProfileIds.clear();
    this.recomputeProfiles(this.activeSketch);
    this.editor.history.recordAction(before);
    this.refreshVisuals();
    this.ui.syncUI();
    this.editor.ui.updateOutliner();
    this.editor.ui.updateButtons();
    return true;
  }

  // === TOOL SELECTION & MUTATION HELPERS ===

  setTool(toolId) {
    if (!TOOL_BY_ID.has(toolId)) return;
    this.input.cancelActiveDrawing();
    this.activeTool = toolId;

    // Immediate selection-based modify/constraint/dimension tools
    if (toolId === 'duplicate') {
      this.applyModifyAction('duplicate');
      this.activeTool = 'select';
    } else if (toolId === 'join') {
      this.applyModifyAction('join');
      this.activeTool = 'select';
    } else if (toolId === 'project_edges') {
      this.applyProject3DEdges();
      this.activeTool = 'select';
    } else if (toolId.startsWith('c_')) {
      const applied = this.tryApplyConstraintToSelection(toolId.slice(2));
      if (applied) this.activeTool = 'select';
    } else {
      const toolKey = `sketch:tool:${toolId}`;
      this.assistant.emit(toolKey);
    }

    const meta = TOOL_BY_ID.get(this.activeTool);
    if (meta) this.setStatus(`${meta.name} · ${meta.hint}`);
    this.ui.syncUI();
    this.refreshVisuals();
  }

  toggleConstructionMode() {
    this.constructionMode = !this.constructionMode;
    // Also toggle construction flag on currently selected entities!
    const sketch = this.activeSketch;
    if (sketch && this.selectedEntityIds.size > 0) {
      this.mutateSketch(() => {
        for (const id of this.selectedEntityIds) {
          const ent = sketch.getEntity(id);
          if (ent) ent.construction = !ent.construction;
        }
      });
    }
    this.ui.syncUI();
  }

  /**
   * Wrap any sketch mutation in a History snapshot + automatic constraint solve + profile detection + re-render!
   */
  mutateSketch(fn, { solveConstraints = true, recordHistory = true } = {}) {
    const sketch = this.activeSketch;
    if (!sketch) return null;
    const before = recordHistory ? this.editor.history.takeSnapshot() : null;
    const prevProfilesCount = this.detectedProfiles.length;

    const result = fn(sketch);

    if (solveConstraints) {
      this.lastConstraintResult = this.constraints.solve(sketch);
    }
    this.snapManager.invalidateCache();
    this.recomputeProfiles(sketch);

    if (before) this.editor.history.recordAction(before);
    this.refreshVisuals();
    this.ui.syncUI();

    // Helpful beginner Formi feedback when transitioning from open -> closed profile
    if (prevProfilesCount === 0 && this.detectedProfiles.length > 0) {
      this.assistant.emit('sketch:profile-ready');
    } else if (this.detectedProfiles.length === 0 && this.diagnostics.openEndpoints.length > 0 && sketch.entities.length >= 3) {
      this.assistant.emit('sketch:open-gap');
    }
    return result;
  }

  recomputeProfiles(sketch = this.activeSketch) {
    if (!sketch) {
      this.detectedProfiles = [];
      this.diagnostics = { openEndpoints: [], openEntityIds: [], degenerateEntityIds: [], duplicateEntityIds: [], selfIntersectingEntityIds: [], warnings: [] };
      return { profiles: [], diagnostics: this.diagnostics };
    }
    const res = this.profileDetector.detect(sketch);
    this.detectedProfiles = res.profiles;
    this.diagnostics = res.diagnostics;

    // Keep only still-valid selected profile IDs
    const validIds = new Set(res.profiles.map(p => p.id));
    for (const pid of [...this.selectedProfileIds]) {
      if (!validIds.has(pid)) this.selectedProfileIds.delete(pid);
    }
    return res;
  }

  /**
   * Execute parametric modify operations from toolbar/options panel.
   */
  applyModifyAction(action, params = {}) {
    const sketch = this.activeSketch;
    if (!sketch) return { ok: false, message: 'No active sketch.' };
    const ids = [...this.selectedEntityIds];

    let res = { ok: false, message: '' };
    this.mutateSketch(sk => {
      switch (action) {
        case 'delete':
          res = { ok: deleteEntities(sk, ids) > 0, message: `Deleted ${ids.length} entity(ies).` };
          this.selectedEntityIds.clear();
          break;
        case 'duplicate': {
          const created = duplicateEntities(sk, ids, params.dx ?? 10, params.dy ?? 10);
          this.selectedEntityIds = new Set(created.map(e => e.id));
          res = { ok: created.length > 0, message: `Duplicated ${created.length} entity(ies).` };
          break;
        }
        case 'move': {
          const n = moveEntities(sk, ids, Number(params.dx) || 0, Number(params.dy) || 0);
          res = { ok: n > 0, message: `Moved ${n} entity(ies).` };
          break;
        }
        case 'rotate': {
          const center = params.center ?? getSelectionCenter(sk, ids);
          const deg = Number(params.angleDeg ?? this.toolOptions.rotateAngleDeg);
          const n = rotateEntities(sk, ids, center.x, center.y, (deg * Math.PI) / 180);
          res = { ok: n > 0, message: `Rotated ${n} entity(ies) by ${deg}°.` };
          break;
        }
        case 'scale': {
          const center = params.center ?? getSelectionCenter(sk, ids);
          const f = Number(params.factor ?? this.toolOptions.scaleFactor);
          const n = scaleEntities(sk, ids, center.x, center.y, f);
          res = { ok: n > 0, message: `Scaled ${n} entity(ies) by ${f}×.` };
          break;
        }
        case 'offset': {
          const dist = Number(params.distance ?? this.toolOptions.offsetDist);
          res = offsetEntities(sk, ids, dist);
          if (res.ok) this.selectedEntityIds = new Set(res.created.map(e => e.id));
          break;
        }
        case 'fillet': {
          if (ids.length < 2) { res = { ok: false, message: 'Select 2 lines to Fillet.' }; break; }
          res = filletTwoLines(sk, ids[0], ids[1], Number(params.radius ?? this.toolOptions.filletRadius));
          break;
        }
        case 'chamfer': {
          if (ids.length < 2) { res = { ok: false, message: 'Select 2 lines to Chamfer.' }; break; }
          const d = Number(params.distance ?? this.toolOptions.chamferDist);
          res = chamferTwoLines(sk, ids[0], ids[1], d, Number(params.distance2 ?? d));
          break;
        }
        case 'join':
          res = joinEntities(sk, ids);
          if (res.ok && res.created) this.selectedEntityIds = new Set(res.created.map(e => e.id));
          break;
        case 'mirror': {
          const axisLine = params.axisLine ?? (ids.length >= 2 ? sk.getEntity(ids[ids.length - 1]) : null);
          if (!axisLine || axisLine.type !== 'line') {
            res = { ok: false, message: 'Select entities to mirror, then pick a mirror axis line.' };
            break;
          }
          const toMirror = params.axisLine ? ids : ids.slice(0, -1);
          res = mirrorEntities(sk, toMirror, { x: axisLine.x1, y: axisLine.y1 }, { x: axisLine.x2, y: axisLine.y2 });
          break;
        }
        case 'rect_pattern':
          res = rectangularPattern(sk, ids, {
            cols: params.cols ?? this.toolOptions.patternCols,
            rows: params.rows ?? this.toolOptions.patternRows,
            dx: params.dx ?? this.toolOptions.patternDx,
            dy: params.dy ?? this.toolOptions.patternDy
          });
          break;
        case 'circ_pattern':
          res = circularPattern(sk, ids, {
            cx: params.cx ?? 0,
            cy: params.cy ?? 0,
            count: params.count ?? this.toolOptions.patternCount,
            totalAngleDeg: params.totalAngleDeg ?? this.toolOptions.patternAngleDeg
          });
          break;
        case 'trim':
          res = trimEntityAtPoint(sk, params.entityId, params.point);
          break;
        case 'extend':
          res = extendEntityAtPoint(sk, params.entityId, params.point);
          break;
        case 'split':
          res = splitEntityAtPoint(sk, params.entityId, params.point);
          break;
      }
    });

    if (res.message) this.setStatus(res.message);
    return res;
  }

  applyProject3DEdges(targetMesh = null) {
    const sketch = this.activeSketch;
    if (!sketch) return { ok: false, message: 'Enter Sketch Mode to project 3D edges.' };
    const meshes = targetMesh
      ? [targetMesh]
      : this.editor.state.objects.filter(o => o.isMesh && o.visible);
    if (!meshes.length) {
      this.setStatus('No visible 3D objects in scene to project edges from.');
      return { ok: false, message: 'No visible 3D objects.' };
    }
    let total = 0;
    this.mutateSketch(sk => {
      for (const m of meshes) {
        const res = project3DEdgesToSketch(sk, m, { asConstruction: this.constructionMode });
        total += res.created?.length ?? 0;
      }
    });
    const msg = total > 0 ? `Projected ${total} 3D edges onto ${sketch.name}.` : 'No projectable edges found.';
    this.setStatus(msg);
    return { ok: total > 0, count: total, message: msg };
  }

  /**
   * Apply a geometric constraint to the currently selected sketch entities.
   */
  tryApplyConstraintToSelection(type) {
    const sketch = this.activeSketch;
    if (!sketch) return false;
    const ids = [...this.selectedEntityIds];

    const singleTypes = ['horizontal', 'vertical', 'fixed'];
    const pairTypes = ['coincident', 'parallel', 'perpendicular', 'equal', 'tangent', 'concentric'];

    if (singleTypes.includes(type)) {
      if (!ids.length) {
        this.setStatus(`Select at least one entity for ${type} constraint.`);
        return false;
      }
      const before = this.editor.history.takeSnapshot();
      let anyOk = false;
      let lastErr = '';
      for (const id of ids) {
        if (type === 'fixed') {
          const ent = sketch.getEntity(id);
          if (ent?.fixed) {
            ent.fixed = false;
            sketch.constraints = sketch.constraints.filter(c => !(c.type === 'fixed' && c.entities?.[0] === id));
            anyOk = true;
            continue;
          }
        }
        const res = this.constraints.addAndSolveConstraint(sketch, { type, entities: [id] });
        if (res.ok) anyOk = true;
        else lastErr = res.conflicts?.[0] ?? 'Constraint conflict.';
      }
      this.recomputeProfiles(sketch);
      if (anyOk) this.editor.history.recordAction(before);
      this.refreshVisuals();
      this.ui.syncUI();
      this.setStatus(anyOk ? `Applied ${type} constraint.` : lastErr);
      return anyOk;
    }

    if (pairTypes.includes(type)) {
      if (ids.length < 2) {
        this.setStatus(`Select 2 entities to apply ${type} constraint.`);
        return false;
      }
      const e1 = sketch.getEntity(ids[0]), e2 = sketch.getEntity(ids[1]);
      let refs = undefined;
      if (type === 'coincident' && e1 && e2) {
        // Pick closest endpoints between e1 and e2
        const pts1 = e1.type === 'line' ? [['p1', { x: e1.x1, y: e1.y1 }], ['p2', { x: e1.x2, y: e1.y2 }]] : [['center', { x: e1.cx ?? e1.x, y: e1.cy ?? e1.y }]];
        const pts2 = e2.type === 'line' ? [['p1', { x: e2.x1, y: e2.y1 }], ['p2', { x: e2.x2, y: e2.y2 }]] : [['center', { x: e2.cx ?? e2.x, y: e2.cy ?? e2.y }]];
        let bestD = Infinity;
        refs = [pts1[0][0], pts2[0][0]];
        for (const [r1, p1] of pts1) {
          for (const [r2, p2] of pts2) {
            const d = dist2D(p1, p2);
            if (d < bestD) { bestD = d; refs = [r1, r2]; }
          }
        }
      }
      const before = this.editor.history.takeSnapshot();
      const res = this.constraints.addAndSolveConstraint(sketch, { type, entities: [ids[0], ids[1]], refs });
      this.recomputeProfiles(sketch);
      if (res.ok) {
        this.editor.history.recordAction(before);
        this.setStatus(`Applied ${type} constraint.`);
      } else {
        this.setStatus(res.conflicts?.[0] ?? `Cannot apply ${type}: over-constrained.`);
        this.assistant.emit('sketch:operation-error', { message: res.conflicts?.[0] });
      }
      this.refreshVisuals();
      this.ui.syncUI();
      return res.ok;
    }

    if (type === 'symmetry') {
      if (ids.length < 3) {
        this.setStatus('Select 2 entities + 1 axis line (3rd) for Symmetry.');
        return false;
      }
      const before = this.editor.history.takeSnapshot();
      const res = this.constraints.addAndSolveConstraint(sketch, { type: 'symmetry', entities: [ids[0], ids[1], ids[2]] });
      this.recomputeProfiles(sketch);
      if (res.ok) this.editor.history.recordAction(before);
      this.setStatus(res.ok ? 'Applied symmetry constraint.' : (res.conflicts?.[0] ?? 'Symmetry conflict.'));
      this.refreshVisuals();
      this.ui.syncUI();
      return res.ok;
    }

    return false;
  }

  /**
   * Add a driving dimension (distance / radius / diameter / angle) to selected entities.
   */
  applyDimension(type, value) {
    const sketch = this.activeSketch;
    const val = Number(value);
    if (!sketch || !Number.isFinite(val) || val <= 0) {
      return { ok: false, message: 'Enter a valid positive dimension value.' };
    }
    const ids = [...this.selectedEntityIds];
    if (!ids.length) {
      return { ok: false, message: 'Select an entity first to dimension it.' };
    }
    const before = this.editor.history.takeSnapshot();
    const entities = type === 'angle' ? ids.slice(0, 2) : (type === 'distance' ? ids.slice(0, 2) : ids.slice(0, 1));
    const res = this.constraints.addAndSolveDimension(sketch, { type, entities, value: val });
    this.recomputeProfiles(sketch);
    if (res.ok) {
      this.editor.history.recordAction(before);
      this.setStatus(`Set ${type} dimension to ${val}${type === 'angle' ? '°' : ' mm'}.`);
    } else {
      this.setStatus(res.conflicts?.[0] ?? 'Dimension conflicts with existing constraints.');
    }
    this.refreshVisuals();
    this.ui.syncUI();
    return res;
  }

  // === PROFILE-BASED 3D MODELING OPERATIONS ===

  getSelectedProfiles(sketch = this.activeSketch) {
    if (!sketch) return [];
    this.recomputeProfiles(sketch);
    if (this.selectedProfileIds.size > 0) {
      const picked = this.detectedProfiles.filter(p => this.selectedProfileIds.has(p.id));
      if (picked.length) return picked;
    }
    // Convenience: if sketch has exactly 1 closed profile (or user hits Extrude directly), auto-pick the outermost profile(s)!
    return this.detectedProfiles.length ? [this.detectedProfiles[0]] : [];
  }

  /**
   * Start interactive Extrude session with live 3D preview & draggable handle!
   */
  startInteractiveExtrude() {
    const sketch = this.activeSketch ?? this.getSketchById(this.selectedSketchId);
    if (!sketch || this.editor.readOnly) {
      this.setStatus('Create or select a sketch first.');
      return false;
    }
    const profiles = this.getSelectedProfiles(sketch);
    if (!profiles.length) {
      const msg = this.diagnostics.warnings[0] ?? 'No closed profile detected! Close all gaps before extruding.';
      this.setStatus(msg);
      this.assistant.emit('sketch:operation-error', { message: msg });
      return false;
    }

    // Switch to angled 3D perspective camera so user clearly sees extrusion depth & arrow!
    if (this.sketchMode) {
      this.input.cancelActiveDrawing();
      this.sketchMode = false;
      this.wasHiddenBeforeEdit = false;
      this.restoreCameraState();
      this.ui.syncUI();
    }

    this.modelingSession = {
      type: 'extrude',
      sketchId: sketch.id,
      profiles,
      distance: 10,
      direction: 'one_sided',
      distance2: 5,
      taperAngleDeg: 0,
      thinWall: false,
      wallThickness: 2,
      operation: 'new_body',
      targetObjectId: this.editor.state.objects.find(o => o.isMesh && o.visible)?.userData?.persistentId ?? null
    };

    this.activeSketchId = sketch.id;
    this.selectedProfileIds = new Set(profiles.map(p => p.id));
    this.refreshVisuals();
    this.updateModelingPreview();
    this.ui.showModelingPanel(this.modelingSession);
    this.assistant.emit('sketch:extrude-start');
    this.editor.ui.updateButtons();
    return true;
  }

  updateModelingPreview() {
    const sess = this.modelingSession;
    if (!sess) return;
    const sketch = this.getSketchById(sess.sketchId);
    if (!sketch) return;
    try {
      if (sess.type === 'extrude') {
        const solid = buildExtrudeSolid(sketch.plane, sess.profiles, sess);
        this.renderer.renderModelingPreview(solid.geometry, sess.operation, solid.pivot);
        solid.geometry.dispose();
      } else if (sess.type === 'revolve') {
        const solid = buildRevolveSolid(sketch.plane, sess.profiles[0], sess.axis, sess);
        this.renderer.renderModelingPreview(solid.geometry, sess.operation, solid.pivot);
        solid.geometry.dispose();
      }
    } catch (err) {
      this.renderer.clearModelingPreview();
      this.setStatus(`Preview: ${err.message}`);
    }
  }

  cancelModelingSession() {
    this.modelingSession = null;
    if (!this.sketchMode) {
      this.activeSketchId = null;
      this.selectedProfileIds.clear();
      this.hoveredProfileId = null;
    }
    this.renderer.clearModelingPreview();
    this.ui.hideModelingPanel();
    this.refreshVisuals();
    this.editor.ui.updateButtons();
  }

  /**
   * Determine whether all independent profiles (or path curves) of `sketch` have been
   * consumed by modeling features so the sketch should automatically hide to prevent visual clutter.
   * If a sketch contains multiple independent profiles and only some are consumed, returns false.
   */
  shouldAutoHideSketch(sketch) {
    if (!sketch) return false;
    const features = this.historyManager.getFeaturesForSketch(sketch.id);
    if (!features.length) return false;

    const { profiles } = this.profileDetector.detect(sketch);
    if (!profiles.length) {
      // Path-only sketch (e.g., Sweep path) referenced by a feature is fully consumed.
      return true;
    }

    // Identify independent top-level profiles (not enclosed inside another profile of the same sketch).
    const topLevelIndices = [];
    for (let i = 0; i < profiles.length; i++) {
      const probe = profiles[i].outer[0];
      let nested = false;
      for (let j = 0; j < profiles.length; j++) {
        if (i === j || profiles[j].area <= profiles[i].area + 1e-3) continue;
        if (pointInPolygon(probe, profiles[j].outer)) {
          nested = true;
          break;
        }
      }
      if (!nested) topLevelIndices.push(i);
    }

    const consumedIndices = new Set();
    for (const f of features) {
      if (f.operation === 'loft') {
        const pos = (f.sketchIds ?? []).indexOf(sketch.id);
        if (pos >= 0 && f.profileIndices?.[pos] !== undefined) {
          consumedIndices.add(f.profileIndices[pos]);
        }
      } else if (f.sketchId === sketch.id) {
        for (const idx of f.profileIndices ?? [0]) consumedIndices.add(idx);
      } else if (f.sketchIds?.includes(sketch.id)) {
        return true;
      }
    }

    return topLevelIndices.length > 0 && topLevelIndices.every(idx => consumedIndices.has(idx));
  }

  /**
   * Commit a solid produced by Extrude / Revolve / Sweep / Loft into the Forma3D scene
   * as a first-class editable & 3D-printable CADSolid (or boolean Join/Cut/Intersect on target).
   */
  commitSolidToScene({ solid, operation = 'new_body', targetMesh = null, namePrefix = 'CADSolid', featureMeta = null }) {
    const e = this.editor;
    if (!solid?.geometry) throw new Error('No solid geometry generated.');

    // Capture Undo snapshot BEFORE mutating scene meshes or auto-hiding consumed sketches
    const before = e.history.takeSnapshot();
    let finalSolid = solid;
    let mesh = null;

    if (operation !== 'new_body') {
      const target = targetMesh ?? e.state.selectedObject ?? e.state.objects.find(o => o.isMesh && o.visible);
      if (!target?.isMesh) {
        solid.geometry.dispose();
        throw new Error(`Operation "${operation}" requires an existing 3D object in the scene.`);
      }
      finalSolid = applyProfileBoolean(operation, target, solid);
      solid.geometry.dispose();

      // Replace target geometry while preserving its existing coordinate system and pivot!
      target.geometry.dispose();
      target.geometry = finalSolid.geometry;
      if (!finalSolid.preserveTargetTransform) {
        const p = finalSolid.pivot ?? [0, 0, 0];
        target.position.set(p[0], p[1], p[2]);
        target.rotation.set(0, 0, 0);
        target.scale.set(1, 1, 1);
      }
      target.updateMatrixWorld(true);
      mesh = target;
    } else {
      mesh = new THREE.Mesh(
        finalSolid.geometry,
        new THREE.MeshStandardMaterial({
          roughness: 0.65,
          metalness: 0,
          color: e.state.originalColor
        })
      );
      const pivot = finalSolid.pivot ?? [0, 0, 0];
      mesh.position.set(pivot[0], pivot[1], pivot[2]);
      e.objects.giveObjectName(mesh, 'CADSolid');
      if (namePrefix && namePrefix !== 'CADSolid') {
        mesh.name = `${namePrefix} ${e.state.nameCounts.CADSolid}`;
      }
      e.state.objects.push(mesh);
      e.viewport.scene.add(mesh);
      mesh.updateMatrixWorld(true);
    }

    if (featureMeta) {
      const feat = this.historyManager.registerFeature({
        ...featureMeta,
        booleanOp: operation,
        basePivot: operation === 'new_body' && finalSolid.pivot ? [...finalSolid.pivot] : null,
        resultObjectPersistentId: mesh.userData.persistentId
      });
      mesh.userData.sketchFeatureId = feat.id;

      // Professional CAD lifecycle: automatically hide source sketches whose profiles were consumed,
      // while preserving all sketch data, parametric links, and manual Outliner Show/Edit access.
      const involvedIds = [...new Set([featureMeta.sketchId, ...(featureMeta.sketchIds ?? [])].filter(Boolean))];
      for (const sid of involvedIds) {
        const sk = this.getSketchById(sid);
        if (sk && this.shouldAutoHideSketch(sk)) {
          sk.visible = false;
        }
      }
    }

    // Clear all temporary editing/profile states after committing 3D geometry
    this.activeSketchId = null;
    this.selectedProfileIds.clear();
    this.hoveredProfileId = null;
    this.selectedEntityIds.clear();
    this.hoveredEntityId = null;
    this.renderer.renderPreview(null);
    this.renderer.clearModelingPreview();

    e.views.applyMaterials();
    e.selection.selectObject(mesh);
    e.ui.updateOutliner();
    e.history.recordAction(before);
    this.ui.syncUI();
    this.refreshVisuals();

    const v = finalSolid.validation;
    const d = v.metrics.dimensions_mm;
    const printTag = v.printable ? 'Watertight ✓' : `Warning: ${v.warnings[0] ?? 'check geometry'}`;
    const msg = `Created ${mesh.name} (${d.x.toFixed(1)} × ${d.y.toFixed(1)} × ${d.z.toFixed(1)} mm) · ${printTag}`;
    this.setStatus(msg);
    this.assistant.emit('sketch:operation-success', { message: msg, printable: v.printable });

    return { mesh, validation: v };
  }

  /**
   * Direct programmatic & UI Extrude execution.
   */
  extrudeProfiles({
    sketchId = this.activeSketchId ?? this.selectedSketchId,
    profileIds = null,
    distance = 10,
    direction = 'one_sided',
    distance2 = 0,
    taperAngleDeg = 0,
    thinWall = false,
    wallThickness = 2,
    operation = 'new_body',
    targetMesh = null
  } = {}) {
    const sketch = this.getSketchById(sketchId);
    if (!sketch) throw new Error('Sketch not found.');
    const { profiles, diagnostics } = this.profileDetector.detect(sketch);
    if (!profiles.length) {
      const err = diagnostics.warnings[0] ?? 'No closed profiles found in sketch. Close all open gaps first.';
      this.setStatus(err);
      this.assistant.emit('sketch:operation-error', { message: err });
      throw new Error(err);
    }

    let chosen = profiles;
    if (Array.isArray(profileIds) && profileIds.length) {
      chosen = profiles.filter(p => profileIds.includes(p.id));
    } else if (this.selectedProfileIds.size) {
      const sel = profiles.filter(p => this.selectedProfileIds.has(p.id));
      if (sel.length) chosen = sel;
    } else {
      chosen = [profiles[0]];
    }
    if (!chosen.length) throw new Error('Selected profile is no longer valid.');

    const profileIndices = chosen.map(p => profiles.indexOf(p)).filter(i => i >= 0);
    const solid = buildExtrudeSolid(sketch.plane, chosen, {
      distance,
      direction,
      distance2,
      taperAngleDeg,
      thinWall,
      wallThickness
    });

    const target = targetMesh ?? (operation !== 'new_body'
      ? this.editor.state.objects.find(o => o.userData?.persistentId === this.modelingSession?.targetObjectId || o.userData?.persistentId === sketch.plane.sourceObjectId) ?? this.editor.state.objects.find(o => o.isMesh && o.visible)
      : null);

    if (this.sketchMode) this.finishSketch();
    this.cancelModelingSession();

    return this.commitSolidToScene({
      solid,
      operation,
      targetMesh: target,
      namePrefix: thinWall ? 'Thin Extrude' : 'Extrude',
      featureMeta: {
        operation: 'extrude',
        sketchId: sketch.id,
        profileIndices,
        params: { distance, direction, distance2, taperAngleDeg, thinWall, wallThickness }
      }
    });
  }

  /**
   * Direct programmatic & UI Revolve execution.
   */
  revolveProfile({
    sketchId = this.activeSketchId ?? this.selectedSketchId,
    profileId = null,
    axis = null,
    angleDeg = 360,
    segments = 48,
    operation = 'new_body',
    targetMesh = null
  } = {}) {
    const sketch = this.getSketchById(sketchId);
    if (!sketch) throw new Error('Sketch not found.');
    const { profiles, diagnostics } = this.profileDetector.detect(sketch);
    if (!profiles.length) {
      const err = diagnostics.warnings[0] ?? 'No closed profile found to revolve.';
      this.assistant.emit('sketch:operation-error', { message: err });
      throw new Error(err);
    }

    const prof = (profileId ? profiles.find(p => p.id === profileId) : null)
      ?? profiles.find(p => this.selectedProfileIds.has(p.id))
      ?? profiles[0];
    const profileIndex = profiles.indexOf(prof);

    // Resolve rotation axis: explicit axis, selected construction line, any construction line, or sketch V-axis (Y-axis)
    let resolvedAxis = axis;
    if (!resolvedAxis) {
      const constLine = sketch.entities.find(e => e.type === 'line' && e.construction);
      if (constLine) {
        resolvedAxis = { p1: { x: constLine.x1, y: constLine.y1 }, p2: { x: constLine.x2, y: constLine.y2 } };
      } else {
        resolvedAxis = { p1: { x: 0, y: -10 }, p2: { x: 0, y: 10 } };
      }
    }

    const solid = buildRevolveSolid(sketch.plane, prof, resolvedAxis, { angleDeg, segments });
    if (this.sketchMode) this.finishSketch();
    this.cancelModelingSession();

    return this.commitSolidToScene({
      solid,
      operation,
      targetMesh,
      namePrefix: 'Revolve',
      featureMeta: {
        operation: 'revolve',
        sketchId: sketch.id,
        profileIndices: [profileIndex],
        params: { axis: resolvedAxis, angleDeg, segments }
      }
    });
  }

  /**
   * Direct programmatic & UI Sweep execution.
   */
  sweepProfile({
    profileSketchId = this.activeSketchId ?? this.selectedSketchId,
    profileId = null,
    pathSketchId = null,
    pathEntityId = null,
    operation = 'new_body',
    targetMesh = null
  } = {}) {
    const profSketch = this.getSketchById(profileSketchId);
    if (!profSketch) throw new Error('Profile sketch not found.');
    const { profiles } = this.profileDetector.detect(profSketch);
    if (!profiles.length) throw new Error('Profile sketch has no closed profile to sweep.');
    const prof = (profileId ? profiles.find(p => p.id === profileId) : null) ?? profiles[0];
    const profileIndex = profiles.indexOf(prof);

    // Find path sketch & open path curve
    const pathSketch = this.getSketchById(pathSketchId)
      ?? this.sketches.find(s => s.id !== profSketch.id && s.entities.some(e => ['line', 'arc', 'spline', 'bezier', 'conic'].includes(e.type)))
      ?? profSketch;

    const sameSketch = pathSketch.id === profSketch.id;
    const pathEntity = (pathEntityId ? pathSketch.getEntity(pathEntityId) : null)
      ?? pathSketch.entities.find(e =>
        ['spline', 'bezier', 'arc', 'conic', 'line'].includes(e.type) &&
        (!sameSketch || !prof.sourceEntityIds.includes(e.id))
      );

    if (!pathEntity) {
      throw new Error('Sweep requires an open curve path (e.g. a spline, arc, or line in another sketch).');
    }

    const pts2D = sampleEntity(pathEntity, 48);
    const path3D = pts2D.map(p => pathSketch.plane.localToWorld(p.x, p.y, 0));

    const solid = buildSweepSolid(profSketch.plane, prof, path3D);
    if (this.sketchMode) this.finishSketch();
    this.cancelModelingSession();

    return this.commitSolidToScene({
      solid,
      operation,
      targetMesh,
      namePrefix: 'Sweep',
      featureMeta: {
        operation: 'sweep',
        sketchId: profSketch.id,
        sketchIds: [...new Set([profSketch.id, pathSketch.id])],
        profileIndices: [profileIndex],
        params: { pathSketchId: pathSketch.id, pathEntityId: pathEntity.id }
      }
    });
  }

  /**
   * Direct programmatic & UI Loft execution across 2+ sketches on different planes.
   */
  loftSketches({
    sketchIds = null,
    profileIndices = null,
    sampleCount = 48,
    operation = 'new_body',
    targetMesh = null
  } = {}) {
    const targetSketches = sketchIds?.length
      ? sketchIds.map(id => this.getSketchById(id)).filter(Boolean)
      : this.sketches.filter(s => s.visible && this.profileDetector.detect(s).profiles.length > 0);

    if (targetSketches.length < 2) {
      throw new Error('Loft requires at least 2 sketches containing closed profiles on different planes.');
    }

    const sections = [];
    const usedSketchIds = [];
    const usedProfileIndices = [];

    for (let i = 0; i < targetSketches.length; i++) {
      const sk = targetSketches[i];
      const { profiles } = this.profileDetector.detect(sk);
      if (!profiles.length) throw new Error(`${sk.name} has no closed profile for Loft.`);
      const idx = profileIndices?.[i] ?? 0;
      const prof = profiles[idx] ?? profiles[0];
      sections.push({ plane: sk.plane, profile: prof });
      usedSketchIds.push(sk.id);
      usedProfileIndices.push(profiles.indexOf(prof));
    }

    const solid = buildLoftSolid(sections, { sampleCount });
    if (this.sketchMode) this.finishSketch();
    this.cancelModelingSession();

    return this.commitSolidToScene({
      solid,
      operation,
      targetMesh,
      namePrefix: 'Loft',
      featureMeta: {
        operation: 'loft',
        sketchId: usedSketchIds[0],
        sketchIds: usedSketchIds,
        profileIndices: usedProfileIndices,
        params: { sampleCount }
      }
    });
  }

  setStatus(message) {
    const el = typeof document !== 'undefined' ? document.getElementById('tool-status') : null;
    if (el) el.textContent = message;
  }

  refreshVisuals() {
    const sketch = this.activeSketch;
    const showModelingProfiles = !!this.modelingSession;
    this.renderer.renderSketches({
      sketches: this.sketches,
      activeSketch: sketch,
      sketchMode: this.sketchMode,
      showModelingProfiles,
      selectedEntityIds: this.selectedEntityIds,
      hoveredEntityId: this.hoveredEntityId,
      profiles: (this.sketchMode || showModelingProfiles) ? this.detectedProfiles : [],
      selectedProfileIds: this.selectedProfileIds,
      hoveredProfileId: this.hoveredProfileId,
      diagnostics: this.sketchMode ? this.diagnostics : null,
      worldPerPixel: this.getWorldPerPixel()
    });
    this.renderer.updateOverlay({
      sketch,
      sketchMode: this.sketchMode,
      liveReadout: this.input.liveReadout,
      snapResult: this.input.lastSnap
    });
  }

  /**
   * Called each frame in SceneViewport.animate() so SVG overlays stay aligned while panning/zooming.
   */
  update() {
    if (!this.sketchMode) return;
    this.renderer.updateOverlay({
      sketch: this.activeSketch,
      sketchMode: this.sketchMode,
      liveReadout: this.input.liveReadout,
      snapResult: this.input.lastSnap
    });
  }

  /**
   * Sync internal caches after HistoryService Undo/Redo or SceneSerializer restoreScene().
   */
  onStateRestored() {
    if (this.activeSketchId != null && !this.getSketchById(this.activeSketchId)) {
      this.activeSketchId = this.sketches[0]?.id ?? null;
      if (this.sketchMode && !this.activeSketchId) {
        this.sketchMode = false;
        this.restoreCameraState();
      }
    }
    if (this.selectedSketchId != null && !this.getSketchById(this.selectedSketchId)) {
      this.selectedSketchId = this.sketches[0]?.id ?? null;
    }
    this.input.cancelActiveDrawing();
    this.snapManager.invalidateCache();
    this.recomputeProfiles(this.activeSketch);
    this.refreshVisuals();
    this.ui.syncUI();
  }

  dispose() {
    this.input.dispose();
    this.ui.dispose();
    this.renderer.dispose();
    this.assistant.dispose();
  }
}
