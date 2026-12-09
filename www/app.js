'use strict';
// ================= Speicher =================
const KEY = 'stempeluhr.v1';
const DEFAULT_REMINDERS = { daily: false, time: '18:00', onlyWorkdays: true, skipIfEntered: true, clockOut: false, clockOutHours: 9, pause: false, pauseMin: 30 };
const DEFAULT_BACKUP = { mode: 'daily', keep: 14 };
const DEFAULT_NET = { klasse: 1, kinder: 0, kirche: false, kinderlos: true, pvKinder: 0, zusatz: 2.9, rvBefreit: true, mode: 'wage', fixed: 0 };
const DEFAULT_PAY = { wage: 0, paidAbsence: true, sunPct: 0, holPct: 0, limit: 0 };
const DEFAULT_SETTINGS = { target: 8, days: [1,2,3,4,5], autoBreak: false, startBalance: 0, autoUpdate: true, land: '', vacation: 30, savePhotos: true, checkLaw: true,
  sollMode: 'day', weekHours: 40, balanceMode: 'total', skipBuild: 0, planClamp: false, decimalHours: false, reminders: DEFAULT_REMINDERS, pay: DEFAULT_PAY, backup: DEFAULT_BACKUP, net: DEFAULT_NET };
let db = load();
function load() {
  const raw = localStorage.getItem(KEY);
  let d = null;
  try { d = JSON.parse(raw); } catch (e) {}
  // Kaputte Daten nicht still überschreiben: Rohtext sichern, damit nichts endgültig verloren geht
  if (raw && !(d && Array.isArray(d.entries))) localStorage.setItem(KEY + '.corrupt', raw);
  const out = normalizeDb(d, DEFAULT_SETTINGS);
  const cutoff = Date.now() - 30 * 864e5; // Papierkorb nach 30 Tagen leeren
  out.trash = out.trash.filter(t => t.at > cutoff);
  return out;
}
let _idx = null;
function save(rerender = true) {
  _idx = null;
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { toast('Speichern fehlgeschlagen: ' + (e.message || e)); }
  if (rerender) render(); scheduleReminders();
}
// Backup-Daten prüfen und übernehmen; erst nach erfolgreicher Prüfung wird gespeichert
// Vor dem Ersetzen die aktuellen Daten sichern. Nichts zu sichern (z.B. frisch installiert) oder im Browser → gleich weiter.
// Schlägt die Sicherung fehl, entscheidet der Nutzer – mit klarer Frage, damit „Abbrechen“ nicht unbemerkt alles stoppt.
async function safetyBackup() {
  if (!FS() || (!db.entries.length && !db.specials.length)) return true;
  if (await autoBackup(true)) return true;
  return confirm('Die aktuellen Daten konnten vorher nicht gesichert werden.\n\nOK = Backup trotzdem laden (aktuelle Daten werden ersetzt)\nAbbrechen = nichts laden');
}
function applyBackup(d) { db = normalizeDb(d, DEFAULT_SETTINGS); save(); toast('Backup geladen'); }

