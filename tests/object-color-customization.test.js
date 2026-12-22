import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { EditorApp } from '../src/editor/EditorApp.js';
import { editorLayout } from '../src/editor/EditorLayout.js';
import {
  MAX_RECENT_COLORS,
  PRESET_COLORS,
  RECENT_COLORS_STORAGE_KEY,
  hexToHsv,
  hsvToHex,
  normalizeHex
} from '../src/editor/AppearanceService.js';
import { GUIDE_STORAGE_KEY, MODE_GUIDES } from '../src/editor/ModeGuide.js';
import { encodeBinarySTL, validateFor3DPrinting } from '../src/editor/ExportService.js';
import { restoreScene, serializeScene, validateScene } from '../src/services/SceneSerializer.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: key => { store.delete(key); },
    dump: () => Object.fromEntries(store.entries())
  };
}

function createEditorFixture({ storage = createMemoryStorage(), readOnly = false } = {}) {
  const elements = new Map();

  class MockElement {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.style = {
        setProperty(name, value) { this[name] = value; }
      };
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
    getBoundingClientRect() { return { left: 100, top: 100, width: 200, height: 100, right: 300, bottom: 200 }; }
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
    closest(selector) {
      if (selector === '#appearance-panel' && this.id === 'appearance-panel') return this;
      return this.parentElement?.closest?.(selector) ?? null;
    }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter(item => item !== fn);
    }
    emit(type, event = {}) {
      for (const fn of [...(this.listeners[type] ?? [])]) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...event });
    }
  }

  const find = selector => {
    const key = selector.startsWith('#') ? selector : `#${selector}`;
    if (!elements.has(key)) {
      const el = new MockElement(key.includes('input') || key.includes('hex') || key.includes('hue') ? 'input' : 'div');
      el.id = key.slice(1);
      elements.set(key, el);
    }
    return elements.get(key);
  };

  class MockTransformControls {
    dragging = false;
    axis = null;
    mode = 'translate';
    space = 'world';
    listeners = {};
    object = null;
    attach(object) { this.object = object; }
    detach() { this.object = null; }
    setMode(mode) { this.mode = mode; }
    getMode() { return this.mode; }
    pointerUp() { this.dragging = false; }
    setTranslationSnap(v) { this.translationSnap = v; }
    setRotationSnap(v) { this.rotationSnap = v; }
    setScaleSnap(v) { this.scaleSnap = v; }
    setSpace(v) { this.space = v; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    removeEventListener() {}
  }

  const winListeners = {};
  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  globalThis.document = {
    body: new MockElement('body'),
    documentElement: { dataset: { theme: 'dark' } },
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    querySelector: find,
    getElementById: id => find(`#${id}`),
    createElement: tag => new MockElement(tag)
  };
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    localStorage: storage,
    getComputedStyle: () => ({ overflowX: 'visible', overflowY: 'visible' }),
    addEventListener(name, fn) {
      if (!winListeners[name]) winListeners[name] = [];
      winListeners[name].push(fn);
    },
    removeEventListener(name, fn) {
      if (!winListeners[name]) return;
      winListeners[name] = winListeners[name].filter(item => item !== fn);
    },
    emit(name, event = {}) {
      for (const fn of [...(winListeners[name] ?? [])]) {
        fn({ target: globalThis.document.body, preventDefault() {}, stopPropagation() {}, ...event });
      }
    }
  };

  const app = new EditorApp({
    createViewport: editor => {
      const camera = new THREE.PerspectiveCamera(75, 800 / 600, 0.1, 1000);
      const canvas = new MockElement('canvas');
      return {
        scene: new THREE.Scene(),
        camera,
        perspectiveCamera: camera,
        orthographicCamera: new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1000),
        orthoHeight: 10,
        renderer: { domElement: canvas },
        transformControls: new MockTransformControls(),
        controls: { enabled: true, target: new THREE.Vector3(), update() {} },
        setup() {
          editor.ui.viewport = find('#viewport');
          editor.ui.outliner = find('#outliner');
          editor.ui.properties = find('#properties');
        },
        resizeRenderer() {},
        start() {}
      };
    }
  });

  app.readOnly = readOnly;
  app.start();
  return { app, find, storage, win: globalThis.window };
}

