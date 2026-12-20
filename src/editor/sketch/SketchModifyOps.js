import * as THREE from 'three';
import {
  arcSweepAngle,
  cloneEntity,
  createArcEntity,
  createCircleEntity,
  createEllipseEntity,
  createLineEntity,
  createSplineEntity
} from './SketchEntity.js';
import {
  dist2D,
  getEntityBounds,
  intersectEntities,
  intersectInfiniteLines,
  intersectLineCircle,
  isAngleOnArc,
  mirrorEntity,
  nearestPointOnEntity,
  normalizeAngle,
  rotateEntity,
  sampleEntity,
  scaleEntity,
  translateEntity
} from './SketchMath.js';
import { buildTriangleTopology, extractFeatureEdges } from '../MeshTopology.js';

/**
 * All 2D Sketch Modification Operations:
 * Move, Rotate, Scale, Delete, Duplicate, Trim, Extend, Split, Join,
 * Offset, Fillet, Chamfer, Mirror, Rectangular Pattern, Circular Pattern,
 * plus Project 3D Mesh Edges onto Sketch Plane.
 */

export function moveEntities(sketch, ids, dx, dy) {
  let count = 0;
  for (const id of ids) {
    const e = sketch.getEntity(id);
    if (!e || e.fixed) continue;
    translateEntity(e, dx, dy);
    count++;
  }
  return count;
}

export function rotateEntities(sketch, ids, cx, cy, angleRad) {
  let count = 0;
  for (const id of ids) {
    const e = sketch.getEntity(id);
    if (!e || e.fixed) continue;
    rotateEntity(e, cx, cy, angleRad);
    count++;
  }
  return count;
}

export function scaleEntities(sketch, ids, cx, cy, factor) {
  if (!Number.isFinite(factor) || factor <= 1e-4) return 0;
  let count = 0;
  for (const id of ids) {
    const e = sketch.getEntity(id);
    if (!e || e.fixed) continue;
    scaleEntity(e, cx, cy, factor);
    count++;
  }
  return count;
}

export function deleteEntities(sketch, ids) {
  return sketch.removeEntities(ids);
}

export function duplicateEntities(sketch, ids, dx = 5, dy = 5) {
  const created = [];
  for (const id of ids) {
    const src = sketch.getEntity(id);
    if (!src) continue;
    const copy = cloneEntity(src);
    copy.id = sketch.allocateEntityId();
    copy.fixed = false;
    translateEntity(copy, dx, dy);
    sketch.entities.push(copy);
    created.push(copy);
  }
  return created;
}

/**
 * Trim: intersect target entity with all other entities in sketch,
 * and remove only the sub-segment closest to `clickPt`!
 */
