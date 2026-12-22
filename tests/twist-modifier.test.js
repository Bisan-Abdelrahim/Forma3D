import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { EditorApp } from '../src/editor/EditorApp.js';
import { editorLayout } from '../src/editor/EditorLayout.js';
import { TwistModifier } from '../src/editor/modifiers/TwistModifier.js';
import { isIndependentQuadMesh } from '../src/editor/MeshTopology.js';
import { encodeBinarySTL, validateFor3DPrinting } from '../src/editor/ExportService.js';
import { GUIDE_STORAGE_KEY, MODE_GUIDES } from '../src/editor/ModeGuide.js';
import { restoreScene, serializeScene, validateScene } from '../src/services/SceneSerializer.js';
import { buildToolGeometry } from '../src/editor/sketch/SketchToolRegistry.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: key => { store.delete(key); }
  };
}

function createEditorFixture({ storage = createMemoryStorage(), readOnly = false } = {}) {
  const elements = new Map();

  class MockElement {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.style = { setProperty(name, value) { this[name] = value; } };
      this.dataset = {};
      this.attributes = {};
      this.value = '';
      this.placeholder = '';
      this.textContent = '';
      this.hidden = false;
      this.disabled = false;
      this.open = true;
      this.tabIndex = 0;
      this.validity = { valid: true };
      this.listeners = {};
      this.children = [];
      this.parentElement = null;
      this.clientWidth = 800;
      this.clientHeight = 600;
      const classes = new Set();
      this.classList = {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        toggle: (name, force) => {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name);
            else classes.add(name);
          } else if (force) classes.add(name);
          else classes.delete(name);
        },
        contains: name => classes.has(name)
      };
    }

    focus() { globalThis.document.activeElement = this; }
    blur() {
      if (globalThis.document.activeElement === this) globalThis.document.activeElement = null;
      this.emit('blur');
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter(c => c !== this);
        this.parentElement = null;
      }
    }
    setPointerCapture() { this._captured = true; }
    hasPointerCapture() { return !!this._captured; }
    releasePointerCapture() { this._captured = false; }
    getBoundingClientRect() { return { left: 960, top: 360, width: 140, height: 32, right: 1100, bottom: 392 }; }
    getClientRects() { return this.hidden ? [] : [this.getBoundingClientRect()]; }
    contains(target) { return target === this || this.children.some(child => child.contains?.(target)); }
    appendChild(child) {
      this.children.push(child);
      child.parentElement = this;
      return child;
    }
    replaceChildren(...items) {
      this.children.length = 0;
      for (const item of items) this.appendChild(item);
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    matches(selector) {
      return selector.split(',').some(part => part.trim().toUpperCase() === this.tagName);
    }
    closest() { return null; }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter(item => item !== fn);
    }
    emit(type, event = {}) {
      for (const fn of [...(this.listeners[type] ?? [])]) {
        fn({
          target: this,
          preventDefault() {},
          stopPropagation() {},
          stopImmediatePropagation() {},
          ...event
        });
      }
    }
  }

  const find = selector => {
    const key = selector.startsWith('#') ? selector : `#${selector}`;
    if (!elements.has(key)) {
      const tag = /angle|input|hex|hue/.test(key)
        ? 'input'
        : /axis|direction|end|relativeTo|space|mode|snap|projection/.test(key)
          ? 'select'
          : /tool|apply|undo|redo|duplicate|delete|group|ungroup|add-|export|swatch|reset/.test(key)
            ? 'button'
            : 'div';
      const el = new MockElement(tag);
      el.id = key.slice(1);
      if (key === '#twist-axis') el.value = 'y';
      if (key === '#twist-angle') el.value = '0';
      if (key === '#bend-axis') el.value = 'y';
      if (key === '#bend-direction') el.value = 'x';
      if (key === '#taper-axis') el.value = 'y';
      if (key === '#taper-end') el.value = 'positive';
      if (key === '#skew-axis') el.value = 'x';
      if (key === '#skew-relativeTo') el.value = 'y';
      if (key === '#view-mode') el.value = 'solid';
      if (key === '#view-projection') el.value = 'perspective';
      if (key === '#transform-space') el.value = 'world';
      elements.set(key, el);
    }
    return elements.get(key);
  };

  const body = new MockElement('body');
  const docListeners = {};
  const winListeners = {};

  globalThis.document = {
    body,
    documentElement: { dataset: { theme: 'dark' } },
    activeElement: null,
    createElement: tag => new MockElement(tag),
    querySelector: selector => find(selector),
    getElementById: id => find(`#${id}`),
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter(item => item !== fn);
    }
  };

  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    localStorage: storage,
    getComputedStyle: () => ({ overflowX: 'visible', overflowY: 'visible' }),
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter(item => item !== fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(winListeners[event.type] ?? [])]) fn(event);
    }
  };

  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  globalThis.Element = MockElement;

  const app = new EditorApp({
    cadPreviewUrl: '',
    createViewport: editor => {
      const domElement = new MockElement('canvas');
      const transformControls = {
        mode: 'translate',
        space: 'world',
        dragging: false,
        axis: null,
        object: null,
        camera: null,
        listeners: {},
        getMode() { return this.mode; },
        setMode(mode) { this.mode = mode; },
        setSpace(space) { this.space = space; },
        setTranslationSnap() {},
        setRotationSnap() {},
        setScaleSnap() {},
        attach(obj) { this.object = obj; },
        detach() { this.object = null; },
        getHelper() { return { removeFromParent() {} }; },
        addEventListener(type, fn) { this.listeners[type] = fn; },
        removeEventListener() {},
        dispose() {}
      };
      const controls = {
        enabled: true,
        enableDamping: true,
        target: new THREE.Vector3(),
        update() {},
        dispose() {}
      };
      const perspectiveCamera = new THREE.PerspectiveCamera(75, 800 / 600, 0.1, 1000);
      perspectiveCamera.position.set(5, 4, 5);
      perspectiveCamera.lookAt(0, 0, 0);
      perspectiveCamera.updateMatrixWorld(true);
      const orthographicCamera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1000);
      return {
        editor,
        scene: new THREE.Scene(),
        camera: perspectiveCamera,
        perspectiveCamera,
        orthographicCamera,
        orthoHeight: 10,
        renderer: { domElement, dispose() {}, forceContextLoss() {} },
        controls,
        transformControls,
        setup() {},
        start() {},
        resizeRenderer() {},
        clearReveal() {},
        dispose() {}
      };
    }
  });

  app.readOnly = readOnly;
  app.start();

  const pointer = (x, pointerId = 7) => ({
    button: 0,
    pointerId,
    clientX: x,
    clientY: 200,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  });

  const emitWindowKey = code => {
    const event = {
      type: 'keydown',
      code,
      key: code,
      target: globalThis.document.activeElement ?? body,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {}
    };
    globalThis.window.dispatchEvent(event);
    return event;
  };

  return { app, find, pointer, emitWindowKey, storage };
}

