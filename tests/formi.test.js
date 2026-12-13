import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AIController } from '../src/editor/AIController.js';
import { FormiController } from '../src/companion/FormiController.js';

test('privacy overrides attention and pending CAD while retaining the accepted request', () => {
  const poses = [];
  const owl = new FormiController(id => poses.push(id));
  owl.setGuide(true);
  const token = owl.beginGeneration();
  owl.setPrivacy({ focused: true });
  owl.setGaze(1);
  owl.react('wave');
  owl.setPrivacy({ revealed: true });
  owl.setPrivacy({});
  assert.deepEqual(poses, ['idle', 'explain', 'thinking', 'coverEyes', 'lookAway', 'thinking']);
  assert.equal(owl.finishGeneration(token, 'applied'), true);
  owl.react('curious');
  assert.equal(owl.state, 'happy');
  owl.dispose();
});

test('retry and navigation invalidate old CAD outcomes and release the thinking loop', () => {
  const owl = new FormiController(() => {});
  const first = owl.beginGeneration();
  const next = owl.beginGeneration();
  assert.equal(owl.finishGeneration(first, 'applied'), false);
  assert.equal(owl.state, 'thinking');
  owl.finishGeneration(next, 'failed');
  assert.equal(owl.state, 'sad');
  const retry = owl.beginGeneration();
  owl.finishGeneration(retry, 'cancelled');
  assert.equal(owl.state, 'idle');
  const abandoned = owl.beginGeneration();
  owl.reset();
  assert.equal(owl.finishGeneration(abandoned, 'failed'), false);
  assert.equal(owl.state, 'idle');
  owl.dispose();
});

test('releasing a drag restores a visible guide, and repeated input keeps one pose', () => {
  const poses = [];
  const owl = new FormiController(id => poses.push(id));
  owl.setGuide(true, true);
  owl.setDragging(true);
  owl.setDragging(false);
  owl.setGuide(true, true);
  owl.setGuide(false);
  owl.setGaze(-1);
  owl.setGaze(-.5);
  owl.setSleeping(true);
  assert.deepEqual(poses, ['idle', 'point', 'dragging', 'point', 'idle', 'lookLeft', 'sleep']);
  owl.dispose();
});

test('Formi ships a matching animation and transparent fallback for each state', () => {
  const assets = new URL('../public/formi/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('../src/companion/animations.json', import.meta.url), 'utf8'));
  const model = readFileSync(new URL(manifest.model, assets));
  assert.equal(model.toString('ascii', 0, 4), 'glTF');
  assert.equal(model.readUInt32LE(8), model.length);
  const data = JSON.parse(model.toString('utf8', 20, 20 + model.readUInt32LE(12)));
  assert.equal(data.scenes[data.scene ?? 0].name, 'Formi');
  const ids = manifest.states.map(state => state.id);
  assert.equal(new Set(ids).size, 19);
  assert.deepEqual(data.animations.map(clip => clip.name).sort(), ids.sort());
  for (const { id, still } of manifest.states) {
    const png = readFileSync(new URL(still, assets));
    assert.equal(png.toString('ascii', 1, 4), 'PNG', id);
    assert.equal(png[25], 6, id); // Truecolour with alpha
  }
});

test('Formi and Creator labels preserve conversation roles and message text', t => {
  const rows = [];
  const history = { appendChild: row => rows.push(row) };
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = {
    querySelector: selector => selector === '#ai-history' ? history : null,
    createElement: () => ({})
  };
  const ai = new AIController({});
  ai.renderMessage(Object.freeze({ role: 'user', content: 'A 10 mm cube' }));
  ai.renderMessage(Object.freeze({ role: 'assistant', content: 'Cube added.' }));
  assert.deepEqual(rows.map(row => row.textContent), ['Creator: A 10 mm cube', 'Formi: Cube added.']);
  assert.deepEqual(rows.map(row => row.className), ['ai-message ai-message-user', 'ai-message ai-message-assistant']);
});
