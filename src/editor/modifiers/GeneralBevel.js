import * as THREE from 'three';
import {
  buildCreasedIndexedGeometry,
  buildTriangleTopology,
  edgeKey,
  extractConvexPolygonFaces
} from '../MeshTopology.js';

const MAX_GENERAL_BEVEL_TRIANGLES = 65536;

// Build edge table from a list of oriented polygonal faces [{ loop, normal }].
function buildPolygonEdgeMap(faces, vertices) {
  const edges = new Map();
  let closed = faces.length > 0;

  for (let f = 0; f < faces.length; f++) {
    const loop = faces[f].loop;
    const k = loop.length;
    for (let i = 0; i < k; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % k];
      const key = edgeKey(a, b);
      let entry = edges.get(key);
      if (!entry) {
        entry = {
          key,
          a: Math.min(a, b),
          b: Math.max(a, b),
          length: vertices[a].distanceTo(vertices[b]),
          uses: [],
          selected: false
        };
        edges.set(key, entry);
      }
      entry.uses.push({ face: f, corner: i, a, b });
    }
  }

  for (const edge of edges.values()) {
    if (
      edge.uses.length !== 2 ||
      edge.uses[0].a !== edge.uses[1].b ||
      edge.uses[0].b !== edge.uses[1].a
    ) {
      closed = false;
      break;
    }
  }

  return { edges, closed };
}

// Compute triangle normal & area helper for safe triangulation.
function triangleAreaSq(a, b, c) {
  const ab = b.clone().sub(a);
  const ac = c.clone().sub(a);
  return ab.cross(ac).lengthSq();
}

