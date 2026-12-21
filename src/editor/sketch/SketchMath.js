import { arcSweepAngle } from './SketchEntity.js';
import { generateTextContours } from './SketchFont.js';

export const GEOM_EPS = 1e-6;

export function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function normalizeAngle(a) {
  const twoPi = Math.PI * 2;
  return ((a % twoPi) + twoPi) % twoPi;
}

export function isAngleOnArc(angle, arc, tol = 1e-5) {
  const sweep = arcSweepAngle(arc);
  const delta = arc.ccw
    ? normalizeAngle(angle - arc.startAngle)
    : normalizeAngle(arc.startAngle - angle);
  return delta <= sweep + tol || delta >= Math.PI * 2 - tol;
}

export function angleToArcParam(angle, arc) {
  const sweep = arcSweepAngle(arc);
  let delta = arc.ccw
    ? normalizeAngle(angle - arc.startAngle)
    : normalizeAngle(arc.startAngle - angle);
  if (delta > Math.PI * 2 - 1e-5) delta = 0;
  return Math.max(0, Math.min(1, delta / sweep));
}

/**
 * Evaluate Catmull-Rom fit-point spline or uniform cubic B-spline at u in [0, 1].
 */
function sampleCatmullRom(points, closed, segmentsPerSpan = 16) {
  const n = points.length;
  if (n < 2) return points.map(p => ({ x: p.x, y: p.y }));
  if (n === 2) return [{ x: points[0].x, y: points[0].y }, { x: points[1].x, y: points[1].y }];

  const result = [];
  const spans = closed ? n : n - 1;
  const get = i => closed
    ? points[((i % n) + n) % n]
    : points[Math.max(0, Math.min(n - 1, i))];

  for (let i = 0; i < spans; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const steps = segmentsPerSpan;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      // Centripetal-style Catmull-Rom (tension = 0.5)
      const x = 0.5 * (
        (2 * p1.x) +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3
      );
      const y = 0.5 * (
        (2 * p1.y) +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3
      );
      result.push({ x, y });
    }
  }
  const end = closed ? points[0] : points[n - 1];
  result.push({ x: end.x, y: end.y });
  return result;
}

/**
 * Sample a uniform clamped cubic B-spline from control points.
 */
function sampleControlBSpline(points, closed, segmentsPerSpan = 16) {
  const n = points.length;
  if (n < 2) return points.map(p => ({ x: p.x, y: p.y }));
  if (n === 2) return [{ x: points[0].x, y: points[0].y }, { x: points[1].x, y: points[1].y }];
  if (n === 3) {
    // Quadratic Bezier through 3 control points
    const out = [];
    const total = segmentsPerSpan * 2;
    for (let i = 0; i <= total; i++) {
      const t = i / total;
      const mt = 1 - t;
      out.push({
        x: mt * mt * points[0].x + 2 * mt * t * points[1].x + t * t * points[2].x,
        y: mt * mt * points[0].y + 2 * mt * t * points[1].y + t * t * points[2].y
      });
    }
    return out;
  }

  // Clamped endpoint padding for open B-spline so curve interpolates start & end cleanly
  const ctrl = closed
    ? [...points, points[0], points[1], points[2]]
    : [points[0], points[0], ...points, points[n - 1], points[n - 1]];
  const spans = ctrl.length - 3;
  const out = [];
  for (let i = 0; i < spans; i++) {
    const p0 = ctrl[i], p1 = ctrl[i + 1], p2 = ctrl[i + 2], p3 = ctrl[i + 3];
    for (let s = 0; s < segmentsPerSpan; s++) {
      const t = s / segmentsPerSpan;
      const t2 = t * t, t3 = t2 * t;
      const b0 = (1 - 3 * t + 3 * t2 - t3) / 6;
      const b1 = (4 - 6 * t2 + 3 * t3) / 6;
      const b2 = (1 + 3 * t + 3 * t2 - 3 * t3) / 6;
      const b3 = t3 / 6;
      out.push({
        x: b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x,
        y: b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y
      });
    }
  }
  const last = closed ? out[0] : points[n - 1];
  out.push({ x: last.x, y: last.y });
  return out;
}

/**
 * Sample a rational quadratic Bezier conic curve (p0, apex, p1, rho).
 * Weight w = rho / (1 - rho).
 */
