// The fully editable photo gift ("Make it yours"): everything on the page is an
// item the customer can move, resize, turn, copy or remove. No DOM, no canvas:
// the editor, the print and the tests share it.
//
// project.free:
//   { layout, shape, bg: { type, value, under?, was? }, items: [item] }   drawn in this order, z = its place in the list
//   photo    { id, type, src, x, y, w, h, rot, z, shape }           src: its number in project.photos (1 to 12)
//   text     { id, type, text, font, ink, size, x, y, rot, z, tag? } tag: a strip of the background's colour behind it
//   sticker  { id, type, src, x, y, w, h, rot, z, ink? }            src: src/data/stickers.json (or old:<kind>, see OLD)
//   emoji    { id, type, src, x, y, w, h, rot, z }                  src: its Twemoji code
// x, y: the middle of the thing on the page. Sizes and places are in page units:
// 1 = 1 pt on an A4. A photo as the background is project.photos[0]: a photo like
// the others, in BEHIND, with `show`, how strongly it is seen over bg.under: white paper
// (designs made before 2027-01-02 may have a colour or a pattern there). bg.was: the background it replaced.
// Designs saved before the items (n, texts, deco) are read by migrate().
import STICKERS from '../data/stickers.json' with { type: 'json' };
import { SHOW } from './gift.js';
import { BACKGROUNDS, toneOf } from './gift-bg.js';
import { START_TEXTS } from './gift-words.js';
import { emojiCodes, splitText } from './emoji.js';

export { SHOW };
export const PAGE = [595.28, 841.89];
const [W, H] = PAGE;
export const MAX_ITEMS = 40;
export const MAX_PHOTOS = 12;
export const TEXT_CHARS = 120;
export const TEXT_LINES = 6;
export const FREE_FONTS = ['title', 'handwritten', 'elegant', 'simple'];
export const TEXT_SIZE = [12, 130]; // 12 pt on an A4: still easy to read in its frame
export const PHOTO_SIZE = [56, 900];
export const EMOJI_SIZE = [14, 560];
export const SHAPES = ['straight', 'round', 'arch', 'polaroid', 'torn'];
export const INKS = ['#191715', '#2E231C', '#1F3A2E', '#1F3557', '#7A1C2B', '#C8434A', '#D98E95', '#A07C45', '#93A488', '#FAF5EA', '#FFFFFF'];
const [DARK, LIGHT] = [INKS[2], INKS[9]];

/** The photo behind everything: its place is the whole page. */
export const BEHIND = { n: 0, m: [1, 0, 0, 1, 0, 0], box: [0, 0, W, H], bw: false };
/** Strong enough to be judged like a photo (sharpness), and to get in the way of a text. */
export const isStrong = (photo) => (photo?.show ?? 0) >= 0.6;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const f1 = (v) => Number(v.toFixed(2));
/** Degrees between -180 and 180. */
export const turn = (deg) => { const r = ((deg % 360) + 540) % 360 - 180; return Math.abs(r) < 0.05 ? 0 : f1(r); };

// ---------------------------------------------------------------- layouts

const GAP = 14;
const AREA = [40, 146, W - 80, 560];         // between the title and the message
const FULL = [30, 30, W - 60, H - 60];       // the whole page, but not under the frame's edge
const ROWS = { 1: [1], 2: [2], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [3, 3], 7: [2, 3, 2], 8: [3, 2, 3], 9: [3, 3, 3], 10: [3, 4, 3], 11: [4, 3, 4], 12: [4, 4, 4] };
const FULL_ROWS = { 1: [1], 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [2, 1, 2], 6: [2, 2, 2], 7: [2, 3, 2], 8: [2, 2, 2, 2], 9: [3, 3, 3], 10: [2, 3, 2, 3], 11: [3, 3, 2, 3], 12: [3, 3, 3, 3] };
const TILT = [-5, 4, -3, 6, 3, -6, 5, -4, 2, -5, 6, -3];
const [THIN, WIDE] = [0.72, 1.45]; // the shapes a phone photo fills without losing a face

