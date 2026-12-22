import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { EditorApp } from '../src/editor/EditorApp.js';
import { editorLayout } from '../src/editor/EditorLayout.js';
import {
  ALIGN_AXES,
  ALIGN_MODES,
  computeLocalPositionForWorldDelta,
  computePreciseWorldBounds
} from '../src/editor/AlignmentService.js';
import { AXIS_COLORS, formatHandleTooltip } from '../src/editor/AlignmentOverlay.js';
import { GUIDE_STORAGE_KEY, MODE_GUIDES } from '../src/editor/ModeGuide.js';
import { encodeBinarySTL, validateFor3DPrinting } from '../src/editor/ExportService.js';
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
    getBoundingClientRect() {
      if (this.id === 'viewport' || this.tagName === 'CANVAS') {
        return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
      }
      return { left: 960, top: 360, width: 140, height: 32, right: 1100, bottom: 392 };
    }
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
    addEventListener(type, fn, opts) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
      if (opts?.signal) {
        opts.signal.addEventListener('abort', () => this.removeEventListener(type, fn), { once: true });
      }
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
      const tag = /input|angle|hex|hue/.test(key)
        ? 'input'
        : /reference|axis|direction|end|relativeTo|space|mode|snap|projection/.test(key) && !/align-x-|align-y-|align-z-|distribute-/.test(key)
          ? 'select'
          : /tool|btn|apply|preview|ground|undo|redo|duplicate|delete|group|ungroup|add-|export|swatch|reset|align-x-|align-y-|align-z-|distribute-/.test(key)
            ? 'button'
            : 'div';
      const el = new MockElement(tag);
      el.id = key.slice(1);
      if (key === '#align-reference') el.value = 'selection';
      if (key === '#align-spacing-input') el.value = '5';
      if (key === '#align-spacing-axis') el.value = 'x';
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
    addEventListener(type, fn, opts) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
      if (opts?.signal) {
        opts.signal.addEventListener('abort', () => this.removeEventListener(type, fn), { once: true });
      }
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
    addEventListener(type, fn, opts) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
      if (opts?.signal) {
        opts.signal.addEventListener('abort', () => this.removeEventListener(type, fn), { once: true });
      }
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
        target: new THREE.Vector3(0, 0, 0),
        update() {},
        dispose() {}
      };
      const perspectiveCamera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
      perspectiveCamera.position.set(14, 10, 16);
      perspectiveCamera.lookAt(0, 0, 0);
      perspectiveCamera.updateMatrixWorld(true);
      const orthographicCamera = new THREE.OrthographicCamera(-12, 12, 9, -9, 0.1, 1000);
      orthographicCamera.position.set(14, 10, 16);
      orthographicCamera.lookAt(0, 0, 0);
      orthographicCamera.updateMatrixWorld(true);
      return {
        editor,
        scene: new THREE.Scene(),
        camera: perspectiveCamera,
        perspectiveCamera,
        orthographicCamera,
        orthoHeight: 18,
        renderer: { domElement, dispose() {}, forceContextLoss() {} },
        controls,
        transformControls,
        setup() {},
        start() {},
        resizeRenderer() {
          if (this.camera.isOrthographicCamera) {
            const half = this.orthoHeight / 2;
            const aspect = 800 / 600;
            this.camera.left = -half * aspect;
            this.camera.right = half * aspect;
            this.camera.top = half;
            this.camera.bottom = -half;
          }
          this.camera.updateProjectionMatrix();
        },
        clearReveal() {},
        dispose() {}
      };
    }
  });

  app.readOnly = readOnly;
  app.start();
  return { app, find, storage, win: globalThis.window };
}

function approx(actual, expected, eps = 1e-4, msg = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ? `${msg}: ` : ''}expected ${expected} ± ${eps}, got ${actual}`
  );
}

function worldBounds(obj, app = null) {
  return computePreciseWorldBounds(obj, {
    workflow: app?.workflow ?? null,
    modelObjects: app?.state?.objects ?? null
  });
}

function makeVerifiedBoxMeshData(sx = 10, sy = 10, sz = 10) {
  return {
    format: 'indexed-triangular-mesh',
    units: 'mm',
    up_axis: 'Z',
    vertices: [
      [0, 0, 0], [sx, 0, 0], [sx, sy, 0], [0, sy, 0],
      [0, 0, sz], [sx, 0, sz], [sx, sy, sz], [0, sy, sz]
    ],
    triangles: [
      [0, 2, 1], [0, 3, 2],
      [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4],
      [1, 2, 6], [1, 6, 5],
      [2, 3, 7], [2, 7, 6],
      [3, 0, 4], [3, 4, 7]
    ],
    geometry: { solid_count: 1, volume_mm3: sx * sy * sz, dimensions_mm: { x: sx, y: sy, z: sz } },
    mesh_validation: { success: true, checks: { watertight: true, valid_indices: true } }
  };
}

test('EditorLayout includes compact Align & Distribute inspector section and toolbar button without displacing Appearance', () => {
  const html = editorLayout();
  const appearancePos = html.indexOf('id="appearance-panel"');
  const shapeToolsPos = html.indexOf('id="shape-tools-panel"');
  const alignPanelPos = html.indexOf('id="align-panel"');

  assert.ok(appearancePos > 0);
  assert.ok(shapeToolsPos > appearancePos);
  assert.ok(alignPanelPos > shapeToolsPos, 'Align & Distribute panel should appear cleanly after Shape tools');

  for (const id of [
    'align-tool',
    'align-summary',
    'align-interactive-btn',
    'align-reference',
    'align-x-min', 'align-x-center', 'align-x-max',
    'align-y-min', 'align-y-center', 'align-y-max',
    'align-z-min', 'align-z-center', 'align-z-max',
    'distribute-centers-x', 'distribute-centers-y', 'distribute-centers-z',
    'distribute-gaps-x', 'distribute-gaps-y', 'distribute-gaps-z',
    'align-spacing-input', 'align-spacing-axis', 'align-spacing-preview', 'align-spacing-apply',
    'align-drop-ground',
    'align-status'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in EditorLayout`);
  }
});

