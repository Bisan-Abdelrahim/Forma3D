import * as THREE from 'three';
import { getEntityHandles } from './SketchEntity.js';
import { sampleEntityPolylines } from './SketchMath.js';

/**
 * Renders 2D sketches in 3D world space, active sketch grid & axes,
 * detected closed profile fills (including holes), open-gap indicators,
 * selection/hover highlights, control handles, live previews, snap markers,
 * 3D operation preview meshes, and crisp SVG dimension/constraint overlays.
 *
 * All GPU resources are tracked and properly disposed on every rebuild and teardown.
 */

const DARK_COLORS = {
  entity: 0x7bc4f2,
  entityInactive: 0x6d93b5,
  entityFixed: 0x34d399,
  entityHover: 0x38bdf8,
  entitySelected: 0xfde047,
  construction: 0xe5a13e,
  preview: 0xa5d8ff,
  profileFill: 0x56b4d3,
  profileHover: 0x38bdf8,
  profileSelected: 0x0ea5e9,
  openGap: 0xe86a42,
  snap: 0x4ade80,
  guide: 0x38bdf8,
  axisU: 0xd86e6a,
  axisV: 0x5cb08c,
  gridMajor: 0x5c778c,
  gridMinor: 0x3a5063,
  extrudePreview: 0x56b4d3,
  extrudeCutPreview: 0xd85c72
};

const LIGHT_COLORS = {
  entity: 0x006780,
  entityInactive: 0x5d798f,
  entityFixed: 0x15803d,
  entityHover: 0x0284c7,
  entitySelected: 0xb45309,
  construction: 0xb45309,
  preview: 0x0369a1,
  profileFill: 0x007394,
  profileHover: 0x006780,
  profileSelected: 0x005268,
  openGap: 0xc2410c,
  snap: 0x15803d,
  guide: 0x0284c7,
  axisU: 0xc24949,
  axisV: 0x2f855a,
  gridMajor: 0x7c97ab,
  gridMinor: 0xb0c4d4,
  extrudePreview: 0x006780,
  extrudeCutPreview: 0xa22942
};

function getColors() {
  const theme = typeof document !== 'undefined' ? document.documentElement?.dataset?.theme : 'dark';
  return theme === 'light' ? LIGHT_COLORS : DARK_COLORS;
}

export class SketchRenderer {
  constructor(editor) {
    this.editor = editor;
    this.root = new THREE.Group();
    this.root.name = '__SketchRendererRoot';
    this.root.renderOrder = 5;

    this.sketchesGroup = new THREE.Group();
    this.gridGroup = new THREE.Group();
    this.profilesGroup = new THREE.Group();
    this.handlesGroup = new THREE.Group();
    this.previewGroup = new THREE.Group();
    this.snapGroup = new THREE.Group();
    this.modelingPreviewGroup = new THREE.Group();

    this.root.add(
      this.gridGroup,
      this.profilesGroup,
      this.sketchesGroup,
      this.handlesGroup,
      this.previewGroup,
      this.snapGroup,
      this.modelingPreviewGroup
    );

    this.overlaySvg = null;
    this.mounted = false;
  }

