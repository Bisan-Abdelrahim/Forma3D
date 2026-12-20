import {
  arcFromThreePoints,
  circleFromThreePoints,
  createArcEntity,
  createArcSlotEntity,
  createBezierEntity,
  createCircleEntity,
  createConicEntity,
  createEllipseEntity,
  createLineEntity,
  createPointEntity,
  createSplineEntity,
  createStraightSlotEntity,
  createTextEntity,
  tangentArcFromPointAndDirection
} from './SketchEntity.js';
import {
  dist2D,
  simplifyPolylineRDP,
  smoothPolylineChaikin
} from './SketchMath.js';

/**
 * Registry of all Sketch Mode creation, modification, constraint, and dimension tools.
 * Each tool specifies metadata for clean UI organization (primary vs categorized dropdown),
 * keyboard shortcuts, contextual instructions, and interactive geometry builders.
 */

export const SKETCH_TOOLS = [
  // === SELECT ===
  {
    id: 'select',
    name: 'Select',
    group: 'create',
    primary: true,
    shortcut: 'V',
    tooltip: 'Select entities, drag control points, or pick closed profiles (V)',
    hint: 'Click entities or shaded profiles (Shift/Ctrl for multi-select). Drag blue/gold handles to edit.'
  },

  // === CREATE: BASIC GEOMETRY ===
  {
    id: 'line',
    name: 'Line',
    group: 'create',
    subGroup: 'Lines',
    primary: true,
    shortcut: 'L',
    tooltip: 'Draw connected lines (L)',
    hint: 'Click start point, move to preview, click endpoint. Type length/angle or press Esc to finish.'
  },
  {
    id: 'polyline',
    name: 'Polyline',
    group: 'create',
    subGroup: 'Lines',
    primary: false,
    shortcut: 'P',
    tooltip: 'Draw continuous connected polyline (P)',
    hint: 'Click consecutive points. Click the start point to close, or press Enter/Esc to finish.'
  },
  {
    id: 'midpoint_line',
    name: 'Midpoint Line',
    group: 'create',
    subGroup: 'Lines',
    primary: false,
    tooltip: 'Draw a line symmetric around its midpoint',
    hint: 'Click the midpoint, then move outward and click one end.'
  },
  {
    id: 'construction_line',
    name: 'Construction Line',
    group: 'create',
    subGroup: 'Lines',
    primary: false,
    shortcut: 'X',
    tooltip: 'Draw a dashed reference construction line (excluded from profiles)',
    hint: 'Click start and end points to place a reference line (not used for 3D profiles).'
  },
  {
    id: 'rect_2pt',
    name: 'Rectangle',
    group: 'create',
    subGroup: 'Rectangles',
    primary: true,
    shortcut: 'R',
    tooltip: 'Two-Point Rectangle (R)',
    hint: 'Click first corner, then opposite corner — or type Width × Height (mm) and press Enter.'
  },
  {
    id: 'rect_center',
    name: 'Center Rectangle',
    group: 'create',
    subGroup: 'Rectangles',
    primary: false,
    tooltip: 'Rectangle centered on first click',
    hint: 'Click center point, then drag/click a corner or enter Width × Height.'
  },
  {
    id: 'rect_3pt',
    name: '3-Point Rectangle',
    group: 'create',
    subGroup: 'Rectangles',
    primary: false,
    tooltip: 'Rotated rectangle defined by 3 points',
    hint: 'Click corner 1, corner 2 (angle & length), then click width.'
  },
  {
    id: 'circle_center',
    name: 'Circle',
    group: 'create',
    subGroup: 'Circles & Ellipses',
    primary: true,
    shortcut: 'C',
    tooltip: 'Center-Radius Circle (C)',
    hint: 'Click center point, move to preview radius, click or type Radius (mm).'
  },
  {
    id: 'circle_2pt',
    name: '2-Point Circle',
    group: 'create',
    subGroup: 'Circles & Ellipses',
    primary: false,
    tooltip: 'Circle defined by diameter endpoints',
    hint: 'Click opposite endpoints of the circle diameter.'
  },
  {
    id: 'circle_3pt',
    name: '3-Point Circle',
    group: 'create',
    subGroup: 'Circles & Ellipses',
    primary: false,
    tooltip: 'Circle passing through 3 points',
    hint: 'Click 3 non-collinear points on the circumference.'
  },
  {
    id: 'ellipse',
    name: 'Ellipse',
    group: 'create',
    subGroup: 'Circles & Ellipses',
    primary: false,
    tooltip: 'Ellipse defined by center, major axis, and minor radius',
    hint: 'Click center, click major axis endpoint, then click minor radius.'
  },
  {
    id: 'polygon_inscribed',
    name: 'Inscribed Polygon',
    group: 'create',
    subGroup: 'Polygons & Points',
    primary: false,
    tooltip: 'Regular polygon inscribed inside a circle (vertices on radius)',
    hint: 'Set side count, click center, then click a vertex or type Radius.'
  },
  {
    id: 'polygon_circumscribed',
    name: 'Circumscribed Polygon',
    group: 'create',
    subGroup: 'Polygons & Points',
    primary: false,
    tooltip: 'Regular polygon circumscribed around a circle (edges tangent to radius)',
    hint: 'Set side count, click center, then click an edge midpoint or type Radius.'
  },
  {
    id: 'point',
    name: 'Point',
    group: 'create',
    subGroup: 'Polygons & Points',
    primary: false,
    tooltip: 'Place a reference sketch point',
    hint: 'Click anywhere on the sketch plane to place a reference point.'
  },

  // === CREATE: CURVES & ADVANCED SHAPES ===
  {
    id: 'arc_3pt',
    name: 'Arc',
    group: 'create',
    subGroup: 'Arcs',
    primary: true,
    shortcut: 'A',
    tooltip: 'Three-Point Arc (A)',
    hint: 'Click start point, end point, then click a point along the arc bulge.'
  },
  {
    id: 'arc_center',
    name: 'Center-Point Arc',
    group: 'create',
    subGroup: 'Arcs',
    primary: false,
    tooltip: 'Arc defined by center, start point, and end angle',
    hint: 'Click center, click start point on radius, then click end angle.'
  },
  {
    id: 'arc_tangent',
    name: 'Tangent Arc',
    group: 'create',
    subGroup: 'Arcs',
    primary: false,
    tooltip: 'Arc tangent to an existing line endpoint',
    hint: 'Click an endpoint of an existing line, then click the arc destination.'
  },
  {
    id: 'spline_fit',
    name: 'Spline',
    group: 'create',
    subGroup: 'Curves',
    primary: true,
    tooltip: 'Fit-Point Spline passing smoothly through clicked points',
    hint: 'Click points along the curve. Click the start point to close, or press Enter/Esc to finish.'
  },
  {
    id: 'spline_control',
    name: 'Control-Point Spline',
    group: 'create',
    subGroup: 'Curves',
    primary: false,
    tooltip: 'Smooth cubic B-spline guided by control vertices',
    hint: 'Click control points. Press Enter or double-click to finish.'
  },
  {
    id: 'bezier',
    name: 'Bezier Curve',
    group: 'create',
    subGroup: 'Curves',
    primary: false,
    tooltip: 'Cubic Bezier curve with 2 endpoints and 2 control handles',
    hint: 'Click start (P0), end (P3), first handle (P1), then second handle (P2).'
  },
  {
    id: 'conic',
    name: 'Conic Curve',
    group: 'create',
    subGroup: 'Curves',
    primary: false,
    tooltip: 'Rational conic curve (ellipse/parabola/hyperbola arc)',
    hint: 'Click start, end, and apex point (adjust rho 0.1–0.9 in options).'
  },
  {
    id: 'slot_straight',
    name: 'Straight Slot',
    group: 'create',
    subGroup: 'Slots & Text',
    primary: false,
    tooltip: 'Center-to-center straight rounded slot',
    hint: 'Click first arc center, second arc center, then click slot width/radius.'
  },
  {
    id: 'slot_arc',
    name: 'Arc Slot',
    group: 'create',
    subGroup: 'Slots & Text',
    primary: false,
    tooltip: 'Curved arc slot',
    hint: 'Click center, start point on arc, end angle, then slot radius.'
  },
  {
    id: 'freehand',
    name: 'Freehand',
    group: 'create',
    subGroup: 'Slots & Text',
    primary: false,
    tooltip: 'Freehand drawing with automatic simplification and smoothing',
    hint: 'Press and drag to draw smoothly. Release near the start to auto-close!'
  },
  {
    id: 'text',
    name: 'Text',
    group: 'create',
    subGroup: 'Slots & Text',
    primary: false,
    tooltip: 'Place extrudable vector sketch text',
    hint: 'Enter text, font, and size, then click on the sketch plane to place it.'
  },

  // === MODIFY TOOLS ===
  {
    id: 'trim',
    name: 'Trim',
    group: 'modify',
    primary: true,
    shortcut: 'T',
    tooltip: 'Trim curve segments between intersections (T)',
    hint: 'Click any segment to trim it back to the nearest intersections.'
  },
  {
    id: 'offset',
    name: 'Offset',
    group: 'modify',
    primary: true,
    shortcut: 'O',
    tooltip: 'Offset selected curves by an exact distance (O)',
    hint: 'Select entities, enter offset distance (mm), and click Apply.'
  },
  {
    id: 'fillet',
    name: 'Fillet',
    group: 'modify',
    primary: true,
    tooltip: 'Round the corner between two lines with a tangent arc',
    hint: 'Set radius, then click two meeting lines (or pre-select 2 lines).'
  },
  {
    id: 'chamfer',
    name: 'Chamfer',
    group: 'modify',
    primary: false,
    tooltip: 'Bevel the corner between two lines',
    hint: 'Set chamfer distance, then click two meeting lines.'
  },
  {
    id: 'extend',
    name: 'Extend',
    group: 'modify',
    primary: false,
    tooltip: 'Extend a line or arc to the nearest boundary',
    hint: 'Click near the endpoint of a line or arc to extend it.'
  },
  {
    id: 'split',
    name: 'Split',
    group: 'modify',
    primary: false,
    tooltip: 'Split a line, arc, circle, or spline at a clicked point',
    hint: 'Click on a curve where you want to split it.'
  },
  {
    id: 'join',
    name: 'Join',
    group: 'modify',
    primary: false,
    tooltip: 'Join selected touching lines or curves',
    hint: 'Select 2+ touching curves, then activate Join.'
  },
  {
    id: 'mirror',
    name: 'Mirror',
    group: 'modify',
    primary: false,
    tooltip: 'Mirror selected entities across a line',
    hint: 'Select entities to mirror, then click the mirror axis line.'
  },
  {
    id: 'move',
    name: 'Move',
    group: 'modify',
    primary: false,
    tooltip: 'Move selected sketch entities by vector or exact ΔX, ΔY',
    hint: 'Select entities, click base point and destination point (or enter ΔX, ΔY).'
  },
  {
    id: 'rotate',
    name: 'Rotate',
    group: 'modify',
    primary: false,
    tooltip: 'Rotate selected sketch entities around a pivot',
    hint: 'Select entities, enter angle (°), and click pivot point (or Apply).'
  },
  {
    id: 'scale',
    name: 'Scale',
    group: 'modify',
    primary: false,
    tooltip: 'Scale selected sketch entities around a pivot',
    hint: 'Select entities, enter scale factor, and click pivot point (or Apply).'
  },
  {
    id: 'duplicate',
    name: 'Duplicate',
    group: 'modify',
    primary: false,
    tooltip: 'Duplicate selected sketch entities',
    hint: 'Duplicates currently selected sketch entities.'
  },
  {
    id: 'rect_pattern',
    name: 'Rect Pattern',
    group: 'modify',
    primary: false,
    tooltip: 'Create a rectangular grid pattern from selected entities',
    hint: 'Select entities, set columns, rows, and spacing, then Apply.'
  },
  {
    id: 'circ_pattern',
    name: 'Circular Pattern',
    group: 'modify',
    primary: false,
    tooltip: 'Create a circular radial pattern around a center point',
    hint: 'Select entities, set count & angle, click center (or Apply around origin).'
  },
  {
    id: 'project_edges',
    name: 'Project 3D Edges',
    group: 'modify',
    primary: false,
    tooltip: 'Project edges of existing 3D objects onto this sketch plane',
    hint: 'Projects visible 3D solid edges onto the active sketch plane.'
  },

  // === CONSTRAINTS ===
  { id: 'c_coincident', name: 'Coincident', group: 'constraint', primary: false, tooltip: 'Lock two endpoints/centers together', hint: 'Select 2 entities to make their nearest endpoints coincident.' },
  { id: 'c_horizontal', name: 'Horizontal', group: 'constraint', primary: false, tooltip: 'Constrain line(s) horizontal', hint: 'Click or select line(s) to constrain horizontal.' },
  { id: 'c_vertical', name: 'Vertical', group: 'constraint', primary: false, tooltip: 'Constrain line(s) vertical', hint: 'Click or select line(s) to constrain vertical.' },
  { id: 'c_parallel', name: 'Parallel', group: 'constraint', primary: false, tooltip: 'Constrain two lines parallel', hint: 'Select 2 lines to make them parallel.' },
  { id: 'c_perpendicular', name: 'Perpendicular', group: 'constraint', primary: false, tooltip: 'Constrain two lines perpendicular (90°)', hint: 'Select 2 lines to make them perpendicular.' },
  { id: 'c_equal', name: 'Equal', group: 'constraint', primary: false, tooltip: 'Constrain two lines equal length or two circles/arcs equal radius', hint: 'Select 2 lines or 2 circles/arcs.' },
  { id: 'c_tangent', name: 'Tangent', group: 'constraint', primary: false, tooltip: 'Constrain a line tangent to a circle/arc (or two circles tangent)', hint: 'Select a line and a circle/arc (or two circles).' },
  { id: 'c_concentric', name: 'Concentric', group: 'constraint', primary: false, tooltip: 'Share the same center between two circles/arcs/ellipses', hint: 'Select 2 circles, arcs, or ellipses.' },
  { id: 'c_symmetry', name: 'Symmetry', group: 'constraint', primary: false, tooltip: 'Make two entities symmetric about a 3rd axis line', hint: 'Select 2 entities + 1 axis line (3rd selected).' },
  { id: 'c_fixed', name: 'Fix / Unfix', group: 'constraint', primary: false, tooltip: 'Lock entity position in place', hint: 'Click or select entity to lock/unlock its position.' },

  // === DIMENSIONS ===
  { id: 'dim_distance', name: 'Distance / Length', group: 'dimension', primary: true, shortcut: 'D', tooltip: 'Add driving length or distance dimension (D)', hint: 'Select 1 line (length) or 2 entities (distance), enter exact mm value.' },
  { id: 'dim_radius', name: 'Radius', group: 'dimension', primary: false, tooltip: 'Add driving radius dimension to circle/arc', hint: 'Select a circle or arc and enter radius in mm.' },
  { id: 'dim_diameter', name: 'Diameter', group: 'dimension', primary: false, tooltip: 'Add driving diameter dimension to circle/arc', hint: 'Select a circle or arc and enter diameter in mm.' },
  { id: 'dim_angle', name: 'Angle', group: 'dimension', primary: false, tooltip: 'Add driving angle dimension between two lines', hint: 'Select 2 lines and enter angle in degrees.' }
];