function sampleConic(entity, segments = 32) {
  const { p0, apex, p1, rho = 0.5 } = entity;
  const w = Math.max(0.05, Math.min(19, rho / Math.max(0.05, 1 - rho)));
  const out = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const mt = 1 - t;
    const b0 = mt * mt;
    const b1 = 2 * mt * t * w;
    const b2 = t * t;
    const denom = b0 + b1 + b2;
    out.push({
      x: (b0 * p0.x + b1 * apex.x + b2 * p1.x) / denom,
      y: (b0 * p0.y + b1 * apex.y + b2 * p1.y) / denom
    });
  }
  return out;
}

/**
 * Sample a straight or arc slot into a single closed CCW boundary polyline (first == last).
 */
function sampleSlot(entity, arcSteps = 16) {
  const pts = [];
  if (entity.kind === 'straight') {
    const { p1, p2, radius } = entity;
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      for (let i = 0; i <= arcSteps * 2; i++) {
        const a = (i / (arcSteps * 2)) * Math.PI * 2;
        pts.push({ x: p1.x + Math.cos(a) * radius, y: p1.y + Math.sin(a) * radius });
      }
      return pts;
    }
    const baseAngle = Math.atan2(dy, dx);
    // Semicircle around p2 from baseAngle - pi/2 to baseAngle + pi/2
    for (let i = 0; i <= arcSteps; i++) {
      const a = baseAngle - Math.PI / 2 + (i / arcSteps) * Math.PI;
      pts.push({ x: p2.x + Math.cos(a) * radius, y: p2.y + Math.sin(a) * radius });
    }
    // Semicircle around p1 from baseAngle + pi/2 to baseAngle + 3*pi/2
    for (let i = 0; i <= arcSteps; i++) {
      const a = baseAngle + Math.PI / 2 + (i / arcSteps) * Math.PI;
      pts.push({ x: p1.x + Math.cos(a) * radius, y: p1.y + Math.sin(a) * radius });
    }
    pts.push({ x: pts[0].x, y: pts[0].y });
    return pts;
  }

  // Arc slot
  const { cx, cy, arcRadius, startAngle, endAngle, ccw, radius } = entity;
  const sweep = arcSweepAngle({ startAngle, endAngle, ccw });
  const dir = ccw ? 1 : -1;
  const outerR = arcRadius + radius;
  const innerR = Math.max(1e-3, arcRadius - radius);
  const bodySteps = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * 48));

  // Outer arc start -> end
  for (let i = 0; i <= bodySteps; i++) {
    const a = startAngle + dir * (i / bodySteps) * sweep;
    pts.push({ x: cx + Math.cos(a) * outerR, y: cy + Math.sin(a) * outerR });
  }
  // Cap at endAngle
  const endCx = cx + Math.cos(endAngle) * arcRadius;
  const endCy = cy + Math.sin(endAngle) * arcRadius;
  for (let i = 1; i < arcSteps; i++) {
    const a = endAngle + dir * (i / arcSteps) * Math.PI;
    pts.push({ x: endCx + Math.cos(a) * radius, y: endCy + Math.sin(a) * radius });
  }
  // Inner arc end -> start
  for (let i = 0; i <= bodySteps; i++) {
    const a = endAngle - dir * (i / bodySteps) * sweep;
    pts.push({ x: cx + Math.cos(a) * innerR, y: cy + Math.sin(a) * innerR });
  }
  // Cap at startAngle
  const startCx = cx + Math.cos(startAngle) * arcRadius;
  const startCy = cy + Math.sin(startAngle) * arcRadius;
  for (let i = 1; i < arcSteps; i++) {
    const a = startAngle + Math.PI + dir * (i / arcSteps) * Math.PI;
    pts.push({ x: startCx + Math.cos(a) * radius, y: startCy + Math.sin(a) * radius });
  }
  pts.push({ x: pts[0].x, y: pts[0].y });
  return pts;
}

/**
 * Tessellate a sketch entity into an ordered array of 2D polyline points [{x, y}, ...].
 * Closed entities repeat their first point at the end.
 * Text entities return an array of closed loops via `sampleEntityLoops`.
 */
