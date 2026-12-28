// Economy view-model: normalizes the parser's `economy` section into values
// that the dashboard and dossier can render without defensive checks.

import { ownershipStats } from './worldMap.js';

const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const num = (value, fallback = 0) => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const finiteOr = (value, fallback) => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const text = value => value == null ? '' : String(value).trim();

const words = value => text(value).replaceAll('_', ' ').replace(/\s+/g, ' ').trim();

function titleLabel(value) {
  const s = words(value);
  if (!s) return '—';
  return s.replace(/(^|\s)(\S)/g, (_, gap, first) => gap + first.toUpperCase());
}

function flagList(raw) {
  if (!Array.isArray(raw)) return [];
  const flags = [];
  for (const value of raw) {
    const flag = text(value);
    if (flag) flags.push(flag);
  }
  return Array.from(new Set(flags)).sort((a, b) => order.compare(a, b));
}

export function goodLabel(good) {
  return titleLabel(good);
}

export function popLabel(pop) {
  return titleLabel(pop);
}

export function buildingLabel(building) {
  return titleLabel(building);
}

export function focusLabel(focus) {
  return titleLabel(focus);
}

function moneyValue(value) {
  const n = finiteOr(value, 0);
  const rounded = Math.round(n);
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  const digits = Math.abs(safe).toLocaleString('en-US');
  return safe < 0 ? `-£${digits}` : `£${digits}`;
}

export function fmtMoney(value) {
  return moneyValue(value);
}

export function fmtPrice(value) {
  const n = finiteOr(value, 0);
  const safe = Object.is(n, -0) ? 0 : n;
  const body = Math.abs(safe).toFixed(2);
  return safe < 0 ? `-£${body}` : `£${body}`;
}

export function fmtQty(value) {
  const n = finiteOr(value, 0);
  const rounded = Math.round(n);
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe.toLocaleString('en-US');
}

export function fmtPct(frac) {
  const n = num(frac);
  return Math.round(Math.max(0, Math.min(1, n)) * 100) + '%';
}

export function fmtSignedPrice(value) {
  const n = finiteOr(value, 0);
  if (n > 0) return '+' + fmtPrice(n);
  return fmtPrice(n);
}

export function fmtSignedPct(value) {
  const n = finiteOr(value, 0);
  if (n > 0) return '+' + n.toFixed(1) + '%';
  if (n < 0) return n.toFixed(1) + '%';
  return '0.0%';
}

export const RANKING_CATEGORIES = [
  { id: 'overall', label: 'Overall power', description: 'Composite index of Treasury, income, population, literacy and industry.' },
  { id: 'treasury', label: 'Treasury', description: 'Gold and silver held by the national government.' },
  { id: 'balance', label: 'Monthly balance', description: 'Monthly budget surplus or deficit.' },
  { id: 'income', label: 'Monthly income', description: 'Total monthly government income.' },
  { id: 'expenses', label: 'Monthly expenses', description: 'Total monthly government spending.' },
  { id: 'taxBase', label: 'Tax base', description: 'Assessable tax base used to fund the state.' },
  { id: 'population', label: 'Population', description: 'Total population across owned provinces.' },
  { id: 'literacy', label: 'Literacy', description: 'Weighted literacy rate of the population.' },
  { id: 'rgo', label: 'RGO income', description: 'Income from resource-gathering provinces.' },
  { id: 'factoryOutput', label: 'Factory output', description: 'Income produced by state factories.' },
  { id: 'output', label: 'Total production', description: 'Combined RGO, factory and artisan production.' },
  { id: 'factories', label: 'Factories', description: 'Number of factory buildings across the country.' },
  { id: 'workforce', label: 'Workforce', description: 'RGO and factory workers combined.' },
  { id: 'provinces', label: 'Provinces', description: 'Owned provinces recorded in the country.' },
  { id: 'states', label: 'States', description: 'States administered by the national government.' }
];

const RANKING_BY_ID = new Map(RANKING_CATEGORIES.map(category => [category.id, category]));
const MONEY_RANKINGS = new Set(['treasury', 'balance', 'income', 'expenses', 'taxBase', 'rgo', 'factoryOutput', 'output']);

export function rankingCategory(id) {
  return RANKING_BY_ID.get(text(id)) || RANKING_CATEGORIES[0];
}

export function resolveRankingMetric(value) {
  const id = text(value);
  return RANKING_BY_ID.has(id) ? id : RANKING_CATEGORIES[0].id;
}

export function formatRankingValue(metric, value) {
  if (value == null) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (metric === 'overall') return n.toFixed(1);
  if (metric === 'literacy') return fmtPct(n);
  if (MONEY_RANKINGS.has(metric)) return fmtMoney(n);
  return fmtQty(n);
}

export const ECONOMY_SECTIONS = [
  { id: 'overview', label: 'Overview', hash: '#/economy' },
  { id: 'rankings', label: 'Rankings', hash: '#/economy/rankings' },
  { id: 'prices', label: 'Prices', hash: '#/economy/prices' },
  { id: 'production', label: 'Production', hash: '#/economy/production' },
  { id: 'pops', label: 'Population', hash: '#/economy/pops' },
  { id: 'map', label: 'Map', hash: '#/economy/map' }
];

export function economySection(id) {
  return ECONOMY_SECTIONS.find(section => section.id === id) || ECONOMY_SECTIONS[0];
}

export function defaultEconomySort(section) {
  if (section === 'rankings') return 'overall';
  if (section === 'prices') return 'price';
  if (section === 'production') return 'income';
  if (section === 'pops') return 'population';
  return 'name';
}

export function economySortOptions(section) {
  if (section === 'rankings') {
    return RANKING_CATEGORIES.map(category => ({ value: category.id, label: category.label }));
  }
  if (section === 'prices') {
    return [
      { value: 'price', label: 'Price' },
      { value: 'change', label: 'Change' },
      { value: 'changePct', label: 'Change (%)' },
      { value: 'supply', label: 'Supply' },
      { value: 'demand', label: 'Demand' },
      { value: 'realDemand', label: 'Real demand' },
      { value: 'excessDemand', label: 'Excess demand' },
      { value: 'name', label: 'Good' }
    ];
  }
  if (section === 'production') {
    return [
      { value: 'income', label: 'Income' },
      { value: 'workers', label: 'Workers' },
      { value: 'levels', label: 'Factory levels' },
      { value: 'count', label: 'Factory count' },
      { value: 'name', label: 'Name' }
    ];
  }
  if (section === 'pops') {
    return [
      { value: 'population', label: 'Population' },
      { value: 'literacy', label: 'Literacy' },
      { value: 'money', label: 'Money' },
      { value: 'militancy', label: 'Militancy' },
      { value: 'consciousness', label: 'Consciousness' },
      { value: 'everydayNeeds', label: 'Everyday needs' },
      { value: 'name', label: 'Class' }
    ];
  }
  return [];
}

function numberHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(value => finiteOr(value, NaN)).filter(Number.isFinite);
}

function normalizeMarket(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawPrices = Array.isArray(source.prices)
    ? source.prices
    : source.prices && typeof source.prices === 'object'
      ? Object.entries(source.prices).map(([good, value]) =>
          value && typeof value === 'object' ? { good, ...value } : { good, price: value })
      : [];
  const prices = rawPrices.map(entry => {
    const item = entry && typeof entry === 'object' ? entry : {};
    const good = text(item.good ?? item.name ?? item.id);
    const history = numberHistory(item.history ?? item.priceHistory ?? item.price_history);
    const price = num(item.price, history.length ? history[history.length - 1] : 0);
    const previous = finiteOr(item.previous ?? item.lastPrice ?? item.last_price,
      history.length > 1 ? history[history.length - 2] : price);
    const change = finiteOr(item.change, price - previous);
    const changePct = finiteOr(item.changePct ?? item.change_pct ?? item.changePercent,
      previous ? num((change / previous) * 100) : 0);
    const demand = num(item.demand);
    const realDemand = finiteOr(item.realDemand ?? item.real_demand, demand);
    return {
      good,
      label: goodLabel(good),
      moneyGood: good === 'precious_metal',
      price,
      previous,
      change,
      changePct,
      supply: num(item.supply ?? item.supplyPool ?? item.supply_pool),
      worldPool: num(item.worldPool ?? item.world_pool),
      demand,
      realDemand,
      excessDemand: Math.max(0, demand - realDemand),
      sold: num(item.sold),
      worldSold: num(item.worldSold ?? item.world_sold),
      playerBalance: num(item.playerBalance ?? item.player_balance),
      history
    };
  }).sort((a, b) => order.compare(a.good, b.good));
  prices.forEach((price, i) => { price.i = i; });
  const longest = prices.reduce((max, price) => Math.max(max, price.history.length), 0);
  return {
    lastUpdate: text(source.lastUpdate ?? source.last_update ?? source.date),
    historyPoints: Math.max(0, Math.round(finiteOr(source.historyPoints ?? source.history_points, longest))),
    prices
  };
}

function breakdownSpecs(kind) {
  if (kind === 'income') {
    return [
      { key: 'poorTax', label: 'Poor tax' },
      { key: 'middleTax', label: 'Middle tax' },
      { key: 'richTax', label: 'Rich tax' },
      { key: 'tariffs', label: 'Tariffs' },
      { key: 'other', label: 'Other' }
    ];
  }
  return [
    { key: 'education', label: 'Education' },
    { key: 'crime', label: 'Crime' },
    { key: 'social', label: 'Social' },
    { key: 'military', label: 'Military' },
    { key: 'other', label: 'Other' }
  ];
}

function normalizeBreakdown(raw, kind, totalRaw) {
  const specs = breakdownSpecs(kind);
  let values;
  if (Array.isArray(raw)) {
    const nums = raw.map(value => num(value));
    values = specs.map((spec, index) => {
      if (index < specs.length - 1) return nums[index] ?? 0;
      let sum = 0;
      for (let i = index; i < nums.length; i++) sum += nums[i];
      return sum;
    });
  } else if (raw && typeof raw === 'object') {
    const entries = Object.entries(raw).map(([key, value]) =>
      value && typeof value === 'object'
        ? { key, label: value.label ?? value.name, value: value.value ?? value.amount ?? value.total }
        : { key, value });
    const total = finiteOr(totalRaw, entries.reduce((sum, entry) => sum + num(entry.value), 0));
    return entries.map(entry => {
      const value = num(entry.value);
      return {
        key: text(entry.key) || 'other',
        label: text(entry.label) || titleLabel(entry.key),
        value,
        share: total > 0 ? value / total : 0
      };
    });
  } else {
    values = specs.map(() => 0);
  }
  const sum = values.reduce((acc, value) => acc + value, 0);
  const total = finiteOr(totalRaw, sum);
  return specs.map((spec, index) => ({
    key: spec.key,
    label: spec.label,
    value: values[index] ?? 0,
    share: total > 0 ? (values[index] ?? 0) / total : 0
  }));
}

function normalizeStockpile(raw) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && typeof entry === 'object') {
        const good = text(entry.good ?? entry.name ?? entry.type ?? entry.id);
        entries.push({ good, label: goodLabel(good), amount: num(entry.amount ?? entry.quantity ?? entry.value) });
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [good, amount] of Object.entries(raw)) {
      entries.push({ good, label: goodLabel(good), amount: num(amount) });
    }
  }
  return entries.sort((a, b) => order.compare(a.good, b.good));
}

const truthy = value => value === true || value === 'yes' || value === 'true' || value === 1 || value === '1';

function normalizeTrade(raw) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const good = text(entry.good ?? entry.name ?? entry.id);
      entries.push({
        good,
        label: goodLabel(good),
        limit: num(entry.limit ?? entry.amount),
        buy: truthy(entry.buy),
        automate: truthy(entry.automate ?? entry.automateTrade ?? entry.automate_trade)
      });
    }
  } else if (raw && typeof raw === 'object') {
    for (const [good, value] of Object.entries(raw)) {
      const entry = value && typeof value === 'object' ? value : {};
      entries.push({
        good,
        label: goodLabel(good),
        limit: num(entry.limit ?? entry.amount),
        buy: truthy(entry.buy),
        automate: truthy(entry.automate ?? entry.automateTrade ?? entry.automate_trade)
      });
    }
  }
  return entries.sort((a, b) => order.compare(a.good, b.good));
}

function normalizeFocus(raw) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && typeof entry === 'object') {
        const focus = text(entry.focus ?? entry.name ?? entry.type ?? entry.value);
        entries.push({ focus, label: focusLabel(focus), count: Math.max(1, Math.round(num(entry.count, 1))) });
      } else if (text(entry)) {
        const focus = text(entry);
        entries.push({ focus, label: focusLabel(focus), count: 1 });
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw)) {
      const focus = text(value);
      entries.push({ focus, label: focusLabel(focus), count: 1, id });
    }
  }
  return entries;
}

