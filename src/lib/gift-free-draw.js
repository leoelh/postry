// Drawing "Make it yours" on a canvas: paintPage is the phone's preview, the
// picture sent with the order and the admin's print file, so all three are the
// same page. Places and sizes are in page units; k: pixels per page unit.
import { layoutMessage, place } from './gift.js';
import { BEHIND, OLD, PAGE, slotOfItem, stickerOf } from './gift-free.js';
import { paintBg, toneOf } from './gift-bg.js';
import { splitText } from './emoji.js';
import { FAMILY, canvasOf, drawPhoto, measurer } from './gift-draw.js';
import { Art } from './gift-art.js';

const EMOJI_WIDE = 1.18; // an emoji in a text, for a font size of 1

// ---------------------------------------------------------------- texts

const hasEmoji = (s) => /[^\u0000-\u206F\uFB50-\uFEFC]/.test(s);
/** How a text is set: its size may come down so that it stays on the page. { size, lines, dirs, lineHeight, w, h } */
export function freeText(t) {
  const spec = { box: [0, 0, PAGE[0] - 40, PAGE[1] * 0.8], size: t.size, maxLines: 12, min: Math.min(1, Math.max(0.2, 10 / t.size)) };
  const plain = measurer(t.font);
  const measure = (s) => (hasEmoji(s) ? splitText(s).reduce((n, p) => n + (p.code ? EMOJI_WIDE : plain(p.text)), 0) : plain(s));
  const out = layoutMessage(t.text, spec, measure);
  return { ...out, measure, w: Math.max(...out.lines.map((l) => measure(l) * out.size)), h: out.lines.length * out.lineHeight };
}
/** Half the width and height of an item, before its turn. */
export function halfOf(it) {
  if (it.type !== 'text') return [it.w / 2, it.h / 2];
  if (!it.text.trim()) return [60, it.size * 0.7]; // an empty text can still be found
  const { w, h, size } = freeText(it);
  const pad = it.tag ? size * 0.4 : 0;
  return [w / 2 + pad, h / 2 + pad * 0.3];
}

function drawText(ctx, t, { bg, art, k }) {
  if (!t.text.trim()) return;
  const { size, lines, dirs, lineHeight, h, measure } = freeText(t);
  if (t.tag) {
    const [hw, hh] = halfOf(t);
    ctx.fillStyle = toneOf(bg);
    ctx.fillRect(-hw, -hh, hw * 2, hh * 2);
  }
  ctx.font = `${size}px ${FAMILY[t.font]}`;
  ctx.textRendering = 'geometricPrecision';
  ctx.fillStyle = t.ink;
  ctx.textBaseline = 'alphabetic';
  lines.forEach((line, i) => {
    const y = -h / 2 + (i + 0.5) * lineHeight + size * 0.32;
    ctx.direction = dirs[i];
    if (!hasEmoji(line)) { ctx.textAlign = 'center'; ctx.fillText(line, 0, y); return; }
    // Piece by piece, in the line's reading direction: the emojis are pictures.
    const rtl = dirs[i] === 'rtl';
    ctx.textAlign = 'left';
    let x = (measure(line) * size) / 2 * (rtl ? 1 : -1);
    for (const p of splitText(line)) {
      const w = (p.code ? EMOJI_WIDE : measure(p.text)) * size;
      const left = rtl ? x - w : x;
      if (p.code) {
        const e = size * 1.08;
        const img = art.emoji(p.code, e * k);
        if (img) ctx.drawImage(img, left + (w - e) / 2, y - size * 0.86, e, e);
      } else ctx.fillText(p.text, left, y);
      x += rtl ? -w : w;
    }
  });
}

// ---------------------------------------------------------------- stickers and photos

const oldParts = new Map(); // the decorations of older designs as paths, made once
function drawOld(ctx, it) {
  const kind = it.src.slice(4);
  if (!oldParts.has(kind)) oldParts.set(kind, OLD[kind].map((p) => ({ ...p, path: new Path2D(p.d) })));
  ctx.scale(it.w / 100, it.w / 100);
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const p of oldParts.get(kind)) {
    ctx.globalAlpha = p.alpha ?? 1;
    if (p.line) { ctx.lineWidth = p.line; ctx.strokeStyle = it.ink; ctx.stroke(p.path); } else { ctx.fillStyle = p.fill ?? it.ink; ctx.fill(p.path); }
  }
}
const put = (ctx, img, it) => { if (img) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, -it.w / 2, -it.h / 2, it.w, it.h); } };

