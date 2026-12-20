import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { EditorApp } from '../src/editor/EditorApp.js';
import { serializeScene, restoreScene } from '../src/services/SceneSerializer.js';
import { validateFor3DPrinting, encodeBinarySTL } from '../src/editor/ExportService.js';
import { SketchPlane } from '../src/editor/sketch/SketchPlane.js';
import { SketchDocument } from '../src/editor/sketch/SketchDocument.js';
import {
  createArcEntity,
  createBezierEntity,
  createCircleEntity,
  createConicEntity,
  createEllipseEntity,
  createLineEntity,
  createPointEntity,
  createSplineEntity,
  createStraightSlotEntity,
  createArcSlotEntity,
  createTextEntity,
  moveEntityHandle
} from '../src/editor/sketch/SketchEntity.js';
import { ProfileDetector } from '../src/editor/sketch/ProfileDetector.js';
import { SketchSnapManager } from '../src/editor/sketch/SketchSnapManager.js';
import { SketchConstraintManager } from '../src/editor/sketch/SketchConstraintManager.js';
import {
  chamferTwoLines,
  circularPattern,
  extendEntityAtPoint,
  filletTwoLines,
  joinEntities,
  mirrorEntities,
  offsetEntities,
  project3DEdgesToSketch,
  rectangularPattern,
  splitEntityAtPoint,
  trimEntityAtPoint
} from '../src/editor/sketch/SketchModifyOps.js';
import { buildToolGeometry } from '../src/editor/sketch/SketchToolRegistry.js';

function createHeadlessEditor() {
  const elements = new Map();
  const makeEl = () => ({
    style: { setProperty() {} },
    dataset: {},
    remove() {},
    setPointerCapture() {},
    hasPointerCapture() { return false; },
    releasePointerCapture() {},
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    title: '',
    textContent: '',
    listeners: {},
    children: [],
    validity: { valid: true },
    focus() { document.activeElement = this; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
    classList: { toggle() {}, add() {}, remove() {} },
    contains(target) { return target === this || this.children.some(child => child.contains(target)); },
    appendChild(child) { this.children.push(child); },
    replaceChildren() { this.children.length = 0; },
    setAttribute() {},
    addEventListener(name, fn) { this.listeners[name] = fn; },
    clientWidth: 800,
    clientHeight: 600
  });
  const find = id => { if (!elements.has(id)) elements.set(id, makeEl()); return elements.get(id); };

  class Transform {
    dragging = false; axis = null; mode = 'translate'; space = 'world'; listeners = {};
    attach(object) { this.object = object; }
    detach() { this.object = null; }
    getMode() { return this.mode; }
    setMode(m) { this.mode = m; }
    setSpace(s) { this.space = s; }
    setTranslationSnap() {}
    setRotationSnap() {}
    setScaleSnap() {}
    getHelper() { return new THREE.Object3D(); }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    pointerUp() {}
    dispose() {}
  }

  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    listeners: {},
    addEventListener(name, fn) { this.listeners[name] = fn; },
    removeEventListener() {},
    dispatchEvent() {},
    getComputedStyle() { return { overflowX: 'visible', overflowY: 'visible' }; }
  };
  globalThis.Element = class {};
  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  globalThis.document = {
    activeElement: null,
    body: makeEl(),
    querySelector: sel => find(sel.replace(/^#/, '')),
    getElementById: id => find(id),
    createElement: () => makeEl(),
    addEventListener() {},
    removeEventListener() {}
  };

  const scene = new THREE.Scene();
  const perspectiveCamera = new THREE.PerspectiveCamera(75, 800 / 600, 0.1, 1000);
  perspectiveCamera.position.set(40, 35, 40);
  const orthographicCamera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 2000);
  const canvas = makeEl();
  const transformControls = new Transform();
  const controls = {
    enabled: true,
    enableDamping: false,
    enableRotate: true,
    enablePan: true,
    enableZoom: true,
    target: new THREE.Vector3(),
    object: perspectiveCamera,
    update() {}
  };

  const app = new EditorApp({
    cadPreviewUrl: '',
    createViewport: () => ({
      scene,
      camera: perspectiveCamera,
      perspectiveCamera,
      orthographicCamera,
      orthoHeight: 100,
      renderer: { domElement: canvas, setSize() {}, render() {}, dispose() {}, forceContextLoss() {} },
      controls,
      transformControls,
      grid: { visible: true },
      setup() {},
      start() {},
      resizeRenderer() {},
      dispose() {}
    })
  });
  app.start();
  // Remove initial default cube so geometry tests start clean unless added explicitly
  app.objects.deleteObject(app.state.objects[0]);
  app.history.undoHistory.length = 0;
  app.history.redoHistory.length = 0;
  return app;
}

// =========================================================================
// Acceptance Tests 1–6: Custom Polygons, Holes, Stars, Lines+Arcs, Freehand, Exact 50x30x10 mm
// =========================================================================

test('AT1: Irregular polygon sketched and extruded into a watertight 3D solid', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });
  assert.equal(app.sketch.sketchMode, true);
  assert.equal(app.viewport.camera.isOrthographicCamera, true);

  const pts = [{ x: 0, y: 0 }, { x: 35, y: 0 }, { x: 45, y: 18 }, { x: 22, y: 30 }, { x: -5, y: 15 }];
  app.sketch.mutateSketch(s => {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s.addEntity(createLineEntity(s.allocateEntityId(), a.x, a.y, b.x, b.y));
    }
  });

  assert.equal(app.sketch.detectedProfiles.length, 1);
  const { mesh, validation } = app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 12 });
  assert.equal(validation.printable, true, `Warnings: ${validation.warnings.join('; ')}`);
  assert.equal(validation.checks.watertight, true);
  assert.equal(validation.checks.consistent_winding, true);
  assert.ok(validation.metrics.volume_mm3 > 8000);
  assert.equal(app.state.sketches.length, 1, 'Original sketch must be preserved after extrusion');
  assert.equal(mesh.userData.type, 'CADSolid');
  app.dispose();
});

test('AT2: Rectangle containing a circle extrudes into a watertight solid WITH a circular hole', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });

  app.sketch.mutateSketch(s => {
    const rectLines = buildToolGeometry('rect_2pt', [{ x: -30, y: -20 }, { x: 30, y: 20 }], {
      allocateId: () => s.allocateEntityId()
    });
    for (const l of rectLines) s.entities.push(l);
    s.addEntity(createCircleEntity(s.allocateEntityId(), 0, 0, 8));
  });

  // Should detect 2 profiles: outer holed rectangle AND inner circle!
  assert.equal(app.sketch.detectedProfiles.length, 2);
  const holedProfile = app.sketch.detectedProfiles.find(p => p.hasHoles);
  assert.ok(holedProfile, 'Outer rectangle profile must detect the inner circle as a hole');
  assert.equal(holedProfile.holes.length, 1);

  const expectedArea = 60 * 40 - Math.PI * 64;
  assert.ok(Math.abs(holedProfile.area - expectedArea) < 15, `Expected area ~${expectedArea}, got ${holedProfile.area}`);

  const { validation } = app.sketch.extrudeProfiles({
    sketchId: sk.id,
    profileIds: [holedProfile.id],
    distance: 10
  });
  assert.equal(validation.printable, true, `Warnings: ${validation.warnings.join('; ')}`);
  const expectedVol = expectedArea * 10;
  assert.ok(Math.abs(validation.metrics.volume_mm3 - expectedVol) < 200, `Expected vol ~${expectedVol}, got ${validation.metrics.volume_mm3}`);
  app.dispose();
});