function normalizeCountry(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const incomeTotal = finiteOr(source.incomeTotal ?? source.income_total,
    Array.isArray(source.incomes) ? source.incomes.reduce((sum, value) => sum + num(value), 0) : 0);
  const expenseTotal = finiteOr(source.expenseTotal ?? source.expense_total,
    Array.isArray(source.expenses) ? source.expenses.reduce((sum, value) => sum + num(value), 0) : 0);
  const balance = finiteOr(source.balance, incomeTotal - expenseTotal);
  const tax = source.taxRates && typeof source.taxRates === 'object' ? source.taxRates : {};
  const taxRates = {
    poor: num(tax.poor ?? source.poor_tax ?? source.poorTax),
    middle: num(tax.middle ?? source.middle_tax ?? source.middleTax),
    rich: num(tax.rich ?? source.rich_tax ?? source.richTax),
    tariffs: num(source.tariffs ?? tax.tariffs)
  };
  return {
    tag: text(source.tag),
    flags: flagList(source.flags),
    money: num(source.money),
    bankMoney: num(source.bankMoney ?? source.bank_money),
    bankLent: num(source.bankLent ?? source.bank_lent),
    taxBase: num(source.taxBase ?? source.tax_base),
    taxRates,
    tariffs: taxRates.tariffs,
    maxTariff: num(source.maxTariff ?? source.max_tariff),
    incomeTotal,
    expenseTotal,
    balance,
    budgetHistory: numberHistory(source.budgetHistory ?? source.budget_history),
    incomeBreakdown: normalizeBreakdown(source.incomes ?? source.incomeBreakdown, 'income', incomeTotal),
    expenseBreakdown: normalizeBreakdown(source.expenses ?? source.expenseBreakdown, 'expense', expenseTotal),
    stockpile: normalizeStockpile(source.stockpile),
    trade: normalizeTrade(source.trade),
    nationalFocus: normalizeFocus(source.nationalFocus ?? source.national_focus),
    stateCount: num(source.stateCount ?? source.state_count),
    stateSavings: num(source.stateSavings ?? source.state_savings),
    stateInterest: num(source.stateInterest ?? source.state_interest)
  };
}

function provinceNames(raw) {
  if (!Array.isArray(raw)) return [];
  const names = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const name = text(entry);
      if (name) names.push(name);
    } else if (entry && typeof entry === 'object') {
      const name = text(entry.name ?? entry.province ?? entry.id);
      if (name) names.push(name);
    }
  }
  return names;
}

function normalizeProduction(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rgoSource = source.rgo && typeof source.rgo === 'object' ? source.rgo : {};
  const rawGoods = Array.isArray(rgoSource.byGood) ? rgoSource.byGood : [];
  const byGood = rawGoods.map(entry => {
    const item = entry && typeof entry === 'object' ? entry : {};
    const good = text(item.good ?? item.type ?? item.name);
    const provinces = provinceNames(item.provinces);
    return {
      good,
      label: goodLabel(good),
      income: num(item.income ?? item.totalIncome),
      workers: num(item.workers ?? item.totalWorkers),
      provinces,
      detail: provinces.length ? provinces.join(', ') : '—'
    };
  });
  const rgoIncome = finiteOr(rgoSource.totalIncome,
    byGood.reduce((sum, item) => sum + item.income, 0));
  const rgoWorkers = finiteOr(rgoSource.totalWorkers,
    byGood.reduce((sum, item) => sum + item.workers, 0));

  const factorySource = source.factories && typeof source.factories === 'object' ? source.factories : {};
  const rawFactories = Array.isArray(factorySource.byType) ? factorySource.byType : [];
  const byType = rawFactories.map(entry => {
    const item = entry && typeof entry === 'object' ? entry : {};
    const building = text(item.building ?? item.type ?? item.name);
    const levelCount = num(item.levels ?? item.level);
    const buildingCount = finiteOr(item.count, 1);
    const label = buildingLabel(building);
    return {
      building,
      type: building,
      label,
      name: label,
      count: buildingCount,
      levels: levelCount,
      income: num(item.income ?? item.totalIncome),
      spending: num(item.spending ?? item.totalSpending),
      money: num(item.money ?? item.totalMoney),
      workers: num(item.workers ?? item.totalWorkers),
      detail: `${fmtQty(levelCount)} ${levelCount === 1 ? 'level' : 'levels'} · ${fmtQty(buildingCount)} ${buildingCount === 1 ? 'building' : 'buildings'}`
    };
  });
  const factories = {
    count: finiteOr(factorySource.count, byType.reduce((sum, item) => sum + item.count, 0)),
    levels: finiteOr(factorySource.levels, byType.reduce((sum, item) => sum + item.levels, 0)),
    totalIncome: finiteOr(factorySource.totalIncome, byType.reduce((sum, item) => sum + item.income, 0)),
    totalSpending: finiteOr(factorySource.totalSpending, byType.reduce((sum, item) => sum + item.spending, 0)),
    totalMoney: finiteOr(factorySource.totalMoney, byType.reduce((sum, item) => sum + item.money, 0)),
    totalWorkers: finiteOr(factorySource.totalWorkers, byType.reduce((sum, item) => sum + item.workers, 0)),
    injectedMoney: num(factorySource.injectedMoney ?? factorySource.injected_money),
    injectionCount: num(factorySource.injectionCount ?? factorySource.injection_count),
    byType
  };
  const artisanSource = source.artisans && typeof source.artisans === 'object' ? source.artisans : {};
  return {
    rgo: { totalIncome: rgoIncome, totalWorkers: rgoWorkers, byGood },
    factories,
    artisans: {
      pops: num(artisanSource.pops ?? artisanSource.population),
      population: num(artisanSource.population ?? artisanSource.pops),
      productionIncome: num(artisanSource.productionIncome ?? artisanSource.production_income),
      needsCost: num(artisanSource.needsCost ?? artisanSource.needs_cost)
    }
  };
}

function normalizeProvinces(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.map(entry => {
    const item = entry && typeof entry === 'object' ? entry : {};
    const id = item.id;
    const name = text(item.name ?? item.province) || (id != null ? `Province ${id}` : '—');
    const rgoGood = text(item.rgoGood ?? item.rgo_good ?? item.good);
    return {
      id: id ?? null,
      name,
      population: num(item.population ?? item.pops),
      literacy: num(item.literacy),
      rgoGood,
      rgoLabel: rgoGood ? goodLabel(rgoGood) : '',
      rgoIncome: num(item.rgoIncome ?? item.rgo_income ?? item.income),
      rgoWorkers: num(item.rgoWorkers ?? item.rgo_workers ?? item.workers)
    };
  });
}

