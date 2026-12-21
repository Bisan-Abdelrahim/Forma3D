import {
  dist2D,
  getEntityCenter,
  getEntityEndpoints,
  getEntityMidpoint,
  intersectEntities,
  nearestPointOnEntity,
  nearestPointOnSegment
} from './SketchMath.js';

/**
 * Intelligent 2D snapping & alignment inference engine for Sketch Mode.
 * Supports:
 * - Endpoint, Midpoint, Center, Intersection, Origin
 * - Perpendicular & Tangent inference (relative to anchor point)
 * - Horizontal & Vertical alignment inference with visual guide lines
 * - Nearest point on entity
 * - Angle snapping
 * - Grid snapping
 */
export class SketchSnapManager {
  constructor() {
    this.cachedEntitiesRef = null;
    this.cachedEntitySig = '';
    this.cachedIntersections = [];
  }

  invalidateCache() {
    this.cachedEntitySig = '';
    this.cachedIntersections = [];
  }

  computeIntersections(sketch, excludeIds = null) {
    const entities = sketch.entities.filter(e => e.type !== 'point' && (!excludeIds || !excludeIds.has(e.id)));
    const sig = `${sketch.id}:${entities.length}:${entities.map(e => `${e.id}:${e.type}:${e.x1 ?? e.cx ?? ''}:${e.y2 ?? e.r ?? ''}`).join('|')}`;
    if (sig === this.cachedEntitySig && !excludeIds) return this.cachedIntersections;

    const hits = [];
    // Cap pairwise intersection work for large sketches
    const cap = Math.min(entities.length, 160);
    for (let i = 0; i < cap; i++) {
      for (let j = i + 1; j < cap; j++) {
        const res = intersectEntities(entities[i], entities[j]);
        for (const h of res) {
          if (!hits.some(prev => Math.hypot(prev.x - h.x, prev.y - h.y) < 1e-3)) {
            hits.push({ x: h.x, y: h.y, entityA: entities[i].id, entityB: entities[j].id });
          }
        }
      }
    }
    if (!excludeIds) {
      this.cachedEntitySig = sig;
      this.cachedIntersections = hits;
    }
    return hits;
  }

  /**
   * Snap a raw 2D cursor point against the sketch.
   * `worldPerPixel` scales screen-space snap tolerance (default ~10 px in world mm).
   */
  snap(sketch, rawPoint, {
    anchorPoint = null,
    worldPerPixel = 0.15,
    excludeIds = null,
    forceAngleSnap = false,
    extraPoints = []
  } = {}) {
    const settings = sketch?.settings ?? {};
    if (!settings.snapEnabled) {
      return { point: { x: rawPoint.x, y: rawPoint.y }, type: 'none', label: null, guideLine: null, target: null };
    }

    const tol = Math.max(settings.coincidenceTolerance ?? 0.15, worldPerPixel * 11);
    const alignTol = Math.max(tol * 0.65, worldPerPixel * 7);
    const entities = (sketch?.entities ?? []).filter(e => !excludeIds || !excludeIds.has(e.id));

    // Apply optional angle snap relative to anchor point first if Shift/forceAngleSnap
    let working = { x: rawPoint.x, y: rawPoint.y };
    let angleSnapped = false;
    if (anchorPoint && forceAngleSnap && settings.angleSnapDeg > 0) {
      const dx = working.x - anchorPoint.x;
      const dy = working.y - anchorPoint.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-4) {
        const step = (settings.angleSnapDeg * Math.PI) / 180;
        const snappedAngle = Math.round(Math.atan2(dy, dx) / step) * step;
        working = {
          x: anchorPoint.x + Math.cos(snappedAngle) * len,
          y: anchorPoint.y + Math.sin(snappedAngle) * len
        };
        angleSnapped = true;
      }
    }

