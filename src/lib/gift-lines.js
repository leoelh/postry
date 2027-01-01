// The texts of a template that can all be rewritten (texts.lines in its view.json):
// titles, names, notes, each in its own place, font and colour. Same code for the
// phone's preview and the print file. The rules are in gift.js (readProject, lineText).
import { layoutMessage, lineDir } from './gift.js';
import bodoni from '../assets/fonts/gift/bodoni-moda-latin-500-normal.woff2?url';
import caslon from '../assets/fonts/gift/libre-caslon-condensed-latin-500-normal.woff2?url';
import vibes from '../assets/fonts/gift/great-vibes-latin-400-normal.woff2?url';
import marcellus from '../assets/fonts/gift/marcellus-latin-400-normal.woff2?url';
import sansita from '../assets/fonts/gift/sansita-swashed-latin-800-normal.woff2?url';
import oooh from '../assets/fonts/gift/oooh-baby-latin-400-normal.woff2?url';
import nothing from '../assets/fonts/gift/nothing-you-could-do-latin-400-normal.woff2?url';
import patrick from '../assets/fonts/gift/patrick-hand-latin-400-normal.woff2?url';
import kaushan from '../assets/fonts/gift/kaushan-script-latin-400-normal.woff2?url';
import spartan300 from '../assets/fonts/gift/league-spartan-latin-300-normal.woff2?url';
import spartan700 from '../assets/fonts/gift/league-spartan-latin-700-normal.woff2?url';
import poppins400 from '../assets/fonts/gift/poppins-latin-400-normal.woff2?url';
import poppins700 from '../assets/fonts/gift/poppins-latin-700-normal.woff2?url';
import hanken500 from '../assets/fonts/gift/hanken-grotesk-latin-500-normal.woff2?url';
import hanken700 from '../assets/fonts/gift/hanken-grotesk-latin-700-normal.woff2?url';
import ruqaa from '../assets/fonts/gift/aref-ruqaa-arabic-400-normal.woff2?url';
import amiri from '../assets/fonts/gift/amiri-arabic-400-normal.woff2?url';
import plex from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2?url';
import plex700 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-700-normal.woff2?url';

/** Each style: its Latin letters, and the Arabic ones that go with them. */
const STYLES = {
  didone: [bodoni, amiri], serif: [caslon, amiri], formal: [vibes, ruqaa], flared: [marcellus, amiri], retro: [sansita, plex700],
  marker: [oooh, ruqaa], pen: [nothing, ruqaa], print: [patrick, plex], brush: [kaushan, ruqaa],
  spartan: [spartan300, plex], 'spartan-bold': [spartan700, plex700], poppins: [poppins400, plex], 'poppins-bold': [poppins700, plex700],
  sans: [hanken500, plex], 'sans-bold': [hanken700, plex700],
};
export const LINE_FONTS = Object.keys(STYLES);
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFC]/;
const family = (style) => `"Postry Line ${style}", "Postry Simple", sans-serif`;

// ---------------------------------------------------------------- letters cut out of magazines

const CUTS = [
  { font: 'didone', paper: '#24211f', ink: '#f3e9d6', stripes: '#a8476a' },
  { font: 'retro', paper: '#4b1826', ink: '#f4ead8' },
  { font: 'brush', paper: '#dcd6c6', ink: '#b58a16' },
  { font: 'poppins-bold', paper: '#e8761f', ink: '#ffffff' },
  { font: 'serif', paper: '#a8988b', ink: '#3f3129', stripes: '#96867a' },
  { font: 'formal', paper: '#c9d0cb', ink: '#8c1f49' },
  { font: 'retro', paper: '#b3211f', ink: '#ffffff' },
  { font: 'didone', paper: '#3a2a1c', ink: '#f1e7d2', stripes: '#4d3a28' },
  { font: 'serif', paper: '#f2b9ae', ink: '#c9457f' },
  { font: 'spartan-bold', paper: '#f2bf2b', ink: '#201d1b' },
  { font: 'retro', paper: '#6b625b', ink: '#ffffff' },
];
const CUT_FONTS = [...new Set(CUTS.map((c) => c.font))];

