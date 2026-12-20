import * as THREE from 'three';
import { getEntityHandles, moveEntityHandle } from './SketchEntity.js';
import {
  dist2D,
  distanceToEntity,
  getEntityEndpoints,
  translateEntity
} from './SketchMath.js';
import { buildToolGeometry } from './SketchToolRegistry.js';

/**
 * Handles all direct mouse, pointer, drag, hover, numeric entry, and keyboard
 * interactions for Sketch Mode, 3D Face Plane Picking, and Interactive Extrude Handles.
 */
export class SketchInputController {
  constructor(editor, manager) {
    this.editor = editor;
    this.manager = manager;
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();

    // Active drawing draft state
    this.draftPoints = [];
    this.freehandDrawing = false;
    this.freehandRawPoints = [];
    this.tangentVector = null;
    this.pendingPickEntityId = null; // e.g., first line clicked for Fillet/Chamfer or base point for Move

    // Handle / entity drag state
    this.dragState = null; // { kind: 'handle'|'entity', entityId, handleId, startPt, lastPt, beforeSnapshot }

    // Camera navigation tracking (prevents right-drag orbit from canceling unfinished drawings,
    // and enables convenient left-drag orbit on empty canvas when Select tool is active)
    this.cameraNavigating = false;
    this.rightPointerDown = null;
    this.rightDragMoved = false;
    this.emptyOrbitDrag = null;

    // Live cursor feedback
    this.lastCursor2D = null;
    this.lastSnap = null;
    this.liveReadout = null;
  }

  bind() {
    const dom = this.editor.viewport?.renderer?.domElement;
    if (!dom) return;

    // Pointer down/move/up and window keydown are dispatched cleanly via InputController
    // so Object Mode, Edit Mode, and Sketch Mode share a single deterministic input pipeline.
    this.editor.listen(dom, 'dblclick', this.onDoubleClick);
    this.editor.listen(dom, 'contextmenu', this.onContextMenu);

    const controls = this.editor.viewport?.controls;
    if (controls?.addEventListener) {
      this.editor.listen(controls, 'start', () => {
        if (this.manager.sketchMode) this.cameraNavigating = true;
      });
      this.editor.listen(controls, 'end', () => {
        this.cameraNavigating = false;
      });
    }
  }

  screenToNDC(event) {
    const dom = this.editor.viewport.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    this.ndc.set(
      ((event.clientX - rect.left) / w) * 2 - 1,
      -((event.clientY - rect.top) / h) * 2 + 1
    );
    return this.ndc;
  }

  projectPointerToSketch(event) {
    const sketch = this.manager.activeSketch;
    if (!sketch) return null;
    this.screenToNDC(event);
    this.raycaster.setFromCamera(this.ndc, this.editor.viewport.camera);
    const hit = sketch.plane.rayIntersect(this.raycaster.ray);
    return hit ? hit.local : null;
  }

  snapPoint(raw2D, event = null) {
    const sketch = this.manager.activeSketch;
    if (!sketch) return { point: raw2D, type: 'none', label: null, guideLine: null };
    const anchor = this.draftPoints.length > 0 ? this.draftPoints[this.draftPoints.length - 1] : null;
    const extraPoints = this.draftPoints.length >= 2 ? [this.draftPoints[0]] : [];
    const excludeIds = this.dragState?.entityId ? new Set([this.dragState.entityId]) : null;
    return this.manager.snapManager.snap(sketch, raw2D, {
      anchorPoint: anchor,
      worldPerPixel: this.manager.getWorldPerPixel(),
      excludeIds,
      forceAngleSnap: !!event?.shiftKey,
      extraPoints
    });
  }

  /**
   * Hit-test draggable handles of selected/hovered entities, then entities, then closed profiles.
   */
  hitTestHandle(pt2D) {
    const sketch = this.manager.activeSketch;
    if (!sketch) return null;
    const tol = Math.max(0.7, this.manager.getWorldPerPixel() * 10);
    // Prioritize selected entities first
    const ordered = [
      ...sketch.entities.filter(e => this.manager.selectedEntityIds.has(e.id)),
      ...sketch.entities.filter(e => !this.manager.selectedEntityIds.has(e.id))
    ];
    let best = null;
    let bestDist = tol;
    for (const ent of ordered) {
      if (!this.manager.selectedEntityIds.has(ent.id) && ent.id !== this.manager.hoveredEntityId) continue;
      for (const h of getEntityHandles(ent)) {
        const d = dist2D(pt2D, h);
        if (d < bestDist) {
          bestDist = d;
          best = { entityId: ent.id, handleId: h.id, point: { x: h.x, y: h.y } };
        }
      }
    }
    return best;
  }

