// Dossier: details of the selected or current thing.
// Every variant has one main heading: h2#dossier-title[tabindex=-1] so the
// router can move focus to it on route change.

import {
  h, fmtNumber, fmtPct, dateLabel, statusLabel, splitBar,
  battleTitle, sideCountry, winnerTag, provinceLabel, effectiveSelected, flaggedTag
} from '../dom.js';
import { prettyGoal, rowsFor } from '../model.js';
import { barChart, pieChart, timelineChart } from '../charts.js';

export function renderDossier(store, api) {
  const route = store.route;
  const model = store.model;
  const inner = h('div', { class: 'panel-inner dossier-inner' + (store.mode === '2d' ? ' is-2d' : '') });

  if (route.view === 'wars') {
    const sel = effectiveSelected(store);
    const war = sel != null ? model.wars[sel] : null;
    if (war) inner.append(warBrief(war));
    else inner.append(overview(model));
  } else if (route.view === 'war') {
    inner.append(warCampaign(store, model.wars[route.w], api));
  } else if (route.view === 'battle') {
    const war = model.wars[route.w];
    inner.append(battleDetail(store, war, war.battles[route.b], api));
  }

  return inner;
}

function statusSeal(kind) {
  const active = kind === 'active';
  return h('span', { class: 'status-seal ' + (active ? 'is-active' : 'is-previous') },
    h('span', { class: 'dot ' + (active ? 'dot-active' : 'dot-previous'), 'aria-hidden': 'true' }),
    statusLabel(kind)
  );
}

function fact(label, value, title) {
  return h('div', { class: 'fact' },
    h('dt', { class: 'eyebrow', text: label }),
    h('dd', { title: title || null, text: value })
  );
}

function openLink(href, label) {
  return h('a', { class: 'open-link', href }, label, h('span', { 'aria-hidden': 'true', text: ' ›' }));
}

function stickyOpen(href, label) {
  return h('div', { class: 'dossier-sticky' }, openLink(href, label));
}

function pagerButton(dir, text, disabled, label, onClick) {
  return h('button', {
    type: 'button',
    class: 'pager-btn pager-' + dir,
    disabled,
    'aria-label': label,
    onclick: onClick,
    text
  });
}

function sideShares(title, [attacker, defender]) {
  return pieChart([
    { label: 'Attackers', value: attacker, color: 'var(--attacker)' },
    { label: 'Defenders', value: defender, color: 'var(--defender)' }
  ], { title, label: title, donut: true, format: fmtNumber });
}

function domainCharts(total, naval, landLoss, navalLoss) {
  if (!total) return h('p', { class: 'muted', text: 'No battles recorded in this war.' });
  const chart = (title, landValue, navalValue) => pieChart([
    { label: 'Land', value: landValue, color: 'var(--brass)' },
    { label: 'Naval', value: navalValue, color: 'var(--defender)' }
  ], { title, label: title, format: fmtNumber });
  return h('section', { class: 'dossier-section' },
    h('h3', { class: 'eyebrow', text: 'Land and naval battles' }),
    chart('Battles by domain', total - naval, naval),
    chart('Recorded losses by domain', landLoss, navalLoss),
    navalLoss && landLoss ? h('p', { class: 'muted', text: 'Land casualties and naval losses use different units. Shares compare the raw counts in the save.' }) : null
  );
}

function warTimelines(wars) {
  const years = new Map();
  let undated = 0;
  for (const war of wars) {
    if (war.firstDay == null) {
      undated++;
      continue;
    }
    const year = Math.floor(war.firstDay / 365);
    if (!years.has(year)) years.set(year, { year, wars: 0, casualties: 0 });
    const row = years.get(year);
    row.wars++;
    row.casualties += war.lossTotal;
  }
  if (!years.size) return h('p', { class: 'muted', text: 'No war start dates recorded.' });
  const ordered = Array.from(years.values()).sort((a, b) => a.year - b.year);
  const timeline = (title, field) => timelineChart(
    ordered.map(row => ({ label: row.year, value: row[field] })),
    { title, label: title, format: fmtNumber }
  );
  return h('section', { class: 'dossier-section' },
    h('h3', { class: 'eyebrow', text: 'War starts' }),
    timeline('Land casualties by war start year', 'casualties'),
    timeline('Wars by start year', 'wars'),
    h('p', { class: 'muted' },
      'Each war’s losses are grouped by its first participant date, not the dates of individual battles.',
      undated ? ` Wars without a start date: ${fmtNumber(undated)}.` : ''
    )
  );
}