/** 'free': every photo is where the customer put it. The others place the photos themselves. */
export const LAYOUTS = ['free', 'grid', 'hero', 'columns', 'tilt', 'full'];
export const layoutsFor = (n) => (n < 2 ? ['free', 'grid', 'tilt', 'full'] : LAYOUTS);

/** Rows of cells in a box. `cap`: no cell longer or thinner than a photo likes; what is left goes around them. */
function rows(counts, [x, y, w, h], gap, cap = true) {
  const rh = (h - gap * (counts.length - 1)) / counts.length;
  const made = counts.map((c) => {
    let cw = (w - gap * (c - 1)) / c;
    let ch = rh;
    if (cap && cw / ch < THIN) ch = cw / THIN;
    if (cap && cw / ch > WIDE) cw = ch * WIDE;
    return { c, cw, ch };
  });
  let top = y + (h - made.reduce((s, r) => s + r.ch, 0) - gap * (made.length - 1)) / 2;
  const out = [];
  for (const { c, cw, ch } of made) {
    const left = x + (w - c * cw - gap * (c - 1)) / 2;
    for (let i = 0; i < c; i++) out.push([left + i * (cw + gap), top, cw, ch, 0]);
    top += ch + gap;
  }
  return out;
}

function hero(n) {
  const [x, y, w, h] = AREA;
  if (n <= 4) { // the big one, the others beside it
    const bw = w * 0.61;
    const bh = bw / THIN;
    const top = y + (h - bh) / 2;
    return [[x, top, bw, bh, 0], ...rows(Array(n - 1).fill(1), [x + bw + GAP, top, w - bw - GAP, bh], GAP)];
  }
  const m = n - 1; // the big one, the others in one or two rows under it
  const counts = m <= 5 ? [m] : [Math.ceil(m / 2), Math.floor(m / 2)];
  const cw = (w - GAP * (counts[0] - 1)) / counts[0];
  const small = Math.min(cw / 0.78, (230 - GAP * (counts.length - 1)) / counts.length);
  const under = small * counts.length + GAP * counts.length;
  return [[x, y, w, h - under, 0], ...rows(counts, [x, y + h - under + GAP, w, under - GAP], GAP)];
}

function columns(n) {
  const [x, y, w, h] = AREA;
  const c = n <= 4 ? 2 : 3;
  const cw = (w - GAP * (c - 1)) / c;
  const out = [];
  for (let i = 0; i < c; i++) {
    const m = Math.floor(n / c) + (i >= c - (n % c) ? 1 : 0);
    const weights = Array.from({ length: m }, (_, k) => ((k + i) % 2 ? 1 : 1.35));
    const unit = (h - GAP * (m - 1)) / weights.reduce((a, b) => a + b, 0);
    const heights = weights.map((v) => Math.min(v * unit, cw / 0.62));
    const spare = h - heights.reduce((a, b) => a + b, 0) - GAP * (m - 1);
    let top = y + spare * (i % 2 ? 0.75 : 0.25);
    for (const ch of heights) { out.push([x + i * (cw + GAP), top, cw, ch, 0]); top += ch + GAP; }
  }
  return out;
}

/** The places of n photos: [x, y, w, h, degrees], in reading order. */
export function cells(layout, n) {
  if (layout === 'hero') return hero(n);
  if (layout === 'columns') return columns(n);
  if (layout === 'full') return rows(FULL_ROWS[n], FULL, 10, false);
  if (layout === 'tilt') {
    return rows(ROWS[n], [AREA[0] + 14, AREA[1] + 14, AREA[2] - 28, AREA[3] - 28], 6)
      .map(([x, y, w, h], i) => [x + (i % 2 ? 4 : -4), y + (i % 3 === 1 ? -9 : 7), w, h, TILT[i] * (n > 6 ? 0.8 : 1)]);
  }
  return rows(ROWS[n], AREA, GAP);
}

// ---------------------------------------------------------------- the shapes of the photos