export const isArabic = (text) => ARABIC.test(text ?? '');
/** The fonts of a template's texts, as [family, url, range] for loadFonts(). The Arabic ones only when a text needs them. */
export function lineFaces(lines, { ARABIC: ar, LATIN: la }, texts) {
  const arabic = Object.values(texts ?? {}).some(isArabic);
  const styles = new Set(lines.flatMap((f) => (f.font === 'cutout' ? CUT_FONTS : [f.font, f.font2].filter(Boolean))));
  return [...styles].flatMap((s) => [[`Postry Line ${s}`, STYLES[s][0], la], ...(arabic ? [[`Postry Line ${s}`, STYLES[s][1], ar]] : [])]);
}

let ruler = null;
const AT = 100;
/** Width at font size 1, letter spacing and squeeze included. */
function widthOf(text, f, style = f.font2 ?? f.font) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = `${AT}px ${family(style)}`;
  ruler.direction = lineDir(text);
  const ls = f.ls && !ARABIC.test(text) ? f.ls * ([...text].length - 1) : 0;
  return ruler.measureText(text).width / AT * squeeze(text, f) + ls;
}
// Arabic letters are never squeezed or spread: they are joined.
const squeeze = (text, f) => (f.sx && !ARABIC.test(text) ? f.sx : 1);
const shown = (text, f) => (f.up ? text.toLocaleUpperCase('fr') : text);
const boxOf = (f) => ({ size: f.size, box: [0, 0, f.w, f.h], maxLines: f.maxLines, lead: f.lead, min: f.min });

let known = new WeakMap(); // the last layout of each text: the poster is drawn again at every move
/** The widths change once a font has come. */
export const forgetLines = () => { known = new WeakMap(); };
/** How a text sits in its place. `fits`: false when even the smallest size is too big. */
export function lineLayout(f, text) {
  const had = known.get(f);
  if (had?.text === text) return had.layout;
  const layout = layoutOf(f, text);
  known.set(f, { text, layout });
  return layout;
}
function layoutOf(f, text) {
  if (f.font === 'cutout') return cutLayout(f, text);
  const box = boxOf(f);
  const width = (t) => widthOf(t, f);
  const all = shown(text, f);
  const best = layoutMessage(all, box, width);
  if (best.lines.length < 2 || f.align === 'left' || !best.fits) return best;
  // Centred lines of about the same length: never one word alone on the last one.
  for (let w = 0.5; w < 1; w += 0.04) {
    const even = layoutMessage(all, { ...box, size: best.size, min: 1, maxLines: best.lines.length, box: [0, 0, f.w * w, f.h] }, width);
    if (even.fits) return even;
  }
  return best;
}

/** One text in its place, on a canvas whose units are the page's. `k`: pixels per unit (shadows need it). */
export function drawLine(ctx, f, text, k) {
  if (!String(text ?? '').trim()) return;
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(((f.rot || 0) * Math.PI) / 180);
  ctx.textRendering = 'geometricPrecision';
  ctx.textBaseline = 'alphabetic';
  if (f.font === 'cutout') drawCut(ctx, f, text, k); else drawPlain(ctx, f, text, k);
  ctx.restore();
}

function drawPlain(ctx, f, text, k) {
  const { size, lines, dirs, lineHeight } = lineLayout(f, text);
  // x, y is the middle of the lines, on their feet: a shorter or smaller text stays where the eye expects it.
  const first = (-(lines.length - 1) * lineHeight) / 2 - (f.size - size) * 0.33;
  const passes = [...(f.halo ? ['halo'] : []), 'ink'];
  for (const pass of passes) {
    ctx.fillStyle = ctx.strokeStyle = pass === 'halo' ? f.halo : f.fill;
    ctx.lineJoin = ctx.lineCap = 'round';
    if (f.shade && pass === 'ink') { ctx.shadowColor = 'rgba(20, 14, 10, 0.55)'; ctx.shadowBlur = size * k * 0.16; ctx.shadowOffsetY = size * k * 0.02; }
    lines.forEach((line, i) => {
      const style = i && f.font2 ? f.font2 : f.font;
      const w = widthOf(line, f, style) * size;
      const sx = squeeze(line, f);
      const at = f.align === 'left' ? 0 : f.align === 'right' ? -w : -w / 2;
      ctx.save();
      ctx.translate(at, first + i * lineHeight);
      ctx.scale(sx, 1);
      ctx.font = `${size}px ${family(style)}`;
      ctx.direction = dirs[i];
      ctx.textAlign = 'left';
      const put = (t, x) => {
        const thick = (pass === 'halo' ? 0.26 : 0) + (f.bold || 0);
        if (thick) { ctx.lineWidth = size * thick; ctx.strokeText(t, x, 0); }
        if (pass !== 'halo') { if (thick) ctx.shadowColor = 'transparent'; ctx.fillText(t, x, 0); }
      };
      if (f.ls && !ARABIC.test(line)) {
        const chars = [...line];
        chars.forEach((c, n) => put(c, ctx.measureText(chars.slice(0, n + 1).join('')).width - ctx.measureText(c).width + (n * f.ls * size) / sx));
      } else put(line, 0);
      ctx.restore();
    });
  }
}