function overview(model) {
  const wars = model.wars;
  const totals = model.totals;
  const wrap = h('div', { class: 'overview' });
  wrap.append(h('header', { class: 'dossier-head' },
    h('h2', { id: 'dossier-title', tabindex: '-1', class: 'dossier-title', text: 'Save overview' }),
    h('p', { class: 'dossier-meta muted', text: 'Select a war or battle to inspect it.' })
  ));

  if (!wars.length) {
    wrap.append(h('div', { class: 'empty-state' },
      h('p', { text: 'No wars found in this save.' }),
      h('a', { class: 'open-link', href: '#/load', text: 'Open another' })
    ));
    return wrap;
  }

  const allBattles = [];
  for (const w of wars) for (const b of w.battles) if (!b.naval) allBattles.push({ w, b });
  const topWars = wars.slice()
    .sort((a, b) => b.lossTotal - a.lossTotal || a.i - b.i)
    .slice(0, 5);
  const topBattles = allBattles
    .sort((x, y) => y.b.lossTotal - x.b.lossTotal || x.w.i - y.w.i || x.b.i - y.b.i)
    .slice(0, 5);

  wrap.append(h('p', { class: 'overview-summary muted' },
    `${fmtNumber(totals.wars)} wars · ${fmtNumber(totals.battles)} battles · ${fmtNumber(totals.land)} land casualties`
  ));
  wrap.append(warTimelines(wars));
  if (totals.battles) {
    wrap.append(domainCharts(totals.battles, totals.battles - allBattles.length, totals.land, totals.naval));
  }
  wrap.append(rankSection('Top wars by casualties', topWars.map(w => ({
    href: `#/war/${w.i}`,
    name: w.name,
    meta: `${fmtNumber(w.battles.length)} battles`,
    num: w.lossTotal
  }))));
  wrap.append(rankSection('Top land battles by casualties', topBattles.map(({ w, b }) => ({
    href: `#/war/${w.i}/battle/${b.i}`,
    name: b.name,
    meta: w.name,
    num: b.lossTotal
  }))));
  return wrap;
}

function rankSection(title, items) {
  return h('section', { class: 'dossier-section' },
    h('h3', { class: 'eyebrow', text: title }),
    items.length
      ? h('div', { class: 'overview-list' }, items.map(it => h('a', { class: 'rank-row', href: it.href },
          h('span', { class: 'rank-main' },
            h('span', { class: 'rank-name', text: it.name }),
            h('span', { class: 'rank-meta', text: it.meta })
          ),
          h('span', { class: 'rank-num', text: fmtNumber(it.num) })
        )))
      : h('p', { class: 'muted', text: 'None recorded.' })
  );
}

function briefChips(attackers, defenders) {
  const all = [];
  for (const t of attackers) all.push({ t, side: 'att' });
  for (const t of defenders) all.push({ t, side: 'def' });
  if (!all.length) return h('p', { class: 'muted', text: '—' });
  const shown = all.slice(0, 6);
  const extra = all.slice(6);
  const wrap = h('div', { class: 'chips' },
    shown.map(x => h('span', { class: 'chip ' + x.side },
      h('span', { class: 'sr-only', text: x.side === 'att' ? 'Attacker ' : 'Defender ' }),
      flaggedTag(x.t)
    ))
  );
  if (extra.length) {
    wrap.append(h('span', {
      class: 'chip chip-more',
      title: extra.map(x => x.t).join(', '),
      text: '+' + extra.length
    }));
  }
  return wrap;
}

