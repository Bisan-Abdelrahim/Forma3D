import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { EditorApp } from '../src/editor/EditorApp.js';
import { editorLayout } from '../src/editor/EditorLayout.js';
import { serializeScene, restoreScene } from '../src/services/SceneSerializer.js';
import { validateFor3DPrinting, encodeBinarySTL } from '../src/editor/ExportService.js';
import { buildTriangleTopology } from '../src/editor/MeshTopology.js';

// Build a watertight welded Z-up CADSolid box payload matching Build123d + trimesh output.
function cadBoxMesh(length = 60, width = 40, height = 10) {
  const hx = length / 2, hy = width / 2, hz = height / 2;
  return {
    format: 'indexed-triangular-mesh',
    units: 'mm',
    up_axis: 'Z',
    verification_level: 'requirement_verified',
    vertices: [
      [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
      [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]
    ],
    triangles: [
      [0, 2, 1], [0, 3, 2],       // bottom (-Z)
      [4, 5, 6], [4, 6, 7],       // top (+Z)
      [0, 1, 5], [0, 5, 4],       // front (-Y)
      [2, 3, 7], [2, 7, 6],       // back (+Y)
      [1, 2, 6], [1, 6, 5],       // right (+X)
      [3, 0, 4], [3, 4, 7]        // left (-X)
    ],
    geometry: {
      dimensions_mm: { x: length, y: width, z: height },
      volume_mm3: length * width * height,
      solid_count: 1
    },
    mesh_validation: {
      success: true,
      checks: {
        finite_vertices: true,
        triangular_faces: true,
        watertight: true,
        consistent_winding: true,
        valid_volume: true,
        positive_volume: true,
        single_connected_body: true,
        nondegenerate_faces: true,
        dimensions_preserved: true,
        volume_preserved: true
      }
    }
  };
}

// Build a watertight welded Z-up CADSolid plate with a centered circular through-hole (16 segments).
function cadPlateWithHoleMesh(length = 60, width = 40, height = 10, radius = 6, segs = 16) {
  const hx = length / 2, hy = width / 2, hz = height / 2;
  const vertices = [];
  const triangles = [];

  // Ring of outer points along the perimeter matching angular directions to each hole vertex.
  const outerXY = [];
  const holeXY = [];
  for (let i = 0; i < segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    const c = Math.cos(theta), s = Math.sin(theta);
    holeXY.push([radius * c, radius * s]);
    // Ray-intersect centered rectangle [-hx, hx] x [-hy, hy].
    const tx = Math.abs(c) > 1e-9 ? hx / Math.abs(c) : Infinity;
    const ty = Math.abs(s) > 1e-9 ? hy / Math.abs(s) : Infinity;
    const t = Math.min(tx, ty);
    outerXY.push([c * t, s * t]);
  }

  // Vertex index layout:
  // 0..segs-1: outer bottom, segs..2*segs-1: outer top
  // 2*segs..3*segs-1: hole bottom, 3*segs..4*segs-1: hole top
  for (const [x, y] of outerXY) vertices.push([x, y, -hz]);
  for (const [x, y] of outerXY) vertices.push([x, y, hz]);
  for (const [x, y] of holeXY) vertices.push([x, y, -hz]);
  for (const [x, y] of holeXY) vertices.push([x, y, hz]);

  const ob = i => i % segs;
  const ot = i => segs + (i % segs);
  const hb = i => 2 * segs + (i % segs);
  const ht = i => 3 * segs + (i % segs);

  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    // Outer wall (+outward)
    triangles.push([ob(i), ob(j), ot(j)], [ob(i), ot(j), ot(i)]);
    // Inner hole wall (normals pointing inward toward hole axis)
    triangles.push([hb(j), hb(i), ht(i)], [hb(j), ht(i), ht(j)]);
    // Top annular face (+Z)
    triangles.push([ht(i), ot(i), ot(j)], [ht(i), ot(j), ht(j)]);
    // Bottom annular face (-Z)
    triangles.push([ob(i), hb(i), hb(j)], [ob(i), hb(j), ob(j)]);
  }

  return {
    format: 'indexed-triangular-mesh',
    units: 'mm',
    up_axis: 'Z',
    verification_level: 'requirement_verified',
    vertices,
    triangles,
    geometry: {
      dimensions_mm: { x: length, y: width, z: height },
      volume_mm3: length * width * height - Math.PI * radius * radius * height,
      solid_count: 1
    },
    mesh_validation: {
      success: true,
      checks: {
        finite_vertices: true,
        triangular_faces: true,
        watertight: true,
        consistent_winding: true,
        valid_volume: true,
        positive_volume: true,
        single_connected_body: true,
        nondegenerate_faces: true,
        dimensions_preserved: true,
        volume_preserved: true
      }
    }
  };
}

