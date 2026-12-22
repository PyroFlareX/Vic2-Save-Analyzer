import * as THREE from '../../vendor/three.bundle.min.js';
import { C, heightOf, createTableBase, canvasTexture, createOwner } from './geometry.js';
import {
  fmtCompact, clamp, easeInOutCubic, easeOutCubic, fitDistance,
  growBox, padBox, DEG, lerp
} from './util.js';

const UP = new THREE.Vector3(0, 1, 0);
const ZERO_HIDDEN = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -1000, 0), new THREE.Quaternion(), new THREE.Vector3(0.0001, 0.0001, 0.0001)
);
const HIDDEN_FIELD_Z = 0;

function makeFieldLabelTexture(text) {
  return canvasTexture(512, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.font = '700 64px Alegreya, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(181,169,143,0.85)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const spaced = text.split('').join('\u2009');
    ctx.fillText(spaced, 12, h / 2 + 3);
  });
}

/** Empty table for the Load screen. */
export function createLoadScene(resources) {
  const group = new THREE.Group();
  const table = createTableBase(resources);
  group.add(table.group);
  // Inset brass hairline plate to break up the bare table.
  const border = new THREE.LineSegments(resources.geos.rectLine, resources.mats.lineDim);
  border.scale.set(17, 1, 9.5);
  border.position.y = 0.02;
  group.add(border);
  table.set(-8.5, 8.5, -4.75, 4.75, 1.6);
  const box = { min: { x: -9.5, y: 0, z: -5.6 }, max: { x: 9.5, y: 0.2, z: 5.6 } };
  return {
    kind: 'load',
    group,
    items: [],
    labels: [],
    pickables: [],
    pick: () => null,
    refreshPickBounds() {},
    layout() {},
    highlight() {},
    enter() {},
    tick: () => false,
    frameBox: () => ({ min: box.min, max: box.max, cap: Infinity }),
    bounds: () => box,
    focusFor: () => null,
    legendInfo: () => ({ kind: 'load' }),
    dispose() { group.removeFromParent(); }
  };
}

