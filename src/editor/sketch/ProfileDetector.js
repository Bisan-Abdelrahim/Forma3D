import {
  dist2D,
  intersectEntities,
  isClosedEntity,
  pointInPolygon,
  polygonCentroid,
  polygonSelfIntersects,
  polygonSignedArea,
  sampleEntity
} from './SketchMath.js';
import { generateTextContours } from './SketchFont.js';
import { arcSweepAngle } from './SketchEntity.js';

/**
 * Automatic Closed Profile Detection using Planar Graph Half-Edge Face Extraction.
 *
 * Works with arbitrary user-created geometry:
 * - Closed polygons, stars, irregular loops
 * - Circles, ellipses, slots, closed splines
 * - Combined lines, arcs, beziers, splines, conics
 * - Intersecting curves (splits at all pairwise intersections!)
 * - Multiple independent profiles
 * - Nested profiles and profiles containing holes (e.g. rectangle with circular hole)
 * - Sketch Text closed glyph contours (including inner letter holes like O, A, B, D)
 * - Excludes construction geometry and standalone point entities
 *
 * Also reports structured diagnostics:
 * - Open endpoints / dangling chains (with coordinates to visually highlight gaps)
 * - Degenerate edges, duplicate/overlapping entities, self-intersecting loops
 */

function sampleSubCurve(entity, t0, t1, fullSamples = 48) {
  if (entity.type === 'line') {
    return [
      { x: entity.x1 + (entity.x2 - entity.x1) * t0, y: entity.y1 + (entity.y2 - entity.y1) * t0 },
      { x: entity.x1 + (entity.x2 - entity.x1) * t1, y: entity.y1 + (entity.y2 - entity.y1) * t1 }
    ];
  }
  if (entity.type === 'circle') {
    const a0 = t0 * Math.PI * 2;
    const a1 = t1 * Math.PI * 2;
    const sweep = a1 - a0;
    const segs = Math.max(4, Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * fullSamples));
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = a0 + (i / segs) * sweep;
      pts.push({ x: entity.cx + Math.cos(a) * entity.r, y: entity.cy + Math.sin(a) * entity.r });
    }
    return pts;
  }
  if (entity.type === 'arc') {
    const sweep = arcSweepAngle(entity);
    const dir = entity.ccw ? 1 : -1;
    const a0 = entity.startAngle + dir * sweep * t0;
    const a1 = entity.startAngle + dir * sweep * t1;
    const subSweep = a1 - a0;
    const segs = Math.max(4, Math.ceil((Math.abs(subSweep) / (Math.PI * 2)) * fullSamples));
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = a0 + (i / segs) * subSweep;
      pts.push({ x: entity.cx + Math.cos(a) * entity.r, y: entity.cy + Math.sin(a) * entity.r });
    }
    return pts;
  }

  // General curve: slice sampled polyline between t0 and t1
  const pts = sampleEntity(entity, fullSamples);
  if (pts.length < 2) return pts;
  const segCount = pts.length - 1;
  const f0 = Math.max(0, Math.min(1, t0)) * segCount;
  const f1 = Math.max(0, Math.min(1, t1)) * segCount;
  const i0 = Math.min(segCount - 1, Math.floor(f0));
  const i1 = Math.min(segCount - 1, Math.floor(f1));
  const lerp = (a, b, f) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });

  const out = [lerp(pts[i0], pts[i0 + 1], f0 - i0)];
  for (let i = i0 + 1; i <= i1; i++) {
    out.push({ x: pts[i].x, y: pts[i].y });
  }
  const endPt = lerp(pts[i1], pts[i1 + 1], f1 - i1);
  if (dist2D(out[out.length - 1], endPt) > 1e-6) out.push(endPt);
  return out;
}

/**
 * Clean consecutive duplicate points from a closed loop (without repeating first at end).
 */
function cleanLoop(points, tol = 1e-4) {
  const out = [];
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (!out.length || dist2D(out[out.length - 1], p) > tol) {
      out.push({ x: p.x, y: p.y });
    }
  }
  while (out.length > 1 && dist2D(out[0], out[out.length - 1]) <= tol) {
    out.pop();
  }
  return out;
}

/**
 * Build a stable deterministic fingerprint for a profile loop so profile selection survives redraws.
 */
function profileHash(outer, holes) {
  const c = polygonCentroid(outer);
  const area = Math.abs(polygonSignedArea(outer));
  return `p_${c.x.toFixed(1)}_${c.y.toFixed(1)}_${area.toFixed(1)}_${holes.length}`;
}