test('All nine alignment operations in Selection Bounds mode align min/center/max accurately in world space', () => {
  const { app } = createEditorFixture();
  try {
    const a = app.state.objects[0]; // default Cube 2x2x2
    a.position.set(-4, 1, -3);
    a.scale.set(1, 1, 1); // width 2, height 2, depth 2 -> [-5..-3], [0..2], [-4..-2]

    const b = app.objects.addObject('Cube', { width: 4, height: 6, depth: 2 }, { x: 2, y: 5, z: 4 });
    // b bounds: x [0..4], y [2..8], z [3..5]
    const c = app.objects.addObject('Cube', { width: 6, height: 2, depth: 4 }, { x: 9, y: -2, z: -1 });
    // c bounds: x [6..12], y [-3..-1], z [-3..1]

    // Ensure Local gizmo space does not affect world-space alignment.
    app.viewport.transformControls.setSpace('local');
    app.selection.setSelection([a, b, c]);

    const initialPositions = [a, b, c].map(o => o.position.clone());
    const reset = () => {
      [a, b, c].forEach((o, i) => {
        o.position.copy(initialPositions[i]);
        o.updateMatrixWorld(true);
      });
      app.alignment.invalidateCache();
    };

    const initialSnapshot = app.alignment.captureSnapshot();
    const expectedBounds = initialSnapshot.combinedBounds.clone();
    const expectedCenter = expectedBounds.getCenter(new THREE.Vector3());

    for (const axis of ALIGN_AXES) {
      for (const mode of ALIGN_MODES) {
        reset();
        const result = app.alignment.align(axis, mode, { reference: 'selection' });
        assert.equal(result.ok, true);
        assert.equal(result.applied, true);

        const targetCoord = mode === 'min'
          ? expectedBounds.min[axis]
          : mode === 'max'
            ? expectedBounds.max[axis]
            : expectedCenter[axis];

        for (const obj of [a, b, c]) {
          const box = worldBounds(obj, app);
          const actualCoord = mode === 'min'
            ? box.min[axis]
            : mode === 'max'
              ? box.max[axis]
              : box.getCenter(new THREE.Vector3())[axis];
          approx(actualCoord, targetCoord, 1e-4, `selection align ${axis}:${mode}`);

          // Orthogonal axes must be untouched.
          for (const other of ALIGN_AXES) {
            if (other === axis) continue;
            approx(obj.position[other], initialPositions[[a, b, c].indexOf(obj)][other], 1e-5, `other axis ${other} unchanged`);
          }
        }
      }
    }
  } finally {
    app.dispose();
  }
});

test('Active Object reference mode keeps the last selected object stationary and aligns others to its boundary', () => {
  const { app } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    cube.position.set(-5, 3, -4);
    const sphere = app.objects.addObject('Sphere', { radius: 2 }, { x: 8, y: -2, z: 6 });
    const cylinder = app.objects.addObject('Cylinder', { radius: 1.5, height: 6 }, { x: 1, y: 4, z: 2 });

    // Last selected object (cylinder) is the Active Object anchor.
    app.selection.setSelection([cube, sphere, cylinder]);
    app.alignment.setReferenceMode('active');

    const anchorPosBefore = cylinder.position.clone();
    const anchorBoundsBefore = worldBounds(cylinder, app);
    const anchorCenterBefore = anchorBoundsBefore.getCenter(new THREE.Vector3());

    const r1 = app.alignment.align('x', 'max');
    assert.equal(r1.ok, true);
    assert.equal(r1.applied, true);
    assert.deepEqual(cylinder.position.toArray(), anchorPosBefore.toArray(), 'Active reference must remain stationary');
    approx(worldBounds(cube, app).max.x, anchorBoundsBefore.max.x, 1e-4);
    approx(worldBounds(sphere, app).max.x, anchorBoundsBefore.max.x, 1e-4);

    const r2 = app.alignment.align('y', 'center');
    assert.equal(r2.ok, true);
    assert.deepEqual(cylinder.position.toArray(), anchorPosBefore.toArray(), 'Active reference must remain stationary on Y');
    approx(worldBounds(cube, app).getCenter(new THREE.Vector3()).y, anchorCenterBefore.y, 1e-4);
    approx(worldBounds(sphere, app).getCenter(new THREE.Vector3()).y, anchorCenterBefore.y, 1e-4);

    const r3 = app.alignment.align('z', 'min');
    assert.equal(r3.ok, true);
    assert.deepEqual(cylinder.position.toArray(), anchorPosBefore.toArray(), 'Active reference must remain stationary on Z');
    approx(worldBounds(cube, app).min.z, anchorBoundsBefore.min.z, 1e-4);
    approx(worldBounds(sphere, app).min.z, anchorBoundsBefore.min.z, 1e-4);

    // Reference indicator is visible in Active mode without mutating material color.
    const origColorHex = cylinder.material.color.getHex();
    app.alignmentTool.setActive(true);
    assert.equal(app.alignmentOverlay.activeRefGroup.visible, true);
    assert.equal(cylinder.material.color.getHex(), origColorHex);
  } finally {
    app.dispose();
  }
});