function belligerentColumns(attackers, defenders) {
  const col = (cls, title, tags) => h('div', { class: 'side-col ' + cls },
    h('h4', { class: 'eyebrow', text: title }),
    tags.length
      ? h('div', { class: 'chips' }, tags.map(t => h('span', { class: 'chip ' + cls }, flaggedTag(t))))
      : h('p', { class: 'muted', text: '—' })
  );
  return h('div', { class: 'belligerents-cols' },
    col('att', 'Attackers', attackers),
    col('def', 'Defenders', defenders)
  );
}

function lossLegend(land) {
  return h('div', { class: 'cas-legend' },
    h('span', { class: 'att' },
      h('i', { class: 'key-dot att', 'aria-hidden': 'true' }),
      'Attackers ',
      h('b', { text: fmtNumber(land[0]) })
    ),
    h('span', { class: 'def' },
      h('b', { text: fmtNumber(land[1]) }),
      ' Defenders',
      h('i', { class: 'key-dot def', 'aria-hidden': 'true' })
    )
  );
}

function durationFact(war) {
  if (war.duration == null) return fact('Duration', 'Unknown');
  const through = war.war.kind === 'active' ? 'save date'
    : war.war.endDate ? dateLabel(war.war.endDate) : 'last recorded action only';
  return fact('Duration', `${fmtNumber(war.duration)} ${war.duration === 1 ? 'day' : 'days'} · through ${through}`);
}

function warBrief(war) {
  const raw = war.war;
  const land = war.landLoss;
  const wins = war.wins;

  return h('article', { class: 'war-brief' },
    h('header', { class: 'dossier-head' },
      h('h2', { id: 'dossier-title', tabindex: '-1', class: 'dossier-title', text: war.name }),
      h('div', { class: 'dossier-meta' }, statusSeal(raw.kind))
    ),
    h('dl', { class: 'facts' },
      fact('War goal', prettyGoal(raw.wargoal), raw.wargoal || null),
      fact('First date', dateLabel(raw.firstDate)),
      fact('Last action', dateLabel(raw.start)),
      durationFact(war),
      fact('Battles', fmtNumber(war.battles.length))
    ),
    h('section', { class: 'dossier-section' },
      h('h3', { class: 'eyebrow', text: 'Belligerents' }),
      briefChips(raw.attackers, raw.defenders)
    ),
    h('section', { class: 'dossier-section' },
      h('h3', { class: 'eyebrow', text: 'Land casualties' }),
      splitBar(land[0], land[1], {
        class: 'split-lg',
        label: `Attacker land casualties ${fmtNumber(land[0])}, defender ${fmtNumber(land[1])}`
      }),
      lossLegend(land),
      h('p', { class: 'total-line muted' },
        `Total ${fmtNumber(war.lossTotal)} land casualties · Attackers won ${fmtNumber(wins[0])}, Defenders won ${fmtNumber(wins[1])}`
      )
    ),
    h('div', { class: 'dossier-actions' }, openLink(`#/war/${war.i}`, 'Open campaign')),
    stickyOpen(`#/war/${war.i}`, 'Open campaign')
  );
}

function previewCard(war, vm) {
  const b = vm.battle;
  const att = sideCountry(b.attacker);
  const def = sideCountry(b.defender);
  const win = winnerTag(vm);
  const href = `#/war/${war.i}/battle/${vm.i}`;
  const prov = provinceLabel(b.location);
  return h('article', { class: 'preview-card', 'aria-label': 'Selected battle' },
    h('div', { class: 'eyebrow', text: 'Selected battle' }),
    h('h3', null, h('a', { href, text: vm.name })),
    h('p', { class: 'preview-meta' },
      prov ? prov + ' · ' : '',
      vm.naval ? 'naval' : 'land',
      ' · ',
      flaggedTag(att), ' vs ', flaggedTag(def)
    ),
    h('p', { class: 'preview-stats' },
      h('span', { class: 'win-mark', text: `${win} won` }),
      h('span', { text: `Losses ${fmtNumber(vm.loss[0])} vs ${fmtNumber(vm.loss[1])} (${fmtNumber(vm.lossTotal)} total)` })
    ),
    openLink(href, 'Open engagement')
  );
}

