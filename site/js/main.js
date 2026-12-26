import { buildModel, rowsFor } from './model.js';
import { createPanels } from './views/panels.js';
import { economySection, defaultEconomySort } from './economyModel.js';

const $ = selector => document.querySelector(selector);
const { body } = document;
const canvas = $('canvas');
const parser = window.Vic2Parser;
const controls = ['#choose', '#sample', '#file-input'].map($);
const defaults = { filter: 'all', query: '', hideEmpty: false, sort: 'recorded', warSort: 'recorded', reverse: false, warsReverse: false, battlesReverse: false, scale: 'sqrt', economyQuery: '', economySort: 'price', economyReverse: false, economyTag: '', puirMode: false };
const store = { ...defaults, model: null, fileName: '', route: { view: 'load' }, selected: null, hover: null, rows: [], mode: '3d' };
let stage, loading = false, ready = false, modeRequest = 0;
let economy3d = null, economy3dModule = null, economy3dFailed = false, webgl2Available = null;
try { if (localStorage.getItem('vic2-mode') === '2d') store.mode = '2d'; } catch { /* Storage is optional. */ }
if (new URLSearchParams(location.search).has('debug')) {
  window.__vic2 = { store, get model() { return store.model; }, get stage() { return stage; }, get economy3d() { return economy3d; } };
}
const panels = createPanels({
  ledger: $('#ledger'), dossier: $('#dossier'), change, hover, open, step, select,
  onRender: store => { syncEconomyObservatory(store); },
  onHighlight: store => { economy3d?.update(store); }
});
const announce = message => { $('#live').textContent = message; };
const frame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));

function hasWebGL2() {
  if (webgl2Available !== null) return webgl2Available;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    webgl2Available = !!gl;
    if (gl) gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { webgl2Available = false; }
  return webgl2Available;
}
function destroyEconomy3d() {
  economy3d?.dispose();
  economy3d = null;
}
function setObservatoryNote(slot, text) {
  slot.classList.add('is-fallback');
  const note = slot.querySelector('.econ-observatory-note');
  if (note) note.textContent = text;
}
function economyObservatoryWanted(store) {
  return store.route?.view === 'economy' && store.model?.economy?.available === true && store.mode !== '2d';
}
async function syncEconomyObservatory(store) {
  const wanted = economyObservatoryWanted(store);
  if (!wanted) {
    destroyEconomy3d();
    return;
  }
  const slot = document.querySelector('#economy-dashboard [data-econ-3d-slot]');
  if (!slot) return;
  if (!hasWebGL2()) {
    destroyEconomy3d();
    setObservatoryNote(slot, '3D observatory requires WebGL2 — showing 2D charts below.');
    return;
  }
  if (economy3d) {
    if (economy3d.element.parentNode !== slot) slot.replaceChildren(economy3d.element);
    economy3d.update(store);
    return;
  }
  if (economy3dFailed) {
    setObservatoryNote(slot, '3D observatory could not start — showing 2D charts below.');
    return;
  }
  if (!economy3dModule) {
    economy3dModule = import('./economy3d.js').catch(error => {
      console.warn('3D economy unavailable:', error);
      economy3dFailed = true;
      economy3dModule = null;
      return null;
    });
  }
  const module = await economy3dModule;
  if (!module) {
    const currentSlot = document.querySelector('#economy-dashboard [data-econ-3d-slot]');
    if (currentSlot) setObservatoryNote(currentSlot, '3D observatory could not start — showing 2D charts below.');
    return;
  }
  if (!economyObservatoryWanted(store)) {
    destroyEconomy3d();
    return;
  }
  if (!economy3d) {
    try {
      economy3d = module.createEconomyObservatory({
        onSelect: select,
        onHover: hover,
        onNavigate: section => { location.hash = economySection(section).hash; }
      });
    } catch (error) {
      console.warn('3D economy unavailable:', error);
      economy3dFailed = true;
    }
  }
  const currentSlot = document.querySelector('#economy-dashboard [data-econ-3d-slot]');
  if (!currentSlot || !economy3d) {
    if (currentSlot) setObservatoryNote(currentSlot, '3D observatory could not start — showing 2D charts below.');
    return;
  }
  if (economy3d.element.parentNode !== currentSlot) currentSlot.replaceChildren(economy3d.element);
  economy3d.update(store);
}