export function sampleEntity(entity, curveSegments = 48) {
  switch (entity.type) {
    case 'point':
      return [{ x: entity.x, y: entity.y }];
    case 'line':
      return [{ x: entity.x1, y: entity.y1 }, { x: entity.x2, y: entity.y2 }];
    case 'circle': {
      const segs = Math.max(24, curveSegments);
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push({ x: entity.cx + Math.cos(a) * entity.r, y: entity.cy + Math.sin(a) * entity.r });
      }
      return pts;
    }
    case 'arc': {
      const sweep = arcSweepAngle(entity);
      const segs = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * Math.max(32, curveSegments)));
      const dir = entity.ccw ? 1 : -1;
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const a = entity.startAngle + dir * (i / segs) * sweep;
        pts.push({ x: entity.cx + Math.cos(a) * entity.r, y: entity.cy + Math.sin(a) * entity.r });
      }
      return pts;
    }
    case 'ellipse': {
      const segs = Math.max(32, curveSegments);
      const c = Math.cos(entity.rotation || 0);
      const s = Math.sin(entity.rotation || 0);
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const lx = Math.cos(a) * entity.rx;
        const ly = Math.sin(a) * entity.ry;
        pts.push({
          x: entity.cx + lx * c - ly * s,
          y: entity.cy + lx * s + ly * c
        });
      }
      return pts;
    }
    case 'bezier': {
      const segs = Math.max(24, Math.round(curveSegments * 0.75));
      const { p0, p1, p2, p3 } = entity;
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const mt = 1 - t;
        const mt2 = mt * mt, t2 = t * t;
        pts.push({
          x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
          y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y
        });
      }
      return pts;
    }
    case 'spline':
      return entity.mode === 'control'
        ? sampleControlBSpline(entity.points, entity.closed, 14)
        : sampleCatmullRom(entity.points, entity.closed, 14);
    case 'conic':
      return sampleConic(entity, Math.max(24, Math.round(curveSegments * 0.6)));
    case 'slot':
      return sampleSlot(entity, 14);
    case 'text': {
      const { profiles } = generateTextContours(entity);
      if (!profiles.length) return [];
      const first = profiles[0].outer;
      return [...first, first[0]];
    }
    default:
      return [];
  }
}

/**
 * Return all polylines for rendering an entity (needed especially for Text with multiple glyphs & holes).
 */
export function sampleEntityPolylines(entity, curveSegments = 48) {
  if (entity.type === 'text') {
    const { profiles } = generateTextContours(entity);
    const lines = [];
    for (const p of profiles) {
      if (p.outer.length >= 3) lines.push([...p.outer, p.outer[0]]);
      for (const h of p.holes) {
        if (h.length >= 3) lines.push([...h, h[0]]);
      }
    }
    return lines;
  }
  const pts = sampleEntity(entity, curveSegments);
  return pts.length ? [pts] : [];
}

/**
 * Return exact curve endpoints for open entities (or [] for closed curves / points).
 */
export function getEntityEndpoints(entity) {
  switch (entity.type) {
    case 'point':
      return [{ x: entity.x, y: entity.y }];
    case 'line':
      return [{ x: entity.x1, y: entity.y1 }, { x: entity.x2, y: entity.y2 }];
    case 'arc':
      return [
        { x: entity.cx + Math.cos(entity.startAngle) * entity.r, y: entity.cy + Math.sin(entity.startAngle) * entity.r },
        { x: entity.cx + Math.cos(entity.endAngle) * entity.r, y: entity.cy + Math.sin(entity.endAngle) * entity.r }
      ];
    case 'bezier':
      return [{ x: entity.p0.x, y: entity.p0.y }, { x: entity.p3.x, y: entity.p3.y }];
    case 'spline':
      if (entity.closed || entity.points.length === 0) return [];
      return [
        { x: entity.points[0].x, y: entity.points[0].y },
        { x: entity.points[entity.points.length - 1].x, y: entity.points[entity.points.length - 1].y }
      ];
    case 'conic':
      return [{ x: entity.p0.x, y: entity.p0.y }, { x: entity.p1.x, y: entity.p1.y }];
    default:
      return [];
  }
}

