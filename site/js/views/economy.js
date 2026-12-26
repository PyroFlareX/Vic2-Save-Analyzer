// Economy dashboard (ledger side) and dossier for the #/economy route.
// Every element is built with the DOM helpers; no HTML strings.

import { h } from '../dom.js';
import {
  ECONOMY_SECTIONS, economySection, economySortOptions, defaultEconomySort,
  economyForStore, economyTags,
  focusLabel,
  fmtMoney, fmtPrice, fmtQty, fmtPct, fmtSignedPrice, fmtSignedPct
} from '../economyModel.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs, children = []) {
  const el = document.createElementNS(SVG_NS, tag);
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

function numberLine(history) {
  if (!Array.isArray(history)) return [];
  return history.filter(value => typeof value === 'number' && Number.isFinite(value));
}

let chartUid = 0;
function nextChartId(prefix) {
  chartUid += 1;
  return `${prefix}-${chartUid}`;
}

function sparkline(history, label) {
  const values = numberLine(history);
  if (values.length < 2) return null;
  const width = 80, height = 24, pad = 2;
  const min = Math.min(...values), max = Math.max(...values);
  const flat = max === min;
  const span = flat ? 1 : max - min;
  const yFor = value => flat ? height / 2 : height - pad - ((value - min) / span) * (height - pad * 2);
  const coords = values.map((value, index) => ({
    x: pad + (index / (values.length - 1)) * (width - pad * 2),
    y: yFor(value)
  }));
  const points = coords.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `M${coords[0].x.toFixed(1)},${(height - pad).toFixed(1)} ` +
    coords.map(({ x, y }) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') +
    ` L${coords[coords.length - 1].x.toFixed(1)},${(height - pad).toFixed(1)} Z`;
  const last = coords[coords.length - 1];
  const gradientId = nextChartId('spark-fill');
  const desc = `${label}: ${values.map(value => fmtPrice(value)).join(', ')}`;
  return svgEl('svg', {
    class: 'sparkline',
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: 'img',
    'aria-label': desc,
    focusable: 'false'
  }, [
    svgEl('defs', null, [
      svgEl('linearGradient', { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' }, [
        svgEl('stop', { offset: '0', 'stop-color': 'currentColor', 'stop-opacity': '.42' }),
        svgEl('stop', { offset: '1', 'stop-color': 'currentColor', 'stop-opacity': '0' })
      ])
    ]),
    svgEl('path', { class: 'sparkline-area', d: area, fill: `url(#${gradientId})`, stroke: 'none' }),
    svgEl('polyline', {
      class: 'sparkline-line',
      points,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round'
    }),
    svgEl('circle', { class: 'sparkline-dot', cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: '1.7', fill: 'currentColor' })
  ]);
}

function historyChart(history, label) {
  const values = numberLine(history);
  if (values.length < 1) return null;
  const width = 320, height = 150, padX = 14, padTop = 16, padBottom = 22;
  const min = Math.min(...values), max = Math.max(...values);
  const flat = max === min;
  const span = flat ? 1 : max - min;
  const xFor = index => values.length === 1
    ? width / 2
    : padX + (index / (values.length - 1)) * (width - padX * 2);
  const yFor = value => flat
    ? padTop + (height - padTop - padBottom) / 2
    : padTop + (1 - (value - min) / span) * (height - padTop - padBottom);
  const coords = values.map((value, index) => ({ x: xFor(index), y: yFor(value) }));
  const points = coords.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const baseY = height - padBottom;
  const area = `M${coords[0].x.toFixed(1)},${baseY.toFixed(1)} ` +
    coords.map(({ x, y }) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') +
    ` L${coords[coords.length - 1].x.toFixed(1)},${baseY.toFixed(1)} Z`;
  const gradientId = nextChartId('econ-area');
  const desc = `${label}: ${values.map(value => fmtPrice(value)).join(' → ')}`;
  const children = [
    svgEl('defs', null, [
      svgEl('linearGradient', { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' }, [
        svgEl('stop', { offset: '0', 'stop-color': 'currentColor', 'stop-opacity': '.46' }),
        svgEl('stop', { offset: '1', 'stop-color': 'currentColor', 'stop-opacity': '0' })
      ])
    ]),
    ...['0.25', '0.5', '0.75'].map(frac => svgEl('line', {
      class: 'econ-chart-grid',
      x1: padX, x2: width - padX,
      y1: (padTop + (height - padTop - padBottom) * Number(frac)).toFixed(1),
      y2: (padTop + (height - padTop - padBottom) * Number(frac)).toFixed(1),
      stroke: 'currentColor', 'stroke-opacity': '.12', 'stroke-dasharray': '3 4'
    })),
    svgEl('line', {
      class: 'econ-chart-base',
      x1: padX, x2: width - padX,
      y1: baseY, y2: baseY,
      stroke: 'currentColor', 'stroke-opacity': '.35'
    }),
    svgEl('path', { class: 'econ-chart-area', d: area, fill: `url(#${gradientId})`, stroke: 'none' }),
    svgEl('polyline', {
      class: 'econ-chart-line',
      points,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round'
    }),
    ...coords.map(({ x, y }, index) => svgEl('circle', {
      class: 'econ-chart-dot' + (index === coords.length - 1 ? ' is-latest' : ''),
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: index === coords.length - 1 ? '3.6' : '2.6',
      fill: 'currentColor'
    }))
  ];
  if (values.length > 1) {
    children.push(
      svgEl('text', { class: 'econ-chart-label', x: padX, y: 11 }, [fmtPrice(max)]),
      svgEl('text', { class: 'econ-chart-label', x: width - padX, y: height - 5, 'text-anchor': 'end' }, [fmtPrice(min)])
    );
  }
  const svg = svgEl('svg', {
    class: 'econ-chart',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': desc,
    focusable: 'false'
  }, children);
  const range = h('p', { class: 'chart-range muted' },
    `Low ${fmtPrice(min)} · High ${fmtPrice(max)} · Latest ${fmtPrice(values[values.length - 1])}`
  );
  return h('figure', { class: 'econ-figure' }, svg, range);
}

function sortedPriceRows(economy) {
  return (economy.market?.prices ?? []).slice().sort((a, b) =>
    Math.abs(b.changePct) - Math.abs(a.changePct) || a.i - b.i);
}

function signedChange(value) {
  return fmtSignedPrice(value);
}

function rowClass(base, extra, selected, hovered) {
  return [base, extra, selected ? 'is-selected' : '', hovered ? 'is-hover' : '']
    .filter(Boolean).join(' ');
}

function attachRowEvents(container, api) {
  container.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    const cur = event.target?.closest?.('button.row');
    if (!cur || !container.contains(cur)) return;
    let target;
    if (key === 'ArrowDown') target = cur.nextElementSibling;
    else if (key === 'ArrowUp') target = cur.previousElementSibling;
    else target = key === 'Home' ? container.firstElementChild : container.lastElementChild;
    if (!target || target === cur) return;
    event.preventDefault();
    cur.tabIndex = -1;
    target.tabIndex = 0;
    target.focus();
    api.hover(Number(target.getAttribute('data-row-id')));
  });
  container.addEventListener('mouseleave', () => api.hover(null));
  container.addEventListener('focusout', event => {
    if (!container.contains(event.relatedTarget)) api.hover(null);
  });
}

