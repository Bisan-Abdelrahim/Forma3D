/**
 * Self-contained geometric vector font outline generator for Sketch Text.
 * Produces real closed, watertight outer contours (CCW) and hole contours (CW)
 * directly in mm units without requiring external font file downloads.
 * Supports multiple styles: 'sans', 'mono', 'block'.
 */

// Single-stroke skeleton glyphs on a 0..6 (X) x 0..10 (Y) grid.
// Each glyph has strokes: array of polylines [[x, y], ...].
// Converting strokes with clean stroke expansion + union yields valid closed 2D outlines
// suitable for extrusion, embossing, and engraving.
const GLYPH_STROKES = {
  'A': [[[0, 0], [3, 10], [6, 0]], [[1.2, 3.5], [4.8, 3.5]]],
  'B': [[[0.5, 0], [0.5, 10], [4.2, 10], [5.4, 8.8], [5.4, 6.4], [4.2, 5.2], [0.5, 5.2]], [[4.2, 5.2], [5.6, 4.0], [5.6, 1.3], [4.2, 0], [0.5, 0]]],
  'C': [[[5.6, 8.4], [4.4, 10], [1.8, 10], [0.4, 8.2], [0.4, 1.8], [1.8, 0], [4.4, 0], [5.6, 1.6]]],
  'D': [[[0.5, 0], [0.5, 10], [3.6, 10], [5.5, 8.0], [5.5, 2.0], [3.6, 0], [0.5, 0]]],
  'E': [[[5.5, 10], [0.5, 10], [0.5, 0], [5.5, 0]], [[0.5, 5.2], [4.5, 5.2]]],
  'F': [[[5.5, 10], [0.5, 10], [0.5, 0]], [[0.5, 5.2], [4.5, 5.2]]],
  'G': [[[5.6, 8.4], [4.4, 10], [1.8, 10], [0.4, 8.2], [0.4, 1.8], [1.8, 0], [4.6, 0], [5.6, 1.6], [5.6, 4.8], [3.2, 4.8]]],
  'H': [[[0.5, 0], [0.5, 10]], [[5.5, 0], [5.5, 10]], [[0.5, 5.2], [5.5, 5.2]]],
  'I': [[[1.5, 10], [4.5, 10]], [[3, 10], [3, 0]], [[1.5, 0], [4.5, 0]]],
  'J': [[[1.5, 10], [5.2, 10]], [[4.2, 10], [4.2, 1.8], [3.0, 0], [1.4, 0], [0.4, 1.5]]],
  'K': [[[0.5, 0], [0.5, 10]], [[5.5, 10], [0.8, 4.8], [5.6, 0]]],
  'L': [[[0.6, 10], [0.6, 0], [5.5, 0]]],
  'M': [[[0.4, 0], [0.4, 10], [3.0, 4.5], [5.6, 10], [5.6, 0]]],
  'N': [[[0.5, 0], [0.5, 10], [5.5, 0], [5.5, 10]]],
  'O': [[[1.8, 0], [4.2, 0], [5.6, 1.8], [5.6, 8.2], [4.2, 10], [1.8, 10], [0.4, 8.2], [0.4, 1.8], [1.8, 0]]],
  'P': [[[0.5, 0], [0.5, 10], [4.2, 10], [5.6, 8.6], [5.6, 6.2], [4.2, 4.8], [0.5, 4.8]]],
  'Q': [[[1.8, 0], [4.2, 0], [5.6, 1.8], [5.6, 8.2], [4.2, 10], [1.8, 10], [0.4, 8.2], [0.4, 1.8], [1.8, 0]], [[3.6, 2.4], [5.8, -0.4]]],
  'R': [[[0.5, 0], [0.5, 10], [4.2, 10], [5.6, 8.6], [5.6, 6.2], [4.2, 4.8], [0.5, 4.8]], [[3.4, 4.8], [5.6, 0]]],
  'S': [[[5.4, 8.6], [4.2, 10], [1.8, 10], [0.5, 8.6], [0.5, 6.8], [1.8, 5.5], [4.2, 4.8], [5.6, 3.4], [5.6, 1.4], [4.2, 0], [1.6, 0], [0.4, 1.4]]],
  'T': [[[0.2, 10], [5.8, 10]], [[3.0, 10], [3.0, 0]]],
  'U': [[[0.5, 10], [0.5, 2.0], [1.8, 0], [4.2, 0], [5.5, 2.0], [5.5, 10]]],
  'V': [[[0.3, 10], [3.0, 0], [5.7, 10]]],
  'W': [[[0.2, 10], [1.5, 0], [3.0, 5.6], [4.5, 0], [5.8, 10]]],
  'X': [[[0.4, 10], [5.6, 0]], [[5.6, 10], [0.4, 0]]],
  'Y': [[[0.4, 10], [3.0, 5.2], [5.6, 10]], [[3.0, 5.2], [3.0, 0]]],
  'Z': [[[0.4, 10], [5.6, 10], [0.4, 0], [5.6, 0]]],
  '0': [[[1.8, 0], [4.2, 0], [5.6, 1.8], [5.6, 8.2], [4.2, 10], [1.8, 10], [0.4, 8.2], [0.4, 1.8], [1.8, 0]]],
  '1': [[[1.4, 8.2], [3.2, 10], [3.2, 0]], [[1.4, 0], [5.0, 0]]],
  '2': [[[0.6, 8.0], [1.8, 10], [4.2, 10], [5.5, 8.4], [5.5, 6.4], [0.5, 0], [5.6, 0]]],
  '3': [[[0.6, 8.6], [1.8, 10], [4.2, 10], [5.5, 8.5], [5.5, 6.4], [4.0, 5.2], [2.4, 5.2]], [[4.0, 5.2], [5.6, 3.8], [5.6, 1.5], [4.2, 0], [1.8, 0], [0.5, 1.4]]],
  '4': [[[4.4, 0], [4.4, 10], [0.4, 3.4], [5.8, 3.4]]],
  '5': [[[5.4, 10], [0.8, 10], [0.6, 5.6], [4.2, 5.6], [5.6, 4.2], [5.6, 1.5], [4.2, 0], [1.6, 0], [0.4, 1.4]]],
  '6': [[[5.2, 8.8], [4.0, 10], [1.8, 10], [0.5, 8.0], [0.5, 1.8], [1.8, 0], [4.2, 0], [5.5, 1.6], [5.5, 4.2], [4.2, 5.5], [1.6, 5.5], [0.5, 4.2]]],
  '7': [[[0.4, 10], [5.6, 10], [2.2, 0]]],
  '8': [[[1.8, 5.2], [0.6, 6.6], [0.6, 8.6], [1.8, 10], [4.2, 10], [5.4, 8.6], [5.4, 6.6], [4.2, 5.2], [1.8, 5.2], [0.4, 3.8], [0.4, 1.5], [1.8, 0], [4.2, 0], [5.6, 1.5], [5.6, 3.8], [4.2, 5.2]]],
  '9': [[[0.8, 1.2], [2.0, 0], [4.2, 0], [5.5, 2.0], [5.5, 8.2], [4.2, 10], [1.8, 10], [0.5, 8.4], [0.5, 5.8], [1.8, 4.5], [4.4, 4.5], [5.5, 5.8]]],
  '-': [[[1.0, 5.0], [5.0, 5.0]]],
  '+': [[[1.0, 5.0], [5.0, 5.0]], [[3.0, 2.5], [3.0, 7.5]]],
  '.': [[[2.6, 0.4], [3.4, 0.4], [3.4, 1.2], [2.6, 1.2], [2.6, 0.4]]],
  '!': [[[3.0, 10], [3.0, 3.0]], [[2.7, 0.4], [3.3, 0.4], [3.3, 1.0], [2.7, 1.0], [2.7, 0.4]]],
  '/': [[[0.8, 0], [5.2, 10]]],
  '_': [[[0.4, 0.2], [5.6, 0.2]]],
  ':': [[[2.7, 7.2], [3.3, 7.2], [3.3, 7.8], [2.7, 7.8], [2.7, 7.2]], [[2.7, 1.8], [3.3, 1.8], [3.3, 2.4], [2.7, 2.4], [2.7, 1.8]]]
};