export function isClosedEntity(entity) {
  if (entity.type === 'circle' || entity.type === 'ellipse' || entity.type === 'slot' || entity.type === 'text') return true;
  if (entity.type === 'spline') return !!entity.closed;
  return false;
}

export function getEntityCenter(entity) {
  switch (entity.type) {
    case 'circle':
    case 'arc':
    case 'ellipse':
      return { x: entity.cx, y: entity.cy };
    case 'slot':
      if (entity.kind === 'straight') {
        return { x: (entity.p1.x + entity.p2.x) * 0.5, y: (entity.p1.y + entity.p2.y) * 0.5 };
      }
      return { x: entity.cx, y: entity.cy };
    default:
      return null;
  }
}

export function getEntityMidpoint(entity) {
  if (entity.type === 'line') {
    return { x: (entity.x1 + entity.x2) * 0.5, y: (entity.y1 + entity.y2) * 0.5 };
  }
  if (entity.type === 'arc') {
    const sweep = arcSweepAngle(entity);
    const a = entity.startAngle + (entity.ccw ? sweep * 0.5 : -sweep * 0.5);
    return { x: entity.cx + Math.cos(a) * entity.r, y: entity.cy + Math.sin(a) * entity.r };
  }
  const pts = sampleEntity(entity, 24);
  if (pts.length >= 2) return pts[Math.floor(pts.length / 2)];
  return null;
}

export function getEntityBounds(entity) {
  const lines = sampleEntityPolylines(entity, 32);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pts of lines) {
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/**
 * Closest point on a 2D line segment AB to point P.
 */
export function nearestPointOnSegment(a, b, p) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return { point: { x: a.x, y: a.y }, t: 0, distance: dist2D(a, p) };
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const x = a.x + t * dx, y = a.y + t * dy;
  return { point: { x, y }, t, distance: Math.hypot(p.x - x, p.y - y) };
}

/**
 * Compute nearest point on any sketch entity to `p`, returning { point, t, distance }.
 */
export function nearestPointOnEntity(entity, p) {
  if (entity.type === 'point') {
    const pt = { x: entity.x, y: entity.y };
    return { point: pt, t: 0, distance: dist2D(pt, p) };
  }
  if (entity.type === 'line') {
    return nearestPointOnSegment({ x: entity.x1, y: entity.y1 }, { x: entity.x2, y: entity.y2 }, p);
  }
  if (entity.type === 'circle') {
    const a = Math.atan2(p.y - entity.cy, p.x - entity.cx);
    const pt = { x: entity.cx + Math.cos(a) * entity.r, y: entity.cy + Math.sin(a) * entity.r };
    return { point: pt, t: normalizeAngle(a) / (Math.PI * 2), distance: dist2D(pt, p) };
  }
  if (entity.type === 'arc') {
    const a = Math.atan2(p.y - entity.cy, p.x - entity.cx);
    if (isAngleOnArc(a, entity)) {
      const pt = { x: entity.cx + Math.cos(a) * entity.r, y: entity.cy + Math.sin(a) * entity.r };
      return { point: pt, t: angleToArcParam(a, entity), distance: dist2D(pt, p) };
    }
    const [e0, e1] = getEntityEndpoints(entity);
    const d0 = dist2D(e0, p), d1 = dist2D(e1, p);
    return d0 <= d1
      ? { point: e0, t: 0, distance: d0 }
      : { point: e1, t: 1, distance: d1 };
  }

  const lines = sampleEntityPolylines(entity, 48);
  let best = { point: { x: p.x, y: p.y }, t: 0, distance: Infinity };
  for (const pts of lines) {
    const segCount = Math.max(1, pts.length - 1);
    for (let i = 0; i < pts.length - 1; i++) {
      const res = nearestPointOnSegment(pts[i], pts[i + 1], p);
      if (res.distance < best.distance) {
        best = { point: res.point, t: (i + res.t) / segCount, distance: res.distance };
      }
    }
  }
  return best;
}

export function distanceToEntity(entity, p) {
  return nearestPointOnEntity(entity, p).distance;
}

/**
 * Exact segment-segment intersection. Returns { x, y, tA, tB } or null.
 */