function makeTriangulatedBoxMeshData(w = 20, d = 10, h = 60) {
  // CAD Z-up coordinates: width X, depth Y, height Z (converts to editor X, height Y, depth -Z).
  const hw = w / 2;
  const hd = d / 2;
  const hh = h / 2;
  const vertices = [
    [-hw, -hd, -hh], [hw, -hd, -hh], [hw, hd, -hh], [-hw, hd, -hh],
    [-hw, -hd, hh], [hw, -hd, hh], [hw, hd, hh], [-hw, hd, hh]
  ];
  const triangles = [
    [0, 2, 1], [0, 3, 2], // bottom (-Z)
    [4, 5, 6], [4, 6, 7], // top (+Z)
    [0, 1, 5], [0, 5, 4], // front (-Y)
    [2, 3, 7], [2, 7, 6], // back (+Y)
    [1, 2, 6], [1, 6, 5], // right (+X)
    [3, 0, 4], [3, 4, 7]  // left (-X)
  ];
  return {
    format: 'indexed-triangular-mesh',
    units: 'mm',
    up_axis: 'Z',
    mesh_validation: { success: true },
    geometry: { solid_count: 1, volume_mm3: w * d * h },
    vertices,
    triangles
  };
}

function getSlicePoints(geometry, axis, targetCoord, tol = 1e-4) {
  const pos = geometry.getAttribute('position');
  const out = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (Math.abs(p[axis] - targetCoord) <= tol) {
      out.push(p.clone());
    }
  }
  return out;
}

function assertPrintable(mesh, label) {
  const validation = validateFor3DPrinting([mesh]);
  assert.equal(validation.checks.finite_vertices, true, `${label}: finite vertices`);
  assert.equal(validation.checks.non_empty, true, `${label}: non-empty`);
  assert.equal(validation.checks.nondegenerate_faces, true, `${label}: no degenerate faces (got ${validation.metrics.degenerate_faces})`);
  assert.equal(validation.checks.watertight, true, `${label}: watertight (open=${validation.metrics.open_edges}, nonManifold=${validation.metrics.non_manifold_edges})`);
  assert.equal(validation.checks.consistent_winding, true, `${label}: consistent winding`);
  assert.equal(validation.checks.positive_volume, true, `${label}: positive volume`);
  assert.equal(validation.printable, true, `${label}: printable`);
  return validation;
}