// Political distributions use the save's numeric IDs and percentage points (0–100).
function politicalShares(raw) {
  const shares = {};
  if (raw && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw)) {
      if (/^\d+$/.test(id)) shares[id] = num(value);
    }
  }
  return shares;
}

function normalizePops(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawTypes = Array.isArray(source.types) ? source.types : [];
  const types = rawTypes.map(entry => {
    const item = entry && typeof entry === 'object' ? entry : { type: entry };
    const type = text(item.type ?? item.name ?? item.id);
    const population = num(item.population ?? item.pops ?? item.size);
    return {
      type,
      label: popLabel(type),
      name: popLabel(type),
      population,
      pops: num(item.pops ?? item.population ?? item.size),
      literacy: num(item.literacy),
      money: num(item.money),
      ideology: politicalShares(item.ideology),
      issues: politicalShares(item.issues),
      militancy: num(item.militancy),
      consciousness: num(item.consciousness),
      everydayNeeds: num(item.everydayNeeds ?? item.everyday_needs),
      luxuryNeeds: num(item.luxuryNeeds ?? item.luxury_needs)
    };
  });
  const typePopulation = types.reduce((sum, item) => sum + item.population, 0);
  const total = finiteOr(source.total, typePopulation);
  for (const type of types) type.share = total > 0 ? type.population / total : 0;
  const weighted = key => typePopulation > 0
    ? types.reduce((sum, item) => sum + item[key] * item.population, 0) / typePopulation
    : 0;
  return {
    total,
    literacy: finiteOr(source.literacy, weighted('literacy')),
    money: finiteOr(source.money, types.reduce((sum, item) => sum + item.money, 0)),
    ideology: politicalShares(source.ideology),
    issues: politicalShares(source.issues),
    militancy: finiteOr(source.militancy, weighted('militancy')),
    consciousness: finiteOr(source.consciousness, weighted('consciousness')),
    everydayNeeds: finiteOr(source.everydayNeeds ?? source.everyday_needs, weighted('everydayNeeds')),
    luxuryNeeds: finiteOr(source.luxuryNeeds ?? source.luxury_needs, weighted('luxuryNeeds')),
    types,
    provinces: normalizeProvinces(source.provinces)
  };
}

function normalizeCountries(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const countries = {};
  const keys = Object.keys(source).sort((a, b) => order.compare(a, b));
  for (const key of keys) {
    const entry = source[key];
    const item = entry && typeof entry === 'object' ? entry : {};
    const tag = text(item.tag) || text(key);
    if (!tag) continue;
    countries[tag] = {
      tag,
      country: item.country && typeof item.country === 'object' ? normalizeCountry(item.country) : null,
      production: item.production && typeof item.production === 'object' ? normalizeProduction(item.production) : null,
      pops: item.pops && typeof item.pops === 'object' ? normalizePops(item.pops) : null
    };
  }
  return countries;
}

export function buildEconomy(raw) {
  if (!raw || typeof raw !== 'object') {
    return { available: false, market: null, country: null, production: null, pops: null };
  }
  const available = raw.available === true;
  if (!available) {
    return { available: false, market: null, country: null, production: null, pops: null };
  }
  return {
    available: true,
    player: text(raw.player),
    globalFlags: flagList(raw.globalFlags ?? raw.global_flags),
    market: raw.market && typeof raw.market === 'object' ? normalizeMarket(raw.market) : null,
    country: raw.country && typeof raw.country === 'object' ? normalizeCountry(raw.country) : null,
    production: raw.production && typeof raw.production === 'object' ? normalizeProduction(raw.production) : null,
    pops: raw.pops && typeof raw.pops === 'object' ? normalizePops(raw.pops) : null,
    countries: normalizeCountries(raw.countries)
  };
}

// ---------- PUIR (nurse_reno's IGoR_puir) support ----------

export const PUIR_GLOBAL_FLAG_NOTES = {
  day_one_grants: 'Day-one grants fired: +£100,000 to great powers and +£50,000 to other countries.',
  host_nation_picked: 'A host nation has been picked for the campaign.',
  host_flag_tagmove: 'Host flag follows tag swaps.',
  canals: 'Ghost Country day-one canals decision fired.'
};

export const PUIR_COUNTRY_FLAG_NOTES = {
  host_nation: 'Host nation flag — holds the host decisions and world-bank visibility.',
  showing_host_decisions: 'Host decision menu is visible on this tag.',
  ghostland: 'Ghostland utility tag flag — not a normal country.',
  world_bank_off: 'World Bank / Ghost Country setup flag.',
  deny_grant: 'Player opted out of PUIR player grants.',
  show_ex_decisions: 'PUIR scenario and mechanics explanation decisions are visible.',
  new_world_nation: 'Immigrant nation flag for the rotating Americas immigration system.',
  north_american_immigrant_nation: 'North American immigration pool flag.',
  south_american_immigrant_nation: 'South American immigration pool flag.'
};

export const PUIR_FLAG_NOTES = { ...PUIR_GLOBAL_FLAG_NOTES, ...PUIR_COUNTRY_FLAG_NOTES };

const PUIR_TAG_LABELS = { LCT: 'Liechtenstein', GHO: 'Ghost Country' };
const PUIR_CACHE = new WeakMap();

function emptyPuir() {
  return {
    detected: false,
    summary: '',
    globalFlags: [],
    relevantGlobalFlags: [],
    hostNation: null,
    worldBank: null,
    ghostCountry: null,
    utilityTags: [],
    roles: {},
    injections: { count: 0, money: 0, byTag: [] },
    worldBankRgoBuys: { count: 0, goods: [], excessTotal: 0 },
    counts: {
      hostNation: 0, ghostland: 0, worldBankOff: 0, showingHostDecisions: 0,
      denyGrant: 0, newWorldNation: 0, northAmericanImmigrantNation: 0,
      southAmericanImmigrantNation: 0, showExDecisions: 0
    },
    assumptions: []
  };
}

