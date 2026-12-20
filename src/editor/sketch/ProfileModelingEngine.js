import * as THREE from 'three';
import { buildCreasedIndexedGeometry } from '../MeshTopology.js';
import { validateFor3DPrinting } from '../ExportService.js';
import { booleanMeshes, extractWorldMeshData } from './MeshCSG.js';
import {
  dist2D,
  intersectInfiniteLines,
  polygonSignedArea
} from './SketchMath.js';

/**
 * Profile-Based 3D Solid Modeling Engine.
 *
 * Generates watertight, consistently wound, positive-volume 3D solids from 2D sketch profiles:
 * - Extrude (one-sided, symmetric, two-sided, taper angle, thin-wall, multi-profile)
 * - Revolve (partial & full 360°, profiles with holes, axis validation)
 * - Sweep (Parallel Transport / Rotation-Minimizing frames along straight & curved paths)
 * - Loft (multi-plane smooth section transitions with twist minimization)
 * - Boolean integration: New Body, Join, Cut, Intersect
 *
 * Every generated solid uses Forma3D's `buildCreasedIndexedGeometry` (MeshTopology.js)
 * and is validated with `validateFor3DPrinting` (ExportService.js) so it is a first-class
 * editable & 3D-printable `CADSolid`.
 */

function ensureWinding(loop, wantCCW) {
  const area = polygonSignedArea(loop);
  if ((wantCCW && area < 0) || (!wantCCW && area > 0)) {
    return [...loop].reverse();
  }
  return loop.map(p => ({ x: p.x, y: p.y }));
}

/**
 * Offset a simple 2D polygon loop outward (`dist > 0` for CCW loop) or inward (`dist < 0`).
 * Used for taper angles and thin-wall extrusions.
 */
function offsetPolygonLoop(loop, dist, isCCW = true) {
  if (Math.abs(dist) < 1e-7) return loop.map(p => ({ x: p.x, y: p.y }));
  const n = loop.length;
  // For CCW outer loop, outward normal is right-hand (dy, -dx).
  // For CW hole loop, outward from solid (shrinking hole) is left-hand (-dy, dx).
  const sign = isCCW ? 1 : -1;
  const shiftedSegs = [];
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (dy / len) * dist * sign;
    const ny = (-dx / len) * dist * sign;
    shiftedSegs.push({
      a: { x: a.x + nx, y: a.y + ny },
      b: { x: b.x + nx, y: b.y + ny }
    });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = shiftedSegs[(i - 1 + n) % n];
    const curr = shiftedSegs[i];
    const hit = intersectInfiniteLines(prev.a, prev.b, curr.a, curr.b);
    if (hit && dist2D(hit, loop[i]) < Math.abs(dist) * 4) {
      out.push({ x: hit.x, y: hit.y });
    } else {
      out.push({ x: curr.a.x, y: curr.a.y });
    }
  }
  // Verify offset did not invert the loop
  const origArea = polygonSignedArea(loop);
  const newArea = polygonSignedArea(out);
  if (Math.sign(newArea) !== Math.sign(origArea) || Math.abs(newArea) < 1e-5) {
    return null;
  }
  return out;
}

/**
 * Build watertight indexed mesh for ONE closed profile extruded between normal offsets [z0, z1].
 */