test('Distribute Centers keeps outer objects fixed and spaces intermediate centers evenly (3+ objects)', () => {
  const { app } = createEditorFixture();
  try {
    const a = app.state.objects[0];
    a.position.set(0, 0, 0);
    const b = app.objects.addObject('Cube', { width: 4, height: 2, depth: 2 }, { x: 4, y: 2, z: 1 });
    const c = app.objects.addObject('Cube', { width: 2, height: 2, depth: 2 }, { x: 20, y: 12, z: 9 });
    const d = app.objects.addObject('Cube', { width: 6, height: 2, depth: 2 }, { x: 30, y: 6, z: -3 });

    // Require at least 3 objects.
    app.selection.setSelection([a, b]);
    assert.equal(app.alignment.canDistribute(), false);
    const rejected = app.alignment.distributeCenters('x');
    assert.equal(rejected.ok, false);

    app.selection.setSelection([c, a, d, b]); // intentionally unsorted selection order
    const res = app.alignment.distributeCenters('x');
    assert.equal(res.ok, true);
    assert.equal(res.applied, true);

    const centersX = [a, b, c, d]
      .map(o => worldBounds(o, app).getCenter(new THREE.Vector3()).x)
      .sort((u, v) => u - v);
    approx(centersX[0], 0, 1e-4, 'First object stays fixed');
    approx(centersX[1], 10, 1e-4);
    approx(centersX[2], 20, 1e-4);
    approx(centersX[3], 30, 1e-4, 'Last object stays fixed');
  } finally {
    app.dispose();
  }
});

test('Distribute Equal Gaps handles different widths accurately and rejects insufficient span cleanly', () => {
  const { app } = createEditorFixture();
  try {
    // 3 objects of widths 10, 20, 30 across span [0..90] -> total size 60 -> empty space 30 -> gap = 15 mm each.
    const a = app.objects.addObject('Cube', { width: 10, height: 4, depth: 4 }, { x: 5, y: 2, z: 0 });   // [0..10]
    const b = app.objects.addObject('Cube', { width: 20, height: 6, depth: 4 }, { x: 22, y: 3, z: 0 });  // [12..32]
    const c = app.objects.addObject('Cube', { width: 30, height: 8, depth: 4 }, { x: 75, y: 4, z: 0 });  // [60..90]

    app.selection.setSelection([a, b, c]);
    const res = app.alignment.distributeGaps('x');
    assert.equal(res.ok, true);
    assert.equal(res.applied, true);

    const ba = worldBounds(a, app);
    const bb = worldBounds(b, app);
    const bc = worldBounds(c, app);
    approx(ba.min.x, 0, 1e-4, 'Left outer boundary fixed');
    approx(bc.max.x, 90, 1e-4, 'Right outer boundary fixed');
    approx(bb.min.x - ba.max.x, 15, 1e-4, 'First gap is 15 mm');
    approx(bc.min.x - bb.max.x, 15, 1e-4, 'Second gap is 15 mm');

    // Insufficient span test: compress c so totalSpan = 50 < totalSize = 60.
    c.position.x = 35; // [20..50]
    c.updateMatrixWorld(true);
    app.alignment.invalidateCache();
    const beforeHistory = app.history.undoHistory.length;
    const posSnapshot = [a, b, c].map(o => o.position.toArray());

    const failed = app.alignment.distributeGaps('x');
    assert.equal(failed.ok, false);
    assert.equal(failed.code, 'insufficient-space');
    assert.match(failed.message, /Not enough space/i);
    assert.equal(app.history.undoHistory.length, beforeHistory, 'Rejected distribution must not create Undo entry');
    assert.deepEqual([a, b, c].map(o => o.position.toArray()), posSnapshot, 'Scene must stay unchanged on rejection');
  } finally {
    app.dispose();
  }
});