export function trimEntityAtPoint(sketch, entityId, clickPt) {
  const target = sketch.getEntity(entityId);
  if (!target || target.fixed) return { ok: false, message: 'No trimmable entity selected.' };

  const others = sketch.entities.filter(e => e.id !== entityId && e.type !== 'point');
  const ts = [];
  for (const other of others) {
    const hits = intersectEntities(target, other);
    for (const h of hits) {
      if (Number.isFinite(h.tA)) ts.push(h.tA);
    }
  }

  const near = nearestPointOnEntity(target, clickPt);
  const tClick = near.t;

  // Deduplicate sorted intersection parameters
  const sorted = ts.map(t => Math.max(0, Math.min(1, t))).sort((a, b) => a - b);
  const cuts = [];
  for (const t of sorted) {
    if (!cuts.length || Math.abs(t - cuts[cuts.length - 1]) > 1e-4) cuts.push(t);
  }

  if (target.type === 'line') {
    const inner = cuts.filter(t => t > 1e-4 && t < 1 - 1e-4);
    if (!inner.length) {
      sketch.removeEntity(entityId);
      return { ok: true, removed: true, created: [], message: 'Trimmed line.' };
    }
    const spans = [0, ...inner, 1];
    let hitSpan = 0;
    for (let i = 0; i < spans.length - 1; i++) {
      if (tClick >= spans[i] - 1e-4 && tClick <= spans[i + 1] + 1e-4) {
        hitSpan = i;
        break;
      }
    }
    const created = [];
    sketch.removeEntity(entityId);
    for (let i = 0; i < spans.length - 1; i++) {
      if (i === hitSpan) continue;
      const a = spans[i], b = spans[i + 1];
      if (b - a < 1e-4) continue;
      const e = createLineEntity(
        sketch.allocateEntityId(),
        target.x1 + (target.x2 - target.x1) * a,
        target.y1 + (target.y2 - target.y1) * a,
        target.x1 + (target.x2 - target.x1) * b,
        target.y1 + (target.y2 - target.y1) * b,
        { construction: target.construction }
      );
      sketch.entities.push(e);
      created.push(e);
    }
    return { ok: true, removed: false, created, message: 'Trimmed line segment.' };
  }

  if (target.type === 'circle') {
    if (cuts.length < 2) {
      sketch.removeEntity(entityId);
      return { ok: true, removed: true, created: [], message: 'Trimmed circle.' };
    }
    // Find cyclic interval containing tClick
    let spanIdx = cuts.length - 1;
    for (let i = 0; i < cuts.length - 1; i++) {
      if (tClick >= cuts[i] && tClick <= cuts[i + 1]) {
        spanIdx = i;
        break;
      }
    }
    const aStart = cuts[(spanIdx + 1) % cuts.length] * Math.PI * 2;
    const aEnd = cuts[spanIdx] * Math.PI * 2;
    sketch.removeEntity(entityId);
    const arc = createArcEntity(sketch.allocateEntityId(), target.cx, target.cy, target.r, aStart, aEnd, true, { construction: target.construction });
    sketch.entities.push(arc);
    return { ok: true, removed: false, created: [arc], message: 'Trimmed circle into arc.' };
  }

  if (target.type === 'arc') {
    const inner = cuts.filter(t => t > 1e-4 && t < 1 - 1e-4);
    if (!inner.length) {
      sketch.removeEntity(entityId);
      return { ok: true, removed: true, created: [], message: 'Trimmed arc.' };
    }
    const spans = [0, ...inner, 1];
    let hitSpan = 0;
    for (let i = 0; i < spans.length - 1; i++) {
      if (tClick >= spans[i] - 1e-4 && tClick <= spans[i + 1] + 1e-4) {
        hitSpan = i;
        break;
      }
    }
    const sweep = arcSweepAngle(target);
    const dir = target.ccw ? 1 : -1;
    sketch.removeEntity(entityId);
    const created = [];
    for (let i = 0; i < spans.length - 1; i++) {
      if (i === hitSpan) continue;
      const a0 = target.startAngle + dir * sweep * spans[i];
      const a1 = target.startAngle + dir * sweep * spans[i + 1];
      const arc = createArcEntity(sketch.allocateEntityId(), target.cx, target.cy, target.r, a0, a1, target.ccw, { construction: target.construction });
      sketch.entities.push(arc);
      created.push(arc);
    }
    return { ok: true, removed: false, created, message: 'Trimmed arc segment.' };
  }

  // Fallback for other entities: remove whole entity
  sketch.removeEntity(entityId);
  return { ok: true, removed: true, created: [], message: `Trimmed ${target.type}.` };
}

/**
 * Extend: extend the endpoint of a line or arc closest to `clickPt` until it hits another entity.
 */