// ================= Hilfen =================
const H = 3600000, M = 60000, DAY = 864e5;
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const dateKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const todayKey = () => dateKey(Date.now());
const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); };
const hm = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// clock = immer Uhrzeit-Format (Live-Uhr); sonst wahlweise Dezimalstunden wie auf der Lohnabrechnung (7:28 → 7,47)
function dur(ms, signed = false, clock = false) {
  const neg = ms < 0; ms = Math.abs(ms);
  const tot = Math.floor(ms / M + 1e-9);
  const s = !clock && db.settings.decimalHours ? (tot / 60).toFixed(2).replace('.', ',') : `${Math.floor(tot / 60)}:${pad(tot % 60)}`;
  return signed ? (tot === 0 ? '±' : neg ? '−' : '+') + s : (neg ? '−' : '') + s;
}
const durHM = ms => dur(ms); // ein Zeitformat überall (7:30 bzw. 7,50)
const fromKeyTime = (key, t) => { const d = parseKey(key); const [h, mi] = t.split(':').map(Number); d.setHours(h, mi, 0, 0); return d.getTime(); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const WD = ['So','Mo','Di','Mi','Do','Fr','Sa'];
const WDL = ['Sonntag','Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag'];
const MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cls = ms => ms < 0 ? 'neg' : 'pos';
// Deutsche Zahleneingabe: "14,50", "1.234,50", "2.800" (Tausenderpunkt), "2.5" → Zahl
function parseNum(v) {
  let s = String(v ?? '').replace(/\s|€/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); }
const longDate = k => parseKey(k).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const shortDate = k => { const d = parseKey(k); return `${WD[d.getDay()]}, ${d.getDate()}.${d.getMonth()+1}.`; };
const mondayOf = k => { const d = parseKey(k); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dateKey(d); };
function* days(fromK, toK) { for (let k = fromK; k <= toK; k = addDays(k, 1)) yield k; }
// Strich-Icons für Text und Listen (statt Emojis) – eine Größe, eine Linienstärke, Farbe vom Text
const IP = {
  sun: '<circle cx="12" cy="12" r="3.5"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  thermo: '<path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 11v5"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  cap: '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  leaf: '<path d="M5 19c0-9 5-14 14-14 0 9-5 14-14 14z"/><path d="M5 19 13 11"/>',
  hourglass: '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>',
  plan: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9zM9 11h6M9 15h4"/>',
  euro: '<path d="M17 6.5A6.5 6.5 0 1 0 17 17.5M5 10.5h8M5 13.5h8"/>',
  cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  alert: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  coffee: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/>',
  ban: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
  bed: '<path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.5"/>',
  trend: '<path d="m3 17 6-6 4 4 8-8M15 7h6v6"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.5h.01"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  table: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 4v16"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>',
  save: '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
};
const ic = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${IP[n]}</svg>`;
const ICON = {
  in: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6"/></svg>',
  cam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

// ================= Besondere Tage =================
const SPECIAL = {
  urlaub:   { name: 'Urlaub', icon: ic('sun'), credit: true },
  krank:    { name: 'Krank', icon: ic('thermo'), credit: true },
  feiertag: { name: 'Feiertag', icon: ic('flag'), credit: true },
  schule:   { name: 'Schule / Weiterbildung', icon: ic('cap'), credit: true },
  frei:     { name: 'Sonderurlaub / Frei', icon: ic('leaf'), credit: true },
  abbau:    { name: 'Überstundenabbau', icon: ic('hourglass'), credit: false },
};

// ================= Berechnung =================
function idx() {
  if (_idx) return _idx;
  const e = new Map(), s = new Map();
  for (const x of db.entries) { const k = dateKey(x.start); if (!e.has(k)) e.set(k, []); e.get(k).push(x); }
  for (const a of e.values()) a.sort((p, q) => p.start - q.start);
  for (const x of db.specials) s.set(x.date, x);
  const keys = [...e.keys(), ...s.keys()].sort();
  return (_idx = { e, s, first: keys[0] || null });
}
const entriesOf = k => idx().e.get(k) || [];
const specialOf = k => idx().s.get(k) || null;
const holidayOf = k => holidayName(k, db.settings.land);
// Pausen eines Eintrags auf die Arbeitszeit begrenzen und Überschneidungen zusammenführen (sonst doppelt abgezogen)
// Dienstplan des Tages k als [Beginn, Ende] in ms (Ende vor Beginn = über Mitternacht), sonst null
function planWin(k) {
  const p = db.plans[k]; if (!p) return null;
  const a = fromKeyTime(k, p.from), b = fromKeyTime(k, p.to);
  return [a, b > a ? b : fromKeyTime(addDays(k, 1), p.to)];
}
const fmtPlan = p => `${p.from}–${p.to}`;
// Gewertete Zeit eines Eintrags. Mit „Wie mein Arbeitgeber rechnet“: auf volle Minuten,
// vor Schichtbeginn gestempelt zählt ab Beginn, nach Schichtende nur bis Ende (zu spät kommen zählt wie gestempelt)
function effBounds(e, now = Date.now()) {
  let s = e.start, en = e.end ?? now;
  if (!db.settings.planClamp) return [s, en];
  s = Math.floor(s / M) * M; if (e.end != null) en = Math.floor(en / M) * M;
  const p = planWin(dateKey(e.start));
  if (p) { if (s < p[0] && en > p[0]) s = p[0]; if (e.end != null && en > p[1] && s < p[1]) en = p[1]; }
  return [s, Math.max(s, en)];
}
function breakSpans(e, now = Date.now()) {
  const [st, end] = effBounds(e, now), out = [], fm = t => db.settings.planClamp ? Math.floor(t / M) * M : t;
  const list = e.breaks.map(b => [Math.max(fm(b.start), st), Math.min(b.end == null ? now : fm(b.end), end)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  for (const s of list) { const l = out[out.length - 1]; if (l && s[0] <= l[1]) l[1] = Math.max(l[1], s[1]); else out.push(s); }
  return out;
}
// Ein Eintrag für sich (ohne automatische Mindestpause – die gilt pro Tag, siehe dayCalc)
function calc(e, now = Date.now()) {
  const [st, en] = effBounds(e, now), gross = Math.max(0, en - st);
  const brk = Math.min(gross, breakSpans(e, now).reduce((s, [a, b]) => s + b - a, 0));
  return { gross, brk, net: gross - brk };
}
// Gesetzliche Mindestpause bei Arbeitszeit n: 30 Min. über 6 Std., 45 Min. über 9 Std.
const legalBreak = n => n > 9*H ? 45*M : n > 6*H ? 30*M : 0;
// Ganzer Tag: Lücken zwischen Einträgen (ausgestempelte Pausen ab 15 Min.) zählen für das Arbeitszeitgesetz als Pause
function dayCalc(k, now = Date.now()) {
  const l = entriesOf(k);
  let gross = 0, brk = 0, gaps = 0;
  l.forEach((e, i) => {
    const c = calc(e, now); gross += c.gross; brk += c.brk;
    const prev = l[i - 1], gap = prev && prev.end != null ? e.start - prev.end : 0;
    if (gap >= 15 * M) gaps += gap;
  });
  let net = gross - brk, auto = 0;
  if (db.settings.autoBreak) {
    const req = legalBreak(net), thr = net > 9*H ? 9*H : 6*H;
    if (req && brk + gaps < req) { const n2 = Math.max(net - (req - brk - gaps), thr); auto = net - n2; net = n2; }
  }
  return { gross, brk: brk + auto, net, pauses: brk + gaps };
}
const netOf = (k, now) => dayCalc(k, now).net;
const brkOf = (k, now) => dayCalc(k, now).brk;
// Arbeitszeit eines Eintrags, die in den Kalendertag k fällt (für Zuschläge bei Nachtschichten über Mitternacht)
function workIn(e, k, now = Date.now()) {
  const d0 = parseKey(k).getTime(), d1 = parseKey(addDays(k, 1)).getTime(), clip = (a, b) => Math.max(0, Math.min(b, d1) - Math.max(a, d0));
  return Math.max(0, clip(...effBounds(e, now)) - breakSpans(e, now).reduce((s, [a, b]) => s + clip(a, b), 0));
}
// Soll pro Arbeitstag: direkt eingestellt oder Wochenstunden gleichmäßig auf die Arbeitstage verteilt
// Arbeitszeit-Modell, das am Tag k gilt: die letzte Änderung mit from <= k, sonst das Grundmodell aus den Einstellungen
function schedOf(k = todayKey()) { let c = db.settings; for (const x of db.schedules) { if (x.from <= k) c = x; else break; } return c; }
const isWorkday = k => schedOf(k).days.includes(parseKey(k).getDay());
const dailyTarget = (k = todayKey()) => { const c = schedOf(k);
  return c.sollMode === 'week' ? (c.days.length ? c.weekHours / c.days.length : 0) * H : c.target * H; };
const schedText = c => `${c.sollMode === 'week' ? String(c.weekHours).replace('.', ',') + ' Std./Woche' : String(c.target).replace('.', ',') + ' Std./Tag'} · ${[1,2,3,4,5,6,0].filter(d => c.days.includes(d)).map(d => WD[d]).join(', ') || 'keine Arbeitstage'}`;
function sollOf(k) {
  const d = parseKey(k);
  let s = isWorkday(k) ? dailyTarget(k) : 0;
  if (s && holidayOf(k)) s = 0;
  const sp = specialOf(k);
  if (sp && s && SPECIAL[sp.type]?.credit) s = sp.half ? s / 2 : 0;
  return s;
}
// Saldo zählt erst ab dem ersten Eintrag / besonderen Tag
function rangeStats(fromK, toK, now = Date.now()) {
  const first = idx().first, today = todayKey();
  let ist = 0, soll = 0, sollToDate = 0, istToDate = 0, brk = 0, workdays = 0;
  for (const k of days(fromK, toK)) {
    const n = netOf(k, now), s = sollOf(k);
    ist += n; soll += s; brk += brkOf(k, now);
    if (n > 0) workdays++;
    if (first && k >= first && k <= today) { sollToDate += sollSoFar(k, s, n, today); istToDate += n; }
  }
  return { ist, soll, saldo: istToDate - sollToDate, brk, workdays };
}
// Der laufende Tag zählt erst mit, soweit schon gearbeitet wurde: Überstunden sofort, Minus erst ab morgen
const sollSoFar = (k, s, n, today = todayKey()) => k === today ? Math.min(s, n) : s;
function balanceUntil(k, now = Date.now()) {
  let bal = (db.settings.startBalance || 0) * H;
  const first = idx().first, today = todayKey(); if (!first || k < first) return bal;
  const end = k < today ? k : today;
  for (const d of days(first, end)) { const n = netOf(d, now); bal += n - sollSoFar(d, sollOf(d), n, today); }
  return bal;
}
// Woche (Mo–So) des Tages k: Ist, Soll der ganzen Woche, Rest
function weekStats(k, now = Date.now()) {
  const from = mondayOf(k), to = addDays(from, 6);
  let ist = 0, soll = 0;
  for (const d of days(from, to)) { ist += netOf(d, now); soll += sollOf(d); }
  return { from, to, ist, soll, diff: ist - soll };
}
// Stundenkonto: fortlaufend oder jede Woche neu (dann = Ist − Soll der laufenden Woche)
const kontoOf = (k, now = Date.now()) => db.settings.balanceMode === 'week' ? weekStats(k, now).diff : balanceUntil(k, now);
// ================= Verdienst (brutto, geschätzt) =================
const eur = n => n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
// Bezahlte Abwesenheit: Soll, das an Feiertagen / Urlaub / Krank usw. wegfällt, wird wie gearbeitet bezahlt
function paidCreditOf(k) {
  const base = isWorkday(k) ? dailyTarget(k) : 0;
  if (!base) return 0;
  if (holidayOf(k)) return base;
  const sp = specialOf(k);
  return sp && SPECIAL[sp.type]?.credit ? (sp.half ? base / 2 : base) : 0;
}
function earnOf(k, now = Date.now()) {
  const p = db.settings.pay, w = p.wage || 0, out = { work: 0, absence: 0, extra: 0, total: 0 };
  if (!w || k > todayKey()) return out;
  out.work = netOf(k, now) / H * w;
  if (p.paidAbsence && idx().first && k >= idx().first) out.absence = paidCreditOf(k) / H * w; // erst ab dem ersten Eintrag, wie beim Saldo
  // Zuschlag nach Kalendertag der Arbeitsminuten: Nachtschicht Sa→So bekommt den Sonntagsanteil, So→Mo nur den Sonntagsanteil
  const pct = d => Math.max(holidayOf(d) ? p.holPct || 0 : 0, parseKey(d).getDay() === 0 ? p.sunPct || 0 : 0);
  for (const e of entriesOf(k)) for (let d = k; d <= dateKey(e.end ?? now); d = addDays(d, 1)) out.extra += workIn(e, d, now) / H * w * pct(d) / 100;
  out.total = out.work + out.absence + out.extra;
  return out;
}
function rangeEarn(fromK, toK, now = Date.now()) {
  const r = { work: 0, absence: 0, extra: 0, total: 0 };
  for (const k of days(fromK, toK)) { const e = earnOf(k, now); for (const x in r) r[x] += e[x]; }
  return r;
}
// Karte für Woche / Monat / Jahr / Auszug; limit = Verdienstgrenze für den Zeitraum (z.B. Minijob)
function earnCard(fromK, toK, limit = 0, now = Date.now()) {
  if (!db.settings.pay.wage) return '';
  const r = rangeEarn(fromK, toK, now), part = toK > todayKey() && fromK <= todayKey();
  return `<div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><h3 style="margin:0">Verdienst</h3><b style="font-size:20px">${eur(r.total)}</b></div>
    <p class="muted" style="margin:2px 0 8px">brutto, geschätzt${part ? ' · bis heute' : ''} · ${eur(db.settings.pay.wage)}/Std.</p>
    <div class="row"><span>Arbeitszeit</span><b>${eur(r.work)}</b></div>
    ${r.absence ? `<div class="row"><span>Urlaub, Krank, Feiertage</span><b>${eur(r.absence)}</b></div>` : ''}
    ${r.extra ? `<div class="row"><span>Zuschläge Sonntag / Feiertag</span><b>${eur(r.extra)}</b></div>` : ''}
    ${limit ? `<div class="row" style="display:block"><div style="display:flex;justify-content:space-between"><span>Grenze ${eur(limit)}</span><b class="${r.total > limit ? 'neg' : 'pos'}">${r.total > limit ? 'über um ' + eur(r.total - limit) : 'noch ' + eur(limit - r.total)}</b></div>
      <div class="bar"><i class="${r.total > limit ? 'over' : ''}" style="width:${Math.min(100, r.total / limit * 100)}%"></i></div></div>` : ''}</div>`;
}
const active = () => db.entries.find(e => e.end == null);
const openBreak = e => e?.breaks.find(b => b.end == null);

// ================= Stempeln =================
function clockIn() { const a = active(); if (a) { toast(`Es läuft noch ein Eintrag vom ${shortDate(dateKey(a.start))} – erst ausstempeln oder bearbeiten`); return; } db.entries.push({ id: uid(), start: Date.now(), end: null, breaks: [], tags: [], note: '' }); ui.date = todayKey(); save(); toast('Eingestempelt'); }
function clockOut() { const e = active(); if (!e) return; const now = Date.now(); const b = openBreak(e); if (b) b.end = now; e.end = now; save(); toast('Ausgestempelt – ' + dur(calc(e).net) + ' gearbeitet'); }
function breakStart() { const e = active(); if (!e) return; e.breaks.push({ start: Date.now(), end: null }); save(); toast('Pause gestartet'); }
function breakEnd() { const b = openBreak(active()); if (!b) return; b.end = Date.now(); save(); toast('Pause beendet'); }

// ================= Papierkorb =================
function trashEntry(e) { db.entries = db.entries.filter(x => x.id !== e.id); db.trash.push({ id: uid(), kind: 'entry', item: e, at: Date.now() }); }
function trashSpecial(s) { db.specials = db.specials.filter(x => x !== s && x.id !== s.id); db.trash.push({ id: uid(), kind: 'special', item: s, at: Date.now() }); }

// ================= Navigation =================
const VIEWS = {
  menu: 'Menü', tag: 'Tag', woche: 'Woche', monat: 'Monat', jahr: 'Jahr', besondere: 'Besondere Tage', suchen: 'Suchen',
  tags: 'Tags', diagramm: 'Diagramm', inkonsistent: 'Inkonsistentes', fotos: 'Fotos', auszug: 'Auszug', papierkorb: 'Papierkorb', settings: 'Einstellungen',
  urlaub: 'Urlaub', feiertage: 'Feiertage', netto: 'Brutto / Netto',
};
const ROOT = ['menu', 'tag', 'settings'];
const ui = { netMonth: todayKey().slice(0, 7), view: 'tag', date: todayKey(), week: mondayOf(todayKey()), month: todayKey().slice(0, 7), year: +todayKey().slice(0, 4),
  chart: 'woche', chartRef: todayKey(), q: '', qTag: '', specYear: +todayKey().slice(0, 4),
  rep: { preset: 'monat', from: todayKey().slice(0, 8) + '01', to: todayKey() } };
function go(view, opts = {}) {
  Object.assign(ui, opts);
  if (location.hash.slice(1) !== view) location.hash = view; else show();
}
function show() {
  let v = location.hash.slice(1) || 'tag';
  if (!VIEWS[v]) v = 'tag';
  ui.view = v;
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('active', s.id === 'v-' + v));
  document.querySelectorAll('nav.bottom button').forEach(b => b.classList.toggle('active',
    b.dataset.go === v || (b.dataset.go === 'menu' && !ROOT.includes(v))));
  render(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', show);
document.querySelectorAll('nav.bottom button').forEach(b => b.onclick = () => {
  if (b.dataset.go === 'tag' && ui.view === 'tag') { ui.date = todayKey(); render(); return; }
  go(b.dataset.go);
});
$('topBack').onclick = () => history.length > 1 ? history.back() : go('menu');

function topbar(actions = '') {
  $('topTitle').textContent = VIEWS[ui.view];
  $('topBack').style.visibility = ROOT.includes(ui.view) ? 'hidden' : 'visible';
  $('topActions').innerHTML = actions || '<span style="width:48px"></span>';
}
const act = (fn, icon, label) => `<button class="ib" onclick="${fn}" aria-label="${label}">${icon}</button>`;

function render() {
  const f = RENDER[ui.view];
  if (f) f();
}

// ================= Ansicht: Menü =================
const TI = {
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><text x="12" y="18" font-size="7" text-anchor="middle" fill="currentColor" stroke="none" font-weight="700">1</text></svg>',
  woche: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><text x="12" y="18" font-size="7" text-anchor="middle" fill="currentColor" stroke="none" font-weight="700">7</text></svg>',
  monat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><text x="12" y="18" font-size="7" text-anchor="middle" fill="currentColor" stroke="none" font-weight="700">31</text></svg>',
  jahr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><text x="12" y="18" font-size="7" text-anchor="middle" fill="currentColor" stroke="none" font-weight="700">12</text></svg>',
  besondere: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>',
  suchen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>',
  tags: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5" fill="currentColor"/></svg>',
  diagramm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 20v-6M10 20V9M15 20v-8M20 20V5"/></svg>',
  inkonsistent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/></svg>',
  fotos: ICON.cam,
  auszug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
  papierkorb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M8 9h8M8 12h8M8 15h5"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  urlaub: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V11M5 9a7 7 0 0114 0z"/><path d="M4 21h16"/></svg>',
  feiertage: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  glocke: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/></svg>',
  lohn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/></svg>',
  netto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M8 14h2M12 14h2M8 17h2M12 17h4M16 11v3"/></svg>',
  hilfe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .7-1.5 1.2-1.5 2.5M12 17v.01"/></svg>',
};
const tile = (v, label, onclick, badge) => `<button class="tile" onclick="${onclick || `go('${v}')`}"><span class="ti">${TI[v]}</span>${label}${badge ? `<span class="badge">${badge}</span>` : ''}</button>`;
const RENDER = {};
RENDER.menu = () => {
  topbar();
  const n = issues().length;
  $('v-menu').innerHTML = `
    <div class="sec">Ansichten</div>
    <div class="tiles">${tile('tag', 'Tag', "go('tag',{date:todayKey()})")}${tile('woche', 'Woche')}${tile('monat', 'Monat')}${tile('jahr', 'Jahr')}</div>
    <div class="sec">Werkzeuge</div>
    <div class="tiles">${tile('urlaub', 'Urlaub')}${tile('feiertage', 'Feiertage')}${tile('besondere', 'Besondere')}${tile('suchen', 'Suchen')}
      ${tile('tags', 'Tags')}${tile('diagramm', 'Diagramm')}${tile('inkonsistent', 'Prüfen', null, n ? (n > 99 ? '99+' : n) : '')}${tile('fotos', 'Fotos')}
      ${tile('lohn', 'Verdienst', db.settings.pay.wage ? "go('monat')" : "go('settings');setTimeout(()=>$('payCard')?.scrollIntoView({behavior:'smooth'}),80)")}${tile('netto', 'Netto')}${tile('auszug', 'Auszug')}${tile('papierkorb', 'Papierkorb', null, db.trash.length || '')}</div>
    <div class="sec">Zeiten erfassen und mehr</div>
    <div class="tiles">${tile('scan', 'Zettel scannen', 'scanPick(true)')}${tile('fotos', 'Aus Galerie', 'scanPick(false)')}${tile('auszug', 'Abrechnung', "$('azbFile').click()")}
      ${tile('glocke', 'Erinnerung', "go('settings');setTimeout(()=>$('remCard')?.scrollIntoView({behavior:'smooth'}),80)")}${tile('settings', 'Einstellungen')}
      ${tile('hilfe', 'Hilfe', "openLink('https://github.com/Barry2040/stempeluhr#readme')")}</div>`;
};
function openLink(url) { location.href = url; }

// ================= Ansicht: Tag =================
function timelineHTML(e, now) {
  const c = calc(e, now), parts = [];
  const pts = [{ t: e.start, k: 'in' }];
  for (const b of e.breaks) { pts.push({ t: b.start, k: 'out', pause: true }); if (b.end) pts.push({ t: b.end, k: 'in' }); }
  if (e.end) pts.push({ t: e.end, k: 'out' });
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], nx = pts[i + 1], run = !nx && !e.end, last = !nx && e.end;
    const label = run ? (p.k === 'in' ? 'Arbeit läuft' : 'Pause läuft') : p.k === 'in' ? (i ? 'Zurück' : 'Kommt') : p.pause ? 'Pause' : 'Geht';
    const d = nx ? nx.t - p.t : run ? now - p.t : null;
    parts.push(`<div class="pr ${last ? 'end' : p.k === 'in' ? 'w' : 'p'}${run ? ' run' : ''}"><span class="t">${hm(p.t)}</span><i class="rail"></i><span class="lbl">${label}</span><span class="d t">${d == null ? '' : dur(d)}</span></div>`);
  }
  const tags = e.tags.map(tagChip).join('');
  const [es, ee] = effBounds(e, now), clamped = e.end != null && (hm(es) !== hm(e.start) || hm(ee) !== hm(e.end));
  const meta = (tags || e.note) ? `<div class="tl-meta">${tags}${e.note ? `<div class="muted">${esc(e.note)}</div>` : ''}</div>` : '';
  return `<div class="tl click" onclick="openEdit('${e.id}')">${parts.join('')}${meta}<div class="tl-meta muted">${clamped ? `Gewertet ${hm(es)}–${hm(ee)} (Dienstplan) · ` : ''}Netto ${dur(c.net)} · Pause ${dur(c.brk)} · antippen zum Bearbeiten</div></div>`;
}
function tagChip(id) { const t = db.tags.find(x => x.id === id); return t ? `<span class="chip" style="background:${t.color}33;color:${t.color}">${esc(t.name)}</span>` : ''; }
RENDER.tag = () => {
  topbar(act("openShareDay()", ICON.share, 'Tag teilen') + act("openEdit(null, ui.date)", ICON.plus, 'Eintrag hinzufügen'));
  const now = Date.now(), k = ui.date, isToday = k === todayKey();
  const net = netOf(k, now), soll = sollOf(k), list = entriesOf(k), sp = specialOf(k), hol = holidayOf(k);
  const weekMode = db.settings.balanceMode === 'week';
  const bal = kontoOf(k, now), ws = weekStats(k, now);
  const e = active(), b = openBreak(e);
  let clock = '';
  if (isToday) {
    const mode = e ? (b ? 'pause' : 'work') : 'off';
    const since = e && dateKey(e.start) !== k ? ` (${shortDate(dateKey(e.start))})` : '';
    clock = `<div class="card clock">
      <div class="state"><span class="dot ${mode === 'off' ? '' : mode}"></span>${mode === 'off' ? 'Nicht eingestempelt' : mode === 'work' ? 'Bei der Arbeit seit <span class="t">' + hm(e.start) + '</span>' + since : 'Pause seit <span class="t">' + hm(b.start) + '</span>'}</div>
      <div class="big">${mode === 'pause' ? dur(now - b.start, false, true) : dur(e && since ? calc(e, now).net : net, false, true)}</div>
      <div class="btns clockbtns">${mode === 'off' ? `<button class="primary full big-btn" onclick="clockIn()">${ICON.in} Einstempeln</button>`
        : mode === 'work' ? `<button onclick="breakStart()">${ic('coffee')} Pause</button><button class="primary" onclick="clockOut()">${ICON.out} Ausstempeln</button>`
        : `<button class="primary" onclick="breakEnd()">${ic('coffee')} Pause beenden</button><button onclick="clockOut()">${ICON.out} Ausstempeln</button>`}</div>
    </div>`;
  }
  const specCard = (sp || hol) ? `<div class="card daynote ${sp ? 'click' : ''}" ${sp ? `onclick="openSpecial('${sp.id}')"` : ''}>
      <span class="ico">${sp ? SPECIAL[sp.type].icon : ic('flag')}</span>
      <div><b>${sp ? SPECIAL[sp.type].name + (sp.half ? ' (halber Tag)' : '') : hol}</b>
      <div class="muted">${sp ? (sp.note ? esc(sp.note) + ' · ' : '') + (SPECIAL[sp.type].credit ? 'zählt als Soll erfüllt' : 'Soll bleibt, wird vom Konto abgezogen') : 'Gesetzlicher Feiertag – kein Soll'}</div></div></div>` : '';
  const empty = !list.length ? `<div class="empty">${isToday ? 'Heute noch nichts gestempelt' : 'Keine Einträge an diesem Tag'}</div>` : '';
  $('v-tag').innerHTML = `
    <div class="datebar"><button onclick="ui.date=addDays(ui.date,-1);render()" aria-label="Vorheriger Tag">‹</button>
      <h2 onclick="pickDate()">${longDate(k)}</h2>
      <button onclick="ui.date=addDays(ui.date,1);render()" aria-label="Nächster Tag">›</button></div>
    <div class="card stats">
      <div><span>Gearbeitet</span><b>${dur(net)}</b></div>
      ${isToday && net < soll ? `<div><span>Tagessoll</span><b class="mut">noch ${dur(soll - net)}</b></div>`
        : `<div><span>Tagessaldo</span><b class="${cls(net - soll)}">${dur(net - soll, true)}</b></div>`}
      <div><span>${weekMode ? 'Wochenkonto' : 'Stundenkonto'}</span><b class="${cls(bal)}">${dur(bal, true)}</b></div>
    </div>
    ${clock}${specCard}
    ${db.settings.planClamp ? `<div class="card click" onclick="openPlan(mondayOf(ui.date))" style="padding:12px 16px;display:flex;justify-content:space-between"><span class="il">${ic('plan')}Schicht laut Dienstplan</span><b class="t">${db.plans[k] ? fmtPlan(db.plans[k]) : '<span class="muted">keine – eintragen ›</span>'}</b></div>` : ''}
    ${ws.soll ? `<div class="card click" onclick="go('woche',{week:'${ws.from}'})" style="padding:12px 16px">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><span>KW ${isoWeek(parseKey(ws.from))} <span class="t">${dur(ws.ist)}</span> von <span class="t">${dur(ws.soll)}</span></span>
        <span class="${ws.diff >= 0 ? 'pos' : 'muted'}">${ws.diff >= 0 ? 'Wochensoll erreicht' + (ws.diff >= M ? ' · ' + dur(ws.diff, true) : '') : 'noch <span class="t">' + dur(-ws.diff) + '</span>'}</span></div>
      <div class="bar"><i class="${ws.diff >= 0 ? 'over' : ''}" style="width:${Math.min(100, ws.ist / ws.soll * 100)}%"></i></div></div>` : ''}
    <div class="card punch">${list.map((x, i) => (i ? `<div class="pr gap"><span></span><i class="rail"></i><span class="lbl">Unterbrechung</span><span class="d t">${dur(x.start - (list[i-1].end ?? now))}</span></div>` : '') + timelineHTML(x, now)).join('') || empty}</div>
    <div class="card" id="dayPhotos" ${dayPh.k === k && dayPh.html ? '' : 'hidden'}><h3>Fotos</h3><div class="thumbs" id="dayThumbs">${dayPh.k === k ? dayPh.html : ''}</div></div>
    <div class="btns" style="grid-template-columns:1fr 1.4fr 1fr">
      <button class="small" onclick="openEdit(null, ui.date)">+ Eintrag</button>
      <button class="small" onclick="openSpecial(null, ui.date)">+ Besonderer Tag</button>
      <button class="small" onclick="scanPick(true)">${ic('cam')} Zettel</button>
    </div>
    <p class="muted" style="text-align:center">Soll an diesem Tag: ${dur(soll)} · Wischen zum Blättern</p>`;
  loadDayPhotos(k);
};
function pickDate() {
  const i = document.createElement('input'); i.type = 'date'; i.value = ui.date;
  i.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
  document.body.appendChild(i);
  i.onchange = () => { if (i.value) { ui.date = i.value; render(); } i.remove(); };
  i.onblur = () => setTimeout(() => i.remove(), 300);
  i.showPicker ? i.showPicker() : i.click();
}
// Wischen auf der Tagesansicht
(() => {
  let x0 = null, y0 = null;
  const el = $('v-tag');
  el.addEventListener('touchstart', ev => { x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', ev => {
    if (x0 == null) return;
    const dx = ev.changedTouches[0].clientX - x0, dy = ev.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) { ui.date = addDays(ui.date, dx < 0 ? 1 : -1); render(); }
  });
})();
function openShareDay() {
  const k = ui.date, list = entriesOf(k), sp = specialOf(k);
  const lines = [`${longDate(k)}`];
  if (sp) lines.push(`${SPECIAL[sp.type].name}${sp.half ? ' (halber Tag)' : ''}`);
  for (const e of list) { const c = calc(e); lines.push(`${hm(e.start)}–${e.end ? hm(e.end) : 'läuft'}  Pause ${dur(c.brk)}  Arbeit ${dur(c.net)}${e.note ? '  ' + e.note : ''}`); }
  lines.push(`Gesamt: ${dur(netOf(k))} (Soll ${dur(sollOf(k))})`);
  shareText(lines.join('\n'));
}

// ================= Ansicht: Woche =================
function dayRowHTML(k, now) {
  const n = netOf(k, now), s = sollOf(k), sp = specialOf(k), hol = holidayOf(k), l = entriesOf(k);
  const pct = s ? Math.min(100, n / s * 100) : (n ? 100 : 0);
  const info = [db.plans[k] ? `${ic('plan')} ${fmtPlan(db.plans[k])}` : '', sp ? `${SPECIAL[sp.type].icon} ${SPECIAL[sp.type].name}` : '', hol ? `${ic('flag')} ${hol}` : '',
    l.length ? l.map(e => `${hm(e.start)}–${e.end ? hm(e.end) : '…'}`).join(', ') : ''].filter(Boolean).join(' · ');
  return `<div class="row click" onclick="go('tag',{date:'${k}'})" style="display:block">
    <div style="display:flex;justify-content:space-between"><b>${shortDate(k)}</b>
      <span class="t">${dur(n)} <span class="muted">/ ${dur(s)}</span></span></div>
    ${info ? `<div class="muted">${info}</div>` : ''}
    ${s || n ? `<div class="bar"><i class="${n >= s && s ? 'over' : ''}" style="width:${pct}%"></i></div>` : ''}</div>`;
}
RENDER.woche = () => {
  topbar(act("go('auszug',{rep:{preset:'custom',from:ui.week,to:addDays(ui.week,6)}})", ICON.share, 'Auszug'));
  const now = Date.now(), from = ui.week, to = addDays(from, 6);
  const st = rangeStats(from, to, now);
  const kw = isoWeek(parseKey(from));
  $('v-woche').innerHTML = `
    <div class="datebar"><button onclick="ui.week=addDays(ui.week,-7);render()">‹</button>
      <h2 onclick="ui.week=mondayOf(todayKey());render()">KW ${kw} · ${parseKey(from).getDate()}.${parseKey(from).getMonth()+1}. – ${parseKey(to).getDate()}.${parseKey(to).getMonth()+1}.</h2>
      <button onclick="ui.week=addDays(ui.week,7);render()">›</button></div>
    ${statsCard(st)}
    ${(() => { const ws = weekStats(from, now); return ws.soll ? `<div class="card" style="padding:12px 16px">
      <div style="display:flex;justify-content:space-between"><b>Wochensoll ${dur(ws.soll)}</b><span class="${ws.diff >= 0 ? 'pos' : 'muted'}">${ws.diff >= 0 ? '✓ erreicht' + (ws.diff >= M ? ' · ' + dur(ws.diff, true) : '') : 'noch <span class="t">' + dur(-ws.diff) + '</span>'}</span></div>
      <div class="bar"><i class="${ws.diff >= 0 ? 'over' : ''}" style="width:${Math.min(100, ws.ist / ws.soll * 100)}%"></i></div></div>` : ''; })()}
    ${earnCard(from, to, 0, now)}
    <div class="card">${[...days(from, to)].map(k => dayRowHTML(k, now)).join('')}</div>
    <div class="btns"><button class="full" onclick="openPlan(ui.week)">${ic('plan')} Dienstplan dieser Woche${db.settings.planClamp ? '' : ' (nur Anzeige – Rechnen damit unter Einstellungen)'}</button></div>`;
};
function isoWeek(d) { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / DAY + 1) / 7); }
const statsCard = st => `<div class="card stats">
  <div><span>Ist</span><b>${dur(st.ist)}</b></div><div><span>Soll</span><b>${dur(st.soll)}</b></div>
  <div><span>Saldo</span><b class="${cls(st.saldo)}">${dur(st.saldo, true)}</b></div></div>`;

// ================= Ansicht: Monat =================
RENDER.monat = () => {
  const [y, m] = ui.month.split('-').map(Number);
  const from = `${ui.month}-01`, to = dateKey(new Date(y, m, 0));
  topbar(act(`go('auszug',{rep:{preset:'custom',from:'${from}',to:'${to}'}})`, ICON.share, 'Auszug'));
  const now = Date.now(), st = rangeStats(from, to, now), today = todayKey();
  const lead = (parseKey(from).getDay() + 6) % 7;
  let cells = ['Mo','Di','Mi','Do','Fr','Sa','So'].map(w => `<div class="wd">${w}</div>`).join('') + '<div></div>'.repeat(lead);
  for (const k of days(from, to)) {
    const n = netOf(k, now), s = sollOf(k), sp = specialOf(k), hol = holidayOf(k);
    const c = sp || hol ? 'spec' : n && s && n >= s - M ? 'full' : n ? 'part' : (!s ? 'off' : '');
    cells += `<div class="d ${c} ${k === today ? 'today' : ''}" onclick="go('tag',{date:'${k}'})">
      <span class="n">${+k.slice(8)}</span><span>${sp || hol ? '<i class="cdot' + (hol && !sp ? ' ring' : '') + '"></i>' : ''}</span><span class="h">${n ? dur(n) : ''}</span></div>`;
  }
  $('v-monat').innerHTML = `
    <div class="datebar"><button onclick="shiftMonth(-1)">‹</button>
      <h2 onclick="ui.month=todayKey().slice(0,7);render()">${MONTHS[m-1]} ${y}</h2>
      <button onclick="shiftMonth(1)">›</button></div>
    ${statsCard(st)}
    <div class="card"><div class="cal">${cells}</div>
      <div class="legend"><span><i class="sw full"></i>Soll erreicht</span><span><i class="sw"></i>Teilweise</span><span><i class="cdot"></i>Besonderer Tag</span><span><i class="cdot ring"></i>Feiertag</span></div></div>
    <div class="card"><div class="row"><span>Arbeitstage mit Einträgen</span><b>${st.workdays}</b></div>
      <div class="row"><span>Pausen gesamt</span><b>${dur(st.brk)}</b></div>
      <div class="row"><span>Ø pro Arbeitstag</span><b>${st.workdays ? dur(st.ist / st.workdays) : '–'}</b></div></div>
    ${earnCard(from, to, db.settings.pay.limit, now)}
    ${db.settings.pay.wage || db.settings.net.mode === 'fixed' ? (() => { const g = monthGross(ui.month); return `<div class="card row click" onclick="go('netto',{netMonth:'${ui.month}'})" style="padding:14px 16px"><span class="il">${ic('calc')}Netto ca. (${g.projected > g.soFar + 0.5 ? 'hochgerechnet' : 'Monat'})</span><b>${eur(bruttoNetto(g.projected, netOpts()).netto)} ›</b></div>`; })() : ''}`;
};
function shiftMonth(n) { const [y, m] = ui.month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); ui.month = `${d.getFullYear()}-${pad(d.getMonth()+1)}`; render(); }

// ================= Ansicht: Jahr =================
function vacationUsed(y) { return db.specials.filter(s => s.type === 'urlaub' && s.date.startsWith(y + '-')).reduce((a, s) => a + (s.half ? .5 : 1), 0); }
RENDER.jahr = () => {
  const y = ui.year;
  topbar(act(`go('auszug',{rep:{preset:'custom',from:'${y}-01-01',to:'${y}-12-31'}})`, ICON.share, 'Auszug'));
  const now = Date.now(), st = rangeStats(`${y}-01-01`, `${y}-12-31`, now);
  const rows = MONTHS.map((name, i) => {
    const from = `${y}-${pad(i+1)}-01`, to = dateKey(new Date(y, i + 1, 0)), s = rangeStats(from, to, now);
    const pct = s.soll ? Math.min(100, s.ist / s.soll * 100) : 0;
    return `<div class="row click" style="display:block" onclick="go('monat',{month:'${y}-${pad(i+1)}'})">
      <div style="display:flex;justify-content:space-between"><b>${name}</b><span class="t">${dur(s.ist)} <span class="muted">/ ${dur(s.soll)}</span> · <span class="${cls(s.saldo)}">${dur(s.saldo, true)}</span>${db.settings.pay.wage && from <= todayKey() ? ` · ${eur(rangeEarn(from, to, now).total)}` : ''}</span></div>
      <div class="bar"><i class="${s.ist >= s.soll && s.soll ? 'over' : ''}" style="width:${pct}%"></i></div></div>`;
  }).join('');
  const cnt = t => db.specials.filter(s => s.type === t && s.date.startsWith(y + '-')).reduce((a, s) => a + (s.half ? .5 : 1), 0);
  const v = vacationSummary(y);
  $('v-jahr').innerHTML = `
    <div class="datebar"><button onclick="ui.year--;render()">‹</button><h2 onclick="ui.year=new Date().getFullYear();render()">${y}</h2><button onclick="ui.year++;render()">›</button></div>
    ${statsCard(st)}
    <div class="card stats click" onclick="go('urlaub',{vacYear:${y}})">
      <div><span>Urlaub genommen</span><b>${fmtDays(v.taken + v.planned)} / ${fmtDays(v.total)}</b></div>
      <div><span>Krank</span><b>${fmtDays(cnt('krank'))}</b></div>
      <div><span>Resturlaub</span><b class="${v.left < 0 ? 'neg' : ''}">${fmtDays(v.left)}</b></div></div>
    ${earnCard(`${y}-01-01`, `${y}-12-31`, (db.settings.pay.limit || 0) * 12, now)}
    <div class="card">${rows}</div>`;
};

// ================= Brutto / Netto =================
const netOpts = () => { const n = db.settings.net; return { ...n, kirchSatz: ['BY', 'BYK', 'BW'].includes(db.settings.land) ? 8 : 9, sachsen: db.settings.land === 'SN' }; };
// Monatsbrutto: festes Gehalt oder aus Stundenlohn – bis heute verdient + Rest des Monats nach Soll hochgerechnet
function monthGross(ym) {
  const n = db.settings.net;
  if (n.mode === 'fixed') return { soFar: n.fixed, projected: n.fixed, fixed: true };
  const [y, m] = ym.split('-').map(Number), from = `${ym}-01`, to = dateKey(new Date(y, m, 0)), today = todayKey(), p = db.settings.pay;
  let soFar = 0, rest = 0;
  for (const k of days(from, to)) {
    if (k <= today) soFar += earnOf(k).total;
    // heute: noch offenes Soll mit hochrechnen
    if (k === today) rest += Math.max(0, sollOf(k) - netOf(k)) / H * (p.wage || 0);
    else if (k > today) rest += (sollOf(k) + (p.paidAbsence ? paidCreditOf(k) : 0)) / H * (p.wage || 0);
  }
  return { soFar, projected: soFar + rest };
}
RENDER.netto = () => {
  topbar();
  const n = db.settings.net, ym = ui.netMonth, [y, m] = ym.split('-').map(Number), g = monthGross(ym);
  const r = bruttoNetto(g.projected, netOpts()), o = netOpts();
  const line = (label, v, cl = '') => v ? `<div class="row"><span>${label}</span><b class="${cl}">− ${eur(v)}</b></div>` : '';
  const noWage = n.mode === 'wage' && !db.settings.pay.wage;
  $('v-netto').innerHTML = `
    <div class="datebar"><button onclick="shiftNetMonth(-1)">‹</button><h2 onclick="ui.netMonth=todayKey().slice(0,7);render()">${MONTHS[m-1]} ${y}</h2><button onclick="shiftNetMonth(1)">›</button></div>
    <div class="card"><label style="margin-top:0">Brutto kommt aus</label>
      <div class="seg" style="margin:0"><button type="button" class="${n.mode !== 'fixed' ? 'on' : ''}" onclick="db.settings.net.mode='wage';save()">Stundenlohn</button><button type="button" class="${n.mode === 'fixed' ? 'on' : ''}" onclick="db.settings.net.mode='fixed';save()">festes Gehalt</button></div>
      ${n.mode === 'fixed'
        ? `<label>Monatsbrutto in €</label><input type="text" id="netFixed" inputmode="decimal" value="${n.fixed ? String(n.fixed).replace('.', ',') : ''}" placeholder="z.B. 2800">`
        : noWage ? `<p class="muted">Trag zuerst deinen <a href="#" onclick="go('settings');setTimeout(()=>$('payCard')?.scrollIntoView({behavior:'smooth'}),80);return false">Stundenlohn in den Einstellungen</a> ein.</p>`
        : `<p class="muted" style="margin:8px 0 0">Bis heute verdient: <b>${eur(g.soFar)}</b>${g.projected > g.soFar + 0.5 ? ` · hochgerechnet auf den ganzen Monat (Rest nach Soll): <b>${eur(g.projected)}</b>` : ''}</p>`}</div>
    <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><span class="muted">Brutto</span><b>${eur(r.brutto)}</b></div>
      ${r.art === 'minijob' ? `<p class="muted" style="margin:6px 0">Minijob (bis ${eur(NT.minijob)}): keine Lohnsteuer und keine Kranken-/Pflege-/Arbeitslosenversicherung für dich.</p>` : ''}
      ${r.art === 'midijob' ? `<p class="muted" style="margin:6px 0">Midijob (${eur(NT.minijob)}–${eur(NT.midiBis)}): verringerte Sozialabgaben.</p>` : ''}
      ${line('Lohnsteuer', r.lst)}${line('Solidaritätszuschlag', r.soli)}${line(`Kirchensteuer (${o.kirchSatz} %)`, r.kist)}
      ${line(`Krankenversicherung (${String(NT.kv + n.zusatz / 2).replace('.', ',')} %)`, r.kv)}${line('Pflegeversicherung', r.pv)}${line('Rentenversicherung', r.rv)}${line('Arbeitslosenversicherung', r.av)}
      <div class="row" style="border-top:2px solid var(--line);margin-top:4px"><span><b>Netto ca.</b></span><b style="font-size:22px" class="pos">${eur(r.netto)}</b></div>
      <p class="muted" style="margin:8px 0 0">Steuern ${eur(r.steuern)} · Sozialabgaben ${eur(r.sozial)}</p></div>
    <div class="card"><h3>Deine Angaben</h3>
      <div class="inline"><div><label style="margin-top:0">Steuerklasse</label><select id="netKl">${[1,2,3,4,5,6].map(k => `<option value="${k}" ${+n.klasse === k ? 'selected' : ''}>${['I','II','III','IV','V','VI'][k-1]}</option>`).join('')}</select></div>
        <div><label style="margin-top:0">Kinder</label><input type="number" id="netKinder" min="0" max="10" step="1" value="${n.kinder}"></div></div>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="netKirche" ${n.kirche ? 'checked' : ''}> Kirchensteuer (${o.kirchSatz} % – richtet sich nach dem <a href="#" onclick="go('feiertage');return false">Bundesland</a>)</label>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="netKinderlos" ${n.kinderlos ? 'checked' : ''}> Kinderlos und mindestens 23 Jahre (Zuschlag Pflegeversicherung)</label>
      <div ${n.kinderlos ? 'hidden' : ''}><label>Kinder unter 25 (Abschlag Pflegeversicherung ab dem 2. Kind)</label><input type="number" id="netPvKinder" min="0" max="10" step="1" value="${n.pvKinder}"></div>
      <label>Zusatzbeitrag deiner Krankenkasse in % (Durchschnitt 2026: 2,9)</label><input type="text" id="netZusatz" inputmode="decimal" value="${String(n.zusatz).replace('.', ',')}">
      ${r.art === 'minijob' || (g.projected <= NT.minijob && g.projected > 0) ? `<label class="check" style="margin-top:12px"><input type="checkbox" id="netRvBefreit" ${n.rvBefreit ? 'checked' : ''}> Minijob: von der Rentenversicherung befreit</label>` : ''}
      <p class="muted" style="margin:12px 0 0">Grobe Schätzung mit den Werten ${NETTO_YEAR} für gesetzlich Versicherte – ohne Freibeträge, Sachbezüge, Zuschläge-Steuerfreiheit oder Privatversicherung. Deine Lohnabrechnung kann um einige Euro abweichen. Keine Steuerberatung.</p></div>`;
};
function shiftNetMonth(d) { const [y, m] = ui.netMonth.split('-').map(Number); const x = new Date(y, m - 1 + d, 1); ui.netMonth = `${x.getFullYear()}-${pad(x.getMonth()+1)}`; render(); }
$('v-netto').addEventListener('change', ev => {
  const n = db.settings.net, num = parseNum;
  if ($('netFixed')) n.fixed = Math.max(0, num($('netFixed').value));
  n.klasse = +$('netKl').value; n.kinder = Math.max(0, Math.round(num($('netKinder').value)));
  n.kirche = $('netKirche').checked; n.kinderlos = $('netKinderlos').checked;
  if ($('netPvKinder')) n.pvKinder = Math.max(0, Math.round(num($('netPvKinder').value)));
  n.zusatz = Math.min(10, Math.max(0, num($('netZusatz').value)));
  if ($('netRvBefreit')) n.rvBefreit = $('netRvBefreit').checked;
  save();
});

// ================= Urlaub =================
const fmtDays = n => String(n).replace('.', ',');
function vacationOf(y) { const v = db.vacationYears[y] || {}; return { days: v.days ?? db.settings.vacation, carry: v.carry ?? 0 }; }
function vacationSummary(y) {
  const { days: d, carry } = vacationOf(y), today = todayKey();
  let taken = 0, planned = 0;
  for (const s of db.specials) if (s.type === 'urlaub' && s.date.startsWith(y + '-')) { const n = s.half ? .5 : 1; if (s.date <= today) taken += n; else planned += n; }
  const total = d + carry;
  return { days: d, carry, total, taken, planned, left: total - taken - planned };
}
// aufeinanderfolgende Urlaubstage zu Blöcken zusammenfassen (Wochenenden/Feiertage dazwischen erlaubt)
function vacationBlocks(y) {
  const list = db.specials.filter(s => s.type === 'urlaub' && s.date.startsWith(y + '-')).sort((a, b) => a.date.localeCompare(b.date));
  const blocks = [];
  for (const s of list) {
    const last = blocks[blocks.length - 1];
    let bridge = !!last;
    if (last) for (const k of days(addDays(last.to, 1), addDays(s.date, -1))) if (sollOf(k) > 0 || specialOf(k)) { bridge = false; break; }
    if (last && bridge && !last.half && !s.half) { last.to = s.date; last.items.push(s); last.n += 1; }
    else blocks.push({ from: s.date, to: s.date, items: [s], n: s.half ? .5 : 1, half: s.half });
  }
  return blocks.reverse();
}
function workdaysIn(from, to) { let n = 0; for (const k of days(from, to)) if (isWorkday(k) && !holidayOf(k)) n++; return n; }
// Brückentage: Feiertag am Di/Do -> Mo/Fr frei nehmen ergibt ein langes Wochenende
function bridgeDays(y) {
  const out = [];
  for (const [k, name] of Object.entries(holidaysOf(y, db.settings.land))) {
    const wd = parseKey(k).getDay(), b = wd === 2 ? addDays(k, -1) : wd === 4 ? addDays(k, 1) : null;
    if (b && isWorkday(b) && !holidayOf(b)) out.push({ k: b, name, holiday: k, free: 4 });
  }
  return out;
}
RENDER.urlaub = () => {
  const y = ui.vacYear ||= new Date().getFullYear();
  topbar(act(`openSpecial(null, todayKey(), 'urlaub')`, ICON.plus, 'Urlaub eintragen'));
  const v = vacationSummary(y), prev = vacationSummary(y - 1), blocks = vacationBlocks(y), today = todayKey();
  const pct = v.total ? Math.min(100, (v.taken + v.planned) / v.total * 100) : 0;
  const bridges = bridgeDays(y).filter(b => b.k >= today);
  $('v-urlaub').innerHTML = `
    <div class="datebar"><button onclick="ui.vacYear--;render()">‹</button><h2 onclick="ui.vacYear=new Date().getFullYear();render()">Urlaub ${y}</h2><button onclick="ui.vacYear++;render()">›</button></div>
    <div class="card stats">
      <div><span>Genommen</span><b>${fmtDays(v.taken)}</b></div>
      <div><span>Geplant</span><b>${fmtDays(v.planned)}</b></div>
      <div><span>Verfügbar</span><b class="${v.left < 0 ? 'neg' : 'pos'}">${fmtDays(v.left)}</b></div></div>
    <div class="card">
      <div style="display:flex;justify-content:space-between"><b>${fmtDays(v.taken + v.planned)} von ${fmtDays(v.total)} Tagen verplant</b><span class="muted">${Math.round(pct)}%</span></div>
      <div class="bar" style="height:12px;border-radius:6px"><i style="width:${pct}%;border-radius:6px"></i></div>
      <div class="inline" style="margin-top:6px">
        <div><label>Anspruch ${y} (Tage)</label><input type="number" id="vacDays" min="0" step="0.5" value="${v.days}"></div>
        <div><label>Rest aus ${y - 1}</label><input type="number" id="vacCarry" min="0" step="0.5" value="${v.carry}"></div></div>
      ${prev.left > 0 && v.carry !== prev.left ? `<button class="ghost small" style="margin-top:6px" onclick="setVacation(${y},{carry:${prev.left}})">Rest aus ${y - 1} übernehmen (${fmtDays(prev.left)} Tage)</button>` : ''}
      <div class="btns" style="margin-top:12px"><button class="primary full" onclick="openSpecial(null, todayKey(), 'urlaub')">+ Urlaub eintragen</button></div></div>
    <div class="card"><h3>Eingetragen</h3>${blocks.map(b => `<div class="row">
      <div class="click" onclick="go('tag',{date:'${b.from}'})"><b>${shortDate(b.from)}${b.to !== b.from ? ' – ' + shortDate(b.to) : ''}</b>${b.half ? ' (½)' : ''}
        <div class="muted">${fmtDays(b.n)} ${b.n === 1 ? 'Tag' : 'Tage'}${b.from > today ? ' · geplant' : ''}${b.items[0].note ? ' · ' + esc(b.items[0].note) : ''}</div></div>
      <button class="small" onclick="deleteVacationBlock('${b.items.map(i => i.id).join(',')}')">Löschen</button></div>`).join('') || '<div class="empty">Noch kein Urlaub eingetragen</div>'}</div>
    ${bridges.length ? `<div class="card"><h3>Brückentage</h3><p class="muted" style="margin-top:0">1 Urlaubstag = 4 Tage frei</p>
      ${bridges.map(b => `<div class="row"><div><b>${shortDate(b.k)}</b><div class="muted">neben ${b.name} (${shortDate(b.holiday)})</div></div>
        ${specialOf(b.k) ? `<span class="muted">${SPECIAL[specialOf(b.k).type].icon} eingetragen</span>` : `<button class="small" onclick="quickSpecial('${b.k}','urlaub')">Urlaub nehmen</button>`}</div>`).join('')}</div>` : ''}`;
  const upd = () => setVacation(y, { days: parseFloat($('vacDays').value) || 0, carry: parseFloat($('vacCarry').value) || 0 });
  $('vacDays').onchange = upd; $('vacCarry').onchange = upd;
};
function setVacation(y, patch) { db.vacationYears[y] = { ...vacationOf(y), ...patch }; save(); toast('Gespeichert'); }
function deleteVacationBlock(ids) {
  const list = ids.split(',').map(id => db.specials.find(s => s.id === id)).filter(Boolean);
  if (!confirm(`${list.length} Urlaubstag(e) löschen?`)) return;
  list.forEach(trashSpecial); save(); toast('In den Papierkorb verschoben');
}

// ================= Feiertage =================
RENDER.feiertage = () => {
  topbar();
  const y = ui.holYear ||= new Date().getFullYear(), today = todayKey();
  const hol = Object.entries(holidaysOf(y, db.settings.land));
  const next = hol.find(([k]) => k >= today);
  const onWork = hol.filter(([k]) => isWorkday(k)).length;
  $('v-feiertage').innerHTML = `
    <div class="card"><label style="margin-top:0">Dein Bundesland</label>
      <select id="holLand">${Object.entries(BUNDESLAENDER).map(([k, n]) => `<option value="${k}" ${k === db.settings.land ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <p class="muted" style="margin-bottom:0">Feiertage an Arbeitstagen haben automatisch kein Soll. Regionale Feiertage (z.B. Augsburger Friedensfest) trägst du unter „Besondere“ als Feiertag ein.</p></div>
    <div class="datebar"><button onclick="ui.holYear--;render()">‹</button><h2 onclick="ui.holYear=new Date().getFullYear();render()">${y}</h2><button onclick="ui.holYear++;render()">›</button></div>
    <div class="card stats"><div><span>Feiertage</span><b>${hol.length}</b></div><div><span>an Arbeitstagen</span><b>${onWork}</b></div>
      <div><span>Nächster</span><b style="font-size:14px">${next ? shortDate(next[0]) : '–'}</b></div></div>
    <div class="card">${hol.map(([k, n]) => {
      const d = parseKey(k), work = isWorkday(k), inDays = Math.round((d - parseKey(today)) / DAY);
      return `<div class="row click" onclick="go('tag',{date:'${k}'})" style="${k < today ? 'opacity:.55' : ''}">
        <div><b>${n}</b><div class="muted">${WDL[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]}${work ? '' : ' · arbeitsfrei'}</div></div>
        <span class="muted">${inDays === 0 ? 'heute' : inDays > 0 ? 'in ' + inDays + ' T.' : ''}</span></div>`;
    }).join('')}</div>
    ${bridgeDays(y).length ? `<div class="card"><h3>Brückentage ${y}</h3>${bridgeDays(y).map(b => `<div class="row"><span><b>${shortDate(b.k)}</b> <span class="muted">neben ${b.name}</span></span>
      ${specialOf(b.k) ? '<span class="muted">eingetragen</span>' : b.k >= today ? `<button class="small" onclick="quickSpecial('${b.k}','urlaub')">Urlaub nehmen</button>` : ''}</div>`).join('')}</div>` : ''}`;
  $('holLand').onchange = ev => { db.settings.land = ev.target.value; save(); toast(BUNDESLAENDER[db.settings.land]); };
};

// ================= Besondere Tage =================
RENDER.besondere = () => {
  topbar(act("openSpecial(null, todayKey())", ICON.plus, 'Hinzufügen'));
  const y = ui.specYear;
  const list = db.specials.filter(s => s.date.startsWith(y + '-')).sort((a, b) => b.date.localeCompare(a.date));
  const counts = Object.entries(SPECIAL).map(([t, d]) => {
    const c = list.filter(s => s.type === t).reduce((a, s) => a + (s.half ? .5 : 1), 0);
    return c ? `<span class="chip">${d.icon} ${d.name}: ${c}</span>` : '';
  }).join('');
  const hol = Object.entries(holidaysOf(y, db.settings.land));
  $('v-besondere').innerHTML = `
    <div class="datebar"><button onclick="ui.specYear--;render()">‹</button><h2>${y}</h2><button onclick="ui.specYear++;render()">›</button></div>
    <div class="card">${counts || '<span class="muted">Noch keine besonderen Tage in diesem Jahr</span>'}
      <div class="btns" style="margin-top:12px"><button class="primary full" onclick="openSpecial(null, todayKey())">+ Urlaub, Krank & Co. eintragen</button></div></div>
    <div class="card"><h3>Eingetragen</h3>${list.map(s => `<div class="row click" onclick="openSpecial('${s.id}')">
      <span>${SPECIAL[s.type].icon} <b>${shortDate(s.date)}</b> ${SPECIAL[s.type].name}${s.half ? ' (½)' : ''}</span><span class="muted">${esc(s.note || '')}</span></div>`).join('') || '<div class="empty">–</div>'}</div>
    <div class="card click" onclick="go('feiertage',{holYear:${y}})"><div class="row" style="border:0;padding:0"><div><b>Gesetzliche Feiertage ${y}: ${hol.length}</b>
      <div class="muted">${esc(BUNDESLAENDER[db.settings.land])} · antippen zum Anzeigen und Bundesland ändern</div></div><span style="font-size:22px">›</span></div></div>
    <div class="card click" onclick="go('urlaub',{vacYear:${y}})"><div class="row" style="border:0;padding:0"><div><b>Urlaub ${y}: noch ${fmtDays(vacationSummary(y).left)} Tage</b>
      <div class="muted">Anspruch, genommen, geplant und Brückentage</div></div><span style="font-size:22px">›</span></div></div>`;
};
let specEditing = null;
function openSpecial(id, key, type) {
  const s = id ? db.specials.find(x => x.id === id) : null;
  specEditing = s;
  $('sType').innerHTML = Object.entries(SPECIAL).map(([k, d]) => `<option value="${k}">${d.name}</option>`).join('');
  $('sType').value = s?.type || type || 'urlaub';
  $('sFrom').value = s?.date || key || ui.date; $('sTo').value = s?.date || key || ui.date;
  $('sToWrap').hidden = !!s; $('sHalf').checked = !!s?.half; $('sNote').value = s?.note || '';
  $('specTitle').textContent = s ? 'Besonderen Tag bearbeiten' : type === 'urlaub' ? 'Urlaub eintragen' : 'Besonderer Tag';
  $('sDelete').hidden = !s;
  specHint();
  $('specDlg').showModal();
}
function specHint() {
  if (specEditing) { $('sHint').textContent = ''; return; }
  const from = $('sFrom').value, to = $('sTo').value && $('sTo').value >= from ? $('sTo').value : from;
  if (!from) return;
  const n = from === to ? 1 : workdaysIn(from, to), f = $('sHalf').checked ? n / 2 : n;
  let t = from === to ? '' : `= ${fmtDays(f)} Arbeitstage (Wochenenden und Feiertage werden übersprungen).`;
  if ($('sType').value === 'urlaub') { const y = +from.slice(0, 4), left = vacationSummary(y).left; t += ` Danach noch ${fmtDays(left - f)} Urlaubstage in ${y} übrig.`; }
  $('sHint').textContent = t.trim();
}
['sFrom', 'sTo', 'sHalf', 'sType'].forEach(id => $(id).addEventListener('input', specHint));
$('specForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const type = $('sType').value, half = $('sHalf').checked, note = $('sNote').value.trim();
  if (specEditing) {
    const date = $('sFrom').value;
    const clash = db.specials.find(x => x.date === date && x !== specEditing); if (clash) trashSpecial(clash);
    Object.assign(specEditing, { type, half, note, date });
  }
  else {
    const from = $('sFrom').value, to = $('sTo').value && $('sTo').value >= from ? $('sTo').value : from;
    let n = 0;
    for (const k of days(from, to)) {
      if (from !== to && (!isWorkday(k) || holidayOf(k))) continue;
      const old = db.specials.find(s => s.date === k); if (old) trashSpecial(old);
      db.specials.push({ id: uid(), date: k, type, half, note }); n++;
    }
    if (n > 1) toast(`${n} Tage eingetragen`);
  }
  $('specDlg').close(); save();
});
$('sDelete').onclick = () => { if (specEditing) { trashSpecial(specEditing); $('specDlg').close(); save(); toast('In den Papierkorb verschoben'); } };

// ================= Suchen =================
RENDER.suchen = () => {
  topbar();
  const sec = $('v-suchen');
  if (!sec.dataset.init) {
    sec.dataset.init = 1;
    sec.innerHTML = `<div class="card"><input type="search" id="qText" placeholder="Notiz, Tag oder Datum (z.B. 05.11.) suchen">
      <label>Tag</label><select id="qTag"></select>
      <div class="inline"><div><label>Von</label><input type="date" id="qFrom"></div><div><label>Bis</label><input type="date" id="qTo"></div></div></div>
      <div id="qResult"></div>`;
    ['qText', 'qTag', 'qFrom', 'qTo'].forEach(id => $(id).addEventListener('input', searchResults));
  }
  $('qTag').innerHTML = '<option value="">Alle</option>' + db.tags.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  $('qTag').value = ui.qTag;
  searchResults();
};
function searchResults() {
  const q = $('qText').value.trim().toLowerCase(), tag = ui.qTag = $('qTag').value, from = $('qFrom').value, to = $('qTo').value;
  const now = Date.now();
  let res = db.entries.filter(e => {
    const k = dateKey(e.start), d = parseKey(k);
    if (from && k < from) return false; if (to && k > to) return false;
    if (tag && !e.tags.includes(tag)) return false;
    if (!q) return true;
    const hay = [e.note, ...e.tags.map(id => db.tags.find(t => t.id === id)?.name), `${pad(d.getDate())}.${pad(d.getMonth()+1)}.${d.getFullYear()}`,
      `${d.getDate()}.${d.getMonth()+1}.`, WDL[d.getDay()], MONTHS[d.getMonth()]].join(' ').toLowerCase();
    return hay.includes(q);
  }).sort((a, b) => b.start - a.start);
  const sum = res.reduce((s, e) => s + calc(e, now).net, 0);
  const specs = q ? db.specials.filter(s => (SPECIAL[s.type].name + ' ' + (s.note || '')).toLowerCase().includes(q) && (!from || s.date >= from) && (!to || s.date <= to)) : [];
  $('qResult').innerHTML = `<div class="card"><div class="row"><b>${res.length} Einträge</b><b class="t">${dur(sum)}</b></div>
    ${res.slice(0, 200).map(e => `<div class="row click" onclick="go('tag',{date:'${dateKey(e.start)}'})"><div><b>${shortDate(dateKey(e.start))}</b> ${parseKey(dateKey(e.start)).getFullYear()}
      <div class="muted">${hm(e.start)}–${e.end ? hm(e.end) : '…'} ${e.tags.map(tagChip).join('')} ${esc(e.note || '')}</div></div><b class="t">${dur(calc(e, now).net)}</b></div>`).join('')}</div>
    ${specs.length ? `<div class="card"><h3>Besondere Tage</h3>${specs.map(s => `<div class="row click" onclick="go('tag',{date:'${s.date}'})"><span>${SPECIAL[s.type].icon} ${shortDate(s.date)} ${s.date.slice(0,4)}</span><span>${SPECIAL[s.type].name}</span></div>`).join('')}</div>` : ''}`;
}

// ================= Tags =================
const COLORS = ['#0f766e','#2563eb','#7c3aed','#db2777','#dc2626','#ea580c','#ca8a04','#16a34a','#0891b2','#475569'];
RENDER.tags = () => {
  topbar(act('openTag(null)', ICON.plus, 'Neuer Tag'));
  const now = Date.now(), y = new Date().getFullYear();
  $('v-tags').innerHTML = `<div class="card"><p class="muted" style="margin-top:0">Mit Tags markierst du Einträge, z.B. nach Projekt, Baustelle oder Kunde. Zuweisen im Eintrag, auswerten unter Suchen, Diagramm und Auszug.</p>
    ${db.tags.map(t => {
      const es = db.entries.filter(e => e.tags.includes(t.id));
      const yr = es.filter(e => new Date(e.start).getFullYear() === y).reduce((s, e) => s + calc(e, now).net, 0);
      return `<div class="row click" onclick="openTag('${t.id}')"><span><span class="swatch" style="background:${t.color}"></span><b>${esc(t.name)}</b></span><span class="muted">${es.length} Einträge · ${dur(yr)} in ${y}</span></div>`;
    }).join('') || '<div class="empty">Noch keine Tags</div>'}
    <div class="btns" style="margin-top:12px"><button class="primary full" onclick="openTag(null)">+ Neuer Tag</button></div></div>`;
};
let tagEditing = null, tagColor = COLORS[0];
function openTag(id) {
  tagEditing = id ? db.tags.find(t => t.id === id) : null;
  tagColor = tagEditing?.color || COLORS[db.tags.length % COLORS.length];
  $('tName').value = tagEditing?.name || '';
  $('tagTitle').textContent = tagEditing ? 'Tag bearbeiten' : 'Neuer Tag';
  $('tDelete').hidden = !tagEditing;
  drawColors(); $('tagDlg').showModal();
}
function drawColors() { $('tColors').innerHTML = COLORS.map(c => `<button type="button" onclick="tagColor='${c}';drawColors()" style="width:36px;height:36px;border-radius:50%;padding:0;background:${c};${c === tagColor ? 'outline:3px solid var(--text);outline-offset:2px' : ''}"></button>`).join(''); }
$('tagForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const name = $('tName').value.trim(); if (!name) return;
  if (tagEditing) Object.assign(tagEditing, { name, color: tagColor }); else db.tags.push({ id: uid(), name, color: tagColor });
  $('tagDlg').close(); save();
});
$('tDelete').onclick = () => {
  if (!tagEditing || !confirm(`Tag „${tagEditing.name}“ löschen? Die Einträge bleiben erhalten.`)) return;
  const id = tagEditing.id; db.tags = db.tags.filter(t => t.id !== id); db.entries.forEach(e => e.tags = e.tags.filter(x => x !== id));
  $('tagDlg').close(); save();
};