function participantChart(battles) {
  const counts = new Map();
  function count(tag) {
    if (tag && tag !== '---') counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  for (const { battle } of battles) {
    const attacker = battle.attacker.country.trim(), defender = battle.defender.country.trim();
    count(attacker);
    if (defender !== attacker) count(defender);
  }
  const items = Array.from(counts, ([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const title = 'Battles per belligerent';
  return barChart(items, { title, label: title, format: fmtNumber });
}

function warCampaign(store, war, api) {
  const raw = war.war;
  const land = war.landLoss;
  const navalLoss = war.navalLoss;
  const wins = war.wins;
  const battles = war.battles;
  const sel = effectiveSelected(store);
  const selectedBattle = sel != null ? battles[sel] : null;
  const navalCount = battles.reduce((n, b) => n + (b.naval ? 1 : 0), 0);

  const wrap = h('div', { class: 'war-campaign' });
  if (selectedBattle) wrap.append(previewCard(war, selectedBattle));

  wrap.append(
    h('header', { class: 'dossier-head' },
      h('div', { class: 'eyebrow', text: 'Campaign' }),
      h('h2', { id: 'dossier-title', tabindex: '-1', class: 'dossier-title', text: war.name }),
      h('div', { class: 'dossier-meta' }, statusSeal(raw.kind))
    ),
    h('dl', { class: 'facts' },
      fact('War goal', prettyGoal(raw.wargoal), raw.wargoal || null),
      fact('First date', dateLabel(raw.firstDate)),
      fact('Last action', dateLabel(raw.start)),
      durationFact(war),
      fact('Battles', fmtNumber(battles.length))
    ),
    h('section', { class: 'dossier-section' },
      h('h3', { class: 'eyebrow', text: 'Belligerents' }),
      belligerentColumns(raw.attackers, raw.defenders),
      participantChart(battles)
    ),
    h('section', { class: 'dossier-section' },
      h('h3', { class: 'eyebrow', text: 'Balance of losses (land)' }),
      splitBar(land[0], land[1], {
        class: 'split-lg',
        label: `Attacker land casualties ${fmtNumber(land[0])}, defender ${fmtNumber(land[1])}`
      }),
      lossLegend(land),
      h('p', { class: 'total-line muted', text: `Total ${fmtNumber(war.lossTotal)} land casualties` })
    ),
    domainCharts(battles.length, navalCount, war.lossTotal, navalLoss[0] + navalLoss[1]),
    h('section', { class: 'dossier-section' },
      h('h3', { class: 'eyebrow', text: 'Battles won' }),
      sideShares('Battle wins by side', wins),
      h('div', { class: 'wins-row' },
        h('div', { class: 'win-box att' },
          h('span', { class: 'eyebrow', text: 'Attackers' }),
          h('b', { text: fmtNumber(wins[0]) }),
          h('span', { class: 'win-label', text: 'battles won' })
        ),
        h('div', { class: 'win-box def' },
          h('span', { class: 'eyebrow', text: 'Defenders' }),
          h('b', { text: fmtNumber(wins[1]) }),
          h('span', { class: 'win-label', text: 'battles won' })
        )
      )
    )
  );

  if (navalCount > 0) {
    wrap.append(h('p', { class: 'naval-line' },
      h('span', { class: 'naval-mark', 'aria-hidden': 'true', text: '⚓' }),
      `${navalCount} naval ${navalCount === 1 ? 'battle' : 'battles'} · ${fmtNumber(navalLoss[0] + navalLoss[1])} naval losses (as recorded)`
    ));
  }

  const siblings = rowsFor(store, true);
  const pos = siblings.findIndex(x => x.i === war.i);
  const prev = siblings[pos - 1];
  const next = siblings[pos + 1];
  wrap.append(h('nav', { class: 'pager', 'aria-label': 'Campaign navigation' },
    pagerButton('prev', '‹ previous war', !prev, prev ? `Previous war: ${prev.name}` : 'Previous war', () => api.step(-1)),
    pagerButton('next', 'next war ›', !next, next ? `Next war: ${next.name}` : 'Next war', () => api.step(1))
  ));

  if (selectedBattle) wrap.append(stickyOpen(`#/war/${war.i}/battle/${selectedBattle.i}`, 'Open engagement'));
  return wrap;
}

function sideCard(title, sideClass, side, size, loss, frac, naval, won) {
  const country = sideCountry(side);
  const leader = side.leader.trim();
  const hasUnits = side.units.length > 0;
  const strengthText = hasUnits ? fmtNumber(size) : '—';
  const pct = !naval && size > 0 ? fmtPct(frac) : '';
  const label = title + ': ' + (country === '—' ? 'no country recorded' : country);

  return h('section', { class: 'side-card side-' + sideClass + (won ? ' is-winner' : ''), 'aria-label': label },
    h('div', { class: 'side-card-head' },
      h('span', { class: 'eyebrow', text: title }),
      h('span', { class: 'side-country' }, flaggedTag(country))
    ),
    h('div', { class: 'side-leader' },
      h('span', { class: 'eyebrow', text: 'Leader' }),
      h('span', { class: 'leader-name' + (leader ? '' : ' muted'), text: leader || 'No leader' })
    ),
    h('dl', { class: 'side-stats' },
      h('div', { class: 'side-stat' },
        h('dt', { class: 'eyebrow', text: 'Strength' }),
        h('dd', { class: 'stat-num', text: strengthText, title: hasUnits ? null : 'strength not recorded' })
      ),
      h('div', { class: 'side-stat' },
        h('dt', { class: 'eyebrow', text: 'Losses' }),
        h('dd', null,
          h('span', { class: 'stat-num', text: fmtNumber(loss) }),
          pct ? h('span', { class: 'stat-pct', text: ` (${pct})` }) : null
        )
      )
    ),
    h('p', { class: 'side-outcome', text: won ? 'Winner' : 'Defeated' })
  );
}

function unitTable(units, size, attSide, defSide) {
  const max = units.reduce((m, u) => Math.max(m, u.a ?? 0, u.d ?? 0), 0);
  const hasA = attSide.units.length > 0;
  const hasD = defSide.units.length > 0;

  const row = (u) => {
    const av = u.a !== undefined;
    const dv = u.d !== undefined;
    const aw = av && u.a > 0 ? (u.a / max * 100).toFixed(2) + '%' : '0%';
    const dw = dv && u.d > 0 ? (u.d / max * 100).toFixed(2) + '%' : '0%';
    return h('tr', null,
      h('td', { class: 'unit-name', text: u.label }),
      h('td', { class: 'num unit-cell' },
        h('span', { class: 'unit-val' + (av ? '' : ' unit-miss'), text: av ? fmtNumber(u.a) : '—' }),
        h('span', { class: 'unit-bar att-bars', 'aria-hidden': 'true' }, h('i', { style: { width: aw } }))
      ),
      h('td', { class: 'num unit-cell' },
        h('span', { class: 'unit-val' + (dv ? '' : ' unit-miss'), text: dv ? fmtNumber(u.d) : '—' }),
        h('span', { class: 'unit-bar def-bars', 'aria-hidden': 'true' }, h('i', { style: { width: dw } }))
      )
    );
  };

  return h('table', { class: 'unit-table' },
    h('caption', { class: 'sr-only', text: 'Unit strengths' }),
    h('thead', null,
      h('tr', null,
        h('th', { scope: 'col', text: 'Unit' }),
        h('th', { scope: 'col', class: 'num', text: 'Attacker' }),
        h('th', { scope: 'col', class: 'num', text: 'Defender' })
      )
    ),
    h('tbody', null, units.map(row)),
    h('tfoot', null,
      h('tr', null,
        h('td', { text: 'Total' }),
        h('td', { class: 'num unit-cell' }, h('span', { class: 'unit-val', text: hasA ? fmtNumber(size[0]) : '—' })),
        h('td', { class: 'num unit-cell' }, h('span', { class: 'unit-val', text: hasD ? fmtNumber(size[1]) : '—' }))
      )
    )
  );
}

function unitFamilyChart(units) {
  const totals = new Map();
  for (const { family, a = 0, d = 0 } of units) {
    totals.set(family, (totals.get(family) || 0) + a + d);
  }
  const items = Array.from(totals, ([family, value]) => ({
    label: family[0].toUpperCase() + family.slice(1), value
  })).sort((a, b) => b.value - a.value);
  const title = 'Unit families · both sides';
  return barChart(items, { title, label: title, format: fmtNumber });
}

function battleDetail(store, war, vm, api) {
  const b = vm.battle;
  const attSide = b.attacker;
  const defSide = b.defender;
  const attTag = sideCountry(attSide);
  const defTag = sideCountry(defSide);
  const attWon = b.attackerWon;
  const win = winnerTag(vm);
  const prov = provinceLabel(b.location);
  const domain = vm.naval ? 'naval' : 'land';
  const meta = `${prov ? prov + ' · ' : ''}${domain} · ${fmtNumber(vm.lossTotal)} ${vm.naval ? 'naval losses' : 'casualties'}`;

  const wrap = h('div', { class: 'battle-detail' });
  wrap.append(
    h('header', { class: 'dossier-head' },
      h('div', { class: 'eyebrow', text: war.name }),
      h('h2', { id: 'dossier-title', tabindex: '-1', class: 'dossier-title', text: battleTitle(vm) }),
      h('p', { class: 'dossier-meta', text: meta })
    ),
    h('div', { class: 'battle-result' },
      h('span', { class: 'side-tag att' + (attWon ? ' is-winner' : ' is-loser') },
        flaggedTag(attTag),
        h('span', { class: 'sr-only', text: attWon ? ' winner' : ' defeated' })
      ),
      h('span', { class: 'verdict-wrap' },
        h('span', { class: 'verdict', text: 'VICTORY' }),
        h('span', { class: 'verdict-sub', text: `${win} won` })
      ),
      h('span', { class: 'side-tag def' + (!attWon ? ' is-winner' : ' is-loser') },
        flaggedTag(defTag),
        h('span', { class: 'sr-only', text: !attWon ? ' winner' : ' defeated' })
      )
    ),
    h('div', { class: 'sides-grid' },
      sideCard('Attacker', 'att', attSide, vm.size[0], vm.loss[0], vm.lossFrac[0], vm.naval, attWon),
      sideCard('Defender', 'def', defSide, vm.size[1], vm.loss[1], vm.lossFrac[1], vm.naval, !attWon)
    ),
    h('section', { class: 'dossier-section' },
      h('h3', { class: 'eyebrow', text: 'Participation' }),
      sideShares('Recorded strength by side', vm.size) || h('p', { class: 'muted', text: 'No strength recorded.' }),
      sideShares(vm.naval ? 'Naval loss share' : 'Casualty share', vm.loss) || h('p', { class: 'muted', text: 'No losses recorded.' })
    ),
    h('section', { class: 'dossier-section' },
      h('h3', { class: 'eyebrow', text: 'Units' }),
      unitFamilyChart(vm.units),
      vm.units.length ? unitTable(vm.units, vm.size, attSide, defSide) : h('p', { class: 'muted', text: 'No unit data' })
    )
  );

  const siblings = store.rows;
  const pos = siblings.findIndex(x => x.i === vm.i);
  const prev = siblings[pos - 1];
  const next = siblings[pos + 1];
  wrap.append(h('nav', { class: 'pager', 'aria-label': 'Battle navigation' },
    pagerButton('prev', '‹ previous battle', !prev, prev ? `Previous battle: ${prev.name}` : 'Previous battle', () => api.step(-1)),
    pagerButton('next', 'next battle ›', !next, next ? `Next battle: ${next.name}` : 'Next battle', () => api.step(1))
  ));

  return wrap;
}