const rect = (x, y, w, h) => `M${f1(x)} ${f1(y)}H${f1(x + w)}V${f1(y + h)}H${f1(x)}Z`;
/** The same numbers every time for the same seed. */
function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * The edge of a sheet torn by hand: long waves, a tear that wanders, a few
 * bites. `inset`: how far inside the box it runs; `loose`: how much more one
 * side may be torn away than another.
 */
function torn(w, h, inset, amp, seed, loose = 0) {
  const roll = dice(seed);
  const step = Math.max(1.6, Math.min(w, h) / 80);
  const inner = [0, 1, 2, 3].map(() => inset + roll() * loose); // top, right, bottom, left
  const [T, R, B, L] = inner;
  const points = [];
  const side = (from, to, nx, ny) => { // nx, ny: towards the middle of the photo
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const len = Math.hypot(dx, dy);
    const [n1, p1, n2, p2] = [1 + roll() * 1.6, roll() * 6.28, 3 + roll() * 3, roll() * 6.28];
    let drift = 0;
    let bite = 0;
    for (let at = 0; at < len; at += step * (0.45 + roll() * 1.1)) {
      const t = at / len;
      drift = drift * 0.86 + (roll() - 0.5) * 0.62;
      bite = roll() < 0.035 ? 0.9 + roll() * 0.7 : bite * 0.72;
      const calm = Math.min(1, t * 9, (1 - t) * 9 + 0.15); // towards the corners it comes back to its line
      const d = amp * calm * (0.42 * Math.sin(t * n1 * 6.28 + p1) + 0.26 * Math.sin(t * n2 * 6.28 + p2) + drift * 0.8 + bite);
      points.push([from[0] + dx * t + nx * d, from[1] + dy * t + ny * d]);
    }
  };
  const [x0, y0, x1, y1] = [-w / 2 + L, -h / 2 + T, w / 2 - R, h / 2 - B];
  side([x0, y0], [x1, y0], 0, 1);
  side([x1, y0], [x1, y1], -1, 0);
  side([x1, y1], [x0, y1], 0, -1);
  side([x0, y1], [x0, y0], 1, 0);
  // Never outside its box, whatever the dice say.
  return `M${points.map(([x, y]) => `${f1(clamp(x, -w / 2, w / 2))} ${f1(clamp(y, -h / 2, h / 2))}`).join('L')}Z`;
}

/** One photo's place: its box and matrix like the other designs' slots, what cuts it (clip) and the paper under it. */
function slotOf([x, y, w, h, deg], n, shape) {
  const r = (deg * Math.PI) / 180;
  const m = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), x + w / 2, y + h / 2];
  const s = Math.min(w, h);
  const box = [-w / 2, -h / 2, w, h];
  const slot = { n, m, box, bw: false };
  if (shape === 'polaroid') {
    const [edge, foot] = [s * 0.055, s * 0.17];
    slot.box = [-w / 2 + edge, -h / 2 + edge, w - 2 * edge, h - edge - foot];
    return { ...slot, clip: rect(...slot.box), paper: rect(...box) };
  }
  if (shape === 'torn') {
    const amp = clamp(s * 0.022, 2.4, 6);
    return { ...slot, clip: torn(w, h, amp * 2.9, amp * 0.95, n * 7919 + 17, amp * 1.7), paper: torn(w, h, amp * 0.9, amp * 0.8, n * 104729 + 5) };
  }
  if (shape === 'round') {
    const c = s * 0.1;
    const [l, t] = [-w / 2, -h / 2];
    const a = `A${f1(c)} ${f1(c)} 0 0 1`;
    return { ...slot, clip: `M${f1(l + c)} ${f1(t)}H${f1(l + w - c)}${a} ${f1(l + w)} ${f1(t + c)}V${f1(t + h - c)}${a} ${f1(l + w - c)} ${f1(t + h)}H${f1(l + c)}${a} ${f1(l)} ${f1(t + h - c)}V${f1(t + c)}${a} ${f1(l + c)} ${f1(t)}Z` };
  }
  if (shape === 'arch') {
    const ry = Math.min(w / 2, h * 0.45);
    return { ...slot, clip: `M${f1(-w / 2)} ${f1(h / 2)}V${f1(-h / 2 + ry)}A${f1(w / 2)} ${f1(ry)} 0 0 1 ${f1(w / 2)} ${f1(-h / 2 + ry)}V${f1(h / 2)}Z` };
  }
  return { ...slot, clip: rect(...box) };
}

