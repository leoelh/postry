// "Design your gift": the rules of a project (which photo goes where, how it is
// moved and zoomed, what the texts may hold). No DOM, no canvas: the page, the
// admin and the tests share it. Drawing is in gift-draw.js and gift-print.js.
//
// A project:
//   { v: 1, template, title, size: 'a4'|'a3', theme, texts: { year, lines: { id: text } }, message: { text, font, ink },
//     free?: the fully editable gift's own items (gift-free.js; view.rules reads them, so the shop's pages never load it),
//     photos: { '<slot>': { id, name, w, h, zoom, x, y, rot, fit, bw? } }, tray?: [{ id, name, w, h }] }
// id is where the original photo waits (IndexedDB on the customer's phone, the
// file's name in the order's Drive folder in the admin). x and y move the photo
// from the middle of its slot, in slot widths and heights. tray holds every photo
// added, used or not, in the customer's browser only: it never goes with the order.

export const PROJECT_V = 1;
export const MAX_ZOOM = 5;  // what a saved project may hold
export const EDIT_ZOOM = 4; // how far the editor goes
export const MAX_TRAY = 40; // photos waiting in one gift
export const MIN_DPI = 150;
export const PRINT_PX = { a4: [2480, 3508], a3: [3508, 4961] }; // 300 dpi
const PAGE_MM = { a4: 210, a3: 297 };
export const MAX_GIFTS = 10; // per order, like MAX_GIFTS in Code.gs
export const FONTS = ['handwritten', 'elegant', 'simple'];
export const SHOW = [0.1, 1, 0.35]; // how strongly a background photo is seen: from, to, at first

/** What a rewritable text says before the customer writes their own (some have one per language). */
export const lineSample = (f, lang = 'en') => (typeof f.default === 'string' ? f.default : f.default[lang] ?? f.default.en);
/** The texts that still hold our example where the customer's own words belong: names, notes. */
export const samplesLeft = (view, project) => (view.texts.lines ?? [])
  .filter((f) => f.own && (typeof f.default === 'string' ? [f.default] : Object.values(f.default)).includes(project.texts?.lines?.[f.id]));

export const newProject = (view, size = 'a4', lang = 'en') => ({
  v: PROJECT_V, template: view.id, title: view.name ?? view.id, size: size === 'a3' ? 'a3' : 'a4', theme: '',
  texts: {
    ...(view.texts.year ? { year: view.texts.year.default } : {}),
    ...(view.texts.lines ? { lines: Object.fromEntries(view.texts.lines.map((f) => [f.id, lineSample(f, lang)])) } : {}),
  },
  ...(view.texts.message ? { message: { text: '', font: view.texts.message.fonts[0], ink: view.texts.message.inks[0] } } : {}),
  ...(view.free ? { free: view.rules.fresh(lang) } : {}),
  photos: {},
});

// ---------------------------------------------------------------- photos

/** Quarter turns that keep a photo upright on a slot that lies on its side (0, 90, 180 or 270). */
export function uprightTurn(m) {
  const turn = -Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI / 90) * 90;
  return ((turn % 360) + 360) % 360;
}

/** The same for a slot; in the fully editable gift (`own`) a photo turns with the frame the customer turned. */
const upright = (slot) => (slot.own ? 0 : uprightTurn(slot.m));

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Where a photo sits in its slot, in the slot's own coordinates: its centre,
 * the scale of one photo pixel and the turn in degrees. x, y and zoom come back
 * within bounds: a photo that fills never leaves a gap, one that fits whole
 * never leaves the slot.
 */
export function place(photo, slot) {
  const [bx, by, bw, bh] = slot.box;
  const turn = (((photo.rot || 0) + upright(slot)) % 360 + 360) % 360;
  const [ew, eh] = turn % 180 ? [photo.h, photo.w] : [photo.w, photo.h];
  const zoom = clamp(Number(photo.zoom) || 1, 1, MAX_ZOOM);
  const base = photo.fit === 'fit' ? Math.min(bw / ew, bh / eh) : Math.max(bw / ew, bh / eh);
  const scale = base * zoom;
  const lx = Math.abs(ew * scale - bw) / (2 * bw);
  const ly = Math.abs(eh * scale - bh) / (2 * bh);
  const x = clamp(Number(photo.x) || 0, -lx, lx);
  const y = clamp(Number(photo.y) || 0, -ly, ly);
  return { cx: bx + bw * (0.5 + x), cy: by + bh * (0.5 + y), scale, turn, zoom, x, y };
}

