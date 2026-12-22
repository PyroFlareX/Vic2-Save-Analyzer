// DOM helpers and view-model formatting shared by the panel views.
// Everything is built with textContent/createElement; save strings are never
// parsed as HTML.

export function append(el, child) {
  if (child == null || child === false || child === true) return;
  if (Array.isArray(child)) {
    for (const c of child) append(el, c);
    return;
  }
  el.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
}

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  let deferredValue = null;
  let hasValue = false;
  if (props) {
    for (const key of Object.keys(props)) {
      const v = props[key];
      if (v == null || v === false) continue;
      if (key === 'class' || key === 'className') {
        el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v);
      } else if (key === 'text') {
        el.textContent = String(v);
      } else if (key === 'style') {
        if (typeof v === 'string') el.setAttribute('style', v);
        else {
          for (const sk of Object.keys(v)) {
            if (v[sk] == null) continue;
            if (sk.startsWith('--')) el.style.setProperty(sk, String(v[sk]));
            else el.style.setProperty(sk.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), String(v[sk]));
          }
        }
      } else if (key === 'value') {
        deferredValue = v;
        hasValue = true;
      } else if (key === 'checked') {
        el.checked = !!v;
      } else if (key === 'disabled') {
        el.disabled = !!v;
      } else if (key === 'hidden') {
        el.hidden = !!v;
      } else if (key === 'tabindex' || key === 'tabIndex') {
        el.tabIndex = Number(v);
      } else if (key.startsWith('on') && typeof v === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), v);
      } else {
        el.setAttribute(key, v === true ? '' : String(v));
      }
    }
  }
  for (const child of children) append(el, child);
  if (hasValue) el.value = deferredValue;
  return el;
}

export function fmtNumber(n) {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return '0';
  return v.toLocaleString('en-US');
}

export function fmtPct(frac) {
  return Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
}

export function dateLabel(raw) {
  const s = raw.trim();
  if (!s || s === '1.1.1') return 'Unknown';
  return globalThis.Vic2Parser.formatDate(s);
}

export function statusLabel(kind) {
  return kind === 'active' ? 'Active' : 'Previous';
}

// Shares are only defined when at least one side has casualties.
export function splitWidths(a, d) {
  const x = Math.max(0, a);
  const y = Math.max(0, d);
  const total = x + y;
  if (!(total > 0)) return [0, 0];
  return [x / total * 100, y / total * 100];
}

export function splitBar(a, d, opts) {
  const o = opts || {};
  const [pa, pd] = splitWidths(a, d);
  const cls = ['split-bar'];
  if (o.class) cls.push(o.class);
  if (!(a + d > 0)) cls.push('is-empty');
  const label = o.label || `Attacker casualties ${fmtNumber(a)}, defender casualties ${fmtNumber(d)}`;
  return h('span', { class: cls.join(' '), role: 'img', 'aria-label': label },
    h('span', { class: 'split-att', style: { width: pa.toFixed(2) + '%' } }),
    h('span', { class: 'split-def', style: { width: pd.toFixed(2) + '%' } })
  );
}

export function battleTitle(vm) {
  const name = vm.name;
  if (name === '(unnamed battle)') return 'Unnamed battle';
  return /^battle\b/i.test(name) ? name : 'Battle of ' + name;
}

export function sideCountry(side) {
  const s = side.country.trim();
  return s || '—';
}

export function winnerTag(vm) {
  const b = vm.battle;
  const att = b.attacker.country.trim();
  const def = b.defender.country.trim();
  return b.attackerWon ? (att || 'Attacker') : (def || 'Defender');
}

export function provinceLabel(location) {
  return location ? 'province ' + location : '';
}

// The selected row at the current level. On the battle route the current
// battle is always the highlighted sibling.
export function effectiveSelected(store) {
  return store.route.view === 'battle' ? store.route.b : store.selected;
}