test('Custom Spacing (0 mm, 5 mm, 15 mm) arranges sequentially with deterministic tie-breaking, preview, and validation', () => {
  const { app, find } = createEditorFixture();
  try {
    // Test Scenario 3: widths 10 mm, 20 mm, 30 mm with 5 mm custom spacing along X -> total width 70 mm.
    const a = app.objects.addObject('Cube', { width: 10, height: 4, depth: 4 }, { x: 5, y: 2, z: 0 });
    const b = app.objects.addObject('Cube', { width: 20, height: 4, depth: 4 }, { x: 40, y: 2, z: 0 });
    const c = app.objects.addObject('Cube', { width: 30, height: 4, depth: 4 }, { x: 100, y: 2, z: 0 });

    app.selection.setSelection([a, b, c]);

    // Preview before applying does not mutate scene or history.
    const historyBefore = app.history.undoHistory.length;
    const bPosBefore = b.position.clone();
    const previewPlan = app.alignmentTool.setCustomSpacingPreview('x', 5);
    assert.equal(previewPlan.ok, true);
    assert.equal(app.alignmentOverlay.previewActive, true);
    assert.ok(app.alignmentOverlay.getGhostMeshCount() >= 2, 'Ghost previews should render for moved objects');
    assert.deepEqual(b.position.toArray(), bPosBefore.toArray(), 'Preview must not mutate scene');
    assert.equal(app.history.undoHistory.length, historyBefore, 'Preview must not add Undo entry');

    // Apply 5 mm via UI controls.
    find('#align-spacing-input').value = '5';
    find('#align-spacing-axis').value = 'x';
    find('#align-spacing-apply').emit('click');

    const ba = worldBounds(a, app);
    const bb = worldBounds(b, app);
    const bc = worldBounds(c, app);
    approx(ba.min.x, 0, 1e-4, 'First object stays fixed');
    approx(bb.min.x - ba.max.x, 5, 1e-4, 'Gap 1 is exactly 5 mm');
    approx(bc.min.x - bb.max.x, 5, 1e-4, 'Gap 2 is exactly 5 mm');
    approx(bc.max.x - ba.min.x, 70, 1e-4, 'Combined width is exactly 70 mm');

    // Zero spacing places objects directly adjacent (combined width 60 mm).
    const r0 = app.alignment.applyCustomSpacing('x', 0);
    assert.equal(r0.ok, true);
    approx(worldBounds(b, app).min.x - worldBounds(a, app).max.x, 0, 1e-4);
    approx(worldBounds(c, app).min.x - worldBounds(b, app).max.x, 0, 1e-4);
    approx(worldBounds(c, app).max.x - worldBounds(a, app).min.x, 60, 1e-4);

    // 15 mm spacing along Z with shared Z centers -> deterministic ordering by editorId.
    a.position.set(0, 2, 0);
    b.position.set(0, 2, 0);
    c.position.set(0, 2, 0);
    app.viewport.scene.updateMatrixWorld(true);
    app.alignment.invalidateCache();
    const r15 = app.alignment.applyCustomSpacing('z', 15);
    assert.equal(r15.ok, true);
    approx(worldBounds(b, app).min.z - worldBounds(a, app).max.z, 15, 1e-4);
    approx(worldBounds(c, app).min.z - worldBounds(b, app).max.z, 15, 1e-4);

    // Reject negative, NaN, and Infinity values.
    const histCount = app.history.undoHistory.length;
    for (const bad of [-1, -0.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 'abc']) {
      const rejected = app.alignment.applyCustomSpacing('x', bad);
      assert.equal(rejected.ok, false, `Should reject invalid spacing ${String(bad)}`);
    }
    assert.equal(app.history.undoHistory.length, histCount);
  } finally {
    app.dispose();
  }
});

test('Drop to Ground works for single object, multiple objects, rotated/scaled, and twisted/deformed meshes', () => {
  const { app } = createEditorFixture();
  try {
    // 1. Single rotated + twisted rectangular prism hovering above the grid (Test Scenario 4).
    const bar = app.objects.addObject('Cube', { width: 4, height: 12, depth: 2 }, { x: 3, y: 15, z: -2 });
    app.selection.selectObject(bar);
    app.modifiers.apply('twist', { axis: 'y', angle: 90 }, bar);
    bar.rotation.set(THREE.MathUtils.degToRad(35), THREE.MathUtils.degToRad(20), THREE.MathUtils.degToRad(40));
    bar.updateMatrixWorld(true);

    const rotBefore = bar.rotation.toArray();
    const scaleBefore = bar.scale.toArray();
    const xBefore = bar.position.x;
    const zBefore = bar.position.z;

    assert.equal(app.alignment.canDropToGround(), true, 'Drop to Ground works on a single object');
    const resSingle = app.alignment.dropToGround();
    assert.equal(resSingle.ok, true);
    assert.equal(resSingle.applied, true);

    // Verify exact lowest world vertex touches Y = 0 within numerical tolerance.
    const posAttr = bar.geometry.getAttribute('position');
    let lowestVertexY = Infinity;
    const v = new THREE.Vector3();
    bar.updateWorldMatrix(true, false);
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(bar.matrixWorld);
      if (v.y < lowestVertexY) lowestVertexY = v.y;
    }
    approx(lowestVertexY, 0, 1e-4, 'Lowest world vertex of rotated+twisted bar must touch Y = 0');
    approx(bar.position.x, xBefore, 1e-5, 'X preserved');
    approx(bar.position.z, zBefore, 1e-5, 'Z preserved');
    assert.deepEqual(bar.rotation.toArray(), rotBefore, 'Rotation preserved');
    assert.deepEqual(bar.scale.toArray(), scaleBefore, 'Scale preserved');

    // 2. Multiple objects (one below ground, one above ground, one CADSolid, one bent mesh) grounded independently.
    const below = app.objects.addObject('Sphere', { radius: 2 }, { x: -5, y: -7, z: 1 });
    const cad = app.objects.addCADSolid(makeVerifiedBoxMeshData(6, 4, 8));
    cad.position.set(10, 9, 3);
    const bent = app.objects.addObject('Cube', { width: 2, height: 8, depth: 2 }, { x: 0, y: 11, z: 6 });
    app.selection.selectObject(bent);
    app.modifiers.apply('bend', { axis: 'y', direction: 'x', angle: 45 }, bent);

    app.selection.setSelection([below, cad, bent]);
    const histBefore = app.history.undoHistory.length;
    const resMulti = app.alignment.dropToGround();
    assert.equal(resMulti.ok, true);
    assert.equal(app.history.undoHistory.length, histBefore + 1, 'Multi-object ground creates exactly 1 Undo entry');

    for (const obj of [below, cad, bent]) {
      approx(worldBounds(obj, app).min.y, 0, 1e-4, `${obj.name} grounded independently to Y = 0`);
    }
  } finally {
    app.dispose();
  }
});