function createEditor(options = {}) {
  const elements = new Map();
  const element = () => ({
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
  const find = id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };

  class Transform {
    dragging = false; axis = null; mode = 'translate'; space = 'world'; listeners = {};
    attach(object) { this.object = object; }
    detach() { this.object = null; }
    setMode(mode) { this.mode = mode; }
    pointerUp() { this.dragging = false; }
    getMode() { return this.mode; }
    setTranslationSnap(value) { this.translationSnap = value; }
    setRotationSnap(value) { this.rotationSnap = value; }
    setScaleSnap(value) { this.scaleSnap = value; }
    setSpace(value) { this.space = value; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
  }

  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  globalThis.document = {
    body: element(),
    addEventListener() {},
    querySelector: find,
    getElementById: id => find(`#${id}`),
    createElement: element
  };
  globalThis.window = {
    listeners: {},
    addEventListener(name, fn) {
      const previous = this.listeners[name];
      this.listeners[name] = event => { previous?.(event); fn(event); };
    }
  };

  const app = new EditorApp({
    ...options,
    createViewport: editor => {
      const camera = new THREE.PerspectiveCamera(75, 800 / 600, 0.1, 1000);
      camera.position.set(5, 4, 5);
      const canvas = element();
      return {
        scene: new THREE.Scene(),
        camera,
        perspectiveCamera: camera,
        orthographicCamera: new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1000),
        orthoHeight: 10,
        renderer: { domElement: canvas },
        transformControls: new Transform(),
        controls: { enabled: true, target: new THREE.Vector3(), update() {} },
        resizeRenderer() {},
        setup() {
          editor.ui.viewport = find('#viewport');
          editor.ui.outliner = find('#outliner');
          editor.ui.properties = find('#properties');
        },
        start() {}
      };
    }
  }).start();

  return {
    app,
    find,
    click: id => find(`#${id}`).listeners.click(),
    pointer: x => ({ button: 0, pointerId: 1, clientX: x, preventDefault() {}, stopPropagation() {} })
  };
}

test('opt-in SCAD panel loads a file, previews in editor coordinates, and preserves history and STL export', async t => {
  assert.doesNotMatch(editorLayout(true), /id="scad-panel"/);
  assert.match(editorLayout(true, true), /id="scad-source"/);
  assert.match(editorLayout(true, true), /id="ai-send"/);
  const url = 'http://127.0.0.1:8765/api/cad/scad/preview';
  const { app, find, click } = createEditor({ scadPreviewUrl: url });
  t.after(() => app.dispose());
  const source = 'cube([20, 10, 4], center=true);';
  const file = find('#scad-file');
  file.files = [new File([source], 'part.scad')];
  await file.listeners.change();
  assert.equal(find('#scad-source').value, source);
  const mesh = cadBoxMesh(20, 10, 4);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    components: [{ name: 'Result', mesh }], execution: { engine: 'openscad' }
  }));
  await click('scad-generate');
  const [requestUrl, request] = fetchMock.mock.calls[0].arguments;
  assert.equal(requestUrl, url);
  assert.deepEqual(JSON.parse(request.body), { source });
  const object = app.state.selectedObject;
  assert.equal(object.name, 'CADSolid 1');
  assert.match(find('#scad-status').textContent, /added to the scene/);
  object.geometry.computeBoundingBox();
  assert.deepEqual(object.geometry.boundingBox.getSize(new THREE.Vector3()).toArray(), [20, 4, 10]);
  const print = assertWatertightMesh(object, 'OpenSCAD preview');
  assert.ok(encodeBinarySTL(print.triangles).byteLength > 84);
  app.history.undo();
  assert.ok(!app.state.objects.some(item => item.name === object.name));
  app.history.redo();
  assert.ok(app.state.objects.some(item => item.name === object.name));
});

