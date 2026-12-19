/**
 * Lightweight 2:1 isometric projection, rounded-hull solid builder,
 * and two-clock motion utilities following the @lucasmarkes/hairline rules.
 */

export type Pt2 = [number, number];
export type Pt3 = [number, number, number];

export interface Sample {
  u: number;
  v: number;
  nu: number;
  nv: number;
}

export interface Camera {
  az: number;
  k: number;
  S: number;
  ca: number;
  sa: number;
  ox: number;
  oy: number;
}

export const clamp = (v: number, a: number, b: number): number =>
  v < a ? a : v > b ? b : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const rad = (deg: number): number => (deg * Math.PI) / 180;
export const r2 = (n: number): number => Math.round(n * 100) / 100;

export function Cam(azDeg = 45, k = 0.5, S = 1.8): Camera {
  const a = rad(azDeg);
  return { az: azDeg, k, S, ca: Math.cos(a), sa: Math.sin(a), ox: 200, oy: 166 };
}

export function projRaw(C: Camera, x: number, y: number, z: number): Pt2 {
  const rx = x * C.ca - y * C.sa;
  const ry = x * C.sa + y * C.ca;
  return [rx * C.S, (ry * C.k - z) * C.S];
}

export function fit(C: Camera, pts: Pt3[], cx = 200, cy = 166): Camera {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [x, y, z] of pts) {
    const [sx, sy] = projRaw(C, x, y, z);
    if (sx < x0) x0 = sx;
    if (sx > x1) x1 = sx;
    if (sy < y0) y0 = sy;
    if (sy > y1) y1 = sy;
  }
  C.ox = cx - (x0 + x1) / 2;
  C.oy = cy - (y0 + y1) / 2;
  return C;
}

export function proj(C: Camera): (x: number, y: number, z: number) => Pt2 {
  return (x: number, y: number, z: number): Pt2 => {
    const [px, py] = projRaw(C, x, y, z);
    return [px + C.ox, py + C.oy];
  };
}

export function facing(C: Camera): (s: Sample) => boolean {
  return (s: Sample): boolean => s.nu * C.sa + s.nv * C.ca >= -0.001;
}

export function rrect(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  r: number,
  steps = 4
): Sample[] {
  const maxR = Math.min((u1 - u0) / 2, (v1 - v0) / 2);
  const cr = clamp(r, 0, Math.max(0, maxR));
  const corners: Array<[number, number, number]> = [
    [u1 - cr, v1 - cr, 0],
    [u0 + cr, v1 - cr, Math.PI / 2],
    [u0 + cr, v0 + cr, Math.PI],
    [u1 - cr, v0 + cr, Math.PI * 1.5],
  ];
  const out: Sample[] = [];
  for (const [cu, cv, a0] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (Math.PI / 2) * (i / steps);
      const nu = Math.cos(a);
      const nv = Math.sin(a);
      out.push({ u: cu + nu * cr, v: cv + nv * cr, nu, nv });
    }
  }
  return out;
}

export function circ(R: number, n = 36): Sample[] {
  const out: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const nu = Math.cos(a);
    const nv = Math.sin(a);
    out.push({ u: nu * R, v: nv * R, nu, nv });
  }
  return out;
}

export function rings(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  b: number,
  steps = 5
): [Sample[], Sample[]] {
  const outer = rrect(x0, y0, x1, y1, r, steps);
  const inner = rrect(x0 + b, y0 + b, x1 - b, y1 - b, Math.max(0.4, r - b), steps);
  return [outer, inner];
}

export function ringAt(
  P: (x: number, y: number, z: number) => Pt2,
  ring: Sample[],
  z: number
): Pt2[] {
  return ring.map((s) => P(s.u, s.v, z));
}

export function run(ring: Sample[], keep: (s: Sample) => boolean): Sample[] {
  const n = ring.length;
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (keep(ring[i]) && !keep(ring[(i - 1 + n) % n])) {
      start = i;
      break;
    }
  }
  if (start === -1) return ring.filter(keep);
  const out: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const s = ring[(start + i) % n];
    if (!keep(s)) break;
    out.push(s);
  }
  return out;
}