test('AT3: Star drawn using connected lines extrudes into a watertight solid', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XY', { enter: true });

  const starPts = [];
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? 25 : 10;
    starPts.push({ x: Math.cos(ang) * r, y: Math.sin(ang) * r });
  }
  app.sketch.mutateSketch(s => {
    for (let i = 0; i < starPts.length; i++) {
      const a = starPts[i], b = starPts[(i + 1) % starPts.length];
      s.addEntity(createLineEntity(s.allocateEntityId(), a.x, a.y, b.x, b.y));
    }
  });

  assert.equal(app.sketch.detectedProfiles.length, 1);
  const { validation } = app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 8, direction: 'symmetric' });
  assert.equal(validation.printable, true, `Warnings: ${validation.warnings.join('; ')}`);
  assert.ok(Math.abs(validation.metrics.dimensions_mm.y - 8) < 0.05 || Math.abs(validation.metrics.dimensions_mm.z - 8) < 0.05);
  app.dispose();
});

test('AT4: Curved profile combining lines and arcs generates a watertight solid', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });

  // D-shape / tombstone: bottom line (-15,0)->(15,0), right line (15,0)->(15,15), top semicircle arc (15,15)->(-15,15), left line (-15,15)->(-15,0)
  app.sketch.mutateSketch(s => {
    s.addEntity(createLineEntity(s.allocateEntityId(), -15, 0, 15, 0));
    s.addEntity(createLineEntity(s.allocateEntityId(), 15, 0, 15, 15));
    s.addEntity(createArcEntity(s.allocateEntityId(), 0, 15, 15, 0, Math.PI, true));
    s.addEntity(createLineEntity(s.allocateEntityId(), -15, 15, -15, 0));
  });

  assert.equal(app.sketch.detectedProfiles.length, 1);
  const expectedArea = 30 * 15 + 0.5 * Math.PI * 15 * 15;
  assert.ok(Math.abs(app.sketch.detectedProfiles[0].area - expectedArea) < 15);

  const { validation } = app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 10 });
  assert.equal(validation.printable, true, `Warnings: ${validation.warnings.join('; ')}`);
  app.dispose();
});

test('AT5: Freehand shape simplifies, smooths, auto-closes, and extrudes cleanly', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });

  // Simulate dense noisy mouse freehand points forming a closed blob
  const raw = [];
  for (let i = 0; i <= 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const r = 18 + 3 * Math.sin(a * 3);
    raw.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  const built = buildToolGeometry('freehand', raw, {
    allocateId: () => sk.allocateEntityId(),
    smooth: true,
    simplifyEpsilon: 0.8,
    closeTolerance: 3
  });
  assert.equal(built.length, 1);
  assert.equal(built[0].type, 'spline');
  assert.equal(built[0].closed, true);
  assert.ok(built[0].points.length < raw.length, 'Freehand must simplify overly dense points');

  app.sketch.mutateSketch(s => { s.entities.push(built[0]); });
  assert.equal(app.sketch.detectedProfiles.length, 1);

  const { validation } = app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 6 });
  assert.equal(validation.printable, true, `Warnings: ${validation.warnings.join('; ')}`);
  app.dispose();
});

test('AT6: Exact 50 x 30 mm rectangle via numeric input extruded by 10 mm produces exact 50 x 30 x 10 mm solid', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });

  app.sketch.setTool('rect_2pt');
  app.sketch.input.draftPoints = [{ x: 0, y: 0 }];
  const committed = app.sketch.input.commitNumericValues({ width: 50, height: 30 });
  assert.equal(committed, true);
  assert.equal(app.sketch.detectedProfiles.length, 1);

  const { validation } = app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 10 });
  assert.equal(validation.printable, true);
  const d = validation.metrics.dimensions_mm;
  assert.ok(Math.abs(d.x - 50) < 0.05, `Expected X=50, got ${d.x}`);
  assert.ok(Math.abs(d.y - 30) < 0.05, `Expected Y=30, got ${d.y}`);
  assert.ok(Math.abs(d.z - 10) < 0.05, `Expected Z=10, got ${d.z}`);
  assert.ok(Math.abs(validation.metrics.volume_mm3 - 15000) < 5);
  app.dispose();
});

// =========================================================================
// Acceptance Tests 7–11: Sketch on 3D Face + Cut Hole, Multi-Plane, Revolve, Sweep, Loft
// =========================================================================

test('AT7: Sketch directly on an existing 3D object planar face and cut a through-hole', () => {
  const app = createHeadlessEditor();
  // Create a 40 x 40 x 10 mm solid plate first via sketch extrude
  const baseSketch = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    const lines = buildToolGeometry('rect_2pt', [{ x: -20, y: -20 }, { x: 20, y: 20 }], {
      allocateId: () => s.allocateEntityId()
    });
    lines.forEach(l => s.entities.push(l));
  });
  const { mesh: plate } = app.sketch.extrudeProfiles({ sketchId: baseSketch.id, distance: 10 });

  // Find a top face triangle (+Y normal) on the plate
  const pos = plate.geometry.getAttribute('position');
  const idx = plate.geometry.getIndex();
  const read = i => (idx ? idx.getX(i) : i);
  let topFaceIdx = 0;
  for (let t = 0; t < (idx ? idx.count : pos.count) / 3; t++) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, read(t * 3));
    const b = new THREE.Vector3().fromBufferAttribute(pos, read(t * 3 + 1));
    const c = new THREE.Vector3().fromBufferAttribute(pos, read(t * 3 + 2));
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    if (n.y > 0.99) { topFaceIdx = t; break; }
  }

  // Create sketch directly on the top planar face of the plate!
  const faceSketch = app.sketch.createSketchOnMeshFace(plate, topFaceIdx);
  assert.ok(faceSketch);
  assert.equal(faceSketch.plane.kind, 'face');
  assert.ok(Math.abs(faceSketch.plane.origin.y - 10) < 0.05);

  // Draw a 10 x 10 mm square hole centered on the face and Extrude Cut through the plate!
  app.sketch.mutateSketch(s => {
    const holeRect = buildToolGeometry('rect_center', [{ x: 0, y: 0 }, { x: 5, y: 5 }], {
      allocateId: () => s.allocateEntityId()
    });
    holeRect.forEach(l => s.entities.push(l));
  });

  const { validation } = app.sketch.extrudeProfiles({
    sketchId: faceSketch.id,
    distance: -14,
    direction: 'two_sided',
    distance2: 2,
    operation: 'cut',
    targetMesh: plate
  });
  assert.equal(validation.checks.non_empty, true);
  assert.equal(validation.checks.positive_volume, true);
  // Original plate volume = 40*40*10 = 16000; cut hole = 10*10*10 = 1000 => ~15000 mm3
  assert.ok(
    Math.abs(validation.metrics.volume_mm3 - 15000) < 250,
    `Expected cut plate volume ~15000, got ${validation.metrics.volume_mm3}`
  );
  app.dispose();
});