test('SCAD preview surfaces errors, blocks concurrent requests, and skips insertion after edit mode starts', async t => {
  const { app, find, click } = createEditor({ scadPreviewUrl: 'http://127.0.0.1:8765/api/cad/scad/preview' });
  t.after(() => app.dispose());
  find('#scad-source').value = 'cube(3);';
  const before = app.state.objects.length;
  let finish;
  const fetchMock = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
  const pending = click('scad-generate');
  assert.match(find('#scad-status').textContent, /Running OpenSCAD/);
  await click('scad-generate');
  assert.equal(fetchMock.mock.callCount(), 1);
  finish(Response.json({ code: 'render_failed', error: 'OpenSCAD reported a syntax error.' }, { status: 422 }));
  await pending;
  assert.match(find('#scad-status').textContent, /syntax error/);
  assert.equal(find('#scad-generate').disabled, false);
  assert.equal(app.state.objects.length, before);

  const latePreview = click('scad-generate');
  app.mesh.editMode = true;
  finish(Response.json({ components: [{ name: 'Result', mesh: cadBoxMesh() }] }));
  await latePreview;
  assert.match(find('#scad-status').textContent, /Finish the active edit/);
  assert.equal(app.state.objects.length, before);
  app.mesh.editMode = false;
});

const assemblyFixture = JSON.parse(readFileSync(new URL('./fixtures/scad/shared.json', import.meta.url)));

function assemblyResponse(payload, { invalidSecond = false } = {}) {
  const design = structuredClone(payload.design);
  for (const parameter of design.parameters) {
    parameter.value = Object.hasOwn(payload.overrides ?? {}, parameter.id)
      ? payload.overrides[parameter.id] : parameter.value;
  }
  for (const component of design.components) {
    component.transform = { translation: [0, 0, 0], rotation: [0, 0, 0], ...component.transform };
  }
  return Response.json({
    design,
    components: [
      { id: 'panel', mesh: cadBoxMesh(design.parameters[0].value * 2, 16, 4) },
      { id: 'pin', mesh: invalidSecond ? null : cadBoxMesh(4, 4, 10) }
    ]
  });
}

test('manifest UI inserts selectable parts, regenerates one mesh in place, and restores source through history and scene JSON', async t => {
  const { app, find, click } = createEditor({ scadPreviewUrl: 'http://127.0.0.1:8765/api/cad/scad/preview' });
  t.after(() => app.dispose());
  const unrelated = app.state.objects[0];
  const unrelatedGeometry = unrelated.geometry;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, request) => assemblyResponse(JSON.parse(request.body)));
  find('#scad-manifest').value = JSON.stringify(assemblyFixture);
  await click('scad-generate');
  assert.equal(app.history.undoHistory.length, 1);
  const [, panel, pin] = app.state.objects;
  assert.equal(panel.name, 'Perforated panel');
  assert.equal(pin.name, 'Locator pin');
  assert.equal(app.state.selectedObject, panel);
  assert.equal(app.viewport.controls.target.x, 13.5, 'initial framing centers the combined bounds');
  assert.deepEqual(pin.position.toArray(), [40, 2, -5]);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(pin.quaternion);
  assert.ok(up.distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-12);
  app.selection.selectObject(pin);
  assert.equal(app.state.selectedObject, pin);
  app.state.objects[1].visible = false;
  assert.equal(app.state.objects[2].visible, true);
  panel.position.x = 7;
  const pinGeometry = pin.geometry;
  const panelGeometry = panel.geometry;
  const pinPersistentId = pin.userData.persistentId;
  const panelPersistentId = panel.userData.persistentId;
  const cameraPosition = app.viewport.camera.position.clone();
  const orbitTarget = app.viewport.controls.target.clone();
  const inputs = find('#scad-parameters').children.map(label => label.children[0]);
  inputs[0].value = '21';
  await click('scad-apply');
  const sent = JSON.parse(fetchMock.mock.calls[1].arguments[1].body);
  assert.deepEqual(sent.overrides, { span: 21 });
  assert.equal(sent.design.source, assemblyFixture.source);
  assert.equal(app.history.undoHistory.length, 2);
  assert.equal(app.state.objects[0], unrelated);
  assert.equal(unrelated.geometry, unrelatedGeometry);
  assert.equal(app.state.objects[1], panel);
  assert.equal(panel.userData.persistentId, panelPersistentId);
  assert.equal(panel.visible, false);
  assert.equal(panel.position.x, 7);
  assert.notEqual(panel.geometry, panelGeometry);
  assert.equal(pin.geometry, pinGeometry);
  assert.equal(pin.userData.persistentId, pinPersistentId);
  assert.ok(app.viewport.camera.position.equals(cameraPosition));
  assert.ok(app.viewport.controls.target.equals(orbitTarget));
  assert.ok(encodeBinarySTL(assertWatertightMesh(pin, 'individually selected pin').triangles).byteLength > 84);
  assert.equal(app.state.scadDesigns[0].design.version, 2);

  app.history.undo();
  assert.equal(app.state.scadDesigns[0].design.parameters[0].value, 15);
  app.history.undo();
  assert.equal(app.state.scadDesigns.length, 0);
  assert.equal(app.state.objects.length, 1);
  app.history.redo();
  app.history.redo();
  const saved = JSON.parse(JSON.stringify(serializeScene(app)));
  assert.equal(saved.scad.version, 1);
  assert.equal(saved.scad.designs[0].design.source, assemblyFixture.source);
  restoreScene(app, saved);
  assert.equal(app.state.scadDesigns[0].design.parameters[0].value, 21);
  assert.equal(app.state.objects[2].userData.persistentId, pinPersistentId);
  assert.equal(find('#scad-parameters').children[0].children[0].value, 21);

  const createElement = document.createElement;
  let downloaded;
  t.mock.method(document, 'createElement', tag => {
    const node = createElement(tag);
    node.click = () => { downloaded = node.download; };
    return node;
  });
  const downloads = t.mock.method(URL, 'createObjectURL', () => 'blob:test-scad');
  find('#scad-export-file').value = 'shared';
  click('scad-download');
  assert.match(downloaded, /\.scad$/);
  assert.equal(await downloads.mock.calls[0].arguments[0].text(), assemblyFixture.source);
});