test('Groups align, distribute, and ground as rigid units preserving internal layout and colors', () => {
  const { app } = createEditorFixture();
  try {
    const childA = app.objects.addObject('Cube', { width: 2, height: 2, depth: 2 }, { x: 0, y: 5, z: 0 });
    app.selection.selectObject(childA);
    app.appearance.applyColor('#E63946');

    const childB = app.objects.addObject('Sphere', { radius: 1 }, { x: 4, y: 7, z: 2 });
    app.selection.selectObject(childB);
    app.appearance.applyColor('#3A86FF');

    app.selection.setSelection([childA, childB]);
    app.workflow.group();
    const group = app.state.selectedObject;
    assert.equal(group.isGroup, true);

    const relOffsetBefore = childB.position.clone().sub(childA.position);
    const colorA = childA.material.color.getHex();
    const colorB = childB.material.color.getHex();

    const other = app.objects.addObject('Cube', { width: 4, height: 4, depth: 4 }, { x: -10, y: 2, z: -5 });
    app.selection.setSelection([group, other]);

    const res = app.alignment.align('y', 'min');
    assert.equal(res.ok, true);
    approx(worldBounds(group, app).min.y, worldBounds(other, app).min.y, 1e-4);

    // Internal arrangement and colors untouched.
    const relOffsetAfter = childB.position.clone().sub(childA.position);
    approx(relOffsetAfter.distanceTo(relOffsetBefore), 0, 1e-5, 'Internal group child arrangement unchanged');
    assert.equal(childA.material.color.getHex(), colorA, 'Child A color preserved');
    assert.equal(childB.material.color.getHex(), colorB, 'Child B color preserved');

    // Drop group to ground.
    app.selection.selectObject(group);
    app.alignment.dropToGround();
    approx(worldBounds(group, app).min.y, 0, 1e-4, 'Group grounded as one rigid unit');
    approx(childB.position.clone().sub(childA.position).distanceTo(relOffsetBefore), 0, 1e-5);
  } finally {
    app.dispose();
  }
});

test('Parent-local coordinate conversion accurately applies world-space delta under rotated, scaled parents', () => {
  const parent = new THREE.Group();
  parent.position.set(10, -4, 7);
  parent.rotation.set(0.35, 1.15, -0.5);
  parent.scale.set(2, 0.5, 3);

  const child = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshStandardMaterial({ color: 0x00ff88 })
  );
  child.position.set(1.5, -2, 0.75);
  child.rotation.set(0.2, -0.4, 0.6);
  parent.add(child);
  parent.updateMatrixWorld(true);

  const beforeBounds = computePreciseWorldBounds(child);
  const deltaWorld = new THREE.Vector3(-6.25, 4.75, 2.5);
  const nextLocal = computeLocalPositionForWorldDelta(child, deltaWorld);
  assert.ok(nextLocal);

  child.position.copy(nextLocal);
  parent.updateMatrixWorld(true);
  const afterBounds = computePreciseWorldBounds(child);

  approx(afterBounds.min.x - beforeBounds.min.x, deltaWorld.x, 1e-4);
  approx(afterBounds.min.y - beforeBounds.min.y, deltaWorld.y, 1e-4);
  approx(afterBounds.min.z - beforeBounds.min.z, deltaWorld.z, 1e-4);
  approx(afterBounds.max.x - beforeBounds.max.x, deltaWorld.x, 1e-4);
  approx(afterBounds.max.y - beforeBounds.max.y, deltaWorld.y, 1e-4);
  approx(afterBounds.max.z - beforeBounds.max.z, deltaWorld.z, 1e-4);

  child.geometry.dispose();
  child.material.dispose();
});

