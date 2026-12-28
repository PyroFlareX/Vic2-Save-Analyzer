// Economy dashboard (ledger side) and dossier for the #/economy route.
// Every element is built with the DOM helpers; no HTML strings.

import { h, flagBadge, flaggedTag, goodIcon, popIcon } from '../dom.js';
import { lineChart, pieChart, barChart, sparkline } from '../charts.js';
import { IDEOLOGY_COLORS, IDEOLOGY_NAMES, ISSUE_NAMES } from '../assets.js';
import { drawWorldMap, loadWorldMapImage, tagColor } from '../worldMap.js';
import {
  ECONOMY_SECTIONS, economySection, economySortOptions, defaultEconomySort,
  economyForStore, economyTags, tagActive, popLabel,
  RANKING_CATEGORIES, formatRankingValue, rankingCategory, rankingEntries, rankingSummary, resolveRankingMetric,
  puirAnalysis, PUIR_COUNTRY_FLAG_NOTES,
  focusLabel,
  fmtMoney, fmtPrice, fmtQty, fmtPct, fmtSignedPrice, fmtSignedPct
} from '../economyModel.js';

function populationChart(pops) {
  if (!pops) return null;
  const classes = pops.types.map(type => ({
    label: type.label, value: type.population, icon: popIcon(type.type)
  }));
  return pieChart(classes, {
    title: 'Population classes', label: 'Population classes', donut: true, format: fmtQty
  });
}

function productionChart(production) {
  if (!production) return null;
  return pieChart([
    { label: 'RGO', value: production.rgo.totalIncome },
    { label: 'Factories', value: production.factories.totalIncome },
    { label: 'Artisans', value: production.artisans.productionIncome, icon: popIcon('artisans') }
  ], { title: 'Production mix', label: 'Production income by sector', donut: true, format: fmtMoney });
}

function productionCharts(production) {
  const producers = [
    ...production.rgo.byGood.map(item => ({ label: `RGO · ${item.label}`, value: item.income })),
    ...production.factories.byType.map(item => ({ label: item.label, value: item.income })),
    { label: 'Artisans', value: production.artisans.productionIncome }
  ].sort((a, b) => b.value - a.value).slice(0, 8);
  return h('div', { class: 'econ-overview' }, productionChart(production),
    barChart(producers, { title: 'Top producers', label: 'Top producers by income', format: fmtMoney }));
}

function marketCharts(economy) {
  const movers = sortedPriceRows(economy);
  // Keep a fixed basket of one unit per traded good over the common history.
  const basket = movers.filter(price => price.history.length);
  const periods = basket.length ? Math.min(...basket.map(price => price.history.length)) : 0;
  const totals = Array.from({ length: periods }, (_, i) =>
    basket.reduce((sum, price) => sum + price.history.at(i - periods), 0));
  const base = totals[0];
  const index = base > 0 ? totals.map(total => total / base * 100) : [];
  return h('div', { class: 'econ-overview' },
    lineChart(index, {
      title: 'Market price index · first period = 100', label: 'Market price index, one unit per traded good',
      format: value => value.toFixed(2)
    }),
    pieChart(movers.slice(0, 5).map(price => ({
      label: price.label, value: price.price, icon: goodIcon(price.good)
    })), { title: 'Top movers · share of combined prices', label: 'Top mover prices', format: fmtPrice }));
}

function rankingChart(economy) {
  const metric = economy.rankingMetric;
  const leaders = rankingEntries(economy).filter(entry => entry.metrics[metric] > 0)
    .sort((a, b) => b.metrics[metric] - a.metrics[metric]).slice(0, 8);
  const title = `${rankingCategory(metric).label} · top ${leaders.length} positive values`;
  return pieChart(leaders.map(entry => ({
    label: entry.tag, value: entry.metrics[metric], icon: flagBadge(entry.tag)
  })), { title, label: title, donut: true, format: value => formatRankingValue(metric, value) });
}

function politicalAnalysis(pops, isClass = false) {
  const ideology = Object.entries(pops.ideology).map(([id, value]) => {
    const name = IDEOLOGY_NAMES[id];
    const rgb = IDEOLOGY_COLORS[name];
    return { label: name ? popLabel(name) : `Ideology ${id}`, value, color: rgb && `rgb(${rgb.join(',')})` };
  });
  const issues = Object.entries(pops.issues).map(([id, value]) => ({ label: ISSUE_NAMES[id] || `Issue ${id}`, value }))
    .sort((a, b) => b.value - a.value).slice(0, 8);
  const percent = value => `${value.toFixed(1)}%`;
  const donut = pieChart(ideology, {
    title: 'Ideology', label: 'Ideology', donut: true, display: percent
  });
  const bars = barChart(issues, { title: 'Top issues', label: 'Top issues', format: percent });
  return h('section', { class: 'econ-section econ-politics', id: isClass ? 'econ-class-politics' : 'econ-politics' },
    h('h3', { class: 'eyebrow', text: isClass ? `${pops.label} politics` : 'Political analysis' }),
    h('div', { class: 'econ-cards', role: 'list', 'aria-label': 'Political indicators' },
      kpiCard('Militancy', pops.militancy.toFixed(2)),
      kpiCard('Consciousness', pops.consciousness.toFixed(2))),
    donut, bars,
    !donut && !bars ? h('p', { class: 'muted', text: 'No ideology or issue shares recorded.' }) : null);
}