// ================= Diagramm =================
RENDER.diagramm = () => {
  topbar();
  const now = Date.now(), mode = ui.chart, ref = ui.chartRef;
  let bars = [], title = '';
  if (mode === 'woche') {
    const from = mondayOf(ref); title = `KW ${isoWeek(parseKey(from))}`;
    bars = [...days(from, addDays(from, 6))].map(k => ({ l: WD[parseKey(k).getDay()], v: netOf(k, now), s: sollOf(k), k }));
  } else if (mode === 'monat') {
    const d = parseKey(ref), y = d.getFullYear(), m = d.getMonth(); title = `${MONTHS[m]} ${y}`;
    bars = [...days(dateKey(new Date(y, m, 1)), dateKey(new Date(y, m + 1, 0)))].map(k => ({ l: String(+k.slice(8)), v: netOf(k, now), s: sollOf(k), k }));
  } else {
    const y = parseKey(ref).getFullYear(); title = String(y);
    bars = MONTHS.map((n, i) => { const st = rangeStats(`${y}-${pad(i+1)}-01`, dateKey(new Date(y, i + 1, 0)), now); return { l: n.slice(0, 3), v: st.ist, s: st.soll }; });
  }
  const W = 340, Hh = 180, pl = 30, pb = 22, max = Math.max(1, ...bars.map(b => Math.max(b.v, b.s))) * 1.1;
  const bw = (W - pl) / bars.length, ys = v => Hh - pb - (v / max) * (Hh - pb - 8);
  const step = max / H > 150 ? 50 : max / H > 60 ? 20 : max / H > 20 ? 5 : 2;
  let grid = '';
  for (let h = 0; h * H <= max; h += step) grid += `<line x1="${pl}" x2="${W}" y1="${ys(h*H)}" y2="${ys(h*H)}" stroke="var(--line)"/><text x="${pl-4}" y="${ys(h*H)+3}" font-size="9" text-anchor="end" fill="var(--muted)">${h}h</text>`;
  const svg = bars.map((b, i) => {
    const x = pl + i * bw + bw * .15, w = bw * .7;
    return `<g ${b.k ? `onclick="go('tag',{date:'${b.k}'})" style="cursor:pointer"` : ''}>
      <rect x="${x}" y="${ys(b.v)}" width="${w}" height="${Math.max(0, Hh - pb - ys(b.v))}" rx="2" fill="${b.v >= b.s && b.s ? 'var(--ok)' : 'var(--accent)'}"/>
      ${b.s ? `<line x1="${x - 1}" x2="${x + w + 1}" y1="${ys(b.s)}" y2="${ys(b.s)}" stroke="var(--warn)" stroke-width="2"/>` : ''}
      ${bars.length <= 12 || i % 5 === 0 || i === bars.length - 1 ? `<text x="${x + w/2}" y="${Hh - 6}" font-size="9" text-anchor="middle" fill="var(--muted)">${b.l}</text>` : ''}</g>`;
  }).join('');
  const sum = bars.reduce((s, b) => s + b.v, 0), soll = bars.reduce((s, b) => s + b.s, 0);
  // Verteilung nach Tags im Zeitraum
  const rangeFrom = mode === 'jahr' ? `${parseKey(ref).getFullYear()}-01-01` : bars[0].k, rangeTo = mode === 'jahr' ? `${parseKey(ref).getFullYear()}-12-31` : bars[bars.length - 1].k;
  const byTag = new Map();
  for (const e of db.entries) { const k = dateKey(e.start); if (k < rangeFrom || k > rangeTo) continue; const n = calc(e, now).net; for (const t of (e.tags.length ? e.tags : [''])) byTag.set(t, (byTag.get(t) || 0) + n); }
  const tagRows = [...byTag.entries()].sort((a, b) => b[1] - a[1]).map(([id, v]) => {
    const t = db.tags.find(x => x.id === id);
    return `<div class="row"><span><span class="swatch" style="background:${t?.color || 'var(--pause)'}"></span>${t ? esc(t.name) : 'ohne Tag'}</span><span class="t">${dur(v)} · ${sum ? Math.round(v / sum * 100) : 0}%</span></div>`;
  }).join('');
  const shift = n => mode === 'woche' ? `ui.chartRef=addDays(ui.chartRef,${7*n})` : mode === 'monat' ? `ui.chartRef=(d=>dateKey(new Date(d.getFullYear(),d.getMonth()+${n},1)))(parseKey(ui.chartRef))` : `ui.chartRef=(d=>dateKey(new Date(d.getFullYear()+${n},0,1)))(parseKey(ui.chartRef))`;
  $('v-diagramm').innerHTML = `
    <div class="seg">${['woche','monat','jahr'].map(m => `<button class="${m === mode ? 'on' : ''}" onclick="ui.chart='${m}';render()">${VIEWS[m]}</button>`).join('')}</div>
    <div class="datebar"><button onclick="${shift(-1)};render()">‹</button><h2>${title}</h2><button onclick="${shift(1)};render()">›</button></div>
    <div class="card"><svg class="chart" viewBox="0 0 ${W} ${Hh}">${grid}${svg}</svg>
      <p class="muted" style="margin:8px 0 0"><span class="swatch" style="background:var(--accent)"></span>Ist <span class="swatch" style="background:var(--ok);margin-left:10px"></span>Soll erreicht <span class="swatch" style="background:var(--warn);margin-left:10px;border-radius:2px;height:4px"></span>Soll</p></div>
    <div class="card stats"><div><span>Ist</span><b>${dur(sum)}</b></div><div><span>Soll</span><b>${dur(soll)}</b></div><div><span>Differenz</span><b class="${cls(sum - soll)}">${dur(sum - soll, true)}</b></div></div>
    ${tagRows ? `<div class="card"><h3>Nach Tags</h3>${tagRows}</div>` : ''}`;
};