test('AT8: Multiple sketches on XY, XZ, YZ planes with Outliner CRUD (rename, duplicate, hide, delete)', () => {
  const app = createHeadlessEditor();
  const sXY = app.sketch.createSketch('XY', { enter: false });
  const sXZ = app.sketch.createSketch('XZ', { enter: false });
  const sYZ = app.sketch.createSketch('YZ', { enter: false });

  assert.equal(app.state.sketches.length, 3);
  assert.deepEqual(sXY.plane.normal.toArray(), [0, 0, 1]);
  assert.deepEqual(sXZ.plane.normal.toArray(), [0, 1, 0]);
  assert.deepEqual(sYZ.plane.normal.toArray(), [1, 0, 0]);

  assert.equal(app.sketch.renameSketch(sXY.id, 'Front Profile'), true);
  assert.equal(sXY.name, 'Front Profile');

  app.sketch.toggleSketchVisibility(sXZ.id);
  assert.equal(sXZ.visible, false);

  const dup = app.sketch.duplicateSketch(sYZ.id, { planeOffset: 25 });
  assert.equal(app.state.sketches.length, 4);
  assert.ok(Math.abs(dup.plane.origin.x - 25) < 1e-4);

  app.sketch.deleteSketch(dup.id);
  assert.equal(app.state.sketches.length, 3);
  app.dispose();
});

test('AT9: Revolve a closed profile around an axis (full 360° and partial 180°)', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XY', { enter: true });

  // Offset rectangle X in [10, 20], Y in [0, 15] revolved around Y-axis (X=0) => hollow cylinder/washer!
  app.sketch.mutateSketch(s => {
    const lines = buildToolGeometry('rect_2pt', [{ x: 10, y: 0 }, { x: 20, y: 15 }], {
      allocateId: () => s.allocateEntityId()
    });
    lines.forEach(l => s.entities.push(l));
  });

  const full = app.sketch.revolveProfile({
    sketchId: sk.id,
    axis: { p1: { x: 0, y: 0 }, p2: { x: 0, y: 20 } },
    angleDeg: 360,
    segments: 48
  });
  assert.equal(full.validation.printable, true, `Full revolve warnings: ${full.validation.warnings.join('; ')}`);
  const expectedVol = Math.PI * (20 * 20 - 10 * 10) * 15;
  assert.ok(Math.abs(full.validation.metrics.volume_mm3 - expectedVol) / expectedVol < 0.03);

  // Partial 180° revolve must ALSO be watertight with caps!
  const half = app.sketch.revolveProfile({
    sketchId: sk.id,
    axis: { p1: { x: 0, y: 0 }, p2: { x: 0, y: 20 } },
    angleDeg: 180,
    segments: 32
  });
  assert.equal(half.validation.printable, true, `Half revolve warnings: ${half.validation.warnings.join('; ')}`);
  assert.ok(Math.abs(half.validation.metrics.volume_mm3 - expectedVol * 0.5) / (expectedVol * 0.5) < 0.03);
  app.dispose();
});

test('AT10: Sweep a circular profile along a curved path into a watertight 3D tube', () => {
  const app = createHeadlessEditor();
  const profSketch = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    s.addEntity(createCircleEntity(s.allocateEntityId(), 0, 0, 5));
  });
  app.sketch.finishSketch();

  const pathSketch = app.sketch.createSketch('XY', { enter: true });
  app.sketch.mutateSketch(s => {
    s.addEntity(createSplineEntity(s.allocateEntityId(), [
      { x: 0, y: 0 },
      { x: 15, y: 20 },
      { x: 40, y: 25 }
    ], { closed: false, mode: 'fit' }));
  });
  app.sketch.finishSketch();

  const { validation } = app.sketch.sweepProfile({
    profileSketchId: profSketch.id,
    pathSketchId: pathSketch.id
  });
  assert.equal(validation.printable, true, `Sweep warnings: ${validation.warnings.join('; ')}`);
  assert.ok(validation.metrics.volume_mm3 > 2000);
  app.dispose();
});

test('AT11: Loft smoothly between compatible profiles of different sizes on offset planes', () => {
  const app = createHeadlessEditor();
  const s1 = app.sketch.createSketch('XZ', { enter: true, offset: 0 });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_center', [{ x: 0, y: 0 }, { x: 20, y: 20 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  app.sketch.finishSketch();

  const s2 = app.sketch.createSketch('XZ', { enter: true, offset: 30 });
  app.sketch.mutateSketch(s => {
    s.addEntity(createCircleEntity(s.allocateEntityId(), 0, 0, 10));
  });
  app.sketch.finishSketch();

  const { validation } = app.sketch.loftSketches({ sketchIds: [s1.id, s2.id] });
  assert.equal(validation.printable, true, `Loft warnings: ${validation.warnings.join('; ')}`);
  assert.ok(Math.abs(validation.metrics.dimensions_mm.z - 30) < 0.1);
  assert.ok(validation.metrics.volume_mm3 > 10000);
  app.dispose();
});

// =========================================================================
// Acceptance Tests 12–16: Persistence, Undo/Redo, Open Profile Rejection, STL Export, Parametric Regen
// =========================================================================

test('AT12 & Parametric Regen: Save/reopen editable sketches and regenerate dependent 3D extrude on edit', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: 0, y: 0 }, { x: 20, y: 20 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });

  const { mesh } = app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 10 });
  assert.ok(Math.abs(validateFor3DPrinting([mesh]).metrics.volume_mm3 - 4000) < 5);

  // Serialize & restore scene -> editable sketch and feature association must survive intact!
  const saved = serializeScene(app);
  assert.equal(saved.sketches.length, 1);
  assert.equal(saved.sketchFeatures.length, 1);
  restoreScene(app, saved);
  assert.equal(app.state.sketches.length, 1);
  assert.equal(app.state.sketchFeatures.length, 1);

  // Reopen the restored sketch, scale rectangle to 40 x 20 mm, finish sketch -> dependent extrusion regenerates!
  const restoredSketch = app.state.sketches[0];
  app.sketch.enterSketchMode(restoredSketch);
  app.sketch.mutateSketch(s => {
    for (const e of s.entities) {
      if (e.x1 === 20) e.x1 = 40;
      if (e.x2 === 20) e.x2 = 40;
    }
  });
  app.sketch.finishSketch();

  const updatedSolid = app.state.objects[0];
  const vAfter = validateFor3DPrinting([updatedSolid]);
  assert.equal(vAfter.printable, true);
  assert.ok(Math.abs(vAfter.metrics.volume_mm3 - 8000) < 10, `Expected regenerated volume 8000, got ${vAfter.metrics.volume_mm3}`);
  app.dispose();
});