function sortedPriceRows(economy) {
  return (economy.market?.prices ?? []).filter(price => !price.moneyGood).sort((a, b) =>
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

function sectionTotal(economy, section, rows) {
  if (section === 'map') return rows.length;
  if (section === 'rankings') return rankingEntries(economy).length;
  if (section === 'prices') return economy.market?.prices?.length ?? 0;
  if (section === 'production') {
    return (economy.production?.rgo?.byGood?.length ?? 0) +
      (economy.production?.factories?.byType?.length ?? 0);
  }
  if (section === 'pops') return economy.pops?.types?.length ?? 0;
  return 0;
}

function econRowButton(row, section, stopId, selected, hovered, api, extras = {}) {
  const cls = rowClass('row econ-row econ-row-' + section, null, row.i === selected, row.i === hovered);
  let top;
  let bottom;
  if (section === 'rankings') {
    const rankText = row.rank == null ? '—' : `#${fmtQty(row.rank)}`;
    const value = Number(row.value);
    const maxValue = Math.max(1, Number(extras.maxValue) || 1);
    const width = row.value == null || !Number.isFinite(value)
      ? 0
      : Math.max(0, Math.min(1, Math.abs(value) / maxValue)) * 100;
    const facts = [
      row.metrics?.treasury != null ? `Treasury ${fmtMoney(row.metrics.treasury)}` : null,
      row.metrics?.population != null ? `Pop ${fmtQty(row.metrics.population)}` : null,
      row.metrics?.income != null ? `Income ${fmtMoney(row.metrics.income)}` : null
    ].filter(Boolean);
    top = h('span', { class: 'row-top' },
      h('span', { class: 'row-name-wrap' },
        h('span', { class: 'econ-rank-num', text: rankText }),
        h('span', { class: 'row-name' }, flaggedTag(row.tag)),
        row.isPlayer ? h('span', { class: 'econ-kind econ-kind-player', text: 'Player' }) : null
      ),
      h('span', { class: 'row-num', text: row.formatted || '—' })
    );
    bottom = h('span', { class: 'row-bottom' },
      h('span', { class: 'econ-rank-bar', 'aria-hidden': 'true' },
        h('span', {
          class: 'econ-rank-fill' + (value < 0 ? ' is-negative' : ''),
          style: { width: width.toFixed(1) + '%' }
        })
      ),
      facts.length ? h('span', { class: 'row-tags', title: facts.join(' · '), text: facts.join(' · ') }) : null
    );
  } else if (section === 'prices') {
    const trend = row.change > 0 ? 'is-up' : row.change < 0 ? 'is-down' : '';
    top = h('span', { class: 'row-top' },
      h('span', { class: 'row-name-wrap' }, goodIcon(row.good), h('span', { class: 'row-name', text: row.label })),
      h('span', { class: 'row-num', text: fmtPrice(row.price) })
    );
    bottom = h('span', { class: 'row-bottom' },
      h('span', { class: 'econ-change ' + trend, text: `${signedChange(row.change)} (${fmtSignedPct(row.changePct)})` }),
      h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
      h('span', { text: `Supply ${fmtQty(row.supply)}` }),
      h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }),
      h('span', { text: `World pool ${fmtQty(row.worldPool)}` }),
      extras.sort === 'demand' ? h('span', { text: `Demand ${fmtQty(row.demand)}` }) : null,
      extras.sort === 'realDemand' ? h('span', { text: `Real demand ${fmtQty(row.realDemand)}` }) : null,
      extras.sort === 'excessDemand' ? h('span', { text: `Excess demand ${fmtQty(row.excessDemand)}` }) : null,
      sparkline(row.history, `${row.label} price history`, fmtPrice)
    );
  } else if (section === 'production') {
    const kind = row.kind === 'rgo' ? 'RGO' : 'Factory';
    const detail = row.kind === 'rgo'
      ? (row.provinces?.length ? row.provinces.join(', ') : '—')
      : `${fmtQty(row.levels)} ${row.levels === 1 ? 'level' : 'levels'} · ${fmtQty(row.count)} ${row.count === 1 ? 'building' : 'buildings'}`;
    top = h('span', { class: 'row-top' },
      h('span', { class: 'row-name-wrap' },
        h('span', { class: 'econ-kind econ-kind-' + row.kind, text: kind }),
        row.kind === 'rgo' ? goodIcon(row.good) : null,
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
      h('span', { class: 'row-name-wrap' }, popIcon(row.type), h('span', { class: 'row-name', text: row.name })),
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
      h('span', { text: `Money ${fmtMoney(row.money)}` }),
      extras.sort === 'militancy' ? h('span', { text: `Militancy ${row.militancy.toFixed(2)}` }) : null,
      extras.sort === 'consciousness' ? h('span', { text: `Consciousness ${row.consciousness.toFixed(2)}` }) : null,
      extras.sort === 'everydayNeeds' ? h('span', { text: `Everyday needs ${fmtPct(row.everydayNeeds)}` }) : null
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
  const isRankings = section === 'rankings';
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
        : section === 'rankings' ? 'Search country tags'
          : 'Search population',
    'aria-label': 'Search ' + economySection(section).label.toLowerCase(),
    autocomplete: 'off',
    spellcheck: 'false',
    value: store.economyQuery || '',
    oninput: event => api.change({ economyQuery: event.target.value })
  });
  const sortControl = isRankings ? null : h('label', { class: 'field' },
    h('span', { class: 'field-label', text: 'Sort' }),
    h('select', {
      id: 'econ-sort',
      'data-fk': 'econ-sort',
      'aria-label': 'Sort ' + economySection(section).label.toLowerCase(),
      value: current,
      onchange: event => api.change({ economySort: event.target.value })
    }, options.map(option => h('option', { value: option.value, text: option.label })))
  );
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
    text: `${fmtQty(store.rows.length)} of ${fmtQty(sectionTotal(economy, section, store.rows))}`
  });
  return h('div', { class: 'toolbar' },
    search,
    h('div', { class: 'toolbar-row' },
      sortControl,
      reverse,
      count
    )
  );
}

function tagFilterControl(economy, api) {
  return h('label', { class: 'field econ-tag-field' },
    h('span', { class: 'field-label', text: 'Tag filter' }),
    h('select', {
      id: 'econ-tag-filter', 'data-fk': 'econ-tag-filter', 'aria-label': 'Tag filter',
      value: economy.tagFilter, onchange: event => api.change({ tagFilter: event.target.value })
    },
      h('option', { value: 'all', text: 'All tags' }),
      h('option', { value: 'active', text: 'Active and alive' }),
      h('option', { value: 'dead', text: 'Dead or inactive' })));
}

function rankingControls(store, api, economy, puir) {
  const metric = resolveRankingMetric(store.economySort);
  const category = rankingCategory(metric);
  const summary = rankingSummary(economy, metric);
  const tags = economyTags(economy);
  const active = tags.reduce((n, tag) => n + Number(tagActive(economy, tag, economy.player, puir.utilityTags)), 0);
  const excludedNote = store.puirMode && puir?.detected && puir.utilityTags.length
    ? h('span', {
        class: 'econ-rank-puir muted',
        id: 'econ-rank-puir-note',
        text: `PUIR utility tags excluded: ${puir.utilityTags.join(', ')}.`
      })
    : null;
  const caveatNote = store.puirMode && puir?.detected
    ? h('span', {
        class: 'econ-rank-puir muted',
        id: 'econ-rank-puir-caveat',
        text: 'PUIR caveats: day-one grants inflate treasury; World Bank RGO purchases support RGO income; new-world tags benefit from rotating Americas immigration.'
      })
    : null;
  return h('div', { class: 'econ-rank-controls', id: 'econ-rank-controls' },
    tagFilterControl(economy, api),
    h('label', { class: 'field econ-rank-field' },
      h('span', { class: 'field-label', text: 'Ranking category' }),
      h('select', {
        id: 'econ-rank-metric',
        'data-fk': 'econ-rank-metric',
        'aria-label': 'Ranking category',
        value: metric,
        onchange: event => api.change({ economySort: event.target.value, economyReverse: false })
      }, RANKING_CATEGORIES.map(cat => h('option', { value: cat.id, text: cat.label })))
    ),
    h('span', {
      class: 'econ-rank-desc muted',
      text: `${category.description} ${fmtQty(summary.rankedCount)} of ${fmtQty(summary.tagCount)} tags ranked. ` +
        `Save: ${fmtQty(active)} active · ${fmtQty(tags.length - active)} inactive.`
    }),
    excludedNote,
    caveatNote
  );
}

