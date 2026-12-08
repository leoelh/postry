// Pure helpers for the /admin pages: filters, counts, owner totals and the
// WhatsApp messages. Unit-tested in tests/admin.test.mjs. Nothing here talks
// to the server; money fields only exist on orders the server sent to an owner.

/** In pipeline order; keys 1-9 follow it. */
export const STATUSES = ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled'];

/** Pipeline: the main columns, then the two narrow ones on the right. */
export const PIPELINE = ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Printing', 'Shipped', 'Delivered'];
export const PIPELINE_SIDE = ['Returned', 'Cancelled'];

/** Status -> tone name used by the CSS (data-tone). */
export const TONE = {
  New: 'new', 'No answer': 'wait', 'Awaiting advance': 'adv', Confirmed: 'ok', Printing: 'work',
  Shipped: 'road', Delivered: 'done', Returned: 'back', Cancelled: 'off',
};

/** Statuses that need someone to act (call or WhatsApp the customer). */
export const TO_CONFIRM = ['New', 'No answer'];
export const needsAction = (o) => !o.test && TO_CONFIRM.includes(o.status);

const digits = (s) => String(s ?? '').replace(/\D/g, '');

/** "0612345678" -> "212612345678" (wa.me and tel: want the country code). */
export function intlPhone(phone) {
  const d = digits(phone);
  if (/^0[5-7]\d{8}$/.test(d)) return '212' + d.slice(1);
  if (/^212[5-7]\d{8}$/.test(d)) return d;
  return d;
}

export const telLink = (phone) => `tel:+${intlPhone(phone)}`;
export const waLink = (phone, text) => `https://wa.me/${intlPhone(phone)}?text=${encodeURIComponent(text)}`;

// ---------------------------------------------------------------- WhatsApp templates
// The texts live in the sheet's Messages tab (Status | Template): New = the
// confirmation, Shipped, Delivered. The server sends them with the orders.

/** Which template fits a status. */
export const templateFor = (status) => (status === 'Shipped' ? 'Shipped' : status === 'Delivered' ? 'Delivered' : 'New');

/** The advance of an order: what was received, else the Settings amount. */
export const advanceOf = (o, advance = 0) => (o.advancePaid && o.advanceAmount ? o.advanceAmount : Number(advance) || 0);
export const remainingOf = (o, advance = 0) => Math.max(0, (Number(o.total) || 0) - advanceOf(o, advance));

/** "- Majorelle, A3, x2: 318 DH" / "- Iris Duo (A5): 269 DH", then the discount. */
export function itemsForMessage(o) {
  const parsed = parseItems(o.items);
  const lines = o.lines?.length ? o.lines : parsed.lines;
  const out = lines.map((l) => {
    const type = l.type || l.kind; // server lines say type, parsed text says kind
    const name = type === 'design' ? 'Design perso' : l.name;
    // "- Majorelle, A4 23 × 30 cm, vertical, x1: 99 DH" (cm and orientation on newer orders).
    const frame = [l.size, l.cm ? `${l.cm} cm` : ''].filter(Boolean).join(' ') + (l.orient ? `, ${l.orient}` : '');
    return type === 'iris'
      ? `- ${name} (A5)${l.qty > 1 ? `, x${l.qty}` : ''}: ${l.total} DH`
      : `- ${name}, ${frame}, x${l.qty}: ${l.total} DH`;
  });
  const disc = parsed.extras.map((x) => x.match(/^Discount: -(\d+(?:\.\d+)?) MAD/)).find(Boolean);
  if (disc) out.push(`- Remise: -${disc[1]} DH`);
  return out.join('\n');
}

/** Delivery for the message: "35 DH" or "Gratuite". */
export function feeOf(o) {
  const d = parseItems(o.items).extras.map((x) => x.match(/^Delivery: (.+)$/)).find(Boolean);
  if (!d) return 'Gratuite';
  const m = d[1].match(/(\d+(?:\.\d+)?) MAD/);
  return m ? `${m[1]} DH` : 'Gratuite';
}

/** Said instead of the payment details while advance_payment_info is empty in Settings. */
export const NO_PAYMENT_INFO = 'Ghadi nsiftolek les infos dyal l virement f message jay.';

