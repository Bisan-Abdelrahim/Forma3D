import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { ViewCube } from '../src/editor/ViewCube.js';
import { EditorApp } from '../src/editor/EditorApp.js';
import { editorLayout } from '../src/editor/EditorLayout.js';
import { SceneViewport } from '../src/editor/SceneViewport.js';

function createFakeDomElement(rect = { left: 0, top: 0, width: 112, height: 112 }) {
  const listeners = new Map();
  const el = {
    style: { setProperty() {} },
    dataset: {},
    className: '',
    value: '',
    disabled: false,
    children: [],
    parentElement: null,
    clientWidth: rect.width,
    clientHeight: rect.height,
    captured: new Set(),
    attributes: new Map(),
    setAttribute(k, v) { this.attributes.set(k, v); },
    getAttribute(k) { return this.attributes.get(k) ?? null; },
    getBoundingClientRect() { return { ...rect }; },
    classList: { toggle() {}, add() {}, remove() {} },
    contains(target) { return target === this || this.children.some(c => c.contains?.(target)); },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    replaceChildren() { this.children.length = 0; },
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
    },
    focus() {},
    setPointerCapture(id) { this.captured.add(id); },
    hasPointerCapture(id) { return this.captured.has(id); },
    releasePointerCapture(id) { this.captured.delete(id); },
    addEventListener(type, fn, options) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      options?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn));
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const payload = {
        type,
        stopped: false,
        defaultPrevented: false,
        stopPropagation() { this.stopped = true; },
        preventDefault() { this.defaultPrevented = true; },
        ...event
      };
      for (const fn of [...(listeners.get(type) ?? [])]) fn(payload);
      return payload;
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    }
  };
  return el;
}

function createViewCubeHarness(t) {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevResizeObserver = globalThis.ResizeObserver;

  const viewportEl = createFakeDomElement({ left: 0, top: 0, width: 800, height: 600 });
  const createdElements = [];

  globalThis.document = {
    createElement(tag) {
      const el = createFakeDomElement({ left: 676, top: 12, width: 112, height: 112 });
      el.tagName = tag.toUpperCase();
      createdElements.push(el);
      return el;
    }
  };
  globalThis.window = {
    devicePixelRatio: 2,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false })
  };

  let observerDisconnected = false;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() { observerDisconnected = true; }
  };

  t.after(() => {
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.ResizeObserver = prevResizeObserver;
  });

  const perspectiveCamera = new THREE.PerspectiveCamera(75, 800 / 600, 0.1, 1000);
  perspectiveCamera.position.set(5, 4, 5);
  perspectiveCamera.lookAt(0, 0, 0);
  perspectiveCamera.updateMatrixWorld(true);

  const orthographicCamera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1000);
  orthographicCamera.position.copy(perspectiveCamera.position);
  orthographicCamera.lookAt(0, 0, 0);
  orthographicCamera.updateMatrixWorld(true);

  const controlListeners = new Map();
  const controls = {
    object: perspectiveCamera,
    target: new THREE.Vector3(0, 0, 0),
    enableDamping: true,
    enabled: true,
    updateCalls: 0,
    update() { this.updateCalls++; },
    addEventListener(type, fn) {
      if (!controlListeners.has(type)) controlListeners.set(type, new Set());
      controlListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      controlListeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of [...(controlListeners.get(type) ?? [])]) fn({ type });
    }
  };

  const transformControls = { dragging: false, camera: perspectiveCamera };
  let closedMenusCount = 0;
  const editor = {
    viewport: {
      camera: perspectiveCamera,
      perspectiveCamera,
      orthographicCamera,
      orthoHeight: 10,
      controls,
      transformControls,
      resizeRenderer() {}
    },
    modifiers: { transaction: null },
    ui: {
      viewport: viewportEl,
      closeMenus() { closedMenusCount++; }
    }
  };

  const rendererStats = { renderCalls: 0, disposed: false, lostContext: false, size: null };
  const fakeCanvas = createFakeDomElement({ left: 676, top: 12, width: 112, height: 112 });
  const fakeRenderer = {
    domElement: fakeCanvas,
    setPixelRatio() {},
    setSize(w, h) { rendererStats.size = [w, h]; },
    render() { rendererStats.renderCalls++; },
    dispose() { rendererStats.disposed = true; },
    forceContextLoss() { rendererStats.lostContext = true; }
  };

  const viewCube = new ViewCube(editor, {
    transitionDuration: 200,
    createRenderer: () => fakeRenderer
  }).mount(viewportEl);

  return {
    viewCube,
    editor,
    viewportEl,
    controls,
    controlListeners,
    transformControls,
    perspectiveCamera,
    orthographicCamera,
    rendererStats,
    getObserverDisconnected: () => observerDisconnected,
    getClosedMenusCount: () => closedMenusCount
  };
}

