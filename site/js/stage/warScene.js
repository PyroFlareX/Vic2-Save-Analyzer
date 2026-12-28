import * as THREE from '../../vendor/three.bundle.min.js';
import { C, heightOf, createTableBase, canvasTexture, createOwner, sideColor } from './geometry.js';
import {
  fmtCompact, clamp, easeInOutCubic, easeOutCubic, fitDistance, padBox, DEG, lerp
} from './util.js';

const UP = new THREE.Vector3(0, 1, 0);
const IDENTITY_Q = new THREE.Quaternion();
const ROT_PI_Q = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI);
const ZERO_HIDDEN = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -1000, 0), new THREE.Quaternion(), new THREE.Vector3(0.0001, 0.0001, 0.0001)
);

function makeBannerTexture(tags, side, heading) {
  return canvasTexture(256, 512, (ctx, w, h) => {
    ctx.fillStyle = side === 0 ? '#6C2B20' : '#264A66';
    ctx.fillRect(0, 0, w, h);
    // cloth folds
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(10,8,6,0.35)');
    grad.addColorStop(0.3, 'rgba(255,240,210,0.06)');
    grad.addColorStop(0.65, 'rgba(10,8,6,0.25)');
    grad.addColorStop(1, 'rgba(10,8,6,0.4)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(14,12,10,0.4)';
    ctx.fillRect(0, 0, w, 12); ctx.fillRect(0, h - 12, w, 12);
    ctx.strokeStyle = '#C9A24B';
    ctx.lineWidth = 4;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = side === 0 ? '#EC8A70' : '#86B9E3';
    ctx.font = '700 30px Alegreya, system-ui, sans-serif';
    ctx.fillText(heading, w / 2, 52);
    ctx.fillStyle = '#EDE3CC';
    ctx.font = '500 34px Alegreya, system-ui, sans-serif';
    const shown = tags.slice(0, 8);
    let y = 108;
    if (!shown.length) ctx.fillText('—', w / 2, y);
    for (const tag of shown) {
      ctx.fillText(tag, w / 2, y);
      y += 42;
    }
    if (tags.length > 8) ctx.fillText(`+${tags.length - 8}`, w / 2, y);
  });
}

function dynamicLineGeometry(maxPoints) {
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.Float32BufferAttribute(new Float32Array(Math.max(2, maxPoints) * 3), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr);
  geo.setDrawRange(0, 0);
  return geo;
}

const bez = (p0, p1, p2, t) => {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
};

export function createWarScene(resources, { model, store, w }) {
  const warVM = model.wars[w];
  const battles = warVM ? warVM.battles : [];
  const n = battles.length;
  const war = warVM ? warVM.war : { attackers: [], defenders: [], kind: 'active' };
  const group = new THREE.Group();
  const owner = createOwner();
  const table = createTableBase(resources);
  group.add(table.group);

  // --- Banners -------------------------------------------------------------
  const bannerMeshes = [];
  const bannerPoles = [];
  for (const side of [0, 1]) {
    const tags = side === 0 ? (war.attackers || []) : (war.defenders || []);
    const tex = owner.own(makeBannerTexture(tags, side, side === 0 ? 'ATTACKER' : 'DEFENDER'));
    const mat = owner.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
    const mesh = new THREE.Mesh(resources.geos.plane, mat);
    mesh.scale.set(1.9, 4.0, 1);
    group.add(mesh);
    bannerMeshes.push(mesh);
    const pole = new THREE.Mesh(resources.geos.cyl, resources.mats.brassSolid);
    pole.scale.set(0.06, 4.4, 0.06);
    group.add(pole);
    bannerPoles.push(pole);
  }

  // Empty war field plate.
  const plateMat = owner.own(new THREE.MeshStandardMaterial({ color: C.plate, roughness: 0.95, metalness: 0 }));
  const emptyPlate = new THREE.Mesh(resources.geos.planeFlat, plateMat);
  emptyPlate.position.set(0, 0.006, 0);
  emptyPlate.scale.set(11, 1, 6);
  emptyPlate.visible = n === 0;
  group.add(emptyPlate);
  const emptyBorder = new THREE.LineSegments(resources.geos.rectLine, resources.mats.lineDim);
  emptyBorder.position.set(0, 0.014, 0);
  emptyBorder.scale.set(10.84, 1, 5.84);
  emptyBorder.visible = n === 0;
  group.add(emptyBorder);

  // --- Per-battle state ----------------------------------------------------
  const pieces = battles.map((vm, i) => ({
    i, vm,
    name: vm.name,
    location: vm.battle.location || '',
    target: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    posFrom: new THREE.Vector3(),
    posTo: new THREE.Vector3(),
    posT: 1, posDur: 0.5,
    vis: 1, visFrom: 1, visTarget: 1, visT: 1,
    lift: 0, liftTarget: 0,
    riseY: 0, delay: 0, order: 0,
    h: [0, 0], hFrom: [0, 0], hTo: [0, 0], hT: 1,
    frac: [0, 0],
    sizeOwn: [0, 0], lossOwn: [0, 0],
    naval: !!vm.naval,
    tileScale: [1, 1],
    tilePos: new THREE.Vector3(),
    tileHidden: false,
    layoutVisible: false,
    tileId: i,
    group: null
  }));

  const sel = { value: null, hover: null };
  let firstLayout = true;
  let layoutSort = 'recorded';
  let layoutBox = { min: { x: -5, y: 0, z: -4 }, max: { x: 5, y: 5, z: 4 } };
  let vmaxLand = 0, vmaxNaval = 0;
  let groupsArr = [];
  let layoutBounds = { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };

  const pickables = [];
  const meshes = {};
  const cTmp = new THREE.Color();

  function inst(name, geo, mat, count, pickable) {
    if (!count) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    mesh.userData.pickMap = new Int32Array(count).fill(-1);
    group.add(mesh);
    meshes[name] = mesh;
    if (pickable) pickables.push(mesh);
    return mesh;
  }

  if (n > 0) {
    inst('shadow', resources.geos.planeFlat, resources.mats.shadow, n, false);
    inst('tiles', resources.geos.box, resources.mats.lacquer, n, true);
    inst('blocks', resources.geos.box, resources.mats.lacquer, 4 * n, true);
    inst('hull', resources.geos.hull, resources.mats.lacquer, 2 * n, true);
    inst('discs', resources.geos.cyl16, resources.mats.lacquer, 2 * n, true);
    inst('ember', resources.geos.box, resources.mats.ember, 2 * n, false);
    inst('pennants', resources.geos.pennant, resources.mats.metal, n, true);
    inst('edges', resources.geos.box, resources.mats.metal, n, false);
  }
  const colored = ['tiles', 'blocks', 'hull', 'discs', 'pennants', 'edges'];
  for (const name of colored) {
    const mesh = meshes[name];
    if (!mesh) continue;
    mesh.setColorAt(0, cTmp.setRGB(1, 1, 1));
    for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, cTmp);
    mesh.instanceColor.needsUpdate = true;
  }
  if (meshes.shadow) for (let i = 0; i < n; i++) meshes.shadow.setMatrixAt(i, ZERO_HIDDEN);

  // Thread (recorded order) and arcs (selection, same province).
  const threadGeo = owner.own(dynamicLineGeometry(n > 1 ? (n - 1) * 2 : 2));
  const thread = new THREE.LineSegments(threadGeo, resources.mats.lineBrass);
  thread.frustumCulled = false;
  thread.visible = false;
  group.add(thread);
  const arcGeo = owner.own(dynamicLineGeometry(n > 1 ? (n - 1) * 16 : 2));
  const arcs = new THREE.LineSegments(arcGeo, resources.mats.lineBrass);
  arcs.frustumCulled = false;
  arcs.visible = false;
  group.add(arcs);

  // Selection ring.
  const ring = new THREE.Mesh(resources.geos.ring, resources.mats.ring);
  ring.visible = false;
  ring.renderOrder = 2;
  group.add(ring);

  let items = [];
  let extraLabels = [];
  const entrance = { active: false, t: 0, total: 0.6 };

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();

  function setInst(mesh, slot, x, y, z, sx, sy, sz, quat) {
    _p.set(x, y, z);
    _s.set(sx, sy, sz);
    _q.copy(quat || IDENTITY_Q);
    _m.compose(_p, _q, _s);
    mesh.setMatrixAt(slot, _m);
  }
  function hideInst(mesh, slot) { mesh.setMatrixAt(slot, ZERO_HIDDEN); }

  function dimFactor(i) {
    return (sel.value != null && i !== sel.value && i !== sel.hover) ? 0.55 : 1;
  }

  function computeRise(p) {
    if (!entrance.active) { p.riseY = 0; return 0; }
    const t = clamp((entrance.t - p.delay) / 0.35, 0, 1);
    p.riseY = -1.6 * (1 - easeOutCubic(t));
    return p.riseY;
  }

  function winnerSide(vm) {
    return (vm.battle.attackerWon ? 0 : 1) ^ (vm.flipped ? 1 : 0);
  }

  function applyColors() {
    if (!n) return;
    const set = (mesh, slot, hex, f) => { cTmp.setHex(hex).multiplyScalar(f); mesh.setColorAt(slot, cTmp); };
    for (const p of pieces) {
      const f = dimFactor(p.i);
      const vm = p.vm;
      // tile
      if (meshes.tiles) set(meshes.tiles, p.i, p.naval ? C.sea : C.tile, f);
      // land blocks
      if (meshes.blocks) {
        for (let s = 0; s < 2; s++) {
          set(meshes.blocks, p.i * 4 + s * 2, sideColor(s), f);
          set(meshes.blocks, p.i * 4 + s * 2 + 1, C.ash, f);
        }
      }
      // naval hulls, discs, pennants, edges
      if (meshes.hull) for (let s = 0; s < 2; s++) set(meshes.hull, p.i * 2 + s, sideColor(s), f);
      if (meshes.discs) for (let s = 0; s < 2; s++) set(meshes.discs, p.i * 2 + s, sideColor(s), f);
      if (meshes.pennants) set(meshes.pennants, p.i, C.brassHi, f);
      if (meshes.edges) set(meshes.edges, p.i, C.brassHi, f);
    }
    for (const name of colored) {
      const mesh = meshes[name];
      if (mesh && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function updateItemPositions() {
    for (const item of items) {
      const p = pieces[item.id];
      if (!p) continue;
      const top = 0.08 + Math.max(p.h[0], p.h[1], 0.05);
      item.position.set(p.pos.x, 0.15 + p.lift + p.riseY, p.pos.z);
      item.labelPosition.set(p.pos.x, top + 0.42 + p.lift + p.riseY, p.pos.z);
    }
  }

  function writeMatrices() {
    for (const p of pieces) {
      const f = dimFactor(p.i);
      const rise = computeRise(p);
      const yOff = p.lift + rise;
      const tx = p.pos.x, tz = p.pos.z;
      const vm = p.vm;
      const naval = p.naval;

      // Tile
      if (meshes.tiles) {
        if (p.tileHidden) hideInst(meshes.tiles, p.i);
        else {
          const s = p.tileScale;
          setInst(meshes.tiles, p.i, p.tilePos.x, 0.04 + yOff, p.tilePos.z, 2.4 * s[0], 0.08, 1.8 * s[1]);
        }
      }

      // Block heights per war side.
      for (let s = 0; s < 2; s++) {
        const h = p.h[s];
        const size = p.sizeOwn[s];
        const frac = p.frac[s];
        const lx = tx + (s === 0 ? -0.58 : 0.58);

        // Land blocks: surviving + lost
        if (meshes.blocks) {
          const base = p.i * 4 + s * 2;
          if (p.layoutVisible && !naval && size > 0 && h > 0.0001) {
            const hLost = h * frac;
            const hSurv = h - hLost;
            if (hSurv > 0.0005) setInst(meshes.blocks, base, lx, 0.08 + yOff + hSurv / 2, tz, 0.56, hSurv, 0.8);
            else hideInst(meshes.blocks, base);
            if (hLost > 0.0005) setInst(meshes.blocks, base + 1, lx, 0.08 + yOff + hSurv + hLost / 2, tz, 0.56, hLost, 0.8);
            else hideInst(meshes.blocks, base + 1);
          } else {
            hideInst(meshes.blocks, base);
            hideInst(meshes.blocks, base + 1);
          }
        }

        // Ember boundary line
        if (meshes.ember) {
          const base = p.i * 2 + s;
          if (p.layoutVisible && !naval && size > 0 && h > 0.0001) {
            const hLost = h * frac;
            const hSurv = h - hLost;
            if (hSurv > 0.001 && hLost > 0.001) setInst(meshes.ember, base, lx, 0.08 + yOff + hSurv, tz, 0.585, 0.03, 0.825);
            else hideInst(meshes.ember, base);
          } else hideInst(meshes.ember, base);
        }

        // Naval hull prism
        if (meshes.hull) {
          const base = p.i * 2 + s;
          if (p.layoutVisible && naval && size > 0 && h > 0.0001) {
            setInst(meshes.hull, base, tx + (s === 0 ? -0.52 : 0.52), 0.08 + yOff, tz, 0.82, h, 0.92, s === 0 ? IDENTITY_Q : ROT_PI_Q);
          } else hideInst(meshes.hull, base);
        }

        // Flat disc for a side with no strength
        if (meshes.discs) {
          const base = p.i * 2 + s;
          if (p.layoutVisible && !(size > 0)) setInst(meshes.discs, base, tx + (s === 0 ? -0.5 : 0.5), 0.08 + yOff + 0.028, tz, 0.58, 0.05, 0.58);
          else hideInst(meshes.discs, base);
        }
      }

      // Winner pennant
      if (meshes.pennants) {
        if (!p.layoutVisible) hideInst(meshes.pennants, p.i);
        else {
          const ws = winnerSide(vm);
          const h = p.h[ws];
          const baseTop = 0.08 + (h > 0.05 ? h : 0.05);
          const x = tx + (ws === 0 ? -0.58 : 0.58);
          setInst(meshes.pennants, p.i, x, baseTop + yOff + 0.02, tz, 0.85, 0.85, 0.85);
        }
      }

      // Lit tile edge on the winner's side
      if (meshes.edges) {
        if (!p.layoutVisible) hideInst(meshes.edges, p.i);
        else {
          const ws = winnerSide(vm);
          const x = tx + (ws === 0 ? -1.165 : 1.165);
          setInst(meshes.edges, p.i, x, 0.085 + yOff, tz, 0.07, 0.06, 1.68);
        }
      }

      // Contact shadow
      if (meshes.shadow) {
        if (p.tileHidden) hideInst(meshes.shadow, p.i);
        else {
          const s = p.tileScale;
          setInst(meshes.shadow, p.i, p.tilePos.x, 0.012, p.tilePos.z, (2.4 * s[0]) + 0.6, 1, (1.8 * s[1]) + 0.6);
        }
      }
    }

    for (const name of Object.keys(meshes)) {
      const mesh = meshes[name];
      if (!mesh) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.boundingSphere) mesh.boundingSphere = null;
    }

    // Ring and arcs follow the selection.
    const sp = sel.value != null ? pieces[sel.value] : null;
    if (sp) {
      ring.visible = true;
      ring.position.set(sp.pos.x, 0.1, sp.pos.z);
      if (layoutSort === 'province') ring.scale.set(0.72, 1, 0.55);
      else ring.scale.set(1.32, 1, 1.0);
    } else {
      ring.visible = false;
    }
    updateItemPositions();
    updateArcs();
  }

  function updateArcs() {
    if (!arcs) return;
    const sp = sel.value != null ? pieces[sel.value] : null;
    if (!sp || !sp.location) { arcs.visible = false; arcGeo.setDrawRange(0, 0); return; }
    const others = pieces.filter(p => p.i !== sp.i && p.location === sp.location);
    if (!others.length) { arcs.visible = false; arcGeo.setDrawRange(0, 0); return; }
    const pos = arcGeo.getAttribute('position');
    const arr = pos.array;
    let seg = 0;
    const maxSeg = n > 1 ? (n - 1) * 16 : 0;
    const y0 = 0.3;
    for (const o of others) {
      const x0 = sp.pos.x, z0 = sp.pos.z, x1 = o.pos.x, z1 = o.pos.z;
      const dist = Math.hypot(x1 - x0, z1 - z0);
      const midX = (x0 + x1) / 2, midZ = (z0 + z1) / 2;
      const peak = y0 + Math.max(0.7, dist * 0.28);
      let px = x0, py = y0, pz = z0;
      for (let s = 1; s <= 8; s++) {
        const t = s / 8;
        const nx = bez(x0, midX, x1, t);
        const ny = bez(y0, peak, y0, t);
        const nz = bez(z0, midZ, z1, t);
        if (seg + 2 <= maxSeg) {
          const o6 = seg * 3;
          arr[o6] = px; arr[o6 + 1] = py; arr[o6 + 2] = pz;
          arr[o6 + 3] = nx; arr[o6 + 4] = ny; arr[o6 + 5] = nz;
          seg += 2;
        }
        px = nx; py = ny; pz = nz;
      }
    }
    pos.needsUpdate = true;
    arcs.visible = seg > 0;
    arcGeo.setDrawRange(0, seg);
  }

  function refreshPickBounds() {
    for (const mesh of pickables) {
      if (mesh) mesh.computeBoundingSphere();
    }
  }

  function pick(mesh, instanceId) {
    const map = mesh?.userData?.pickMap;
    if (!map || instanceId == null) return null;
    const id = map[instanceId];
    return id >= 0 ? id : null;
  }

  function ownOf(vm, side) { return side ^ (vm.flipped ? 1 : 0); }

  function computeGroups(ordered) {
    const map = new Map();
    for (const vm of ordered) {
      const loc = vm.battle.location || '';
      const key = loc ? `L:${loc}` : `B:${vm.i}`;
      let g = map.get(key);
      if (!g) {
        g = { key, name: vm.name, location: loc, members: [], x: 0, z: 0, tileW: 2.4, tileD: 1.8, subCols: 1, subRows: 1 };
        map.set(key, g);
      }
      g.members.push(vm);
    }
    return [...map.values()];
  }

  function layout(opts = {}) {
    layoutSort = opts.warSort || 'recorded';
    const linear = opts.scale === 'linear';
    const instant = !!opts.instant;
    const rows = Array.isArray(opts.rows) ? opts.rows : battles;
    const validRows = rows.every(r => r && r.battle && battles[r.i] === r) ? rows.slice() : battles.slice();
    const visibleIds = new Set(validRows.map(vm => vm.i));
    for (const p of pieces) {
      p.layoutVisible = visibleIds.has(p.i);
      p.tileHidden = !p.layoutVisible;
      p.group = null;
      p.tileScale = [1, 1];
    }

    // --- Domain maxima (war-side orientation) ---
    vmaxLand = 0; vmaxNaval = 0;
    for (const p of pieces) {
      const vm = p.vm;
      const sA = ownOf(vm, 0), sD = ownOf(vm, 1);
      const a = vm.size?.[sA] || 0, d = vm.size?.[sD] || 0;
      if (vm.naval) vmaxNaval = Math.max(vmaxNaval, a, d);
      else vmaxLand = Math.max(vmaxLand, a, d);
    }

    // --- Placement ---
    if (layoutSort === 'province') {
      groupsArr = computeGroups(validRows);
      for (const g of groupsArr) {
        const m = g.members.length;
        g.subCols = Math.max(1, Math.ceil(Math.sqrt(m)));
        g.subRows = Math.max(1, Math.ceil(m / g.subCols));
        g.tileW = Math.max(2.4, g.subCols * 2.4 + 0.3);
        g.tileD = Math.max(1.8, g.subRows * 1.8 + 0.3);
      }
      const maxW = Math.max(2.4, ...groupsArr.map(g => g.tileW));
      const maxD = Math.max(1.8, ...groupsArr.map(g => g.tileD));
      const cellW = maxW + 1.4, cellD = maxD + 1.4;
      const gCols = groupsArr.length ? Math.ceil(Math.sqrt(groupsArr.length * 1.6)) : 1;
      const gRows = Math.max(1, Math.ceil(groupsArr.length / gCols));
      groupsArr.forEach((g, gi) => {
        const gr = Math.floor(gi / gCols), gc = gi % gCols;
        g.x = (gc - (gCols - 1) / 2) * cellW;
        g.z = (gr - (gRows - 1) / 2) * cellD;
        g.members.forEach((vm, mi) => {
          const p = pieces[vm.i];
          const sr = Math.floor(mi / g.subCols), sc = mi % g.subCols;
          const lx = (sc - (g.subCols - 1) / 2) * 2.4;
          const lz = (sr - (g.subRows - 1) / 2) * 1.8;
          p.target.set(g.x + lx, 0, g.z + lz);
          p.group = g;
          if (mi === 0) {
            p.tileHidden = false;
            p.tileScale = [g.tileW / 2.4, g.tileD / 1.8];
            p.tilePos.set(g.x, 0, g.z);
            p.tileId = vm.i;
          } else {
            p.tileHidden = true;
            p.tilePos.copy(p.target);
            p.tileId = vm.i;
          }
        });
      });
    } else {
      groupsArr = [];
      const cols = n ? Math.ceil(Math.sqrt(n * 1.6)) : 1;
      const rowCount = Math.max(1, Math.ceil(n / cols));
      validRows.forEach((vm, k) => {
        const p = pieces[vm.i];
        const r = Math.floor(k / cols);
        let c = k % cols;
        if (r % 2 === 1) c = cols - 1 - c;
        const x = (c - (cols - 1) / 2) * 3.6;
        const z = (r - (rowCount - 1) / 2) * 3.0;
        p.target.set(x, 0, z);
        p.tileHidden = false;
        p.tileScale = [1, 1];
        p.tilePos.set(x, 0, z);
        p.tileId = vm.i;
        p.group = null;
      });
    }

    // --- Heights, fractions, and animations ---
    for (const p of pieces) {
      const vm = p.vm;
      if (!p.layoutVisible) {
        p.sizeOwn[0] = p.sizeOwn[1] = 0;
        p.lossOwn[0] = p.lossOwn[1] = 0;
        p.h[0] = p.h[1] = p.hFrom[0] = p.hFrom[1] = p.hTo[0] = p.hTo[1] = 0;
        p.hT = 1;
        p.frac[0] = p.frac[1] = 0;
        p.lift = p.liftTarget = 0;
        continue;
      }
      for (let s = 0; s < 2; s++) {
        const own = ownOf(vm, s);
        const size = vm.size?.[own] || 0;
        const loss = vm.loss?.[own] ?? (own === 0 ? vm.battle.attacker.losses : vm.battle.defender.losses) ?? 0;
        p.sizeOwn[s] = size;
        p.lossOwn[s] = loss;
        const vmax = vm.naval ? vmaxNaval : vmaxLand;
        const h = size > 0 ? heightOf(size, vmax, linear) : 0;
        p.hTo[s] = h;
        p.frac[s] = vm.naval ? 0 : clamp(vm.lossFrac?.[own] ?? (size > 0 ? loss / size : 0), 0, 1);
      }
      if (firstLayout) {
        p.pos.copy(p.target);
        p.posFrom.copy(p.pos); p.posTo.copy(p.target); p.posT = 1;
        p.h[0] = p.hTo[0]; p.h[1] = p.hTo[1];
        p.hFrom[0] = p.h[0]; p.hFrom[1] = p.h[1];
        p.hT = 1;
      } else if (instant) {
        p.pos.copy(p.target);
        p.posFrom.copy(p.pos); p.posTo.copy(p.target); p.posT = 1;
        p.h[0] = p.hTo[0]; p.h[1] = p.hTo[1];
        p.hFrom[0] = p.h[0]; p.hFrom[1] = p.h[1];
        p.hT = 1;
        p.lift = p.liftTarget;
      } else {
        if (p.pos.distanceToSquared(p.target) > 0.0004) {
          p.posFrom.copy(p.pos); p.posTo.copy(p.target); p.posT = 0; p.posDur = 0.5;
        } else {
          p.posT = 1;
        }
        p.hFrom[0] = p.h[0]; p.hFrom[1] = p.h[1];
        p.hT = 0;
      }
    }

    // --- Pick maps ---
    if (n > 0) {
      for (let i = 0; i < n; i++) {
        const p = pieces[i];
        const visible = p.layoutVisible;
        if (meshes.tiles) meshes.tiles.userData.pickMap[i] = visible && !p.tileHidden ? p.tileId : -1;
        if (meshes.pennants) meshes.pennants.userData.pickMap[i] = visible ? i : -1;
        for (let s = 0; s < 2; s++) {
          const hasSize = visible && (p.sizeOwn[s] || 0) > 0;
          const isLand = visible && !p.naval && hasSize;
          const isNaval = visible && p.naval && hasSize;
          if (meshes.hull) meshes.hull.userData.pickMap[i * 2 + s] = isNaval ? i : -1;
          if (meshes.discs) meshes.discs.userData.pickMap[i * 2 + s] = visible && !hasSize ? i : -1;
          if (meshes.blocks) {
            meshes.blocks.userData.pickMap[i * 4 + s * 2] = isLand ? i : -1;
            meshes.blocks.userData.pickMap[i * 4 + s * 2 + 1] = isLand ? i : -1;
          }
        }
      }
    }

    // --- Labels & items ---
    items = [];
    extraLabels = [];
    for (let i = 0; i < n; i++) {
      const p = pieces[i];
      if (!p.layoutVisible) continue;
      const vm = p.vm;
      let label = `${p.name} · ${fmtCompact(vm.lossTotal)}`;
      const noStrength = [0, 1].some(s => {
        const own = ownOf(vm, s);
        return (vm.size?.[own] || 0) === 0 && ((vm.loss?.[own] || 0) > 0);
      });
      if (noStrength) label += ' · strength not recorded';
      items.push({
        id: i,
        position: new THREE.Vector3(),
        labelPosition: new THREE.Vector3(),
        label,
        priority: vm.lossTotal || 0
      });
    }
    if (layoutSort === 'province' && groupsArr.length) {
      for (const g of groupsArr) {
        let top = 0.08;
        for (const vm of g.members) {
          const p = pieces[vm.i];
          top = Math.max(top, p.h[0], p.h[1]);
        }
        extraLabels.push({
          id: g.members[0].i,
          position: new THREE.Vector3(g.x, top + 0.95, g.z),
          label: g.name,
          priority: 1e12,
          always: true
        });
      }
    }
    const visibleCount = validRows.length;
    if (visibleCount === 0) {
      extraLabels.push({
        id: null,
        position: new THREE.Vector3(0, 1.7, 1.6),
        label: n === 0 ? 'No battles recorded' : 'No battles match this domain',
        priority: Infinity,
        always: true
      });
    }

    // --- Banners, table, bounds ---
    let minX = 0, maxX = 0, minZ = 0, maxZ = 0;
    let maxH = 0;
    if (visibleCount > 0) {
      minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity;
      if (layoutSort === 'province') {
        for (const g of groupsArr) {
          minX = Math.min(minX, g.x - g.tileW / 2); maxX = Math.max(maxX, g.x + g.tileW / 2);
          minZ = Math.min(minZ, g.z - g.tileD / 2); maxZ = Math.max(maxZ, g.z + g.tileD / 2);
        }
      } else {
        for (const vm of validRows) {
          const p = pieces[vm.i];
          minX = Math.min(minX, p.target.x - 1.2); maxX = Math.max(maxX, p.target.x + 1.2);
          minZ = Math.min(minZ, p.target.z - 0.9); maxZ = Math.max(maxZ, p.target.z + 0.9);
        }
      }
      for (const vm of validRows) {
        const p = pieces[vm.i];
        maxH = Math.max(maxH, p.hTo[0], p.hTo[1]);
      }
    } else {
      minX = -4; maxX = 4; minZ = -3; maxZ = 3;
    }
    const bannerZ = (minZ + maxZ) / 2;
    const leftBannerX = minX - 1.9;
    const rightBannerX = maxX + 1.9;
    const empty = visibleCount === 0;
    emptyPlate.visible = empty;
    emptyBorder.visible = empty;
    const angle = empty ? 0.5 : 0.24;
    bannerMeshes[0].position.set(empty ? -2.7 : leftBannerX, 2.1, bannerZ);
    bannerMeshes[0].rotation.set(0, angle, 0);
    bannerMeshes[1].position.set(empty ? 2.7 : rightBannerX, 2.1, bannerZ);
    bannerMeshes[1].rotation.set(0, -angle, 0);
    const poleOffset = 0.95;
    bannerPoles[0].position.set((empty ? -2.7 : leftBannerX) - poleOffset, 2.22, bannerZ - 0.05);
    bannerPoles[1].position.set((empty ? 2.7 : rightBannerX) + poleOffset, 2.22, bannerZ - 0.05);

    const outerMinX = Math.min(minX, (empty ? -2.7 : leftBannerX) - 1.15) - 0.2;
    const outerMaxX = Math.max(maxX, (empty ? 2.7 : rightBannerX) + 1.15) + 0.2;
    const outerMinZ = Math.min(minZ, bannerZ - 0.4) - 1.4;
    const outerMaxZ = Math.max(maxZ, bannerZ + 0.4) + 1.4;
    table.set(outerMinX, outerMaxX, outerMinZ, outerMaxZ, 2.8);
    layoutBounds = { minX: outerMinX, maxX: outerMaxX, minZ: outerMinZ, maxZ: outerMaxZ };
    const topY = Math.max(4.9, 0.08 + maxH + 1.6);
    layoutBox = {
      min: { x: outerMinX, y: 0, z: outerMinZ },
      max: { x: outerMaxX, y: topY, z: outerMaxZ }
    };

    // --- Thread (recorded order only) ---
    if (thread) {
      const recorded = layoutSort === 'recorded';
      if (recorded && n > 1) {
        const pos = threadGeo.getAttribute('position');
        const arr = pos.array;
        let seg = 0;
        const maxSeg = (n - 1) * 2;
        for (let k = 0; k < validRows.length - 1 && seg + 2 <= maxSeg; k++) {
          const a = pieces[validRows[k].i];
          const b = pieces[validRows[k + 1].i];
          const o = seg * 3;
          arr[o] = a.target.x; arr[o + 1] = 0.095; arr[o + 2] = a.target.z;
          arr[o + 3] = b.target.x; arr[o + 4] = 0.095; arr[o + 5] = b.target.z;
          seg += 2;
        }
        pos.needsUpdate = true;
        threadGeo.setDrawRange(0, seg);
        thread.visible = seg > 0;
      } else {
        thread.visible = false;
        threadGeo.setDrawRange(0, 0);
      }
    }

    applyColors();
    writeMatrices();
    firstLayout = false;
  }

  function highlight(selected, hover, instant = false) {
    sel.value = selected == null ? null : selected;
    sel.hover = hover == null ? null : hover;
    let changed = false;
    for (const p of pieces) {
      const target = p.i === sel.value ? 0.25 : p.i === sel.hover ? 0.12 : 0;
      p.liftTarget = target;
      if (instant) p.lift = target;
      if (p.lift !== target) changed = true;
    }
    applyColors();
    if (instant) writeMatrices();
    else updateArcs();
    return changed;
  }

  function tick(dt) {
    let busy = false;
    if (entrance.active) {
      entrance.t += dt;
      if (entrance.t >= entrance.total + 0.05) entrance.active = false;
      busy = true;
    }
    for (const p of pieces) {
      if (p.posT < 1) {
        p.posT = Math.min(1, p.posT + dt / p.posDur);
        p.pos.lerpVectors(p.posFrom, p.posTo, easeInOutCubic(p.posT));
        busy = true;
      }
      if (p.hT < 1) {
        p.hT = Math.min(1, p.hT + dt / 0.35);
        const e = easeOutCubic(p.hT);
        p.h[0] = lerp(p.hFrom[0], p.hTo[0], e);
        p.h[1] = lerp(p.hFrom[1], p.hTo[1], e);
        busy = true;
      }
      const diff = p.liftTarget - p.lift;
      if (Math.abs(diff) > 0.0004) {
        p.lift += diff * (1 - Math.exp(-dt / 0.04));
        if (Math.abs(p.liftTarget - p.lift) < 0.001) p.lift = p.liftTarget;
        busy = true;
      } else if (p.lift !== p.liftTarget) {
        p.lift = p.liftTarget;
        busy = true;
      }
    }
    if (busy) writeMatrices();
    return busy;
  }

  function enter() {
    if (firstLayout || !n) return;
    entrance.active = true;
    entrance.t = 0;
    const vis = pieces.filter(p => p.layoutVisible).sort((a, b) => a.i - b.i);
    const count = vis.length;
    vis.forEach((p, idx) => { p.order = idx; p.delay = count > 1 ? (idx / (count - 1)) * 0.25 : 0; });
    writeMatrices();
  }

  function frameBox() {
    const box = padBox(layoutBox, 0.8);
    return { min: box.min, max: box.max, cap: Infinity };
  }

  function bounds() {
    return {
      min: { x: layoutBounds.minX, y: 0, z: layoutBounds.minZ },
      max: { x: layoutBounds.maxX, y: layoutBox.max.y, z: layoutBounds.maxZ }
    };
  }

  function focusFor(id, aspect) {
    const p = pieces[id];
    if (!p || n === 0) return null;
    const h = Math.max(p.hTo[0], p.hTo[1], 0.05);
    const target = new THREE.Vector3(p.target.x, Math.max(0.9, 0.1 + h * 0.45), p.target.z);
    const box = {
      min: { x: p.target.x - 1.6, y: 0, z: p.target.z - 1.3 },
      max: { x: p.target.x + 1.6, y: Math.max(3.0, h + 1.0), z: p.target.z + 1.3 }
    };
    const distance = fitDistance(box, aspect, 0, 48 * DEG, 35, 78 / 100);
    return { target, distance: clamp(distance, 8, 30) };
  }

  // Initial paint.
  layout({ model, rows: store?.rows, scale: store?.scale, warSort: store?.warSort });
  highlight(store?.selected ?? null, store?.hover ?? null, true);

  return {
    kind: 'war',
    group,
    get items() { return items; },
    get labels() { return extraLabels; },
    pickables,
    pick,
    refreshPickBounds,
    layout,
    highlight,
    enter,
    tick,
    frameBox,
    bounds,
    focusFor,
    legendInfo: s => ({
      kind: 'war',
      scale: s?.scale === 'linear' ? 'linear' : 'sqrt',
      vmax: Math.max(vmaxLand, vmaxNaval, 0),
      empty: n === 0
    }),
    dispose() {
      group.removeFromParent();
      owner.dispose();
    }
  };
}