export function extendEntityAtPoint(sketch, entityId, clickPt) {
  const target = sketch.getEntity(entityId);
  if (!target || target.fixed) return { ok: false, message: 'Entity cannot be extended.' };

  const others = sketch.entities.filter(e => e.id !== entityId && e.type !== 'point');

  if (target.type === 'line') {
    const p1 = { x: target.x1, y: target.y1 };
    const p2 = { x: target.x2, y: target.y2 };
    const extendEnd = dist2D(clickPt, p2) <= dist2D(clickPt, p1) ? 'p2' : 'p1';
    const base = extendEnd === 'p2' ? p1 : p2;
    const tip = extendEnd === 'p2' ? p2 : p1;
    const dx = tip.x - base.x, dy = tip.y - base.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return { ok: false, message: 'Degenerate line cannot be extended.' };

    let bestT = Infinity;
    let bestPt = null;

    for (const o of others) {
      if (o.type === 'line') {
        const hit = intersectInfiniteLines(base, tip, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 });
        if (hit && hit.tA > 1 + 1e-4 && hit.tB >= -1e-4 && hit.tB <= 1 + 1e-4 && hit.tA < bestT) {
          bestT = hit.tA;
          bestPt = { x: hit.x, y: hit.y };
        }
      } else if (o.type === 'circle' || o.type === 'arc') {
        const hits = intersectLineCircle(base, tip, o.cx, o.cy, o.r, true);
        for (const h of hits) {
          if (h.tA > 1 + 1e-4 && (o.type === 'circle' || isAngleOnArc(h.angle, o)) && h.tA < bestT) {
            bestT = h.tA;
            bestPt = { x: h.x, y: h.y };
          }
        }
      }
    }

    if (!bestPt) return { ok: false, message: 'No boundary found to extend line to.' };
    if (extendEnd === 'p2') { target.x2 = bestPt.x; target.y2 = bestPt.y; }
    else { target.x1 = bestPt.x; target.y1 = bestPt.y; }
    return { ok: true, point: bestPt, message: 'Extended line to boundary.' };
  }

  if (target.type === 'arc') {
    const startPt = { x: target.cx + Math.cos(target.startAngle) * target.r, y: target.cy + Math.sin(target.startAngle) * target.r };
    const endPt = { x: target.cx + Math.cos(target.endAngle) * target.r, y: target.cy + Math.sin(target.endAngle) * target.r };
    const extendEnd = dist2D(clickPt, endPt) <= dist2D(clickPt, startPt) ? 'end' : 'start';
    const fullCircle = { type: 'circle', cx: target.cx, cy: target.cy, r: target.r };
    let bestDelta = Infinity;
    let bestAngle = null;

    for (const o of others) {
      const hits = intersectEntities(fullCircle, o);
      for (const h of hits) {
        const ang = Math.atan2(h.y - target.cy, h.x - target.cx);
        if (isAngleOnArc(ang, target, 1e-3)) continue;
        const delta = extendEnd === 'end'
          ? (target.ccw ? normalizeAngle(ang - target.endAngle) : normalizeAngle(target.endAngle - ang))
          : (target.ccw ? normalizeAngle(target.startAngle - ang) : normalizeAngle(ang - target.startAngle));
        if (delta > 1e-4 && delta < bestDelta) {
          bestDelta = delta;
          bestAngle = ang;
        }
      }
    }
    if (bestAngle === null) return { ok: false, message: 'No boundary found to extend arc to.' };
    if (extendEnd === 'end') target.endAngle = bestAngle;
    else target.startAngle = bestAngle;
    return { ok: true, message: 'Extended arc to boundary.' };
  }

  return { ok: false, message: `Extend is supported for lines and arcs.` };
}

/**
 * Split: split a line, arc, or circle at the clicked point (or closest point on curve).
 */
export function splitEntityAtPoint(sketch, entityId, clickPt) {
  const target = sketch.getEntity(entityId);
  if (!target || target.fixed) return { ok: false, message: 'Entity cannot be split.' };

  const near = nearestPointOnEntity(target, clickPt);
  const t = near.t;

  if (target.type === 'line') {
    if (t <= 0.02 || t >= 0.98) return { ok: false, message: 'Click away from the endpoints to split a line.' };
    const mx = near.point.x, my = near.point.y;
    const l1 = createLineEntity(sketch.allocateEntityId(), target.x1, target.y1, mx, my, { construction: target.construction });
    const l2 = createLineEntity(sketch.allocateEntityId(), mx, my, target.x2, target.y2, { construction: target.construction });
    sketch.removeEntity(entityId);
    sketch.entities.push(l1, l2);
    return { ok: true, created: [l1, l2], message: 'Split line into two segments.' };
  }

  if (target.type === 'arc') {
    if (t <= 0.02 || t >= 0.98) return { ok: false, message: 'Click away from the endpoints to split an arc.' };
    const sweep = arcSweepAngle(target);
    const midAngle = target.startAngle + (target.ccw ? 1 : -1) * sweep * t;
    const a1 = createArcEntity(sketch.allocateEntityId(), target.cx, target.cy, target.r, target.startAngle, midAngle, target.ccw, { construction: target.construction });
    const a2 = createArcEntity(sketch.allocateEntityId(), target.cx, target.cy, target.r, midAngle, target.endAngle, target.ccw, { construction: target.construction });
    sketch.removeEntity(entityId);
    sketch.entities.push(a1, a2);
    return { ok: true, created: [a1, a2], message: 'Split arc into two arcs.' };
  }

  if (target.type === 'circle') {
    const a0 = Math.atan2(near.point.y - target.cy, near.point.x - target.cx);
    const a1 = createArcEntity(sketch.allocateEntityId(), target.cx, target.cy, target.r, a0, a0 + Math.PI, true, { construction: target.construction });
    const a2 = createArcEntity(sketch.allocateEntityId(), target.cx, target.cy, target.r, a0 + Math.PI, a0, true, { construction: target.construction });
    sketch.removeEntity(entityId);
    sketch.entities.push(a1, a2);
    return { ok: true, created: [a1, a2], message: 'Split circle into two semicircle arcs.' };
  }

  if (target.type === 'spline' && target.points.length >= 3 && !target.closed) {
    const splitIdx = Math.max(1, Math.min(target.points.length - 2, Math.round(t * (target.points.length - 1))));
    const s1 = createSplineEntity(sketch.allocateEntityId(), target.points.slice(0, splitIdx + 1), { mode: target.mode, construction: target.construction });
    const s2 = createSplineEntity(sketch.allocateEntityId(), target.points.slice(splitIdx), { mode: target.mode, construction: target.construction });
    sketch.removeEntity(entityId);
    sketch.entities.push(s1, s2);
    return { ok: true, created: [s1, s2], message: 'Split spline into two curves.' };
  }

  return { ok: false, message: `Split is not supported for ${target.type}.` };
}

