'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
require(path.join(root, 'site', 'parser.js'));

const P = globalThis.Vic2Parser;

async function main() {
  const wasm = fs.readFileSync(path.join(root, 'site', 'parser.wasm'));
  await P.initWithBytes(wasm);
  assert.equal(P.isReady(), true, 'parser reports ready after initWithBytes');

  const sampleBytes = fs.readFileSync(path.join(root, 'site', 'sample.v2'));
  const sample = P.parseSaveBytes(sampleBytes);

  assert.equal(sample.wars.length, 3, 'sample has 3 wars');
  assert.equal(sample.wars.filter(w => w.kind === 'active').length, 0, 'sample has no active wars');
  assert.equal(sample.wars.filter(w => w.kind === 'previous').length, 3, 'sample wars are previous');
  assert.equal(sample.wars.reduce((n, w) => n + w.battles.length, 0), 5, 'sample has 5 battles');
  assert.equal(sample.wars.filter(w => w.battles.length === 0).length, 2, 'sample has 2 wars without battles');

  const independence = sample.wars[0];
  assert.equal(independence.name, 'American War of Independence');
  assert.equal(independence.start, '1.1.1');
  assert.equal(independence.firstDate, '1775.4.19');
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
  const viaText = P.parseSave(fs.readFileSync(path.join(root, 'site', 'sample.v2'), 'utf8'));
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
  }

  console.log('parser tests passed:', sample.wars.length, 'sample wars,', sample.wars.reduce((n, w) => n + w.battles.length, 0), 'battles');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
