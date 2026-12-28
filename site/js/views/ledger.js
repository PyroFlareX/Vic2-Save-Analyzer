// Ledger: the list of things at the current level.
// Wars route -> wars (list or 2D table); War and Battle routes -> sibling
// battles. Rows open the next level directly; hover highlights the 3D piece.

import {
  h, fmtNumber, splitBar, statusLabel, winnerTag, provinceLabel, effectiveSelected
} from '../dom.js';
import { buildWarsTable, buildBattlesTable, warSides, battleSides, domainBadge } from './table2d.js';

const WAR_SORTS = [
  { value: 'recorded', label: 'Recorded order' },
  { value: 'casualties', label: 'Casualties' },
  { value: 'battles', label: 'Battles' },
  { value: 'action', label: 'Last action' },
  { value: 'firstDate', label: 'First date' },
  { value: 'duration', label: 'Duration' },
  { value: 'wins', label: 'Attacker wins' },
  { value: 'name', label: 'Name' },
  { value: 'status', label: 'Status' },
  { value: 'goal', label: 'War goal' }
];
const BATTLE_SORTS = [
  { value: 'recorded', label: 'Recorded order' },
  { value: 'casualties', label: 'Casualties' },
  { value: 'province', label: 'Province' },
  { value: 'name', label: 'Name' },
  { value: 'domain', label: 'Domain' },
  { value: 'winner', label: 'Winner' },
  { value: 'strength', label: 'Strength' }
];
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'previous', label: 'Previous' }
];
const DOMAINS = [
  { value: 'all', label: 'All' },
  { value: 'land', label: 'Land' },
  { value: 'naval', label: 'Naval' }
];

export function renderLedger(store, api) {
  const route = store.route;
  const is2d = store.mode === '2d';
  const inner = h('div', { class: 'panel-inner ledger-inner' + (is2d ? ' is-2d' : '') });
  if (route.view === 'wars') appendWarsLedger(inner, store, api, is2d);
  else if (route.view === 'war' || route.view === 'battle') appendBattleLedger(inner, store, api, is2d);
  return inner;
}

function summaryStrip(totals) {
  const items = [
    [fmtNumber(totals.wars), 'wars'],
    [fmtNumber(totals.active), 'active'],
    [fmtNumber(totals.battles), 'battles'],
    [fmtNumber(totals.land), 'land casualties']
  ];
  if (totals.naval > 0) items.push([fmtNumber(totals.naval), 'naval losses']);
  const p = h('p', { class: 'summary' });
  items.forEach(([value, label], index) => {
    if (index) p.append(h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }));
    p.append(h('span', { class: 'sum-item' }, h('b', { text: value }), ' ' + label));
  });
  return p;
}

function filterButtons(label, prefix, choices, active, onChange) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': label },
    choices.map(({ value, label }) => h('button', {
      type: 'button',
      class: 'seg-btn' + (active === value ? ' is-active' : ''),
      'data-fk': prefix + value,
      'aria-pressed': String(active === value),
      onclick: () => onChange(value),
      text: label
    }))
  );
}

function warToolbar(store, api) {
  const search = h('input', {
    id: 'search',
    type: 'search',
    class: 'search-input',
    'data-fk': 'search',
    placeholder: 'Search wars, tags, war goals',
    'aria-label': 'Search wars',
    autocomplete: 'off',
    spellcheck: 'false',
    value: store.query,
    oninput: (e) => api.change({ query: e.target.value })
  });
  const sortSelect = h('select', {
    id: 'sort',
    'data-fk': 'sort',
    'aria-label': 'Sort wars',
    value: store.sort,
    onchange: (e) => api.change({ sort: e.target.value, reverse: false })
  }, WAR_SORTS.map(o => h('option', { value: o.value, text: o.label })));
  const hide = h('label', { class: 'check' },
    h('input', {
      type: 'checkbox',
      'data-fk': 'hide-empty',
      checked: store.hideEmpty,
      onchange: (e) => api.change({ hideEmpty: e.target.checked })
    }),
    h('span', { text: 'Hide wars without battles' })
  );
  return h('div', { class: 'toolbar' },
    search,
    filterButtons('Filter wars', 'filter-', FILTERS, store.filter, filter => api.change({ filter })),
    h('div', { class: 'toolbar-row' },
      h('label', { class: 'field' },
        h('span', { class: 'field-label', text: 'Sort' }),
        sortSelect
      ),
      hide
    )
  );
}