export function intersectSegments(a1, a2, b1, b2, tol = 1e-7) {
  const rX = a2.x - a1.x, rY = a2.y - a1.y;
  const sX = b2.x - b1.x, sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-10) return null;
  const qpx = b1.x - a1.x, qpy = b1.y - a1.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t >= -tol && t <= 1 + tol && u >= -tol && u <= 1 + tol) {
    const tc = Math.max(0, Math.min(1, t));
    const uc = Math.max(0, Math.min(1, u));
    return { x: a1.x + tc * rX, y: a1.y + tc * rY, tA: tc, tB: uc };
  }
  return null;
}

/**
 * Infinite line-line intersection. Returns { x, y, tA, tB } or null if parallel.
 */
export function intersectInfiniteLines(a1, a2, b1, b2) {
  const rX = a2.x - a1.x, rY = a2.y - a1.y;
  const sX = b2.x - b1.x, sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-10) return null;
  const qpx = b1.x - a1.x, qpy = b1.y - a1.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  return { x: a1.x + t * rX, y: a1.y + t * rY, tA: t, tB: u };
}

/**
 * Exact analytic line-segment vs circle intersection.
 */
export function intersectLineCircle(p1, p2, cx, cy, r, infinite = false) {
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  const fx = p1.x - cx, fy = p1.y - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return [];
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  let disc = b * b - 4 * a * c;
  if (disc < -1e-7) return [];
  disc = Math.max(0, disc);
  const sq = Math.sqrt(disc);
  const ts = disc < 1e-9 ? [-b / (2 * a)] : [(-b - sq) / (2 * a), (-b + sq) / (2 * a)];
  const hits = [];
  for (const t of ts) {
    if (infinite || (t >= -1e-6 && t <= 1 + 1e-6)) {
      const tc = infinite ? t : Math.max(0, Math.min(1, t));
      const x = p1.x + tc * dx;
      const y = p1.y + tc * dy;
      const ang = Math.atan2(y - cy, x - cx);
      hits.push({ x, y, tA: tc, angle: ang, tB: normalizeAngle(ang) / (Math.PI * 2) });
    }
  }
  return hits;
}

/**
 * Exact analytic circle-circle intersection.
 */
export function intersectCircles(c1, c2) {
  const dx = c2.cx - c1.cx, dy = c2.cy - c1.cy;
  const d = Math.hypot(dx, dy);
  if (d < 1e-7 || d > c1.r + c2.r + 1e-6 || d < Math.abs(c1.r - c2.r) - 1e-6) return [];
  const a = (c1.r * c1.r - c2.r * c2.r + d * d) / (2 * d);
  const hSq = Math.max(0, c1.r * c1.r - a * a);
  const h = Math.sqrt(hSq);
  const xm = c1.cx + (a * dx) / d;
  const ym = c1.cy + (a * dy) / d;
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  const pts = h < 1e-6 ? [{ x: xm, y: ym }] : [{ x: xm + rx, y: ym + ry }, { x: xm - rx, y: ym - ry }];
  return pts.map(pt => {
    const a1 = Math.atan2(pt.y - c1.cy, pt.x - c1.cx);
    const a2 = Math.atan2(pt.y - c2.cy, pt.x - c2.cx);
    return {
      x: pt.x,
      y: pt.y,
      tA: normalizeAngle(a1) / (Math.PI * 2),
      tB: normalizeAngle(a2) / (Math.PI * 2),
      angleA: a1,
      angleB: a2
    };
  });
}

/**
 * Compute all intersection points between two sketch entities.
 * Returns [{ x, y, tA, tB }].
 */