function projectToClient(viewCube, worldPoint) {
  viewCube.camera.updateMatrixWorld(true);
  const ndc = worldPoint.clone().project(viewCube.camera);
  const rect = viewCube.container.getBoundingClientRect();
  return {
    clientX: rect.left + ((ndc.x + 1) / 2) * rect.width,
    clientY: rect.top + ((1 - ndc.y) / 2) * rect.height
  };
}

test('View menu replaces legacy Camera preset dropdown while preserving Projection, Display, and Frame Selected', () => {
  const html = editorLayout();
  assert.doesNotMatch(html, /id="view-preset"/);
  assert.doesNotMatch(html, /<label>Camera</);
  assert.match(html, /id="view-menu"/);
  assert.match(html, /id="view-projection"/);
  assert.match(html, /<option value="perspective">Perspective<\/option>/);
  assert.match(html, /<option value="orthographic">Orthographic<\/option>/);
  assert.match(html, /id="view-mode"/);
  assert.match(html, /id="frame-selected"/);
});

test('ViewCube constructs 6 labeled faces, 12 edges, and 8 corners with outward-facing normals', t => {
  const { viewCube } = createViewCubeHarness(t);

  assert.equal(viewCube.faceEntries.length, 6);
  assert.equal(viewCube.edgeMeshes.length, 12);
  assert.equal(viewCube.cornerMeshes.length, 8);
  assert.equal(viewCube.interactiveMeshes.length, 26);

  const faceNames = new Set(viewCube.faceEntries.map(m => m.userData.name));
  assert.deepEqual(faceNames, new Set(['TOP', 'BOTTOM', 'FRONT', 'BACK', 'LEFT', 'RIGHT']));

  for (const mesh of [...viewCube.edgeMeshes, ...viewCube.cornerMeshes]) {
    const normals = mesh.geometry.attributes.normal;
    const expectedDir = mesh.userData.direction;
    for (let i = 0; i < normals.count; i++) {
      const n = new THREE.Vector3(normals.getX(i), normals.getY(i), normals.getZ(i));
      assert.ok(n.dot(expectedDir) > 0.99, `Outward normal mismatch on ${mesh.userData.name}`);
    }
  }

  viewCube.dispose();
});

test('hovering faces, edges, and corners highlights cleanly with pointer cursor and resets on leave', t => {
  const { viewCube } = createViewCubeHarness(t);

  // Camera starts at (5, 4, 5) looking at origin -> FRONT, RIGHT, TOP faces, their shared edges, and corner are visible.
  const frontPoint = new THREE.Vector3(0, 0, 1.0);
  const edgePoint = new THREE.Vector3(0.86, 0.86, 0);
  const cornerPoint = new THREE.Vector3(0.82, 0.82, 0.82);

  for (const [pt, expectedType, expectedName] of [
    [frontPoint, 'face', 'FRONT'],
    [edgePoint, 'edge', 'TOP-RIGHT'],
    [cornerPoint, 'corner', 'TOP-FRONT-RIGHT']
  ]) {
    const { clientX, clientY } = projectToClient(viewCube, pt);
    const ev = viewCube.container.dispatch('pointermove', { clientX, clientY, pointerId: 1 });
    assert.equal(ev.stopped, true);
    assert.ok(viewCube.hoveredMesh, `Expected hover hit for ${expectedName}`);
    assert.equal(viewCube.hoveredMesh.userData.viewType, expectedType);
    assert.equal(viewCube.hoveredMesh.userData.name, expectedName);
    assert.equal(viewCube.hoveredMesh.material, viewCube.hoveredMesh.userData.hoverMaterial);
    assert.equal(viewCube.container.style.cursor, 'pointer');
  }

  const prevHovered = viewCube.hoveredMesh;
  viewCube.container.dispatch('pointerleave', {});
  assert.equal(viewCube.hoveredMesh, null);
  assert.equal(prevHovered.material, prevHovered.userData.baseMaterial);
  assert.equal(viewCube.container.style.cursor, 'default');

  viewCube.dispose();
});