function sectionTotal(economy, section) {
  if (section === 'prices') return economy.market?.prices?.length ?? 0;
  if (section === 'production') {
    return (economy.production?.rgo?.byGood?.length ?? 0) +
      (economy.production?.factories?.byType?.length ?? 0);
  }
  if (section === 'pops') return economy.pops?.types?.length ?? 0;
  return 0;
}

function econRowButton(row, section, stopId, selected, hovered, api) {
  const cls = rowClass('row econ-row econ-row-' + section, null, row.i === selected, row.i === hovered);
  let top;
  let bottom;
  if (section === 'prices') {
    const trend = row.change > 0 ? 'is-up' : row.change < 0 ? 'is-down' : '';
    top = h('span', { class: 'row-top' },
      h('span', { class: 'row-name-wrap' }, h('span', { class: 'row-name', text: row.label })),
      h('span', { class: 'row-num', text: fmtPrice(row.price) })
    );
    bottom = h('span', { class: 'row-bottom' },
      h('span', { class: 'econ-change ' + trend, text: `${signedChange(row.change)} (${fmtSignedPct(row.changePct)})` }),
      h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
      h('span', { text: `Supply ${fmtQty(row.supply)}` }),
      h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
      h('span', { text: `World pool ${fmtQty(row.worldPool)}` }),
      sparkline(row.history, `${row.label} price history`)
    );
  } else if (section === 'production') {
    const kind = row.kind === 'rgo' ? 'RGO' : 'Factory';
    const detail = row.kind === 'rgo'
      ? (row.provinces?.length ? row.provinces.join(', ') : '—')
      : `${fmtQty(row.levels)} ${row.levels === 1 ? 'level' : 'levels'} · ${fmtQty(row.count)} ${row.count === 1 ? 'building' : 'buildings'}`;
    top = h('span', { class: 'row-top' },
      h('span', { class: 'row-name-wrap' },
        h('span', { class: 'econ-kind econ-kind-' + row.kind, text: kind }),
        h('span', { class: 'row-name', text: row.name })
      ),
      h('span', { class: 'row-num', text: fmtMoney(row.income) })
    );
    bottom = h('span', { class: 'row-bottom' },
      h('span', { text: `${fmtQty(row.workers)} workers` }),
      h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
      h('span', { class: 'row-tags', title: detail, text: detail })
    );
  } else {
    const share = Math.max(0, Math.min(1, row.share));
    top = h('span', { class: 'row-top' },
      h('span', { class: 'row-name-wrap' }, h('span', { class: 'row-name', text: row.name })),
      h('span', { class: 'row-num', text: fmtQty(row.population) })
    );
    bottom = h('span', { class: 'row-bottom' },
      h('span', {
        class: 'econ-share-bar',
        role: 'img',
        'aria-label': `${row.name} share ${fmtPct(share)}`
      }, h('span', { class: 'econ-share-fill', style: { width: (share * 100).toFixed(1) + '%' } })),
      h('span', { text: fmtPct(share) }),
      h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
      h('span', { text: `Literacy ${fmtPct(row.literacy)}` }),
      h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
      h('span', { text: `Money ${fmtMoney(row.money)}` })
    );
  }
  return h('button', {
    type: 'button',
    class: cls,
    'data-row-id': row.i,
    tabindex: row.i === stopId ? 0 : -1,
    'aria-current': row.i === selected ? 'true' : null,
    onmouseenter: () => api.hover(row.i),
    onclick: () => api.select(row.i)
  }, top, bottom);
}