test('TwistModifier mathematics: X, Y, Z axes, right-hand rule, positive/negative angles, fixed end, and 90°/180°/360° cross-sections', () => {
  const modifier = new TwistModifier();
  const perp = { x: ['y', 'z'], y: ['z', 'x'], z: ['x', 'y'] };

  // Tall rectangular cuboid with unequal width (4), height (12), depth (2)
  const cuboid = new THREE.BoxGeometry(4, 12, 2);
  const originalPositions = cuboid.getAttribute('position').array.slice();
  const twisted180 = modifier.apply(cuboid, { axis: 'y', angle: 180 });

  // Original input geometry is never mutated
  assert.deepEqual(cuboid.getAttribute('position').array, originalPositions);
  assert.equal(isIndependentQuadMesh(twisted180), true, 'Cube twist preserves independent quad mesh layout');
  assert.ok(twisted180.getAttribute('position').count > 24, 'Cube is automatically subdivided');

  // Bottom cross-section (y = -6): 0° rotation -> width along X is 4 (x in [-2, 2]), depth along Z is 2 (z in [-1, 1])
  const bottomPts = getSlicePoints(twisted180, 'y', -6);
  assert.ok(bottomPts.length >= 4);
  const bottomBox = new THREE.Box3().setFromPoints(bottomPts);
  assert.ok(Math.abs(bottomBox.max.x - 2) < 1e-5 && Math.abs(bottomBox.min.x + 2) < 1e-5);
  assert.ok(Math.abs(bottomBox.max.z - 1) < 1e-5 && Math.abs(bottomBox.min.z + 1) < 1e-5);

  // Middle cross-section (y = 0): exact 90° right-hand rotation -> long side (4) now lies along Z ([-2, 2]), short side (2) along X ([-1, 1])
  const midPts = getSlicePoints(twisted180, 'y', 0);
  assert.ok(midPts.length >= 4, 'Exact middle cross-section exists at y = 0');
  const midBox = new THREE.Box3().setFromPoints(midPts);
  assert.ok(Math.abs(midBox.max.x - 1) < 1e-5 && Math.abs(midBox.min.x + 1) < 1e-5, `Mid X span should be [-1, 1], got [${midBox.min.x}, ${midBox.max.x}]`);
  assert.ok(Math.abs(midBox.max.z - 2) < 1e-5 && Math.abs(midBox.min.z + 2) < 1e-5, `Mid Z span should be [-2, 2], got [${midBox.min.z}, ${midBox.max.z}]`);

  // Verify exact corner mapping under right-hand Y rotation (+90°): (2, 0, 1) -> (1, 0, -2)
  assert.ok(
    midPts.some(p => Math.abs(p.x - 1) < 1e-5 && Math.abs(p.z + 2) < 1e-5),
    'Right-hand +90° around Y maps (2, 0, 1) to (1, 0, -2)'
  );

  // Top cross-section (y = +6): exact 180° rotation -> (2, 6, 1) -> (-2, 6, -1)
  const topPts = getSlicePoints(twisted180, 'y', 6);
  assert.ok(topPts.length >= 4);
  const topBox = new THREE.Box3().setFromPoints(topPts);
  assert.ok(Math.abs(topBox.max.x - 2) < 1e-5 && Math.abs(topBox.max.z - 1) < 1e-5);

  // Verify intermediate Y levels exist continuously
  const yLevels = new Set();
  const posAttr = twisted180.getAttribute('position');
  for (let i = 0; i < posAttr.count; i++) yLevels.add(posAttr.getY(i).toFixed(3));
  assert.ok(yLevels.size >= 33, `Expected >= 33 distinct Y cross-sections for 180° twist, got ${yLevels.size}`);

  cuboid.dispose();
  twisted180.dispose();

  // Check all 3 axes with positive and negative angles (90°, -90°, 180°, -180°, 360°, -360°)
  for (const axis of ['x', 'y', 'z']) {
    const [uAxis, vAxis] = perp[axis];
    const axisVec = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);

    for (const angle of [90, -90, 180, -180, 360, -360]) {
      // Translate box off-origin to verify rotation around bounding-box centerline (not world origin)
      const boxGeom = new THREE.BoxGeometry(2, 4, 6);
      boxGeom.translate(3, -2, 5);
      const sourceBox = new THREE.Box3().setFromBufferAttribute(boxGeom.getAttribute('position'));
      const center = sourceBox.getCenter(new THREE.Vector3());
      const out = modifier.apply(boxGeom, { axis, angle });
      const outBox = new THREE.Box3().setFromBufferAttribute(out.getAttribute('position'));

      // Twist axis extent must be preserved exactly
      assert.ok(Math.abs(outBox.min[axis] - sourceBox.min[axis]) < 1e-5);
      assert.ok(Math.abs(outBox.max[axis] - sourceBox.max[axis]) < 1e-5);

      // Minimum-axis end vertices stay exactly fixed
      const srcPos = boxGeom.getAttribute('position');
      const outPts = [];
      const outPos = out.getAttribute('position');
      for (let i = 0; i < outPos.count; i++) outPts.push(new THREE.Vector3().fromBufferAttribute(outPos, i));
      for (let i = 0; i < srcPos.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(srcPos, i);
        if (Math.abs(v[axis] - sourceBox.min[axis]) < 1e-5) {
          assert.ok(outPts.some(p => p.distanceTo(v) < 1e-5), `Fixed min end on ${axis} at ${angle}°`);
        }
        if (Math.abs(v[axis] - sourceBox.max[axis]) < 1e-5) {
          const expected = v.clone().sub(center).applyAxisAngle(axisVec, THREE.MathUtils.degToRad(angle)).add(center);
          assert.ok(
            outPts.some(p => p.distanceTo(expected) < 1e-4),
            `Max end rotated by ${angle}° around ${axis} centerline`
          );
          // Verify perpendicular coordinates match expected right-hand formula
          assert.ok(Math.abs(expected[axis] - v[axis]) < 1e-6);
          assert.ok(Number.isFinite(expected[uAxis]) && Number.isFinite(expected[vAxis]));
        }
      }

      boxGeom.dispose();
      out.dispose();
    }
  }
});

