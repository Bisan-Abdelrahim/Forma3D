import { generateTextContours } from './SketchFont.js';

/**
 * Pure mathematical 2D sketch entity factory & parameter definitions.
 * Every entity keeps its exact geometric parameters rather than degrading into raw line lists.
 */

export const ENTITY_TYPES = [
  'point',
  'line',
  'circle',
  'arc',
  'ellipse',
  'bezier',
  'spline',
  'conic',
  'slot',
  'text'
];

export function createPointEntity(id, x, y, options = {}) {
  return {
    id,
    type: 'point',
    x,
    y,
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createLineEntity(id, x1, y1, x2, y2, options = {}) {
  return {
    id,
    type: 'line',
    x1,
    y1,
    x2,
    y2,
    construction: !!options.construction,
    fixed: !!options.fixed,
    groupId: options.groupId ?? null
  };
}

export function createCircleEntity(id, cx, cy, r, options = {}) {
  return {
    id,
    type: 'circle',
    cx,
    cy,
    r: Math.max(1e-4, Math.abs(r)),
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createArcEntity(id, cx, cy, r, startAngle, endAngle, ccw = true, options = {}) {
  return {
    id,
    type: 'arc',
    cx,
    cy,
    r: Math.max(1e-4, Math.abs(r)),
    startAngle,
    endAngle,
    ccw: !!ccw,
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createEllipseEntity(id, cx, cy, rx, ry, rotation = 0, options = {}) {
  return {
    id,
    type: 'ellipse',
    cx,
    cy,
    rx: Math.max(1e-4, Math.abs(rx)),
    ry: Math.max(1e-4, Math.abs(ry)),
    rotation: Number.isFinite(rotation) ? rotation : 0,
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createBezierEntity(id, p0, p1, p2, p3, options = {}) {
  return {
    id,
    type: 'bezier',
    p0: { x: p0.x, y: p0.y },
    p1: { x: p1.x, y: p1.y },
    p2: { x: p2.x, y: p2.y },
    p3: { x: p3.x, y: p3.y },
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createSplineEntity(id, points, { closed = false, mode = 'fit', construction = false, fixed = false } = {}) {
  return {
    id,
    type: 'spline',
    points: points.map(p => ({ x: p.x, y: p.y })),
    closed: !!closed,
    mode: mode === 'control' ? 'control' : 'fit',
    construction: !!construction,
    fixed: !!fixed
  };
}

export function createConicEntity(id, p0, p1, apex, rho = 0.5, options = {}) {
  return {
    id,
    type: 'conic',
    p0: { x: p0.x, y: p0.y },
    p1: { x: p1.x, y: p1.y },
    apex: { x: apex.x, y: apex.y },
    rho: Math.min(0.95, Math.max(0.05, Number.isFinite(rho) ? rho : 0.5)),
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createStraightSlotEntity(id, p1, p2, radius, options = {}) {
  return {
    id,
    type: 'slot',
    kind: 'straight',
    p1: { x: p1.x, y: p1.y },
    p2: { x: p2.x, y: p2.y },
    radius: Math.max(1e-3, Math.abs(radius)),
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createArcSlotEntity(id, cx, cy, arcRadius, startAngle, endAngle, slotRadius, ccw = true, options = {}) {
  return {
    id,
    type: 'slot',
    kind: 'arc',
    cx,
    cy,
    arcRadius: Math.max(1e-2, Math.abs(arcRadius)),
    startAngle,
    endAngle,
    ccw: !!ccw,
    radius: Math.max(1e-3, Math.min(Math.abs(slotRadius), Math.abs(arcRadius) * 0.9)),
    construction: !!options.construction,
    fixed: !!options.fixed
  };
}

export function createTextEntity(id, text, x, y, options = {}) {
  const entity = {
    id,
    type: 'text',
    text: String(text ?? 'FORMA'),
    x,
    y,
    size: Math.max(1, Number(options.size) || 10),
    font: options.font || 'sans',
    align: options.align || 'left',
    construction: !!options.construction,
    fixed: !!options.fixed
  };
  return entity;
}

/**
 * Compute exact circle from 3 non-collinear points. Returns { cx, cy, r } or null.
 */
export function circleFromThreePoints(p1, p2, p3) {
  const ax = p1.x, ay = p1.y;
  const bx = p2.x, by = p2.y;
  const cx = p3.x, cy = p3.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-8) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  if (!Number.isFinite(r) || r < 1e-5) return null;
  return { cx: ux, cy: uy, r };
}

/**
 * Compute arc parameters passing from p1 through midPoint to p2.
 */
export function arcFromThreePoints(p1, mid, p2) {
  const c = circleFromThreePoints(p1, mid, p2);
  if (!c) return null;
  const a1 = Math.atan2(p1.y - c.cy, p1.x - c.cx);
  const am = Math.atan2(mid.y - c.cy, mid.x - c.cx);
  const a2 = Math.atan2(p2.y - c.cy, p2.x - c.cx);

  const norm = a => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const sweepCCW = norm(a2 - a1);
  const midCCW = norm(am - a1);
  const ccw = midCCW < sweepCCW;
  return { cx: c.cx, cy: c.cy, r: c.r, startAngle: a1, endAngle: a2, ccw };
}

/**
 * Compute a tangent arc starting at `p1` with initial tangent vector `(tx, ty)` ending at `p2`.
 */
export function tangentArcFromPointAndDirection(p1, tangent, p2) {
  const tlen = Math.hypot(tangent.x, tangent.y);
  if (tlen < 1e-6) return null;
  const tx = tangent.x / tlen;
  const ty = tangent.y / tlen;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  // Normal to tangent: (-ty, tx). Center lies along p1 + k * (-ty, tx)
  const nx = -ty;
  const ny = tx;
  const denom = 2 * (dx * nx + dy * ny);
  if (Math.abs(denom) < 1e-6) return null;
  const k = (dx * dx + dy * dy) / denom;
  const cx = p1.x + k * nx;
  const cy = p1.y + k * ny;
  const r = Math.abs(k);
  if (!Number.isFinite(r) || r < 1e-4 || r > 1e5) return null;
  const startAngle = Math.atan2(p1.y - cy, p1.x - cx);
  const endAngle = Math.atan2(p2.y - cy, p2.x - cx);
  // If k > 0, center is on left of tangent => CCW arc; if k < 0 => CW arc
  return { cx, cy, r, startAngle, endAngle, ccw: k > 0 };
}

/**
 * Return draggable handle descriptors for any sketch entity.
 */
export function getEntityHandles(entity) {
  switch (entity.type) {
    case 'point':
      return [{ id: 'p', x: entity.x, y: entity.y, kind: 'endpoint' }];
    case 'line':
      return [
        { id: 'p1', x: entity.x1, y: entity.y1, kind: 'endpoint' },
        { id: 'p2', x: entity.x2, y: entity.y2, kind: 'endpoint' },
        { id: 'mid', x: (entity.x1 + entity.x2) * 0.5, y: (entity.y1 + entity.y2) * 0.5, kind: 'midpoint' }
      ];
    case 'circle':
      return [
        { id: 'center', x: entity.cx, y: entity.cy, kind: 'center' },
        { id: 'radius', x: entity.cx + entity.r, y: entity.cy, kind: 'control' }
      ];
    case 'arc': {
      const sweep = arcSweepAngle(entity);
      const midAngle = entity.startAngle + (entity.ccw ? sweep * 0.5 : -sweep * 0.5);
      return [
        { id: 'center', x: entity.cx, y: entity.cy, kind: 'center' },
        { id: 'start', x: entity.cx + Math.cos(entity.startAngle) * entity.r, y: entity.cy + Math.sin(entity.startAngle) * entity.r, kind: 'endpoint' },
        { id: 'end', x: entity.cx + Math.cos(entity.endAngle) * entity.r, y: entity.cy + Math.sin(entity.endAngle) * entity.r, kind: 'endpoint' },
        { id: 'mid', x: entity.cx + Math.cos(midAngle) * entity.r, y: entity.cy + Math.sin(midAngle) * entity.r, kind: 'control' }
      ];
    }
    case 'ellipse': {
      const c = Math.cos(entity.rotation), s = Math.sin(entity.rotation);
      return [
        { id: 'center', x: entity.cx, y: entity.cy, kind: 'center' },
        { id: 'rx', x: entity.cx + entity.rx * c, y: entity.cy + entity.rx * s, kind: 'control' },
        { id: 'ry', x: entity.cx - entity.ry * s, y: entity.cy + entity.ry * c, kind: 'control' }
      ];
    }
    case 'bezier':
      return [
        { id: 'p0', x: entity.p0.x, y: entity.p0.y, kind: 'endpoint' },
        { id: 'p1', x: entity.p1.x, y: entity.p1.y, kind: 'control' },
        { id: 'p2', x: entity.p2.x, y: entity.p2.y, kind: 'control' },
        { id: 'p3', x: entity.p3.x, y: entity.p3.y, kind: 'endpoint' }
      ];
    case 'spline':
      return entity.points.map((p, idx) => ({
        id: `pt:${idx}`,
        x: p.x,
        y: p.y,
        kind: (idx === 0 || idx === entity.points.length - 1) && !entity.closed ? 'endpoint' : 'control'
      }));
    case 'conic':
      return [
        { id: 'p0', x: entity.p0.x, y: entity.p0.y, kind: 'endpoint' },
        { id: 'apex', x: entity.apex.x, y: entity.apex.y, kind: 'control' },
        { id: 'p1', x: entity.p1.x, y: entity.p1.y, kind: 'endpoint' }
      ];
    case 'slot':
      if (entity.kind === 'straight') {
        const dx = entity.p2.x - entity.p1.x, dy = entity.p2.y - entity.p1.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        return [
          { id: 'p1', x: entity.p1.x, y: entity.p1.y, kind: 'center' },
          { id: 'p2', x: entity.p2.x, y: entity.p2.y, kind: 'center' },
          { id: 'radius', x: (entity.p1.x + entity.p2.x) * 0.5 + nx * entity.radius, y: (entity.p1.y + entity.p2.y) * 0.5 + ny * entity.radius, kind: 'control' }
        ];
      }
      return [
        { id: 'center', x: entity.cx, y: entity.cy, kind: 'center' },
        { id: 'start', x: entity.cx + Math.cos(entity.startAngle) * entity.arcRadius, y: entity.cy + Math.sin(entity.startAngle) * entity.arcRadius, kind: 'control' },
        { id: 'end', x: entity.cx + Math.cos(entity.endAngle) * entity.arcRadius, y: entity.cy + Math.sin(entity.endAngle) * entity.arcRadius, kind: 'control' }
      ];
    case 'text': {
      const { bounds } = generateTextContours(entity);
      return [
        { id: 'origin', x: entity.x, y: entity.y, kind: 'endpoint' },
        { id: 'corner', x: bounds.maxX, y: bounds.maxY, kind: 'control' }
      ];
    }
    default:
      return [];
  }
}

/**
 * Update an entity by moving one of its draggable handles to `pt = { x, y }`.
 */
export function moveEntityHandle(entity, handleId, pt) {
  if (entity.fixed) return false;
  switch (entity.type) {
    case 'point':
      entity.x = pt.x; entity.y = pt.y; return true;
    case 'line':
      if (handleId === 'p1') { entity.x1 = pt.x; entity.y1 = pt.y; return true; }
      if (handleId === 'p2') { entity.x2 = pt.x; entity.y2 = pt.y; return true; }
      if (handleId === 'mid') {
        const dx = pt.x - (entity.x1 + entity.x2) * 0.5;
        const dy = pt.y - (entity.y1 + entity.y2) * 0.5;
        entity.x1 += dx; entity.y1 += dy; entity.x2 += dx; entity.y2 += dy;
        return true;
      }
      return false;
    case 'circle':
      if (handleId === 'center') { entity.cx = pt.x; entity.cy = pt.y; return true; }
      if (handleId === 'radius') {
        entity.r = Math.max(0.05, Math.hypot(pt.x - entity.cx, pt.y - entity.cy));
        return true;
      }
      return false;
    case 'arc': {
      if (handleId === 'center') { entity.cx = pt.x; entity.cy = pt.y; return true; }
      if (handleId === 'start') {
        entity.startAngle = Math.atan2(pt.y - entity.cy, pt.x - entity.cx);
        entity.r = Math.max(0.05, Math.hypot(pt.x - entity.cx, pt.y - entity.cy));
        return true;
      }
      if (handleId === 'end') {
        entity.endAngle = Math.atan2(pt.y - entity.cy, pt.x - entity.cx);
        entity.r = Math.max(0.05, Math.hypot(pt.x - entity.cx, pt.y - entity.cy));
        return true;
      }
      if (handleId === 'mid') {
        const p1 = { x: entity.cx + Math.cos(entity.startAngle) * entity.r, y: entity.cy + Math.sin(entity.startAngle) * entity.r };
        const p2 = { x: entity.cx + Math.cos(entity.endAngle) * entity.r, y: entity.cy + Math.sin(entity.endAngle) * entity.r };
        const res = arcFromThreePoints(p1, pt, p2);
        if (res) Object.assign(entity, res);
        return true;
      }
      return false;
    }
    case 'ellipse': {
      if (handleId === 'center') { entity.cx = pt.x; entity.cy = pt.y; return true; }
      const dx = pt.x - entity.cx, dy = pt.y - entity.cy;
      if (handleId === 'rx') {
        entity.rx = Math.max(0.05, Math.hypot(dx, dy));
        entity.rotation = Math.atan2(dy, dx);
        return true;
      }
      if (handleId === 'ry') {
        entity.ry = Math.max(0.05, Math.hypot(dx, dy));
        return true;
      }
      return false;
    }
    case 'bezier':
      if (['p0', 'p1', 'p2', 'p3'].includes(handleId)) {
        entity[handleId] = { x: pt.x, y: pt.y };
        return true;
      }
      return false;
    case 'spline':
      if (handleId.startsWith('pt:')) {
        const idx = Number(handleId.slice(3));
        if (idx >= 0 && idx < entity.points.length) {
          entity.points[idx] = { x: pt.x, y: pt.y };
          return true;
        }
      }
      return false;
    case 'conic':
      if (['p0', 'p1', 'apex'].includes(handleId)) {
        entity[handleId] = { x: pt.x, y: pt.y };
        return true;
      }
      return false;
    case 'slot':
      if (entity.kind === 'straight') {
        if (handleId === 'p1') { entity.p1 = { x: pt.x, y: pt.y }; return true; }
        if (handleId === 'p2') { entity.p2 = { x: pt.x, y: pt.y }; return true; }
        if (handleId === 'radius') {
          const midX = (entity.p1.x + entity.p2.x) * 0.5;
          const midY = (entity.p1.y + entity.p2.y) * 0.5;
          entity.radius = Math.max(0.1, Math.hypot(pt.x - midX, pt.y - midY));
          return true;
        }
      } else {
        if (handleId === 'center') { entity.cx = pt.x; entity.cy = pt.y; return true; }
        if (handleId === 'start') {
          entity.startAngle = Math.atan2(pt.y - entity.cy, pt.x - entity.cx);
          entity.arcRadius = Math.max(entity.radius * 1.15, Math.hypot(pt.x - entity.cx, pt.y - entity.cy));
          return true;
        }
        if (handleId === 'end') {
          entity.endAngle = Math.atan2(pt.y - entity.cy, pt.x - entity.cx);
          entity.arcRadius = Math.max(entity.radius * 1.15, Math.hypot(pt.x - entity.cx, pt.y - entity.cy));
          return true;
        }
      }
      return false;
    case 'text':
      if (handleId === 'origin') { entity.x = pt.x; entity.y = pt.y; return true; }
      if (handleId === 'corner') {
        entity.size = Math.max(2, Math.abs(pt.y - entity.y));
        return true;
      }
      return false;
    default:
      return false;
  }
}

export function arcSweepAngle(arc) {
  const twoPi = Math.PI * 2;
  let diff = arc.ccw ? (arc.endAngle - arc.startAngle) : (arc.startAngle - arc.endAngle);
  diff = ((diff % twoPi) + twoPi) % twoPi;
  return diff < 1e-6 ? twoPi : diff;
}

export function cloneEntity(entity) {
  return structuredClone(entity);
}