export function intersectEntities(eA, eB) {
  if (!eA || !eB || eA.type === 'point' || eB.type === 'point') return [];

  // Exact line-line
  if (eA.type === 'line' && eB.type === 'line') {
    const hit = intersectSegments(
      { x: eA.x1, y: eA.y1 }, { x: eA.x2, y: eA.y2 },
      { x: eB.x1, y: eB.y1 }, { x: eB.x2, y: eB.y2 }
    );
    return hit ? [hit] : [];
  }

  // Exact line - circle/arc
  if (eA.type === 'line' && (eB.type === 'circle' || eB.type === 'arc')) {
    const hits = intersectLineCircle({ x: eA.x1, y: eA.y1 }, { x: eA.x2, y: eA.y2 }, eB.cx, eB.cy, eB.r);
    return hits
      .filter(h => eB.type === 'circle' || isAngleOnArc(h.angle, eB))
      .map(h => ({ x: h.x, y: h.y, tA: h.tA, tB: eB.type === 'arc' ? angleToArcParam(h.angle, eB) : h.tB }));
  }
  if ((eA.type === 'circle' || eA.type === 'arc') && eB.type === 'line') {
    return intersectEntities(eB, eA).map(h => ({ x: h.x, y: h.y, tA: h.tB, tB: h.tA }));
  }

  // Exact circle/arc - circle/arc
  if ((eA.type === 'circle' || eA.type === 'arc') && (eB.type === 'circle' || eB.type === 'arc')) {
    const hits = intersectCircles(eA, eB);
    return hits
      .filter(h => (eA.type === 'circle' || isAngleOnArc(h.angleA, eA)) && (eB.type === 'circle' || isAngleOnArc(h.angleB, eB)))
      .map(h => ({
        x: h.x,
        y: h.y,
        tA: eA.type === 'arc' ? angleToArcParam(h.angleA, eA) : h.tA,
        tB: eB.type === 'arc' ? angleToArcParam(h.angleB, eB) : h.tB
      }));
  }

  // General polyline-based intersection for ellipse/bezier/spline/conic/slot
  const polyA = sampleEntity(eA, 64);
  const polyB = sampleEntity(eB, 64);
  const nA = Math.max(1, polyA.length - 1);
  const nB = Math.max(1, polyB.length - 1);
  const hits = [];
  for (let i = 0; i < polyA.length - 1; i++) {
    for (let j = 0; j < polyB.length - 1; j++) {
      const h = intersectSegments(polyA[i], polyA[i + 1], polyB[j], polyB[j + 1]);
      if (h) {
        const dup = hits.some(prev => Math.hypot(prev.x - h.x, prev.y - h.y) < 1e-4);
        if (!dup) {
          hits.push({
            x: h.x,
            y: h.y,
            tA: (i + h.tA) / nA,
            tB: (j + h.tB) / nB
          });
        }
      }
    }
  }
  return hits;
}

/**
 * Pure 2D transformations preserving mathematical entity representations.
 */
export function translateEntity(entity, dx, dy) {
  switch (entity.type) {
    case 'point':
      entity.x += dx; entity.y += dy; break;
    case 'line':
      entity.x1 += dx; entity.y1 += dy; entity.x2 += dx; entity.y2 += dy; break;
    case 'circle':
    case 'arc':
    case 'ellipse':
      entity.cx += dx; entity.cy += dy; break;
    case 'bezier':
      for (const k of ['p0', 'p1', 'p2', 'p3']) { entity[k].x += dx; entity[k].y += dy; }
      break;
    case 'spline':
      for (const p of entity.points) { p.x += dx; p.y += dy; }
      break;
    case 'conic':
      for (const k of ['p0', 'p1', 'apex']) { entity[k].x += dx; entity[k].y += dy; }
      break;
    case 'slot':
      if (entity.kind === 'straight') {
        entity.p1.x += dx; entity.p1.y += dy;
        entity.p2.x += dx; entity.p2.y += dy;
      } else {
        entity.cx += dx; entity.cy += dy;
      }
      break;
    case 'text':
      entity.x += dx; entity.y += dy; break;
  }
  return entity;
}

export function rotatePoint2D(pt, cx, cy, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const dx = pt.x - cx, dy = pt.y - cy;
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
}