// ================= Inkonsistentes =================
function issues() {
  const out = [], now = Date.now(), first = idx().first, today = todayKey();
  if (!first) return out;
  const sorted = [...db.entries].sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i], k = dateKey(e.start), end = e.end ?? now;
    if (e.end == null && now - e.start > 14 * H) out.push({ k, i: 'clock', t: 'Eintrag läuft seit über 14 Stunden – Ausstempeln vergessen?' });
    if (e.end != null && e.breaks.some(b => b.end == null)) out.push({ k, i: 'coffee', t: 'Offene Pause in einem beendeten Eintrag' });
    if (e.breaks.some(b => b.start < e.start || (b.end ?? now) > end)) out.push({ k, i: 'coffee', t: 'Pause liegt außerhalb der Arbeitszeit' });
    const nx = sorted[i + 1];
    if (nx && nx.start < end) out.push({ k, i: 'ban', t: `Überschneidung mit dem Eintrag ab ${hm(nx.start)} (${shortDate(dateKey(nx.start))})` });
    if (db.settings.checkLaw && nx && e.end != null && dateKey(nx.start) !== k && nx.start - e.end < 11 * H && nx.start > e.end)
      out.push({ k: dateKey(nx.start), i: 'bed', t: `Nur ${dur(nx.start - e.end)} Ruhezeit seit dem Vortag (gesetzlich 11 Std.)` });
  }
  for (const k of days(first, addDays(today, -1))) {
    const n = netOf(k, now), l = entriesOf(k);
    if (db.settings.checkLaw && n > 10 * H) out.push({ k, i: 'trend', t: `${dur(n)} gearbeitet – mehr als 10 Stunden (Arbeitszeitgesetz)` });
    if (db.settings.checkLaw && !db.settings.autoBreak && l.length) {
      const b = dayCalc(k, now).pauses; // eingetragene Pausen + ausgestempelte Lücken ab 15 Min.
      if (n > 9 * H && b < 45 * M) out.push({ k, i: 'coffee', t: `Nur ${dur(b)} Pause bei über 9 Std. (Pflicht: 45 Min.)` });
      else if (n > 6 * H && b < 30 * M) out.push({ k, i: 'coffee', t: `Nur ${dur(b)} Pause bei über 6 Std. (Pflicht: 30 Min.)` });
    }
    if (sollOf(k) > 0 && !l.length && !specialOf(k)) out.push({ k, i: 'help', t: 'Arbeitstag ohne Eintrag – Urlaub, krank oder vergessen?', missing: true });
  }
  return out.sort((a, b) => b.k.localeCompare(a.k));
}
RENDER.inkonsistent = () => {
  topbar();
  const list = issues();
  $('v-inkonsistent').innerHTML = `<div class="card"><p class="muted" style="margin-top:0">Die App prüft deine Einträge auf vergessene Stempel, Überschneidungen, fehlende Pausen, Ruhezeiten und Arbeitstage ohne Eintrag.</p>
    ${list.length ? list.map(x => `<div class="row" style="display:block"><div class="click" onclick="go('tag',{date:'${x.k}'})"><b>${shortDate(x.k)} ${x.k.slice(0,4)}</b><div class="il">${ic(x.i)}<span>${x.t}</span></div></div>
      ${x.missing ? `<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">${['urlaub','krank','frei'].map(t => `<button class="small" onclick="quickSpecial('${x.k}','${t}')">${SPECIAL[t].icon} ${SPECIAL[t].name}</button>`).join('')}<button class="small" onclick="openEdit(null,'${x.k}')">+ Eintrag</button></div>` : ''}</div>`).join('')
      : '<div class="empty">Alles in Ordnung</div>'}</div>`;
};
function quickSpecial(k, type) { const old = specialOf(k); if (old) trashSpecial(old); db.specials.push({ id: uid(), date: k, type, half: false, note: '' }); save(); toast(`${SPECIAL[type].name} eingetragen`); }

