import * as THREE from '../../vendor/three.bundle.min.js';
import { mulberry32, clamp } from './util.js';

/** Palette from the design spec (§4.1). */
export const C = {
  night: 0x0E0C0A,
  walnut: 0x241A12,
  baize: 0x17302A,
  line: 0x4A3D2B,
  paper: 0xEDE3CC,
  paperDim: 0xB5A98F,
  brass: 0xC9A24B,
  brassHi: 0xF0D48A,
  attacker: 0xC8553D,
  attackerText: 0xEC8A70,
  defender: 0x4C86B8,
  defenderText: 0x86B9E3,
  ash: 0x5A524A,
  sea: 0x163A47,
  pewter: 0x6D6A63,
  plate: 0x1B3832,
  tile: 0x3A2C1E,
  ember: 0xE86A2C
};

/** Shared height function: H(v, vmax) = v > 0 ? 0.25 + 5.75 * f(v/vmax) : 0. */
export function heightOf(v, vmax, linear = false) {
  if (!(v > 0)) return 0;
  const x = vmax > 0 ? clamp(v / vmax, 0, 1) : 0;
  const f = linear ? x : Math.sqrt(x);
  return 0.25 + 5.75 * f;
}

export const sideColor = side => (side === 0 ? C.attacker : C.defender);

export function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function canvasTexture(width, height, draw, srgb = true) {
  const canvas = makeCanvas(width, height);
  draw(canvas.getContext('2d'), width, height);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Lightweight ownership tracker for per-scene GPU resources. */
export function createOwner() {
  const owned = [];
  return {
    own(resource) { owned.push(resource); return resource; },
    dispose() {
      for (const resource of owned) {
        try { resource?.dispose?.(); } catch { /* already disposed */ }
      }
      owned.length = 0;
    }
  };
}

function makeBaizeTexture() {
  return canvasTexture(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#17302A';
    ctx.fillRect(0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const rand = mulberry32(1836);
    for (let i = 0; i < d.length; i += 4) {
      const n = (rand() - 0.5) * 13 + (rand() - 0.5) * 5;
      d[i] = clamp(d[i] + n, 0, 255);
      d[i + 1] = clamp(d[i + 1] + n, 0, 255);
      d[i + 2] = clamp(d[i + 2] + n * 0.8, 0, 255);
    }
    ctx.putImageData(img, 0, 0);
    // faint ruled ledger grid (no coastlines, no graticule)
    for (let k = 0; k <= 16; k++) {
      const p = Math.round(k * (w / 16)) + 0.5;
      const strong = k % 4 === 0;
      ctx.strokeStyle = strong ? 'rgba(237,227,204,0.075)' : 'rgba(237,227,204,0.035)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
    }
  });
}

function makeShadowTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.62)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.34)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }, false);
}

function rectLineGeometry() {
  const geo = new THREE.BufferGeometry();
  const p = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, -0.5, 0, -0.5];
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return geo;
}

/** Unit hull: x in [-0.5, 0.5] (bow at +x), z in [-0.25, 0.25], y in [0, 1]. */
function makeHullGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, -0.2);
  shape.lineTo(0.15, -0.25);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.15, 0.25);
  shape.lineTo(-0.5, 0.2);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, steps: 1, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Figure geometries: merged, vertex-coloured, forward = +Z, base at y = 0.
// ---------------------------------------------------------------------------

function addColor(geo, hex) {
  let g = geo;
  if (g.index) {
    const non = g.toNonIndexed();
    g.dispose();
    g = non;
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const position = g.getAttribute('position');
  const count = position.count;
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  const color = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(arr, 3));
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') g.deleteAttribute(name);
  }
  if (g.groups) g.clearGroups();
  return g;
}

