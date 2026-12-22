import * as THREE from 'three';
import { facePoints, faceLoop } from './QuadTopology.js';

const fmtQuadCoord = value => (Math.abs(value) < 5e-6 ? 0 : value).toFixed(5);

function quadPosKey(p) {
  return `${fmtQuadCoord(p.x)},${fmtQuadCoord(p.y)},${fmtQuadCoord(p.z)}`;
}

function quadEdgeKey(a, b) {
  const ka = quadPosKey(a);
  const kb = quadPosKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function resolveFaceMaterialIndex(groups, face) {
  if (!groups?.length) return null;
  const start = face * 6;
  for (const group of groups) {
    if (start >= group.start && start < group.start + group.count) {
      return group.materialIndex ?? 0;
    }
  }
  return null;
}

// Refine an independent quad surface along one local axis, preserving prior edits,
// UV coordinates, material groups, and Forma3D's 4-vertex/6-index quad layout.
// When requireMatchedEdges is true, returns null if shared physical edges would
// receive mismatched subdivision counts so callers can fall back to plane slicing.
export function subdivideQuadMeshAlongAxis(
  geometry,
  axis,
  length,
  segments = 16,
  { maxQuads = 8192, toolName = 'Bend', requireMatchedEdges = false } = {}
) {
  const faceCount = geometry.index.count / 6;
  const attribute = geometry.attributes.uv;
  const hasUv = !!attribute;
  const sourceGroups = geometry.groups ?? [];
  const plan = [];
  let totalQuads = 0;
  const edgeCounts = requireMatchedEdges ? new Map() : null;

  for (let face = 0; face < faceCount; face++) {
    const p = facePoints(geometry, face);
    const loop = faceLoop(geometry, face);
    const steps = (a, b, c, d) =>
      Math.max(
        1,
        Math.ceil(
          (Math.max(Math.abs(p[a][axis] - p[b][axis]), Math.abs(p[c][axis] - p[d][axis])) / length) *
            segments -
            1e-6
        )
      );
    const nu = steps(0, 1, 3, 2);
    const nv = steps(0, 3, 1, 2);
    totalQuads += nu * nv;
    if (totalQuads > maxQuads) {
      throw new Error(`Mesh too detailed for ${toolName}. Undo or use a simpler mesh.`);
    }

    if (edgeCounts) {
      const faceEdges = [
        [p[0], p[1], nu],
        [p[1], p[2], nv],
        [p[2], p[3], nu],
        [p[3], p[0], nv]
      ];
      for (const [a, b, count] of faceEdges) {
        const key = quadEdgeKey(a, b);
        const existing = edgeCounts.get(key);
        if (existing !== undefined && existing !== count) {
          return null;
        }
        edgeCounts.set(key, count);
      }
    }

    plan.push({
      p,
      loop,
      nu,
      nv,
      materialIndex: resolveFaceMaterialIndex(sourceGroups, face)
    });
  }

  const positions = [];
  const uv = [];
  const indices = [];
  const groups = [];

  for (const { p, loop, nu, nv, materialIndex } of plan) {
    const tex = hasUv
      ? loop.map(i => new THREE.Vector2().fromBufferAttribute(attribute, i))
      : null;
    const interpolate = (values, u, v) =>
      values[0].clone().lerp(values[1], u).lerp(values[3].clone().lerp(values[2], u), v);
    const groupStart = indices.length;

    for (let v = 0; v < nv; v++) {
      for (let u = 0; u < nu; u++) {
        const start = positions.length / 3;
        for (const [x, y] of [
          [u / nu, v / nv],
          [(u + 1) / nu, v / nv],
          [(u + 1) / nu, (v + 1) / nv],
          [u / nu, (v + 1) / nv]
        ]) {
          positions.push(...interpolate(p, x, y).toArray());
          if (hasUv) uv.push(...interpolate(tex, x, y).toArray());
        }
        indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
      }
    }

    const groupCount = indices.length - groupStart;
    if (materialIndex !== null && groupCount > 0) {
      const prev = groups.at(-1);
      if (prev && prev.materialIndex === materialIndex && prev.start + prev.count === groupStart) {
        prev.count += groupCount;
      } else {
        groups.push({ start: groupStart, count: groupCount, materialIndex });
      }
    }
  }

  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (hasUv) {
    result.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  }
  result.setIndex(indices);
  for (const group of groups) {
    result.addGroup(group.start, group.count, group.materialIndex);
  }
  result.parameters = { ...geometry.parameters };
  return result;
}

// Refine the existing surface, preserving prior edits and independent quad layout.
export function subdivideForBend(geometry, axis, length, segments = 16) {
  return subdivideQuadMeshAlongAxis(geometry, axis, length, segments, {
    maxQuads: 8192,
    toolName: 'Bend',
    requireMatchedEdges: false
  });
}