// General watertight manifold chamfer on any closed triangle/polyhedral mesh (CADSolid, Sphere, Cylinder, etc.).
// - When `selection` is provided (Edit Mode), bevels the specified physical edges.
// - When `selection` is null (Object Mode), bevels sharp feature edges (dihedral > 25°, falling back to > 10°, then all edges).
export function bevelGeneralMesh(geometry, { edges: selection = null, amount = 0 } = {}) {
  if (!Number.isFinite(amount) || amount < 0 || amount > 0.45) {
    throw new Error('Bevel amount must be 0..0.45');
  }

  const topology = buildTriangleTopology(geometry);
  if (!topology.isClosedManifold) {
    throw new Error('Bevel needs a closed manifold mesh');
  }

  // Merge coplanar convex faces (turns a CAD box's 12 triangles into 6 quads, etc.).
  let faces = extractConvexPolygonFaces(topology, 0.9995);
  let { edges, closed } = buildPolygonEdgeMap(faces, topology.vertices);

  // If explicit selection references an edge merged away (e.g. a flat diagonal) or merging broke closure,
  // fall back directly to the unmerged manifold triangle faces.
  const rawFallback = () => {
    faces = [];
    for (let t = 0; t < topology.triangles.length; t++) {
      const tri = topology.triangles[t];
      if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0]) continue;
      faces.push({ loop: [...tri], normal: topology.triNormals[t].clone() });
    }
    const built = buildPolygonEdgeMap(faces, topology.vertices);
    edges = built.edges;
    closed = built.closed;
  };

  if (!closed) rawFallback();
  if (!closed) {
    throw new Error('Bevel needs a closed consistently oriented surface');
  }

  const positions = geometry.getAttribute('position');

  if (selection !== null) {
    if (!Array.isArray(selection) || selection.length === 0) {
      throw new Error('Select at least one edge for Bevel');
    }

    const mappedKeys = [];
    for (const pair of selection) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        pair.some(i => !Number.isInteger(i) || i < 0 || i >= positions.count)
      ) {
        throw new Error('Invalid bevel edge');
      }
      const pa = topology.bufferToPhysical[pair[0]];
      const pb = topology.bufferToPhysical[pair[1]];
      if (pa === pb) throw new Error('Invalid bevel edge');
      mappedKeys.push(edgeKey(pa, pb));
    }

    if (mappedKeys.some(key => !edges.has(key))) {
      rawFallback();
    }

    for (const key of mappedKeys) {
      const edge = edges.get(key);
      if (!edge) throw new Error('Select an existing mesh edge for Bevel');
      edge.selected = true;
    }
  } else {
    // Object Mode: prefer sharp CAD feature edges (> 25°), then > 10°, then all edges.
    const selectByAngle = deg => {
      const cosLimit = Math.cos(THREE.MathUtils.degToRad(deg));
      let count = 0;
      for (const edge of edges.values()) {
        const n0 = faces[edge.uses[0].face].normal;
        const n1 = faces[edge.uses[1].face].normal;
        if (n0.dot(n1) < cosLimit) {
          edge.selected = true;
          count++;
        }
      }
      return count;
    };

    if (selectByAngle(25) === 0 && selectByAngle(10) === 0) {
      for (const edge of edges.values()) edge.selected = true;
    }
  }

  if (amount < 1e-6) {
    const copy = geometry.clone();
    copy.parameters = { ...geometry.parameters };
    return copy;
  }

  const size = topology.box.getSize(new THREE.Vector3());
  const nonZeroExtents = [size.x, size.y, size.z].filter(v => v > 1e-6);
  const minExtent = nonZeroExtents.length ? Math.min(...nonZeroExtents) : topology.scale * 0.25;
  // Target bevel distance scales with the mesh's characteristic dimension and clamps per edge to 45%.
  const targetDistance = amount * minExtent;

  const edgeRatio = edge => {
    if (edge.length <= 1e-12) return 0;
    return Math.min(0.45, targetDistance / edge.length);
  };

  const vertexSelectedCount = new Int32Array(topology.vertices.length);
  for (const edge of edges.values()) {
    if (edge.selected) {
      vertexSelectedCount[edge.a]++;
      vertexSelectedCount[edge.b]++;
    }
  }

  const points = topology.vertices.map(v => v.clone());
  const anchors = topology.vertices.map((_, i) => i);
  const offsetIds = new Map();

  const addPoint = (point, anchor) => {
    const id = points.length;
    points.push(point);
    anchors.push(anchor);
    return id;
  };

  const offsetPoint = (edge, vertex) => {
    const key = `${edge.key}@${vertex}`;
    let id = offsetIds.get(key);
    if (id === undefined) {
      const other = edge.a === vertex ? edge.b : edge.a;
      const r = edgeRatio(edge);
      id = addPoint(topology.vertices[vertex].clone().lerp(topology.vertices[other], r), vertex);
      offsetIds.set(key, id);
    }
    return id;
  };

  const faceEdges = faces.map(face =>
    face.loop.map((a, i) => edges.get(edgeKey(a, face.loop[(i + 1) % face.loop.length])))
  );

  // Corner vertices for each face.
  const corners = faces.map((face, f) => {
    const loop = face.loop;
    const k = loop.length;
    return loop.map((v, i) => {
      const prevEdge = faceEdges[f][(i + k - 1) % k];
      const nextEdge = faceEdges[f][i];

      if (prevEdge.selected && nextEdge.selected) {
        let rPrev = edgeRatio(prevEdge);
        let rNext = edgeRatio(nextEdge);
        // Keep corner strictly inside triangular faces to avoid inverted triangles.
        if (k === 3 && rPrev + rNext > 0.88) {
          const factor = 0.88 / (rPrev + rNext);
          rPrev *= factor;
          rNext *= factor;
        }
        const vPrev = topology.vertices[loop[(i + k - 1) % k]];
        const vNext = topology.vertices[loop[(i + 1) % k]];
        const p = topology.vertices[v]
          .clone()
          .addScaledVector(vPrev.clone().sub(topology.vertices[v]), rPrev)
          .addScaledVector(vNext.clone().sub(topology.vertices[v]), rNext);
        return addPoint(p, v);
      }

      if (prevEdge.selected) return offsetPoint(nextEdge, v);
      if (nextEdge.selected) return offsetPoint(prevEdge, v);
      return v;
    });
  });

  // Any unselected edge touching a vertex that has a selected incident edge is trimmed cleanly
  // so every vertex umbrella closes into a single simple loop without pinches.
  const endpoint = (edge, vertex) => (
    vertexSelectedCount[vertex] > 0 ? offsetPoint(edge, vertex) : vertex
  );

  const polygons = [];
  const pushPolygon = (loop, selectedRimPairs = []) => {
    const clean = loop.filter((v, i) => v !== loop[(i + loop.length - 1) % loop.length]);
    if (clean.length < 3) return;
    if (new Set(clean).size !== clean.length) {
      throw new Error('Bevel produced an invalid corner');
    }
    polygons.push({ loop: clean, selectedRimPairs });
  };

  // 1) Trimmed original faces.
  faces.forEach((face, f) => {
    const loop = face.loop;
    const k = loop.length;
    const boundary = [];
    for (let i = 0; i < k; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % k];
      const edge = faceEdges[f][i];
      boundary.push(edge.selected ? corners[f][i] : endpoint(edge, a));
      boundary.push(edge.selected ? corners[f][(i + 1) % k] : endpoint(edge, b));
    }
    pushPolygon(boundary);
  });

  // 2) Bevel strip quads for every selected edge.
  for (const edge of edges.values()) {
    if (!edge.selected) continue;
    const [a, b] = edge.uses;
    const ka = faces[a.face].loop.length;
    const kb = faces[b.face].loop.length;
    const a0 = corners[a.face][a.corner];
    const a1 = corners[a.face][(a.corner + 1) % ka];
    const b0 = corners[b.face][b.corner];
    const b1 = corners[b.face][(b.corner + 1) % kb];
    pushPolygon([a1, a0, b1, b0], [[a0, a1], [b0, b1]]);
  }

  // 3) Seal vertex corner gaps from unmatched directed boundary edges anchored at each vertex.
  const uses = new Map();
  for (const { loop } of polygons) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const key = edgeKey(a, b);
      let list = uses.get(key);
      if (!list) {
        list = [];
        uses.set(key, list);
      }
      list.push([a, b]);
    }
  }

  const gaps = new Map();
  for (const list of uses.values()) {
    if (list.length === 2 && list[0][0] === list[1][1] && list[0][1] === list[1][0]) continue;
    if (list.length !== 1 || anchors[list[0][0]] !== anchors[list[0][1]]) {
      throw new Error('Bevel could not join the selected edges');
    }
    const [a, b] = list[0];
    const anchor = anchors[a];
    let boundary = gaps.get(anchor);
    if (!boundary) {
      boundary = [];
      gaps.set(anchor, boundary);
    }
    boundary.push([b, a]);
  }

  for (const boundary of gaps.values()) {
    while (boundary.length > 0) {
      const [start, end] = boundary.shift();
      const loop = [start, end];
      while (loop[loop.length - 1] !== start) {
        const nextIdx = boundary.findIndex(([u]) => u === loop[loop.length - 1]);
        if (nextIdx < 0) throw new Error('Bevel could not close a corner');
        loop.push(boundary.splice(nextIdx, 1)[0][1]);
      }
      pushPolygon(loop.slice(0, -1));
    }
  }

  // 4) Triangulate all polygons while strictly preserving shared boundary edges (zero T-junctions).
  const outTriangles = [];
  const rimPointPairs = [];

  for (const { loop, selectedRimPairs } of polygons) {
    for (const pair of selectedRimPairs) rimPointPairs.push(pair);

    const m = loop.length;
    if (m === 3) {
      outTriangles.push([loop[0], loop[1], loop[2]]);
    } else if (m === 4) {
      // Split quad cleanly across shorter/better diagonal; fall back to centroid fan if non-convex/twisted.
      const p0 = points[loop[0]];
      const p1 = points[loop[1]];
      const p2 = points[loop[2]];
      const p3 = points[loop[3]];
      const d02 = p0.distanceToSquared(p2);
      const d13 = p1.distanceToSquared(p3);
      if (d02 <= d13 && triangleAreaSq(p0, p1, p2) > 1e-18 && triangleAreaSq(p0, p2, p3) > 1e-18) {
        outTriangles.push([loop[0], loop[1], loop[2]], [loop[0], loop[2], loop[3]]);
      } else if (triangleAreaSq(p1, p2, p3) > 1e-18 && triangleAreaSq(p1, p3, p0) > 1e-18) {
        outTriangles.push([loop[1], loop[2], loop[3]], [loop[1], loop[3], loop[0]]);
      } else {
        const c = new THREE.Vector3().add(p0).add(p1).add(p2).add(p3).multiplyScalar(0.25);
        const cid = addPoint(c, null);
        for (let i = 0; i < 4; i++) outTriangles.push([cid, loop[i], loop[(i + 1) % 4]]);
      }
    } else {
      const center = new THREE.Vector3();
      for (const v of loop) center.add(points[v]);
      center.divideScalar(m);
      const cid = addPoint(center, null);
      for (let i = 0; i < m; i++) {
        outTriangles.push([cid, loop[i], loop[(i + 1) % m]]);
      }
    }

    if (outTriangles.length > MAX_GENERAL_BEVEL_TRIANGLES) {
      throw new Error('Bevel would exceed the mesh triangle limit');
    }
  }

  // Filter out any unused points and build clean creased indexed geometry.
  const usedMap = new Int32Array(points.length).fill(-1);
  const compactVerts = [];
  const compactTris = outTriangles.map(tri =>
    tri.map(oldId => {
      let nextId = usedMap[oldId];
      if (nextId < 0) {
        const p = points[oldId];
        if (!Number.isFinite(Math.fround(p.x)) || !Number.isFinite(Math.fround(p.y)) || !Number.isFinite(Math.fround(p.z))) {
          throw new Error('Bevel produced invalid positions');
        }
        nextId = compactVerts.length;
        usedMap[oldId] = nextId;
        compactVerts.push([p.x, p.y, p.z]);
      }
      return nextId;
    })
  );

  const result = buildCreasedIndexedGeometry(compactVerts, compactTris, 35);
  result.parameters = { ...geometry.parameters };

  // Build transient bevel rim selection handoff for Edit Mode Edge Bevel.
  if (selection !== null) {
    const compactToFirstBuffer = new Int32Array(compactVerts.length).fill(-1);
    const resultPos = result.getAttribute('position');
    const resultIdx = result.getIndex();
    for (let t = 0; t < compactTris.length; t++) {
      for (let c = 0; c < 3; c++) {
        const cv = compactTris[t][c];
        if (compactToFirstBuffer[cv] < 0) {
          compactToFirstBuffer[cv] = resultIdx.getX(t * 3 + c);
        }
      }
    }
    const bevelEdgeIndices = [];
    for (const [u, v] of rimPointPairs) {
      const cu = usedMap[u];
      const cv = usedMap[v];
      if (cu >= 0 && cv >= 0) {
        const bu = compactToFirstBuffer[cu];
        const bv = compactToFirstBuffer[cv];
        if (bu >= 0 && bv >= 0 && bu < resultPos.count && bv < resultPos.count) {
          bevelEdgeIndices.push([bu, bv]);
        }
      }
    }
    result.userData.bevelEdgeIndices = bevelEdgeIndices;
  }

  return result;
}
