// Turning a cart + customer into what Apps Script receives, plus the
// WhatsApp fallback message. Pure functions: unit-tested in tests/order.test.mjs.
import { priceCart } from './pricing.js';
import { frameCm } from './frames.js';
import { giftUploads, shortened, writtenText } from './gift.js';

// Arabic-Indic (٠-٩) and Persian (۰-۹) digits typed on Arabic keyboards.
const toLatinDigits = (s) =>
  String(s ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

/** "+212 6 12-34.56 78" -> "0612345678"; null when it is not a Moroccan number. */
export function normalizePhone(raw) {
  const s = toLatinDigits(raw).replace(/[\s.\-()/]/g, '');
  if (!/^(\+?212|0)[5-7]\d{8}$/.test(s)) return null; // the brief's rule
  return '0' + s.replace(/^(\+?212|0)/, '');
}

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Every file to upload, in order, with a name that tells the retoucher what it is:
 * { fileId, item, name } (an image waiting in the browser), or { json } instead of
 * fileId for a photo gift's project.json. `mime` when it is not a JPEG.
 */
export function uploadsFor(items) {
  const out = [];
  items.forEach((it, i) => {
    const n = String(i + 1).padStart(2, '0');
    if (it.type === 'design' && it.fileId) {
      const heic = it.mime === 'image/heic';
      out.push({ fileId: it.fileId, item: i + 1, name: `${n}-design-${(it.size || 'a4').toUpperCase()}-${slug(it.fileName || 'image')}.${heic ? 'heic' : 'jpg'}`, ...(heic ? { mime: it.mime } : {}) });
    }
    if (it.type === 'template') giftUploads(it, i + 1).forEach((u) => out.push({ ...u, item: i + 1 }));
    if (it.type === 'iris') {
      (it.files ?? []).forEach((f, k) => out.push({ fileId: f.fileId, item: i + 1, name: `${n}-iris-${k + 1}-${slug(f.label || 'eye')}.jpg` }));
    }
  });
  return out;
}

const slug = (s) =>
  String(s).replace(/\.[a-z0-9]+$/i, '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'file';

/**
 * The order body for Apps Script. The server recomputes the total from its
 * own Settings; clientTotal is only there to flag a mismatch.
 */
export function buildOrder({ items, customer, settings, lang, token, source }) {
  const r = priceCart(items, settings);
  const uploads = uploadsFor(items);
  return {
    action: 'order',
    token,
    lang,
    customer: {
      name: clean(customer.name, 80),
      phone: normalizePhone(customer.phone) ?? clean(customer.phone, 20),
      city: clean(customer.city, 60),
      address: clean(customer.address, 300),
      note: clean(customer.note, 500),
    },
    items: r.lines.map((l) => {
      const base = { type: l.type, qty: l.qty, unit: l.unit };
      if (l.type === 'catalog') return { ...base, id: l.id, name: l.name?.en || l.name?.fr || l.id, size: l.size, orient: l.orient === 'landscape' ? 'landscape' : 'portrait', ...(l.mat ? { mat: true } : {}) };
      if (l.type === 'design') return { ...base, size: l.size, fit: l.fit, orient: l.orient, ...(l.mat ? { mat: true } : {}), fileName: clean(l.fileName, 80), width: l.width, height: l.height };
      if (l.type === 'template') {
        const P = l.project ?? {};
        return {
          ...base, id: l.id, name: clean(l.name, 60), size: l.size, orient: 'portrait', theme: clean(l.theme, 40),
          message: shortened(writtenText(P)), year: clean(P.texts?.year, 4), photos: (l.files ?? []).length,
        };
      }
      return {
        ...base, format: l.format, eyes: l.eyes, bg: l.bg, layout: l.layout,
        names: clean(l.names, 40), date: clean(l.date, 20),
        eyesDetail: (l.files ?? []).map((f) => ({ label: clean(f.label, 40), width: f.w, height: f.h, crop: f.crop })),
      };
    }),
    files: uploads.length,
    clientTotal: r.total,
    source,
  };
}

/** Plain-text order for wa.me when the sheet can't be reached. */
export function whatsappText({ items, customer, settings, lang, strings }) {
  const r = priceCart(items, settings);
  const cur = lang === 'ar' ? 'درهم' : 'MAD';
  const lines = r.lines.map((l) => {
    // "Freedom, A4 23 × 30 cm, vertical"
    const frame = () => {
      const o = l.orient === 'landscape' ? 'landscape' : 'portrait';
      return `${String(l.size).toUpperCase()} \u2066${frameCm(l.size, o, settings)}\u2069 ${strings.cm ?? 'cm'}, ${strings.orient?.[o] ?? o}${l.mat ? `, ${strings.mat ?? 'white margin'}` : ''}`;
    };
    const what =
      l.type === 'catalog' ? `${l.name?.en || l.name?.fr || l.id}, ${frame()}`
      : l.type === 'design' ? `${strings.design}, ${frame()}`
      : l.type === 'template' ? `${strings.gift ?? 'Photo gift'} “${l.name}”, ${frame()}`
      : `${strings.irisNames?.[l.format] ?? 'Iris'} (${l.eyes})`;
    return `- ${l.qty} × ${what} = ${l.total} ${cur}`;
  });
  const hasFiles = uploadsFor(items).length > 0;
  return [
    strings.waIntro,
    ...lines,
    r.discount ? `${strings.discount}: -${r.discount} ${cur}` : '',
    `${strings.delivery}: ${r.delivery ? `${r.delivery} ${cur}` : strings.free}`,
    `${strings.total}: ${r.total} ${cur}`,
    '',
    clean(customer.name, 80),
    normalizePhone(customer.phone) ?? clean(customer.phone, 20),
    [clean(customer.city, 60), clean(customer.address, 300)].filter(Boolean).join(', '),
    clean(customer.note, 500),
    '',
    hasFiles ? strings.waImages : '',
  ].filter((x, i, a) => x !== '' || (i > 0 && a[i - 1] !== '')).join('\n').trim();
}
