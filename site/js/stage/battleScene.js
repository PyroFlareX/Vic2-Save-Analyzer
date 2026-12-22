import * as THREE from '../../vendor/three.bundle.min.js';
import { C, createTableBase, createOwner, sideColor } from './geometry.js';
import { fmtInt, clamp, lerp, easeOutCubic, padBox, mulberry32 } from './util.js';
import { figureRatio } from '../model.js';

const UP = new THREE.Vector3(0, 1, 0);
const IDENTITY_Q = new THREE.Quaternion();
const ZERO_HIDDEN = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -1000, 0), new THREE.Quaternion(), new THREE.Vector3(0.0001, 0.0001, 0.0001)
);

function dynamicLineGeometry(maxPoints) {
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.Float32BufferAttribute(new Float32Array(Math.max(2, maxPoints) * 3), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr);
  geo.setDrawRange(0, 0);
  return geo;
}

export function createBattleScene(resources, { model, w, b, portrait }) {
  const warVM = model.wars[w];
  const vm = warVM.battles[b];
  const battle = vm.battle;
  const id = vm.i;
  const naval = !!vm.naval;

  const group = new THREE.Group();
  const owner = createOwner();
  const pickables = [];
  const items = [];
  const extraLabels = [];

  const size = [vm.size?.[0] || 0, vm.size?.[1] || 0];
  const loss = [
    vm.loss?.[0] ?? battle.attacker.losses ?? 0,
    vm.loss?.[1] ?? battle.defender.losses ?? 0
  ];
  const maxSize = Math.max(size[0], size[1]);
  const ratio = figureRatio(maxSize, naval ? 300 : 500);

  // Army coordinates: u = outward from the centre line toward the side's rear,
  // v = lateral across the field. Landscape: attacker -X / defender +X.
  // Portrait: attacker +Z (near camera) / defender -Z.
  function toWorld(side, u, v) {
    if (!portrait) return [side === 0 ? -u : u, v];
    return [v, side === 0 ? u : -u];
  }
  const faceRot = portrait ? [Math.PI, 0] : [Math.PI / 2, -Math.PI / 2];

  const FRONT_U = 2.35;
  const GAP = 0.55;
  const TRAY_U = 0.4;
  const TRAY_SPACING = 0.078;
  const sideBlocks = [[], []];

  for (const unit of vm.units) {
    for (let s = 0; s < 2; s++) {
      const count = s === 0 ? unit.a : unit.d;
      if (!(count > 0)) continue;
      const ship = unit.family === 'ship';
      const spacing = ship ? 0.86 : 0.46;
      const nFig = Math.max(1, Math.round(count / ratio));
      const files = Math.min(12, ship ? Math.ceil(Math.sqrt(nFig * 1.6)) : nFig);
      const rows = Math.ceil(nFig / files);
      const irregular = !ship && /irregular/i.test(unit.name);
      const engineer = unit.family === 'guard' && /engineer/i.test(unit.name);
      const meshKey = ship ? 'ship'
        : unit.family === 'guard' ? (engineer ? 'engineer' : 'guard')
        : (unit.family === 'horse' || unit.family === 'guns') ? unit.family : 'infantry';
      sideBlocks[s].push({
        unit, ui: sideBlocks[s].length, count, ship, family: unit.family, irregular, engineer,
        nFig, files, rows, spacing,
        width: files * spacing,
        depth: rows * spacing,
        uFront: 0, vCenter: 0, meshKey
      });
    }
  }

  function packRow(list, uFront, gap) {
    const total = list.reduce((sum, bk) => sum + bk.width, 0) + gap * Math.max(0, list.length - 1);
    let v = -total / 2;
    for (const bk of list) {
      bk.vCenter = v + bk.width / 2;
      bk.uFront = uFront;
      v += bk.width + gap;
    }
    return total;
  }

  let maxArmyU = 0;
  let rowMax = 1;
  for (let s = 0; s < 2; s++) {
    const blocks = sideBlocks[s];
    const ships = blocks.filter(bk => bk.ship);
    const inf = blocks.filter(bk => !bk.ship && (bk.family === 'infantry' || bk.family === 'guard'));
    const horse = blocks.filter(bk => !bk.ship && bk.family === 'horse');
    const guns = blocks.filter(bk => !bk.ship && bk.family === 'guns');

    let shipDepth = 0;
    if (ships.length) {
      packRow(ships, FRONT_U, 0.5);
      shipDepth = Math.max(...ships.map(bk => bk.depth));
    }
    const landFront = FRONT_U + (ships.length ? shipDepth + 0.65 : 0);

    let infW = 0, infDepth = 0;
    if (inf.length) {
      infW = packRow(inf, landFront, GAP);
      infDepth = Math.max(...inf.map(bk => bk.depth));
    }

    let horseDepth = 0;
    if (horse.length) {
      let left = infW / 2, right = infW / 2;
      horse.forEach((bk, k) => {
        if (k % 2 === 0) {
          const center = left + 0.65 + bk.width / 2;
          bk.vCenter = -center;
          left = center + bk.width / 2;
        } else {
          const center = right + 0.65 + bk.width / 2;
          bk.vCenter = center;
          right = center + bk.width / 2;
        }
        bk.uFront = landFront;
      });
      horseDepth = Math.max(...horse.map(bk => bk.depth));
    }

    if (guns.length) packRow(guns, landFront + Math.max(infDepth, horseDepth) + 0.7, GAP);

    for (const bk of blocks) {
      maxArmyU = Math.max(maxArmyU, bk.uFront + bk.depth);
      rowMax = Math.max(rowMax, bk.rows);
    }
  }

  // --- Figures -------------------------------------------------------------
  const figLists = new Map();
  for (let s = 0; s < 2; s++) {
    for (const bk of sideBlocks[s]) {
      const rng = mulberry32((0x9e3779b1 ^ (id * 131) ^ (s * 977) ^ (bk.ui * 53)) >>> 0);
      for (let idx = 0; idx < bk.nFig; idx++) {
        const r = Math.floor(idx / bk.files), f = idx % bk.files;
        let v = bk.vCenter + (f - (bk.files - 1) / 2) * bk.spacing;
        let u = bk.uFront + (r + 0.5) * bk.spacing;
        let jitterRot = 0, sc = bk.ship ? 2.1 : 1.2;
        if (bk.irregular) {
          u += (rng() - 0.5) * 0.07;
          v += (rng() - 0.5) * 0.07;
          jitterRot = (rng() - 0.5) * 0.35;
          sc *= 0.86 + rng() * 0.08;
        }
        const [x, z] = toWorld(s, u, v);
        const color = new THREE.Color(sideColor(s));
        if (bk.irregular) color.lerp(new THREE.Color(0xffffff), 0.32);
        const delay = rowMax > 1 ? (r / (rowMax - 1)) * 0.25 : 0;
        let arr = figLists.get(bk.meshKey);
        if (!arr) { arr = []; figLists.set(bk.meshKey, arr); }
        arr.push({ x, z, rotY: faceRot[s] + jitterRot, scale: sc, color, delay });
      }
    }
  }

  const figMeshes = [];
  for (const [key, list] of figLists) {
    const mesh = new THREE.InstancedMesh(resources.geos[key], resources.mats.figures, list.length);
    mesh.frustumCulled = false;
    mesh.userData.pickMap = new Int32Array(list.length).fill(id);
    group.add(mesh);
    pickables.push(mesh);
    for (let i = 0; i < list.length; i++) mesh.setColorAt(i, list[i].color);
    mesh.instanceColor.needsUpdate = true;
    figMeshes.push({ mesh, list });
  }

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();

  function writeFigures(t, animate) {
    for (const { mesh, list } of figMeshes) {
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        let y = 0.02;
        if (animate) {
          const k = clamp((t - it.delay) / 0.35, 0, 1);
          y += 1.4 * (1 - easeOutCubic(k));
        }
        _p.set(it.x, y, it.z);
        _q.setFromAxisAngle(UP, it.rotY);
        _s.set(it.scale, it.scale, it.scale);
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(i, _m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.boundingSphere) mesh.boundingSphere = null;
    }
  }
  writeFigures(0, false);

  // --- Discs for sides with no strength / no units -------------------------
  const discMat = resources.mats.lacquer;
  let discMesh = null;
  if (sideBlocks[0].length === 0 || sideBlocks[1].length === 0) {
    discMesh = new THREE.InstancedMesh(resources.geos.cyl16, discMat, 2);
    discMesh.frustumCulled = false;
    discMesh.userData.pickMap = new Int32Array([id, id]);
    const c = new THREE.Color();
    for (let s = 0; s < 2; s++) {
      if (sideBlocks[s].length === 0) {
        const [x, z] = toWorld(s, 2.75, 0);
        _p.set(x, 0.04, z);
        _q.identity();
        _s.set(0.66, 0.06, 0.66);
        _m.compose(_p, _q, _s);
        discMesh.setMatrixAt(s, _m);
        discMesh.setColorAt(s, c.setHex(sideColor(s)));
      } else {
        discMesh.setMatrixAt(s, ZERO_HIDDEN);
        discMesh.setColorAt(s, c.setRGB(1, 1, 1));
      }
    }
    discMesh.instanceMatrix.needsUpdate = true;
    discMesh.instanceColor.needsUpdate = true;
    group.add(discMesh);
    pickables.push(discMesh);
  }

  // --- Casualty trays ------------------------------------------------------
  const cap = naval ? 300 : 500;
  const trayRatio = figureRatio(Math.max(maxSize, loss[0], loss[1], 1), cap);
  const trays = [];
  const pipList = [];
  for (let s = 0; s < 2; s++) {
    const full = clamp(Math.round(size[s] / trayRatio), 0, cap);
    const allowPips = !naval || loss[s] <= 2000;
    const pips = allowPips ? clamp(Math.round(loss[s] / trayRatio), 0, cap) : 0;
    const maxCells = Math.max(full, pips, 1);
    const cols = Math.min(25, maxCells);
    const rows = Math.ceil(maxCells / cols);
    trays.push({ side: s, full, pips, cols, rows });
    const rng = mulberry32((0x51ed270b ^ (id * 71) ^ (s * 389)) >>> 0);
    for (let k = 0; k < pips; k++) {
      const r = Math.floor(k / cols), c = k % cols;
      const v = (c - (cols - 1) / 2) * TRAY_SPACING;
      const u = TRAY_U + (r + 0.5) * TRAY_SPACING;
      const [x, z] = toWorld(s, u, v);
      pipList.push({
        x, z,
        startX: x + (rng() - 0.5) * 2.6,
        startZ: z + (rng() - 0.5) * 2.2,
        startY: 0.35 + rng() * 0.6,
        delay: rng() * 0.12
      });
    }
  }

  let pipMesh = null;
  if (pipList.length) {
    pipMesh = new THREE.InstancedMesh(resources.geos.box, resources.mats.ash, pipList.length);
    pipMesh.frustumCulled = false;
    group.add(pipMesh);
  }

  function writePips(t, animate) {
    if (!pipMesh) return;
    for (let i = 0; i < pipList.length; i++) {
      const p = pipList[i];
      let x = p.x, z = p.z, y = 0.03, sc = 1;
      if (animate) {
        const local = t - 0.62 - p.delay;
        if (local <= 0) { sc = 0.0001; x = p.startX; z = p.startZ; y = p.startY; }
        else {
          const k = clamp(local / 0.4, 0, 1);
          const e = easeOutCubic(k);
          x = lerp(p.startX, p.x, e);
          z = lerp(p.startZ, p.z, e);
          y = lerp(p.startY, 0.03, e);
          sc = 0.35 + 0.65 * e;
        }
      }
      _p.set(x, y, z);
      _q.identity();
      _s.set(0.052 * sc, 0.016 * sc, 0.052 * sc);
      _m.compose(_p, _q, _s);
      pipMesh.setMatrixAt(i, _m);
    }
    pipMesh.instanceMatrix.needsUpdate = true;
    if (pipMesh.boundingSphere) pipMesh.boundingSphere = null;
  }
  writePips(0, false);

  // Outline of the tray at 100% losses.
  const outlineGeo = owner.own(dynamicLineGeometry(16));
  const outline = new THREE.LineSegments(outlineGeo, resources.mats.lineChalk);
  outline.frustumCulled = false;
  group.add(outline);
  {
    const pos = outlineGeo.getAttribute('position');
    const arr = pos.array;
    let seg = 0;
    for (const tr of trays) {
      if (tr.full <= 0) continue;
      const cols = tr.cols;
      const rowsF = Math.ceil(tr.full / cols);
      const u0 = TRAY_U, u1 = TRAY_U + rowsF * TRAY_SPACING;
      const half = (cols * TRAY_SPACING) / 2;
      const v0 = -half, v1 = half;
      const corners = [
        toWorld(tr.side, u0, v0), toWorld(tr.side, u0, v1),
        toWorld(tr.side, u0, v1), toWorld(tr.side, u1, v1),
        toWorld(tr.side, u1, v1), toWorld(tr.side, u1, v0),
        toWorld(tr.side, u1, v0), toWorld(tr.side, u0, v0)
      ];
      for (const [x, z] of corners) {
        const o = seg * 3;
        arr[o] = x; arr[o + 1] = 0.03; arr[o + 2] = z;
        seg++;
      }
    }
    pos.needsUpdate = true;
    outlineGeo.setDrawRange(0, seg);
    outline.visible = seg > 0;
  }

  // --- Standards -----------------------------------------------------------
  const stdU = Math.max(maxArmyU, 2.0) + 1.15;
  const winnerSide = battle.attackerWon ? 0 : 1;
  let winnerFlagGeo = null, winnerFlagBase = null;
  let flagTime = 0;
  const standards = [];
  for (let s = 0; s < 2; s++) {
    const std = new THREE.Group();
    const [x, z] = toWorld(s, stdU, 0);
    std.position.set(x, 0.02, z);
    const pole = new THREE.Mesh(resources.geos.cyl, resources.mats.brassSolid);
    pole.scale.set(0.055, 2.2, 0.055);
    pole.position.y = 1.1;
    std.add(pole);
    const finial = new THREE.Mesh(resources.geos.cyl6, resources.mats.brassSolid);
    finial.scale.set(0.1, 0.14, 0.1);
    finial.position.y = 2.26;
    std.add(finial);
    const flagGeo = owner.own(new THREE.PlaneGeometry(0.95, 0.58, 8, 4));
    flagGeo.translate(0.475, 0, 0);
    const flagMat = owner.own(new THREE.MeshStandardMaterial({
      color: sideColor(s), roughness: 0.85, metalness: 0,
      side: THREE.DoubleSide, emissive: sideColor(s), emissiveIntensity: 0.12
    }));
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(0.03, 1.9, 0);
    std.add(flag);
    if (s === winnerSide) {
      winnerFlagGeo = flagGeo;
      winnerFlagBase = new Float32Array(flagGeo.getAttribute('position').array);
    } else {
      // Loser: furled and dipped away from the field.
      flag.scale.set(0.16, 1, 1);
      if (!portrait) std.rotation.z = s === 0 ? 0.5 : -0.5;
      else std.rotation.x = s === 0 ? 0.5 : -0.5;
    }
    group.add(std);
    standards.push(std);
  }

  function waveFlag(t) {
    if (!winnerFlagGeo || !winnerFlagBase) return;
    const attr = winnerFlagGeo.getAttribute('position');
    const arr = attr.array;
    const base = winnerFlagBase;
    for (let i = 0; i < arr.length; i += 3) {
      const x = base[i], y = base[i + 1];
      const k = Math.max(0, x / 0.95);
      arr[i + 2] = Math.sin(x * 6.2 - t * 2.4) * 0.095 * k + Math.sin(y * 3.1 + t * 1.2) * 0.012 * k;
    }
    attr.needsUpdate = true;
    winnerFlagGeo.computeVertexNormals();
    winnerFlagGeo.computeBoundingSphere();
  }
  waveFlag(0);

  // --- Field, table, chalk line -------------------------------------------
  const table = createTableBase(resources);
  group.add(table.group);

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const grow = (x, z) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  };

  for (let s = 0; s < 2; s++) {
    for (const bk of sideBlocks[s]) {
      for (const u of [bk.uFront, bk.uFront + bk.depth]) {
        for (const v of [bk.vCenter - bk.width / 2, bk.vCenter + bk.width / 2]) {
          const [x, z] = toWorld(s, u, v);
          grow(x, z);
        }
      }
    }
    if (sideBlocks[s].length === 0) {
      const [x, z] = toWorld(s, 2.75, 0);
      grow(x - 0.5, z - 0.5); grow(x + 0.5, z + 0.5);
    }
    const tr = trays[s];
    if (tr.full > 0 || tr.pips > 0) {
      const half = (tr.cols * TRAY_SPACING) / 2;
      for (const u of [TRAY_U - 0.1, TRAY_U + Math.max(1, tr.rows) * TRAY_SPACING + 0.1]) {
        for (const v of [-half - 0.1, half + 0.1]) {
          const [x, z] = toWorld(s, u, v);
          grow(x, z);
        }
      }
    }
    const [sx, sz] = toWorld(s, stdU, 0);
    grow(sx - 0.9, sz - 0.6); grow(sx + 0.9, sz + 0.6);
  }
  // centre line endpoints
  grow(...toWorld(0, 0, 0));
  grow(...toWorld(1, 0, 0));

  const padX = 0.8, padZ = 0.8;
  minX -= padX; maxX += padX; minZ -= padZ; maxZ += padZ;

  const plateMat = owner.own(new THREE.MeshStandardMaterial({ color: naval ? C.sea : C.plate, roughness: 0.95, metalness: 0 }));
  const fieldPlate = new THREE.Mesh(resources.geos.planeFlat, plateMat);
  fieldPlate.position.set((minX + maxX) / 2, 0.004, (minZ + maxZ) / 2);
  fieldPlate.scale.set(maxX - minX, 1, maxZ - minZ);
  fieldPlate.userData.pickId = id;
  group.add(fieldPlate);
  pickables.push(fieldPlate);

  const chalk = new THREE.Mesh(resources.geos.box, resources.mats.chalk);
  if (!portrait) {
    chalk.position.set(0, 0.016, (minZ + maxZ) / 2);
    chalk.scale.set(0.07, 0.012, maxZ - minZ);
  } else {
    chalk.position.set((minX + maxX) / 2, 0.016, 0);
    chalk.scale.set(maxX - minX, 0.012, 0.07);
  }
  group.add(chalk);

  table.set(minX, maxX, minZ, maxZ, 2.4);

  // --- Labels & items ------------------------------------------------------
  const sideNames = ['Attacker', 'Defender'];
  for (let s = 0; s < 2; s++) {
    for (const bk of sideBlocks[s]) {
      const [bx, bz] = toWorld(s, bk.uFront + bk.depth / 2, bk.vCenter);
      extraLabels.push({
        id: null,
        position: new THREE.Vector3(bx, bk.ship ? 0.95 : 1.05, bz),
        label: `${bk.unit.label} ${fmtInt(bk.count)}`,
        priority: bk.count
      });
    }
    if (sideBlocks[s].length === 0) {
      const [bx, bz] = toWorld(s, 3.2, 0);
      let text = `${sideNames[s]} · no unit data`;
      if ((size[s] || 0) === 0 && loss[s] > 0) text = `${sideNames[s]} · strength not recorded`;
      else if ((size[s] || 0) === 0) text = `${sideNames[s]} · no units`;
      extraLabels.push({ id: null, position: new THREE.Vector3(bx, 1.05, bz), label: text, priority: 1e9 });
    }
  }
  if (naval) {
    extraLabels.push({
      id,
      position: new THREE.Vector3(0, 0.4, 0),
      label: 'naval losses (as recorded)',
      priority: 1e11,
      always: true
    });
  }
  items.push({
    id,
    position: new THREE.Vector3(0, 0.15, 0),
    labelPosition: new THREE.Vector3(0, 3.0, 0),
    label: vm.name,
    priority: 0,
    noLabel: true
  });

  const frameBox = padBox({ min: { x: minX, y: 0.0, z: minZ }, max: { x: maxX, y: 3.3, z: maxZ } }, 0.6);
  const boundsBox = { min: { x: minX, y: 0, z: minZ }, max: { x: maxX, y: 3.3, z: maxZ } };

  const entrance = { active: false, t: 0, total: 1.2 };

  function tick(dt, ambient) {
    let busy = false;
    if (entrance.active) {
      entrance.t += dt;
      writeFigures(entrance.t, true);
      writePips(entrance.t, true);
      if (entrance.t >= entrance.total) {
        entrance.active = false;
        writeFigures(0, false);
        writePips(0, false);
      }
      busy = true;
    }
    if (ambient) {
      flagTime += dt;
      waveFlag(flagTime);
      busy = true;
    }
    return busy;
  }

  return {
    kind: 'battle',
    portrait,
    group,
    items,
    labels: extraLabels,
    pickables,
    pick(mesh, instanceId) {
      if (!mesh) return null;
      if (mesh.userData && mesh.userData.pickId != null) return mesh.userData.pickId;
      const map = mesh.userData?.pickMap;
      if (!map || instanceId == null) return null;
      const v = map[instanceId];
      return v >= 0 ? v : null;
    },
    refreshPickBounds() {
      for (const mesh of pickables) {
        if (mesh.isInstancedMesh) mesh.computeBoundingSphere();
        else mesh.geometry?.computeBoundingSphere?.();
      }
    },
    layout() {},
    highlight() { return false; },
    enter() {
      entrance.active = true;
      entrance.t = 0;
      writeFigures(0, true);
      writePips(0, true);
    },
    tick,
    frameBox: () => ({ min: frameBox.min, max: frameBox.max, cap: Infinity }),
    bounds: () => boundsBox,
    focusFor: () => null,
    legendInfo: () => ({ kind: 'battle', ratio, naval, maxSize }),
    dispose() {
      group.removeFromParent();
      owner.dispose();
    }
  };
}