export const TOOL_BY_ID = new Map(SKETCH_TOOLS.map(t => [t.id, t]));

/**
 * Pure geometry builders for interactive creation tools (shared between live preview and commit!).
 * Returns an array of entity objects (without adding them to sketch yet).
 */
export function buildToolGeometry(toolId, points, options = {}) {
  const construction = !!options.construction || toolId === 'construction_line';
  const idGen = options.allocateId ?? (() => 0);

  switch (toolId) {
    case 'point':
      if (points.length < 1) return [];
      return [createPointEntity(idGen(), points[0].x, points[0].y, { construction })];

    case 'line':
    case 'polyline':
    case 'construction_line': {
      if (points.length < 2) return [];
      const a = points[points.length - 2], b = points[points.length - 1];
      if (dist2D(a, b) < 1e-5) return [];
      return [createLineEntity(idGen(), a.x, a.y, b.x, b.y, { construction })];
    }

    case 'midpoint_line': {
      if (points.length < 2) return [];
      const m = points[0], e = points[1];
      const dx = e.x - m.x, dy = e.y - m.y;
      if (Math.hypot(dx, dy) < 1e-5) return [];
      return [createLineEntity(idGen(), m.x - dx, m.y - dy, m.x + dx, m.y + dy, { construction })];
    }

    case 'rect_2pt': {
      if (points.length < 2) return [];
      const p1 = points[0], p2 = points[1];
      if (Math.abs(p2.x - p1.x) < 1e-5 || Math.abs(p2.y - p1.y) < 1e-5) return [];
      const groupId = options.groupId ?? `rect_${Date.now()}`;
      return [
        createLineEntity(idGen(), p1.x, p1.y, p2.x, p1.y, { construction, groupId }),
        createLineEntity(idGen(), p2.x, p1.y, p2.x, p2.y, { construction, groupId }),
        createLineEntity(idGen(), p2.x, p2.y, p1.x, p2.y, { construction, groupId }),
        createLineEntity(idGen(), p1.x, p2.y, p1.x, p1.y, { construction, groupId })
      ];
    }

    case 'rect_center': {
      if (points.length < 2) return [];
      const c = points[0], corner = points[1];
      const hw = Math.abs(corner.x - c.x), hh = Math.abs(corner.y - c.y);
      if (hw < 1e-5 || hh < 1e-5) return [];
      return buildToolGeometry('rect_2pt', [{ x: c.x - hw, y: c.y - hh }, { x: c.x + hw, y: c.y + hh }], options);
    }

    case 'rect_3pt': {
      if (points.length === 2) {
        const a = points[0], b = points[1];
        if (dist2D(a, b) < 1e-5) return [];
        return [createLineEntity(idGen(), a.x, a.y, b.x, b.y, { construction })];
      }
      if (points.length < 3) return [];
      const [p1, p2, p3] = points;
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) return [];
      const nx = -dy / len, ny = dx / len;
      const h = (p3.x - p2.x) * nx + (p3.y - p2.y) * ny;
      if (Math.abs(h) < 1e-5) return [];
      const q3 = { x: p2.x + nx * h, y: p2.y + ny * h };
      const q4 = { x: p1.x + nx * h, y: p1.y + ny * h };
      const groupId = options.groupId ?? `rect3_${Date.now()}`;
      return [
        createLineEntity(idGen(), p1.x, p1.y, p2.x, p2.y, { construction, groupId }),
        createLineEntity(idGen(), p2.x, p2.y, q3.x, q3.y, { construction, groupId }),
        createLineEntity(idGen(), q3.x, q3.y, q4.x, q4.y, { construction, groupId }),
        createLineEntity(idGen(), q4.x, q4.y, p1.x, p1.y, { construction, groupId })
      ];
    }

    case 'circle_center': {
      if (points.length < 2) return [];
      const r = dist2D(points[0], points[1]);
      if (r < 1e-5) return [];
      return [createCircleEntity(idGen(), points[0].x, points[0].y, r, { construction })];
    }

    case 'circle_2pt': {
      if (points.length < 2) return [];
      const cx = (points[0].x + points[1].x) * 0.5;
      const cy = (points[0].y + points[1].y) * 0.5;
      const r = dist2D(points[0], points[1]) * 0.5;
      if (r < 1e-5) return [];
      return [createCircleEntity(idGen(), cx, cy, r, { construction })];
    }

    case 'circle_3pt': {
      if (points.length === 2) return buildToolGeometry('circle_2pt', points, options);
      if (points.length < 3) return [];
      const c = circleFromThreePoints(points[0], points[1], points[2]);
      if (!c) return [];
      return [createCircleEntity(idGen(), c.cx, c.cy, c.r, { construction })];
    }

    case 'ellipse': {
      if (points.length === 2) {
        const dx = points[1].x - points[0].x, dy = points[1].y - points[0].y;
        const rx = Math.hypot(dx, dy);
        if (rx < 1e-5) return [];
        return [createEllipseEntity(idGen(), points[0].x, points[0].y, rx, rx * 0.55, Math.atan2(dy, dx), { construction })];
      }
      if (points.length < 3) return [];
      const [c, major, minor] = points;
      const dx = major.x - c.x, dy = major.y - c.y;
      const rx = Math.hypot(dx, dy);
      if (rx < 1e-5) return [];
      const rot = Math.atan2(dy, dx);
      // Perpendicular distance from minor point to major axis
      const ux = -Math.sin(rot), uy = Math.cos(rot);
      const ry = Math.max(0.1, Math.abs((minor.x - c.x) * ux + (minor.y - c.y) * uy));
      return [createEllipseEntity(idGen(), c.x, c.y, rx, ry, rot, { construction })];
    }

    case 'polygon_inscribed':
    case 'polygon_circumscribed': {
      if (points.length < 2) return [];
      const sides = Math.max(3, Math.min(64, Math.round(options.sides ?? 6)));
      const c = points[0], edge = points[1];
      const baseR = dist2D(c, edge);
      if (baseR < 1e-5) return [];
      const baseAngle = Math.atan2(edge.y - c.y, edge.x - c.x);
      // For circumscribed polygon, baseR is apothem => circumradius = baseR / cos(pi / sides)
      const circumR = toolId === 'polygon_circumscribed' ? baseR / Math.cos(Math.PI / sides) : baseR;
      const angleOffset = toolId === 'polygon_circumscribed' ? baseAngle + Math.PI / sides : baseAngle;
      const verts = [];
      for (let i = 0; i < sides; i++) {
        const a = angleOffset + (i / sides) * Math.PI * 2;
        verts.push({ x: c.x + Math.cos(a) * circumR, y: c.y + Math.sin(a) * circumR });
      }
      const groupId = options.groupId ?? `poly_${Date.now()}`;
      const lines = [];
      for (let i = 0; i < sides; i++) {
        const a = verts[i], b = verts[(i + 1) % sides];
        lines.push(createLineEntity(idGen(), a.x, a.y, b.x, b.y, { construction, groupId }));
      }
      return lines;
    }

    case 'arc_3pt': {
      if (points.length === 2) {
        return [createLineEntity(idGen(), points[0].x, points[0].y, points[1].x, points[1].y, { construction: true })];
      }
      if (points.length < 3) return [];
      const arc = arcFromThreePoints(points[0], points[2], points[1]);
      if (!arc) return [];
      return [createArcEntity(idGen(), arc.cx, arc.cy, arc.r, arc.startAngle, arc.endAngle, arc.ccw, { construction })];
    }

    case 'arc_center': {
      if (points.length === 2) {
        return [createLineEntity(idGen(), points[0].x, points[0].y, points[1].x, points[1].y, { construction: true })];
      }
      if (points.length < 3) return [];
      const [c, start, end] = points;
      const r = dist2D(c, start);
      if (r < 1e-5) return [];
      const a1 = Math.atan2(start.y - c.y, start.x - c.x);
      const a2 = Math.atan2(end.y - c.y, end.x - c.x);
      return [createArcEntity(idGen(), c.x, c.y, r, a1, a2, true, { construction })];
    }

    case 'arc_tangent': {
      if (points.length < 2) return [];
      const tangent = options.tangentVector ?? { x: 1, y: 0 };
      const arc = tangentArcFromPointAndDirection(points[0], tangent, points[1]);
      if (!arc) {
        return [createLineEntity(idGen(), points[0].x, points[0].y, points[1].x, points[1].y, { construction })];
      }
      return [createArcEntity(idGen(), arc.cx, arc.cy, arc.r, arc.startAngle, arc.endAngle, arc.ccw, { construction })];
    }

    case 'bezier': {
      if (points.length === 2) {
        const [p0, p3] = points;
        const p1 = { x: p0.x + (p3.x - p0.x) * 0.33, y: p0.y + (p3.y - p0.y) * 0.33 };
        const p2 = { x: p0.x + (p3.x - p0.x) * 0.67, y: p0.y + (p3.y - p0.y) * 0.67 };
        return [createBezierEntity(idGen(), p0, p1, p2, p3, { construction })];
      }
      if (points.length === 3) {
        const [p0, p3, p1] = points;
        const p2 = { x: p3.x - (p1.x - p0.x), y: p3.y - (p1.y - p0.y) };
        return [createBezierEntity(idGen(), p0, p1, p2, p3, { construction })];
      }
      if (points.length < 4) return [];
      const [p0, p3, p1, p2] = points;
      return [createBezierEntity(idGen(), p0, p1, p2, p3, { construction })];
    }

    case 'spline_fit':
    case 'spline_control': {
      if (points.length < 2) return [];
      return [createSplineEntity(idGen(), points, {
        closed: !!options.closed,
        mode: toolId === 'spline_control' ? 'control' : 'fit',
        construction
      })];
    }

    case 'conic': {
      if (points.length === 2) {
        return [createLineEntity(idGen(), points[0].x, points[0].y, points[1].x, points[1].y, { construction: true })];
      }
      if (points.length < 3) return [];
      return [createConicEntity(idGen(), points[0], points[1], points[2], options.rho ?? 0.5, { construction })];
    }

    case 'slot_straight': {
      if (points.length === 2) {
        const r = Math.max(1, dist2D(points[0], points[1]) * 0.2);
        return [createStraightSlotEntity(idGen(), points[0], points[1], r, { construction })];
      }
      if (points.length < 3) return [];
      const [p1, p2, wPt] = points;
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1;
      const r = Math.max(0.25, Math.abs(((wPt.x - p1.x) * -dy + (wPt.y - p1.y) * dx) / len));
      return [createStraightSlotEntity(idGen(), p1, p2, r, { construction })];
    }

    case 'slot_arc': {
      if (points.length === 2) {
        return [createLineEntity(idGen(), points[0].x, points[0].y, points[1].x, points[1].y, { construction: true })];
      }
      if (points.length === 3) {
        const [c, s, e] = points;
        const arcR = Math.max(1, dist2D(c, s));
        const a1 = Math.atan2(s.y - c.y, s.x - c.x);
        const a2 = Math.atan2(e.y - c.y, e.x - c.x);
        return [createArcSlotEntity(idGen(), c.x, c.y, arcR, a1, a2, arcR * 0.2, true, { construction })];
      }
      if (points.length < 4) return [];
      const [c, s, e, wPt] = points;
      const arcR = Math.max(1, dist2D(c, s));
      const a1 = Math.atan2(s.y - c.y, s.x - c.x);
      const a2 = Math.atan2(e.y - c.y, e.x - c.x);
      const slotR = Math.max(0.25, Math.min(arcR * 0.85, Math.abs(dist2D(c, wPt) - arcR)));
      return [createArcSlotEntity(idGen(), c.x, c.y, arcR, a1, a2, slotR, true, { construction })];
    }

    case 'freehand': {
      if (points.length < 2) return [];
      const closeDist = options.closeTolerance ?? 2.5;
      const isClosed = points.length >= 6 && dist2D(points[0], points[points.length - 1]) <= closeDist;
      const simplified = simplifyPolylineRDP(points, options.simplifyEpsilon ?? 0.6);
      const smoothed = options.smooth !== false
        ? smoothPolylineChaikin(isClosed ? simplified.slice(0, -1) : simplified, 1, isClosed)
        : (isClosed ? simplified.slice(0, -1) : simplified);
      if (smoothed.length < 2) return [];
      return [createSplineEntity(idGen(), smoothed, { closed: isClosed, mode: 'fit', construction })];
    }

    case 'text': {
      if (points.length < 1) return [];
      return [createTextEntity(idGen(), options.text ?? 'FORMA', points[0].x, points[0].y, {
        size: options.textSize ?? 10,
        font: options.textFont ?? 'sans',
        align: options.textAlign ?? 'left',
        construction
      })];
    }

    default:
      return [];
  }
}
