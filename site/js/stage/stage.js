import * as THREE from '../../vendor/three.bundle.min.js';
import { createResources, C } from './geometry.js';
import { createLoadScene, createWarsScene } from './warsScene.js';
import { createWarScene } from './warScene.js';
import { createBattleScene } from './battleScene.js';
import { clamp, fitDistance, fmtCompact, fmtInt, DEG, easeInOutCubic } from './util.js';

const FOV = 35;
const DEFAULT_ELEV = 48 * DEG;
const IDLE_MS = 10000;
const SINK_SECONDS = 0.2;

export function createStage(opts = {}) {
  const { canvas, gl, labels, legend } = opts;
  const onHover = typeof opts.onHover === 'function' ? opts.onHover : () => {};
  const onSelect = typeof opts.onSelect === 'function' ? opts.onSelect : () => {};
  const onOpen = typeof opts.onOpen === 'function' ? opts.onOpen : () => {};
  const onScale = typeof opts.onScale === 'function' ? opts.onScale : () => {};

  let disposed = false;

  // --- Renderer ------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl || undefined,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance'
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = false;

  const resources = createResources();

  // --- Scene graph & lights ------------------------------------------------
  const root = new THREE.Scene();
  root.background = new THREE.Color(C.night);
  const fog = new THREE.Fog(C.night, 30, 140);
  root.fog = fog;

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 700);
  camera.position.set(0, 24, 22);

  const hemi = new THREE.HemisphereLight(0xfff8ee, 0x827971, 1.6);
  root.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe7cb, 2.3);
  sun.position.set(-10, 18, 12);
  root.add(sun);
  const LAMP_BASE = 275;
  const lamp = new THREE.PointLight(0xffdcb4, LAMP_BASE, 0, 2);
  lamp.position.set(2.5, 14, 5);
  root.add(lamp);

  // --- Controls ------------------------------------------------------------
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.screenSpacePanning = false;
  controls.minPolarAngle = 20 * DEG;
  controls.maxPolarAngle = 75 * DEG;
  controls.minDistance = 6;
  controls.maxDistance = 200;
  controls.zoomToCursor = true;
  controls.rotateSpeed = 0.85;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.9;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };

  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = !!(mq && mq.matches);
  controls.enableDamping = !reduced;

  // --- State ---------------------------------------------------------------
  let store = null;
  let scene = null;
  let activeKey = '';
  let modelRef = null;
  let modelVersion = 0;
  let hasBuilt = false;
  let sinking = null;
  let camTween = null;
  let sceneMaxFit = 40;
  let lastRows, lastScale;
  let lastSelected = null;
  let lastHoverId = null;
  let legendKey = '';
  let idleUntil = performance.now() + IDLE_MS;
  let loadDriftEnabled = true;
  let contextLost = false;
  let rafId = 0;
  let lastTime = 0;
  let cw = 0;
  let ch = 0;
  let controlsChanged = false;

  const api = {
    renderer,
    items: [],
    sync,
    control,
    dispose
  };

  // --- DOM labels ----------------------------------------------------------
  const labelPool = [];
  let measureCtx = null;
  const widthCache = new Map();

  function textWidth(text) {
    let w = widthCache.get(text);
    if (w === undefined) {
      if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
      measureCtx.font = '500 14px Alegreya, system-ui, sans-serif';
      w = measureCtx.measureText(text).width;
      if (widthCache.size > 800) widthCache.clear();
      widthCache.set(text, w);
    }
    return w;
  }

  function getLabelEl(index) {
    while (labelPool.length <= index) {
      const el = document.createElement('span');
      el.className = 'piece-label';
      el.style.left = '0';
      el.style.top = '0';
      el.style.display = 'none';
      el.style.pointerEvents = 'none';
      if (labels) labels.appendChild(el);
      labelPool.push(el);
    }
    return labelPool[index];
  }

  function hideAllLabels() {
    for (const el of labelPool) {
      if (el.style.display !== 'none') {
        el.style.display = 'none';
        el.className = 'piece-label';
      }
    }
  }

  const _proj = new THREE.Vector3();
  function projectWorld(pos, w, h) {
    _proj.copy(pos).project(camera);
    return { x: (_proj.x * 0.5 + 0.5) * w, y: (-_proj.y * 0.5 + 0.5) * h, z: _proj.z };
  }

  function syncItems() {
    const arr = api.items;
    arr.length = 0;
    if (!scene || !scene.items) return;
    for (const item of scene.items) arr.push(item);
  }

  function updateLabels() {
    if (disposed) return;
    if (scene) {
      camera.updateMatrixWorld();
      const w = cw || canvas.clientWidth || 1;
      const h = ch || canvas.clientHeight || 1;
      if (scene.items) {
        for (const it of scene.items) {
          if (!it.position) { it.x = 0; it.y = 0; it.visible = false; continue; }
          const pr = projectWorld(it.position, w, h);
          it.x = pr.x; it.y = pr.y;
          it.visible = pr.z > -1 && pr.z < 1 && pr.x >= 0 && pr.x <= w && pr.y >= 0 && pr.y <= h;
        }
      }
      if (!labels || scene.kind === 'load') { hideAllLabels(); return; }

      const sel = store?.selected ?? null;
      const hov = store?.hover ?? null;
      const cands = [];
      if (scene.items) {
        for (const it of scene.items) {
          if (it.noLabel) continue;
          const pos = it.labelPosition || it.position;
          if (pos && it.label) cands.push({ id: it.id, pos, label: it.label, priority: it.priority || 0, always: false });
        }
      }
      if (scene.labels) {
        for (const lb of scene.labels) {
          if (!lb || !lb.label || !lb.position) continue;
          cands.push({ id: lb.id ?? null, pos: lb.position, label: lb.label, priority: lb.priority || 0, always: !!lb.always });
        }
      }

      const forced = [];
      const regular = [];
      for (const c of cands) {
        const pr = projectWorld(c.pos, w, h);
        if (pr.z < -1 || pr.z > 1) continue;
        const x = pr.x, y = pr.y;
        if (x < -40 || x > w + 40 || y < -10 || y > h + 40) continue;
        const isForced = c.always || (c.id != null && (c.id === sel || c.id === hov));
        const rawW = textWidth(c.label);
        const mobile = window.innerWidth < 720;
        const maxW = mobile ? 152 : 215;
        const rw = Math.min(maxW, rawW + 16);
        const entry = {
          x: clamp(x, rw / 2 + 12, w - rw / 2 - 12), y: clamp(y, 29, h - 78), label: c.label, id: c.id,
          priority: c.priority,
          distance: camera.position.distanceTo(c.pos),
          w: rw, h: 24,
          rank: (c.id != null && c.id === sel ? 4 : 0) + (c.id != null && c.id === hov ? 2 : 0) + (c.always ? 1 : 0)
        };
        (isForced ? forced : regular).push(entry);
      }

      forced.sort((a, b) => (b.rank - a.rank) || (b.priority - a.priority) || (a.distance - b.distance));
      regular.sort((a, b) => (b.priority - a.priority) || (a.distance - b.distance) || ((a.id ?? 0) - (b.id ?? 0)));

      const mobile = window.innerWidth < 720;
      const cap = Math.max(mobile ? 8 : 24, forced.length);
      const placed = [];
      const chosen = [];
      const overlaps = r => {
        for (const p of placed) {
          if (r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y) return true;
        }
        return false;
      };
      const rectFor = it => ({ x: it.x - it.w / 2 - 3, y: it.y - it.h - 2, w: it.w + 6, h: it.h + 4 });
      for (const it of forced) {
        let r = rectFor(it);
        if (overlaps(r)) {
          it.y += it.y > h / 2 ? -30 : 30;
          r = rectFor(it);
        }
        placed.push(r);
        chosen.push(it);
      }
      for (const it of regular) {
        if (chosen.length >= cap) break;
        const r = rectFor(it);
        if (overlaps(r)) continue;
        placed.push(r);
        chosen.push(it);
      }

      const poolSize = Math.max(chosen.length, labelPool.length);
      for (let i = 0; i < poolSize; i++) {
        if (i >= chosen.length) {
          const el = labelPool[i];
          if (el && el.style.display !== 'none') {
            el.style.display = 'none';
            el.className = 'piece-label';
          }
          continue;
        }
        const it = chosen[i];
        const el = getLabelEl(i);
        if (el.textContent !== it.label) el.textContent = it.label;
        let cls = 'piece-label';
        if (it.id != null && it.id === sel) cls += ' selected';
        if (it.id != null && it.id === hov) cls += ' hover';
        if (el.className !== cls) el.className = cls;
        el.style.display = 'block';
        el.style.transform = `translate3d(${Math.round(it.x)}px, ${Math.round(it.y)}px, 0) translate(-50%, -100%)`;
      }
    } else {
      hideAllLabels();
    }
  }

  // --- Legend --------------------------------------------------------------
  function legendInfoKey(info) {
    if (!info) return 'none';
    return [info.kind, info.scale, info.vmax, info.empty, info.ratio, info.naval].join('|');
  }

  function buildLegend() {
    if (!legend) return;
    const info = scene?.legendInfo?.(store);
    const key = legendInfoKey(info);
    if (key === legendKey) return;
    legendKey = key;
    legend.textContent = '';
    if (!info || info.kind === 'load') return;

    const add = (tag, text, cls) => {
      const el = document.createElement(tag);
      if (text != null) el.textContent = text;
      if (cls) el.className = cls;
      legend.appendChild(el);
      return el;
    };

    if (!info.empty) {
      add('span', '● Attacker', 'legend-attacker');
      add('span', '  ● Defender', 'legend-defender');
      if (info.kind === 'war') add('span', '  ■ Lost (land)', 'legend-ash');
      add('br');
    }
    if (info.kind === 'table' || info.kind === 'war') {
      if (info.kind === 'war' && info.empty) {
        add('span', 'No battles recorded', 'legend-note');
        add('span', ' · ', 'legend-sep');
      }
      if (info.vmax > 0) {
        const linear = info.scale === 'linear';
        const ticks = [0.25, 0.5, 1].map(t => {
          const v = info.vmax * (linear ? t : t * t);
          return fmtCompact(v);
        });
        const metric = info.kind === 'table' ? 'Land casualties' : 'Strength';
        add('span', `${metric}: ${ticks.join(' · ')}`, 'legend-ticks');
        add('span', ' ', 'legend-sep');
        const bSqrt = add('button', '√', 'legend-btn');
        bSqrt.type = 'button';
        bSqrt.dataset.scale = 'sqrt';
        bSqrt.setAttribute('aria-pressed', String(!linear));
        bSqrt.setAttribute('aria-label', 'Square-root height scale');
        const bLin = add('button', 'Linear', 'legend-btn');
        bLin.type = 'button';
        bLin.dataset.scale = 'linear';
        bLin.setAttribute('aria-pressed', String(linear));
        bLin.setAttribute('aria-label', 'Linear height scale');
        add('span', ' ', 'legend-sep');
      }
      add('span', 'Arrangement is not geographic', 'legend-note');
    } else if (info.kind === 'battle') {
      const unit = info.naval ? (info.ratio === 1 ? 'ship' : 'ships') : (info.ratio === 1 ? 'man' : 'men');
      add('span', `1 figure ≈ ${fmtInt(info.ratio)} ${unit} · formation is schematic`, 'legend-ratio');
      add('span', ' · ', 'legend-sep');
      add('span', 'Arrangement is not geographic', 'legend-note');
    }
  }

  function onLegendClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('button[data-scale]') : null;
    if (!btn) return;
    const value = btn.dataset.scale === 'linear' ? 'linear' : 'sqrt';
    resetIdle();
    onScale(value);
    invalidate();
  }
  if (legend) legend.addEventListener('click', onLegendClick);

  // --- Camera helpers ------------------------------------------------------
  function sphericalDir(azim, elev) {
    return new THREE.Vector3(Math.sin(azim) * Math.cos(elev), Math.sin(elev), Math.cos(azim) * Math.cos(elev));
  }

  function getPose() {
    const offset = camera.position.clone().sub(controls.target);
    const distance = Math.max(0.001, offset.length());
    return {
      target: controls.target.clone(),
      distance,
      azimuth: Math.atan2(offset.x, offset.z),
      elevation: Math.asin(clamp(offset.y / distance, -1, 1))
    };
  }

  function clampTarget() {
    if (!scene) return;
    const b = scene.bounds ? scene.bounds() : scene.frameBox(camera.aspect);
    if (!b) return;
    const t = controls.target;
    const pad = 2;
    const nx = clamp(t.x, b.min.x - pad, b.max.x + pad);
    const ny = clamp(t.y, 0, Math.max(6, b.max.y * 0.8));
    const nz = clamp(t.z, b.min.z - pad, b.max.z + pad);
    if (nx !== t.x || ny !== t.y || nz !== t.z) {
      camera.position.x += nx - t.x;
      camera.position.y += ny - t.y;
      camera.position.z += nz - t.z;
      t.set(nx, ny, nz);
    }
  }

  function flyToPose(target, distance, azim, elev, durMs = 700) {
    const dir = sphericalDir(azim, elev);
    const toPos = target.clone().addScaledVector(dir, distance);
    if (reduced || durMs <= 0) {
      camTween = null;
      camera.position.copy(toPos);
      controls.target.copy(target);
      camera.lookAt(target);
      clampTarget();
      invalidate();
      return;
    }
    camTween = {
      t: 0,
      dur: durMs / 1000,
      fromPos: camera.position.clone(),
      toPos,
      fromTarget: controls.target.clone(),
      toTarget: target.clone()
    };
    invalidate();
  }

  function advanceCamTween(dt) {
    if (!camTween) return;
    camTween.t += dt / camTween.dur;
    const k = clamp(camTween.t, 0, 1);
    const e = easeInOutCubic(k);
    camera.position.lerpVectors(camTween.fromPos, camTween.toPos, e);
    controls.target.lerpVectors(camTween.fromTarget, camTween.toTarget, e);
    camera.lookAt(controls.target);
    clampTarget();
    if (k >= 1) {
      camTween = null;
      controls.update();
    }
  }

  function updateMaxDistance() {
    if (!scene) return;
    const fb = scene.frameBox(camera.aspect);
    const d = fitDistance(fb, camera.aspect, 0, DEFAULT_ELEV, FOV, 0.85, Infinity);
    sceneMaxFit = Math.max(8, d);
    controls.maxDistance = Math.max(12, 2.2 * sceneMaxFit);
  }

  function fitPoseForScene() {
    const fb = scene.frameBox(camera.aspect);
    const target = new THREE.Vector3((fb.min.x + fb.max.x) / 2, (fb.min.y + fb.max.y) / 2, (fb.min.z + fb.max.z) / 2);
    const margin = scene.kind === 'load' ? 1.42 : scene.kind === 'battle' ? 1.02 : 0.91;
    const d = fitDistance(fb, camera.aspect, 0, DEFAULT_ELEV, FOV, margin, fb.cap ?? Infinity);
    return { target, distance: clamp(d, 6, Number.isFinite(controls.maxDistance) ? controls.maxDistance : 1000) };
  }

  function initialPoseForScene() {
    const sel = store?.selected;
    if (sel != null && scene && scene.kind !== 'battle' && scene.kind !== 'load') {
      const p = scene.focusFor ? scene.focusFor(sel, camera.aspect) : null;
      if (p) return { target: p.target, distance: clamp(p.distance, 6, controls.maxDistance) };
    }
    return fitPoseForScene();
  }

  function setupSceneCamera(animate) {
    updateMaxDistance();
    const fb = scene.frameBox(camera.aspect);
    const pose = initialPoseForScene();
    const dx = fb.max.x - fb.min.x, dy = fb.max.y - fb.min.y, dz = fb.max.z - fb.min.z;
    const radius = 0.5 * Math.hypot(dx, dy, dz);
    fog.near = Math.max(6, pose.distance * 0.8);
    fog.far = pose.distance + Math.max(radius, 6) * 2.4 + 30;
    lamp.position.set((fb.min.x + fb.max.x) / 2 + 2.5, 14, (fb.min.z + fb.max.z) / 2 + 4);
    if (animate) {
      flyToPose(pose.target, pose.distance, 0, DEFAULT_ELEV, 700);
    } else {
      camTween = null;
      const dir = sphericalDir(0, DEFAULT_ELEV);
      camera.position.copy(pose.target).addScaledVector(dir, pose.distance);
      controls.target.copy(pose.target);
      camera.lookAt(pose.target);
      controls.update();
      clampTarget();
    }
  }

  function focusSelected() {
    if (!scene || store?.selected == null) return;
    if (!scene.focusFor) return;
    const pose = scene.focusFor(store.selected, camera.aspect);
    if (!pose) return;
    flyToPose(pose.target, clamp(pose.distance, 6, controls.maxDistance), 0, DEFAULT_ELEV, 700);
  }

  // --- Controls actions & keys --------------------------------------------
  function resetIdle() { idleUntil = performance.now() + IDLE_MS; }

  function rotateBy(angle) {
    const cur = getPose();
    flyToPose(cur.target, clamp(cur.distance, controls.minDistance, controls.maxDistance), cur.azimuth + angle,
      clamp(cur.elevation, controls.minPolarAngle, controls.maxPolarAngle), 420);
    resetIdle();
  }

  function control(action) {
    if (disposed || !scene) return;
    resetIdle();
    loadDriftEnabled = false;
    if (action === 'rotate') {
      const cur = getPose();
      flyToPose(cur.target, clamp(cur.distance, controls.minDistance, controls.maxDistance),
        cur.azimuth + Math.PI / 4, clamp(cur.elevation, controls.minPolarAngle, controls.maxPolarAngle), 420);
    } else if (action === 'in' || action === 'out') {
      const cur = getPose();
      const d = clamp(cur.distance * (action === 'in' ? 0.8 : 1.25), controls.minDistance, controls.maxDistance);
      flyToPose(cur.target, d, cur.azimuth, clamp(cur.elevation, controls.minPolarAngle, controls.maxPolarAngle), 260);
    } else if (action === 'reset') {
      loadDriftEnabled = true;
      const pose = fitPoseForScene();
      flyToPose(pose.target, pose.distance, 0, DEFAULT_ELEV, 700);
    }
  }

  function onCanvasKey(e) {
    if (disposed || !scene || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      const cur = getPose();
      const step = Math.max(0.6, cur.distance * 0.08);
      const fwd = new THREE.Vector3(-Math.sin(cur.azimuth), 0, -Math.cos(cur.azimuth));
      const right = new THREE.Vector3(Math.cos(cur.azimuth), 0, -Math.sin(cur.azimuth));
      const delta = new THREE.Vector3();
      if (k === 'ArrowLeft') delta.addScaledVector(right, -step);
      else if (k === 'ArrowRight') delta.addScaledVector(right, step);
      else if (k === 'ArrowUp') delta.addScaledVector(fwd, step);
      else delta.addScaledVector(fwd, -step);
      camTween = null;
      controls.target.add(delta);
      camera.position.add(delta);
      clampTarget();
      loadDriftEnabled = false;
      resetIdle();
      e.preventDefault();
      e.stopPropagation();
      invalidate();
    } else if (k === '+' || k === '=') {
      e.preventDefault(); e.stopPropagation(); control('in');
    } else if (k === '-' || k === '_') {
      e.preventDefault(); e.stopPropagation(); control('out');
    } else if (k === 'q' || k === 'Q') {
      e.preventDefault(); e.stopPropagation(); rotateBy(-Math.PI / 4);
    } else if (k === 'e' || k === 'E') {
      e.preventDefault(); e.stopPropagation(); rotateBy(Math.PI / 4);
    } else if (k === '0') {
      e.preventDefault(); e.stopPropagation(); control('reset');
    }
  }

  // --- Picking & pointer ---------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let pointerDown = false;
  const activePointers = new Set();
  let clickPointer = null;
  let hoverPending = null;
  let lastOpenAt = -1e9;

  function pickAt(clientX, clientY) {
    if (!scene || contextLost || sinking || scene.kind === 'battle') return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    if (scene.refreshPickBounds) scene.refreshPickBounds();
    const pickables = scene.pickables;
    if (!pickables || !pickables.length) return null;
    const hits = raycaster.intersectObjects(pickables, false);
    for (const hit of hits) {
      const id = scene.pick(hit.object, hit.instanceId);
      if (id != null) return id;
    }
    return null;
  }

  function onPointerDown(e) {
    resetIdle();
    loadDriftEnabled = false;
    camTween = null;
    if (e.button === 0) {
      controls.mouseButtons.LEFT = e.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    }
    activePointers.add(e.pointerId);
    pointerDown = true;
    if (activePointers.size === 1) {
      clickPointer = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        t: performance.now(),
        button: e.button
      };
    } else {
      clickPointer = null;
    }
    hoverPending = null;
  }

  function onPointerMove(e) {
    if (disposed) return;
    if (pointerDown || activePointers.size > 0) {
      hoverPending = null;
      return;
    }
    if (e.pointerType === 'touch') return;
    hoverPending = { x: e.clientX, y: e.clientY };
    invalidate();
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) pointerDown = false;
    const p = clickPointer;
    if (p && p.id === e.pointerId) {
      clickPointer = null;
      const dt = performance.now() - p.t;
      const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (p.button === 0 && dist <= 6 && dt <= 500) {
        const id = pickAt(e.clientX, e.clientY);
        if (id != null) {
          if ((store?.selected ?? null) === id) {
            lastOpenAt = performance.now();
            onOpen(id);
          } else {
            onSelect(id);
          }
        } else if (scene?.kind !== 'battle' && (store?.selected ?? null) != null) {
          onSelect(null);
        }
      }
    }
    resetIdle();
    invalidate();
  }

  function onPointerCancel(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) pointerDown = false;
    clickPointer = null;
  }

  function onPointerLeave() {
    hoverPending = null;
    if (lastHoverId != null) {
      lastHoverId = null;
      onHover(null);
    }
  }

  function onDblClick(e) {
    if (performance.now() - lastOpenAt < 400) return;
    const id = pickAt(e.clientX, e.clientY);
    if (id == null) return;
    lastOpenAt = performance.now();
    if ((store?.selected ?? null) !== id) onSelect(id);
    else onOpen(id);
  }

  function onContextMenu(e) { e.preventDefault(); }

  function onWheel(e) {
    if (e && e.target && e.target !== canvas) return;
    resetIdle();
    loadDriftEnabled = false;
    camTween = null;
    invalidate();
  }

  function onWindowPointerDown(e) {
    if (e.target !== canvas && !(canvas.contains && canvas.contains(e.target))) return;
    resetIdle();
    loadDriftEnabled = false;
    camTween = null;
    if (e.button === 0) {
      controls.mouseButtons.LEFT = e.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    }
  }

  function onControlsStart() {
    resetIdle();
    loadDriftEnabled = false;
    camTween = null;
  }

  function onWinKeyDown(e) {
    if (e.key === 'Shift') controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
  }
  function onWinKeyUp(e) {
    if (e.key === 'Shift') controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
  }

  function processHover() {
    if (!hoverPending) return;
    const { x, y } = hoverPending;
    hoverPending = null;
    if (pointerDown) return;
    const id = pickAt(x, y);
    if (id !== lastHoverId) {
      lastHoverId = id;
      onHover(id);
    }
  }

  // --- Scene lifecycle -----------------------------------------------------
  function currentKey() {
    if (!store) return 'none';
    const view = store.route?.view || 'load';
    const m = store.model;
    if (view === 'load' || !m) return `load:${modelVersion}`;
    if (view === 'wars') return `wars:${modelVersion}`;
    if (view === 'war') return `war:${modelVersion}:${store.route.w}`;
    if (view === 'battle') return `battle:${modelVersion}:${store.route.w}:${store.route.b}`;
    if (view === 'economy') return `economy:${modelVersion}`;
    return `view:${modelVersion}:${view}`;
  }


  function configureControls(sc) {
    controls.touches = {
      ONE: sc && sc.kind === 'battle' ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN,
      TWO: THREE.TOUCH.DOLLY_ROTATE
    };
  }

  function disposeCurrent() {
    if (!scene) return;
    const old = scene;
    scene = null;
    old.dispose();
    root.remove(old.group);
    activeKey = '';
    lastRows = null;
  }

  function buildCurrent(key, options = {}) {
    activeKey = key;
    resetIdle();
    const view = store?.route?.view || 'load';
    if (view === 'economy' && store && store.model) {
      // Economy is a dormant 2D dashboard: dispose any stale 3D scene and
      // leave the stage empty so leaving it rebuilds the next route cleanly.
      if (scene) disposeCurrent();
      activeKey = key;
      lastRows = store.rows;
      lastScale = store.scale;
      lastSelected = store?.selected ?? null;
      lastHoverId = store?.hover ?? null;
      syncItems();
      hideAllLabels();
      buildLegend();
      invalidate();
      return;
    }
    let sc;
    if (!store || !store.model || view === 'load') {
      sc = createLoadScene(resources);
    } else if (view === 'wars') {
      sc = createWarsScene(resources, { model: store.model, store });
    } else if (view === 'war') {
      const w = store.route.w;
      sc = store.model.wars?.[w] ? createWarScene(resources, { model: store.model, store, w }) : createLoadScene(resources);
    } else if (view === 'battle') {
      const { w, b } = store.route;
      const battle = store.model.wars?.[w]?.battles?.[b];
      sc = battle
        ? createBattleScene(resources, { model: store.model, w, b, portrait: window.innerWidth < 720 })
        : createLoadScene(resources);
    } else {
      sc = createLoadScene(resources);
    }
    scene = sc;
    root.add(sc.group);
    configureControls(sc);
    lastRows = store.rows;
    lastScale = store.scale;
    lastSelected = store?.selected ?? null;
    lastHoverId = store?.hover ?? null;
    syncItems();
    if (sc.highlight) sc.highlight(store?.selected ?? null, store?.hover ?? null, true);
    buildLegend();
    setupSceneCamera(!options.instantCamera && hasBuilt && !reduced);
    if (!reduced && !options.noEntrance && sc.enter) sc.enter();
    hasBuilt = true;
    updateLabels();
    invalidate();
  }

  function updateSceneBounds() {
    if (!scene) return;
    updateMaxDistance();
    clampTarget();
  }

  function updateCurrent() {
    if (!scene) return;
    resetIdle();
    if (store.rows !== lastRows || store.scale !== lastScale) {
      lastRows = store.rows;
      lastScale = store.scale;
      if (scene.kind === 'table' || scene.kind === 'war') {
        scene.layout({
          model: store.model,
          rows: store.rows,
          scale: store.scale,
          warSort: store.warSort,
          sort: store.sort,
          aspect: camera.aspect,
          instant: reduced
        });
      }
      updateSceneBounds();
      buildLegend();
    }
    if (store.hover == null && lastHoverId != null && !pointerDown && !hoverPending) {
      lastHoverId = null;
    }
    if (scene.highlight) scene.highlight(store.selected ?? null, store.hover ?? null, reduced);
    const selNow = store.selected ?? null;
    if (selNow !== lastSelected) {
      lastSelected = selNow;
      if (selNow != null && scene.kind !== 'battle' && scene.kind !== 'load') focusSelected();
      else if (selNow == null) { /* keep camera */ }
    }
    syncItems();
    updateLabels();
    invalidate();
  }

  function startSink(key) {
    if (!scene) { buildCurrent(key); return; }
    if (reduced) {
      disposeCurrent();
      buildCurrent(key);
      return;
    }
    camTween = null;
    sinking = { t: 0, dur: SINK_SECONDS, scene };
    invalidate();
  }

  function finishSink() {
    if (!sinking) return;
    const old = sinking.scene;
    sinking = null;
    if (scene === old) {
      scene = null;
      old.dispose();
      root.remove(old.group);
    }
    buildCurrent(currentKey());
  }

  function rebuildForResize() {
    if (!scene || disposed) return;
    const key = currentKey();
    const view = store?.route?.view || 'load';
    disposeCurrent();
    if (view === 'economy') return;
    buildCurrent(key, { instantCamera: true, noEntrance: true });
  }

  function sync(next) {
    if (disposed) return;
    if (next) store = next;
    if (!store) return;
    if (store.model !== modelRef) {
      modelRef = store.model;
      modelVersion++;
    }
    if ((store.route?.view || 'load') === 'economy') return;
    const key = currentKey();
    if (sinking) {
      if (key === activeKey) {
        // Navigated back to the old level mid-sink: restore it.
        sinking.scene.group.position.y = 0;
        sinking = null;
        updateCurrent();
      } else {
        // Still sinking toward a new level; will build the latest store when done.
      }
      return;
    }
    if (!scene) {
      buildCurrent(key);
      return;
    }
    if (key !== activeKey) {
      startSink(key);
      return;
    }
    updateCurrent();
  }

  // --- Resize --------------------------------------------------------------
  function resize() {
    if (disposed) return;
    const w = canvas.clientWidth || Math.floor(canvas.getBoundingClientRect().width) || 1;
    const h = canvas.clientHeight || Math.floor(canvas.getBoundingClientRect().height) || 1;
    if (w === cw && h === ch) return;
    cw = w;
    ch = h;
    const dpr = w < 720 ? Math.min(window.devicePixelRatio || 1, 1.5) : Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    // Keep the active field clear of the legend on narrow screens.
    const inset = window.innerWidth < 720 && h < window.innerHeight * 0.9 ? Math.min(42, h * 0.12) : 0;
    camera.setViewOffset(w, h, 0, inset, w, h);
    if (scene) {
      if (scene.portrait !== undefined && scene.portrait !== (window.innerWidth < 720) && !sinking) {
        rebuildForResize();
      } else {
        if (!sinking && h > 1) setupSceneCamera(false);
      }
    }
    invalidate();
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  if (ro) ro.observe(canvas);
  window.addEventListener('resize', resize);

  // --- Ambient / render loop ----------------------------------------------
  let ambientT = 0;

  function ambientActive(now) {
    return !disposed && !reduced && !document.hidden && now < idleUntil;
  }

  function invalidate() {
    if (disposed || contextLost || rafId) return;
    rafId = requestAnimationFrame(frame);
  }

  function frame(now) {
    rafId = 0;
    if (disposed || contextLost) return;
    const dt = lastTime ? Math.min(0.05, Math.max(0, (now - lastTime) / 1000)) : 0;
    lastTime = now;
    let busy = false;

    const ambient = ambientActive(now);
    if (ambient) {
      ambientT = now / 1000;
      const flicker = (Math.sin(ambientT * 7.3) + 0.5 * Math.sin(ambientT * 13.7 + 1.3)) * 0.02;
      lamp.intensity = LAMP_BASE * (1 + flicker);
      busy = true;
    } else if (lamp.intensity !== LAMP_BASE) {
      lamp.intensity = LAMP_BASE;
    }

    if (sinking) {
      sinking.t += dt;
      const k = clamp(sinking.t / sinking.dur, 0, 1);
      sinking.scene.group.position.y = -2.6 * easeInOutCubic(k);
      if (k >= 1) finishSink();
      busy = true;
    }

    if (camTween) {
      advanceCamTween(dt);
      busy = true;
    } else if (!sinking) {
      const drifting = scene && scene.kind === 'load' && ambient && loadDriftEnabled;
      if (drifting && scene && !reduced) {
        const pose = fitPoseForScene();
        const azim = 2 * DEG * Math.sin(ambientT * 0.35);
        const dir = sphericalDir(azim, DEFAULT_ELEV);
        camera.position.copy(pose.target).addScaledVector(dir, pose.distance);
        controls.target.copy(pose.target);
        camera.lookAt(pose.target);
        busy = true;
      } else {
        controls.update();
        clampTarget();
        if (controlsChanged) { controlsChanged = false; busy = true; }
      }
    }

    if (hoverPending) processHover();

    if (scene) {
      if (scene.tick(dt, ambient && scene.kind !== 'load')) busy = true;
    }

    renderer.render(root, camera);
    updateLabels();

    if (busy || camTween || sinking) {
      invalidate();
    } else {
      lastTime = 0;
    }
  }

  // --- Visibility & context events ----------------------------------------
  function onVisibility() {
    if (document.hidden) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    } else {
      lastTime = 0;
      resetIdle();
      invalidate();
    }
  }
  document.addEventListener('visibilitychange', onVisibility);

  function onContextLost(e) {
    e.preventDefault();
    contextLost = true;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }
  function onContextRestored() {
    contextLost = false;
    lastTime = 0;
    invalidate();
  }
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  // --- Listeners -----------------------------------------------------------
  canvas.addEventListener('pointerdown', onPointerDown, true);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('dblclick', onDblClick);
  canvas.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('wheel', onWheel, { capture: true, passive: true });
  window.addEventListener('pointerdown', onWindowPointerDown, true);
  canvas.addEventListener('keydown', onCanvasKey);
  window.addEventListener('keydown', onWinKeyDown);
  window.addEventListener('keyup', onWinKeyUp);
  controls.addEventListener('start', onControlsStart);
  controls.addEventListener('change', () => {
    controlsChanged = true;
    if (!disposed) invalidate();
  });
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', applyReduced);
    else if (mq.addListener) mq.addListener(applyReduced);
  }

  function applyReduced() {
    reduced = !!(mq && mq.matches);
    controls.enableDamping = !reduced;
    if (reduced) camTween = null;
    lastTime = 0;
    invalidate();
  }

  // --- Dispose -------------------------------------------------------------
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (ro) ro.disconnect();
    window.removeEventListener('resize', resize);
    canvas.removeEventListener('pointerdown', onPointerDown, true);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('dblclick', onDblClick);
    canvas.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('wheel', onWheel, true);
    window.removeEventListener('pointerdown', onWindowPointerDown, true);
    canvas.removeEventListener('keydown', onCanvasKey);
    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    window.removeEventListener('keydown', onWinKeyDown);
    window.removeEventListener('keyup', onWinKeyUp);
    document.removeEventListener('visibilitychange', onVisibility);
    if (legend) legend.removeEventListener('click', onLegendClick);
    if (mq) {
      if (mq.removeEventListener) mq.removeEventListener('change', applyReduced);
      else if (mq.removeListener) mq.removeListener(applyReduced);
    }
    controls.removeEventListener('start', onControlsStart);
    controls.dispose();
    sinking = null;
    disposeCurrent();
    for (const el of labelPool) el.remove();
    labelPool.length = 0;
    if (legend) legend.textContent = '';
    api.items.length = 0;
    resources.dispose();
    renderer.dispose();
    // A later renderer on this canvas uploads its 3D placeholder textures first.
    if (!gl.isContextLost()) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
  }

  // Initial sizing + one paint of the empty stage; the first sync() builds the view.
  resize();
  invalidate();

  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (disposed) return;
      widthCache.clear();
      updateLabels();
      invalidate();
    }).catch(() => {});
  }

  return api;
}
