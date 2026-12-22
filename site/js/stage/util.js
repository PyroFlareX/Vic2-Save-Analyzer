export const DEG = Math.PI / 180;

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutCubic = t => 1 - Math.pow(1 - t, 3);

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const intFmt = new Intl.NumberFormat('en-US');
export const fmtInt = n => intFmt.format(Math.round(Number.isFinite(n) ? n : 0));

export function fmtCompact(n) {
  const v = Number.isFinite(n) ? n : 0;
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(Math.round(v));
}

export function titleCase(name) {
  return String(name || '').replaceAll('_', ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
}

/**
 * Distance at which an axis-aligned box fits in the view frustum for a camera
 * looking at the box centre from the given azimuth / elevation.
 * box = { min: {x,y,z}, max: {x,y,z} }.
 */
export function fitDistance(box, aspect, azim, elev, fovDeg = 35, margin = 0.84, cap = Infinity) {
  const cx = (box.min.x + box.max.x) / 2;
  const cy = (box.min.y + box.max.y) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  const ce = Math.cos(elev), se = Math.sin(elev);
  const sa = Math.sin(azim), ca = Math.cos(azim);
  const dir = { x: sa * ce, y: se, z: ca * ce };
  const right = { x: ca, y: 0, z: -sa };
  const up = { x: -sa * se, y: ce, z: -ca * se };
  const tanH = Math.tan(fovDeg * Math.PI / 360);
  const tanW = tanH * Math.max(0.2, aspect);
  const xs = [box.min.x, box.max.x], ys = [box.min.y, box.max.y], zs = [box.min.z, box.max.z];
  let d = 0;
  for (const x of xs) for (const y of ys) for (const z of zs) {
    const px = x - cx, py = y - cy, pz = z - cz;
    const pf = px * dir.x + py * dir.y + pz * dir.z;
    const pr = px * right.x + py * right.y + pz * right.z;
    const pu = px * up.x + py * up.y + pz * up.z;
    d = Math.max(d, pf + Math.abs(pr) / (tanW * margin), pf + Math.abs(pu) / (tanH * margin));
  }
  return Math.min(cap, Math.max(6, d));
}

export function emptyBox() {
  return { min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity } };
}

export function growBox(box, x, y, z) {
  if (x < box.min.x) box.min.x = x;
  if (y < box.min.y) box.min.y = y;
  if (z < box.min.z) box.min.z = z;
  if (x > box.max.x) box.max.x = x;
  if (y > box.max.y) box.max.y = y;
  if (z > box.max.z) box.max.z = z;
}

export function padBox(box, pad) {
  return {
    min: { x: box.min.x - pad, y: box.min.y - pad, z: box.min.z - pad },
    max: { x: box.max.x + pad, y: box.max.y + pad, z: box.max.z + pad }
  };
}

export const isFiniteBox = box => Number.isFinite(box.min.x) && box.max.x >= box.min.x;
