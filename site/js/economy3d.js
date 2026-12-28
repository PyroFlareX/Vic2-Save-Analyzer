// Interactive 3D "observatory" scenes for the economy dashboard.
// One persistent WebGL canvas per mounted dashboard: the controller keeps the
// renderer/camera alive while panels re-render and rebuilds only the scene
// contents when the section or visible row set changes.

import * as THREE from '../vendor/three.bundle.min.js';
import { economyForStore, fmtMoney, fmtPrice, fmtQty, fmtPct, rankingCategory, rankingSummary, resolveRankingMetric } from './economyModel.js';
import { MAP_WIDTH, MAP_HEIGHT, loadWorldMapImage, mapCanvas, provinceOwners } from './worldMap.js';

const TAU = Math.PI * 2;
const REDUCED_MOTION = typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

const PALETTE = {
  night: 0x0c1411,
  walnut: 0x261b13,
  baize: 0x16352c,
  brass: 0xc9a24b,
  brassHi: 0xf0d48a,
  emerald: 0x3f8f78,
  copper: 0xc8553d,
  paper: 0xede3cc,
  dim: 0xb5a98f,
  rgo: 0x7c9a72,
  factory: 0x4c86b8,
  factoryDark: 0x3e6178,
  window: 0xf0b060,
  slate: 0x8d8a7a
};
const SERIES = [0xc9a24b, 0x4c86b8, 0xc8553d, 0x7fa88b, 0xd8b87a, 0x8b7bb8, 0x6fa8a0, 0xe0a06a, 0x9caf88, 0xb5836e, 0x7a9e9f, 0xd4b36a];

const TITLES = {
  overview: 'Economic Observatory',
  map: 'Imperial Atlas',
  rankings: 'Balance of Power',
  prices: 'Market Tides',
  production: 'Industrial Skyline',
  pops: 'Social Stratigraphy'
};
const HINTS = {
  overview: 'Click a sector or its pie to explore income sources and population classes.',
  map: 'Beacon height shows province count. Click a beacon to inspect its owner.',
  rankings: 'Tags ranked by the selected category. The emerald beacon marks the player.',
  prices: 'Each ribbon is a good; height is relative price, depth is the goods ledger.',
  production: 'Towers rise with income. The pie splits income into RGOs (brass), factories (blue) and artisans (green).',
  pops: 'Class pillars and pie slices show population. Click either to inspect a class; outer markers are provinces.'
};
const VIEWS = {
  overview: { pos: [9.2, 7.9, 12.6], target: [0, 1.5, 0.1] },
  map: { pos: [0, 12.4, 11.6], target: [0, 1.1, 0] },
  rankings: { pos: [9.4, 8.0, 12.8], target: [0, 1.65, -0.2] },
  prices: { pos: [9.0, 7.0, 11.8], target: [0, 1.35, 0] },
  production: { pos: [8.4, 6.6, 11.2], target: [0, 1.45, 0] },
  pops: { pos: [8.4, 7.4, 11.4], target: [0, 1.55, 0] }
};
const BASE_RADIUS = { overview: 9.2, map: 8.8, rankings: 8.8, prices: 8.2, production: 8.0, pops: 8.0 };
const MAX_ITEMS = { map: 12, rankings: 10, prices: 10, production: 12, pops: 12 };

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const safeNum = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,244,214,0.96)');
  g.addColorStop(0.28, 'rgba(240,212,138,0.48)');
  g.addColorStop(1, 'rgba(240,212,138,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMat(color, {
  roughness = 0.55,
  metalness = 0.35,
  transparent = false,
  opacity = 1,
  emissive = 0x000000,
  emissiveIntensity = 0,
  side = null,
  depthWrite = true,
  basic = false
} = {}) {
  if (basic) {
    const params = { color, transparent, opacity, depthWrite };
    if (side != null) params.side = side;
    return new THREE.MeshBasicMaterial(params);
  }
  const params = { color, roughness, metalness, transparent, opacity, emissive, emissiveIntensity, depthWrite };
  if (side != null) params.side = side;
  return new THREE.MeshStandardMaterial(params);
}

// Small procedural helpers for the primitives the tree-shaken vendor bundle
// does not export (sphere, smooth curve, tube, glow billboard, motes).
function sphereGeometry(radius, widthSegments = 10, heightSegments = 6) {
  const positions = [];
  const indices = [];
  for (let y = 0; y <= heightSegments; y++) {
    const v = y / heightSegments;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    for (let x = 0; x <= widthSegments; x++) {
      const theta = (x / widthSegments) * TAU;
      positions.push(radius * Math.sin(theta) * sinPhi, radius * cosPhi, radius * Math.cos(theta) * sinPhi);
    }
  }
  for (let y = 0; y < heightSegments; y++) {
    for (let x = 0; x < widthSegments; x++) {
      const a = y * (widthSegments + 1) + x;
      const b = a + widthSegments + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function smoothPath(points, subdivisions = 4) {
  if (points.length < 3) return points.slice();
  const out = [];
  const p = i => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = p(i - 1), p1 = p(i), p2 = p(i + 1), p3 = p(i + 2);
    for (let s = 0; s < subdivisions; s++) {
      const t = s / subdivisions;
      const t2 = t * t;
      const t3 = t2 * t;
      const axis = key => 0.5 * (
        2 * p1[key] +
        (-p0[key] + p2[key]) * t +
        (2 * p0[key] - 5 * p1[key] + 4 * p2[key] - p3[key]) * t2 +
        (-p0[key] + 3 * p1[key] - 3 * p2[key] + p3[key]) * t3
      );
      out.push(new THREE.Vector3(axis('x'), axis('y'), axis('z')));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

function pushTubeSegment(geos, a, b, radius, radialSegments = 6) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 1e-4) return;
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments, 1, false);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  geo.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
  geos.push(geo);
}

function displayRows(rows, selected, limit) {
  const list = rows.slice(0, limit);
  if (selected != null && !list.some(row => row.i === selected)) {
    const selectedRow = rows.find(row => row.i === selected);
    if (selectedRow) {
      if (list.length >= limit) list[list.length - 1] = selectedRow;
      else list.push(selectedRow);
    }
  }
  return list;
}

function priceValues(row) {
  const raw = Array.isArray(row.history) ? row.history.filter(v => Number.isFinite(v)) : [];
  if (!raw.length) {
    const price = safeNum(row.price);
    const previous = Number.isFinite(row.previous) ? row.previous : price;
    return previous === price ? [price, price] : [previous, price];
  }
  return raw.length === 1 ? [raw[0], raw[0]] : raw;
}

function productionItems(economy, limit) {
  const production = economy.production;
  if (!production) return [];
  const items = [];
  for (const good of production.rgo?.byGood ?? []) {
    items.push({ label: good.label, income: good.income, kind: 'rgo', levels: 1 });
  }
  for (const factory of production.factories?.byType ?? []) {
    items.push({ label: factory.label, income: factory.income, kind: 'factory', levels: factory.levels || 1 });
  }
  items.sort((a, b) => b.income - a.income);
  return items.slice(0, limit);
}

function incomeSlices(production) {
  return [
    { label: 'RGOs', value: production?.rgo?.totalIncome, color: PALETTE.brass },
    { label: 'Factories', value: production?.factories?.totalIncome, color: PALETTE.factory },
    { label: 'Artisans', value: production?.artisans?.productionIncome, color: PALETTE.emerald }
  ];
}

// Read the static index only once. A tag's most populous visible province is
// a better beacon anchor than the geographic mean of a scattered empire.
let provinceCenters;
function atlasCenters(image) {
  if (provinceCenters) return provinceCenters;
  const source = document.createElement('canvas');
  source.width = MAP_WIDTH;
  source.height = MAP_HEIGHT;
  const ctx = source.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, MAP_WIDTH, MAP_HEIGHT).data;
  const centers = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 2] < 250) continue;
    const id = pixels[i] + (pixels[i + 1] << 8);
    if (!id) continue;
    let point = centers.get(id);
    if (!point) centers.set(id, point = { x: 0, z: 0, count: 0 });
    point.x += (i / 4) % MAP_WIDTH + 0.5;
    point.z += Math.floor(i / 4 / MAP_WIDTH) + 0.5;
    point.count++;
  }
  for (const point of centers.values()) {
    point.x = point.x / point.count / MAP_WIDTH - 0.5;
    // Match worldMap's south-up source → north-up canvas transformation.
    point.z = 0.5 - point.z / point.count / MAP_HEIGHT;
  }
  provinceCenters = centers;
  return centers;
}