function makeVerifiedBoxMeshData() {
  return {
    format: 'indexed-triangular-mesh',
    units: 'mm',
    up_axis: 'Z',
    vertices: [
      [0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0],
      [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]
    ],
    triangles: [
      [0, 2, 1], [0, 3, 2],
      [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4],
      [1, 2, 6], [1, 6, 5],
      [2, 3, 7], [2, 7, 6],
      [3, 0, 4], [3, 4, 7]
    ],
    geometry: { solid_count: 1, volume_mm3: 1000, dimensions_mm: { x: 10, y: 10, z: 10 } },
    mesh_validation: { success: true, checks: { watertight: true, valid_indices: true } }
  };
}

test('Appearance section layout sits directly below Object transform with all required controls', () => {
  const html = editorLayout();
  const transformPos = html.indexOf('id="transform-title"');
  const appearancePos = html.indexOf('id="appearance-panel"');
  const shapeToolsPos = html.indexOf('id="shape-tools-panel"');

  assert.ok(transformPos > 0);
  assert.ok(appearancePos > transformPos, 'Appearance must appear after Object transform');
  assert.ok(shapeToolsPos > appearancePos, 'Appearance must appear before Shape tools');

  for (const id of [
    'appearance-summary',
    'appearance-swatch',
    'appearance-hex',
    'appearance-picker',
    'appearance-sv-pad',
    'appearance-hue',
    'appearance-apply',
    'appearance-cancel',
    'appearance-presets',
    'appearance-recent',
    'appearance-reset'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in EditorLayout`);
  }
  assert.equal(PRESET_COLORS.length, 12);
});

test('color normalization and HSV round-trip helpers validate cleanly', () => {
  assert.equal(normalizeHex('#00ff88'), '#00FF88');
  assert.equal(normalizeHex('3a86ff'), '#3A86FF');
  assert.equal(normalizeHex('#f50'), '#FF5500');
  assert.equal(normalizeHex(0xe63946), '#E63946');
  assert.equal(normalizeHex(new THREE.Color(0x6366f1)), '#6366F1');

  for (const invalid of ['', 'red', '#12', '#12345', '#1234567', '#GGGGGG', -1, 0x1000000, NaN, null, undefined]) {
    assert.equal(normalizeHex(invalid), null);
  }

  for (const preset of PRESET_COLORS) {
    const hsv = hexToHsv(preset.hex);
    assert.equal(hsvToHex(hsv.h, hsv.s, hsv.v), preset.hex);
  }
});

test('independent object colors keep materials isolated across all editable mesh types', async () => {
  const { app } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    const sphere = app.objects.addObject('Sphere');
    const cylinder = app.objects.addObject('Cylinder');
    const cadSolid = app.objects.addCADSolid(makeVerifiedBoxMeshData());

    // Sketch-generated solid
    const sketch = app.sketch.createSketch('XZ', { enter: true });
    sketch.addEntity({ type: 'circle', cx: 0, cy: 0, r: 6 });
    app.sketch.recomputeProfiles(sketch);
    const { mesh: sketchSolid } = app.sketch.extrudeProfiles({ sketchId: sketch.id, distance: 10 });

    // OpenSCAD-generated object (via ScadDesignService)
    const { ScadDesignService } = await import('../src/editor/ScadDesignService.js');
    const scadService = new ScadDesignService(app);
    const scadDesign = {
      schemaVersion: 1,
      id: 'b26ba7a3-1bf5-4aaa-9a49-daf2a5c7c240',
      language: 'openscad',
      version: 1,
      name: 'Bracket',
      source: 'cube([10,10,10]);',
      parameters: [],
      components: [{ id: 'body', name: 'SCAD Body', source: 'cube([10,10,10]);', transform: { translation: [0, 0, 0], rotation: [0, 0, 0] } }]
    };
    const scadEntry = scadService.apply(
      { design: scadDesign, components: [{ id: 'body', mesh: makeVerifiedBoxMeshData() }] },
      scadDesign,
      null,
      null
    );
    const scadSolid = app.state.objects.find(o => o.userData.editorId === scadEntry.links[0].objectId);
    assert.ok(scadSolid?.isMesh);

    const colorMap = [
      [cube, '#E63946'],
      [sphere, '#3A86FF'],
      [cylinder, '#FCBF49'],
      [cadSolid, '#9B5DE5'],
      [sketchSolid, '#2A9D8F'],
      [scadSolid, '#F77F00']
    ];

    for (const [obj, hex] of colorMap) {
      app.selection.selectObject(obj);
      assert.equal(app.appearance.applyColor(hex), true);
    }

    for (const [obj, hex] of colorMap) {
      assert.equal(normalizeHex(obj.material.color), hex, `${obj.name} kept its independent color`);
    }

    // Regenerating the OpenSCAD component in place preserves its customized color.
    const expected = scadService.regenerationState(scadEntry, false);
    const updatedMesh = makeVerifiedBoxMeshData();
    updatedMesh.vertices = updatedMesh.vertices.map(([x, y, z]) => [x * 1.2, y, z]);
    updatedMesh.geometry.volume_mm3 = 1200;
    scadService.apply(
      { design: scadDesign, components: [{ id: 'body', mesh: updatedMesh }] },
      scadDesign,
      scadEntry,
      expected
    );
    assert.equal(normalizeHex(scadSolid.material.color), '#F77F00');

    // Shared material safety: even if two meshes share a material reference, recoloring one isolates it.
    const sharedMat = new THREE.MeshStandardMaterial({ color: 0x112233 });
    cube.material.dispose();
    sphere.material.dispose();
    cube.material = sharedMat;
    sphere.material = sharedMat;

    app.selection.selectObject(cube);
    assert.equal(app.appearance.applyColor('#F15BB5'), true);
    assert.notEqual(cube.material, sphere.material);
    assert.equal(normalizeHex(cube.material.color), '#F15BB5');
    assert.equal(normalizeHex(sphere.material.color), '#112233');
  } finally {
    app.dispose();
  }
});

test('selection and deselection preserve actual material color and manage non-destructive highlights', () => {
  const { app } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    const sphere = app.objects.addObject('Sphere');
    app.selection.selectObject(cube);
    app.appearance.applyColor('#E63946');
    app.selection.selectObject(sphere);
    app.appearance.applyColor('#3A86FF');

    // Actual colors stay visible while selected.
    app.selection.setSelection([cube, sphere]);
    assert.equal(normalizeHex(cube.material.color), '#E63946');
    assert.equal(normalizeHex(sphere.material.color), '#3A86FF');
    assert.equal(app.selection.isHighlighted(cube), true);
    assert.equal(app.selection.isHighlighted(sphere), true);

    // Highlights live outside editable object trees and never appear in mesh.children.
    assert.equal(cube.children.length, 0);
    assert.equal(sphere.children.length, 0);
    assert.ok(!app.state.objects.includes(app.selection.highlightGroup));
    assert.equal(app.selection.highlightGroup.parent, app.viewport.scene);

    // Adaptive contrast: an orange object switches its highlight accent to contrast blue.
    app.selection.selectObject(cube);
    app.appearance.applyColor('#FF9F1C');
    const orangeEntry = app.selection.highlights.get(cube);
    assert.equal(orangeEntry.colorHex, 0x38bdf8);

    // Edit Mode hides Object Mode highlights and preserves mesh color.
    app.mesh.toggleEditMode();
    assert.equal(app.selection.isHighlighted(cube), false);
    assert.equal(app.selection.highlightGroup.visible, false);
    assert.equal(normalizeHex(cube.material.color), '#FF9F1C');
    assert.equal(app.appearance.canEdit(), false);
    assert.equal(app.appearance.getDisabledReason().code, 'edit-mode');

    // Exiting Edit Mode restores highlights and re-enables color customization.
    app.mesh.toggleEditMode();
    assert.equal(app.selection.isHighlighted(cube), true);
    assert.equal(app.appearance.canEdit(), true);
    assert.equal(normalizeHex(cube.material.color), '#FF9F1C');

    // Deselection cleans up highlights completely while keeping customized color.
    app.selection.selectObject(null);
    assert.equal(app.selection.highlights.size, 0);
    assert.equal(app.selection.highlightGroup.parent, null);
    assert.equal(normalizeHex(cube.material.color), '#FF9F1C');
    assert.equal(normalizeHex(sphere.material.color), '#3A86FF');
  } finally {
    app.dispose();
  }
});

test('multi-object coloring, mixed state UI, and single-action Undo/Redo', () => {
  const { app, find } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    const sphere = app.objects.addObject('Sphere');
    app.selection.selectObject(cube);
    app.appearance.applyColor('#E63946');
    app.selection.selectObject(sphere);
    app.appearance.applyColor('#3A86FF');

    // Multi-select objects with different colors -> Mixed state
    app.selection.setSelection([cube, sphere]);
    const mixed = app.appearance.getSelectionState();
    assert.equal(mixed.status, 'mixed');
    assert.equal(mixed.color, null);
    assert.deepEqual(new Set(mixed.colors), new Set(['#E63946', '#3A86FF']));
    assert.equal(find('#appearance-summary').textContent, 'Mixed');
    assert.equal(find('#appearance-hex').value, '');
    assert.equal(find('#appearance-hex').placeholder, 'Mixed');

    // Coloring both objects is ONE single history action.
    const undoBefore = app.history.undoHistory.length;
    assert.equal(app.appearance.applyColor('#9B5DE5'), true);
    assert.equal(app.history.undoHistory.length, undoBefore + 1);
    assert.equal(normalizeHex(cube.material.color), '#9B5DE5');
    assert.equal(normalizeHex(sphere.material.color), '#9B5DE5');
    assert.equal(find('#appearance-summary').textContent, '#9B5DE5');
    assert.equal(find('#appearance-hex').value, '#9B5DE5');

    // Applying identical color does NOT create a history entry or clear redo.
    app.history.undo();
    assert.equal(app.history.redoHistory.length, 1);
    const redoCube = app.state.objects[0];
    const redoSphere = app.state.objects[1];
    assert.equal(normalizeHex(redoCube.material.color), '#E63946');
    assert.equal(normalizeHex(redoSphere.material.color), '#3A86FF');
    assert.equal(app.appearance.getSelectionState().status, 'mixed');

    app.history.redo();
    assert.equal(normalizeHex(app.state.objects[0].material.color), '#9B5DE5');
    assert.equal(normalizeHex(app.state.objects[1].material.color), '#9B5DE5');

    const countBeforeNoOp = app.history.undoHistory.length;
    assert.equal(app.appearance.applyColor('#9B5DE5'), false);
    assert.equal(app.history.undoHistory.length, countBeforeNoOp);
  } finally {
    app.dispose();
  }
});

test('live picker preview creates one undo entry on commit and restores previous colors on cancel', () => {
  const { app, find } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    const sphere = app.objects.addObject('Sphere');
    app.selection.selectObject(cube);
    app.appearance.applyColor('#E63946');
    app.selection.selectObject(sphere);
    app.appearance.applyColor('#3A86FF');
    app.selection.setSelection([cube, sphere]);

    const undoCount = app.history.undoHistory.length;

    // Simulate dragging through 60 colors in real time then cancelling.
    assert.equal(app.appearance.beginPreview(), true);
    for (let h = 0; h < 360; h += 6) {
      assert.equal(app.appearance.previewColor(hsvToHex(h, 0.85, 0.9)), true);
    }
    assert.equal(app.history.undoHistory.length, undoCount, 'Dragging must never create intermediate history entries');

    // Cancelling restores exact individual mixed colors with zero history entries.
    assert.equal(app.appearance.cancelPreview(), true);
    assert.equal(app.history.undoHistory.length, undoCount);
    assert.equal(normalizeHex(cube.material.color), '#E63946');
    assert.equal(normalizeHex(sphere.material.color), '#3A86FF');

    // Dragging and committing creates exactly ONE history entry.
    app.appearance.beginPreview();
    app.appearance.previewColor('#F77F00');
    app.appearance.previewColor('#FCBF49');
    app.appearance.previewColor('#2A9D8F');
    assert.equal(app.history.undoHistory.length, undoCount);
    assert.equal(app.appearance.commitPreview(), true);
    assert.equal(app.history.undoHistory.length, undoCount + 1);
    assert.equal(normalizeHex(cube.material.color), '#2A9D8F');
    assert.equal(normalizeHex(sphere.material.color), '#2A9D8F');

    // Opening UI picker, editing via Hue slider, and hitting Escape cancels cleanly.
    find('#appearance-swatch').emit('click');
    assert.equal(app.appearanceUI.pickerOpen, true);
    find('#appearance-hue').value = '30';
    find('#appearance-hue').emit('input');
    assert.notEqual(normalizeHex(cube.material.color), '#2A9D8F');
    globalThis.window.emit('keydown', { key: 'Escape', code: 'Escape' });
    assert.equal(app.appearanceUI.pickerOpen, false);
    assert.equal(normalizeHex(cube.material.color), '#2A9D8F');
    assert.equal(app.history.undoHistory.length, undoCount + 1);
  } finally {
    app.dispose();
  }
});

test('group coloring applies to eligible children, respects locks/visibility, and survives ungroup', () => {
  const { app } = createEditorFixture();
  try {
    const a = app.state.objects[0];
    const b = app.objects.addObject('Sphere');
    app.selection.selectObject(a);
    app.appearance.applyColor('#E63946');
    app.selection.selectObject(b);
    app.appearance.applyColor('#3A86FF');

    app.selection.setSelection([a, b]);
    app.workflow.group();
    const group = app.state.selectedObject;
    assert.equal(group.isGroup, true);
    assert.equal(app.selection.isHighlighted(group), true);
    assert.equal(app.appearance.getSelectionState().status, 'mixed');

    // Lock child b -> coloring group updates ONLY unlocked child a.
    app.workflow.toggle(b, 'locked');
    assert.equal(app.appearance.canEdit(), true);
    assert.equal(app.appearance.getSelectionState().skippedCount, 1);
    assert.equal(app.appearance.applyColor('#6366F1'), true);
    assert.equal(normalizeHex(a.material.color), '#6366F1');
    assert.equal(normalizeHex(b.material.color), '#3A86FF');

    // Hide child a too -> no eligible children left -> color editing disabled.
    app.workflow.toggle(a, 'visible');
    assert.equal(app.appearance.canEdit(), false);
    assert.equal(app.appearance.applyColor('#000000'), false);

    // Restore visibility & unlock -> color entire group -> ungroup preserves colors.
    app.workflow.toggle(a, 'visible');
    app.workflow.toggle(b, 'locked');
    app.selection.selectObject(group);
    const undoBefore = app.history.undoHistory.length;
    assert.equal(app.appearance.applyColor('#F15BB5'), true);
    assert.equal(app.history.undoHistory.length, undoBefore + 1);
    assert.equal(normalizeHex(a.material.color), '#F15BB5');
    assert.equal(normalizeHex(b.material.color), '#F15BB5');

    app.workflow.ungroup();
    assert.equal(app.state.selectedObjects.length, 2);
    assert.equal(normalizeHex(a.material.color), '#F15BB5');
    assert.equal(normalizeHex(b.material.color), '#F15BB5');
  } finally {
    app.dispose();
  }
});

test('multi-material meshes show mixed state, recolor all slots, and survive Undo/Redo and serialization', () => {
  const { app } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    cube.material.dispose();
    cube.material = [
      new THREE.MeshStandardMaterial({ color: 0xe63946 }),
      new THREE.MeshStandardMaterial({ color: 0x3a86ff }),
      new THREE.MeshStandardMaterial({ color: 0x00ff88 }),
      new THREE.MeshStandardMaterial({ color: 0xfcbf49 }),
      new THREE.MeshStandardMaterial({ color: 0x9b5de5 }),
      new THREE.MeshStandardMaterial({ color: 0xf15bb5 })
    ];

    app.selection.selectObject(cube);
    assert.equal(app.appearance.getSelectionState().status, 'mixed');
    assert.equal(app.appearance.applyColor('#2A9D8F'), true);
    assert.ok(cube.material.every(mat => normalizeHex(mat.color) === '#2A9D8F'));
    assert.equal(app.appearance.getSelectionState().status, 'single');

    // Undo restores all 6 distinct colors AND preserves BoxGeometry face groups!
    app.history.undo();
    const restoredUndo = app.state.objects[0];
    assert.equal(Array.isArray(restoredUndo.material), true);
    assert.equal(restoredUndo.material.length, 6);
    assert.equal(restoredUndo.geometry.groups.length, 6);
    assert.equal(normalizeHex(restoredUndo.material[0].color), '#E63946');
    assert.equal(normalizeHex(restoredUndo.material[1].color), '#3A86FF');

    // Redo restores all 6 slots to #2A9D8F with groups intact.
    app.history.redo();
    const restoredRedo = app.state.objects[0];
    assert.equal(restoredRedo.geometry.groups.length, 6);
    assert.ok(restoredRedo.material.every(mat => normalizeHex(mat.color) === '#2A9D8F'));

    // Scene serialization round-trip preserves multi-material array and colors.
    const snapshot = serializeScene(app);
    validateScene(snapshot);
    restoreScene(app, JSON.parse(JSON.stringify(snapshot)));
    const reloaded = app.state.objects[0];
    assert.equal(Array.isArray(reloaded.material), true);
    assert.equal(reloaded.material.length, 6);
    assert.ok(reloaded.material.every(mat => normalizeHex(mat.color) === '#2A9D8F'));
  } finally {
    app.dispose();
  }
});

test('object duplication, modifiers, display mode switching, Reset to default, and scene persistence preserve colors', () => {
  const { app, find } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    app.selection.selectObject(cube);
    assert.equal(app.appearance.applyColor('#3A86FF'), true);

    // Apply modeling modifiers (Skew, Taper, Bevel) -> color stays intact!
    app.modifiers.apply('skew', { axis: 'x', relativeTo: 'y', amount: 0.25 }, cube);
    app.modifiers.apply('taper', { axis: 'y', end: 'positive', amount: -0.2 }, cube);
    assert.equal(normalizeHex(cube.material.color), '#3A86FF');

    // Duplicate preserves custom color as an independent material.
    app.objects.duplicateSelectedObject();
    const duplicate = app.state.selectedObject;
    assert.notEqual(duplicate, cube);
    assert.notEqual(duplicate.material, cube.material);
    assert.equal(normalizeHex(duplicate.material.color), '#3A86FF');
    assert.equal(app.appearance.applyColor('#E63946'), true);
    assert.equal(normalizeHex(duplicate.material.color), '#E63946');
    assert.equal(normalizeHex(cube.material.color), '#3A86FF');

    // Switching Solid -> Wireframe -> X-Ray -> Solid preserves customized colors!
    for (const mode of ['wireframe', 'xray', 'solid']) {
      find('#view-mode').emit('change', { target: { value: mode } });
      assert.equal(normalizeHex(cube.material.color), '#3A86FF');
      assert.equal(normalizeHex(duplicate.material.color), '#E63946');
    }

    // Saving in X-Ray mode still serializes solid defaults + exact custom colors, and excludes highlights!
    find('#view-mode').emit('change', { target: { value: 'xray' } });
    const serialized = serializeScene(app);
    assert.equal(serialized.objects.length, 2);
    assert.equal(serialized.objects[0].materials[0].color, 0x3a86ff);
    assert.equal(serialized.objects[0].materials[0].opacity, 1);
    assert.equal(serialized.objects[1].materials[0].color, 0xe63946);

    restoreScene(app, JSON.parse(JSON.stringify(serialized)));
    assert.equal(normalizeHex(app.state.objects[0].material.color), '#3A86FF');
    assert.equal(normalizeHex(app.state.objects[1].material.color), '#E63946');

    // Reset to default restores #00FF88 in 1 undo step, and second reset is a no-op.
    app.selection.selectObject(app.state.objects[0]);
    assert.equal(app.appearance.resetToDefault(), true);
    assert.equal(normalizeHex(app.state.objects[0].material.color), '#00FF88');
    assert.equal(app.history.undoHistory.length, 1);
    assert.equal(app.appearance.resetToDefault(), false);
    assert.equal(app.history.undoHistory.length, 1);

    app.history.undo();
    assert.equal(normalizeHex(app.state.objects[0].material.color), '#3A86FF');
  } finally {
    app.dispose();
  }
});

test('read-only projects, locked objects, hidden objects, and busy drags disable color editing', () => {
  const { app, find } = createEditorFixture({ readOnly: true });
  try {
    const cube = app.state.objects[0];
    app.selection.selectObject(cube);
    assert.equal(app.appearance.canEdit(), false);
    assert.equal(app.appearance.getDisabledReason().code, 'readonly');
    assert.equal(find('#appearance-swatch').disabled, true);
    assert.equal(find('#appearance-hex').disabled, true);
    assert.equal(find('#appearance-reset').disabled, true);
    assert.equal(app.appearance.applyColor('#E63946'), false);
    assert.equal(normalizeHex(cube.material.color), '#00FF88');

    // Re-enable editability and test locking & transform drag lock.
    app.readOnly = false;
    app.ui.updateProperties();
    assert.equal(app.appearance.canEdit(), true);
    assert.equal(find('#appearance-hex').disabled, false);

    app.viewport.transformControls.dragging = true;
    app.ui.updateProperties();
    assert.equal(app.appearance.canEdit(), false);
    assert.equal(app.appearance.applyColor('#E63946'), false);
    app.viewport.transformControls.dragging = false;
    app.ui.updateProperties();

    app.workflow.toggle(cube, 'locked');
    assert.equal(app.state.selectedObject, null);
    assert.equal(app.appearance.canEdit(), false);
    assert.equal(app.appearance.applyColor('#E63946'), false);
    assert.equal(normalizeHex(cube.material.color), '#00FF88');
  } finally {
    app.dispose();
  }
});

test('recently used colors track up to 6 distinct colors in MRU order and persist safely', () => {
  const storage = createMemoryStorage();
  const { app } = createEditorFixture({ storage });
  try {
    const cube = app.state.objects[0];
    app.selection.selectObject(cube);

    const sequence = ['#E63946', '#F77F00', '#FCBF49', '#2A9D8F', '#3A86FF', '#6366F1', '#9B5DE5'];
    for (const hex of sequence) {
      app.appearance.applyColor(hex);
    }

    const recent = app.appearance.getRecentColors();
    assert.equal(recent.length, MAX_RECENT_COLORS);
    assert.deepEqual(recent, ['#9B5DE5', '#6366F1', '#3A86FF', '#2A9D8F', '#FCBF49', '#F77F00']);

    // Re-applying an earlier color moves it to front without duplicating.
    app.appearance.applyColor('#FCBF49');
    assert.deepEqual(app.appearance.getRecentColors(), ['#FCBF49', '#9B5DE5', '#6366F1', '#3A86FF', '#2A9D8F', '#F77F00']);
    assert.deepEqual(JSON.parse(storage.getItem(RECENT_COLORS_STORAGE_KEY)), app.appearance.getRecentColors());
  } finally {
    app.dispose();
  }

  // Reloading restores persisted recent colors cleanly.
  const reloaded = createEditorFixture({ storage });
  try {
    assert.deepEqual(reloaded.app.appearance.getRecentColors(), ['#FCBF49', '#9B5DE5', '#6366F1', '#3A86FF', '#2A9D8F', '#F77F00']);
  } finally {
    reloaded.app.dispose();
  }
});

test('coloring and selection highlights never alter geometry, printability, or Binary STL export', () => {
  const { app } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    const beforeValidation = validateFor3DPrinting([cube]);
    const beforeBytes = new Uint8Array(encodeBinarySTL(beforeValidation.triangles));

    app.selection.selectObject(cube);
    assert.equal(app.selection.isHighlighted(cube), true);
    app.appearance.applyColor('#E63946');

    const afterValidation = validateFor3DPrinting([cube]);
    const afterBytes = new Uint8Array(encodeBinarySTL(afterValidation.triangles));

    assert.equal(afterValidation.printable, true);
    assert.deepEqual(afterValidation.metrics, beforeValidation.metrics);
    assert.deepEqual(afterBytes, beforeBytes);
  } finally {
    app.dispose();
  }
});

test('Formi first-use guidance explains Appearance once and persists seen state', () => {
  const storage = createMemoryStorage({ [GUIDE_STORAGE_KEY]: JSON.stringify(['object']) });
  const { app, find } = createEditorFixture({ storage });
  try {
    const expectedText = 'Give your creation a little personality! Pick a color to customize your selected object.';
    assert.equal(MODE_GUIDES.appearance[0].text, expectedText);

    // Not triggered before interacting with Appearance.
    assert.equal(app.ui.guide.current, null);

    // First interaction triggers Formi tip and persists 'appearance' in GUIDE_STORAGE_KEY.
    find('#appearance-panel').emit('pointerdown');
    assert.equal(app.ui.guide.current?.key, 'appearance');
    assert.equal(app.ui.guide.text.textContent, expectedText);
    assert.ok(JSON.parse(storage.getItem(GUIDE_STORAGE_KEY)).includes('appearance'));

    // Dismissing and interacting again does NOT re-trigger.
    app.ui.guide.dismiss();
    find('#appearance-panel').emit('pointerdown');
    assert.equal(app.ui.guide.current, null);

    // Replay still works when explicitly requested via Formi menu.
    app.ui.guide.replay();
    assert.equal(app.ui.guide.current?.key, 'appearance');
    assert.equal(app.ui.guide.text.textContent, expectedText);
  } finally {
    app.dispose();
  }
});

test('hex input supports live preview, Enter commit, Escape cancel, and invalid rejection', () => {
  const { app, find } = createEditorFixture();
  try {
    const cube = app.state.objects[0];
    app.selection.selectObject(cube);
    const hexInput = find('#appearance-hex');

    // Focus, type valid 6-digit hex -> previews live without creating history until Enter.
    hexInput.emit('focus');
    hexInput.value = '#123456';
    hexInput.emit('input');
    assert.equal(normalizeHex(cube.material.color), '#123456');
    assert.equal(app.history.undoHistory.length, 0);

    // Press Escape -> cancels and restores default color with 0 history entries.
    hexInput.emit('keydown', { key: 'Escape', code: 'Escape' });
    assert.equal(normalizeHex(cube.material.color), '#00FF88');
    assert.equal(app.history.undoHistory.length, 0);

    // Focus, type 3-digit shorthand, press Enter -> commits as 1 history entry.
    hexInput.emit('focus');
    hexInput.value = '#f50';
    hexInput.emit('input');
    assert.equal(normalizeHex(cube.material.color), '#00FF88', '3-digit input waits for commit so typing 6 digits never flickers');
    hexInput.emit('keydown', { key: 'Enter', code: 'Enter' });
    assert.equal(normalizeHex(cube.material.color), '#FF5500');
    assert.equal(app.history.undoHistory.length, 1);

    // Invalid hex input marks aria-invalid and reverts cleanly on blur without changing color.
    hexInput.emit('focus');
    hexInput.value = '#ZZZZZZ';
    hexInput.emit('input');
    assert.equal(hexInput.getAttribute('aria-invalid'), 'true');
    hexInput.emit('blur');
    assert.equal(hexInput.getAttribute('aria-invalid'), 'false');
    assert.equal(hexInput.value, '#FF5500');
    assert.equal(normalizeHex(cube.material.color), '#FF5500');
    assert.equal(app.history.undoHistory.length, 1);
  } finally {
    app.dispose();
  }
});

