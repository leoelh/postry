// Photo templates ("Design your gift"): turns templates-src/<id>/ into what the
// site serves.
//
//   src/data/templates.json     the list (id, name, category, photos, text, version): committed
//   public/gift/<id>/view.json  geometry of the photo slots and texts, with a small mask each: committed
//   public/gift/<id>/over.webp  the design itself, see-through where the photos go: committed
//   public/gift/<id>/thumb.webp  the same, small (home page tile, admin lists): committed
//   public/gift/<id>/mock-<width>.avif  the same, for the ad pages: committed
//   public/gift/<id>/mock.webp  the gallery picture (templates-src/<id>/mockup.webp): committed
//   public/gift/<id>/print.svg  design.svg without Canva's metadata, for the admin's print render: not committed
//
// Why not send design.svg to the phone: some weigh 25 MB or hold 9000 clip
// paths. The designs only use plain "over" compositing, so each finished pixel
// is  over + sum(mask_k × photo_k):  one picture and one small mask per slot
// give exactly the same result (tests/gift-render.test.mjs compares the two).
//
// Adding a template is adding a folder (design.svg, map.json, mockup.webp) and
// a line in templates-src/index.json, then `npm run templates`. A folder whose
// files did not change is skipped, so this costs nothing in the normal build.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { readDesign, rebuild, sized, stripMetadata } from '../src/lib/gift-svg.js';

const SRC = 'templates-src';
const OUT = 'public/gift';
const LIST = 'src/data/templates.json';
const VERSION = 1; // raise it when this script's output changes
export const VIEW_W = 1240; // A4 at 150 dpi: sharper than any phone preview

const rect = (b, fill) => `<rect x="${b[0]}" y="${b[1]}" width="${b[2]}" height="${b[3]}" fill="${fill}"/>`;

async function pixels(svg, w, h) {
  const { data, info } = await sharp(Buffer.from(sized(svg, w, h)), { unlimited: true })
    .flatten({ background: '#fff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== w || info.height !== h) throw new Error(`rendered ${info.width} × ${info.height}, expected ${w} × ${h}`);
  return data;
}

/** A mask (one byte a pixel) cut to what it covers: { at: [x, y, w, h], src: data URI }. */
async function maskOf(alpha, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < 3) { alpha[i] = 0; continue; }
    const x = i % w, y = (i / w) | 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const mw = x1 - x0 + 1, mh = y1 - y0 + 1;
  const rgba = Buffer.alloc(mw * mh * 4);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) rgba[(y * mw + x) * 4 + 3] = alpha[(y + y0) * w + x + x0];
  const buf = await sharp(rgba, { raw: { width: mw, height: mh, channels: 4 } }).webp({ lossless: true, effort: 6 }).toBuffer();
  return { at: [x0, y0, mw, mh], src: `data:image/webp;base64,${buf.toString('base64')}` };
}

const round = (list, d = 5) => list.map((v) => Number(v.toFixed(d)));

async function build(id, map, svg, dir) {
  const design = readDesign(svg);
  const [, , vw, vh] = map.viewBox;
  const w = VIEW_W;
  const h = Math.round((VIEW_W * vh) / vw);
  if (design.slots.length !== map.photoSlots.length) throw new Error(`${id}: ${design.slots.length} slots in design.svg, ${map.photoSlots.length} in map.json`);
  const draw = (slotFill, year = () => '') => pixels(rebuild(svg, design, (s) => rect(s.box, slotFill(s)), year), w, h);

  // Everything black where a photo goes, then three slots at a time in red, green and blue.
  const base = await draw(() => '#000');
  const alphas = new Map();
  const RGB = ['#f00', '#0f0', '#00f'];
  for (let i = 0; i < design.slots.length; i += 3) {
    const group = design.slots.slice(i, i + 3);
    const px = await draw((s) => (group.includes(s) ? RGB[group.indexOf(s)] : '#000'));
    group.forEach((s, c) => {
      const a = new Uint8Array(w * h);
      for (let k = 0; k < a.length; k++) a[k] = Math.max(0, px[k * 3 + c] - base[k * 3 + c]);
      alphas.set(s.n, a);
    });
  }

  const slots = [];
  const covered = new Uint16Array(w * h);
  for (const s of design.slots) { // in the design's order: the last one is on top
    const info = map.photoSlots.find((p) => p.n === s.n);
    const mask = await maskOf(alphas.get(s.n), w, h);
    if (!mask) throw new Error(`${id}: slot ${s.n} is hidden`);
    const a = alphas.get(s.n);
    for (let k = 0; k < a.length; k++) covered[k] += a[k];
    slots.push({ n: s.n, m: round(s.m, 6), box: round(s.box, 3), bw: Boolean(info.bw), mask });
  }

  // The design alone: colours as they are, see-through under the photos.
  const over = Buffer.alloc(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    const a = 255 - Math.min(255, covered[k]);
    over[k * 4 + 3] = a;
    if (a) for (let c = 0; c < 3; c++) over[k * 4 + c] = Math.min(255, Math.round((base[k * 3 + c] * 255) / a));
  }
  fs.mkdirSync(dir, { recursive: true });
  await sharp(over, { raw: { width: w, height: h, channels: 4 } }).webp({ quality: 84, alphaQuality: 100, effort: 5 }).toFile(path.join(dir, 'over.webp'));

  const texts = {};
  for (const f of map.textFields) {
    if (f.kind === 'rewrite') { // a text of the design, rewritten by the customer: src/lib/gift-lines.js draws it
      const { kind, ...rest } = f;
      (texts.lines ??= []).push(rest);
    } else if (f.kind === 'message') {
      // The text is centred on `center`, which is not always the middle of the box:
      // it may use what is free on both sides of it, so it never runs off the paper.
      const [cx, cy] = f.center;
      const [bx, by, bw, bh] = f.box;
      const fw = 2 * Math.min(cx - bx, bx + bw - cx) * 0.96;
      const fh = 2 * Math.min(cy - by, by + bh - cy);
      if (!(fw > 0 && fh > 0)) throw new Error(`${id}: the message's center is outside its box`);
      texts.message = { center: f.center, box: round([cx - fw / 2, cy - fh / 2, fw, fh], 2), rotation: f.rotation, maxChars: f.maxChars, maxLines: f.maxLines, size: f.defaultSize, inks: f.inks, fonts: f.fonts };
    } else if (f.id === 'year') {
      const y = design.year;
      if (!y) throw new Error(`${id}: no #text-year in design.svg`);
      // What lies over the digits (a sticker, a tape) keeps covering them.
      const zone = [y.x - y.size * 0.1, y.y - y.size * 1.1, y.len + y.size * 0.2, y.size * 1.45];
      const [dark, light] = [await draw(() => '#000', () => rect(zone, '#000')), await draw(() => '#000', () => rect(zone, '#fff'))];
      const a = new Uint8Array(w * h);
      for (let k = 0; k < a.length; k++) a[k] = light[k * 3 + 1] - dark[k * 3 + 1];
      texts.year = { m: round(y.m, 6), x: y.x, y: y.y, size: y.size, len: y.len, font: y.family, weight: y.weight, fill: y.fill, default: f.default, maxChars: f.maxChars, mask: await maskOf(a, w, h) };
    } else throw new Error(`${id}: text field "${f.id}" is not known here`);
  }
  return { id, vb: map.viewBox, w, h, slots, texts };
}

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

