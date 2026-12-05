import * as THREE from 'three';
import { facePoints, faceLoop } from '../QuadTopology.js';
import {
  buildCreasedIndexedGeometry,
  buildTriangleTopology,
  edgeKey,
  isIndependentQuadMesh
} from '../MeshTopology.js';

function insetTriangleRegion(geometry, selectedTriangles, amount) {
  const topology = buildTriangleTopology(geometry);
  if (!Array.isArray(selectedTriangles) || selectedTriangles.length === 0) {
    throw new Error('Select a face for Inset');
  }

  const selectedSet = new Set();
  for (const t of selectedTriangles) {
    if (!Number.isInteger(t) || t < 0 || t >= topology.triangles.length) {
      throw new Error('Invalid face selection for Inset');
    }
    selectedSet.add(t);
  }

  // Compute area-weighted normal & verify all selected triangles are flat/coplanar.
  const normal = new THREE.Vector3();
  let totalArea = 0;
  for (const t of selectedSet) {
    normal.addScaledVector(topology.triNormals[t], topology.triAreas[t]);
    totalArea += topology.triAreas[t];
  }
  if (totalArea <= 1e-12 || normal.lengthSq() < 1e-16) {
    throw new Error('Select a non-degenerate face for Inset');
  }
  normal.normalize();

  const origin = topology.vertices[topology.triangles[selectedTriangles[0]][0]];
  const planeTol = Math.max(topology.scale * 1e-4, 1e-5);
  const regionVerts = new Set();

  for (const t of selectedSet) {
    if (topology.triNormals[t].dot(normal) < 0.999) {
      throw new Error('Inset needs a flat face');
    }
    for (const v of topology.triangles[t]) {
      regionVerts.add(v);
      const dist = Math.abs(topology.vertices[v].clone().sub(origin).dot(normal));
      if (dist > planeTol) {
        throw new Error('Inset needs a flat face');
      }
    }
  }

  // Extract boundary directed edges of selected region.
  const directed = new Map();
  for (const t of selectedSet) {
    const [a, b, c] = topology.triangles[t];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = edgeKey(u, v);
      let list = directed.get(key);
      if (!list) {
        list = [];
        directed.set(key, list);
      }
      list.push([u, v]);
    }
  }

  const boundaryEdges = [];
  for (const list of directed.values()) {
    if (list.length === 1) boundaryEdges.push(list[0]);
  }
  if (boundaryEdges.length < 3) {
    throw new Error('Inset needs a bounded flat face');
  }

  // Verify boundary forms a single simple closed loop (no interior holes).
  const nextMap = new Map();
  for (const [u, v] of boundaryEdges) {
    if (nextMap.has(u)) {
      throw new Error('Inset needs a simple face boundary');
    }
    nextMap.set(u, v);
  }
  const loop = [];
  let current = boundaryEdges[0][0];
  const seen = new Set();
  while (!seen.has(current)) {
    seen.add(current);
    loop.push(current);
    current = nextMap.get(current);
    if (current === undefined) throw new Error('Inset needs a closed face boundary');
  }
  if (current !== boundaryEdges[0][0] || loop.length !== boundaryEdges.length) {
    throw new Error('Inset needs a flat face without holes');
  }

  if (amount < 1e-6) {
    const copy = geometry.clone();
    copy.parameters = { ...geometry.parameters };
    return copy;
  }

  // Compute centroid of boundary loop.
  const center = new THREE.Vector3();
  for (const v of loop) center.add(topology.vertices[v]);
  center.divideScalar(loop.length);

  // Validate that lerping toward centroid keeps all border triangles positive-area & non-inverted.
  const edgeVec = new THREE.Vector3();
  const inVec = new THREE.Vector3();
  const cross = new THREE.Vector3();
  const minAreaTol = totalArea * 1e-8;

  for (const [u, v] of boundaryEdges) {
    const pu = topology.vertices[u];
    const pv = topology.vertices[v];
    const puIn = pu.clone().lerp(center, amount);
    const pvIn = pv.clone().lerp(center, amount);
    edgeVec.subVectors(pv, pu);
    inVec.subVectors(pvIn, pu);
    if (cross.crossVectors(edgeVec, inVec).dot(normal) <= minAreaTol) {
      throw new Error('Inset needs a flat convex face');
    }
    edgeVec.subVectors(pvIn, pu);
    inVec.subVectors(puIn, pu);
    if (cross.crossVectors(edgeVec, inVec).dot(normal) <= minAreaTol) {
      throw new Error('Inset needs a flat convex face');
    }
  }

  const outVerts = topology.vertices.map(v => [v.x, v.y, v.z]);
  const innerId = new Int32Array(topology.vertices.length).fill(-1);

  for (const v of regionVerts) {
    const innerPos = topology.vertices[v].clone().lerp(center, amount);
    innerId[v] = outVerts.length;
    outVerts.push([innerPos.x, innerPos.y, innerPos.z]);
  }

  // Keep inner cap triangles at the exact same indices so Extrude can immediately act on them.
  const outTris = topology.triangles.map((tri, t) => (
    selectedSet.has(t)
      ? [innerId[tri[0]], innerId[tri[1]], innerId[tri[2]]]
      : [tri[0], tri[1], tri[2]]
  ));

  // Add watertight border triangles connecting original boundary (u -> v) to inner boundary (uIn -> vIn).
  for (const [u, v] of boundaryEdges) {
    const uIn = innerId[u];
    const vIn = innerId[v];
    outTris.push([u, v, vIn]);
    outTris.push([u, vIn, uIn]);
  }

  const result = buildCreasedIndexedGeometry(outVerts, outTris, 35);
  result.parameters = { ...geometry.parameters };
  return result;
}