function mergeParts(parts) {
  const merged = THREE.mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

function buildFigureGeometries(geos) {
  const BODY = 0xFFFFFF;
  const TRIM = 0xF4E2B8;
  const DARK = 0xD8C8A6;

  // infantry / irregular: peg with cap
  const infantry = mergeParts([
    addColor(new THREE.CylinderGeometry(0.07, 0.09, 0.30, 6).translate(0, 0.15, 0), BODY),
    addColor(new THREE.CylinderGeometry(0.10, 0.07, 0.10, 6).translate(0, 0.35, 0), TRIM)
  ]);

  // guard: taller peg with brass cap
  const guard = mergeParts([
    addColor(new THREE.CylinderGeometry(0.07, 0.09, 0.42, 6).translate(0, 0.21, 0), BODY),
    addColor(new THREE.CylinderGeometry(0.11, 0.075, 0.13, 6).translate(0, 0.485, 0), TRIM)
  ]);

  // engineer: peg with cube top
  const engineer = mergeParts([
    addColor(new THREE.CylinderGeometry(0.07, 0.09, 0.36, 6).translate(0, 0.18, 0), BODY),
    addColor(new THREE.BoxGeometry(0.17, 0.17, 0.17).translate(0, 0.445, 0), TRIM)
  ]);

  // horse: wedge
  const horseShape = new THREE.Shape();
  horseShape.moveTo(-0.16, 0);
  horseShape.lineTo(0.16, 0);
  horseShape.lineTo(0.16, 0.12);
  horseShape.lineTo(-0.16, 0.24);
  horseShape.closePath();
  const wedge = new THREE.ExtrudeGeometry(horseShape, { depth: 0.16, bevelEnabled: false, steps: 1, curveSegments: 1 });
  wedge.translate(0, 0, -0.08);
  wedge.rotateY(-Math.PI / 2);
  const horse = mergeParts([addColor(wedge, BODY)]);

  // guns: barrel cylinder on a two-disc carriage
  const barrel = new THREE.CylinderGeometry(0.035, 0.05, 0.36, 6);
  barrel.rotateX(Math.PI / 2);
  barrel.translate(0, 0.17, 0.10);
  const wheelL = new THREE.CylinderGeometry(0.09, 0.09, 0.045, 8);
  wheelL.rotateZ(Math.PI / 2);
  wheelL.translate(-0.12, 0.09, 0);
  const wheelR = new THREE.CylinderGeometry(0.09, 0.09, 0.045, 8);
  wheelR.rotateZ(Math.PI / 2);
  wheelR.translate(0.12, 0.09, 0);
  const carriage = new THREE.BoxGeometry(0.12, 0.06, 0.22).translate(0, 0.12, -0.03);
  const guns = mergeParts([
    addColor(barrel, DARK),
    addColor(wheelL, BODY),
    addColor(wheelR, BODY),
    addColor(carriage, BODY)
  ]);

  // ship: hull prism with mast and sail (forward +Z)
  const hull = geos.hull.clone();
  hull.scale(0.34, 0.07, 0.19);
  hull.rotateY(-Math.PI / 2);
  hull.computeVertexNormals();
  const mast = new THREE.CylinderGeometry(0.012, 0.014, 0.24, 5).translate(0, 0.19, 0.01);
  const sail = new THREE.BoxGeometry(0.16, 0.13, 0.015).translate(0, 0.22, 0.01);
  const ship = mergeParts([
    addColor(hull, BODY),
    addColor(mast, DARK),
    addColor(sail, TRIM)
  ]);

  return { infantry, guard, engineer, horse, guns, ship };
}

function buildPennantGeometry() {
  const pole = new THREE.CylinderGeometry(0.02, 0.025, 0.55, 5).translate(0, 0.275, 0);
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.52);
  shape.lineTo(0.42, 0.40);
  shape.lineTo(0, 0.27);
  shape.closePath();
  const flag = new THREE.ExtrudeGeometry(shape, { depth: 0.025, bevelEnabled: false, steps: 1, curveSegments: 1 });
  flag.translate(0, 0, -0.0125);
  return mergeParts([addColor(pole, 0xFFFFFF), addColor(flag, 0xFFFFFF)]);
}