function battleToolbar(store, api) {
  const select = h('select', {
    id: 'war-sort',
    'data-fk': 'war-sort',
    'aria-label': 'Sort battles',
    value: store.warSort,
    onchange: (e) => api.change({ warSort: e.target.value, reverse: false })
  }, BATTLE_SORTS.map(o => h('option', { value: o.value, text: o.label })));
  return h('div', { class: 'toolbar' },
    filterButtons('Filter battles by domain', 'domain-', DOMAINS, store.battleDomain,
      battleDomain => api.change({ battleDomain })),
    h('div', { class: 'toolbar-row' },
      h('label', { class: 'field' },
        h('span', { class: 'field-label', text: 'Sort' }),
        select
      )
    )
  );
}

function appendWarsLedger(inner, store, api, is2d) {
  const model = store.model;
  const wars = model.wars;

  inner.append(h('div', { class: 'ledger-head' },
    h('h2', { class: 'ledger-title', text: 'Wars' }),
    h('span', { class: 'ledger-count muted', text: fmtNumber(model.totals.wars) })
  ));

  if (!wars.length) {
    inner.append(h('div', { class: 'empty-state' },
      h('p', { text: 'No wars found in this save.' }),
      h('a', { class: 'open-link', href: '#/load', text: 'Open another' })
    ));
    return;
  }

  inner.append(summaryStrip(model.totals));
  inner.append(warToolbar(store, api));

  if (!store.rows.length) {
    inner.append(h('div', { class: 'empty-state' },
      h('p', { text: 'No wars match your search and filters.' }),
      h('button', {
        type: 'button',
        class: 'btn-ghost',
        'data-fk': 'clear-filters',
        onclick: () => api.change({ query: '', filter: 'all', hideEmpty: false }),
        text: 'Clear search and filters'
      })
    ));
    return;
  }

  if (is2d) inner.append(buildWarsTable(store, api));
  else inner.append(buildWarsList(store, api));
}

function appendBattleLedger(inner, store, api, is2d) {
  const war = store.model.wars[store.route.w];

  inner.append(h('div', { class: 'ledger-head' },
    h('h2', { class: 'ledger-title', text: 'Battles' }),
    h('span', { class: 'ledger-context muted', title: war.name, text: war.name })
  ));

  if (!war.battles.length) {
    inner.append(h('div', { class: 'empty-state' },
      h('p', { text: 'No battles recorded in this war.' }),
      h('a', { class: 'link', href: '#/wars', text: '‹ All wars' })
    ));
    return;
  }

  inner.append(battleToolbar(store, api));
  if (!store.rows.length) {
    inner.append(h('div', { class: 'empty-state' },
      h('p', { text: 'No battles match this domain.' }),
      h('button', {
        type: 'button', class: 'btn-ghost', 'data-fk': 'clear-domain',
        onclick: () => api.change({ battleDomain: 'all' }), text: 'Show all battles'
      })
    ));
    return;
  }
  if (is2d) inner.append(buildBattlesTable(store, api, war));
  else inner.append(buildBattlesList(store, api));
}

