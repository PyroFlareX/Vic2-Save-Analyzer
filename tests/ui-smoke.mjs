import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = path.join(root, 'site');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.v2': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      } catch {
        res.writeHead(400).end('Bad request');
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
    assert.equal(await page.evaluate(() => document.body.dataset.mode), '3d', '3D stage is active');

    await page.click('#sample');
    await page.waitForSelector('body[data-view="wars"]');
    await settle(page);

    const totals = await page.evaluate(() => window.__vic2.model.totals);
    assert.deepEqual(totals, { wars: 3, active: 0, previous: 3, battles: 5, land: 247318, naval: 6, empty: 2 });
    assert.match(await page.innerText('#summary'), /sample\.v2 · 3 wars · 5 battles/);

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

    await page.evaluate(() => { location.hash = '#/war/2/battle/0'; });
    await page.waitForSelector('body[data-view="battle"]');
    await settle(page);
    const battle = await page.evaluate(() => {
      const b = window.__vic2.model.wars[2].battles[0];
      return { name: b.name, size: b.size, loss: b.loss, won: b.battle.attackerWon };
    });
    assert.deepEqual(battle, { name: 'Antwerp', size: [187815, 132600], loss: [83113, 85476], won: true });
    assert.match(await page.innerText('#dossier'), /83,113/);

    // Back/forward navigation.
    await page.goBack();
    await page.waitForSelector('body[data-view="war"]');
    await page.goForward();
    await page.waitForSelector('body[data-view="battle"]');

    // 2D Ledger mode.
    await page.click('#ledger-mode');
    await page.waitForSelector('body[data-mode="2d"]');
    assert.equal(await page.evaluate(() => window.__vic2.stage === null), true);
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
    }

    // Every browser request must be same-origin (and the WASM parser must be loaded).
    assert.ok(requests.some(url => url.endsWith('/parser.wasm')), 'WASM parser fetched');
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
      await fallbackPage.click('#sample');
      await fallbackPage.waitForSelector('body[data-view="wars"]');
      assert.match(await fallbackPage.innerText('#ledger'), /Dutch Restoration/);
      assert.equal(fallbackRequests.some(url => url.endsWith('/three.bundle.min.js')), false, 'Three bundle not requested in 2D fallback');
      assert.deepEqual(fallbackErrors, []);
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
