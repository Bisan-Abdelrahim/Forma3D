import * as THREE from 'three';
import { viewHeightAt } from './AdaptiveWorkspace.js';
import { ALIGN_AXES, ALIGN_MODES, collectModelMeshes } from './AlignmentService.js';

// Matches Forma3D's XYZ axis palette (ViewCube.js & style.css) with crisp viewport readability.
export const AXIS_COLORS = Object.freeze({
  x: Object.freeze({ base: 0xd86e6a, hover: 0xff827c, css: '#d86e6a' }),
  y: Object.freeze({ base: 0x5cb08c, hover: 0x72e2b2, css: '#5cb08c' }),
  z: Object.freeze({ base: 0x6aa0db, hover: 0x86c3ff, css: '#6aa0db' })
});

const HANDLE_RADIUS_PX = 8.5;
const HANDLE_HIT_MULTIPLIER = 2.0;
const RAIL_PAD_MULTIPLIER = 2.6;
const MIN_RAIL_SPAN_MULTIPLIER = 4.6;
const HOVER_SCALE = 1.32;
const MOVE_EPSILON = 1e-6;

function isLightTheme() {
  return globalThis.document?.documentElement?.dataset?.theme === 'light';
}

function disableRaycast(object) {
  object.raycast = () => {};
  return object;
}