test('assembly errors are atomic, and regeneration protects manual edits and changes made while rendering', async t => {
  const { app, find, click } = createEditor({ scadPreviewUrl: 'http://127.0.0.1:8765/api/cad/scad/preview' });
  t.after(() => app.dispose());
  const original = app.state.objects[0];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, request) =>
    assemblyResponse(JSON.parse(request.body), { invalidSecond: true }));
  find('#scad-manifest').value = JSON.stringify(assemblyFixture);
  await click('scad-generate');
  assert.deepEqual(app.state.objects, [original]);
  assert.equal(app.history.undoHistory.length, 0);
  assert.equal(app.state.scadDesigns.length, 0);
  fetchMock.mock.mockImplementation(async (_url, request) => assemblyResponse(JSON.parse(request.body)));
  await click('scad-generate');
  const [, panel, pin] = app.state.objects;
  const oldGeometry = panel.geometry;
  const position = panel.geometry.getAttribute('position');
  position.setX(0, position.getX(0) + 1);
  app.scadPreview.refreshDesign();
  assert.match(find('#scad-link-status').textContent, /Manually modified/);
  await click('scad-apply');
  assert.match(find('#scad-status').textContent, /manual mesh edits/);
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal(panel.geometry, oldGeometry);
  find('#scad-replace-edits').checked = true;
  fetchMock.mock.mockImplementation(async () => Response.json({ error: 'Component pin failed.' }, { status: 422 }));
  await click('scad-apply');
  assert.equal(panel.geometry, oldGeometry);
  assert.equal(app.history.undoHistory.length, 1);
  assert.equal(app.state.scadDesigns[0].design.version, 1);
  assert.match(find('#scad-status').textContent, /Component pin failed/);

  let finish;
  fetchMock.mock.mockImplementation((_url, request) =>
    new Promise(resolve => { finish = () => resolve(assemblyResponse(JSON.parse(request.body))); }));
  find('#scad-replace-edits').checked = true;
  const inFlight = click('scad-apply');
  pin.geometry.getAttribute('position').setX(0, 44);
  finish();
  await inFlight;
  assert.match(find('#scad-status').textContent, /changed while OpenSCAD/);
  assert.equal(panel.geometry, oldGeometry);
  assert.equal(app.state.scadDesigns[0].design.version, 1);

  fetchMock.mock.mockImplementation(async (_url, request) => assemblyResponse(JSON.parse(request.body)));
  find('#scad-replace-edits').checked = true;
  await click('scad-apply');
  assert.equal(app.state.objects[1], panel);
  assert.notEqual(panel.geometry, oldGeometry);
  assert.equal(app.state.scadDesigns[0].design.version, 2);
  click('scad-detach');
  assert.equal(app.state.scadDesigns.length, 0);
  assert.deepEqual(app.state.objects, [original, panel, pin]);
  app.history.undo();
  assert.equal(app.state.scadDesigns[0].design.version, 2);
});