// Proportional inset around the center of a planar convex quad (Cube) or flat convex triangle region (CADSolid/general).
export class InsetModifier {
  apply(geometry, { face, triangles, amount = 0 } = {}) {
    if (!Number.isFinite(amount) || amount < 0 || amount > 0.95) throw new Error('Inset amount must be 0..0.95');
    if (triangles !== undefined || !isIndependentQuadMesh(geometry)) {
      return insetTriangleRegion(geometry, triangles, amount);
    }
    const loop = faceLoop(geometry,face), points = facePoints(geometry,face);
    const center = new THREE.Vector3(); for (const p of points) center.add(p); center.multiplyScalar(0.25);
    if (amount < 1e-6) { const copy = geometry.clone(); copy.parameters = {...geometry.parameters}; return copy; }
    const edge = (a,b) => new THREE.Vector3().subVectors(b,a);
    const normal = edge(points[0],points[1]).cross(edge(points[1],points[2]));
    const scale = Math.max(...points.map(p => p.distanceTo(center)));
    if (normal.length() < scale*scale*1e-8) throw new Error('Select a non-degenerate face for Inset');
    normal.normalize();
    if (points.some(p => Math.abs(edge(points[0],p).dot(normal)) > scale*1e-5) ||
        points.some((p,i) => edge(p,points[(i+1)%4]).cross(edge(points[(i+1)%4],points[(i+2)%4])).dot(normal) <= scale*scale*1e-8)) {
      throw new Error('Inset needs a flat convex face');
    }
    const inner = points.map(p => p.clone().lerp(center,amount));
    const positions = Array.from(geometry.attributes.position.array), indices = Array.from(geometry.index.array);
    const attribute = geometry.attributes.uv;
    const uv = attribute ? Array.from(attribute.array) : new Array(positions.length/3*2).fill(0);
    const tex = loop.map(i => new THREE.Vector2(uv[i*2],uv[i*2+1]));
    const texCenter = new THREE.Vector2(); for (const t of tex) texCenter.add(t); texCenter.multiplyScalar(0.25);
    const innerTex = tex.map(t => t.clone().lerp(texCenter,amount));
    loop.forEach((id,i) => { positions.splice(id*3,3,...inner[i].toArray()); uv.splice(id*2,2,...innerTex[i].toArray()); });
    for (let i=0;i<4;i++) {
      const j=(i+1)%4, start=positions.length/3;
      for (const p of [points[i],points[j],inner[j],inner[i]]) positions.push(...p.toArray());
      for (const t of [tex[i],tex[j],innerTex[j],innerTex[i]]) uv.push(...t.toArray());
      indices.push(start,start+1,start+2,start,start+2,start+3);
    }
    const result=new THREE.BufferGeometry();
    result.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    result.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); result.setIndex(indices);
    result.parameters={...geometry.parameters};
    result.computeVertexNormals(); result.computeBoundingBox(); result.computeBoundingSphere();
    return result;
  }
}
