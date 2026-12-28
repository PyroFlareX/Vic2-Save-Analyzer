import { buildEconomy, economyRowsFor } from './economyModel.js';

export const isShip = name => /frigate|man_?o_?war|transport|ironclad|cruiser|raider|monitor|battleship|dreadnought|destroyer|submarine|carrier|galley/i.test(name);

export function family(name) {
  if (isShip(name)) return 'ship';
  if (/guard|engineer/i.test(name)) return 'guard';
  if (/hussar|cavalry|cuirassier|dragoon/i.test(name)) return 'horse';
  if (/artillery/i.test(name)) return 'guns';
  return 'infantry';
}

export function sideOf(war, battle) {
  const a = battle.attacker.country, d = battle.defender.country;
  return Number((war.defenders.includes(a) && !war.attackers.includes(a)) ||
    (war.attackers.includes(d) && !war.defenders.includes(d)));
}

export function figureRatio(size, cap = 500) {
  if (size <= cap) return 1;
  const base = 10 ** Math.floor(Math.log10(size / cap));
  for (const m of [1, 2, 5, 10]) if (size <= cap * base * m) return base * m;
}

const title = text => text.replaceAll('_', ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
export const prettyGoal = goal => title(goal.replace(/_casus_belli$/, '')) || '—';

function engagement(war, battle, i) {
  const types = new Map();
  const size = [0, 0], loss = [battle.attacker.losses, battle.defender.losses];
  for (const [index, side] of [battle.attacker, battle.defender].entries()) {
    const key = index ? 'd' : 'a';
    for (const [name, count] of side.units) {
      if (!name) continue;
      if (!types.has(name)) types.set(name, { name, label: title(name), family: family(name) });
      const unit = types.get(name);
      unit[key] = (unit[key] ?? 0) + count;
      size[index] += count;
    }
  }
  const combined = u => (u.a ?? 0) + (u.d ?? 0);
  const units = Array.from(types.values()).sort((x, y) => combined(y) - combined(x));
  const naval = units.some(unit => unit.family === 'ship');
  return {
    i, battle, name: battle.name.trim() || '(unnamed battle)', units, naval, size, loss,
    flipped: sideOf(war, battle), lossTotal: loss[0] + loss[1], strength: size[0] + size[1],
    lossFrac: size.map((n, j) => n > 0 && !naval ? Math.max(0, Math.min(1, loss[j] / n)) : 0)
  };
}

// Victoria II uses a 365-day calendar. The save's 1.1.1 sentinel is not a date.
const monthDays = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
function gameDay(raw) {
  if (!raw || raw === '1.1.1') return null;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > monthDays[month] - monthDays[month - 1]) return null;
  return year * 365 + monthDays[month - 1] + day - 1;
}

export function buildModel({ date, player, wars: records, economy }) {
  const totals = { wars: records.length, active: 0, previous: 0, battles: 0, land: 0, naval: 0, empty: 0 };
  let maxSideLoss = 0;
  const saveDay = gameDay(date);
  const wars = records.map((war, i) => {
    const landLoss = [0, 0], navalLoss = [0, 0], wins = [0, 0];
    const battles = war.battles.map((battle, j) => {
      const vm = engagement(war, battle, j);
      const side = vm.flipped;
      const losses = vm.naval ? navalLoss : landLoss;
      losses[side] += vm.loss[0];
      losses[1 - side] += vm.loss[1];
      wins[battle.attackerWon ? side : 1 - side]++;
      return vm;
    });
    const lossTotal = landLoss[0] + landLoss[1];
    totals[war.kind]++;
    totals.battles += battles.length;
    if (!battles.length) totals.empty++;
    totals.land += lossTotal;
    totals.naval += navalLoss[0] + navalLoss[1];
    maxSideLoss = Math.max(maxSideLoss, ...landLoss);
    const firstDay = gameDay(war.firstDate);
    const lastDay = war.kind === 'active' ? saveDay : gameDay(war.endDate || war.start);
    const duration = firstDay != null && lastDay != null && lastDay >= firstDay ? lastDay - firstDay : null;
    return {
      i, war, name: war.name.trim() || '(unnamed war)', battles, landLoss, navalLoss, wins, lossTotal,
      firstDay, duration
    };
  });
  return { date, player, wars, totals, maxSideLoss, economy: buildEconomy(economy) };
}

const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const winner = row => (row.battle.attackerWon ? row.battle.attacker : row.battle.defender).country;
const compare = {
  name: (a, b) => order.compare(a.name, b.name),
  status: (a, b) => order.compare(a.war.kind, b.war.kind),
  goal: (a, b) => order.compare(a.war.wargoal, b.war.wargoal),
  action: (a, b) => order.compare(b.war.start, a.war.start),
  firstDate: (a, b) => (a.firstDay ?? Number.MAX_SAFE_INTEGER) - (b.firstDay ?? Number.MAX_SAFE_INTEGER),
  duration: (a, b) => (b.duration ?? -1) - (a.duration ?? -1),
  wins: (a, b) => b.wins[0] - a.wins[0],
  battles: (a, b) => b.battles.length - a.battles.length,
  casualties: (a, b) => b.lossTotal - a.lossTotal,
  domain: (a, b) => Number(a.naval) - Number(b.naval),
  strength: (a, b) => b.strength - a.strength,
  province: (a, b) => order.compare(a.battle.location, b.battle.location),
  winner: (a, b) => order.compare(winner(a), winner(b))
};

export function rowsFor(store, wars = store.route.view === 'wars') {
  if (store.route.view === 'economy') return economyRowsFor(store);
  const { model, route, filter, hideEmpty, query, sort, warSort, battleDomain = 'all' } = store;
  const reverse = wars ? store.warsReverse : store.battlesReverse;
  const key = wars ? sort : warSort;
  let rows;
  if (wars) {
    const needle = query.trim().toLowerCase();
    rows = model.wars.filter(({ name, war, battles }) =>
      (filter === 'all' || filter === war.kind) && (!hideEmpty || battles.length) &&
      (!needle || [name, war.wargoal, prettyGoal(war.wargoal), ...war.attackers, ...war.defenders]
        .some(s => s.toLowerCase().includes(needle))));
  } else {
    const battles = model.wars[route.w].battles;
    rows = battleDomain === 'all' ? battles.slice() : battles.filter(b => b.naval === (battleDomain === 'naval'));
  }
  if (compare[key]) rows.sort(compare[key]);
  return reverse ? rows.reverse() : rows;
}