/** The photo after a drag of (dx, dy) page units. */
export function moved(photo, slot, dx, dy) {
  const [a, b, c, d] = slot.m;
  const det = a * d - b * c;
  const next = { ...photo, x: (photo.x || 0) + (d * dx - c * dy) / det / slot.box[2], y: (photo.y || 0) + (a * dy - b * dx) / det / slot.box[3] };
  const p = place(next, slot);
  return { ...next, x: p.x, y: p.y };
}

/** The photo at another zoom: what is in the middle of the slot stays there. */
export function zoomed(photo, slot, zoom) {
  const was = place(photo, slot);
  const z = clamp(zoom, 1, MAX_ZOOM);
  const next = { ...photo, zoom: z, x: (was.x * z) / was.zoom, y: (was.y * z) / was.zoom };
  const p = place(next, slot);
  return { ...next, x: p.x, y: p.y };
}

/** Sharpness of a photo at print size, in dots per inch. */
export function dpiOf(photo, slot, view, size) {
  const unit = Math.sqrt(Math.abs(slot.m[0] * slot.m[3] - slot.m[1] * slot.m[2]));
  const mm = place(photo, slot).scale * unit * (PAGE_MM[size === 'a3' ? 'a3' : 'a4'] / view.vb[2]); // one photo pixel, printed
  return 25.4 / mm;
}
export const isBlurry = (photo, slot, view, size) => dpiOf(photo, slot, view, size) < MIN_DPI;

/** A photo as it is first put in a slot: filling it, centred. */
export const fresh = ({ id, name, w, h }, bw = false) => ({ id, name, w, h, zoom: 1, x: 0, y: 0, rot: 0, fit: 'fill', ...(bw ? { bw: true } : {}) });

/** Every photo of a project: the tray, and any used one it does not hold (a project saved before the tray). */
export function trayOf(project) {
  const out = (project.tray ?? []).map(({ id, name, w, h }) => ({ id, name, w, h }));
  const known = new Set(out.map((p) => p.id));
  for (const [n, { id, name, w, h }] of Object.entries(project.photos)) {
    if (n === '0' || known.has(id)) continue; // 0: the photo behind everything, not one to place
    known.add(id);
    out.push({ id, name, w, h });
  }
  return out;
}

const areaOf = (s) => Math.abs(s.m[0] * s.m[3] - s.m[1] * s.m[2]) * s.box[2] * s.box[3];
/** How far a photo's shape is from its slot's (0 = the same: nothing is cut off). */
function shapeGap(photo, slot) {
  const side = upright(slot) % 180 !== 0;
  return Math.abs(Math.log((side ? photo.h / photo.w : photo.w / photo.h) / (slot.box[2] / slot.box[3])));
}

/**
 * Puts the photos not used yet in the empty slots, the biggest slot first: the
 * photo whose shape fits best, and one that would print blurry only when no
 * other is left (then the sharpest). Returns { photos, placed: [slots] }.
 */
export function autoFill(project, view, size = project.size) {
  const photos = { ...project.photos };
  const used = new Set(Object.values(photos).map((p) => p.id));
  const placed = [];
  for (const s of view.slots.filter((x) => !photos[x.n]).sort((a, b) => areaOf(b) - areaOf(a) || a.n - b.n)) {
    const free = trayOf(project).filter((p) => !used.has(p.id));
    if (!free.length) break;
    const sharp = free.filter((p) => !isBlurry(fresh(p), s, view, size));
    const best = sharp.length
      ? sharp.reduce((a, b) => (shapeGap(b, s) < shapeGap(a, s) - 1e-9 ? b : a))
      : free.reduce((a, b) => (dpiOf(fresh(b), s, view, size) > dpiOf(fresh(a), s, view, size) + 1e-9 ? b : a));
    used.add(best.id);
    photos[s.n] = fresh(best);
    placed.push(s.n);
  }
  return { photos, placed };
}

/**
 * Puts a photo in slot n. When it is already in another slot, the two change
 * places (each spot keeps its black and white). Returns { photos, swapped: the other slot or null }.
 */