function rankingsSummaryCards(economy, store) {
  const metric = resolveRankingMetric(store.economySort);
  const summary = rankingSummary(economy, metric);
  return h('div', {
    class: 'econ-cards econ-rank-summary',
    id: 'econ-rank-summary',
    role: 'list',
    'aria-label': 'World ranking summary'
  },
    kpiCard('Player rank', summary.playerRank ? `#${fmtQty(summary.playerRank)}` : '—',
      `${fmtQty(summary.rankedCount)} of ${fmtQty(summary.tagCount)} tags ranked`),
    kpiCard('Player value', summary.playerFormatted, summary.playerTag ? `Player ${summary.playerTag}` : '—'),
    kpiCard('World leader', summary.leader ? summary.leader.tag : '—',
      summary.leader ? summary.leader.formatted : 'No ranked tags'),
    kpiCard('World median', summary.medianFormatted, summary.category.label)
  );
}

function rankingsPreview(economy) {
  const entries = rankingEntries(economy);
  if (!entries.length) return null;
  const ranked = entries
    .filter(entry => entry.metrics.overall != null && Number.isFinite(entry.metrics.overall))
    .sort((a, b) => a.ranks.overall - b.ranks.overall || String(a.tag).localeCompare(String(b.tag)));
  if (!ranked.length) return null;
  const top = ranked.slice(0, 5);
  const max = Math.max(1, ...top.map(entry => Math.max(0, entry.metrics.overall)));
  const summary = rankingSummary(economy, 'overall');
  return h('section', { class: 'econ-section econ-rank-preview' },
    h('h3', { class: 'eyebrow', text: 'World rankings · overall power' }),
    h('div', { class: 'rank-preview-list', role: 'list', 'aria-label': 'Overall power leaders' },
      top.map(entry => h('div', { class: 'rank-preview-row', role: 'listitem' },
        h('span', { class: 'econ-rank-num', text: `#${fmtQty(entry.ranks.overall)}` }),
        h('span', { class: 'rank-preview-tag' }, flaggedTag(entry.tag)),
        h('span', { class: 'econ-rank-bar', 'aria-hidden': 'true' },
          h('span', { class: 'econ-rank-fill', style: { width: (Math.max(0, entry.metrics.overall) / max * 100).toFixed(1) + '%' } })
        ),
        h('span', { class: 'rank-preview-val', text: formatRankingValue('overall', entry.metrics.overall) })
      ))
    ),
    h('p', {
      class: 'econ-detail-line',
      text: summary.playerRank
        ? `Player ${summary.playerTag} ranks #${fmtQty(summary.playerRank)} of ${fmtQty(summary.rankedCount)} tags.`
        : 'The player tag has no overall score yet.'
    }),
    h('a', { class: 'open-link', href: '#/economy/rankings', text: 'Compare every tag in Rankings →' })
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
          h('td', null, province.rgoLabel ? [goodIcon(province.rgoGood), ` ${province.rgoLabel} · ${fmtMoney(province.rgoIncome)}`] : '—')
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
          h('div', { class: 'econ-detail-line' }, `${fmtPct(province.literacy)} literacy · `,
            province.rgoGood ? goodIcon(province.rgoGood) : null, rgo)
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
    lineChart(country.budgetHistory, { title: 'Monthly budget history', label: 'Monthly budget history', format: fmtMoney }),
    h('h4', { class: 'econ-subhead', text: `Income ${fmtMoney(country.incomeTotal)}` }),
    bars(country.incomeBreakdown, 'income'),
    h('h4', { class: 'econ-subhead', text: `Expenses ${fmtMoney(country.expenseTotal)}` }),
    bars(country.expenseBreakdown, 'expenses')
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
          h('span', { class: 'econ-mover-name' }, goodIcon(price.good), ' ', price.label),
          h('span', { class: 'econ-mover-price', text: fmtPrice(price.price) }),
          h('span', { class: 'econ-change ' + trend, text: `${signedChange(price.change)} (${fmtSignedPct(price.changePct)})` }),
          sparkline(price.history, `${price.label} price history`, fmtPrice)
        );
      })
    )
  );
}

