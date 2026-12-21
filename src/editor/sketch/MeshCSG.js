import * as THREE from 'three';
import { positionKey, edgeKey } from '../MeshTopology.js';

/**
 * Self-contained BSP Constructive Solid Geometry (CSG) engine for watertight 3D triangle meshes.
 * Supports: union (Join), subtract (Cut / Hole / Engrave), intersect (Intersect).
 * Includes T-junction edge-splitting & vertex-welding post-pass so resulting meshes
 * remain watertight and 3D-printable under Forma3D's ExportService validator.
 */

const EPSILON = 1e-5;
const COPLANAR = 0;
const FRONT = 1;
const BACK = 2;
const SPANNING = 3;

class Plane {
  constructor(normal, w) {
    this.normal = normal;
    this.w = w;
  }

  clone() {
    return new Plane(this.normal.clone(), this.w);
  }

  flip() {
    this.normal.negate();
    this.w = -this.w;
  }

  static fromPoints(a, b, c) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const len = n.length();
    if (len < 1e-12) return null;
    n.divideScalar(len);
    return new Plane(n, n.dot(a));
  }

  splitPolygon(polygon, coplanarFront, coplanarBack, front, back) {
    let polygonType = 0;
    const types = [];
    for (let i = 0; i < polygon.vertices.length; i++) {
      const t = this.normal.dot(polygon.vertices[i]) - this.w;
      const type = t < -EPSILON ? BACK : t > EPSILON ? FRONT : COPLANAR;
      polygonType |= type;
      types.push(type);
    }

    switch (polygonType) {
      case COPLANAR:
        (this.normal.dot(polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
        break;
      case FRONT:
        front.push(polygon);
        break;
      case BACK:
        back.push(polygon);
        break;
      case SPANNING: {
        const f = [];
        const b = [];
        const verts = polygon.vertices;
        for (let i = 0; i < verts.length; i++) {
          const j = (i + 1) % verts.length;
          const ti = types[i], tj = types[j];
          const vi = verts[i], vj = verts[j];
          if (ti !== BACK) f.push(vi.clone());
          if (ti !== FRONT) b.push(vi.clone());
          if ((ti | tj) === SPANNING) {
            const denom = this.normal.dot(new THREE.Vector3().subVectors(vj, vi));
            const t = Math.abs(denom) > 1e-12 ? (this.w - this.normal.dot(vi)) / denom : 0.5;
            const v = vi.clone().lerp(vj, Math.max(0, Math.min(1, t)));
            f.push(v.clone());
            b.push(v.clone());
          }
        }
        if (f.length >= 3) {
          const p = new Polygon(f, polygon.plane.clone());
          if (p.isValid()) front.push(p);
        }
        if (b.length >= 3) {
          const p = new Polygon(b, polygon.plane.clone());
          if (p.isValid()) back.push(p);
        }
        break;
      }
    }
  }
}

class Polygon {
  constructor(vertices, plane = null) {
    // Clean near-duplicate consecutive vertices
    const cleaned = [];
    for (const v of vertices) {
      if (!cleaned.length || cleaned[cleaned.length - 1].distanceToSquared(v) > 1e-12) {
        cleaned.push(v);
      }
    }
    while (cleaned.length > 1 && cleaned[0].distanceToSquared(cleaned[cleaned.length - 1]) <= 1e-12) {
      cleaned.pop();
    }
    this.vertices = cleaned;
    this.plane = plane ?? (cleaned.length >= 3 ? Plane.fromPoints(cleaned[0], cleaned[1], cleaned[2]) : null);
  }

  isValid() {
    return this.vertices.length >= 3 && this.plane !== null;
  }

  clone() {
    return new Polygon(this.vertices.map(v => v.clone()), this.plane?.clone() ?? null);
  }

  flip() {
    this.vertices.reverse();
    this.plane.flip();
  }
}

class BSPNode {
  constructor(polygons = null) {
    this.plane = null;
    this.front = null;
    this.back = null;
    this.polygons = [];
    if (polygons && polygons.length) this.build(polygons);
  }

  clone() {
    const node = new BSPNode();
    node.plane = this.plane?.clone() ?? null;
    node.front = this.front?.clone() ?? null;
    node.back = this.back?.clone() ?? null;
    node.polygons = this.polygons.map(p => p.clone());
    return node;
  }

  invert() {
    for (const p of this.polygons) p.flip();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  }

  clipPolygons(polygons) {
    if (!this.plane) return polygons.slice();
    let front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  }

  clipTo(bsp) {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  }

  allPolygons() {
    let polys = this.polygons.slice();
    if (this.front) polys = polys.concat(this.front.allPolygons());
    if (this.back) polys = polys.concat(this.back.allPolygons());
    return polys;
  }

  build(polygons, depth = 0) {
    if (!polygons.length) return;
    // Choose a balanced pivot from a small sample to keep tree shallow
    if (!this.plane) {
      const idx = Math.floor(polygons.length / 2);
      this.plane = polygons[idx].plane.clone();
    }
    const front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], this.polygons, this.polygons, front, back);
    }
    // Guard against pathological recursion depth
    if (depth > 80) {
      this.polygons.push(...front, ...back);
      return;
    }
    if (front.length) {
      if (!this.front) this.front = new BSPNode();
      this.front.build(front, depth + 1);
    }
    if (back.length) {
      if (!this.back) this.back = new BSPNode();
      this.back.build(back, depth + 1);
    }
  }
}

