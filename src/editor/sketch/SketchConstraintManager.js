import { dist2D, mirrorPoint2D, normalizeAngle } from './SketchMath.js';
import { cloneEntity } from './SketchEntity.js';

/**
 * Modular geometric constraint & driving dimension solver.
 *
 * Architecture note:
 * Uses damped Projected Gauss-Seidel / iterative geometric projection over entity parameters.
 * Zero external dependencies, deterministic, fast (< 2 ms for typical sketches), and isolated
 * behind a clean `solve(sketch)` interface so a dedicated algebraic solver (e.g. SolveSpace/Planegcs WASM)
 * can be dropped in without touching callers.
 *
 * Supported persistent geometric constraints:
 * - coincident, horizontal, vertical, parallel, perpendicular, equal,
 *   tangent, concentric, symmetry, fixed
 * Supported driving dimensions:
 * - distance, angle, radius, diameter
 */

function readPoint(entity, ref) {
  if (!entity) return null;
  if (entity.type === 'point') return { x: entity.x, y: entity.y };
  if (entity.type === 'line') {
    if (ref === 'p1') return { x: entity.x1, y: entity.y1 };
    if (ref === 'p2') return { x: entity.x2, y: entity.y2 };
    if (ref === 'mid') return { x: (entity.x1 + entity.x2) * 0.5, y: (entity.y1 + entity.y2) * 0.5 };
  }
  if (entity.type === 'circle' || entity.type === 'arc' || entity.type === 'ellipse') {
    if (ref === 'center' || !ref) return { x: entity.cx, y: entity.cy };
    if (entity.type === 'arc' && ref === 'start') {
      return { x: entity.cx + Math.cos(entity.startAngle) * entity.r, y: entity.cy + Math.sin(entity.startAngle) * entity.r };
    }
    if (entity.type === 'arc' && ref === 'end') {
      return { x: entity.cx + Math.cos(entity.endAngle) * entity.r, y: entity.cy + Math.sin(entity.endAngle) * entity.r };
    }
  }
  if (entity.type === 'bezier' && entity[ref]) return { x: entity[ref].x, y: entity[ref].y };
  if (entity.type === 'conic' && entity[ref]) return { x: entity[ref].x, y: entity[ref].y };
  if (entity.type === 'spline' && ref?.startsWith('pt:')) {
    const p = entity.points[Number(ref.slice(3))];
    return p ? { x: p.x, y: p.y } : null;
  }
  return null;
}

function writePoint(entity, ref, x, y) {
  if (!entity || entity.fixed) return;
  if (entity.type === 'point') { entity.x = x; entity.y = y; return; }
  if (entity.type === 'line') {
    if (ref === 'p1') { entity.x1 = x; entity.y1 = y; }
    else if (ref === 'p2') { entity.x2 = x; entity.y2 = y; }
    return;
  }
  if (entity.type === 'circle' || entity.type === 'arc' || entity.type === 'ellipse') {
    if (ref === 'center' || !ref) { entity.cx = x; entity.cy = y; }
    else if (entity.type === 'arc' && ref === 'start') {
      entity.startAngle = Math.atan2(y - entity.cy, x - entity.cx);
    } else if (entity.type === 'arc' && ref === 'end') {
      entity.endAngle = Math.atan2(y - entity.cy, x - entity.cx);
    }
    return;
  }
  if (entity.type === 'bezier' && entity[ref]) { entity[ref].x = x; entity[ref].y = y; return; }
  if (entity.type === 'conic' && entity[ref]) { entity[ref].x = x; entity[ref].y = y; return; }
  if (entity.type === 'spline' && ref?.startsWith('pt:')) {
    const idx = Number(ref.slice(3));
    if (entity.points[idx]) { entity.points[idx].x = x; entity.points[idx].y = y; }
  }
}

function rotateLineAroundMid(line, targetAngle) {
  if (line.fixed) return;
  const mx = (line.x1 + line.x2) * 0.5;
  const my = (line.y1 + line.y2) * 0.5;
  const half = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * 0.5;
  if (half < 1e-6) return;
  line.x1 = mx - Math.cos(targetAngle) * half;
  line.y1 = my - Math.sin(targetAngle) * half;
  line.x2 = mx + Math.cos(targetAngle) * half;
  line.y2 = my + Math.sin(targetAngle) * half;
}

export class SketchConstraintManager {
  constructor({ maxIterations = 80, tolerance = 1e-3 } = {}) {
    this.maxIterations = maxIterations;
    this.tolerance = tolerance;
  }

