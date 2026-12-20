import * as THREE from 'three';
import { edgeKey, positionKey } from './MeshTopology.js';

// Collect world-space triangles from one or more Three.js meshes/groups,
// converting editor Y-up (x, y, z) back to CAD/slicer Z-up (x, -z, y).
export function collectSlicerTriangles(objects) {
  const meshes = [];
  for (const obj of objects) {
    if (!obj) continue;
    if (obj.isGroup) {
      for (const child of obj.children) {
        if (child.isMesh && child.visible) meshes.push(child);
      }
    } else if (obj.isMesh && obj.visible) {
      meshes.push(obj);
    }
  }

  const triangles = [];
  let hasNegativeScale = false;
  let allFinite = true;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  const toZUp = v => new THREE.Vector3(v.x, -v.z, v.y);

  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const det = mesh.matrixWorld.determinant();
    const flipped = det < 0;
    if (flipped) hasNegativeScale = true;

    const geometry = mesh.geometry;
    const positions = geometry?.getAttribute?.('position');
    if (!positions || positions.count < 3) continue;

    const index = geometry.getIndex();
    const count = index ? index.count : positions.count;
    const read = i => (index ? index.getX(i) : i);

    for (let i = 0; i + 2 < count; i += 3) {
      const ia = read(i);
      const ib = read(i + 1);
      const ic = read(i + 2);

      vA.fromBufferAttribute(positions, ia).applyMatrix4(mesh.matrixWorld);
      vB.fromBufferAttribute(positions, ib).applyMatrix4(mesh.matrixWorld);
      vC.fromBufferAttribute(positions, ic).applyMatrix4(mesh.matrixWorld);

      if (
        !vA.toArray().every(Number.isFinite) ||
        !vB.toArray().every(Number.isFinite) ||
        !vC.toArray().every(Number.isFinite)
      ) {
        allFinite = false;
        continue;
      }

      const a = toZUp(vA);
      const b = toZUp(vB);
      const c = toZUp(vC);

      // Preserve outward winding if an odd number of axes were negatively scaled.
      triangles.push(flipped ? [a, c, b] : [a, b, c]);
    }
  }

  return { triangles, meshCount: meshes.length, hasNegativeScale, allFinite };
}

// Validate a set of Z-up triangles for 3D-printing readiness.
export function validateFor3DPrinting(objects) {
  const { triangles, meshCount, hasNegativeScale, allFinite } = collectSlicerTriangles(objects);

  if (triangles.length === 0) {
    return {
      printable: false,
      checks: {
        finite_vertices: allFinite,
        non_empty: false,
        nondegenerate_faces: false,
        watertight: false,
        consistent_winding: false,
        positive_volume: false
      },
      metrics: {
        mesh_count: meshCount,
        triangle_count: 0,
        vertex_count: 0,
        open_edges: 0,
        non_manifold_edges: 0,
        degenerate_faces: 0,
        shell_count: 0,
        dimensions_mm: { x: 0, y: 0, z: 0 },
        volume_mm3: 0
      },
      warnings: ['No mesh geometry available to export.'],
      triangles: []
    };
  }

  const vertexMap = new Map();
  const vertices = [];
  const edges = new Map();
  const triPhys = [];
  const box = new THREE.Box3();
  let degenerateFaces = 0;
  let signedVolume = 0;

  const getVertexId = p => {
    const key = positionKey(p.x, p.y, p.z);
    let id = vertexMap.get(key);
    if (id === undefined) {
      id = vertices.length;
      vertexMap.set(key, id);
      vertices.push(p);
    }
    return id;
  };

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (let t = 0; t < triangles.length; t++) {
    const [a, b, c] = triangles[t];
    box.expandByPoint(a);
    box.expandByPoint(b);
    box.expandByPoint(c);

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    const area = cross.length() * 0.5;
    if (area <= 1e-10) degenerateFaces++;

    signedVolume += a.dot(b.clone().cross(c)) / 6;

    const ia = getVertexId(a);
    const ib = getVertexId(b);
    const ic = getVertexId(c);
    triPhys.push([ia, ib, ic]);

    if (ia === ib || ib === ic || ic === ia) continue;
    for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]]) {
      const key = edgeKey(u, v);
      let list = edges.get(key);
      if (!list) {
        list = [];
        edges.set(key, list);
      }
      list.push({ tri: t, u, v });
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  let consistentWinding = true;
  const adjacency = Array.from({ length: triangles.length }, () => []);

  for (const list of edges.values()) {
    if (list.length === 1) {
      openEdges++;
    } else if (list.length === 2) {
      if (list[0].u !== list[1].v || list[0].v !== list[1].u) {
        consistentWinding = false;
      }
      adjacency[list[0].tri].push(list[1].tri);
      adjacency[list[1].tri].push(list[0].tri);
    } else {
      nonManifoldEdges++;
      consistentWinding = false;
    }
  }

  // Connected shell count via BFS.
  const visited = new Uint8Array(triangles.length);
  let shellCount = 0;
  for (let t = 0; t < triangles.length; t++) {
    if (visited[t]) continue;
    shellCount++;
    visited[t] = 1;
    const queue = [t];
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const next of adjacency[cur]) {
        if (!visited[next]) {
          visited[next] = 1;
          queue.push(next);
        }
      }
    }
  }

  const size = box.getSize(new THREE.Vector3());
  const watertight = openEdges === 0 && nonManifoldEdges === 0;
  const positiveVolume = Number.isFinite(signedVolume) && signedVolume > 1e-9;

  const checks = {
    finite_vertices: allFinite,
    non_empty: triangles.length > 0,
    nondegenerate_faces: degenerateFaces === 0,
    watertight,
    consistent_winding: consistentWinding && watertight,
    positive_volume: positiveVolume
  };

  const warnings = [];
  if (openEdges > 0) warnings.push(`${openEdges} open boundary edge(s) — mesh is not watertight.`);
  if (nonManifoldEdges > 0) warnings.push(`${nonManifoldEdges} non-manifold edge(s) detected.`);
  if (!consistentWinding) warnings.push('Inconsistent triangle winding detected.');
  if (degenerateFaces > 0) warnings.push(`${degenerateFaces} degenerate zero-area triangle(s) detected.`);
  if (!positiveVolume) warnings.push('Mesh does not enclose positive volume.');
  if (hasNegativeScale) warnings.push('Negative object scale detected; triangle winding was corrected for STL export.');

  return {
    printable: Object.values(checks).every(Boolean),
    checks,
    metrics: {
      mesh_count: meshCount,
      triangle_count: triangles.length,
      vertex_count: vertices.length,
      open_edges: openEdges,
      non_manifold_edges: nonManifoldEdges,
      degenerate_faces: degenerateFaces,
      shell_count: shellCount,
      dimensions_mm: { x: size.x, y: size.y, z: size.z },
      volume_mm3: signedVolume
    },
    warnings,
    triangles
  };
}