function assertWatertightMesh(object, label) {
  const result = validateFor3DPrinting([object]);
  assert.equal(result.checks.finite_vertices, true, `${label}: finite vertices`);
  assert.equal(result.checks.non_empty, true, `${label}: non-empty`);
  assert.equal(result.checks.watertight, true, `${label}: watertight (open=${result.metrics.open_edges}, nonManifold=${result.metrics.non_manifold_edges})`);
  assert.equal(result.checks.consistent_winding, true, `${label}: consistent winding`);
  assert.equal(result.checks.positive_volume, true, `${label}: positive volume (${result.metrics.volume_mm3})`);
  assert.equal(result.checks.nondegenerate_faces, true, `${label}: nondegenerate faces (degen=${result.metrics.degenerate_faces})`);
  return result;
}

test('CADSolid supports all object-mode modifier tools (Skew, Taper, Bend, Bevel) with watertight geometry, Undo/Redo, and Duplicate', () => {
  const e = createEditor();
  const app = e.app;
  const cad = app.objects.addCADSolid(cadBoxMesh(60, 40, 10));
  const id = cad.userData.editorId;

  // All 4 object-mode modifier buttons MUST be enabled on CADSolid (and Bend must NOT be inverted!).
  assert.equal(e.find('#skew-tool').disabled, false, 'Skew enabled on CADSolid');
  assert.equal(e.find('#taper-tool').disabled, false, 'Taper enabled on CADSolid');
  assert.equal(e.find('#bend-tool').disabled, false, 'Bend enabled on CADSolid');
  assert.equal(e.find('#bevel-tool').disabled, false, 'Bevel enabled on CADSolid');

  // Verify Bend is also enabled on Cube (regression for inverted boolean bug).
  app.selection.selectObject(app.state.objects[0]);
  assert.equal(e.find('#bend-tool').disabled, false, 'Bend enabled on Cube');
  app.selection.selectObject(cad);

  // 1) Object-Mode Bevel on CADSolid actually modifies geometry & stays watertight.
  const beforeBevel = app.history.takeSnapshot();
  const origPosCount = cad.geometry.attributes.position.count;
  const origIdxCount = cad.geometry.index.count;
  e.click('bevel-tool');
  assert.equal(app.bevelTool.active, true);
  app.bevelTool.begin(e.pointer(0));
  assert.equal(app.bevelTool.dragging, true, 'Bevel drag started cleanly without uncaught error');
  app.bevelTool.move(e.pointer(80));
  app.bevelTool.end(e.pointer(80));
  assert.equal(cad.userData.editorId, id);
  assert.ok(cad.geometry.index.count > origIdxCount, 'Bevel visibly modified CADSolid triangle count');
  assert.ok(cad.geometry.attributes.position.count > origPosCount, 'Bevel visibly added chamfer vertices');
  assertWatertightMesh(cad, 'CADSolid after Object-Mode Bevel');
  app.history.undo();
  assert.deepEqual(app.history.takeSnapshot(), beforeBevel);
  app.history.redo();
  const afterBevel = app.state.selectedObject;
  assert.equal(afterBevel.userData.editorId, id);

  // 2) Skew on CADSolid.
  e.click('skew-tool');
  app.skewTool.begin(e.pointer(0));
  app.skewTool.move(e.pointer(60));
  app.skewTool.end(e.pointer(60));
  assertWatertightMesh(app.state.selectedObject, 'CADSolid after Skew');

  // 3) Taper on CADSolid.
  e.click('taper-tool');
  app.taperTool.begin(e.pointer(0));
  app.taperTool.move(e.pointer(-40));
  app.taperTool.end(e.pointer(-40));
  assertWatertightMesh(app.state.selectedObject, 'CADSolid after Taper');

  // 4) Bend on CADSolid (triangle plane-slicing subdivision).
  const beforeBendTris = app.state.selectedObject.geometry.index.count / 3;
  e.click('bend-tool');
  app.bendTool.begin(e.pointer(0));
  app.bendTool.move(e.pointer(60));
  app.bendTool.end(e.pointer(60));
  assert.ok(app.state.selectedObject.geometry.index.count / 3 > beforeBendTris, 'Bend subdivided CADSolid triangles');
  assertWatertightMesh(app.state.selectedObject, 'CADSolid after Bend');

  // 5) Duplicate preserves deformed CADSolid geometry.
  e.click('duplicate');
  const dup = app.state.selectedObject;
  assert.equal(dup.userData.type, 'CADSolid');
  assert.notEqual(dup.userData.editorId, id);
  assertWatertightMesh(dup, 'Duplicated modified CADSolid');
});

