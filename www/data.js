// Prüft und bereinigt gespeicherte Daten (localStorage, Backup-Import).
// Alles, was die App später in HTML oder onclick-Attribute schreibt, wird hier auf sichere Formen gebracht:
// IDs, Farben, Datumswerte, Typen und Zahlen. Ungültige Elemente werden verworfen statt die App abstürzen zu lassen.
const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const SAFE_DATE = /^\d{4}-\d\d-\d\d$/;
const SAFE_COLOR = /^#[0-9a-fA-F]{6}$/;
const SAFE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const SAFE_WORD = /^[\w:.,-]{0,20}$/; // kurze Einstellungs-Texte wie '18:00', 'week', 'BY'
const SPECIAL_TYPES = ['urlaub', 'krank', 'feiertag', 'schule', 'frei', 'abbau'];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = v => typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : null);
const str = (v, max = 500) => typeof v === 'string' ? v.slice(0, max) : '';
const arr = v => Array.isArray(v) ? v : [];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const id = v => typeof v === 'string' && SAFE_ID.test(v) ? v : newId();

// Werte nur übernehmen, wenn sie zum Typ der Vorgabe passen; unbekannte Schlüssel fallen weg
function settingsFrom(def, inc) {
  const out = {};
  for (const [k, d] of Object.entries(def)) {
    const v = isObj(inc) ? inc[k] : undefined;
    if (isObj(d)) out[k] = settingsFrom(d, v);
    else if (Array.isArray(d)) out[k] = Array.isArray(v) ? [...new Set(v.map(Number).filter(x => Number.isInteger(x) && x >= 0 && x <= 6))] : [...d];
    else if (typeof d === 'number') out[k] = num(v) ?? d;
    else if (typeof d === 'boolean') out[k] = typeof v === 'boolean' ? v : d;
    else out[k] = typeof v === 'string' && SAFE_WORD.test(v) ? v : d;
  }
  return out;
}

function entryFrom(e) {
  if (!isObj(e)) return null;
  const start = num(e.start); if (start === null) return null;
  const end = e.end == null ? null : num(e.end);
  if (e.end != null && end === null) return null;
  const breaks = arr(e.breaks).filter(isObj).map(b => ({ start: num(b.start), end: b.end == null ? null : num(b.end) })).filter(b => b.start !== null);
  const tags = arr(e.tags).filter(t => typeof t === 'string' && SAFE_ID.test(t));
  return { ...e, id: id(e.id), start, end, breaks, tags, note: str(e.note) };
}

function specialFrom(s) {
  if (!isObj(s) || typeof s.date !== 'string' || !SAFE_DATE.test(s.date) || !SPECIAL_TYPES.includes(s.type)) return null;
  return { ...s, id: id(s.id), date: s.date, type: s.type, half: !!s.half, note: str(s.note) };
}

function scheduleFrom(c, defSettings) {
  if (!isObj(c) || typeof c.from !== 'string' || !SAFE_DATE.test(c.from)) return null;
  const base = settingsFrom({ sollMode: defSettings.sollMode, target: defSettings.target, weekHours: defSettings.weekHours, days: defSettings.days }, c);
  return { ...base, id: id(c.id), from: c.from };
}

// d: rohes Objekt (aus JSON), defSettings: DEFAULT_SETTINGS der App (inkl. verschachtelter Vorgaben)
function normalizeDb(d, defSettings) {
  if (!isObj(d)) d = {};
  const entries = arr(d.entries).map(entryFrom).filter(Boolean);
  const specials = arr(d.specials).map(specialFrom).filter(Boolean);
  const tags = arr(d.tags).filter(isObj).map(t => ({ id: id(t.id), name: str(t.name, 30) || 'Tag', color: SAFE_COLOR.test(t.color) ? t.color : '#0f766e' }));
  const trash = arr(d.trash).filter(isObj).map(t => {
    const item = t.kind === 'entry' ? entryFrom(t.item) : t.kind === 'special' ? specialFrom(t.item) : null;
    const at = num(t.at);
    return item && at !== null ? { id: id(t.id), kind: t.kind, item, at } : null;
  }).filter(Boolean);
  const vacationYears = {};
  if (isObj(d.vacationYears)) for (const [y, v] of Object.entries(d.vacationYears)) {
    if (!/^\d{4}$/.test(y) || !isObj(v)) continue;
    vacationYears[y] = {};
    if (num(v.days) !== null) vacationYears[y].days = num(v.days);
    if (num(v.carry) !== null) vacationYears[y].carry = num(v.carry);
  }
  // Dienstplan: { 'YYYY-MM-DD': { from: 'HH:MM', to: 'HH:MM' } }
  const plans = {};
  if (isObj(d.plans)) for (const [k, p] of Object.entries(d.plans))
    if (SAFE_DATE.test(k) && isObj(p) && SAFE_TIME.test(p.from) && SAFE_TIME.test(p.to)) plans[k] = { from: p.from, to: p.to };
  const schedules = arr(d.schedules).map(c => scheduleFrom(c, defSettings)).filter(Boolean).sort((a, b) => a.from < b.from ? -1 : 1);
  return { entries, specials, tags, trash, vacationYears, schedules, plans, settings: settingsFrom(defSettings, d.settings) };
}

if (typeof module !== 'undefined') module.exports = { normalizeDb };