/**
 * Join: merge collinear touching lines into a single line, or join open connected curves into a spline.
 */
export function joinEntities(sketch, ids) {
  const entities = ids.map(id => sketch.getEntity(id)).filter(Boolean);
  if (entities.length < 2) return { ok: false, message: 'Select at least 2 entities to join.' };

  // Special exact case: two collinear touching lines -> one clean line
  if (entities.length === 2 && entities[0].type === 'line' && entities[1].type === 'line') {
    const [a, b] = entities;
    const da = { x: a.x2 - a.x1, y: a.y2 - a.y1 };
    const db = { x: b.x2 - b.x1, y: b.y2 - b.y1 };
    const la = Math.hypot(da.x, da.y), lb = Math.hypot(db.x, db.y);
    const cross = Math.abs(da.x * db.y - da.y * db.x) / Math.max(1e-6, la * lb);
    const tol = sketch.settings?.coincidenceTolerance ?? 0.15;
    const ptsA = [{ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 }];
    const ptsB = [{ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 }];
    let shared = null;
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        if (dist2D(ptsA[i], ptsB[j]) <= tol * 2) shared = [i, j];
      }
    }
    if (shared && cross < 0.02) {
      const endA = ptsA[1 - shared[0]];
      const endB = ptsB[1 - shared[1]];
      const merged = createLineEntity(sketch.allocateEntityId(), endA.x, endA.y, endB.x, endB.y, { construction: a.construction && b.construction });
      sketch.removeEntities(ids);
      sketch.entities.push(merged);
      return { ok: true, created: [merged], message: 'Joined collinear lines.' };
    }
  }

  // General case: stitch touching chain into a single spline
  const chains = entities.map(e => sampleEntity(e, 16));
  const mergedPts = [...chains[0]];
  const used = new Set([0]);
  const tol = Math.max(0.5, (sketch.settings?.coincidenceTolerance ?? 0.15) * 4);
  let progressed = true;
  while (progressed && used.size < chains.length) {
    progressed = false;
    const tail = mergedPts[mergedPts.length - 1];
    const head = mergedPts[0];
    for (let i = 0; i < chains.length; i++) {
      if (used.has(i)) continue;
      const c = chains[i];
      if (dist2D(tail, c[0]) <= tol) {
        mergedPts.push(...c.slice(1)); used.add(i); progressed = true; break;
      } else if (dist2D(tail, c[c.length - 1]) <= tol) {
        mergedPts.push(...[...c].reverse().slice(1)); used.add(i); progressed = true; break;
      } else if (dist2D(head, c[c.length - 1]) <= tol) {
        mergedPts.unshift(...c.slice(0, -1)); used.add(i); progressed = true; break;
      } else if (dist2D(head, c[0]) <= tol) {
        mergedPts.unshift(...[...c].reverse().slice(0, -1)); used.add(i); progressed = true; break;
      }
    }
  }
  if (used.size < 2) {
    return { ok: false, message: 'Selected entities do not touch within join tolerance.' };
  }
  const closed = mergedPts.length >= 4 && dist2D(mergedPts[0], mergedPts[mergedPts.length - 1]) <= tol;
  const splinePts = closed ? mergedPts.slice(0, -1) : mergedPts;
  // Thin out overly dense points
  const kept = splinePts.filter((p, idx) => idx === 0 || dist2D(p, splinePts[idx - 1]) > 1e-3);
  const joined = createSplineEntity(sketch.allocateEntityId(), kept, { closed, mode: 'fit' });
  const joinedIds = [...used].map(i => entities[i].id);
  sketch.removeEntities(joinedIds);
  sketch.entities.push(joined);
  return { ok: true, created: [joined], message: 'Joined entities into a continuous curve.' };
}

/**
 * Offset selected entities by `distance` mm (positive = outward/left, negative = inward/right).
 */