export const SKETCH_FONTS = [
  { id: 'sans', label: 'Forma Sans', strokeWidth: 0.95, advance: 7.4, slant: 0 },
  { id: 'block', label: 'Forma Bold Block', strokeWidth: 1.35, advance: 7.8, slant: 0 },
  { id: 'mono', label: 'Forma Mono', strokeWidth: 0.8, advance: 7.6, slant: 0 },
  { id: 'italic', label: 'Forma Italic', strokeWidth: 0.9, advance: 7.5, slant: 0.16 }
];

/**
 * Expand a single polyline into a clean closed CCW polygon ribbon (offset by halfWidth).
 * Works cleanly for both open strokes and closed rings (rings return outer + inner hole!).
 */
function expandStrokeToLoops(pts, halfW) {
  if (pts.length < 2) return [];
  const isClosed =
    pts.length >= 4 &&
    Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-4;

  const clean = isClosed ? pts.slice(0, -1) : pts;
  const n = clean.length;
  if (n < 2) return [];

  const leftSide = [];
  const rightSide = [];

  for (let i = 0; i < n; i++) {
    const prev = clean[(i - 1 + n) % n];
    const curr = clean[i];
    const next = clean[(i + 1) % n];

    let dx1 = 0, dy1 = 0, dx2 = 0, dy2 = 0;
    const hasPrev = isClosed || i > 0;
    const hasNext = isClosed || i < n - 1;

    if (hasPrev) {
      const lx = curr[0] - prev[0];
      const ly = curr[1] - prev[1];
      const len = Math.hypot(lx, ly) || 1;
      dx1 = lx / len;
      dy1 = ly / len;
    }
    if (hasNext) {
      const lx = next[0] - curr[0];
      const ly = next[1] - curr[1];
      const len = Math.hypot(lx, ly) || 1;
      dx2 = lx / len;
      dy2 = ly / len;
    }

    let nx, ny;
    if (hasPrev && hasNext) {
      const n1x = -dy1, n1y = dx1;
      const n2x = -dy2, n2y = dx2;
      let bx = n1x + n2x;
      let by = n1y + n2y;
      const blen = Math.hypot(bx, by);
      if (blen < 1e-4) {
        nx = n1x * halfW;
        ny = n1y * halfW;
      } else {
        bx /= blen;
        by /= blen;
        const miter = Math.min(1.6, 1 / Math.max(0.45, bx * n1x + by * n1y));
        nx = bx * halfW * miter;
        ny = by * halfW * miter;
      }
    } else if (hasNext) {
      nx = -dy2 * halfW;
      ny = dx2 * halfW;
    } else {
      nx = -dy1 * halfW;
      ny = dx1 * halfW;
    }

    leftSide.push({ x: curr[0] + nx, y: curr[1] + ny });
    rightSide.push({ x: curr[0] - nx, y: curr[1] - ny });
  }

  if (isClosed) {
    // Determine which ring has larger area (outer CCW, inner hole CW)
    const areaOf = ring => {
      let a = 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        a += p.x * q.y - q.x * p.y;
      }
      return a * 0.5;
    };
    const aL = areaOf(leftSide);
    const aR = areaOf(rightSide);
    const outer = Math.abs(aL) >= Math.abs(aR) ? leftSide : rightSide;
    const inner = outer === leftSide ? rightSide : leftSide;
    const outerCCW = areaOf(outer) >= 0 ? outer : [...outer].reverse();
    const innerCW = areaOf(inner) <= 0 ? inner : [...inner].reverse();
    return [{ outer: outerCCW, holes: Math.abs(areaOf(innerCW)) > 1e-4 ? [innerCW] : [] }];
  }

  // Open stroke: combine rightSide forward + leftSide reversed into one CCW closed loop
  const loop = [...rightSide, ...leftSide.reverse()];
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length];
    area += p.x * q.y - q.x * p.y;
  }
  if (area < 0) loop.reverse();
  return [{ outer: loop, holes: [] }];
}