/** Fills a template's {placeholders} for an order. Unknown ones stay as typed. */
export function renderTemplate(tpl, o, { advance = 0, info = '' } = {}) {
  const first = String(o.name ?? '').trim().split(/\s+/)[0] || '';
  const vars = {
    'first name': first, name: first, 'order id': o.id, items: itemsForMessage(o), fee: feeOf(o),
    total: o.total, advance: advanceOf(o, advance), remaining: remainingOf(o, advance),
    'payment info': String(info || '').trim() || NO_PAYMENT_INFO,
    address: String(o.address ?? '').trim(), city: String(o.city ?? '').trim(), tracking: o.tracking || '—',
  };
  return String(tpl ?? '').replace(/\{([^{}\n]+)\}/g, (m, k) => {
    const key = k.trim().toLowerCase();
    return key in vars ? String(vars[key]) : m;
  });
}

// ---------------------------------------------------------------- list

/** Date presets -> [from, to) in local time; null = no limit. */
export function dateRange(preset, now = new Date(), custom = {}) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const today = day(now);
  switch (preset) {
    case 'today': return [today, add(today, 1)];
    case 'yesterday': return [add(today, -1), today];
    case '7d': return [add(today, -6), add(today, 1)];
    case '30d': return [add(today, -29), add(today, 1)];
    case 'month': return [new Date(now.getFullYear(), now.getMonth(), 1), add(today, 1)];
    case 'custom': {
      const parse = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s ?? '') ? new Date(`${s}T00:00:00`) : null);
      const from = parse(custom.from);
      const to = parse(custom.to);
      return [from, to ? add(to, 1) : null];
    }
    default: return [null, null];
  }
}

