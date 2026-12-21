import test from 'node:test';
import assert from 'node:assert/strict';
import {ParticleMorph, scanReveal} from '../src/components/GeometryMotion.js';
import {BoxGeometry} from 'three';

test('particle identities survive assembly, reversible morphs and dispersal', () => {
  const system = new ParticleMorph({columns:24,rows:8});
  const points = system.attribute.array;
  for (const shape of Object.keys(system.shapes)) {
    system.morph('knot',shape,1,Infinity);
    assert.ok(points.every(Number.isFinite));
    assert.deepEqual(points,system.shapes[shape]);
  }
  system.assemble('ring',1,Infinity);
  assert.deepEqual(points,system.shapes.ring);
  system.disperse('ring',1,Infinity);
  assert.deepEqual(points,system.shapes.cloud);
  system.dispose();
});

test('scan follows progress in either direction', () => {
  const scan = scanReveal(new BoxGeometry());
  for (const t of [0,.5,1,.5,0]) {
    scan.update(t,1);
    assert.equal(scan.group.children[2].visible,t===.5);
    assert.equal(scan.group.children[0].visible,t>0);
  }
  scan.dispose();
});