test('AT13: Undo and Redo across sketch creation, drawing, modification, and extrusion', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });
  assert.equal(app.state.sketches.length, 1);

  app.sketch.mutateSketch(s => {
    s.addEntity(createCircleEntity(s.allocateEntityId(), 0, 0, 12));
  });
  assert.equal(app.sketch.activeSketch.entities.length, 1);

  // Undo circle draw
  app.history.undo();
  assert.equal(app.sketch.activeSketch.entities.length, 0);

  // Redo circle draw
  app.history.redo();
  assert.equal(app.sketch.activeSketch.entities.length, 1);

  // Extrude -> Undo extrude -> Redo extrude
  app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 10 });
  assert.equal(app.state.objects.length, 1);

  app.history.undo();
  assert.equal(app.state.objects.length, 0);

  app.history.redo();
  assert.equal(app.state.objects.length, 1);
  app.dispose();
});

test('AT14: Open and construction-only sketches are rejected with clear gap diagnostics', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });

  // Draw 3 sides of a square (leaving 1 side open!) + 1 construction line closing it (construction must be ignored!)
  app.sketch.mutateSketch(s => {
    s.addEntity(createLineEntity(s.allocateEntityId(), 0, 0, 20, 0));
    s.addEntity(createLineEntity(s.allocateEntityId(), 20, 0, 20, 20));
    s.addEntity(createLineEntity(s.allocateEntityId(), 20, 20, 0, 20));
    s.addEntity(createLineEntity(s.allocateEntityId(), 0, 20, 0, 0, { construction: true }));
  });

  assert.equal(app.sketch.detectedProfiles.length, 0, 'Construction geometry must not close a profile');
  assert.equal(app.sketch.diagnostics.openEndpoints.length, 2, 'Must identify the 2 open gap endpoints');
  assert.ok(app.sketch.diagnostics.warnings.length > 0);
  assert.throws(() => app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 10 }), /open endpoint|No closed profiles/i);
  app.dispose();
});

test('AT15: Export sketch-generated 3D solid as Binary STL and verify valid triangle count & watertightness', () => {
  const app = createHeadlessEditor();
  const sk = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    s.addEntity(createStraightSlotEntity(s.allocateEntityId(), { x: -10, y: 0 }, { x: 10, y: 0 }, 6));
  });
  app.sketch.extrudeProfiles({ sketchId: sk.id, distance: 8 });

  const { buffer, validation, filename } = app.exporter.exportSTL();
  assert.ok(filename.endsWith('.stl'));
  assert.equal(validation.printable, true);
  assert.ok(buffer instanceof ArrayBuffer);
  const view = new DataView(buffer);
  const triCount = view.getUint32(80, true);
  assert.equal(triCount, validation.metrics.triangle_count);
  assert.equal(buffer.byteLength, 84 + triCount * 50);
  app.dispose();
});

// =========================================================================
// Milestone 3 & 4 Deep Tests: All Advanced Shapes, Snapping, Modifications, Constraints & Text
// =========================================================================

test('M3: Ellipse, Bezier, Conic, Arc Slot, Polygons, and Sketch Text produce valid geometry & extrudable contours', () => {
  const detector = new ProfileDetector();
  const sk = new SketchDocument({ id: 1 });

  sk.addEntity(createEllipseEntity(sk.allocateEntityId(), 0, 0, 20, 10, 0.3));
  sk.addEntity(createArcSlotEntity(sk.allocateEntityId(), 60, 0, 20, 0, Math.PI / 2, 4, true));
  sk.addEntity(createTextEntity(sk.allocateEntityId(), 'A0', -60, 0, { size: 12, font: 'sans' }));
  sk.addEntity(createBezierEntity(sk.allocateEntityId(), { x: 0, y: 30 }, { x: 10, y: 50 }, { x: 20, y: 50 }, { x: 30, y: 30 }));
  sk.addEntity(createConicEntity(sk.allocateEntityId(), { x: 30, y: 30 }, { x: 0, y: 30 }, { x: 15, y: 15 }, 0.6));

  const { profiles } = detector.detect(sk);
  // Expect Ellipse + Arc Slot + Text contours + Closed Bezier/Conic lens!
  assert.ok(profiles.length >= 4, `Expected >= 4 closed profiles, got ${profiles.length}`);
  const textWithHole = profiles.find(p => p.hasHoles);
  assert.ok(textWithHole, 'Text character "0" should produce a closed profile with an inner hole');
});

test('M4: Sketch Modification tools (Trim, Extend, Split, Join, Offset, Fillet, Chamfer, Mirror, Patterns, Project 3D)', () => {
  const sk = new SketchDocument({ id: 1 });

  // Fillet & Chamfer on two meeting lines
  const l1 = sk.addEntity(createLineEntity(sk.allocateEntityId(), 0, 0, 20, 0));
  const l2 = sk.addEntity(createLineEntity(sk.allocateEntityId(), 20, 0, 20, 20));
  const fRes = filletTwoLines(sk, l1.id, l2.id, 4);
  assert.equal(fRes.ok, true);
  assert.equal(fRes.created[0].type, 'arc');
  assert.ok(Math.abs(l1.x2 - 16) < 1e-4);
  assert.ok(Math.abs(l2.y1 - 4) < 1e-4);

  const l3 = sk.addEntity(createLineEntity(sk.allocateEntityId(), 0, 40, 20, 40));
  const l4 = sk.addEntity(createLineEntity(sk.allocateEntityId(), 20, 40, 20, 60));
  const cRes = chamferTwoLines(sk, l3.id, l4.id, 5, 5);
  assert.equal(cRes.ok, true);
  assert.ok(Math.abs(l3.x2 - 15) < 1e-4);

  // Trim intersecting cross
  const sk2 = new SketchDocument({ id: 2 });
  const hLine = sk2.addEntity(createLineEntity(sk2.allocateEntityId(), -10, 0, 10, 0));
  sk2.addEntity(createLineEntity(sk2.allocateEntityId(), 0, -10, 0, 10));
  const tRes = trimEntityAtPoint(sk2, hLine.id, { x: 6, y: 0 });
  assert.equal(tRes.ok, true);
  assert.equal(tRes.created.length, 1);
  assert.ok(Math.abs(tRes.created[0].x2 - 0) < 1e-4, 'Right half should be trimmed at X=0 intersection');

  // Extend line to boundary
  const extLine = sk2.addEntity(createLineEntity(sk2.allocateEntityId(), -8, 4, -3, 4));
  const eRes = extendEntityAtPoint(sk2, extLine.id, { x: -3, y: 4 });
  assert.equal(eRes.ok, true);
  assert.ok(Math.abs(extLine.x2 - 0) < 1e-4);

  // Split & Join collinear lines
  const spRes = splitEntityAtPoint(sk2, extLine.id, { x: -4, y: 4 });
  assert.equal(spRes.ok, true);
  assert.equal(spRes.created.length, 2);
  const jRes = joinEntities(sk2, spRes.created.map(e => e.id));
  assert.equal(jRes.ok, true);
  assert.equal(jRes.created[0].type, 'line');

  // Offset circle, Mirror, Rectangular & Circular Pattern
  const circ = sk2.addEntity(createCircleEntity(sk2.allocateEntityId(), 20, 20, 5));
  const oRes = offsetEntities(sk2, [circ.id], 3);
  assert.equal(oRes.ok, true);
  assert.equal(oRes.created[0].r, 8);

  const mRes = mirrorEntities(sk2, [circ.id], { x: 0, y: 0 }, { x: 0, y: 10 });
  assert.equal(mRes.ok, true);
  assert.ok(Math.abs(mRes.created[0].cx - -20) < 1e-4);

  const rpRes = rectangularPattern(sk2, [circ.id], { cols: 2, rows: 3, dx: 15, dy: 15 });
  assert.equal(rpRes.ok, true);
  assert.equal(rpRes.created.length, 5);

  const cpRes = circularPattern(sk2, [circ.id], { cx: 0, cy: 0, count: 4, totalAngleDeg: 360 });
  assert.equal(cpRes.ok, true);
  assert.equal(cpRes.created.length, 3);

  // Project 3D Cube edges onto sketch plane
  const cube = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
  const pRes = project3DEdgesToSketch(new SketchDocument({ id: 3 }), cube);
  assert.equal(pRes.ok, true);
  assert.ok(pRes.created.length >= 4);
});