/** One photo in this shape, 80 × 100 around 0,0: the button that offers it. */
export const sampleShape = (shape) => slotOf([-40, -50, 80, 100, 0], 3, shape);

/** A photo item's place, like a slot of the other designs. */
export const slotOfItem = (it) => ({ ...slotOf([it.x - it.w / 2, it.y - it.h / 2, it.w, it.h, it.rot], it.src, it.shape), own: true });
/** The places of all its photos. */
export const freeSlots = (free) => photosOf(free).map(slotOfItem);

// ---------------------------------------------------------------- stickers

const LIB = new Map(STICKERS.map((s) => [s.id, s]));
/** The library, by category, in its order. `off`: no longer offered, still drawn in the designs that have it. */
export const LIBRARY = STICKERS.filter((s) => !s.off);
export const CATEGORIES = [...new Set(LIBRARY.map((s) => s.cat))];
export const stickerOf = (src) => LIB.get(src) ?? null;
const oldKind = (src) => (typeof src === 'string' && src.startsWith('old:') && Object.hasOwn(OLD, src.slice(4)) ? src.slice(4) : null);
/** Height for a width of 1. */
export const ratioOf = (it) => {
  if (it.type === 'emoji') return 1;
  const s = stickerOf(it.src);
  return s ? s.h / s.w : oldRatio(oldKind(it.src));
};
/** From how small to how wide an item goes. A sticker stops where it would print under 150 dpi on an A4. */
export function widthsOf(it) {
  if (it.type === 'photo') return PHOTO_SIZE;
  if (it.type === 'emoji') return EMOJI_SIZE;
  const s = stickerOf(it.src);
  return [Math.min(14, 14 / ratioOf(it)), s ? f1((s.w / 150) * 72) : 420];
}
export const isTintable = (it) => it.type === 'text' || (it.type === 'sticker' && (!!stickerOf(it.src)?.tint || !!oldKind(it.src)));

const ringOf = (n, r1, r2, off = -90) => `M${Array.from({ length: n * 2 }, (_, i) => {
  const a = ((off + (i * 180) / n) * Math.PI) / 180;
  const r = i % 2 ? r2 : r1;
  return `${f1(Math.cos(a) * r)} ${f1(Math.sin(a) * r)}`;
}).join('L')}Z`;
const HEART = 'M0 42C-46 8-50-10-50-20C-50-36-38-45-26-45C-14-45-5-38 0-28C5-38 14-45 26-45C38-45 50-36 50-20C50-10 46 8 0 42Z';
const petals = Array.from({ length: 6 }, (_, i) => {
  const a = (i * Math.PI) / 3;
  const p = (x, y) => `${f1(x * Math.cos(a) - y * Math.sin(a))} ${f1(x * Math.sin(a) + y * Math.cos(a))}`;
  return `M${p(0, -7)}C${p(-24, -22)} ${p(-17, -50)} ${p(0, -49)}C${p(17, -50)} ${p(24, -22)} ${p(0, -7)}Z`;
}).join('');
const leafAt = (x, y, deg, l) => {
  const a = (deg * Math.PI) / 180;
  const p = (u, v) => `${f1(x + u * Math.cos(a) - v * Math.sin(a))} ${f1(y + u * Math.sin(a) + v * Math.cos(a))}`;
  return `M${p(0, 0)}C${p(l * 0.25, -l * 0.27)} ${p(l * 0.75, -l * 0.27)} ${p(l, 0)}C${p(l * 0.75, l * 0.27)} ${p(l * 0.25, l * 0.27)} ${p(0, 0)}Z`;
};
const zig = (x, dir) => Array.from({ length: 7 }, (_, i) => `${x + (i % 2 ? 3.5 * dir : 0)} ${f1(dir > 0 ? -13 + (i * 26) / 6 : 13 - (i * 26) / 6)}`).join('L');