function economyToolbar(store, api, section, economy) {
  const options = economySortOptions(section);
  const current = options.some(option => option.value === store.economySort)
    ? store.economySort
    : defaultEconomySort(section);
  const search = h('input', {
    id: 'econ-search',
    type: 'search',
    class: 'search-input',
    'data-fk': 'econ-search',
    placeholder: section === 'prices' ? 'Search goods'
      : section === 'production' ? 'Search production'
        : 'Search population',
    'aria-label': 'Search ' + economySection(section).label.toLowerCase(),
    autocomplete: 'off',
    spellcheck: 'false',
    value: store.economyQuery || '',
    oninput: event => api.change({ economyQuery: event.target.value })
  });
  const select = h('select', {
    id: 'econ-sort',
    'data-fk': 'econ-sort',
    'aria-label': 'Sort ' + economySection(section).label.toLowerCase(),
    value: current,
    onchange: event => api.change({ economySort: event.target.value })
  }, options.map(option => h('option', { value: option.value, text: option.label })));
  const reverse = h('button', {
    type: 'button',
    id: 'econ-reverse',
    'data-fk': 'econ-reverse',
    class: 'btn-ghost',
    'aria-pressed': store.economyReverse ? 'true' : 'false',
    'aria-label': 'Reverse sort order',
    onclick: () => api.change({ economyReverse: !store.economyReverse }),
    text: 'Reverse'
  });
  const count = h('span', {
    id: 'econ-count',
    class: 'ledger-count muted',
    text: `${fmtQty(store.rows.length)} of ${fmtQty(sectionTotal(economy, section))}`
  });
  return h('div', { class: 'toolbar' },
    search,
    h('div', { class: 'toolbar-row' },
      h('label', { class: 'field' },
        h('span', { class: 'field-label', text: 'Sort' }),
        select
      ),
      reverse,
      count
    )
  );
}

function sectionEmpty(message) {
  return h('div', { class: 'empty-state' }, h('p', { text: message }));
}

function provincesTable(provinces) {
  if (!provinces.length) return null;
  return h('section', { class: 'econ-section', 'aria-label': 'Provinces' },
    h('h3', { class: 'eyebrow', text: 'Provinces' }),
    h('div', { class: 'table-scroll' },
      h('table', { class: 'data-table econ-province-table' },
        h('thead', null,
          h('tr', null,
            h('th', { text: 'Province' }),
            h('th', { class: 'num', text: 'Population' }),
            h('th', { class: 'num', text: 'Literacy' }),
            h('th', { text: 'RGO' })
          )
        ),
        h('tbody', null, provinces.map(province => h('tr', null,
          h('td', { class: 'cell-name', text: province.name }),
          h('td', { class: 'num', text: fmtQty(province.population) }),
          h('td', { class: 'num', text: fmtPct(province.literacy) }),
          h('td', { text: province.rgoLabel ? `${province.rgoLabel} · ${fmtMoney(province.rgoIncome)}` : '—' })
        )))
      )
    )
  );
}

function provincesList(provinces) {
  if (!provinces.length) return null;
  return h('section', { class: 'econ-section', 'aria-label': 'Provinces' },
    h('h3', { class: 'eyebrow', text: 'Provinces' }),
    h('div', { class: 'ledger-list', role: 'list', 'aria-label': 'Provinces' },
      provinces.map((province, index) => {
        const population = fmtQty(province.population);
        const rgo = province.rgoLabel
          ? `RGO ${province.rgoLabel} · ${fmtMoney(province.rgoIncome)}`
          : 'RGO —';
        return h('div', {
          class: 'ledger-item',
          role: 'listitem',
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '3px',
            padding: '8px 0',
            borderTop: index === 0 ? null : '1px solid var(--line)'
          }
        },
          h('div', { class: 'row-top' },
            h('div', { class: 'row-name-wrap' },
              h('span', { class: 'row-name', text: province.name })
            ),
            h('span', {
              class: 'row-num',
              title: `${population} population`,
              text: population
            })
          ),
          h('div', {
            class: 'econ-detail-line',
            text: `${fmtPct(province.literacy)} literacy · ${rgo}`
          })
        );
      })
    )
  );
}

