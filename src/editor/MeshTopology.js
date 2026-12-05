import * as THREE from 'three';
import { faceLoop } from './QuadTopology.js';

export const edgeKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

export function positionKey(x, y, z) {
  return `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
}

// Detect Forma3D's unshared 4-vertex / 6-index quad layout (Cube and quad-modifier outputs).
// Cube-derived quad meshes always carry per-quad UVs; CADSolid meshes do not.
export function isIndependentQuadMesh(geometry) {
  const positions = geometry?.getAttribute?.('position');
  const uv = geometry?.getAttribute?.('uv');
  const index = geometry?.getIndex?.();
  if (!positions || !uv || !index || positions.count < 4) return false;
  if (positions.count % 4 !== 0 || index.count !== (positions.count / 4) * 6) return false;

  const faceCount = positions.count / 4;
  const used = new Uint8Array(positions.count);

  for (let face = 0; face < faceCount; face++) {
    let loop;
    try {
      loop = faceLoop(geometry, face);
    } catch {
      return false;
    }
    for (const vertexIndex of loop) {
      if (vertexIndex < 0 || vertexIndex >= positions.count || used[vertexIndex]) {
        return false;
      }
      used[vertexIndex] = 1;
    }
  }
  return true;
}

// Build welded physical-vertex & triangle adjacency topology for any BufferGeometry.
export function buildTriangleTopology(geometry) {
  const positions = geometry?.getAttribute?.('position');
  const index = geometry?.getIndex?.();
  if (!positions || positions.itemSize !== 3 || positions.count < 3) {
    throw new Error('Geometry has no valid positions');
  }

  const elementCount = index ? index.count : positions.count;
  if (elementCount < 3 || elementCount % 3 !== 0) {
    throw new Error('Geometry does not contain valid triangles');
  }

  const vertices = [];
  const vertexByKey = new Map();
  const bufferToPhysical = new Int32Array(positions.count);
  const physicalToBuffer = [];

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('Geometry contains non-finite vertex positions');
    }
    const key = positionKey(x, y, z);
    let id = vertexByKey.get(key);
    if (id === undefined) {
      id = vertices.length;
      vertexByKey.set(key, id);
      vertices.push(new THREE.Vector3(x, y, z));
      physicalToBuffer.push([]);
    }
    bufferToPhysical[i] = id;
    physicalToBuffer[id].push(i);
  }

  const box = new THREE.Box3().setFromBufferAttribute(positions);
  const scale = Math.max(box.getSize(new THREE.Vector3()).length(), 1e-6);

  const triangleCount = elementCount / 3;
  const triangles = [];
  const rawTriangles = [];
  const triNormals = [];
  const triAreas = [];
  const edges = new Map();

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  for (let t = 0; t < triangleCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    const a = bufferToPhysical[i0];
    const b = bufferToPhysical[i1];
    const c = bufferToPhysical[i2];

    rawTriangles.push([i0, i1, i2]);
    triangles.push([a, b, c]);

    ab.subVectors(vertices[b], vertices[a]);
    ac.subVectors(vertices[c], vertices[a]);
    const cross = new THREE.Vector3().crossVectors(ab, ac);
    const len = cross.length();
    triAreas.push(len * 0.5);
    triNormals.push(len > 1e-18 ? cross.divideScalar(len) : new THREE.Vector3());

    if (a === b || b === c || c === a) continue;

    const triEdges = [[a, b], [b, c], [c, a]];
    for (const [u, v] of triEdges) {
      const key = edgeKey(u, v);
      let entry = edges.get(key);
      if (!entry) {
        entry = { key, a: Math.min(u, v), b: Math.max(u, v), uses: [] };
        edges.set(key, entry);
      }
      entry.uses.push({ tri: t, a: u, b: v });
    }
  }

  const adjacency = Array.from({ length: triangleCount }, () => []);
  let isClosedManifold = edges.size > 0;

  for (const edge of edges.values()) {
    if (edge.uses.length === 2 && edge.uses[0].a === edge.uses[1].b && edge.uses[0].b === edge.uses[1].a) {
      const t0 = edge.uses[0].tri;
      const t1 = edge.uses[1].tri;
      adjacency[t0].push({ tri: t1, edge });
      adjacency[t1].push({ tri: t0, edge });
    } else {
      isClosedManifold = false;
    }
  }

  return {
    vertices,
    bufferToPhysical,
    physicalToBuffer,
    triangles,
    rawTriangles,
    triNormals,
    triAreas,
    edges,
    adjacency,
    box,
    scale,
    isClosedManifold
  };
}

// Flood-fill all connected triangles coplanar with startTri.
export function collectCoplanarRegion(topology, startTri, normalCosThreshold = 0.9995) {
  if (!Number.isInteger(startTri) || startTri < 0 || startTri >= topology.triangles.length) {
    return [];
  }
  const seedNormal = topology.triNormals[startTri];
  if (seedNormal.lengthSq() < 0.5) return [startTri];

  const seedOrigin = topology.vertices[topology.triangles[startTri][0]];
  const planeTol = Math.max(topology.scale * 1e-4, 1e-6);

  const visited = new Set([startTri]);
  const queue = [startTri];
  const diff = new THREE.Vector3();

  while (queue.length > 0) {
    const current = queue.shift();
    for (const { tri: neighbor } of topology.adjacency[current]) {
      if (visited.has(neighbor)) continue;
      if (topology.triNormals[neighbor].dot(seedNormal) < normalCosThreshold) continue;

      const verts = topology.triangles[neighbor];
      let onPlane = true;
      for (const v of verts) {
        diff.subVectors(topology.vertices[v], seedOrigin);
        if (Math.abs(diff.dot(seedNormal)) > planeTol) {
          onPlane = false;
          break;
        }
      }
      if (onPlane) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  return [...visited].sort((a, b) => a - b);
}

// Return sharp / crease edges (plus any boundary edges). Falls back to all edges if none are sharp.
export function extractFeatureEdges(topology, creaseCosThreshold = 0.9995) {
  const sharp = [];
  for (const edge of topology.edges.values()) {
    if (edge.uses.length !== 2) {
      sharp.push(edge);
      continue;
    }
    const n0 = topology.triNormals[edge.uses[0].tri];
    const n1 = topology.triNormals[edge.uses[1].tri];
    if (n0.dot(n1) < creaseCosThreshold) {
      sharp.push(edge);
    }
  }
  return sharp.length > 0 ? sharp : [...topology.edges.values()];
}

// Check if a 3D planar loop is simple and convex with respect to unit normal.
function isConvexPlanarLoop(loop, vertices, normal, scale) {
  const n = loop.length;
  if (n < 3) return false;
  if (new Set(loop).size !== n) return false;

  const origin = vertices[loop[0]];
  const planeTol = Math.max(scale * 1e-4, 1e-6);
  const turnTol = Math.max(scale * scale * 1e-8, 1e-12);
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const p = vertices[loop[i]];
    if (Math.abs(e1.subVectors(p, origin).dot(normal)) > planeTol) return false;
    const prev = vertices[loop[(i + n - 1) % n]];
    const next = vertices[loop[(i + 1) % n]];
    e1.subVectors(p, prev);
    e2.subVectors(next, p);
    cross.crossVectors(e1, e2);
    if (cross.dot(normal) < -turnTol) return false;
  }
  return true;
}

// Greedily merge coplanar adjacent triangles into maximal simple convex polygons.
// Preserves exact manifold closure and eliminates interior diagonal edges on flat quads/polygons.
export function extractConvexPolygonFaces(topology, normalCosThreshold = 0.9995) {
  const faces = [];
  const active = [];

  for (let t = 0; t < topology.triangles.length; t++) {
    const tri = topology.triangles[t];
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0]) continue;
    if (topology.triAreas[t] <= 1e-16) continue;
    faces.push({
      loop: [...tri],
      normal: topology.triNormals[t].clone(),
      alive: true
    });
    active.push(faces.length - 1);
  }

  // Merge coplanar neighbors iteratively when the combined polygon stays simple and strictly convex
  // (and has no collinear redundant interior vertices on the merged boundary).
  let merged = true;
  while (merged) {
    merged = false;

    const edgeToFaces = new Map();
    for (let f = 0; f < faces.length; f++) {
      if (!faces[f].alive) continue;
      const loop = faces[f].loop;
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i];
        const b = loop[(i + 1) % loop.length];
        const key = edgeKey(a, b);
        let list = edgeToFaces.get(key);
        if (!list) {
          list = [];
          edgeToFaces.set(key, list);
        }
        list.push({ face: f, index: i, a, b });
      }
    }

    for (const list of edgeToFaces.values()) {
      if (list.length !== 2) continue;
      const [u, v] = list;
      if (u.face === v.face) continue;
      const f1 = faces[u.face];
      const f2 = faces[v.face];
      if (!f1.alive || !f2.alive) continue;
      if (u.a !== v.b || u.b !== v.a) continue;
      if (f1.normal.dot(f2.normal) < normalCosThreshold) continue;

      // Check that f1 and f2 share ONLY this single undirected edge.
      const f2Edges = new Set();
      for (let j = 0; j < f2.loop.length; j++) {
        f2Edges.add(edgeKey(f2.loop[j], f2.loop[(j + 1) % f2.loop.length]));
      }
      let sharedCount = 0;
      for (let i = 0; i < f1.loop.length; i++) {
        if (f2Edges.has(edgeKey(f1.loop[i], f1.loop[(i + 1) % f1.loop.length]))) {
          sharedCount++;
        }
      }
      if (sharedCount !== 1) continue;

      // Splice loops: follow f1 from u.b around to u.a, then f2 from v.b (= u.a) around to v.a (= u.b).
      const combined = [];
      for (let k = 1; k < f1.loop.length; k++) {
        combined.push(f1.loop[(u.index + k) % f1.loop.length]);
      }
      for (let k = 1; k < f2.loop.length; k++) {
        combined.push(f2.loop[(v.index + k) % f2.loop.length]);
      }

      if (!isConvexPlanarLoop(combined, topology.vertices, f1.normal, topology.scale)) {
        continue;
      }

      // Reject if combining creates a 180° collinear vertex on a shared edge (would introduce T-junctions if simplified).
      let hasCollinear = false;
      const e1 = new THREE.Vector3();
      const e2 = new THREE.Vector3();
      const cross = new THREE.Vector3();
      for (let i = 0; i < combined.length; i++) {
        const prev = topology.vertices[combined[(i + combined.length - 1) % combined.length]];
        const curr = topology.vertices[combined[i]];
        const next = topology.vertices[combined[(i + 1) % combined.length]];
        e1.subVectors(curr, prev).normalize();
        e2.subVectors(next, curr).normalize();
        if (cross.crossVectors(e1, e2).length() < 1e-4) {
          hasCollinear = true;
          break;
        }
      }
      if (hasCollinear) continue;

      f1.loop = combined;
      f2.alive = false;
      merged = true;
      break;
    }
  }

  return faces.filter(f => f.alive).map(f => ({ loop: f.loop, normal: f.normal }));
}

// Watertight plane-slicing triangle subdivision along a single local axis ('x' | 'y' | 'z').
// Adjacent triangles crossing the same cut plane share exact vertex IDs (zero T-junctions).
export function subdivideTrianglesAlongAxis(geometry, axis, segments = 16, maxTriangles = 65536) {
  const positions = geometry.getAttribute('position');
  const uvAttr = geometry.getAttribute('uv');
  const index = geometry.getIndex();
  const box = new THREE.Box3().setFromBufferAttribute(positions);
  const minVal = box.min[axis];
  const maxVal = box.max[axis];
  const length = maxVal - minVal;
  if (length < 1e-8) throw new Error('Cannot bend a flat axis');

  const axisIdx = { x: 0, y: 1, z: 2 }[axis];
  const elementCount = index ? index.count : positions.count;
  const hasUv = !!uvAttr;

  // Build initial vertex arrays (preserving exact positions; deduplicate by position+uv key for split consistency).
  const verts = [];
  const uvs = [];
  const rawToVert = new Int32Array(positions.count);
  const vertKeyMap = new Map();

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const u = hasUv ? uvAttr.getX(i) : 0;
    const v = hasUv ? uvAttr.getY(i) : 0;
    const key = hasUv
      ? `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}|${u.toFixed(5)},${v.toFixed(5)}`
      : `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`;
    let id = vertKeyMap.get(key);
    if (id === undefined) {
      id = verts.length;
      vertKeyMap.set(key, id);
      verts.push([x, y, z]);
      if (hasUv) uvs.push([u, v]);
    }
    rawToVert[i] = id;
  }

  let tris = [];
  for (let i = 0; i < elementCount; i += 3) {
    const a = rawToVert[index ? index.getX(i) : i];
    const b = rawToVert[index ? index.getX(i + 1) : i + 1];
    const c = rawToVert[index ? index.getX(i + 2) : i + 2];
    if (a !== b && b !== c && c !== a) tris.push([a, b, c]);
  }

  const eps = length * 1e-7;

  for (let s = 1; s < segments; s++) {
    const plane = minVal + (length * s) / segments;
    const splitCache = new Map();
    const nextTris = [];

    const getSplitVertex = (idA, idB) => {
      // Canonical order ensures identical float interpolation on shared edges.
      let lo = idA;
      let hi = idB;
      if (verts[lo][axisIdx] > verts[hi][axisIdx] || (verts[lo][axisIdx] === verts[hi][axisIdx] && lo > hi)) {
        lo = idB;
        hi = idA;
      }
      const key = `${lo}:${hi}`;
      let cached = splitCache.get(key);
      if (cached !== undefined) return cached;

      const pLo = verts[lo];
      const pHi = verts[hi];
      const t = (plane - pLo[axisIdx]) / (pHi[axisIdx] - pLo[axisIdx]);
      const point = [
        pLo[0] + (pHi[0] - pLo[0]) * t,
        pLo[1] + (pHi[1] - pLo[1]) * t,
        pLo[2] + (pHi[2] - pLo[2]) * t
      ];
      point[axisIdx] = plane;
      cached = verts.length;
      verts.push(point);
      if (hasUv) {
        const uvLo = uvs[lo];
        const uvHi = uvs[hi];
        uvs.push([
          uvLo[0] + (uvHi[0] - uvLo[0]) * t,
          uvLo[1] + (uvHi[1] - uvLo[1]) * t
        ]);
      }
      splitCache.set(key, cached);
      return cached;
    };

    for (const tri of tris) {
      const d = tri.map(id => verts[id][axisIdx] - plane);
      const side = d.map(v => (v > eps ? 1 : v < -eps ? -1 : 0));

      const posCount = side.filter(x => x > 0).length;
      const negCount = side.filter(x => x < 0).length;

      if (posCount === 0 || negCount === 0) {
        nextTris.push(tri);
        continue;
      }

      if (nextTris.length + 3 > maxTriangles) {
        throw new Error('Mesh too detailed for Bend. Undo or use a simpler mesh.');
      }

      // Case 1: One vertex on the plane, one positive, one negative -> 2 triangles.
      const zeroIdx = side.indexOf(0);
      if (zeroIdx !== -1) {
        const v0 = tri[zeroIdx];
        const v1 = tri[(zeroIdx + 1) % 3];
        const v2 = tri[(zeroIdx + 2) % 3];
        const mid = getSplitVertex(v1, v2);
        nextTris.push([v0, v1, mid]);
        nextTris.push([v0, mid, v2]);
        continue;
      }

      // Case 2: One lone vertex on one side, two on the other -> 3 triangles.
      const loneSide = posCount === 1 ? 1 : -1;
      const loneIdx = side.indexOf(loneSide);
      const v0 = tri[loneIdx];
      const v1 = tri[(loneIdx + 1) % 3];
      const v2 = tri[(loneIdx + 2) % 3];
      const m01 = getSplitVertex(v0, v1);
      const m02 = getSplitVertex(v0, v2);
      nextTris.push([v0, m01, m02]);
      nextTris.push([m01, v1, v2]);
      nextTris.push([m01, v2, m02]);
    }

    tris = nextTris;
  }

  const posArray = new Float32Array(verts.length * 3);
  for (let i = 0; i < verts.length; i++) {
    posArray[i * 3] = verts[i][0];
    posArray[i * 3 + 1] = verts[i][1];
    posArray[i * 3 + 2] = verts[i][2];
  }

  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.BufferAttribute(posArray, 3));
  if (hasUv) {
    const uvArray = new Float32Array(uvs.length * 2);
    for (let i = 0; i < uvs.length; i++) {
      uvArray[i * 2] = uvs[i][0];
      uvArray[i * 2 + 1] = uvs[i][1];
    }
    result.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  }

  const idxArray = verts.length > 65535
    ? new Uint32Array(tris.length * 3)
    : new Uint16Array(tris.length * 3);
  for (let t = 0; t < tris.length; t++) {
    idxArray[t * 3] = tris[t][0];
    idxArray[t * 3 + 1] = tris[t][1];
    idxArray[t * 3 + 2] = tris[t][2];
  }
  result.setIndex(new THREE.BufferAttribute(idxArray, 1));
  result.parameters = { ...geometry.parameters };
  return result;
}

// Build an indexed BufferGeometry from physical vertices and triangles, splitting vertices
// only across sharp edges (> creaseAngleDeg) so flat CAD faces shade crisply while curved
// surfaces (holes/fillets/cylinders) remain smoothly shaded.
export function buildCreasedIndexedGeometry(vertices, triangles, creaseAngleDeg = 35) {
  const cosThreshold = Math.cos(THREE.MathUtils.degToRad(creaseAngleDeg));
  const triCount = triangles.length;

  const triNormals = new Array(triCount);
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const incidentTris = Array.from({ length: vertices.length }, () => []);

  for (let t = 0; t < triCount; t++) {
    const [a, b, c] = triangles[t];
    const va = vertices[a];
    const vb = vertices[b];
    const vc = vertices[c];
    ab.set(vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]);
    ac.set(vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]);
    const n = new THREE.Vector3().crossVectors(ab, ac);
    if (n.lengthSq() > 1e-24) n.normalize();
    triNormals[t] = n;
    incidentTris[a].push(t);
    incidentTris[b].push(t);
    incidentTris[c].push(t);
  }

  const outPositions = [];
  const outNormals = [];
  const outIndices = new Array(triCount * 3);
  // Map `${physVertex}:${tri}` -> new buffer vertex index.
  const triVertIndex = new Int32Array(triCount * 3);

  for (let v = 0; v < vertices.length; v++) {
    const tris = incidentTris[v];
    if (tris.length === 0) continue;

    // Partition incident triangles into smooth clusters using connected components under normal dot >= cosThreshold.
    const visited = new Uint8Array(tris.length);
    for (let i = 0; i < tris.length; i++) {
      if (visited[i]) continue;
      visited[i] = 1;
      const cluster = [tris[i]];
      const queue = [i];

      while (queue.length > 0) {
        const curIdx = queue.shift();
        const curN = triNormals[tris[curIdx]];
        for (let j = 0; j < tris.length; j++) {
          if (visited[j]) continue;
          if (curN.dot(triNormals[tris[j]]) >= cosThreshold) {
            visited[j] = 1;
            cluster.push(tris[j]);
            queue.push(j);
          }
        }
      }

      const avg = new THREE.Vector3();
      for (const t of cluster) avg.add(triNormals[t]);
      if (avg.lengthSq() > 1e-24) avg.normalize();
      else avg.set(0, 1, 0);

      const outIdx = outPositions.length / 3;
      const p = vertices[v];
      outPositions.push(p[0], p[1], p[2]);
      outNormals.push(avg.x, avg.y, avg.z);

      for (const t of cluster) {
        const tri = triangles[t];
        for (let corner = 0; corner < 3; corner++) {
          if (tri[corner] === v) {
            triVertIndex[t * 3 + corner] = outIdx;
          }
        }
      }
    }
  }

  for (let i = 0; i < triCount * 3; i++) {
    outIndices[i] = triVertIndex[i];
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(outNormals, 3));
  geometry.setIndex(outIndices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