const noise = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** Letters one by one (whole words in Arabic, whose letters hold hands), each on its piece of paper. */
function cutLayout(f, text) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  const tiles = [];
  words.forEach((word, w) => (ARABIC.test(word) ? [word] : [...word]).forEach((t, i) => {
    const style = CUTS[(tiles.length + (f.seed || 0)) % CUTS.length];
    tiles.push({ t, style, w: Math.max(0.34, widthOf(t, {}, style.font)) + 0.3, gap: w && !i ? 0.3 : 0 });
  }));
  const all = tiles.reduce((n, t) => n + t.w * 0.94 + t.gap, 0);
  const size = all ? Math.min(f.size, f.w / all) : f.size;
  return { size, tiles, all, lines: [text], dirs: [lineDir(text)], lineHeight: size, fits: size >= f.size * (f.min ?? 0.3) };
}

function drawCut(ctx, f, text, k) {
  const { size, tiles, all, dirs } = lineLayout(f, text);
  const rtl = dirs[0] === 'rtl';
  let x = f.align === 'left' ? 0 : -(all * size) / 2;
  (rtl ? [...tiles].reverse() : tiles).forEach((t, i) => {
    const r = (n) => noise(i * 9 + n + (f.seed || 0) * 31) - 0.5;
    if (!rtl) x += t.gap * size;
    const w = t.w * size;
    const h = size * (1.16 + r(1) * 0.14);
    ctx.save();
    ctx.translate(x + w / 2, r(2) * size * 0.14);
    ctx.rotate(r(3) * 0.17);
    const edge = [[-0.5, -0.5], [0, -0.52], [0.5, -0.5], [0.52, 0], [0.5, 0.5], [0, 0.51], [-0.5, 0.5], [-0.51, 0]].map(([a, b], n) => [(a + r(10 + n) * 0.1) * w, (b + r(20 + n) * 0.08) * h]);
    const paper = new Path2D(`M${edge.map((p) => p.map((v) => v.toFixed(3)).join(' ')).join('L')}Z`);
    ctx.save();
    ctx.shadowColor = 'rgba(30, 20, 12, 0.4)';
    ctx.shadowBlur = size * k * 0.07;
    ctx.shadowOffsetY = size * k * 0.03;
    ctx.fillStyle = t.style.paper;
    ctx.fill(paper);
    ctx.restore();
    if (t.style.stripes) {
      ctx.save();
      ctx.clip(paper);
      ctx.strokeStyle = t.style.stripes;
      ctx.lineWidth = size * 0.014;
      ctx.beginPath();
      for (let s = -w - h; s < w + h; s += size * 0.13) { ctx.moveTo(s, -h); ctx.lineTo(s + h * 0.9, h); }
      ctx.stroke();
      ctx.restore();
    }
    ctx.font = `${size}px ${family(t.style.font)}`;
    ctx.fillStyle = t.style.ink;
    ctx.textAlign = 'center';
    ctx.direction = dirs[0];
    // In the middle of its paper, whatever the letter: an "e", an "l" or a "p".
    const m = ctx.measureText(t.t);
    ctx.fillText(t.t, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    ctx.restore();
    x += t.w * 0.94 * size;
    if (rtl) x += t.gap * size;
  });
}