  mount() {
    if (this.mounted) return;
    this.mounted = true;
    this.editor.viewport?.scene?.add?.(this.root);

    const vp = this.editor.ui?.viewport;
    if (vp && typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'sketch-hud-overlay');
      svg.setAttribute('aria-hidden', 'true');
      vp.appendChild(svg);
      this.overlaySvg = svg;
    }
  }

  disposeGroup(group) {
    if (!group) return;
    const geos = new Set();
    const mats = new Set();
    group.traverse(obj => {
      if (obj.geometry) geos.add(obj.geometry);
      for (const m of [obj.material].flat()) if (m) mats.add(m);
    });
    group.clear();
    geos.forEach(g => g.dispose?.());
    mats.forEach(m => m.dispose?.());
  }

  /**
   * Build a 3D line/polyline on `plane` raised slightly along `normalOffset` to prevent z-fighting.
   */
  makePlanarLine(plane, pts2D, color, { dashed = false, opacity = 1, normalOffset = 0.04, renderOrder = 10 } = {}) {
    const positions = new Float32Array(pts2D.length * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pts2D.length; i++) {
      plane.localToWorld(pts2D[i].x, pts2D[i].y, normalOffset, v);
      positions[i * 3] = v.x;
      positions[i * 3 + 1] = v.y;
      positions[i * 3 + 2] = v.z;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    let mat;
    if (dashed) {
      mat = new THREE.LineDashedMaterial({
        color,
        dashSize: 1.5,
        gapSize: 1.0,
        transparent: opacity < 1,
        opacity,
        depthTest: false
      });
    } else {
      mat = new THREE.LineBasicMaterial({
        color,
        transparent: opacity < 1,
        opacity,
        depthTest: false
      });
    }
    const line = new THREE.Line(geom, mat);
    if (dashed) line.computeLineDistances();
    line.renderOrder = renderOrder;
    return line;
  }

  /**
   * Build a small square/circle marker on `plane` at `(x, y)`.
   */
  makePlanarMarker(plane, x, y, radius, color, { ring = false, normalOffset = 0.07, renderOrder = 15 } = {}) {
    const segs = ring ? 16 : 4;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2 + (ring ? 0 : Math.PI / 4);
      pts.push({ x: x + Math.cos(a) * radius, y: y + Math.sin(a) * radius });
    }
    return this.makePlanarLine(plane, pts, color, { normalOffset, renderOrder });
  }

  /**
   * Render the active sketch's local coordinate grid & U/V axes.
   */
  renderActiveGrid(sketch) {
    this.disposeGroup(this.gridGroup);
    if (!sketch) return;

    const plane = sketch.plane;
    const step = Math.max(1, sketch.settings?.gridSize ?? 5);
    const extent = Math.max(step * 10, sketch.settings?.gridExtent ?? 120);
    const linesMinor = [];
    const linesMajor = [];
    const v = new THREE.Vector3();

    const pushSeg = (arr, x1, y1, x2, y2) => {
      plane.localToWorld(x1, y1, 0.01, v); arr.push(v.x, v.y, v.z);
      plane.localToWorld(x2, y2, 0.01, v); arr.push(v.x, v.y, v.z);
    };

    const count = Math.floor(extent / step);
    for (let i = -count; i <= count; i++) {
      if (i === 0) continue;
      const coord = i * step;
      const target = i % 5 === 0 ? linesMajor : linesMinor;
      pushSeg(target, -extent, coord, extent, coord);
      pushSeg(target, coord, -extent, coord, extent);
    }

    const addSegs = (arr, color, opacity) => {
      if (!arr.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
      const ls = new THREE.LineSegments(g, m);
      ls.renderOrder = 2;
      this.gridGroup.add(ls);
    };

    const COLORS = getColors();
    addSegs(linesMinor, COLORS.gridMinor, 0.45);
    addSegs(linesMajor, COLORS.gridMajor, 0.65);

    // Subtle tinted sketch plane sheet
    const sheetGeo = new THREE.PlaneGeometry(extent * 2, extent * 2);
    const sheetMat = new THREE.MeshBasicMaterial({
      color: COLORS.profileFill,
      transparent: true,
      opacity: 0.04,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const sheet = new THREE.Mesh(sheetGeo, sheetMat);
    sheet.applyMatrix4(plane.toMatrix4());
    sheet.renderOrder = 1;
    this.gridGroup.add(sheet);

    // U & V axes
    this.gridGroup.add(this.makePlanarLine(plane, [{ x: -extent, y: 0 }, { x: extent, y: 0 }], COLORS.axisU, { opacity: 0.7, normalOffset: 0.02, renderOrder: 3 }));
    this.gridGroup.add(this.makePlanarLine(plane, [{ x: 0, y: -extent }, { x: 0, y: extent }], COLORS.axisV, { opacity: 0.7, normalOffset: 0.02, renderOrder: 3 }));
    // Origin ring
    this.gridGroup.add(this.makePlanarMarker(plane, 0, 0, Math.max(0.6, step * 0.2), COLORS.entity, { ring: true, normalOffset: 0.03, renderOrder: 4 }));
  }

  /**
   * Render all visible sketches, active sketch entities, closed profile fills, gap markers, and handles.
   */
  renderSketches({
    sketches = [],
    activeSketch = null,
    sketchMode = false,
    showModelingProfiles = false,
    selectedEntityIds = new Set(),
    hoveredEntityId = null,
    profiles = [],
    selectedProfileIds = new Set(),
    hoveredProfileId = null,
    diagnostics = null,
    worldPerPixel = 0.15
  } = {}) {
    this.disposeGroup(this.sketchesGroup);
    this.disposeGroup(this.profilesGroup);
    this.disposeGroup(this.handlesGroup);

    if (sketchMode && activeSketch) {
      this.renderActiveGrid(activeSketch);
    } else {
      this.disposeGroup(this.gridGroup);
    }

    const COLORS = getColors();
    const handleR = Math.max(0.45, Math.min(2.5, worldPerPixel * 5.5));

    for (const sketch of sketches) {
      if (!sketch.visible) continue;
      const isActive = sketchMode && activeSketch?.id === sketch.id;
      const plane = sketch.plane;

      for (const entity of sketch.entities) {
        const isSelected = isActive && selectedEntityIds.has(entity.id);
        const isHovered = isActive && hoveredEntityId === entity.id;
        let color = isActive ? COLORS.entity : COLORS.entityInactive;
        if (entity.construction) color = COLORS.construction;
        else if (entity.fixed && isActive) color = COLORS.entityFixed;
        if (isHovered) color = COLORS.entityHover;
        if (isSelected) color = COLORS.entitySelected;

        if (entity.type === 'point') {
          this.sketchesGroup.add(
            this.makePlanarMarker(plane, entity.x, entity.y, handleR, color, { ring: false, normalOffset: 0.06 })
          );
          continue;
        }

        const polylines = sampleEntityPolylines(entity, isActive ? 48 : 32);
        for (const pts of polylines) {
          if (pts.length < 2) continue;
          const line = this.makePlanarLine(plane, pts, color, {
            dashed: !!entity.construction,
            opacity: isActive ? 1 : 0.72,
            normalOffset: isSelected ? 0.06 : 0.04,
            renderOrder: isSelected ? 12 : 10
          });
          this.sketchesGroup.add(line);
        }

        // Control polygon guide for bezier / control spline when selected
        if (isSelected && (entity.type === 'bezier' || (entity.type === 'spline' && entity.mode === 'control'))) {
          const ctrlPts = entity.type === 'bezier'
            ? [entity.p0, entity.p1, entity.p2, entity.p3]
            : entity.points;
          this.handlesGroup.add(
            this.makePlanarLine(plane, ctrlPts, 0x94a3b8, { dashed: true, opacity: 0.7, normalOffset: 0.05 })
          );
        }

        // Draw handles for selected or hovered entities in active sketch
        if (isActive && (isSelected || isHovered)) {
          for (const h of getEntityHandles(entity)) {
            const hColor = h.kind === 'center' ? 0xfbbf24 : h.kind === 'control' ? 0x38bdf8 : 0xffffff;
            this.handlesGroup.add(
              this.makePlanarMarker(plane, h.x, h.y, handleR, hColor, { ring: h.kind === 'center', normalOffset: 0.08 })
            );
          }
        }
      }
    }

    // Render detected closed profile fills ONLY while actively editing a sketch
    // or actively previewing/selecting a profile for a 3D modeling operation.
    // Manually shown sketches outside Sketch Mode display strictly as clean reference curves!
    const profileSketch = (sketchMode || showModelingProfiles) ? activeSketch : null;
    if (profileSketch && profileSketch.visible && profileSketch.settings?.showProfiles !== false) {
      const plane = profileSketch.plane;
      const mat4 = plane.toMatrix4();

      for (const profile of profiles) {
        const shape = new THREE.Shape(profile.outer.map(p => new THREE.Vector2(p.x, p.y)));
        for (const hole of profile.holes ?? []) {
          const path = new THREE.Path(hole.map(p => new THREE.Vector2(p.x, p.y)));
          shape.holes.push(path);
        }
        let geom;
        try {
          geom = new THREE.ShapeGeometry(shape);
        } catch {
          continue;
        }
        const isSel = selectedProfileIds.has(profile.id);
        const isHov = hoveredProfileId === profile.id;
        const fillMat = new THREE.MeshBasicMaterial({
          color: isSel ? COLORS.profileSelected : isHov ? COLORS.profileHover : COLORS.profileFill,
          transparent: true,
          opacity: isSel ? 0.44 : isHov ? 0.30 : (sketchMode ? 0.16 : 0.10),
          side: THREE.DoubleSide,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(geom, fillMat);
        mesh.applyMatrix4(mat4);
        mesh.position.addScaledVector(plane.normal, 0.025);
        mesh.renderOrder = 6;
        this.profilesGroup.add(mesh);
      }

      // Highlight open boundary gap endpoints in Sketch Mode!
      if (sketchMode && diagnostics?.openEndpoints?.length) {
        for (const gap of diagnostics.openEndpoints) {
          this.handlesGroup.add(
            this.makePlanarMarker(plane, gap.x, gap.y, handleR * 1.4, COLORS.openGap, { ring: true, normalOffset: 0.09, renderOrder: 16 })
          );
        }
      }
    }
  }

  /**
   * Render live rubber-band preview entities and snap indicator while drawing.
   */
  renderPreview(sketch, previewEntities = [], snapResult = null, worldPerPixel = 0.15) {
    this.disposeGroup(this.previewGroup);
    this.disposeGroup(this.snapGroup);
    if (!sketch) return;

    const COLORS = getColors();
    const plane = sketch.plane;
    for (const e of previewEntities) {
      if (e.type === 'point') {
        this.previewGroup.add(this.makePlanarMarker(plane, e.x, e.y, Math.max(0.5, worldPerPixel * 5), COLORS.preview));
        continue;
      }
      for (const pts of sampleEntityPolylines(e, 48)) {
        if (pts.length < 2) continue;
        this.previewGroup.add(this.makePlanarLine(plane, pts, e.construction ? COLORS.construction : COLORS.preview, {
          dashed: !!e.construction,
          opacity: 0.9,
          normalOffset: 0.08,
          renderOrder: 14
        }));
      }
    }

    if (snapResult && snapResult.type !== 'none') {
      const r = Math.max(0.5, Math.min(2.5, worldPerPixel * 6.5));
      const p = snapResult.point;
      const isRing = snapResult.type === 'center' || snapResult.type === 'origin' || snapResult.type === 'tangent';
      this.snapGroup.add(this.makePlanarMarker(plane, p.x, p.y, r, COLORS.snap, { ring: isRing, normalOffset: 0.1, renderOrder: 18 }));

      if (snapResult.guideLine) {
        this.snapGroup.add(this.makePlanarLine(plane, [snapResult.guideLine.from, snapResult.guideLine.to], COLORS.guide, {
          dashed: true,
          opacity: 0.8,
          normalOffset: 0.09,
          renderOrder: 17
        }));
      }
    }
  }

  /**
   * Render live 3D solid preview during interactive Extrude / Revolve / Sweep / Loft.
   */
  renderModelingPreview(geometry, operation = 'new_body', pivot = [0, 0, 0]) {
    this.disposeGroup(this.modelingPreviewGroup);
    if (!geometry) return;
    const COLORS = getColors();
    const color = operation === 'cut' ? COLORS.extrudeCutPreview : COLORS.extrudePreview;
    const mat = new THREE.MeshStandardMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      roughness: 0.45,
      metalness: 0.05,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geometry.clone(), mat);
    mesh.position.set(pivot[0] ?? 0, pivot[1] ?? 0, pivot[2] ?? 0);
    mesh.renderOrder = 8;
    this.modelingPreviewGroup.add(mesh);
  }

  clearModelingPreview() {
    this.disposeGroup(this.modelingPreviewGroup);
  }

  /**
   * Project 2D sketch coordinates to viewport screen pixels for crisp SVG dimension/constraint callouts.
   */
  projectToScreen(plane, x2D, y2D) {
    const cam = this.editor.viewport?.camera;
    const dom = this.editor.viewport?.renderer?.domElement;
    if (!cam || !dom) return null;
    const w = dom.clientWidth || 800;
    const h = dom.clientHeight || 600;
    const p3 = plane.localToWorld(x2D, y2D, 0.05);
    p3.project(cam);
    if (p3.z > 1) return null;
    return {
      x: (p3.x * 0.5 + 0.5) * w,
      y: (-p3.y * 0.5 + 0.5) * h
    };
  }

  /**
   * Update crisp SVG overlay with live drawing readouts, persistent dimensions, and constraint glyphs.
   */
  updateOverlay({ sketch, sketchMode, liveReadout = null, snapResult = null } = {}) {
    if (!this.overlaySvg) return;
    if (!sketch || !sketchMode) {
      this.overlaySvg.replaceChildren();
      return;
    }

    const ns = 'http://www.w3.org/2000/svg';
    const frag = document.createDocumentFragment();
    const addLabel = (sx, sy, text, cls = 'sketch-svg-label') => {
      const g = document.createElementNS(ns, 'g');
      g.setAttribute('transform', `translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`);
      const padX = 5;
      const approxW = Math.max(24, text.length * 6.5 + padX * 2);
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', String(-approxW / 2));
      rect.setAttribute('y', '-10');
      rect.setAttribute('width', String(approxW));
      rect.setAttribute('height', '18');
      rect.setAttribute('rx', '3');
      rect.setAttribute('class', `${cls}-bg`);
      const txt = document.createElementNS(ns, 'text');
      txt.setAttribute('x', '0');
      txt.setAttribute('y', '2');
      txt.setAttribute('text-anchor', 'middle');
      txt.setAttribute('class', cls);
      txt.textContent = text;
      g.appendChild(rect);
      g.appendChild(txt);
      frag.appendChild(g);
    };

    // Persistent driving dimensions
    if (sketch.settings?.showDimensions !== false) {
      for (const dim of sketch.dimensions) {
        const e = sketch.getEntity(dim.entities?.[0]);
        if (!e) continue;
        let lx = 0, ly = 0;
        if (e.type === 'line') { lx = (e.x1 + e.x2) * 0.5; ly = (e.y1 + e.y2) * 0.5 + 2.5; }
        else if (e.cx !== undefined) { lx = e.cx; ly = e.cy + (e.r ?? 4) + 2; }
        const sc = this.projectToScreen(sketch.plane, lx, ly);
        if (!sc) continue;
        const prefix = dim.type === 'radius' ? 'R' : dim.type === 'diameter' ? 'Ø' : '';
        const suffix = dim.type === 'angle' ? '°' : ' mm';
        addLabel(sc.x, sc.y, `${prefix}${Number(dim.value).toFixed(1)}${suffix}`, 'sketch-dim-label');
      }
    }

    // Persistent constraint badges
    if (sketch.settings?.showConstraints !== false) {
      const symbols = {
        horizontal: 'H',
        vertical: 'V',
        parallel: '∥',
        perpendicular: '⊥',
        equal: '=',
        tangent: 'T',
        concentric: '◎',
        coincident: '●',
        symmetry: '⫘',
        fixed: '🔒'
      };
      for (const c of sketch.constraints) {
        const e = sketch.getEntity(c.entities?.[0]);
        if (!e) continue;
        let lx = 0, ly = 0;
        if (e.type === 'line') { lx = (e.x1 + e.x2) * 0.5; ly = (e.y1 + e.y2) * 0.5 - 2.2; }
        else if (e.cx !== undefined) { lx = e.cx; ly = e.cy - 2.2; }
        else if (e.x !== undefined) { lx = e.x; ly = e.y - 2.2; }
        const sc = this.projectToScreen(sketch.plane, lx, ly);
        if (sc) addLabel(sc.x, sc.y, symbols[c.type] ?? c.type[0].toUpperCase(), 'sketch-con-label');
      }
    }

    // Live dimension readout near cursor while drawing
    if (liveReadout?.text && liveReadout?.point) {
      const sc = this.projectToScreen(sketch.plane, liveReadout.point.x, liveReadout.point.y);
      if (sc) addLabel(sc.x + 18, sc.y - 18, liveReadout.text, 'sketch-live-label');
    }

    // Snap label
    if (snapResult && snapResult.type !== 'none' && snapResult.label) {
      const sc = this.projectToScreen(sketch.plane, snapResult.point.x, snapResult.point.y);
      if (sc) addLabel(sc.x, sc.y + 18, snapResult.label, 'sketch-snap-label');
    }

    this.overlaySvg.replaceChildren(frag);
  }

  dispose() {
    this.disposeGroup(this.gridGroup);
    this.disposeGroup(this.profilesGroup);
    this.disposeGroup(this.sketchesGroup);
    this.disposeGroup(this.handlesGroup);
    this.disposeGroup(this.previewGroup);
    this.disposeGroup(this.snapGroup);
    this.disposeGroup(this.modelingPreviewGroup);
    this.root.removeFromParent();
    this.overlaySvg?.remove?.();
    this.overlaySvg = null;
    this.mounted = false;
  }
}