function buildWarsList(store, api) {
  const rows = store.rows;
  const sel = effectiveSelected(store);
  const hov = store.hover;
  const stopId = rows.some(r => r.i === sel) ? sel : rows[0].i;
  const ul = h('ul', { class: 'ledger-list', id: 'ledger-list', 'aria-label': 'Wars' });

  for (const vm of rows) {
    const raw = vm.war;
    const kind = raw.kind;
    const n = vm.battles.length;
    const cls = 'row war-row'
      + (vm.i === sel ? ' is-selected' : '')
      + (vm.i === hov ? ' is-hover' : '');

    const btn = h('button', {
      type: 'button',
      class: cls,
      'data-row-id': vm.i,
      tabindex: vm.i === stopId ? 0 : -1,
      'aria-current': vm.i === sel ? 'true' : null,
      onmouseenter: () => api.hover(vm.i),
      onclick: () => api.open(vm.i)
    },
      h('span', { class: 'row-top' },
        h('span', { class: 'row-name-wrap' },
          h('span', { class: 'dot dot-' + kind, 'aria-hidden': 'true' }),
          h('span', { class: 'sr-only', text: statusLabel(kind) + ': ' }),
          h('span', { class: 'row-name', text: vm.name })
        ),
        h('span', { class: 'row-num', text: fmtNumber(vm.lossTotal) })
      ),
      h('span', { class: 'row-bottom' },
        warSides(raw, 'row-tags'),
        h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
        h('span', { text: `${n} ${n === 1 ? 'battle' : 'battles'}` }),
        splitBar(vm.landLoss[0], vm.landLoss[1], {
          class: 'split-inline',
          label: `Attacker land casualties ${fmtNumber(vm.landLoss[0])}, defender ${fmtNumber(vm.landLoss[1])}`
        })
      )
    );
    ul.append(h('li', { class: 'ledger-item' }, btn));
  }

  attachListEvents(ul, api);
  return ul;
}

function buildBattlesList(store, api) {
  const rows = store.rows;
  const sel = effectiveSelected(store);
  const hov = store.hover;
  const stopId = rows.some(r => r.i === sel) ? sel : rows[0].i;
  const ul = h('ul', { class: 'ledger-list', id: 'ledger-list', 'aria-label': 'Battles' });

  for (const vm of rows) {
    const b = vm.battle;
    const win = winnerTag(vm);
    const prov = provinceLabel(b.location);
    const cls = 'row battle-row'
      + (vm.i === sel ? ' is-selected' : '')
      + (vm.i === hov ? ' is-hover' : '');

    const btn = h('button', {
      type: 'button',
      class: cls,
      'data-row-id': vm.i,
      tabindex: vm.i === stopId ? 0 : -1,
      'aria-current': vm.i === sel ? 'true' : null,
      onmouseenter: () => api.hover(vm.i),
      onclick: () => api.open(vm.i)
    },
      h('span', { class: 'row-top' },
        h('span', { class: 'row-name-wrap' },
          domainBadge(vm),
          h('span', { class: 'row-name', text: vm.name })
        ),
        h('span', { class: 'row-num', text: fmtNumber(vm.lossTotal) })
      ),
      h('span', { class: 'row-bottom' },
        prov ? h('span', { text: prov }) : null,
        prov ? h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }) : null,
        battleSides(b, 'row-tags'),
        h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
        h('span', { class: 'winner-tag', text: `${win} won` })
      )
    );
    ul.append(h('li', { class: 'ledger-item' }, btn));
  }

  attachListEvents(ul, api);
  return ul;
}

function attachListEvents(ul, api) {
  ul.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key;
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const cur = e.target && e.target.closest ? e.target.closest('button.row') : null;
    if (!cur || !ul.contains(cur)) return;
    let target;
    if (key === 'ArrowDown') target = cur.parentElement.nextElementSibling;
    else if (key === 'ArrowUp') target = cur.parentElement.previousElementSibling;
    else target = key === 'Home' ? ul.firstElementChild : ul.lastElementChild;
    e.preventDefault();
    const nb = target?.firstElementChild;
    if (!nb || nb === cur) return;
    cur.tabIndex = -1;
    nb.tabIndex = 0;
    nb.focus();
    api.hover(Number(nb.getAttribute('data-row-id')));
  });
  ul.addEventListener('mouseleave', () => api.hover(null));
  ul.addEventListener('focusout', e => { if (!ul.contains(e.relatedTarget)) api.hover(null); });
}