function tab(name) {
  body.dataset.tab = name;
  $('#list-tab').setAttribute('aria-pressed', name === 'list');
  $('#details-tab').setAttribute('aria-pressed', name === 'details');
  if (name === 'list' && store.selected != null && store.mode === '3d') {
    $('#ledger [aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  }
}
function sheet(name) {
  body.dataset.sheet = name;
  $('#expand').setAttribute('aria-label', { split: 'Expand list', full: 'Expand table', map: 'Split view' }[name]);
}
function menu(show) {
  $('header').classList.toggle('menu', show);
  $('#more').setAttribute('aria-expanded', show);
}
function highlight() {
  panels.highlight(store);
  if (store.route.view !== 'economy') stage?.sync(store);
}
function hover(id) {
  if (store.hover === id) return;
  store.hover = id;
  highlight();
}
function select(id) {
  store.selected = id;
  if (id != null) {
    const item = store.rows.find(row => row.i === id);
    if (item) announce(`Selected ${item.name}`);
    tab('details');
    if (body.dataset.sheet === 'map') sheet('split');
    $('#dossier').scrollTop = 0;
  }
  highlight();
}
function open(id) {
  if (id == null || store.route.view === 'economy') return;
  location.hash = store.route.view === 'wars' ? `#/war/${id}` : `#/war/${store.route.w}/battle/${id}`;
}
function step(delta) {
  const { view, w, b } = store.route;
  if (view !== 'war' && view !== 'battle') return;
  const isWar = view === 'war';
  const rows = isWar ? rowsFor(store, true) : store.rows;
  const i = rows.findIndex(x => x.i === (isWar ? w : b));
  const next = rows[i + delta];
  if (next) location.hash = isWar ? `#/war/${next.i}` : `#/war/${w}/battle/${next.i}`;
}
function change(patch) {
  Object.assign(store, patch);
  if ('reverse' in patch) {
    if (store.route.view === 'economy') store.economyReverse = patch.reverse;
    else store[store.route.view === 'wars' ? 'warsReverse' : 'battlesReverse'] = patch.reverse;
  }
  if ('economyTag' in patch || 'puirMode' in patch) {
    store.selected = null;
    store.hover = null;
  }
  store.rows = rowsFor(store);
  if (!store.rows.some(row => row.i === store.selected)) store.selected = null;
  store.hover = null;
  panels.render(store);
  if (store.route.view !== 'economy') stage?.sync(store);
}

function parseRoute() {
  const [, level, wi, sublevel, bi] = location.hash.split('/');
  if (!store.model || level === 'load') return { view: 'load' };
  if (level === 'economy') {
    const requested = wi || 'overview';
    const valid = requested === 'overview' || ['rankings', 'prices', 'production', 'pops'].includes(requested);
    return { view: 'economy', section: valid ? requested : 'overview' };
  }
  if (level !== 'war' || !/^\d+$/.test(wi) || !store.model.wars[+wi]) return { view: 'wars' };
  const w = +wi;
  return sublevel === 'battle' && /^\d+$/.test(bi) && store.model.wars[w].battles[+bi]
    ? { view: 'battle', w, b: +bi } : { view: 'war', w };
}
function trail({ view, w, b, section }) {
  const links = [['Save Select', '#/load']];
  if (view === 'economy') {
    links.push(['Economy', '#/economy']);
    if (section && section !== 'overview') {
      const info = economySection(section);
      links.push([info.label, info.hash]);
    }
    return links;
  }
  if (view !== 'load') links.push(['Wars List', '#/wars']);
  if (w != null) links.push([store.model.wars[w].name, `#/war/${w}`]);
  if (b != null) links.push([store.model.wars[w].battles[b].name, `#/war/${w}/battle/${b}`]);
  return links;
}
function up() {
  const parent = trail(store.route).at(-2);
  if (parent) location.hash = parent[1];
}
function renderRoute() {
  const old = store.route;
  const route = parseRoute();
  const links = trail(route);
  const [name, hash] = links.at(-1);
  if (hash !== location.hash) history.replaceState(null, '', hash);
  document.title = `${name} · Vic2 War Cabinet`;
  $('#wars-nav').setAttribute('aria-pressed', ['wars', 'war', 'battle'].includes(route.view) ? 'true' : 'false');
  $('#economy-nav').setAttribute('aria-pressed', route.view === 'economy' ? 'true' : 'false');
  $('#crumbs').replaceChildren();
  for (const [text, href] of links) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = a.title = text;
    if (href === hash) a.setAttribute('aria-current', 'page');
    if (href !== '#/load') {
      const separator = document.createElement('span');
      separator.textContent = '›';
      $('#crumbs').append(separator);
    }
    $('#crumbs').append(a);
  }
  menu(false);
  sheet('split');
  tab(route.view === 'battle' ? 'details' : 'list');
  body.dataset.view = route.view;
  if (route.view === 'economy') body.dataset.economySection = route.section;
  else delete body.dataset.economySection;
  store.route = route;
  if (route.view === 'economy') {
    if (old.view !== 'economy') store.economyTag = store.model?.player || '';
    if (old.view !== 'economy' || old.section !== route.section) {
      store.selected = null;
      store.economyQuery = '';
      store.economySort = defaultEconomySort(route.section);
      store.economyReverse = false;
    }
    store.hover = null;
    store.reverse = store.economyReverse;
  } else {
    store.hover = null;
    store.selected = route.view === 'wars' ? old.w ?? null : route.view === 'war' && old.w === route.w ? old.b ?? null : route.b ?? null;
    store.reverse = route.view === 'wars' ? store.warsReverse : store.battlesReverse;
  }
  const load = route.view === 'load';
  const stageHidden = load || route.view === 'economy';
  canvas.tabIndex = stageHidden ? -1 : 0;
  canvas.setAttribute('aria-label', route.view === 'economy'
    ? 'Economy dashboard'
    : `${name} · interactive 3D ${route.view === 'battle' ? 'army formations' : 'table'}`);
  store.rows = load ? [] : rowsFor(store);
  $('#panels').hidden = load;
  if (!load) {
    $('#panels').scrollTop = $('#dossier').scrollTop = $('#ledger').scrollTop = 0;
    panels.render(store);
    if (store.mode === '2d') $('#panels').scrollTop = 0;
  }
  if (route.view === 'economy') {
    // The economy dashboard owns a separate 3D observatory canvas.
    syncEconomyObservatory(store);
  } else if (old.view === 'economy' && route.view !== 'load' && store.mode === '3d' && !stage) {
    setMode('3d', false);
  } else {
    stage?.sync(store);
  }
  if (route.view === 'load') destroyEconomy3d();
  const heading = $(load ? '#load-title' : '#dossier-title');
  if (heading?.getClientRects().length) heading.focus({ preventScroll: true });
  else $('#list-tab').focus({ preventScroll: true });
}

function modeUI() {
  body.dataset.mode = store.mode;
  $('#table-mode').setAttribute('aria-pressed', store.mode === '3d');
  $('#ledger-mode').setAttribute('aria-pressed', store.mode === '2d');
  menu(false);
  if (store.route.view !== 'load') panels.render(store);
}
function fallback(message) {
  modeRequest++;
  stage?.dispose();
  stage = null;
  store.mode = '2d';
  $('#notice span').textContent = message;
  $('#notice').hidden = false;
  modeUI();
}
async function setMode(mode, persist = true) {
  const request = ++modeRequest;
  $('#notice').hidden = true;
  store.mode = mode;
  modeUI();
  if (mode === '2d') {
    stage?.dispose();
    stage = null;
  } else if (store.route.view === 'economy') {
    if (!hasWebGL2()) return fallback('WebGL2 unavailable. Showing the 2D Ledger.');
  } else if (!stage) {
    try {
      const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
      if (!gl || gl.isContextLost()) return fallback('WebGL2 unavailable. Showing the 2D Ledger.');
      const { createStage } = await import('./stage/stage.js');
      if (request !== modeRequest) return;
      stage = createStage({ canvas, gl, labels: $('#labels'), legend: $('#legend'), onHover: hover,
        onSelect: select, onOpen: open, onScale: scale => { store.scale = scale; if (store.route.view !== 'economy') stage?.sync(store); } });
      if (store.route.view !== 'economy') stage.sync(store);
    } catch (error) {
      console.warn('3D unavailable:', error);
      return fallback('Unable to start 3D. Showing the 2D Ledger.');
    }
  }
  if (persist) {
    try { localStorage.setItem('vic2-mode', mode); } catch { /* Private browsing. */ }
  }
}
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  fallback('3D context lost. Showing the 2D Ledger.');
});