/** The decorations of designs made before the sticker library: no longer offered, drawn as the customer saw them.
 *  100 wide around 0,0. Each part: { d, fill | line, alpha }; no fill = the ink. */
export const OLD = {
  heart: [{ d: HEART }],
  heartline: [{ d: HEART, line: 6 }],
  star: [{ d: ringOf(5, 50, 21) }],
  sparkle: [{ d: 'M0-50C4-12 12-4 50 0C12 4 4 12 0 50C-4 12-12 4-50 0C-12-4-4-12 0-50Z' }],
  flower: [{ d: petals }, { d: 'M0-11A11 11 0 1 1 0 11A11 11 0 1 1 0-11Z', fill: '#E8C36A' }],
  sprig: [
    { d: 'M0 50C-2 20 0-10 6-36', line: 2.4 },
    { d: [[0, 34, -28, 26], [0, 34, 208, 26], [-0.6, 14, -32, 25], [-0.6, 14, 212, 25], [0.6, -6, -36, 22], [0.6, -6, 212, 22], [3, -22, -38, 17], [3, -22, 210, 17], [6, -34, -74, 17]].map((l) => leafAt(...l)).join('') },
  ],
  bow: [
    { d: 'M-4 2C-14 18-24 32-34 44L-20 42L-14 50C-6 36 0 20 4 6Z' }, { d: 'M4 2C14 18 24 32 34 44L20 42L14 50C6 36 0 20-4 6Z' },
    { d: 'M0-6C-14-30-50-40-50-14C-50 14-14 14 0 2C14 14 50 14 50-14C50-40 14-30 0-6Z' }, { d: 'M-8-11H8V5H-8Z', fill: '#00000033' },
  ],
  tape: [{ d: `M${zig(-50, 1).split('L').reverse().join('L')}L${zig(50, -1).split('L').reverse().join('L')}Z`, alpha: 0.55 }],
};
const oldRatio = (kind) => (kind === 'tape' ? 0.26 : 1);

// ---------------------------------------------------------------- the list of items

const LETTER = { photo: 'p', text: 't', sticker: 's', emoji: 'e' };
/** An id not used yet: t4, s1… */
export function freeId(items, type) {
  for (let i = 1; ; i++) if (!items.some((x) => x.id === LETTER[type] + i)) return LETTER[type] + i;
}
const numbered = (items) => items.map((x, i) => (x.z === i ? x : { ...x, z: i }));
/** The photos, in the order the layouts place them. */
export const photosOf = (free) => free.items.filter((x) => x.type === 'photo').sort((a, b) => a.src - b.src);
export const textsOf = (free) => free.items.filter((x) => x.type === 'text');
export const itemOf = (free, id) => free.items.find((x) => x.id === id) ?? null;
export const withItem = (free, next) => ({ ...free, items: free.items.map((x) => (x.id === next.id ? next : x)) });

/** The first photo number not used, or null when there are already 12. */
export function nextSlot(free) {
  const used = new Set(photosOf(free).map((p) => p.src));
  for (let n = 1; n <= MAX_PHOTOS; n++) if (!used.has(n)) return n;
  return null;
}

/** Another layout: the photos take its places (not for 'free'). With photos all over the page the texts get a strip behind them, and lose it with the others. */
export function withLayout(free, wanted) {
  const list = photosOf(free);
  const layout = layoutsFor(list.length).includes(wanted) ? wanted : 'grid';
  const was = free.layout === 'full';
  const now = layout === 'full';
  const at = new Map(layout === 'free' || !list.length ? [] : cells(layout, list.length).map(([x, y, w, h, deg], i) => [list[i].id, { x: f1(x + w / 2), y: f1(y + h / 2), w: f1(w), h: f1(h), rot: turn(deg) }]));
  return {
    ...free, layout,
    items: free.items.map((it) => {
      if (at.has(it.id)) return { ...it, ...at.get(it.id) };
      if (it.type !== 'text' || was === now) return it;
      const { tag, ...t } = it;
      return now ? { ...t, tag: true } : t;
    }),
  };
}

