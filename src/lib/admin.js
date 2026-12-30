// Pure helpers for the /admin pages: filters, counts, owner totals and the
// WhatsApp messages. Unit-tested in tests/admin.test.mjs. Nothing here talks
// to the server; money fields only exist on orders the server sent to an owner.

/** In pipeline order (the board's columns). Courier success / failed: what Ameex said to the parcel. */
export const STATUSES = ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Courier success', 'Courier failed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled'];

/** Keys 1-9 set these (the two courier statuses come from Ameex, so they have no key). */
export const KEY_STATUSES = ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled'];

/** Board columns: every status in pipeline order. The last three start collapsed. */
export const PIPELINE = STATUSES;
export const COLLAPSED = ['Delivered', 'Returned', 'Cancelled'];

/** Status -> tone name used by the CSS (data-tone). */
export const TONE = {
  New: 'new', 'No answer': 'wait', 'Awaiting advance': 'adv', Confirmed: 'ok', 'Courier success': 'sent', 'Courier failed': 'fail',
  Printing: 'work', Shipped: 'road', Delivered: 'done', Returned: 'back', Cancelled: 'off',
};

/** The courier statuses count like Confirmed everywhere else (profit, dashboard, in progress). */
export const COURIER_STAGES = ['Courier success', 'Courier failed'];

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
      else if (status === 'ready') { if (!readyToShip(o)) return false; } // Confirmed, not sent to Ameex yet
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
  const out = { all: 0, toconfirm: 0, ready: 0, flagged: 0, test: 0 };
  STATUSES.forEach((s) => (out[s] = 0));
  orders.forEach((o) => {
    if (o.test) out.test++;
    if (o.test || o.flags?.length) out.flagged++;
    if (o.test && hideTests) return;
    out.all++;
    out[o.status] = (out[o.status] ?? 0) + 1;
    if (TO_CONFIRM.includes(o.status)) out.toconfirm++;
    if (readyToShip(o)) out.ready++;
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

/**
 * Which statuses the print queue takes: Courier success (Ameex has the
 * parcel), and Confirmed too unless auto-send fires at Confirmed (then a
 * Confirmed order is about to go to Ameex: it is printed once Ameex took it).
 * With the trigger at Printing, Confirmed orders are printed first.
 */
export const printStatuses = (auto = {}) => (auto.on && (auto.stage || 'Confirmed') === 'Confirmed' ? ['Courier success'] : ['Confirmed', 'Courier success']);
// advance: the Settings advance amount. At 0 (no advance asked) the order needn't have one ticked.
export const inPrintQueue = (o, auto = {}, advance = 1) => !o.test && (!(Number(advance) > 0) || !!o.advancePaid) && printStatuses(auto).includes(o.status);

/** Print queue: orders in printStatuses whose advance is paid (when one is asked), one line per item, grouped A4 / A3 / A5 (Iris). */
export function printQueue(orders, auto = {}, advance = 1) {
  const groups = { A4: [], A3: [], A5: [] };
  orders.forEach((o) => {
    if (!inPrintQueue(o, auto, advance)) return;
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

// ---------------------------------------------------------------- print files in Drive

/**
 * The Drive file id in a link to it: …/file/d/<id>/view, open?id=<id>,
 * uc?export=download&id=<id>, lh3.googleusercontent.com/d/<id>=w400. '' if none.
 * Same rule as driveId_ in apps-script/Code.gs.
 */
export function driveFileId(link) {
  const s = String(link ?? '');
  const m = s.match(/\/d\/([\w-]{20,})/) || s.match(/[?&]id=([\w-]{20,})/);
  return m ? m[1] : '';
}

/** Built from the id only, so a link never carries anything but the file id. */
export const driveOpenUrl = (id) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
export const driveDownloadUrl = (id) => `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;

/** Lines whose files are the customer's uploads (in the order's Drive folder), not a product picture. */
export const isUploadLine = (l) => l?.type === 'design' || l?.type === 'iris';

/**
 * The print files of one order line: [{ id, label }] ('' label when there is
 * one file; "Eye 1"… for an Iris, "File 1"… for several uploads).
 * Catalog: the line's image link. Uploads: the files the server listed for
 * the line ([{ id }], from op itemFiles), or null while not known yet.
 * Returns null when the files are not known yet, [] when there are none.
 */
export function lineFiles(line, uploads) {
  if (!isUploadLine(line)) {
    const id = driveFileId(line?.image);
    return id ? [{ id, label: '' }] : [];
  }
  if (!Array.isArray(uploads)) return null;
  const ids = uploads.map((f) => (/^[\w-]{10,}$/.test(f?.id ?? '') ? f.id : '')).filter(Boolean);
  const word = line.type === 'iris' ? 'Eye' : 'File';
  return ids.map((id, k) => ({ id, label: ids.length > 1 ? `${word} ${k + 1}` : '' }));
}

/** Every file of an order, once each, in line order (for Download all). */
export function orderFiles(lines, uploadsOf = () => null) {
  const seen = new Set();
  const out = [];
  (lines || []).forEach((l, i) => (lineFiles(l, uploadsOf(i)) || []).forEach((f) => {
    if (seen.has(f.id)) return;
    seen.add(f.id);
    out.push(f.id);
  }));
  return out;
}

// ---------------------------------------------------------------- Ameex (courier)

/** What an Ameex parcel should ask the customer to pay: the total, minus the advance once it is paid. */
export const codFor = (o) => Math.max(0, (Number(o?.total) || 0) - (o?.advancePaid ? Number(o.advanceAmount) || 0 : 0));

/** The order has an Ameex parcel (a code in Tracking, Courier Ameex). */
export const hasAmeexParcel = (o) => !!String(o?.tracking ?? '').trim() && /^\s*ameex\s*$/i.test(String(o?.courier ?? ''));

/** Ameex's REFUNDED ("Remboursé"): Ameex paid the COD to the shop. */
export const paidByAmeex = (o) => hasAmeexParcel(o) && String(o?.courierCode ?? '').trim().toUpperCase() === 'REFUNDED';
/** "Send to Ameex" is offered: a Confirmed (or Courier failed) order without a parcel yet. */
export const canSendToAmeex = (o) => ['Confirmed', 'Courier failed'].includes(o?.status) && !String(o?.tracking ?? '').trim();

/**
 * The parcel's COD no longer fits the order (the advance or the total changed
 * after it was sent): the amount Ameex still has. null when it fits.
 */
export function codMismatch(o) {
  if (!hasAmeexParcel(o) || o.codAmount === null || o.codAmount === undefined || o.codAmount === '') return null;
  const sent = Number(o.codAmount);
  return Number.isFinite(sent) && Math.abs(codFor(o) - sent) >= 0.01 ? sent : null;
}

/**
 * The COD typed in the send form ("150", "150,5"). -> { ok, value, error }:
 * error 'empty' | 'nan' | 'negative' | 'zero' (0 is allowed once confirmed).
 */
export function checkCod(raw, { confirmZero = false } = {}) {
  const s = String(raw ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!s) return { ok: false, value: null, error: 'empty' };
  const n = Number(s);
  if (!Number.isFinite(n) || n > 100000) return { ok: false, value: null, error: 'nan' };
  if (n < 0) return { ok: false, value: n, error: 'negative' };
  if (n === 0 && !confirmZero) return { ok: false, value: 0, error: 'zero' };
  return { ok: true, value: Math.round(n * 100) / 100, error: '' };
}

// ---------------------------------------------------------------- Ameex workflow
// Ready to ship, the bulk review table, Needs attention, Cash from Ameex and
// the daily pickup sheet. Test orders (sandbox parcels) are left out of all
// but the bulk table, where they show as a problem.

/** Ready to ship: Confirmed, not sent to Ameex yet (no Tracking). */
export const readyToShip = (o) => canSendToAmeex(o);

/** Ameex statuses where the delivery is stuck: the customer needs a call. NO_ANSWER also covers NO_ANSWER_SMS, NO_ANSWER_TEAM… */
export const AMEEX_TROUBLE = ['NO_ANSWER', 'POSTPONED', 'UNREACHABLE', 'VOICEMAIL', 'WRONG_NUMBER', 'REFUSE', 'OUT_OF_AREA', 'RESEND_NEW_CITY'];
export function ameexTrouble(code) {
  const c = String(code ?? '').trim().toUpperCase();
  return !!c && AMEEX_TROUBLE.some((t) => c === t || c.startsWith(`${t}_`));
}

const FINISHED = ['Delivered', 'Returned', 'Cancelled'];

/** When the parcel went to Ameex: its "yyyy-mm-dd hh:mm · (Auto-)Sent to Ameex" line in the Status log (local time), or null. */
export function ameexSentAt(o) {
  const all = [...String(o?.log ?? '').matchAll(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) · (?:Sent|Auto-sent) to Ameex/gm)];
  const m = all[all.length - 1];
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
}

const DAY = 86400000;

/**
 * Needs attention: Ameex parcels whose courier status is a delivery problem,
 * not finished on our side. Oldest sent first. -> [{ order, sentAt, days }]
 */
export function needsAttention(orders, now = new Date()) {
  return (orders || [])
    .filter((o) => !o.test && hasAmeexParcel(o) && !FINISHED.includes(o.status) && ameexTrouble(o.courierCode))
    .map((o) => {
      const sentAt = ameexSentAt(o) || (o.date ? new Date(o.date) : null);
      return { order: o, sentAt, days: sentAt ? Math.max(0, Math.floor((now - sentAt) / DAY)) : null };
    })
    .sort((a, b) => (a.sentAt?.getTime() ?? 0) - (b.sentAt?.getTime() ?? 0));
}

/** The COD of a parcel: what was sent to Ameex, else what it should be. */
export const parcelCod = (o) => (o?.codAmount === null || o?.codAmount === undefined || o?.codAmount === '' ? codFor(o) : Number(o.codAmount) || 0);

/**
 * Owner: cash from Ameex. owed = Delivered parcels Ameex has not paid yet
 * (oldest delivery first); paid = parcels Ameex marked paid this month.
 * -> { owed: { total, list }, paid: { total, list } }, list = [{ order, amount }]
 */
export function cashFromAmeex(orders, now = new Date()) {
  const m0 = new Date(now.getFullYear(), now.getMonth(), 1);
  const m1 = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const live = (orders || []).filter((o) => !o.test && hasAmeexParcel(o));
  const row = (o) => ({ order: o, amount: parcelCod(o) });
  const sum = (list) => list.reduce((n, x) => n + x.amount, 0);
  const owed = live.filter((o) => o.status === 'Delivered' && !paidByAmeex(o))
    .sort((a, b) => new Date(a.statusAt || a.date) - new Date(b.statusAt || b.date)).map(row);
  const paid = live.filter((o) => {
    if (!paidByAmeex(o)) return false;
    const t = new Date(o.courierAt || o.statusAt || o.date);
    return t >= m0 && t < m1;
  }).sort((a, b) => new Date(b.courierAt) - new Date(a.courierAt)).map(row);
  return { owed: { total: sum(owed), list: owed }, paid: { total: sum(paid), list: paid } };
}

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** The pickup sheet: the Ameex parcels sent that day (tests left out), in the order they were sent. */
export function pickupList(orders, day = new Date()) {
  const list = (orders || [])
    .map((o) => ({ order: o, at: !o.test && hasAmeexParcel(o) ? ameexSentAt(o) : null }))
    .filter((x) => x.at && sameDay(x.at, day))
    .sort((a, b) => a.at - b.at)
    .map((x) => ({ ...x, code: x.order.tracking, cod: parcelCod(x.order) }));
  return { list, count: list.length, cod: list.reduce((n, x) => n + x.cod, 0) };
}

/** The server's phone rule: "+212 6 12…", "06…" (Arabic digits too) -> "0612345678", or '' if not a Moroccan mobile/landline. */
export function ameexPhone(raw) {
  const s = String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[\s.\-()/]/g, '');
  return /^(\+?212|0)[5-7]\d{8}$/.test(s) ? `0${s.replace(/^(\+?212|0)/, '')}` : '';
}

/** Problems that stop a row of the bulk table from being sent. 'cod-zero' and 'test' only untick it. */
export const BULK_BLOCKING = ['not-found', 'sent', 'not-confirmed', 'receiver', 'city', 'phone', 'cod', 'cod-negative'];

/**
 * What is wrong with a row of the bulk table, as edited: the server's fixed
 * problems (not-found, sent, not-confirmed), then the fields.
 */
export function bulkProblems(row) {
  const fixed = (row.problems || []).filter((p) => ['not-found', 'sent', 'not-confirmed'].includes(p));
  if (fixed.length) return fixed;
  const out = [];
  if (String(row.receiver ?? '').trim().length < 2) out.push('receiver');
  if (!String(row.cityId ?? '').trim()) out.push('city');
  if (!ameexPhone(row.phone)) out.push('phone');
  const c = checkCod(row.cod);
  if (c.error === 'zero') out.push('cod-zero');
  else if (c.error === 'negative') out.push('cod-negative');
  else if (!c.ok) out.push('cod');
  if (row.test) out.push('test');
  return out;
}
export const bulkBlocked = (row) => bulkProblems(row).some((p) => BULK_BLOCKING.includes(p));

/** "3 posters A4 + 1 Iris Duo": the parcel's product text, as the server builds it for Ameex. */
export function ameexProductText(o) {
  const n = new Map();
  (o?.lines || []).forEach((l) => {
    const key = l.type === 'iris' ? String(l.name || 'Iris') : `poster ${String(l.size || 'A4').toUpperCase()}`;
    n.set(key, (n.get(key) ?? 0) + Math.max(1, Number(l.qty) || 1));
  });
  return [...n].map(([k, q]) => (k.startsWith('poster ') ? `${q} poster${q > 1 ? 's' : ''} ${k.slice(7)}` : `${q} ${k}`)).join(' + ') || itemsShort(o?.items);
}

/** [a, b, c, d, e] in groups of n. */
export const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** A courier colour safe for a style attribute ("#27ae60", "rgb(…)", "green"); '' otherwise. */
export function safeColor(v) {
  const s = String(v ?? '').trim();
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/i.test(s)) return s;
  return /^[a-z]{3,20}$/i.test(s) ? s.toLowerCase() : '';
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

const IN_PROGRESS = ['Confirmed', ...COURIER_STAGES, 'Printing', 'Shipped'];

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
      // The server's profit for a return: the advance kept minus print, frame and packaging (no shipping).
      out.profit += typeof o.profit === 'number' ? o.profit : -(o.cost ?? 0);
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

// ---------------------------------------------------------------- dashboard

/** Orders that got through the phone confirmation (whatever happened after). */
export const CONFIRMED_LIKE = ['Confirmed', ...COURIER_STAGES, 'Printing', 'Shipped', 'Delivered', 'Returned'];

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthKey = (d) => dayKey(d).slice(0, 7);

/** [{ key, n }] sorted by n (desc), then key; at most `max`. */
const ranked = (map, max) =>
  [...map].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || String(a.key).localeCompare(String(b.key))).slice(0, max);

/**
 * Everything the Dashboard shows, for the orders placed in [from, to).
 * Test orders are left out. Money (revenue, profit, average) only when the
 * orders carry costs, i.e. the server sent them to the owner; otherwise null.
 * series: one entry per day (per month when the range is longer than 62 days).
 */
export function dashboardStats(orders, [from, to] = [null, null], { now = new Date(), max = 6 } = {}) {
  const list = orders.filter((o) => !o.test && (!from || new Date(o.date) >= from) && (!to || new Date(o.date) < to));
  const money = list.some((o) => typeof o.cost === 'number');
  const by = (s) => list.filter((o) => s.includes(o.status)).length;
  const delivered = list.filter((o) => o.status === 'Delivered');
  const returned = by(['Returned']);
  const settled = list.filter((o) => !TO_CONFIRM.includes(o.status)).length; // no longer waiting for the call
  const out = {
    orders: list.length,
    delivered: delivered.length,
    returned,
    cancelled: by(['Cancelled']),
    confirmed: by(CONFIRMED_LIKE),
    confirmRate: settled ? by(CONFIRMED_LIKE) / settled : null,
    deliveryRate: delivered.length + returned ? delivered.length / (delivered.length + returned) : null,
    revenue: money ? delivered.reduce((n, o) => n + (Number(o.total) || 0), 0) : null,
    profit: money ? delivered.reduce((n, o) => n + (Number(o.profit) || 0), 0) : null,
    average: money && list.length ? Math.round(list.reduce((n, o) => n + (Number(o.total) || 0), 0) / list.length) : null,
  };

  // Orders per day (or per month), every slot present so gaps show as zero.
  const first = from || (list.length ? new Date(Math.min(...list.map((o) => +new Date(o.date)))) : new Date(now));
  const last = to ? new Date(+to - 1) : new Date(now);
  const monthly = (last - first) / 864e5 > 62;
  const slots = new Map();
  const cur = new Date(first.getFullYear(), first.getMonth(), monthly ? 1 : first.getDate());
  for (let i = 0; cur <= last && i < 400; i++) {
    slots.set(monthly ? monthKey(cur) : dayKey(cur), 0);
    if (monthly) cur.setMonth(cur.getMonth() + 1); else cur.setDate(cur.getDate() + 1);
  }
  list.forEach((o) => {
    const k = monthly ? monthKey(new Date(o.date)) : dayKey(new Date(o.date));
    if (slots.has(k)) slots.set(k, slots.get(k) + 1);
  });
  out.unit = monthly ? 'month' : 'day';
  out.series = [...slots].map(([key, n]) => ({ key, n }));

  // What sells and where orders come from.
  const posters = new Map(), sizes = new Map([['A4', 0], ['A3', 0], ['A5', 0]]), cities = new Map(), sources = new Map(), status = new Map();
  list.forEach((o) => {
    (o.lines || []).forEach((l) => {
      const qty = Number(l.qty) || 1;
      if (l.type === 'catalog') posters.set(l.name, (posters.get(l.name) || 0) + qty);
      const size = l.type === 'iris' ? 'A5' : String(l.size || 'A4').toUpperCase();
      if (sizes.has(size)) sizes.set(size, sizes.get(size) + qty);
    });
    const city = String(o.city || '').trim() || '—';
    cities.set(city, (cities.get(city) || 0) + 1);
    const source = String(o.source || '').split('|')[0].trim() || 'direct';
    sources.set(source, (sources.get(source) || 0) + 1);
    status.set(o.status, (status.get(o.status) || 0) + 1);
  });
  out.posters = ranked(posters, max);
  out.sizes = [...sizes].map(([key, n]) => ({ key, n }));
  out.cities = ranked(cities, max);
  out.sources = ranked(sources, max);
  out.status = STATUSES.map((key) => ({ key, n: status.get(key) || 0 }));
  out.basket = basketStats(list, { first, last, now });
  return out;
}

/** Posters in an order: catalogue posters, own designs and photo gifts, by quantity (Iris left out). */
export const postersIn = (o) =>
  (o.lines || []).reduce((n, l) => n + (l.type === 'catalog' || l.type === 'design' || l.type === 'template' ? Number(l.qty) || 1 : 0), 0);

/** Monday of d's week, as a day key. */
const weekKey = (d) => {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return dayKey(m);
};

/**
 * The 3-poster push, measured: of the orders with posters (cancelled and test
 * orders left out), the share with 3 or more and the average number of
 * posters, for the period and per week (per month past 4 months, per day up to
 * 2 weeks). { orders, pack3, share, avg, unit, series: [{ key, orders, pack3, share, avg }] }
 */
export function basketStats(list, { first, last, now = new Date() } = {}) {
  const withPosters = list.filter((o) => o.status !== 'Cancelled').map((o) => ({ o, n: postersIn(o) })).filter((x) => x.n > 0);
  const sum = (xs) => ({
    orders: xs.length,
    pack3: xs.filter((x) => x.n >= 3).length,
    share: xs.length ? xs.filter((x) => x.n >= 3).length / xs.length : null,
    avg: xs.length ? Math.round((xs.reduce((n, x) => n + x.n, 0) / xs.length) * 100) / 100 : null,
  });
  const out = sum(withPosters);
  const a = first || (withPosters.length ? new Date(Math.min(...withPosters.map((x) => +new Date(x.o.date)))) : new Date(now));
  const b = last || new Date(now);
  const days = (b - a) / 864e5;
  const unit = days > 120 ? 'month' : days > 14 ? 'week' : 'day';
  const keyOf = unit === 'month' ? monthKey : unit === 'week' ? weekKey : dayKey;
  const slots = new Map();
  const cur = new Date(a.getFullYear(), a.getMonth(), unit === 'month' ? 1 : a.getDate());
  for (let i = 0; cur <= b && i < 400; i++) {
    const k = keyOf(cur);
    if (!slots.has(k)) slots.set(k, []);
    if (unit === 'month') cur.setMonth(cur.getMonth() + 1); else cur.setDate(cur.getDate() + 1);
  }
  withPosters.forEach((x) => { const k = keyOf(new Date(x.o.date)); if (slots.has(k)) slots.get(k).push(x); });
  out.unit = unit;
  out.series = [...slots].map(([key, xs]) => ({ key, ...sum(xs) }));
  return out;
}

// ---------------------------------------------------------------- customers

/**
 * One entry per customer, found by phone number (06 12 34 56 78, +212 6…
 * and 212 6… are the same person). Newest order first; test orders left out.
 * spent: delivered totals, only when the orders carry costs (owner).
 */
export function customersFrom(orders) {
  const money = orders.some((o) => typeof o.cost === 'number');
  const byPhone = new Map();
  [...orders]
    .filter((o) => !o.test)
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .forEach((o) => {
      const key = intlPhone(o.phone) || `name:${String(o.name || '').trim().toLowerCase()}`;
      let c = byPhone.get(key);
      if (!c) {
        c = { key, name: o.name, phone: o.phone, city: o.city, lang: o.lang, last: o.date, first: o.date, ids: [], orders: 0, delivered: 0, returned: 0, cancelled: 0, spent: money ? 0 : null };
        byPhone.set(key, c);
      }
      c.ids.push(o.id);
      c.orders++;
      c.first = o.date; // older each time (sorted newest first)
      if (o.status === 'Delivered') { c.delivered++; if (money) c.spent += Number(o.total) || 0; }
      if (o.status === 'Returned') c.returned++;
      if (o.status === 'Cancelled') c.cancelled++;
    });
  return [...byPhone.values()];
}

/** Customers matching a search (name, phone digits, city), accents and case ignored. */
export function searchCustomers(list, q) {
  const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const t = norm(q).trim();
  if (!t) return list;
  const d = t.replace(/\D/g, '');
  return list.filter((c) => norm(c.name).includes(t) || norm(c.city).includes(t) || (d.length >= 3 && intlPhone(c.phone).includes(d.replace(/^0/, ''))));
}

// ---------------------------------------------------------------- board (kanban) and auto-send

/** The trigger stage when auto-send is on ('Confirmed' by default), '' when it is off. */
export const autoStage = (auto) => (auto?.on ? auto.stage || 'Confirmed' : '');

/**
 * The orders of one status change that go to Ameex after the Undo window:
 * they enter the trigger stage now (were elsewhere before) and have no
 * parcel yet. changes / before: { id: status }; find(id) -> order.
 */
export function autoSendIds(changes, before, find, auto) {
  const stage = autoStage(auto);
  if (!stage) return [];
  return Object.keys(changes || {}).filter((id) => {
    const o = find(id);
    return o && changes[id] === stage && before?.[id] !== stage && !String(o.tracking ?? '').trim();
  });
}

/**
 * An order in the trigger stage that nothing will send by itself: moved
 * there in the sheet (no "Auto send" mark from the admin), no parcel, no
 * failure. Its card gets a Send button.
 */
export const needsSendButton = (o, auto) => {
  const stage = autoStage(auto);
  return !!stage && o?.status === stage && !String(o.tracking ?? '').trim() && !o.autoQueued && !o.courierFailure;
};

/** Hours an order may wait in a stage before its card turns amber. */
export const STALE_HOURS = { New: 24, 'No answer': 24, 'Awaiting advance': 24, Confirmed: 48, 'Courier failed': 48 };

/** Since when the order is in its stage: its last status change, else when it was placed. */
export const stageSince = (o) => o?.statusAt || o?.date || '';

/** Stuck too long in its stage (tests never are). */
export function isStale(o, now = Date.now()) {
  const h = STALE_HOURS[o?.status];
  if (!h || o.test) return false;
  const t = Date.parse(stageSince(o));
  return Number.isFinite(t) && +now - t > h * 3600000;
}

/** "now", "5m", "3h", "2d" since a date. */
export function timeAgo(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.floor((+now - t) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

const customerKey = (o) => intlPhone(o?.phone) || `name:${String(o?.name || '').trim().toLowerCase()}`;
const refusedAtAmeex = (o) => /^REFUSE/i.test(String(o?.courierCode ?? '').trim());

/** Every customer's record, by phone (tests left out): key -> { orders, delivered, returned, refused, cancelled }. */
export function customerHistory(orders) {
  const out = new Map();
  (orders || []).forEach((o) => {
    if (o.test) return;
    const k = customerKey(o);
    const h = out.get(k) || { orders: 0, delivered: 0, returned: 0, refused: 0, cancelled: 0 };
    h.orders++;
    if (o.status === 'Delivered') h.delivered++;
    if (o.status === 'Returned') h.returned++;
    else if (refusedAtAmeex(o)) h.refused++;
    if (o.status === 'Cancelled') h.cancelled++;
    out.set(k, h);
  });
  return out;
}

/** One order's customer record, or null for a first order with nothing to say. */
export function historyOf(o, map) {
  const h = map?.get(customerKey(o));
  if (!h || (h.orders < 2 && !h.returned && !h.refused)) return null;
  return h;
}

/** "3 orders · 1 returned" (bad: returns or refusals, shown in red). */
export function historyText(h) {
  if (!h) return '';
  return [`${h.orders} ${h.orders === 1 ? 'order' : 'orders'}`, h.returned && `${h.returned} returned`, h.refused && `${h.refused} refused`].filter(Boolean).join(' · ');
}
export const historyBad = (h) => !!h && h.returned + h.refused > 0;

/** "Call back at": '' none, 'due' (time passed), 'soon' (within 30 min), 'later'. */
export function callBackState(o, now = Date.now()) {
  const t = Date.parse(o?.callBack ?? '');
  if (!Number.isFinite(t)) return '';
  if (t <= +now) return 'due';
  return t - now <= 30 * 60000 ? 'soon' : 'later';
}

/**
 * One board column, from a list already newest first. No answer: by call-back
 * time (soonest first), the ones without a time after them.
 */
export function columnOrders(list, status) {
  const items = (list || []).filter((o) => o.status === status);
  if (status !== 'No answer') return items;
  const at = (o) => { const t = Date.parse(o.callBack ?? ''); return Number.isFinite(t) ? t : Infinity; };
  return items.map((o, i) => [o, i]).sort((a, b) => (at(a[0]) - at(b[0])) || (a[1] - b[1])).map(([o]) => o);
}

/** Statuses whose header also shows the COD still on the road. */
export const COD_COLUMNS = ['Courier success', 'Shipped'];

/** A column's count, total and (Courier success, Shipped) the COD on the road. */
export function columnStats(items, status) {
  const out = { n: items.length, total: 0, cod: null };
  items.forEach((o) => { out.total += Number(o.total) || 0; });
  if (COD_COLUMNS.includes(status)) out.cod = items.reduce((n, o) => n + parcelCod(o), 0);
  return out;
}

/** A phone as the courier wants it: 06…, digits only (+212 / 00212 become 0). */
export function localPhone(phone) {
  let s = String(phone ?? '').replace(/[^\d+]/g, '');
  s = s.replace(/^(\+|00)212/, '0').replace(/^212(?=[5-7]\d{8}$)/, '0');
  if (/^[5-7]\d{8}$/.test(s)) s = '0' + s;
  return s.replace(/\D/g, '');
}

/**
 * The selected orders as a CSV for the courier (Excel opens it as is: UTF-8
 * BOM, ";" between columns). To collect = total − the advance already paid.
 * Cells starting with = + - @ get a ' first, so Excel never runs them.
 */
export function courierCsv(orders) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const note = (t) => String(t ?? '').split('\n').filter((l) => !/^(Language|Check):/.test(l.trim())).join(' ').trim();
  const head = ['Order ID', 'Name', 'Phone', 'City', 'Address', 'Items', 'Qty', 'To collect (MAD)', 'Advance paid (MAD)', 'Note'];
  const rows = (orders || []).map((o) => {
    const adv = o.advancePaid ? Number(o.advanceAmount) || 0 : 0;
    // The poster lines only ("2 × Atlas · A3 · 30 × 40 cm"), without prices, discount or delivery.
    const lines = String(o.items ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    const posters = lines.filter((l) => /^\d+\s*×/.test(l)).map((l) => l.replace(/\s*=\s*-?[\d\s.,]+MAD\s*$/i, ''));
    const items = (posters.length ? posters : lines).join(' + ');
    return [o.id, o.name, localPhone(o.phone), o.city, o.address, items, o.qty, Math.max(0, (Number(o.total) || 0) - adv), adv, note(o.notes)];
  });
  return '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
}