export function puirAnalysis(economy) {
  if (!economy || typeof economy !== 'object' || economy.available === false) return emptyPuir();
  const countries = economy.countries && typeof economy.countries === 'object' ? economy.countries : null;
  const countryKeys = countries ? Object.keys(countries) : [];
  const hasCountries = countryKeys.length > 0;
  const cacheKey = hasCountries ? countries : economy;
  if (cacheKey && PUIR_CACHE.has(cacheKey)) return PUIR_CACHE.get(cacheKey);

  const entries = hasCountries
    ? countryKeys.map(key => countries[key]).filter(entry => entry && typeof entry === 'object')
    : (economy.player || economy.country || economy.production || economy.pops
      ? [{
          tag: text(economy.player) || text(economy.country?.tag) || '',
          country: economy.country ?? null,
          production: economy.production ?? null,
          pops: economy.pops ?? null
        }]
      : []);
  const entryByTag = new Map();
  for (const entry of entries) {
    const tag = text(entry.tag);
    if (tag) entryByTag.set(tag, entry);
  }
  const tags = new Set(entryByTag.keys());
  const globalFlags = flagList(economy.globalFlags);
  const flagsByTag = new Map();
  for (const [tag, entry] of entryByTag) {
    flagsByTag.set(tag, Array.isArray(entry.country?.flags) ? entry.country.flags : []);
  }
  const tagsWith = flag => Array.from(flagsByTag.entries())
    .filter(([, flags]) => flags.includes(flag))
    .map(([tag]) => tag)
    .sort((a, b) => order.compare(a, b));

  const hostNationTags = tagsWith('host_nation');
  const ghostlandTags = tagsWith('ghostland');
  const worldBankOffTags = tagsWith('world_bank_off');
  const hostDecisionTags = tagsWith('showing_host_decisions');
  const denyGrantTags = tagsWith('deny_grant');
  const newWorldNationTags = tagsWith('new_world_nation');
  const northTags = tagsWith('north_american_immigrant_nation');
  const southTags = tagsWith('south_american_immigrant_nation');
  const showExTags = tagsWith('show_ex_decisions');

  const worldBankFactoryCounts = new Map();
  for (const [tag, entry] of entryByTag) {
    const byType = entry.production?.factories?.byType;
    if (!Array.isArray(byType)) continue;
    const wb = byType.find(item => item && item.building === 'world_bank_factory');
    const count = num(wb?.count);
    if (count > 0) worldBankFactoryCounts.set(tag, count);
  }
  const worldBankFactoryTag = Array.from(worldBankFactoryCounts.entries())
    .sort((a, b) => b[1] - a[1] || order.compare(a[0], b[0]))[0]?.[0] || null;
  const worldBankFactoryTotal = Array.from(worldBankFactoryCounts.values()).reduce((sum, n) => sum + n, 0);

  const signatureGlobalFlags = globalFlags.filter(flag => flag in PUIR_GLOBAL_FLAG_NOTES);
  const signatureCountryFlags = hostNationTags.length + ghostlandTags.length +
    worldBankOffTags.length + hostDecisionTags.length;
  const detected = signatureGlobalFlags.length > 0 || signatureCountryFlags > 0 || worldBankFactoryTotal > 0;
  if (!detected) {
    const result = emptyPuir();
    if (cacheKey) PUIR_CACHE.set(cacheKey, result);
    return result;
  }

  const playerTag = text(economy.player);
  const hostPrimary = hostNationTags.includes(playerTag) ? playerTag : (hostNationTags[0] || null);
  const hostNation = hostPrimary ? {
    tag: hostPrimary,
    tags: hostNationTags.slice(),
    flags: flagsByTag.get(hostPrimary) || []
  } : null;

  const worldBankTag = worldBankFactoryTag || (tags.has('LCT') ? 'LCT' : null);
  const worldBankEntry = worldBankTag ? entryByTag.get(worldBankTag) : null;
  const worldBankPrecious = (worldBankEntry?.production?.rgo?.byGood ?? [])
    .find(good => good && good.good === 'precious_metal') || null;
  const worldBank = worldBankTag ? {
    tag: worldBankTag,
    label: PUIR_TAG_LABELS[worldBankTag] || '',
    flags: flagsByTag.get(worldBankTag) || [],
    money: worldBankEntry?.country ? num(worldBankEntry.country.money) : null,
    factories: worldBankFactoryCounts.get(worldBankTag) || 0,
    extraFactories: Math.max(0, (worldBankFactoryCounts.get(worldBankTag) || 0) - 8),
    preciousMetalIncome: num(worldBankPrecious?.income),
    preciousMetalWorkers: num(worldBankPrecious?.workers),
    injectionCount: num(worldBankEntry?.production?.factories?.injectionCount),
    injectedMoney: num(worldBankEntry?.production?.factories?.injectedMoney)
  } : null;

  const rgoBuyRows = [];
  for (const price of economy.market?.prices ?? []) {
    const demand = num(price.demand);
    const realDemand = num(price.realDemand, demand);
    const excess = demand - realDemand;
    if (excess > 1_000_000) rgoBuyRows.push({ good: price.good, label: price.label, demand, realDemand, excess });
  }
  rgoBuyRows.sort((a, b) => b.excess - a.excess || order.compare(a.good, b.good));
  const worldBankRgoBuys = {
    count: rgoBuyRows.length,
    goods: rgoBuyRows.map(row => row.good),
    excessTotal: rgoBuyRows.reduce((sum, row) => sum + row.excess, 0)
  };

  const ghostTag = tags.has('GHO')
    ? 'GHO'
    : (ghostlandTags.find(tag => tag !== worldBankTag) || null);
  const ghostCountry = ghostTag ? {
    tag: ghostTag,
    flags: flagsByTag.get(ghostTag) || []
  } : null;

  const utilityTags = Array.from(new Set([
    ...ghostlandTags,
    ...(tags.has('LCT') ? ['LCT'] : []),
    ...(tags.has('GHO') ? ['GHO'] : [])
  ])).sort((a, b) => order.compare(a, b));

  const roles = {};
  const addRole = (tag, role) => {
    if (!tag) return;
    roles[tag] = roles[tag] ? `${roles[tag]} · ${role}` : role;
  };
  hostNationTags.forEach(tag => addRole(tag, 'Host nation'));
  addRole(worldBankTag, 'World Bank');
  addRole(ghostTag, 'Ghost country');
  for (const tag of ghostlandTags) {
    if (!roles[tag]) addRole(tag, 'Ghostland utility');
  }

  const relevantGlobalFlags = globalFlags
    .filter(flag => flag in PUIR_GLOBAL_FLAG_NOTES)
    .map(flag => ({ name: flag, note: PUIR_GLOBAL_FLAG_NOTES[flag] }));

  const injectionRows = [];
  for (const [tag, entry] of entryByTag) {
    const factories = entry.production?.factories;
    if (!factories) continue;
    const count = num(factories.injectionCount);
    const money = num(factories.injectedMoney);
    if (count > 0 || money > 0) injectionRows.push({ tag, count, money });
  }
  injectionRows.sort((a, b) => b.money - a.money || b.count - a.count || order.compare(a.tag, b.tag));
  const injections = {
    count: injectionRows.reduce((sum, row) => sum + row.count, 0),
    money: injectionRows.reduce((sum, row) => sum + row.money, 0),
    byTag: injectionRows
  };

  const counts = {
    hostNation: hostNationTags.length,
    ghostland: ghostlandTags.length,
    worldBankOff: worldBankOffTags.length,
    showingHostDecisions: hostDecisionTags.length,
    denyGrant: denyGrantTags.length,
    newWorldNation: newWorldNationTags.length,
    northAmericanImmigrantNation: northTags.length,
    southAmericanImmigrantNation: southTags.length,
    showExDecisions: showExTags.length
  };

  const assumptions = [];
  if (worldBank || worldBankFactoryTotal > 0) {
    assumptions.push('PUIR replaces gold with a World Bank that pumps money into the economy by buying excess RGO goods; its world_bank_factory buildings convert precious_metal directly into money.');
  }
  if (worldBank) {
    const pm = worldBank.preciousMetalIncome > 0
      ? ` Its precious-metal RGO (${fmtQty(worldBank.preciousMetalWorkers)} workers) is the money pump: ${fmtMoney(worldBank.preciousMetalIncome)} of precious-metal output converted directly to money.`
      : '';
    assumptions.push(`Liechtenstein (${worldBank.tag}) is PUIR's World Bank tag, holding ${fmtQty(worldBank.factories)} world_bank_factory building${worldBank.factories === 1 ? '' : 's'} and carrying ghostland/world_bank_off flags.${pm}`);
    if (worldBank.extraFactories > 0) {
      assumptions.push(`8 world_bank_factory buildings come from the World Bank setup event (event 9991160); ${fmtQty(worldBank.extraFactories)} extra come from host Restart Bank Construction decisions.`);
    }
  }
  if (worldBankRgoBuys.count > 0) {
    assumptions.push(`World Bank RGO purchases: ${fmtQty(worldBankRgoBuys.count)} raw goods carry standing demand far above real demand in the market save (real_demand is tracked separately); RGO prices and RGO income are supported by the bank's purchases.`);
  }
  if (ghostCountry) {
    assumptions.push(`Ghost Country (${ghostCountry.tag}) is PUIR's ghostland utility tag, used for host and event scaffolding rather than normal Great Power play.`);
  }
  if (hostNation || globalFlags.includes('host_nation_picked') || globalFlags.includes('host_flag_tagmove')) {
    assumptions.push(`The Host Nation${hostNation ? ` (${hostNation.tag})` : ''} carries the host_nation flag and PUIR host decisions; Give Host Money adds £2,147,483 to LCT's treasury per click to keep the World Bank afloat.`);
  }
  if (globalFlags.includes('day_one_grants')) {
    assumptions.push('Day-one grants fired (day_one_grants): +£100,000 to great powers and +£50,000 to other countries.');
  }
  if (denyGrantTags.length || globalFlags.includes('day_one_grants')) {
    const optOut = denyGrantTags.length
      ? ` Opted-out tags (deny_grant): ${denyGrantTags.slice(0, 8).join(', ')}${denyGrantTags.length > 8 ? '…' : ''}.`
      : '';
    assumptions.push(`Player grants use a 7-day cooldown (requested_grant modifier).${optOut}`);
  }
  if (newWorldNationTags.length || northTags.length || southTags.length) {
    assumptions.push('PUIR immigration rotates monthly between North and South America (the USA receives in both periods); immigrant nations carry new_world_nation and regional immigrant flags.');
  }
  if (injections.count > 0) {
    assumptions.push(`Factory funding injections: ${fmtQty(injections.count)} factories across ${fmtQty(injections.byTag.length)} tags have remaining injected_money (${fmtMoney(injections.money)} scheduled over injected_days); the game pays remaining money / remaining days each day.`);
  }

  const summaryParts = [];
  if (hostNation) summaryParts.push(`Host ${hostNation.tag}`);
  if (worldBank) summaryParts.push(`World Bank ${worldBank.tag}`);
  if (ghostCountry) summaryParts.push(`Ghost ${ghostCountry.tag}`);
  if (injections.count > 0) summaryParts.push(`${fmtQty(injections.count)} injection${injections.count === 1 ? '' : 's'}`);

  const result = {
    detected: true,
    summary: summaryParts.join(' · ') || 'PUIR markers detected',
    globalFlags,
    relevantGlobalFlags,
    hostNation,
    worldBank,
    ghostCountry,
    utilityTags,
    roles,
    injections,
    worldBankRgoBuys,
    counts,
    assumptions
  };
  if (cacheKey) PUIR_CACHE.set(cacheKey, result);
  return result;
}