export function putPhoto(project, n, photo) {
  const photos = { ...project.photos };
  const was = photos[n];
  if (was?.id === photo.id) return { photos, swapped: null };
  const other = Object.keys(photos).map(Number).find((k) => k !== n && photos[k].id === photo.id);
  photos[n] = fresh(photo, was?.bw);
  if (other === undefined) return { photos, swapped: null };
  if (was) photos[other] = fresh(was, photos[other].bw); else delete photos[other];
  return { photos, swapped: was ? other : null };
}

/** Would this photo print blurry in slot n (in every slot when n is not given)? */
export const tooSmall = (photo, view, size, n = null) =>
  view.slots.filter((s) => n === null || s.n === n).every((s) => isBlurry(fresh(photo), s, view, size));

/** The slots still waiting for a photo, in reading order. */
export const emptySlots = (project, view) => view.slots.map((s) => s.n).sort((a, b) => a - b).filter((n) => !project.photos[n]);

// ---------------------------------------------------------------- texts

const AR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const LATIN = /[A-Za-z\u00C0-\u024F]/;
/** Reading direction of one line, from its first letter (like dir="auto"). */
export function lineDir(line) {
  for (const ch of String(line)) {
    if (AR.test(ch) && !/[\u0660-\u0669\u06F0-\u06F9\u060C\u061B\u061F]/.test(ch)) return 'rtl';
    if (LATIN.test(ch)) return 'ltr';
  }
  return AR.test(line) ? 'rtl' : 'ltr';
}

// What the bundled fonts can print: Latin with accents, Arabic (and Darija) letters, usual punctuation.
export const PRINTABLE = /[\n\u0020-\u007E\u00A0-\u00FF\u0152\u0153\u0178\u2013\u2014\u2018-\u201E\u2026\u20AC\u060C\u061B\u061F\u0621-\u0652\u0660-\u066D\u0670-\u06D3\u06F0-\u06F9\u200C\u200D]/u;

/** A message within its limits. `dropped`: something in it can't be printed (an emoji) and was left out. */
export function cleanMessage(raw, spec) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  let out = '';
  let dropped = false;
  for (const ch of text) {
    if (PRINTABLE.test(ch)) out += ch;
    else if (!/[\uFE0F\u200E\u200F\u2066-\u2069]/.test(ch)) dropped = true;
  }
  const lines = out.split('\n');
  if (lines.length > spec.maxLines) out = [...lines.slice(0, spec.maxLines - 1), lines.slice(spec.maxLines - 1).join(' ')].join('\n');
  return { text: [...out].slice(0, spec.maxChars).join(''), dropped };
}

export const MIN_TEXT = 0.42; // of the template's text size: about 9 pt on an A4

/**
 * Breaks a message into lines and finds the biggest size that fits its spot.
 * measure(text) is the text's width at font size 1. { size, lines, dirs, lineHeight, fits }
 */
export function layoutMessage(text, spec, measure) {
  const [, , bw, bh] = spec.box;
  // French spacing: "à toi !" or "« Bravo »" never leaves its mark alone on a line.
  const paras = String(text ?? '').trim().split('\n').map((p) => ({
    dir: lineDir(p),
    words: p.trim().replace(/\s+([!?:;»%؟]+)(?=\s|$)/g, '\u00A0$1').replace(/«\s+/g, '«\u00A0').split(/[^\S\u00A0]+/).filter(Boolean),
  }));
  const lead = AR.test(text) ? Math.max(1.5, spec.lead ?? 0) : spec.lead ?? 1.22;
  const widths = new Map();
  const width = (s) => { if (!widths.has(s)) widths.set(s, measure(s)); return widths.get(s); };
  const wrap = (size) => {
    const lines = [];
    const dirs = []; // a line cut from an Arabic sentence reads right to left, even "2027 !"
    for (const { words, dir } of paras) {
      let line = '';
      for (const w of words) {
        const longer = line ? `${line} ${w}` : w;
        if (line && width(longer) * size > bw) { lines.push(line); line = w; } else line = longer;
      }
      lines.push(line);
      while (dirs.length < lines.length) dirs.push(dir);
    }
    return { lines, dirs };
  };
  const min = spec.size * (spec.min ?? MIN_TEXT);
  for (let size = spec.size; ; size = Math.max(min, size * 0.97)) {
    const { lines, dirs } = wrap(size);
    const fits = lines.length <= spec.maxLines && lines.length * lead * size <= bh && lines.every((l) => width(l) * size <= bw);
    if (fits || size <= min) return { size, lines, dirs, lineHeight: lead * size, fits };
  }
}