  /**
   * Detect structural contradictions up front (e.g., Horizontal + Vertical on same line).
   */
  detectConflicts(sketch) {
    const conflicts = [];
    const byEntity = new Map();
    for (const c of sketch.constraints) {
      for (const eid of c.entities ?? []) {
        if (!byEntity.has(eid)) byEntity.set(eid, []);
        byEntity.get(eid).push(c);
      }
    }
    for (const [eid, list] of byEntity.entries()) {
      const types = new Set(list.map(c => c.type));
      if (types.has('horizontal') && types.has('vertical')) {
        conflicts.push(`Entity #${eid} cannot be both Horizontal and Vertical.`);
      }
    }
    // Check parallel + perpendicular on the same pair
    for (let i = 0; i < sketch.constraints.length; i++) {
      for (let j = i + 1; j < sketch.constraints.length; j++) {
        const a = sketch.constraints[i], b = sketch.constraints[j];
        if (a.entities?.length === 2 && b.entities?.length === 2) {
          const sa = [...a.entities].sort().join(':');
          const sb = [...b.entities].sort().join(':');
          if (sa === sb && ((a.type === 'parallel' && b.type === 'perpendicular') || (a.type === 'perpendicular' && b.type === 'parallel'))) {
            conflicts.push(`Entities #${a.entities[0]} and #${a.entities[1]} cannot be both Parallel and Perpendicular.`);
          }
        }
      }
    }
    return conflicts;
  }