function buildSingleProfileExtrude(plane, profile, z0, z1, taperAngleDeg = 0) {
  const height = z1 - z0;
  if (Math.abs(height) < 1e-4) {
    throw new Error('Extrusion distance must be non-zero.');
  }
  const lowZ = Math.min(z0, z1);
  const highZ = Math.max(z0, z1);
  const span = highZ - lowZ;

  const outerBottom = ensureWinding(profile.outer, true);
  const holesBottom = (profile.holes ?? []).map(h => ensureWinding(h, false));

  let outerTop = outerBottom;
  let holesTop = holesBottom;

  if (Math.abs(taperAngleDeg) > 1e-3) {
    const clampedDeg = Math.max(-60, Math.min(60, taperAngleDeg));
    const offsetDist = span * Math.tan((clampedDeg * Math.PI) / 180);
    const taperedOuter = offsetPolygonLoop(outerBottom, offsetDist, true);
    if (!taperedOuter) {
      throw new Error(`Taper angle (${taperAngleDeg}°) collapses the profile at distance ${span.toFixed(1)} mm.`);
    }
    outerTop = taperedOuter;
    holesTop = [];
    for (const h of holesBottom) {
      const th = offsetPolygonLoop(h, -offsetDist, false);
      if (!th) {
        throw new Error(`Taper angle (${taperAngleDeg}°) collapses an internal hole.`);
      }
      holesTop.push(th);
    }
  }

  // Triangulate bottom and top caps with Three.js Earcut (`ShapeUtils.triangulateShape`)
  const contourVecs = outerBottom.map(p => new THREE.Vector2(p.x, p.y));
  const holeVecs = holesBottom.map(h => h.map(p => new THREE.Vector2(p.x, p.y)));
  const capFaces = THREE.ShapeUtils.triangulateShape(contourVecs, holeVecs);
  if (!capFaces || capFaces.length === 0) {
    throw new Error('Could not triangulate profile — check for self-intersections or degenerate edges.');
  }

  // Vertex layout:
  // Bottom rings: outerBottom (0..N0-1), then each holeBottom sequentially
  // Top rings: outerTop (M..M+N0-1), then each holeTop sequentially
  const bottomPts2D = [...outerBottom, ...holesBottom.flat()];
  const topPts2D = [...outerTop, ...holesTop.flat()];
  const ringVertexCount = bottomPts2D.length;

  const vertices = [];
  const tmp = new THREE.Vector3();
  for (const p of bottomPts2D) {
    plane.localToWorld(p.x, p.y, lowZ, tmp);
    vertices.push([tmp.x, tmp.y, tmp.z]);
  }
  for (const p of topPts2D) {
    plane.localToWorld(p.x, p.y, highZ, tmp);
    vertices.push([tmp.x, tmp.y, tmp.z]);
  }

  const triangles = [];

  // Bottom cap faces (normal pointing -plane.normal -> reverse CCW earcut winding!)
  for (const [a, b, c] of capFaces) {
    triangles.push([a, c, b]);
  }
  // Top cap faces (normal pointing +plane.normal -> keep CCW earcut winding!)
  for (const [a, b, c] of capFaces) {
    triangles.push([ringVertexCount + a, ringVertexCount + b, ringVertexCount + c]);
  }

  // Side walls for outer ring (CCW -> outward normal) and each hole ring (CW -> inward hole normal!)
  let ringOffset = 0;
  const allRings = [outerBottom, ...holesBottom];
  for (const ring of allRings) {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const b0 = ringOffset + i;
      const b1 = ringOffset + j;
      const t0 = ringVertexCount + b0;
      const t1 = ringVertexCount + b1;
      triangles.push([b0, b1, t1], [b0, t1, t0]);
    }
    ringOffset += n;
  }

  return { vertices, triangles };
}

/**
 * Merge multiple independent indexed meshes into one combined indexed mesh.
 */
function mergeIndexedMeshes(meshes) {
  const vertices = [];
  const triangles = [];
  for (const m of meshes) {
    const offset = vertices.length;
    for (const v of m.vertices) vertices.push(v);
    for (const [a, b, c] of m.triangles) triangles.push([a + offset, b + offset, c + offset]);
  }
  return { vertices, triangles };
}

/**
 * Convert a thin-wall request into a hollow ring profile with inner hole before extruding!
 */
function makeThinWallProfile(profile, wallThickness) {
  const t = Math.abs(wallThickness);
  if (t < 0.05) throw new Error('Thin-wall thickness must be at least 0.05 mm.');
  const outer = ensureWinding(profile.outer, true);
  const inner = offsetPolygonLoop(outer, -t, true);
  if (!inner) {
    throw new Error(`Thin-wall thickness (${t} mm) is too thick for this profile.`);
  }
  return {
    ...profile,
    outer,
    holes: [[...inner].reverse()]
  };
}

/**
 * Build a validated Three.js BufferGeometry + validation report from indexed world vertices & triangles.
 *
 * When `centerGeometry` is true (default for standalone New Body solids), translates local vertices
 * so the geometry is centered around local (0, 0, 0) — matching Forma3D's native Cube/Sphere/Cylinder
 * pivot convention — and returns `pivot: [px, py, pz]` for `mesh.position` compensation so world-space
 * placement, dimensions, topology, winding, and STL export are 100% preserved.
 */