/** Everything the customer wrote: shown with the order, to check the spelling. */
export const writtenText = (project) => (project?.free
  ? (project.free.items ?? project.free.texts ?? []).filter((t) => typeof t.text === 'string').map((t) => t.text.trim()).filter(Boolean).join('\n')
  : [project?.message?.text, ...Object.values(project?.texts?.lines ?? {})].map((t) => String(t ?? '').trim()).filter(Boolean).join('\n'));

/** "٢٠٢٧" or "2027 !" -> "2027": digits only, at most n. */
export const cleanYear = (raw, n = 4) => String(raw ?? '')
  .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
  .replace(/\D/g, '').slice(0, n);

/** How the year is set: fewer digits keep their shape (not stretched) and stay in the middle. */
export function yearBox(year, spec) {
  const text = cleanYear(year, spec.maxChars) || spec.default;
  const len = (spec.len * text.length) / spec.default.length;
  return { text, len, x: spec.x + (spec.len - len) / 2 };
}

// ---------------------------------------------------------------- saving and sending

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** A saved project made safe to open: unknown slots, fonts or values are left out. Null when it is not one of ours. */
export function readProject(raw, view) {
  if (!raw || typeof raw !== 'object' || raw.v !== PROJECT_V || raw.template !== view.id) return null;
  const out = newProject(view, raw.size);
  out.theme = typeof raw.theme === 'string' ? raw.theme.slice(0, 40) : '';
  if (out.texts.year !== undefined) out.texts.year = cleanYear(raw.texts?.year);
  for (const f of view.texts.lines ?? []) {
    const t = raw.texts?.lines?.[f.id];
    if (typeof t === 'string') out.texts.lines[f.id] = cleanMessage(t, f).text;
  }
  const spec = view.texts.message;
  if (spec) {
    const m = raw.message ?? {};
    out.message = {
      text: cleanMessage(m.text, spec).text,
      font: spec.fonts.includes(m.font) ? m.font : spec.fonts[0],
      ink: spec.inks.includes(m.ink) ? m.ink : spec.inks[0],
    };
  }
  if (view.free) out.free = view.rules.read(raw.free) ?? out.free;
  // The fully editable one has as many places as the customer chose, and one behind everything (0).
  const places = view.free ? [{ n: 0 }, ...view.rules.places(out.free)] : view.slots;
  for (const s of places) {
    const p = raw.photos?.[s.n];
    if (!p || typeof p.id !== 'string' || !(num(p.w) > 0) || !(num(p.h) > 0)) continue;
    out.photos[s.n] = {
      id: p.id, name: String(p.name ?? '').slice(0, 80), w: num(p.w), h: num(p.h),
      zoom: clamp(num(p.zoom, 1), 1, MAX_ZOOM), x: num(p.x), y: num(p.y),
      rot: ((Math.round(num(p.rot) / 90) * 90) % 360 + 360) % 360, fit: p.fit === 'fit' ? 'fit' : 'fill', ...(p.bw === true ? { bw: true } : {}),
      ...(s.n === 0 ? { show: clamp(num(p.show, SHOW[2]), SHOW[0], SHOW[1]) } : {}),
    };
  }
  if (view.free) out.free.bg = view.rules.background(out.free.bg, !!out.photos[0]);
  if (Array.isArray(raw.tray)) {
    out.tray = raw.tray.filter((p) => p && typeof p.id === 'string' && num(p.w) > 0 && num(p.h) > 0).slice(0, MAX_TRAY)
      .map((p) => ({ id: p.id, name: String(p.name ?? '').slice(0, 80), w: num(p.w), h: num(p.h) }));
  }
  return out;
}

/** The order's line keeps 300 letters: the rest is in the project, one tap away in the admin. */
export function shortened(s) {
  if (s.length <= 300) return s;
  let out = '';
  for (const ch of s) { if (out.length + ch.length > 299) break; out += ch; } // never half an emoji
  return `${out}…`;
}