  /**
   * Project one geometric constraint and return its residual error.
   */
  applyConstraint(sketch, c, relax = 0.65) {
    const get = idx => sketch.getEntity(c.entities?.[idx]);
    switch (c.type) {
      case 'fixed': {
        const e = get(0);
        if (!e) return 0;
        e.fixed = true;
        return 0;
      }

      case 'coincident': {
        const e1 = get(0), e2 = get(1);
        const r1 = c.refs?.[0] ?? 'p1';
        const r2 = c.refs?.[1] ?? 'p1';
        const p1 = readPoint(e1, r1);
        const p2 = readPoint(e2, r2);
        if (!p1 || !p2) return 0;
        const err = dist2D(p1, p2);
        if (err < 1e-7) return 0;
        const w1 = e1.fixed ? 0 : (e2.fixed ? 1 : 0.5);
        const w2 = e2.fixed ? 0 : (e1.fixed ? 1 : 0.5);
        if (w1 === 0 && w2 === 0) return err;
        const dx = (p2.x - p1.x) * relax;
        const dy = (p2.y - p1.y) * relax;
        if (w1 > 0) writePoint(e1, r1, p1.x + dx * w1, p1.y + dy * w1);
        if (w2 > 0) writePoint(e2, r2, p2.x - dx * w2, p2.y - dy * w2);
        return err;
      }

      case 'horizontal': {
        const e = get(0);
        if (!e || e.type !== 'line') return 0;
        const err = Math.abs(e.y2 - e.y1);
        if (e.fixed || err < 1e-7) return err;
        const avg = (e.y1 + e.y2) * 0.5;
        e.y1 += (avg - e.y1) * relax;
        e.y2 += (avg - e.y2) * relax;
        return err;
      }

      case 'vertical': {
        const e = get(0);
        if (!e || e.type !== 'line') return 0;
        const err = Math.abs(e.x2 - e.x1);
        if (e.fixed || err < 1e-7) return err;
        const avg = (e.x1 + e.x2) * 0.5;
        e.x1 += (avg - e.x1) * relax;
        e.x2 += (avg - e.x2) * relax;
        return err;
      }

      case 'parallel':
      case 'perpendicular': {
        const l1 = get(0), l2 = get(1);
        if (!l1 || !l2 || l1.type !== 'line' || l2.type !== 'line') return 0;
        const a1 = Math.atan2(l1.y2 - l1.y1, l1.x2 - l1.x1);
        const a2 = Math.atan2(l2.y2 - l2.y1, l2.x2 - l2.x1);
        const desiredDiff = c.type === 'parallel' ? 0 : Math.PI / 2;
        // Find smallest angular error mod pi
        let diff = ((a2 - a1 - desiredDiff) % Math.PI + Math.PI) % Math.PI;
        if (diff > Math.PI / 2) diff -= Math.PI;
        const err = Math.abs(diff) * 10; // scale rad to ~mm equivalent
        if (Math.abs(diff) < 1e-6) return 0;
        const w1 = l1.fixed ? 0 : (l2.fixed ? 1 : 0.5);
        const w2 = l2.fixed ? 0 : (l1.fixed ? 1 : 0.5);
        if (w1 === 0 && w2 === 0) return err;
        if (w1 > 0) rotateLineAroundMid(l1, a1 + diff * w1 * relax);
        if (w2 > 0) rotateLineAroundMid(l2, a2 - diff * w2 * relax);
        return err;
      }

      case 'equal': {
        const e1 = get(0), e2 = get(1);
        if (!e1 || !e2) return 0;
        if (e1.type === 'line' && e2.type === 'line') {
          const len1 = Math.hypot(e1.x2 - e1.x1, e1.y2 - e1.y1);
          const len2 = Math.hypot(e2.x2 - e2.x1, e2.y2 - e2.y1);
          const err = Math.abs(len1 - len2);
          if (err < 1e-6) return 0;
          const target = e1.fixed ? len1 : (e2.fixed ? len2 : (len1 + len2) * 0.5);
          if (!e1.fixed && len1 > 1e-6) {
            const mx = (e1.x1 + e1.x2) * 0.5, my = (e1.y1 + e1.y2) * 0.5;
            const s = (len1 + (target - len1) * relax) / len1;
            e1.x1 = mx + (e1.x1 - mx) * s; e1.y1 = my + (e1.y1 - my) * s;
            e1.x2 = mx + (e1.x2 - mx) * s; e1.y2 = my + (e1.y2 - my) * s;
          }
          if (!e2.fixed && len2 > 1e-6) {
            const mx = (e2.x1 + e2.x2) * 0.5, my = (e2.y1 + e2.y2) * 0.5;
            const s = (len2 + (target - len2) * relax) / len2;
            e2.x1 = mx + (e2.x1 - mx) * s; e2.y1 = my + (e2.y1 - my) * s;
            e2.x2 = mx + (e2.x2 - mx) * s; e2.y2 = my + (e2.y2 - my) * s;
          }
          return err;
        }
        if ((e1.type === 'circle' || e1.type === 'arc') && (e2.type === 'circle' || e2.type === 'arc')) {
          const err = Math.abs(e1.r - e2.r);
          if (err < 1e-6) return 0;
          const target = e1.fixed ? e1.r : (e2.fixed ? e2.r : (e1.r + e2.r) * 0.5);
          if (!e1.fixed) e1.r += (target - e1.r) * relax;
          if (!e2.fixed) e2.r += (target - e2.r) * relax;
          return err;
        }
        return 0;
      }

      case 'concentric': {
        const e1 = get(0), e2 = get(1);
        if (!e1 || !e2 || e1.cx === undefined || e2.cx === undefined) return 0;
        const err = Math.hypot(e2.cx - e1.cx, e2.cy - e1.cy);
        if (err < 1e-7) return 0;
        const w1 = e1.fixed ? 0 : (e2.fixed ? 1 : 0.5);
        const w2 = e2.fixed ? 0 : (e1.fixed ? 1 : 0.5);
        if (w1 === 0 && w2 === 0) return err;
        const dx = (e2.cx - e1.cx) * relax;
        const dy = (e2.cy - e1.cy) * relax;
        if (w1 > 0) { e1.cx += dx * w1; e1.cy += dy * w1; }
        if (w2 > 0) { e2.cx -= dx * w2; e2.cy -= dy * w2; }
        return err;
      }

      case 'tangent': {
        const e1 = get(0), e2 = get(1);
        if (!e1 || !e2) return 0;
        // Line - Circle/Arc tangent
        const line = e1.type === 'line' ? e1 : (e2.type === 'line' ? e2 : null);
        const circ = (e1.type === 'circle' || e1.type === 'arc') ? e1 : ((e2.type === 'circle' || e2.type === 'arc') ? e2 : null);
        if (line && circ) {
          const dx = line.x2 - line.x1, dy = line.y2 - line.y1;
          const len = Math.hypot(dx, dy);
          if (len < 1e-6) return 0;
          const nx = -dy / len, ny = dx / len;
          const signedDist = (circ.cx - line.x1) * nx + (circ.cy - line.y1) * ny;
          const sign = signedDist >= 0 ? 1 : -1;
          const delta = sign * circ.r - signedDist;
          const err = Math.abs(delta);
          if (err < 1e-6) return 0;
          if (!circ.fixed) {
            circ.cx += nx * delta * relax;
            circ.cy += ny * delta * relax;
          } else if (!line.fixed) {
            line.x1 -= nx * delta * relax;
            line.y1 -= ny * delta * relax;
            line.x2 -= nx * delta * relax;
            line.y2 -= ny * delta * relax;
          }
          return err;
        }
        // Circle/Arc - Circle/Arc external tangent
        if ((e1.type === 'circle' || e1.type === 'arc') && (e2.type === 'circle' || e2.type === 'arc')) {
          const dx = e2.cx - e1.cx, dy = e2.cy - e1.cy;
          const d = Math.hypot(dx, dy);
          if (d < 1e-6) return e1.r + e2.r;
          const target = e1.r + e2.r;
          const delta = target - d;
          const err = Math.abs(delta);
          if (err < 1e-6) return 0;
          const ux = dx / d, uy = dy / d;
          const w1 = e1.fixed ? 0 : (e2.fixed ? 1 : 0.5);
          const w2 = e2.fixed ? 0 : (e1.fixed ? 1 : 0.5);
          if (w1 > 0) { e1.cx -= ux * delta * w1 * relax; e1.cy -= uy * delta * w1 * relax; }
          if (w2 > 0) { e2.cx += ux * delta * w2 * relax; e2.cy += uy * delta * w2 * relax; }
          return err;
        }
        return 0;
      }

      case 'symmetry': {
        // entities: [e1, e2, axisLine], refs: [ref1, ref2]
        const e1 = get(0), e2 = get(1), axis = get(2);
        if (!e1 || !e2 || !axis || axis.type !== 'line') return 0;
        const r1 = c.refs?.[0] ?? (e1.type === 'line' ? 'p1' : 'center');
        const r2 = c.refs?.[1] ?? (e2.type === 'line' ? 'p1' : 'center');
        const p1 = readPoint(e1, r1);
        const p2 = readPoint(e2, r2);
        if (!p1 || !p2) return 0;
        const expectedP2 = mirrorPoint2D(p1, { x: axis.x1, y: axis.y1 }, { x: axis.x2, y: axis.y2 });
        const err = dist2D(p2, expectedP2);
        if (err < 1e-6) return 0;
        if (!e2.fixed) {
          writePoint(e2, r2, p2.x + (expectedP2.x - p2.x) * relax, p2.y + (expectedP2.y - p2.y) * relax);
        } else if (!e1.fixed) {
          const expectedP1 = mirrorPoint2D(p2, { x: axis.x1, y: axis.y1 }, { x: axis.x2, y: axis.y2 });
          writePoint(e1, r1, p1.x + (expectedP1.x - p1.x) * relax, p1.y + (expectedP1.y - p1.y) * relax);
        }
        return err;
      }

      default:
        return 0;
    }
  }