/** Adds something at the end of the list (on top). Returns { free, id }; id is null when there is no room. */
export function addItem(free, item) {
  if (free.items.length >= MAX_ITEMS) return { free, id: null };
  const id = freeId(free.items, item.type);
  return { free: { ...free, items: [...free.items, { id, ...item, z: free.items.length }] }, id };
}
/** A new empty frame: the layout makes room for it, or it lands in the middle ('free'). */
export function addPhoto(free, more = {}) {
  const src = nextSlot(free);
  if (!src) return { free, id: null };
  const n = photosOf(free).length;
  const out = addItem(free, { type: 'photo', src, x: f1(W / 2 + ((n * 37) % 90) - 45), y: f1(H / 2 + ((n * 53) % 130) - 65), w: 210, h: 262, rot: 0, shape: free.shape, ...more });
  if (!out.id) return out;
  // Photos go under the texts and stickers that were there.
  const top = free.items.findLastIndex((x) => x.type === 'photo') + 1;
  const items = [...out.free.items];
  if (free.layout !== 'free') items.splice(top, 0, items.pop());
  const next = { ...out.free, items: numbered(items) };
  return { free: next.layout === 'free' ? next : withLayout(next, next.layout), id: out.id, src };
}
export function removeItem(free, id) {
  const it = itemOf(free, id);
  if (!it) return free;
  const next = { ...free, items: numbered(free.items.filter((x) => x.id !== id)) };
  return it.type === 'photo' && next.layout !== 'free' && photosOf(next).length ? withLayout(next, next.layout) : next;
}
/** The corners of an item's box once turned. half: [half width, half height]. */
const spread = (it, [hw, hh]) => {
  const r = (it.rot * Math.PI) / 180;
  const bx = Math.abs(hw * Math.cos(r)) + Math.abs(hh * Math.sin(r));
  const by = Math.abs(hw * Math.sin(r)) + Math.abs(hh * Math.cos(r));
  return [it.x - bx, it.y - by, it.x + bx, it.y + by];
};
const touch = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
/** One step to the front (1) or back (-1): past the next thing it touches, so that something is seen each time. The same list when there is none. */
export function restack(free, id, dir, halfOf) {
  const { items } = free;
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return free;
  const mine = spread(items[i], halfOf(items[i]));
  for (let j = i + dir; j >= 0 && j < items.length; j += dir) {
    if (!touch(mine, spread(items[j], halfOf(items[j])))) continue;
    const next = [...items];
    next.splice(j, 0, ...next.splice(i, 1));
    return { ...free, items: numbered(next) };
  }
  return free;
}

// ---------------------------------------------------------------- opening a saved one

/** A text of this gift within its limits: what the fonts can print, and the emojis there are pictures for. */
export function cleanFree(raw) {
  let n = 0;
  let out = '';
  for (const part of splitText(String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' '), { printable: true })) {
    if (part.code) { if (n < TEXT_CHARS) { out += part.raw; n++; } continue; }
    const chars = [...part.text].slice(0, TEXT_CHARS - n);
    out += chars.join('');
    n += chars.length;
  }
  const lines = out.split('\n');
  return lines.length > TEXT_LINES ? [...lines.slice(0, TEXT_LINES - 1), lines.slice(TEXT_LINES - 1).join(' ')].join('\n') : out;
}

/** How many texts still say what the design came with. */
export const examplesLeft = (free) => textsOf(free).filter((t) => START_TEXTS.has(t.text)).length;

