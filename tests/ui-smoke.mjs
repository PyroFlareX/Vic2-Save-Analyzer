import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = path.join(root, 'site');
const warSample = path.join(root, 'tests', 'fixtures', 'sample.v2');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.v2': 'text/plain; charset=utf-8',
  '.gz': 'application/gzip',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function startServer() {
  const shares = new Map();
  let shareCounter = 0;
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      } catch {
        res.writeHead(400).end('Bad request');
        return;
      }
      if (req.method === 'POST' && pathname === '/api/share') {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => {
          const body = Buffer.concat(chunks);
          if (!body.length || body.length > 8 * 1024 * 1024) {
            res.writeHead(body.length ? 413 : 400, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: body.length ? 'Share payload is too large.' : 'Share payload is empty.' }));
            return;
          }
          const id = `localShare${String(++shareCounter).padStart(4, '0')}`;
          shares.set(id, body);
          res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ id, expiresIn: 604800 }));
        });
        return;
      }
      if (req.method === 'GET' && pathname.startsWith('/api/share/')) {
        const id = pathname.slice('/api/share/'.length);
        if (!/^[A-Za-z0-9_-]{12,32}$/.test(id) || !shares.has(id)) {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Share link not found or expired.' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/gzip', 'cache-control': 'no-store' });
        res.end(shares.get(id));
        return;
      }
      const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const file = path.resolve(siteDir, relative);
      if (!file.startsWith(siteDir + path.sep) && file !== siteDir) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      fs.readFile(file, (err, data) => {
        if (err) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
          return;
        }
        res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);

    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });
    page.on('request', request => requests.push(request.url()));

    await page.goto(`${base}/?debug`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__vic2 && !document.querySelector('#choose').disabled);
    assert.equal(await page.evaluate(() => window.Vic2Parser.isReady()), true, 'WASM parser initialized');
    assert.equal(await page.evaluate(() => document.querySelector('#share-link').disabled), true, 'share disabled until a save is loaded');
    assert.equal(await page.evaluate(() => document.body.dataset.mode), '3d', '3D stage is active');

    await page.setInputFiles('#file-input', warSample);
    await page.waitForFunction(() =>
      window.__vic2.store.fileName === 'sample.v2' &&
      document.body.dataset.view === 'wars');
    await settle(page);

    const totals = await page.evaluate(() => window.__vic2.model.totals);
    assert.deepEqual(totals, { wars: 3, active: 0, previous: 3, battles: 5, land: 247318, naval: 6, empty: 2 });
    assert.match(await page.innerText('#summary'), /sample\.v2 · 3 wars · 5 battles/);
    const warSorts = await page.locator('#sort option').evaluateAll(options => options.map(o => o.value));
    for (const sort of ['firstDate', 'duration', 'wins']) {
      assert.ok(warSorts.includes(sort), `war sort ${sort} present`);
    }

    const render = await page.evaluate(() => {
      const info = window.__vic2.stage?.renderer.info.render;
      return info ? { calls: info.calls, triangles: info.triangles } : null;
    });
    assert.ok(render, 'WebGL stage renderer is present');
    assert.ok(render.calls > 0 && render.calls <= 80, `draw calls in budget (${render.calls})`);
    assert.ok(render.triangles <= 300000, `triangles in budget (${render.triangles})`);

    // 3D piece picking: click selects (second click opens).
    await page.waitForTimeout(1200);
    await settle(page);
    const point = await page.evaluate(() => {
      const rect = document.querySelector('canvas').getBoundingClientRect();
      const item = window.__vic2.stage.items.find(candidate => candidate.id === 2);
      return item ? { x: rect.x + item.x, y: rect.y + item.y } : null;
    });
    assert.ok(point, 'war item projected on the 3D table');
    await page.mouse.move(point.x, point.y);
    await settle(page);
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(() => window.__vic2.store.selected === 2);

    // Navigate through the war and battle views via hash routing.
    await page.evaluate(() => { location.hash = '#/war/2'; });
    await page.waitForSelector('body[data-view="war"]');
    await settle(page);
    assert.equal(await page.evaluate(() => window.__vic2.store.route.w), 2);
    assert.match(await page.innerText('#dossier'), /247,318/);
    assert.match(await page.innerText('#dossier'), /143 days · through September 3, 1836/i);
    assert.ok(await page.locator('#dossier .chart-figure').count() >= 1, 'campaign charts');
    const battleSorts = await page.locator('#war-sort option').evaluateAll(options => options.map(o => o.value));
    for (const sort of ['domain', 'strength', 'name', 'winner', 'casualties', 'province']) {
      assert.ok(battleSorts.includes(sort), `battle sort ${sort} present`);
    }
    const battleRows = page.locator('#ledger .battle-row');
    assert.equal(await battleRows.count(), 5);
    assert.equal(await page.locator('#ledger button[data-fk^="domain-"]').count(), 3);
    await page.click('[data-fk="domain-naval"]');
    await page.waitForFunction(() => window.__vic2.store.battleDomain === 'naval' &&
      document.querySelectorAll('#ledger .battle-row').length === 1);
    assert.match(await battleRows.innerText(), /Coast of Holland/);
    const visibleLabels = page.locator('#labels .piece-label:visible');
    await visibleLabels.filter({ hasText: 'Coast of Holland' }).first().waitFor();
    await settle(page);
    const navalLabels = (await visibleLabels.allTextContents()).join(' ');
    assert.match(navalLabels, /Coast of Holland/);
    assert.doesNotMatch(navalLabels, /Ghent|Antwerp/, 'naval filter hides land labels on the 3D table');
    await page.click('[data-fk="domain-land"]');
    await page.waitForFunction(() => document.querySelectorAll('#ledger .battle-row').length === 4);
    assert.doesNotMatch((await battleRows.allInnerTexts()).join(' '), /Coast of Holland/);
    await page.click('[data-fk="domain-all"]');
    await page.waitForFunction(() => document.querySelectorAll('#ledger .battle-row').length === 5);

    await page.evaluate(() => { location.hash = '#/war/2/battle/0'; });
    await page.waitForSelector('body[data-view="battle"]');
    await settle(page);
    const battle = await page.evaluate(() => {
      const b = window.__vic2.model.wars[2].battles[0];
      return { name: b.name, size: b.size, loss: b.loss, won: b.battle.attackerWon };
    });
    assert.deepEqual(battle, { name: 'Antwerp', size: [187815, 132600], loss: [83113, 85476], won: true });
    assert.match(await page.innerText('#dossier'), /83,113/);
    assert.ok(await page.locator('#dossier .chart-figure').count() >= 2, 'battle charts');
    assert.ok(await page.locator('#dossier .chart-pie').count() >= 1, 'battle breakdown pie');
    assert.ok(await page.locator('#dossier .flagged-tag').count() >= 2, 'both sides flagged');
    assert.match(await page.innerText('#dossier'), /Participation/i);
    assert.match(await page.innerText('#dossier'), /Unit families · both sides/i);

    // Back/forward navigation.
    await page.goBack();
    await page.waitForSelector('body[data-view="war"]');
    await page.goForward();
    await page.waitForSelector('body[data-view="battle"]');

    // 2D Ledger mode.
    await page.click('#ledger-mode');
    await page.waitForSelector('body[data-mode="2d"]');
    assert.equal(await page.evaluate(() => window.__vic2.stage === null), true);
    assert.equal(await page.locator('#ledger .battles-table tbody tr').count(), 5, '2D battle ledger');
    await page.click('#table-mode');
    await page.waitForFunction(() => window.__vic2.stage && document.body.dataset.mode === '3d');

    // Mobile width: no horizontal page scroll.
    await page.setViewportSize({ width: 390, height: 844 });
    await settle(page);
    const overflow = await page.evaluate(() => ({
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    assert.ok(overflow.scrollWidth <= overflow.width, `mobile overflow: ${overflow.scrollWidth} > ${overflow.width}`);

    // Economy route on a war-only save: empty state, navigation back to wars.
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page);
    await page.click('#economy-nav');
    await page.waitForFunction(() =>
      window.__vic2.store.route.view === 'economy' &&
      document.body.dataset.view === 'economy');
    await page.waitForSelector('#economy-dashboard');
    assert.equal(await page.evaluate(() => location.hash), '#/economy');
    assert.ok(await page.isVisible('#economy-dashboard'), 'economy dashboard visible');
    assert.match(await page.innerText('#economy-dashboard'), /No economic data/);
    assert.deepEqual(errors, [], `page errors entering economy: ${errors.join(' | ')}`);
    await page.click('#wars-nav');
    await page.waitForSelector('body[data-view="wars"]');
    await settle(page);

    // Built-in example: largest save, fetched gzipped and decompressed in-browser.
    await page.click('#open-save');
    await page.waitForSelector('body[data-view="load"]');
    await page.click('#sample');
    await page.waitForFunction(() =>
      window.__vic2.store.fileName === 'mp_Switzerland1907_11_15.v2' &&
      document.body.dataset.view === 'wars', null, { timeout: 30000 });
    await settle(page);
    const example = await page.evaluate(() => {
      const model = window.__vic2.model;
      const economy = model.economy;
      return {
        date: model.date,
        player: model.player,
        wars: model.totals.wars,
        active: model.totals.active,
        previous: model.totals.previous,
        battles: model.totals.battles,
        available: economy.available,
        lastUpdate: economy.market?.lastUpdate,
        prices: economy.market?.prices?.length,
        history: economy.market?.historyPoints,
        money: economy.country?.money,
        pops: economy.pops?.total,
        classes: economy.pops?.types?.length,
      };
    });
    assert.equal(example.date, '1907.11.15');
    assert.equal(example.player, 'SWI');
    assert.equal(example.wars, 212);
    assert.equal(example.active, 2);
    assert.equal(example.previous, 210);
    assert.equal(example.battles, 1521);
    assert.equal(example.available, true);
    assert.equal(example.lastUpdate, '1907.11.2');
    assert.equal(example.prices, 47);
    assert.equal(example.history, 36);
    assert.ok(Math.abs(example.money - 7776800.74084) < 0.01, `example treasury: ${example.money}`);
    assert.equal(example.pops, 2290346);
    assert.equal(example.classes, 11);
    assert.match(await page.innerText('#save-info'), /SWI/);
    assert.match(await page.innerText('#summary'), /mp_Switzerland1907_11_15\.v2 · 212 wars · 1521 battles/);
    await page.click('#economy-nav');
    await page.waitForSelector('.econ-observatory canvas', { state: 'visible' });
    await page.waitForFunction(() => [...document.querySelectorAll('.econ-3d-label:not([hidden])')]
      .some(el => /Treasury/.test(el.textContent)));
    await page.waitForFunction(() => window.__vic2.economy3d && window.__vic2.economy3d.stats().drawCalls > 0);
    const overviewStats = await page.evaluate(() => window.__vic2.economy3d.stats());
    assert.ok(overviewStats.drawCalls <= 100, `economy overview draw calls in budget (${overviewStats.drawCalls})`);
    assert.match(await page.innerText('#economy-dashboard'), /7,776,801/);
    assert.match(await page.innerText('.econ-obs-title'), /Economic Observatory/);
    assert.ok(await page.locator('#economy-dashboard .good-icon:not(.is-fallback)').count() > 0, 'overview goods icons');
    assert.ok(await page.locator('#economy-dashboard .flag-badge:not(.is-fallback)').count() > 0, 'overview flags');
    assert.ok(await page.locator('#economy-dashboard .chart-figure').count() > 0, 'overview charts');
    assert.ok(await page.locator('#economy-dashboard .chart-title').filter({ hasText: 'Monthly budget history' }).isVisible(),
      'monthly budget history chart');

    // Political indicators and charts for the example player, Switzerland.
    await page.click('#econ-tab-pops');
    await page.waitForSelector('#econ-politics');
    const politics = await page.innerText('#econ-politics');
    assert.match(politics, /Militancy\s*1\.28/i);
    assert.match(politics, /Consciousness\s*4\.17/i);
    assert.match(politics, /Ideology/i);
    assert.match(politics, /Liberal\s*32\.0%/i);
    assert.match(politics, /Top issues/i);
    assert.ok(await page.locator('#econ-politics .chart-slice').count() >= 1, 'ideology slices');
    assert.ok(await page.locator('#econ-politics .chart-bar-row').count() >= 1, 'top issue bars');
    assert.ok(await page.locator('#econ-rows .pop-icon:not(.is-fallback)').count() > 0, 'pop class icons');

    // The map legend changes both the selected country and its ownership dossier.
    await page.click('#econ-tab-map');
    await page.waitForFunction(() => window.__vic2.store.route.section === 'map');
    await page.waitForSelector('canvas#econ-map[width][height]', { state: 'visible' });
    await page.waitForSelector('.econ-observatory[data-section="map"] canvas', { state: 'visible' });
    await page.waitForFunction(() => window.__vic2.economy3d?.stats().drawCalls > 0);
    assert.match(await page.innerText('.econ-obs-title'), /Imperial Atlas/);
    assert.equal(await page.inputValue('#econ-tag-filter'), 'all');
    assert.equal(await page.locator('#econ-rows .econ-row-map').count(), 23);
    await page.click('.econ-row-map[data-tag="ENG"]');
    await page.waitForFunction(() => window.__vic2.store.economyTag === 'ENG');
    assert.match(await page.innerText('#dossier-title'), /ENG\s*·\s*Province ownership/i);
    assert.match(await page.innerText('#dossier'), /Provinces\s*313\b/i);

    // The map canvas must not intercept clicks on the other tabs.
    await page.click('#econ-tab-rankings');
    await page.waitForFunction(() => window.__vic2.store.route.section === 'rankings');
    assert.equal(await page.inputValue('#econ-tag-filter'), 'all');
    assert.equal(await page.locator('#econ-rows .econ-row').count(), 309, 'all tags by default');
    for (const [filter, expected] of [['active', 23], ['dead', 286], ['all', 309]]) {
      await page.selectOption('#econ-tag-filter', filter);
      await page.waitForFunction(({ filter, expected }) => window.__vic2.store.tagFilter === filter &&
        document.querySelectorAll('#econ-rows .econ-row').length === expected, { filter, expected });
      if (filter === 'active') assert.match(await page.innerText('#econ-rank-controls'), /Save: 23 active · 286 inactive/);
    }
    await page.click('#econ-tab-overview');
    await page.waitForFunction(() => window.__vic2.store.route.section === 'overview');
    await page.selectOption('#econ-tag', 'SWI');
    await page.waitForFunction(() => window.__vic2.store.economyTag === 'SWI');

    // PUIR tag/flag analysis is opt-in; the built-in example is a PUIR save.
    assert.equal(await page.locator('#econ-puir').count(), 1, 'PUIR checkbox present in the economy panel');
    assert.equal(await page.isChecked('#econ-puir'), false, 'PUIR mode off by default');
    assert.equal(await page.locator('#econ-puir-card').count(), 0, 'no PUIR card before enabling');
    const puirOffLabels = await page.evaluate(() =>
      Object.fromEntries([...document.querySelectorAll('#econ-tag option')]
        .filter(option => ['SWI', 'LCT', 'GHO'].includes(option.value))
        .map(option => [option.value, option.textContent])));
    assert.match(puirOffLabels.SWI, /SWI · Player/, 'player label plain without PUIR');
    assert.equal(puirOffLabels.LCT, 'LCT', 'LCT label plain without PUIR');
    assert.equal(puirOffLabels.GHO, 'GHO', 'GHO label plain without PUIR');

    await page.check('#econ-puir');
    await page.waitForFunction(() =>
      window.__vic2.store.puirMode === true &&
      document.body.dataset.view === 'economy' &&
      document.querySelector('#econ-puir-card'));
    const puirCardText = await page.innerText('#econ-puir-card');
    assert.match(puirCardText, /PUIR mod analysis/i);
    assert.match(puirCardText, /World Bank/i);
    assert.match(puirCardText, /LCT/);
    assert.match(puirCardText, /Liechtenstein/);
    assert.match(puirCardText, /10 world_bank_factory/);
    assert.match(puirCardText, /2 extra via Restart Bank Construction/);
    assert.match(puirCardText, /Precious-metal RGO/i);
    assert.match(puirCardText, /653,594,971/);
    assert.match(puirCardText, /World Bank RGO demand/i);
    assert.match(puirCardText, /18 RGO goods/);
    assert.match(puirCardText, /Ghost Country/i);
    assert.match(puirCardText, /GHO/);
    assert.match(puirCardText, /Host nation/i);
    assert.match(puirCardText, /SWI/);
    assert.match(puirCardText, /15 active/);
    assert.match(puirCardText, /5,902,391/);
    assert.match(puirCardText, /Factory funding injections/i);
    assert.match(puirCardText, /day_one_grants/);
    assert.match(puirCardText, /Give Host Money/);
    await page.waitForSelector('#econ-puir-tag-note');
    const swiPuirNote = await page.innerText('#econ-puir-tag-note');
    assert.match(swiPuirNote, /Host nation/i);
    assert.match(swiPuirNote, /host_nation/);
    assert.match(swiPuirNote, /Factory injections 1 active/);
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-tag option')]
        .some(option => option.value === 'LCT' && /World Bank/.test(option.textContent)));
    const puirOnLabels = await page.evaluate(() =>
      Object.fromEntries([...document.querySelectorAll('#econ-tag option')]
        .filter(option => ['SWI', 'LCT', 'GHO'].includes(option.value))
        .map(option => [option.value, option.textContent])));
    assert.match(puirOnLabels.SWI, /Host nation/);
    assert.match(puirOnLabels.LCT, /World Bank/);
    assert.match(puirOnLabels.GHO, /Ghost country/);

    await page.selectOption('#econ-tag', 'LCT');
    await page.waitForFunction(() => window.__vic2.store.economyTag === 'LCT');
    await page.waitForFunction(() => /World Bank/.test(document.querySelector('#econ-puir-tag-note')?.textContent || ''));
    const lctPuirNote = await page.innerText('#econ-puir-tag-note');
    assert.match(lctPuirNote, /World Bank/i);
    assert.match(lctPuirNote, /ghostland/);
    assert.match(lctPuirNote, /world_bank_off/);
    await page.waitForFunction(() => {
      const dossier = document.querySelector('#dossier');
      return dossier && /PUIR role/i.test(dossier.textContent) && /World Bank/i.test(dossier.textContent) && /ghostland/i.test(dossier.textContent);
    });
    const lctDossierText = await page.innerText('#dossier');
    assert.match(lctDossierText, /World Bank factories/i);
    assert.match(lctDossierText, /10/);
    assert.match(lctDossierText, /2 via Restart Bank Construction/);
    assert.match(lctDossierText, /Precious-metal RGO/i);
    assert.match(lctDossierText, /Excluded \(PUIR utility tag\)/);

    // Selected-tag overview facts must follow the selector, not stay on the player's rank.
    await page.selectOption('#econ-tag', 'ANH');
    await page.waitForFunction(() => window.__vic2.store.economyTag === 'ANH');
    await page.waitForFunction(() => /WORLD RANK[\s\S]*?#\d+ of 30[79]/i.test(document.querySelector('#dossier')?.innerText || ''));
    const anhDossier = await page.innerText('#dossier');
    assert.match(anhDossier, /£26,002/, 'ANH treasury in dossier');
    assert.match(anhDossier, /World rank/i);
    const anhRankMatch = /WORLD RANK[\s\S]*?#(\d+) of (30[79])/i.exec(anhDossier);
    assert.ok(anhRankMatch, 'ANH world rank present');
    assert.notEqual(anhRankMatch[1], '14', 'player rank does not leak into selected-tag dossier');

    // PUIR market distortion: RGO demand includes the World Bank standing order; real demand is separate.
    await page.click('#econ-tab-prices');
    await page.waitForFunction(() => window.__vic2.store.route.section === 'prices');
    await page.waitForFunction(() => /18 raw goods/.test(document.querySelector('#econ-puir-context')?.textContent || ''));
    const priceContext = await page.innerText('#econ-puir-context');
    assert.match(priceContext, /World Bank buys excess RGO goods/i);
    assert.match(priceContext, /Precious metal is Victoria II's money good/i);
    assert.ok(await page.locator('#econ-rows .econ-row .good-icon:not(.is-fallback)').count() > 0, 'price row goods icons');
    assert.ok(await page.locator('#economy-dashboard .chart-figure').count() >= 2, 'market index and top movers');
    await page.fill('#econ-search', 'cattle');
    await page.waitForFunction(() => document.querySelectorAll('#econ-rows .econ-row').length === 1);
    await page.click('#econ-rows .econ-row');
    await page.waitForFunction(() => /Cattle/i.test(document.querySelector('#dossier-title')?.textContent || ''));
    const cattleDossier = await page.innerText('#dossier');
    assert.match(cattleDossier, /599,995,250/, 'standing RGO demand shown');
    assert.match(cattleDossier, /Real demand/i);
    assert.match(cattleDossier, /139,201/, 'real RGO demand shown');
    assert.match(cattleDossier, /World Bank standing purchases inflate market demand/i);
    await page.fill('#econ-search', 'precious');
    await page.waitForFunction(() => document.querySelectorAll('#econ-rows .econ-row').length === 1);
    await page.click('#econ-rows .econ-row');
    await page.waitForFunction(() => /Precious Metal/i.test(document.querySelector('#dossier-title')?.textContent || ''));
    const preciousDossier = await page.innerText('#dossier');
    assert.match(preciousDossier, /Money good/i);
    assert.match(preciousDossier, /not traded as a normal good/i);
    await page.fill('#econ-search', '');

    // Production context for LCT and immigration context for a new-world tag.
    await page.selectOption('#econ-tag', 'LCT');
    await page.waitForFunction(() => window.__vic2.store.economyTag === 'LCT');
    await page.click('#econ-tab-production');
    await page.waitForFunction(() => window.__vic2.store.route.section === 'production');
    await page.waitForFunction(() => /World Bank \(LCT\) runs 10 world_bank_factory/.test(document.querySelector('#econ-puir-context')?.textContent || ''));
    const lctProductionContext = await page.innerText('#econ-puir-context');
    assert.match(lctProductionContext, /653,594,971/, 'precious-metal RGO money pump income');
    assert.match(lctProductionContext, /precious metal is minted directly into money/i);
    await page.selectOption('#econ-tag', 'USA');
    await page.waitForFunction(() => window.__vic2.store.economyTag === 'USA');
    await page.click('#econ-tab-pops');
    await page.waitForFunction(() => window.__vic2.store.route.section === 'pops');
    await page.waitForFunction(() => /new_world_nation tags receive rotating monthly/.test(document.querySelector('#econ-puir-context')?.textContent || ''));
    assert.match(await page.innerText('#econ-puir-context'), /PUIR immigration/i);

    await page.click('#econ-tab-rankings');
    await page.waitForFunction(() =>
      window.__vic2.store.route.section === 'rankings' &&
      document.body.dataset.economySection === 'rankings');
    assert.equal(await page.inputValue('#econ-tag-filter'), 'all', 'PUIR rankings use all tags');
    await page.waitForFunction(() =>
      window.__vic2.store.rows.length === 307 &&
      /307 of 307/.test(document.querySelector('#econ-count')?.textContent || ''));
    assert.equal(await page.evaluate(() =>
      window.__vic2.store.rows.some(row => row.tag === 'LCT' || row.tag === 'GHO')), false,
      'PUIR utility tags excluded from rankings');
    const rankPuirNote = await page.innerText('#econ-rank-puir-note');
    assert.match(rankPuirNote, /PUIR utility tags excluded: GHO, LCT/);
    const rankPuirCaveat = await page.innerText('#econ-rank-puir-caveat');
    assert.match(rankPuirCaveat, /day-one grants inflate treasury/i);
    assert.match(rankPuirCaveat, /World Bank RGO purchases support RGO income/i);
    assert.match(rankPuirCaveat, /rotating Americas immigration/i);
    assert.match(await page.innerText('#econ-rank-controls'), /307 of 307/);
    await page.uncheck('#econ-puir');
    await page.waitForFunction(() =>
      window.__vic2.store.puirMode === false &&
      window.__vic2.store.rows.length === 309);
    assert.equal(await page.evaluate(() =>
      window.__vic2.store.rows.some(row => row.tag === 'LCT') &&
      window.__vic2.store.rows.some(row => row.tag === 'GHO')), true,
      'utility tags return to rankings when PUIR mode is off');
    assert.equal(await page.locator('#econ-rank-puir-note').count(), 0, 'exclusion note removed with PUIR off');

    // Full economy fixture: overview, section tabs, rows, filtering, sorting and dossiers.
    const economySample = path.join(siteDir, 'economy-sample.v2');
    await page.setInputFiles('#file-input', economySample);
    await page.waitForFunction(() =>
      window.__vic2.store.fileName === 'economy-sample.v2' &&
      document.body.dataset.view === 'wars');
    await settle(page);
    await page.click('#economy-nav');
    await page.waitForFunction(() =>
      window.__vic2.store.route.view === 'economy' &&
      window.__vic2.model?.economy?.available === true &&
      document.body.dataset.view === 'economy');
    await page.waitForSelector('#economy-dashboard');
    await page.waitForSelector('#econ-cards .econ-card');
    await page.waitForSelector('#economy-dashboard .econ-bar', { state: 'attached' });
    assert.equal(await page.evaluate(() => location.hash), '#/economy');
    assert.equal(await page.evaluate(() => document.body.dataset.economySection), 'overview');
    const sampleEconomy = await page.evaluate(() => {
      const economy = window.__vic2.model.economy;
      return {
        view: window.__vic2.store.route.view,
        available: economy.available,
        money: economy.country.money,
        pops: economy.pops.total,
      };
    });
    assert.deepEqual(sampleEconomy, { view: 'economy', available: true, money: 10000.5, pops: 1700 });

    const overviewText = await page.innerText('#economy-dashboard');
    assert.match(overviewText, /Treasury/i, 'overview treasury label');
    assert.match(overviewText, /£10,001/, 'overview treasury value');
    assert.match(overviewText, /Population/i, 'overview population label');
    assert.match(overviewText, /1,700/, 'overview population value');
    assert.match(overviewText, /Budget/i, 'overview budget section');
    assert.match(overviewText, /Monthly balance/i, 'overview monthly balance');
    assert.match(overviewText, /£300/, 'overview monthly balance value');
    assert.match(overviewText, /Farmers/, 'overview population class');
    assert.match(overviewText, /Artisans/, 'overview population class');
    assert.ok(await page.locator('#econ-cards .econ-card').count() >= 6, 'overview KPI cards');
    assert.ok(await page.locator('#economy-dashboard .econ-bar').count() >= 2, 'overview budget/pop bars');
    assert.equal(await page.locator('#econ-rows .econ-row').count(), 0, 'overview has no table rows');
    await page.waitForSelector('#economy-dashboard .econ-observatory canvas', { state: 'visible' });
    assert.equal(await page.locator('.econ-observatory-placeholder').count(), 0, '3D observatory placeholder replaced');
    assert.match(await page.innerText('.econ-obs-title'), /Economic Observatory/);
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('.econ-3d-label:not([hidden])')].map(el => el.textContent);
      return labels.some(t => /Treasury/.test(t)) && labels.some(t => /Markets/.test(t)) && labels.some(t => /Society/.test(t));
    });
    const overviewLabels = await page.evaluate(() =>
      [...document.querySelectorAll('.econ-3d-label:not([hidden])')].map(el => el.textContent));
    assert.ok(overviewLabels.some(t => /Budget/.test(t)), 'overview 3D budget label');
    assert.ok(overviewLabels.some(t => /Industry/.test(t)), 'overview 3D industry label');

    // PUIR support on a non-PUIR save: the checkbox stays usable but reports no markers.
    assert.equal(await page.isChecked('#econ-puir'), false, 'PUIR mode reset when a new save loads');
    await page.check('#econ-puir');
    await page.waitForFunction(() =>
      window.__vic2.store.puirMode === true && document.querySelector('#econ-puir-note'));
    assert.match(await page.innerText('#econ-puir-note'), /no PUIR tags or flags were detected/i);
    assert.equal(await page.locator('#econ-puir-card').count(), 0, 'no PUIR card when no markers are detected');
    assert.match(await page.innerText('#econ-puir-row'), /No PUIR markers detected in this save/);
    await page.uncheck('#econ-puir');
    await page.waitForFunction(() => window.__vic2.store.puirMode === false);

    // Prices section: rows, sparklines, row dossier chart, search, sort and reverse.
    await page.click('#econ-tab-prices');
    await page.waitForFunction(() =>
      window.__vic2.store.route.view === 'economy' &&
      window.__vic2.store.route.section === 'prices' &&
      document.body.dataset.economySection === 'prices' &&
      location.hash === '#/economy/prices');
    assert.equal(await page.evaluate(() => location.hash), '#/economy/prices');
    assert.equal(await page.evaluate(() => document.body.dataset.economySection), 'prices');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 3);
    await page.waitForFunction(() => document.querySelector('.econ-observatory')?.dataset.section === 'prices');
    assert.match(await page.innerText('.econ-obs-title'), /Market Tides/);
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('.econ-3d-label:not([hidden])')].map(el => el.textContent);
      return labels.some(t => /Grain/.test(t)) && labels.some(t => /Iron/.test(t));
    });
    const priceRowsText = await page.innerText('#econ-rows');
    assert.match(priceRowsText, /Grain/);
    assert.match(priceRowsText, /Coal/);
    assert.match(priceRowsText, /Iron/);
    assert.match(priceRowsText, /£2\.40/);
    assert.match(priceRowsText, /\+£0\.10/);
    assert.ok(await page.locator('#econ-rows svg.sparkline').count() >= 3, 'price sparklines exist');
    await page.click('#econ-rows [data-row-id="1"]');
    await page.waitForFunction(() => {
      const title = document.querySelector('#dossier-title');
      const chart = document.querySelector('#dossier svg.econ-chart');
      return title && /Grain/i.test(title.textContent) && chart && chart.childElementCount > 0;
    });
    assert.match(await page.innerText('#dossier-title'), /Grain/);
    assert.match(await page.innerText('#dossier'), /£2\.40/);
    const priceChart = await page.evaluate(() => {
      const chart = document.querySelector('#dossier svg.econ-chart');
      return chart ? { label: chart.getAttribute('aria-label') || '', children: chart.childElementCount } : null;
    });
    assert.ok(priceChart && priceChart.children > 0, 'price history chart rendered');
    assert.match(priceChart.label, /grain/i);

    await page.fill('#econ-search', 'grain');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 1);
    const searchedRows = await page.evaluate(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')]
        .filter(el => !el.hidden && el.getClientRects().length)
        .map(el => el.textContent.trim()));
    assert.equal(searchedRows.length, 1);
    assert.match(searchedRows[0], /Grain/);
    assert.doesNotMatch(searchedRows[0], /Coal|Iron/);
    await page.fill('#econ-search', '');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 3);

    const nameSortValue = await page.evaluate(() => {
      const select = document.querySelector('#econ-sort');
      const option = [...select.options].find(candidate => /name/i.test(candidate.value) || /name/i.test(candidate.textContent));
      return option ? option.value : null;
    });
    assert.ok(nameSortValue, 'name sort option present');
    await page.selectOption('#econ-sort', nameSortValue);
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')]
        .filter(el => !el.hidden && el.getClientRects().length)
        .map(el => el.dataset.rowId).join(',') === '0,1,2');
    await page.click('#econ-reverse');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')]
        .filter(el => !el.hidden && el.getClientRects().length)
        .map(el => el.dataset.rowId).join(',') === '2,1,0');
    assert.equal(await page.getAttribute('#econ-reverse', 'aria-pressed'), 'true');
    await page.click('#econ-reverse');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')]
        .filter(el => !el.hidden && el.getClientRects().length)
        .map(el => el.dataset.rowId).join(',') === '0,1,2');
    assert.equal(await page.getAttribute('#econ-reverse', 'aria-pressed'), 'false');

    // Production section: kinds, factory dossier and no NaN/undefined text.
    await page.click('#econ-tab-production');
    await page.waitForFunction(() =>
      window.__vic2.store.route.section === 'production' &&
      document.body.dataset.economySection === 'production' &&
      location.hash === '#/economy/production');
    assert.equal(await page.evaluate(() => location.hash), '#/economy/production');
    assert.equal(await page.evaluate(() => document.body.dataset.economySection), 'production');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 3);
    await page.waitForFunction(() => document.querySelector('.econ-observatory')?.dataset.section === 'production');
    assert.match(await page.innerText('.econ-obs-title'), /Industrial Skyline/);
    await page.waitForFunction(() => [...document.querySelectorAll('.econ-3d-label:not([hidden])')]
      .some(el => /Steel Factory/.test(el.textContent)));
    const productionText = await page.innerText('#econ-rows');
    assert.match(productionText, /RGO/);
    assert.match(productionText, /Factory/i);
    assert.match(productionText, /Grain/);
    assert.match(productionText, /Steel Factory/i);
    await page.click('#econ-rows [data-row-id="2"]');
    await page.waitForFunction(() => {
      const title = document.querySelector('#dossier-title');
      const dossier = document.querySelector('#dossier');
      return title && /steel factory/i.test(title.textContent) && dossier && /140/.test(dossier.innerText);
    });
    const productionDossier = await page.innerText('#dossier');
    assert.match(productionDossier, /Steel Factory/i);
    assert.match(productionDossier, /140/);
    const productionBodyText = await page.innerText('body');
    assert.doesNotMatch(productionBodyText, /\bNaN\b/);
    assert.doesNotMatch(productionBodyText, /\bundefined\b/);

    // Pops section: classes, artisan dossier and no NaN/undefined text.
    await page.click('#econ-tab-pops');
    await page.waitForFunction(() =>
      window.__vic2.store.route.section === 'pops' &&
      document.body.dataset.economySection === 'pops' &&
      location.hash === '#/economy/pops');
    assert.equal(await page.evaluate(() => location.hash), '#/economy/pops');
    assert.equal(await page.evaluate(() => document.body.dataset.economySection), 'pops');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 2);
    await page.waitForFunction(() => document.querySelector('.econ-observatory')?.dataset.section === 'pops');
    assert.match(await page.innerText('.econ-obs-title'), /Social Stratigraphy/);
    await page.waitForFunction(() => [...document.querySelectorAll('.econ-3d-label:not([hidden])')]
      .some(el => /Farmers/.test(el.textContent)));
    const popsText = await page.innerText('#econ-rows');
    assert.match(popsText, /Farmers/);
    assert.match(popsText, /Artisans/);
    assert.match(popsText, /60%/);
    const popsDashboardText = await page.innerText('#economy-dashboard');
    assert.match(popsDashboardText, /1,700/, 'pops total population summary');
    await page.click('#econ-rows [data-row-id="1"]');
    await page.waitForFunction(() => {
      const title = document.querySelector('#dossier-title');
      const dossier = document.querySelector('#dossier');
      return title && /Artisan/i.test(title.textContent) && dossier && /200/.test(dossier.innerText) && /60%/.test(dossier.innerText);
    });
    const popsDossier = await page.innerText('#dossier');
    assert.match(popsDossier, /Artisan/i);
    assert.match(popsDossier, /200/);
    assert.match(popsDossier, /60%/);
    assert.match(popsDossier, /£1,200/);
    assert.match(popsDossier, /£90/);
    const popsBodyText = await page.innerText('body');
    assert.doesNotMatch(popsBodyText, /\bNaN\b/);
    assert.doesNotMatch(popsBodyText, /\bundefined\b/);

    // Country tag selector: player is the default, switching updates pops rows, provinces and 3D chips.
    await page.waitForSelector('#econ-tag');
    assert.equal(await page.inputValue('#econ-tag'), 'JAP', 'player tag selected by default');
    const tagOptions = await page.evaluate(() =>
      [...document.querySelectorAll('#econ-tag option')].map(option => ({
        value: option.value,
        text: option.textContent,
      })));
    assert.deepEqual(tagOptions.map(option => option.value), ['JAP', 'ENG'], 'all country tags listed with player first');
    assert.match(tagOptions[0].text, /JAP\s*·\s*Player/, 'player option label marks Player');
    assert.doesNotMatch(tagOptions[1].text, /Player/, 'non-player option has no Player marker');
    assert.equal(await page.locator('#econ-rows .econ-row').count(), 2, 'player pops rows before switching');
    assert.match(await page.innerText('#econ-pops-summary'), /1,700/, 'player pops total before switching');

    await page.selectOption('#econ-tag', 'ENG');
    await page.waitForFunction(() =>
      window.__vic2.store.economyTag === 'ENG' &&
      document.querySelectorAll('#econ-rows .econ-row').length === 1);
    assert.equal(await page.inputValue('#econ-tag'), 'ENG');
    const engRowsText = await page.innerText('#econ-rows');
    assert.match(engRowsText, /Farmers/);
    assert.match(engRowsText, /999/);
    assert.equal(await page.locator('#econ-rows .econ-row').count(), 1, 'foreign tag shows one pop class');
    assert.match(await page.innerText('#econ-pops-summary'), /999/, 'foreign pops summary');
    assert.match(await page.innerText('#economy-dashboard'), /Foreign/, 'foreign province listed');
    assert.match(await page.innerText('#dossier-title'), /Population overview/, 'tag switch resets selected row');
    await page.waitForFunction(() => /ENG/.test(document.querySelector('.econ-obs-stats')?.textContent || ''));

    await page.selectOption('#econ-tag', 'JAP');
    await page.waitForFunction(() =>
      window.__vic2.store.economyTag === 'JAP' &&
      document.querySelectorAll('#econ-rows .econ-row').length === 2);
    assert.equal(await page.inputValue('#econ-tag'), 'JAP');
    const japRowsText = await page.innerText('#econ-rows');
    assert.match(japRowsText, /Farmers/);
    assert.match(japRowsText, /Artisans/);
    assert.match(await page.innerText('#econ-pops-summary'), /1,700/, 'player pops total restored');
    assert.doesNotMatch(await page.innerText('#economy-dashboard'), /Foreign/, 'foreign province no longer shown');

    // Share link: uploads a compressed analysis snapshot and a recipient page reconstructs the save.
    await page.selectOption('#econ-tag-filter', 'active');
    await page.waitForFunction(() => window.__vic2.store.tagFilter === 'active');
    assert.equal(await page.evaluate(() => document.querySelector('#share-link').disabled), false, 'share enabled after loading a save');
    await page.click('#share-link');
    await page.waitForFunction(() => {
      const link = document.querySelector('#share-result a');
      return link && /#\/share\/[A-Za-z0-9_-]{12,32}$/.test(link.getAttribute('href') || '');
    });
    const shareHref = await page.getAttribute('#share-result a', 'href');
    assert.match(shareHref, /^http:\/\/127\.0\.0\.1:\d+\/#\/share\/[A-Za-z0-9_-]{12,32}$/);
    const shareId = /#\/share\/(.+)$/.exec(shareHref)[1];
    const sharedErrors = [];
    const sharedPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    try {
      sharedPage.setDefaultTimeout(15000);
      sharedPage.on('pageerror', error => sharedErrors.push(`pageerror: ${error.message}`));
      sharedPage.on('console', message => {
        if (message.type() === 'error') sharedErrors.push(`console: ${message.text()}`);
      });
      await sharedPage.goto(`${base}/?debug#/share/${shareId}`, { waitUntil: 'load' });
      await sharedPage.waitForFunction(() =>
        window.__vic2 &&
        window.__vic2.store.fileName === 'economy-sample.v2' &&
        document.body.dataset.view === 'economy' &&
        window.__vic2.store.route.view === 'economy' &&
        window.__vic2.store.route.section === 'pops' &&
        window.__vic2.store.economyTag === 'JAP', null, { timeout: 30000 });
      assert.equal(await sharedPage.evaluate(() => window.__vic2.model.economy.available), true);
      assert.equal(await sharedPage.evaluate(() => window.__vic2.model.economy.pops.total), 1700);
      assert.equal(await sharedPage.evaluate(() => window.__vic2.store.tagFilter), 'active');
      assert.equal(await sharedPage.inputValue('#econ-tag-filter'), 'active');
      assert.equal(await sharedPage.locator('#econ-rows .econ-row').count(), 2, 'shared JAP population rows');
      assert.match(await sharedPage.innerText('#save-info'), /JAP/);
      assert.match(await sharedPage.innerText('#economy-dashboard'), /1,700/);
      assert.match(await sharedPage.innerText('.econ-obs-title'), /Social Stratigraphy/);
      assert.deepEqual(sharedErrors, [], `shared page errors: ${sharedErrors.join(' | ')}`);
    } finally {
      await sharedPage.close();
    }

    // Rankings section: all-tag comparison menu, rows, 3D scene, dossier and inspect action.
    await page.selectOption('#econ-tag-filter', 'all');
    await page.click('#econ-tab-rankings');
    await page.waitForFunction(() =>
      window.__vic2.store.route.view === 'economy' &&
      window.__vic2.store.route.section === 'rankings' &&
      document.body.dataset.economySection === 'rankings' &&
      location.hash === '#/economy/rankings');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#econ-tag').length), 0, 'rankings hides per-country selector');
    await page.waitForSelector('#econ-rank-metric');
    assert.equal(await page.inputValue('#econ-rank-metric'), 'overall', 'rankings default category');
    const rankOptions = await page.evaluate(() =>
      [...document.querySelectorAll('#econ-rank-metric option')].map(option => option.value));
    for (const id of ['overall', 'treasury', 'balance', 'population', 'literacy', 'factoryOutput', 'provinces']) {
      assert.ok(rankOptions.includes(id), `ranking category ${id} present`);
    }
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 2);
    await page.waitForFunction(() => document.querySelector('.econ-observatory')?.dataset.section === 'rankings');
    assert.match(await page.innerText('.econ-obs-title'), /Balance of Power/);
    await page.waitForFunction(() => [...document.querySelectorAll('.econ-3d-label:not([hidden])')]
      .some(el => /JAP/.test(el.textContent)));
    const rankingRows = await page.evaluate(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].map(el => el.textContent.trim()));
    assert.match(rankingRows[0], /JAP/);
    assert.match(rankingRows[0], /#1/);
    assert.match(rankingRows[0], /Player/i);
    assert.match(rankingRows[1], /ENG/);
    assert.match(await page.innerText('#econ-rank-summary'), /#1/);
    const rankingDossier = await page.innerText('#dossier');
    assert.match(rankingDossier, /World rankings/i);
    assert.match(rankingDossier, /Leaders by category/i);
    assert.match(rankingDossier, /Literacy/i);

    // Switch ranking category: literacy flips the leader to ENG (90% vs 36%).
    await page.selectOption('#econ-rank-metric', 'literacy');
    await page.waitForFunction(() =>
      window.__vic2.store.economySort === 'literacy' &&
      /ENG/.test(document.querySelector('#econ-rows .econ-row')?.textContent || ''));
    const literacyRows = await page.evaluate(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].map(el => el.textContent.trim()));
    assert.match(literacyRows[0], /ENG/);
    assert.match(literacyRows[0], /90%/);
    assert.match(literacyRows[1], /JAP/);
    assert.match(literacyRows[1], /36%/);
    assert.match(await page.innerText('#econ-rank-summary'), /#2/);
    await page.waitForFunction(() => [...document.querySelectorAll('.econ-obs-chip')]
      .some(el => /Literacy/.test(el.textContent)));

    // Reverse sorting flips the ordering without changing world ranks.
    await page.click('#econ-reverse');
    await page.waitForFunction(() =>
      window.__vic2.store.economyReverse === true &&
      /JAP/.test(document.querySelector('#econ-rows .econ-row')?.textContent || ''));
    await page.click('#econ-reverse');
    await page.waitForFunction(() =>
      window.__vic2.store.economyReverse === false &&
      /ENG/.test(document.querySelector('#econ-rows .econ-row')?.textContent || ''));

    // Selected tag dossier compares every ranking category.
    await page.click('#econ-rows .econ-row:first-child');
    await page.waitForFunction(() => {
      const title = document.querySelector('#dossier-title');
      return title && /ENG/.test(title.textContent);
    });
    const engRankingDossier = await page.innerText('#dossier');
    assert.match(engRankingDossier, /World rank #1/i);
    assert.match(engRankingDossier, /Comparison across categories/i);
    assert.match(engRankingDossier, /Literacy/i);
    assert.match(engRankingDossier, /Inspect ENG economy/i);

    // Search filters tags and clears selection when the selected tag is hidden.
    await page.fill('#econ-search', 'jap');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 1);
    assert.match(await page.innerText('#econ-rows'), /JAP/);
    assert.match(await page.innerText('#dossier-title'), /World rankings/);
    await page.fill('#econ-search', '');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#econ-rows .econ-row')].filter(el => !el.hidden && el.getClientRects().length).length === 2);

    // Inspect button switches the per-country economy view to that tag.
    await page.click('#econ-rows .econ-row:first-child');
    await page.waitForSelector('[data-fk="focus-ranking-tag"]');
    await page.click('[data-fk="focus-ranking-tag"]');
    await page.waitForFunction(() =>
      window.__vic2.store.route.section === 'overview' &&
      window.__vic2.store.economyTag === 'ENG' &&
      location.hash === '#/economy');
    assert.equal(await page.inputValue('#econ-tag'), 'ENG');
    await page.selectOption('#econ-tag', 'JAP');
    await page.waitForFunction(() => window.__vic2.store.economyTag === 'JAP');
    const rankingsBodyText = await page.innerText('body');
    assert.doesNotMatch(rankingsBodyText, /\bNaN\b/);
    assert.doesNotMatch(rankingsBodyText, /\bundefined\b/);

    // Economy mobile width: no horizontal page scroll on each section.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('#list-tab');
    await page.waitForFunction(() => document.body.dataset.tab === 'list');
    for (const [section, tab] of [['rankings', '#econ-tab-rankings'], ['prices', '#econ-tab-prices'], ['production', '#econ-tab-production'], ['pops', '#econ-tab-pops'], ['map', '#econ-tab-map']]) {
      await page.click(tab);
      await page.waitForFunction(expected => document.body.dataset.economySection === expected, section);
      await settle(page);
      const econOverflow = await page.evaluate(() => ({
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      assert.ok(econOverflow.scrollWidth <= econOverflow.width, `mobile economy ${section} overflow: ${econOverflow.scrollWidth} > ${econOverflow.width}`);
    }

    // The display-mode picker also works in the economy view: 2D hides the observatory and stacks the panels; 3D restores it.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { location.hash = '#/economy'; });
    await page.waitForFunction(() => document.body.dataset.economySection === 'overview');
    await page.waitForSelector('.econ-observatory canvas', { state: 'visible' });
    await page.waitForSelector('#mode-switch', { state: 'visible' });
    await page.click('#ledger-mode');
    await page.waitForSelector('body[data-mode="2d"]');
    await page.waitForFunction(() => document.querySelectorAll('.econ-observatory, .econ-observatory-slot').length === 0);
    assert.equal(await page.locator('.econ-observatory canvas').count(), 0, '2D economy hides the 3D observatory');
    assert.equal(await page.evaluate(() => window.__vic2.stage === null), true, 'war stage disposes in 2D');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#panels')).flexDirection), 'column', '2D economy panels stack');
    assert.ok(await page.isVisible('#economy-dashboard'), '2D economy dashboard visible');
    await page.click('#table-mode');
    await page.waitForSelector('body[data-mode="3d"]');
    await page.waitForSelector('.econ-observatory canvas', { state: 'visible' });

    // A 2D War Cabinet view carries into the economy; the picker can restore 3D from there.
    await page.click('#wars-nav');
    await page.waitForSelector('body[data-view="wars"]');
    await page.click('#ledger-mode');
    await page.waitForSelector('body[data-mode="2d"]');
    await page.click('#economy-nav');
    await page.waitForFunction(() =>
      window.__vic2.store.route.view === 'economy' && document.body.dataset.mode === '2d');
    await page.waitForSelector('#economy-dashboard');
    assert.equal(await page.locator('.econ-observatory canvas').count(), 0, '2D economy stays 2D when entered from 2D wars');
    assert.ok(await page.evaluate(() => window.__vic2.stage === null), 'war stage stays 2D');
    await page.waitForSelector('#mode-switch', { state: 'visible' });
    await page.click('#table-mode');
    await page.waitForSelector('body[data-mode="3d"]');
    await page.waitForSelector('.econ-observatory canvas', { state: 'visible' });
    await page.click('#wars-nav');
    await page.waitForSelector('body[data-view="wars"]');
    await page.waitForFunction(() => window.__vic2.stage && document.body.dataset.mode === '3d');
    await settle(page);

    // Optional real-save check (local runs only; CI uses sample).
    const realSave = process.env.VIC2_REAL_SAVE;
    if (realSave && fs.existsSync(realSave)) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => { location.hash = '#/load'; });
      await page.waitForSelector('body[data-view="load"]');
      await page.setInputFiles('#file-input', realSave);
      await page.waitForSelector('body[data-view="wars"]');
      await settle(page);
      const realTotals = await page.evaluate(() => window.__vic2.model.totals);
      assert.deepEqual(realTotals, { wars: 14, active: 11, previous: 3, battles: 60, land: 447503, naval: 4, empty: 3 });
      assert.match(await page.innerText('#save-info'), /JAP.*1836/);

      await page.click('#economy-nav');
      await page.waitForFunction(() =>
        window.__vic2.store.route.view === 'economy' &&
        window.__vic2.model?.economy?.available === true &&
        document.body.dataset.view === 'economy');
      await page.waitForSelector('#economy-dashboard');
      await settle(page);
      const realEconomy = await page.evaluate(() => {
        const economy = window.__vic2.model.economy;
        return {
          available: economy.available,
          lastUpdate: economy.market.lastUpdate,
          prices: economy.market.prices.length,
          money: economy.country.money,
          pops: economy.pops.total,
        };
      });
      assert.equal(realEconomy.available, true);
      assert.equal(realEconomy.lastUpdate, '1836.10.28');
      assert.ok(realEconomy.prices > 40, `real save prices: ${realEconomy.prices}`);
      assert.ok(Math.abs(realEconomy.money - 16776.20218) < 0.01, `real save money: ${realEconomy.money}`);
      assert.ok(realEconomy.pops > 0, `real save pops: ${realEconomy.pops}`);
      const realEconomyText = await page.innerText('body');
      assert.match(realEconomyText, /16,776/, 'real save treasury in DOM');
      assert.match(realEconomyText, /Grain/, 'real save prices in DOM');
    }

    // Every browser request must be same-origin (and the WASM parser must be loaded).
    assert.ok(requests.some(url => url.endsWith('/parser.wasm')), 'WASM parser fetched');
    assert.ok(requests.some(url => url.endsWith('/example.v2.gz')), 'compressed example fetched');
    const external = requests.filter(url => !url.startsWith(base) && !url.startsWith('data:'));
    assert.deepEqual(external, [], `external requests: ${external.join(', ')}`);
    assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);
    await page.close();

    // No-WebGL fallback: fully usable 2D mode and Three bundle is not requested.
    const fallbackBrowser = await chromium.launch({ headless: true, args: ['--disable-webgl'] });
    try {
      const fallbackPage = await fallbackBrowser.newPage({ viewport: { width: 1440, height: 900 } });
      fallbackPage.setDefaultTimeout(15000);
      const fallbackRequests = [];
      const fallbackErrors = [];
      fallbackPage.on('request', request => fallbackRequests.push(request.url()));
      fallbackPage.on('pageerror', error => fallbackErrors.push(error.message));
      fallbackPage.on('console', message => {
        if (message.type() === 'error') fallbackErrors.push(message.text());
      });
      await fallbackPage.goto(`${base}/?debug`, { waitUntil: 'load' });
      await fallbackPage.waitForFunction(() => window.__vic2 && !document.querySelector('#choose').disabled);
      assert.equal(await fallbackPage.evaluate(() => document.body.dataset.mode), '2d');
      await fallbackPage.setInputFiles('#file-input', warSample);
      await fallbackPage.waitForSelector('body[data-view="wars"]');
      assert.match(await fallbackPage.innerText('#ledger'), /Dutch Restoration/);
      assert.equal(fallbackRequests.some(url => url.endsWith('/three.bundle.min.js')), false, 'Three bundle not requested in 2D fallback');
      assert.deepEqual(fallbackErrors, []);

      // Economy works in the 2D no-WebGL fallback, both unavailable and full fixture.
      await fallbackPage.click('#economy-nav');
      await fallbackPage.waitForFunction(() =>
        window.__vic2.store.route.view === 'economy' &&
        document.body.dataset.view === 'economy' &&
        document.body.dataset.economySection === 'overview');
      await fallbackPage.waitForSelector('#economy-dashboard');
      assert.equal(await fallbackPage.evaluate(() => document.body.dataset.mode), '2d');
      assert.equal(await fallbackPage.evaluate(() => window.__vic2.stage === null), true);
      assert.match(await fallbackPage.innerText('#economy-dashboard'), /No economic data/);
      assert.equal(fallbackRequests.some(url => url.endsWith('/three.bundle.min.js')), false, 'Three bundle not requested for economy empty state');

      await fallbackPage.setInputFiles('#file-input', path.join(siteDir, 'economy-sample.v2'));
      await fallbackPage.waitForFunction(() =>
        window.__vic2.store.fileName === 'economy-sample.v2' &&
        document.body.dataset.view === 'wars');
      await fallbackPage.click('#economy-nav');
      await fallbackPage.waitForFunction(() =>
        window.__vic2.store.route.view === 'economy' &&
        window.__vic2.model?.economy?.available === true &&
        document.body.dataset.view === 'economy');
      await fallbackPage.waitForSelector('#econ-cards .econ-card');
      assert.equal(await fallbackPage.evaluate(() => document.body.dataset.mode), '2d');
      assert.equal(await fallbackPage.evaluate(() => window.__vic2.stage === null), true);
      assert.match(await fallbackPage.innerText('#economy-dashboard'), /10,001/);
      assert.equal(await fallbackPage.locator('.econ-observatory canvas').count(), 0, '3D observatory not created without WebGL2');
      assert.equal(await fallbackPage.locator('.econ-observatory-slot, .econ-observatory').count(), 0, '2D economy omits the observatory slot without WebGL2');
      assert.match(await fallbackPage.innerText('#notice'), /WebGL2/);
      assert.equal(fallbackRequests.some(url => url.endsWith('/three.bundle.min.js')), false, 'Three bundle not requested for economy fixture');
      await fallbackPage.click('#econ-tab-map');
      await fallbackPage.waitForSelector('canvas#econ-map[width][height]', { state: 'visible' });
      assert.equal(await fallbackPage.locator('.econ-observatory canvas').count(), 0, 'map works without a 3D canvas');
      assert.equal(fallbackRequests.some(url => url.endsWith('/three.bundle.min.js')), false, 'Three bundle not requested for map fallback');
      await fallbackPage.click('#econ-tab-rankings');
      await fallbackPage.waitForFunction(() =>
        window.__vic2.store.route.section === 'rankings' &&
        document.body.dataset.economySection === 'rankings');
      await fallbackPage.waitForFunction(() =>
        document.querySelectorAll('#econ-rows .econ-row').length === 2);
      assert.match(await fallbackPage.innerText('#econ-rows'), /JAP/);
      assert.match(await fallbackPage.innerText('#econ-rows'), /ENG/);
      assert.equal(await fallbackPage.locator('.econ-observatory canvas').count(), 0, 'rankings has no 3D canvas without WebGL2');
      assert.equal(fallbackRequests.some(url => url.endsWith('/three.bundle.min.js')), false, 'Three bundle not requested for rankings fallback');
      await fallbackPage.click('#table-mode');
      await fallbackPage.waitForFunction(() => document.body.dataset.mode === '2d');
      assert.equal(await fallbackPage.locator('.econ-observatory canvas').count(), 0, 'requesting 3D without WebGL2 keeps the 2D economy');
      assert.match(await fallbackPage.innerText('#notice'), /WebGL2/);
      assert.equal(fallbackRequests.some(url => url.endsWith('/three.bundle.min.js')), false, 'Three bundle not requested when 3D is unavailable');
      assert.deepEqual(fallbackErrors, [], `fallback page errors: ${fallbackErrors.join(' | ')}`);
    } finally {
      await fallbackBrowser.close();
    }

    console.log('UI smoke tests passed:', requests.length, 'same-origin requests,', render.calls, 'draw calls');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