export function tagFilter(value) {
  return value === 'active' || value === 'dead' ? value : 'all';
}

export function tagActive(economy, tag, fallbackPlayer = '', utilityTags = puirAnalysis(economy).utilityTags) {
  const entry = economy?.countries?.[tag];
  return tag === (text(economy?.player) || text(fallbackPlayer)) || utilityTags.includes(tag) ||
    entry?.pops?.total > 0 || entry?.pops?.provinces?.length > 0 || entry?.production?.factories?.count > 0;
}

function matchingTags(economy, filter, fallbackPlayer = '') {
  if (filter === 'all') return () => true;
  const utilityTags = puirAnalysis(economy).utilityTags;
  return tag => tagActive(economy, tag, fallbackPlayer, utilityTags) === (filter === 'active');
}

export function economyTags(economy, fallbackPlayer = '', filter = 'all') {
  const player = text(economy?.player) || text(fallbackPlayer);
  const tags = new Set();
  if (player) tags.add(player);
  const countries = economy?.countries && typeof economy.countries === 'object' ? economy.countries : {};
  for (const tag of Object.keys(countries)) {
    const value = text(tag);
    if (value) tags.add(value);
  }
  const matches = matchingTags(economy, tagFilter(filter), fallbackPlayer);
  return Array.from(tags).filter(matches).sort((a, b) =>
    a === player ? -1 : b === player ? 1 : order.compare(a, b));
}

