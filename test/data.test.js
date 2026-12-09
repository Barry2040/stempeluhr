// node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { normalizeDb } = require('../www/data.js');

const DEF = { target: 8, days: [1, 2, 3, 4, 5], sollMode: 'day', weekHours: 40, land: '', autoBreak: false,
  reminders: { daily: false, time: '18:00' } };

test('kaputte Elemente werden verworfen statt die App abstürzen zu lassen', () => {
  const d = normalizeDb({ entries: [null, 5, { start: 'x' }, { id: 'a1', start: 1000, end: 2000, breaks: [null] }],
    specials: [null, { date: '2026-01-01', type: 'unbekannt' }], schedules: [null, { from: 3 }], trash: [null, { kind: 'entry', item: null, at: 1 }] }, DEF);
  assert.equal(d.entries.length, 1);
  assert.deepEqual(d.entries[0].breaks, []);
  assert.deepEqual([d.specials, d.schedules, d.trash], [[], [], []]);
});

test('Werte aus fremden Backups können kein HTML oder JS einschleusen', () => {
  const evil = "x');alert(1);//";
  const d = normalizeDb({ entries: [{ id: evil, start: 1, tags: [evil, 'ok1'] }],
    specials: [{ id: evil, date: "2026-01-01');alert(1", type: 'urlaub' }],
    tags: [{ id: evil, name: '<b>', color: 'red;background:url(x)' }],
    settings: { target: '8"><img>', land: "BY'><script>", days: ['1', 9, 'x'], reminders: { time: '<x>' } } }, DEF);
  assert.match(d.entries[0].id, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(d.entries[0].tags, ['ok1']);
  assert.equal(d.specials.length, 0);
  assert.equal(d.tags[0].color, '#0f766e');
  assert.match(d.tags[0].id, /^[A-Za-z0-9_-]+$/);
  assert.equal(d.settings.target, 8);
  assert.equal(d.settings.land, '');
  assert.deepEqual(d.settings.days, [1]);
  assert.equal(d.settings.reminders.time, '18:00');
});

test('gültige Daten bleiben unverändert', () => {
  const src = { entries: [{ id: 'abc', start: 1, end: 2, breaks: [{ start: 1, end: null }], tags: ['t1'], note: 'Baustelle <A>' }],
    specials: [{ id: 's1', date: '2026-03-02', type: 'krank', half: true, note: '' }],
    tags: [{ id: 't1', name: 'Projekt', color: '#2563eb' }],
    vacationYears: { 2026: { days: 28, carry: 2 } },
    schedules: [{ id: 'z2', from: '2026-05-01', sollMode: 'week', target: 8, weekHours: 30, days: [1, 2, 3, 4] }, { id: 'z1', from: '2026-03-01', sollMode: 'day', target: 6, weekHours: 40, days: [1] }],
    settings: { target: 7.5, land: 'BY', days: [1, 2], reminders: { time: '07:30' } } };
  const d = normalizeDb(src, DEF);
  assert.deepEqual(d.entries, src.entries);
  assert.deepEqual(d.specials, src.specials);
  assert.deepEqual(d.tags, src.tags);
  assert.deepEqual(d.vacationYears, { 2026: { days: 28, carry: 2 } });
  assert.deepEqual(d.schedules.map(s => s.id), ['z1', 'z2']);
  assert.equal(d.settings.target, 7.5); assert.equal(d.settings.land, 'BY'); assert.equal(d.settings.reminders.time, '07:30');
  assert.equal(d.settings.weekHours, 40);
});

test('kein Objekt ergibt leere Grunddaten', () => {
  for (const x of [null, 'abc', [], 42]) assert.equal(normalizeDb(x, DEF).entries.length, 0);
});

test('Dienstplan: nur gültige Datums- und Uhrzeitwerte bleiben', () => {
  const d = normalizeDb({ plans: { '2026-11-02': { from: '10:00', to: '17:00' }, '2026-11-03': { from: "10:00'><x>", to: '17:00' }, 'x': { from: '10:00', to: '11:00' }, '2026-11-04': { from: '25:00', to: '17:00' } } }, DEF);
  assert.deepEqual(d.plans, { '2026-11-02': { from: '10:00', to: '17:00' } });
});