export function offsetEntities(sketch, ids, distance) {
  if (!Number.isFinite(distance) || Math.abs(distance) < 1e-5) {
    return { ok: false, created: [], message: 'Offset distance must be non-zero.' };
  }
  const created = [];
  const selected = ids.map(id => sketch.getEntity(id)).filter(Boolean);
  if (!selected.length) return { ok: false, created: [], message: 'Select one or more entities to offset.' };

  // Check if selected lines form a closed or open connected polygon chain for clean mitered offset!
  const allLines = selected.every(e => e.type === 'line') && selected.length >= 2;
  if (allLines) {
    const tol = Math.max(0.2, (sketch.settings?.coincidenceTolerance ?? 0.15) * 2);
    // Try ordering lines into a chain
    const remaining = [...selected];
    const chain = [{ ...remaining.shift(), reversed: false }];
    let extended = true;
    while (extended && remaining.length) {
      extended = false;
      const last = chain[chain.length - 1];
      const tail = last.reversed ? { x: last.x1, y: last.y1 } : { x: last.x2, y: last.y2 };
      for (let i = 0; i < remaining.length; i++) {
        const l = remaining[i];
        if (dist2D(tail, { x: l.x1, y: l.y1 }) <= tol) {
          chain.push({ ...l, reversed: false }); remaining.splice(i, 1); extended = true; break;
        }
        if (dist2D(tail, { x: l.x2, y: l.y2 }) <= tol) {
          chain.push({ ...l, reversed: true }); remaining.splice(i, 1); extended = true; break;
        }
      }
    }
    if (remaining.length === 0) {
      const verts = chain.map(l => (l.reversed ? { x: l.x2, y: l.y2 } : { x: l.x1, y: l.y1 }));
      const endPt = chain[chain.length - 1].reversed
        ? { x: chain[chain.length - 1].x1, y: chain[chain.length - 1].y1 }
        : { x: chain[chain.length - 1].x2, y: chain[chain.length - 1].y2 };
      const isClosed = dist2D(verts[0], endPt) <= tol;
      if (!isClosed) verts.push(endPt);

      // Compute signed area if closed so positive distance always offsets OUTWARD!
      let sign = 1;
      if (isClosed) {
        let area = 0;
        for (let i = 0; i < verts.length; i++) {
          const a = verts[i], b = verts[(i + 1) % verts.length];
          area += a.x * b.y - b.x * a.y;
        }
        sign = area >= 0 ? -1 : 1; // CCW outward is right-hand normal (-left)
      }
      const d = distance * sign;
      const segs = [];
      const count = isClosed ? verts.length : verts.length - 1;
      for (let i = 0; i < count; i++) {
        const a = verts[i], b = verts[(i + 1) % verts.length];
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * d, ny = (dx / len) * d;
        segs.push({ a: { x: a.x + nx, y: a.y + ny }, b: { x: b.x + nx, y: b.y + ny } });
      }
      const offsetPts = [];
      for (let i = 0; i < verts.length; i++) {
        if (!isClosed && i === 0) { offsetPts.push(segs[0].a); continue; }
        if (!isClosed && i === verts.length - 1) { offsetPts.push(segs[segs.length - 1].b); continue; }
        const sPrev = segs[(i - 1 + segs.length) % segs.length];
        const sNext = segs[i % segs.length];
        const hit = intersectInfiniteLines(sPrev.a, sPrev.b, sNext.a, sNext.b);
        offsetPts.push(hit ? { x: hit.x, y: hit.y } : sNext.a);
      }
      const lineCount = isClosed ? offsetPts.length : offsetPts.length - 1;
      for (let i = 0; i < lineCount; i++) {
        const p = offsetPts[i], q = offsetPts[(i + 1) % offsetPts.length];
        const nl = createLineEntity(sketch.allocateEntityId(), p.x, p.y, q.x, q.y);
        sketch.entities.push(nl);
        created.push(nl);
      }
      return { ok: true, created, message: `Offset ${created.length} connected edges by ${distance} mm.` };
    }
  }

  for (const e of selected) {
    if (e.type === 'line') {
      const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const nx = (-dy / len) * distance, ny = (dx / len) * distance;
      const nl = createLineEntity(sketch.allocateEntityId(), e.x1 + nx, e.y1 + ny, e.x2 + nx, e.y2 + ny, { construction: e.construction });
      sketch.entities.push(nl);
      created.push(nl);
    } else if (e.type === 'circle') {
      const nr = e.r + distance;
      if (nr <= 0.05) continue;
      const nc = createCircleEntity(sketch.allocateEntityId(), e.cx, e.cy, nr, { construction: e.construction });
      sketch.entities.push(nc);
      created.push(nc);
    } else if (e.type === 'arc') {
      const nr = e.r + distance;
      if (nr <= 0.05) continue;
      const na = createArcEntity(sketch.allocateEntityId(), e.cx, e.cy, nr, e.startAngle, e.endAngle, e.ccw, { construction: e.construction });
      sketch.entities.push(na);
      created.push(na);
    } else if (e.type === 'ellipse') {
      const nrx = e.rx + distance, nry = e.ry + distance;
      if (nrx <= 0.05 || nry <= 0.05) continue;
      const ne = createEllipseEntity(sketch.allocateEntityId(), e.cx, e.cy, nrx, nry, e.rotation, { construction: e.construction });
      sketch.entities.push(ne);
      created.push(ne);
    } else if (e.type === 'slot') {
      const nr = e.radius + distance;
      if (nr <= 0.05) continue;
      const copy = cloneEntity(e);
      copy.id = sketch.allocateEntityId();
      copy.radius = nr;
      sketch.entities.push(copy);
      created.push(copy);
    }
  }

  if (!created.length) {
    return { ok: false, created: [], message: 'Offset collapsed geometry (distance too negative).' };
  }
  return { ok: true, created, message: `Offset ${created.length} entity(ies) by ${distance} mm.` };
}