  hitTestEntity(pt2D, filterFn = null) {
    const sketch = this.manager.activeSketch;
    if (!sketch) return null;
    const tol = Math.max(0.6, this.manager.getWorldPerPixel() * 9);
    let best = null;
    let bestDist = tol;
    for (const ent of sketch.entities) {
      if (filterFn && !filterFn(ent)) continue;
      const d = distanceToEntity(ent, pt2D);
      if (d < bestDist) {
        bestDist = d;
        best = ent;
      }
    }
    return best;
  }

  cancelActiveDrawing() {
    this.draftPoints = [];
    this.freehandDrawing = false;
    this.freehandRawPoints = [];
    this.tangentVector = null;
    this.pendingPickEntityId = null;
    this.dragState = null;
    this.liveReadout = null;
    this.lastSnap = null;
    this.manager.renderer.renderPreview(null);
    this.manager.ui?.updateNumericHud(null);
  }

  // === POINTER HANDLERS ===

  onPointerDown = (event) => {
    const m = this.manager;

    // 1. Face picking during Plane Selection Mode!
    if (m.planeSelectionMode && event.button === 0) {
      this.screenToNDC(event);
      this.editor.viewport.scene.updateMatrixWorld(true);
      this.raycaster.setFromCamera(this.ndc, this.editor.viewport.camera);
      const meshes = this.editor.state.objects.filter(o => o.isMesh && o.visible);
      const hits = this.raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        event.stopImmediatePropagation();
        event.preventDefault();
        const hit = hits[0];
        m.createSketchOnMeshFace(hit.object, hit.faceIndex, hit.point);
      }
      return;
    }

    if (!m.sketchMode || !m.activeSketch) return;

    // Track right-button press so right-drag orbiting NEVER cancels an unfinished drawing!
    if (event.button === 2) {
      this.rightPointerDown = { x: event.clientX, y: event.clientY };
      this.rightDragMoved = false;
      this.cameraNavigating = true;
      return;
    }

    // Middle mouse button -> OrbitControls Pan (do not consume!)
    if (event.button === 1) {
      this.cameraNavigating = true;
      return;
    }

    if (event.button !== 0) return;