// Encode Z-up millimeter triangles into an IEEE-754 little-endian Binary STL ArrayBuffer.
export function encodeBinarySTL(triangles) {
  const count = triangles.length;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);

  const header = 'Forma3D Binary STL | units: mm | up: Z';
  for (let i = 0; i < header.length && i < 80; i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, count, true);

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const normal = new THREE.Vector3();
  let offset = 84;

  for (let t = 0; t < count; t++) {
    const [a, b, c] = triangles[t];
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    normal.crossVectors(ab, ac);
    if (normal.lengthSq() > 1e-24) normal.normalize();
    else normal.set(0, 0, 0);

    view.setFloat32(offset, normal.x, true); offset += 4;
    view.setFloat32(offset, normal.y, true); offset += 4;
    view.setFloat32(offset, normal.z, true); offset += 4;

    for (const v of [a, b, c]) {
      view.setFloat32(offset, v.x, true); offset += 4;
      view.setFloat32(offset, v.y, true); offset += 4;
      view.setFloat32(offset, v.z, true); offset += 4;
    }

    view.setUint16(offset, 0, true); offset += 2;
  }

  return buffer;
}

export class ExportService {
  constructor(editor) {
    this.editor = editor;
  }

  exportSTL = () => {
    const e = this.editor;
    if (e.viewport.transformControls.dragging || e.modifiers?.transaction) return null;

    const targets = e.state.selectedObjects.length > 0
      ? e.state.selectedObjects
      : e.workflow.roots();

    const validation = validateFor3DPrinting(targets);
    const status = document.getElementById('tool-status');

    if (validation.triangles.length === 0) {
      if (status) status.textContent = 'Export STL: no visible mesh geometry to export.';
      return { validation, buffer: null };
    }

    const buffer = encodeBinarySTL(validation.triangles);
    const baseName = (e.state.selectedObjects.length === 1 ? e.state.selectedObject.name : 'forma3d-scene')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'forma3d-model';
    const filename = `${baseName}.stl`;

    if (typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function' && typeof document?.createElement === 'function') {
      const blob = new Blob([buffer], { type: 'model/stl' });
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = filename;
      if (link.click) {
        link.click();
        if (validation.printable) e.companion?.react('celebrate');
      }
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    }

    const d = validation.metrics.dimensions_mm;
    const fmt = n => Number(n.toFixed(2));
    const summary = validation.printable
      ? `Exported ${filename} · ${fmt(d.x)} × ${fmt(d.y)} × ${fmt(d.z)} mm · Watertight ✓`
      : `Exported ${filename} with print warnings: ${validation.warnings[0]}`;

    if (status) status.textContent = summary;

    return { filename, buffer, validation };
  };
}