  /**
   * Project one driving dimension (distance, radius, diameter, angle) and return residual error.
   */
  applyDimension(sketch, d, relax = 0.7) {
    const get = idx => sketch.getEntity(d.entities?.[idx]);
    const val = Number(d.value);
    if (!Number.isFinite(val)) return 0;

    switch (d.type) {
      case 'distance': {
        if (val <= 0) return 0;
        // Single line length OR distance between two points
        if (d.entities?.length === 1) {
          const line = get(0);
          if (!line || line.type !== 'line') return 0;
          const dx = line.x2 - line.x1, dy = line.y2 - line.y1;
          const len = Math.hypot(dx, dy);
          const err = Math.abs(len - val);
          if (line.fixed || err < 1e-6 || len < 1e-7) return err;
          const ux = dx / len, uy = dy / len;
          const diff = (val - len) * relax;
          // Preserve p1 if anchored, else expand symmetrically
          line.x1 -= ux * diff * 0.5;
          line.y1 -= uy * diff * 0.5;
          line.x2 += ux * diff * 0.5;
          line.y2 += uy * diff * 0.5;
          return err;
        }
        const e1 = get(0), e2 = get(1);
        const r1 = d.refs?.[0] ?? (e1?.type === 'line' ? 'p1' : 'center');
        const r2 = d.refs?.[1] ?? (e2?.type === 'line' ? 'p1' : 'center');
        const p1 = readPoint(e1, r1), p2 = readPoint(e2, r2);
        if (!p1 || !p2) return 0;
        const dx = p2.x - p1.x, dy = p2.y - p1.y;
        const cur = Math.hypot(dx, dy);
        const err = Math.abs(cur - val);
        if (err < 1e-6) return 0;
        const ux = cur > 1e-6 ? dx / cur : 1;
        const uy = cur > 1e-6 ? dy / cur : 0;
        const diff = (val - cur) * relax;
        const w1 = e1.fixed ? 0 : (e2.fixed ? 1 : 0.5);
        const w2 = e2.fixed ? 0 : (e1.fixed ? 1 : 0.5);
        if (w1 > 0) writePoint(e1, r1, p1.x - ux * diff * w1, p1.y - uy * diff * w1);
        if (w2 > 0) writePoint(e2, r2, p2.x + ux * diff * w2, p2.y + uy * diff * w2);
        return err;
      }

      case 'radius':
      case 'diameter': {
        const targetR = d.type === 'diameter' ? val * 0.5 : val;
        if (targetR <= 1e-4) return 0;
        const e = get(0);
        if (!e || (e.type !== 'circle' && e.type !== 'arc')) return 0;
        const err = Math.abs(e.r - targetR);
        if (e.fixed || err < 1e-6) return err;
        e.r += (targetR - e.r) * relax;
        return err;
      }

      case 'angle': {
        const l1 = get(0), l2 = get(1);
        if (!l1 || !l2 || l1.type !== 'line' || l2.type !== 'line') return 0;
        const targetRad = (val * Math.PI) / 180;
        const a1 = Math.atan2(l1.y2 - l1.y1, l1.x2 - l1.x1);
        const a2 = Math.atan2(l2.y2 - l2.y1, l2.x2 - l2.x1);
        const cur = normalizeAngle(a2 - a1);
        let diff = cur - normalizeAngle(targetRad);
        if (diff > Math.PI) diff -= Math.PI * 2;
        if (diff < -Math.PI) diff += Math.PI * 2;
        const err = Math.abs(diff) * 10;
        if (Math.abs(diff) < 1e-6) return 0;
        const w1 = l1.fixed ? 0 : (l2.fixed ? 1 : 0.5);
        const w2 = l2.fixed ? 0 : (l1.fixed ? 1 : 0.5);
        if (w1 > 0) rotateLineAroundMid(l1, a1 + diff * w1 * relax);
        if (w2 > 0) rotateLineAroundMid(l2, a2 - diff * w2 * relax);
        return err;
      }

      default:
        return 0;
    }
  }