export function createWarsScene(resources, { model, store }) {
  const group = new THREE.Group();
  const owner = createOwner();
  const table = createTableBase(resources);
  group.add(table.group);

  const pieces = [];
  for (const war of model.wars) {
    pieces.push({
      i: war.i,
      war,
      name: war.name,
      kind: war.war.kind === 'active' ? 'active' : 'previous',
      hasBattles: war.battles.length > 0,
      naval: war.navalLoss[0] > 0 || war.navalLoss[1] > 0 || war.battles.some(b => b.naval),
      beadCount: Math.min(war.battles.length, 12),
      beadStart: 0,
      pos: new THREE.Vector3(),
      target: new THREE.Vector3(),
      posFrom: new THREE.Vector3(),
      posTo: new THREE.Vector3(),
      posT: 1,
      posDur: 0.5,
      vis: 0,
      visFrom: 0,
      visTarget: 0,
      visT: 1,
      hA: 0, hD: 0, hAFrom: 0, hDFrom: 0, hAT: 0, hDT: 0, hT: 1,
      lift: 0, liftTarget: 0,
      riseY: 0,
      delay: 0,
      order: 0,
      visible: false,
      wasVisible: false
    });
  }

  // Bead slots: up to 12 per war.
  let beadTotal = 0;
  for (const p of pieces) {
    p.beadStart = beadTotal;
    beadTotal += p.beadCount;
  }

  const sel = { value: null, hover: null };
  let firstLayout = true;
  let visibleCount = 0;
  let layoutBox = { min: { x: -4, y: 0, z: -4 }, max: { x: 4, y: 2, z: 4 } };
  let activeBox = null;
  let frameCap = Infinity;

  const N = pieces.length;
  const meshes = {};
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
  const pickables = [];
  // Order matters only for add; shadows first so they lie under pieces.
  inst('shadow', resources.geos.planeFlat, resources.mats.shadow, N, false);
  inst('plinth', resources.geos.box, resources.mats.metal, N, true);
  inst('rim', resources.geos.box, resources.mats.rimGlow, N, false);
  inst('colA', resources.geos.cyl, resources.mats.lacquer, N, true);
  inst('colD', resources.geos.cyl, resources.mats.lacquer, N, true);
  inst('anchor', resources.geos.cyl16, resources.mats.lacquer, N, true);
  inst('beads', resources.geos.cyl6, resources.mats.ivory, beadTotal, true);

  // Pre-allocate instance colours so dimming never allocates mid-flight.
  const cTmp = new THREE.Color();
  for (const mesh of Object.values(meshes)) {
    for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, cTmp.setRGB(1, 1, 1));
    mesh.instanceColor.needsUpdate = true;
  }
  if (meshes.shadow) {
    for (let i = 0; i < N; i++) meshes.shadow.setMatrixAt(i, ZERO_HIDDEN);
  }

  // Selection ring.
  const ring = new THREE.Mesh(resources.geos.ring, resources.mats.ring);
  ring.visible = false;
  ring.renderOrder = 2;
  group.add(ring);

  // Field plates, borders and engraved labels.
  const plateMat = owner.own(new THREE.MeshStandardMaterial({ color: C.plate, roughness: 0.95, metalness: 0 }));
  const plateA = new THREE.Mesh(resources.geos.planeFlat, plateMat);
  const plateP = new THREE.Mesh(resources.geos.planeFlat, plateMat);
  plateA.renderOrder = -1; plateP.renderOrder = -1;
  group.add(plateA, plateP);
  const borderA = new THREE.LineSegments(resources.geos.rectLine, resources.mats.lineDim);
  const borderP = new THREE.LineSegments(resources.geos.rectLine, resources.mats.lineDim);
  group.add(borderA, borderP);
  const labelTexA = owner.own(makeFieldLabelTexture('ACTIVE'));
  const labelTexP = owner.own(makeFieldLabelTexture('PREVIOUS'));
  const labelMatA = owner.own(new THREE.MeshBasicMaterial({ map: labelTexA, transparent: true, depthWrite: false }));
  const labelMatP = owner.own(new THREE.MeshBasicMaterial({ map: labelTexP, transparent: true, depthWrite: false }));
  const labelA = new THREE.Mesh(resources.geos.planeFlat, labelMatA);
  const labelP = new THREE.Mesh(resources.geos.planeFlat, labelMatP);
  group.add(labelA, labelP);

  let items = [];

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  const _a = new THREE.Vector3();
  const _b = new THREE.Vector3();
  const _c = new THREE.Vector3();

  function hiddenMatrix(mesh, slot) { mesh.setMatrixAt(slot, ZERO_HIDDEN); }
  function setInstance(mesh, slot, x, y, z, sx, sy, sz, quat = null) {
    _p.set(x, y, z);
    _s.set(sx, sy, sz);
    _q.copy(quat || IDENTITY_Q);
    _m.compose(_p, _q, _s);
    mesh.setMatrixAt(slot, _m);
  }
  const IDENTITY_Q = new THREE.Quaternion();

  function computeRise(p) {
    if (!entrance.active) { p.riseY = 0; return 0; }
    const t = clamp((entrance.t - p.delay) / 0.35, 0, 1);
    p.riseY = -1.7 * (1 - easeOutCubic(t));
    return p.riseY;
  }

  const entrance = { active: false, t: 0, total: 0.6 };

  function dimFactor(i) {
    return (sel.value != null && i !== sel.value && i !== sel.hover) ? 0.55 : 1;
  }

  function applyColors() {
    if (!N) return;
    for (const p of pieces) {
      const f = dimFactor(p.i) * (p.hasBattles ? 1 : 0.55);
      if (meshes.plinth) meshes.plinth.setColorAt(p.i, cTmp.setHex(p.kind === 'active' ? C.brass : C.pewter).multiplyScalar(f));
      if (meshes.rim) meshes.rim.setColorAt(p.i, cTmp.setHex(C.brassHi).multiplyScalar(f));
      if (meshes.colA) meshes.colA.setColorAt(p.i, cTmp.setHex(C.attacker).multiplyScalar(f));
      if (meshes.colD) meshes.colD.setColorAt(p.i, cTmp.setHex(C.defender).multiplyScalar(f));
      if (meshes.anchor) meshes.anchor.setColorAt(p.i, cTmp.setHex(0x3C7A8A).multiplyScalar(f));
      if (meshes.beads) {
        for (let k = 0; k < p.beadCount; k++) {
          meshes.beads.setColorAt(p.beadStart + k, cTmp.setHex(C.paper).multiplyScalar(f));
        }
      }
    }
    for (const mesh of Object.values(meshes)) {
      if (mesh && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function updateItemPositions() {
    for (const item of items) {
      const p = pieces[item.id];
      if (!p) continue;
      const top = p.hasBattles ? 0.18 : 0.06;
      item.position.set(p.pos.x, 0.2 + p.lift + p.riseY, p.pos.z);
      item.labelPosition.set(p.pos.x, top + Math.max(p.hA, p.hD) + 0.4 + p.lift + p.riseY, p.pos.z);
    }
  }

  function writeMatrices() {
    const s = 1;
    for (const p of pieces) {
      const f = dimFactor(p.i);
      const vis = p.visible;
      const scaleV = Math.max(0.0001, p.vis);
      const rise = computeRise(p);
      const yOff = rise + p.lift;
      const px = p.pos.x, pz = p.pos.z;
      const hidden = !vis && p.vis <= 0.001;

      if (hidden) {
        for (const name of ['shadow', 'plinth', 'rim', 'colA', 'colD', 'anchor']) {
          if (meshes[name]) hiddenMatrix(meshes[name], p.i);
        }
        if (meshes.beads) for (let k = 0; k < p.beadCount; k++) hiddenMatrix(meshes.beads, p.beadStart + k);
        continue;
      }

      const plinthH = p.hasBattles ? 0.18 : 0.06;
      // shadow (on table, does not rise)
      if (meshes.shadow) setInstance(meshes.shadow, p.i, px, 0.012, pz, 2.7 * scaleV, 1, 2.1 * scaleV);

      // plinth
      if (meshes.plinth) setInstance(meshes.plinth, p.i, px, yOff + plinthH * scaleV / 2, pz, 2.0 * scaleV, plinthH * scaleV, 1.4 * scaleV);

      // active emissive rim
      if (meshes.rim) {
        if (p.kind === 'active' && p.hasBattles) setInstance(meshes.rim, p.i, px, yOff + 0.02, pz, 2.12 * scaleV, 0.03, 1.52 * scaleV);
        else hiddenMatrix(meshes.rim, p.i);
      }

      // columns
      if (meshes.colA) {
        if (p.hA > 0.0001) setInstance(meshes.colA, p.i, px - 0.42 * scaleV, yOff + (0.18 + p.hA / 2) * scaleV, pz, 0.55 * scaleV, p.hA * scaleV, 0.55 * scaleV);
        else hiddenMatrix(meshes.colA, p.i);
      }
      if (meshes.colD) {
        if (p.hD > 0.0001) setInstance(meshes.colD, p.i, px + 0.42 * scaleV, yOff + (0.18 + p.hD / 2) * scaleV, pz, 0.55 * scaleV, p.hD * scaleV, 0.55 * scaleV);
        else hiddenMatrix(meshes.colD, p.i);
      }

      // anchor disc behind the columns
      if (meshes.anchor) {
        if (p.naval && p.hasBattles) setInstance(meshes.anchor, p.i, px, yOff + (0.2 * scaleV), pz - 0.98 * scaleV, 0.44 * scaleV, 0.04 * scaleV, 0.44 * scaleV);
        else hiddenMatrix(meshes.anchor, p.i);
      }

      // ivory beads on the front lip
      if (meshes.beads) {
        const n = p.beadCount;
        if (n > 0) {
          const spacing = 0.13;
          for (let k = 0; k < n; k++) {
            const lx = (k - (n - 1) / 2) * spacing;
            setInstance(meshes.beads, p.beadStart + k, px + lx * scaleV, yOff + 0.245 * scaleV, pz + 0.55 * scaleV, 0.12 * scaleV, 0.13 * scaleV, 0.12 * scaleV);
          }
        }
      }
    }

    for (const [name, mesh] of Object.entries(meshes)) {
      if (!mesh) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.boundingSphere) mesh.boundingSphere = null;
    }
    // Selection ring
    const sp = sel.value != null ? pieces[sel.value] : null;
    if (sp && sp.visible && sp.vis > 0.05) {
      ring.visible = true;
      ring.position.set(sp.pos.x, 0.035 + sp.lift * 0.05, sp.pos.z);
      ring.scale.set(1.32, 1, 1.02);
    } else {
      ring.visible = false;
    }
    updateItemPositions();
  }

  function refreshPickBounds() {
    for (const mesh of pickables) {
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox?.();
    }
  }

  function pick(mesh, instanceId) {
    const map = mesh?.userData?.pickMap;
    if (!map || instanceId == null) return null;
    const id = map[instanceId];
    return id >= 0 ? id : null;
  }

  function layout(opts = {}) {
    const rows = Array.isArray(opts.rows) ? opts.rows : model.wars;
    const linear = opts.scale === 'linear';
    const instant = !!opts.instant;
    const vmax = model.maxSideLoss || 1;

    // Which rows are visible (filtered + sorted by the store).
    const lists = { active: [], previous: [] };
    for (const w of rows) {
      if (!w || !w.war) continue;
      if (w.war.kind !== 'active' && w.war.kind !== 'previous') continue;
      lists[w.war.kind].push(w);
    }
    const fields = {};
    for (const kind of ['active', 'previous']) {
      const nonEmpty = lists[kind].filter(w => w.battles.length > 0);
      const empty = lists[kind].filter(w => w.battles.length === 0);
      const ordered = nonEmpty.concat(empty);
      const n = ordered.length;
      const cols = n ? Math.ceil(Math.sqrt(n * 1.6)) : 0;
      const gridRows = cols ? Math.ceil(n / cols) : 0;
      fields[kind] = { ordered, n, cols, gridRows, W: cols * 3, D: gridRows * 2.6 };
    }
    const A = fields.active, P = fields.previous;
    const plateDa = A.D > 0 ? A.D + 1.0 : 1.4;
    const plateWa = A.W > 0 ? A.W + 1.0 : 4.6;
    const plateDp = P.D > 0 ? P.D + 1.0 : 1.4;
    const plateWp = P.W > 0 ? P.W + 1.0 : 4.6;

    for (const p of pieces) {
      p.visible = false;
      p.order = 0;
    }
    let orderCounter = 0;

    function placeField(kind, info) {
      const isActive = kind === 'active';
      info.ordered.forEach((w, idx) => {
        const p = pieces[w.i];
        if (!p) return;
        const r = Math.floor(idx / info.cols);
        const c = idx % info.cols;
        const x = (c - (info.cols - 1) / 2) * 3;
        const z = isActive
          ? 1.25 + 0.5 + A.D - 1.3 - r * 2.6
          : -1.25 - 0.5 - 1.3 - r * 2.6;
        p.target.set(x, 0, z);
        p.visible = true;
        p.order = orderCounter++;
      });
    }
    placeField('active', A);
    placeField('previous', P);
    visibleCount = orderCounter;

    // Targets for heights and tweens.
    for (const p of pieces) {
      const w = p.war;
      const hAT = p.hasBattles ? heightOf(w.landLoss?.[0] || 0, vmax, linear) : 0;
      const hDT = p.hasBattles ? heightOf(w.landLoss?.[1] || 0, vmax, linear) : 0;
      p.hAT = hAT; p.hDT = hDT;

      if (firstLayout) {
        p.pos.copy(p.target);
        p.posFrom.copy(p.pos); p.posTo.copy(p.target);
        p.posT = 1;
        p.hAFrom = hAT; p.hDFrom = hDT;
        p.hA = hAT; p.hD = hDT; p.hT = 1;
        p.vis = p.visible ? 1 : 0;
        p.visFrom = p.vis; p.visTarget = p.visible ? 1 : 0; p.visT = 1;
        p.wasVisible = p.visible;
        continue;
      }

      if (instant) {
        p.pos.copy(p.target);
        p.posFrom.copy(p.pos); p.posTo.copy(p.target); p.posT = 1;
        p.vis = p.visible ? 1 : 0;
        p.visFrom = p.vis; p.visTarget = p.visible ? 1 : 0; p.visT = 1;
        p.hA = hAT; p.hD = hDT; p.hAFrom = hAT; p.hDFrom = hDT; p.hT = 1;
        p.lift = p.liftTarget;
        p.wasVisible = p.visible;
        continue;
      }

      // Position slide: only currently-visible pieces slide; newly appearing snap.
      if (p.visible) {
        if (!p.wasVisible) {
          p.pos.copy(p.target);
          p.posFrom.copy(p.pos); p.posTo.copy(p.target); p.posT = 1;
        } else {
          p.posFrom.copy(p.pos); p.posTo.copy(p.target); p.posT = 0; p.posDur = 0.5;
        }
      } else {
        p.posT = 1;
      }
      p.visFrom = p.vis;
      p.visTarget = p.visible ? 1 : 0;
      p.visT = 0;
      p.hAFrom = p.hA; p.hDFrom = p.hD; p.hT = 0;
      p.wasVisible = p.visible;
    }

    // Field plates / labels / table.
    plateA.position.set(0, 0.006, 1.25 + plateDa / 2); plateA.scale.set(plateWa, 1, plateDa);
    plateP.position.set(0, 0.006, -1.25 - plateDp / 2); plateP.scale.set(plateWp, 1, plateDp);
    borderA.position.set(0, 0.014, plateA.position.z); borderA.scale.set(plateWa - 0.12, 1, plateDa - 0.12);
    borderP.position.set(0, 0.014, plateP.position.z); borderP.scale.set(plateWp - 0.12, 1, plateDp - 0.12);
    labelA.position.set(-plateWa / 2 + 1.9, 0.025, 1.25 + plateDa - 0.62);
    labelA.scale.set(2.8, 1, 0.7);
    labelP.position.set(-plateWp / 2 + 1.9, 0.025, -1.25 - 0.62);
    labelP.scale.set(2.8, 1, 0.7);

    const halfW = Math.max(plateWa, plateWp) / 2;
    const zNear = 1.25 + plateDa;
    const zFar = -1.25 - plateDp;
    table.set(-halfW, halfW, zFar, zNear, 2.6);

    // Bounds: full table & active field for the >80-piece fit rule.
    let maxH = 0;
    const full = {
      min: { x: -halfW, y: 0, z: zFar },
      max: { x: halfW, y: 0, z: zNear }
    };
    let aBox = {
      min: { x: -plateWa / 2, y: 0, z: 1.25 },
      max: { x: plateWa / 2, y: 0, z: zNear }
    };
    for (const p of pieces) {
      if (!p.visible) continue;
      const h = Math.max(p.hAT, p.hDT);
      maxH = Math.max(maxH, h);
      growBox(full, p.target.x - 1.3, 0, p.target.z - 1.2);
      growBox(full, p.target.x + 1.3, 0, p.target.z + 1.2);
    }
    // Recompute active field bounds directly from the active field list.
    const activeIds = new Set(A.ordered.map(w => w.i));
    for (const p of pieces) {
      if (!p.visible || !activeIds.has(p.i)) continue;
      growBox(aBox, p.target.x - 1.3, 0, p.target.z - 1.2);
      growBox(aBox, p.target.x + 1.3, 0, p.target.z + 1.2);
    }
    full.max.y = Math.max(2.8, maxH + 1.1);
    aBox.max.y = Math.max(2.8, maxH + 1.1);
    layoutBox = full;
    activeBox = A.n > 0 ? aBox : null;
    frameCap = visibleCount > 80 && activeBox ? 60 : Infinity;

    // Items (visible rows, in store order).
    items = [];
    items.length = 0;
    for (const w of rows) {
      const p = pieces[w.i];
      if (!p || !p.visible) continue;
      items.push({
        id: p.i,
        position: new THREE.Vector3(),
        labelPosition: new THREE.Vector3(),
        label: `${p.name} · ${fmtCompact(w.lossTotal)}`,
        priority: w.lossTotal || 0
      });
    }

    // Pick maps.
    for (const name of ['plinth', 'colA', 'colD', 'anchor']) {
      const mesh = meshes[name];
      if (!mesh) continue;
      const map = mesh.userData.pickMap;
      for (let i = 0; i < N; i++) map[i] = pieces[i].visible ? i : -1;
    }
    if (meshes.beads) {
      const map = meshes.beads.userData.pickMap;
      for (const p of pieces) {
        for (let k = 0; k < p.beadCount; k++) map[p.beadStart + k] = p.visible ? p.i : -1;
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
      const target = !p.visible ? 0 : p.i === sel.value ? 0.25 : p.i === sel.hover ? 0.12 : 0;
      p.liftTarget = target;
      if (instant) { p.lift = target; changed = true; }
      if (p.lift !== target) changed = true;
    }
    applyColors();
    if (instant) writeMatrices();
    return changed;
  }

  function tick(dt) {
    let busy = false;
    if (entrance.active) {
      entrance.t += dt;
      if (entrance.t >= entrance.total + 0.05) { entrance.active = false; }
      busy = true;
    }
    for (const p of pieces) {
      if (p.posT < 1) {
        p.posT = Math.min(1, p.posT + dt / p.posDur);
        p.pos.lerpVectors(p.posFrom, p.posTo, easeInOutCubic(p.posT));
        busy = true;
      }
      if (p.visT < 1) {
        p.visT = Math.min(1, p.visT + dt / 0.3);
        p.vis = lerp(p.visFrom, p.visTarget, easeOutCubic(p.visT));
        busy = true;
      }
      if (p.hT < 1) {
        p.hT = Math.min(1, p.hT + dt / 0.35);
        const e = easeOutCubic(p.hT);
        p.hA = lerp(p.hAFrom, p.hAT, e);
        p.hD = lerp(p.hDFrom, p.hDT, e);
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
    if (firstLayout) return;
    entrance.active = true;
    entrance.t = 0;
    const vis = pieces.filter(p => p.visible);
    const count = vis.length;
    for (const p of vis) p.delay = count > 1 ? (p.order / (count - 1)) * 0.25 : 0;
    writeMatrices();
  }

  function frameBox() {
    const box = padBox(visibleCount > 80 && activeBox ? activeBox : layoutBox, 1.0);
    return { min: box.min, max: box.max, cap: frameCap };
  }

  function focusFor(id, aspect) {
    const p = pieces[id];
    if (!p || !p.visible) return null;
    const h = Math.max(p.hAT, p.hDT);
    const target = new THREE.Vector3(p.target.x, Math.max(1.0, 0.18 + h * 0.45), p.target.z);
    const box = {
      min: { x: p.target.x - 1.7, y: 0, z: p.target.z - 1.5 },
      max: { x: p.target.x + 1.7, y: Math.max(2.8, h + 1.0), z: p.target.z + 1.5 }
    };
    const distance = fitDistance(box, aspect, 0, 48 * DEG, 35, 0.78);
    return { target, distance: clamp(distance, 9, 34) };
  }

  // Initial paint.
  layout({ model, rows: store?.rows, scale: store?.scale });
  highlight(store?.selected ?? null, store?.hover ?? null, true);
  if (store) {
    // layout() above already ran with selections unset; re-layout only colours/items not needed.
  }

  return {
    kind: 'table',
    group,
    get items() { return items; },
    labels: [],
    pickables,
    pick,
    refreshPickBounds,
    layout,
    highlight,
    enter,
    tick,
    frameBox,
    bounds: () => layoutBox,
    focusFor,
    legendInfo: (s = store) => ({ kind: 'table', scale: s?.scale === 'linear' ? 'linear' : 'sqrt', vmax: model.maxSideLoss || 0 }),
    dispose() {
      group.removeFromParent();
      owner.dispose();
    }
  };
}