export function rotateEntity(entity, cx, cy, angle) {
  const rot = (x, y) => rotatePoint2D({ x, y }, cx, cy, angle);
  switch (entity.type) {
    case 'point': {
      const p = rot(entity.x, entity.y); entity.x = p.x; entity.y = p.y; break;
    }
    case 'line': {
      const p1 = rot(entity.x1, entity.y1), p2 = rot(entity.x2, entity.y2);
      entity.x1 = p1.x; entity.y1 = p1.y; entity.x2 = p2.x; entity.y2 = p2.y; break;
    }
    case 'circle': {
      const c = rot(entity.cx, entity.cy); entity.cx = c.x; entity.cy = c.y; break;
    }
    case 'arc': {
      const c = rot(entity.cx, entity.cy);
      entity.cx = c.x; entity.cy = c.y;
      entity.startAngle += angle;
      entity.endAngle += angle;
      break;
    }
    case 'ellipse': {
      const c = rot(entity.cx, entity.cy);
      entity.cx = c.x; entity.cy = c.y;
      entity.rotation = (entity.rotation || 0) + angle;
      break;
    }
    case 'bezier':
      for (const k of ['p0', 'p1', 'p2', 'p3']) entity[k] = rot(entity[k].x, entity[k].y);
      break;
    case 'spline':
      entity.points = entity.points.map(p => rot(p.x, p.y));
      break;
    case 'conic':
      for (const k of ['p0', 'p1', 'apex']) entity[k] = rot(entity[k].x, entity[k].y);
      break;
    case 'slot':
      if (entity.kind === 'straight') {
        entity.p1 = rot(entity.p1.x, entity.p1.y);
        entity.p2 = rot(entity.p2.x, entity.p2.y);
      } else {
        const c = rot(entity.cx, entity.cy);
        entity.cx = c.x; entity.cy = c.y;
        entity.startAngle += angle;
        entity.endAngle += angle;
      }
      break;
    case 'text': {
      const p = rot(entity.x, entity.y); entity.x = p.x; entity.y = p.y; break;
    }
  }
  return entity;
}

export function scaleEntity(entity, cx, cy, factor) {
  const f = Math.max(1e-4, Math.abs(factor));
  const sc = (x, y) => ({ x: cx + (x - cx) * f, y: cy + (y - cy) * f });
  switch (entity.type) {
    case 'point': {
      const p = sc(entity.x, entity.y); entity.x = p.x; entity.y = p.y; break;
    }
    case 'line': {
      const p1 = sc(entity.x1, entity.y1), p2 = sc(entity.x2, entity.y2);
      entity.x1 = p1.x; entity.y1 = p1.y; entity.x2 = p2.x; entity.y2 = p2.y; break;
    }
    case 'circle':
    case 'arc': {
      const c = sc(entity.cx, entity.cy);
      entity.cx = c.x; entity.cy = c.y; entity.r *= f; break;
    }
    case 'ellipse': {
      const c = sc(entity.cx, entity.cy);
      entity.cx = c.x; entity.cy = c.y; entity.rx *= f; entity.ry *= f; break;
    }
    case 'bezier':
      for (const k of ['p0', 'p1', 'p2', 'p3']) entity[k] = sc(entity[k].x, entity[k].y);
      break;
    case 'spline':
      entity.points = entity.points.map(p => sc(p.x, p.y));
      break;
    case 'conic':
      for (const k of ['p0', 'p1', 'apex']) entity[k] = sc(entity[k].x, entity[k].y);
      break;
    case 'slot':
      if (entity.kind === 'straight') {
        entity.p1 = sc(entity.p1.x, entity.p1.y);
        entity.p2 = sc(entity.p2.x, entity.p2.y);
        entity.radius *= f;
      } else {
        const c = sc(entity.cx, entity.cy);
        entity.cx = c.x; entity.cy = c.y;
        entity.arcRadius *= f; entity.radius *= f;
      }
      break;
    case 'text': {
      const p = sc(entity.x, entity.y); entity.x = p.x; entity.y = p.y; entity.size *= f; break;
    }
  }
  return entity;
}

export function mirrorPoint2D(pt, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return { x: pt.x, y: pt.y };
  const t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq;
  const px = a.x + t * dx, py = a.y + t * dy;
  return { x: 2 * px - pt.x, y: 2 * py - pt.y };
}