export function resolveEconomyTag(economy, requested, fallbackPlayer = '', filter = 'all') {
  const tags = economyTags(economy, fallbackPlayer, filter);
  const want = text(requested);
  if (want && tags.includes(want)) return want;
  if (want) {
    const upper = want.toUpperCase();
    if (tags.includes(upper)) return upper;
  }
  return tags[0] || '';
}

export function economyForStore(store) {
  const economy = store?.model?.economy;
  if (!economy || typeof economy !== 'object') return null;
  const fallbackPlayer = store?.model?.player || '';
  const filter = tagFilter(store?.tagFilter);
  const tag = resolveEconomyTag(economy, store?.economyTag, fallbackPlayer, filter);
  const player = text(economy.player) || text(fallbackPlayer);
  const countries = economy.countries && typeof economy.countries === 'object' ? economy.countries : {};
  const hasCountries = Object.keys(countries).length > 0;
  const entry = hasCountries && tag && countries[tag] && typeof countries[tag] === 'object'
    ? countries[tag]
    : null;
  const useLegacy = filter !== 'dead' && (!hasCountries || (!entry && tag === player));
  const pick = key => entry
    ? (entry[key] ?? null)
    : useLegacy ? (economy[key] ?? null) : null;
  const view = {
    ...economy,
    player,
    tagFilter: filter,
    rankingTagFilter: filter,
    selectedTag: tag,
    isPlayer: tag === player && filter !== 'dead',
    tag,
    rankingMetric: resolveRankingMetric(store?.economySort),
    country: pick('country'),
    production: pick('production'),
    pops: pick('pops')
  };
  if (store?.puirMode) {
    const puir = puirAnalysis(economy);
    if (puir.detected && puir.utilityTags.length) view.rankingExcludeTags = puir.utilityTags;
  }
  return view;
}

const rankingCache = new WeakMap();