// ================= Fotos (IndexedDB) =================
const PDB = {
  _db: null,
  open() { return this._db ||= new Promise((ok, fail) => {
    const r = indexedDB.open('stempeluhr-fotos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('date', 'date');
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); }); },
  async run(mode, fn) { const d = await this.open(); return new Promise((ok, fail) => { const t = d.transaction('photos', mode); const req = fn(t.objectStore('photos')); t.oncomplete = () => ok(req?.result); t.onerror = () => fail(t.error); }); },
  put(p) { return this.run('readwrite', s => s.put(p)); },
  del(id) { return this.run('readwrite', s => s.delete(id)); },
  all() { return this.run('readonly', s => s.getAll()); },
  byDate(k) { return this.run('readonly', s => s.index('date').getAll(k)); },
  get(id) { return this.run('readonly', s => s.get(id)); },
};
const urls = new Map();
const photoUrl = p => { if (!urls.has(p.id)) urls.set(p.id, URL.createObjectURL(p.blob)); return urls.get(p.id); };
const dropPhotoUrl = id => { if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } };
// Fotos des Tages zwischenspeichern, damit das Neuzeichnen alle 15 s nicht flackert und nicht jedes Mal die Datenbank fragt
let dayPh = { k: null, html: '' };
async function loadDayPhotos(k) {
  if (dayPh.k === k) return;
  try {
    const ps = await PDB.byDate(k);
    dayPh = { k, html: ps.map(p => `<img src="${photoUrl(p)}" onclick="openPhoto('${p.id}')" alt="Foto">`).join('') };
    if (ui.view !== 'tag' || ui.date !== k) return;
    $('dayPhotos').hidden = !dayPh.html;
    $('dayThumbs').innerHTML = dayPh.html;
  } catch (e) {}
}
RENDER.fotos = async () => {
  topbar(act("$('photoCam').click()", ICON.plus, 'Foto hinzufügen'));
  const sec = $('v-fotos');
  sec.innerHTML = '<div class="empty">Lade …</div>';
  let ps = [];
  try { ps = (await PDB.all()).sort((a, b) => b.created - a.created); } catch (e) {}
  if (ui.view !== 'fotos') return;
  const groups = {};
  for (const p of ps) (groups[p.date.slice(0, 7)] ||= []).push(p);
  sec.innerHTML = `<div class="card"><p class="muted" style="margin-top:0">Fotos von Stundenzetteln werden beim Scannen automatisch gespeichert (abschaltbar in den Einstellungen). Eigene Fotos fügst du mit + hinzu – sie gehören zum gewählten Tag.</p>
    <div class="btns"><button class="full" onclick="$('photoCam').click()">${ic('cam')} Foto zum ${shortDate(ui.date)} hinzufügen</button></div></div>
    ${Object.entries(groups).map(([ym, list]) => `<div class="sec">${MONTHS[+ym.slice(5) - 1].toUpperCase()} ${ym.slice(0, 4)}</div><div class="grid3" style="margin-bottom:16px">${list.map(p => `<img src="${photoUrl(p)}" onclick="openPhoto('${p.id}')" alt="Foto vom ${p.date}">`).join('')}</div>`).join('')
    || '<div class="empty">Noch keine Fotos</div>'}`;
};
let photoOpen = null;
async function openPhoto(id) {
  const p = await PDB.get(id); if (!p) return;
  photoOpen = p; $('pImg').src = photoUrl(p);
  $('pInfo').textContent = `${longDate(p.date)}${p.note ? ' · ' + p.note : ''}`;
  $('photoDlg').showModal();
}
$('pDelete').onclick = async () => { if (!photoOpen || !confirm('Foto löschen?')) return; await PDB.del(photoOpen.id); dropPhotoUrl(photoOpen.id); dayPh.k = null; $('photoDlg').close(); render(); toast('Foto gelöscht'); };
$('pDay').onclick = () => { $('photoDlg').close(); go('tag', { date: photoOpen.date }); };
async function storePhoto(blob, date, note) { await PDB.put({ id: uid(), date, created: Date.now(), blob, note }); dayPh.k = null; }
$('photoCam').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  try { const { blob } = await prepImage(f, 1800); await storePhoto(blob, ui.date, ''); toast('Foto gespeichert'); render(); }
  catch (e) { toast('Foto fehlgeschlagen: ' + e.message); }
});
// Bild verkleinern -> { blob, base64 }
function prepImage(file, max = 2400) {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      const base64 = c.toDataURL('image/jpeg', 0.9).split(',')[1];
      c.toBlob(blob => ok({ blob, base64 }), 'image/jpeg', 0.85);
    };
    img.onerror = () => fail(new Error('Bild konnte nicht geladen werden'));
    img.src = URL.createObjectURL(file);
  });
}