export function finalizeSolidGeometry(vertices, triangles, { centerGeometry = true } = {}) {
  if (!vertices.length || !triangles.length) {
    throw new Error('Modeling operation produced empty geometry.');
  }
  // Ensure overall positive signed volume (flip winding globally if inverted)
  let signedVol = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cross = new THREE.Vector3();
  for (const [ia, ib, ic] of triangles) {
    a.set(...vertices[ia]); b.set(...vertices[ib]); c.set(...vertices[ic]);
    cross.crossVectors(b, c);
    signedVol += a.dot(cross) / 6;
  }
  const finalTris = signedVol < 0 ? triangles.map(([i0, i1, i2]) => [i0, i2, i1]) : triangles;

  let pivot = [0, 0, 0];
  let localVertices = vertices;

  if (centerGeometry) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const [x, y, z] of vertices) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    pivot = [
      (minX + maxX) * 0.5,
      (minY + maxY) * 0.5,
      (minZ + maxZ) * 0.5
    ];
    localVertices = vertices.map(([x, y, z]) => [
      x - pivot[0],
      y - pivot[1],
      z - pivot[2]
    ]);
  }

  const geometry = buildCreasedIndexedGeometry(localVertices, finalTris, 35);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const tempMesh = new THREE.Mesh(geometry);
  tempMesh.position.set(pivot[0], pivot[1], pivot[2]);
  tempMesh.updateMatrixWorld(true);
  const validation = validateFor3DPrinting([tempMesh]);

  return {
    geometry,
    pivot,
    vertices: localVertices,
    worldVertices: vertices,
    triangles: finalTris,
    validation
  };
}

/**
 * EXTRUDE one or more closed profiles from a sketch plane.
 */
export function buildExtrudeSolid(plane, profiles, {
  distance = 10,
  direction = 'one_sided',
  distance2 = 0,
  taperAngleDeg = 0,
  thinWall = false,
  wallThickness = 2
} = {}) {
  if (!profiles?.length) {
    throw new Error('Select at least one closed sketch profile to extrude.');
  }
  const d1 = Number(distance);
  const d2 = Number(distance2) || 0;
  if (!Number.isFinite(d1) || Math.abs(d1) < 1e-4) {
    throw new Error('Extrusion distance must be a non-zero number.');
  }

  let z0 = 0, z1 = d1;
  if (direction === 'symmetric') {
    z0 = -Math.abs(d1) * 0.5;
    z1 = Math.abs(d1) * 0.5;
  } else if (direction === 'two_sided') {
    z0 = -Math.abs(d2);
    z1 = d1;
    if (Math.abs(z1 - z0) < 1e-4) throw new Error('Two-sided extrusion span cannot be zero.');
  }

  const parts = [];
  for (const rawProfile of profiles) {
    const prof = thinWall ? makeThinWallProfile(rawProfile, wallThickness) : rawProfile;
    parts.push(buildSingleProfileExtrude(plane, prof, z0, z1, taperAngleDeg));
  }

  const merged = parts.length === 1 ? parts[0] : mergeIndexedMeshes(parts);
  return finalizeSolidGeometry(merged.vertices, merged.triangles);
}

/**
 * REVOLVE a closed profile around a 2D axis line `{ p1: {x,y}, p2: {x,y} }` on the sketch plane.
 */