test('M4: Snapping & Persistent Geometric Constraint Solver (with over-constrained conflict detection)', () => {
  const sk = new SketchDocument({ id: 1 });
  const l1 = sk.addEntity(createLineEntity(sk.allocateEntityId(), 0, 0, 20, 4));
  const l2 = sk.addEntity(createLineEntity(sk.allocateEntityId(), 22, 5, 25, 25));
  const c1 = sk.addEntity(createCircleEntity(sk.allocateEntityId(), 40, 10, 6));
  const c2 = sk.addEntity(createCircleEntity(sk.allocateEntityId(), 44, 13, 10));

  // Snapping checks: endpoint, midpoint, center, origin
  const snap = new SketchSnapManager();
  assert.equal(snap.snap(sk, { x: 0.2, y: 0.2 }).type, 'endpoint');
  assert.equal(snap.snap(sk, { x: 10.1, y: 2.1 }).type, 'midpoint');
  assert.equal(snap.snap(sk, { x: 40.2, y: 10.1 }).type, 'center');

  // Solver: Horizontal, Vertical, Coincident, Equal, Concentric, Driving Distance & Radius
  const solver = new SketchConstraintManager();
  assert.equal(solver.addAndSolveConstraint(sk, { type: 'horizontal', entities: [l1.id] }).ok, true);
  assert.ok(Math.abs(l1.y1 - l1.y2) < 1e-2);

  assert.equal(solver.addAndSolveConstraint(sk, { type: 'vertical', entities: [l2.id] }).ok, true);
  assert.ok(Math.abs(l2.x1 - l2.x2) < 1e-2);

  assert.equal(solver.addAndSolveConstraint(sk, { type: 'coincident', entities: [l1.id, l2.id], refs: ['p2', 'p1'] }).ok, true);
  assert.ok(Math.hypot(l1.x2 - l2.x1, l1.y2 - l2.y1) < 0.05);

  assert.equal(solver.addAndSolveConstraint(sk, { type: 'concentric', entities: [c1.id, c2.id] }).ok, true);
  assert.ok(Math.hypot(c1.cx - c2.cx, c1.cy - c2.cy) < 0.05);

  assert.equal(solver.addAndSolveDimension(sk, { type: 'radius', entities: [c1.id], value: 12 }).ok, true);
  assert.ok(Math.abs(c1.r - 12) < 0.05);

  assert.equal(solver.addAndSolveDimension(sk, { type: 'distance', entities: [l1.id], value: 30 }).ok, true);
  assert.ok(Math.abs(Math.hypot(l1.x2 - l1.x1, l1.y2 - l1.y1) - 30) < 0.1);

  // Contradiction check: adding Vertical to an already Horizontal line MUST fail and roll back!
  const conflict = solver.addAndSolveConstraint(sk, { type: 'vertical', entities: [l1.id] });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.status, 'conflict');
  assert.ok(conflict.conflicts.length > 0);
});

test('M6: Real Formi companion integration & ViewCube/Orbit camera controls stay active in Sketch Mode', () => {
  const app = createHeadlessEditor();
  const reactions = [];
  const messages = [];
  let viewCubeSyncs = 0;

  // Attach mock of real Companion (`editor.companion`) & ViewCube
  app.companion = {
    tipsEnabled: true,
    view: {
      expanded: true,
      note: { hidden: false },
      message(payload) { messages.push(payload.text); }
    },
    react(id) { reactions.push(id); },
    positionGuide() { return false; },
    clearGuide() {},
    detachEditor() {}
  };
  app.viewport.controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN
  };
  app.viewport.viewCube = {
    cancelTransition() {},
    syncFromCamera() { viewCubeSyncs++; }
  };

  const seenEvents = [];
  const unsub = app.sketch.assistant.subscribe(ev => seenEvents.push(ev.event));

  app.sketch.createSketch('XZ', { enter: true });
  assert.ok(seenEvents.includes('sketch:enter'));
  assert.ok(reactions.includes('wave'), 'Formi should wave on entering Sketch Mode');
  assert.equal(app.viewport.controls.enableRotate, true, 'Orbiting must remain available during Sketch Mode');
  assert.equal(app.viewport.controls.mouseButtons.RIGHT, THREE.MOUSE.ROTATE);
  assert.ok(viewCubeSyncs >= 1, 'ViewCube must sync when aligning camera to sketch plane');

  app.sketch.lookAtSketch();
  assert.ok(viewCubeSyncs >= 2, 'Look At Sketch must re-sync ViewCube');

  app.sketch.mutateSketch(s => {
    s.addEntity(createCircleEntity(s.allocateEntityId(), 0, 0, 10));
  });
  assert.ok(seenEvents.includes('sketch:profile-ready'));
  assert.ok(reactions.includes('happy'), 'Formi should react happily when profile closes');

  app.sketch.extrudeProfiles({ sketchId: app.sketch.activeSketchId, distance: 10 });
  assert.ok(seenEvents.includes('sketch:operation-success'));
  assert.ok(reactions.includes('celebrate'), 'Formi should celebrate successful extrusion');
  assert.equal(app.viewport.controls.mouseButtons.LEFT, THREE.MOUSE.ROTATE, 'Original camera controls restored after exit');

  // Open profile error triggers Formi sad reaction with explanation
  const openSk = app.sketch.createSketch('XY', { enter: true });
  app.sketch.mutateSketch(s => {
    s.addEntity(createLineEntity(s.allocateEntityId(), 0, 0, 10, 0));
  });
  assert.throws(() => app.sketch.extrudeProfiles({ sketchId: openSk.id, distance: 10 }));
  assert.ok(reactions.includes('sad'), 'Formi should react with sad pose on modeling error');
  assert.ok(messages.length >= 2, 'Formi should display contextual speech bubbles');

  unsub();
  app.dispose();
});