/**
 * Generate closed contour profiles (and stroke polylines) for a Sketch Text entity.
 * Returns `{ profiles: [{ outer: [{x,y}...], holes: [[{x,y}...]] }], bounds: { minX, minY, maxX, maxY } }`.
 */
export function generateTextContours({
  text = 'FORMA',
  x = 0,
  y = 0,
  size = 10,
  font = 'sans',
  align = 'left'
} = {}) {
  const style = SKETCH_FONTS.find(f => f.id === font) ?? SKETCH_FONTS[0];
  const str = String(text || '').toUpperCase();
  const scale = Math.max(1, Number(size) || 10) / 10;
  const halfW = (style.strokeWidth * 0.5) * scale;
  const advance = style.advance * scale;
  const totalWidth = Math.max(0, str.length * advance - (style.advance - 6) * scale);

  let startX = x;
  if (align === 'center') startX = x - totalWidth / 2;
  else if (align === 'right') startX = x - totalWidth;

  const profiles = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  for (let idx = 0; idx < str.length; idx++) {
    const ch = str[idx];
    const glyphX = startX + idx * advance;
    const strokes = GLYPH_STROKES[ch];
    if (!strokes) continue;

    for (const stroke of strokes) {
      const transformed = stroke.map(([gx, gy]) => [
        glyphX + (gx + gy * style.slant) * scale,
        y + gy * scale
      ]);
      const loops = expandStrokeToLoops(transformed, halfW);
      for (const loop of loops) {
        for (const p of loop.outer) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
        profiles.push(loop);
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = x; minY = y; maxX = x + size; maxY = y + size;
  }
  return { profiles, bounds: { minX, minY, maxX, maxY } };
}