export function buildRevolveSolid(plane, profile, axis, {
  angleDeg = 360,
  segments = 48
} = {}) {
  if (!profile?.outer?.length) throw new Error('Select a closed profile to revolve.');
  if (!axis?.p1 || !axis?.p2) throw new Error('Select a valid rotation axis.');

  const dx = axis.p2.x - axis.p1.x;
  const dy = axis.p2.y - axis.p1.y;
  const axisLen = Math.hypot(dx, dy);
  if (axisLen < 1e-5) throw new Error('Revolution axis is degenerate.');

  const axDir = { x: dx / axisLen, y: dy / axisLen };
  const radDir = { x: -axDir.y, y: axDir.x }; // perpendicular to axis in sketch plane

  // Express every profile point in cylindrical coordinates (r, h) relative to axis
  const outer = ensureWinding(profile.outer, true);
  const holes = (profile.holes ?? []).map(h => ensureWinding(h, false));
  const allPts = [...outer, ...holes.flat()];

  let minR = Infinity, maxR = -Infinity;
  const toCyl = pt => {
    const rx = pt.x - axis.p1.x;
    const ry = pt.y - axis.p1.y;
    const h = rx * axDir.x + ry * axDir.y;
    const r = rx * radDir.x + ry * radDir.y;
    return { r, h };
  };

  for (const pt of allPts) {
    const { r } = toCyl(pt);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
  }

  if (minR < -1e-3 && maxR > 1e-3) {
    throw new Error('Revolve profile crosses the rotation axis. Move the profile to one side of the axis.');
  }

  // Flip radial direction if profile lies entirely on negative side so r >= 0
  const rSign = maxR <= 1e-3 ? -1 : 1;
  const fullAngleDeg = Math.max(1, Math.min(360, Math.abs(Number(angleDeg) || 360)));
  const isFull = fullAngleDeg >= 359.99;
  const totalRad = isFull ? Math.PI * 2 : (fullAngleDeg * Math.PI) / 180;
  const steps = Math.max(6, Math.round((fullAngleDeg / 360) * Math.max(16, segments)));

  // 3D basis for revolution:
  // axis3D = axDir.x * uAxis + axDir.y * vAxis
  // rad3D  = rSign * (radDir.x * uAxis + radDir.y * vAxis)
  // perp3D = axis3D x rad3D (points along ±plane.normal)
  const origin3D = plane.localToWorld(axis.p1.x, axis.p1.y, 0);
  const axis3D = new THREE.Vector3()
    .addScaledVector(plane.uAxis, axDir.x)
    .addScaledVector(plane.vAxis, axDir.y)
    .normalize();
  const rad3D = new THREE.Vector3()
    .addScaledVector(plane.uAxis, radDir.x * rSign)
    .addScaledVector(plane.vAxis, radDir.y * rSign)
    .normalize();
  const perp3D = new THREE.Vector3().crossVectors(axis3D, rad3D).normalize();

  const pointAt = (r, h, theta) => {
    const c = Math.cos(theta), s = Math.sin(theta);
    return [
      origin3D.x + axis3D.x * h + (rad3D.x * c + perp3D.x * s) * r,
      origin3D.y + axis3D.y * h + (rad3D.y * c + perp3D.y * s) * r,
      origin3D.z + axis3D.z * h + (rad3D.z * c + perp3D.z * s) * r
    ];
  };

  const cylPts = allPts.map(p => {
    const c = toCyl(p);
    return { r: Math.max(0, c.r * rSign), h: c.h };
  });

  const ringSliceCount = isFull ? steps : steps + 1;
  const vertices = [];
  // Map [slice][ptIdx] -> vertex index (points on axis with r < 1e-4 share one welded vertex!)
  const grid = Array.from({ length: ringSliceCount }, () => new Array(cylPts.length));
  const poleVertexForPt = new Map();

  for (let s = 0; s < ringSliceCount; s++) {
    const theta = (s / steps) * totalRad;
    for (let pi = 0; pi < cylPts.length; pi++) {
      const { r, h } = cylPts[pi];
      if (r < 1e-4) {
        let vid = poleVertexForPt.get(pi);
        if (vid === undefined) {
          vid = vertices.length;
          vertices.push(pointAt(0, h, 0));
          poleVertexForPt.set(pi, vid);
        }
        grid[s][pi] = vid;
      } else {
        grid[s][pi] = vertices.length;
        vertices.push(pointAt(r, h, theta));
      }
    }
  }

  const triangles = [];
  const allRings = [outer, ...holes];
  let ringOffset = 0;
  for (const ring of allRings) {
    const n = ring.length;
    for (let s = 0; s < steps; s++) {
      const sNext = isFull ? (s + 1) % steps : s + 1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a0 = grid[s][ringOffset + i];
        const a1 = grid[s][ringOffset + j];
        const b0 = grid[sNext][ringOffset + i];
        const b1 = grid[sNext][ringOffset + j];
        if (a0 !== a1 && a1 !== b1 && b1 !== a0) triangles.push([a0, a1, b1]);
        if (a0 !== b1 && b1 !== b0 && b0 !== a0) triangles.push([a0, b1, b0]);
      }
    }
    ringOffset += n;
  }

  // Add watertight start and end cap faces for partial revolutions (< 360°)
  if (!isFull) {
    const contourVecs = outer.map(p => new THREE.Vector2(p.x, p.y));
    const holeVecs = holes.map(h => h.map(p => new THREE.Vector2(p.x, p.y)));
    const capFaces = THREE.ShapeUtils.triangulateShape(contourVecs, holeVecs);
    for (const [ia, ib, ic] of capFaces) {
      // Start cap (slice 0)
      const sa = grid[0][ia], sb = grid[0][ib], sc = grid[0][ic];
      if (sa !== sb && sb !== sc && sc !== sa) triangles.push([sa, sc, sb]);
      // End cap (slice steps)
      const ea = grid[steps][ia], eb = grid[steps][ib], ec = grid[steps][ic];
      if (ea !== eb && eb !== ec && ec !== ea) triangles.push([ea, eb, ec]);
    }
  }

  return finalizeSolidGeometry(vertices, triangles);
}