function budgetSection(country) {
  if (!country) return null;
  const bars = (items, kind) => h('div', { class: 'econ-bars', role: 'list', 'aria-label': kind },
    items.map(item => h('div', {
      class: 'econ-bar',
      role: 'listitem',
      'aria-label': `${item.label}: ${fmtMoney(item.value)} (${fmtPct(item.share)} of ${kind})`
    },
      h('span', { class: 'econ-bar-label', title: item.label, text: item.label }),
      h('span', { class: 'econ-bar-track', 'aria-hidden': 'true' },
        h('span', { class: 'econ-bar-fill', style: { width: Math.max(0, Math.min(1, item.share)) * 100 + '%' } })
      ),
      h('span', { class: 'econ-bar-val', text: fmtMoney(item.value) })
    ))
  );
  return h('section', { class: 'econ-section' },
    h('h3', { class: 'eyebrow', text: 'Budget' }),
    h('p', { class: 'total-line muted', text: `Income ${fmtMoney(country.incomeTotal)} · Expenses ${fmtMoney(country.expenseTotal)} · Balance ${fmtMoney(country.balance)}` }),
    h('h4', { class: 'econ-subhead', text: `Income ${fmtMoney(country.incomeTotal)}` }),
    bars(country.incomeBreakdown, 'income'),
    h('h4', { class: 'econ-subhead', text: `Expenses ${fmtMoney(country.expenseTotal)}` }),
    bars(country.expenseBreakdown, 'expenses')
  );
}

function populationBars(pops) {
  if (!pops || !pops.types.length) return null;
  return h('section', { class: 'econ-section' },
    h('h3', { class: 'eyebrow', text: 'Population classes' }),
    h('div', { class: 'econ-bars', role: 'list', 'aria-label': 'Population classes' },
      pops.types.map(type => h('div', {
        class: 'econ-bar',
        role: 'listitem',
        'aria-label': `${type.label}: ${fmtQty(type.population)} (${fmtPct(type.share)})`
      },
        h('span', { class: 'econ-bar-label', title: type.label, text: type.label }),
        h('span', { class: 'econ-bar-track', 'aria-hidden': 'true' },
          h('span', { class: 'econ-bar-fill', style: { width: Math.max(0, Math.min(1, type.share)) * 100 + '%' } })
        ),
        h('span', { class: 'econ-bar-val', text: fmtQty(type.population) })
      ))
    )
  );
}

function moversSection(economy) {
  const prices = sortedPriceRows(economy).slice(0, 5);
  if (!prices.length) return null;
  return h('section', { class: 'econ-section' },
    h('h3', { class: 'eyebrow', text: 'Top market movers' }),
    h('div', { class: 'econ-movers', role: 'list', 'aria-label': 'Top market movers' },
      prices.map(price => {
        const trend = price.change > 0 ? 'is-up' : price.change < 0 ? 'is-down' : '';
        return h('div', { class: 'econ-mover', role: 'listitem' },
          h('span', { class: 'econ-mover-name', text: price.label }),
          h('span', { class: 'econ-mover-price', text: fmtPrice(price.price) }),
          h('span', { class: 'econ-change ' + trend, text: `${signedChange(price.change)} (${fmtSignedPct(price.changePct)})` }),
          sparkline(price.history, `${price.label} price history`)
        );
      })
    )
  );
}

function productionMix(production) {
  if (!production) return null;
  const rows = [];
  for (const good of production.rgo?.byGood ?? []) {
    rows.push({ label: `RGO · ${good.label}`, income: good.income });
  }
  for (const factory of production.factories?.byType ?? []) {
    rows.push({ label: `Factory · ${factory.label}`, income: factory.income });
  }
  rows.push({ label: 'Artisans', income: production.artisans?.productionIncome ?? 0 });
  const total = rows.reduce((sum, item) => sum + Math.max(0, item.income), 0);
  return h('section', { class: 'econ-section' },
    h('h3', { class: 'eyebrow', text: 'Production mix' }),
    h('div', { class: 'econ-bars', role: 'list', 'aria-label': 'Production mix' },
      rows.map(item => {
        const share = total > 0 ? Math.max(0, item.income) / total : 0;
        return h('div', {
          class: 'econ-bar',
          role: 'listitem',
          'aria-label': `${item.label}: ${fmtMoney(item.income)} (${fmtPct(share)})`
        },
          h('span', { class: 'econ-bar-label', title: item.label, text: item.label }),
          h('span', { class: 'econ-bar-track', 'aria-hidden': 'true' },
            h('span', { class: 'econ-bar-fill', style: { width: (share * 100).toFixed(1) + '%' } })
          ),
          h('span', { class: 'econ-bar-val', text: fmtMoney(item.income) })
        );
      })
    )
  );
}

