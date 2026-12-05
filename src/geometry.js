// Geometry helpers and walking-distance fields.
// All values are in metres. Plan coordinates: origin top-left, x to the right, y downward.

export const FT = 0.3048;
export const FT2 = FT * FT;
export const INCH = 0.0254;

export function rectToPoly([x, y, w, h]) {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function bbox(poly) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const [x, y] of poly) {
    if (x < minx) minx = x;
    if (y < miny) miny = y;
    if (x > maxx) maxx = x;
    if (y > maxy) maxy = y;
  }
  return [minx, miny, maxx, maxy];
}

export function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function pointSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return { d: Math.hypot(px - cx, py - cy), t, x: cx, y: cy };
}

function segmentsIntersect(a1, a2, b1, b2) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a1, a2, b1) !== o(a1, a2, b2) && o(b1, b2, a1) !== o(b1, b2, a2);
}

// Shortest distance between two segments (0 if they cross).
export function segSegDist([a1, a2], [b1, b2]) {
  if (segmentsIntersect(a1, a2, b1, b2)) return 0;
  return Math.min(
    pointSegDist(a1[0], a1[1], b1[0], b1[1], b2[0], b2[1]).d,
    pointSegDist(a2[0], a2[1], b1[0], b1[1], b2[0], b2[1]).d,
    pointSegDist(b1[0], b1[1], a1[0], a1[1], a2[0], a2[1]).d,
    pointSegDist(b2[0], b2[1], a1[0], a1[1], a2[0], a2[1]).d,
  );
}

export function maxVertexDistance(poly) {
  let m = 0;
  for (let i = 0; i < poly.length; i++)
    for (let j = i + 1; j < poly.length; j++) m = Math.max(m, dist(poly[i], poly[j]));
  return m;
}

function axisRect(poly) {
  if (poly.length !== 4) return null;
  const xs = new Set(poly.map((p) => p[0]));
  const ys = new Set(poly.map((p) => p[1]));
  if (xs.size !== 2 || ys.size !== 2) return null;
  return bbox(poly);
}

// Area of the overlap of two polygons. Exact for axis-aligned rectangles, sampled otherwise.
export function overlapArea(a, b) {
  const ra = axisRect(a), rb = axisRect(b);
  const [ax0, ay0, ax1, ay1] = ra || bbox(a);
  const [bx0, by0, bx1, by1] = rb || bbox(b);
  const x0 = Math.max(ax0, bx0), y0 = Math.max(ay0, by0);
  const x1 = Math.min(ax1, bx1), y1 = Math.min(ay1, by1);
  if (x1 <= x0 || y1 <= y0) return 0;
  if (ra && rb) return (x1 - x0) * (y1 - y0);
  const n = 200;
  const sx = (x1 - x0) / n, sy = (y1 - y0) / n;
  let hits = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const x = x0 + (i + 0.5) * sx, y = y0 + (j + 0.5) * sy;
      if (pointInPolygon(x, y, a) && pointInPolygon(x, y, b)) hits++;
    }
  return hits * sx * sy;
}

// Put an exit on the nearest wall of the room and turn it into a door segment of the given width.
export function snapExitToWall(roomPoly, x, y, width) {
  let best = null;
  for (let i = 0; i < roomPoly.length; i++) {
    const a = roomPoly[i], b = roomPoly[(i + 1) % roomPoly.length];
    const p = pointSegDist(x, y, a[0], a[1], b[0], b[1]);
    if (!best || p.d < best.p.d) best = { p, a, b, edge: i };
  }
  const { a, b, p } = best;
  const L = dist(a, b);
  const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  const s = p.t * L;
  const w = Math.min(width, L);
  let s0 = s - w / 2, s1 = s + w / 2;
  if (s0 < 0) { s1 -= s0; s0 = 0; }
  if (s1 > L) { s0 -= s1 - L; s1 = L; }
  s0 = Math.max(0, s0);
  const seg = [[a[0] + ux * s0, a[1] + uy * s0], [a[0] + ux * s1, a[1] + uy * s1]];
  // inward normal (room polygon may be clockwise or counter-clockwise)
  let nx = -uy, ny = ux;
  const cx = (seg[0][0] + seg[1][0]) / 2, cy = (seg[0][1] + seg[1][1]) / 2;
  if (!pointInPolygon(cx + nx * 0.05, cy + ny * 0.05, roomPoly)) { nx = -nx; ny = -ny; }
  return { seg, center: [cx, cy], offset: p.d, edge: best.edge, normal: [nx, ny] };
}

// ---------- grid + walking distance ----------

const MOVES = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
  [1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1],
];

export function buildGrid(roomPoly, obstaclePolys, h) {
  const [minx, miny, maxx, maxy] = bbox(roomPoly);
  const nx = Math.max(1, Math.ceil((maxx - minx) / h));
  const ny = Math.max(1, Math.ceil((maxy - miny) / h));
  const free = new Uint8Array(nx * ny);
  const obBoxes = obstaclePolys.map(bbox);
  for (let j = 0; j < ny; j++) {
    const cy = miny + (j + 0.5) * h;
    for (let i = 0; i < nx; i++) {
      const cx = minx + (i + 0.5) * h;
      if (!pointInPolygon(cx, cy, roomPoly)) continue;
      let blocked = false;
      for (let k = 0; k < obstaclePolys.length && !blocked; k++) {
        const [bx0, by0, bx1, by1] = obBoxes[k];
        if (cx < bx0 || cx > bx1 || cy < by0 || cy > by1) continue;
        if (pointInPolygon(cx, cy, obstaclePolys[k])) blocked = true;
      }
      if (!blocked) free[j * nx + i] = 1;
    }
  }
  return { minx, miny, h, nx, ny, free };
}