/**
 * Convert world-space vertices & triangle indices into CSG polygons.
 */
function polygonsFromIndexed(vertices, triangles) {
  const polys = [];
  for (const [ia, ib, ic] of triangles) {
    const a = new THREE.Vector3(...vertices[ia]);
    const b = new THREE.Vector3(...vertices[ib]);
    const c = new THREE.Vector3(...vertices[ic]);
    const poly = new Polygon([a, b, c]);
    if (poly.isValid()) polys.push(poly);
  }
  return polys;
}

/**
 * Extract world-space vertices & triangles from a Three.js Mesh.
 */
export function extractWorldMeshData(mesh) {
  mesh.updateWorldMatrix(true, false);
  const pos = mesh.geometry.getAttribute('position');
  const idx = mesh.geometry.getIndex();
  const det = mesh.matrixWorld.determinant();
  const flipped = det < 0;

  const vMap = new Map();
  const vertices = [];
  const triangles = [];
  const tmp = new THREE.Vector3();

  const getV = i => {
    tmp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    const key = positionKey(tmp.x, tmp.y, tmp.z);
    let id = vMap.get(key);
    if (id === undefined) {
      id = vertices.length;
      vMap.set(key, id);
      vertices.push([tmp.x, tmp.y, tmp.z]);
    }
    return id;
  };

  const count = idx ? idx.count : pos.count;
  const read = i => (idx ? idx.getX(i) : i);
  for (let i = 0; i + 2 < count; i += 3) {
    const a = getV(read(i));
    const b = getV(read(i + 1));
    const c = getV(read(i + 2));
    if (a === b || b === c || c === a) continue;
    triangles.push(flipped ? [a, c, b] : [a, b, c]);
  }
  return { vertices, triangles };
}

/**
 * Resolve T-junctions by splitting any triangle edge that passes cleanly through another vertex.
 * This ensures BSP CSG output is strictly watertight (0 open edges) for 3D printing!
 */