function treasuryDetails(country) {
  if (!country) return null;
  const parts = [];
  const stockpile = country.stockpile ?? [];
  const trade = country.trade ?? [];
  const focus = country.nationalFocus ?? [];
  if (stockpile.length) {
    parts.push(h('p', { class: 'econ-detail-line' },
      h('span', { class: 'field-label', text: 'Stockpile ' }),
      stockpile.map(item => `${item.label} ${fmtQty(item.amount)}`).join(' · ')
    ));
  }
  if (trade.length) {
    parts.push(h('p', { class: 'econ-detail-line' },
      h('span', { class: 'field-label', text: 'Trade ' }),
      trade.map(item => `${item.label} limit ${fmtQty(item.limit)}${item.buy ? ' (buy)' : ''}`).join(' · ')
    ));
  }
  if (focus.length) {
    parts.push(h('p', { class: 'econ-detail-line' },
      h('span', { class: 'field-label', text: 'National focus ' }),
      focus.map(item => `${focusLabel(item.focus)}${item.count > 1 ? ' ×' + fmtQty(item.count) : ''}`).join(' · ')
    ));
  }
  parts.push(h('p', { class: 'econ-detail-line' },
    h('span', { class: 'field-label', text: 'Tax rates ' }),
    `Poor ${fmtPct(country.taxRates.poor)} · Middle ${fmtPct(country.taxRates.middle)} · Rich ${fmtPct(country.taxRates.rich)} · Tariffs ${fmtPct(country.taxRates.tariffs)}`
  ));
  parts.push(h('p', { class: 'econ-detail-line' },
    h('span', { class: 'field-label', text: 'States ' }),
    `${fmtQty(country.stateCount)} · Savings ${fmtMoney(country.stateSavings)} · Interest ${fmtMoney(country.stateInterest)}`
  ));
  return h('section', { class: 'econ-section' },
    h('h3', { class: 'eyebrow', text: 'Treasury details' }),
    parts
  );
}

function kpiCard(label, value, sub) {
  return h('div', { class: 'econ-card', role: 'listitem' },
    h('span', { class: 'eyebrow', text: label }),
    h('b', { class: 'econ-card-val', text: value }),
    sub ? h('span', { class: 'econ-card-sub', text: sub }) : null
  );
}

function observatorySlot(section) {
  return h('div', {
    class: 'econ-observatory-slot',
    'data-econ-3d-slot': '',
    'data-section': section
  },
    h('div', { class: 'econ-observatory-placeholder' },
      h('span', { class: 'eyebrow', text: '3D Observatory' }),
      h('p', { class: 'econ-observatory-note', text: 'Raising the interactive 3D observatory…' })
    )
  );
}

function overviewDashboard(economy) {
  const { country, pops, production, market } = economy;
  const cards = h('div', { class: 'econ-cards', id: 'econ-cards', role: 'list', 'aria-label': 'Economy summary' },
    kpiCard('Treasury', country ? fmtMoney(country.money) : '—',
      country ? `Balance ${fmtMoney(country.balance)} · States ${fmtQty(country.stateCount)}` : 'No treasury data'),
    kpiCard('Monthly balance', country ? fmtMoney(country.balance) : '—',
      country ? `Income ${fmtMoney(country.incomeTotal)} · Expenses ${fmtMoney(country.expenseTotal)}` : 'No budget data'),
    kpiCard('Population', pops ? fmtQty(pops.total) : '—',
      pops ? `${pops.types.map(type => `${type.label} ${fmtQty(type.population)}`).join(' · ')}` : 'No population data'),
    kpiCard('Literacy', pops ? fmtPct(pops.literacy) : '—',
      pops ? `Everyday needs ${fmtPct(pops.everydayNeeds)} · Luxury ${fmtPct(pops.luxuryNeeds)}` : 'No literacy data'),
    kpiCard('RGO income', production ? fmtMoney(production.rgo.totalIncome) : '—',
      production ? `${fmtQty(production.rgo.totalWorkers)} workers` : 'No RGO data'),
    kpiCard('Factory output', production ? fmtMoney(production.factories.totalIncome) : '—',
      production ? `${fmtQty(production.factories.count)} factories · ${fmtQty(production.factories.totalWorkers)} workers` : 'No factory data')
  );
  const wrap = h('div', { class: 'econ-overview' }, cards);
  const budget = budgetSection(country);
  if (budget) wrap.append(budget);
  const classes = populationBars(pops);
  if (classes) wrap.append(classes);
  const movers = moversSection(economy);
  if (movers) wrap.append(movers);
  const mix = productionMix(production);
  if (mix) wrap.append(mix);
  const details = treasuryDetails(country);
  if (details) wrap.append(details);
  if (!country && !pops && !production && !market) {
    wrap.append(sectionEmpty('No economic details were recorded in this save.'));
  }
  return wrap;
}

