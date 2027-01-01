// Drawing a "Design your gift" project on a canvas: the same photo, black and
// white and text code serves the phone's preview and the admin's print file.
import { place, layoutMessage, lineDir, yearBox } from './gift.js';
import { drawLine, forgetLines, lineFaces } from './gift-lines.js';
import playfair400 from '../assets/fonts/gift/playfair-display-latin-400-normal.woff2?url';
import playfair800 from '../assets/fonts/gift/playfair-display-latin-800-normal.woff2?url';
import poppins500 from '../assets/fonts/gift/poppins-latin-500-normal.woff2?url';
import playfairItalic from '../assets/fonts/gift/playfair-display-latin-500-italic.woff2?url';
import caveat from '../assets/fonts/gift/caveat-latin-600-normal.woff2?url';
import manrope from '../assets/fonts/gift/manrope-latin-600-normal.woff2?url';
import ruqaa from '../assets/fonts/gift/aref-ruqaa-arabic-400-normal.woff2?url';
import amiri from '../assets/fonts/gift/amiri-arabic-400-normal.woff2?url';
import anton from '@fontsource/anton/files/anton-latin-400-normal.woff2?url';
import plexArabic from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2?url';

const ARABIC = 'U+0600-06FF, U+0750-077F, U+200C-200E, U+FB50-FDFF, U+FE70-FEFC';
const LATIN = 'U+0000-05FF, U+2000-200B, U+2010-20FF';
// Message fonts: one Latin and one Arabic face under one name. Letters missing
// from a face (some Darija ones) come from "Simple", never from the device.
const MESSAGE_FACES = {
  handwritten: [['Postry Hand', caveat, LATIN], ['Postry Hand', ruqaa, ARABIC]],
  elegant: [['Postry Elegant', playfairItalic, LATIN], ['Postry Elegant', amiri, ARABIC]],
  simple: [['Postry Simple', manrope, LATIN], ['Postry Simple', plexArabic, ARABIC]],
  title: [['Postry Title', playfair400, LATIN], ['Postry Title', amiri, ARABIC]], // the fully editable gift only
};
export const FAMILY = {
  handwritten: '"Postry Hand", "Postry Simple", sans-serif',
  elegant: '"Postry Elegant", "Postry Simple", serif',
  simple: '"Postry Simple", sans-serif',
  title: '"Postry Title", "Postry Simple", serif',
};
/** The year's fonts, by the name and weight in design.svg. */
export const YEAR_FONTS = {
  'Playfair Display 400': playfair400, 'Playfair Display 800': playfair800, 'Poppins 500': poppins500, 'Anton 400': anton,
};
const yearFamily = (y) => `Postry Year ${y.font} ${y.weight}`;

const faces = new Map();
function face(family, url, range) {
  const key = `${family}|${url}`;
  if (!faces.has(key)) {
    const f = new FontFace(family, `url(${url})`, range ? { unicodeRange: range } : {});
    faces.set(key, f.load().catch((err) => { faces.delete(key); throw err; }));
  }
  return faces.get(key);
}
/** Loads fonts, then gives them to the page all at once: each one added makes the phone lay the page out again. */
const useFaces = async (list) => {
  const ready = await Promise.all(list.map((f) => face(...f)));
  ready.forEach((f) => { if (!document.fonts.has(f)) document.fonts.add(f); });
  forgetLines();
};

/** The fonts of one message style ("Simple" too: it fills in for the others). */
const messageFaces = (font) => [...(MESSAGE_FACES[font] ?? []), ...MESSAGE_FACES.simple];
export const loadMessageFont = (font) => useFaces(messageFaces(font));

/** Every font a template's texts need. */
export function loadFonts(view, project) {
  const list = [];
  if (view.texts.message) list.push(...messageFaces(project.message?.font ?? 'simple'));
  new Set((project.free?.items ?? []).filter((t) => t.type === 'text').map((t) => t.font)).forEach((f) => list.push(...messageFaces(f)));
  if (view.texts.lines) list.push(...messageFaces('simple'), ...lineFaces(view.texts.lines, { ARABIC, LATIN }, project.texts?.lines));
  const y = view.texts.year;
  if (y) list.push([yearFamily(y), YEAR_FONTS[`${y.font} ${y.weight}`]]);
  return useFaces(list);
}

export function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

