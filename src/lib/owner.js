// Pure helpers for the owner pages of /admin (Settings, Products, Profit,
// Expenses). No DOM here, so tests can run them in Node.
//
// The server checks everything again (apps-script/Code.gs): these only give
// quick feedback while editing. Prices always come from src/lib/pricing.js.
import { priceCart } from './pricing.js';

// ---------------------------------------------------------------- pages

/** Which page ?view=… opens for this role. Staff never reach the owner pages. */
const OWNER_VIEWS = ['team', 'archive', 'settings', 'profit', 'analytics', 'expenses', 'templates'];
const ALL_VIEWS = ['print', 'dashboard', 'customers', 'ameex', 'products'];
export function viewFor(v, role) {
  if (OWNER_VIEWS.includes(v)) return role === 'owner' ? v : 'list';
  return ALL_VIEWS.includes(v) ? v : 'list';
}

// ---------------------------------------------------------------- money

const f2 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
/** 1234.5 → "1,234.5 MAD": 2 decimals at most. */
export const money = (n) => `${f2.format(r2(n))} MAD`;
/** With a sign, for profit and loss: "+120 MAD", "−35.5 MAD", "0 MAD". */
export const signedMoney = (n) => {
  const v = r2(n);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${f2.format(Math.abs(v))} MAD`;
};
/** Short axis label: 1200 → "1.2k". */
export const short = (n) => {
  const v = Math.abs(n);
  const s = v >= 1e6 ? `${f2.format(r2(v / 1e6))}M` : v >= 1e3 ? `${f2.format(Math.round(v / 100) / 10)}k` : f2.format(Math.round(v));
  return (n < 0 ? '−' : '') + s;
};
/** Percent with one decimal at most, or "—". */
export const pct = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${f2.format(Math.round(n * 10) / 10)}%`);
/** Change against the previous period, in %, or null when there is nothing to compare. */
export const change = (now, before) => {
  if (before === null || before === undefined || now === null || now === undefined) return null;
  if (!before) return null;
  return ((now - before) / Math.abs(before)) * 100;
};
/** Profit colour from the margin: good above 40%, ok 20–40%, bad below. */
export const marginTone = (margin) => (margin === null || margin === undefined ? '' : margin > 40 ? 'good' : margin >= 20 ? 'ok' : 'bad');

// ---------------------------------------------------------------- settings

export const NUMERIC = ['money', 'int', 'percent', 'rate'];

/** Mirror of Code.gs checkSetting_: { value } or { error } in plain words. */
export function checkSetting(def, raw) {
  const type = def?.type || 'text';
  const s = String(raw ?? '').trim();
  if (NUMERIC.includes(type)) {
    if (s === '') return { error: 'Enter a number' };
    const n = Number(s.replace(',', '.'));
    if (!Number.isFinite(n)) return { error: 'Enter a number' };
    if (n < 0) return { error: 'Can’t be negative' };
    if (type === 'int' && Math.floor(n) !== n) return { error: 'Enter a whole number' };
    if (type === 'percent' && n > 100) return { error: 'At most 100' };
    if (type === 'rate' && n <= 0) return { error: 'Must be more than 0' };
    return { value: r2(n) };
  }
  if (type === 'bool') {
    if (raw === true || raw === false) return { value: raw };
    if (/^(true|false)$/i.test(s)) return { value: s.toUpperCase() === 'TRUE' };
    return { error: 'On or off' };
  }
  if (type === 'select') return (def.options || []).includes(s) ? { value: s } : { error: `Choose one of: ${(def.options || []).join(', ')}` };
  if (type === 'phone') {
    const d = s.replace(/[\s+().-]/g, '');
    return /^\d{8,15}$/.test(d) ? { value: d } : { error: 'Digits only, with the country code' };
  }
  if (type === 'url') return s === '' || /^https:\/\/\S+$/.test(s) ? { value: s } : { error: 'A link starting with https://' };
  if (type === 'textarea') return s.length <= 1000 ? { value: String(raw ?? '') } : { error: 'At most 1000 characters' };
  return s.length <= 300 ? { value: s } : { error: 'At most 300 characters' };
}

/** Same pairs as Code.gs TIER_CHECKS: the price per poster should not go up as they buy more. */
export const TIER_CHECKS = [
  ['a4_price_1', 'a4_price_2', 'A4: 2 posters cost more each than 1'],
  ['a4_price_2', 'a4_price_3plus', 'A4: 3+ posters cost more each than 2'],
  ['a3_price_1', 'a3_price_2', 'A3: 2 posters cost more each than 1'],
  ['a3_price_2', 'a3_price_3plus', 'A3: 3+ posters cost more each than 2'],
];
export function tierWarnings(s) {
  return TIER_CHECKS.filter(([a, b]) => {
    const x = Number(s[a]);
    const y = Number(s[b]);
    return s[a] !== undefined && s[b] !== undefined && s[a] !== '' && s[b] !== '' && Number.isFinite(x) && Number.isFinite(y) && y > x;
  }).map((t) => t[2]);
}

