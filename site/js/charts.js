// Small SVG chart helpers shared by war and economy panels.
// Every chart is accessible (role img + aria-label) and text-safe.

import { h } from './dom.js';

export const CHART_PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)'];
const NS = 'http://www.w3.org/2000/svg';
let uid = 0;
const nextId = prefix => `${prefix}-${++uid}`;

function s(tag, attrs, children = []) {
  const el = document.createElementNS(NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      el.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child == null) continue;
    el.append(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
  return el;
}

const numberOrZero = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export function lineChart(values, opts = {}) {
  const nums = (Array.isArray(values) ? values : []).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return null;
  const width = opts.width || 320;
  const height = opts.height || 130;
  const padX = 14, padTop = 16, padBottom = 20;
  const min = Math.min(...nums), max = Math.max(...nums);
  const flat = max === min;
  const span = flat ? 1 : max - min;
  const xFor = index => nums.length === 1 ? width / 2 : padX + index / (nums.length - 1) * (width - padX * 2);
  const yFor = value => flat ? padTop + (height - padTop - padBottom) / 2 : padTop + (1 - (value - min) / span) * (height - padTop - padBottom);
  const coords = nums.map((value, index) => ({ x: xFor(index), y: yFor(value) }));
  const base = height - padBottom;
  const points = coords.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `M${coords[0].x.toFixed(1)},${base.toFixed(1)} ` +
    coords.map(({ x, y }) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') +
    ` L${coords.at(-1).x.toFixed(1)},${base.toFixed(1)} Z`;
  const gradient = nextId('chart-fill');
  const format = opts.format || (v => String(v));
  const label = opts.label || 'Line chart';
  const svg = s('svg', {
    class: 'chart-line' + (opts.class ? ' ' + opts.class : ''),
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `${label}: ${nums.map(format).join(' → ')}`,
    focusable: 'false'
  }, [
    s('defs', null, [s('linearGradient', { id: gradient, x1: '0', y1: '0', x2: '0', y2: '1' }, [
      s('stop', { offset: '0', 'stop-color': 'currentColor', 'stop-opacity': '.38' }),
      s('stop', { offset: '1', 'stop-color': 'currentColor', 'stop-opacity': '0' })
    ])]),
    ...[0.25, 0.5, 0.75].map(f => s('line', {
      class: 'chart-grid', x1: padX, x2: width - padX,
      y1: padTop + (height - padTop - padBottom) * f, y2: padTop + (height - padTop - padBottom) * f,
      stroke: 'currentColor', 'stroke-opacity': '.12', 'stroke-dasharray': '3 4'
    })),
    s('line', { class: 'chart-base', x1: padX, x2: width - padX, y1: base, y2: base, stroke: 'currentColor', 'stroke-opacity': '.32' }),
    s('path', { class: 'chart-area', d: area, fill: `url(#${gradient})`, stroke: 'none' }),
    s('polyline', { class: 'chart-line-path', points, fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
    ...coords.map((p, i) => s('circle', { class: 'chart-dot' + (i === coords.length - 1 ? ' is-latest' : ''), cx: p.x, cy: p.y, r: i === coords.length - 1 ? 3.4 : 2.2, fill: 'currentColor' }))
  ]);
  return h('figure', { class: 'chart-figure' },
    opts.title ? h('figcaption', { class: 'chart-title', text: opts.title }) : null,
    svg,
    h('p', { class: 'chart-range muted', text: `${format(min)} → ${format(max)} · latest ${format(nums.at(-1))}` })
  );
}

export function pieChart(items, opts = {}) {
  const clean = (Array.isArray(items) ? items : [])
    .map(item => ({ label: String(item.label ?? '—'), value: numberOrZero(item.value), color: item.color, icon: item.icon ?? null }))
    .filter(item => item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (!clean.length) return null;
  const total = clean.reduce((sum, item) => sum + item.value, 0);
  const size = opts.size || 170;
  const cx = size / 2, cy = size / 2, radius = size / 2 - 13;
  const inner = opts.donut ? radius * 0.56 : 0;
  const format = opts.format || (v => v.toLocaleString('en-US'));
  const arcs = [];
  let angle = -Math.PI / 2;
  clean.forEach((item, index) => {
    const fraction = item.value / total;
    const end = angle + fraction * Math.PI * 2;
    arcs.push({ item, angle, end, fraction, index });
    angle = end;
  });
  const pathFor = ({ angle, end, fraction }) => {
    if (fraction >= 0.999999) {
      const fullOuter = `M${(cx + radius).toFixed(1)},${cy.toFixed(1)} A${radius.toFixed(1)},${radius.toFixed(1)} 0 1 0 ${(cx - radius).toFixed(1)},${cy.toFixed(1)} A${radius.toFixed(1)},${radius.toFixed(1)} 0 1 0 ${(cx + radius).toFixed(1)},${cy.toFixed(1)} Z`;
      if (!inner) return fullOuter;
      const ringHole = `M${(cx + inner).toFixed(1)},${cy.toFixed(1)} A${inner.toFixed(1)},${inner.toFixed(1)} 0 1 0 ${(cx - inner).toFixed(1)},${cy.toFixed(1)} A${inner.toFixed(1)},${inner.toFixed(1)} 0 1 0 ${(cx + inner).toFixed(1)},${cy.toFixed(1)} Z`;
      return fullOuter + ' ' + ringHole;
    }
    const large = end - angle > Math.PI ? 1 : 0;
    const ax = cx + radius * Math.cos(angle), ay = cy + radius * Math.sin(angle);
    const bx = cx + radius * Math.cos(end), by = cy + radius * Math.sin(end);
    if (!inner) {
      return fractionPath(cx, cy, radius, angle, end);
    }
    return `M${ax.toFixed(1)},${ay.toFixed(1)} ` +
      `A${radius.toFixed(1)},${radius.toFixed(1)} 0 ${large} 1 ${bx.toFixed(1)},${by.toFixed(1)} ` +
      `L${(cx + inner * Math.cos(end)).toFixed(1)},${(cy + inner * Math.sin(end)).toFixed(1)} ` +
      `A${inner.toFixed(1)},${inner.toFixed(1)} 0 ${large} 0 ${(cx + inner * Math.cos(angle)).toFixed(1)},${(cy + inner * Math.sin(angle)).toFixed(1)} Z`;
  };
  const label = opts.label || 'Pie chart';
  const legend = clean.map((item, index) => {
    const fraction = item.value / total;
    return h('div', { class: 'chart-legend-row', role: 'listitem' },
      h('span', { class: 'chart-swatch', style: { background: item.color || CHART_PALETTE[index % CHART_PALETTE.length] } }),
      item.icon ? h('span', { class: 'chart-legend-icon' }, item.icon) : null,
      h('span', { class: 'chart-legend-label', text: item.label }),
      h('span', { class: 'chart-legend-value', text: opts.display ? opts.display(item.value, fraction) : `${format(item.value)} · ${Math.round(fraction * 100)}%` })
    );
  });
  const svg = s('svg', {
    class: 'chart-pie' + (opts.donut ? ' is-donut' : '') + (opts.class ? ' ' + opts.class : ''),
    viewBox: `0 0 ${size} ${size}`,
    role: 'img',
    'aria-label': `${label}: ${clean.map(item => `${item.label} ${Math.round(item.value / total * 100)}%`).join(', ')}`,
    focusable: 'false'
  }, [
    s('g', { transform: `rotate(0)` }, arcs.map((arc, index) => s('path', {
      class: 'chart-slice',
      d: inner ? pathFor(arc) : fractionPath(cx, cy, radius, arc.angle, arc.end),
      'fill-rule': inner ? 'evenodd' : null,
      fill: arc.item.color || CHART_PALETTE[index % CHART_PALETTE.length],
      stroke: 'var(--bg)',
      'stroke-width': '1.5'
    }))),
    opts.donut ? s('circle', { cx, cy, r: inner, fill: 'var(--surface)' }) : null
  ]);
  return h('figure', { class: 'chart-figure chart-pie-figure' },
    opts.title ? h('figcaption', { class: 'chart-title', text: opts.title }) : null,
    h('div', { class: 'chart-pie-body' },
      svg,
      opts.donut && opts.center ? h('div', { class: 'chart-center' }, opts.center) : null,
      h('div', { class: 'chart-legend', role: 'list', 'aria-label': label }, legend)
    )
  );
}

function fractionPath(cx, cy, r, start, end) {
  const large = end - start > Math.PI ? 1 : 0;
  const ax = cx + r * Math.cos(start), ay = cy + r * Math.sin(start);
  const bx = cx + r * Math.cos(end), by = cy + r * Math.sin(end);
  return `M${cx.toFixed(1)},${cy.toFixed(1)} L${ax.toFixed(1)},${ay.toFixed(1)} A${r.toFixed(1)},${r.toFixed(1)} 0 ${large} 1 ${bx.toFixed(1)},${by.toFixed(1)} Z`;
}

export function barChart(items, opts = {}) {
  const clean = (Array.isArray(items) ? items : [])
    .map(item => ({ label: String(item.label ?? '—'), value: numberOrZero(item.value), color: item.color }))
    .filter(item => item.value > 0);
  if (!clean.length) return null;
  const max = Math.max(...clean.map(i => i.value));
  const format = opts.format || (v => v.toLocaleString('en-US'));
  const label = opts.label || 'Bar chart';
  const rows = clean.map((item, index) => {
    const pct = max > 0 ? item.value / max : 0;
    return h('div', {
      class: 'chart-bar-row',
      role: 'listitem',
      'aria-label': `${item.label}: ${format(item.value)} (${Math.round(pct * 100)}% of peak)`
    },
      h('span', { class: 'chart-bar-name', title: item.label, text: item.label }),
      h('span', { class: 'chart-bar-track', 'aria-hidden': 'true' },
        h('span', { class: 'chart-bar-fill', style: { width: Math.max(0, Math.min(1, pct)) * 100 + '%', background: item.color || CHART_PALETTE[index % CHART_PALETTE.length] } })
      ),
      h('span', { class: 'chart-bar-value', text: format(item.value) })
    );
  });
  return h('figure', { class: 'chart-figure chart-bars-figure' },
    opts.title ? h('figcaption', { class: 'chart-title', text: opts.title }) : null,
    h('div', { class: 'chart-bars', role: 'list', 'aria-label': label }, rows)
  );
}

export function timelineChart(items, opts = {}) {
  const clean = (Array.isArray(items) ? items : [])
    .map(item => ({ label: String(item.label ?? '—'), value: numberOrZero(item.value) }))
    .filter(item => item.value > 0);
  if (!clean.length) return null;
  const max = Math.max(...clean.map(i => i.value));
  const format = opts.format || (v => v.toLocaleString('en-US'));
  const label = opts.label || 'Time chart';
  const svg = s('svg', {
    class: 'chart-timeline' + (opts.class ? ' ' + opts.class : ''),
    viewBox: `0 0 ${clean.length * 14 + 8} 100`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `${label}: ${clean.map(item => `${item.label} ${format(item.value)}`).join(', ')}`,
    focusable: 'false'
  }, clean.map((item, index) => {
    const height = max > 0 ? Math.max(2, item.value / max * 80) : 0;
    return s('rect', {
      class: 'chart-timeline-bar',
      x: index * 14 + 4,
      y: 88 - height,
      width: 8,
      height,
      fill: CHART_PALETTE[index % CHART_PALETTE.length]
    }, [s('title', null, [`${item.label}: ${format(item.value)}`])]);
  }));
  return h('figure', { class: 'chart-figure chart-timeline-figure' },
    opts.title ? h('figcaption', { class: 'chart-title', text: opts.title }) : null,
    svg,
    h('p', { class: 'chart-range muted', text: `${format(max)} peak · ${clean.length} periods` })
  );
}

export function sparkline(values, label, format = v => String(v)) {
  const nums = (Array.isArray(values) ? values : []).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (nums.length < 2) return null;
  const width = 80, height = 24, pad = 2;
  const min = Math.min(...nums), max = Math.max(...nums);
  const flat = max === min;
  const span = flat ? 1 : max - min;
  const yFor = value => flat ? height / 2 : height - pad - (value - min) / span * (height - pad * 2);
  const coords = nums.map((value, i) => ({ x: pad + i / (nums.length - 1) * (width - pad * 2), y: yFor(value) }));
  const points = coords.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const last = coords.at(-1);
  const desc = `${label}: ${nums.map(format).join(', ')}`;
  return s('svg', {
    class: 'sparkline', viewBox: `0 0 ${width} ${height}`, width, height,
    role: 'img', 'aria-label': desc, focusable: 'false'
  }, [
    s('polyline', { class: 'sparkline-line', points, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linejoin': 'round' }),
    s('circle', { class: 'sparkline-dot', cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: '1.8', fill: 'currentColor' })
  ]);
}