function metricNumber(value) {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const OVERALL_PARTS = ['treasury', 'income', 'population', 'literacy', 'rgo', 'factoryOutput', 'workforce', 'factories', 'provinces'];

export function rankingEntries(economy) {
  const countries = economy?.countries && typeof economy.countries === 'object' ? economy.countries : null;
  const rawKeys = countries ? Object.keys(countries) : [];
  const cacheKey = rawKeys.length && countries ? countries : economy;
  const excludeRaw = economy?.rankingExcludeTags;
  const excludeList = Array.isArray(excludeRaw)
    ? excludeRaw
    : excludeRaw instanceof Set ? Array.from(excludeRaw) : [];
  const filter = tagFilter(economy?.rankingTagFilter);
  const filterKey = `${filter}:${text(economy?.player)}:${excludeList.slice().sort().join(',')}`;
  if (cacheKey) {
    const bucket = rankingCache.get(cacheKey);
    if (bucket?.has(filterKey)) return bucket.get(filterKey);
  }
  const excluded = new Set(excludeList);
  const matches = matchingTags(economy, filter);

  let pairs;
  if (rawKeys.length) {
    pairs = rawKeys
      .filter(tag => !excluded.has(tag) && matches(tag))
      .sort((a, b) => order.compare(a, b))
      .map(tag => [tag, countries[tag]]);
  } else {
    const player = text(economy?.player) || text(economy?.country?.tag) || '—';
    const skip = filter === 'dead' || excluded.has(player);
    pairs = !skip && (player !== '—' || economy?.country || economy?.production || economy?.pops)
      ? [[player, { tag: player, country: economy?.country ?? null, production: economy?.production ?? null, pops: economy?.pops ?? null }]]
      : [];
  }

  const entries = pairs.map(([key, rawValue], index) => {
    const source = rawValue && typeof rawValue === 'object' ? rawValue : {};
    const country = source.country && typeof source.country === 'object' ? source.country : null;
    const production = source.production && typeof source.production === 'object' ? source.production : null;
    const pops = source.pops && typeof source.pops === 'object' ? source.pops : null;
    const rgo = production?.rgo;
    const factories = production?.factories;
    const artisans = production?.artisans;
    const tag = text(source.tag) || text(key);
    const metrics = {
      treasury: country ? metricNumber(country.money) : null,
      balance: country ? metricNumber(country.balance) : null,
      income: country ? metricNumber(country.incomeTotal) : null,
      expenses: country ? metricNumber(country.expenseTotal) : null,
      taxBase: country ? metricNumber(country.taxBase) : null,
      population: pops ? metricNumber(pops.total) : null,
      literacy: pops ? metricNumber(pops.literacy) : null,
      rgo: production ? metricNumber(rgo?.totalIncome) : null,
      factoryOutput: production ? metricNumber(factories?.totalIncome) : null,
      output: production
        ? (metricNumber(rgo?.totalIncome) ?? 0) + (metricNumber(factories?.totalIncome) ?? 0) + (metricNumber(artisans?.productionIncome) ?? 0)
        : null,
      factories: production ? metricNumber(factories?.count) : null,
      workforce: production
        ? (metricNumber(rgo?.totalWorkers) ?? 0) + (metricNumber(factories?.totalWorkers) ?? 0)
        : null,
      provinces: pops && Array.isArray(pops.provinces) ? pops.provinces.length : null,
      states: country ? metricNumber(country.stateCount) : null,
      overall: null
    };
    return { tag, i: index, metrics, ranks: {} };
  });

  const overallMax = {};
  for (const id of OVERALL_PARTS) {
    overallMax[id] = entries.reduce((max, entry) => {
      const value = entry.metrics[id];
      return value != null && Number.isFinite(value) ? Math.max(max, Math.max(0, value)) : max;
    }, 0);
  }
  for (const entry of entries) {
    let sum = 0;
    let count = 0;
    for (const id of OVERALL_PARTS) {
      const value = entry.metrics[id];
      if (value == null || !Number.isFinite(value)) continue;
      const max = overallMax[id];
      let norm = 0;
      if (id === 'literacy') norm = Math.max(0, Math.min(1, value));
      else if (max > 0) norm = Math.log10(1 + Math.max(0, value)) / Math.log10(1 + max);
      sum += Math.max(0, Math.min(1, norm));
      count++;
    }
    entry.metrics.overall = count ? Math.round((sum / count) * 1000) / 10 : null;
  }

  for (const category of RANKING_CATEGORIES) {
    const id = category.id;
    const ranked = entries
      .filter(entry => entry.metrics[id] != null && Number.isFinite(entry.metrics[id]))
      .sort((a, b) => b.metrics[id] - a.metrics[id] || order.compare(a.tag, b.tag));
    let lastValue = null;
    let lastRank = 0;
    ranked.forEach((entry, index) => {
      const value = entry.metrics[id];
      const rank = lastValue !== null && value === lastValue ? lastRank : index + 1;
      entry.ranks[id] = rank;
      lastValue = value;
      lastRank = rank;
    });
    for (const entry of entries) {
      if (!(id in entry.ranks)) entry.ranks[id] = null;
    }
  }

  if (cacheKey) {
    let bucket = rankingCache.get(cacheKey);
    if (!bucket) {
      bucket = new Map();
      rankingCache.set(cacheKey, bucket);
    }
    bucket.set(filterKey, entries);
  }
  return entries;
}

export function rankingSummary(economy, metricId, tagOverride) {
  const metric = resolveRankingMetric(metricId);
  const category = rankingCategory(metric);
  const entries = rankingEntries(economy);
  const player = text(tagOverride ?? economy?.player);
  const excludeRaw = economy?.rankingExcludeTags;
  const excludeList = Array.isArray(excludeRaw)
    ? excludeRaw
    : excludeRaw instanceof Set ? Array.from(excludeRaw) : [];
  const excluded = !!player && excludeList.includes(player);
  const ranked = entries
    .filter(entry => entry.metrics[metric] != null && Number.isFinite(entry.metrics[metric]))
    .sort((a, b) => a.ranks[metric] - b.ranks[metric] || order.compare(a.tag, b.tag));
  const leader = ranked[0] || null;
  const playerEntry = entries.find(entry => entry.tag === player) || null;
  const playerRank = playerEntry && Number.isFinite(playerEntry.ranks[metric]) ? playerEntry.ranks[metric] : null;
  const values = ranked.map(entry => entry.metrics[metric]).sort((a, b) => a - b);
  let median = null;
  if (values.length) {
    const mid = Math.floor(values.length / 2);
    median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  }
  return {
    metric,
    category,
    tagCount: entries.length,
    rankedCount: ranked.length,
    playerTag: player,
    excluded,
    playerRank,
    playerValue: playerEntry ? playerEntry.metrics[metric] : null,
    playerFormatted: formatRankingValue(metric, playerEntry ? playerEntry.metrics[metric] : null),
    leader: leader ? {
      tag: leader.tag,
      value: leader.metrics[metric],
      formatted: formatRankingValue(metric, leader.metrics[metric])
    } : null,
    median,
    medianFormatted: formatRankingValue(metric, median)
  };
}

function priceRows(economy) {
  return (economy.market?.prices ?? []).map(price => ({
    ...price,
    kind: 'price',
    name: price.label
  }));
}

function productionRows(economy) {
  const rows = [];
  let i = 0;
  for (const good of economy.production?.rgo?.byGood ?? []) {
    rows.push({
      ...good,
      i: i++,
      kind: 'rgo',
      name: good.label
    });
  }
  for (const factory of economy.production?.factories?.byType ?? []) {
    rows.push({
      ...factory,
      i: i++,
      kind: 'factory',
      name: factory.label
    });
  }
  return rows;
}

function popRows(economy) {
  return (economy.pops?.types ?? []).map((type, i) => ({
    ...type,
    i,
    kind: 'pop',
    name: type.label
  }));
}

function searchText(row) {
  const parts = [
    row.name, row.label, row.good, row.type, row.building, row.tag, row.isPlayer ? 'player' : '',
    ...(Array.isArray(row.provinces) ? row.provinces : [])
  ];
  return parts.filter(value => typeof value === 'string' && value).join(' ').toLowerCase();
}

function rankingRowsFor(store, economy) {
  const metric = resolveRankingMetric(store.economySort);
  const player = text(economy.player) || text(store.model?.player);
  let rows = rankingEntries(economy).map(entry => ({
    ...entry,
    kind: 'country',
    name: entry.tag,
    isPlayer: entry.tag === player,
    metric,
    rank: entry.ranks[metric],
    value: entry.metrics[metric],
    formatted: formatRankingValue(metric, entry.metrics[metric])
  }));
  const needle = text(store.economyQuery).toLowerCase();
  if (needle) {
    rows = rows.filter(row => `${row.tag} ${row.isPlayer ? 'player' : ''}`.toLowerCase().includes(needle));
  }
  const reverse = !!store.economyReverse;
  rows.sort((a, b) => {
    const av = a.value;
    const bv = b.value;
    const aMissing = av == null || !Number.isFinite(av);
    const bMissing = bv == null || !Number.isFinite(bv);
    if (aMissing && bMissing) return a.i - b.i;
    if (aMissing) return 1;
    if (bMissing) return -1;
    let diff = bv - av;
    if (!diff) diff = order.compare(a.tag, b.tag);
    return reverse ? -diff : diff;
  });
  return rows;
}

export function economyRowsFor(store) {
  const route = store.route || {};
  if (route.view !== 'economy') return [];
  const economy = economyForStore(store);
  if (!economy || !economy.available) return [];
  const section = route.section || 'overview';
  if (section === 'overview') return [];
  if (section === 'rankings') return rankingRowsFor(store, economy);
  if (section === 'map') {
    // Every mapped owner has at least one province, so none can be inactive.
    if (economy.tagFilter === 'dead') return [];
    return ownershipStats(economy).map((owner, i) => ({ ...owner, i, kind: 'owner', name: owner.tag }));
  }

  let rows;
  if (section === 'prices') rows = priceRows(economy);
  else if (section === 'production') rows = productionRows(economy);
  else if (section === 'pops') rows = popRows(economy);
  else return [];

  const needle = text(store.economyQuery).toLowerCase();
  if (needle) rows = rows.filter(row => searchText(row).includes(needle));

  const options = economySortOptions(section);
  let key = store.economySort;
  if (!options.some(option => option.value === key)) key = defaultEconomySort(section);
  const reverse = !!store.economyReverse;
  rows.sort((a, b) => {
    let diff;
    if (key === 'name') {
      diff = order.compare(String(a.name ?? ''), String(b.name ?? ''));
    } else {
      diff = num(b[key]) - num(a[key]);
    }
    if (!diff) diff = a.i - b.i;
    return reverse ? -diff : diff;
  });
  return rows;
}
