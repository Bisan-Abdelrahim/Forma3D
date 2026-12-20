import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AdaptiveWorkspace, editableBounds, engineeringStep, frameWorkspaceObjects, viewHeightAt } from '../src/editor/AdaptiveWorkspace.js';
import { ViewService } from '../src/editor/ViewService.js';
import { MeshEditor } from '../src/editor/MeshEditor.js';
import { encodeBinarySTL, validateFor3DPrinting } from '../src/editor/ExportService.js';

function viewportFixture(orthographic = false, width = 480, height = 640) {
  const scene = new THREE.Scene();
  const perspectiveCamera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000);
  const orthographicCamera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1000);
  const label = { textContent: '' };
  const editor = {
    state: { objects: [], selectedObjects: [] },
    ui: { viewport: { clientWidth: width, clientHeight: height,
      ownerDocument: { getElementById: () => label } } }
  };
  const viewport = {
    editor, scene, perspectiveCamera, orthographicCamera, camera: orthographic ? orthographicCamera : perspectiveCamera,
    orthoHeight: 10,
    controls: { target: new THREE.Vector3(), enableDamping: true, update() {} },
    transformControls: {},
    resizeRenderer() {
      if (this.camera.isOrthographicCamera) {
        const half = this.orthoHeight / 2;
        Object.assign(this.camera, { left: -half * width / height, right: half * width / height, top: half, bottom: -half });
      } else this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
  };
  viewport.camera.position.set(5, 4, 5);
  viewport.camera.lookAt(0, 0, 0);
  viewport.resizeRenderer();
  editor.viewport = viewport;
  viewport.workspace = new AdaptiveWorkspace(viewport);
  viewport.workspace.setup();
  const add = (w, h, d, position = [0, 0, 0], type = 'CADSolid') => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial());
    mesh.position.fromArray(position);
    mesh.userData.type = type;
    scene.add(mesh);
    editor.state.objects.push(mesh);
    return mesh;
  };
  return { editor, viewport, add, label };
}

function assertFrame(camera, bounds) {
  camera.updateMatrixWorld(true);
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const point = new THREE.Vector3(x, y, z).project(camera);
        assert.ok(point.toArray().every(value => Math.abs(value) <= 1), `clipped point ${[x, y, z]}`);
      }
    }
  }
}

function binaryDimensions(triangles) {
  const stl = new DataView(encodeBinarySTL(triangles));
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  for (let triangle = 0; triangle < stl.getUint32(80, true); triangle++) {
    for (let vertex = 0; vertex < 3; vertex++) {
      const offset = 96 + triangle * 50 + vertex * 12;
      bounds.expandByPoint(point.set(stl.getFloat32(offset, true), stl.getFloat32(offset + 4, true), stl.getFloat32(offset + 8, true)));
    }
  }
  return bounds.getSize(new THREE.Vector3()).toArray();
}

test('5, 100, and 500 mm solids frame and export at true size in both camera projections', () => {
  const steps = [];
  for (const size of [5, 100, 500]) {
    for (const ortho of [false, true]) {
      const { editor, viewport, add, label } = viewportFixture(ortho);
      const object = add(size, size / 2, size / 4, [15, 8, -10]);
      object.updateMatrix();
      const before = object.matrix.toArray();
      frameWorkspaceObjects(editor, [object]);
      assertFrame(viewport.camera, editableBounds(editor.state.objects));
      assert.deepEqual(object.matrix.toArray(), before);
      const report = validateFor3DPrinting([object]);
      assert.equal(report.checks.watertight, true);
      assert.deepEqual(binaryDimensions(report.triangles), [size, size / 4, size / 2]);
      assert.match(label.textContent, /^Grid: [\d.,]+ mm/);
      assert.ok(viewport.controls.minDistance < viewport.controls.maxDistance);
      assert.ok(viewport.camera.near < viewport.camera.far);
      if (!ortho) steps.push(viewport.workspace.spacing);
    }
  }
  assert.ok(steps[0] < steps[1] && steps[1] < steps[2], steps.join(', '));
  assert.deepEqual([0.7, 3, 9, 31, 71].map(engineeringStep), [1, 5, 10, 50, 100]);
});

