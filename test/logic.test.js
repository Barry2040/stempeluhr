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

test('Monatsabrechnung (PDF-Text): echte Stempelzeiten, Plan und Summe des Arbeitgebers', () => {
  const { parseAzb } = require('../www/scan.js');
  // Ausschnitt in Lesereihenfolge wie pdf.js ihn liefert (Tag 2: korrigierte Zeiten mit Original in Klammern; Tag 7: frei; Tag 18: zu spät, ohne Korrektur)
  const t = ['Zeitraum: 11/2026', 'Plan-Zeiten', 'Von', 'Tag', 'Bis', 'Art**', 'Zeit',
    'Alten Bahnhof V', '0', '10:00', '2', '17:00', 'K', '10:00 (09:53)', 'V', '0(A)', '10:00', '0', '6,50', '-0,50', '-0,50', 'AK', '14:05', 'P (G)', '14:05',
    'V', 'P', '14:05', 'AK', '14:29', 'K', '14:29', 'V', 'A', '14:29', '17:00', 'G', '17:00 (17:05)', 'AK',
    '00', '00:00', '7', '00:00', '00:00', '00', '0,00', '0,00', '-0,50',
    '0', '12:00', '18', '20:15', 'K', '12:02', '0(A)', '12:02', '0', '7,70', '0,70', '0,62', 'AK', '16:03', 'P (G)', '16:03', 'P', '16:03', '16:34', 'K', '16:34', 'A', '16:34', '20:15', 'G', '20:15 (20:18)'];
  const d = parseAzb(t), hm = x => new Date(x).toTimeString().slice(0, 5);
  assert.deepEqual(d.map(x => x.key), ['2026-11-02', '2026-11-18']);
  assert.deepEqual(d[0].segments.map(s => hm(s.start) + '-' + hm(s.end)), ['09:53-14:05', '14:29-17:05']);
  assert.deepEqual(d[0].plan, { from: '10:00', to: '17:00' });
  assert.equal(d[0].paid, 6.5);
  assert.deepEqual(d[1].segments.map(s => hm(s.start) + '-' + hm(s.end)), ['12:02-16:03', '16:34-20:18']);
  assert.equal(d[1].paid, 7.7);
});