/** Search by order ID, name or phone ("06…", "+212 6…" and "6…" all find the same number). */
export function matches(order, q) {
  const s = String(q ?? '').trim().toLowerCase();
  if (!s) return true;
  if (order.id.toLowerCase().includes(s) || order.name.toLowerCase().includes(s)) return true;
  let d = digits(s);
  if (d.length < 3) return false;
  if (d.startsWith('212')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return digits(order.phone).includes(d);
}

/**
 * Orders for the current filters. status: 'all', a status name, 'toconfirm'
 * (New + No answer), 'flagged' (possible duplicates, likely and marked
 * tests) or 'test' (marked Test). hideTests leaves marked Test orders out
 * (default), except under Flagged.
 */
export function filterOrders(orders, { status = 'all', city = '', range = [null, null], q = '', hideTests = true } = {}) {
  const [from, to] = range;
  return orders.filter((o) => {
    if (status === 'test') { if (!o.test) return false; }
    else if (status === 'flagged') { if (!o.test && !o.flags?.length) return false; } // tests and duplicates
    else {
      if (o.test && hideTests) return false;
      if (status === 'toconfirm') { if (!TO_CONFIRM.includes(o.status)) return false; }
      else if (status !== 'all' && o.status !== status) return false;
    }
    if (city && o.city !== city) return false;
    if (from || to) {
      const t = new Date(o.date);
      if (from && t < from) return false;
      if (to && t >= to) return false;
    }
    return matches(o, q);
  });
}

/** Counts for the status pills. Marked Test orders count under Test, and elsewhere only when shown. */
export function countByStatus(orders, { hideTests = true } = {}) {
  const out = { all: 0, toconfirm: 0, flagged: 0, test: 0 };
  STATUSES.forEach((s) => (out[s] = 0));
  orders.forEach((o) => {
    if (o.test) out.test++;
    if (o.test || o.flags?.length) out.flagged++;
    if (o.test && hideTests) return;
    out.all++;
    out[o.status] = (out[o.status] ?? 0) + 1;
    if (TO_CONFIRM.includes(o.status)) out.toconfirm++;
  });
  return out;
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** Monday 00:00 of the week holding d. */
const startOfWeek = (d) => { const s = startOfDay(d); s.setDate(s.getDate() - ((s.getDay() + 6) % 7)); return s; };

/**
 * The four tiles over the orders page (Test orders left out). Money fields
 * are null unless money is true (the page passes it for owners; by default,
 * when the orders carry costs, which the server sends only to owners).
 * Revenue this week = advances received this week + what the courier
 * collected on orders delivered this week (their total minus the advance).
 * "To collect" on shipped orders is the balance, not the total.
 */
export function headStats(orders, now = new Date(), { money = orders.some((o) => typeof o.cost === 'number') } = {}) {
  const owner = money;
  const today = startOfDay(now);
  const week = startOfWeek(now);
  const out = {
    toConfirm: 0, awaiting: 0,
    today: 0, todayValue: 0,
    inDelivery: 0, toCollect: 0,
    deliveredWeek: 0, revenueWeek: 0, advancesWeek: 0, deliveredWeekProfit: 0,
  };
  orders.forEach((o) => {
    if (o.test) return;
    const paid = o.advancePaid ? Number(o.advanceAmount) || 0 : 0;
    if (TO_CONFIRM.includes(o.status)) out.toConfirm++;
    if (o.status === 'Awaiting advance') out.awaiting++;
    if (new Date(o.date) >= today) { out.today++; out.todayValue += o.total; }
    if (o.status === 'Shipped') { out.inDelivery++; out.toCollect += Math.max(0, o.total - paid); }
    if (paid && o.advanceDate && new Date(o.advanceDate) >= week) { out.advancesWeek++; out.revenueWeek += paid; }
    if (o.status === 'Delivered' && new Date(o.statusAt || o.date) >= week) {
      out.deliveredWeek++;
      out.revenueWeek += Math.max(0, o.total - paid);
      out.deliveredWeekProfit += o.profit ?? 0;
    }
  });
  if (!owner) ['todayValue', 'toCollect', 'revenueWeek', 'deliveredWeekProfit'].forEach((k) => (out[k] = null));
  return out;
}

/** Shift-click: the ids from the anchor to the target, in list order. */
export function rangeIds(ids, anchor, target) {
  const a = ids.indexOf(anchor);
  const b = ids.indexOf(target);
  if (a < 0 || b < 0) return b < 0 ? [] : [target];
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Print queue: Confirmed orders whose advance is paid, one line per item, grouped A4 / A3 / A5 (Iris). */
export function printQueue(orders) {
  const groups = { A4: [], A3: [], A5: [] };
  orders.forEach((o) => {
    if (o.test || o.status !== 'Confirmed' || !o.advancePaid) return;
    (o.lines || []).forEach((l, index) => {
      const size = l.type === 'iris' ? 'A5' : l.size === 'A3' ? 'A3' : 'A4';
      groups[size].push({ order: o, line: l, index });
    });
  });
  return groups;
}

// ---------------------------------------------------------------- items

/**
 * The Items column ("1 × Majorelle · A3 = 149 MAD", one line each, then
 * Discount/Delivery) -> { lines: [{qty, kind, name, size, detail, total}], extras: [text] }.
 */
export function parseItems(text) {
  const lines = [];
  const extras = [];
  String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).forEach((l) => {
    const m = l.match(/^(\d+)\s*×\s*(.+?)\s*=\s*(\d+(?:\.\d+)?)\s*MAD$/);
    if (!m) return void extras.push(l);
    const parts = m[2].split(' · ');
    const kind = /^Iris (Solo|Duo|Family)$/.test(parts[0]) ? 'iris' : parts[0] === 'Custom design' ? 'design' : 'catalog';
    const size = parts.find((p) => /^A[34]$/.test(p)) || '';
    lines.push({ qty: Number(m[1]), kind, name: parts[0], size, detail: parts.slice(1).join(' · '), total: Number(m[3]) });
  });
  return { lines, extras };
}

/** "2 × A4, 1 × Iris Duo" for the table. */
export function itemsShort(text) {
  const counts = new Map();
  parseItems(text).lines.forEach((l) => {
    const key = l.kind === 'iris' ? l.name : l.size || l.name;
    counts.set(key, (counts.get(key) ?? 0) + l.qty);
  });
  return [...counts].map(([k, n]) => `${n} × ${k}`).join(', ');
}

const IN_PROGRESS = ['Confirmed', 'Printing', 'Shipped'];

/**
 * Owner totals for a list (Test orders left out). Revenue counts Delivered
 * orders only; estimated profit is Delivered (total - cost) minus the cost of
 * Returned parcels. Costs exist only on orders the server sent to an owner.
 */
export function ownerTotals(orders) {
  const out = { delivered: 0, deliveredCount: 0, inProgress: 0, inProgressCount: 0, profit: 0, hasCosts: false };
  orders.forEach((o) => {
    if (o.test) return;
    if (typeof o.cost === 'number') out.hasCosts = true;
    if (o.status === 'Delivered') {
      out.delivered += o.total;
      out.deliveredCount++;
      out.profit += (o.profit ?? 0);
    } else if (o.status === 'Returned') {
      out.profit -= (o.cost ?? 0);
    } else if (IN_PROGRESS.includes(o.status)) {
      out.inProgress += o.total;
      out.inProgressCount++;
    }
  });
  return out;
}

/** "2026-12-07T13:03:00Z" -> "14:03" today, "Yesterday 14:03", "5 Dec 14:03", "5 Dec 2025". */
export function when(iso, now = new Date()) {
  if (!iso) return '';
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  if (sameDay(d, now)) return time;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return `Yesterday ${time}`;
  const opts = d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' };
  const date = d.toLocaleDateString('en-GB', opts);
  return d.getFullYear() === now.getFullYear() ? `${date} ${time}` : date;
}

// ---------------------------------------------------------------- live updates

const pendingOf = (pending, id) => (pending instanceof Map ? pending.get(id) : pending?.[id]);
const time = (o) => { const t = Date.parse(o?.date); return Number.isNaN(t) ? -Infinity : t; };
/** What the sheet holds for an order (status as saved, no page-only `_` fields), for comparing. */
const sheetView = (o) => JSON.stringify(Object.keys(o).filter((k) => !k.startsWith('_')).sort()
  .map((k) => [k, k === 'status' && '_saved' in o ? o._saved : o[k]]));

/**
 * Merges a fresh list from the server into the one on screen.
 * - one order per id (the first one sent wins), newest first;
 * - a status change still waiting to be saved (pending: Map or object id ->
 *   status) wins over the sheet; `_saved` keeps what the sheet holds;
 * - orders already on screen keep their object (updated in place), so code
 *   holding one across a request still holds the live one.
 * Returns { orders, added, updated, removed } (ids). With no current list
 * (first load) nothing counts as added.
 */
export function mergeOrders(current, incoming, { pending } = {}) {
  const before = new Map((current || []).map((o) => [o.id, o]));
  const seen = new Set();
  const added = [];
  const updated = [];
  const orders = [];
  (incoming || []).forEach((src) => {
    if (!src || !src.id || seen.has(src.id)) return;
    seen.add(src.id);
    const old = before.get(src.id);
    const next = { ...src, _saved: src.status };
    const mine = pendingOf(pending, src.id);
    if (mine) next.status = mine;
    if (!old) {
      if (current) added.push(src.id);
      orders.push(next);
      return;
    }
    if (sheetView(old) !== sheetView(next)) updated.push(src.id);
    Object.keys(old).forEach((k) => { if (!(k in next)) delete old[k]; });
    orders.push(Object.assign(old, next));
  });
  const order = new Map(orders.map((o, i) => [o.id, i]));
  orders.sort((a, b) => (time(b) - time(a)) || (order.get(a.id) - order.get(b.id)));
  const removed = current ? [...before.keys()].filter((id) => !seen.has(id)) : [];
  return { orders, added: orders.map((o) => o.id).filter((id) => added.includes(id)), updated, removed };
}

/**
 * order.updated { ids, status }: sets the status of those orders on screen at
 * once (the full order follows with the next refresh). A change of our own
 * still waiting to be saved keeps its status; `_saved` learns the sheet's.
 * Returns the ids whose status on screen changed.
 */
export function applyLiveStatus(orders, { ids, status } = {}, { pending } = {}) {
  if (!Array.isArray(ids) || !STATUSES.includes(status)) return [];
  const want = new Set(ids);
  const changed = [];
  (orders || []).forEach((o) => {
    if (!want.has(o.id)) return;
    o._saved = status;
    if (pendingOf(pending, o.id) || o.status === status) return;
    o.status = status;
    changed.push(o.id);
  });
  return changed;
}

/** "3 posters", "1 poster + 1 Iris", "2 Iris" for a new-order alert. */
export function piecesText(o) {
  const lines = o?.lines?.length ? o.lines.map((l) => ({ kind: l.type, qty: Number(l.qty) || 1 })) : parseItems(o?.items).lines;
  let posters = 0;
  let iris = 0;
  lines.forEach((l) => { if (l.kind === 'iris') iris += l.qty; else posters += l.qty; });
  if (!posters && !iris) posters = Number(o?.qty) || 0;
  const out = [];
  if (posters) out.push(`${posters} ${posters === 1 ? 'poster' : 'posters'}`);
  if (iris) out.push(`${iris} Iris`);
  return out.join(' + ');
}

/** The toast for orders that just arrived: "New order · PST-… · Casablanca · 3 posters", or "3 new orders". */
export function newOrdersText(orders) {
  const list = (orders || []).filter(Boolean);
  if (list.length > 1) return `${list.length} new orders`;
  const o = list[0];
  if (!o) return '';
  return ['New order', o.id, o.city, piecesText(o)].filter(Boolean).join(' · ');
}

/** "(2) Orders · Postry admin": the unread count in front of the page title (none at 0). */
export function titleWithCount(title, n) {
  const base = String(title ?? '').replace(/^\(\d+\)\s+/, '');
  return n > 0 ? `(${n > 99 ? '99+' : n}) ${base}` : base;
}