function status(text, kind = '') {
  $('#message').className = kind;
  $('#message').textContent = text;
  for (const element of controls) element.disabled = !ready || loading;
}
const EXAMPLE_FILE = 'mp_Switzerland1907_11_15.v2';
const EXAMPLE_URL = './example.v2.gz';
async function gunzipBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress the example save. Open a local .v2 file instead.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}
async function load(file) {
  if (!ready || loading) return;
  loading = true;
  destroyEconomy3d();
  if (store.route.view !== 'load') location.hash = '#/load';
  const fileName = file?.name ?? EXAMPLE_FILE;
  status(file ? `Reading ${(file.size / 1e6).toFixed(1)} MB…` : 'Fetching example save…', 'reading');
  try {
    const source = file ?? await fetch(EXAMPLE_URL);
    if (!file && !source.ok) throw new Error(`Could not load example save (HTTP ${source.status}).`);
    let bytes = await source.arrayBuffer();
    if (!file) {
      const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
      if (head.length === 2 && head[0] === 0x1f && head[1] === 0x8b) {
        status('Decompressing example save…', 'reading');
        await frame();
        bytes = await gunzipBytes(bytes);
      }
    }
    await frame();
    if (/\.(7z|zip|gz|rar)$/i.test(fileName) || new Uint8Array(bytes, 0, Math.min(4096, bytes.byteLength)).includes(0)) {
      throw new Error('This file is compressed or binary. Extract compressed saves first and choose a plain-text .v2 file.');
    }
    status('Parsing…', 'reading');
    await frame();
    const start = performance.now();
    const model = buildModel(parser.parseSaveBytes(bytes));
    if (!model.wars.length && !model.date) throw new Error('Not a Victoria II save. Choose a plain-text .v2 file. Compressed saves must be extracted first.');
    const ms = Math.round(performance.now() - start);
    Object.assign(store, defaults, { model, fileName, route: { view: 'load' }, selected: null, hover: null });
    const summary = `${fileName} · ${model.totals.wars} wars · ${model.totals.battles} battles · ${ms} ms`;
    $('#summary').textContent = summary;
    $('#save-info').textContent = [model.player, model.date === '1.1.1' ? 'Unknown' : parser.formatDate(model.date)].filter(Boolean).join(' · ');
    $('#resume').textContent = `Return to ${fileName}`;
    $('#resume').hidden = false;
    loading = false;
    status('');
    announce(summary);
    if (location.hash === '#/wars') renderRoute();
    else location.hash = '#/wars';
  } catch (error) {
    loading = false;
    location.hash = '#/load';
    status(error.message, 'error');
  }
}
$('#file-input').onchange = event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) load(file);
};
$('#choose').onclick = () => $('#file-input').click();
$('#sample').onclick = () => load();
window.addEventListener('dragover', event => {
  event.preventDefault();
  if (event.dataTransfer.types.includes('Files')) body.classList.add('dragging');
});
window.addEventListener('dragleave', event => { if (!event.relatedTarget) body.classList.remove('dragging'); });
window.addEventListener('drop', event => {
  event.preventDefault();
  body.classList.remove('dragging');
  if (event.dataTransfer.files[0]) load(event.dataTransfer.files[0]);
});
$('#table-mode').onclick = $('#restore').onclick = () => setMode('3d');
$('#ledger-mode').onclick = () => setMode('2d');
$('#wars-nav').onclick = () => { menu(false); location.hash = '#/wars'; };
$('#economy-nav').onclick = () => { menu(false); location.hash = '#/economy'; };
$('#back').onclick = up;
$('#open-save').onclick = () => { menu(false); location.hash = '#/load'; };
$('#more').onclick = () => menu(!$('header').classList.contains('menu'));
$('#list-tab').onclick = () => tab('list');
$('#details-tab').onclick = () => tab('details');
$('#expand').onclick = () => sheet({ split: 'full', full: 'map', map: 'split' }[body.dataset.sheet]);
$('#help').onclick = () => { menu(false); $('dialog').showModal(); };
$('#camctl').onclick = event => { if (event.target.dataset.action) stage?.control(event.target.dataset.action); };
window.addEventListener('pointerdown', event => { if (!event.target.closest('header')) menu(false); });
window.addEventListener('keydown', event => {
  if (event.defaultPrevented || $('dialog').open || event.metaKey || event.ctrlKey || event.altKey || event.target.matches('input,select,textarea,[contenteditable]')) return;
  switch (event.key) {
    case '?': $('#help').click(); break;
    case 'Escape': $('header').classList.contains('menu') ? menu(false) : up(); break;
    case '[': step(-1); break;
    case ']': step(1); break;
    case '/':
      if (store.route.view === 'economy') {
        tab('list');
        $('#econ-search')?.focus();
        break;
      }
      if (store.route.view !== 'wars') return;
      tab('list');
      $('#search')?.focus();
      break;
    case 'Enter':
      if (event.target.closest('button,a') || store.route.view === 'battle' || store.route.view === 'economy') return;
      open(store.selected);
      break;
    default: return;
  }
  event.preventDefault();
});
window.addEventListener('hashchange', renderRoute);
renderRoute();
setMode(store.mode, false);
status('Preparing analyzer…', 'reading');
try {
  await parser.init?.();
  ready = true;
  status('');
} catch (error) {
  status(`Could not start the save parser: ${error.message}. Reload to try again.`, 'error');
}