const shapes = new Map(); // the paths of the photos' shapes, by what they are made from
function shapeOf(it) {
  const key = `${it.src}|${it.w}|${it.h}|${it.shape}`;
  if (!shapes.has(key)) {
    if (shapes.size > 120) shapes.clear();
    const { clip, paper, box } = slotOfItem(it);
    shapes.set(key, { box, clip: new Path2D(clip), paper: paper ? new Path2D(paper) : null });
  }
  return shapes.get(key);
}
const TONES = [['#DCCFC0', '#C9B8A6'], ['#E3C9C0', '#CFA99F'], ['#CDD3C3', '#B1BBA4'], ['#D3CDC6', '#B9B0A7']];
/** A frame still waiting for its photo. */
function drawEmpty(ctx, it, box) {
  const [x, y, w, h] = box;
  const [a, b] = TONES[(it.src - 1) % TONES.length];
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  const s = Math.min(w, h) * 0.3;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(s / 24, s / 24);
  ctx.translate(-12, -12);
  ctx.strokeStyle = ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 1.5;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke(new Path2D('M5 4h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2zM21 15.5l-5-5L5.5 20'));
  ctx.beginPath();
  ctx.arc(8.5, 9, 1.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** One photo in its shape, on its paper if it has one. paint(ctx, box) draws it. */
function drawFrame(ctx, it, k, paint) {
  const s = shapeOf(it);
  if (s.paper) {
    ctx.save();
    // Shadows are measured in pixels whatever the scale is: k keeps the print like the screen.
    ctx.shadowColor = 'rgba(40, 28, 16, 0.32)';
    ctx.shadowBlur = 7 * k;
    ctx.shadowOffsetY = 2.5 * k;
    ctx.fillStyle = '#fffdf8';
    ctx.fill(s.paper);
    ctx.restore();
  }
  ctx.clip(s.clip);
  paint(ctx, s.box);
}

/** One item at its place. env: { k, bg, art, photo(item, ctx, box) -> drawn or not }. */
export function drawItem(ctx, it, env) {
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate((it.rot * Math.PI) / 180);
  if (it.type === 'text') drawText(ctx, it, env);
  else if (it.type === 'emoji') put(ctx, env.art.emoji(it.src, it.w * env.k), it);
  else if (it.type === 'photo') drawFrame(ctx, it, env.k, (c, box) => { if (!env.photo(it, c, box)) drawEmpty(c, it, box); });
  else if (stickerOf(it.src)) put(ctx, env.art.sticker(it, env.k), it);
  else drawOld(ctx, it);
  ctx.restore();
}

/** The background, and the photo over it as strongly as the customer chose. behind(ctx) draws that photo, if there is one. */
export function paintBack(ctx, bg, art, photo, behind) {
  paintBg(ctx, bg, (file, ink) => art.bg(file, ink));
  if (!photo || !behind) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(...BEHIND.box);
  ctx.clip();
  ctx.globalAlpha = photo.show;
  behind(ctx);
  ctx.restore();
}

/** How the preview draws photos: from the pictures it has open. images: Map(slot -> picture). */
const fromImages = (project, images) => (it, ctx) => {
  const [photo, img] = [project.photos[it.src], images.get(it.src)];
  if (!photo || !img) return false;
  drawPhoto(ctx, img, photo, slotOfItem(it));
  return true;
};
const behindFrom = (project, images) => (images.get(0) ? (c) => drawPhoto(c, images.get(0), project.photos[0], BEHIND, { white: false }) : null);

// ---------------------------------------------------------------- the editor's canvas

export class FreeStage {
  /** ghost: what an empty text shows while it is being written. */
  constructor(canvas, view, { onReady = () => {}, ghost = '' } = {}) {
    Object.assign(this, { canvas, view, ghost, held: null, rev: 0 });
    // During a move only the item itself is drawn again: what is around it waits for the finger to leave.
    this.art = new Art({ onReady: () => { if (this.held) this.late = true; else this.rev++; onReady(); } });
  }

  resize(width) {
    const w = Math.min(this.view.w, Math.max(200, Math.round(width)));
    if (w === this.canvas.width) return false;
    this.canvas.width = w;
    this.canvas.height = Math.round((w * this.view.h) / this.view.w);
    this.held = null;
    return true;
  }

  get k() { return this.canvas.width / this.view.vb[2]; }

  env(project, images) { return { k: this.k, bg: project.free.bg, art: this.art, photo: fromImages(project, images) }; }

  start(canvas, clear) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (clear) ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(this.k, 0, 0, this.k, 0, 0);
    return ctx;
  }

  /**
   * While one item is moved, what is under it and over it does not change: two
   * pictures, made once, and only the item is drawn on each frame.
   * id 0: the photo behind everything. They are kept for the next move of the same
   * item, and can be made ahead (warm), so a move starts at once. rev counts what
   * is not in the project: pictures that arrived.
   */
  hold(id, now) {
    this.warm(id, now);
    this.held = this.spare;
  }

  keyOf(id, { free, photos }) { return JSON.stringify([id, this.rev, this.canvas.width, free.bg, free.items.map((x) => (x.id === id ? 0 : [x, photos[x.src]])), id ? photos[0] : 0]); }

  warm(id, { project, images }) {
    const { items } = project.free;
    const key = this.keyOf(id, project);
    if (this.spare?.key === key) return;
    const at = id === 0 ? -1 : items.findIndex((x) => x.id === id);
    const env = this.env(project, images);
    const layer = (old) => { const c = old ?? canvasOf(1, 1); if (c.width !== this.canvas.width) { c.width = this.canvas.width; c.height = this.canvas.height; } return c; };
    const had = this.spare;
    const under = layer(had?.under);
    const ctx = this.start(under, true);
    if (id === 0) paintBg(ctx, project.free.bg, (file, ink) => this.art.bg(file, ink));
    else {
      paintBack(ctx, project.free.bg, this.art, project.photos[0], behindFrom(project, images));
      items.slice(0, at).forEach((it) => drawItem(ctx, it, env));
    }
    const above = items.slice(at + 1);
    let over = had?.over ?? null;
    if (above.length) { over = layer(over); const c = this.start(over, true); above.forEach((it) => drawItem(c, it, env)); }
    this.spare = { id, key, under, over, top: above.length > 0 };
  }

  release() {
    this.held = null;
    if (this.late) this.rev++;
    this.late = false;
  }

  faint(ctx, it, photo, img) {
    const p = place(photo, slotOfItem(it));
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.translate(it.x, it.y);
    ctx.rotate((it.rot * Math.PI) / 180);
    ctx.translate(p.cx, p.cy);
    ctx.rotate((p.turn * Math.PI) / 180);
    ctx.scale(p.scale, p.scale);
    ctx.drawImage(img, -photo.w / 2, -photo.h / 2, photo.w, photo.h);
    ctx.restore();
  }

  /** editing: the id of the text being written. whole: the id of the photo being adjusted in its frame (the rest of it is seen, faint). */
  draw(project, images, { editing = '', whole = '' } = {}) {
    this.last = { project, images };
    const { canvas, spare } = this;
    const held = this.held ?? (spare && spare.id === editing && spare.key === this.keyOf(editing, project) ? spare : null); // still true: nothing to draw again
    const { bg, items } = project.free;
    const env = this.env(project, images);
    const ctx = this.start(canvas, false);
    const flat = (c) => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c, 0, 0); ctx.setTransform(this.k, 0, 0, this.k, 0, 0); };
    const one = (it) => {
      const ghost = it.type === 'text' && it.id === editing && !it.text.trim() && this.ghost;
      if (ghost) ctx.globalAlpha = 0.42;
      drawItem(ctx, ghost ? { ...it, text: ghost } : it, env);
      ctx.globalAlpha = 1;
    };
    if (held) {
      flat(held.under);
      const it = items.find((x) => x.id === held.id);
      if (it && it.id === whole && images.get(it.src)) this.faint(ctx, it, project.photos[it.src], images.get(it.src));
      if (it) one(it);
      else if (held.id === 0 && project.photos[0] && images.get(0)) {
        ctx.globalAlpha = project.photos[0].show;
        drawPhoto(ctx, images.get(0), project.photos[0], BEHIND, { white: false });
        ctx.globalAlpha = 1;
      }
      if (held.top) flat(held.over);
      return;
    }
    paintBack(ctx, bg, this.art, project.photos[0], behindFrom(project, images));
    items.forEach(one);
  }
}