function productionMix(production) {
  if (!production) return null;
  const rows = [];
  for (const good of production.rgo?.byGood ?? []) {
    rows.push({ label: `RGO · ${good.label}`, income: good.income, icon: goodIcon(good.good) });
  }
  for (const factory of production.factories?.byType ?? []) {
    rows.push({ label: `Factory · ${factory.label}`, income: factory.income });
  }
  rows.push({ label: 'Artisans', income: production.artisans?.productionIncome ?? 0, icon: popIcon('artisans') });
  const total = rows.reduce((sum, item) => sum + Math.max(0, item.income), 0);
  return h('section', { class: 'econ-section' },
    productionChart(production) || h('h3', { class: 'eyebrow', text: 'Production mix' }),
    h('div', { class: 'econ-bars', role: 'list', 'aria-label': 'Production mix' },
      rows.map(item => {
        const share = total > 0 ? Math.max(0, item.income) / total : 0;
        return h('div', {
          class: 'econ-bar',
          role: 'listitem',
          'aria-label': `${item.label}: ${fmtMoney(item.income)} (${fmtPct(share)})`
        },
          h('span', { class: 'econ-bar-label', title: item.label }, item.icon, item.label),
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
    h('b', { class: 'econ-card-val' }, value),
    sub ? h('span', { class: 'econ-card-sub', text: sub }) : null
  );
}

// ---------- PUIR support ----------

function puirTagInfo(economy, tag, puir) {
  const entry = tag && economy?.countries ? economy.countries[tag] : null;
  const country = entry?.country ?? (tag && tag === economy?.selectedTag ? economy?.country : null);
  const production = entry?.production ?? (tag && tag === economy?.selectedTag ? economy?.production : null);
  const factories = production?.factories ?? null;
  const flags = Array.isArray(country?.flags) ? country.flags : [];
  const knownFlags = flags
    .filter(flag => flag in PUIR_COUNTRY_FLAG_NOTES)
    .map(flag => ({ name: flag, note: PUIR_COUNTRY_FLAG_NOTES[flag] }));
  const role = puir?.roles?.[tag] || '';
  const immigrant = flags.some(flag =>
    flag === 'new_world_nation' || flag === 'north_american_immigrant_nation' || flag === 'south_american_immigrant_nation');
  return {
    tag: tag ? String(tag) : '',
    role,
    utility: /World Bank|Ghost/i.test(role),
    immigrant,
    flags,
    knownFlags,
    injectionCount: Number(factories?.injectionCount) || 0,
    injectedMoney: Number(factories?.injectedMoney) || 0
  };
}

function puirOptionLabel(tag, playerTag, puir) {
  const parts = [tag];
  if (tag === playerTag) parts.push('Player');
  const role = puir?.roles?.[tag];
  if (role) parts.push(role);
  return parts.join(' · ');
}

function puirToggleRow(store, api, puir) {
  const hint = store.puirMode && !puir.detected
    ? 'No PUIR markers detected in this save.'
    : puir.detected
      ? `PUIR detected · ${puir.summary}`
      : 'Show PUIR tags, flags and factory injections when available.';
  return h('div', { class: 'econ-puir-row', id: 'econ-puir-row' },
    h('label', { class: 'econ-puir-toggle' },
      h('input', {
        id: 'econ-puir',
        type: 'checkbox',
        'data-fk': 'econ-puir',
        checked: !!store.puirMode,
        onchange: event => api.change({ puirMode: event.target.checked })
      }),
      h('span', { text: 'PUIR mod support' })
    ),
    h('span', { class: 'econ-puir-sub muted', text: hint })
  );
}

function puirTagNote(store, economy, puir) {
  if (!store.puirMode || !puir.detected) return null;
  const tag = economy.selectedTag;
  const info = puirTagInfo(economy, tag, puir);
  const children = [];
  if (info.role) children.push(h('span', { class: 'econ-puir-role', text: `PUIR role: ${info.role}` }));
  if (info.knownFlags.length) {
    children.push(h('span', { class: 'econ-puir-tag-flags' },
      h('span', { class: 'field-label', text: 'PUIR flags ' }),
      info.knownFlags.map(item => h('span', { class: 'econ-puir-flag', title: item.note, text: item.name }))
    ));
  }
  if (info.injectionCount > 0 || info.injectedMoney > 0) {
    children.push(h('span', {
      text: `Factory injections ${fmtQty(info.injectionCount)} active · ${fmtMoney(info.injectedMoney)} scheduled`
    }));
  }
  if (!children.length) return null;
  return h('div', { class: 'econ-puir-tag-note', id: 'econ-puir-tag-note' }, children);
}

function puirContextNotes(store, economy, section) {
  if (!store?.puirMode) return [];
  const puir = puirAnalysis(economy);
  if (!puir.detected) return [];
  const tag = economy.selectedTag;
  const info = puirTagInfo(economy, tag, puir);
  const notes = [];
  if (section === 'prices') {
    if (puir.worldBankRgoBuys?.count > 0) {
      notes.push(`PUIR World Bank buys excess RGO goods: ${fmtQty(puir.worldBankRgoBuys.count)} raw goods carry standing demand far above real demand; Real demand is shown separately.`);
    }
    notes.push("Precious metal is Victoria II's money good (not traded as a normal good); PUIR turns LCT's precious-metal RGO and world_bank_factory into the World Bank money pump.");
  } else if (section === 'production') {
    notes.push('PUIR World Bank standing RGO purchases support RGO income and prices across every tag.');
    if (info.role && /World Bank/i.test(info.role)) {
      const bank = puir.worldBank;
      if (bank) {
        notes.push(`World Bank (${bank.tag}) runs ${fmtQty(bank.factories)} world_bank_factory buildings${bank.preciousMetalIncome > 0 ? ` and a ${fmtMoney(bank.preciousMetalIncome)} precious-metal RGO (${fmtQty(bank.preciousMetalWorkers)} workers)` : ''}; precious metal is minted directly into money.`);
      }
    } else if (economy.production?.factories?.byType?.some(f => f.building === 'world_bank_factory')) {
      notes.push('world_bank_factory buildings are scripted World Bank infrastructure, not normal factories.');
    }
  } else if (section === 'pops') {
    if (info.immigrant) {
      notes.push('PUIR immigration: new_world_nation tags receive rotating monthly North/South America immigration, reduced emigration, and faster assimilation.');
    }
    if (info.utility) {
      notes.push(`PUIR utility tag (${info.role || 'ghostland'}): scripted population totals are excluded from PUIR rankings.`);
    }
  }
  return notes;
}

function puirCard(store, economy, puir) {
  if (!store.puirMode) return null;
  if (!puir.detected) {
    return h('section', { class: 'econ-section econ-puir-section', id: 'econ-puir-note' },
      h('h3', { class: 'eyebrow', text: 'PUIR mod support' }),
      h('p', { class: 'muted economy-note', text: 'PUIR mod support is on, but no PUIR tags or flags were detected in this save.' })
    );
  }
  const cards = [];
  if (puir.hostNation) {
    cards.push(kpiCard('Host nation', puir.hostNation.tag, 'host_nation flag · host decisions'));
  }
  if (puir.worldBank) {
    const bank = puir.worldBank;
    cards.push(kpiCard('World Bank', bank.label ? `${bank.tag} · ${bank.label}` : bank.tag,
      `${fmtQty(bank.factories)} world_bank_factory${bank.money != null ? ` · ${fmtMoney(bank.money)} treasury` : ''}${bank.extraFactories > 0 ? ` · ${fmtQty(bank.extraFactories)} extra via Restart Bank Construction` : ''}`));
    if (bank.preciousMetalIncome > 0) {
      cards.push(kpiCard('Precious-metal RGO', fmtMoney(bank.preciousMetalIncome),
        `${fmtQty(bank.preciousMetalWorkers)} workers · direct money pump`));
    }
  }
  if (puir.ghostCountry) {
    cards.push(kpiCard('Ghost Country', puir.ghostCountry.tag, 'ghostland utility tag'));
  }
  if (puir.worldBankRgoBuys?.count > 0) {
    cards.push(kpiCard('World Bank RGO demand', `${fmtQty(puir.worldBankRgoBuys.count)} RGO goods`,
      'standing purchases above real demand'));
  }
  cards.push(kpiCard('Factory injections', `${fmtQty(puir.injections.count)} active`,
    `${fmtMoney(puir.injections.money)} scheduled · ${fmtQty(puir.injections.byTag.length)} tags`));
  if (puir.globalFlags.includes('day_one_grants')) {
    cards.push(kpiCard('Day-one grants', 'Fired', 'day_one_grants'));
  }
  if (puir.counts.newWorldNation || puir.counts.northAmericanImmigrantNation || puir.counts.southAmericanImmigrantNation) {
    cards.push(kpiCard('Immigrant nations', fmtQty(puir.counts.newWorldNation), 'new_world_nation flags'));
  }

  const roleTags = Object.keys(puir.roles).sort((a, b) => {
    const rank = role => role.includes('World Bank') ? 0 : role.includes('Ghost country') ? 1 : role.includes('Host nation') ? 2 : 9;
    return rank(puir.roles[a]) - rank(puir.roles[b]) || a.localeCompare(b);
  });
  const tagRows = roleTags.map(tag => {
    const info = puirTagInfo(economy, tag, puir);
    const extras = [];
    if (tag === puir.worldBank?.tag) extras.push(`${fmtQty(puir.worldBank.factories)} world_bank_factory`);
    if (info.injectionCount > 0) extras.push(`${fmtQty(info.injectionCount)} injection${info.injectionCount === 1 ? '' : 's'}`);
    return h('div', { class: 'econ-puir-tag-row', role: 'listitem', 'data-puir-tag': tag },
      h('span', { class: 'econ-puir-tag-name' }, flaggedTag(tag)),
      h('span', { class: 'econ-puir-tag-role', text: info.role || '—' }),
      h('span', { class: 'econ-puir-tag-flags-text', text: info.flags.length ? info.flags.join(', ') : '—' }),
      extras.length ? h('span', { class: 'econ-puir-tag-extra', text: extras.join(' · ') }) : null
    );
  });

  const flagCounts = [
    ['host_nation', puir.counts.hostNation],
    ['ghostland', puir.counts.ghostland],
    ['world_bank_off', puir.counts.worldBankOff],
    ['showing_host_decisions', puir.counts.showingHostDecisions],
    ['deny_grant', puir.counts.denyGrant],
    ['new_world_nation', puir.counts.newWorldNation],
    ['north_american_immigrant_nation', puir.counts.northAmericanImmigrantNation],
    ['south_american_immigrant_nation', puir.counts.southAmericanImmigrantNation],
    ['show_ex_decisions', puir.counts.showExDecisions]
  ].filter(([, count]) => count > 0);

  const globalFlags = puir.relevantGlobalFlags.length
    ? h('div', { class: 'econ-puir-global-flags' },
        h('h4', { class: 'econ-subhead', text: 'PUIR global flags' }),
        h('ul', { class: 'econ-puir-flag-notes' },
          puir.relevantGlobalFlags.map(item => h('li', null,
            h('code', { text: item.name }),
            ' — ',
            item.note
          ))
        )
      )
    : null;

  const injectionRows = puir.injections.byTag.slice(0, 10).map(item => h('div', {
    class: 'econ-puir-inj-row',
    role: 'listitem'
  },
    h('b', null, flaggedTag(item.tag)),
    h('span', { text: `${fmtQty(item.count)} active · ${fmtMoney(item.money)}` })
  ));

  return h('section', {
    class: 'econ-section econ-puir-section econ-puir-card',
    id: 'econ-puir-card',
    'aria-label': 'PUIR mod analysis'
  },
    h('div', { class: 'econ-puir-head' },
      h('h3', { class: 'eyebrow', text: 'PUIR mod analysis' }),
      h('span', { class: 'econ-puir-badge', text: 'PUIR detected' })
    ),
    h('div', { class: 'econ-cards', role: 'list', 'aria-label': 'PUIR summary' }, cards),
    tagRows.length ? h('div', { class: 'econ-puir-tag-list', role: 'list', 'aria-label': 'PUIR tags' }, tagRows) : null,
    flagCounts.length ? h('div', { class: 'econ-puir-flags-wrap' },
      h('h4', { class: 'econ-subhead', text: 'PUIR flags detected' }),
      h('div', { class: 'econ-puir-flags', role: 'list', 'aria-label': 'PUIR flag counts' },
        flagCounts.map(([flag, count]) => h('span', {
          class: 'econ-puir-flag',
          role: 'listitem',
          title: PUIR_COUNTRY_FLAG_NOTES[flag] || flag,
          text: `${flag} ×${fmtQty(count)}`
        }))
      )
    ) : null,
    globalFlags,
    puir.injections.byTag.length ? h('div', { class: 'econ-puir-injections' },
      h('h4', {
        class: 'econ-subhead',
        text: `Factory funding injections · ${fmtQty(puir.injections.count)} active · ${fmtMoney(puir.injections.money)} scheduled`
      }),
      h('div', { class: 'econ-puir-inj-list', role: 'list', 'aria-label': 'Factory injections by tag' }, injectionRows),
      puir.injections.byTag.length > 10
        ? h('p', { class: 'econ-detail-line muted', text: `+${fmtQty(puir.injections.byTag.length - 10)} more tags` })
        : null
    ) : null,
    puir.assumptions.length ? h('ul', { class: 'econ-puir-notes' },
      puir.assumptions.map(line => h('li', { text: line }))) : null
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

function overviewDashboard(economy, store, puir) {
  const { country, pops, production, market } = economy;
  const cards = h('div', { class: 'econ-cards', id: 'econ-cards', role: 'list', 'aria-label': 'Economy summary' },
    economy.selectedTag ? kpiCard('Country', flaggedTag(economy.selectedTag), economy.isPlayer ? 'Player' : null) : null,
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
  const wrap = h('div', { class: 'econ-overview' });
  const puirSection = puirCard(store, economy, puir);
  if (puirSection) wrap.append(puirSection);
  wrap.append(cards);
  const rankings = rankingsPreview(economy);
  if (rankings) wrap.append(rankings);
  const budget = budgetSection(country);
  if (budget) wrap.append(budget);
  const classes = populationChart(pops);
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

function ownershipDashboard(store, economy, api) {
  const { rows } = store;
  const selected = rows.find(row => row.i === store.selected) || rows.find(row => row.tag === economy.selectedTag);
  const selectedTag = selected?.tag || economy.selectedTag;
  const canvas = h('canvas', {
    id: 'econ-map', class: 'econ-map-canvas', role: 'img',
    'aria-label': `Province ownership map${selected ? ` · ${selectedTag} highlighted` : ''}`
  });
  loadWorldMapImage().then(() => {
    if (canvas.isConnected) drawWorldMap(economy, canvas, { selectedTag, owners: economy.tagFilter === 'dead' ? new Map() : undefined });
  }, error => canvas.replaceWith(sectionEmpty(error.message)));
  const legend = h('div', { id: 'econ-rows', class: 'econ-rows econ-map-legend', role: 'list', 'aria-label': 'Province owners' });
  const stopId = selected?.i ?? rows[0]?.i;
  let provinces = 0;
  for (const row of rows) {
    provinces += row.provinces;
    const current = row.i === store.selected;
    legend.append(h('button', {
      type: 'button', class: rowClass('row econ-row econ-row-map', null, current, row.i === store.hover),
      'data-row-id': row.i, 'data-tag': row.tag, tabindex: row.i === stopId ? 0 : -1,
      'aria-current': current ? 'true' : null,
      onmouseenter: () => api.hover(row.i), onclick: () => api.select(row.i)
    },
      h('span', { class: 'row-top' },
        h('span', { class: 'row-name-wrap' },
          h('span', { class: 'chart-swatch', style: { background: tagColor(row.tag, selectedTag, economy.player) } }),
          h('span', { class: 'row-name' }, flaggedTag(row.tag))),
        h('span', { class: 'row-num', text: `${fmtQty(row.provinces)} ${row.provinces === 1 ? 'province' : 'provinces'}` })),
      h('span', { class: 'row-bottom', text: `Population ${fmtQty(row.population)} · RGO ${fmtMoney(row.rgoIncome)}` })));
  }
  attachRowEvents(legend, api);
  return h('section', { class: 'econ-section econ-map' },
    h('h3', { class: 'eyebrow', text: 'Province ownership' }), canvas,
    h('p', { id: 'econ-count', class: 'ledger-count muted',
      text: `${fmtQty(provinces)} provinces · ${fmtQty(sectionTotal(economy, 'map', rows))} owners` }),
    rows.length ? null : sectionEmpty('No province owners match this filter.'), legend);
}

function availableRows(economy, section) {
  if (section === 'map' || section === 'rankings') return true;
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

  const playerTag = economy.player;
  const selectedTag = economy.selectedTag;
  const puir = puirAnalysis(economy);
  if (section !== 'rankings') {
    const tags = economyTags(economy, playerTag, economy.tagFilter);
    inner.append(h('div', { class: 'econ-tag-row' },
      tagFilterControl(economy, api),
      h('label', { class: 'field econ-tag-field' },
        h('span', { class: 'field-label', text: 'Country tag' }),
        h('select', {
          id: 'econ-tag',
          'data-fk': 'econ-tag',
          'aria-label': 'Country tag',
          value: selectedTag,
          disabled: !tags.length,
          onchange: event => api.change({ economyTag: event.target.value })
        }, tags.map(tag => h('option', {
          value: tag,
          text: puirOptionLabel(tag, playerTag, store.puirMode ? puir : null)
        })))
      )
    ));
    if (!tags.length) inner.append(sectionEmpty('No country tags match this filter.'));
  } else {
    inner.append(rankingControls(store, api, economy, puir));
  }
  inner.append(puirToggleRow(store, api, puir));
  if (section !== 'rankings') {
    const tagNote = puirTagNote(store, economy, puir);
    if (tagNote) inner.append(tagNote);
    const contextNotes = puirContextNotes(store, economy, section);
    if (contextNotes.length) {
      inner.append(h('div', { class: 'econ-puir-context', id: 'econ-puir-context' },
        contextNotes.map(text => h('p', { class: 'economy-note muted', text }))));
    }
  }

  if (store.mode !== '2d' && (section === 'overview' || availableRows(economy, section))) {
    inner.append(observatorySlot(section));
  }

  if (section === 'map') {
    inner.append(ownershipDashboard(store, economy, api));
    return inner;
  }

  if (section === 'overview') {
    inner.append(overviewDashboard(economy, store, puir));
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
    const classes = populationChart(pops);
    if (classes) inner.append(classes);
    inner.append(politicalAnalysis(pops));
  }

  if (section === 'prices') inner.append(marketCharts(economy));
  if (section === 'production') inner.append(productionCharts(economy.production));
  if (section === 'rankings') {
    inner.append(rankingsSummaryCards(economy, store));
    const chart = rankingChart(economy);
    if (chart) inner.append(chart);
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
  const maxRankingValue = section === 'rankings'
    ? Math.max(1, ...store.rows.map(row => Math.abs(Number(row.value) || 0)))
    : 1;
  for (const row of store.rows) {
    rows.append(econRowButton(row, section, stopId, selected, hovered, api, { maxValue: maxRankingValue, sort: store.economySort }));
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

function dossierHead(title, meta, icon) {
  return h('header', { class: 'dossier-head' },
    h('h2', { id: 'dossier-title', tabindex: '-1', class: 'dossier-title' }, icon, title),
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
              h('span', { class: 'econ-mover-name' }, goodIcon(price.good), ' ', price.label),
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
    dossierHead(selected.label, `World market · last update ${market.lastUpdate || 'Unknown'}`, goodIcon(selected.good)),
    h('p', { class: 'econ-price-line' },
      h('b', { class: 'econ-price', text: fmtPrice(selected.price) }),
      h('span', { class: 'econ-change ' + trend, text: `${signedChange(selected.change)} (${fmtSignedPct(selected.changePct)})` })
    ),
    lineChart(selected.history, {
      title: 'Price history', label: `${selected.label} price history`, class: 'econ-chart', format: fmtPrice
    }),
    barChart([
      { label: 'Supply', value: selected.supply },
      { label: 'Demand', value: selected.demand },
      { label: 'Real demand', value: selected.realDemand }
    ], { title: 'Supply and demand', label: `${selected.label} supply and demand`, format: fmtQty }),
    h('dl', { class: 'facts econ-facts' },
      fact('Price', fmtPrice(selected.price)),
      fact('Change', `${signedChange(selected.change)} (${fmtSignedPct(selected.changePct)})`),
      fact('Previous price', fmtPrice(selected.previous)),
      fact('Supply', fmtQty(selected.supply)),
      fact('World pool', fmtQty(selected.worldPool)),
      fact('Demand', fmtQty(selected.demand)),
      selected.realDemand !== selected.demand ? fact('Real demand', fmtQty(selected.realDemand)) : null,
      selected.excessDemand > 0 ? fact('Excess demand', fmtQty(selected.excessDemand)) : null,
      fact('Sold', fmtQty(selected.sold)),
      fact('World sold', fmtQty(selected.worldSold)),
      economy.isPlayer ? fact('Player balance', fmtQty(selected.playerBalance)) : null,
      fact('History points', fmtQty(selected.history.length))
    ),
    marketGoodNote(economy.country, selected.good),
    selected.moneyGood
      ? h('p', { class: 'economy-note muted', text: "Money good — precious metal is not traded as a normal good; its output is converted directly into money. In PUIR, the World Bank's precious-metal RGO and world_bank_factory mint money." })
      : null,
    selected.realDemand !== selected.demand && store.puirMode
      ? h('p', { class: 'economy-note muted', text: 'PUIR World Bank standing purchases inflate market demand for this RGO; Real demand excludes the bank purchase order.' })
      : null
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
        fact('Artisan needs', fmtMoney(production.artisans.needsCost)),
        store.puirMode && (production.factories.injectionCount > 0 || production.factories.injectedMoney > 0)
          ? fact('Factory injections', `${fmtQty(production.factories.injectionCount)} active · ${fmtMoney(production.factories.injectedMoney)} scheduled`)
          : null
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
    if (store.puirMode && selected.good === 'precious_metal') {
      facts.push(fact('PUIR', 'Money good — precious metal is converted directly into money (World Bank money pump).'));
    }
  } else {
    facts.push(
      fact('Spending', fmtMoney(selected.spending)),
      fact('Money', fmtMoney(selected.money)),
      fact('Levels', fmtQty(selected.levels)),
      fact('Buildings', fmtQty(selected.count))
    );
    if (store.puirMode && selected.building === 'world_bank_factory') {
      facts.push(fact('PUIR', 'World Bank infrastructure — scripted bank factory (precious_metal → money), not normal industry.'));
    }
  }
  return h('div', { class: 'economy-dossier-body' },
    dossierHead(selected.name, kindLabel, isRgo ? goodIcon(selected.good) : null),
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
    dossierHead(selected.name, 'Population class', popIcon(selected.type)),
    h('p', { class: 'econ-price-line' },
      h('b', { class: 'econ-price', text: fmtQty(selected.population) }),
      h('span', { class: 'muted', text: `${fmtPct(selected.share)} of population` })
    ),
    h('dl', { class: 'facts econ-facts' }, facts),
    politicalAnalysis(selected, true),
    provinces
  );
}

function overviewDossier(store, economy) {
  const { market, country, production, pops } = economy;
  const selectedTag = economy.selectedTag;
  const ranking = rankingSummary(economy, 'overall', selectedTag);
  const meta = market
    ? `Market update ${market.lastUpdate || 'Unknown'} · ${fmtQty(market.historyPoints)} history points`
    : 'No market data recorded';
  const puir = store.puirMode ? puirAnalysis(economy) : null;
  const puirFacts = [];
  if (puir?.detected) {
    const tag = selectedTag;
    const info = puirTagInfo(economy, tag, puir);
    puirFacts.push(fact('PUIR detected', puir.summary));
    if (info.role) puirFacts.push(fact('PUIR role', info.role));
    if (info.knownFlags.length) {
      puirFacts.push(fact('PUIR flags', info.knownFlags.map(item => item.name).join(', '),
        info.knownFlags.map(item => `${item.name}: ${item.note}`).join(' · ')));
    }
    if (info.flags.length > info.knownFlags.length) {
      puirFacts.push(fact('Tag flags', info.flags.join(', ')));
    }
    if (info.injectionCount > 0 || info.injectedMoney > 0) {
      puirFacts.push(fact('Factory injections',
        `${fmtQty(info.injectionCount)} active · ${fmtMoney(info.injectedMoney)} scheduled`));
    }
    if (puir.worldBank && tag === puir.worldBank.tag && puir.worldBank.factories > 0) {
      puirFacts.push(fact('World Bank factories', fmtQty(puir.worldBank.factories)));
      if (puir.worldBank.extraFactories > 0) {
        puirFacts.push(fact('Extra bank builds', `${fmtQty(puir.worldBank.extraFactories)} via Restart Bank Construction`));
      }
      if (puir.worldBank.preciousMetalIncome > 0) {
        puirFacts.push(fact('Precious-metal RGO',
          `${fmtQty(puir.worldBank.preciousMetalWorkers)} workers · ${fmtMoney(puir.worldBank.preciousMetalIncome)}`));
      }
    }
    if (puir.worldBankRgoBuys?.count > 0) {
      puirFacts.push(fact('World Bank RGO demand', `${fmtQty(puir.worldBankRgoBuys.count)} RGO goods above real demand`));
    }
  }
  return h('div', { class: 'economy-dossier-body' },
    dossierHead('Economy overview', meta, selectedTag ? flagBadge(selectedTag) : null),
    h('dl', { class: 'facts econ-facts' },
      fact('Treasury', country ? fmtMoney(country.money) : '—'),
      fact('Monthly balance', country ? fmtMoney(country.balance) : '—'),
      fact('Population', pops ? fmtQty(pops.total) : '—'),
      fact('Literacy', pops ? fmtPct(pops.literacy) : '—'),
      fact('RGO income', production ? fmtMoney(production.rgo.totalIncome) : '—'),
      fact('Factory output', production ? fmtMoney(production.factories.totalIncome) : '—'),
      fact('Overall power', ranking.excluded ? 'Excluded (PUIR utility tag)' : ranking.playerFormatted),
      fact('World rank', ranking.excluded ? '—' : ranking.playerRank ? `#${fmtQty(ranking.playerRank)} of ${fmtQty(ranking.rankedCount)}` : '—'),
      ...puirFacts
    ),
    moversSection(economy)
  );
}

function rankingLeadersGrid(economy, activeMetric, playerTag) {
  const entries = rankingEntries(economy);
  return h('section', { class: 'econ-section rank-leaders' },
    h('h3', { class: 'eyebrow', text: 'Leaders by category' }),
    h('div', { class: 'rank-category-grid', role: 'list', 'aria-label': 'Category leaders' },
      RANKING_CATEGORIES.map(category => {
        const valid = entries
          .filter(entry => entry.metrics[category.id] != null && Number.isFinite(entry.metrics[category.id]))
          .sort((a, b) => a.ranks[category.id] - b.ranks[category.id] || String(a.tag).localeCompare(String(b.tag)));
        const top = valid.slice(0, 3);
        const playerEntry = entries.find(entry => entry.tag === playerTag);
        const playerRank = playerEntry?.ranks[category.id];
        return h('div', {
          class: 'rank-category-card' + (category.id === activeMetric ? ' is-active' : ''),
          role: 'listitem'
        },
          h('h4', { class: 'rank-category-title', text: category.label }),
          top.length
            ? h('div', { class: 'rank-category-rows' }, top.map(entry => h('div', { class: 'rank-category-row' },
              h('span', { class: 'econ-rank-num', text: `#${fmtQty(entry.ranks[category.id])}` }),
              h('span', { class: 'rank-category-tag' }, flaggedTag(entry.tag)),
              h('span', { class: 'rank-category-val', text: formatRankingValue(category.id, entry.metrics[category.id]) })
            )))
            : h('span', { class: 'muted', text: 'No data' }),
          h('p', {
            class: 'rank-category-player muted',
            text: playerRank ? `Player ${playerTag}: #${fmtQty(playerRank)}` : `Player ${playerTag}: —`
          })
        );
      })
    )
  );
}

function rankingComparisonList(economy, entry, activeMetric) {
  const entries = rankingEntries(economy);
  return h('section', { class: 'econ-section rank-compare' },
    h('h3', { class: 'eyebrow', text: 'Comparison across categories' }),
    h('div', { class: 'rank-compare-list', role: 'list', 'aria-label': 'Ranks across categories' },
      RANKING_CATEGORIES.map(category => {
        const rankedCount = entries.filter(candidate =>
          candidate.metrics[category.id] != null && Number.isFinite(candidate.metrics[category.id])).length;
        const rank = entry.ranks[category.id];
        const pct = rank && rankedCount ? Math.max(0, Math.min(1, (rankedCount - rank + 1) / rankedCount)) : 0;
        return h('div', {
          class: 'rank-compare-row' + (category.id === activeMetric ? ' is-active' : ''),
          role: 'listitem'
        },
          h('span', { class: 'rank-compare-label', text: category.label }),
          h('span', { class: 'rank-compare-rank', text: rank ? `#${fmtQty(rank)}` : '—' }),
          h('span', { class: 'econ-rank-bar', 'aria-hidden': 'true' },
            h('span', { class: 'econ-rank-fill', style: { width: (pct * 100).toFixed(1) + '%' } })
          ),
          h('span', { class: 'rank-compare-val', text: formatRankingValue(category.id, entry.metrics[category.id]) })
        );
      })
    )
  );
}

function rankingsDossier(store, economy, api) {
  const metric = resolveRankingMetric(store.economySort);
  const category = rankingCategory(metric);
  const entries = rankingEntries(economy);
  if (!entries.length) return dossierMessage('World rankings', null, 'No country tags match this filter.');
  const summary = rankingSummary(economy, metric);
  const selected = store.rows.find(row => row.i === store.selected) || null;
  if (!selected) {
    const playerTag = economy.player || store.model?.player || '';
    return h('div', { class: 'economy-dossier-body' },
      dossierHead('World rankings', `${fmtQty(summary.tagCount)} tags · ${fmtQty(summary.rankedCount)} ranked by ${category.label.toLowerCase()}`),
      h('p', { class: 'muted economy-guidance', text: category.description }),
      h('dl', { class: 'facts econ-facts' },
        fact('Category', category.label),
        fact('Player rank', summary.playerRank ? `#${fmtQty(summary.playerRank)} of ${fmtQty(summary.rankedCount)}` : '—'),
        fact('Player value', summary.playerFormatted),
        fact('World leader', summary.leader ? `${summary.leader.tag} · ${summary.leader.formatted}` : '—'),
        fact('World median', summary.medianFormatted)
      ),
      rankingLeadersGrid(economy, metric, playerTag)
    );
  }
  const tag = selected.tag;
  const entry = entries.find(candidate => candidate.tag === tag);
  if (!entry) return dossierMessage(tag, null, 'No ranking data was recorded for this tag.');
  const categoryInfo = rankingCategory(selected.metric || metric);
  const rankedCount = entries.filter(candidate =>
    candidate.metrics[categoryInfo.id] != null && Number.isFinite(candidate.metrics[categoryInfo.id])).length;
  return h('div', { class: 'economy-dossier-body' },
    dossierHead([flaggedTag(tag), selected.isPlayer ? ' · Player' : ''],
      `World rank ${selected.rank ? '#' + fmtQty(selected.rank) : '—'} of ${fmtQty(rankedCount)} · ${categoryInfo.label}`),
    h('p', { class: 'econ-price-line' },
      h('b', { class: 'econ-price', text: selected.formatted || '—' }),
      h('span', { class: 'muted', text: categoryInfo.description })
    ),
    h('div', { class: 'rank-dossier-actions' },
      h('button', {
        type: 'button',
        class: 'btn-ghost',
        'data-fk': 'focus-ranking-tag',
        onclick: () => {
          api.change({ economyTag: tag });
          location.hash = '#/economy';
        },
        text: `Inspect ${tag} economy`
      })
    ),
    rankingComparisonList(economy, entry, categoryInfo.id)
  );
}

function ownershipDossier(store, economy) {
  const owner = store.rows.find(row => row.i === store.selected) || store.rows.find(row => row.tag === economy.selectedTag);
  const tag = owner?.tag || economy.selectedTag;
  if (!tag) return dossierMessage('Province ownership', null, 'No country tags match this filter.');
  const entry = economy.countries[tag];
  const provinces = entry?.pops?.provinces ?? [];
  return h('div', { class: 'economy-dossier-body' },
    dossierHead([flaggedTag(tag), ' · Province ownership'], 'Owned provinces, population and resource income'),
    h('dl', { class: 'facts econ-facts' },
      fact('Provinces', fmtQty(owner?.provinces ?? 0)),
      fact('Population', fmtQty(entry?.pops?.total)),
      fact('Literacy', entry?.pops ? fmtPct(entry.pops.literacy) : '—'),
      fact('RGO income', entry?.production ? fmtMoney(entry.production.rgo.totalIncome) : '—'),
      fact('RGO workers', entry?.production ? fmtQty(entry.production.rgo.totalWorkers) : '—')),
    provincesList(provinces) || sectionEmpty('No owned provinces recorded for this tag.'));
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
  else if (section === 'map') inner.append(ownershipDossier(store, economy));
  else if (section === 'rankings') inner.append(rankingsDossier(store, economy, api));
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
  const contextNotes = puirContextNotes(store, economy, section);
  if (contextNotes.length) {
    inner.append(h('section', { class: 'econ-section econ-puir-dossier-notes' },
      h('h3', { class: 'eyebrow', text: 'PUIR notes' }),
      contextNotes.map(text => h('p', { class: 'economy-note muted', text }))
    ));
  }
  return inner;
}