export function createResources() {
  const geos = {};
  const mats = {};
  const tex = {};

  geos.box = new THREE.BoxGeometry(1, 1, 1);
  geos.plane = new THREE.PlaneGeometry(1, 1);
  geos.planeFlat = new THREE.PlaneGeometry(1, 1);
  geos.planeFlat.rotateX(-Math.PI / 2);
  geos.cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
  geos.cyl6 = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
  geos.cyl16 = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
  geos.ring = new THREE.RingGeometry(0.88, 1.0, 48);
  geos.ring.rotateX(-Math.PI / 2);
  geos.rectLine = rectLineGeometry();
  geos.hull = makeHullGeometry();
  geos.pennant = buildPennantGeometry();
  Object.assign(geos, buildFigureGeometries(geos));

  tex.baize = makeBaizeTexture();
  tex.shadow = makeShadowTexture();

  mats.baize = new THREE.MeshStandardMaterial({ map: tex.baize, roughness: 0.95, metalness: 0 });
  mats.rim = new THREE.MeshStandardMaterial({ color: C.walnut, roughness: 0.55, metalness: 0.05 });
  // Metal pieces take their colour from instanceColor; emissive keeps brass from going black.
  mats.metal = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.85, emissive: 0x2A1E08 });
  mats.brassSolid = new THREE.MeshStandardMaterial({ color: C.brass, roughness: 0.35, metalness: 0.85, emissive: 0x2A1E08 });
  mats.lacquer = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.1 });
  mats.ivory = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0 });
  mats.ash = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  mats.figures = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.05 });
  mats.lineBrass = new THREE.LineBasicMaterial({ color: C.brass, transparent: true, opacity: 0.9 });
  mats.lineChalk = new THREE.LineBasicMaterial({ color: C.paper, transparent: true, opacity: 0.55 });
  mats.lineDim = new THREE.LineBasicMaterial({ color: 0x75603A, transparent: true, opacity: 0.7 });
  mats.ring = new THREE.MeshBasicMaterial({ color: C.brassHi, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false });
  mats.shadow = new THREE.MeshBasicMaterial({ map: tex.shadow, transparent: true, depthWrite: false, color: 0x000000, opacity: 0.85 });
  mats.chalk = new THREE.MeshBasicMaterial({ color: C.paper, transparent: true, opacity: 0.5, depthWrite: false });
  mats.ember = new THREE.MeshBasicMaterial({ color: C.ember });
  mats.rimGlow = new THREE.MeshBasicMaterial({ color: C.brassHi, transparent: true, opacity: 0.5 });

  return {
    geos, mats, tex,
    dispose() {
      for (const geo of Object.values(geos)) geo.dispose();
      for (const mat of Object.values(mats)) mat.dispose();
      for (const t of Object.values(tex)) t.dispose();
    }
  };
}

/** Shared baize table + walnut rim. Positions via setTableBase(group, minX, maxX, minZ, maxZ, margin). */
export function createTableBase(resources) {
  const group = new THREE.Group();
  const top = new THREE.Mesh(resources.geos.planeFlat, resources.mats.baize);
  group.add(top);
  const rims = [0, 1, 2, 3].map(() => {
    const mesh = new THREE.Mesh(resources.geos.box, resources.mats.rim);
    group.add(mesh);
    return mesh;
  });
  return {
    group,
    set(minX, maxX, minZ, maxZ, margin = 2.5) {
      const x0 = minX - margin, x1 = maxX + margin, z0 = minZ - margin, z1 = maxZ + margin;
      const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      top.position.set(cx, 0, cz);
      top.scale.set(w, 1, d);
      const t = 0.55, h = 0.34, y = -0.02;
      rims[0].position.set(x0 - t / 2, y, cz); rims[0].scale.set(t, h, d + 2 * t);
      rims[1].position.set(x1 + t / 2, y, cz); rims[1].scale.set(t, h, d + 2 * t);
      rims[2].position.set(cx, y, z0 - t / 2); rims[2].scale.set(w, h, t);
      rims[3].position.set(cx, y, z1 + t / 2); rims[3].scale.set(w, h, t);
    }
  };
}