    if (settings.geometrySnap !== false) {
      // 1. Extra active chain points (e.g. closing polyline back to its first point!)
      for (const ep of extraPoints) {
        if (dist2D(working, ep) <= tol * 1.25) {
          return {
            point: { x: ep.x, y: ep.y },
            type: 'endpoint',
            label: 'Close / Endpoint',
            guideLine: null,
            target: ep
          };
        }
      }

      // 2. Endpoints & Sketch Points (highest priority)
      let bestEndpoint = null;
      let bestEndpointDist = tol;
      for (const e of entities) {
        for (const pt of getEntityEndpoints(e)) {
          const d = dist2D(working, pt);
          if (d < bestEndpointDist) {
            bestEndpointDist = d;
            bestEndpoint = { pt, entityId: e.id };
          }
        }
      }
      if (bestEndpoint) {
        return {
          point: { x: bestEndpoint.pt.x, y: bestEndpoint.pt.y },
          type: 'endpoint',
          label: 'Endpoint',
          guideLine: null,
          target: bestEndpoint
        };
      }

      // 3. Origin (0, 0)
      if (Math.hypot(working.x, working.y) <= tol) {
        return {
          point: { x: 0, y: 0 },
          type: 'origin',
          label: 'Origin (0, 0)',
          guideLine: null,
          target: null
        };
      }

      // 4. Centers (Circle, Arc, Ellipse, Slot)
      let bestCenter = null;
      let bestCenterDist = tol;
      for (const e of entities) {
        const c = getEntityCenter(e);
        if (!c) continue;
        const d = dist2D(working, c);
        if (d < bestCenterDist) {
          bestCenterDist = d;
          bestCenter = { pt: c, entityId: e.id };
        }
      }
      if (bestCenter) {
        return {
          point: { x: bestCenter.pt.x, y: bestCenter.pt.y },
          type: 'center',
          label: 'Center',
          guideLine: null,
          target: bestCenter
        };
      }

      // 5. Intersections
      const intersections = this.computeIntersections(sketch, excludeIds);
      let bestInter = null;
      let bestInterDist = tol;
      for (const h of intersections) {
        const d = dist2D(working, h);
        if (d < bestInterDist) {
          bestInterDist = d;
          bestInter = h;
        }
      }
      if (bestInter) {
        return {
          point: { x: bestInter.x, y: bestInter.y },
          type: 'intersection',
          label: 'Intersection',
          guideLine: null,
          target: bestInter
        };
      }

      // 6. Midpoints
      let bestMid = null;
      let bestMidDist = tol;
      for (const e of entities) {
        const m = getEntityMidpoint(e);
        if (!m) continue;
        const d = dist2D(working, m);
        if (d < bestMidDist) {
          bestMidDist = d;
          bestMid = { pt: m, entityId: e.id };
        }
      }
      if (bestMid) {
        return {
          point: { x: bestMid.pt.x, y: bestMid.pt.y },
          type: 'midpoint',
          label: 'Midpoint',
          guideLine: null,
          target: bestMid
        };
      }

      // 7. Perpendicular & Tangent inference from anchorPoint
      if (anchorPoint) {
        for (const e of entities) {
          if (e.type === 'line') {
            const proj = nearestPointOnSegment({ x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }, anchorPoint);
            if (proj.t > 0.01 && proj.t < 0.99 && dist2D(working, proj.point) <= tol) {
              return {
                point: proj.point,
                type: 'perpendicular',
                label: 'Perpendicular',
                guideLine: { from: anchorPoint, to: proj.point },
                target: { entityId: e.id }
              };
            }
          } else if (e.type === 'circle' || e.type === 'arc') {
            const dx = anchorPoint.x - e.cx;
            const dy = anchorPoint.y - e.cy;
            const d = Math.hypot(dx, dy);
            if (d > e.r + 1e-3) {
              const base = Math.atan2(dy, dx);
              const offset = Math.acos(Math.min(1, e.r / d));
              for (const sign of [-1, 1]) {
                const ang = base + sign * offset;
                const tp = { x: e.cx + Math.cos(ang) * e.r, y: e.cy + Math.sin(ang) * e.r };
                if (dist2D(working, tp) <= tol) {
                  return {
                    point: tp,
                    type: 'tangent',
                    label: 'Tangent',
                    guideLine: { from: anchorPoint, to: tp },
                    target: { entityId: e.id }
                  };
                }
              }
            }
          }
        }
      }

      // 8. Nearest point on curve
      let bestNear = null;
      let bestNearDist = tol * 0.7;
      for (const e of entities) {
        if (e.type === 'point') continue;
        const near = nearestPointOnEntity(e, working);
        if (near.distance < bestNearDist) {
          bestNearDist = near.distance;
          bestNear = { pt: near.point, entityId: e.id };
        }
      }
      if (bestNear) {
        return {
          point: bestNear.pt,
          type: 'nearest',
          label: 'On Curve',
          guideLine: null,
          target: bestNear
        };
      }

      // 9. Horizontal / Vertical alignment inference (to anchorPoint, origin, or existing endpoints)
      const refPoints = [{ x: 0, y: 0 }];
      if (anchorPoint) refPoints.unshift(anchorPoint);
      for (const e of entities) {
        for (const pt of getEntityEndpoints(e)) refPoints.push(pt);
        const c = getEntityCenter(e);
        if (c) refPoints.push(c);
      }

      let snapX = null, snapXRef = null, bestDx = alignTol;
      let snapY = null, snapYRef = null, bestDy = alignTol;
      for (const ref of refPoints) {
        const dx = Math.abs(working.x - ref.x);
        const dy = Math.abs(working.y - ref.y);
        if (dx < bestDx) { bestDx = dx; snapX = ref.x; snapXRef = ref; }
        if (dy < bestDy) { bestDy = dy; snapY = ref.y; snapYRef = ref; }
      }
      if (snapX !== null || snapY !== null) {
        const pt = {
          x: snapX !== null ? snapX : working.x,
          y: snapY !== null ? snapY : working.y
        };
        const label = snapX !== null && snapY !== null
          ? 'Aligned H+V'
          : snapX !== null ? 'Vertical' : 'Horizontal';
        const guideRef = snapX !== null ? snapXRef : snapYRef;
        return {
          point: pt,
          type: snapX !== null && snapY !== null ? 'align' : (snapX !== null ? 'vertical' : 'horizontal'),
          label,
          guideLine: guideRef ? { from: guideRef, to: pt } : null,
          target: null
        };
      }
    }

    // 10. Grid snap
    if (settings.gridSnap !== false && settings.gridSize > 0) {
      const g = settings.gridSize;
      const gx = Math.round(working.x / g) * g;
      const gy = Math.round(working.y / g) * g;
      if (Math.hypot(working.x - gx, working.y - gy) <= tol * 1.1 || angleSnapped) {
        return {
          point: { x: gx, y: gy },
          type: angleSnapped ? 'angle' : 'grid',
          label: angleSnapped ? `Angle (${settings.angleSnapDeg}°)` : `Grid (${gx}, ${gy})`,
          guideLine: null,
          target: null
        };
      }
    }

    return {
      point: working,
      type: angleSnapped ? 'angle' : 'none',
      label: angleSnapped ? `Angle (${settings.angleSnapDeg}°)` : null,
      guideLine: null,
      target: null
    };
  }
}
