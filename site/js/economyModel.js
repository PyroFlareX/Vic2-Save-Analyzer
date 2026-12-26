// Economy view-model: normalizes the parser's `economy` section into values
// that the dashboard and dossier can render without defensive checks.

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

export const ECONOMY_SECTIONS = [
  { id: 'overview', label: 'Overview', hash: '#/economy' },
  { id: 'prices', label: 'Prices', hash: '#/economy/prices' },
  { id: 'production', label: 'Production', hash: '#/economy/production' },
  { id: 'pops', label: 'Population', hash: '#/economy/pops' }
];

export function economySection(id) {
  return ECONOMY_SECTIONS.find(section => section.id === id) || ECONOMY_SECTIONS[0];
}

export function defaultEconomySort(section) {
  if (section === 'prices') return 'price';
  if (section === 'production') return 'income';
  if (section === 'pops') return 'population';
  return 'name';
}

export function economySortOptions(section) {
  if (section === 'prices') {
    return [
      { value: 'price', label: 'Price' },
      { value: 'change', label: 'Change' },
      { value: 'supply', label: 'Supply' },
      { value: 'name', label: 'Good' }
    ];
  }
  if (section === 'production') {
    return [
      { value: 'income', label: 'Income' },
      { value: 'workers', label: 'Workers' },
      { value: 'name', label: 'Name' }
    ];
  }
  if (section === 'pops') {
    return [
      { value: 'population', label: 'Population' },
      { value: 'literacy', label: 'Literacy' },
      { value: 'money', label: 'Money' },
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
      previous ? (change / previous) * 100 : 0);
    return {
      good,
      label: goodLabel(good),
      price,
      previous,
      change,
      changePct,
      supply: num(item.supply ?? item.supplyPool ?? item.supply_pool),
      worldPool: num(item.worldPool ?? item.world_pool),
      demand: num(item.demand),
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
    market: raw.market && typeof raw.market === 'object' ? normalizeMarket(raw.market) : null,
    country: raw.country && typeof raw.country === 'object' ? normalizeCountry(raw.country) : null,
    production: raw.production && typeof raw.production === 'object' ? normalizeProduction(raw.production) : null,
    pops: raw.pops && typeof raw.pops === 'object' ? normalizePops(raw.pops) : null,
    countries: normalizeCountries(raw.countries)
  };
}

export function economyTags(economy, fallbackPlayer = '') {
  const player = text(economy?.player) || text(fallbackPlayer);
  const tags = new Set();
  if (player) tags.add(player);
  const countries = economy?.countries && typeof economy.countries === 'object' ? economy.countries : {};
  for (const tag of Object.keys(countries)) {
    const value = text(tag);
    if (value) tags.add(value);
  }
  const rest = Array.from(tags)
    .filter(tag => tag !== player)
    .sort((a, b) => order.compare(a, b));
  return player ? [player, ...rest] : rest;
}

export function resolveEconomyTag(economy, requested, fallbackPlayer = '') {
  const tags = economyTags(economy, fallbackPlayer);
  const want = text(requested);
  if (want && tags.includes(want)) return want;
  if (want) {
    const upper = want.toUpperCase();
    if (tags.includes(upper)) return upper;
  }
  const player = text(economy?.player) || text(fallbackPlayer);
  if (player && tags.includes(player)) return player;
  return tags[0] || player || '';
}

export function economyForStore(store) {
  const economy = store?.model?.economy;
  if (!economy || typeof economy !== 'object') return null;
  const fallbackPlayer = store?.model?.player || '';
  const tag = resolveEconomyTag(economy, store?.economyTag, fallbackPlayer);
  const player = text(economy.player) || text(fallbackPlayer);
  const countries = economy.countries && typeof economy.countries === 'object' ? economy.countries : {};
  const hasCountries = Object.keys(countries).length > 0;
  const entry = hasCountries && tag && countries[tag] && typeof countries[tag] === 'object'
    ? countries[tag]
    : null;
  const useLegacy = !hasCountries || (!entry && (!tag || tag === player));
  const pick = key => entry
    ? (entry[key] ?? null)
    : useLegacy ? (economy[key] ?? null) : null;
  return {
    ...economy,
    selectedTag: tag,
    isPlayer: !tag || tag === player,
    tag,
    country: pick('country'),
    production: pick('production'),
    pops: pick('pops')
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
    row.name, row.label, row.good, row.type, row.building,
    ...(Array.isArray(row.provinces) ? row.provinces : [])
  ];
  return parts.filter(value => typeof value === 'string' && value).join(' ').toLowerCase();
}

export function economyRowsFor(store) {
  const route = store.route || {};
  if (route.view !== 'economy') return [];
  const economy = economyForStore(store);
  if (!economy || !economy.available) return [];
  const section = route.section || 'overview';
  if (section === 'overview') return [];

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
      diff = (Number(b[key]) || 0) - (Number(a[key]) || 0);
    }
    if (!diff) diff = a.i - b.i;
    return reverse ? -diff : diff;
  });
  return rows;
}