/** The example carts of the live preview, priced with the site's own priceCart. */
export const PREVIEW_CARTS = [
  { label: '1 A4', items: [{ type: 'catalog', size: 'a4', qty: 1 }] },
  { label: '3 A4', items: [{ type: 'catalog', size: 'a4', qty: 3 }] },
  { label: '2 A4 + 1 A3', items: [{ type: 'catalog', size: 'a4', qty: 2 }, { type: 'catalog', size: 'a3', qty: 1 }] },
  { label: 'Iris duo', items: [{ type: 'iris', eyes: 2, qty: 1 }] },
];
export const previewTotals = (s) => PREVIEW_CARTS.map((c) => {
  const p = priceCart(c.items, s);
  return { label: c.label, total: p.total, subtotal: p.subtotal, discount: p.discount, delivery: p.delivery };
});

/** Edits that differ from what the server sent: [{ key, value, was }] ready for op saveSettings. */
export function settingChanges(rows, edits) {
  const out = [];
  rows.forEach((r) => {
    if (!(r.key in edits)) return;
    const check = checkSetting(r, edits[r.key]);
    const now = 'value' in check ? check.value : edits[r.key];
    if (String(now) === String(r.value)) return;
    out.push({ key: r.key, value: now, was: r.value });
  });
  return out;
}

// ---------------------------------------------------------------- uploads

/** Raw bytes per chunk: a multiple of 3, so the base64 of each chunk joins into the file's base64. */
export const UPLOAD_CHUNK = 3 * 1024 * 1024;
export const UPLOAD_MAX = 45 * 1024 * 1024;
export const PRODUCT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/tiff'];

/** [start, end) byte ranges of the chunks of a file of `size` bytes. */
export function chunkRanges(size, chunk = UPLOAD_CHUNK) {
  const out = [];
  for (let at = 0; at < size; at += chunk) out.push([at, Math.min(size, at + chunk)]);
  return out.length ? out : [[0, 0]];
}

/** Base64 of a Uint8Array (browser and Node). */
export function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Lowercase hex of a SHA-256 digest (ArrayBuffer). */
export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** "sunset-over_the.sea (2).JPG" → "Sunset over the sea": a first guess for the English name. */
export function nameFromFile(file) {
  const base = String(file || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\(\d+\)/g, '')
    .replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base || /^(img|dsc|image|photo|pxl)?\s?\d+$/i.test(base)) return '';
  return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
}

// ---------------------------------------------------------------- products

const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Search (name in any language or ID) and the three filters of the Products page. */
export function filterProducts(list, { q = '', category = '', active = '', featured = '' } = {}) {
  const t = fold(q).trim();
  return list.filter((p) => {
    if (category && p.category !== category) return false;
    if (active === 'on' && !p.active) return false;
    if (active === 'off' && p.active) return false;
    if (featured === 'on' && !p.featured) return false;
    if (featured === 'off' && p.featured) return false;
    if (!t) return true;
    return fold(p.id).includes(t) || fold(p.en).includes(t) || fold(p.fr).includes(t) || String(p.ar || '').includes(q.trim());
  });
}

/** Product list order: position, then the sheet's own order. */
export const byPosition = (a, b) => (Number(a.position) || 1e9) - (Number(b.position) || 1e9) || a.row - b.row;

// ---------------------------------------------------------------- expenses

export const REPEATS = ['once', 'daily', 'weekly', 'monthly', 'yearly'];
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Adds days to a "yyyy-mm-dd" key. */
export function addDays(key, n) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** "2026-12-14" → "14 Dec". With the year when asked. */
export function dayLabel(key, year = false) {
  if (!key) return '';
  const d = new Date(`${key}T12:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}
/** The periods of the Profit page, from today's key. */
export function periodRange(kind, today, custom = {}) {
  const [y, m] = today.split('-').map(Number);
  const first = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  if (kind === 'today') return { from: today, to: today };
  if (kind === '7d') return { from: addDays(today, -6), to: today };
  if (kind === '30d') return { from: addDays(today, -29), to: today };
  if (kind === 'month') return { from: first(y, m), to: today };
  if (kind === 'last') {
    const from = m === 1 ? first(y - 1, 12) : first(y, m - 1);
    return { from, to: addDays(first(y, m), -1) };
  }
  const from = custom.from || today;
  const to = custom.to && custom.to >= from ? custom.to : from;
  return { from, to };
}
