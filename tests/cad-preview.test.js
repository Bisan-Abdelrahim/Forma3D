import test from 'node:test';
import assert from 'node:assert/strict';
import { CadPreview } from '../src/editor/CadPreview.js';
import { editorLayout } from '../src/editor/EditorLayout.js';

// A single binary facet exercises the transport and viewer boundary without a CAD engine.
function stlResponse() {
  const bytes = new ArrayBuffer(134);
  const view = new DataView(bytes);
  view.setUint32(80, 1, true);
  [0, 0, 1, 0, 0, 0, 2, 3, 0, 0, 0, 4].forEach((n, i) => view.setFloat32(84 + 4 * i, n, true));
  return new Response(bytes, { headers: { 'Content-Type': 'model/stl' } });
}

function setup(t, draw) {
  const fields = new Map();
  const previous = globalThis.document;
  globalThis.document = {
    querySelector(selector) {
      if (!fields.has(selector)) fields.set(selector, { removeAttribute(name) { delete this[name]; } });
      return fields.get(selector);
    }
  };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const editor = { events: new AbortController(), listen: (button, type, callback) => { button[type] = callback; } };
  const preview = new CadPreview(editor, 'http://localhost.test/api/cad/preview', draw);
  preview.bind();
  preview.input.value = '  test prompt  ';
  preview.result.hidden = true;
  t.after(() => preview.dispose());
  return preview;
}

test('CAD preview is opt-in and retains the existing Ollama action', () => {
  assert.doesNotMatch(editorLayout(), /id="cad-send"/);
  assert.match(editorLayout(true), /id="cad-send"/);
  assert.match(editorLayout(true), /id="ai-send"/);
});

test('CAD button sends only the instruction and exposes the STL with CAD-axis dimensions', async t => {
  let drawCalls = 0, released = 0;
  const preview = setup(t, (_host, geometry) => {
    assert.equal(geometry.attributes.position.count, 3);
    drawCalls++;
    return () => { released++; };
  });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => stlResponse());
  await preview.send.click();
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, preview.url);
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'omit');
  assert.deepEqual(JSON.parse(options.body), { instruction: 'test prompt' });
  assert.equal(preview.result.hidden, false);
  assert.equal(preview.dimensions.textContent, 'X 2 mm · Y 3 mm · Z 4 mm');
  assert.match(preview.download.href, /^blob:/);
  assert.equal(preview.send.disabled, false);
  await preview.generate();
  assert.equal(drawCalls, 2);
  assert.equal(released, 1);
  fetchMock.mock.mockImplementation(async () => Response.json({ error: 'Unverified' }, { status: 422 }));
  await preview.generate();
  assert.equal(preview.result.hidden, true);
  assert.equal(preview.download.href, undefined);
  preview.dispose();
  assert.equal(released, 2);
  assert.equal(preview.download.href, undefined);
});

test('CAD errors and malformed STL cannot make a download or change the project', async t => {
  const preview = setup(t, () => assert.fail('should not draw'));
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Verification failed.' }, { status: 422 }));
  await preview.generate();
  assert.match(preview.status.textContent, /Verification failed/);
  fetchMock.mock.mockImplementation(async () => new Response(new ArrayBuffer(100), { headers: { 'content-type': 'model/stl' } }));
  await preview.generate();
  assert.match(preview.status.textContent, /invalid binary STL/);
  assert.equal(preview.result.hidden, true);
  assert.equal(preview.download.href, undefined);
  assert.equal(preview.send.disabled, false);
});

test('CAD requests respect read-only projects, in-flight duplicates and editor teardown', async t => {
  const preview = setup(t, () => assert.fail('should not draw'));
  let finish;
  const fetchMock = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
  preview.editor.readOnly = true;
  preview.updateButton();
  assert.equal(preview.send.disabled, true);
  await preview.generate();
  assert.equal(fetchMock.mock.callCount(), 0);
  preview.editor.readOnly = false;
  preview.updateButton();
  const pending = preview.generate();
  await preview.generate();
  assert.equal(fetchMock.mock.callCount(), 1);
  preview.editor.disposed = true;
  preview.editor.events.abort();
  preview.dispose();
  assert.equal(fetchMock.mock.calls[0].arguments[1].signal.aborted, true);
  finish(stlResponse());
  await pending;
  assert.equal(preview.result.hidden, true);
  assert.equal(preview.download.href, undefined);
});
