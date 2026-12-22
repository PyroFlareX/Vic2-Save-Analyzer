// 2D Ledger mode: same routes and rows as the list, rendered as real sortable
// tables. Sorting is delegated to the store via change({sort|warSort, reverse}).

import {
  h, fmtNumber, splitBar, dateLabel, statusLabel, sideCountry, winnerTag,
  provinceLabel, effectiveSelected
} from '../dom.js';
import { prettyGoal } from '../model.js';

// The model's natural order for these keys is descending; the rest ascend.
const DESCENDING = new Set(['casualties', 'action', 'battles']);

function sortTh(label, key, sort, reverse, fk, onClick, extraClass) {
  const active = sort === key;
  const desc = reverse ? !DESCENDING.has(key) : DESCENDING.has(key);
  return h('th', { scope: 'col', 'aria-sort': active ? (desc ? 'descending' : 'ascending') : 'none', class: extraClass || null },
    h('button', {
      type: 'button',
      class: 'th-sort' + (active ? ' is-active' : ''),
      'data-fk': fk,
      onclick: onClick
    },
      h('span', { text: label }),
      active ? h('span', { class: 'th-arrow', 'aria-hidden': 'true', text: desc ? '▼' : '▲' }) : null
    )
  );
}

function rowHandlers(vm, api) {
  return {
    onmouseenter: () => api.hover(vm.i),
    onclick: (e) => {
      if (e.target && e.target.closest && e.target.closest('a')) return;
      api.open(vm.i);
    }
  };
}

function belligerentText(war) {
  const attackers = war.attackers;
  const defenders = war.defenders;
  const a = attackers[0] || '—';
  const d = defenders[0] || '—';
  return `${a}${attackers.length > 1 ? '…' : ''} ⚔ ${d}${defenders.length > 1 ? '…' : ''}`;
}

export function buildWarsTable(store, api) {
  const rows = store.rows;
  const sort = store.sort;
  const reverse = !!store.reverse;
  const sel = effectiveSelected(store);
  const hov = store.hover;
  const changeSort = key => () => {
    api.change({ sort: key, reverse: sort === key ? !reverse : false });
  };

  const thead = h('thead', null,
    h('tr', null,
      sortTh('War', 'name', sort, reverse, 'th-war-name', changeSort('name')),
      sortTh('Status', 'status', sort, reverse, 'th-war-status', changeSort('status')),
      h('th', { scope: 'col', text: 'Belligerents' }),
      sortTh('War goal', 'goal', sort, reverse, 'th-war-goal', changeSort('goal')),
      sortTh('Last action', 'action', sort, reverse, 'th-war-action', changeSort('action')),
      sortTh('Battles', 'battles', sort, reverse, 'th-war-battles', changeSort('battles'), 'num'),
      sortTh('Land casualties', 'casualties', sort, reverse, 'th-war-casualties', changeSort('casualties'), 'num')
    )
  );

  const tbody = h('tbody');
  for (const vm of rows) {
    const raw = vm.war;
    const kind = raw.kind;
    const cls = 'trow' + (vm.i === sel ? ' is-selected' : '') + (vm.i === hov ? ' is-hover' : '');
    tbody.append(h('tr', {
      class: cls,
      'data-row-id': vm.i,
      'aria-current': vm.i === sel ? 'true' : null,
      ...rowHandlers(vm, api)
    },
      h('td', { class: 'cell-name' },
        h('a', { class: 'row-link', href: `#/war/${vm.i}`, text: vm.name })
      ),
      h('td', null,
        h('span', { class: 'status-cell' },
          h('span', { class: 'dot dot-' + kind, 'aria-hidden': 'true' }),
          ' ',
          statusLabel(kind)
        )
      ),
      h('td', { class: 'cell-sides', text: belligerentText(raw) }),
      h('td', { class: 'cell-goal', title: raw.wargoal || null, text: prettyGoal(raw.wargoal) }),
      h('td', { text: dateLabel(raw.start) }),
      h('td', { class: 'num', text: fmtNumber(vm.battles.length) }),
      h('td', { class: 'num cell-cas' },
        h('span', { class: 'cas-wrap' },
          h('span', { class: 'cas-num', text: fmtNumber(vm.lossTotal) }),
          splitBar(vm.landLoss[0], vm.landLoss[1], {
            class: 'split-inline',
            label: `Attacker land casualties ${fmtNumber(vm.landLoss[0])}, defender ${fmtNumber(vm.landLoss[1])}`
          })
        )
      )
    ));
  }

  return h('div', { class: 'table-scroll', onmouseleave: () => api.hover(null) },
    h('table', { class: 'data-table wars-table' },
      h('caption', { class: 'sr-only', text: 'Wars' }),
      thead,
      tbody
    )
  );
}

export function buildBattlesTable(store, api, war) {
  const rows = store.rows;
  const sort = store.warSort;
  const reverse = !!store.reverse;
  const sel = effectiveSelected(store);
  const hov = store.hover;
  const changeSort = key => () => {
    api.change({ warSort: key, reverse: sort === key ? !reverse : false });
  };

  const thead = h('thead', null,
    h('tr', null,
      sortTh('Battle', 'name', sort, reverse, 'th-battle-name', changeSort('name')),
      sortTh('Province', 'province', sort, reverse, 'th-battle-province', changeSort('province')),
      h('th', { scope: 'col', text: 'Sides' }),
      sortTh('Result', 'winner', sort, reverse, 'th-battle-winner', changeSort('winner')),
      sortTh('Casualties', 'casualties', sort, reverse, 'th-battle-casualties', changeSort('casualties'), 'num')
    )
  );

  const tbody = h('tbody');
  for (const vm of rows) {
    const b = vm.battle;
    const cls = 'trow' + (vm.i === sel ? ' is-selected' : '') + (vm.i === hov ? ' is-hover' : '');
    tbody.append(h('tr', {
      class: cls,
      'data-row-id': vm.i,
      'aria-current': vm.i === sel ? 'true' : null,
      ...rowHandlers(vm, api)
    },
      h('td', { class: 'cell-name' },
        h('a', { class: 'row-link', href: `#/war/${war.i}/battle/${vm.i}`, text: vm.name }),
        vm.naval
          ? h('span', { class: 'naval-mark', title: 'Naval battle' },
              h('span', { 'aria-hidden': 'true', text: '⚓' }),
              h('span', { class: 'sr-only', text: ' naval' })
            )
          : null
      ),
      h('td', { text: provinceLabel(b.location) || '—' }),
      h('td', { class: 'cell-sides', text: `${sideCountry(b.attacker)} vs ${sideCountry(b.defender)}` }),
      h('td', { class: 'cell-winner', text: `${winnerTag(vm)} won` }),
      h('td', { class: 'num cell-cas' },
        h('span', { class: 'cas-wrap' },
          h('span', { class: 'cas-num', text: fmtNumber(vm.lossTotal) }),
          splitBar(vm.loss[0], vm.loss[1], {
            class: 'split-inline',
            label: `Attacker casualties ${fmtNumber(vm.loss[0])}, defender ${fmtNumber(vm.loss[1])}`
          })
        )
      )
    ));
  }

  return h('div', { class: 'table-scroll', onmouseleave: () => api.hover(null) },
    h('table', { class: 'data-table battles-table' },
      h('caption', { class: 'sr-only', text: `Battles of ${war.name}` }),
      thead,
      tbody
    )
  );
}