test('TwistModifier: zero-degree behavior, adaptive subdivision, dense mesh preservation, UVs, material groups, and error guards', () => {
  const modifier = new TwistModifier();

  // Zero-degree returns exact untouched clone without subdivision
  const cube = new THREE.BoxGeometry(2, 2, 2);
  const zero = modifier.apply(cube, { axis: 'y', angle: 0 });
  assert.notEqual(zero, cube);
  assert.deepEqual(zero.getAttribute('position').array, cube.getAttribute('position').array);
  assert.deepEqual(zero.getIndex().array, cube.getIndex().array);
  assert.deepEqual(zero.getAttribute('uv').array, cube.getAttribute('uv').array);
  assert.equal(zero.groups.length, cube.groups.length);

  // Adaptive density: larger twist angles use more subdivisions
  const t45 = modifier.apply(cube, { axis: 'y', angle: 45 });
  const t180 = modifier.apply(cube, { axis: 'y', angle: 180 });
  const t360 = modifier.apply(cube, { axis: 'y', angle: 360 });
  assert.ok(t45.getAttribute('position').count < t180.getAttribute('position').count);
  assert.ok(t180.getAttribute('position').count < t360.getAttribute('position').count);

  // Preserves UV attribute and all 6 BoxGeometry material groups
  assert.ok(t180.getAttribute('uv'));
  assert.equal(t180.getAttribute('uv').count, t180.getAttribute('position').count);
  assert.equal(t180.groups.length, 6);
  assert.deepEqual(t180.groups.map(g => g.materialIndex), [0, 1, 2, 3, 4, 5]);
  assert.equal(t180.groups.reduce((sum, g) => sum + g.count, 0), t180.getIndex().count);

  // Avoids unnecessary subdivision on already dense quad mesh
  const reTwisted = modifier.apply(t180, { axis: 'y', angle: 180 });
  assert.equal(
    reTwisted.getAttribute('position').count,
    t180.getAttribute('position').count,
    'Already 32-slice twisted quad mesh does not grow unnecessarily on a second 180° Y twist'
  );

  // Triangulated Cylinder preserves UV + 3 material groups and avoids redundant subdivision when already dense
  const cyl = new THREE.CylinderGeometry(1, 1, 4, 24);
  const cylTwist1 = modifier.apply(cyl, { axis: 'y', angle: 180 });
  assert.ok(cylTwist1.getAttribute('uv'));
  assert.equal(cylTwist1.groups.length, 3);
  assert.deepEqual(cylTwist1.groups.map(g => g.materialIndex), [0, 1, 2]);
  const cylTwist2 = modifier.apply(cylTwist1, { axis: 'y', angle: 180 });
  assert.equal(
    cylTwist2.getIndex().count,
    cylTwist1.getIndex().count,
    'Already dense triangulated cylinder avoids redundant plane cuts'
  );

  // Invalid inputs fail gracefully
  for (const opts of [{ axis: 'w', angle: 90 }, { axis: 'y', angle: 361 }, { axis: 'y', angle: -361 }, { axis: 'y', angle: NaN }]) {
    assert.throws(() => modifier.apply(cube, opts));
  }
  assert.throws(() => modifier.apply(null, { axis: 'y', angle: 90 }));

  // Flat / zero-length axis
  const flat = new THREE.PlaneGeometry(2, 2); // z extent is 0
  assert.throws(() => modifier.apply(flat, { axis: 'z', angle: 90 }), /flat axis/i);

  // Non-finite vertex positions
  const bad = new THREE.BoxGeometry(2, 2, 2);
  bad.getAttribute('position').setX(0, Number.NaN);
  assert.throws(() => modifier.apply(bad, { axis: 'y', angle: 90 }), /non-finite/i);

  // Excessive mesh complexity fails gracefully
  const huge = new THREE.SphereGeometry(1, 260, 260); // > 130k triangles
  assert.throws(() => modifier.apply(huge, { axis: 'y', angle: 180 }), /too detailed/i);

  for (const g of [cube, zero, t45, t180, t360, reTwisted, cyl, cylTwist1, cylTwist2, flat, bad, huge]) {
    g.dispose();
  }
});