/**
 * Sketch Fillet: create an exact circular tangent arc of `radius` between two lines
 * and trim both lines to the exact tangent points.
 */
export function filletTwoLines(sketch, id1, id2, radius) {
  const l1 = sketch.getEntity(id1);
  const l2 = sketch.getEntity(id2);
  if (!l1 || !l2 || l1.type !== 'line' || l2.type !== 'line') {
    return { ok: false, message: 'Select two intersecting or meeting lines to apply a Fillet.' };
  }
  if (!Number.isFinite(radius) || radius <= 1e-3) {
    return { ok: false, message: 'Fillet radius must be positive.' };
  }

  const corner = intersectInfiniteLines(
    { x: l1.x1, y: l1.y1 }, { x: l1.x2, y: l1.y2 },
    { x: l2.x1, y: l2.y1 }, { x: l2.x2, y: l2.y2 }
  );
  if (!corner) return { ok: false, message: 'Parallel lines cannot be filleted.' };

  // Pick far endpoints of l1 and l2 relative to corner
  const l1p1 = { x: l1.x1, y: l1.y1 }, l1p2 = { x: l1.x2, y: l1.y2 };
  const l2p1 = { x: l2.x1, y: l2.y1 }, l2p2 = { x: l2.x2, y: l2.y2 };
  const l1FarKey = dist2D(l1p1, corner) >= dist2D(l1p2, corner) ? 'p1' : 'p2';
  const l2FarKey = dist2D(l2p1, corner) >= dist2D(l2p2, corner) ? 'p1' : 'p2';
  const far1 = l1FarKey === 'p1' ? l1p1 : l1p2;
  const far2 = l2FarKey === 'p1' ? l2p1 : l2p2;

  const d1 = dist2D(far1, corner), d2 = dist2D(far2, corner);
  if (d1 < 1e-4 || d2 < 1e-4) return { ok: false, message: 'Lines are too short for fillet.' };

  const u1 = { x: (far1.x - corner.x) / d1, y: (far1.y - corner.y) / d1 };
  const u2 = { x: (far2.x - corner.x) / d2, y: (far2.y - corner.y) / d2 };
  const dot = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
  const angle = Math.acos(dot);
  if (angle < 1e-3 || angle > Math.PI - 1e-3) {
    return { ok: false, message: 'Lines are collinear and cannot be filleted.' };
  }

  const tangentDist = radius / Math.tan(angle * 0.5);
  if (tangentDist >= d1 - 1e-4 || tangentDist >= d2 - 1e-4) {
    return { ok: false, message: `Fillet radius ${radius} mm is too large for these edge lengths.` };
  }

  const t1 = { x: corner.x + u1.x * tangentDist, y: corner.y + u1.y * tangentDist };
  const t2 = { x: corner.x + u2.x * tangentDist, y: corner.y + u2.y * tangentDist };

  // Bisector direction toward arc center
  const bx = u1.x + u2.x, by = u1.y + u2.y;
  const blen = Math.hypot(bx, by);
  const centerDist = radius / Math.sin(angle * 0.5);
  const cx = corner.x + (bx / blen) * centerDist;
  const cy = corner.y + (by / blen) * centerDist;

  // Trim near ends of both lines to t1, t2
  if (l1FarKey === 'p1') { l1.x2 = t1.x; l1.y2 = t1.y; }
  else { l1.x1 = t1.x; l1.y1 = t1.y; }
  if (l2FarKey === 'p1') { l2.x2 = t2.x; l2.y2 = t2.y; }
  else { l2.x1 = t2.x; l2.y1 = t2.y; }

  const a1 = Math.atan2(t1.y - cy, t1.x - cx);
  const a2 = Math.atan2(t2.y - cy, t2.x - cx);
  // Choose short arc between t1 and t2
  const sweepCCW = normalizeAngle(a2 - a1);
  const ccw = sweepCCW <= Math.PI;

  const arc = createArcEntity(sketch.allocateEntityId(), cx, cy, radius, a1, a2, ccw);
  sketch.entities.push(arc);
  return { ok: true, created: [arc], message: `Applied R${radius} mm fillet.` };
}