test('Locked, hidden, read-only, Edit Mode, Sketch Mode, and busy operations restrict Align & Distribute safely', () => {
  const { app } = createEditorFixture();
  try {
    const a = app.state.objects[0];
    a.position.set(-4, 4, 0);
    const b = app.objects.addObject('Cube', { width: 2, height: 2, depth: 2 }, { x: 4, y: 8, z: 0 });
    const c = app.objects.addObject('Cube', { width: 2, height: 2, depth: 2 }, { x: 10, y: 12, z: 0 });

    // Group with a locked child cannot be aligned or grounded.
    app.selection.setSelection([b, c]);
    app.workflow.group();
    const group = app.state.selectedObject;
    b.userData.locked = true;
    app.selection.setSelection([a, group]);

    const aPos = a.position.toArray();
    const gPos = group.position.toArray();
    assert.equal(app.alignment.canAlign(), false);
    assert.equal(app.alignment.canDropToGround(), false);
    assert.equal(app.alignment.align('x', 'min').ok, false);
    assert.deepEqual(a.position.toArray(), aPos);
    assert.deepEqual(group.position.toArray(), gPos);

    // Unlock child, hide child -> still blocked.
    b.userData.locked = false;
    b.visible = false;
    assert.equal(app.alignment.canAlign(), false);
    assert.equal(app.alignment.align('x', 'min').ok, false);

    // Restore visibility -> eligible again.
    b.visible = true;
    assert.equal(app.alignment.canAlign(), true);

    // Duplicate parent + child in selection never double-processes child.
    const inspected = app.alignment.inspectSelection([group, b, a]);
    assert.equal(inspected.eligible.length, 2);
    assert.ok(!inspected.eligible.includes(b), 'Child should be deduplicated when parent group is included');

    // Read-only disables all operations.
    app.readOnly = true;
    assert.equal(app.alignment.canAlign(), false);
    assert.equal(app.alignment.canDropToGround(), false);
    assert.equal(app.alignment.dropToGround().ok, false);
    app.readOnly = false;

    // Edit Mode disables operations.
    app.selection.selectObject(a);
    app.mesh.toggleEditMode();
    assert.equal(app.alignment.canDropToGround(), false);
    app.mesh.toggleEditMode();

    // Sketch Mode & planeSelectionMode disable operations.
    app.selection.setSelection([a, group]);
    app.sketch.planeSelectionMode = true;
    assert.equal(app.alignment.canAlign(), false);
    app.sketch.planeSelectionMode = false;

    app.sketch.sketchMode = true;
    assert.equal(app.alignment.canAlign(), false);
    app.sketch.sketchMode = false;

    // Active gizmo drag or modifier transaction disables operations.
    app.viewport.transformControls.dragging = true;
    assert.equal(app.alignment.canAlign(), false);
    app.viewport.transformControls.dragging = false;

    app.modifiers.transaction = { name: 'twist' };
    assert.equal(app.alignment.canAlign(), false);
    app.modifiers.transaction = null;

    assert.equal(app.alignment.canAlign(), true);
  } finally {
    app.dispose();
  }
});