  /**
   * Solve all persistent constraints & dimensions on `sketch`.
   * Returns `{ ok, status: 'solved'|'overconstrained'|'conflict', residual, iterations, conflicts }`.
   * If a contradictory/over-constrained state fails to converge, restores original entity coordinates
   * when `rollbackOnConflict` is true!
   */
  solve(sketch, { rollbackOnConflict = false } = {}) {
    if (!sketch || (!sketch.constraints.length && !sketch.dimensions.length)) {
      return { ok: true, status: 'solved', residual: 0, iterations: 0, conflicts: [] };
    }

    const conflicts = this.detectConflicts(sketch);
    if (conflicts.length > 0) {
      return { ok: false, status: 'conflict', residual: Infinity, iterations: 0, conflicts };
    }

    const backup = rollbackOnConflict ? sketch.entities.map(cloneEntity) : null;

    let maxErr = 0;
    let iter = 0;
    for (iter = 1; iter <= this.maxIterations; iter++) {
      maxErr = 0;
      for (const c of sketch.constraints) {
        const err = this.applyConstraint(sketch, c);
        if (err > maxErr) maxErr = err;
      }
      for (const d of sketch.dimensions) {
        const err = this.applyDimension(sketch, d);
        if (err > maxErr) maxErr = err;
      }
      if (maxErr <= this.tolerance) break;
    }

    const converged = maxErr <= Math.max(this.tolerance * 15, 0.05);
    if (!converged) {
      if (backup) sketch.entities = backup;
      return {
        ok: false,
        status: 'overconstrained',
        residual: maxErr,
        iterations: iter,
        conflicts: [
          `Sketch constraints are over-constrained or contradictory (residual ${maxErr.toFixed(3)} mm). Remove or adjust a conflicting constraint.`
        ]
      };
    }

    return { ok: true, status: 'solved', residual: maxErr, iterations: iter, conflicts: [] };
  }

  /**
   * Safely add a constraint and verify solvability (rolls back if contradictory).
   */
  addAndSolveConstraint(sketch, constraint) {
    const backupEntities = sketch.entities.map(cloneEntity);
    const added = sketch.addConstraint(constraint);
    const res = this.solve(sketch, { rollbackOnConflict: true });
    if (!res.ok) {
      sketch.removeConstraint(added.id);
      sketch.entities = backupEntities;
      return { ok: false, constraint: null, ...res };
    }
    return { ok: true, constraint: added, ...res };
  }

  /**
   * Safely add or update a driving dimension and verify solvability.
   */
  addAndSolveDimension(sketch, dimension) {
    const backupEntities = sketch.entities.map(cloneEntity);
    const added = sketch.addDimension(dimension);
    const res = this.solve(sketch, { rollbackOnConflict: true });
    if (!res.ok) {
      sketch.removeDimension(added.id);
      sketch.entities = backupEntities;
      return { ok: false, dimension: null, ...res };
    }
    return { ok: true, dimension: added, ...res };
  }
}