test('3D printing compatibility & STL validation across Cube, Sphere, Cylinder, CADSolid, and repeated twists', () => {
  const modifier = new TwistModifier();
  const mat = new THREE.MeshStandardMaterial({ color: 0x00ff88 });

  // 1. Tall rectangular cuboid twisted 180° and 360°
  const cuboidMesh = new THREE.Mesh(new THREE.BoxGeometry(20, 60, 10), mat);
  const origVol = validateFor3DPrinting([cuboidMesh]).metrics.volume_mm3;
  cuboidMesh.geometry = modifier.apply(cuboidMesh.geometry, { axis: 'y', angle: 180 });
  const v180 = assertPrintable(cuboidMesh, 'Cuboid 180°');
  assert.ok(Math.abs(v180.metrics.volume_mm3 - origVol) / origVol < 0.05, 'Volume preserved within discrete tolerance');
  const stl180 = encodeBinarySTL(v180.triangles);
  assert.equal(stl180.byteLength, 84 + v180.triangles.length * 50);

  // Twist again (repeated modifier on another axis)
  cuboidMesh.geometry = modifier.apply(cuboidMesh.geometry, { axis: 'x', angle: -90 });
  assertPrintable(cuboidMesh, 'Cuboid 180° Y then -90° X');

  // 2. Sphere twisted 180°
  const sphereMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), mat);
  sphereMesh.geometry = modifier.apply(sphereMesh.geometry, { axis: 'y', angle: 180 });
  assertPrintable(sphereMesh, 'Sphere 180°');

  // 3. Cylinder twisted along Y (360°) and along X (90°)
  const cylMesh = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, 30, 24), mat);
  cylMesh.geometry = modifier.apply(cylMesh.geometry, { axis: 'y', angle: 360 });
  assertPrintable(cylMesh, 'Cylinder 360° Y');
  cylMesh.geometry = modifier.apply(cylMesh.geometry, { axis: 'x', angle: 90 });
  assertPrintable(cylMesh, 'Cylinder 360° Y then 90° X');

  // 4. Triangulated CADSolid twisted 180°
  const { app } = createEditorFixture();
  const cadObj = app.objects.addCADSolid(makeTriangulatedBoxMeshData(20, 10, 60));
  app.modifiers.apply('twist', { axis: 'y', angle: 180 }, cadObj);
  const cadValidation = assertPrintable(cadObj, 'CADSolid 180°');
  assert.ok(cadValidation.metrics.triangle_count > 12, 'CADSolid was subdivided along Y');
  assert.ok(Math.abs(cadValidation.metrics.volume_mm3 - 12000) / 12000 < 0.05);

  app.dispose();
  cuboidMesh.geometry.dispose();
  sphereMesh.geometry.dispose();
  cylMesh.geometry.dispose();
  mat.dispose();
});