test('CADSolid supports Edit Mode (Tab shortcut, feature Edge Bevel, coplanar Face Inset & Extrude)', () => {
  const e = createEditor();
  const app = e.app;
  const cad = app.objects.addCADSolid(cadBoxMesh(60, 40, 10));
  const id = cad.userData.editorId;

  // Tab shortcut enters Edit Mode on CADSolid.
  const canvas = app.viewport.renderer.domElement;
  document.activeElement = canvas;
  window.listeners.keydown({ code: 'Tab', target: canvas, preventDefault() {} });
  assert.equal(app.mesh.editMode, true, 'Tab enters Edit Mode on CADSolid');

  // Edge Mode shows the 12 clean sharp edges (hiding the 6 flat face diagonals!).
  e.click('edge-mode');
  assert.equal(app.mesh.edgeMarkers.length, 12, 'CADSolid box exposes 12 sharp feature edges');

  // Select 2 edges and run Edit-Mode Edge Bevel.
  app.mesh.selectEdgeMarker(app.mesh.edgeMarkers[0]);
  app.mesh.selectEdgeMarker(app.mesh.edgeMarkers[1], true);
  assert.equal(e.find('#bevel-tool').disabled, false);
  e.click('bevel-tool');
  const beforeEdgeBevel = app.history.takeSnapshot();
  app.bevelTool.begin(e.pointer(0));
  assert.equal(app.bevelTool.dragging, true);
  app.bevelTool.move(e.pointer(72));
  app.bevelTool.end(e.pointer(72));
  assert.equal(cad.userData.editorId, id);
  assertWatertightMesh(cad, 'CADSolid after Edit-Mode Edge Bevel');
  assert.ok(app.mesh.selectedEdgeMarkers.size > 0, 'Bevel rim edges stay selected');
  app.history.undo();
  assert.deepEqual(app.history.takeSnapshot(), beforeEdgeBevel);

  // Re-enter Edit Mode -> Face Mode: clicking 1 triangle selects the entire coplanar flat face!
  const freshCad = app.state.selectedObject;
  e.click('edit-mode');
  e.click('face-mode');
  app.mesh.selectFaceByTriangle(2); // Top face (+Y in editor) -> 2 coplanar triangles.
  assert.equal(app.mesh.selectedFaceIndices.size, 2, 'Clicking flat CAD face selects both coplanar triangles');
  assert.equal(e.find('#inset-tool').disabled, false, 'Inset enabled on CADSolid flat face');
  assert.equal(e.find('#extrude-tool').disabled, false, 'Extrude enabled on CADSolid flat face');

  // Inset the flat CAD face, then immediately Extrude the inner cap!
  e.click('inset-tool');
  app.insetTool.begin(e.pointer(0));
  app.insetTool.move(e.pointer(60));
  app.insetTool.end(e.pointer(60));
  assertWatertightMesh(freshCad, 'CADSolid after Face Inset');
  assert.equal(app.mesh.selectedFaceIndices.size, 2, 'Inset inner face stays selected');

  e.click('extrude-tool');
  app.extrudeTool.begin(e.pointer(0));
  app.extrudeTool.move(e.pointer(60));
  app.extrudeTool.end(e.pointer(60));
  assertWatertightMesh(freshCad, 'CADSolid after Inset + Extrude');
});