function availableRows(economy, section) {
  if (section === 'prices') return !!economy.market;
  if (section === 'production') return !!economy.production;
  if (section === 'pops') return !!economy.pops;
  return false;
}

export function renderEconomyDashboard(store, api) {
  const economy = economyForStore(store) || store.model?.economy;
  const route = store.route || {};
  const section = route.section || 'overview';
  const inner = h('div', {
    class: 'panel-inner ledger-inner economy-dashboard',
    id: 'economy-dashboard',
    'data-section': section
  });

  inner.append(h('div', { class: 'ledger-head' },
    h('h2', { class: 'ledger-title', text: 'Economy' }),
    h('span', { class: 'ledger-count muted', text: economy?.available ? economySection(section).label : 'Unavailable' })
  ));

  const tabs = h('div', { class: 'seg econ-tabs', id: 'econ-tabs', role: 'group', 'aria-label': 'Economy sections' },
    ECONOMY_SECTIONS.map(item => h('button', {
      type: 'button',
      id: 'econ-tab-' + item.id,
      class: 'seg-btn' + (section === item.id ? ' is-active' : ''),
      'aria-pressed': section === item.id ? 'true' : 'false',
      onclick: () => { location.hash = item.hash; },
      text: item.label
    }))
  );
  inner.append(tabs);

  if (!economy || !economy.available) {
    inner.append(h('div', { class: 'empty-state' },
      h('p', { text: 'No economic data was recorded in this save.' }),
      h('a', { class: 'open-link', href: '#/load', text: 'Open another' })
    ));
    return inner;
  }

  const tags = economyTags(economy, store.model?.player);
  const playerTag = economy.player || store.model?.player || '';
  const selectedTag = tags.includes(economy.selectedTag) ? economy.selectedTag : (tags[0] || '');
  inner.append(h('div', { class: 'econ-tag-row' },
    h('label', { class: 'field econ-tag-field' },
      h('span', { class: 'field-label', text: 'Country tag' }),
      h('select', {
        id: 'econ-tag',
        'data-fk': 'econ-tag',
        'aria-label': 'Country tag',
        value: selectedTag,
        onchange: event => api.change({ economyTag: event.target.value })
      }, tags.map(tag => h('option', {
        value: tag,
        text: tag === playerTag ? `${tag} · Player` : tag
      })))
    )
  ));

  if (section === 'overview' || availableRows(economy, section)) {
    inner.append(observatorySlot(section));
  }

  if (section === 'overview') {
    inner.append(overviewDashboard(economy));
    return inner;
  }

  if (!availableRows(economy, section)) {
    inner.append(sectionEmpty(`No ${economySection(section).label.toLowerCase()} data was recorded in this save.`));
    return inner;
  }

  if (section === 'pops' && economy.pops) {
    const pops = economy.pops;
    inner.append(h('div', {
      class: 'econ-cards econ-pops-summary',
      id: 'econ-pops-summary',
      role: 'list',
      'aria-label': 'Population summary'
    },
      kpiCard('Total population', fmtQty(pops.total)),
      kpiCard('Literacy', fmtPct(pops.literacy)),
      kpiCard('Pop wealth', fmtMoney(pops.money)),
      kpiCard('Everyday needs', fmtPct(pops.everydayNeeds)),
      kpiCard('Luxury needs', fmtPct(pops.luxuryNeeds))
    ));
  }

  inner.append(economyToolbar(store, api, section, economy));

  const rows = h('div', {
    id: 'econ-rows',
    class: 'econ-rows',
    role: 'list',
    'aria-label': economySection(section).label
  });
  const selected = store.selected;
  const hovered = store.hover;
  const stopId = store.rows.some(row => row.i === selected) ? selected : store.rows[0]?.i;
  for (const row of store.rows) {
    rows.append(econRowButton(row, section, stopId, selected, hovered, api));
  }
  attachRowEvents(rows, api);
  inner.append(rows);

  if (!store.rows.length) {
    const searching = (store.economyQuery || '').trim();
    inner.append(h('div', { class: 'empty-state' },
      h('p', { text: searching ? 'No rows match your search.' : 'No rows were recorded for this section.' }),
      searching ? h('button', {
        type: 'button',
        class: 'btn-ghost',
        'data-fk': 'clear-econ-search',
        onclick: () => api.change({ economyQuery: '' }),
        text: 'Clear search'
      }) : null
    ));
  }

  if (section === 'pops') {
    const provinces = provincesTable(economy.pops?.provinces ?? []);
    if (provinces) inner.append(provinces);
  }
  return inner;
}

// ---------- Dossier ----------