export function hull(points: Pt2[]): Pt2[] {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length <= 2) return pts;
  const cross = (o: Pt2, a: Pt2, b: Pt2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Pt2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function poly(pts: Pt2[]): string {
  if (!pts.length) return '';
  return (
    'M' +
    pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L') +
    'Z'
  );
}

export function openPath(pts: Pt2[]): string {
  if (!pts.length) return '';
  return 'M' + pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L');
}

export function seg(a: Pt2, b: Pt2): string {
  return `M${r2(a[0])} ${r2(a[1])}L${r2(b[0])} ${r2(b[1])}`;
}

export function prism(
  P: (x: number, y: number, z: number) => Pt2,
  front: (s: Sample) => boolean,
  outer: Sample[],
  inner: Sample[],
  z0: number,
  z1: number
): { sil: string; crease: string } {
  const bot = ringAt(P, outer, z0);
  const top = ringAt(P, outer, z1);
  const sil = poly(hull(bot.concat(top)));
  const cr = openPath(ringAt(P, run(inner, front), z1));
  return { sil, crease: cr };
}

/**
 * Projects a rounded rectangular slab placed in arbitrary 3D orientation
 * (origin + u axis + v axis + thickness normal) and builds a Hairline hull + crease.
 */
export function orientedSlab(
  P: (x: number, y: number, z: number) => Pt2,
  origin: Pt3,
  uAxis: Pt3,
  vAxis: Pt3,
  nAxis: Pt3,
  w: number,
  h: number,
  r: number,
  thickness: number,
  inset: number,
  steps = 4
): { sil: string; face: string; mapPt: (u: number, v: number, n?: number) => Pt2 } {
  const mapPt = (u: number, v: number, n = thickness): Pt2 =>
    P(
      origin[0] + uAxis[0] * u + vAxis[0] * v + nAxis[0] * n,
      origin[1] + uAxis[1] * u + vAxis[1] * v + nAxis[1] * n,
      origin[2] + uAxis[2] * u + vAxis[2] * v + nAxis[2] * n
    );

  const outer = rrect(-w / 2, -h / 2, w / 2, h / 2, r, steps);
  const backPts = outer.map((s) => mapPt(s.u, s.v, 0));
  const frontPts = outer.map((s) => mapPt(s.u, s.v, thickness));
  const sil = poly(hull(backPts.concat(frontPts)));

  const inner = rrect(
    -w / 2 + inset,
    -h / 2 + inset,
    w / 2 - inset,
    h / 2 - inset,
    Math.max(0.4, r - inset),
    steps
  );
  const face = poly(inner.map((s) => mapPt(s.u, s.v, thickness)));
  return { sil, face, mapPt };
}

/* ---------- Two-clock motion engine ---------- */

export interface SpringState {
  x: number;
  v: number;
  t: number;
  k: number;
  c: number;
  m: number;
  eps: number;
}

export function spring(
  x: number,
  opts?: Partial<Pick<SpringState, 'k' | 'c' | 'm' | 'eps'>>
): SpringState {
  return {
    x,
    v: 0,
    t: x,
    k: opts?.k ?? 100,
    c: opts?.c ?? 18,
    m: opts?.m ?? 1,
    eps: opts?.eps ?? 0.002,
  };
}

export function reducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function stepS(sp: SpringState, dt: number): boolean {
  if (reducedMotion()) {
    const moved = sp.x !== sp.t;
    sp.x = sp.t;
    sp.v = 0;
    return moved;
  }
  const f = -sp.k * (sp.x - sp.t) - sp.c * sp.v;
  sp.v += (f / sp.m) * dt;
  sp.x += sp.v * dt;
  if (Math.abs(sp.v) < sp.eps && Math.abs(sp.x - sp.t) < sp.eps) {
    sp.x = sp.t;
    sp.v = 0;
    return false;
  }
  return true;
}

export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const dx = sampleX(t) - x;
      const d = slopeX(t);
      if (Math.abs(dx) < 1e-5 || Math.abs(d) < 1e-6) break;
      t -= dx / d;
    }
    return sampleY(clamp(t, 0, 1));
  };
}

export const EASE_LIFT = bezier(0.32, 0.72, 0, 1);
