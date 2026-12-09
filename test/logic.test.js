// node --test test/*.test.js  –  Netto, Feiertage und Zettel-Scan
process.env.TZ = 'Europe/Berlin'; // Zeitumstellung wie in Deutschland
const test = require('node:test');
const assert = require('node:assert');
const { bruttoNetto, estTarif } = require('../www/netto.js');
const { holidaysOf } = require('../www/holidays.js');
const { parseTimesheet } = require('../www/scan.js');

test('Einkommensteuer-Tarif 2026: Grundfreibetrag steuerfrei, danach steigend', () => {
  assert.equal(estTarif(12348), 0);
  assert.ok(estTarif(12349 + 1000) > 0);
  assert.ok(estTarif(50000) < estTarif(60000));
});

test('Netto: Minijob ohne Abzüge, Klasse III zahlt weniger Lohnsteuer als I', () => {
  assert.equal(bruttoNetto(600, { rvBefreit: true }).netto, 600);
  assert.equal(bruttoNetto(1500, {}).art, 'midijob');
  const i = bruttoNetto(4000, { klasse: 1 }), iii = bruttoNetto(4000, { klasse: 3 });
  assert.ok(iii.lst < i.lst);
  assert.ok(i.netto > 0 && i.netto < 4000);
});

test('Netto: Kinderfreibetrag in Klasse I/II nur halb (Zähler 0,5)', () => {
  const o = { klasse: 2, kirche: true, kirchSatz: 9 };
  const k0 = bruttoNetto(6000, { ...o, kinder: 0 }), k1 = bruttoNetto(6000, { ...o, kinder: 1 });
  const iii1 = bruttoNetto(6000, { ...o, klasse: 3, kinder: 1 }), iii0 = bruttoNetto(6000, { ...o, klasse: 3, kinder: 0 });
  assert.ok(k1.kist < k0.kist, 'Kind senkt Kirchensteuer');
  assert.ok(k0.kist - k1.kist < iii0.kist - iii1.kist, 'halber Freibetrag wirkt schwächer als voller');
});

test('Feiertage: Anzahl je Bundesland 2026 und Bayern mit Mariä Himmelfahrt', () => {
  assert.equal(Object.keys(holidaysOf(2026, '')).length, 9);
  assert.equal(Object.keys(holidaysOf(2026, 'BY')).length, 12);
  const byk = holidaysOf(2026, 'BYK');
  assert.equal(Object.keys(byk).length, 13);
  assert.equal(byk['2026-08-15'], 'Mariä Himmelfahrt');
  assert.equal(byk['2026-06-04'], 'Fronleichnam');
  assert.equal(holidaysOf(2026, 'SN')['2026-11-18'], 'Buß- und Bettag');
});

test('Scan: Nachtschicht in der Nacht der Zeitumstellung endet zur gedruckten Uhrzeit', () => {
  const [d] = parseTimesheet(['Samstag, 24. Oktober 2026', '24.10. 22:00:00 - 25.10. 06:00:00']);
  const end = new Date(d.segments[0].end);
  assert.equal(end.getHours(), 6);
  assert.equal(end.getDate(), 25);
  assert.equal(d.net, 9 * 3600000); // Uhr wird um 3 Uhr zurückgestellt: 9 echte Stunden
});