function fact(label, value, title) {
  return h('div', { class: 'fact' },
    h('dt', { class: 'eyebrow', text: label }),
    h('dd', { title: title || null, text: value })
  );
}

function dossierHead(title, meta) {
  return h('header', { class: 'dossier-head' },
    h('h2', { id: 'dossier-title', tabindex: '-1', class: 'dossier-title', text: title }),
    meta ? h('p', { class: 'dossier-meta muted', text: meta }) : null
  );
}

function dossierMessage(title, meta, message) {
  return h('div', { class: 'economy-dossier-body' },
    dossierHead(title, meta),
    h('div', { class: 'empty-state' }, h('p', { text: message }))
  );
}

function marketGoodNote(country, good) {
  const trade = (country?.trade ?? []).find(entry => entry.good === good);
  if (!trade) return null;
  const stock = (country?.stockpile ?? []).find(entry => entry.good === good);
  const parts = [`Trade limit ${fmtQty(trade.limit)}`];
  if (trade.buy) parts.push('buying enabled');
  if (trade.automate) parts.push('automated');
  if (stock) parts.push(`stockpile ${fmtQty(stock.amount)}`);
  return h('p', { class: 'economy-note muted', text: parts.join(' · ') });
}

function priceDossier(store, economy) {
  const market = economy.market;
  const selected = store.rows.find(row => row.i === store.selected) || null;
  if (!selected) {
    const movers = sortedPriceRows(economy).slice(0, 5);
    return h('div', { class: 'economy-dossier-body' },
      dossierHead('Market overview', `Last update ${market.lastUpdate || 'Unknown'} · ${fmtQty(market.prices.length)} goods tracked`),
      h('p', { class: 'muted economy-guidance', text: 'Select a good to inspect its price history and world market balance.' }),
      movers.length ? h('section', { class: 'dossier-section' },
        h('h3', { class: 'eyebrow', text: 'Top movers' }),
        h('div', { class: 'econ-movers', role: 'list', 'aria-label': 'Top market movers' },
          movers.map(price => {
            const trend = price.change > 0 ? 'is-up' : price.change < 0 ? 'is-down' : '';
            return h('div', { class: 'econ-mover', role: 'listitem' },
              h('span', { class: 'econ-mover-name', text: price.label }),
              h('span', { class: 'econ-mover-price', text: fmtPrice(price.price) }),
              h('span', { class: 'econ-change ' + trend, text: `${signedChange(price.change)} (${fmtSignedPct(price.changePct)})` })
            );
          })
        )
      ) : null
    );
  }
  const trend = selected.change > 0 ? 'is-up' : selected.change < 0 ? 'is-down' : '';
  const body = h('div', { class: 'economy-dossier-body' },
    dossierHead(selected.label, `World market · last update ${market.lastUpdate || 'Unknown'}`),
    h('p', { class: 'econ-price-line' },
      h('b', { class: 'econ-price', text: fmtPrice(selected.price) }),
      h('span', { class: 'econ-change ' + trend, text: `${signedChange(selected.change)} (${fmtSignedPct(selected.changePct)})` })
    ),
    historyChart(selected.history, `${selected.label} price history`),
    h('dl', { class: 'facts econ-facts' },
      fact('Price', fmtPrice(selected.price)),
      fact('Change', `${signedChange(selected.change)} (${fmtSignedPct(selected.changePct)})`),
      fact('Previous price', fmtPrice(selected.previous)),
      fact('Supply', fmtQty(selected.supply)),
      fact('World pool', fmtQty(selected.worldPool)),
      fact('Demand', fmtQty(selected.demand)),
      fact('Sold', fmtQty(selected.sold)),
      fact('World sold', fmtQty(selected.worldSold)),
      economy.isPlayer ? fact('Player balance', fmtQty(selected.playerBalance)) : null,
      fact('History points', fmtQty(selected.history.length))
    ),
    marketGoodNote(economy.country, selected.good)
  );
  return body;
}

function productionDossier(store, economy) {
  const production = economy.production;
  const selected = store.rows.find(row => row.i === store.selected) || null;
  if (!selected) {
    return h('div', { class: 'economy-dossier-body' },
      dossierHead('Production overview', 'RGO extraction, factories and artisans'),
      h('p', { class: 'muted economy-guidance', text: 'Select a production row to inspect its output and workforce.' }),
      h('dl', { class: 'facts econ-facts' },
        fact('RGO income', fmtMoney(production.rgo.totalIncome)),
        fact('RGO workers', fmtQty(production.rgo.totalWorkers)),
        fact('Factories', fmtQty(production.factories.count)),
        fact('Factory income', fmtMoney(production.factories.totalIncome)),
        fact('Factory spending', fmtMoney(production.factories.totalSpending)),
        fact('Factory workers', fmtQty(production.factories.totalWorkers)),
        fact('Artisan output', fmtMoney(production.artisans.productionIncome)),
        fact('Artisan needs', fmtMoney(production.artisans.needsCost))
      )
    );
  }
  const isRgo = selected.kind === 'rgo';
  const kindLabel = isRgo ? 'RGO extraction' : 'Factory';
  const facts = [
    fact('Income', fmtMoney(selected.income)),
    fact('Workers', fmtQty(selected.workers))
  ];
  if (isRgo) {
    facts.push(fact('Provinces', selected.provinces?.length ? selected.provinces.join(', ') : '—'));
  } else {
    facts.push(
      fact('Spending', fmtMoney(selected.spending)),
      fact('Money', fmtMoney(selected.money)),
      fact('Levels', fmtQty(selected.levels)),
      fact('Buildings', fmtQty(selected.count))
    );
  }
  return h('div', { class: 'economy-dossier-body' },
    dossierHead(selected.name, kindLabel),
    h('dl', { class: 'facts econ-facts' }, facts)
  );
}