test('clicking faces, edges, and corners smoothly aligns camera while preserving target, zoom distance, and projection', t => {
  const { viewCube, editor, controls, perspectiveCamera, orthographicCamera } = createViewCubeHarness(t);

  // Move target off-origin and set custom distance.
  const customTarget = new THREE.Vector3(12, -3, 7);
  const customDistance = 14.5;
  controls.target.copy(customTarget);
  perspectiveCamera.position.copy(customTarget).add(new THREE.Vector3(1, 0.8, 1).normalize().multiplyScalar(customDistance));
  perspectiveCamera.lookAt(customTarget);
  perspectiveCamera.updateMatrixWorld(true);
  viewCube.syncFromCamera(true);

  const testViews = [
    ['FRONT', new THREE.Vector3(0, 0, 1)],
    ['BACK', new THREE.Vector3(0, 0, -1)],
    ['LEFT', new THREE.Vector3(-1, 0, 0)],
    ['RIGHT', new THREE.Vector3(1, 0, 0)],
    ['TOP', new THREE.Vector3(0, 1, 0)],
    ['BOTTOM', new THREE.Vector3(0, -1, 0)],
    ['TOP-FRONT', new THREE.Vector3(0, 1, 1).normalize()],
    ['TOP-FRONT-RIGHT', new THREE.Vector3(1, 1, 1).normalize()]
  ];

  for (const [name, expectedDir] of testViews) {
    assert.equal(viewCube.alignToNamedView(name, { animate: true, now: 1000 }), true);
    assert.ok(viewCube.transition, `Expected smooth transition for ${name}`);

    // Mid-transition preserves exact distance and target.
    viewCube.update(1100);
    assert.ok(Math.abs(perspectiveCamera.position.distanceTo(customTarget) - customDistance) < 1e-5);
    assert.ok(controls.target.distanceTo(customTarget) < 1e-6);

    // End of transition aligns direction cleanly and ends transition.
    viewCube.update(1250);
    assert.equal(viewCube.transition, null);
    assert.equal(editor.viewport.camera, perspectiveCamera);
    assert.ok(Math.abs(perspectiveCamera.position.distanceTo(customTarget) - customDistance) < 1e-5);
    assert.ok(controls.target.distanceTo(customTarget) < 1e-6);

    const actualDir = perspectiveCamera.position.clone().sub(customTarget).normalize();
    assert.ok(actualDir.dot(expectedDir) > 0.9999, `${name} direction mismatch: ${actualDir.toArray()}`);
  }

  // Verify Orthographic camera projection and zoom are preserved as well.
  orthographicCamera.zoom = 1.75;
  orthographicCamera.position.copy(customTarget).add(new THREE.Vector3(0, 0, 12));
  orthographicCamera.lookAt(customTarget);
  editor.viewport.camera = orthographicCamera;
  controls.object = orthographicCamera;
  viewCube.syncFromCamera(true);

  const cornerPt = projectToClient(viewCube, new THREE.Vector3(0, 0, 1));
  viewCube.container.dispatch('pointerdown', { button: 0, pointerId: 2, ...cornerPt });
  viewCube.container.dispatch('pointerup', { button: 0, pointerId: 2, ...cornerPt });
  viewCube.update(performance.now() + 500);

  assert.equal(editor.viewport.camera, orthographicCamera);
  assert.equal(orthographicCamera.zoom, 1.75);
  assert.ok(Math.abs(orthographicCamera.position.distanceTo(customTarget) - 12) < 1e-5);

  viewCube.dispose();
});

