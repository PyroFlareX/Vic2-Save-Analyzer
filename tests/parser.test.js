'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
require(path.join(root, 'site', 'parser.js'));

const P = globalThis.Vic2Parser;

async function main() {
  const wasm = fs.readFileSync(path.join(root, 'site', 'parser.wasm'));
  await P.initWithBytes(wasm);
  assert.equal(P.isReady(), true, 'parser reports ready after initWithBytes');

  const eqNum = (actual, expected, msg) => {
    assert.equal(typeof actual, 'number', `${msg}: expected number, got ${typeof actual}`);
    assert.ok(Number.isFinite(actual), `${msg}: expected finite number`);
    assert.equal(actual, expected, msg);
  };
  const near = (actual, expected, msg, tol = 1e-4) => {
    assert.equal(typeof actual, 'number', `${msg}: expected number, got ${typeof actual}`);
    assert.ok(Number.isFinite(actual), `${msg}: expected finite number`);
    assert.ok(Math.abs(actual - expected) <= tol, `${msg}: expected ~${expected}, got ${actual}`);
  };
  const sumNums = (arr, label) => arr.reduce((sum, n, i) => {
    assert.equal(typeof n, 'number', `${label}[${i}]: expected number, got ${typeof n}`);
    assert.ok(Number.isFinite(n), `${label}[${i}]: expected finite number`);
    return sum + n;
  }, 0);

  const sampleBytes = fs.readFileSync(path.join(root, 'tests', 'fixtures', 'sample.v2'));
  const sample = P.parseSaveBytes(sampleBytes);

  assert.equal(sample.wars.length, 3, 'sample has 3 wars');
  assert.equal(sample.wars.filter(w => w.kind === 'active').length, 0, 'sample has no active wars');
  assert.equal(sample.wars.filter(w => w.kind === 'previous').length, 3, 'sample wars are previous');
  assert.equal(sample.wars.reduce((n, w) => n + w.battles.length, 0), 5, 'sample has 5 battles');
  assert.equal(sample.wars.filter(w => w.battles.length === 0).length, 2, 'sample has 2 wars without battles');
  assert.deepEqual(sample.economy, {
    available: false,
    market: null,
    country: null,
    production: null,
    pops: null
  }, 'war-only sample has no economy data');

  const independence = sample.wars[0];
  assert.equal(independence.name, 'American War of Independence');
  assert.equal(independence.start, '1.1.1');
  assert.equal(independence.firstDate, '1775.4.19');
  assert.deepEqual(sample.wars.map(w => w.endDate), ['1783.9.3', '1836.6.4', '1836.9.3'],
    'completed fixture wars end on their last participant removal');
  assert.deepEqual(independence.attackers, ['USA']);
  assert.deepEqual(independence.defenders, ['ENG']);

  const dutch = sample.wars[2];
  assert.equal(dutch.name, 'Dutch Restoration of Order to the Belgian provinces');
  assert.equal(dutch.start, '1836.7.4');
  assert.equal(dutch.firstDate, '1836.4.13');
  assert.equal(dutch.wargoal, 'annex_core_country');
  assert.deepEqual(dutch.attackers, ['NET', 'FRA']);
  assert.deepEqual(dutch.defenders, ['BEL']);
  assert.equal(dutch.battles.length, 5);

  const antwerp = dutch.battles[0];
  assert.equal(antwerp.name, 'Antwerp');
  assert.equal(antwerp.location, '390');
  assert.equal(antwerp.attackerWon, true);
  assert.equal(antwerp.attacker.country, 'NET');
  assert.equal(antwerp.attacker.leader, 'Ferdinand Foch');
  assert.equal(antwerp.attacker.losses, 83113);
  assert.equal(antwerp.defender.country, 'BEL');
  assert.equal(antwerp.defender.losses, 85476);
  const atkStrength = antwerp.attacker.units.reduce((n, [, size]) => n + size, 0);
  const defStrength = antwerp.defender.units.reduce((n, [, size]) => n + size, 0);
  assert.equal(atkStrength, 187815, 'Antwerp attacker strength');
  assert.equal(defStrength, 132600, 'Antwerp defender strength');

  const coast = dutch.battles.find(b => b.name === 'Coast of Holland');
  assert.ok(coast, 'naval battle present');
  assert.ok(coast.attacker.units.some(([name]) => name === 'frigate'), 'naval units parsed');

  // Text input path should agree with the byte path.
  const viaText = P.parseSave(fs.readFileSync(path.join(root, 'tests', 'fixtures', 'sample.v2'), 'utf8'));
  assert.deepEqual(viaText.wars.map(w => w.name), sample.wars.map(w => w.name), 'text and bytes paths agree');

  // Windows-1252 decoding: 0xEF is ï.
  const accented = Buffer.concat([
    sampleBytes,
    Buffer.from(
      '\nprevious_war=\n{\n\tname="Seme\xef"\n\thistory=\n\t{\n\t}\n\taction="1840.1.2"\n}\n',
      'latin1'
    )
  ]);
  const accentedSave = P.parseSaveBytes(accented);
  const accentedWar = accentedSave.wars[accentedSave.wars.length - 1];
  assert.equal(accentedWar.name, 'Semeï', 'windows-1252 name decoded');
  assert.equal(accentedWar.firstDate, '', 'war without dated history has empty firstDate');
  assert.equal(accentedWar.endDate, '1840.1.2', 'undated completed war falls back to action');
  assert.equal(accentedSave.economy.available, false, 'appended war keeps economy unavailable');

  const datedWars = P.parseSave(`previous_war={ history={
    1840.12.1={ name=postwar } 1840.10.2={ remove_defender=ENG } 1840.9.9={ remove_attacker=FRA }
  } }
  previous_war={ history={ 1840.12.1={ name=postwar } 1840.10.2={ rem_attacker=FRA } } }
  previous_war={ history={ 1840.10.2={ name=late } 1840.9.9={ name=early } } action=1839.1.1 }
  previous_war={ name=undated }
  active_war={ history={ 1840.10.2={ rem_defender=ENG } } action=1839.1.1 }`).wars;
  assert.deepEqual(datedWars.map(w => w.endDate), ['1840.10.2', '1840.10.2', '1840.10.2', '', ''],
    'latest removal outranks later events; otherwise use chronological history and leave active wars open');

  // Compressed built-in example: full late-game Switzerland save with economy.
  const exampleRaw = zlib.gunzipSync(fs.readFileSync(path.join(root, 'site', 'example.v2.gz')));
  assert.equal(exampleRaw.length, 43683605, 'example decompresses to the full save');
  const example = P.parseSaveBytes(exampleRaw);
  assert.equal(example.date, '1907.11.15', 'example date preserved');
  assert.equal(example.player, 'SWI', 'example player preserved');
  assert.equal(example.wars.length, 212, 'example war count');
  assert.equal(example.wars.filter(w => w.kind === 'active').length, 2, 'example active wars');
  assert.equal(example.wars.filter(w => w.kind === 'previous').length, 210, 'example previous wars');
  assert.ok(example.wars.every(w => w.kind === 'active' ? w.endDate === '' : /^\d+\.\d+\.\d+$/.test(w.endDate)),
    'only completed example wars have an end date');
  assert.equal(example.wars.reduce((n, w) => n + w.battles.length, 0), 1521, 'example battle count');
  const exampleEcon = example.economy;
  assert.equal(exampleEcon.available, true, 'example has economy data');
  assert.equal(exampleEcon.market.lastUpdate, '1907.11.2', 'example market last update');
  assert.equal(exampleEcon.market.prices.length, 47, 'example price count');
  assert.equal(exampleEcon.market.historyPoints, 36, 'example history points');
  near(exampleEcon.country.money, 7776800.74084, 'example treasury', 0.01);
  assert.equal(exampleEcon.pops.total, 2290346, 'example population');
  assert.equal(exampleEcon.pops.types.length, 11, 'example pop classes');
  assert.equal(exampleEcon.production.factories.count, 36, 'example factory count');
  assert.equal(exampleEcon.player, 'SWI', 'example economy player tag');
  const exampleCountries = exampleEcon.countries;
  const exampleCattle = exampleEcon.market.prices.find(price => price.good === 'cattle');
  assert.ok(exampleCattle, 'example cattle market price');
  near(exampleCattle.demand, 599995250.17365, 'example cattle standing demand', 0.01);
  near(exampleCattle.realDemand, 139201.26257, 'example cattle real demand', 0.01);
  assert.ok(exampleCattle.demand > exampleCattle.realDemand * 1000, 'example PUIR World Bank demand inflates RGO demand');
  const examplePrecious = exampleEcon.market.prices.find(price => price.good === 'precious_metal');
  assert.ok(examplePrecious, 'example precious_metal market price');
  near(examplePrecious.price, 10, 'example precious metal price');
  near(examplePrecious.demand, 1, 'example precious metal demand');
  near(examplePrecious.realDemand, 1, 'example precious metal real demand');
  const exampleTags = Object.keys(exampleCountries);
  assert.equal(exampleTags.length, 309, 'example country count');
  assert.deepEqual(exampleTags, exampleTags.slice().sort(), 'example country tags sorted');
  assert.ok(Array.isArray(exampleEcon.globalFlags), 'example global flags list');
  for (const flag of ['day_one_grants', 'host_nation_picked', 'host_flag_tagmove', 'canals']) {
    assert.ok(exampleEcon.globalFlags.includes(flag), `example global flag ${flag}`);
  }
  assert.ok(exampleEcon.country.flags.includes('host_nation'), 'example player host_nation flag');
  assert.ok(exampleCountries.LCT.country.flags.includes('ghostland'), 'LCT ghostland flag');
  assert.ok(exampleCountries.LCT.country.flags.includes('world_bank_off'), 'LCT world_bank_off flag');
  assert.ok(exampleCountries.LCT.country.flags.includes('showing_host_decisions'), 'LCT showing_host_decisions flag');
  assert.ok(exampleCountries.GHO.country.flags.includes('ghostland'), 'GHO ghostland flag');
  const lctWorldBankFactory = exampleCountries.LCT.production.factories.byType
    .find(item => item.building === 'world_bank_factory');
  assert.ok(lctWorldBankFactory, 'LCT world_bank_factory present');
  assert.equal(lctWorldBankFactory.count, 10, 'LCT world_bank_factory count');
  const injectionTags = [];
  let injectionCount = 0;
  let injectionMoney = 0;
  for (const [tag, entry] of Object.entries(exampleCountries)) {
    const factories = entry.production?.factories;
    if (!factories) continue;
    if (factories.injectionCount > 0 || factories.injectedMoney > 0) {
      injectionTags.push(tag);
      injectionCount += factories.injectionCount;
      injectionMoney += factories.injectedMoney;
    }
  }
  assert.equal(injectionCount, 15, 'example active factory injections');
  near(injectionMoney, 5902391.2964, 'example injected money', 0.01);
  assert.deepEqual(injectionTags.sort(), ['CHI', 'MEX', 'PBA', 'PER', 'RUS', 'SCA', 'SWI', 'USA'], 'example injection tags');
  assert.equal(exampleCountries.SWI.production.factories.injectionCount, 1, 'SWI injection count');
  near(exampleCountries.SWI.production.factories.injectedMoney, 159004.85229, 'SWI injected money', 0.01);
  const swiEntry = exampleCountries.SWI;
  assert.equal(swiEntry.tag, 'SWI', 'SWI country entry tag');
  assert.deepEqual(swiEntry.country, exampleEcon.country, 'SWI country entry matches legacy values');
  assert.deepEqual(swiEntry.production, exampleEcon.production, 'SWI production entry matches legacy values');
  assert.deepEqual(swiEntry.pops, exampleEcon.pops, 'SWI pops entry matches legacy values');
  const swiPops = swiEntry.pops;
  for (const group of [swiPops, ...swiPops.types]) {
    const label = `SWI ${group.type || 'population'}`;
    for (const field of ['ideology', 'issues']) {
      const ids = Object.keys(group[field]);
      assert.ok(ids.length && ids.every(id => /^\d+$/.test(id)), `${label} numeric ${field} IDs`);
      near(sumNums(Object.values(group[field]), `${label} ${field}`), 100, `${label} ${field} percentages`, 0.01);
    }
    assert.ok(Number.isFinite(group.militancy), `${label} finite militancy`);
    assert.ok(Number.isFinite(group.consciousness), `${label} finite consciousness`);
  }
  near(swiPops.ideology[6], 30.200124, 'SWI weighted ideology 6');
  near(swiPops.issues[17], 27.361784, 'SWI weighted issue 17');
  near(swiPops.militancy, 1.279096, 'SWI weighted militancy');
  near(swiPops.consciousness, 4.174596, 'SWI weighted consciousness');
  assert.ok(exampleCountries.ENG, 'ENG country entry exists');
  assert.ok(exampleCountries.ENG.country, 'ENG has country block');
  assert.ok(exampleCountries.ENG.production, 'ENG has production');
  assert.ok(exampleCountries.ENG.pops, 'ENG has pops');
  assert.ok(exampleCountries.ENG.pops.total > 0, 'ENG pops total > 0');
  assert.ok(exampleCountries.ENG.production.factories.count > 0, 'ENG factories parsed');
  for (const tag of ['ABU', 'REB']) {
    const entry = exampleCountries[tag];
    assert.ok(entry, `${tag} country entry exists`);
    assert.equal(entry.tag, tag, `${tag} entry tag`);
    assert.ok(entry.country, `${tag} has country block`);
    assert.ok(entry.production, `${tag} has production`);
    assert.equal(entry.pops, null, `${tag} has no owned provinces`);
    assert.equal(entry.production.rgo.byGood.length, 0, `${tag} has no rgo`);
    assert.equal(entry.production.factories.count, 0, `${tag} has no state factories`);
  }

  // Economy fixture: market, player country budget/trade/focus/state, pops and production.
  const economyBytes = fs.readFileSync(path.join(root, 'site', 'economy-sample.v2'));
  const economy = P.parseSaveBytes(economyBytes);
  assert.equal(economy.date, '1836.10.28', 'economy fixture date preserved');
  assert.equal(economy.player, 'JAP', 'economy fixture player preserved');

  const econ = economy.economy;
  assert.equal(econ.available, true, 'economy fixture has economy data');
  assert.ok(econ.market && econ.country && econ.production && econ.pops, 'all economy sections present');
  assert.deepEqual(econ.globalFlags, [], 'fixture has no global flags');
  assert.deepEqual(econ.country.flags, [], 'fixture player has no flags');
  assert.equal(econ.production.factories.injectionCount, 0, 'fixture injection count');
  near(econ.production.factories.injectedMoney, 0, 'fixture injected money');

  const market = econ.market;
  assert.equal(market.lastUpdate, '1836.10.28', 'market last update');
  eqNum(market.historyPoints, 3, 'market history points');
  assert.equal(market.prices.length, 3, 'market prices length');
  assert.deepEqual(market.prices.map(p => p.good), ['coal', 'grain', 'iron'], 'market prices sorted by good');

  const [coal, grain, iron] = market.prices;
  near(coal.price, 2.55, 'coal price');
  near(coal.previous, 2.6, 'coal previous');
  near(coal.change, -0.05, 'coal change');
  near(coal.supply, 200, 'coal supply');
  near(coal.worldPool, 90, 'coal worldPool');
  near(coal.demand, 0, 'coal demand default');
  near(coal.realDemand, 0, 'coal realDemand default');
  near(coal.sold, 0, 'coal sold default');
  near(coal.worldSold, 0, 'coal worldSold default');
  near(coal.playerBalance, 0, 'coal playerBalance default');
  assert.equal(coal.history.length, 3, 'coal history length');
  [2.7, 2.6, 2.55].forEach((v, i) => near(coal.history[i], v, `coal history[${i}]`));

  near(grain.price, 2.4, 'grain price');
  near(grain.previous, 2.3, 'grain previous');
  near(grain.change, 0.1, 'grain change');
  near(grain.supply, 500, 'grain supply');
  near(grain.worldPool, 120.5, 'grain worldPool');
  assert.equal(grain.history.length, 3, 'grain history length');
  [2.2, 2.3, 2.4].forEach((v, i) => near(grain.history[i], v, `grain history[${i}]`));

  near(iron.price, 3.8, 'iron price');
  near(iron.previous, 3.8, 'iron previous');
  near(iron.change, 0, 'iron change falls back to price - previous');
  near(iron.supply, 100, 'iron supply');
  near(iron.worldPool, 40.25, 'iron worldPool');
  assert.equal(iron.history.length, 3, 'iron history length');
  [3.7, 3.8, 3.8].forEach((v, i) => near(iron.history[i], v, `iron history[${i}]`));

  const country = econ.country;
  assert.equal(country.tag, 'JAP', 'country tag');
  near(country.money, 10000.5, 'country money');
  near(country.bankMoney, 2000, 'country bank money');
  near(country.bankLent, 100, 'country bank lent');
  near(country.taxBase, 100, 'country tax base');
  near(country.taxRates.poor, 1, 'poor tax rate');
  near(country.taxRates.middle, 0.75, 'middle tax rate');
  near(country.taxRates.rich, 0.5, 'rich tax rate');
  near(country.tariffs, 0.25, 'tariffs');
  near(country.maxTariff, 50, 'max tariff');
  assert.equal(country.incomes.length, 10, 'incomes length');
  assert.equal(country.expenses.length, 11, 'expenses length');
  near(sumNums(country.incomes, 'incomes'), 500, 'incomes total');
  near(sumNums(country.expenses, 'expenses'), 200, 'expenses total');
  near(country.incomeTotal, 500, 'incomeTotal');
  near(country.expenseTotal, 200, 'expenseTotal');
  near(country.balance, 300, 'budget balance');
  assert.deepEqual(country.budgetHistory, [-100, -140, 300], 'budget history preserved');
  assert.deepEqual(country.stockpile, { grain: 10.5, iron: 2 }, 'stockpile');
  assert.deepEqual(country.trade, [
    { good: 'grain', limit: 5, buy: true, automate: true }
  ], 'trade includes only goods with nonzero limit');
  assert.deepEqual(country.nationalFocus, [
    { focus: 'promote_bureaucrats', count: 1 },
    { focus: 'promote_soldiers_4', count: 1 }
  ], 'national focus aggregation');
  eqNum(country.stateCount, 1, 'state count');
  near(country.stateSavings, 250, 'state savings');
  near(country.stateInterest, 5, 'state interest');

  const pops = econ.pops;
  eqNum(pops.total, 1700, 'pops total');
  near(pops.literacy, 620 / 1700, 'pops literacy weighted');
  near(pops.money, 8200, 'pops money total');
  near(pops.everydayNeeds, 1120 / 1700, 'pops everyday needs weighted');
  near(pops.luxuryNeeds, 310 / 1700, 'pops luxury needs weighted');
  assert.equal(pops.types.length, 2, 'pops type count');
  assert.deepEqual(pops.types.map(t => t.type), ['farmers', 'artisans'], 'pops types sorted by population');

  const farmers = pops.types[0];
  eqNum(farmers.population, 1500, 'farmers population');
  eqNum(farmers.pops, 2, 'farmers pop count');
  near(farmers.literacy, 500 / 1500, 'farmers literacy weighted');
  near(farmers.money, 7000, 'farmers money');
  near(farmers.everydayNeeds, 1000 / 1500, 'farmers everyday needs weighted');
  near(farmers.luxuryNeeds, 250 / 1500, 'farmers luxury needs weighted');

  const artisans = pops.types[1];
  eqNum(artisans.population, 200, 'artisans population');
  eqNum(artisans.pops, 1, 'artisans pop count');
  near(artisans.literacy, 0.6, 'artisans literacy');
  near(artisans.money, 1200, 'artisans money');
  near(artisans.everydayNeeds, 0.6, 'artisans everyday needs');
  near(artisans.luxuryNeeds, 0.3, 'artisans luxury needs');

  assert.equal(pops.provinces.length, 2, 'only player-owned provinces included');
  assert.deepEqual(pops.provinces.map(p => p.id), [1, 2], 'province ids sorted by population');
  assert.deepEqual(pops.provinces.map(p => p.name), ['Edo', 'Osaka'], 'province names');
  const [edo, osaka] = pops.provinces;
  eqNum(edo.population, 1200, 'Edo population');
  assert.equal(edo.rgoGood, 'grain', 'Edo rgo good');
  near(edo.rgoIncome, 300.5, 'Edo rgo income');
  eqNum(edo.rgoWorkers, 1000, 'Edo rgo workers');
  eqNum(osaka.population, 500, 'Osaka population');
  assert.equal(osaka.rgoGood, 'iron', 'Osaka rgo good');
  near(osaka.rgoIncome, 120.25, 'Osaka rgo income');
  eqNum(osaka.rgoWorkers, 300, 'Osaka rgo workers');

  const production = econ.production;
  near(production.rgo.totalIncome, 420.75, 'rgo total income');
  eqNum(production.rgo.totalWorkers, 1300, 'rgo total workers');
  assert.equal(production.rgo.byGood.length, 2, 'rgo byGood count');
  assert.deepEqual(production.rgo.byGood.map(g => g.good), ['grain', 'iron'], 'rgo byGood sorted by income');
  const rgoGrain = production.rgo.byGood[0];
  near(rgoGrain.income, 300.5, 'rgo grain income');
  eqNum(rgoGrain.workers, 1000, 'rgo grain workers');
  eqNum(rgoGrain.provinces, 1, 'rgo grain provinces');
  const rgoIron = production.rgo.byGood[1];
  near(rgoIron.income, 120.25, 'rgo iron income');
  eqNum(rgoIron.workers, 300, 'rgo iron workers');
  eqNum(rgoIron.provinces, 1, 'rgo iron provinces');

  const factories = production.factories;
  eqNum(factories.count, 1, 'factory count');
  eqNum(factories.levels, 2, 'factory levels');
  near(factories.totalIncome, 140, 'factory total income');
  near(factories.totalSpending, 90, 'factory total spending');
  near(factories.totalMoney, 1000, 'factory total money');
  eqNum(factories.totalWorkers, 150, 'factory total workers');
  assert.equal(factories.byType.length, 1, 'factory byType count');
  const steel = factories.byType[0];
  assert.equal(steel.building, 'steel_factory', 'factory building');
  eqNum(steel.count, 1, 'steel factory count');
  eqNum(steel.levels, 2, 'steel factory levels');
  near(steel.income, 140, 'steel factory income');
  near(steel.spending, 90, 'steel factory spending');
  near(steel.money, 1000, 'steel factory money');
  eqNum(steel.workers, 150, 'steel factory workers');

  eqNum(production.artisans.pops, 1, 'artisan pop count');
  eqNum(production.artisans.population, 200, 'artisan population');
  near(production.artisans.productionIncome, 90, 'artisan production income');
  near(production.artisans.needsCost, 40, 'artisan needs cost');

  assert.equal(econ.player, 'JAP', 'economy reports player tag');
  assert.ok(econ.countries && typeof econ.countries === 'object', 'economy countries present');
  assert.deepEqual(Object.keys(econ.countries), ['ENG', 'JAP'], 'country tags include player and province-only owners, sorted');
  const japEntry = econ.countries.JAP;
  assert.equal(japEntry.tag, 'JAP', 'JAP country entry tag');
  assert.deepEqual(japEntry.country, econ.country, 'JAP country entry matches legacy player fields');
  assert.deepEqual(japEntry.production, econ.production, 'JAP production entry matches legacy player fields');
  assert.deepEqual(japEntry.pops, econ.pops, 'JAP pops entry matches legacy player fields');
  const engEntry = econ.countries.ENG;
  assert.equal(engEntry.tag, 'ENG', 'ENG country entry tag');
  assert.equal(engEntry.country, null, 'ENG has no top-level country block');
  assert.ok(engEntry.pops, 'ENG province-only owner has pops');
  eqNum(engEntry.pops.total, 999, 'ENG pops total');
  assert.equal(engEntry.pops.types.length, 1, 'ENG pop classes');
  assert.deepEqual(engEntry.pops.provinces.map(p => p.name), ['Foreign'], 'ENG province name');
  assert.ok(engEntry.production, 'ENG production exists without country block');
  eqNum(engEntry.production.factories.count, 0, 'ENG production factories empty');
  assert.deepEqual(engEntry.production.rgo.byGood, [], 'ENG production rgo empty');

  for (const group of [pops, ...pops.types, engEntry.pops, ...engEntry.pops.types]) {
    assert.deepEqual(group.ideology, {}, 'no ideology observations in fixture');
    assert.deepEqual(group.issues, {}, 'no issue observations in fixture');
    eqNum(group.militancy, 0, 'missing militancy');
    eqNum(group.consciousness, 0, 'missing consciousness');
  }

  const political = P.parseSave(`player="JAP"
    1={ owner=JAP farmers={ ideology={ 1=80 6=20 other=40 } issues={ 72=100 } mil=2 con=6 size=30 } }
    2={ owner=JAP farmers={ size=10 ideology={ 6=100 } issues={ 2=100 3={ 4=20 } } mil=6 con=2 }
        artisans={ size=40 ideology={ 1=100 } issues={ 2=100 } con=1 } }
    3={ owner=ENG farmers={ size=0 ideology={ 6=100 } issues={ 2=100 } mil=5 con=3 } }
  `).economy;
  const politicalFarmers = political.pops.types.find(t => t.type === 'farmers');
  assert.deepEqual(politicalFarmers.ideology, { 1: 60, 6: 40 }, 'sparse ideology weighted across provinces');
  assert.deepEqual(politicalFarmers.issues, { 2: 25, 72: 75 }, 'only direct numeric issue entries count');
  eqNum(politicalFarmers.militancy, 3, 'farmers weighted militancy');
  eqNum(politicalFarmers.consciousness, 5, 'farmers weighted consciousness');
  assert.deepEqual(political.pops.ideology, { 1: 80, 6: 20 }, 'ideology weighted across classes');
  assert.deepEqual(political.pops.issues, { 2: 62.5, 72: 37.5 }, 'issues weighted across classes');
  eqNum(political.pops.militancy, 1.5, 'missing militancy counts as zero');
  eqNum(political.pops.consciousness, 3, 'national weighted consciousness');
  const emptyPops = political.countries.ENG.pops;
  for (const group of [emptyPops, emptyPops.types[0]]) {
    assert.deepEqual(group.ideology, {}, 'zero-size POP has no ideology weight');
    assert.deepEqual(group.issues, {}, 'zero-size POP has no issue weight');
    eqNum(group.militancy, 0, 'zero-size militancy');
    eqNum(group.consciousness, 0, 'zero-size consciousness');
  }

  const economyText = fs.readFileSync(path.join(root, 'site', 'economy-sample.v2'), 'utf8');
  const economyFromText = P.parseSave(economyText);
  assert.deepEqual(economyFromText.economy, economy.economy, 'parseSave and parseSaveBytes agree on economy');

  assert.equal(P.formatDate('1836.7.4'), 'July 4, 1836');
  assert.equal(P.formatDate('1.1.1'), 'January 1, 1');
  assert.equal(P.formatDate(''), '');

  // Optional real-save check when run locally on a machine with Victoria II saves.
  const realSave = process.env.VIC2_REAL_SAVE;
  if (realSave && fs.existsSync(realSave)) {
    const real = P.parseSaveBytes(fs.readFileSync(realSave));
    assert.equal(real.date, '1836.10.28');
    assert.equal(real.player, 'JAP');
    assert.equal(real.wars.length, 14);
    assert.equal(real.wars.filter(w => w.kind === 'active').length, 11);
    assert.equal(real.wars.filter(w => w.kind === 'previous').length, 3);
    assert.equal(real.wars.reduce((n, w) => n + w.battles.length, 0), 60);
    assert.equal(real.wars.filter(w => w.battles.length === 0).length, 3);
    const aragonese = real.wars.find(w => w.name === 'Aragonese-Venetian War of Honor');
    assert.ok(aragonese, 'Aragonese-Venetian war present');
    assert.equal(aragonese.battles.length, 14);

    const realEconomy = real.economy;
    assert.equal(realEconomy.available, true, 'real save has economy data');

    const realMarket = realEconomy.market;
    assert.ok(realMarket, 'real save has market');
    assert.equal(realMarket.lastUpdate, '1836.10.28', 'real market last update');
    eqNum(realMarket.historyPoints, 11, 'real market history points');
    const ammo = realMarket.prices.find(p => p.good === 'ammunition');
    assert.ok(ammo, 'real ammunition price present');
    near(ammo.price, 5.07007, 'real ammunition price');
    near(ammo.previous, 5.06006, 'real ammunition previous');
    near(ammo.change, 0.01001, 'real ammunition change');
    near(ammo.supply, 239.00525, 'real ammunition supply');
    near(ammo.worldPool, 101.93329, 'real ammunition worldPool');
    const realGrain = realMarket.prices.find(p => p.good === 'grain');
    assert.ok(realGrain, 'real grain price present');
    near(realGrain.price, 2.40005, 'real grain price');

    const realCountry = realEconomy.country;
    assert.ok(realCountry, 'real save has country');
    near(realCountry.money, 16776.20218, 'real country money');
    near(realCountry.bankMoney, 12485.11081, 'real country bank money');
    near(realCountry.bankLent, 1319.89435, 'real country bank lent');
    near(realCountry.taxBase, 627.83011, 'real country tax base');
    near(realCountry.tariffs, 0.75, 'real tariffs');
    near(realCountry.maxTariff, 330.36404, 'real max tariff');
    near(realCountry.incomeTotal, 798.38577, 'real income total');
    near(realCountry.expenseTotal, 1545.65281, 'real expense total');
    near(realCountry.balance, -747.26703, 'real budget balance');
    eqNum(realCountry.budgetHistory.length, 9, 'real budget history length');
    eqNum(realCountry.stateCount, 14, 'real state count');
    near(realCountry.stockpile.ammunition, 24.59106, 'real ammunition stockpile');
    const realFocus = realCountry.nationalFocus.find(f => f.focus === 'promote_bureaucrats');
    assert.ok(realFocus, 'real promote_bureaucrats focus present');
    eqNum(realFocus.count, 2, 'real promote_bureaucrats count');

    const realPops = realEconomy.pops;
    assert.ok(realPops, 'real save has pops');
    assert.ok(realPops.total > 0, 'real pops total > 0');
    const realPopTypes = realPops.types.map(t => t.type);
    assert.ok(realPopTypes.includes('farmers'), 'real pops include farmers');
    assert.ok(realPopTypes.includes('artisans'), 'real pops include artisans');

    const realProduction = realEconomy.production;
    assert.ok(realProduction, 'real save has production');
    assert.ok(realProduction.rgo && realProduction.rgo.totalIncome > 0, 'real rgo totalIncome > 0');
  }

  console.log('parser tests passed:', sample.wars.length, 'sample wars,', sample.wars.reduce((n, w) => n + w.battles.length, 0), 'battles');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