test('CADSolid plate with through-hole supports Object-Mode Bevel and holed-face Extrude while staying watertight', () => {
  const e = createEditor();
  const app = e.app;
  const plate = app.objects.addCADSolid(cadPlateWithHoleMesh(60, 40, 10, 6, 16));
  const initialReport = assertWatertightMesh(plate, 'Initial CADSolid plate with hole');
  assert.ok(Math.abs(initialReport.metrics.dimensions_mm.x - 60) < 1e-3);
  assert.ok(Math.abs(initialReport.metrics.dimensions_mm.y - 40) < 1e-3);
  assert.ok(Math.abs(initialReport.metrics.dimensions_mm.z - 10) < 1e-3);

  // Object-Mode Bevel chamfers sharp perimeter + hole rim edges cleanly.
  e.click('bevel-tool');
  app.bevelTool.begin(e.pointer(0));
  app.bevelTool.move(e.pointer(60));
  app.bevelTool.end(e.pointer(60));
  assertWatertightMesh(plate, 'Plate with hole after Object-Mode Bevel');

  // Undo bevel and extrude the holed top annular face!
  app.history.undo();
  const restored = app.state.selectedObject;
  e.click('edit-mode');
  e.click('face-mode');
  // Find a top face (+Y in editor) triangle.
  const topo = buildTriangleTopology(restored.geometry);
  const topTri = topo.triNormals.findIndex(n => n.y > 0.99);
  assert.ok(topTri >= 0);
  app.mesh.selectFaceByTriangle(topTri);
  assert.equal(app.mesh.selectedFaceIndices.size, 32, 'Selects all 32 triangles of top annular face');

  // Inset rejects holed face gracefully with status message; Extrude succeeds cleanly!
  e.click('inset-tool');
  app.insetTool.begin(e.pointer(0));
  app.insetTool.move(e.pointer(40));
  assert.equal(app.insetTool.dragging, false);
  assert.match(e.find('#tool-status').textContent, /without holes/);

  e.click('extrude-tool');
  app.extrudeTool.begin(e.pointer(0));
  app.extrudeTool.move(e.pointer(60));
  app.extrudeTool.end(e.pointer(60));
  const extrudedReport = assertWatertightMesh(restored, 'Plate with hole after holed-face Extrude');
  assert.ok(extrudedReport.metrics.dimensions_mm.z > 10.5, 'Extruded plate thickness increased');
});

test('Uniform scale toggle, SceneSerializer CADSolid persistence, and Binary STL 3D-print export work end-to-end', () => {
  const e = createEditor();
  const app = e.app;
  const cad = app.objects.addCADSolid(cadBoxMesh(60, 40, 10));

  // Uniform scale toggle scales X, Y, Z proportionally in one undo step.
  app.ui.uniformScaleInput.checked = true;
  const scaleX = app.ui.propertyInputs.find(p => p.property === 'scale' && p.axis === 'x').input;
  scaleX.value = '2';
  scaleX.valueAsNumber = 2;
  scaleX.listeners.input();
  assert.deepEqual(cad.scale.toArray(), [2, 2, 2]);
  app.history.undo();
  assert.deepEqual(app.state.selectedObject.scale.toArray(), [1, 1, 1]);

  // SceneSerializer saves & restores CADSolid cleanly.
  const saved = serializeScene(app);
  assert.equal(saved.objects.some(o => o.type === 'CADSolid'), true);
  assert.equal(saved.nameCounts.CADSolid, 1);
  restoreScene(app, saved);
  const restored = app.state.objects.find(o => o.userData.type === 'CADSolid');
  assert.ok(restored);
  assertWatertightMesh(restored, 'Restored CADSolid from SceneSerializer');

  // ExportService produces valid Binary STL with exact Z-up mm dimensions and watertight check.
  app.selection.selectObject(restored);
  const exported = app.exporter.exportSTL();
  assert.equal(exported.validation.printable, true);
  assert.equal(exported.filename, 'cadsolid-1.stl');
  assert.equal(exported.buffer.byteLength, 84 + exported.validation.metrics.triangle_count * 50);
  const view = new DataView(exported.buffer);
  assert.equal(view.getUint32(80, true), exported.validation.metrics.triangle_count);
  assert.match(e.find('#tool-status').textContent, /60 × 40 × 10 mm · Watertight ✓/);

  // Negative scale is detected and winding corrected in STL export.
  restored.scale.set(-1, 1, 1);
  const mirrored = validateFor3DPrinting([restored]);
  assert.equal(mirrored.printable, true);
  assert.ok(mirrored.warnings.some(w => /Negative object scale/.test(w)));
  const stlBuf = encodeBinarySTL(mirrored.triangles);
  assert.equal(stlBuf.byteLength, 84 + mirrored.triangles.length * 50);
});