test('Interactive Align tool: 9 viewport handles, hover ghost preview, cancel via Escape, persist after commit, gizmo restore, Undo/Redo, and no-op', () => {
  const { app, win } = createEditorFixture();
  try {
    const a = app.state.objects[0];
    a.position.set(-5, 3, -2);
    app.selection.selectObject(a);
    app.appearance.applyColor('#E63946');

    const b = app.objects.addObject('Cube', { width: 4, height: 4, depth: 2 }, { x: 2, y: 7, z: 3 });
    app.selection.selectObject(b);
    app.appearance.applyColor('#3A86FF');

    const c = app.objects.addObject('Cube', { width: 2, height: 6, depth: 4 }, { x: 8, y: 1, z: -4 });
    app.selection.selectObject(c);
    app.appearance.applyColor('#FCBF49');

    app.selection.setSelection([a, b, c]);
    assert.ok(app.viewport.transformControls.object === app.selection.pivot, 'Multi-selection pivot attached before Align');

    // Activate Interactive Align.
    assert.equal(app.alignmentTool.setActive(true), true);
    assert.equal(app.alignmentTool.active, true);
    assert.equal(app.viewport.transformControls.object, null, 'Transform gizmo hidden while interactive Align is active');
    assert.equal(app.alignmentOverlay.handles.size, 9, 'All 9 alignment handles must exist');
    assert.equal(app.alignmentOverlay.getHandleMeshes().length, 9);
    assert.equal(app.alignmentOverlay.handlesVisible, true);

    // Verify tooltips and XYZ axis color conventions.
    assert.equal(AXIS_COLORS.x.css, '#d86e6a');
    assert.equal(AXIS_COLORS.y.css, '#5cb08c');
    assert.equal(AXIS_COLORS.z.css, '#6aa0db');
    assert.match(formatHandleTooltip({ axis: 'y', mode: 'min', reference: 'selection' }), /Align Minimum Y/i);

    // Hovering a handle creates ghost preview without modifying scene or Undo history.
    const histBeforeHover = app.history.undoHistory.length;
    const origPositions = [a, b, c].map(o => o.position.clone());
    assert.equal(app.alignmentTool.hoverHandle('y', 'min'), true);
    assert.equal(app.alignmentOverlay.previewActive, true);
    assert.ok(app.alignmentOverlay.getGhostMeshCount() >= 2);
    assert.equal(app.history.undoHistory.length, histBeforeHover, 'Hover preview must not create Undo entry');
    [a, b, c].forEach((o, i) => assert.deepEqual(o.position.toArray(), origPositions[i].toArray()));

    // Moving away cancels preview cleanly.
    app.alignmentTool.unhoverHandle();
    assert.equal(app.alignmentOverlay.previewActive, false);
    assert.equal(app.alignmentOverlay.getGhostMeshCount(), 0);
    assert.equal(app.history.undoHistory.length, histBeforeHover);

    // Clicking Align Minimum Y commits in 1 Undo entry AND keeps Align tool active for next axis.
    const commitRes = app.alignmentTool.clickHandle('y', 'min');
    assert.equal(commitRes.ok, true);
    assert.equal(commitRes.applied, true);
    assert.equal(app.history.undoHistory.length, histBeforeHover + 1, 'Alignment commits as exactly 1 Undo entry');
    assert.equal(app.alignmentTool.active, true, 'Align tool remains active after committing');

    const minY = worldBounds(c, app).min.y;
    approx(worldBounds(a, app).min.y, minY, 1e-4);
    approx(worldBounds(b, app).min.y, minY, 1e-4);

    // Re-applying Align Minimum Y is a no-op and adds ZERO Undo entries.
    const noOpRes = app.alignmentTool.clickHandle('y', 'min');
    assert.equal(noOpRes.ok, true);
    assert.equal(noOpRes.noOp, true);
    assert.equal(app.history.undoHistory.length, histBeforeHover + 1, 'No-op must not create Undo entry');

    // Escape cancels any preview and exits Align tool, restoring multi-selection transform gizmo!
    app.alignmentTool.hoverHandle('x', 'center');
    win.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      code: 'Escape',
      target: globalThis.document.body,
      preventDefault() {},
      stopImmediatePropagation() {}
    });
    assert.equal(app.alignmentTool.active, false);
    assert.equal(app.alignmentOverlay.handlesVisible, false);
    assert.equal(app.alignmentOverlay.previewActive, false);
    assert.equal(app.viewport.transformControls.object, app.selection.pivot, 'Transform gizmo restored after exiting Align');

    // Verify Undo restores exact original positions & Redo restores aligned positions & colors stay intact.
    const alignedPositions = [a, b, c].map(o => o.position.toArray());
    app.history.undo();
    const afterUndo = app.state.objects.slice(0, 3);
    afterUndo.forEach((o, i) => {
      approx(o.position.x, origPositions[i].x, 1e-4);
      approx(o.position.y, origPositions[i].y, 1e-4);
      approx(o.position.z, origPositions[i].z, 1e-4);
    });
    assert.equal(afterUndo[0].material.color.getHex(), 0xe63946);
    assert.equal(afterUndo[1].material.color.getHex(), 0x3a86ff);
    assert.equal(afterUndo[2].material.color.getHex(), 0xfcbf49);

    app.history.redo();
    const afterRedo = app.state.objects.slice(0, 3);
    afterRedo.forEach((o, i) => {
      approx(o.position.x, alignedPositions[i][0], 1e-4);
      approx(o.position.y, alignedPositions[i][1], 1e-4);
      approx(o.position.z, alignedPositions[i][2], 1e-4);
    });
    assert.equal(app.state.selectedObjects.length, 3, 'Selection preserved across Undo/Redo');
  } finally {
    app.dispose();
  }
});

test('Perspective and Orthographic camera hit-testing works on viewport handles and updates screen-space scale', () => {
  const { app } = createEditorFixture();
  try {
    const a = app.state.objects[0];
    a.position.set(-4, 0, -2);
    const b = app.objects.addObject('Cube', { width: 2, height: 4, depth: 2 }, { x: 4, y: 2, z: 3 });
    app.selection.setSelection([a, b]);
    app.alignmentTool.setActive(true);

    const projectToClient = worldPos => {
      const p = worldPos.clone().project(app.viewport.camera);
      return {
        x: (p.x + 1) * 0.5 * 800,
        y: (1 - p.y) * 0.5 * 600
      };
    };

    // Perspective camera hit test
    app.alignmentOverlay.update();
    const handleXMax = app.alignmentOverlay.getHandleByKey('x:max');
    const ptPersp = projectToClient(handleXMax.worldPos);
    const hitPersp = app.alignmentTool.hitTestHandle(ptPersp.x, ptPersp.y);
    assert.equal(hitPersp?.key, 'x:max', 'Should hit x:max handle in Perspective camera');

    // Switch to Orthographic camera and verify handle hit test still succeeds.
    app.views.setProjection('orthographic');
    app.alignmentOverlay.update();
    const ptOrtho = projectToClient(handleXMax.worldPos);
    const hitOrtho = app.alignmentTool.hitTestHandle(ptOrtho.x, ptOrtho.y);
    assert.equal(hitOrtho?.key, 'x:max', 'Should hit x:max handle in Orthographic camera');
  } finally {
    app.dispose();
  }
});