test('assembly framing excludes helpers and unrelated objects, while scene grid follows zoom and geometry changes', () => {
  const { editor, viewport, add, label } = viewportFixture();
  const first = add(100, 30, 20);
  const second = add(5, 4, 3, [540, 10, 5]);
  const primitive = add(2, 2, 2, [-600, 0, 0], 'Cube');
  const hidden = add(5, 5, 5, [5000, 0, 0]);
  hidden.visible = false;
  const helper = new THREE.Mesh(new THREE.BoxGeometry(5000, 5000, 5000));
  first.add(helper);
  const assemblyBounds = editableBounds(editor.state.objects, [first, second]);
  assert.equal(assemblyBounds.min.x, -50);
  assert.equal(assemblyBounds.max.x, 542.5);
  assert.equal(editableBounds(editor.state.objects).min.x, -601);
  frameWorkspaceObjects(editor, [first, second]);
  assertFrame(viewport.camera, assemblyBounds);
  assert.ok(viewport.controls.target.distanceTo(assemblyBounds.getCenter(new THREE.Vector3())) < 1e-9);
  const gridGeometry = viewport.workspace.grid.geometry;
  const coarseStep = viewport.workspace.spacing;
  frameWorkspaceObjects(editor, [second]);
  assert.ok(viewport.workspace.spacing < coarseStep);
  assert.equal(viewport.workspace.overviewGrid.visible, true);
  assert.match(label.textContent, /overview \d+ mm/);
  assert.equal(viewport.workspace.grid.geometry, gridGeometry);
  assert.ok(gridGeometry.attributes.position.count <= 200);
  assert.ok(!editor.state.objects.includes(viewport.workspace.grid));
  const pose = viewport.camera.position.clone();
  const target = viewport.controls.target.clone();
  const previousFar = viewport.camera.far;
  const previousMax = viewport.controls.maxDistance;
  first.geometry = new THREE.BoxGeometry(2200, 1400, 650);
  viewport.workspace.update(performance.now() + 200);
  assert.ok(viewport.camera.far > previousFar);
  assert.ok(viewport.controls.maxDistance > previousMax);
  const expandedFar = viewport.camera.far;
  first.geometry = new THREE.BoxGeometry(5, 4, 3);
  viewport.workspace.update(performance.now() + 400);
  assert.equal(viewport.workspace.bounds.max.x, 542.5);
  assert.ok(viewport.camera.far < expandedFar);
  assert.ok(viewport.camera.position.equals(pose));
  assert.ok(viewport.controls.target.equals(target));
  assert.deepEqual(primitive.position.toArray(), [-600, 0, 0]);
});

test('small CAD parts retain scale and sync the cube across framing and projection changes', () => {
  const { editor, viewport, add } = viewportFixture();
  const view = new ViewService(editor);
  const events = [];
  viewport.viewCube = {
    cancelTransition() { events.push('cancel'); },
    syncFromCamera() { events.push('sync'); }
  };
  view.frameObjects([add(0.02, 0.01, 0.01)]);
  const height = () => viewHeightAt(viewport.camera, viewport.camera.position.distanceTo(viewport.controls.target));
  const before = height();
  assert.ok(before > 0 && before < 0.1);
  view.setProjection('orthographic');
  assert.ok(Math.abs(height() - before) < 1e-6);
  view.setProjection('perspective');
  assert.ok(Math.abs(height() - before) < 1e-6);
  assert.deepEqual(events, ['cancel', 'sync', 'cancel', 'sync', 'cancel', 'sync']);
});

test('preset changes preserve apparent scale and edit handles track camera zoom', () => {
  const { editor, viewport, add } = viewportFixture();
  const object = add(500, 200, 100);
  const view = new ViewService(editor);
  frameWorkspaceObjects(editor, [object]);
  const target = viewport.controls.target.clone();
  const before = viewHeightAt(viewport.camera, viewport.camera.position.distanceTo(target));
  view.setPreset('front');
  assert.ok(Math.abs(viewHeightAt(viewport.camera, 0) - before) < 1e-6);
  viewport.camera.zoom = 4;
  view.setPreset('perspective');
  assert.ok(Math.abs(viewHeightAt(viewport.camera, viewport.camera.position.distanceTo(target)) - before / 4) < 1e-6);
  assert.equal(viewport.transformControls.camera, viewport.camera);

  editor.state.selectedObject = object;
  const marker = new THREE.Object3D();
  const edge = new THREE.Object3D();
  edge.scale.y = 50;
  const mesh = new MeshEditor(editor);
  Object.assign(mesh, { vertexMarkers: [marker], edgeMarkers: [edge],
    vertexMarkerGeometry: new THREE.SphereGeometry(0.09), activeMarkerScale: 1 });
  mesh.updateWorkspaceMarkers(viewport.camera, 640);
  const first = marker.scale.x;
  viewport.camera.position.multiplyScalar(0.5);
  mesh.updateWorkspaceMarkers(viewport.camera, 640);
  assert.ok(Math.abs(marker.scale.x / first - 0.5) < 1e-6);
  assert.equal(edge.scale.y, 50);
  assert.equal(edge.scale.x, marker.scale.x);
});