// ================= Auszug =================
function repRange() {
  const r = ui.rep, t = todayKey(), d = parseKey(t);
  switch (r.preset) {
    case 'woche': return [mondayOf(t), addDays(mondayOf(t), 6)];
    case 'vorwoche': return [addDays(mondayOf(t), -7), addDays(mondayOf(t), -1)];
    case 'monat': return [dateKey(new Date(d.getFullYear(), d.getMonth(), 1)), dateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
    case 'vormonat': return [dateKey(new Date(d.getFullYear(), d.getMonth() - 1, 1)), dateKey(new Date(d.getFullYear(), d.getMonth(), 0))];
    case 'jahr': return [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`];
    default: return [r.from, r.to >= r.from ? r.to : r.from];
  }
}
const PRESETS = { woche: 'Diese Woche', vorwoche: 'Letzte Woche', monat: 'Dieser Monat', vormonat: 'Letzter Monat', jahr: 'Dieses Jahr', custom: 'Eigener Zeitraum' };
RENDER.auszug = () => {
  topbar();
  const [from, to] = repRange(), now = Date.now(), st = rangeStats(from, to, now);
  const spec = {}; for (const k of days(from, to)) { const s = specialOf(k); if (s) spec[s.type] = (spec[s.type] || 0) + (s.half ? .5 : 1); }
  $('v-auszug').innerHTML = `<div class="card">
      <label style="margin-top:0">Zeitraum</label><select id="rPreset">${Object.entries(PRESETS).map(([k, n]) => `<option value="${k}" ${k === ui.rep.preset ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <div class="inline"><div><label>Von</label><input type="date" id="rFrom" value="${from}"></div><div><label>Bis</label><input type="date" id="rTo" value="${to}"></div></div></div>
    ${statsCard(st)}
    <div class="card"><div class="row"><span>Arbeitstage</span><b>${st.workdays}</b></div><div class="row"><span>Pausen</span><b>${dur(st.brk)}</b></div>
      ${Object.entries(spec).map(([t, n]) => `<div class="row"><span>${SPECIAL[t].icon} ${SPECIAL[t].name}</span><b>${n} Tage</b></div>`).join('')}
      <div class="row"><span>Stundenkonto am ${shortDate(to < todayKey() ? to : todayKey())}</span><b class="${cls(balanceUntil(to, now))}">${dur(balanceUntil(to, now), true)}</b></div></div>
    ${earnCard(from, to, 0, now)}
    <div class="btns"><button class="primary" onclick="exportReport()">${ic('doc')} Bericht teilen</button><button onclick="exportCSV()">${ic('table')} CSV (Excel)</button></div>
    <p class="muted">Der Bericht ist eine HTML-Datei – im Browser öffnen und über „Drucken“ als PDF speichern.</p>`;
  $('rPreset').onchange = ev => { ui.rep.preset = ev.target.value; render(); };
  const custom = () => { ui.rep = { preset: 'custom', from: $('rFrom').value, to: $('rTo').value }; render(); };
  $('rFrom').onchange = custom; $('rTo').onchange = custom;
};
function reportRows(from, to) {
  const now = Date.now(), rows = [];
  for (const k of days(from, to)) {
    const l = entriesOf(k), sp = specialOf(k), hol = holidayOf(k), s = sollOf(k);
    if (!l.length && !sp && !hol && !s) continue;
    const n = netOf(k, now), b = brkOf(k, now);
    rows.push({ k, l, sp, hol, s, n, b,
      start: l.length ? hm(l[0].start) : '', end: l.length ? (l[l.length - 1].end ? hm(l[l.length - 1].end) : 'läuft') : '',
      tags: [...new Set(l.flatMap(e => e.tags))].map(id => db.tags.find(t => t.id === id)?.name).filter(Boolean).join(', '),
      note: [sp ? SPECIAL[sp.type].name + (sp.half ? ' (½)' : '') : '', hol || '', ...l.map(e => e.note).filter(Boolean)].filter(Boolean).join(' · ') });
  }
  return rows;
}
function exportCSV() {
  const [from, to] = repRange(), num = ms => (ms / H).toFixed(2).replace('.', ',');
  const pay = !!db.settings.pay.wage, money = n => n.toFixed(2).replace('.', ',');
  const out = [['Datum','Wochentag','Beginn','Ende','Pause (Std)','Arbeitszeit (Std)','Arbeitszeit','Soll (Std)','Saldo (Std)','Besonderes / Notiz','Tags', ...(pay ? ['Verdienst (€)'] : [])]];
  // Freitext darf in Excel nicht als Formel ausgeführt werden (=, +, -, @ am Anfang)
  const txt = v => /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
  for (const r of reportRows(from, to)) out.push([parseKey(r.k).toLocaleDateString('de-DE'), WD[parseKey(r.k).getDay()], r.start, r.end, num(r.b), num(r.n), dur(r.n), num(r.s), num(r.n - r.s), txt(r.note), txt(r.tags), ...(pay ? [money(earnOf(r.k).total)] : [])]);
  const st = rangeStats(from, to);
  out.push([], ['Summe Ist', '', '', '', num(st.brk), num(st.ist), dur(st.ist), num(st.soll), num(st.ist - st.soll), '', '', ...(pay ? [money(rangeEarn(from, to).total)] : [])]);
  const csv = '﻿' + out.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  saveFile(`Arbeitszeiten_${from}_bis_${to}.csv`, csv, 'text/csv').catch(e => toast('Export fehlgeschlagen: ' + e.message));
}
function exportReport() {
  const [from, to] = repRange(), st = rangeStats(from, to), now = Date.now();
  const rows = reportRows(from, to).map(r => `<tr><td>${shortDate(r.k)}</td><td>${r.start}</td><td>${r.end}</td><td>${dur(r.b)}</td><td><b>${dur(r.n)}</b></td><td>${dur(r.s)}</td><td class="${r.n - r.s < 0 ? 'neg' : ''}">${dur(r.n - r.s, true)}</td><td>${esc(r.note)}${r.tags ? ' <i>' + esc(r.tags) + '</i>' : ''}</td></tr>`).join('');
  const html = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Arbeitszeiten ${from} bis ${to}</title>
<style>body{font-family:system-ui,Segoe UI,Roboto,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}p{color:#555;margin:0 0 16px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left}th{background:#f1f5f5}
.sum{display:flex;gap:24px;margin:16px 0}.sum div{font-size:13px;color:#555}.sum b{display:block;font-size:18px;color:#111}.neg{color:#c00}</style>
<h1>Arbeitszeiten</h1><p>${parseKey(from).toLocaleDateString('de-DE')} – ${parseKey(to).toLocaleDateString('de-DE')} · erstellt am ${new Date().toLocaleDateString('de-DE')}</p>
<div class="sum"><div>Ist<b>${dur(st.ist)}</b></div><div>Soll<b>${dur(st.soll)}</b></div><div>Saldo<b>${dur(st.saldo, true)}</b></div><div>Pausen<b>${dur(st.brk)}</b></div><div>Stundenkonto<b>${dur(balanceUntil(to, now), true)}</b></div>${db.settings.pay.wage ? `<div>Verdienst (brutto, geschätzt)<b>${eur(rangeEarn(from, to, now).total)}</b></div>` : ''}</div>
<table><thead><tr><th>Tag</th><th>Beginn</th><th>Ende</th><th>Pause</th><th>Arbeit</th><th>Soll</th><th>Saldo</th><th>Bemerkung</th></tr></thead><tbody>${rows}</tbody></table></html>`;
  saveFile(`Arbeitszeiten_${from}_bis_${to}.html`, html, 'text/html').catch(e => toast('Export fehlgeschlagen: ' + e.message));
}

// ================= Papierkorb =================
RENDER.papierkorb = () => {
  topbar();
  const list = [...db.trash].sort((a, b) => b.at - a.at);
  $('v-papierkorb').innerHTML = `<div class="card"><p class="muted" style="margin-top:0">Gelöschte Einträge und besondere Tage bleiben hier 30 Tage, dann werden sie endgültig entfernt.</p>
    ${list.map(t => {
      const i = t.item, txt = t.kind === 'entry' ? `${shortDate(dateKey(i.start))} ${hm(i.start)}–${i.end ? hm(i.end) : '…'} · ${dur(calc(i).net)}` : `${SPECIAL[i.type].icon} ${shortDate(i.date)} ${SPECIAL[i.type].name}`;
      return `<div class="row"><div>${txt}<div class="muted">gelöscht am ${new Date(t.at).toLocaleDateString('de-DE')}</div></div><button class="small" onclick="restoreTrash('${t.id}')">Wiederherstellen</button></div>`;
    }).join('') || '<div class="empty">Der Papierkorb ist leer</div>'}
    ${list.length ? '<div class="btns" style="margin-top:12px"><button class="danger full" onclick="emptyTrash()">Papierkorb leeren</button></div>' : ''}</div>`;
};
function restoreTrash(id) {
  const t = db.trash.find(x => x.id === id); if (!t) return;
  if (t.kind === 'entry' && t.item.end == null && active()) { toast('Es läuft schon ein Eintrag – erst ausstempeln'); return; }
  db.trash = db.trash.filter(x => x.id !== id);
  if (t.kind === 'entry') db.entries.push(t.item);
  else { const old = db.specials.find(s => s.date === t.item.date); if (old) trashSpecial(old); db.specials.push(t.item); }
  save(); toast('Wiederhergestellt');
}
function emptyTrash() { if (!confirm('Papierkorb endgültig leeren?')) return; db.trash = []; save(); }

// ================= Einstellungen =================
RENDER.settings = () => {
  topbar();
  const s = db.settings, c = schedOf(todayKey());
  $('v-settings').innerHTML = `
    <div class="card"><h3>Arbeitszeit</h3>
      <label>Sollzeit angeben</label>
      ${c !== s ? `<p class="muted" style="margin:-4px 0 8px">Gilt seit ${parseKey(c.from).toLocaleDateString('de-DE')} – frühere Zeiträume unter „Änderungen“.</p>` : ''}
      <div class="seg" style="margin:0"><button type="button" class="${c.sollMode !== 'week' ? 'on' : ''}" onclick="schedOf().sollMode='day';save()">pro Tag</button><button type="button" class="${c.sollMode === 'week' ? 'on' : ''}" onclick="schedOf().sollMode='week';save()">pro Woche</button></div>
      ${c.sollMode === 'week'
        ? `<label>Wochenstunden (z.B. 35, 40, 45)</label><input type="number" id="setWeekHours" step="0.5" min="0" max="100" value="${c.weekHours}">
           <p class="muted" style="margin:4px 0 0">= ${dur(dailyTarget())} pro Arbeitstag. Feiertage und Urlaub senken das Wochensoll automatisch.</p>`
        : `<label>Sollstunden pro Arbeitstag</label><input type="number" id="setTarget" step="0.25" min="0" max="24" value="${c.target}">
           <p class="muted" style="margin:4px 0 0">= ${dur(c.target * H * c.days.length)} pro Woche</p>`}
      <label>Arbeitstage</label><div class="weekdays">${[1,2,3,4,5,6,0].map(d => `<label><input type="checkbox" data-day="${d}" ${c.days.includes(d) ? 'checked' : ''}>${WD[d]}</label>`).join('')}</div>
      <label>Änderungen der Arbeitszeit (z.B. ab März nur noch 30 Std.)</label>
      ${schedListHTML()}
      <div class="btns" style="margin-top:8px"><button class="full" onclick="openSched()">+ Änderung ab Datum</button></div>
      <label>Stundenkonto</label>
      <div class="seg" style="margin:0"><button type="button" class="${s.balanceMode !== 'week' ? 'on' : ''}" onclick="db.settings.balanceMode='total';save()">fortlaufend</button><button type="button" class="${s.balanceMode === 'week' ? 'on' : ''}" onclick="db.settings.balanceMode='week';save()">jede Woche neu</button></div>
      <p class="muted" style="margin:4px 0 0">${s.balanceMode === 'week' ? 'Das Konto startet jeden Montag bei −Wochensoll und erreicht 0, sobald du dein Wochensoll geschafft hast.' : 'Über- und Minusstunden sammeln sich über alle Wochen und Monate.'}</p>
      <label class="check" style="margin-top:16px"><input type="checkbox" id="setAutoBreak" ${s.autoBreak ? 'checked' : ''}> Gesetzliche Mindestpause automatisch abziehen (30 Min. ab 6 Std., 45 Min. ab 9 Std.)</label>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="setPlanClamp" ${s.planClamp ? 'checked' : ''}> Mit Dienstplan rechnen wie die Zeiterfassung: vor Schichtbeginn gestempelt zählt erst ab Beginn, nach Schichtende nur bis Ende, volle Minuten</label>
      ${s.planClamp ? `<p class="muted" style="margin:4px 0 0">Schichten trägst du unter Woche → „Dienstplan“ ein. Tage ohne Plan werden wie gestempelt gerechnet.</p>` : ''}
      <label class="check" style="margin-top:12px"><input type="checkbox" id="setDecimal" ${s.decimalHours ? 'checked' : ''}> Stunden als Dezimalzahl anzeigen (7,50 statt 7:30 – wie auf der Stundenabrechnung)</label>
      ${s.balanceMode !== 'week' ? `<label>Startsaldo (Überstunden von vor der App, z.B. 2.5 oder -1)</label><input type="number" id="setStartBalance" step="0.25" value="${s.startBalance || 0}">` : ''}</div>
    <div class="card"><h3>Urlaub & Feiertage</h3>
      <div class="row click" onclick="go('urlaub')"><span class="il">${ic('sun')}Urlaub ${new Date().getFullYear()}</span><span class="muted">noch ${fmtDays(vacationSummary(new Date().getFullYear()).left)} von ${fmtDays(vacationSummary(new Date().getFullYear()).total)} Tagen ›</span></div>
      <div class="row click" onclick="go('feiertage')"><span class="il">${ic('flag')}Bundesland</span><span class="muted">${esc(BUNDESLAENDER[s.land])} ›</span></div>
      <label>Standard-Urlaubsanspruch für neue Jahre (Tage)</label><input type="number" id="setVacation" step="0.5" min="0" value="${s.vacation}"></div>
    <div class="card" id="payCard"><h3>Stundenlohn und Verdienst</h3>
      <label style="margin-top:0">Stundenlohn brutto in € (leer = aus)</label><input type="text" id="payWage" inputmode="decimal" value="${s.pay.wage ? String(s.pay.wage).replace('.', ',') : ''}" placeholder="z.B. 14,50">
      <div ${s.pay.wage ? '' : 'hidden'}>
        <label class="check" style="margin-top:12px"><input type="checkbox" id="payAbs" ${s.pay.paidAbsence ? 'checked' : ''}> Urlaub, Krankheit und Feiertage bezahlt (mit den Sollstunden des Tages)</label>
        <div class="inline"><div><label>Sonntagszuschlag %</label><input type="number" id="paySun" min="0" max="300" step="5" value="${s.pay.sunPct || 0}"></div>
          <div><label>Feiertagszuschlag %</label><input type="number" id="payHol" min="0" max="300" step="5" value="${s.pay.holPct || 0}"></div></div>
        <label>Verdienstgrenze pro Monat in € (z.B. Minijob, leer = keine)</label><input type="number" id="payLimit" step="1" min="0" value="${s.pay.limit || ''}">
        <p class="muted" style="margin:6px 0 0">Der Verdienst erscheint in Woche, Monat, Jahr und im Auszug – brutto und nur geschätzt, ohne Steuern und Abgaben.</p></div></div>
    <div class="card" id="remCard"><h3>Erinnerungen</h3>
      <label class="check"><input type="checkbox" id="remDaily" ${s.reminders.daily ? 'checked' : ''}> Täglich erinnern, die Zeit einzutragen</label>
      <div class="inline" ${s.reminders.daily ? '' : 'hidden'}><div><label>Uhrzeit</label><input type="time" id="remTime" value="${s.reminders.time}"></div></div>
      <div ${s.reminders.daily ? '' : 'hidden'}>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="remWork" ${s.reminders.onlyWorkdays ? 'checked' : ''}> Nur an Arbeitstagen (nicht an Wochenenden, Feiertagen, Urlaub)</label>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="remSkip" ${s.reminders.skipIfEntered ? 'checked' : ''}> Nicht erinnern, wenn der Tag schon eingetragen ist</label></div>
      <label class="check" style="margin-top:14px"><input type="checkbox" id="remOut" ${s.reminders.clockOut ? 'checked' : ''}> Ans Ausstempeln erinnern nach</label>
      <div ${s.reminders.clockOut ? '' : 'hidden'}><input type="number" id="remOutH" min="1" max="16" step="0.5" value="${s.reminders.clockOutHours}" style="width:90px"> <span class="muted">Stunden Arbeit</span></div>
      <label class="check" style="margin-top:14px"><input type="checkbox" id="remPause" ${s.reminders.pause ? 'checked' : ''}> Erinnern, wenn die Pause vorbei ist, nach</label>
      <div ${s.reminders.pause ? '' : 'hidden'}><input type="number" id="remPauseM" min="5" max="120" step="5" value="${s.reminders.pauseMin}" style="width:90px"> <span class="muted">Minuten</span></div>
      <div class="btns" style="margin-top:14px"><button class="full" onclick="testNotification()">Test-Benachrichtigung senden</button></div>
      <p class="muted" id="remInfo" style="margin-bottom:0"></p></div>
    <div class="card"><h3>Zettel-Scan & Fotos</h3>
      <label class="check"><input type="checkbox" id="setSavePhotos" ${s.savePhotos ? 'checked' : ''}> Fotos gescannter Zettel unter „Fotos“ aufbewahren</label>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="setCheckLaw" ${s.checkLaw ? 'checked' : ''}> Unter „Prüfen“ auch Arbeitszeitgesetz-Regeln anzeigen (Pausen, max. 10 Std., 11 Std. Ruhezeit)</label></div>
    <div class="card" id="bakCard"><h3>Backup</h3>
      <p class="muted" style="margin-top:0">Alle Daten bleiben nur auf deinem Handy. Das automatische Backup legt Kopien im Ordner <b>Dokumente/Stempeluhr</b> ab – die bleiben auch erhalten, wenn du die App deinstallierst oder das Handy zurücksetzt (dann Ordner vorher auf PC/Cloud kopieren). Fotos sind nicht im Backup. Die Dateien sind nicht verschlüsselt – auf Android 10 und älter können andere Apps mit Speicherzugriff sie lesen.</p>
      <label>Automatisches Backup</label>
      <select id="bakMode">${[['off', 'aus'], ['daily', 'täglich'], ['weekly', 'wöchentlich']].map(([v, n]) => `<option value="${v}" ${s.backup.mode === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <div ${s.backup.mode === 'off' ? 'hidden' : ''}><label>Wie viele Backups behalten</label><input type="number" id="bakKeep" min="1" max="100" step="1" value="${s.backup.keep}" style="width:90px"></div>
      <p class="muted" id="bakInfo" style="margin-bottom:0">${backupInfo()}</p>
      <div class="btns" style="margin-top:12px"><button onclick="autoBackup(true)">Jetzt sichern</button><button onclick="listAutoBackups()">Wiederherstellen</button></div>
      <div id="bakList"></div>
      <label style="margin-top:16px">Manuell</label>
      <div class="btns"><button onclick="exportBackup()">Backup teilen / speichern</button><button onclick="$('importFile').click()">Backup-Datei laden</button>
        <button onclick="go('tags')">Tags verwalten</button><button onclick="go('papierkorb')">Papierkorb</button>
        <button class="danger full" onclick="wipeAll()">Alle Daten löschen</button></div></div>
    <div class="card"><h3>App</h3><p class="muted">${window.APP_BUILD ? `Version 1.${APP_BUILD} (Build ${APP_BUILD})` : 'Entwicklerversion'}</p>
      <label class="check"><input type="checkbox" id="setAutoUpdate" ${s.autoUpdate ? 'checked' : ''}> Beim Start automatisch nach Updates suchen</label>
      <div class="btns" style="margin-top:12px"><button class="full" onclick="checkUpdate(true)">Nach Updates suchen</button></div></div>`;
  showRemInfo();
};
$('v-settings').addEventListener('change', async ev => {
  const s = db.settings, r = s.reminders, num = (id, f) => $(id) ? (parseFloat($(id).value) || 0) : f;
  const c = schedOf(todayKey()), today = todayKey();
  const sollOld = { sollMode: c.sollMode, target: c.target, weekHours: c.weekHours, days: [...c.days] };
  if ($('setTarget')) c.target = num('setTarget', c.target);
  if ($('setWeekHours')) c.weekHours = num('setWeekHours', c.weekHours);
  if ($('setStartBalance')) s.startBalance = num('setStartBalance', s.startBalance);
  s.autoBreak = $('setAutoBreak').checked;
  s.planClamp = $('setPlanClamp').checked; s.decimalHours = $('setDecimal').checked;
  s.vacation = num('setVacation', s.vacation);
  s.savePhotos = $('setSavePhotos').checked;
  s.checkLaw = $('setCheckLaw').checked;
  s.autoUpdate = $('setAutoUpdate').checked;
  const hadBak = s.backup.mode;
  s.backup.mode = $('bakMode').value; s.backup.keep = Math.max(1, Math.min(100, Math.round(num('bakKeep', 14)) || 14));
  if (hadBak === 'off' && s.backup.mode !== 'off') setTimeout(() => autoBackup(true), 300);
  const hadWage = !!s.pay.wage;
  Object.assign(s.pay, { wage: Math.max(0, parseNum($('payWage').value)), paidAbsence: $('payAbs').checked,
    sunPct: num('paySun', 0), holPct: num('payHol', 0), limit: num('payLimit', 0) });
  c.days = [...document.querySelectorAll('#v-settings [data-day]:checked')].map(i => +i.dataset.day);
  // Grundmodell mit vorhandener Historie geändert: sonst würde das ganze Stundenkonto still rückwirkend neu berechnet
  const sollChanged = c.target !== sollOld.target || c.weekHours !== sollOld.weekHours || c.days.join() !== sollOld.days.join();
  if (sollChanged && c === db.settings && idx().first && idx().first < today
    && confirm('Arbeitszeit geändert. Ab heute gelten lassen?\n\nOK = ab heute (frühere Tage behalten ihr Soll)\nAbbrechen = rückwirkend für alle Tage')) {
    db.schedules.push({ id: uid(), from: today, sollMode: c.sollMode, target: c.target, weekHours: c.weekHours, days: [...c.days] });
    db.schedules.sort((a, b) => a.from < b.from ? -1 : 1);
    Object.assign(c, sollOld);
  }
  const wantNotif = (!r.daily && $('remDaily').checked) || (!r.clockOut && $('remOut').checked) || (!r.pause && $('remPause').checked);
  Object.assign(r, { daily: $('remDaily').checked, time: $('remTime').value || '18:00', onlyWorkdays: $('remWork').checked, skipIfEntered: $('remSkip').checked,
    clockOut: $('remOut').checked, clockOutHours: num('remOutH', 9) || 9, pause: $('remPause').checked, pauseMin: num('remPauseM', 30) || 30 });
  if (wantNotif && !(await ensureNotifPermission())) toast('Benachrichtigungen sind nicht erlaubt – bitte in den Android-Einstellungen der App freigeben');
  else toast('Gespeichert');
  // Felder, die andere Felder ein-/ausblenden, neu zeichnen
  const rerender = ['remDaily', 'remOut', 'remPause', 'setWeekHours', 'setTarget', 'setPlanClamp', 'setDecimal'].includes(ev.target.id) || ev.target.dataset.day != null || hadWage !== !!s.pay.wage || hadBak !== s.backup.mode;
  save(rerender);
});

// ================= Arbeitszeit-Änderungen =================
function schedListHTML() {
  const L = db.schedules, today = todayKey();
  if (!L.length) return '<p class="muted" style="margin:4px 0 0">Keine – die Einstellungen oben gelten für alle Tage.</p>';
  const fmt = k => parseKey(k).toLocaleDateString('de-DE');
  const rows = [{ c: db.settings, label: `bis ${fmt(addDays(L[0].from, -1))}` }, ...L.map(c => ({ c, label: `ab ${fmt(c.from)}` }))];
  const cur = schedOf(today);
  return rows.map(({ c, label }) => `<div class="row click" onclick="openSched('${c.id || 'base'}')"><div><b>${label}</b>${c === cur ? ' <span class="chip" style="font-size:12px">aktuell</span>' : c.from > today ? ' <span class="muted">geplant</span>' : ''}<div class="muted">${schedText(c)}</div></div><span class="muted">✎</span></div>`).join('');
}
let schedEditing = null;
function openSched(id) {
  const c = id === 'base' ? db.settings : id ? db.schedules.find(x => x.id === id) : { ...schedOf(todayKey()), id: null, from: '' };
  schedEditing = id || null;
  $('schedTitle').textContent = id ? 'Arbeitszeit bearbeiten' : 'Arbeitszeit ändern ab …';
  $('schFromWrap').hidden = id === 'base';
  $('schFrom').value = c.from || dateKey(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1));
  $('schMode').value = c.sollMode === 'week' ? 'week' : 'day';
  $('schHours').value = c.sollMode === 'week' ? c.weekHours : c.target;
  $('schDays').innerHTML = [1,2,3,4,5,6,0].map(d => `<label><input type="checkbox" data-sday="${d}" ${c.days.includes(d) ? 'checked' : ''}>${WD[d]}</label>`).join('');
  $('schDelete').hidden = !id || id === 'base';
  $('schHint').textContent = id === 'base' ? 'Das Grundmodell gilt für alle Tage vor der ersten Änderung.' : 'Gilt ab diesem Tag, bis zur nächsten Änderung. Frühere Tage behalten ihr altes Soll.';
  $('schedDlg').showModal();
}
$('schMode').onchange = () => { $('schHours').value = $('schMode').value === 'week' ? 40 : 8; };
$('schedForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const hours = parseNum($('schHours').value), mode = $('schMode').value;
  const data = { sollMode: mode, days: [...document.querySelectorAll('#schDays [data-sday]:checked')].map(i => +i.dataset.sday) };
  if (mode === 'week') data.weekHours = hours; else data.target = hours;
  if (schedEditing === 'base') Object.assign(db.settings, data);
  else {
    const from = $('schFrom').value; if (!from) { toast('Bitte ein Datum wählen'); return; }
    const clash = db.schedules.find(x => x.from === from && x.id !== schedEditing);
    if (clash) { toast('Ab diesem Tag gibt es schon eine Änderung'); return; }
    const old = schedEditing ? db.schedules.find(x => x.id === schedEditing) : null;
    const base = old || schedOf(from);
    const item = { weekHours: base.weekHours, target: base.target, ...(old || {}), ...data, from, id: old?.id || uid() };
    db.schedules = [...db.schedules.filter(x => x.id !== item.id), item].sort((a, b) => a.from < b.from ? -1 : 1);
  }
  $('schedDlg').close(); save(); toast('Gespeichert');
});
$('schDelete').onclick = () => {
  if (!confirm('Diese Änderung löschen? Ab dem Datum gilt dann wieder das vorherige Modell.')) return;
  db.schedules = db.schedules.filter(x => x.id !== schedEditing); $('schedDlg').close(); save(); toast('Gelöscht');
};

// ================= Dienstplan =================
let planWeek = null;
function planRowsHTML(from, src) {
  return [...days(from, addDays(from, 6))].map((k, i) => { const p = db.plans[src ? addDays(src, i) : k];
    return `<div class="breakrow" data-k="${k}"><span style="width:76px">${shortDate(k)}</span><input type="time" value="${p?.from || ''}"><span>–</span><input type="time" value="${p?.to || ''}"></div>`; }).join('');
}
function openPlan(monday) {
  planWeek = monday;
  $('planTitle').textContent = `Dienstplan KW ${isoWeek(parseKey(monday))}`;
  $('planRows').innerHTML = planRowsHTML(monday);
  $('planDlg').showModal();
}
$('planCopy').onclick = () => { $('planRows').innerHTML = planRowsHTML(planWeek, addDays(planWeek, -7)); };
$('planForm').addEventListener('submit', ev => {
  ev.preventDefault();
  for (const r of $('planRows').querySelectorAll('[data-k]')) {
    const [a, b] = r.querySelectorAll('input'), k = r.dataset.k;
    if (a.value && b.value) db.plans[k] = { from: a.value, to: b.value }; else delete db.plans[k];
  }
  $('planDlg').close(); save(); toast('Dienstplan gespeichert');
});

// ================= Eintrag bearbeiten =================
let editingId = null, editTags = [];
function addBreakRow(s = '', e = '') {
  const div = document.createElement('div'); div.className = 'breakrow';
  div.innerHTML = `<input type="time" value="${s}"><span>–</span><input type="time" value="${e}"><button type="button">✕</button>`;
  div.querySelector('button').onclick = () => div.remove();
  $('eBreaks').appendChild(div);
}
$('eAddBreak').onclick = () => addBreakRow();
function drawEditTags() {
  $('eTags').innerHTML = (db.tags.map(t => `<button type="button" class="chip ${editTags.includes(t.id) ? 'on' : ''}" style="background:${t.color}${editTags.includes(t.id) ? '55' : '22'};color:${t.color};border:0;font-size:14px;padding:6px 12px" data-t="${t.id}">${esc(t.name)}</button>`).join(' ')
    || '<span class="muted">Noch keine Tags – </span>') + ` <button type="button" class="ghost small" onclick="$('editDlg').close();go('tags')">Tags verwalten</button>`;
  $('eTags').querySelectorAll('[data-t]').forEach(b => b.onclick = () => { const id = b.dataset.t; editTags = editTags.includes(id) ? editTags.filter(x => x !== id) : [...editTags, id]; drawEditTags(); });
}
function openEdit(id, key) {
  editingId = id;
  const e = id ? db.entries.find(x => x.id === id) : null;
  editTags = e ? [...e.tags] : [];
  $('editTitle').textContent = e ? 'Eintrag bearbeiten' : 'Eintrag hinzufügen';
  $('eDate').value = e ? dateKey(e.start) : key;
  $('eStart').value = e ? hm(e.start) : '08:00';
  $('eEnd').value = e ? (e.end ? hm(e.end) : '') : '16:30';
  $('eNote').value = e?.note || '';
  $('eBreaks').innerHTML = '';
  if (e) e.breaks.forEach(b => addBreakRow(hm(b.start), b.end ? hm(b.end) : '')); else addBreakRow('12:00', '12:30');
  $('eDelete').hidden = !e;
  drawEditTags();
  $('editDlg').showModal();
}
$('editForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const key = $('eDate').value, start = fromKeyTime(key, $('eStart').value), endV = $('eEnd').value;
  // Uhrzeit vor Beginn = Folgetag; über den Kalendertag rechnen, nicht +24 h (Zeitumstellung)
  const at = v => { const t = fromKeyTime(key, v); return t < start ? fromKeyTime(addDays(key, 1), v) : t; };
  const end = endV ? at(endV) : null;
  if (end == null && db.entries.some(x => x.end == null && x.id !== editingId)) { toast('Es läuft schon ein anderer Eintrag'); return; }
  const breaks = [];
  for (const r of $('eBreaks').querySelectorAll('.breakrow')) {
    const [a, b] = r.querySelectorAll('input'); if (!a.value) continue;
    const bs = at(a.value), be = b.value ? at(b.value) : null;
    if (be != null && be < bs) { toast('Pausenende liegt vor Pausenbeginn'); return; }
    if (be == null && end != null) { toast('Pause braucht ein Ende'); return; }
    breaks.push({ start: bs, end: be });
  }
  breaks.sort((x, y) => x.start - y.start);
  const data = { start, end, breaks, note: $('eNote').value.trim(), tags: editTags };
  const old = editingId && db.entries.find(x => x.id === editingId);
  if (old) Object.assign(old, data); else db.entries.push({ id: uid(), ...data }); // Eintrag inzwischen gelöscht (z.B. per Scan ersetzt) → neu anlegen
  $('editDlg').close(); ui.date = key; save(); toast('Gespeichert');
});
$('eDelete').onclick = () => {
  const e = db.entries.find(x => x.id === editingId); if (!e) return;
  trashEntry(e); $('editDlg').close(); save(); toast('In den Papierkorb verschoben');
};
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

// ================= Zettel-Scan =================
let scanDays = [], scanBlob = null;
function scanPick(camera) {
  if (!window.Capacitor?.isNativePlatform?.()) { toast('Scannen geht nur in der installierten App'); return; }
  $(camera ? 'scanCam' : 'scanGal').click();
}
async function scanFile(file) {
  const { Filesystem, TextRecognition } = window.Capacitor.Plugins;
  toast('Zettel wird gelesen …');
  const { base64, blob } = await prepImage(file);
  scanBlob = blob;
  const { uri } = await Filesystem.writeFile({ path: 'scan.jpg', data: base64, directory: 'CACHE' });
  const res = await TextRecognition.processImage({ path: uri });
  const rows = ocrRows(res);
  $('scanRaw').textContent = rows.join('\n');
  scanDays = markScan(parseTimesheet(rows));
  showScan();
}
function markScan(list) {
  return list.map(d => {
    const existing = entriesOf(d.key), exNet = existing.reduce((s, e) => s + calc(e).net, 0), running = existing.some(e => e.end == null);
    let status, checked;
    if (!existing.length) { status = 'neu'; checked = true; }
    else if (running) { status = 'läuft noch ein Eintrag – wird nicht ersetzt'; checked = false; }
    else if (Math.abs(exNet - d.net) < 2 * M && Math.abs(existing[0].start - d.segments[0].start) < 2 * M) { status = 'schon vorhanden'; checked = false; }
    else { status = `ersetzt vorhandene ${dur(exNet)}`; checked = true; }
    return { ...d, status, checked, running };
  });
}
// Monatsbericht des Arbeitgebers (PDF) einlesen – Stempelzeiten und Dienstplan
async function azbFile(file) {
  toast('Abrechnung wird gelesen …');
  const pdfjs = await import('./vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.js';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0 }).promise;
  const tokens = [];
  for (let p = 1; p <= doc.numPages; p++) tokens.push(...(await (await doc.getPage(p)).getTextContent()).items.map(i => i.str).filter(x => x.trim()));
  $('scanRaw').textContent = tokens.join(' | ');
  scanBlob = null;
  scanDays = markScan(parseAzb(tokens));
  if (scanDays.some(d => d.plan) && !db.settings.planClamp && confirm('Die Abrechnung enthält deinen Dienstplan. Auch so rechnen wie dein Arbeitgeber (vor Schichtbeginn zählt nicht, Stunden als Dezimalzahl)?')) {
    db.settings.planClamp = db.settings.decimalHours = db.settings.autoBreak = true;
  }
  showScan();
}
function showScan() {
  $('scanInfo').textContent = scanDays.length
    ? 'Haken = wird übernommen.' + (scanDays.some(d => d.paid != null) ? ' Gebucht werden deine echten Stempelzeiten; „Abrechnung“ zeigt die Stunden laut Arbeitgeber.' : scanDays.some(d => d.suspicious) ? ' Gelb markierte Tage bitte prüfen – die Summe passt nicht zum Zettel.' : ' Alle Tagessummen stimmen mit dem Zettel überein ✓')
    : 'Keine Arbeitszeiten erkannt. Tipp: Zettel flach hinlegen, gutes Licht, ganz im Bild.';
  $('scanList').innerHTML = scanDays.map((d, i) => `<label class="row check" style="margin:0;${d.suspicious ? 'background:rgba(217,119,6,.15);border-radius:8px;padding:10px 6px' : ''}">
      <input type="checkbox" data-i="${i}" ${d.checked ? 'checked' : ''} ${d.running ? 'disabled' : ''}>
      <div style="flex:1"><b>${shortDate(d.key)}</b> <span class="t">${d.paid != null ? 'gestempelt ' : ''}${dur(d.net)}</span>${d.paid != null ? ` <span class="chip">Abrechnung ${d.paid.toFixed(2).replace('.', ',')}</span>` : ''}${d.plan ? ` <span class="muted">${ic('plan')} ${fmtPlan(d.plan)}</span>` : ''}${d.suspicious ? ` <span class="chip">Zettel: ${dur(d.printedNet)}</span>` : ''}
      <div class="muted">${d.segments.map(s => `${hm(s.start)}–${hm(s.end)}`).join(', ')}</div><div class="muted">${d.status}</div></div></label>`).join('');
  $('scanOk').disabled = !scanDays.length;
  $('scanDlg').showModal();
}
$('scanList').addEventListener('change', ev => { const i = ev.target.dataset.i; if (i != null) scanDays[i].checked = ev.target.checked; });
$('scanForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const sel = scanDays.filter(d => d.checked && !d.running);
  for (const d of sel) {
    entriesOf(d.key).forEach(trashEntry);
    db.entries.push({ id: uid(), tags: [], ...dayToEntry(d), ...(d.paid != null ? { note: 'Abrechnung' } : {}) });
    if (d.plan) db.plans[d.key] = d.plan;
  }
  $('scanDlg').close();
  if (sel.length) ui.date = sel[sel.length - 1].key;
  save();
  if (scanBlob && db.settings.savePhotos && scanDays.length) { try { await storePhoto(scanBlob, scanDays[scanDays.length - 1].key, 'Stundenzettel'); render(); } catch (e) {} }
  toast(sel.length ? `${sel.length} Tag(e) übernommen` : 'Nichts übernommen');
  if (sel.length && ui.view !== 'tag') go('tag');
});
$('azbFile').addEventListener('change', ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (f) azbFile(f).catch(e => toast('Abrechnung nicht lesbar: ' + (e.message || e)));
});
for (const id of ['scanCam', 'scanGal']) $(id).addEventListener('change', ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (f) scanFile(f).catch(e => toast('Scan fehlgeschlagen: ' + (e.message || e)));
});

// ================= Dateien teilen / Backup =================
async function saveFile(name, text, mime) {
  const C = window.Capacitor;
  if (C?.isNativePlatform?.()) {
    const { Filesystem, Share } = C.Plugins;
    const r = await Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
    await Share.share({ title: name, url: r.uri, dialogTitle: 'Datei speichern / teilen' });
    return;
  }
  const file = new File([text], name, { type: mime });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function shareText(text) {
  const C = window.Capacitor;
  try {
    if (C?.isNativePlatform?.()) await C.Plugins.Share.share({ text, dialogTitle: 'Teilen' });
    else if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast('In die Zwischenablage kopiert'); }
  } catch (e) {}
}
function exportBackup() { saveFile(`Stempeluhr_Backup_${todayKey()}.json`, JSON.stringify(db, null, 1), 'application/json').catch(e => toast('Backup fehlgeschlagen: ' + e.message)); }
$('importFile').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.entries)) throw new Error('Keine gültige Backup-Datei');
    if (!confirm(`Backup mit ${d.entries.length} Einträgen laden? Aktuelle Daten werden ersetzt.`)) return;
    if (!(await safetyBackup())) return;
    applyBackup(d);
  } catch (e) { toast('Fehler: ' + e.message); }
});
async function wipeAll() {
  if (!confirm('Wirklich ALLE Einträge löschen?') || !confirm('Sicher? Das kann nicht rückgängig gemacht werden.')) return;
  if (FS()) await autoBackup(true); // letzte Kopie in Dokumente/Stempeluhr, falls es doch ein Versehen war
  localStorage.removeItem(KEY); db = load(); save(); toast('Alles gelöscht');
}