function buildBoxEdgesGeometry() {
  // Unit cube [0..1]^3 edges as 12 line segments (24 vertices).
  const p = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]
  ];
  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7]
  ];
  const positions = [];
  for (const [a, b] of edges) {
    positions.push(...p[a], ...p[b]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function buildPlaneBorderGeometry() {
  const positions = [
    -0.5, -0.5, 0,  0.5, -0.5, 0,
     0.5, -0.5, 0,  0.5,  0.5, 0,
     0.5,  0.5, 0, -0.5,  0.5, 0,
    -0.5,  0.5, 0, -0.5, -0.5, 0
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export function formatHandleTooltip({ axis, mode, reference = 'selection', activeName = '' }) {
  const axisUpper = axis.toUpperCase();
  const modeLabel = mode === 'min' ? 'Minimum' : mode === 'max' ? 'Maximum' : 'Center';
  const refLabel = reference === 'active'
    ? (activeName ? `Active: ${activeName}` : 'Active Object')
    : 'Selection Bounds';
  return `Align ${modeLabel} ${axisUpper} · ${refLabel}`;
}

export class AlignmentOverlay {
  constructor(editor) {
    this.editor = editor;
    this.disposed = false;
    this.handlesVisible = false;
    this.previewActive = false;
    this.hoveredKey = null;
    this.snapshot = null;
    this.referenceMode = 'selection';
    this._railSideX = 1;
    this._railSideZ = 1;
    this._lastHandleScale = 0.2;

    this.root = new THREE.Group();
    this.root.name = '__forma3d_alignment_overlay__';
    this.root.userData = { isAlignmentHelper: true, isHelper: true };
    this.root.visible = false;

    this.handlesGroup = new THREE.Group();
    this.handlesGroup.name = '__forma3d_alignment_handles__';
    this.handlesGroup.userData = { isAlignmentHelper: true, isHelper: true };
    this.handlesGroup.visible = false;
    this.root.add(this.handlesGroup);

    this.activeRefGroup = new THREE.Group();
    this.activeRefGroup.name = '__forma3d_alignment_active_ref__';
    this.activeRefGroup.userData = { isAlignmentHelper: true, isHelper: true };
    this.activeRefGroup.visible = false;
    this.root.add(this.activeRefGroup);

    this.previewGroup = new THREE.Group();
    this.previewGroup.name = '__forma3d_alignment_preview__';
    this.previewGroup.userData = { isAlignmentHelper: true, isHelper: true };
    this.previewGroup.visible = false;
    this.root.add(this.previewGroup);

    this.ghostGroup = new THREE.Group();
    this.ghostGroup.userData = { isAlignmentHelper: true, isGhostPreview: true, isHelper: true };
    this.previewGroup.add(this.ghostGroup);

    this.connectorGroup = new THREE.Group();
    this.connectorGroup.userData = { isAlignmentHelper: true, isHelper: true };
    this.previewGroup.add(this.connectorGroup);

    // Shared disposable resources owned exclusively by this overlay.
    this.sharedGeometries = [];
    this.sharedMaterials = [];
    this.handles = new Map();
    this.hitMeshes = [];
    this.railLines = {};
    this._ghostEntries = [];
    this._connectorEntries = [];
    this._tooltip = null;

    this._initGeometry();
    this.refreshTheme();
  }

  _trackGeo(geometry) {
    this.sharedGeometries.push(geometry);
    return geometry;
  }

  _trackMat(material) {
    this.sharedMaterials.push(material);
    return material;
  }

  _initGeometry() {
    // 1. Combined selection bounding box wireframe.
    const boxEdgeGeo = this._trackGeo(buildBoxEdgesGeometry());
    this.boundsMaterial = this._trackMat(new THREE.LineBasicMaterial({
      color: 0x98b6cb,
      transparent: true,
      opacity: 0.72,
      depthTest: true,
      depthWrite: false
    }));
    this.boundsWire = disableRaycast(new THREE.LineSegments(boxEdgeGeo, this.boundsMaterial));
    this.boundsWire.renderOrder = 18;
    this.boundsWire.userData = { isAlignmentHelper: true, isHelper: true };
    this.handlesGroup.add(this.boundsWire);

    // 2. Active Object reference indicator (subtle golden/amber bounding outline, never alters material color).
    this.activeRefMaterial = this._trackMat(new THREE.LineBasicMaterial({
      color: 0xf6c343,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false
    }));
    this.activeRefWire = disableRaycast(new THREE.LineSegments(boxEdgeGeo, this.activeRefMaterial));
    this.activeRefWire.renderOrder = 26;
    this.activeRefWire.userData = { isAlignmentHelper: true, isHelper: true };
    this.activeRefGroup.add(this.activeRefWire);

    // 3. Axis rail lines connecting Min - Center - Max handles on each axis.
    for (const axis of ALIGN_AXES) {
      const geo = this._trackGeo(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
      const mat = this._trackMat(new THREE.LineBasicMaterial({
        color: AXIS_COLORS[axis].base,
        transparent: true,
        opacity: 0.75,
        depthTest: false,
        depthWrite: false
      }));
      const line = disableRaycast(new THREE.Line(geo, mat));
      line.renderOrder = 22;
      line.userData = { isAlignmentHelper: true, isHelper: true };
      this.handlesGroup.add(line);
      this.railLines[axis] = { line, geometry: geo, material: mat };
    }

    // 4. Nine interactive handles (shared geometries, per-handle lightweight material so hover highlights cleanly).
    const coreSphereGeo = this._trackGeo(new THREE.SphereGeometry(1, 20, 16));
    const rimRingGeo = this._trackGeo(new THREE.TorusGeometry(1.08, 0.14, 10, 24));
    const centerDotGeo = this._trackGeo(new THREE.SphereGeometry(0.36, 12, 10));
    const endBarGeo = this._trackGeo(new THREE.BoxGeometry(0.24, 1.35, 0.24));
    const haloRingGeo = this._trackGeo(new THREE.TorusGeometry(1.52, 0.16, 10, 24));
    const hitSphereGeo = this._trackGeo(new THREE.SphereGeometry(HANDLE_HIT_MULTIPLIER, 12, 10));
    const hitMat = this._trackMat(new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false
    }));

    this.rimOutlineMaterial = this._trackMat(new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false
    }));

    this.haloOutlineMaterial = this._trackMat(new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false
    }));

    for (const axis of ALIGN_AXES) {
      for (const mode of ALIGN_MODES) {
        const key = `${axis}:${mode}`;
        const group = new THREE.Group();
        group.name = `align-handle-${axis}-${mode}`;
        group.userData = { isAlignmentHelper: true, isHelper: true, alignAxis: axis, alignMode: mode, alignKey: key };

        // High-contrast silhouette ring behind the colored core sphere (billboarded toward camera).
        const rimRing = disableRaycast(new THREE.Mesh(rimRingGeo, this.rimOutlineMaterial));
        rimRing.renderOrder = 29;
        rimRing.userData = { isAlignmentHelper: true, isHelper: true };
        group.add(rimRing);

        const coreMat = this._trackMat(new THREE.MeshBasicMaterial({
          color: AXIS_COLORS[axis].base,
          depthTest: false,
          depthWrite: false
        }));
        const coreMesh = disableRaycast(new THREE.Mesh(coreSphereGeo, coreMat));
        coreMesh.renderOrder = 30;
        coreMesh.userData = { isAlignmentHelper: true, isHelper: true };
        group.add(coreMesh);

        // Clean inner cue differentiating Center (bright center pip) vs Min/Max (subtle end stop tick)
        // without ever obscuring the vivid XYZ axis color.
        const accentMat = this._trackMat(new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.92,
          depthTest: false,
          depthWrite: false
        }));
        let accentMesh;
        if (mode === 'center') {
          accentMesh = disableRaycast(new THREE.Mesh(centerDotGeo, accentMat));
        } else {
          accentMesh = disableRaycast(new THREE.Mesh(endBarGeo, accentMat));
          const offset = mode === 'min' ? -0.95 : 0.95;
          if (axis === 'x') {
            accentMesh.position.x = offset;
          } else if (axis === 'y') {
            accentMesh.rotation.z = Math.PI / 2;
            accentMesh.position.y = offset;
          } else {
            accentMesh.rotation.x = Math.PI / 2;
            accentMesh.position.z = offset;
          }
        }
        accentMesh.renderOrder = 31;
        accentMesh.userData = { isAlignmentHelper: true, isHelper: true };
        group.add(accentMesh);

        // Hover halo ring (billboarded toward camera in update()).
        const hoverHalo = disableRaycast(new THREE.Mesh(haloRingGeo, this.haloOutlineMaterial));
        hoverHalo.renderOrder = 32;
        hoverHalo.visible = false;
        hoverHalo.userData = { isAlignmentHelper: true, isHelper: true };
        group.add(hoverHalo);

        // Generous invisible hit sphere for comfortable raycasting.
        const hitMesh = new THREE.Mesh(hitSphereGeo, hitMat);
        hitMesh.renderOrder = 28;
        hitMesh.userData = {
          isAlignmentHelper: true,
          isHelper: true,
          isAlignmentHandle: true,
          alignAxis: axis,
          alignMode: mode,
          alignKey: key
        };
        group.add(hitMesh);

        this.handlesGroup.add(group);
        this.handles.set(key, {
          key,
          axis,
          mode,
          group,
          rimRing,
          coreMesh,
          coreMat,
          accentMesh,
          accentMat,
          hoverHalo,
          hitMesh,
          worldPos: new THREE.Vector3(),
          alignCoord: 0
        });
        this.hitMeshes.push(hitMesh);
      }
    }

    // 5. Target alignment plane shown during hover preview.
    const planeGeo = this._trackGeo(new THREE.PlaneGeometry(1, 1));
    const planeBorderGeo = this._trackGeo(buildPlaneBorderGeometry());
    this.guidePlaneFillMat = this._trackMat(new THREE.MeshBasicMaterial({
      color: AXIS_COLORS.x.base,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false
    }));
    this.guidePlaneBorderMat = this._trackMat(new THREE.LineBasicMaterial({
      color: AXIS_COLORS.x.hover,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false
    }));
    this.guidePlaneGroup = new THREE.Group();
    this.guidePlaneGroup.visible = false;
    this.guidePlaneGroup.userData = { isAlignmentHelper: true, isHelper: true };

    const guideFill = disableRaycast(new THREE.Mesh(planeGeo, this.guidePlaneFillMat));
    guideFill.renderOrder = 20;
    guideFill.userData = { isAlignmentHelper: true, isHelper: true };
    const guideBorder = disableRaycast(new THREE.LineSegments(planeBorderGeo, this.guidePlaneBorderMat));
    guideBorder.renderOrder = 24;
    guideBorder.userData = { isAlignmentHelper: true, isHelper: true };
    this.guidePlaneGroup.add(guideFill, guideBorder);
    this.previewGroup.add(this.guidePlaneGroup);
  }

  _ensureAttached() {
    const scene = this.editor.viewport?.scene;
    if (scene && this.root.parent !== scene) {
      scene.add(this.root);
    }
  }

  _ensureTooltip() {
    if (this._tooltip || typeof document === 'undefined') return this._tooltip;
    const viewportEl = this.editor.ui?.viewport;
    if (!viewportEl) return null;
    const tip = document.createElement('div');
    tip.className = 'align-viewport-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    viewportEl.appendChild(tip);
    this._tooltip = tip;
    return tip;
  }

  refreshTheme() {
    const light = isLightTheme();
    this.boundsMaterial.color.setHex(light ? 0x2c5672 : 0x98b6cb);
    this.boundsMaterial.opacity = light ? 0.8 : 0.72;
    this.activeRefMaterial.color.setHex(light ? 0xd97706 : 0xf6c343);
    this.rimOutlineMaterial.color.setHex(light ? 0x102a42 : 0xf4f7fa);
    this.rimOutlineMaterial.opacity = light ? 0.85 : 0.88;
    this.haloOutlineMaterial.color.setHex(light ? 0x102a42 : 0xffffff);
    for (const handle of this.handles.values()) {
      handle.accentMat.color.setHex(light ? 0xffffff : 0xffffff);
      handle.accentMat.opacity = 0.92;
    }
  }

  getHandleMeshes() {
    return this.handlesVisible ? this.hitMeshes : [];
  }

  getHandleByKey(key) {
    return this.handles.get(key) ?? null;
  }

  showHandles(snapshot, referenceMode = 'selection') {
    if (!snapshot) {
      this.hideHandles();
      return;
    }
    this._ensureAttached();
    this.snapshot = snapshot;
    this.referenceMode = referenceMode;
    this.handlesVisible = true;
    this.handlesGroup.visible = true;
    this._updateBoundsVisuals();
    this._syncRootVisibility();
    this.update();
  }

  hideHandles() {
    this.handlesVisible = false;
    this.handlesGroup.visible = false;
    this.activeRefGroup.visible = false;
    this.setHoveredHandle(null);
    this._syncRootVisibility();
  }

  setReferenceMode(referenceMode) {
    this.referenceMode = referenceMode;
    if (this.handlesVisible) {
      this._updateBoundsVisuals();
      this._updateTooltipText();
    }
  }

  _updateBoundsVisuals() {
    if (!this.snapshot) return;
    const { combinedBounds, activeItem } = this.snapshot;
    const size = combinedBounds.getSize(new THREE.Vector3());

    // Position and scale the unit [0..1]^3 wireframe to combinedBounds.
    this.boundsWire.position.copy(combinedBounds.min);
    this.boundsWire.scale.set(
      Math.max(size.x, 1e-4),
      Math.max(size.y, 1e-4),
      Math.max(size.z, 1e-4)
    );
    this.boundsWire.updateMatrixWorld(true);

    // Subtle visual distinction for the fixed Active Object when reference === 'active'.
    const showActiveRef = this.referenceMode === 'active' && !!activeItem;
    this.activeRefGroup.visible = showActiveRef;
    if (showActiveRef) {
      const refSize = activeItem.bounds.getSize(new THREE.Vector3());
      // Tiny outward inflate so the indicator never z-fights with selection edge lines.
      const pad = Math.max(0.015, Math.max(refSize.x, refSize.y, refSize.z) * 0.015);
      this.activeRefWire.position.set(
        activeItem.bounds.min.x - pad,
        activeItem.bounds.min.y - pad,
        activeItem.bounds.min.z - pad
      );
      this.activeRefWire.scale.set(
        Math.max(refSize.x + pad * 2, 1e-4),
        Math.max(refSize.y + pad * 2, 1e-4),
        Math.max(refSize.z + pad * 2, 1e-4)
      );
      this.activeRefWire.updateMatrixWorld(true);
    }
  }

  setHoveredHandle(key) {
    if (this.hoveredKey === key) return;
    if (this.hoveredKey) {
      const prev = this.handles.get(this.hoveredKey);
      if (prev) {
        prev.coreMat.color.setHex(AXIS_COLORS[prev.axis].base);
        prev.hoverHalo.visible = false;
      }
    }
    this.hoveredKey = key ?? null;
    if (this.hoveredKey) {
      const next = this.handles.get(this.hoveredKey);
      if (next) {
        next.coreMat.color.setHex(AXIS_COLORS[next.axis].hover);
        next.hoverHalo.visible = true;
      }
      this._updateTooltipText();
    } else if (this._tooltip) {
      this._tooltip.hidden = true;
    }
    this._applyHandleScales();
  }

  _updateTooltipText() {
    if (!this.hoveredKey) {
      if (this._tooltip) this._tooltip.hidden = true;
      return;
    }
    const handle = this.handles.get(this.hoveredKey);
    if (!handle) return;
    const tip = this._ensureTooltip();
    if (!tip) return;
    tip.textContent = formatHandleTooltip({
      axis: handle.axis,
      mode: handle.mode,
      reference: this.referenceMode,
      activeName: this.snapshot?.activeItem?.object?.name ?? ''
    });
    tip.dataset.axis = handle.axis;
    tip.hidden = false;
    this._positionTooltip(handle);
  }

  _positionTooltip(handle) {
    const tip = this._tooltip;
    const viewport = this.editor.viewport;
    const viewportEl = this.editor.ui?.viewport;
    if (!tip || tip.hidden || !handle || !viewport?.camera || !viewportEl) return;

    const width = viewportEl.clientWidth || 800;
    const height = viewportEl.clientHeight || 600;
    const projected = handle.worldPos.clone().project(viewport.camera);
    if (projected.z < -1 || projected.z > 1) {
      tip.hidden = true;
      return;
    }

    const px = (projected.x + 1) * 0.5 * width;
    const py = (1 - projected.y) * 0.5 * height;
    const tipWidth = tip.offsetWidth || 210;
    const halfW = Math.min(width * 0.48, tipWidth * 0.5 + 10);
    const clampedX = Math.max(halfW, Math.min(width - halfW, px));
    const clampedY = Math.max(36, Math.min(height - 14, py - 18));
    tip.style.left = `${clampedX.toFixed(1)}px`;
    tip.style.top = `${clampedY.toFixed(1)}px`;
  }

  /**
   * Show translucent non-destructive ghost preview meshes for any alignment, distribution,
   * custom spacing, or drop-to-ground plan. Original scene objects are NEVER mutated.
   */
  showPreview(plan) {
    this.clearPreview();
    if (!plan?.ok || !plan.moves?.length) return;

    this._ensureAttached();
    const e = this.editor;
    const light = isLightTheme();

    for (const move of plan.moves) {
      const { object, item, deltaWorld } = move;
      if (deltaWorld.lengthSq() <= MOVE_EPSILON * MOVE_EPSILON) continue;

      const meshes = collectModelMeshes(object, {
        workflow: e.workflow,
        modelObjects: e.state?.objects
      });

      for (const mesh of meshes) {
        mesh.updateWorldMatrix(true, false);
        const firstMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const baseColor = e.selection?.baseColor
          ? e.selection.baseColor(firstMat)
          : new THREE.Color(firstMat?.color?.isColor ? firstMat.color : 0x00ff88);

        const ghostMat = new THREE.MeshStandardMaterial({
          color: baseColor,
          roughness: 0.55,
          metalness: 0,
          transparent: true,
          opacity: light ? 0.44 : 0.38,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        });

        // Share original geometry (never clone/dispose it) so preview is instant & zero-copy.
        const ghostMesh = disableRaycast(new THREE.Mesh(mesh.geometry, ghostMat));
        ghostMesh.matrixAutoUpdate = false;
        ghostMesh.matrix.copy(mesh.matrixWorld);
        ghostMesh.matrix.elements[12] += deltaWorld.x;
        ghostMesh.matrix.elements[13] += deltaWorld.y;
        ghostMesh.matrix.elements[14] += deltaWorld.z;
        ghostMesh.matrixWorldNeedsUpdate = true;
        ghostMesh.renderOrder = 15;
        ghostMesh.frustumCulled = false;
        ghostMesh.userData = { isAlignmentHelper: true, isGhostPreview: true, isHelper: true };

        this.ghostGroup.add(ghostMesh);
        this._ghostEntries.push({ mesh: ghostMesh, material: ghostMat });
      }

      // Subtle motion connector line from original center to preview center.
      const start = item.center.clone();
      const end = start.clone().add(deltaWorld);
      const lineGeo = new THREE.BufferGeometry().setFromPoints([start, end]);
      const axisColor = AXIS_COLORS[plan.axis ?? 'y']?.hover ?? 0x72e2b2;
      const lineMat = new THREE.LineBasicMaterial({
        color: axisColor,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
        depthWrite: false
      });
      const line = disableRaycast(new THREE.Line(lineGeo, lineMat));
      line.renderOrder = 23;
      line.userData = { isAlignmentHelper: true, isGhostPreview: true, isHelper: true };
      this.connectorGroup.add(line);
      this._connectorEntries.push({ line, geometry: lineGeo, material: lineMat });
    }

    // Show target guide plane for align and drop-to-ground plans.
    if (
      (plan.type === 'align' || plan.type === 'drop-to-ground') &&
      Number.isFinite(plan.targetCoord) &&
      plan.snapshot?.combinedBounds
    ) {
      this._updateGuidePlane(plan.axis, plan.targetCoord, plan.snapshot.combinedBounds);
    } else {
      this.guidePlaneGroup.visible = false;
    }

    // If previewing in Active Object mode while interactive handles aren't open, still indicate active reference.
    if (!this.handlesVisible && plan.reference === 'active' && plan.snapshot?.activeItem) {
      this.snapshot = plan.snapshot;
      this.referenceMode = 'active';
      this._updateBoundsVisuals();
    }

    this.previewActive = true;
    this.previewGroup.visible = true;
    this._syncRootVisibility();
  }

  _updateGuidePlane(axis, coord, bounds) {
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const margin = Math.max(0.35, Math.max(size.x, size.y, size.z) * 0.14);

    const color = AXIS_COLORS[axis] ?? AXIS_COLORS.y;
    this.guidePlaneFillMat.color.setHex(color.base);
    this.guidePlaneBorderMat.color.setHex(color.hover);

    this.guidePlaneGroup.rotation.set(0, 0, 0);
    if (axis === 'x') {
      this.guidePlaneGroup.position.set(coord, center.y, center.z);
      this.guidePlaneGroup.rotation.y = Math.PI / 2;
      this.guidePlaneGroup.scale.set(
        Math.max(size.z + margin * 2, 0.8),
        Math.max(size.y + margin * 2, 0.8),
        1
      );
    } else if (axis === 'y') {
      this.guidePlaneGroup.position.set(center.x, coord, center.z);
      this.guidePlaneGroup.rotation.x = -Math.PI / 2;
      this.guidePlaneGroup.scale.set(
        Math.max(size.x + margin * 2, 0.8),
        Math.max(size.z + margin * 2, 0.8),
        1
      );
    } else {
      this.guidePlaneGroup.position.set(center.x, center.y, coord);
      this.guidePlaneGroup.scale.set(
        Math.max(size.x + margin * 2, 0.8),
        Math.max(size.y + margin * 2, 0.8),
        1
      );
    }

    this.guidePlaneGroup.visible = true;
    this.guidePlaneGroup.updateMatrixWorld(true);
  }

  clearPreview() {
    for (const entry of this._ghostEntries) {
      entry.mesh.removeFromParent();
      entry.material.dispose();
    }
    this._ghostEntries.length = 0;

    for (const entry of this._connectorEntries) {
      entry.line.removeFromParent();
      entry.geometry.dispose();
      entry.material.dispose();
    }
    this._connectorEntries.length = 0;

    this.guidePlaneGroup.visible = false;
    this.previewActive = false;
    this.previewGroup.visible = false;

    if (!this.handlesVisible) {
      this.activeRefGroup.visible = false;
    }
    this._syncRootVisibility();
  }

  _syncRootVisibility() {
    const visible = this.handlesVisible || this.previewActive;
    this.root.visible = visible;
    if (!visible && this.root.parent) {
      this.root.removeFromParent();
    }
  }

  _applyHandleScales() {
    const baseScale = this._lastHandleScale;
    const camera = this.editor.viewport?.camera;
    for (const handle of this.handles.values()) {
      const hovered = handle.key === this.hoveredKey;
      const s = hovered ? baseScale * HOVER_SCALE : baseScale;
      handle.group.scale.setScalar(s);
      if (camera) {
        handle.rimRing.quaternion.copy(camera.quaternion);
        if (handle.hoverHalo.visible) {
          handle.hoverHalo.quaternion.copy(camera.quaternion);
        }
      }
    }
  }

  /**
   * Update handle placement and screen-space sizing for the current camera (perspective or orthographic).
   * Uses the cached selection snapshot — never recomputes mesh vertex bounds on animation frames.
   */
  update() {
    if (this.disposed || !this.handlesVisible || !this.snapshot) return;
    const viewport = this.editor.viewport;
    const camera = viewport?.camera;
    if (!camera) return;

    const bounds = this.snapshot.combinedBounds;
    const min = bounds.min;
    const max = bounds.max;
    const mid = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());

    // Compute constant screen-space handle radius in world units (works for Perspective & Orthographic).
    const viewportHeight = Math.max(1, this.editor.ui?.viewport?.clientHeight || 600);
    const distance = Math.max(0.01, camera.position.distanceTo(mid));
    const visibleHeight = viewHeightAt(camera, distance);
    const worldPerPixel = visibleHeight / viewportHeight;
    const handleRadius = THREE.MathUtils.clamp(worldPerPixel * HANDLE_RADIUS_PX, 0.02, Math.max(size.length() * 0.25, 25));
    this._lastHandleScale = handleRadius;

    // Camera-facing rail sides with hysteresis so rails stay visible without flickering near axis planes.
    const camDx = camera.position.x - mid.x;
    const camDz = camera.position.z - mid.z;
    const hyst = Math.max(0.05, size.length() * 0.02);
    if (camDx > hyst) this._railSideX = 1;
    else if (camDx < -hyst) this._railSideX = -1;
    if (camDz > hyst) this._railSideZ = 1;
    else if (camDz < -hyst) this._railSideZ = -1;

    const sx = this._railSideX;
    const sz = this._railSideZ;
    const pad = handleRadius * RAIL_PAD_MULTIPLIER;
    const minSpan = handleRadius * MIN_RAIL_SPAN_MULTIPLIER;

    // Visual spread along an axis if objects are nearly coplanar so all 3 handles remain distinct & clickable.
    const axisCoords = axis => {
      const a0 = min[axis];
      const a1 = max[axis];
      const am = mid[axis];
      if (a1 - a0 >= minSpan) {
        return { min: a0, center: am, max: a1 };
      }
      const half = minSpan * 0.5;
      return { min: am - half, center: am, max: am + half };
    };

    const vx = axisCoords('x');
    const vy = axisCoords('y');
    const vz = axisCoords('z');

    const yBottom = min.y;
    const zFront = sz > 0 ? max.z + pad : min.z - pad;
    const xRight = sx > 0 ? max.x + pad : min.x - pad;
    const xLeft = sx > 0 ? min.x - pad : max.x + pad;
    const zEdge = sz > 0 ? max.z : min.z;

    const placements = {
      // X rail along camera-facing front bottom edge.
      'x:min':    [vx.min,    yBottom, zFront, min.x],
      'x:center': [vx.center, yBottom, zFront, mid.x],
      'x:max':    [vx.max,    yBottom, zFront, max.x],
      // Z rail along camera-facing right bottom edge.
      'z:min':    [xRight, yBottom, vz.min,    min.z],
      'z:center': [xRight, yBottom, vz.center, mid.z],
      'z:max':    [xRight, yBottom, vz.max,    max.z],
      // Y rail along opposite front vertical edge (never collides with X or Z rails).
      'y:min':    [xLeft, vy.min,    zEdge, min.y],
      'y:center': [xLeft, vy.center, zEdge, mid.y],
      'y:max':    [xLeft, vy.max,    zEdge, max.y]
    };

    for (const [key, [px, py, pz, coord]] of Object.entries(placements)) {
      const handle = this.handles.get(key);
      if (!handle) continue;
      handle.worldPos.set(px, py, pz);
      handle.alignCoord = coord;
      handle.group.position.copy(handle.worldPos);
    }

    // Update the 3 axis guide rail lines.
    const updateRail = (axis, startKey, endKey) => {
      const rail = this.railLines[axis];
      const a = this.handles.get(startKey)?.worldPos;
      const b = this.handles.get(endKey)?.worldPos;
      if (!rail || !a || !b) return;
      const attr = rail.geometry.getAttribute('position');
      attr.setXYZ(0, a.x, a.y, a.z);
      attr.setXYZ(1, b.x, b.y, b.z);
      attr.needsUpdate = true;
      rail.geometry.computeBoundingSphere();
    };
    updateRail('x', 'x:min', 'x:max');
    updateRail('y', 'y:min', 'y:max');
    updateRail('z', 'z:min', 'z:max');

    this._applyHandleScales();
    this.handlesGroup.updateMatrixWorld(true);

    if (this.hoveredKey) {
      this._positionTooltip(this.handles.get(this.hoveredKey));
    }
  }

  getGhostMeshCount() {
    return this._ghostEntries.length;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearPreview();
    this.hideHandles();
    this.root.removeFromParent();
    for (const geometry of this.sharedGeometries) geometry.dispose();
    for (const material of this.sharedMaterials) material.dispose();
    this.sharedGeometries.length = 0;
    this.sharedMaterials.length = 0;
    this.handles.clear();
    this.hitMeshes.length = 0;
    this._tooltip?.remove();
    this._tooltip = null;
  }
}