export function createEconomyObservatory({ onSelect, onHover, onNavigate } = {}) {
  const selectRow = id => { if (typeof onSelect === 'function') onSelect(id); };
  const hoverRow = id => { if (typeof onHover === 'function') onHover(id); };
  const navigate = section => { if (typeof onNavigate === 'function') onNavigate(section); };

  // ---------- DOM shell ----------
  const root = document.createElement('section');
  root.className = 'econ-observatory';
  root.dataset.section = 'overview';
  root.setAttribute('aria-label', '3D economic observatory');

  const head = document.createElement('div');
  head.className = 'econ-obs-head';
  const headCopy = document.createElement('div');
  headCopy.className = 'econ-obs-copy';
  const kicker = document.createElement('span');
  kicker.className = 'eyebrow';
  kicker.textContent = '3D Observatory';
  const titleEl = document.createElement('strong');
  titleEl.className = 'econ-obs-title';
  const hintEl = document.createElement('span');
  hintEl.className = 'econ-obs-hint';
  headCopy.append(kicker, titleEl, hintEl);
  const statsEl = document.createElement('div');
  statsEl.className = 'econ-obs-stats';
  head.append(headCopy, statsEl);

  const view = document.createElement('div');
  view.className = 'econ-obs-view';
  const canvas = document.createElement('canvas');
  canvas.className = 'econ-obs-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Interactive 3D economic observatory');
  const labelsLayer = document.createElement('div');
  labelsLayer.className = 'econ-obs-labels';
  labelsLayer.setAttribute('aria-hidden', 'true');
  const vignette = document.createElement('div');
  vignette.className = 'econ-obs-vignette';
  vignette.setAttribute('aria-hidden', 'true');
  const legendEl = document.createElement('div');
  legendEl.className = 'econ-obs-legend';
  const actions = document.createElement('div');
  actions.className = 'econ-obs-actions';
  const rotateBtn = document.createElement('button');
  rotateBtn.type = 'button';
  rotateBtn.className = 'econ-obs-btn';
  rotateBtn.textContent = 'Auto';
  rotateBtn.setAttribute('aria-label', 'Toggle automatic camera rotation');
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'econ-obs-btn';
  resetBtn.textContent = 'Reset';
  resetBtn.setAttribute('aria-label', 'Reset camera view');
  actions.append(rotateBtn, resetBtn);
  view.append(canvas, labelsLayer, vignette, legendEl, actions);
  root.append(head, view);

  // ---------- Three.js core ----------
  const initialDpr = window.devicePixelRatio || 1;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    // At HiDPI densities the pixel grid already smooths edges; skip MSAA there to cut GPU load.
    antialias: initialDpr < 1.5,
    alpha: false,
    powerPreference: 'high-performance'
  });
  renderer.setClearColor(PALETTE.night, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PALETTE.night);
  scene.fog = new THREE.Fog(PALETTE.night, 20, 44);

  const camera = new THREE.PerspectiveCamera(35, 2, 0.1, 160);
  camera.position.set(...VIEWS.overview.pos);
  camera.lookAt(...VIEWS.overview.target);

  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = !REDUCED_MOTION;
  controls.dampingFactor = 0.075;
  controls.autoRotate = !REDUCED_MOTION;
  controls.autoRotateSpeed = 0.42;
  controls.minDistance = 6.5;
  controls.maxDistance = 27;
  controls.minPolarAngle = 0.32;
  controls.maxPolarAngle = 1.38;
  controls.rotateSpeed = 0.72;
  controls.zoomSpeed = 0.85;
  rotateBtn.setAttribute('aria-pressed', String(controls.autoRotate));

  const hemi = new THREE.HemisphereLight(0xfff2d6, 0x14211c, 1.55);
  const sun = new THREE.DirectionalLight(0xffdfb0, 2.65);
  sun.position.set(-9, 16, 11);
  const rim = new THREE.DirectionalLight(0x6bb0c9, 1.45);
  rim.position.set(10, 7, -10);
  const lamp = new THREE.PointLight(0xffb86a, 95, 40, 2);
  lamp.position.set(3.5, 8, 4.5);
  scene.add(hemi, sun, rim, lamp);

  const glowTexture = makeGlowTexture();

  // ---------- State ----------
  let world = null;
  let worldRows = [];
  let labels = [];
  let pickables = [];
  let billboards = [];
  let sceneKey = '';
  let lastSection = '';
  let lastEconomy = null;
  let lastTag = '';
  let currentSelected = null;
  let currentHover = null;
  let needsRender = true;
  let visible = true;
  let disposed = false;
  let raf = 0;
  let lastWidth = 0;
  let lastHeight = 0;
  let hasSized = false;
  let pointerDown = null;
  let lastHoverAt = 0;
  let lastInputAt = 0;
  let lastLabelAt = 0;
  const maxPixelRatio = Math.min(initialDpr, 2);
  let pixelRatio = Math.min(maxPixelRatio, 1.75);
  let frameSamples = 0;
  let frameTimeSum = 0;
  let lastFrameAt = 0;
  const pointer = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  const tmpVec = new THREE.Vector3();
  const abort = new AbortController();

  // ---------- Scene helpers ----------
  function glowMaterial(color, opacity) {
    return new THREE.MeshBasicMaterial({
      map: glowTexture, color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide
    });
  }

  function addHaloTo(parent, color, x, y, z, size, opacity = 0.5) {
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(size, size), glowMaterial(color, opacity));
    halo.position.set(x, y, z);
    halo.renderOrder = 2;
    halo.userData.noPick = true;
    parent.add(halo);
    billboards.push(halo);
    return halo;
  }

  function addPickBox(parent, w, h, d, x, y, z, pick) {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
    const hit = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    hit.position.set(x, y, z);
    hit.userData.pick = pick;
    // Raycaster still intersects invisible meshes, so skipping the draw call is free.
    hit.visible = false;
    parent.add(hit);
    pickables.push(hit);
    return hit;
  }

  function addLabel(text, sub, position, { rowId = null, priority = 0, className = '' } = {}) {
    const el = document.createElement('span');
    el.className = 'econ-3d-label' + (className ? ' ' + className : '');
    const strong = document.createElement('b');
    strong.textContent = text;
    el.append(strong);
    if (sub) {
      const span = document.createElement('span');
      span.textContent = sub;
      el.append(span);
    }
    el.hidden = true;
    labelsLayer.append(el);
    const label = { el, position: position.clone(), rowId, priority, order: labels.length, halfW: 0, height: 34 };
    labels.push(label);
    if (rowId != null) {
      const row = worldRows.find(item => item.id === rowId);
      if (row) row.labels.push(el);
    }
    return label;
  }

  function measureLabels() {
    if (!labels.length) return;
    labelsLayer.style.visibility = 'hidden';
    for (const label of labels) label.el.hidden = false;
    const rects = labels.map(label => label.el.getBoundingClientRect());
    labels.forEach((label, index) => {
      const rect = rects[index];
      const text = label.el.textContent || '';
      label.halfW = (rect.width || Math.max(60, text.length * 6.5 + 18)) / 2;
      label.height = rect.height || 34;
      label.el.hidden = true;
    });
    labelsLayer.style.visibility = '';
  }

  function rowMat(row, color, opts = {}) {
    const mat = makeMat(color, opts);
    row.materials.push({
      material: mat,
      color,
      emissive: mat.emissive ? mat.emissive.getHex() : 0,
      baseEmissive: mat.emissiveIntensity || 0,
      baseOpacity: mat.transparent ? mat.opacity : null
    });
    return mat;
  }

  function rowGlowMat(row, color, opacity) {
    const mat = glowMaterial(color, opacity);
    row.materials.push({ material: mat, color, emissive: 0, baseEmissive: 0, baseOpacity: opacity });
    return mat;
  }

  function addRowHalo(row, color, y, size, opacity = 0.5) {
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(size, size), rowGlowMat(row, color, opacity));
    halo.position.set(0, y, 0);
    halo.renderOrder = 2;
    row.group.add(halo);
    billboards.push(halo);
    row.halo = halo;
    return halo;
  }

  function addMergedMesh(parent, item, color, opts, geos) {
    if (!geos || !geos.length) return null;
    const merged = geos.length === 1 ? geos[0] : THREE.mergeGeometries(geos, false);
    if (geos.length > 1) {
      for (const geo of geos) geo.dispose();
    }
    if (!merged) return null;
    const mesh = new THREE.Mesh(merged, item ? rowMat(item, color, opts) : makeMat(color, opts));
    parent.add(mesh);
    return mesh;
  }

  function addPie(slices, x, y, z, radius, section) {
    const positive = slices.filter(slice => slice.value > 0);
    const total = positive.reduce((sum, slice) => sum + slice.value, 0);
    if (!total) return;
    let start = Math.PI;
    for (const { value, color, item } of positive) {
      const angle = TAU * value / total;
      const geometry = new THREE.CylinderGeometry(radius, radius, 0.32, Math.ceil(angle * 14), 1, false, start, angle);
      const opts = { roughness: 0.42, metalness: 0.3, emissive: color, emissiveIntensity: 0.2 };
      const wedge = new THREE.Mesh(geometry, item ? rowMat(item, color, opts) : makeMat(color, opts));
      wedge.position.set(x, y, z);
      world.add(wedge);
      if (section || item) {
        wedge.userData.pick = section ? { type: 'navigate', section } : { type: 'row', id: item.id };
        pickables.push(wedge);
      }
      start += angle;
    }
  }

  function populationSlices(pops, types, interactive) {
    const slices = types.map((type, index) => ({
      value: type.population,
      color: SERIES[(type.i ?? index) % SERIES.length],
      item: interactive ? worldRows[index] : null
    }));
    // Keep class proportions relative to the whole population, even after filtering.
    const remainder = pops.total - slices.reduce((sum, slice) => sum + slice.value, 0);
    if (remainder > 0) slices.push({ value: remainder, color: PALETTE.slate });
    return slices;
  }

  function addDais(group, item, radius, sides = 8, height = 0.1) {
    const daisMat = item
      ? rowMat(item, 0x1d1711, { roughness: 0.7, metalness: 0.2 })
      : makeMat(0x1d1711, { roughness: 0.7, metalness: 0.2 });
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.08, height, sides), daisMat);
    dais.position.y = height / 2;
    group.add(dais);
    const rimMat = item
      ? rowMat(item, PALETTE.brass, { roughness: 0.28, metalness: 0.85, emissive: PALETTE.brass, emissiveIntensity: 0.25 })
      : makeMat(PALETTE.brass, { roughness: 0.28, metalness: 0.85, emissive: PALETTE.brass, emissiveIntensity: 0.25 });
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.05, Math.max(24, sides * 4), 1, true), rimMat);
    rim.position.y = height + 0.02;
    group.add(rim);
    return dais;
  }

  function addBase(parent, radius) {
    const wood = makeMat(PALETTE.walnut, { roughness: 0.62, metalness: 0.25 });
    const baize = makeMat(PALETTE.baize, { roughness: 0.88, metalness: 0.04 });
    const brass = makeMat(PALETTE.brass, { roughness: 0.28, metalness: 0.85, emissive: 0x33240b, emissiveIntensity: 0.35 });
    const brassHi = makeMat(PALETTE.brassHi, { roughness: 0.22, metalness: 0.8, emissive: PALETTE.brass, emissiveIntensity: 0.4 });

    const floor = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.025, 0.46, 64), wood);
    floor.position.y = -0.23;
    parent.add(floor);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.95, radius * 0.95, 0.10, 64), baize);
    top.position.y = 0.05;
    parent.add(top);

    const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.95, radius * 0.95, 0.09, 96, 1, true), brass);
    rim.position.y = 0.105;
    parent.add(rim);
    const innerRim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, 0.048, 80, 1, true), brassHi);
    innerRim.position.y = 0.108;
    parent.add(innerRim);

    for (const factor of [0.28, 0.52, 0.78]) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius * factor - 0.012, radius * factor + 0.012, 80),
        makeMat(PALETTE.brass, { basic: true, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.11;
      parent.add(ring);
    }

    const spokePts = [];
    for (let k = 0; k < 12; k++) {
      const angle = (k / 12) * TAU;
      const r0 = radius * 0.25;
      const r1 = radius * 0.92;
      spokePts.push(new THREE.Vector3(Math.cos(angle) * r0, 0.112, Math.sin(angle) * r0));
      spokePts.push(new THREE.Vector3(Math.cos(angle) * r1, 0.112, Math.sin(angle) * r1));
    }
    const spokes = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(spokePts),
      new THREE.LineBasicMaterial({ color: PALETTE.brass, transparent: true, opacity: 0.16 })
    );
    parent.add(spokes);

    // Subtle drifting motes give the table depth without visual noise.
    let seed = 0x9e3779b9;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const moteCount = 64;
    const motes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.055, 0.055, 0.055),
      new THREE.MeshBasicMaterial({ color: PALETTE.brassHi, transparent: true, opacity: 0.46, depthWrite: false }),
      moteCount
    );
    const dummy = new THREE.Object3D();
    for (let i = 0; i < moteCount; i++) {
      const a = rand() * TAU;
      const r = radius * (0.35 + rand() * 0.8);
      dummy.position.set(Math.cos(a) * r, 0.6 + rand() * 4.8, Math.sin(a) * r);
      dummy.rotation.set(rand() * TAU, rand() * TAU, rand() * TAU);
      dummy.scale.setScalar(0.6 + rand() * 0.8);
      dummy.updateMatrix();
      motes.setMatrixAt(i, dummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;
    parent.add(motes);
  }

  // ---------- Price market "tides" ----------
  function buildPrices(rows) {
    const n = rows.length;
    if (!n) return;
    const zSpan = n > 1 ? Math.min(7.6, n * 1.05) : 0;
    const zStep = n > 1 ? zSpan / (n - 1) : 1;
    const left = -5.9, right = 5.9;
    const baselinePoints = [];

    rows.forEach((row, index) => {
      const z = n > 1 ? -zSpan / 2 + index * (zSpan / (n - 1)) : 0;
      const values = priceValues(row);
      const color = SERIES[(row.i ?? index) % SERIES.length];
      const min = Math.min(...values);
      const max = Math.max(...values);
      const span = max - min;
      const yFor = value => span > 1e-9 ? 0.45 + 3.35 * ((value - min) / span) : 2.0;
      const xFor = i => values.length === 1 ? 0 : left + (i / (values.length - 1)) * (right - left);
      const points = values.map((value, i) => new THREE.Vector3(xFor(i), yFor(value), 0));

      const group = new THREE.Group();
      group.position.set(0, 0, z);
      world.add(group);
      const item = { id: row.i, group, materials: [], labels: [], marker: null, markerScale: 1, scaleOnSelect: false };
      worldRows.push(item);

      // Translucent ribbon from the ledger floor to the price curve.
      const positions = [];
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1], base = 0.13;
        positions.push(
          a.x, base, 0, a.x, a.y, 0, b.x, b.y, 0,
          a.x, base, 0, b.x, b.y, 0, b.x, base, 0
        );
      }
      if (positions.length) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const ribbon = new THREE.Mesh(geo, rowMat(item, color, {
          basic: true, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide
        }));
        ribbon.frustumCulled = false;
        group.add(ribbon);
      }

      baselinePoints.push(new THREE.Vector3(left, 0.14, z), new THREE.Vector3(right, 0.14, z));

      if (points.length >= 2) {
        const path = smoothPath(points, 4);
        const segGeos = [];
        for (let i = 0; i < path.length - 1; i++) pushTubeSegment(segGeos, path[i], path[i + 1], 0.044, 6);
        const merged = segGeos.length ? THREE.mergeGeometries(segGeos, false) : null;
        for (const geo of segGeos) geo.dispose();
        if (merged) {
          const tube = new THREE.Mesh(
            merged,
            rowMat(item, color, { metalness: 0.55, roughness: 0.3, emissive: color, emissiveIntensity: 0.55 })
          );
          group.add(tube);
        }

        const last = points[points.length - 1];
        const stemH = Math.max(0.06, last.y - 0.13);
        const stem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.012, 0.012, stemH, 5),
          rowMat(item, color, { basic: true, transparent: true, opacity: 0.34, depthWrite: false })
        );
        stem.position.set(last.x, 0.13 + stemH / 2, 0);
        group.add(stem);

        const marker = new THREE.Mesh(
          sphereGeometry(0.13, 12, 8),
          rowMat(item, color, { roughness: 0.2, metalness: 0.5, emissive: color, emissiveIntensity: 0.9 })
        );
        marker.position.copy(last);
        group.add(marker);
        item.marker = marker;

        const halo = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), rowGlowMat(item, row.change >= 0 ? PALETTE.brassHi : 0xe0a06a, 0.52));
        halo.position.copy(last);
        halo.renderOrder = 2;
        group.add(halo);
        billboards.push(halo);
        item.halo = halo;

        addLabel(row.name, fmtPrice(row.price), new THREE.Vector3(last.x, last.y + 0.34, z), {
          rowId: row.i, priority: 100 - index
        });
      }

      addPickBox(group, right - left + 0.6, 4.5, Math.max(0.55, zStep * 0.78), 0, 2.3, 0, { type: 'row', id: row.i });
    });

    if (baselinePoints.length) {
      world.add(new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(baselinePoints),
        makeMat(PALETTE.brass, { basic: true, transparent: true, opacity: 0.22, depthWrite: false })
      ));
    }
  }

  // ---------- Imperial Atlas ----------
  function buildMap(economy, rows, selectedTag) {
    const target = world;
    loadWorldMapImage().then(image => {
      if (disposed || world !== target) return;
      const width = 14.5;
      const depth = width * MAP_HEIGHT / MAP_WIDTH;
      const atlas = new THREE.Group();
      atlas.position.y = 0.86;
      atlas.rotation.x = 0.2;
      world.add(atlas);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.16, 0.12, depth + 0.16),
        makeMat(PALETTE.brass, { metalness: 0.7, roughness: 0.32 }));
      frame.position.y = -0.07;
      atlas.add(frame);

      // Owning even one province makes a tag active, so dead tags have no territory.
      const owners = economy.tagFilter === 'dead' ? new Map() : provinceOwners(economy);
      const texture = new THREE.CanvasTexture(mapCanvas(economy, { owners, selectedTag }));
      texture.colorSpace = THREE.SRGBColorSpace;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, depth),
        new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
      plane.rotation.x = -Math.PI / 2;
      atlas.add(plane);

      const centers = atlasCenters(image);
      const max = Math.max(1, ...rows.map(row => row.provinces));
      rows.forEach((row, index) => {
        let anchor = null;
        let population = -1;
        for (const province of economy.countries[row.tag].pops.provinces) {
          const point = centers.get(Number(province.id));
          if (point && province.population > population) {
            population = province.population;
            anchor = point;
          }
        }
        if (!anchor) return;
        const active = row.tag === selectedTag;
        const color = active ? PALETTE.brassHi : row.tag === economy.player ? PALETTE.emerald : PALETTE.paper;
        const height = 0.32 + 1.95 * Math.sqrt(row.provinces / max);
        const group = new THREE.Group();
        group.position.copy(atlas.localToWorld(new THREE.Vector3(anchor.x * width, 0, anchor.z * depth)));
        world.add(group);
        const item = { id: row.i, group, materials: [], labels: [], markerScale: 1 };
        worldRows.push(item);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.1, height, 8),
          rowMat(item, color, { metalness: 0.5, emissive: color, emissiveIntensity: 0.24 }));
        stem.position.y = height / 2;
        group.add(stem);
        const marker = new THREE.Mesh(sphereGeometry(0.115),
          rowMat(item, color, { emissive: color, emissiveIntensity: 0.8 }));
        marker.position.y = height;
        item.marker = marker;
        group.add(marker);
        addRowHalo(item, color, height, active ? 1.4 : 0.95, 0.65);
        const label = group.position.clone();
        label.y += height + 0.2;
        addLabel(row.tag, `${fmtQty(row.provinces)} provinces`, label, { rowId: row.i, priority: active ? 180 : 100 - index });
        addPickBox(group, 0.42, height + 0.24, 0.42, 0, height / 2, 0, { type: 'row', id: row.i });
      });
      measureLabels();
      applyEmphasis(currentSelected, currentHover);
    }, () => {
      if (disposed || world !== target) return;
      hintEl.textContent = 'Map image unavailable. Inspect province ownership in the ledger.';
    });
  }

  // ---------- Production "skyline" ----------
  function buildProduction(economy, rows, radius) {
    const mix = incomeSlices(economy.production);
    const total = mix.reduce((sum, slice) => sum + Math.max(0, safeNum(slice.value)), 0);
    if (total) {
      const largest = mix.reduce((a, b) => a.value >= b.value ? a : b);
      addPie(mix, 0, 0.3, 4.25, 1.62);
      addLabel('Income mix', `${largest.label} ${fmtPct(largest.value / total)}`, new THREE.Vector3(0, 0.65, 4.25), {
        priority: 120, className: 'is-core'
      });
    }
    const n = rows.length;
    if (!n) return;
    const maxIncome = Math.max(1, ...rows.map(row => Math.max(0, safeNum(row.income))));
    const lanes = n > 5 ? 2 : 1;
    const per = Math.ceil(n / lanes);
    const spacing = Math.min(2.25, (radius * 1.15) / Math.max(1, per - 1));

    rows.forEach((row, index) => {
      const lane = index % lanes;
      const col = Math.floor(index / lanes);
      const x = (col - (per - 1) / 2) * spacing;
      const z = lanes === 1 ? 0 : (lane === 0 ? -1.55 : 1.55);
      const income = Math.max(0, safeNum(row.income));
      const h = 0.75 + 4.2 * Math.sqrt(Math.min(1, income / maxIncome));
      const isRgo = row.kind === 'rgo';
      const haloColor = isRgo ? 0xd7c276 : 0x86b9e3;

      const group = new THREE.Group();
      group.position.set(x, 0.08, z);
      world.add(group);
      const item = { id: row.i, group, materials: [], labels: [], marker: null, markerScale: 1, scaleOnSelect: true };
      worldRows.push(item);

      addDais(group, item, 0.95, 6, 0.1);

      if (isRgo) {
        const bodyH = Math.max(0.25, h - 0.55);
        const body = new THREE.Mesh(
          new THREE.CylinderGeometry(0.42, 0.5, bodyH, 12),
          rowMat(item, PALETTE.rgo, { roughness: 0.55, metalness: 0.35, emissive: 0x2f3b22, emissiveIntensity: 0.18 })
        );
        body.position.y = 0.15 + bodyH / 2;
        group.add(body);
        const bandGeos = [0.32, 0.68].map(factor => {
          const band = new THREE.CylinderGeometry(0.48, 0.48, 0.052, 24, 1, true);
          band.translate(0, 0.15 + bodyH * factor, 0);
          return band;
        });
        addMergedMesh(group, item, PALETTE.brassHi, { metalness: 0.85, roughness: 0.25, emissive: PALETTE.brass, emissiveIntensity: 0.45 }, bandGeos);
        const roof = new THREE.Mesh(
          new THREE.CylinderGeometry(0, 0.56, 0.42, 12),
          rowMat(item, PALETTE.brass, { metalness: 0.55, roughness: 0.4, emissive: 0x4a3411, emissiveIntensity: 0.25 })
        );
        roof.position.y = 0.15 + bodyH + 0.21;
        group.add(roof);
        const orbY = 0.15 + bodyH + 0.42 + 0.16;
        const orb = new THREE.Mesh(
          sphereGeometry(0.14, 12, 8),
          rowMat(item, PALETTE.brassHi, { metalness: 0.7, roughness: 0.2, emissive: PALETTE.brassHi, emissiveIntensity: 1.1 })
        );
        orb.position.y = orbY;
        group.add(orb);
        item.marker = orb;
        addRowHalo(item, haloColor, orbY, 1.35, 0.55);
        addLabel(row.name, `${fmtMoney(row.income)} · ${fmtQty(row.workers)} workers`, new THREE.Vector3(x, 0.08 + orbY + 0.34, z), {
          rowId: row.i, priority: 100 - index
        });
      } else {
        const tiers = Math.max(2, Math.min(4, Math.round(safeNum(row.levels, 2))));
        const towerH = Math.max(0.45, h - 0.45);
        const tierH = towerH / tiers;
        const lowerTierGeos = [];
        let topTierGeo = null;
        for (let t = 0; t < tiers; t++) {
          const width = 0.82 - t * 0.14;
          const geo = new THREE.BoxGeometry(width, tierH * 0.86, width);
          geo.translate(0, 0.15 + t * tierH * 0.9 + tierH * 0.43, 0);
          if (t === tiers - 1) topTierGeo = geo;
          else lowerTierGeos.push(geo);
        }
        addMergedMesh(group, item, PALETTE.factoryDark, { roughness: 0.45, metalness: 0.55, emissive: 0x102430, emissiveIntensity: 0.25 }, lowerTierGeos);
        if (topTierGeo) {
          addMergedMesh(group, item, 0x5b7f9e, { roughness: 0.45, metalness: 0.55, emissive: 0x102430, emissiveIntensity: 0.25 }, [topTierGeo]);
        }
        const trim = new THREE.Mesh(
          new THREE.BoxGeometry(0.86, 0.055, 0.86),
          rowMat(item, PALETTE.brass, { metalness: 0.8, roughness: 0.3, emissive: PALETTE.brass, emissiveIntensity: 0.3 })
        );
        trim.position.y = 0.15 + tierH * 0.16;
        group.add(trim);
        const topY = 0.15 + tiers * tierH * 0.9;
        const chimneyH = Math.max(0.45, h * 0.28);
        const chimney = new THREE.Mesh(
          new THREE.CylinderGeometry(0.085, 0.11, chimneyH, 8),
          rowMat(item, 0xb08a55, { roughness: 0.5, metalness: 0.45, emissive: 0x3a250c, emissiveIntensity: 0.25 })
        );
        chimney.position.set(0.28, topY + chimneyH / 2 - 0.04, 0.22);
        group.add(chimney);
        const windowGeos = [];
        for (let wi = 0; wi < 3; wi++) {
          const win = new THREE.BoxGeometry(0.12, 0.1, 0.03);
          win.translate(-0.22 + wi * 0.22, 0.15 + tierH * 0.45, 0.43);
          windowGeos.push(win);
        }
        addMergedMesh(group, item, PALETTE.window, { basic: true }, windowGeos);
        const orbY = topY + 0.18;
        const orb = new THREE.Mesh(
          sphereGeometry(0.13, 12, 8),
          rowMat(item, 0x86b9e3, { metalness: 0.6, roughness: 0.2, emissive: 0x86b9e3, emissiveIntensity: 1.0 })
        );
        orb.position.set(-0.16, orbY, 0);
        group.add(orb);
        item.marker = orb;
        addRowHalo(item, haloColor, orbY, 1.35, 0.5);
        addLabel(row.name, `${fmtMoney(row.income)} · ${fmtQty(row.levels)} lv`, new THREE.Vector3(x, 0.08 + orbY + 0.34, z), {
          rowId: row.i, priority: 100 - index
        });
      }

      addPickBox(group, 1.45, h + 0.9, 1.45, 0, (h + 0.9) / 2, 0, { type: 'row', id: row.i });
    });
  }

  // ---------- Population "stratigraphy" ----------
  function buildPops(economy, rows) {
    const n = rows.length;
    const ringR = n <= 2 ? 3.1 : 3.6;

    // Central translucent society nucleus.
    const core = new THREE.Mesh(
      sphereGeometry(0.92, 12, 8),
      makeMat(PALETTE.emerald, { transparent: true, opacity: 0.26, roughness: 0.1, metalness: 0.2, emissive: 0x2d6b5b, emissiveIntensity: 0.5, depthWrite: false, side: THREE.DoubleSide })
    );
    core.position.y = 1.55;
    world.add(core);
    addHaloTo(world, 0x6fc2a8, 0, 1.55, 0, 3.2, 0.32);
    for (const tilt of [0.3, -0.45]) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(1.35, 1.35, 0.035, 48, 1, true),
        makeMat(PALETTE.brassHi, { metalness: 0.8, roughness: 0.25, transparent: true, opacity: 0.42, emissive: PALETTE.brass, emissiveIntensity: 0.5, side: THREE.DoubleSide })
      );
      ring.position.y = 1.55;
      ring.rotation.set(tilt, tilt * 0.6, 0);
      world.add(ring);
    }
    addLabel('Population', fmtQty(economy.pops?.total), new THREE.Vector3(0, 3.25, 0), {
      priority: 200, className: 'is-core'
    });

    rows.forEach((row, index) => {
      const share = clamp(safeNum(row.share), 0, 1);
      const angle = n === 1 ? 0 : n === 2 ? (index === 0 ? Math.PI : 0) : (index / n) * TAU - Math.PI / 2;
      const x = Math.cos(angle) * ringR;
      const z = Math.sin(angle) * ringR;
      const h = 0.85 + 4.0 * Math.sqrt(share);
      const radius = 0.38 + 0.42 * Math.sqrt(share);
      const color = SERIES[(row.i ?? index) % SERIES.length];

      const group = new THREE.Group();
      group.position.set(x, 0.08, z);
      world.add(group);
      const item = { id: row.i, group, materials: [], labels: [], marker: null, markerScale: 1, scaleOnSelect: true };
      worldRows.push(item);

      addDais(group, item, radius * 1.55, 6, 0.1);
      const tiers = 4;
      const tierH = Math.max(0.2, (h - 0.16) / tiers);
      const tierGeos = [];
      const bandGeos = [];
      for (let t = 0; t < tiers; t++) {
        const rBottom = radius * (1 - t * 0.1);
        const rTop = radius * (1 - (t + 1) * 0.1);
        const tier = new THREE.CylinderGeometry(Math.max(0.12, rTop * 0.95), Math.max(0.16, rBottom), tierH * 0.88, 6);
        tier.translate(0, 0.18 + t * tierH + tierH * 0.44, 0);
        tierGeos.push(tier);
        if (t > 0) {
          const band = new THREE.CylinderGeometry(rBottom * 0.98, rBottom * 0.98, 0.044, 24, 1, true);
          band.translate(0, 0.18 + t * tierH, 0);
          bandGeos.push(band);
        }
      }
      addMergedMesh(group, item, color, { roughness: 0.42, metalness: 0.45, emissive: color, emissiveIntensity: 0.14 }, tierGeos);
      addMergedMesh(group, item, PALETTE.brassHi, { metalness: 0.8, roughness: 0.25, emissive: PALETTE.brass, emissiveIntensity: 0.4 }, bandGeos);
      const orbY = 0.15 + tiers * tierH + 0.16;
      const orb = new THREE.Mesh(
        sphereGeometry(0.14, 12, 8),
        rowMat(item, PALETTE.brassHi, { metalness: 0.7, roughness: 0.2, emissive: PALETTE.brassHi, emissiveIntensity: 1.05 })
      );
      orb.position.y = orbY;
      group.add(orb);
      item.marker = orb;
      addRowHalo(item, color, orbY, 1.45, 0.5);
      addLabel(row.name, `${fmtQty(row.population)} · ${fmtPct(share)}`, new THREE.Vector3(x, 0.08 + orbY + 0.34, z), {
        rowId: row.i, priority: 100 - index
      });
      addPickBox(group, radius * 2.4, h + 0.9, radius * 2.4, 0, (h + 0.9) / 2, 0, { type: 'row', id: row.i });
    });

    if (n) addPie(populationSlices(economy.pops, rows, true), 0, 0.32, 0, 1.68);

    // Province markers around the outer ring (batched into two draw calls).
    const provinces = (economy.pops?.provinces ?? []).slice(0, 16);
    if (provinces.length) {
      const maxPop = Math.max(1, ...provinces.map(p => Math.max(0, safeNum(p.population))));
      const provinceR = 5.9;
      const pillarGeos = [];
      const tipGeos = [];
      provinces.forEach((province, index) => {
        const angle = (index / provinces.length) * TAU + 0.2;
        const px = Math.cos(angle) * provinceR;
        const pz = Math.sin(angle) * provinceR;
        const ph = 0.35 + 1.9 * Math.sqrt(clamp(safeNum(province.population) / maxPop, 0, 1));
        const pillar = new THREE.CylinderGeometry(0.10, 0.14, ph, 6);
        pillar.translate(px, 0.08 + ph / 2, pz);
        pillarGeos.push(pillar);
        const tip = sphereGeometry(0.06, 8, 6);
        tip.translate(px, 0.08 + ph + 0.06, pz);
        tipGeos.push(tip);
      });
      const mergedPillars = THREE.mergeGeometries(pillarGeos, false);
      for (const geo of pillarGeos) geo.dispose();
      if (mergedPillars) {
        world.add(new THREE.Mesh(mergedPillars, makeMat(PALETTE.slate, { roughness: 0.6, metalness: 0.35, emissive: 0x2a2b25, emissiveIntensity: 0.25 })));
      }
      const mergedTips = THREE.mergeGeometries(tipGeos, false);
      for (const geo of tipGeos) geo.dispose();
      if (mergedTips) {
        world.add(new THREE.Mesh(mergedTips, makeMat(PALETTE.brassHi, { metalness: 0.7, roughness: 0.25, emissive: PALETTE.brass, emissiveIntensity: 0.7 })));
      }
    }
  }

  // ---------- Rankings "Balance of Power" ----------
  function buildRankings(economy, rows) {
    const n = rows.length;
    if (!n) return;
    const playerTag = economy.player || '';
    const metricId = resolveRankingMetric(economy.rankingMetric);
    const summary = rankingSummary(economy, metricId);
    const maxAbs = Math.max(1e-9, ...rows.map(row => Math.abs(safeNum(row.value))));
    const spacing = Math.min(1.35, 10.4 / Math.max(1, n - 1));

    rows.forEach((row, index) => {
      const x = (index - (n - 1) / 2) * spacing;
      const z = 1.65 - Math.abs(x) * 0.12;
      const value = safeNum(row.value);
      const h = 0.7 + 4.1 * Math.sqrt(clamp(Math.abs(value) / maxAbs, 0, 1));
      const isPlayer = row.isPlayer || (playerTag && row.tag === playerTag);
      const rank = row.rank ?? index + 1;
      const negative = Number(value) < 0;
      const color = isPlayer
        ? PALETTE.emerald
        : negative
          ? PALETTE.copper
          : rank === 1
            ? PALETTE.brassHi
            : rank === 2
              ? PALETTE.slate
              : rank === 3
                ? PALETTE.copper
                : PALETTE.factoryDark;
      const haloColor = isPlayer ? 0x6fc2a8 : rank === 1 ? PALETTE.brassHi : rank === 2 ? 0xd7d3c4 : rank === 3 ? 0xe0956e : PALETTE.brass;

      const group = new THREE.Group();
      group.position.set(x, 0.08, z);
      world.add(group);
      const item = { id: row.i, group, materials: [], labels: [], marker: null, markerScale: 1, scaleOnSelect: true };
      worldRows.push(item);

      addDais(group, item, 0.6, 6, 0.1);
      const bodyH = Math.max(0.28, h - 0.5);
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.29, 0.39, bodyH, 6),
        rowMat(item, color, { roughness: 0.38, metalness: 0.62, emissive: color, emissiveIntensity: isPlayer ? 0.34 : 0.16 })
      );
      body.position.y = 0.15 + bodyH / 2;
      group.add(body);

      const bands = Math.min(3, Math.max(1, Math.ceil(bodyH / 1.05)));
      const bandGeos = [];
      for (let b = 0; b < bands; b++) {
        const band = new THREE.CylinderGeometry(0.33, 0.33, 0.044, 18, 1, true);
        band.translate(0, 0.18 + bodyH * ((b + 1) / (bands + 1)), 0);
        bandGeos.push(band);
      }
      addMergedMesh(group, item, isPlayer ? PALETTE.brassHi : PALETTE.brass, {
        metalness: 0.85, roughness: 0.25, emissive: PALETTE.brass, emissiveIntensity: 0.35
      }, bandGeos);

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0, 0.4, 0.4, 6),
        rowMat(item, isPlayer ? PALETTE.brassHi : rank <= 3 ? PALETTE.brass : PALETTE.factory, {
          metalness: 0.55, roughness: 0.4, emissive: 0x2d2410, emissiveIntensity: 0.25
        })
      );
      cap.position.y = 0.15 + bodyH + 0.2;
      group.add(cap);

      const orbY = 0.15 + bodyH + 0.4 + 0.18;
      const orb = new THREE.Mesh(
        sphereGeometry(0.14, 12, 8),
        rowMat(item, isPlayer ? 0x6fc2a8 : PALETTE.brassHi, {
          metalness: 0.7, roughness: 0.2, emissive: isPlayer ? 0x6fc2a8 : PALETTE.brassHi, emissiveIntensity: 1.1
        })
      );
      orb.position.y = orbY;
      group.add(orb);
      item.marker = orb;
      addRowHalo(item, haloColor, orbY, isPlayer ? 1.8 : 1.35, isPlayer ? 0.62 : 0.48);
      addLabel(`#${rank} ${row.tag}`, row.formatted || '—', new THREE.Vector3(x, 0.08 + orbY + 0.34, z), {
        rowId: row.i, priority: (isPlayer ? 160 : 100) - index
      });
      addPickBox(group, 1.15, h + 0.9, 1.3, 0, (h + 0.9) / 2, 0, { type: 'row', id: row.i });
    });

    // Only additive measures have meaningful shares; rates and scores do not.
    let shareCaption = '';
    if (metricId !== 'literacy' && metricId !== 'overall' && rows.every(row => row.value >= 0)) {
      addPie(rows.map((row, index) => ({
        value: row.value, color: row.isPlayer ? PALETTE.emerald : SERIES[index % SERIES.length], item: worldRows[index]
      })), 0, 0.32, -2.65, 1.78);
      const total = rows.reduce((sum, row) => sum + safeNum(row.value), 0);
      if (total > 0) {
        const largest = rows.reduce((a, b) => a.value >= b.value ? a : b);
        shareCaption = `${largest.tag} · ${fmtPct(largest.value / total)} of displayed total`;
      }
    }

    // A floating world core anchors the scene behind the podium row.
    const globe = new THREE.Group();
    globe.position.set(0, 2.3, -2.65);
    world.add(globe);
    const core = new THREE.Mesh(
      sphereGeometry(0.78, 12, 8),
      makeMat(PALETTE.emerald, {
        transparent: true, opacity: 0.24, roughness: 0.1, metalness: 0.2,
        emissive: 0x2d6b5b, emissiveIntensity: 0.55, depthWrite: false, side: THREE.DoubleSide
      })
    );
    globe.add(core);
    for (const tilt of [0.32, -0.46]) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(1.12, 1.12, 0.032, 48, 1, true),
        makeMat(PALETTE.brassHi, {
          metalness: 0.8, roughness: 0.25, transparent: true, opacity: 0.42,
          emissive: PALETTE.brass, emissiveIntensity: 0.5, side: THREE.DoubleSide
        })
      );
      ring.rotation.set(tilt, tilt * 0.6, 0);
      globe.add(ring);
    }
    addHaloTo(globe, 0x6fc2a8, 0, 0, 0, 2.8, 0.32);
    addLabel(shareCaption ? 'Distribution' : 'World', shareCaption || `${fmtQty(summary.tagCount)} tags`, new THREE.Vector3(0, 3.75, -2.65), {
      priority: 220, className: 'is-core'
    });
  }

  // ---------- Overview diorama ----------
  function buildOverview(economy) {
    const country = economy.country;
    const pops = economy.pops;
    const production = economy.production;
    const market = economy.market;

    // Treasury obelisk at the centre.
    const treasury = new THREE.Group();
    treasury.position.set(0, 0.08, 0.2);
    world.add(treasury);
    addDais(treasury, null, 1.35, 8, 0.14);
    const money = Math.abs(safeNum(country?.money));
    const stackH = clamp(1.15 + Math.log10(money + 1) * 0.55, 1.15, 3.75);
    const coins = 5;
    const coinH = stackH / coins;
    for (let i = 0; i < coins; i++) {
      const r = 0.88 - i * 0.045;
      const coin = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r + 0.02, coinH * 0.82, 16),
        makeMat(i === coins - 1 ? PALETTE.brassHi : 0xd8b25a, {
          metalness: 0.82, roughness: 0.26, emissive: 0x4a3411, emissiveIntensity: 0.16 + i * 0.03
        })
      );
      coin.position.y = 0.24 + i * coinH * 0.98 + coinH * 0.41;
      treasury.add(coin);
    }
    const treasuryTop = 0.24 + coins * coinH * 0.98 + 0.2;
    const treasuryOrb = new THREE.Mesh(
      sphereGeometry(0.25, 8, 6),
      makeMat(PALETTE.brassHi, { metalness: 0.65, roughness: 0.18, emissive: PALETTE.brassHi, emissiveIntensity: 1.15 })
    );
    treasuryOrb.position.y = treasuryTop;
    treasury.add(treasuryOrb);
    addHaloTo(treasury, PALETTE.brassHi, 0, treasuryTop, 0, 2.3, 0.55);
    addLabel('Treasury', country ? fmtMoney(country.money) : '—', new THREE.Vector3(0, 0.08 + treasuryTop + 0.55, 0.2), { priority: 170 });

    // Budget columns on the front-left.
    if (country) {
      const budget = new THREE.Group();
      budget.position.set(-4.6, 0.08, 2.45);
      world.add(budget);
      addDais(budget, null, 1.5, 6, 0.12);
      const maxBudget = Math.max(1, Math.abs(safeNum(country.incomeTotal)), Math.abs(safeNum(country.expenseTotal)));
      const columns = [
        { value: safeNum(country.incomeTotal), color: PALETTE.brass, x: -0.46, label: 'income' },
        { value: safeNum(country.expenseTotal), color: PALETTE.copper, x: 0.46, label: 'expense' }
      ];
      for (const col of columns) {
        const ch = 0.7 + 2.6 * Math.sqrt(clamp(Math.abs(col.value) / maxBudget, 0, 1));
        const pillar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.29, 0.35, ch, 6),
          makeMat(col.color, { roughness: 0.4, metalness: 0.6, emissive: col.color, emissiveIntensity: 0.18 })
        );
        pillar.position.set(col.x, 0.15 + ch / 2, 0);
        budget.add(pillar);
        const cap = new THREE.Mesh(
          sphereGeometry(0.12, 10, 7),
          makeMat(PALETTE.brassHi, { metalness: 0.7, roughness: 0.22, emissive: PALETTE.brassHi, emissiveIntensity: 0.9 })
        );
        cap.position.set(col.x, 0.15 + ch + 0.15, 0);
        budget.add(cap);
      }
      addHaloTo(budget, PALETTE.brassHi, 0, 2.2, 0, 2.6, 0.35);
      addLabel('Budget', fmtMoney(country.balance), new THREE.Vector3(-4.6, 0.08 + 3.2, 2.45), { priority: 120 });
    }

    // Industry cluster on the back-left.
    if (production) {
      const industry = new THREE.Group();
      industry.position.set(-4.4, 0.08, -2.35);
      world.add(industry);
      addDais(industry, null, 1.55, 6, 0.1);
      const items = productionItems(economy, 5);
      const maxIncome = Math.max(1, ...items.map(item => Math.max(0, item.income)));
      items.forEach((item, index) => {
        const col = index % 3;
        const row = Math.floor(index / 3);
        const px = (col - 1) * 0.68;
        const pz = row === 0 ? -0.38 : 0.48;
        const h = 0.45 + 1.35 * Math.sqrt(clamp(Math.max(0, item.income) / maxIncome, 0, 1));
        if (item.kind === 'rgo') {
          const body = new THREE.Mesh(
            new THREE.CylinderGeometry(0.18, 0.22, h, 8),
            makeMat(PALETTE.rgo, { roughness: 0.55, metalness: 0.35, emissive: 0x2f3b22, emissiveIntensity: 0.2 })
          );
          body.position.set(px, 0.12 + h / 2, pz);
          industry.add(body);
          const cap = new THREE.Mesh(
            new THREE.CylinderGeometry(0, 0.23, 0.2, 8),
            makeMat(PALETTE.brass, { metalness: 0.55, roughness: 0.4, emissive: 0x4a3411, emissiveIntensity: 0.3 })
          );
          cap.position.set(px, 0.12 + h + 0.1, pz);
          industry.add(cap);
        } else {
          const body = new THREE.Mesh(
            new THREE.BoxGeometry(0.36, h, 0.36),
            makeMat(PALETTE.factory, { roughness: 0.45, metalness: 0.55, emissive: 0x102430, emissiveIntensity: 0.3 })
          );
          body.position.set(px, 0.12 + h / 2, pz);
          industry.add(body);
          const chimney = new THREE.Mesh(
            new THREE.CylinderGeometry(0.045, 0.06, Math.max(0.3, h * 0.35), 6),
            makeMat(0xb08a55, { roughness: 0.5, metalness: 0.45, emissive: 0x3a250c, emissiveIntensity: 0.25 })
          );
          chimney.position.set(px + 0.14, 0.12 + h + Math.max(0.15, h * 0.17), pz + 0.1);
          industry.add(chimney);
        }
        const orb = new THREE.Mesh(
          sphereGeometry(0.075, 8, 6),
          makeMat(PALETTE.brassHi, { metalness: 0.7, roughness: 0.2, emissive: PALETTE.brassHi, emissiveIntensity: 0.9 })
        );
        orb.position.set(px, 0.12 + h + 0.25, pz);
        industry.add(orb);
      });
      addHaloTo(industry, 0x86b9e3, 0, 2.0, 0, 2.7, 0.35);
      const totalIncome = safeNum(production.rgo?.totalIncome) + safeNum(production.factories?.totalIncome);
      addLabel('Industry', fmtMoney(totalIncome), new THREE.Vector3(-4.4, 0.08 + 3.0, -2.35), { priority: 140 });
      addPickBox(industry, 3.2, 3.4, 3.2, 0, 1.7, 0, { type: 'navigate', section: 'production' });
      addPie(incomeSlices(production), -2.6, 0.3, -0.4, 1.05, 'production');
    }

    // Market field on the back-right.
    if (market?.prices?.length) {
      const field = new THREE.Group();
      field.position.set(4.5, 0.08, -2.2);
      world.add(field);
      addDais(field, null, 1.55, 6, 0.1);
      const prices = market.prices.slice().sort((a, b) => b.price - a.price || a.i - b.i).slice(0, 6);
      const maxPrice = Math.max(1, ...prices.map(price => Math.abs(price.price)));
      prices.forEach((price, index) => {
        const col = index % 3;
        const row = Math.floor(index / 3);
        const px = (col - 1) * 0.72;
        const pz = row === 0 ? -0.38 : 0.48;
        const h = 0.42 + 1.55 * Math.sqrt(clamp(Math.abs(price.price) / maxPrice, 0, 1));
        const tint = price.change > 0 ? 0x7fa88b : price.change < 0 ? 0xd98a6e : PALETTE.brass;
        const bar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.2, h, 8),
          makeMat(tint, { roughness: 0.4, metalness: 0.5, emissive: tint, emissiveIntensity: 0.28 })
        );
        bar.position.set(px, 0.12 + h / 2, pz);
        field.add(bar);
        const orb = new THREE.Mesh(
          sphereGeometry(0.07, 8, 6),
          makeMat(PALETTE.brassHi, { metalness: 0.7, roughness: 0.2, emissive: PALETTE.brassHi, emissiveIntensity: 0.9 })
        );
        orb.position.set(px, 0.12 + h + 0.2, pz);
        field.add(orb);
      });
      addHaloTo(field, PALETTE.brassHi, 0, 1.9, 0, 2.6, 0.35);
      addLabel('Markets', `${fmtQty(market.prices.length)} goods`, new THREE.Vector3(4.5, 0.08 + 2.85, -2.2), { priority: 150 });
      addPickBox(field, 3.2, 3.2, 3.2, 0, 1.6, 0, { type: 'navigate', section: 'prices' });
    }

    // Society cluster on the front-right.
    if (pops?.types?.length) {
      const society = new THREE.Group();
      society.position.set(4.4, 0.08, 2.5);
      world.add(society);
      addDais(society, null, 1.55, 6, 0.1);
      const types = pops.types.slice().sort((a, b) => b.population - a.population).slice(0, 4);
      const maxShare = Math.max(0.01, ...types.map(type => Math.max(0, safeNum(type.share))));
      types.forEach((type, index) => {
        const angle = types.length === 1 ? 0 : (index / types.length) * TAU + Math.PI * 0.25;
        const px = Math.cos(angle) * (types.length <= 2 ? 0.78 : 0.95);
        const pz = Math.sin(angle) * (types.length <= 2 ? 0.78 : 0.95);
        const h = 0.45 + 1.45 * Math.sqrt(clamp(safeNum(type.share) / maxShare, 0, 1));
        const color = SERIES[index % SERIES.length];
        const pillar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.22, 0.28, h, 6),
          makeMat(color, { roughness: 0.4, metalness: 0.5, emissive: color, emissiveIntensity: 0.24 })
        );
        pillar.position.set(px, 0.12 + h / 2, pz);
        society.add(pillar);
        const orb = new THREE.Mesh(
          sphereGeometry(0.075, 8, 6),
          makeMat(PALETTE.brassHi, { metalness: 0.7, roughness: 0.2, emissive: PALETTE.brassHi, emissiveIntensity: 0.9 })
        );
        orb.position.set(px, 0.12 + h + 0.2, pz);
        society.add(orb);
      });
      const core = new THREE.Mesh(
        sphereGeometry(0.34, 10, 7),
        makeMat(PALETTE.emerald, { transparent: true, opacity: 0.3, roughness: 0.1, metalness: 0.2, emissive: 0x2d6b5b, emissiveIntensity: 0.55, depthWrite: false, side: THREE.DoubleSide })
      );
      core.position.set(0, 1.05, 0);
      society.add(core);
      addHaloTo(society, 0x6fc2a8, 0, 1.1, 0, 2.4, 0.36);
      addLabel('Society', fmtQty(pops.total), new THREE.Vector3(4.4, 0.08 + 2.6, 2.5), { priority: 130 });
      addPickBox(society, 3.0, 3.2, 3.0, 0, 1.6, 0, { type: 'navigate', section: 'pops' });
      addPie(populationSlices(pops, types, false), 1.72, 0.3, 2.6, 1.04, 'pops');
    }
  }

  // ---------- Scene lifecycle ----------
  function disposeWorld() {
    if (world) {
      scene.remove(world);
      world.traverse(obj => {
        if (obj.geometry) obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
        for (const mat of mats) {
          if (mat.map && mat.map !== glowTexture) mat.map.dispose();
          mat.dispose();
        }
      });
    }
    world = null;
    worldRows = [];
    labels = [];
    pickables = [];
    billboards = [];
    labelsLayer.replaceChildren();
  }

  function rebuild(economy, section, rows) {
    disposeWorld();
    world = new THREE.Group();
    scene.add(world);
    const radius = BASE_RADIUS[section] || 8.2;
    addBase(world, radius);
    if (section === 'prices') buildPrices(rows);
    else if (section === 'map') buildMap(economy, rows, economy.selectedTag);
    else if (section === 'production') buildProduction(economy, rows, radius);
    else if (section === 'pops') buildPops(economy, rows);
    else if (section === 'rankings') buildRankings(economy, rows);
    else buildOverview(economy);
    measureLabels();
    lastLabelAt = 0;
    needsRender = true;
  }

  function applyEmphasis(selected, hovered) {
    currentSelected = selected;
    currentHover = hovered;
    for (const row of worldRows) {
      const isSelected = row.id === selected;
      const isHovered = row.id === hovered;
      const active = isSelected || isHovered;
      const dim = selected != null && !active ? 0.42 : 1;
      for (const entry of row.materials) {
        const mat = entry.material;
        if (mat.color) mat.color.setHex(entry.color).multiplyScalar(dim + (active ? 0.16 : 0));
        if (mat.emissive) {
          mat.emissive.setHex(entry.emissive || 0);
          mat.emissiveIntensity = (entry.baseEmissive || 0) + (isSelected ? 1.4 : isHovered ? 0.7 : 0);
        }
        if (entry.baseOpacity != null) mat.opacity = Math.min(1, entry.baseOpacity * (active ? 1.15 : dim));
      }
      if (row.marker && row.markerScale) row.marker.scale.setScalar(row.markerScale * (isSelected ? 1.5 : isHovered ? 1.22 : 1));
      if (row.scaleOnSelect) row.group.scale.setScalar(isSelected ? 1.035 : isHovered ? 1.015 : 1);
      for (const el of row.labels) {
        el.classList.toggle('is-selected', isSelected);
        el.classList.toggle('is-hover', isHovered);
      }
    }
    needsRender = true;
    lastLabelAt = 0;
    schedule();
  }

  function setChips(chips) {
    statsEl.replaceChildren();
    for (const text of chips) {
      if (!text) continue;
      const chip = document.createElement('span');
      chip.className = 'econ-obs-chip';
      chip.textContent = text;
      statsEl.append(chip);
    }
  }

  function updateMeta(economy, section, rows) {
    root.dataset.section = section;
    const titleText = TITLES[section] || TITLES.overview;
    let hintText = HINTS[section] || HINTS.overview;
    if (section === 'map') {
      if (!rows.length) hintText = 'No province owners match the current filter.';
      else if (rows.length > MAX_ITEMS.map) hintText += ` Up to ${MAX_ITEMS.map} owners shown.`;
    } else if (section === 'prices' && economy.market?.prices?.length > MAX_ITEMS.prices) {
      hintText += ` Top ${MAX_ITEMS.prices} goods shown.`;
    } else if (section === 'production') {
      const total = (economy.production?.rgo?.byGood?.length ?? 0) + (economy.production?.factories?.byType?.length ?? 0);
      if (total > MAX_ITEMS.production) hintText += ` Top ${MAX_ITEMS.production} producers shown.`;
    } else if (section === 'pops' && economy.pops?.types?.length > MAX_ITEMS.pops) {
      hintText += ` Top ${MAX_ITEMS.pops} classes shown.`;
    } else if (section === 'rankings') {
      if (rows.length > MAX_ITEMS.rankings) hintText += ` ${MAX_ITEMS.rankings} tags shown.`;
    }
    titleEl.textContent = titleText;
    hintEl.textContent = hintText;
    const action = section === 'overview' ? 'Click a sector' : section === 'map' ? 'Click a beacon' : 'Click a landmark';
    legendEl.textContent = `Drag to orbit · Scroll to zoom · ${action}`;
    let chips = [];
    if (section === 'overview') {
      if (economy.country) chips.push(`Treasury ${fmtMoney(economy.country.money)}`, `Balance ${fmtMoney(economy.country.balance)}`);
      if (economy.pops) chips.push(`${fmtQty(economy.pops.total)} people`, `Literacy ${fmtPct(economy.pops.literacy)}`);
      if (economy.production) chips.push(`RGO ${fmtMoney(economy.production.rgo.totalIncome)}`, `Factories ${fmtMoney(economy.production.factories.totalIncome)}`);
    } else if (section === 'map') {
      const provinces = rows.reduce((sum, row) => sum + row.provinces, 0);
      const owner = rows.find(row => row.tag === economy.selectedTag);
      chips = [`${fmtQty(rows.length)} owners`, `${fmtQty(provinces)} provinces`];
      if (owner) chips.push(`${fmtQty(owner.provinces)} owned`, `${fmtQty(owner.population)} people`);
    } else if (section === 'prices' && economy.market) {
      chips = [`${fmtQty(economy.market.prices.length)} goods`, `${fmtQty(economy.market.historyPoints)} updates`];
    } else if (section === 'production' && economy.production) {
      chips = [
        `RGO ${fmtMoney(economy.production.rgo.totalIncome)}`,
        `Factories ${fmtMoney(economy.production.factories.totalIncome)}`,
        `Artisans ${fmtMoney(economy.production.artisans.productionIncome)}`,
        `${fmtQty(economy.production.rgo.totalWorkers + economy.production.factories.totalWorkers)} workers`
      ];
    } else if (section === 'pops' && economy.pops) {
      chips = [`${fmtQty(economy.pops.total)} people`, `Literacy ${fmtPct(economy.pops.literacy)}`, `${economy.pops.types.length} classes`];
    } else if (section === 'rankings') {
      const metric = resolveRankingMetric(economy.rankingMetric);
      const category = rankingCategory(metric);
      const summary = rankingSummary(economy, metric);
      chips = [category.label, `${fmtQty(summary.tagCount)} tags`];
      if (summary.playerTag) {
        chips.push(`Player ${summary.playerTag}${summary.playerRank ? ` #${fmtQty(summary.playerRank)}` : ''}`);
      }
      if (summary.leader) chips.push(`Leader ${summary.leader.tag} ${summary.leader.formatted}`);
    }
    const selectedTag = economy.selectedTag || economy.tag || '';
    if (selectedTag && section !== 'rankings') chips = [selectedTag, ...chips];
    setChips(chips);
    const summary = chips.join(' · ');
    canvas.setAttribute('aria-label', `${titleText}. ${summary}. Interactive 3D visualization; drag to orbit, scroll to zoom.`);
  }

  function resetView(section) {
    const preset = VIEWS[section] || VIEWS.overview;
    const aspect = view.clientWidth && view.clientHeight ? view.clientWidth / view.clientHeight : 1.8;
    const scale = aspect >= 1.65 ? 1 : Math.min(1.78, 1.65 / Math.max(0.65, aspect));
    const target = new THREE.Vector3(...preset.target);
    const pos = new THREE.Vector3(...preset.pos);
    pos.sub(target).multiplyScalar(scale).add(target);
    camera.position.copy(pos);
    controls.target.copy(target);
    controls.update();
    needsRender = true;
    lastLabelAt = 0;
    schedule();
  }

  function resize() {
    const w = Math.max(1, Math.round(view.clientWidth));
    const h = Math.max(1, Math.round(view.clientHeight));
    if (!view.clientWidth || !view.clientHeight) return;
    if (w === lastWidth && h === lastHeight) return;
    lastWidth = w;
    lastHeight = h;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    needsRender = true;
    schedule();
    if (!hasSized) {
      hasSized = true;
      if (lastSection) resetView(lastSection);
    }
  }

  function layoutLabels() {
    if (!labels.length) return;
    const w = view.clientWidth;
    const h = view.clientHeight;
    if (!w || !h) return;
    const ordered = labels.slice().sort((a, b) => {
      const score = label => {
        if (label.rowId != null && label.rowId === currentSelected) return 1000;
        if (label.rowId != null && label.rowId === currentHover) return 900;
        return label.priority || 0;
      };
      return score(b) - score(a) || a.order - b.order;
    });
    const placed = [];
    const offsets = [0, 28, -28, 56, -56, 84, -84];
    const limit = ({ overview: 6, map: 8, rankings: 8, prices: 7, production: 7, pops: 7 })[lastSection] ?? 7;
    let shown = 0;
    for (const label of ordered) {
      const isFocus = label.rowId != null && (label.rowId === currentSelected || label.rowId === currentHover);
      const isCore = label.priority >= 200;
      if (!isCore && !isFocus && shown >= limit) { label.el.hidden = true; continue; }
      tmpVec.copy(label.position).project(camera);
      if (tmpVec.z > 1 || tmpVec.z < -1) { label.el.hidden = true; continue; }
      const x = (tmpVec.x * 0.5 + 0.5) * w;
      const baseY = (-tmpVec.y * 0.5 + 0.5) * h;
      if (x < -60 || x > w + 60 || baseY < -60 || baseY > h + 60) { label.el.hidden = true; continue; }
      const cx = clamp(x, Math.min(label.halfW + 2, w / 2), Math.max(w / 2, w - label.halfW - 2));
      let placedAt = null;
      for (const offset of offsets) {
        const bottom = baseY + offset;
        const top = bottom - label.height;
        if (top < 2 || bottom > h - 2) continue;
        const cy = bottom - label.height / 2;
        if (placed.some(p => Math.abs(cx - p.x) < label.halfW + p.halfW + 8 && Math.abs(cy - p.cy) < label.height / 2 + p.height / 2 + 4)) continue;
        placedAt = { x: cx, y: bottom, cy, halfW: label.halfW, height: label.height };
        break;
      }
      if (!placedAt) { label.el.hidden = true; continue; }
      placed.push(placedAt);
      label.el.hidden = false;
      if (!isCore && !isFocus) shown++;
      label.el.style.transform = `translate3d(${placedAt.x.toFixed(1)}px, ${placedAt.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }
  }

  function applyPixelRatio() {
    if (!lastWidth || !lastHeight) return;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(lastWidth, lastHeight, false);
    needsRender = true;
  }

  function schedule() {
    if (disposed || raf) return;
    raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (disposed) return;
    if (!visible || !root.isConnected || document.hidden) {
      lastFrameAt = 0;
      return;
    }
    const activeDamping = !REDUCED_MOTION && lastInputAt > 0 && now - lastInputAt < 900;
    if (!needsRender && !controls.autoRotate && !activeDamping) {
      lastFrameAt = 0;
      return;
    }
    controls.update();
    // Adaptive resolution during auto-rotate: trade resolution for frame rate on slow GPUs.
    if (controls.autoRotate && !REDUCED_MOTION && lastFrameAt) {
      const delta = now - lastFrameAt;
      if (delta > 4 && delta < 250) {
        frameTimeSum += delta;
        frameSamples += 1;
        if (frameSamples >= 90) {
          const avg = frameTimeSum / frameSamples;
          if (avg > 28 && pixelRatio > 1) {
            pixelRatio = Math.max(1, pixelRatio - 0.25);
            applyPixelRatio();
          } else if (avg < 17 && pixelRatio < maxPixelRatio) {
            pixelRatio = Math.min(maxPixelRatio, pixelRatio + 0.1);
            applyPixelRatio();
          }
          frameSamples = 0;
          frameTimeSum = 0;
        }
      }
    } else {
      frameSamples = 0;
      frameTimeSum = 0;
    }
    lastFrameAt = now;
    for (const billboard of billboards) billboard.quaternion.copy(camera.quaternion);
    needsRender = false;
    renderer.render(scene, camera);
    if (!lastLabelAt || now - lastLabelAt >= 30) {
      layoutLabels();
      lastLabelAt = now;
    }
    if (controls.autoRotate || (lastInputAt > 0 && now - lastInputAt < 900)) {
      schedule();
    }
  }

  function pickAt(clientX, clientY) {
    if (!pickables.length) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    return hits.length ? hits[0].object.userData.pick : null;
  }

  function throttledHover(clientX, clientY) {
    const now = performance.now();
    if (now - lastHoverAt < 55) return;
    lastHoverAt = now;
    const pick = pickAt(clientX, clientY);
    const next = pick && pick.type === 'row' ? pick.id : null;
    canvas.style.cursor = pick ? 'pointer' : '';
    if (next !== currentHover) hoverRow(next);
  }

  function update(store) {
    if (disposed) return;
    const raw = store?.model?.economy;
    if (!raw?.available) {
      disposeWorld();
      sceneKey = '';
      lastSection = '';
      lastEconomy = null;
      lastTag = '';
      return;
    }
    const economy = economyForStore(store);
    if (!economy?.available) {
      disposeWorld();
      sceneKey = '';
      lastSection = '';
      lastEconomy = null;
      lastTag = '';
      return;
    }
    resize();
    const section = store.route?.section || 'overview';
    const rows = section === 'overview' ? [] : (store.rows || []);
    // Map ledger rows are the filtered ownershipStats, with their selection IDs.
    let selected = store.selected;
    if (section === 'map') {
      const focus = rows.find(row => row.i === selected) ?? rows.find(row => row.tag === economy.selectedTag);
      selected = focus?.i ?? null;
      if (focus) economy.selectedTag = focus.tag;
    }
    const display = section === 'overview' ? [] : displayRows(rows, selected, MAX_ITEMS[section] || 10);
    const metric = economy.rankingMetric || '';
    const rowSig = display.map(row => `${row.i}:${row.kind}:${row.name}:${row.formatted ?? ''}`).join('|');
    const tag = economy.selectedTag || '';
    const key = `${section}|${tag}|${metric}|${store.tagFilter}|${store.puirMode}|${rowSig}`;
    if (raw !== lastEconomy || key !== sceneKey) {
      const sectionChanged = section !== lastSection;
      const modelChanged = raw !== lastEconomy;
      const tagChanged = tag !== lastTag;
      rebuild(economy, section, display);
      sceneKey = key;
      if (sectionChanged || modelChanged || (tagChanged && section !== 'map')) resetView(section);
      lastSection = section;
      lastEconomy = raw;
      lastTag = tag;
    }
    applyEmphasis(selected, store.hover);
    updateMeta(economy, section, rows);
    needsRender = true;
    lastLabelAt = 0;
    schedule();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    abort.abort();
    observer?.disconnect?.();
    resizeObserver?.disconnect?.();
    controls.dispose();
    disposeWorld();
    scene.remove(hemi, sun, rim, lamp);
    renderer.dispose();
    try { renderer.forceContextLoss(); } catch { /* Context may already be gone. */ }
    glowTexture.dispose();
    root.remove();
  }

  // ---------- Interaction ----------
  function noteInput() {
    lastInputAt = performance.now();
    needsRender = true;
    schedule();
  }
  controls.addEventListener('change', () => { schedule(); });

  rotateBtn.addEventListener('click', () => {
    controls.autoRotate = !controls.autoRotate;
    rotateBtn.setAttribute('aria-pressed', String(controls.autoRotate));
    needsRender = true;
    lastLabelAt = 0;
    schedule();
  });
  resetBtn.addEventListener('click', () => resetView(lastSection || 'overview'));

  canvas.addEventListener('wheel', noteInput, { passive: true, signal: abort.signal });
  canvas.addEventListener('pointerdown', event => {
    noteInput();
    if (event.button !== 0) { pointerDown = null; return; }
    pointerDown = { x: event.clientX, y: event.clientY, time: performance.now(), moved: false };
  }, { signal: abort.signal });
  canvas.addEventListener('pointermove', event => {
    if (pointerDown) noteInput();
    if (pointerDown && (event.buttons || Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) > 4)) {
      pointerDown.moved = true;
      return;
    }
    throttledHover(event.clientX, event.clientY);
  }, { signal: abort.signal });
  canvas.addEventListener('pointerup', event => {
    noteInput();
    const down = pointerDown;
    pointerDown = null;
    if (!down || down.moved || event.button !== 0) return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return;
    if (performance.now() - down.time > 650) return;
    const pick = pickAt(event.clientX, event.clientY);
    if (!pick) return;
    if (pick.type === 'row') selectRow(pick.id);
    else if (pick.type === 'navigate') navigate(pick.section);
  }, { signal: abort.signal });
  canvas.addEventListener('pointerleave', () => {
    pointerDown = null;
    canvas.style.cursor = '';
    if (currentHover != null) hoverRow(null);
  }, { signal: abort.signal });

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { resize(); schedule(); }) : null;
  resizeObserver?.observe(view);
  const observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(entries => {
        visible = entries.some(entry => entry.isIntersecting);
        if (visible) {
          needsRender = true;
          schedule();
        } else if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
          lastFrameAt = 0;
        }
      }, { rootMargin: '80px' })
    : null;
  observer?.observe(root);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (visible) {
        needsRender = true;
        schedule();
      }
    } else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      lastFrameAt = 0;
    }
  }, { signal: abort.signal });

  schedule();

  function stats() {
    return {
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      pixelRatio,
      visible,
      running: !!raf,
      autoRotate: controls.autoRotate,
      labels: labels.filter(label => !label.el.hidden).length
    };
  }

  return { element: root, update, dispose, resize, stats };
}
