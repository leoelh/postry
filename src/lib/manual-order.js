// An order added by hand in the admin (WhatsApp, a call…): the form's lines
// turned into the same items the site sends, priced with the site's priceCart.
// The server checks and prices everything again (op "addOrder"); this is only
// what the form shows while it is filled in.
import { priceCart } from './pricing.js';
import { normalizePhone } from './order.js';
import { MAX_EYES } from './iris.js';

export const MANUAL_STATUSES = ['New', 'No answer', 'Awaiting advance', 'Confirmed'];
export const MANUAL_SOURCES = ['WhatsApp', 'Instagram', 'Facebook', 'TikTok', 'Phone call', 'In person', 'Other'];
export const MAX_QTY = 20;

const int = (v, min, max, d) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};
const size = (s) => (s === 'a3' ? 'a3' : 'a4');

/** A new empty line of a kind: poster, design or iris. */
export function newLine(type) {
  const key = `${type}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  if (type === 'iris') return { key, type: 'iris', eyes: 2, qty: 1, bg: 'black', names: '', date: '' };
  if (type === 'design') return { key, type: 'design', size: 'a4', orient: 'portrait', qty: 1 };
  return { key, type: 'catalog', id: '', size: 'a4', qty: 1 };
}

/** The lines as order items (a poster line with no poster picked is left out). */
export function manualItems(lines) {
  return (lines || []).flatMap((l) => {
    const qty = int(l.qty, 1, MAX_QTY, 1);
    if (l.type === 'catalog') return l.id ? [{ type: 'catalog', id: String(l.id), size: size(l.size), qty }] : [];
    if (l.type === 'design') return [{ type: 'design', size: size(l.size), qty, orient: l.orient === 'landscape' ? 'landscape' : 'portrait', fit: 'cover' }];
    if (l.type === 'iris') {
      const eyes = int(l.eyes, 1, MAX_EYES, 1);
      return [{ type: 'iris', eyes, qty, format: eyes === 1 ? 'solo' : eyes === 2 ? 'duo' : 'family', bg: l.bg === 'white' ? 'white' : 'black', layout: 'merge', names: String(l.names || '').trim().slice(0, 40), date: String(l.date || '').trim().slice(0, 20) }];
    }
    return [];
  });
}

/** A typed price: '' means the shop price; otherwise a number of MAD (2 decimals at most), or NaN. */
export function parseTotal(v) {
  const t = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  const n = Number(t);
  return n <= 100000 ? n : NaN;
}

/** Shop price (priceCart) and what will be charged (the typed price when there is one). */
export function manualPrice(lines, settings, typed) {
  const items = manualItems(lines);
  const p = priceCart(items, settings || {});
  const set = parseTotal(typed);
  const total = set === null || Number.isNaN(set) ? p.total : set;
  return { items, shop: p.total, subtotal: p.subtotal, discount: p.discount, delivery: p.delivery, freeDelivery: p.freeDelivery, posters: p.posterCount, iris: p.irisCount, total, manual: set !== null && !Number.isNaN(set) && set !== p.total };
}

/** What stops the form from being sent: { field: message }. Empty when it can go. */
export function manualErrors({ customer = {}, lines = [], total = '', settings = {} }) {
  const e = {};
  if (String(customer.name || '').trim().length < 2) e.name = 'Add the customer’s name.';
  if (!normalizePhone(customer.phone || '')) e.phone = 'A Moroccan number: 06…, 07…, 05… or +212…';
  if (!String(customer.city || '').trim()) e.city = 'Add the city.';
  if (String(customer.address || '').trim().length < 3) e.address = 'Add the address.';
  if (!(lines || []).length) e.items = 'Add at least one poster, design or Iris.';
  else if ((lines || []).some((l) => l.type === 'catalog' && !l.id)) e.items = 'Pick a poster on every poster line, or remove the empty line.';
  const designs = (lines || []).filter((l) => l.type === 'design').length;
  const max = Number(settings.max_uploads) || 20;
  if (designs > max) e.items = `At most ${max} own-design lines in one order (Settings: max uploads).`;
  if (Number.isNaN(parseTotal(total))) e.total = 'A price in MAD, like 249 or 249.50. Leave it empty for the shop price.';
  return e;
}

/** The body for op "addOrder" (the server re-checks every field). */
export function manualBody({ customer, lines, total, lang, status, source, token }) {
  const set = parseTotal(total);
  return {
    customer: {
      name: String(customer.name || '').trim(),
      phone: normalizePhone(customer.phone || '') || String(customer.phone || '').trim(),
      city: String(customer.city || '').trim(),
      address: String(customer.address || '').trim(),
      note: String(customer.note || '').trim(),
    },
    items: manualItems(lines),
    lang: ['fr', 'en', 'ar'].includes(lang) ? lang : 'fr',
    status: MANUAL_STATUSES.includes(status) ? status : 'New',
    source: MANUAL_SOURCES.includes(source) ? source : 'Other',
    total: set === null || Number.isNaN(set) ? '' : set,
    token,
  };
}

/** Posters matching a search, by name (any language) or ID, best first. */
export function searchPosters(products, q, limit = 8) {
  const t = String(q || '').trim().toLowerCase();
  if (!t) return [];
  const words = t.split(/\s+/);
  const hay = (p) => [p.id, p.name?.en, p.name?.fr, p.name?.ar, p.category].filter(Boolean).join(' ').toLowerCase();
  return (products || [])
    .map((p) => {
      const h = hay(p);
      if (!words.every((w) => h.includes(w))) return null;
      const id = String(p.id).toLowerCase();
      const en = String(p.name?.en || '').toLowerCase();
      const rank = id === t ? 0 : en.startsWith(t) ? 1 : id.startsWith(t) ? 2 : 3;
      return { p, rank };
    })
    .filter(Boolean)
    .sort((a, b) => a.rank - b.rank || (a.p.position ?? 999) - (b.p.position ?? 999))
    .slice(0, limit)
    .map((x) => x.p);
}