test('M5+AT16: Thin-wall, Tapered extrude, Sketch Text 3D solid, Boolean Join/Intersect, and Edit Mode on sketch solids', () => {
  const app = createHeadlessEditor();

  // 1. Thin-wall extrusion
  const sThin = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_center', [{ x: 0, y: 0 }, { x: 15, y: 15 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const thinRes = app.sketch.extrudeProfiles({ sketchId: sThin.id, distance: 12, thinWall: true, wallThickness: 2 });
  assert.equal(thinRes.validation.printable, true, `Thin-wall warnings: ${thinRes.validation.warnings.join('; ')}`);
  // Outer 30x30 - inner 26x26 = (900 - 676) * 12 = 2688 mm3
  assert.ok(Math.abs(thinRes.validation.metrics.volume_mm3 - 2688) < 20);

  // 2. Tapered extrusion
  const sTaper = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_center', [{ x: 40, y: 0 }, { x: 50, y: 10 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const taperRes = app.sketch.extrudeProfiles({ sketchId: sTaper.id, distance: 10, taperAngleDeg: -10 });
  assert.equal(taperRes.validation.printable, true, `Taper warnings: ${taperRes.validation.warnings.join('; ')}`);
  assert.ok(taperRes.validation.metrics.volume_mm3 < 20 * 20 * 10);

  // 3. Sketch Text converted to closed watertight 3D extruded solid
  const sText = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    s.addEntity(createTextEntity(s.allocateEntityId(), 'HI', 0, 40, { size: 12, font: 'block' }));
  });
  const allProfIds = app.sketch.detectedProfiles.map(p => p.id);
  assert.ok(allProfIds.length >= 2);
  const textSolid = app.sketch.extrudeProfiles({ sketchId: sText.id, profileIds: allProfIds, distance: 4 });
  assert.equal(textSolid.validation.printable, true, `Text solid warnings: ${textSolid.validation.warnings.join('; ')}`);

  // 4. Boolean Join & Intersect between overlapping sketch solids
  const sA = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: -40, y: -40 }, { x: -20, y: -20 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const solidA = app.sketch.extrudeProfiles({ sketchId: sA.id, distance: 10 });

  const sB = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: -30, y: -40 }, { x: -10, y: -20 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const joinRes = app.sketch.extrudeProfiles({ sketchId: sB.id, distance: 10, operation: 'join', targetMesh: solidA.mesh });
  assert.equal(joinRes.validation.checks.positive_volume, true);
  // Union of [-40,-20]x[-40,-20] and [-30,-10]x[-40,-20] = 30x20x10 = 6000 mm3
  assert.ok(Math.abs(joinRes.validation.metrics.volume_mm3 - 6000) < 120, `Expected union ~6000, got ${joinRes.validation.metrics.volume_mm3}`);

  const sC = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: -35, y: -40 }, { x: -15, y: -20 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const interRes = app.sketch.extrudeProfiles({ sketchId: sC.id, distance: 10, operation: 'intersect', targetMesh: solidA.mesh });
  assert.equal(interRes.validation.checks.positive_volume, true);
  assert.ok(Math.abs(interRes.validation.metrics.volume_mm3 - 4000) < 120, `Expected intersect ~4000, got ${interRes.validation.metrics.volume_mm3}`);

  // 5. Sketch-generated solid is first-class editable in Forma3D Edit Mode + Existing Primitive Modeling still works!
  app.selection.selectObject(taperRes.mesh);
  assert.equal(app.mesh.isEditableMesh(taperRes.mesh), true);
  app.mesh.toggleEditMode();
  assert.equal(app.mesh.editMode, true);
  app.mesh.toggleEditMode();
  assert.equal(app.mesh.editMode, false);

  const cube = app.objects.addObject('Cube');
  assert.equal(cube.userData.type, 'Cube');

  // 6. Intersecting entities automatically split into multiple selectable closed profiles
  const sCross = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: 0, y: 0 }, { x: 20, y: 20 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
    // Vertical line splitting rectangle in two halves!
    s.addEntity(createLineEntity(s.allocateEntityId(), 10, -2, 10, 22));
  });
  assert.equal(app.sketch.detectedProfiles.length, 2, 'Intersecting divider line must yield 2 selectable half-profiles');

  // 7. Handle editing directly updates mathematical geometry & re-detects profiles
  const firstLine = sCross.entities[0];
  assert.equal(moveEntityHandle(firstLine, 'p1', { x: -5, y: 0 }), true);
  assert.equal(firstLine.x1, -5);

  app.dispose();
});

// =========================================================================
// Regression Tests: Camera Navigation, Normalized Solid Pivots, Visibility Lifecycle & Clean Rendering
// =========================================================================

test('REG1: Sketch Mode camera navigation stays pole-safe, preserves unfinished drawings during right/middle drag, and restores controls', () => {
  const app = createHeadlessEditor();
  let rotatedLeft = 0;
  let rotatedUp = 0;
  app.viewport.controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN
  };
  app.viewport.controls.rotateLeft = a => { rotatedLeft += a; };
  app.viewport.controls.rotateUp = a => { rotatedUp += a; };

  // Enter Sketch Mode on XZ plane -> camera.up must stay world Y-up (0,1,0) and stay off exact spherical pole!
  app.sketch.createSketch('XZ', { enter: true });
  const cam = app.viewport.camera;
  assert.deepEqual(cam.up.toArray(), [0, 1, 0], 'Camera up must remain (0,1,0) for OrbitControls compatibility');
  const offset = cam.position.clone().sub(app.viewport.controls.target);
  assert.ok(Math.hypot(offset.x, offset.z) > 1e-4, 'Camera must stay off the exact OrbitControls north pole');
  assert.equal(app.viewport.controls.mouseButtons.RIGHT, THREE.MOUSE.ROTATE);
  assert.equal(app.viewport.controls.mouseButtons.MIDDLE, THREE.MOUSE.PAN);
  assert.equal(app.viewport.controls.mouseButtons.LEFT, null);

  // Start drawing a line (1st point placed), then perform a right-drag orbit + contextmenu!
  app.sketch.setTool('line');
  app.sketch.input.draftPoints = [{ x: 10, y: 10 }];
  app.sketch.input.onPointerDown({ button: 2, clientX: 200, clientY: 200 });
  app.sketch.input.onPointerMove({ button: 2, buttons: 2, clientX: 320, clientY: 260 });
  app.sketch.input.onPointerUp({ button: 2, clientX: 320, clientY: 260 });
  let ctxPrevented = false;
  app.sketch.input.onContextMenu({ preventDefault() { ctxPrevented = true; } });
  assert.equal(ctxPrevented, true);
  assert.equal(app.sketch.input.draftPoints.length, 1, 'Right-drag orbit MUST preserve unfinished draftPoints');

  // Middle-drag pan must ALSO preserve unfinished draftPoints
  app.sketch.input.onPointerDown({ button: 1, clientX: 250, clientY: 250 });
  app.sketch.input.onPointerMove({ button: 1, buttons: 4, clientX: 290, clientY: 280 });
  app.sketch.input.onPointerUp({ button: 1, clientX: 290, clientY: 280 });
  assert.equal(app.sketch.input.draftPoints.length, 1, 'Middle-drag pan MUST preserve unfinished draftPoints');

  // Empty-canvas left-drag in Select tool orbits cleanly without adding geometry
  app.sketch.setTool('select');
  app.sketch.input.onPointerDown({ button: 0, pointerId: 9, clientX: 10, clientY: 10 });
  app.sketch.input.onPointerMove({ button: 0, buttons: 1, pointerId: 9, clientX: 90, clientY: 50 });
  app.sketch.input.onPointerUp({ button: 0, pointerId: 9, clientX: 90, clientY: 50 });
  assert.ok(Math.abs(rotatedLeft) > 0 && Math.abs(rotatedUp) > 0, 'Empty-canvas drag in Select mode must orbit camera');
  assert.equal(app.sketch.activeSketch.entities.length, 0, 'Orbiting must not create accidental sketch entities');

  // Look At Sketch preserves Perspective projection if switched during Sketch Mode
  app.viewport.camera = app.viewport.perspectiveCamera;
  app.sketch.lookAtSketch();
  assert.equal(app.viewport.camera.isPerspectiveCamera, true, 'Look At Sketch should preserve active projection');

  // Finish Sketch restores original Object Mode mouse buttons
  app.sketch.finishSketch();
  assert.equal(app.viewport.controls.mouseButtons.LEFT, THREE.MOUSE.ROTATE);
  assert.equal(app.viewport.controls.mouseButtons.MIDDLE, THREE.MOUSE.DOLLY);
  assert.equal(app.viewport.controls.mouseButtons.RIGHT, THREE.MOUSE.PAN);
  app.dispose();
});