test('dragging the ViewCube orbits main camera freely around target and cancels active transitions', t => {
  const { viewCube, controls, perspectiveCamera } = createViewCubeHarness(t);

  const target = new THREE.Vector3(2, 1, -3);
  const startDistance = 10;
  controls.target.copy(target);
  perspectiveCamera.position.copy(target).add(new THREE.Vector3(0, 0, startDistance));
  perspectiveCamera.lookAt(target);
  perspectiveCamera.updateMatrixWorld(true);
  viewCube.syncFromCamera(true);

  const centerPt = projectToClient(viewCube, new THREE.Vector3(0, 0, 1));
  const down = viewCube.container.dispatch('pointerdown', { button: 0, pointerId: 7, ...centerPt });
  assert.equal(down.stopped, true);
  assert.equal(down.defaultPrevented, true);

  const startPos = perspectiveCamera.position.clone();
  viewCube.container.dispatch('pointermove', {
    pointerId: 7,
    clientX: centerPt.clientX + 40,
    clientY: centerPt.clientY - 25
  });
  assert.equal(viewCube.container.style.cursor, 'grabbing');
  assert.ok(perspectiveCamera.position.distanceTo(startPos) > 1.0, 'Expected camera to orbit during drag');
  assert.ok(Math.abs(perspectiveCamera.position.distanceTo(target) - startDistance) < 1e-5);
  assert.ok(controls.target.distanceTo(target) < 1e-6);

  // Releasing after a drag must NOT trigger a face snap transition.
  viewCube.container.dispatch('pointerup', {
    button: 0,
    pointerId: 7,
    clientX: centerPt.clientX + 40,
    clientY: centerPt.clientY - 25
  });
  assert.equal(viewCube.transition, null);

  // Starting main OrbitControls interaction cancels any active ViewCube snap immediately.
  viewCube.alignToNamedView('BACK', { animate: true, now: 2000 });
  assert.ok(viewCube.transition);
  controls.dispatch('start');
  assert.equal(viewCube.transition, null);

  viewCube.dispose();
});

test('two-way sync keeps ViewCube aligned with external main camera rotations without loops', t => {
  const { viewCube, perspectiveCamera, rendererStats } = createViewCubeHarness(t);

  perspectiveCamera.position.set(-8, 0, 0);
  perspectiveCamera.up.set(0, 1, 0);
  perspectiveCamera.lookAt(0, 0, 0);
  perspectiveCamera.updateMatrixWorld(true);

  const rendersBefore = rendererStats.renderCalls;
  viewCube.update();
  assert.equal(rendererStats.renderCalls, rendersBefore + 1);
  assert.ok(viewCube.camera.quaternion.angleTo(perspectiveCamera.quaternion) < 1e-6);

  // Subsequent frame with no camera movement should not re-render redundantly or mutate main camera.
  const posSnapshot = perspectiveCamera.position.clone();
  viewCube.update();
  assert.equal(rendererStats.renderCalls, rendersBefore + 1);
  assert.ok(perspectiveCamera.position.distanceTo(posSnapshot) < 1e-9);

  viewCube.dispose();
});

test('ViewCube isolates events, respects busy modeling gestures, and cleans up on dispose', t => {
  const {
    viewCube,
    transformControls,
    perspectiveCamera,
    controlListeners,
    rendererStats,
    getObserverDisconnected,
    getClosedMenusCount
  } = createViewCubeHarness(t);

  // Event isolation for click, dblclick, wheel, contextmenu.
  for (const type of ['click', 'dblclick', 'wheel', 'contextmenu']) {
    const ev = viewCube.container.dispatch(type, {});
    assert.equal(ev.stopped, true, `Expected ${type} to stopPropagation`);
  }

  // Busy guard during active TransformControls drag prevents ViewCube navigation.
  const startPos = perspectiveCamera.position.clone();
  transformControls.dragging = true;
  const frontPt = projectToClient(viewCube, new THREE.Vector3(0, 0, 1));
  viewCube.container.dispatch('pointerdown', { button: 0, pointerId: 3, ...frontPt });
  viewCube.container.dispatch('pointerup', { button: 0, pointerId: 3, ...frontPt });
  assert.equal(getClosedMenusCount(), 1);
  assert.equal(viewCube.transition, null);
  assert.ok(perspectiveCamera.position.distanceTo(startPos) < 1e-9);

  // Full resource disposal.
  const container = viewCube.container;
  viewCube.dispose();
  assert.equal(viewCube.disposed, true);
  assert.equal(viewCube.container, null);
  assert.equal(container.parentElement, null);
  assert.equal(container.listenerCount('pointerdown'), 0);
  assert.equal(controlListeners.get('start')?.size ?? 0, 0);
  assert.equal(rendererStats.disposed, true);
  assert.equal(rendererStats.lostContext, true);
  assert.equal(getObserverDisconnected(), true);
});