/**
 * Sketch Chamfer: bevel the corner of two lines by `dist1` and `dist2` and trim both lines.
 */
export function chamferTwoLines(sketch, id1, id2, dist1, dist2 = dist1) {
  const l1 = sketch.getEntity(id1);
  const l2 = sketch.getEntity(id2);
  if (!l1 || !l2 || l1.type !== 'line' || l2.type !== 'line') {
    return { ok: false, message: 'Select two meeting lines to apply a Chamfer.' };
  }
  if (!Number.isFinite(dist1) || dist1 <= 1e-3 || !Number.isFinite(dist2) || dist2 <= 1e-3) {
    return { ok: false, message: 'Chamfer distances must be positive.' };
  }

  const corner = intersectInfiniteLines(
    { x: l1.x1, y: l1.y1 }, { x: l1.x2, y: l1.y2 },
    { x: l2.x1, y: l2.y1 }, { x: l2.x2, y: l2.y2 }
  );
  if (!corner) return { ok: false, message: 'Parallel lines cannot be chamfered.' };

  const l1p1 = { x: l1.x1, y: l1.y1 }, l1p2 = { x: l1.x2, y: l1.y2 };
  const l2p1 = { x: l2.x1, y: l2.y1 }, l2p2 = { x: l2.x2, y: l2.y2 };
  const l1FarKey = dist2D(l1p1, corner) >= dist2D(l1p2, corner) ? 'p1' : 'p2';
  const l2FarKey = dist2D(l2p1, corner) >= dist2D(l2p2, corner) ? 'p1' : 'p2';
  const far1 = l1FarKey === 'p1' ? l1p1 : l1p2;
  const far2 = l2FarKey === 'p1' ? l2p1 : l2p2;

  const d1 = dist2D(far1, corner), d2 = dist2D(far2, corner);
  if (dist1 >= d1 - 1e-4 || dist2 >= d2 - 1e-4) {
    return { ok: false, message: 'Chamfer distance exceeds edge length.' };
  }

  const t1 = {
    x: corner.x + ((far1.x - corner.x) / d1) * dist1,
    y: corner.y + ((far1.y - corner.y) / d1) * dist1
  };
  const t2 = {
    x: corner.x + ((far2.x - corner.x) / d2) * dist2,
    y: corner.y + ((far2.y - corner.y) / d2) * dist2
  };

  if (l1FarKey === 'p1') { l1.x2 = t1.x; l1.y2 = t1.y; }
  else { l1.x1 = t1.x; l1.y1 = t1.y; }
  if (l2FarKey === 'p1') { l2.x2 = t2.x; l2.y2 = t2.y; }
  else { l2.x1 = t2.x; l2.y1 = t2.y; }

  const bevel = createLineEntity(sketch.allocateEntityId(), t1.x, t1.y, t2.x, t2.y);
  sketch.entities.push(bevel);
  return { ok: true, created: [bevel], message: `Applied ${dist1} × ${dist2} mm chamfer.` };
}

/**
 * Mirror selected entities across a line defined by `axisA -> axisB`.
 */
export function mirrorEntities(sketch, ids, axisA, axisB) {
  if (dist2D(axisA, axisB) < 1e-6) return { ok: false, created: [], message: 'Mirror axis is degenerate.' };
  const created = [];
  for (const id of ids) {
    const src = sketch.getEntity(id);
    if (!src) continue;
    const copy = cloneEntity(src);
    copy.id = sketch.allocateEntityId();
    copy.fixed = false;
    mirrorEntity(copy, axisA, axisB);
    sketch.entities.push(copy);
    created.push(copy);
  }
  return { ok: created.length > 0, created, message: `Mirrored ${created.length} entity(ies).` };
}

/**
 * Rectangular Pattern: replicate selected entities in a `cols × rows` grid spaced by `(dx, dy)`.
 */