test('Interactive TwistTool UI, drag lifecycle, live indicator, cancel, zero-degree no-op, numeric input, Undo/Redo, and orbit restore', () => {
  const layout = editorLayout();
  assert.ok(layout.includes('id="twist-tool"'), 'Layout includes Twist button');
  assert.ok(layout.includes('id="twist-axis"'), 'Layout includes Twist axis selector');
  assert.ok(layout.includes('id="twist-angle"'), 'Layout includes numeric angle input');
  assert.ok(layout.includes('id="twist-live-angle"'), 'Layout includes live angle indicator');

  const { app, find, pointer, emitWindowKey } = createEditorFixture();
  const cube = app.state.objects[0];
  cube.position.set(2, 3, -1);
  cube.rotation.set(0.1, 0.2, 0.3);
  cube.scale.set(1.5, 3, 0.75);
  cube.updateMatrixWorld(true);
  app.selection.selectObject(cube);

  const tool = app.twistTool;
  assert.equal(tool.axis, 'y', 'Default axis is Y');
  assert.equal(find('#twist-options').hidden, true, 'Twist options hidden before activation');

  // Activate Twist (and verify mutually exclusive with Bend/Skew/Taper)
  app.bendTool.setActive(true);
  assert.equal(app.bendTool.active, true);
  find('#twist-tool').emit('click');
  assert.equal(tool.active, true);
  assert.equal(app.bendTool.active, false, 'Activating Twist deactivates Bend');
  assert.equal(find('#twist-tool').getAttribute('aria-pressed'), 'true');
  assert.equal(find('#twist-options').hidden, false);
  assert.equal(app.viewport.transformControls.object, null, 'Transform gizmo detached while Twist active');

  // Capture original geometry & snapshot
  const originalGeometry = cube.geometry;
  const before = app.history.takeSnapshot();

  // 1. Drag + preview + Escape cancel restores exact original geometry & orbit controls & zero history
  assert.equal(app.viewport.controls.enabled, true);
  tool.begin(pointer(100));
  assert.equal(app.viewport.controls.enabled, false, 'Orbit disabled during drag');
  tool.move(pointer(220)); // +120px = +90°
  assert.ok(tool.handle.textContent.includes('+90°'), `Handle displays live angle, got "${tool.handle.textContent}"`);
  assert.equal(find('#twist-live-angle').textContent, '+90°');
  assert.equal(find('#twist-angle').value, '90');
  // Axis changes are ignored during drag
  tool.setAxis('x');
  assert.equal(tool.axis, 'y');

  emitWindowKey('Escape');
  assert.equal(tool.dragging, false);
  assert.equal(app.viewport.controls.enabled, true, 'Orbit restored after Escape cancel');
  assert.equal(cube.geometry, originalGeometry, 'Cancel restores exact original geometry instance');
  assert.equal(app.history.undoHistory.length, 0, 'Cancel creates no Undo entry');
  assert.equal(tool.active, true, 'First Escape cancels drag without exiting Twist');

  // 2. Zero-degree drag (no horizontal movement) creates no Undo entry
  tool.begin(pointer(100));
  tool.end(pointer(100));
  assert.equal(app.history.undoHistory.length, 0, 'Zero-degree drag creates no history entry');
  assert.deepEqual(app.history.takeSnapshot(), before);

  // 3. No cumulative deformation across multi-frame preview (drag +240px -> +120px matches direct +120px)
  const direct90 = new TwistModifier().apply(cube.geometry, { axis: 'y', angle: 90 });
  tool.begin(pointer(100));
  tool.move(pointer(340)); // +180°
  tool.move(pointer(-20)); // -90° (negative left drag)
  assert.equal(find('#twist-live-angle').textContent, '-90°');
  tool.end(pointer(220)); // back to +90°
  assert.equal(app.history.undoHistory.length, 1, 'Completed drag creates exactly one Undo action');
  assert.deepEqual(
    Array.from(cube.geometry.getAttribute('position').array).map(n => Number(n.toFixed(5))),
    Array.from(direct90.getAttribute('position').array).map(n => Number(n.toFixed(5))),
    'Multi-frame preview has zero cumulative deformation'
  );
  direct90.dispose();

  // Verify identity and existing transformations preserved in place
  assert.equal(app.state.selectedObject, cube);
  assert.equal(cube.name, 'Cube 1');
  assert.deepEqual(cube.position.toArray(), [2, 3, -1]);
  assert.deepEqual(cube.scale.toArray(), [1.5, 3, 0.75]);
  assert.equal(app.selection.isHighlighted(cube), true, 'Selection highlight stays synchronized');

  const afterDrag = app.history.takeSnapshot();

  // Undo & Redo
  app.history.undo();
  assert.deepEqual(app.history.takeSnapshot(), before, 'Undo restores exact pre-twist state');
  app.history.redo();
  assert.deepEqual(app.history.takeSnapshot(), afterDrag, 'Redo restores exact twisted state');

  // 4. Numeric angle input: zero is no-op, out-of-range rejected, valid angle creates one Undo entry
  find('#twist-tool').emit('click'); // re-activate after undo/redo cleared selection/tool
  assert.equal(tool.active, true);
  find('#twist-axis').value = 'z';
  find('#twist-axis').emit('change', { target: find('#twist-axis') });
  assert.equal(tool.axis, 'z');

  // Zero numeric confirm -> no history entry
  find('#twist-angle').value = '0';
  find('#twist-apply').emit('click');
  assert.equal(app.history.undoHistory.length, 1);

  // Out-of-range numeric confirm -> rejected cleanly
  find('#twist-angle').value = '400';
  find('#twist-apply').emit('click');
  assert.equal(find('#twist-angle').getAttribute('aria-invalid'), 'true');
  assert.equal(app.history.undoHistory.length, 1);

  // Valid negative angle via Enter -> 1 Undo entry
  find('#twist-angle').value = '-180';
  find('#twist-angle').emit('keydown', { key: 'Enter', code: 'Enter' });
  assert.equal(app.history.undoHistory.length, 2, 'Numeric angle confirmation creates exactly one Undo action');
  assert.equal(find('#twist-angle').value, '0', 'Numeric input resets to 0 after apply');

  // Clicking Twist again exits the tool and re-attaches transform gizmo
  const activeCube = app.state.selectedObject;
  assert.equal(activeCube.userData.editorId, cube.userData.editorId);
  find('#twist-tool').emit('click');
  assert.equal(tool.active, false);
  assert.equal(find('#twist-options').hidden, true);
  assert.equal(app.viewport.transformControls.object, activeCube, 'Transform gizmo restored after exiting Twist');

  app.dispose();
});

