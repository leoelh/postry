// The backgrounds of "Make it yours": plain colours, gradients, paper textures and
// patterns. Colours, gradients and patterns are drawn, so they are sharp at any
// size; textures are seamless pictures made at 300 dpi for an A4
// (public/backgrounds: <file>.webp, and <file>-s.webp for the phone's preview).
// No DOM: `art` gives the pictures (gift-art.js).
const W = 595.28;
const H = 841.89;

export const COLOURS = ['#FAF5EA', '#FFFFFF', '#F1E6D4', '#E9DCC5', '#F3D9D6', '#E6BDB4', '#C98F86', '#C4694B', '#C9D3C2', '#93A488', '#17392F', '#CFDDE8', '#1F2A44', '#6B1D2A', '#3B2A22', '#191817'];

// value: [angle in degrees, colour stops, tone = the colour texts are compared with]
const GRADIENTS = {
  'rose-cream': [165, ['#F6D9D3', '#FBF1E6']], 'peach-rose': [150, ['#F9DCC0', '#E9AFA8']], 'sunset': [170, ['#F3C9A0', '#E59A8F', '#A96A86']], 'sage-mist': [165, ['#DCE5D5', '#A3B598']],
  'sky': [175, ['#D6E4F0', '#F7F1E8']], 'lilac': [155, ['#E6DDF1', '#F6DCE0']], 'bordeaux': [165, ['#8A2B3B', '#431019']], 'night': [170, ['#34405F', '#141A2B']],
};
const mixHex = (list) => `#${[1, 3, 5].map((i) => Math.round(list.reduce((n, c) => n + Number.parseInt(c.slice(i, i + 2), 16), 0) / list.length).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

// file: the picture; width: how wide it is on the page (page units); the whole page for the watercolours.
const TILE = 297.64; // 1240 px at 300 dpi
const TEXTURES = {
  kraft: ['#C4986A', TILE], 'kraft-light': ['#DEC4A0', TILE], 'kraft-black': ['#2C2826', TILE], cotton: ['#FAF6EE', TILE], crumpled: ['#F3EDE2', TILE],
  linen: ['#E9DECC', TILE], 'linen-sage': ['#B2BEA8', TILE], 'linen-rose': ['#E2C0B8', TILE], grain: ['#F6EFE4', TILE], 'grain-black': ['#1C1A19', TILE],
  'water-rose': ['#F3D3CC', W], 'water-sage': ['#DCE4D3', W], 'water-sky': ['#DAE2EE', W], 'water-sunset': ['#F2CDBE', W],
};

const HEART = [[0, 42], [-46, 8, -50, -10, -50, -20], [-50, -36, -38, -45, -26, -45], [-14, -45, -5, -38, 0, -28], [5, -38, 14, -45, 26, -45], [38, -45, 50, -36, 50, -20], [50, -10, 46, 8, 0, 42]];
function heart(ctx, x, y, s, turn = 0) {
  const [c, n] = [(Math.cos(turn) * s) / 100, (Math.sin(turn) * s) / 100];
  const p = (u, v) => [x + u * c - v * n, y + u * n + v * c];
  ctx.moveTo(...p(...HEART[0]));
  for (const [a, b, d, e, f, g] of HEART.slice(1)) ctx.bezierCurveTo(...p(a, b), ...p(d, e), ...p(f, g));
}
/** fn(x, y, i) at every place of a staggered grid, centred on the page. */
function staggered(gap, fn) {
  const [nx, ny] = [Math.ceil(W / gap / 2) + 1, Math.ceil(H / gap / 2) + 1];
  let i = 0;
  for (let b = -ny * 2; b <= ny * 2; b++) for (let a = -nx; a <= nx; a++) fn(W / 2 + (a + (b % 2 ? 0.5 : 0)) * gap, H / 2 + (b * gap) / 2, i++);
}
const gingham = (base, ink, s = 33) => ({ tone: base, mix: ink, draw(ctx) {
  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.46;
  for (let x = (W / 2 - s / 2) % (2 * s) - 2 * s; x < W; x += 2 * s) ctx.fillRect(x, 0, s, H);
  for (let y = (H / 2 - s / 2) % (2 * s) - 2 * s; y < H; y += 2 * s) ctx.fillRect(0, y, W, s);
} });
const hearts = (base, ink, size = 20, gap = 58) => ({ tone: base, draw(ctx) {
  ctx.fillStyle = ink;
  ctx.beginPath();
  staggered(gap, (x, y, i) => heart(ctx, x, y, size, [0.18, -0.14, 0.05, -0.22, 0.24][i % 5]));
  ctx.fill();
} });
const dots = (base, ink, r = 6, gap = 42) => ({ tone: base, draw(ctx) {
  ctx.fillStyle = ink;
  ctx.beginPath();
  staggered(gap, (x, y) => { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); });
  ctx.fill();
} });
const stripes = (base, ink, s = 26) => ({ tone: base, draw(ctx) {
  ctx.fillStyle = ink;
  for (let x = (W / 2 - s / 2) % (2 * s) - 2 * s; x < W; x += 2 * s) ctx.fillRect(x, 0, s, H);
} });
const grid = (base, ink, s = 19.84, line = 0.7) => ({ tone: base, draw(ctx) { // 7 mm, like a notebook
  ctx.fillStyle = ink;
  for (let x = (W / 2) % s; x < W; x += s) ctx.fillRect(x - line / 2, 0, line, H);
  for (let y = (H / 2) % s; y < H; y += s) ctx.fillRect(0, y - line / 2, W, line);
} });
const checks = (base, ink, s = 49.6) => ({ tone: base, mix: ink, draw(ctx) {
  ctx.fillStyle = ink;
  const [x0, y0] = [W / 2 - 7 * s, H / 2 - 9 * s];
  for (let b = 0; b < 18; b++) for (let a = b % 2; a < 14; a += 2) ctx.fillRect(x0 + a * s, y0 + b * s, s, s);
} });
const love = (base, ink) => ({ tone: base, stencil: 'love', ink, width: 500 }); // the words of "Love typography"

const PATTERNS = {
  'gingham-red': gingham('#FFFBF5', '#B3202E'), 'gingham-rose': gingham('#FFFBF7', '#DB9A94'), 'gingham-sage': gingham('#FDFBF4', '#7F9676'), 'gingham-blue': gingham('#FBFBFA', '#6E8FB3'), 'gingham-black': gingham('#FBF8F2', '#2A2725'),
  'love-red': love('#FFFFFF', '#E20A12'), 'love-rose': love('#F8E3DF', '#A9293B'), 'love-night': love('#6B1D2A', '#F3D9D2'), 'love-black': love('#FAF5EA', '#191817'),
  'hearts-rose': hearts('#F9E7E3', '#C8434A'), 'hearts-cream': hearts('#FAF3E6', '#D9A7A0'), 'hearts-bordeaux': hearts('#6B1D2A', '#E6BDB4'), 'hearts-tiny': hearts('#FFFDF9', '#191817', 11, 40),
  'dots-rose': dots('#F0CFC8', '#FFF9F3'), 'dots-sage': dots('#B9C6AF', '#FBF8EF'), 'dots-black': dots('#FAF5EA', '#191817', 3.2, 34), 'dots-blue': dots('#CFDDE8', '#FFFFFF'),
  'stripes-rose': stripes('#FFF8F2', '#F0CFC8'), 'stripes-sage': stripes('#FAF7EC', '#CBD5C1'), 'stripes-red': stripes('#FFFAF2', '#B8404A', 14),
  'grid-paper': grid('#FDFBF6', '#C9D5E0'), 'grid-cream': grid('#FAF3E4', '#DDC9AC'), 'grid-rose': grid('#FFF9F6', '#EBC3BC'),
  'checks-rose': checks('#FFF7F0', '#EBBDB5'), 'checks-black': checks('#F6F0E4', '#1F1C1A'), 'checks-sage': checks('#F7F4E8', '#B4C2A9'),
};

/** Every background offered, in order: [{ type, value, tone }]. */
export const BACKGROUNDS = [
  ...COLOURS.map((c) => ({ type: 'color', value: c, tone: c })),
  ...Object.entries(GRADIENTS).map(([value, [, stops]]) => ({ type: 'gradient', value, tone: mixHex(stops) })),
  ...Object.entries(TEXTURES).map(([value, [tone]]) => ({ type: 'texture', value, tone })),
  ...Object.entries(PATTERNS).map(([value, p]) => ({ type: 'pattern', value, tone: p.tone, ...(p.mix ? { mix: p.mix } : {}) })),
];
export const BG_TYPES = ['color', 'gradient', 'texture', 'pattern'];
const under = (bg) => (bg.type === 'photo' ? bg.under : bg);
/** The colour that stands for a background: what a text is compared with, and its strip. */
export function toneOf(given) {
  const bg = under(given);
  return bg.type === 'color' ? bg.value : BACKGROUNDS.find((b) => b.type === bg.type && b.value === bg.value)?.tone ?? '#FAF5EA';
}
/** The pictures a background needs: [{ file, ink }] in public/backgrounds. */
export function filesOf(given) {
  const bg = under(given);
  if (bg.type === 'texture') return [{ file: bg.value, ink: '' }];
  const p = bg.type === 'pattern' ? PATTERNS[bg.value] : null;
  return p?.stencil ? [{ file: p.stencil, ink: p.ink }] : [];
}

/** Repeats a picture over the page from its middle, so a print and a screen start at the same place. Whole pixels: no line between two tiles. */
function tile(ctx, img, width) {
  if (width >= W) { ctx.drawImage(img, 0, 0, W, H); return; }
  const high = (width * img.height) / img.width;
  const { a: k, e, f } = ctx.getTransform();
  const at = (v, off) => (Math.round(v * k + off) - off) / k;
  for (let y = H / 2 - Math.ceil(H / 2 / high) * high; y < H; y += high) {
    for (let x = W / 2 - Math.ceil(W / 2 / width) * width; x < W; x += width) {
      const [x0, y0] = [at(x, e), at(y, f)];
      ctx.drawImage(img, x0, y0, at(x + width, e) - x0, at(y + high, f) - y0);
    }
  }
}

/**
 * Paints the whole page; the context is in page units. art(file, ink?) gives a
 * picture (in one colour), or null while it loads: the page is its tone until then.
 */
export function paintBg(ctx, given, art) {
  const bg = under(given);
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = toneOf(bg);
  ctx.fillRect(-2, -2, W + 4, H + 4);
  if (bg.type === 'gradient') {
    const [deg, stops] = GRADIENTS[bg.value];
    const a = ((deg - 90) * Math.PI) / 180;
    const half = (Math.abs(Math.cos(a)) * W + Math.abs(Math.sin(a)) * H) / 2;
    const g = ctx.createLinearGradient(W / 2 - Math.cos(a) * half, H / 2 - Math.sin(a) * half, W / 2 + Math.cos(a) * half, H / 2 + Math.sin(a) * half);
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    ctx.fillStyle = g;
    ctx.fillRect(-2, -2, W + 4, H + 4);
  } else if (bg.type === 'texture') {
    const img = art(bg.value);
    if (img) tile(ctx, img, TEXTURES[bg.value][1]);
  } else if (bg.type === 'pattern') {
    const p = PATTERNS[bg.value];
    if (p.draw) p.draw(ctx);
    else { const img = art(p.stencil, p.ink); if (img) tile(ctx, img, p.width); }
  }
  ctx.restore();
}