const slug = (s) => String(s).replace(/\.[a-z0-9]+$/i, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'photo';
const EXT = { 'image/png': 'png', 'image/webp': 'webp' };
const nn = (n) => String(n).padStart(2, '0');

/** Name of a photo in the order's folder: "02-photo-05-plage.jpg" (order line 2, slot 5). */
export const photoFile = (pos, slot, p) => `${nn(pos)}-photo-${nn(slot)}-${slug(p.name)}.${EXT[p.mime] ?? 'jpg'}`;
export const projectFile = (pos) => `${nn(pos)}-project.json`;
export const previewFile = (pos) => `${nn(pos)}-preview.png`;

/**
 * project.json: the project with each photo named by its file in the folder.
 * The size is the cart line's (it can change in the cart). Photos the customer added
 * but did not use stay out of it.
 */
export function toFile(project, fileOf, size = project.size) {
  const photos = {};
  for (const [n, p] of Object.entries(project.photos)) photos[n] = { ...p, id: fileOf(Number(n), p) };
  const { tray, ...rest } = project;
  // The server reads message.text again when the admin saves a project (Code.gs, adminGiftFile_).
  return { ...rest, ...(rest.free || rest.texts?.lines ? { message: { text: shortened(writtenText(rest)) } } : {}), size, photos };
}

/** The photos, project and preview of one cart line, to upload: [{ fileId | json, name, mime }]. */
export function giftUploads(line, pos) {
  const names = new Map((line.files ?? []).map((f) => [f.slot, photoFile(pos, f.slot, f)]));
  return [
    ...(line.files ?? []).map((f) => ({ fileId: f.fileId, name: names.get(f.slot), mime: f.mime || 'image/jpeg' })),
    { json: toFile(line.project, (n) => names.get(n), line.size), name: projectFile(pos), mime: 'application/json' },
    ...(line.previewId ? [{ fileId: line.previewId, name: previewFile(pos), mime: 'image/png' }] : []),
  ];
}

// ---------------------------------------------------------------- the list of templates

export const CATEGORIES = ['couples', 'family-baby', 'friends-birthdays', 'calendars', 'minimal-text'];

/** The templates' own prices, as priceCart reads them (settings.template_prices): { id: { a4, a3 } }. */
export const templatePrices = (rows) => Object.fromEntries((Array.isArray(rows) ? rows : [])
  .filter((r) => Number(r.priceA4) > 0 || Number(r.priceA3) > 0)
  .map((r) => [r.id, { a4: Number(r.priceA4) || 0, a3: Number(r.priceA3) || 0 }]));

/** The gallery picture of a design (its empty page until it has one). */
export const mockOf = (t) => (t.mock ? `/gift/${t.id}/mock.webp?v=${t.mock}` : `/gift/${t.id}/over.webp?v=${t.v}`);
/** The same picture, small. */
export const thumbOf = (t) => (t.mock ? `/gift/${t.id}/thumb.webp?v=${t.mock}` : mockOf(t));

/**
 * The gallery: the built-in templates with the sheet's choices on top
 * (Templates tab: on or off, order, featured, category, own prices).
 */
export function mergeTemplates(list, rows, { all = false } = {}) {
  const by = new Map((Array.isArray(rows) ? rows : []).map((r) => [r.id, r]));
  return list
    .map((t, i) => {
      const r = by.get(t.id) ?? {};
      return {
        ...t, category: CATEGORIES.includes(r.category) ? r.category : t.category, active: r.active !== false,
        featured: r.featured === true, position: Number(r.position) > 0 ? Number(r.position) : 1000 + i,
        priceA4: Number(r.priceA4) > 0 ? Number(r.priceA4) : null, priceA3: Number(r.priceA3) > 0 ? Number(r.priceA3) : null,
      };
    })
    .filter((t) => all || t.active)
    .sort((a, b) => Number(b.featured) - Number(a.featured) || a.position - b.position);
}

/** "Make it yours", the design customers build themselves, always comes first; the rest keeps its order. */
export const ownFirst = (list) => [...list.filter((t) => t.free), ...list.filter((t) => !t.free)];

// On the home page: the Featured designs, then ones that look good side by side.
const SHOWCASE = ['the-moment', 'birthday-letter', 'love-letter', 'photo-dump-travel'];
export function homeGifts(list, rows, n) {
  const on = mergeTemplates(list, rows);
  const nice = SHOWCASE.map((id) => on.find((t) => t.id === id)).filter(Boolean);
  return [...new Set([...on.filter((t) => t.featured), ...nice, ...on])].slice(0, n);
}