const MEASURE_AT = 100;
let ruler = null;
/** Width of a text at font size 1, in one of the message fonts. */
export function measurer(font) {
  ruler ??= canvasOf(1, 1).getContext('2d');
  return (text) => {
    ruler.font = `${MEASURE_AT}px ${FAMILY[font]}`;
    ruler.direction = lineDir(text);
    return ruler.measureText(text).width / MEASURE_AT;
  };
}
export const messageLayout = (message, spec) => layoutMessage(message.text, spec, measurer(message.font));

/** The message in its spot. `k`: pixels per page unit; the canvas's corner is the page's corner. */
export function drawMessage(ctx, view, message, k) {
  const spec = view.texts.message;
  if (!spec || !message?.text.trim()) return;
  const { size, lines, dirs, lineHeight } = messageLayout(message, spec);
  ctx.save();
  ctx.setTransform(k, 0, 0, k, -view.vb[0] * k, -view.vb[1] * k);
  ctx.translate(spec.center[0], spec.center[1]);
  ctx.rotate((spec.rotation * Math.PI) / 180);
  ctx.font = `${size}px ${FAMILY[message.font]}`;
  ctx.textRendering = 'geometricPrecision';
  ctx.fillStyle = message.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const top = (-lines.length * lineHeight) / 2;
  lines.forEach((line, i) => {
    ctx.direction = dirs[i];
    ctx.fillText(line, 0, top + (i + 0.5) * lineHeight + size * 0.32);
  });
  ctx.restore();
}

/** Every rewritable text of the design. `k` as above. */
export function drawLines(ctx, view, texts, k) {
  for (const f of view.texts.lines ?? []) {
    ctx.save();
    ctx.setTransform(k, 0, 0, k, -view.vb[0] * k, -view.vb[1] * k);
    drawLine(ctx, f, texts?.[f.id], k);
    ctx.restore();
  }
}

/** The year, on its own layer: what the design puts over it still covers it. */
function drawYear(ctx, view, text, k, mask) {
  const y = view.texts.year;
  const [x0, y0, w, h] = y.mask.at;
  const s = (k * view.vb[2]) / view.w; // canvas pixels per mask pixel
  const layer = canvasOf(w * s, h * s);
  const c = layer.getContext('2d');
  c.setTransform(k, 0, 0, k, -view.vb[0] * k - x0 * s, -view.vb[1] * k - y0 * s);
  c.transform(...y.m);
  c.font = `${y.weight} ${y.size}px "${yearFamily(y)}"`;
  c.fillStyle = y.fill;
  const box = yearBox(text, y);
  c.translate(box.x, y.y);
  c.scale(box.len / c.measureText(box.text).width, 1);
  c.fillText(box.text, 0, 0);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(mask, 0, 0, layer.width, layer.height);
  ctx.drawImage(layer, x0 * s, y0 * s);
}

/** Black and white, by hand: canvas filters are missing on iPhones. Rec. 709 greys. */
export function toGrey(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** A photo in its slot, in the slot's own coordinates (the context is already there). White behind it. */
export function drawPhoto(ctx, img, photo, slot, { white = true } = {}) {
  const [x, y, w, h] = slot.box;
  const p = place(photo, slot);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  if (white) { ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h); }
  ctx.translate(p.cx, p.cy);
  ctx.rotate((p.turn * Math.PI) / 180);
  ctx.scale(p.scale, p.scale);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, -photo.w / 2, -photo.h / 2, photo.w, photo.h);
  ctx.restore();
}

const load = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('image'));
  img.src = src;
});
export const loadImage = load;

/** /gift/<id>/ files of a template, with its version so an old copy is never reused. */
export const giftUrl = (id, file, v = '') => `/gift/${id}/${file}${v ? `?v=${v}` : ''}`;

/** Everything the preview needs of one template: geometry, the design, the masks. */
export async function loadView(t) {
  if (t.free) { // nothing to fetch: it is drawn from the customer's choices
    const { rules } = await import('./gift-starts.js');
    return { free: true, id: t.id, name: t.name, vb: [0, 0, 595.28, 841.89], w: 1240, h: 1754, slots: [], texts: {}, rules };
  }
  const [view, over] = await Promise.all([
    fetch(giftUrl(t.id, 'view.json', t.v)).then((r) => { if (!r.ok) throw new Error('view'); return r.json(); }),
    load(giftUrl(t.id, 'over.webp', t.v)),
  ]);
  const masks = new Map();
  await Promise.all(view.slots.map(async (s) => masks.set(s.n, await load(s.mask.src))));
  if (view.texts.year) masks.set('year', await load(view.texts.year.mask.src));
  return { ...view, name: t.name, over, masks };
}