test('REG2: Off-origin sketch solids (Extrude, Revolve, Sweep, Loft, Thin-wall, XY/XZ/YZ/Face) have centered local pivots and preserve transforms on regen & save/load', () => {
  const app = createHeadlessEditor();

  const assertCenteredPivot = (mesh, expectedWorldCenter, label) => {
    mesh.geometry.computeBoundingBox();
    const localCenter = mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
    assert.ok(localCenter.length() < 1e-3, `${label}: local geometry must be centered at (0,0,0), got ${localCenter.toArray()}`);
    assert.ok(
      mesh.position.distanceTo(expectedWorldCenter) < 0.25,
      `${label}: mesh.position pivot ${mesh.position.toArray()} should match world center ${expectedWorldCenter.toArray()}`
    );
    const worldBox = new THREE.Box3().setFromObject(mesh);
    const worldCenter = worldBox.getCenter(new THREE.Vector3());
    assert.ok(
      worldCenter.distanceTo(expectedWorldCenter) < 0.25,
      `${label}: world bounding center ${worldCenter.toArray()} must match ${expectedWorldCenter.toArray()}`
    );
  };

  // 1. Off-origin Extrude on XZ plane: X in [40, 80], V in [20, 50] => world Z in [-50, -20], height [0, 10]
  const skXZ = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: 40, y: 20 }, { x: 80, y: 50 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const extXZ = app.sketch.extrudeProfiles({ sketchId: skXZ.id, distance: 10 });
  assertCenteredPivot(extXZ.mesh, new THREE.Vector3(60, 5, -35), 'XZ off-origin Extrude');

  // Move, rotate, and scale the extruded solid, then re-edit sketch -> transforms must NOT reset or double-apply!
  extXZ.mesh.position.x += 25;
  extXZ.mesh.rotation.y = Math.PI / 4;
  extXZ.mesh.scale.set(1.2, 1.0, 1.0);
  const posAfterUserMove = extXZ.mesh.position.clone();
  app.sketch.enterSketchMode(skXZ);
  // Widen rectangle symmetrically around its center (40..80 -> 30..90, same center X=60!)
  app.sketch.mutateSketch(s => {
    for (const e of s.entities) {
      if (e.x1 === 40) e.x1 = 30; if (e.x2 === 40) e.x2 = 30;
      if (e.x1 === 80) e.x1 = 90; if (e.x2 === 80) e.x2 = 90;
    }
  });
  app.sketch.finishSketch();
  assert.ok(extXZ.mesh.position.distanceTo(posAfterUserMove) < 1e-4, 'Symmetric re-edit must preserve moved position');
  assert.ok(Math.abs(extXZ.mesh.rotation.y - Math.PI / 4) < 1e-4, 'Re-edit must preserve user rotation');
  assert.ok(Math.abs(extXZ.mesh.scale.x - 1.2) < 1e-4, 'Re-edit must preserve user scale');

  // 2. Off-origin Extrude on XY plane (offset Z = 15): X in [-60, -20], Y in [10, 30], Z in [15, 25]
  const skXY = app.sketch.createSketch('XY', { enter: true, offset: 15 });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: -60, y: 10 }, { x: -20, y: 30 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const extXY = app.sketch.extrudeProfiles({ sketchId: skXY.id, distance: 10 });
  assertCenteredPivot(extXY.mesh, new THREE.Vector3(-40, 20, 20), 'XY offset Extrude');

  // 3. Off-origin Thin-Wall Extrude on YZ plane (offset X = 20): U in [10, 30] => Z in [-30, -10], Y in [0, 20], X in [20, 28]
  const skYZ = app.sketch.createSketch('YZ', { enter: true, offset: 20 });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: 10, y: 0 }, { x: 30, y: 20 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const extYZ = app.sketch.extrudeProfiles({ sketchId: skYZ.id, distance: 8, thinWall: true, wallThickness: 2 });
  assertCenteredPivot(extYZ.mesh, new THREE.Vector3(24, 10, -20), 'YZ Thin-Wall Extrude');

  // 4. Boolean Cut preserves target's existing pivot & transform!
  const beforeCutPivot = extXY.mesh.position.clone();
  const cutSk = app.sketch.createSketch('XY', { enter: true, offset: 15 });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_center', [{ x: -40, y: 20 }, { x: -35, y: 25 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  app.sketch.extrudeProfiles({ sketchId: cutSk.id, distance: 14, direction: 'two_sided', distance2: 2, operation: 'cut', targetMesh: extXY.mesh });
  assert.ok(extXY.mesh.position.distanceTo(beforeCutPivot) < 1e-4, 'Boolean Cut must preserve target body pivot');

  // 5. Off-origin Revolve, Sweep, and Loft all have centered local pivots
  const skRev = app.sketch.createSketch('XY', { enter: true, offset: -30 });
  app.sketch.mutateSketch(s => {
    buildToolGeometry('rect_2pt', [{ x: 10, y: 20 }, { x: 20, y: 40 }], {
      allocateId: () => s.allocateEntityId()
    }).forEach(l => s.entities.push(l));
  });
  const rev = app.sketch.revolveProfile({ sketchId: skRev.id, axis: { p1: { x: 0, y: 0 }, p2: { x: 0, y: 50 } }, angleDeg: 360 });
  assertCenteredPivot(rev.mesh, new THREE.Vector3(0, 30, -30), 'Off-origin Revolve');

  const skL1 = app.sketch.createSketch('XZ', { enter: true, offset: 40 });
  app.sketch.mutateSketch(s => { s.addEntity(createCircleEntity(s.allocateEntityId(), -50, -50, 10)); });
  app.sketch.finishSketch();
  const skL2 = app.sketch.createSketch('XZ', { enter: true, offset: 60 });
  app.sketch.mutateSketch(s => { s.addEntity(createCircleEntity(s.allocateEntityId(), -50, -50, 6)); });
  app.sketch.finishSketch();
  const loft = app.sketch.loftSketches({ sketchIds: [skL1.id, skL2.id] });
  assertCenteredPivot(loft.mesh, new THREE.Vector3(-50, 50, 50), 'Off-origin Loft');

  // 6. Backward-compatible normalization when loading a legacy uncentered sketch solid (basePivot missing)
  const snap = serializeScene(app);
  const feat = snap.sketchFeatures.find(f => f.resultObjectPersistentId === extXY.mesh.userData.persistentId);
  const savedObj = snap.objects.find(o => o.persistentId === extXY.mesh.userData.persistentId);
  // Simulate legacy snapshot: bake position into vertices and set position=[0,0,0], delete basePivot
  const posArr = savedObj.geometry.data.attributes.position.array;
  for (let i = 0; i < posArr.length; i += 3) {
    posArr[i] += savedObj.position[0];
    posArr[i + 1] += savedObj.position[1];
    posArr[i + 2] += savedObj.position[2];
  }
  savedObj.position = [0, 0, 0];
  delete feat.basePivot;
  restoreScene(app, snap);
  const restoredXY = app.state.objects.find(o => o.userData.persistentId === extXY.mesh.userData.persistentId);
  assertCenteredPivot(restoredXY, new THREE.Vector3(-40, 20, 20), 'Legacy restored sketch solid');

  app.dispose();
});