export async function run({ force = false, only = '' } = {}) {
  const index = read(path.join(SRC, 'index.json'));
  let made = 0;
  const list = [];
  for (const entry of index) {
    const { id } = entry;
    if (!/^[a-z0-9-]{2,60}$/.test(id)) throw new Error(`template id "${id}": small letters, digits and dashes only`);
    const from = path.join(SRC, id);
    const dir = path.join(OUT, id);
    const map = read(path.join(from, 'map.json'));
    // The fully editable gift has no design.svg: src/lib/gift-free.js draws it.
    const raw = map.free ? Buffer.from('') : fs.readFileSync(path.join(from, 'design.svg'));
    const mockFile = path.join(from, 'mockup.webp');
    const mock = fs.existsSync(mockFile) ? fs.readFileSync(mockFile) : null;
    // Windows and Linux check text files out with different line ends: the hash must not care.
    const flat = (b) => b.toString('utf8').replace(/\r\n/g, '\n');
    const v = createHash('sha256').update(`${VERSION}|${VIEW_W}`).update(flat(raw)).update(JSON.stringify(map)).digest('hex').slice(0, 10);
    const viewFile = path.join(dir, 'view.json');
    const svg = stripMetadata(raw.toString('utf8'));
    fs.mkdirSync(dir, { recursive: true });
    const known = map.free ? v : fs.existsSync(viewFile) && fs.existsSync(path.join(dir, 'over.webp')) ? read(viewFile).v : '';
    if ((force || known !== v) && (!only || only === id)) {
      const t = Date.now();
      const view = await build(id, map, svg, dir);
      fs.writeFileSync(viewFile, `${JSON.stringify({ v, ...view })}\n`);
      made++;
      console.log(`templates: ${id} made (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    }
    const printFile = path.join(dir, 'print.svg');
    if (!map.free && (!fs.existsSync(printFile) || fs.statSync(printFile).size !== Buffer.byteLength(svg))) fs.writeFileSync(printFile, svg);
    if (mock) {
      const out = path.join(dir, 'mock.webp');
      const same = fs.existsSync(out) && fs.readFileSync(out).equals(mock);
      if (!same) fs.writeFileSync(out, mock);
      const thumb = path.join(dir, 'thumb.webp');
      if (!same || !fs.existsSync(thumb)) await sharp(mock).resize(280).webp({ quality: 80 }).toFile(thumb);
      // For the ad pages (src/components/lp/GiftPic.astro): light, in the width the phone needs.
      for (const w of [320, 480, 800]) {
        const file = path.join(dir, `mock-${w}.avif`);
        if (!same || !fs.existsSync(file)) await sharp(mock).resize(w).avif({ quality: 52, effort: 6 }).toFile(file);
      }
    } else console.warn(`::warning::templates: ${id} has no mockup.webp: the gallery shows the empty design`);
    list.push({
      id, name: entry.name, category: entry.category, photos: map.free ? map.free.photos : map.photoSlots.length, ...(map.free ? { free: true } : {}),
      text: map.free ? ['freeWhat'] : [...new Set(map.textFields.map((f) => (f.kind === 'rewrite' ? 'lines' : f.id)))], v, mock: mock ? createHash('sha256').update(mock).digest('hex').slice(0, 8) : '',
    });
  }
  const text = `${JSON.stringify(list, null, 1)}\n`;
  if (!fs.existsSync(LIST) || fs.readFileSync(LIST, 'utf8').replace(/\r\n/g, '\n') !== text) fs.writeFileSync(LIST, text);
  console.log(`templates: ${list.length} ready${made ? `, ${made} made again` : ' (no change)'}`);
  return list;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await run({ force: process.argv.includes('--force'), only: process.argv.find((a) => a.startsWith('--only='))?.slice(7) ?? '' });
}
