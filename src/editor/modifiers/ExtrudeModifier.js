import * as THREE from 'three';
import { facePoints, faceLoop } from '../QuadTopology.js';
import {
  buildCreasedIndexedGeometry,
  buildTriangleTopology,
  edgeKey,
  isIndependentQuadMesh
} from '../MeshTopology.js';

function extrudeTriangleRegion(geometry, selectedTriangles, amount) {
  const topology = buildTriangleTopology(geometry);
  if (!Array.isArray(selectedTriangles) || selectedTriangles.length === 0) {
    throw new Error('Select at least one face to extrude');
  }

  const selectedSet = new Set();
  for (const t of selectedTriangles) {
    if (!Number.isInteger(t) || t < 0 || t >= topology.triangles.length) {
      throw new Error('Invalid face selection for Extrude');
    }
    selectedSet.add(t);
  }

  // Area-weighted outward normal over selected triangles.
  const normal = new THREE.Vector3();
  for (const t of selectedSet) {
    normal.addScaledVector(topology.triNormals[t], topology.triAreas[t]);
  }
  if (normal.lengthSq() < 1e-16) {
    throw new Error('Cannot extrude a degenerate face');
  }
  normal.normalize();

  if (Math.abs(amount) < 1e-6) {
    const copy = geometry.clone();
    copy.parameters = { ...geometry.parameters };
    return copy;
  }

  const offset = normal.multiplyScalar(amount);

  // Track which vertices are used by selected vs unselected triangles.
  const usedInSelected = new Uint8Array(topology.vertices.length);
  const usedInUnselected = new Uint8Array(topology.vertices.length);

  for (let t = 0; t < topology.triangles.length; t++) {
    const target = selectedSet.has(t) ? usedInSelected : usedInUnselected;
    const [a, b, c] = topology.triangles[t];
    target[a] = 1;
    target[b] = 1;
    target[c] = 1;
  }

  // Collect boundary directed edges (a -> b) of the selected region.
  const selectedDirected = new Map();
  for (const t of selectedSet) {
    const [a, b, c] = topology.triangles[t];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = edgeKey(u, v);
      let list = selectedDirected.get(key);
      if (!list) {
        list = [];
        selectedDirected.set(key, list);
      }
      list.push([u, v]);
    }
  }

  const boundaryEdges = [];
  for (const list of selectedDirected.values()) {
    if (list.length === 1) {
      boundaryEdges.push(list[0]);
    }
  }

  const outVerts = topology.vertices.map(v => [v.x, v.y, v.z]);
  const liftedId = new Int32Array(topology.vertices.length).fill(-1);

  for (let v = 0; v < topology.vertices.length; v++) {
    if (!usedInSelected[v]) continue;
    const p = topology.vertices[v];
    if (!usedInUnselected[v]) {
      // Strictly interior vertex of selected patch: move in place.
      outVerts[v] = [p.x + offset.x, p.y + offset.y, p.z + offset.z];
      liftedId[v] = v;
    } else {
      // Boundary vertex: duplicate so unselected faces remain anchored.
      liftedId[v] = outVerts.length;
      outVerts.push([p.x + offset.x, p.y + offset.y, p.z + offset.z]);
    }
  }

  // Keep every existing triangle at its exact original index (selected caps use lifted vertices).
  const outTris = topology.triangles.map((tri, t) => (
    selectedSet.has(t)
      ? [liftedId[tri[0]], liftedId[tri[1]], liftedId[tri[2]]]
      : [tri[0], tri[1], tri[2]]
  ));

  // Connect boundary rim (a -> b) to lifted cap (a' -> b') with outward-oriented side walls.
  for (const [a, b] of boundaryEdges) {
    const aCap = liftedId[a];
    const bCap = liftedId[b];
    outTris.push([a, b, bCap]);
    outTris.push([a, bCap, aCap]);
  }

  const result = buildCreasedIndexedGeometry(outVerts, outTris, 35);
  result.parameters = { ...geometry.parameters };
  return result;
}

export class ExtrudeModifier {
  apply(geometry, { face, triangles, amount = 0 } = {}) {
    if (!Number.isFinite(amount) || Math.abs(amount) > 1000) {
      throw new Error('Invalid extrusion distance');
    }
    if (triangles !== undefined || !isIndependentQuadMesh(geometry)) {
      return extrudeTriangleRegion(geometry, triangles, amount);
    }
    if (Math.abs(amount) > 10) throw new Error('Invalid extrusion distance');
    const loop = faceLoop(geometry, face), points = facePoints(geometry, face);
    const normal = new THREE.Vector3().subVectors(points[1], points[0])
      .cross(new THREE.Vector3().subVectors(points[2], points[0])).normalize();
    if (normal.lengthSq() < 0.5) throw new Error('Cannot extrude a degenerate face');
    if (Math.abs(amount) < 1e-6) return geometry.clone();
    const offset = normal.multiplyScalar(amount);
    const positions = Array.from(geometry.attributes.position.array);
    const indices = Array.from(geometry.index.array);
    const uvs = geometry.attributes.uv ? Array.from(geometry.attributes.uv.array) : new Array(positions.length / 3 * 2).fill(0);
    // Move only the cap; original boundary remains attached to the other faces.
    for (const id of loop) for (let c = 0; c < 3; c++) positions[id * 3 + c] += offset.getComponent(c);
    for (let i = 0; i < 4; i++) {
      const a = points[i], b = points[(i + 1) % 4];
      const start = positions.length / 3;
      for (const p of [a, b, b.clone().add(offset), a.clone().add(offset)]) positions.push(...p.toArray());
      uvs.push(0,0, 1,0, 1,1, 0,1);
      indices.push(start, start+1, start+2, start, start+2, start+3);
    }
    const result = new THREE.BufferGeometry();
    result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    result.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    result.setIndex(indices);
    result.parameters = {...geometry.parameters};
    result.computeVertexNormals(); result.computeBoundingBox(); result.computeBoundingSphere();
    return result;
  }
}
