// Pure helpers for the /admin pages: filters, counts, owner totals and the
// WhatsApp messages. Unit-tested in tests/admin.test.mjs. Nothing here talks
// to the server; money fields only exist on orders the server sent to an owner.

export const STATUSES = ['New', 'Confirmed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled', 'No answer'];

/** Status -> tone name used by the CSS (data-tone). */
export const TONE = {
  New: 'new', Confirmed: 'ok', Printing: 'work', Shipped: 'road', Delivered: 'done',
  Returned: 'back', Cancelled: 'off', 'No answer': 'wait',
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

// ---------------------------------------------------------------- messages

const MESSAGES = {
  fr: {
    confirm: 'Bonjour {first}, ici Postry.\nNous avons bien reçu votre commande {id} ({total} MAD, paiement à la livraison).\nPouvez-vous nous confirmer la commande et l\'adresse de livraison : {address}, {city} ?\nMerci !',
    shipped: 'Bonne nouvelle {first} ! Votre commande {id} est en route avec {courier}.{tracking}\nLe livreur vous appellera avant de passer. Montant à régler à la livraison : {total} MAD.',
    tracking: '\nNuméro de suivi : {tracking}',
    thanks: 'Merci {first} pour votre commande Postry !\nNous espérons qu\'elle vous plaît. Si vous avez un moment, envoyez-nous une photo au mur : ça nous fait toujours très plaisir.',
  },
  en: {
    confirm: 'Hello {first}, this is Postry.\nWe have received your order {id} ({total} MAD, cash on delivery).\nCould you confirm the order and the delivery address: {address}, {city}?\nThank you!',
    shipped: 'Good news {first}! Your order {id} is on its way with {courier}.{tracking}\nThe courier will call you before delivering. Amount to pay on delivery: {total} MAD.',
    tracking: '\nTracking number: {tracking}',
    thanks: 'Thank you {first} for your Postry order!\nWe hope you love it. If you have a moment, send us a photo of it on your wall: it always makes our day.',
  },
  ar: {
    confirm: 'السلام عليكم {first}، معك Postry.\nتوصلنا بطلبك رقم {id} ({total} درهم، الدفع عند الاستلام).\nهل يمكنك تأكيد الطلب وعنوان التوصيل: {address}، {city}؟\nشكرا لك!',
    shipped: 'خبر سار {first}! طلبك رقم {id} في الطريق إليك مع {courier}.{tracking}\nسيتصل بك الموزع قبل التوصيل. المبلغ المطلوب عند الاستلام: {total} درهم.',
    tracking: '\nرقم التتبع: {tracking}',
    thanks: 'شكرا {first} على طلبك من Postry!\nنتمنى أن ينال إعجابك. إذا سمح وقتك، أرسل لنا صورة له على الحائط، فهذا يسعدنا دائما.',
  },
};

export const MESSAGE_KINDS = ['confirm', 'shipped', 'thanks'];

/** The message that fits the order's status best. */
export function suggestedMessage(status) {
  if (status === 'Shipped') return 'shipped';
  if (status === 'Delivered') return 'thanks';
  return 'confirm';
}

const fillIn = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

/** WhatsApp text in the customer's language (French when unknown). */
export function message(kind, order) {
  const M = MESSAGES[order.lang] ?? MESSAGES.fr;
  const first = String(order.name ?? '').trim().split(/\s+/)[0] || '';
  const tracking = String(order.tracking ?? '').trim();
  return fillIn(M[kind], {
    first,
    id: order.id,
    total: order.total,
    address: String(order.address ?? '').trim(),
    city: String(order.city ?? '').trim(),
    courier: order.courier || 'Ameex',
    tracking: tracking ? fillIn(M.tracking, { tracking }) : '',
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
 * (New + No answer), 'flagged' (hinted test/duplicate, not marked yet) or
 * 'test' (marked Test). hideTests leaves marked Test orders out (default).
 */
export function filterOrders(orders, { status = 'all', city = '', range = [null, null], q = '', hideTests = true } = {}) {
  const [from, to] = range;
  return orders.filter((o) => {
    if (status === 'test') { if (!o.test) return false; }
    else {
      if (o.test && hideTests) return false;
      if (status === 'flagged') { if (o.test || !o.flags?.length) return false; }
      else if (status === 'toconfirm') { if (!TO_CONFIRM.includes(o.status)) return false; }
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
    if (o.test && hideTests) return;
    out.all++;
    out[o.status] = (out[o.status] ?? 0) + 1;
    if (TO_CONFIRM.includes(o.status)) out.toconfirm++;
    if (!o.test && o.flags?.length) out.flagged++;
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
 */
export function headStats(orders, now = new Date(), { money = orders.some((o) => typeof o.cost === 'number') } = {}) {
  const owner = money;
  const today = startOfDay(now);
  const week = startOfWeek(now);
  const out = {
    toConfirm: 0,
    today: 0, todayValue: 0,
    inDelivery: 0, inDeliveryValue: 0,
    deliveredWeek: 0, deliveredWeekValue: 0, deliveredWeekProfit: 0,
  };
  orders.forEach((o) => {
    if (o.test) return;
    if (TO_CONFIRM.includes(o.status)) out.toConfirm++;
    if (new Date(o.date) >= today) { out.today++; out.todayValue += o.total; }
    if (o.status === 'Shipped') { out.inDelivery++; out.inDeliveryValue += o.total; }
    if (o.status === 'Delivered' && new Date(o.statusAt || o.date) >= week) {
      out.deliveredWeek++;
      out.deliveredWeekValue += o.total;
      out.deliveredWeekProfit += o.profit ?? 0;
    }
  });
  if (!owner) ['todayValue', 'inDeliveryValue', 'deliveredWeekValue', 'deliveredWeekProfit'].forEach((k) => (out[k] = null));
  return out;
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