// ================= Automatisches Backup (Dokumente/Stempeluhr) =================
const BAK_DIR = 'Stempeluhr', BAK_META = 'stempeluhr.backup';
const FS = () => native() ? window.Capacitor.Plugins.Filesystem : null;
function bakMeta() { try { return JSON.parse(localStorage.getItem(BAK_META)) || {}; } catch (e) { return {}; } }
function hashStr(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = (h * 33 ^ str.charCodeAt(i)) >>> 0; return h.toString(36) + str.length; }
function backupInfo() {
  const m = bakMeta();
  if (!native()) return 'Automatisches Backup läuft nur in der installierten App.';
  if (m.error) return ic('alert') + ' Letztes Backup fehlgeschlagen: ' + esc(m.error);
  return m.last ? `Letztes Backup: ${new Date(m.last).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} · ${esc(m.file || '')}` : 'Noch kein automatisches Backup.';
}
async function bakPermission(ask) {
  const fs = FS(); if (!fs) return false;
  try { let p = await fs.checkPermissions(); if (p.publicStorage !== 'granted' && ask) p = await fs.requestPermissions(); return p.publicStorage === 'granted'; }
  catch (e) { return true; } // ab Android 11 nicht nötig
}
let _bakRunning = false;
async function autoBackup(manual = false) {
  const fs = FS(), b = db.settings.backup;
  if (!fs) { if (manual) toast('Geht nur in der installierten App – nutze „Backup teilen / speichern“'); return false; }
  if (!manual && (_bakRunning || b.mode === 'off')) return false;
  for (let i = 0; _bakRunning && i < 50; i++) await new Promise(r => setTimeout(r, 100)); // manuell: laufendes Backup abwarten
  if (_bakRunning) return false;
  const json = JSON.stringify(db), hash = hashStr(json), m = bakMeta(), now = Date.now();
  if (!manual) {
    if (m.hash === hash) return; // nichts geändert
    if (m.last && (b.mode === 'weekly' ? now - m.last < 7 * DAY : dateKey(m.last) === todayKey())) return;
  }
  _bakRunning = true;
  try {
    if (!(await bakPermission(manual))) throw new Error('Speicher-Zugriff nicht erlaubt');
    const d = new Date(now), file = `Stempeluhr_Auto_${todayKey()}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
    await fs.writeFile({ path: `${BAK_DIR}/${file}`, data: json, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true });
    localStorage.setItem(BAK_META, JSON.stringify({ last: now, hash, file }));
    await pruneBackups().catch(() => {});
    if (manual) toast('Backup gespeichert in Dokumente/Stempeluhr');
    return true;
  } catch (e) {
    localStorage.setItem(BAK_META, JSON.stringify({ ...m, error: e.message || String(e) }));
    if (manual) toast('Backup fehlgeschlagen: ' + (e.message || e));
    return false;
  } finally {
    _bakRunning = false;
    if ($('bakInfo')) $('bakInfo').innerHTML = backupInfo();
  }
}
async function autoBackupFiles() {
  const r = await FS().readdir({ path: BAK_DIR, directory: 'DOCUMENTS' });
  return r.files.map(f => typeof f === 'string' ? f : f.name).filter(n => /^Stempeluhr_Auto_.*\.json$/.test(n)).sort().reverse();
}
async function pruneBackups() {
  const files = await autoBackupFiles();
  for (const f of files.slice(db.settings.backup.keep)) await FS().deleteFile({ path: `${BAK_DIR}/${f}`, directory: 'DOCUMENTS' });
}
async function listAutoBackups() {
  const el = $('bakList');
  if (!FS()) { toast('Geht nur in der installierten App – nutze „Backup-Datei laden“'); return; }
  let files = [];
  try { files = await autoBackupFiles(); } catch (e) {}
  el.innerHTML = `<div style="margin-top:12px">${files.map(f => {
    const m = f.match(/(\d{4}-\d\d-\d\d)_(\d\d)(\d\d)/);
    return `<div class="row"><span>${m ? `${shortDate(m[1])} ${m[1].slice(0, 4)}, ${m[2]}:${m[3]}` : esc(f)}</span><button class="small" data-bak="${esc(f)}" onclick="restoreAutoBackup(this.dataset.bak)">Laden</button></div>`;
  }).join('') || '<p class="muted">Keine automatischen Backups gefunden.</p>'}
    <p class="muted">Nach einer Neuinstallation sieht die App ältere Backups nicht mehr – dann „Backup-Datei laden“ tippen und die Datei unter Dokumente/Stempeluhr auswählen.</p></div>`;
}
async function restoreAutoBackup(file) {
  try {
    const r = await FS().readFile({ path: `${BAK_DIR}/${file}`, directory: 'DOCUMENTS', encoding: 'utf8' });
    const d = JSON.parse(r.data);
    if (!Array.isArray(d.entries)) throw new Error('Keine gültige Backup-Datei');
    if (!confirm(`Backup vom ${file.slice(16, 26)} mit ${d.entries.length} Einträgen laden? Aktuelle Daten werden ersetzt (vorher wird noch ein Backup gemacht).`)) return;
    if (!(await safetyBackup())) return;
    applyBackup(d);
  } catch (e) { toast('Fehler: ' + (e.message || e)); }
}

// ================= Updates =================
const REPO = 'Barry2040/stempeluhr';
async function checkUpdate(manual) {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error(r.status === 404 ? 'Keine Releases gefunden' : 'GitHub antwortet nicht (' + r.status + ')');
    const rel = await r.json();
    const latest = parseInt(String(rel.tag_name).replace(/\D/g, ''), 10) || 0;
    const apk = (rel.assets || []).find(a => a.name.endsWith('.apk'));
    if (apk && latest > (window.APP_BUILD || 0) && (manual || latest > (db.settings.skipBuild || 0))) {
      if (confirm(`Update verfügbar: Build ${latest}\n${rel.body || ''}\n\nJetzt herunterladen? Danach die Datei öffnen und „Installieren“ tippen – deine Daten bleiben erhalten.`)) location.href = apk.browser_download_url;
      else { db.settings.skipBuild = latest; save(false); if (!manual) toast('Update später – unter Einstellungen → „Nach Updates suchen“'); }
    } else if (manual) toast('Du hast die neueste Version');
  } catch (e) { if (manual) toast('Update-Prüfung fehlgeschlagen: ' + e.message); }
}

// ================= Erinnerungen (lokale Benachrichtigungen) =================
const native = () => !!window.Capacitor?.isNativePlatform?.();
const LN = () => native() ? window.Capacitor.Plugins.LocalNotifications : null;
async function ensureNotifPermission() {
  const p = LN(); if (!p) return true; // im Browser nichts zu tun
  try { let s = await p.checkPermissions(); if (s.display !== 'granted') s = await p.requestPermissions(); return s.display === 'granted'; }
  catch (e) { return false; }
}
let _remTimer = null;
function scheduleReminders() { clearTimeout(_remTimer); _remTimer = setTimeout(() => doScheduleReminders().catch(e => console.warn('Erinnerungen:', e)), 400); }
// Plant die nächsten 30 Tage einzeln, damit Tage mit Einträgen, Urlaub oder Feiertag übersprungen werden können.
function plannedReminders(now = Date.now()) {
  const r = db.settings.reminders, list = [];
  if (r.daily) {
    const [h, m] = (r.time || '18:00').split(':').map(Number);
    for (let i = 0; i < 30; i++) {
      const k = addDays(todayKey(), i), d = parseKey(k); d.setHours(h, m, 0, 0);
      if (d.getTime() <= now + 30000) continue;
      const l = entriesOf(k);
      if (r.onlyWorkdays && sollOf(k) === 0) continue;
      if (r.skipIfEntered && l.length && l.every(e => e.end != null)) continue;
      list.push({ id: 1000 + i, title: 'Arbeitszeit eintragen', body: l.some(e => e.end == null) ? 'Du bist noch eingestempelt – Feierabend?' : 'Hast du heute deine Zeiten gestempelt oder den Zettel gescannt?', schedule: { at: d, allowWhileIdle: true } });
    }
  }
  const e = active(), b = openBreak(e);
  if (e && r.clockOut) { const at = e.start + r.clockOutHours * H + calc(e, now).brk; if (at > now) list.push({ id: 2000, title: 'Noch eingestempelt?', body: `Du arbeitest seit ${hm(e.start)} – ${dur(r.clockOutHours * H)} Std. erreicht. Ausstempeln nicht vergessen.`, schedule: { at: new Date(at), allowWhileIdle: true } }); }
  if (b && r.pause) { const at = b.start + r.pauseMin * M; if (at > now) list.push({ id: 2001, title: 'Pause vorbei', body: `Deine Pause läuft seit ${hm(b.start)} (${r.pauseMin} Min.).`, schedule: { at: new Date(at), allowWhileIdle: true } }); }
  return list;
}
let exactOk = true; // Android 12+: ohne „Wecker und Erinnerungen“ kommen Benachrichtigungen evtl. Minuten zu spät
function showRemInfo(list = plannedReminders()) {
  if (!$('remInfo')) return; const n = list.find(x => x.id < 2000);
  $('remInfo').innerHTML = esc(n ? `Nächste Erinnerung: ${shortDate(dateKey(n.schedule.at))} um ${hm(n.schedule.at)}` : (db.settings.reminders.daily ? 'Keine Erinnerung in den nächsten 30 Tagen geplant' : ''))
    + (list.length && !exactOk ? '<br>' + ic('alert') + ' Erinnerungen kommen evtl. ungenau. <a href="#" onclick="LN().changeExactNotificationSetting().then(scheduleReminders);return false">Genaue Uhrzeit erlauben</a>' : '');
}
async function doScheduleReminders() {
  const list = plannedReminders();
  showRemInfo(list);
  const p = LN(); if (!p) return;
  try { exactOk = (await p.checkExactNotificationSetting()).exact_alarm === 'granted'; } catch (e) { exactOk = true; }
  showRemInfo(list);
  const pend = await p.getPending();
  const old = (pend.notifications || []).filter(n => n.id !== 3000); // Test-Benachrichtigung nicht wegplanen
  if (old.length) await p.cancel({ notifications: old.map(n => ({ id: n.id })) });
  if (!list.length) return;
  const perm = await p.checkPermissions(); if (perm.display !== 'granted') return;
  await p.schedule({ notifications: list });
}
async function testNotification() {
  const p = LN(); if (!p) { toast('Benachrichtigungen gehen nur in der installierten App'); return; }
  if (!(await ensureNotifPermission())) { toast('Benachrichtigungen sind nicht erlaubt – bitte in den Android-Einstellungen freigeben'); return; }
  await p.schedule({ notifications: [{ id: 3000, title: 'Stempeluhr', body: 'So sehen deine Erinnerungen aus ✓', schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true } }] });
  toast('Kommt in 3 Sekunden …');
}

// ================= Android: Zurück-Taste =================
if (native() && window.Capacitor.Plugins.App) {
  const CapApp = window.Capacitor.Plugins.App;
  CapApp.addListener('backButton', () => {
    const dlg = document.querySelector('dialog[open]');
    if (dlg) { dlg.close(); return; }
    if (ui.view === 'tag') { CapApp.minimizeApp ? CapApp.minimizeApp() : CapApp.exitApp(); return; }
    if (ROOT.includes(ui.view)) go('tag'); else history.back();
  });
  CapApp.addListener('resume', () => { _idx = null; if (!document.querySelector('dialog[open]')) render(); scheduleReminders(); });
  CapApp.addListener('pause', () => autoBackup(false));
}

// ================= Start =================
if (!location.hash) history.replaceState(null, '', '#tag');
show();
scheduleReminders();
// Live-Zeit: nur neu zeichnen, wenn ein Eintrag läuft oder der Tag gewechselt hat, und nicht mitten in einer Eingabe
let _lastTick = todayKey();
setInterval(() => {
  const dayChanged = _lastTick !== todayKey(); _lastTick = todayKey();
  const busy = document.querySelector('dialog[open]') || $('v-tag').contains(document.activeElement);
  if (ui.view === 'tag' && !busy && (active() || dayChanged)) render();
}, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !document.querySelector('dialog[open]')) { if (ui.view === 'tag' && ui.date < todayKey() && active()) ui.date = todayKey(); render(); } });
if (db.settings.autoUpdate && window.APP_BUILD) setTimeout(() => checkUpdate(false), 3000);
setTimeout(() => autoBackup(false), 6000);