export function rectangularPattern(sketch, ids, { cols = 2, rows = 2, dx = 20, dy = 20 } = {}) {
  const cCount = Math.max(1, Math.min(25, Math.round(cols)));
  const rCount = Math.max(1, Math.min(25, Math.round(rows)));
  const sources = ids.map(id => sketch.getEntity(id)).filter(Boolean);
  if (!sources.length) return { ok: false, created: [], message: 'Select entities for rectangular pattern.' };

  const created = [];
  for (let r = 0; r < rCount; r++) {
    for (let c = 0; c < cCount; c++) {
      if (r === 0 && c === 0) continue;
      for (const src of sources) {
        const copy = cloneEntity(src);
        copy.id = sketch.allocateEntityId();
        copy.fixed = false;
        translateEntity(copy, c * dx, r * dy);
        sketch.entities.push(copy);
        created.push(copy);
      }
    }
  }
  return { ok: true, created, message: `Created ${cCount}×${rCount} rectangular pattern (${created.length} entities).` };
}

/**
 * Circular Pattern: replicate selected entities `count` times around `(cx, cy)` spanning `totalAngleDeg`.
 */
export function circularPattern(sketch, ids, { cx = 0, cy = 0, count = 6, totalAngleDeg = 360 } = {}) {
  const n = Math.max(2, Math.min(64, Math.round(count)));
  const sources = ids.map(id => sketch.getEntity(id)).filter(Boolean);
  if (!sources.length) return { ok: false, created: [], message: 'Select entities for circular pattern.' };

  const totalRad = (totalAngleDeg * Math.PI) / 180;
  const fullCircle = Math.abs(Math.abs(totalAngleDeg) - 360) < 1e-3;
  const step = fullCircle ? (Math.PI * 2) / n : totalRad / (n - 1);

  const created = [];
  for (let k = 1; k < n; k++) {
    const ang = k * step;
    for (const src of sources) {
      const copy = cloneEntity(src);
      copy.id = sketch.allocateEntityId();
      copy.fixed = false;
      rotateEntity(copy, cx, cy, ang);
      sketch.entities.push(copy);
      created.push(copy);
    }
  }
  return { ok: true, created, message: `Created circular pattern (${n} instances).` };
}

/**
 * Project supported feature edges of an existing 3D mesh onto the sketch plane.
 * Reuses `extractFeatureEdges` from MeshTopology.js!
 */
export function project3DEdgesToSketch(sketch, mesh, { asConstruction = false, maxPlaneDist = Infinity } = {}) {
  if (!mesh?.isMesh || !mesh.geometry) {
    return { ok: false, created: [], message: 'Select a valid 3D object to project edges from.' };
  }
  mesh.updateWorldMatrix(true, false);
  const topology = buildTriangleTopology(mesh.geometry);
  const featureEdges = extractFeatureEdges(topology, Math.cos((25 * Math.PI) / 180));
  const { vertices } = topology;
  const created = [];
  const seen = new Set();

  for (const edge of featureEdges) {
    const wa = vertices[edge.a].clone().applyMatrix4(mesh.matrixWorld);
    const wb = vertices[edge.b].clone().applyMatrix4(mesh.matrixWorld);
    const la = sketch.plane.worldToLocal(wa);
    const lb = sketch.plane.worldToLocal(wb);
    if (Math.abs(la.z) > maxPlaneDist && Math.abs(lb.z) > maxPlaneDist) continue;
    if (Math.hypot(lb.x - la.x, lb.y - la.y) < 1e-3) continue;

    // Deduplicate overlapping projected edges (e.g. front & back edges of a box projecting identically!)
    const k1 = `${la.x.toFixed(2)},${la.y.toFixed(2)}:${lb.x.toFixed(2)},${lb.y.toFixed(2)}`;
    const k2 = `${lb.x.toFixed(2)},${lb.y.toFixed(2)}:${la.x.toFixed(2)},${la.y.toFixed(2)}`;
    const key = k1 < k2 ? k1 : k2;
    if (seen.has(key)) continue;
    seen.add(key);

    const line = createLineEntity(sketch.allocateEntityId(), la.x, la.y, lb.x, lb.y, {
      construction: !!asConstruction
    });
    sketch.entities.push(line);
    created.push(line);
  }

  return {
    ok: created.length > 0,
    created,
    message: created.length
      ? `Projected ${created.length} 3D edges onto ${sketch.name}.`
      : 'No projectable edges found on selected object.'
  };
}

/**
 * Compute combined bounding box center of selected sketch entities.
 */
export function getSelectionCenter(sketch, ids) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of ids) {
    const e = sketch.getEntity(id);
    if (!e) continue;
    const b = getEntityBounds(e);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0 };
  return { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 };
}
