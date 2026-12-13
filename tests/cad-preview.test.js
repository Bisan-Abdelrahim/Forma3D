import test from 'node:test';
import assert from 'node:assert/strict';
import { CadPreview, validateMeshResponse } from '../src/editor/CadPreview.js';
import { editorLayout } from '../src/editor/EditorLayout.js';

function meshPayload(overrides = {}) {
  return {
    format: 'indexed-triangular-mesh',
    units: 'mm',
    up_axis: 'Z',
    verification_level: 'requirement_verified',
    vertices: [
      [-10, -5, -2], [10, -5, -2], [10, 5, -2], [-10, 5, -2],
      [-10, -5, 2], [10, -5, 2], [10, 5, 2], [-10, 5, 2]
    ],
    triangles: [
      [0, 2, 1], [0, 3, 2],
      [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4],
      [2, 3, 7], [2, 7, 6],
      [1, 2, 6], [1, 6, 5],
      [3, 0, 4], [3, 4, 7]
    ],
    geometry: {
      dimensions_mm: { x: 20, y: 10, z: 4 },
      volume_mm3: 800,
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
    },
    ...overrides
  };
}

function meshResponse(overrides = {}) {
  return new Response(JSON.stringify(meshPayload(overrides)), {
    headers: { 'Content-Type': 'application/vnd.forma3d.mesh+json' }
  });
}

function setup(t) {
  const fields = new Map();
  const previous = globalThis.document;
  globalThis.document = {
    querySelector(selector) {
      if (!fields.has(selector)) fields.set(selector, { removeAttribute(name) { delete this[name]; } });
      return fields.get(selector);
    }
  };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });

  const added = [];
  const editor = {
    events: new AbortController(),
    listen: (button, type, callback) => { button[type] = callback; },
    objects: {
      addCADSolid(mesh) {
        const obj = { name: `CADSolid ${added.length + 1}`, mesh };
        added.push(obj);
        return obj;
      }
    }
  };
  const preview = new CadPreview(editor, 'http://localhost.test/api/cad/preview');
  preview.bind({ bindTrigger: true });
  preview.input.value = '  Create a centered box measuring 20 x 10 x 4 mm.  ';
  t.after(() => preview.dispose());
  return { preview, editor, added };
}

test('editor layout uses Stage 3 CAD AI with no Ollama UI and includes Export STL', () => {
  const html = editorLayout();
  assert.match(html, /id="ai-send"/);
  assert.match(html, /Stage 3 CAD/);
  assert.match(html, /id="export-stl"/);
  assert.doesNotMatch(html, /ollama/i);
  assert.doesNotMatch(html, /id="cad-send"/);
});

test('Stage 3 CAD request sends instruction with mesh Accept header and adds CADSolid to the editor', async t => {
  const { preview, added } = setup(t);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => meshResponse());

  await preview.send.click();

  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, preview.url);
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.headers.Accept, 'application/vnd.forma3d.mesh+json');
  assert.deepEqual(JSON.parse(options.body), { instruction: 'Create a centered box measuring 20 x 10 x 4 mm.' });
  assert.equal(added.length, 1);
  assert.equal(added[0].name, 'CADSolid 1');
  assert.match(preview.status.textContent, /CADSolid 1 added to the scene · X 20 mm · Y 10 mm · Z 4 mm/);
  assert.equal(preview.send.disabled, false);
});

test('companion waits for actual CAD insertion, distinguishes failed retries and cancels on teardown', async t => {
  const { preview, editor, added } = setup(t);
  const events = [];
  editor.companion = {
    beginGeneration() {
      const token = Symbol();
      events.push({ token, state: 'thinking' });
      return token;
    },
    finishGeneration(token, state) {
      events.push({ token, state, inserted: added.length });
    }
  };
  let resolveMesh;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { resolveMesh = resolve; }));
  editor.readOnly = true;
  await preview.generate();
  assert.equal(events.length, 0);
  editor.readOnly = false;
  const pending = preview.generate();
  await preview.generate();
  assert.deepEqual(events.map(e => e.state), ['thinking']);
  resolveMesh(meshResponse());
  await pending;
  assert.deepEqual(events[1], { token: events[0].token, state: 'applied', inserted: 1 });

  editor.objects.addCADSolid = () => null;
  const retry = preview.generate();
  resolveMesh(meshResponse());
  await retry;
  assert.notEqual(events[2].token, events[0].token);
  assert.deepEqual(events[3], { token: events[2].token, state: 'failed', inserted: 1 });

  const abandoned = preview.generate();
  preview.dispose();
  editor.companion = null;
  resolveMesh(meshResponse());
  await abandoned;
  assert.deepEqual(events[5], { token: events[4].token, state: 'cancelled', inserted: 1 });
});

test('CAD errors and malformed/unverified mesh payloads are rejected cleanly', async t => {
  const { preview, added } = setup(t);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Verification failed.' }, { status: 422 }));
  await preview.generate();
  assert.match(preview.status.textContent, /Verification failed/);
  assert.equal(added.length, 0);

  fetchMock.mock.mockImplementation(async () => new Response('not json', {
    headers: { 'content-type': 'application/vnd.forma3d.mesh+json' }
  }));
  await preview.generate();
  assert.match(preview.status.textContent, /invalid JSON/);
  assert.equal(added.length, 0);

  fetchMock.mock.mockImplementation(async () => meshResponse({
    mesh_validation: { success: true, checks: { watertight: false } }
  }));
  await preview.generate();
  assert.match(preview.status.textContent, /validation checks failed/);
  assert.equal(added.length, 0);
  assert.equal(preview.send.disabled, false);

  assert.throws(() => validateMeshResponse(meshPayload({ triangles: [[0, 1, 999]] })), /invalid triangle indices/);
});

test('Stage 3 CAD requests respect read-only projects, Edit Mode, in-flight duplicates and editor teardown', async t => {
  const { preview, editor, added } = setup(t);
  let finish;
  const fetchMock = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));

  editor.readOnly = true;
  preview.updateButton();
  assert.equal(preview.send.disabled, true);
  await preview.generate();
  assert.equal(fetchMock.mock.callCount(), 0);

  editor.readOnly = false;
  editor.mesh = { editMode: true };
  preview.updateButton();
  await preview.generate();
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.match(preview.status.textContent, /Exit Edit Mode/);

  editor.mesh.editMode = false;
  const pending = preview.generate();
  await preview.generate();
  assert.equal(fetchMock.mock.callCount(), 1);

  editor.disposed = true;
  editor.events.abort();
  preview.dispose();
  assert.equal(fetchMock.mock.calls[0].arguments[1].signal.aborted, true);
  finish(meshResponse());
  await pending;
  assert.equal(added.length, 0);
});