/**
 * Compute Parallel Transport (Rotation-Minimizing Bishop) frames along a 3D polyline path.
 * Avoids Frenet normal flips on inflection points and straight segments!
 */
function computeParallelTransportFrames(pathPoints, initialNormalHint = null) {
  const n = pathPoints.length;
  const tangents = [];
  for (let i = 0; i < n; i++) {
    const t = new THREE.Vector3();
    if (i === 0) t.subVectors(pathPoints[1], pathPoints[0]);
    else if (i === n - 1) t.subVectors(pathPoints[n - 1], pathPoints[n - 2]);
    else t.subVectors(pathPoints[i + 1], pathPoints[i - 1]);
    if (t.lengthSq() < 1e-12) t.set(0, 1, 0);
    else t.normalize();
    tangents.push(t);
  }

  // Initial orthogonal U, V perpendicular to tangents[0]
  const t0 = tangents[0];
  let u = initialNormalHint ? initialNormalHint.clone() : new THREE.Vector3(1, 0, 0);
  u.addScaledVector(t0, -u.dot(t0));
  if (u.lengthSq() < 1e-6) {
    u = Math.abs(t0.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    u.addScaledVector(t0, -u.dot(t0));
  }
  u.normalize();
  let v = new THREE.Vector3().crossVectors(t0, u).normalize();

  const frames = [{ origin: pathPoints[0], t: t0, u: u.clone(), v: v.clone() }];
  const rotAxis = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  for (let i = 1; i < n; i++) {
    const prevT = tangents[i - 1];
    const currT = tangents[i];
    rotAxis.crossVectors(prevT, currT);
    const sinA = rotAxis.length();
    if (sinA > 1e-6) {
      rotAxis.divideScalar(sinA);
      const angle = Math.acos(Math.max(-1, Math.min(1, prevT.dot(currT))));
      quat.setFromAxisAngle(rotAxis, angle);
      u.applyQuaternion(quat).normalize();
    }
    // Re-orthogonalize
    u.addScaledVector(currT, -u.dot(currT)).normalize();
    v.crossVectors(currT, u).normalize();
    frames.push({ origin: pathPoints[i], t: currT, u: u.clone(), v: v.clone() });
  }
  return frames;
}

/**
 * SWEEP a closed 2D profile along an arbitrary 3D path (straight or curved, open or closed).
 */
export function buildSweepSolid(profilePlane, profile, path3DPoints, { closedPath = false } = {}) {
  if (!profile?.outer?.length) throw new Error('Select a closed profile to sweep.');
  if (!path3DPoints || path3DPoints.length < 2) throw new Error('Select a valid sweep path with at least 2 points.');

  // Deduplicate consecutive coincident path points
  const path = [];
  for (const p of path3DPoints) {
    const v = p instanceof THREE.Vector3 ? p.clone() : new THREE.Vector3(p.x, p.y, p.z);
    if (!path.length || path[path.length - 1].distanceTo(v) > 1e-4) path.push(v);
  }
  if (path.length < 2) throw new Error('Sweep path has zero length.');

  const isClosed = closedPath || (path.length >= 4 && path[0].distanceTo(path[path.length - 1]) < 1e-3);
  const workPath = isClosed && path[0].distanceTo(path[path.length - 1]) < 1e-3 ? path.slice(0, -1) : path;

  const outer = ensureWinding(profile.outer, true);
  const holes = (profile.holes ?? []).map(h => ensureWinding(h, false));

  // Center profile around its own centroid so sweeping along path follows the path cleanly
  let cx = 0, cy = 0;
  for (const p of outer) { cx += p.x; cy += p.y; }
  cx /= outer.length; cy /= outer.length;
  const relOuter = outer.map(p => ({ x: p.x - cx, y: p.y - cy }));
  const relHoles = holes.map(h => h.map(p => ({ x: p.x - cx, y: p.y - cy })));
  const allPts = [...relOuter, ...relHoles.flat()];

  const frames = computeParallelTransportFrames(workPath, profilePlane?.uAxis ?? null);
  const sliceCount = frames.length;
  const vertices = [];
  const grid = Array.from({ length: sliceCount }, () => new Array(allPts.length));

  for (let s = 0; s < sliceCount; s++) {
    const f = frames[s];
    for (let pi = 0; pi < allPts.length; pi++) {
      const p = allPts[pi];
      grid[s][pi] = vertices.length;
      vertices.push([
        f.origin.x + f.u.x * p.x + f.v.x * p.y,
        f.origin.y + f.u.y * p.x + f.v.y * p.y,
        f.origin.z + f.u.z * p.x + f.v.z * p.y
      ]);
    }
  }

  const triangles = [];
  const allRings = [relOuter, ...relHoles];
  const segmentCount = isClosed ? sliceCount : sliceCount - 1;
  let ringOffset = 0;
  for (const ring of allRings) {
    const n = ring.length;
    for (let s = 0; s < segmentCount; s++) {
      const sNext = (s + 1) % sliceCount;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a0 = grid[s][ringOffset + i];
        const a1 = grid[s][ringOffset + j];
        const b0 = grid[sNext][ringOffset + i];
        const b1 = grid[sNext][ringOffset + j];
        triangles.push([a0, a1, b1], [a0, b1, b0]);
      }
    }
    ringOffset += n;
  }

  if (!isClosed) {
    const contourVecs = relOuter.map(p => new THREE.Vector2(p.x, p.y));
    const holeVecs = relHoles.map(h => h.map(p => new THREE.Vector2(p.x, p.y)));
    const capFaces = THREE.ShapeUtils.triangulateShape(contourVecs, holeVecs);
    for (const [ia, ib, ic] of capFaces) {
      triangles.push([grid[0][ia], grid[0][ic], grid[0][ib]]);
      triangles.push([grid[sliceCount - 1][ia], grid[sliceCount - 1][ib], grid[sliceCount - 1][ic]]);
    }
  }

  return finalizeSolidGeometry(vertices, triangles);
}