test('Temporary handles and ghost previews are completely excluded from Outliner, SceneSerializer, and STL export', () => {
  const { app } = createEditorFixture();
  try {
    const a = app.state.objects[0];
    a.position.set(-3, 2, 0);
    const b = app.objects.addObject('Cube', { width: 2, height: 2, depth: 2 }, { x: 5, y: 6, z: 0 });
    app.selection.setSelection([a, b]);

    // Baseline STL export before activating Align or preview.
    const baseValidation = validateFor3DPrinting(app.state.selectedObjects);
    assert.equal(baseValidation.printable, true);

    // Activate Interactive Align AND hover preview so overlay + ghosts are live in viewport.scene.
    app.alignmentTool.setActive(true);
    app.alignmentTool.hoverHandle('y', 'min');
    assert.equal(app.alignmentOverlay.root.parent, app.viewport.scene);
    assert.ok(app.alignmentOverlay.getGhostMeshCount() > 0);

    // Outliner & state.objects must NOT contain any alignment helpers or ghosts.
    assert.equal(app.state.objects.length, 2);
    assert.ok(app.state.objects.every(o => !o.userData?.isAlignmentHelper && !o.userData?.isGhostPreview));

    // STL export must produce identical triangle count & watertight result while overlay & preview are active.
    const duringPreview = app.exporter.exportSTL();
    assert.equal(duringPreview.validation.printable, true);
    assert.equal(duringPreview.validation.metrics.triangle_count, baseValidation.metrics.triangle_count);
    assert.ok(encodeBinarySTL(duringPreview.validation.triangles).byteLength === 84 + baseValidation.metrics.triangle_count * 50);

    // Commit alignment, serialize scene, restore scene -> aligned positions persist, zero helpers serialized.
    app.alignmentTool.clickHandle('y', 'min');
    const alignedY = b.position.y;
    const snapshot = serializeScene(app);
    validateScene(snapshot);
    assert.equal(snapshot.objects.length, 2);

    const { app: app2 } = createEditorFixture();
    try {
      restoreScene(app2, snapshot);
      assert.equal(app2.state.objects.length, 2);
      approx(app2.state.objects[1].position.y, alignedY, 1e-4, 'Restored scene preserves aligned position');
    } finally {
      app2.dispose();
    }
  } finally {
    app.dispose();
  }
});

test('Sketch-generated solids align and ground accurately without modifying geometry', () => {
  const { app } = createEditorFixture();
  try {
    const sketch = app.sketch.createSketch('XZ', { enter: true });
    app.sketch.mutateSketch(s => {
      const rectLines = buildToolGeometry('rect_2pt', [{ x: -4, y: -3 }, { x: 4, y: 3 }], {
        allocateId: () => s.allocateEntityId()
      });
      for (const line of rectLines) s.entities.push(line);
    });
    const { mesh: solid } = app.sketch.extrudeProfiles({ sketchId: sketch.id, distance: 6 });
    app.sketch.finishSketch();
    assert.ok(solid?.isMesh);
    solid.position.y = 14;
    solid.updateMatrixWorld(true);

    app.selection.selectObject(solid);
    const vertCountBefore = solid.geometry.getAttribute('position').count;
    const res = app.alignment.dropToGround();
    assert.equal(res.ok, true);
    approx(worldBounds(solid, app).min.y, 0, 1e-4, 'Sketch solid grounded to Y = 0');
    assert.equal(solid.geometry.getAttribute('position').count, vertCountBefore, 'Geometry untouched');
  } finally {
    app.dispose();
  }
});

test('Formi first-use guidance displays exact Align and Distribute messages once and persists seen keys', () => {
  const storage = createMemoryStorage();
  const { app, find } = createEditorFixture({ storage });
  try {
    assert.equal(
      MODE_GUIDES['tool:align'][0].text,
      "Let's get everything in place! Hover over an alignment point to preview the result, then click to line up your objects."
    );
    assert.equal(
      MODE_GUIDES.distribute[0].text,
      'Need a little more space? Arrange your objects evenly or choose the exact distance between them.'
    );

    const a = app.state.objects[0];
    a.position.set(-4, 0, 0);
    const b = app.objects.addObject('Cube', { width: 2, height: 2, depth: 2 }, { x: 4, y: 0, z: 0 });
    const c = app.objects.addObject('Cube', { width: 2, height: 2, depth: 2 }, { x: 12, y: 0, z: 0 });
    app.selection.setSelection([a, b, c]);

    // Dismiss initial Object Mode tip if shown.
    app.ui.guide.dismiss();

    // Activate Align -> Formi shows exact Align tip once.
    app.alignmentTool.setActive(true);
    assert.equal(app.ui.guide.current?.key, 'tool:align');
    assert.equal(
      app.ui.guide.text.textContent,
      "Let's get everything in place! Hover over an alignment point to preview the result, then click to line up your objects."
    );
    const seenAfterAlign = JSON.parse(storage.getItem(GUIDE_STORAGE_KEY));
    assert.ok(seenAfterAlign.includes('tool:align'));

    // Re-activating Align does not repeat the first-use tip.
    app.ui.guide.dismiss();
    app.alignmentTool.setActive(false);
    app.alignmentTool.setActive(true);
    assert.equal(app.ui.guide.current, null);

    // Interacting with Distribute controls triggers exact Distribute tip once.
    find('#align-distribute-group').emit('pointerdown');
    assert.equal(app.ui.guide.current?.key, 'distribute');
    assert.equal(
      app.ui.guide.text.textContent,
      'Need a little more space? Arrange your objects evenly or choose the exact distance between them.'
    );
    const seenAfterDist = JSON.parse(storage.getItem(GUIDE_STORAGE_KEY));
    assert.ok(seenAfterDist.includes('distribute'));

    app.ui.guide.dismiss();
    find('#align-distribute-group').emit('pointerdown');
    assert.equal(app.ui.guide.current, null);
  } finally {
    app.dispose();
  }
});