export function cellCenter(grid, idx) {
  const i = idx % grid.nx, j = Math.floor(idx / grid.nx);
  return [grid.minx + (i + 0.5) * grid.h, grid.miny + (j + 0.5) * grid.h];
}

function passable(grid, i, j, dx, dy) {
  const { nx, ny, free } = grid;
  const ok = (a, b) => a >= 0 && b >= 0 && a < nx && b < ny && free[b * nx + a] === 1;
  if (!ok(i + dx, j + dy)) return false;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  const sx = Math.sign(dx), sy = Math.sign(dy);
  if (ax === 1 && ay === 1) return ok(i + dx, j) && ok(i, j + dy);
  if (ax === 1 && ay === 2) return ok(i, j + sy) && ok(i + sx, j + sy);
  if (ax === 2 && ay === 1) return ok(i + sx, j) && ok(i + sx, j + sy);
  return true;
}

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let n = k.length;
    k.push(key); v.push(val);
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (k[p] <= k[n]) break;
      [k[p], k[n]] = [k[n], k[p]];
      [v[p], v[n]] = [v[n], v[p]];
      n = p;
    }
  }
  pop() {
    const k = this.k, v = this.v;
    const topK = k[0], topV = v[0];
    const lk = k.pop(), lv = v.pop();
    if (k.length) {
      k[0] = lk; v[0] = lv;
      let n = 0;
      for (;;) {
        const l = 2 * n + 1, r = l + 1;
        let m = n;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === n) break;
        [k[m], k[n]] = [k[n], k[m]];
        [v[m], v[n]] = [v[n], v[m]];
        n = m;
      }
    }
    return [topK, topV];
  }
}

// Walking distance from every free cell to one door segment, going around obstacles.
export function distanceField(grid, seg) {
  const { nx, ny, h, free, minx, miny } = grid;
  const D = new Float64Array(nx * ny).fill(Infinity);
  const heap = new MinHeap();
  const r = 1.5 * h;
  const [x0, y0, x1, y1] = [
    Math.min(seg[0][0], seg[1][0]) - r, Math.min(seg[0][1], seg[1][1]) - r,
    Math.max(seg[0][0], seg[1][0]) + r, Math.max(seg[0][1], seg[1][1]) + r,
  ];
  const i0 = Math.max(0, Math.floor((x0 - minx) / h)), i1 = Math.min(nx - 1, Math.floor((x1 - minx) / h));
  const j0 = Math.max(0, Math.floor((y0 - miny) / h)), j1 = Math.min(ny - 1, Math.floor((y1 - miny) / h));
  let sources = 0;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const idx = j * nx + i;
      if (!free[idx]) continue;
      const cx = minx + (i + 0.5) * h, cy = miny + (j + 0.5) * h;
      const p = pointSegDist(cx, cy, seg[0][0], seg[0][1], seg[1][0], seg[1][1]);
      if (p.d <= r && p.d < D[idx]) { D[idx] = p.d; heap.push(p.d, idx); sources++; }
    }
  while (heap.size) {
    const [d, idx] = heap.pop();
    if (d > D[idx]) continue;
    const i = idx % nx, j = (idx - i) / nx;
    for (const [dx, dy] of MOVES) {
      if (!passable(grid, i, j, dx, dy)) continue;
      const n = (j + dy) * nx + (i + dx);
      const nd = d + h * Math.hypot(dx, dy);
      if (nd < D[n]) { D[n] = nd; heap.push(nd, n); }
    }
  }
  return { D, sources };
}

// Follow the distance field downhill from a cell to the door: the walking route shown on the plan.
export function tracePath(grid, D, startIdx, seg) {
  const { nx } = grid;
  const pts = [cellCenter(grid, startIdx)];
  let cur = startIdx;
  for (let step = 0; step < grid.nx * grid.ny; step++) {
    const i = cur % nx, j = (cur - i) / nx;
    let best = cur, bestD = D[cur];
    for (const [dx, dy] of MOVES) {
      if (!passable(grid, i, j, dx, dy)) continue;
      const n = (j + dy) * nx + (i + dx);
      if (D[n] < bestD - 1e-9) { bestD = D[n]; best = n; }
    }
    if (best === cur) break;
    cur = best;
    pts.push(cellCenter(grid, cur));
  }
  const last = pts[pts.length - 1];
  const p = pointSegDist(last[0], last[1], seg[0][0], seg[0][1], seg[1][0], seg[1][1]);
  pts.push([p.x, p.y]);
  return straighten(grid, pts);
}

// True if a straight walk from a to b stays on free cells.
function clearLine(grid, a, b) {
  const { minx, miny, h, nx, ny, free } = grid;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(L / (h / 3)));
  for (let k = 0; k <= n; k++) {
    const x = a[0] + ((b[0] - a[0]) * k) / n, y = a[1] + ((b[1] - a[1]) * k) / n;
    const i = Math.floor((x - minx) / h), j = Math.floor((y - miny) / h);
    if (i < 0 || j < 0 || i >= nx || j >= ny) continue; // the door point sits on the wall line
    if (!free[j * nx + i]) return false;
  }
  return true;
}

// Replace the grid zig-zag with straight legs between corners (for drawing only).
function straighten(grid, pts) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !clearLine(grid, pts[i], pts[j])) j--;
    out.push(pts[j]);
    i = j;
  }
  return out;
}

export function angleBetween(from, a, b) {
  const v1 = [a[0] - from[0], a[1] - from[1]], v2 = [b[0] - from[0], b[1] - from[1]];
  const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2);
  if (n1 === 0 || n2 === 0) return 180;
  const c = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)));
  return (Math.acos(c) * 180) / Math.PI;
}