function popDossier(store, economy) {
  const pops = economy.pops;
  const selected = store.rows.find(row => row.i === store.selected) || null;
  const provinces = provincesList(pops.provinces);
  if (!selected) {
    return h('div', { class: 'economy-dossier-body' },
      dossierHead('Population overview', 'Social classes, literacy and provinces'),
      h('p', { class: 'muted economy-guidance', text: 'Select a population class to inspect its conditions.' }),
      h('dl', { class: 'facts econ-facts' },
        fact('Population', fmtQty(pops.total)),
        fact('Literacy', fmtPct(pops.literacy)),
        fact('Money', fmtMoney(pops.money)),
        fact('Everyday needs', fmtPct(pops.everydayNeeds)),
        fact('Luxury needs', fmtPct(pops.luxuryNeeds))
      ),
      provinces
    );
  }
  const facts = [
    fact('Share', fmtPct(selected.share)),
    fact('Literacy', fmtPct(selected.literacy)),
    fact('Money', fmtMoney(selected.money)),
    fact('Everyday needs', fmtPct(selected.everydayNeeds)),
    fact('Luxury needs', fmtPct(selected.luxuryNeeds))
  ];
  if (selected.type === 'artisans' && economy.production?.artisans) {
    const artisans = economy.production.artisans;
    facts.push(
      fact('Artisan population', fmtQty(artisans.population ?? artisans.pops)),
      fact('Production income', fmtMoney(artisans.productionIncome)),
      fact('Needs cost', fmtMoney(artisans.needsCost))
    );
  }
  return h('div', { class: 'economy-dossier-body' },
    dossierHead(selected.name, 'Population class'),
    h('p', { class: 'econ-price-line' },
      h('b', { class: 'econ-price', text: fmtQty(selected.population) }),
      h('span', { class: 'muted', text: `${fmtPct(selected.share)} of population` })
    ),
    h('dl', { class: 'facts econ-facts' }, facts),
    provinces
  );
}

function overviewDossier(store, economy) {
  const { market, country, production, pops } = economy;
  const meta = market
    ? `Market update ${market.lastUpdate || 'Unknown'} · ${fmtQty(market.historyPoints)} history points`
    : 'No market data recorded';
  return h('div', { class: 'economy-dossier-body' },
    dossierHead('Economy overview', meta),
    h('dl', { class: 'facts econ-facts' },
      fact('Treasury', country ? fmtMoney(country.money) : '—'),
      fact('Monthly balance', country ? fmtMoney(country.balance) : '—'),
      fact('Population', pops ? fmtQty(pops.total) : '—'),
      fact('Literacy', pops ? fmtPct(pops.literacy) : '—'),
      fact('RGO income', production ? fmtMoney(production.rgo.totalIncome) : '—'),
      fact('Factory output', production ? fmtMoney(production.factories.totalIncome) : '—')
    ),
    moversSection(economy)
  );
}

export function renderEconomyDossier(store, api) {
  const economy = economyForStore(store) || store.model?.economy;
  const section = store.route?.section || 'overview';
  const inner = h('div', { class: 'panel-inner dossier-inner economy-dossier' });
  if (!economy || !economy.available) {
    inner.append(dossierMessage('Economy', null, 'No economic data was recorded in this save.'));
    return inner;
  }
  if (section === 'overview') inner.append(overviewDossier(store, economy));
  else if (section === 'prices') {
    if (!economy.market) inner.append(dossierMessage('Market overview', null, 'No market data was recorded in this save.'));
    else inner.append(priceDossier(store, economy));
  } else if (section === 'production') {
    if (!economy.production) inner.append(dossierMessage('Production overview', null, 'No production data was recorded in this save.'));
    else inner.append(productionDossier(store, economy));
  } else if (section === 'pops') {
    if (!economy.pops) inner.append(dossierMessage('Population overview', null, 'No population data was recorded in this save.'));
    else inner.append(popDossier(store, economy));
  } else {
    inner.append(overviewDossier(store, economy));
  }
  return inner;
}