const EMPTY = '#d3cabc';

/**
 * The live preview. One canvas, redrawn from ready-made layers: only the photo
 * being moved is drawn again. images: Map(slot -> picture, already grey for the
 * black and white slots).
 */
export class Stage {
  constructor(canvas, view) {
    this.canvas = canvas;
    this.view = view;
    this.layers = new Map();
    this.sum = canvasOf(1, 1);
  }

  resize(width) {
    const { view } = this;
    const w = Math.min(view.w, Math.max(200, Math.round(width)));
    if (w === this.canvas.width) return false;
    this.canvas.width = this.sum.width = w;
    this.canvas.height = this.sum.height = Math.round((w * view.h) / view.w);
    this.layers.clear();
    return true;
  }

  layer(slot, photo, img) {
    const key = photo && img ? [photo.id, photo.zoom, photo.x, photo.y, photo.rot, photo.fit].join() : '';
    const had = this.layers.get(slot.n);
    if (had && had.key === key && had.img === img) return had;
    const s = this.canvas.width / this.view.w;
    const [x, y, w, h] = slot.mask.at;
    // Whole pixels, so neighbouring slots add up without a seam.
    const at = [Math.floor(x * s), Math.floor(y * s)];
    const c = had?.canvas ?? canvasOf(Math.ceil((x + w) * s) - at[0], Math.ceil((y + h) * s) - at[1]);
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = EMPTY;
    ctx.fillRect(0, 0, c.width, c.height);
    if (key) {
      const k = this.canvas.width / this.view.vb[2];
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.setTransform(k, 0, 0, k, -this.view.vb[0] * k - at[0], -this.view.vb[1] * k - at[1]);
      ctx.transform(...slot.m);
      drawPhoto(ctx, img, photo, slot);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(this.view.masks.get(slot.n), x * s - at[0], y * s - at[1], w * s, h * s);
    const made = { key, img, canvas: c, at };
    this.layers.set(slot.n, made);
    return made;
  }

  /** `ghost`: what an empty message shows, faint, while it is being written. Never in a snapshot or a print. */
  draw(project, images, { ghost = '' } = {}) {
    const { view, canvas } = this;
    const sum = this.sum.getContext('2d');
    sum.globalCompositeOperation = 'source-over';
    sum.clearRect(0, 0, canvas.width, canvas.height);
    sum.globalCompositeOperation = 'lighter'; // over + sum(mask × photo): see scripts/templates.mjs
    for (const slot of view.slots) {
      const l = this.layer(slot, project.photos[slot.n], images.get(slot.n));
      sum.drawImage(l.canvas, l.at[0], l.at[1]);
    }
    sum.imageSmoothingQuality = 'high';
    sum.drawImage(view.over, 0, 0, canvas.width, canvas.height);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(this.sum, 0, 0);
    const k = canvas.width / view.vb[2];
    if (view.texts.year) drawYear(ctx, view, project.texts.year, k, view.masks.get('year'));
    if (view.texts.lines) drawLines(ctx, view, project.texts.lines, k);
    if (view.texts.message && project.message.text.trim()) drawMessage(ctx, view, project.message, k);
    else if (view.texts.message && ghost) {
      ctx.globalAlpha = 0.4;
      drawMessage(ctx, view, { ...project.message, text: ghost }, k);
      ctx.globalAlpha = 1;
    }
  }
}

/** A picture small enough to move around smoothly on a phone (and grey if its slot is). */
export async function workingCopy(blob, { max = 1600, grey = false } = {}) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await load(url);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error('image');
    const k = Math.min(1, max / Math.max(w, h));
    const c = canvasOf(w * k, h * k);
    const ctx = c.getContext('2d', { willReadFrequently: grey });
    ctx.fillStyle = '#fff'; // a see-through PNG prints on white
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { img: grey ? toGrey(c) : c, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const toBlob = (canvas, type = 'image/png', quality) =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), type, quality));

/** The project as a picture `height` pixels high (the preview sent with the order, the cart's thumbnail). */
export async function snapshot(view, project, images, height = 1200) {
  await loadFonts(view, project);
  if (view.free) return (await import('./gift-free-draw.js')).freeSnapshot(view, project, images, height);
  const stage = new Stage(canvasOf(1, 1), view);
  stage.resize((height * view.w) / view.h);
  stage.draw(project, images);
  return stage.canvas;
}