test('Appearance preservation, color preview transaction isolation, duplication, and SceneSerializer save/restore', () => {
  const { app, find } = createEditorFixture();
  const cube = app.state.objects[0];
  app.selection.selectObject(cube);

  // Customize color using AppearanceService
  assert.equal(app.appearance.applyColor('#E63946'), true);
  assert.equal(cube.material.color.getHexString().toUpperCase(), 'E63946');

  // Start an uncommitted color preview transaction, then activate Twist -> uncommitted preview must cancel cleanly
  assert.equal(app.appearance.beginPreview(), true);
  assert.equal(app.appearance.previewColor('#3A86FF'), true);
  assert.equal(cube.material.color.getHexString().toUpperCase(), '3A86FF');

  find('#twist-tool').emit('click');
  assert.equal(app.appearance.transaction, null, 'Activating Twist cancels uncommitted color preview');
  assert.equal(cube.material.color.getHexString().toUpperCase(), 'E63946', 'Committed color restored before Twist');

  // Apply 180° Twist via numeric input
  assert.equal(app.twistTool.applyAngle(180), true);
  assert.equal(cube.material.color.getHexString().toUpperCase(), 'E63946', 'Custom color preserved after Twist');

  // Duplicate preserves twisted geometry AND custom color
  app.objects.duplicateSelectedObject();
  const dup = app.state.selectedObject;
  assert.notEqual(dup, cube);
  assert.deepEqual(dup.geometry.getAttribute('position').array, cube.geometry.getAttribute('position').array);
  assert.equal(dup.material.color.getHexString().toUpperCase(), 'E63946');

  // Serialize & restore scene preserves twisted geometry and custom color
  const serialized = serializeScene(app);
  validateScene(serialized);

  const restoredFixture = createEditorFixture();
  restoreScene(restoredFixture.app, serialized);
  const restoredCube = restoredFixture.app.state.objects.find(o => o.name === cube.name);
  assert.ok(restoredCube);
  assert.deepEqual(
    Array.from(restoredCube.geometry.getAttribute('position').array),
    Array.from(cube.geometry.getAttribute('position').array),
    'Twisted vertex positions survive save and reopen'
  );
  assert.deepEqual(
    Array.from(restoredCube.geometry.getIndex().array),
    Array.from(cube.geometry.getIndex().array),
    'Twisted indices survive save and reopen'
  );
  assert.equal(restoredCube.material.color.getHexString().toUpperCase(), 'E63946', 'Custom color survives save and reopen');
  assertPrintable(restoredCube, 'Restored twisted cube');

  restoredFixture.app.dispose();
  app.dispose();
});

test('Restrictions: multi-selection, groups, locked, hidden, read-only, Edit Mode, Sketch Mode, and busy operations disable Twist', () => {
  const { app, find } = createEditorFixture();
  const cube1 = app.state.objects[0];
  const cube2 = app.objects.addObject('Cube', {}, { x: 4, y: 0, z: 0 });

  // Single selection -> enabled
  app.selection.selectObject(cube1);
  assert.equal(find('#twist-tool').disabled, false);

  // Multiple selection -> disabled
  app.selection.setSelection([cube1, cube2]);
  assert.equal(find('#twist-tool').disabled, true);
  assert.equal(app.twistTool.canActivate(), false);
  assert.throws(() => app.modifiers.beginPreview('twist'));
  assert.throws(() => app.modifiers.apply('twist', { axis: 'y', angle: 90 }));

  // Group selection -> disabled
  app.workflow.group();
  const group = app.state.selectedObject;
  assert.equal(group.isGroup, true);
  assert.equal(find('#twist-tool').disabled, true);
  assert.equal(app.twistTool.canActivate(), false);
  app.workflow.ungroup();

  // Locked object -> disabled
  app.selection.selectObject(cube1);
  cube1.userData.locked = true;
  app.ui.updateButtons();
  assert.equal(find('#twist-tool').disabled, true);
  assert.throws(() => app.modifiers.beginPreview('twist', cube1));
  cube1.userData.locked = false;

  // Hidden object -> disabled
  cube1.visible = false;
  app.ui.updateButtons();
  assert.equal(find('#twist-tool').disabled, true);
  assert.throws(() => app.modifiers.apply('twist', { axis: 'y', angle: 90 }, cube1));
  cube1.visible = true;

  // Edit Mode -> disabled (and deactivates active Twist)
  app.selection.selectObject(cube1);
  app.twistTool.setActive(true);
  assert.equal(app.twistTool.active, true);
  app.mesh.toggleEditMode();
  assert.equal(app.mesh.editMode, true);
  assert.equal(app.twistTool.active, false, 'Entering Edit Mode deactivates Twist');
  assert.equal(find('#twist-tool').disabled, true);
  assert.equal(app.twistTool.canActivate(), false);
  app.mesh.toggleEditMode();

  // Sketch Mode / plane selection -> disabled
  app.selection.selectObject(cube1);
  app.twistTool.setActive(true);
  app.sketch.startPlaneSelection();
  assert.equal(app.twistTool.active, false, 'Starting Sketch plane selection deactivates Twist');
  assert.equal(find('#twist-tool').disabled, true);
  assert.equal(app.twistTool.canActivate(), false);
  app.sketch.cancelPlaneSelection();

  // Incompatible active AI/CAD operation -> disabled
  app.selection.selectObject(cube1);
  app.ai.aiBusy = true;
  app.ui.updateButtons();
  assert.equal(find('#twist-tool').disabled, true);
  app.ai.aiBusy = false;

  // Read-only project -> disabled
  app.readOnly = true;
  app.ui.updateButtons();
  assert.equal(find('#twist-tool').disabled, true);
  assert.equal(app.twistTool.canActivate(), false);
  assert.throws(() => app.modifiers.apply('twist', { axis: 'y', angle: 90 }, cube1));

  app.dispose();
});