    // Alt + Left-drag -> convenient camera orbit even while a drawing tool is active!
    if (event.altKey) {
      this.emptyOrbitDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
        preserveSelection: true
      };
      this.cameraNavigating = true;
      return;
    }

    this.editor.viewport.renderer.domElement.focus?.();

    const tool = m.activeTool;
    const raw = this.projectPointerToSketch(event);
    if (!raw) {
      // Allow empty-background left-drag orbiting in Select tool even when pointer misses the sketch plane (e.g., tilted sky area)
      if (tool === 'select') {
        this.emptyOrbitDrag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastX: event.clientX,
          lastY: event.clientY,
          moved: false,
          multi: !!(event.ctrlKey || event.metaKey || event.shiftKey),
          preserveSelection: false
        };
      }
      return;
    }

    // === SELECT & DIRECT HANDLE DRAGGING ===
    if (tool === 'select') {
      const handleHit = this.hitTestHandle(raw);
      if (handleHit) {
        this.dragState = {
          kind: 'handle',
          entityId: handleHit.entityId,
          handleId: handleHit.handleId,
          startPt: raw,
          lastPt: raw,
          beforeSnapshot: this.editor.history.takeSnapshot(),
          moved: false
        };
        return;
      }

      const entHit = this.hitTestEntity(raw);
      const multi = !!(event.ctrlKey || event.metaKey || event.shiftKey);
      if (entHit) {
        if (multi) {
          if (m.selectedEntityIds.has(entHit.id)) m.selectedEntityIds.delete(entHit.id);
          else m.selectedEntityIds.add(entHit.id);
        } else if (!m.selectedEntityIds.has(entHit.id)) {
          m.selectedEntityIds.clear();
          m.selectedEntityIds.add(entHit.id);
        }
        this.dragState = {
          kind: 'entity',
          entityId: entHit.id,
          startPt: raw,
          lastPt: raw,
          beforeSnapshot: this.editor.history.takeSnapshot(),
          moved: false
        };
        m.refreshVisuals();
        m.ui.syncUI();
        return;
      }

      // Check closed profile selection!
      const profileHit = m.profileDetector.pickProfileAt(m.detectedProfiles, raw);
      if (profileHit) {
        if (!multi) {
          m.selectedEntityIds.clear();
          m.selectedProfileIds.clear();
          m.selectedProfileIds.add(profileHit.id);
        } else if (m.selectedProfileIds.has(profileHit.id)) {
          m.selectedProfileIds.delete(profileHit.id);
        } else {
          m.selectedProfileIds.add(profileHit.id);
        }
        m.setStatus(`Selected profile (${profileHit.area.toFixed(1)} mm²${profileHit.hasHoles ? ', with hole(s)' : ''}). Click Extrude, Revolve, Sweep, or Loft.`);
        m.refreshVisuals();
        m.ui.syncUI();
        return;
      }

      // Empty canvas click/drag in Select tool:
      // - Dragging > 4 px smoothly orbits the camera without creating geometry.
      // - Stationary click (< 4 px) clears selection.
      this.emptyOrbitDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
        multi,
        preserveSelection: false
      };
      return;
    }

    // === FREEHAND DRAWING (press & drag) ===
    if (tool === 'freehand') {
      const snap = this.snapPoint(raw, event);
      this.freehandDrawing = true;
      this.freehandRawPoints = [snap.point];
      return;
    }

    // === DIRECT CLICK MODIFY TOOLS ===
    if (tool === 'trim' || tool === 'extend' || tool === 'split') {
      const hit = this.hitTestEntity(raw);
      if (hit) {
        m.applyModifyAction(tool, { entityId: hit.id, point: raw });
      } else {
        m.setStatus(`Click directly on a curve to ${tool} it.`);
      }
      return;
    }

    if (tool === 'fillet' || tool === 'chamfer') {
      const hit = this.hitTestEntity(raw, e => e.type === 'line');
      if (!hit) {
        m.setStatus(`Click two meeting lines to apply ${tool}.`);
        return;
      }
      if (!this.pendingPickEntityId) {
        this.pendingPickEntityId = hit.id;
        m.selectedEntityIds = new Set([hit.id]);
        m.refreshVisuals();
        m.setStatus(`First line selected. Click the second line to ${tool}.`);
      } else if (this.pendingPickEntityId !== hit.id) {
        m.selectedEntityIds = new Set([this.pendingPickEntityId, hit.id]);
        m.applyModifyAction(tool);
        this.pendingPickEntityId = null;
        m.selectedEntityIds.clear();
        m.refreshVisuals();
      }
      return;
    }

    if (tool === 'mirror') {
      const axis = this.hitTestEntity(raw, e => e.type === 'line');
      if (axis && m.selectedEntityIds.size > 0) {
        m.applyModifyAction('mirror', { axisLine: axis });
        m.setTool('select');
      } else {
        m.setStatus('Select entities first (using Select), then activate Mirror and click an axis line.');
      }
      return;
    }

    if (tool === 'move') {
      const snap = this.snapPoint(raw, event);
      if (!this.draftPoints.length) {
        this.draftPoints = [snap.point];
        m.setStatus('Click destination point to move selected entities.');
      } else {
        const dx = snap.point.x - this.draftPoints[0].x;
        const dy = snap.point.y - this.draftPoints[0].y;
        m.applyModifyAction('move', { dx, dy });
        this.draftPoints = [];
      }
      return;
    }

    if (tool === 'rotate' || tool === 'scale' || tool === 'circ_pattern') {
      const snap = this.snapPoint(raw, event);
      if (tool === 'circ_pattern') {
        m.applyModifyAction('circ_pattern', { cx: snap.point.x, cy: snap.point.y });
      } else {
        m.applyModifyAction(tool, { center: snap.point });
      }
      return;
    }

    if (tool.startsWith('c_')) {
      const hit = this.hitTestEntity(raw);
      if (hit) {
        m.selectedEntityIds.add(hit.id);
        m.refreshVisuals();
        m.tryApplyConstraintToSelection(tool.slice(2));
      }
      return;
    }

    if (tool.startsWith('dim_')) {
      const hit = this.hitTestEntity(raw);
      if (hit) {
        m.selectedEntityIds.add(hit.id);
        m.refreshVisuals();
        m.ui.syncUI();
        m.ui.focusDimensionInput();
      }
      return;
    }

    // === CREATION TOOLS ===
    const snap = this.snapPoint(raw, event);
    this.lastSnap = snap;
    this.handleCreationClick(tool, snap.point, event);
  };

  handleCreationClick(tool, pt, event = null) {
    const m = this.manager;
    const sketch = m.activeSketch;
    if (!sketch) return;

    // Single-click tools: Point, Text
    if (tool === 'point' || tool === 'text') {
      this.commitEntitiesFromPoints(tool, [pt]);
      return;
    }

    // Tangent arc: detect tangent from clicked line endpoint on first click!
    if (tool === 'arc_tangent' && this.draftPoints.length === 0) {
      let bestTangent = { x: 1, y: 0 };
      let bestD = Infinity;
      for (const e of sketch.entities) {
        if (e.type !== 'line') continue;
        const p1 = { x: e.x1, y: e.y1 }, p2 = { x: e.x2, y: e.y2 };
        const d1 = dist2D(pt, p1), d2 = dist2D(pt, p2);
        if (d1 < bestD) { bestD = d1; bestTangent = { x: p1.x - p2.x, y: p1.y - p2.y }; }
        if (d2 < bestD) { bestD = d2; bestTangent = { x: p2.x - p1.x, y: p2.y - p1.y }; }
      }
      this.tangentVector = bestTangent;
      this.draftPoints = [pt];
      this.updatePreview(pt);
      return;
    }

    // Continuous line / polyline chaining
    if (tool === 'line' || tool === 'polyline' || tool === 'construction_line') {
      if (this.draftPoints.length === 0) {
        this.draftPoints = [pt];
        m.setStatus('Click next point, or type exact length & press Enter. Esc stops.');
        m.ui.updateNumericHud(this.buildNumericSpec(tool, pt));
      } else {
        const prev = this.draftPoints[this.draftPoints.length - 1];
        if (dist2D(prev, pt) < 1e-4) return;
        const first = this.draftPoints[0];
        const closing = this.draftPoints.length >= 2 && dist2D(first, pt) < (sketch.settings?.coincidenceTolerance ?? 0.15) * 1.5;
        const endPt = closing ? first : pt;
        this.commitEntitiesFromPoints(tool, [prev, endPt]);
        if (closing) {
          this.draftPoints = [];
          this.manager.renderer.renderPreview(null);
          m.ui.updateNumericHud(null);
        } else {
          this.draftPoints.push(endPt);
          this.updatePreview(endPt);
        }
      }
      return;
    }

    // Multi-point splines (Fit-Point & Control-Point)
    if (tool === 'spline_fit' || tool === 'spline_control') {
      if (this.draftPoints.length >= 3 && dist2D(this.draftPoints[0], pt) < Math.max(0.8, m.getWorldPerPixel() * 12)) {
        // Close spline loop!
        this.commitEntitiesFromPoints(tool, this.draftPoints, { closed: true });
        this.draftPoints = [];
        this.manager.renderer.renderPreview(null);
        return;
      }
      this.draftPoints.push(pt);
      m.setStatus(`Spline (${this.draftPoints.length} pts) · Click start point to close, or press Enter/Double-click to finish.`);
      this.updatePreview(pt);
      return;
    }

    // Fixed click-count tools
    const requiredClicks = {
      midpoint_line: 2,
      rect_2pt: 2,
      rect_center: 2,
      circle_center: 2,
      circle_2pt: 2,
      polygon_inscribed: 2,
      polygon_circumscribed: 2,
      arc_tangent: 2,
      rect_3pt: 3,
      circle_3pt: 3,
      ellipse: 3,
      arc_3pt: 3,
      arc_center: 3,
      conic: 3,
      slot_straight: 3,
      bezier: 4,
      slot_arc: 4
    }[tool] ?? 2;

    this.draftPoints.push(pt);
    if (this.draftPoints.length >= requiredClicks) {
      this.commitEntitiesFromPoints(tool, this.draftPoints);
      this.draftPoints = [];
      this.manager.renderer.renderPreview(null);
      m.ui.updateNumericHud(null);
    } else {
      this.updatePreview(pt);
      m.ui.updateNumericHud(this.buildNumericSpec(tool, pt));
    }
  }

  commitEntitiesFromPoints(tool, points, extraOptions = {}) {
    const m = this.manager;
    m.mutateSketch(sketch => {
      const created = buildToolGeometry(tool, points, {
        ...m.toolOptions,
        construction: m.constructionMode || tool === 'construction_line',
        tangentVector: this.tangentVector,
        allocateId: () => sketch.allocateEntityId(),
        ...extraOptions
      });
      for (const ent of created) {
        sketch.entities.push(ent);
      }
      if (created.length) {
        m.selectedEntityIds = new Set(created.map(e => e.id));
      }
    });
  }

  onPointerMove = (event) => {
    const m = this.manager;
    if (!m.sketchMode || !m.activeSketch) return;

    // Track right-drag orbit motion so contextmenu knows it was an orbit, not a click
    if (this.rightPointerDown) {
      if (Math.hypot(event.clientX - this.rightPointerDown.x, event.clientY - this.rightPointerDown.y) > 4) {
        this.rightDragMoved = true;
      }
      return;
    }

    // Left-drag orbit on empty canvas (in Select mode) or Alt+Left-drag in any tool
    if (this.emptyOrbitDrag && event.pointerId === this.emptyOrbitDrag.pointerId) {
      const dx = event.clientX - this.emptyOrbitDrag.lastX;
      const dy = event.clientY - this.emptyOrbitDrag.lastY;
      if (!this.emptyOrbitDrag.moved && Math.hypot(event.clientX - this.emptyOrbitDrag.startX, event.clientY - this.emptyOrbitDrag.startY) > 4) {
        this.emptyOrbitDrag.moved = true;
        this.cameraNavigating = true;
      }
      if (this.emptyOrbitDrag.moved) {
        const controls = this.editor.viewport?.controls;
        const dom = this.editor.viewport?.renderer?.domElement;
        const h = Math.max(1, dom?.clientHeight || 600);
        if (controls?.rotateLeft && controls?.rotateUp) {
          controls.rotateLeft((2 * Math.PI * dx) / h);
          controls.rotateUp((2 * Math.PI * dy) / h);
          controls.update();
          this.editor.viewport.viewCube?.syncFromCamera?.();
        }
      }
      this.emptyOrbitDrag.lastX = event.clientX;
      this.emptyOrbitDrag.lastY = event.clientY;
      return;
    }

    // Do not hijack or flicker previews while right/middle mouse OrbitControls is actively navigating!
    if (this.cameraNavigating || (event.buttons & 6) !== 0) {
      return;
    }

    const raw = this.projectPointerToSketch(event);
    if (!raw) return;
    this.lastCursor2D = raw;

    // 1. Active Handle or Entity Dragging in Select Mode
    if (this.dragState) {
      const snap = this.snapPoint(raw, event);
      this.lastSnap = snap;
      const pt = snap.point;
      const sketch = m.activeSketch;

      if (this.dragState.kind === 'handle') {
        const ent = sketch.getEntity(this.dragState.entityId);
        if (ent && moveEntityHandle(ent, this.dragState.handleId, pt)) {
          this.dragState.moved = true;
          m.constraints.solve(sketch);
          m.snapManager.invalidateCache();
          m.recomputeProfiles(sketch);
          m.refreshVisuals();
        }
      } else if (this.dragState.kind === 'entity') {
        const dx = pt.x - this.dragState.lastPt.x;
        const dy = pt.y - this.dragState.lastPt.y;
        if (Math.hypot(dx, dy) > 1e-4) {
          this.dragState.moved = true;
          for (const id of m.selectedEntityIds) {
            const ent = sketch.getEntity(id);
            if (ent && !ent.fixed) translateEntity(ent, dx, dy);
          }
          this.dragState.lastPt = pt;
          m.constraints.solve(sketch);
          m.snapManager.invalidateCache();
          m.recomputeProfiles(sketch);
          m.refreshVisuals();
        }
      }
      return;
    }

    // 2. Active Freehand Stroke
    if (this.freehandDrawing) {
      const prev = this.freehandRawPoints[this.freehandRawPoints.length - 1];
      const minStep = Math.max(0.3, m.getWorldPerPixel() * 3.5);
      if (!prev || dist2D(prev, raw) >= minStep) {
        this.freehandRawPoints.push(raw);
        this.updatePreview(raw);
      }
      return;
    }

    // 3. Hover highlighting in Select / Modify tools
    if (m.activeTool === 'select' || ['trim', 'extend', 'split', 'fillet', 'chamfer', 'mirror'].includes(m.activeTool)) {
      const ent = this.hitTestEntity(raw);
      const nextEntId = ent ? ent.id : null;
      const prof = !ent ? m.profileDetector.pickProfileAt(m.detectedProfiles, raw) : null;
      const nextProfId = prof ? prof.id : null;
      if (nextEntId !== m.hoveredEntityId || nextProfId !== m.hoveredProfileId) {
        m.hoveredEntityId = nextEntId;
        m.hoveredProfileId = nextProfId;
        m.refreshVisuals();
      }
      return;
    }

    // 4. Live Snapping + Rubber-Band Drawing Preview
    const snap = this.snapPoint(raw, event);
    this.lastSnap = snap;
    this.updatePreview(snap.point);
  };

  onPointerUp = (event) => {
    const m = this.manager;
    if (!m.sketchMode) return;

    if (event.button === 2) {
      this.rightPointerDown = null;
      this.cameraNavigating = false;
      return;
    }
    if (event.button === 1) {
      this.cameraNavigating = false;
      return;
    }

    if (this.emptyOrbitDrag && event.pointerId === this.emptyOrbitDrag.pointerId) {
      const { moved, multi, preserveSelection } = this.emptyOrbitDrag;
      this.emptyOrbitDrag = null;
      this.cameraNavigating = false;
      if (!moved && !multi && !preserveSelection) {
        m.selectedEntityIds.clear();
        m.selectedProfileIds.clear();
        m.refreshVisuals();
        m.ui.syncUI();
      }
      return;
    }

    if (this.dragState) {
      const { moved, beforeSnapshot } = this.dragState;
      this.dragState = null;
      if (moved && beforeSnapshot) {
        this.editor.history.recordAction(beforeSnapshot);
        m.ui.syncUI();
      }
      return;
    }

    if (this.freehandDrawing) {
      this.freehandDrawing = false;
      const pts = this.freehandRawPoints;
      this.freehandRawPoints = [];
      if (pts.length >= 2) {
        this.commitEntitiesFromPoints('freehand', pts, {
          smooth: m.toolOptions.smoothFreehand,
          simplifyEpsilon: m.toolOptions.simplifyEpsilon,
          closeTolerance: Math.max(2.5, m.getWorldPerPixel() * 18)
        });
      }
      this.manager.renderer.renderPreview(null);
      this.liveReadout = null;
      return;
    }
  };

  onDoubleClick = (event) => {
    const m = this.manager;
    if (!m.sketchMode) return;
    if ((m.activeTool === 'spline_fit' || m.activeTool === 'spline_control') && this.draftPoints.length >= 2) {
      event.preventDefault();
      this.commitEntitiesFromPoints(m.activeTool, this.draftPoints, { closed: false });
      this.draftPoints = [];
      m.renderer.renderPreview(null);
    } else if ((m.activeTool === 'line' || m.activeTool === 'polyline' || m.activeTool === 'construction_line') && this.draftPoints.length > 0) {
      this.draftPoints = [];
      m.renderer.renderPreview(null);
      m.ui.updateNumericHud(null);
    }
  };

  onContextMenu = (event) => {
    if (!this.manager.sketchMode) return;
    event.preventDefault();
    // Right-drag orbiting must NEVER cancel an unfinished drawing!
    if (this.rightDragMoved) {
      this.rightDragMoved = false;
      return;
    }
    // Plain stationary right-click finishes an open spline or ends a continuous line chain.
    if (this.draftPoints.length > 0) {
      if ((this.manager.activeTool === 'spline_fit' || this.manager.activeTool === 'spline_control') && this.draftPoints.length >= 2) {
        this.commitEntitiesFromPoints(this.manager.activeTool, this.draftPoints, { closed: false });
      }
      this.cancelActiveDrawing();
    }
  };

  onKeyDown = (event) => {
    const m = this.manager;
    if (!m.sketchMode && !m.planeSelectionMode && !m.modelingSession) return;

    const inInput =
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      event.target?.tagName === 'SELECT';

    if (event.key === 'Escape') {
      event.preventDefault();
      if (m.modelingSession) {
        m.cancelModelingSession();
      } else if (m.planeSelectionMode) {
        m.cancelPlaneSelection();
      } else if (this.draftPoints.length > 0 || this.pendingPickEntityId) {
        this.cancelActiveDrawing();
      } else if (m.activeTool !== 'select') {
        m.setTool('select');
      }
      return;
    }

    if (inInput) return;

    if (event.key === 'Enter' && m.sketchMode) {
      if ((m.activeTool === 'spline_fit' || m.activeTool === 'spline_control') && this.draftPoints.length >= 2) {
        event.preventDefault();
        this.commitEntitiesFromPoints(m.activeTool, this.draftPoints, { closed: false });
        this.cancelActiveDrawing();
        return;
      }
      if (this.draftPoints.length > 0) {
        event.preventDefault();
        this.cancelActiveDrawing();
        return;
      }
    }

    if ((event.key === 'Delete' || event.key === 'Backspace') && m.sketchMode && m.selectedEntityIds.size > 0) {
      event.preventDefault();
      m.applyModifyAction('delete');
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && m.sketchMode) {
        event.preventDefault();
        if (event.shiftKey) this.editor.history.redo();
        else this.editor.history.undo();
      }
      return;
    }

    if (!m.sketchMode) return;

    // Single-key Sketch Tool shortcuts (Fusion-inspired!)
    const shortcutMap = {
      KeyV: 'select',
      KeyL: 'line',
      KeyP: 'polyline',
      KeyR: 'rect_2pt',
      KeyC: 'circle_center',
      KeyA: 'arc_3pt',
      KeyT: 'trim',
      KeyO: 'offset',
      KeyD: 'dim_distance'
    };
    if (event.code === 'KeyX') {
      event.preventDefault();
      m.toggleConstructionMode();
      return;
    }
    if (shortcutMap[event.code]) {
      event.preventDefault();
      m.setTool(shortcutMap[event.code]);
    }
  };

  /**
   * Build live rubber-band geometry & cursor dimension readout.
   */
  updatePreview(cursorPt) {
    const m = this.manager;
    const sketch = m.activeSketch;
    if (!sketch) return;

    const tool = m.activeTool;
    let previewEntities = [];
    this.liveReadout = null;

    if (this.freehandDrawing && this.freehandRawPoints.length >= 2) {
      previewEntities = buildToolGeometry('freehand', this.freehandRawPoints, {
        smooth: false,
        simplifyEpsilon: 0.1
      });
    } else if (this.draftPoints.length > 0) {
      const pts = [...this.draftPoints, cursorPt];
      previewEntities = buildToolGeometry(tool, pts, {
        ...m.toolOptions,
        construction: m.constructionMode || tool === 'construction_line',
        tangentVector: this.tangentVector
      });

      const a = this.draftPoints[this.draftPoints.length - 1];
      const b = cursorPt;
      if (tool === 'line' || tool === 'polyline' || tool === 'construction_line' || tool === 'midpoint_line') {
        const len = dist2D(a, b) * (tool === 'midpoint_line' ? 2 : 1);
        const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        this.liveReadout = { point: b, text: `${len.toFixed(1)} mm · ${deg.toFixed(0)}°` };
      } else if (tool === 'rect_2pt' || tool === 'rect_center') {
        const mult = tool === 'rect_center' ? 2 : 1;
        const w = Math.abs(b.x - this.draftPoints[0].x) * mult;
        const h = Math.abs(b.y - this.draftPoints[0].y) * mult;
        this.liveReadout = { point: b, text: `${w.toFixed(1)} × ${h.toFixed(1)} mm` };
      } else if (tool === 'circle_center' || tool === 'polygon_inscribed' || tool === 'polygon_circumscribed') {
        const r = dist2D(this.draftPoints[0], b);
        this.liveReadout = { point: b, text: `R ${r.toFixed(1)} mm (Ø ${(r * 2).toFixed(1)})` };
      } else if (tool === 'circle_2pt') {
        const d = dist2D(this.draftPoints[0], b);
        this.liveReadout = { point: b, text: `Ø ${d.toFixed(1)} mm` };
      } else if (tool === 'ellipse' && this.draftPoints.length >= 2) {
        const rx = dist2D(this.draftPoints[0], this.draftPoints[1]);
        const ry = dist2D(this.draftPoints[0], b);
        this.liveReadout = { point: b, text: `Rx ${rx.toFixed(1)} × Ry ${ry.toFixed(1)} mm` };
      }
      m.ui.updateNumericHud(this.buildNumericSpec(tool, cursorPt));
    }

    m.renderer.renderPreview(sketch, previewEntities, this.lastSnap, m.getWorldPerPixel());
    m.renderer.updateOverlay({
      sketch,
      sketchMode: m.sketchMode,
      liveReadout: this.liveReadout,
      snapResult: this.lastSnap
    });
  }

  buildNumericSpec(tool, cursorPt) {
    if (!this.draftPoints.length) return null;
    const p0 = this.draftPoints[this.draftPoints.length - 1];
    if (tool === 'rect_2pt' || tool === 'rect_center') {
      const mult = tool === 'rect_center' ? 2 : 1;
      return {
        tool,
        fields: [
          { id: 'width', label: 'Width (mm)', value: Math.abs((cursorPt?.x ?? p0.x) - this.draftPoints[0].x) * mult || 50 },
          { id: 'height', label: 'Height (mm)', value: Math.abs((cursorPt?.y ?? p0.y) - this.draftPoints[0].y) * mult || 30 }
        ]
      };
    }
    if (tool === 'line' || tool === 'polyline' || tool === 'construction_line' || tool === 'midpoint_line') {
      const len = dist2D(p0, cursorPt ?? p0) || 20;
      const deg = cursorPt ? (Math.atan2(cursorPt.y - p0.y, cursorPt.x - p0.x) * 180) / Math.PI : 0;
      return {
        tool,
        fields: [
          { id: 'length', label: 'Length (mm)', value: len },
          { id: 'angle', label: 'Angle (°)', value: deg }
        ]
      };
    }
    if (tool === 'circle_center' || tool === 'polygon_inscribed' || tool === 'polygon_circumscribed') {
      const r = dist2D(this.draftPoints[0], cursorPt ?? this.draftPoints[0]) || 10;
      return {
        tool,
        fields: [
          { id: 'radius', label: 'Radius (mm)', value: r },
          { id: 'diameter', label: 'Diameter (mm)', value: r * 2 }
        ]
      };
    }
    return null;
  }

  /**
   * Commit exact numeric dimensions directly while drawing (e.g., exact 50 × 30 mm rectangle!).
   */
  commitNumericValues(values) {
    const m = this.manager;
    const tool = m.activeTool;
    const anchor = this.draftPoints[0] ?? { x: 0, y: 0 };

    if (tool === 'rect_2pt' || tool === 'rect_center') {
      const w = Math.abs(Number(values.width));
      const h = Math.abs(Number(values.height));
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return false;
      const sx = (this.lastCursor2D && this.lastCursor2D.x < anchor.x) ? -1 : 1;
      const sy = (this.lastCursor2D && this.lastCursor2D.y < anchor.y) ? -1 : 1;
      const pts = tool === 'rect_center'
        ? [anchor, { x: anchor.x + w * 0.5, y: anchor.y + h * 0.5 }]
        : [anchor, { x: anchor.x + w * sx, y: anchor.y + h * sy }];
      this.commitEntitiesFromPoints(tool, pts);
      this.cancelActiveDrawing();
      return true;
    }

    if (tool === 'line' || tool === 'polyline' || tool === 'construction_line' || tool === 'midpoint_line') {
      const len = Number(values.length);
      const deg = Number(values.angle) || 0;
      if (!Number.isFinite(len) || len <= 0) return false;
      const rad = (deg * Math.PI) / 180;
      const start = this.draftPoints[this.draftPoints.length - 1] ?? anchor;
      const step = tool === 'midpoint_line' ? len * 0.5 : len;
      const end = { x: start.x + Math.cos(rad) * step, y: start.y + Math.sin(rad) * step };
      this.commitEntitiesFromPoints(tool, [start, end]);
      if (tool === 'line' || tool === 'polyline' || tool === 'construction_line') {
        this.draftPoints.push(end);
        this.updatePreview(end);
      } else {
        this.cancelActiveDrawing();
      }
      return true;
    }

    if (tool === 'circle_center' || tool === 'polygon_inscribed' || tool === 'polygon_circumscribed') {
      let r = Number(values.radius);
      if ((!Number.isFinite(r) || r <= 0) && Number.isFinite(Number(values.diameter))) {
        r = Number(values.diameter) * 0.5;
      }
      if (!Number.isFinite(r) || r <= 0) return false;
      this.commitEntitiesFromPoints(tool, [anchor, { x: anchor.x + r, y: anchor.y }]);
      this.cancelActiveDrawing();
      return true;
    }

    return false;
  }

  dispose() {
    this.cancelActiveDrawing();
  }
}