test('ViewService.setProjection switches Perspective/Orthographic seamlessly without modifying geometry or history', t => {
  const elements = new Map();
  const makeEl = () => ({
    style: { setProperty() {} }, dataset: {}, remove() {}, setPointerCapture() {}, hasPointerCapture() { return false; },
    value: '', listeners: {}, children: [], validity: { valid: true },
    focus() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
    classList: { toggle() {}, add() {}, remove() {} },
    contains(target) { return target === this || this.children.some(c => c.contains(target)); },
    appendChild(child) { this.children.push(child); },
    replaceChildren() { this.children.length = 0; }, setAttribute() {},
    addEventListener(name, fn) { this.listeners[name] = fn; },
    clientWidth: 800, clientHeight: 600
  });
  const find = id => { if (!elements.has(id)) elements.set(id, makeEl()); return elements.get(id); };

  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  globalThis.document = { body: makeEl(), addEventListener() {}, querySelector: find, getElementById: id => find(`#${id}`), createElement: makeEl };
  globalThis.window = { listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } };

  t.after(() => {
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
  });

  const perspectiveCamera = new THREE.PerspectiveCamera(75, 800 / 600, 0.1, 1000);
  perspectiveCamera.position.set(5, 4, 5);
  perspectiveCamera.lookAt(0, 0, 0);
  const orthographicCamera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1000);
  let syncedCount = 0;

  const app = new EditorApp({
    createViewport: editor => {
      const vp = new SceneViewport(editor);
      vp.scene = new THREE.Scene();
      vp.perspectiveCamera = perspectiveCamera;
      vp.orthographicCamera = orthographicCamera;
      vp.camera = perspectiveCamera;
      vp.orthoHeight = 10;
      vp.renderer = { domElement: makeEl(), setSize() {}, dispose() {}, forceContextLoss() {} };
      vp.controls = { object: perspectiveCamera, target: new THREE.Vector3(0, 0, 0), enableDamping: true, update() {}, dispose() {} };
      vp.transformControls = {
        dragging: false, axis: null, mode: 'translate', camera: perspectiveCamera,
        attach() {}, detach() {}, dispose() {}, setMode() {}, getMode() { return 'translate'; },
        setTranslationSnap() {}, setRotationSnap() {}, setScaleSnap() {}, setSpace() {},
        addEventListener() {}
      };
      vp.viewCube = {
        cancelTransition() {},
        syncFromCamera() { syncedCount++; },
        resize() {},
        dispose() {}
      };
      vp.setup = () => {
        editor.ui.viewport = find('#viewport');
        editor.ui.outliner = find('#outliner');
        editor.ui.properties = find('#properties');
      };
      vp.start = () => {};
      return vp;
    }
  }).start();

  const beforeSnapshot = JSON.stringify(app.history.takeSnapshot());
  const beforeUndoLen = app.history.undoHistory.length;
  const startDir = perspectiveCamera.position.clone().normalize();

  find('#view-projection').listeners.change({ target: { value: 'orthographic' } });
  assert.equal(app.viewport.camera, orthographicCamera);
  assert.equal(app.viewport.controls.object, orthographicCamera);
  assert.equal(app.viewport.transformControls.camera, orthographicCamera);
  assert.ok(orthographicCamera.position.clone().normalize().dot(startDir) > 0.9999);
  assert.ok(syncedCount >= 1);

  find('#view-projection').listeners.change({ target: { value: 'perspective' } });
  assert.equal(app.viewport.camera, perspectiveCamera);
  assert.equal(app.viewport.controls.object, perspectiveCamera);
  assert.ok(perspectiveCamera.position.clone().normalize().dot(startDir) > 0.9999);

  // Camera navigation / projection switching must NEVER mutate scene geometry or undo history.
  assert.equal(JSON.stringify(app.history.takeSnapshot()), beforeSnapshot);
  assert.equal(app.history.undoHistory.length, beforeUndoLen);

  app.dispose();
});