/** Draws a whole page on a canvas of this width, once its pictures are there. */
export async function paintPage(canvas, { free, k, art, photo = () => false, back = null, behind = null, dx = 0, dy = 0 }) {
  await art.ready(free, k);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(k, 0, 0, k, dx, dy);
  paintBack(ctx, free.bg, art, back, behind);
  for (const it of free.items) drawItem(ctx, it, { k, bg: free.bg, art, photo });
  return canvas;
}

/** The project as a picture `height` pixels high. */
export async function freeSnapshot(view, project, images, height = 1200) {
  const canvas = canvasOf((height * view.w) / view.h, height);
  const k = canvas.width / view.vb[2];
  return paintPage(canvas, { free: project.free, k, art: new Art(), photo: fromImages(project, images), back: project.photos[0], behind: behindFrom(project, images) });
}

/** At print size. baked(slot, place) -> Promise of that photo cropped as the customer set it, at its size in print pixels. */
export async function freePrint({ view, project, w, h, k, baked, say }) {
  const { free, photos } = project;
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext('2d', { alpha: false });
  const art = new Art({ print: true });
  say('Loading the stickers and papers…');
  await art.ready(free, k);
  // Centred, like the other designs: less than a pixel each side.
  ctx.setTransform(k, 0, 0, k, (w - view.vb[2] * k) / 2, (h - view.vb[3] * k) / 2);
  const draw = (pic, box) => (c) => { c.imageSmoothingQuality = 'high'; c.drawImage(pic, ...box); };
  if (photos[0]) say('Placing the background photo…');
  const back = photos[0] ? await baked(0, BEHIND) : null;
  paintBack(ctx, free.bg, art, photos[0], back && draw(back, BEHIND.box));
  if (back) back.width = back.height = 1;
  const total = free.items.filter((x) => x.type === 'photo').length;
  let n = 0;
  for (const it of free.items) {
    let pic = null;
    if (it.type === 'photo') { say(`Placing photo ${++n} of ${total}…`); pic = await baked(it.src, slotOfItem(it)); }
    drawItem(ctx, it, { k, bg: free.bg, art, photo: (x, c, box) => { draw(pic, box)(c); return true; } });
    if (pic) pic.width = pic.height = 1; // 12 photos at this size would be a lot of memory
  }
  return canvas;
}