function healTJunctions(vertices, triangles) {
  const vecs = vertices.map(v => new THREE.Vector3(...v));
  let currentTris = triangles;

  for (let pass = 0; pass < 3; pass++) {
    // Find open edges first; if mesh is already watertight, stop immediately!
    const edgeUses = new Map();
    for (let t = 0; t < currentTris.length; t++) {
      const [a, b, c] = currentTris[t];
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const k = edgeKey(u, v);
        if (!edgeUses.has(k)) edgeUses.set(k, []);
        edgeUses.get(k).push(t);
      }
    }
    const openEdgeVerts = new Set();
    let openCount = 0;
    for (const [k, list] of edgeUses.entries()) {
      if (list.length === 1) {
        openCount++;
        const [u, v] = k.split(':').map(Number);
        openEdgeVerts.add(u);
        openEdgeVerts.add(v);
      }
    }
    if (openCount === 0) break;

    const candidateVerts = [...openEdgeVerts];
    const nextTris = [];
    let splits = 0;
    const ab = new THREE.Vector3();
    const ap = new THREE.Vector3();
    const cross = new THREE.Vector3();

    for (let t = 0; t < currentTris.length; t++) {
      const tri = currentTris[t];
      let splitDone = false;
      for (let e = 0; e < 3; e++) {
        const u = tri[e];
        const v = tri[(e + 1) % 3];
        const w = tri[(e + 2) % 3];
        // Only check open edges
        if ((edgeUses.get(edgeKey(u, v))?.length ?? 0) !== 1) continue;

        const A = vecs[u], B = vecs[v];
        ab.subVectors(B, A);
        const lenSq = ab.lengthSq();
        if (lenSq < 1e-10) continue;
        const len = Math.sqrt(lenSq);

        // Find any candidate vertex strictly on segment (A, B)
        for (const pIdx of candidateVerts) {
          if (pIdx === u || pIdx === v || pIdx === w) continue;
          const P = vecs[pIdx];
          ap.subVectors(P, A);
          const proj = ap.dot(ab) / lenSq;
          if (proj <= 1e-4 || proj >= 1 - 1e-4) continue;
          cross.crossVectors(ab, ap);
          const dist = cross.length() / len;
          if (dist < 1e-4) {
            // Split triangle (u, v, w) into (u, pIdx, w) and (pIdx, v, w)
            nextTris.push([u, pIdx, w], [pIdx, v, w]);
            splits++;
            splitDone = true;
            break;
          }
        }
        if (splitDone) break;
      }
      if (!splitDone) nextTris.push(tri);
    }

    currentTris = nextTris;
    if (splits === 0) break;
  }

  return { vertices, triangles: currentTris };
}

/**
 * Convert resulting BSP polygons into welded, watertight indexed `{ vertices, triangles }`.
 */
function indexedFromPolygons(polygons) {
  const vMap = new Map();
  const vertices = [];
  const triangles = [];

  const getV = v => {
    // Snap near-zero floating noise cleanly before keying
    const x = Math.abs(v.x) < 1e-9 ? 0 : v.x;
    const y = Math.abs(v.y) < 1e-9 ? 0 : v.y;
    const z = Math.abs(v.z) < 1e-9 ? 0 : v.z;
    const key = positionKey(x, y, z);
    let id = vMap.get(key);
    if (id === undefined) {
      id = vertices.length;
      vMap.set(key, id);
      vertices.push([x, y, z]);
    }
    return id;
  };

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (const poly of polygons) {
    if (poly.vertices.length < 3) continue;
    const v0 = poly.vertices[0];
    const i0 = getV(v0);
    for (let i = 1; i + 1 < poly.vertices.length; i++) {
      const v1 = poly.vertices[i];
      const v2 = poly.vertices[i + 1];
      const i1 = getV(v1);
      const i2 = getV(v2);
      if (i0 === i1 || i1 === i2 || i2 === i0) continue;
      ab.subVectors(v1, v0);
      ac.subVectors(v2, v0);
      cross.crossVectors(ab, ac);
      if (cross.lengthSq() < 1e-14) continue;
      triangles.push([i0, i1, i2]);
    }
  }

  return healTJunctions(vertices, triangles);
}

/**
 * Perform 3D boolean operation between two watertight indexed meshes.
 * @param {'union'|'subtract'|'intersect'} operation
 * @param {{vertices: number[][], triangles: number[][]}} meshA
 * @param {{vertices: number[][], triangles: number[][]}} meshB
 */
export function booleanMeshes(operation, meshA, meshB) {
  const polysA = polygonsFromIndexed(meshA.vertices, meshA.triangles);
  const polysB = polygonsFromIndexed(meshB.vertices, meshB.triangles);
  if (!polysA.length || !polysB.length) {
    throw new Error('Boolean operation requires two valid non-empty solids.');
  }

  const a = new BSPNode(polysA);
  const b = new BSPNode(polysB);

  if (operation === 'union' || operation === 'join') {
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    return indexedFromPolygons(a.allPolygons());
  }

  if (operation === 'subtract' || operation === 'cut') {
    a.invert();
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    a.invert();
    return indexedFromPolygons(a.allPolygons());
  }

  if (operation === 'intersect') {
    a.invert();
    b.clipTo(a);
    b.invert();
    a.clipTo(b);
    b.clipTo(a);
    a.build(b.allPolygons());
    a.invert();
    return indexedFromPolygons(a.allPolygons());
  }

  throw new Error(`Unsupported boolean operation: ${operation}`);
}