export function mirrorEntity(entity, axisA, axisB) {
  const mir = (x, y) => mirrorPoint2D({ x, y }, axisA, axisB);
  const axisAngle = Math.atan2(axisB.y - axisA.y, axisB.x - axisA.x);
  const mirAngle = a => 2 * axisAngle - a;
  switch (entity.type) {
    case 'point': {
      const p = mir(entity.x, entity.y); entity.x = p.x; entity.y = p.y; break;
    }
    case 'line': {
      const p1 = mir(entity.x1, entity.y1), p2 = mir(entity.x2, entity.y2);
      entity.x1 = p1.x; entity.y1 = p1.y; entity.x2 = p2.x; entity.y2 = p2.y; break;
    }
    case 'circle': {
      const c = mir(entity.cx, entity.cy); entity.cx = c.x; entity.cy = c.y; break;
    }
    case 'arc': {
      const c = mir(entity.cx, entity.cy);
      entity.cx = c.x; entity.cy = c.y;
      entity.startAngle = mirAngle(entity.startAngle);
      entity.endAngle = mirAngle(entity.endAngle);
      entity.ccw = !entity.ccw;
      break;
    }
    case 'ellipse': {
      const c = mir(entity.cx, entity.cy);
      entity.cx = c.x; entity.cy = c.y;
      entity.rotation = mirAngle(entity.rotation || 0);
      break;
    }
    case 'bezier':
      for (const k of ['p0', 'p1', 'p2', 'p3']) entity[k] = mir(entity[k].x, entity[k].y);
      break;
    case 'spline':
      entity.points = entity.points.map(p => mir(p.x, p.y));
      break;
    case 'conic':
      for (const k of ['p0', 'p1', 'apex']) entity[k] = mir(entity[k].x, entity[k].y);
      break;
    case 'slot':
      if (entity.kind === 'straight') {
        entity.p1 = mir(entity.p1.x, entity.p1.y);
        entity.p2 = mir(entity.p2.x, entity.p2.y);
      } else {
        const c = mir(entity.cx, entity.cy);
        entity.cx = c.x; entity.cy = c.y;
        entity.startAngle = mirAngle(entity.startAngle);
        entity.endAngle = mirAngle(entity.endAngle);
        entity.ccw = !entity.ccw;
      }
      break;
    case 'text': {
      const p = mir(entity.x, entity.y); entity.x = p.x; entity.y = p.y; break;
    }
  }
  return entity;
}

/**
 * Ramer-Douglas-Peucker polyline simplification for Freehand Drawing.
 */
export function simplifyPolylineRDP(points, epsilon = 0.5) {
  if (points.length <= 2) return points.map(p => ({ x: p.x, y: p.y }));
  let maxDist = 0;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = nearestPointOnSegment(first, last, points[i]).distance;
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = simplifyPolylineRDP(points.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPolylineRDP(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [{ x: first.x, y: first.y }, { x: last.x, y: last.y }];
}

/**
 * Chaikin corner-cutting smoothing for Freehand Drawing.
 */
export function smoothPolylineChaikin(points, iterations = 1, closed = false) {
  let pts = points.map(p => ({ x: p.x, y: p.y }));
  for (let it = 0; it < iterations; it++) {
    if (pts.length < 3) break;
    const next = [];
    if (!closed) next.push(pts[0]);
    const count = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    if (!closed) next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

/**
 * Signed area of a 2D polygon loop (positive = CCW, negative = CW).
 */
export function polygonSignedArea(loop) {
  if (!loop || loop.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

/**
 * Ray-casting point-in-polygon test.
 */
export function pointInPolygon(pt, polygon) {
  let inside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect = ((yi > pt.y) !== (yj > pt.y)) &&
      (pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-18) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Check whether a polygon has any non-adjacent self-intersecting edges.
 */
export function polygonSelfIntersects(loop) {
  const n = loop.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = loop[i], a2 = loop[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const b1 = loop[j], b2 = loop[(j + 1) % n];
      const hit = intersectSegments(a1, a2, b1, b2, -1e-5);
      if (hit) return true;
    }
  }
  return false;
}

/**
 * Compute centroid of a simple 2D polygon.
 */
export function polygonCentroid(loop) {
  if (!loop || !loop.length) return { x: 0, y: 0 };
  let cx = 0, cy = 0, a = 0;
  for (let i = 0; i < loop.length; i++) {
    const p0 = loop[i], p1 = loop[(i + 1) % loop.length];
    const cross = p0.x * p1.y - p1.x * p0.y;
    a += cross;
    cx += (p0.x + p1.x) * cross;
    cy += (p0.y + p1.y) * cross;
  }
  if (Math.abs(a) < 1e-8) {
    let sx = 0, sy = 0;
    for (const p of loop) { sx += p.x; sy += p.y; }
    return { x: sx / loop.length, y: sy / loop.length };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}