export class ProfileDetector {
  /**
   * Detect all closed 2D profiles (with holes and containment hierarchy) and geometry diagnostics.
   */
  detect(sketch) {
    const tol = Math.max(1e-3, sketch?.settings?.coincidenceTolerance ?? 0.15);
    const activeEntities = (sketch?.entities ?? []).filter(
      e => !e.construction && e.type !== 'point'
    );

    const diagnostics = {
      openEndpoints: [],
      openEntityIds: [],
      degenerateEntityIds: [],
      duplicateEntityIds: [],
      selfIntersectingEntityIds: [],
      warnings: []
    };

    if (!activeEntities.length) {
      return { profiles: [], diagnostics };
    }

    const standaloneLoops = []; // Directly closed non-intersecting primitives + text glyphs
    const graphEntities = [];

    // 1. Validate degenerate / text entities
    for (const e of activeEntities) {
      if (e.type === 'text') {
        const { profiles } = generateTextContours(e);
        for (const tp of profiles) {
          const outer = cleanLoop(tp.outer, 1e-4);
          if (outer.length >= 3 && Math.abs(polygonSignedArea(outer)) > 1e-4) {
            standaloneLoops.push({
              outer: polygonSignedArea(outer) >= 0 ? outer : outer.reverse(),
              holes: tp.holes
                .map(h => cleanLoop(h, 1e-4))
                .filter(h => h.length >= 3 && Math.abs(polygonSignedArea(h)) > 1e-4)
                .map(h => (polygonSignedArea(h) <= 0 ? h : h.reverse())),
              sourceEntityIds: [e.id],
              fromText: true
            });
          }
        }
        continue;
      }

      if (e.type === 'line' && dist2D({ x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }) < 1e-4) {
        diagnostics.degenerateEntityIds.push(e.id);
        continue;
      }
      if ((e.type === 'circle' || e.type === 'arc') && e.r < 1e-4) {
        diagnostics.degenerateEntityIds.push(e.id);
        continue;
      }
      if (e.type === 'spline' && e.points.length < 2) {
        diagnostics.degenerateEntityIds.push(e.id);
        continue;
      }
      graphEntities.push(e);
    }

    // 2. Compute pairwise intersections across all graph entities
    const splitParams = new Map(graphEntities.map(e => [e.id, []]));
    for (let i = 0; i < graphEntities.length; i++) {
      const a = graphEntities[i];
      for (let j = i + 1; j < graphEntities.length; j++) {
        const b = graphEntities[j];

        // Check duplicate overlapping lines/circles
        if (a.type === 'line' && b.type === 'line') {
          const sameFwd = dist2D({ x: a.x1, y: a.y1 }, { x: b.x1, y: b.y1 }) < tol * 0.25 &&
            dist2D({ x: a.x2, y: a.y2 }, { x: b.x2, y: b.y2 }) < tol * 0.25;
          const sameRev = dist2D({ x: a.x1, y: a.y1 }, { x: b.x2, y: b.y2 }) < tol * 0.25 &&
            dist2D({ x: a.x2, y: a.y2 }, { x: b.x1, y: b.y1 }) < tol * 0.25;
          if (sameFwd || sameRev) {
            diagnostics.duplicateEntityIds.push(b.id);
            continue;
          }
        }
        if (a.type === 'circle' && b.type === 'circle') {
          if (dist2D({ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }) < tol * 0.25 && Math.abs(a.r - b.r) < tol * 0.25) {
            diagnostics.duplicateEntityIds.push(b.id);
            continue;
          }
        }

        const hits = intersectEntities(a, b);
        for (const h of hits) {
          if (Number.isFinite(h.tA)) splitParams.get(a.id).push(h.tA);
          if (Number.isFinite(h.tB)) splitParams.get(b.id).push(h.tB);
        }
      }
    }

    const dupSet = new Set(diagnostics.duplicateEntityIds);
    const uniqueGraphEntities = graphEntities.filter(e => !dupSet.has(e.id));

    // 3. Separate non-intersected standalone closed primitives (circles, ellipses, slots, closed splines)
    //    vs entities that participate in the planar edge graph!
    const rawEdges = []; // { pts: [{x,y}...], entityId }

    for (const e of uniqueGraphEntities) {
      const closed = isClosedEntity(e);
      const params = (splitParams.get(e.id) ?? [])
        .map(t => (closed ? ((t % 1) + 1) % 1 : Math.max(0, Math.min(1, t))))
        .sort((a, b) => a - b);

      // Deduplicate split parameters
      const uniqueTs = [];
      for (const t of params) {
        if (!uniqueTs.length || Math.abs(t - uniqueTs[uniqueTs.length - 1]) > 1e-4) {
          uniqueTs.push(t);
        }
      }

      if (closed) {
        if (uniqueTs.length < 2) {
          // Completely unsplit closed primitive (or single tangent touch):
          // directly forms a clean closed face!
          const pts = cleanLoop(sampleEntity(e, 48), 1e-4);
          if (pts.length >= 3) {
            if (polygonSelfIntersects(pts)) {
              diagnostics.selfIntersectingEntityIds.push(e.id);
            } else {
              const area = polygonSignedArea(pts);
              if (Math.abs(area) > 1e-4) {
                standaloneLoops.push({
                  outer: area >= 0 ? pts : pts.reverse(),
                  holes: [],
                  sourceEntityIds: [e.id],
                  fromText: false
                });
              }
            }
          }
          continue;
        }
        // Closed entity split into >= 2 arcs/segments around [0, 1)
        for (let k = 0; k < uniqueTs.length; k++) {
          const t0 = uniqueTs[k];
          const t1 = k + 1 < uniqueTs.length ? uniqueTs[k + 1] : uniqueTs[0] + 1;
          const pts = sampleSubCurve(e, t0, t1, 48);
          if (pts.length >= 2 && dist2D(pts[0], pts[pts.length - 1]) > 1e-5) {
            rawEdges.push({ pts, entityId: e.id });
          }
        }
      } else {
        // Open entity split on [0, 1]
        const cuts = [0, ...uniqueTs.filter(t => t > 1e-4 && t < 1 - 1e-4), 1];
        for (let k = 0; k < cuts.length - 1; k++) {
          const pts = sampleSubCurve(e, cuts[k], cuts[k + 1], 48);
          if (pts.length >= 2 && dist2D(pts[0], pts[pts.length - 1]) > 1e-5) {
            rawEdges.push({ pts, entityId: e.id });
          }
        }
      }
    }

    // 4. Weld graph vertices within `tol` and build undirected planar edges
    const vertices = []; // { id, x, y, edges: Set<edgeIdx> }
    const findOrCreateVertex = pt => {
      for (let i = 0; i < vertices.length; i++) {
        if (dist2D(vertices[i], pt) <= tol) return i;
      }
      const id = vertices.length;
      vertices.push({ id, x: pt.x, y: pt.y, incident: [] });
      return id;
    };

    const graphEdges = [];
    for (const re of rawEdges) {
      const v0 = findOrCreateVertex(re.pts[0]);
      const v1 = findOrCreateVertex(re.pts[re.pts.length - 1]);
      if (v0 === v1) {
        // Self-loop edge (e.g., an open spline whose endpoints touched within tol!)
        const loop = cleanLoop(re.pts, 1e-4);
        if (loop.length >= 3) {
          if (polygonSelfIntersects(loop)) {
            diagnostics.selfIntersectingEntityIds.push(re.entityId);
          } else {
            const area = polygonSignedArea(loop);
            if (Math.abs(area) > 1e-4) {
              standaloneLoops.push({
                outer: area >= 0 ? loop : loop.reverse(),
                holes: [],
                sourceEntityIds: [re.entityId],
                fromText: false
              });
            }
          }
        }
        continue;
      }

      // Snap endpoints exactly to welded vertex coordinates
      const pts = re.pts.map(p => ({ x: p.x, y: p.y }));
      pts[0] = { x: vertices[v0].x, y: vertices[v0].y };
      pts[pts.length - 1] = { x: vertices[v1].x, y: vertices[v1].y };

      // Avoid exact duplicate edge between same vertices with same midpoint
      const mid = pts[Math.floor(pts.length / 2)];
      const isDup = graphEdges.some(ge => {
        if (!((ge.v0 === v0 && ge.v1 === v1) || (ge.v0 === v1 && ge.v1 === v0))) return false;
        const gMid = ge.pts[Math.floor(ge.pts.length / 2)];
        return dist2D(mid, gMid) < tol * 0.25;
      });
      if (isDup) continue;

      const edgeIdx = graphEdges.length;
      graphEdges.push({ id: edgeIdx, v0, v1, pts, entityId: re.entityId, pruned: false });
      vertices[v0].incident.push(edgeIdx);
      vertices[v1].incident.push(edgeIdx);
    }

    // 5. Record open endpoints (degree-1 vertices) & iteratively prune dangling branches
    for (const v of vertices) {
      if (v.incident.length === 1) {
        const edge = graphEdges[v.incident[0]];
        diagnostics.openEndpoints.push({ x: v.x, y: v.y, entityId: edge.entityId });
      }
    }

    const activeDegree = vertices.map(v => v.incident.length);
    const openEntitySet = new Set();
    let changed = true;
    while (changed) {
      changed = false;
      for (let vi = 0; vi < vertices.length; vi++) {
        if (activeDegree[vi] === 1) {
          for (const ei of vertices[vi].incident) {
            const ge = graphEdges[ei];
            if (ge.pruned) continue;
            ge.pruned = true;
            openEntitySet.add(ge.entityId);
            activeDegree[ge.v0]--;
            activeDegree[ge.v1]--;
            changed = true;
          }
        }
      }
    }
    diagnostics.openEntityIds = [...openEntitySet];

    // 6. Half-edge face extraction on the remaining 2-core planar graph
    const halfEdges = [];
    const outgoing = vertices.map(() => []);

    const edgeTangentAngle = (pts, fromStart) => {
      if (fromStart) {
        for (let i = 1; i < pts.length; i++) {
          const dx = pts[i].x - pts[0].x, dy = pts[i].y - pts[0].y;
          if (Math.hypot(dx, dy) > 1e-6) return Math.atan2(dy, dx);
        }
        return 0;
      }
      const last = pts.length - 1;
      for (let i = last - 1; i >= 0; i--) {
        const dx = pts[i].x - pts[last].x, dy = pts[i].y - pts[last].y;
        if (Math.hypot(dx, dy) > 1e-6) return Math.atan2(dy, dx);
      }
      return 0;
    };

    for (const ge of graphEdges) {
      if (ge.pruned) continue;
      const fwdId = halfEdges.length;
      const revId = fwdId + 1;
      halfEdges.push({
        id: fwdId,
        twin: revId,
        from: ge.v0,
        to: ge.v1,
        pts: ge.pts,
        angle: edgeTangentAngle(ge.pts, true),
        entityId: ge.entityId,
        visited: false
      });
      halfEdges.push({
        id: revId,
        twin: fwdId,
        from: ge.v1,
        to: ge.v0,
        pts: [...ge.pts].reverse(),
        angle: edgeTangentAngle(ge.pts, false),
        entityId: ge.entityId,
        visited: false
      });
      outgoing[ge.v0].push(fwdId);
      outgoing[ge.v1].push(revId);
    }

    // Sort outgoing half-edges at each vertex by CCW angle in [-pi, pi]
    for (const list of outgoing) {
      list.sort((a, b) => halfEdges[a].angle - halfEdges[b].angle);
    }

    // Trace minimal interior faces
    const extractedFaces = [];
    for (const startHe of halfEdges) {
      if (startHe.visited) continue;
      const loopPts = [];
      const entityIds = new Set();
      let curr = startHe;
      let steps = 0;
      let closed = false;

      while (curr && !curr.visited && steps <= halfEdges.length + 2) {
        curr.visited = true;
        entityIds.add(curr.entityId);
        // Append all points along half-edge except the final vertex (next half-edge starts there)
        for (let i = 0; i < curr.pts.length - 1; i++) {
          loopPts.push(curr.pts[i]);
        }

        // At vertex curr.to, find twin of curr in outgoing[curr.to] and take the previous CCW edge (sharpest left turn => minimal CCW face)
        const list = outgoing[curr.to];
        const idx = list.indexOf(curr.twin);
        if (idx < 0) break;
        const nextHeId = list[(idx - 1 + list.length) % list.length];
        curr = halfEdges[nextHeId];
        steps++;
        if (curr === startHe) {
          closed = true;
          break;
        }
      }

      if (!closed) continue;
      const clean = cleanLoop(loopPts, 1e-4);
      if (clean.length < 3) continue;
      const area = polygonSignedArea(clean);
      // Only positive-area loops are bounded interior faces! Negative-area loops are unbounded exteriors.
      if (area > 1e-3) {
        extractedFaces.push({
          outer: clean,
          holes: [],
          sourceEntityIds: [...entityIds],
          area,
          fromText: false
        });
      }
    }

    // 7. Combine extracted planar faces + standalone closed primitives and build containment hierarchy (nested profiles & holes!)
    const allFaces = [
      ...extractedFaces,
      ...standaloneLoops.map(l => ({
        outer: l.outer,
        holes: l.holes ?? [],
        sourceEntityIds: l.sourceEntityIds,
        area: Math.abs(polygonSignedArea(l.outer)),
        fromText: !!l.fromText
      }))
    ];

    // Sort faces by area descending (largest enclosing loops first)
    allFaces.sort((a, b) => b.area - a.area);

    // Find direct parent container for every non-text face (so inner circle inside rectangle becomes a hole of the rectangle!)
    const directParent = new Array(allFaces.length).fill(-1);
    for (let i = 0; i < allFaces.length; i++) {
      if (allFaces[i].fromText) continue;
      const probe = allFaces[i].outer[0];
      // Look for smallest enclosing face j < i
      let parentIdx = -1;
      for (let j = i - 1; j >= 0; j--) {
        if (allFaces[j].fromText) continue;
        if (allFaces[j].area <= allFaces[i].area + 1e-3) continue;
        if (pointInPolygon(probe, allFaces[j].outer)) {
          // Verify face i isn't already inside one of face j's existing explicit holes
          const insideExistingHole = allFaces[j].holes.some(h => pointInPolygon(probe, h));
          if (!insideExistingHole) {
            parentIdx = j;
            break;
          }
        }
      }
      directParent[i] = parentIdx;
    }

    // Attach direct children as CW holes of their direct enclosing face!
    // Note: The inner child face ITSELF also remains selectable as its own independent region (just like Fusion 360!).
    for (let i = 0; i < allFaces.length; i++) {
      const p = directParent[i];
      if (p >= 0) {
        const holeCW = [...allFaces[i].outer].reverse();
        allFaces[p].holes.push(holeCW);
      }
    }

    // 8. Finalize profiles with exact net area, bounds, centroid, and stable IDs
    const profiles = [];
    for (let i = 0; i < allFaces.length; i++) {
      const f = allFaces[i];
      const outerArea = Math.abs(polygonSignedArea(f.outer));
      const holesArea = f.holes.reduce((s, h) => s + Math.abs(polygonSignedArea(h)), 0);
      const netArea = outerArea - holesArea;
      if (netArea <= 1e-4) continue;

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const pt of f.outer) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }

      profiles.push({
        id: profileHash(f.outer, f.holes),
        index: profiles.length,
        outer: f.outer,
        holes: f.holes,
        area: netArea,
        centroid: polygonCentroid(f.outer),
        bounds: { minX, minY, maxX, maxY },
        sourceEntityIds: f.sourceEntityIds,
        hasHoles: f.holes.length > 0
      });
    }

    // 9. Populate human-readable diagnostic warnings
    if (diagnostics.openEndpoints.length > 0) {
      diagnostics.warnings.push(
        `Sketch has ${diagnostics.openEndpoints.length} open endpoint(s) — close remaining gaps to form a solid profile.`
      );
    }
    if (diagnostics.selfIntersectingEntityIds.length > 0) {
      diagnostics.warnings.push(
        `${diagnostics.selfIntersectingEntityIds.length} self-intersecting curve(s) detected.`
      );
    }
    if (diagnostics.degenerateEntityIds.length > 0) {
      diagnostics.warnings.push(
        `${diagnostics.degenerateEntityIds.length} degenerate zero-length entity(ies) ignored.`
      );
    }
    if (diagnostics.duplicateEntityIds.length > 0) {
      diagnostics.warnings.push(
        `${diagnostics.duplicateEntityIds.length} duplicate overlapping entity(ies) detected.`
      );
    }
    if (profiles.length === 0 && activeEntities.length > 0 && diagnostics.warnings.length === 0) {
      diagnostics.warnings.push('No closed profiles found yet. Connect endpoints to enclose a region.');
    }

    return { profiles, diagnostics };
  }

  /**
   * Pick the smallest (innermost) profile containing 2D point `pt`.
   */
  pickProfileAt(profiles, pt) {
    // Check smallest area first so clicking inside an inner circle picks the circle,
    // and clicking in the surrounding rectangle outside the circle picks the holed rectangle!
    const sorted = [...profiles].sort((a, b) => a.area - b.area);
    for (const profile of sorted) {
      const b = profile.bounds;
      if (pt.x < b.minX || pt.x > b.maxX || pt.y < b.minY || pt.y > b.maxY) continue;
      if (!pointInPolygon(pt, profile.outer)) continue;
      const inHole = profile.holes.some(h => pointInPolygon(pt, h));
      if (!inHole) return profile;
    }
    return null;
  }
}