/**
 * Resample a closed 2D polygon loop to exactly `N` uniformly arc-length-spaced 2D points.
 */
function resampleClosedLoop(loop, N) {
  const n = loop.length;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    cum.push(cum[i] + dist2D(loop[i], loop[(i + 1) % n]));
  }
  const total = cum[n];
  if (total < 1e-6) return Array.from({ length: N }, () => ({ x: loop[0].x, y: loop[0].y }));

  const out = [];
  let seg = 0;
  for (let k = 0; k < N; k++) {
    const target = (k / N) * total;
    while (seg < n - 1 && cum[seg + 1] < target) seg++;
    const segLen = cum[seg + 1] - cum[seg];
    const t = segLen > 1e-9 ? (target - cum[seg]) / segLen : 0;
    const a = loop[seg], b = loop[(seg + 1) % n];
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/**
 * Rotate index start (and optionally reverse) of 3D ring `curr` to minimize twist relative to `prev`.
 */
function alignRingToPrevious(prevRing3D, currRing3D) {
  const N = prevRing3D.length;
  let bestShift = 0;
  let bestRev = false;
  let bestCost = Infinity;

  for (const rev of [false, true]) {
    const cand = rev ? [...currRing3D].reverse() : currRing3D;
    for (let shift = 0; shift < N; shift++) {
      let cost = 0;
      for (let i = 0; i < N; i++) {
        cost += prevRing3D[i].distanceToSquared(cand[(i + shift) % N]);
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestShift = shift;
        bestRev = rev;
      }
    }
  }
  const base = bestRev ? [...currRing3D].reverse() : currRing3D;
  return base.map((_, i) => base[(i + bestShift) % N]);
}

/**
 * LOFT smoothly between 2 or more closed profiles on distinct planes.
 * `sections`: array of `{ plane: SketchPlane, profile }`
 */
export function buildLoftSolid(sections, { sampleCount = 48, intermediateSteps = 4 } = {}) {
  if (!sections || sections.length < 2) {
    throw new Error('Loft requires at least 2 closed profiles on different planes.');
  }

  // Validate non-coplanar consecutive sections
  const centers = sections.map(s => {
    const c = s.profile.centroid ?? { x: 0, y: 0 };
    return s.plane.localToWorld(c.x, c.y, 0);
  });
  for (let i = 0; i < centers.length - 1; i++) {
    if (centers[i].distanceTo(centers[i + 1]) < 0.05) {
      throw new Error('Loft profiles must be separated in 3D space (on different or offset planes).');
    }
  }

  // Validate matching hole counts across all sections
  const holeCount = sections[0].profile.holes?.length ?? 0;
  for (let i = 1; i < sections.length; i++) {
    if ((sections[i].profile.holes?.length ?? 0) !== holeCount) {
      throw new Error('Loft requires compatible profiles with the same number of holes.');
    }
  }

  const N = Math.max(16, sampleCount);

  // Convert each section's outer ring & holes into N-point aligned 3D rings
  const buildAlignedRings = getLoop => {
    const rings = [];
    for (let s = 0; s < sections.length; s++) {
      const loop2D = resampleClosedLoop(getLoop(sections[s]), N);
      let ring3D = loop2D.map(p => sections[s].plane.localToWorld(p.x, p.y, 0));
      if (s > 0) ring3D = alignRingToPrevious(rings[s - 1], ring3D);
      rings.push(ring3D);
    }
    return rings;
  };

  const outerRings = buildAlignedRings(s => ensureWinding(s.profile.outer, true));
  const holeRingsList = [];
  for (let h = 0; h < holeCount; h++) {
    holeRingsList.push(buildAlignedRings(s => ensureWinding(s.profile.holes[h], false)));
  }

  // Subdivide smoothly along loft parameter when >= 2 sections (Catmull-Rom smooth loft if 3+, linear if 2)
  const interpolateRings = rings => {
    const out = [];
    const steps = Math.max(1, intermediateSteps);
    for (let s = 0; s < rings.length - 1; s++) {
      const r0 = rings[Math.max(0, s - 1)];
      const r1 = rings[s];
      const r2 = rings[s + 1];
      const r3 = rings[Math.min(rings.length - 1, s + 2)];
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        if (rings.length === 2 || steps === 1) {
          out.push(r1.map((p, i) => p.clone().lerp(r2[i], t)));
        } else {
          const t2 = t * t, t3 = t2 * t;
          out.push(r1.map((_, i) => new THREE.Vector3(
            0.5 * (2 * r1[i].x + (-r0[i].x + r2[i].x) * t + (2 * r0[i].x - 5 * r1[i].x + 4 * r2[i].x - r3[i].x) * t2 + (-r0[i].x + 3 * r1[i].x - 3 * r2[i].x + r3[i].x) * t3),
            0.5 * (2 * r1[i].y + (-r0[i].y + r2[i].y) * t + (2 * r0[i].y - 5 * r1[i].y + 4 * r2[i].y - r3[i].y) * t2 + (-r0[i].y + 3 * r1[i].y - 3 * r2[i].y + r3[i].y) * t3),
            0.5 * (2 * r1[i].z + (-r0[i].z + r2[i].z) * t + (2 * r0[i].z - 5 * r1[i].z + 4 * r2[i].z - r3[i].z) * t2 + (-r0[i].z + 3 * r1[i].z - 3 * r2[i].z + r3[i].z) * t3)
          )));
        }
      }
    }
    out.push(rings[rings.length - 1]);
    return out;
  };

  const smoothOuter = interpolateRings(outerRings);
  const smoothHoles = holeRingsList.map(interpolateRings);
  const sliceCount = smoothOuter.length;

  const vertices = [];
  const allRingGroups = [smoothOuter, ...smoothHoles];
  const groupGrids = allRingGroups.map(group =>
    group.map(ring => ring.map(v => {
      const id = vertices.length;
      vertices.push([v.x, v.y, v.z]);
      return id;
    }))
  );

  const triangles = [];
  for (let g = 0; g < groupGrids.length; g++) {
    const grid = groupGrids[g];
    const isHole = g > 0;
    for (let s = 0; s < sliceCount - 1; s++) {
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        const a0 = grid[s][i], a1 = grid[s][j];
        const b0 = grid[s + 1][i], b1 = grid[s + 1][j];
        if (!isHole) triangles.push([a0, a1, b1], [a0, b1, b0]);
        else triangles.push([a0, b1, a1], [a0, b0, b1]);
      }
    }
  }

  // Cap start (slice 0) and end (slice sliceCount - 1) projected onto their respective planes!
  const addCap = (sliceIdx, section, flip) => {
    const outer2D = smoothOuter[sliceIdx].map(v => {
      const l = section.plane.worldToLocal(v);
      return new THREE.Vector2(l.x, l.y);
    });
    const holes2D = smoothHoles.map(hGroup => hGroup[sliceIdx].map(v => {
      const l = section.plane.worldToLocal(v);
      return new THREE.Vector2(l.x, l.y);
    }));
    const capIdxList = [
      ...groupGrids[0][sliceIdx],
      ...smoothHoles.map((_, h) => groupGrids[h + 1][sliceIdx]).flat()
    ];
    const faces = THREE.ShapeUtils.triangulateShape(outer2D, holes2D);
    for (const [ia, ib, ic] of faces) {
      const a = capIdxList[ia], b = capIdxList[ib], c = capIdxList[ic];
      triangles.push(flip ? [a, c, b] : [a, b, c]);
    }
  };

  addCap(0, sections[0], true);
  addCap(sliceCount - 1, sections[sections.length - 1], false);

  return finalizeSolidGeometry(vertices, triangles);
}