test('REG3: Consumed sketch visibility lifecycle (auto-hide, multi-profile partial consume, Undo/Redo, failed ops, reopen edit, clean non-sketch rendering)', () => {
  const app = createHeadlessEditor();

  // Unrelated sketch that must NOT be hidden when another sketch is extruded
  const unrelated = app.sketch.createSketch('YZ', { enter: true });
  app.sketch.mutateSketch(s => { s.addEntity(createCircleEntity(s.allocateEntityId(), 0, 0, 5)); });
  app.sketch.finishSketch();
  assert.equal(unrelated.visible, true);

  // Outside Sketch Mode, manually visible sketch renders clean curves ONLY (zero translucent profile fills!)
  assert.equal(app.sketch.renderer.profilesGroup.children.length, 0, 'Outside Sketch Mode must not render permanent blue profile fills');
  assert.equal(app.sketch.renderer.gridGroup.children.length, 0, 'Outside Sketch Mode must not render sketch grid');
  assert.equal(app.sketch.renderer.handlesGroup.children.length, 0, 'Outside Sketch Mode must not render editing handles');

  // 1. Single-profile sketch -> auto-hides after successful Extrude!
  const sk1 = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => { s.addEntity(createCircleEntity(s.allocateEntityId(), 0, 0, 12)); });
  assert.equal(sk1.visible, true);
  assert.ok(app.sketch.renderer.profilesGroup.children.length > 0, 'Inside Sketch Mode closed profile fill should display');

  app.sketch.extrudeProfiles({ sketchId: sk1.id, distance: 10 });
  assert.equal(sk1.visible, false, 'Consumed source sketch must automatically hide after successful extrusion');
  assert.equal(unrelated.visible, true, 'Unrelated sketch must remain visible');
  assert.equal(app.sketch.renderer.profilesGroup.children.length, 0, 'Profile fill must be cleared after extrusion');

  // Undo restores previous sketch visibility (true); Redo hides it again (false)!
  app.history.undo();
  assert.equal(app.sketch.getSketchById(sk1.id).visible, true, 'Undo extrusion must restore sketch visibility');
  app.history.redo();
  assert.equal(app.sketch.getSketchById(sk1.id).visible, false, 'Redo extrusion must re-hide consumed sketch');

  // Reopening hidden sketch temporarily shows it, then restores hidden state on Finish Sketch!
  const sk1Now = app.sketch.getSketchById(sk1.id);
  app.sketch.enterSketchMode(sk1Now);
  assert.equal(sk1Now.visible, true, 'Reopening hidden sketch must temporarily show it');
  app.sketch.finishSketch();
  assert.equal(sk1Now.visible, false, 'Finishing reopened consumed sketch restores hidden state');

  // Manual Show via Outliner eye toggle works and renders ONLY clean reference curves (no profile fill!)
  app.sketch.toggleSketchVisibility(sk1Now.id);
  assert.equal(sk1Now.visible, true);
  assert.equal(app.sketch.renderer.profilesGroup.children.length, 0, 'Manually shown sketch outside Sketch Mode must not show translucent profile fill');

  // 2. Multi-profile sketch: extruding only 1 of 2 independent circles keeps sketch visible until BOTH are consumed!
  const skMulti = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    s.addEntity(createCircleEntity(s.allocateEntityId(), -30, 0, 8));
    s.addEntity(createCircleEntity(s.allocateEntityId(), 30, 0, 8));
  });
  const profs = app.sketch.profileDetector.detect(skMulti).profiles;
  assert.equal(profs.length, 2);

  app.sketch.extrudeProfiles({ sketchId: skMulti.id, profileIds: [profs[0].id], distance: 8 });
  assert.equal(skMulti.visible, true, 'Partially consumed multi-profile sketch must stay visible for remaining profile');

  app.sketch.extrudeProfiles({ sketchId: skMulti.id, profileIds: [profs[1].id], distance: 8 });
  assert.equal(skMulti.visible, false, 'Sketch must auto-hide once all independent profiles are consumed');

  // 3. Failed or canceled modeling operation MUST NOT hide the source sketch
  const skOpen = app.sketch.createSketch('XY', { enter: true });
  app.sketch.mutateSketch(s => { s.addEntity(createLineEntity(s.allocateEntityId(), 0, 0, 20, 0)); });
  assert.throws(() => app.sketch.extrudeProfiles({ sketchId: skOpen.id, distance: 10 }));
  assert.equal(skOpen.visible, true, 'Failed extrusion must NOT hide source sketch');

  // 4. Multi-sketch Loft auto-hides ALL consumed source sketches
  const skLoftA = app.sketch.createSketch('XZ', { enter: true, offset: 0 });
  app.sketch.mutateSketch(s => { s.addEntity(createCircleEntity(s.allocateEntityId(), 60, 0, 10)); });
  app.sketch.finishSketch();
  const skLoftB = app.sketch.createSketch('XZ', { enter: true, offset: 25 });
  app.sketch.mutateSketch(s => { s.addEntity(createCircleEntity(s.allocateEntityId(), 60, 0, 5)); });
  app.sketch.finishSketch();
  app.sketch.loftSketches({ sketchIds: [skLoftA.id, skLoftB.id] });
  assert.equal(skLoftA.visible, false, 'Loft source sketch A must auto-hide');
  assert.equal(skLoftB.visible, false, 'Loft source sketch B must auto-hide');

  app.dispose();
});