test('Compatibility with Sketch solids, subsequent Bend/Taper/Skew/Edit Mode, and previously deformed/inset meshes', () => {
  const { app } = createEditorFixture();
  const cube = app.state.objects[0];
  app.selection.selectObject(cube);

  // 1. Twist -> Bend -> Taper -> Skew chain + Undo/Redo
  app.modifiers.apply('twist', { axis: 'y', angle: 120 }, cube);
  assertPrintable(cube, 'Twist 120°');

  app.modifiers.apply('bend', { axis: 'y', direction: 'x', angle: 35 }, cube);
  assertPrintable(cube, 'Twist then Bend');

  app.modifiers.apply('taper', { axis: 'y', end: 'positive', amount: -0.25 }, cube);
  assertPrintable(cube, 'Twist + Bend + Taper');

  app.modifiers.apply('skew', { axis: 'x', relativeTo: 'y', amount: 0.2 }, cube);
  assertPrintable(cube, 'Twist + Bend + Taper + Skew');

  // Edit Mode works on twisted/deformed mesh
  app.mesh.toggleEditMode();
  assert.equal(app.mesh.editMode, true);
  assert.ok(app.mesh.vertexMarkers.length > 0);
  app.mesh.toggleEditMode();

  // 2. Inset side face first (creates trapezoidal non-uniform border quads) -> Twist stays 100% watertight
  const cube2 = app.objects.addObject('Cube', { width: 4, height: 8, depth: 4 }, { x: 8, y: 0, z: 0 });
  app.selection.selectObject(cube2);
  app.mesh.toggleEditMode();
  app.mesh.setMeshSelectionMode('face');
  app.mesh.selectFaceByTriangle(0); // +X side face
  app.modifiers.beginPreview('inset');
  app.modifiers.preview({ face: app.mesh.selectedFaceIndex, amount: 0.35 });
  app.modifiers.endPreview(true);
  app.mesh.toggleEditMode();

  app.modifiers.apply('twist', { axis: 'y', angle: 180 }, cube2);
  assertPrintable(cube2, 'Inset side face then Twist 180° (watertight fallback)');

  // 3. Sketch-generated rectangular cuboid extruded along Y -> Twist 180° stays watertight
  const sketch = app.sketch.createSketch('XZ', { enter: true });
  app.sketch.mutateSketch(s => {
    const rectLines = buildToolGeometry('rect_2pt', [{ x: -10, y: -5 }, { x: 10, y: 5 }], {
      allocateId: () => s.allocateEntityId()
    });
    for (const line of rectLines) s.entities.push(line);
  });
  const { mesh: sketchSolid } = app.sketch.extrudeProfiles({ sketchId: sketch.id, distance: 40 });
  app.sketch.finishSketch();
  assert.ok(sketchSolid?.isMesh, 'Sketch solid created');
  app.selection.selectObject(sketchSolid);
  app.modifiers.apply('twist', { axis: 'y', angle: 180 }, sketchSolid);
  assertPrintable(sketchSolid, 'Sketch-generated solid twisted 180°');

  app.dispose();
});

test('Formi first-use guidance shows the exact Twist message once and persists seen state', () => {
  const storage = createMemoryStorage();
  const { app, find } = createEditorFixture({ storage });
  const cube = app.state.objects[0];
  app.selection.selectObject(cube);

  const expectedMessage =
    "Let's give your creation a twist! Choose an axis and drag the yellow handle to spin your shape into something magical.";
  assert.equal(MODE_GUIDES['tool:twist'][0].text, expectedMessage);

  // Dismiss initial object guide, then activate Twist
  app.ui.guide.dismiss();
  find('#twist-tool').emit('click');
  assert.equal(app.ui.guide.current?.key, 'tool:twist');
  assert.equal(app.ui.guide.text.textContent, expectedMessage);
  assert.equal(app.ui.guide.root.hidden, false);

  const seen = JSON.parse(storage.getItem(GUIDE_STORAGE_KEY));
  assert.ok(seen.includes('tool:twist'), 'tool:twist persisted in browser storage');

  // Exiting and re-activating Twist does not replay first-use guide automatically
  app.ui.guide.dismiss();
  find('#twist-tool').emit('click'); // exit
  find('#twist-tool').emit('click'); // re-activate
  assert.equal(app.ui.guide.current, null, 'Twist first-use guide does not repeat once seen');

  app.dispose();
});