const WHITE = { type: 'color', value: '#FFFFFF' };
/** A background made safe. An unknown one is the paper. */
function readBg(raw) {
  const one = (b) => {
    if (b?.type === 'color' && /^#[0-9a-f]{6}$/i.test(b.value)) return { type: 'color', value: b.value.toUpperCase() };
    return BACKGROUNDS.some((x) => x.type === b?.type && x.value === b.value) ? { type: b.type, value: b.value } : { type: 'color', value: '#FAF5EA' };
  };
  return raw?.type === 'photo' ? { type: 'photo', value: 0, under: raw.under?.value === WHITE.value ? WHITE : one(raw.under), ...(raw.was ? { was: one(raw.was) } : {}) } : one(raw);
}
/** The background without its photo: the one that was there before it. */
const plainOf = (bg) => (bg.type === 'photo' ? bg.was ?? bg.under : bg);
/** The background with or without its photo (project.photos[0]). The photo takes its place: nothing of it is seen through. */
export const withPhotoBg = (bg, on) => (on ? { type: 'photo', value: 0, under: WHITE, was: plainOf(bg) } : plainOf(bg));
/** The same for a saved design: what was behind its photo stays, it is printed as the customer saw it. */
export const savedPhotoBg = (bg, on) => (on ? (bg.type === 'photo' ? bg : { type: 'photo', value: 0, under: bg }) : plainOf(bg));

/** The choices of a design saved before the items: { n, layout, shape, bg, texts, deco }. Everything stays where it was. */
function migrate(raw) {
  const n = clamp(Math.round(num(raw.n, 4)), 1, MAX_PHOTOS);
  const fixed = layoutsFor(n).filter((x) => x !== 'free');
  const layout = fixed.includes(raw.layout) ? raw.layout : 'grid';
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  return {
    layout, shape: raw.shape, bg: { type: 'color', value: raw.bg },
    items: [
      ...cells(layout, n).map(([x, y, w, h, rot], i) => ({ type: 'photo', src: i + 1, x: x + w / 2, y: y + h / 2, w, h, rot, shape: raw.shape })),
      ...list(raw.deco).slice(0, 12).map((d) => ({ type: 'sticker', src: `old:${d.kind}`, x: d.x, y: d.y, w: num(d.size, 60), rot: d.rot, ink: d.ink })),
      ...list(raw.texts).slice(0, 8).map((t) => ({ ...t, type: 'text' })),
    ],
  };
}

/** A saved one made safe to open: unknown layouts, colours or things are replaced or left out, numbers kept in bounds. Null when there is nothing to read. */
export function readFree(given) {
  if (!given || typeof given !== 'object') return null;
  const raw = Array.isArray(given.items) ? given : migrate(given);
  const one = (list, v, d) => (list.includes(v) ? v : d);
  const shape = one(SHAPES, raw.shape, 'straight');
  const items = [];
  const slots = new Set();
  const sorted = raw.items.filter((x) => x && typeof x === 'object').map((x, i) => [x, num(x.z, i), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]);
  for (const [x] of sorted) {
    if (items.length >= MAX_ITEMS || !Object.hasOwn(LETTER, x.type)) continue;
    const id = typeof x.id === 'string' && /^[a-z]\d{1,3}$/.test(x.id) && x.id[0] === LETTER[x.type] && !items.some((y) => y.id === x.id) ? x.id : freeId([...items, ...sorted.map(([y]) => y)], x.type);
    const at = { x: f1(clamp(num(x.x, W / 2), 0, W)), y: f1(clamp(num(x.y, H / 2), 0, H)), rot: turn(num(x.rot, 0)), z: items.length };
    const ink = /^#[0-9a-f]{6}$/i.test(x.ink) ? x.ink.toUpperCase() : DARK;
    if (x.type === 'text') {
      const text = typeof x.text === 'string' ? cleanFree(x.text) : '';
      items.push({ id, type: 'text', text, font: one(FREE_FONTS, x.font, 'simple'), ink, size: f1(clamp(num(x.size, 24), ...TEXT_SIZE)), ...at, ...(x.tag === true ? { tag: true } : {}) });
    } else if (x.type === 'photo') {
      const src = Math.round(num(x.src, 0));
      if (src < 1 || src > MAX_PHOTOS || slots.has(src)) continue;
      slots.add(src);
      items.push({ id, type: 'photo', src, w: f1(clamp(num(x.w, 200), ...PHOTO_SIZE)), h: f1(clamp(num(x.h, 250), ...PHOTO_SIZE)), ...at, shape: one(SHAPES, x.shape, shape) });
    } else {
      const it = { type: x.type, src: x.src };
      if (x.type === 'emoji' ? !emojiCodes().has(x.src) : !(stickerOf(x.src) || oldKind(x.src))) continue;
      const w = f1(clamp(num(x.w, 80), ...widthsOf(it)));
      items.push({ id, ...it, w, h: f1(w * ratioOf(it)), ...at, ...(isTintable(it) ? { ink: /^#/.test(x.ink ?? '') ? ink : stickerOf(x.src)?.tint?.toUpperCase() ?? DARK } : {}) });
    }
  }
  const n = slots.size;
  return { layout: one(layoutsFor(n), raw.layout, 'free'), shape, bg: readBg(raw.bg), items };
}

// ---------------------------------------------------------------- colours

const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Contrast of two colours, 1 to 21. */
export function contrast(a, b) {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** The ink that reads best on this background. */
export const inkOn = (bg) => (contrast(DARK, bg) > contrast(LIGHT, bg) ? DARK : LIGHT);

/** What one writes on. Confetti or a balloon behind a text leave the background to be seen. */
const isSolid = (x) => x.type === 'photo' || (x.type === 'sticker' && ['paper', 'label', 'tape'].includes(stickerOf(x.src)?.cat));
/** Is this thing on the background itself, and not on a photo, a paper or a label? */
function isBare(free, it, halfOf) {
  const i = free.items.indexOf(it);
  return !free.items.slice(0, i).filter(isSolid).some((x) => { const b = spread(x, halfOf(x)); return it.x > b[0] && it.x < b[2] && it.y > b[1] && it.y < b[3]; });
}
/** Another background: the texts and drawings that could not be seen on it change colour. */
export function withBackground(free, bg, halfOf) {
  const tone = toneOf(bg);
  const next = { ...free, bg };
  next.items = free.items.map((it) => (isTintable(it) && contrast(it.ink, tone) < 3.2 && (it.tag || isBare(free, it, halfOf)) ? { ...it, ink: inkOn(tone) } : it));
  return next;
}

// ---------------------------------------------------------------- moving things

const EDGE = 17; // 6 mm: what the frame may cover, and a little air
/** Keeps an item on the page. half: [half width, half height] before its turn. A text stays whole; the middle of the others stays on the page. */
export function onPage(item, [hw, hh]) {
  const whole = item.type === 'text';
  const r = (item.rot * Math.PI) / 180;
  const bx = whole ? Math.abs(hw * Math.cos(r)) + Math.abs(hh * Math.sin(r)) + EDGE : 0;
  const by = whole ? Math.abs(hw * Math.sin(r)) + Math.abs(hh * Math.cos(r)) + EDGE : 0;
  const keep = (v, b, size) => f1(b * 2 >= size ? size / 2 : clamp(v, b, size - b));
  return { ...item, x: keep(item.x, bx, W), y: keep(item.y, by, H) };
}

const SNAP_TO = [W / 2, 30, W - 30, 0, W]; // the middle, the margins, the edges
const SNAP_TO_Y = [H / 2, 30, H - 30, 0, H];
/**
 * Draws an item gently to the middle, the margins and the edges of the page.
 * near: how close, in page units. Returns { x, y, lines: { x?, y? } }: where the
 * thin lines are shown.
 */
export function snap(item, half, near) {
  const [x0, y0, x1, y1] = spread(item, half);
  const pull = (c, lo, hi, to) => {
    let best = null;
    to.forEach((line, i) => {
      for (const from of i ? [lo, hi] : [c]) {
        const d = line - from;
        if (Math.abs(d) <= near && (!best || Math.abs(d) < Math.abs(best.d) - 0.01)) best = { d, line };
      }
    });
    return best;
  };
  const h = pull(item.x, x0, x1, SNAP_TO);
  const v = pull(item.y, y0, y1, SNAP_TO_Y);
  return { x: item.x + (h?.d ?? 0), y: item.y + (v?.d ?? 0), lines: { ...(h ? { x: h.line } : {}), ...(v ? { y: v.line } : {}) } };
}
/** An angle close to straight becomes straight. */
export const snapTurn = (deg, near = 3) => { const q = Math.round(deg / 90) * 90; return Math.abs(deg - q) <= near ? turn(q) : turn(deg); };