/**
 * Apply Join / Cut / Intersect between an existing scene mesh and a newly generated sketch solid.
 * Preserves the target body's existing coordinate system and pivot (position, rotation, scale)
 * by transforming the CSG world result back into the target mesh's local space.
 */
export function applyProfileBoolean(operation, targetMesh, toolSolid) {
  if (!targetMesh?.isMesh) {
    throw new Error(`Boolean ${operation} requires a target 3D solid in the scene.`);
  }
  targetMesh.updateWorldMatrix(true, false);
  const targetData = extractWorldMeshData(targetMesh);
  const toolWorldVertices = toolSolid.worldVertices ?? toolSolid.vertices;
  const result = booleanMeshes(operation, targetData, {
    vertices: toolWorldVertices,
    triangles: toolSolid.triangles
  });
  if (!result.vertices.length || !result.triangles.length) {
    throw new Error(`Boolean ${operation} resulted in empty geometry (the shapes may not overlap).`);
  }

  const det = targetMesh.matrixWorld.determinant();
  if (Math.abs(det) > 1e-10) {
    const invWorld = targetMesh.matrixWorld.clone().invert();
    const v = new THREE.Vector3();
    const localVertices = result.vertices.map(([x, y, z]) => {
      v.set(x, y, z).applyMatrix4(invWorld);
      return [v.x, v.y, v.z];
    });
    const localTris = det < 0
      ? result.triangles.map(([a, b, c]) => [a, c, b])
      : result.triangles;
    const geometry = buildCreasedIndexedGeometry(localVertices, localTris, 35);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const tempMesh = new THREE.Mesh(geometry);
    tempMesh.matrixAutoUpdate = false;
    tempMesh.matrix.copy(targetMesh.matrixWorld);
    tempMesh.matrixWorld.copy(targetMesh.matrixWorld);
    const validation = validateFor3DPrinting([tempMesh]);
    return {
      geometry,
      preserveTargetTransform: true,
      vertices: localVertices,
      worldVertices: result.vertices,
      triangles: localTris,
      validation
    };
  }

  return finalizeSolidGeometry(result.vertices, result.triangles, { centerGeometry: true });
}
