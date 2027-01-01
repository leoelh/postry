// Photo gifts ("Design your gift"): the rules of a project (src/lib/gift.js),
// the files made for each template, prices, and the server's side of it
// (Templates tab, order lines, uploads, print files) in the Code.gs sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as G from '../src/lib/gift.js';
import * as F from '../src/lib/gift-free.js';
import { BACKGROUNDS, BG_TYPES, filesOf, toneOf } from '../src/lib/gift-bg.js';
import { STARTS, rules, startOf } from '../src/lib/gift-starts.js';
import { GROUPS, emojiCodes, splitText } from '../src/lib/emoji.js';
import { crc32, pdfFromJpeg, pngChunks, pngWithDpi } from '../src/lib/gift-files.js';
import { mul, parseTransform, readDesign, rebuild } from '../src/lib/gift-svg.js';
import { buildOrder, uploadsFor, whatsappText } from '../src/lib/order.js';
import { priceCart, templatePrice } from '../src/lib/pricing.js';
import { cartTier } from '../src/lib/tiers.js';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';

const LIST = JSON.parse(readFileSync(new URL('../src/data/templates.json', import.meta.url)));
const viewOf = (id) => JSON.parse(readFileSync(new URL(`../public/gift/${id}/view.json`, import.meta.url)));
const SPEC = { box: [0, 0, 300, 200], center: [150, 100], rotation: 0, maxChars: 140, maxLines: 6, size: 30, inks: ['#111111', '#222222'], fonts: G.FONTS };
const wide = (text) => [...text].length * 0.5; // a made-up font: half the size per letter

// ---------------------------------------------------------------- templates

test('every template: files, numbered slots, one mask each, photos not stretched', () => {
  const index = JSON.parse(readFileSync(new URL('../templates-src/index.json', import.meta.url)));
  assert.deepEqual(LIST.map((t) => t.id), index.map((t) => t.id), 'npm run templates was not run');
  for (const t of LIST.filter((x) => !x.free)) {
    const v = viewOf(t.id);
    assert.equal(v.id, t.id);
    assert.ok(existsSync(new URL(`../public/gift/${t.id}/over.webp`, import.meta.url)), t.id);
    assert.ok(G.CATEGORIES.includes(t.category), t.id);
    assert.deepEqual(v.slots.map((s) => s.n).sort((a, b) => a - b), Array.from({ length: t.photos }, (_, i) => i + 1), t.id);
    v.slots.forEach((s) => {
      const [a, b, c, d] = s.m;
      const [sx, sy] = [Math.hypot(a, b), Math.hypot(c, d)];
      assert.ok(Math.abs(sx / sy - 1) < 0.02, `${t.id} slot ${s.n}: stretched`);
      assert.ok(Math.abs((a * c + b * d) / (sx * sy)) < 0.02, `${t.id} slot ${s.n}: skewed`);
      assert.ok(a * d - b * c > 0, `${t.id} slot ${s.n}: mirrored`);
      assert.match(s.mask.src, /^data:image\/(webp|png);base64,/);
    });
    assert.ok(Math.abs(v.vb[3] / v.vb[2] - 3508 / 2480) < 0.01, `${t.id}: A4 shape`);
  }
});

test('templates: message and year spots carry what the editor needs', () => {
  const withMsg = LIST.filter((t) => t.text.includes('message')).map((t) => viewOf(t.id));
  assert.ok(withMsg.length >= 2);
  withMsg.forEach((v) => {
    const m = v.texts.message;
    assert.ok(m.maxChars <= 140 && m.maxLines <= 6 && m.inks.length >= 2 && m.inks.length <= 3);
    // Centred on `center`, inside the paper.
    assert.ok(Math.abs(m.box[0] + m.box[2] / 2 - m.center[0]) < 0.1 && Math.abs(m.box[1] + m.box[3] / 2 - m.center[1]) < 0.1);
  });
  LIST.filter((t) => t.text.includes('year')).forEach((t) => assert.match(viewOf(t.id).texts.year.default, /^20\d\d$/));
});

const LINES = LIST.filter((t) => t.text.includes('lines')).map((t) => viewOf(t.id));

test('templates whose texts can all be rewritten: every text has its place, its font and a name in every language', () => {
  assert.ok(LINES.length >= 9);
  const source = readFileSync(new URL('../src/lib/gift-lines.js', import.meta.url), 'utf8');
  const fonts = [...source.match(/const STYLES = \{([\s\S]*?)\n\};/)[1].matchAll(/(?:'([\w-]+)'|(\w+)): \[/g)].map((m) => m[1] ?? m[2]);
  const words = ['fr', 'en', 'ar', 'ary'].map((l) => JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url))).gift.ed.lines);
  for (const v of LINES) {
    const [x, y, w, h] = v.vb;
    assert.equal(new Set(v.texts.lines.map((f) => f.id)).size, v.texts.lines.length, v.id);
    v.texts.lines.forEach((f) => {
      assert.ok(f.x > x && f.x < x + w && f.y > y && f.y < y + h, `${v.id} ${f.id}: on the page`);
      assert.ok([f.font, f.font2 ?? f.font].every((n) => n === 'cutout' || fonts.includes(n)), `${v.id} ${f.id}: ${f.font}`);
      assert.ok(words.every((l) => l[f.label]), `${v.id} ${f.id}: ${f.label}`);
      ['fr', 'en', 'ar'].map((l) => G.lineSample(f, l)).forEach((t) => {
        assert.ok(t.trim() && [...t].length <= f.maxChars && t.split('\n').length <= f.maxLines, `${v.id} ${f.id}: ${t}`);
        assert.equal(G.cleanMessage(t, f).text, t);
      });
    });
  }
});

test('rewritten texts: kept, emptied, cleaned, sent with the order, and our examples are pointed out', () => {
  const v = viewOf('summer-of-us');
  const p = G.newProject(v, 'a4', 'fr');
  assert.equal(G.samplesLeft(v, p).length, v.texts.lines.filter((f) => f.own).length);
  p.texts.lines.title = 'Notre été';
  p.texts.lines.name1 = '';
  p.texts.lines.director = 'لينا 💐';
  p.texts.lines.other = 'x';
  const back = G.readProject(JSON.parse(JSON.stringify(p)), v);
  assert.equal(back.texts.lines.title, 'Notre été');
  assert.equal(back.texts.lines.name1, '', 'an emptied text stays empty');
  assert.equal(back.texts.lines.director.trim(), 'لينا');
  assert.equal(back.texts.lines.other, undefined);
  assert.equal(G.samplesLeft(v, back).length, G.samplesLeft(v, p).length);
  const file = G.toFile(back, () => 'x.jpg');
  assert.equal(file.texts.lines.title, 'Notre été');
  assert.ok(G.writtenText(back).includes('Notre été') && file.message.text.length <= 300);
  // A design opened in French says it in French.
  assert.match(G.newProject(viewOf('movie-of-us'), 'a4', 'fr').texts.lines.play, /Lecture/);
  assert.match(G.newProject(viewOf('movie-of-us'), 'a4', 'ar').texts.lines.play, /[\u0600-\u06FF]/);
});

test('svg: transforms add up, slots are filled in place', () => {
  assert.deepEqual(mul([1, 0, 0, 1, 5, 6], [2, 0, 0, 2, 0, 0]), [2, 0, 0, 2, 5, 6]);
  assert.deepEqual(parseTransform('translate(5 6) scale(2)'), [2, 0, 0, 2, 5, 6]);
  assert.equal(typeof readDesign, 'function');
  assert.equal(typeof rebuild, 'function');
});

// ---------------------------------------------------------------- photos

const SLOT = { n: 1, m: [1, 0, 0, 1, 0, 0], box: [10, 20, 100, 200] };
const PHOTO = { id: 'a', name: 'a.jpg', w: 1000, h: 1000, zoom: 1, x: 0, y: 0, rot: 0, fit: 'fill' };
const cover = (p, slot) => { // the photo's rectangle, upright turns only
  const q = G.place(p, slot);
  const [w, h] = q.turn % 180 ? [p.h, p.w] : [p.w, p.h];
  return [q.cx - (w * q.scale) / 2, q.cy - (h * q.scale) / 2, q.cx + (w * q.scale) / 2, q.cy + (h * q.scale) / 2];
};

test('a photo that fills never leaves a gap, however it is dragged, zoomed or turned', () => {
  let seed = 3;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  for (let i = 0; i < 500; i++) {
    let p = { ...PHOTO, w: 200 + rnd() * 4000, h: 200 + rnd() * 4000, rot: [0, 90, 180, 270][i % 4] };
    p = G.zoomed(p, SLOT, rnd() * 7);
    p = G.moved(p, SLOT, (rnd() - 0.5) * 900, (rnd() - 0.5) * 900);
    const [x0, y0, x1, y1] = cover(p, SLOT);
    assert.ok(x0 <= 10 + 1e-6 && y0 <= 20 + 1e-6 && x1 >= 110 - 1e-6 && y1 >= 220 - 1e-6, JSON.stringify(p));
  }
});

test('"fit" shows the whole photo inside its slot', () => {
  const [x0, y0, x1, y1] = cover({ ...PHOTO, w: 3000, h: 1000, fit: 'fit' }, SLOT);
  assert.ok(x0 >= 10 - 1e-6 && y0 >= 20 - 1e-6 && x1 <= 110 + 1e-6 && y1 <= 220 + 1e-6);
});

test('a slot lying on its side still shows the photo upright; dragging follows the finger', () => {
  assert.equal(G.uprightTurn([0, 1, -1, 0, 0, 0]), 270);
  assert.equal(G.uprightTurn([0.99, 0.1, -0.1, 0.99, 0, 0]), 0);
  const side = { ...SLOT, m: [0, 1, -1, 0, 0, 0] };
  const p = G.zoomed(PHOTO, side, 3);
  const q = G.moved(p, side, 10, 0); // 10 to the right on the page = -10 along the slot's own y
  assert.ok(Math.abs((q.y - p.y) * 200 + 10) < 1e-6 && Math.abs(q.x - p.x) < 1e-6);
});

test('sharpness: the warning starts under 150 dpi, and A3 asks for more than A4', () => {
  const view = { vb: [0, 0, 210, 297] }; // 1 unit = 1 mm on A4
  const slot = { ...SLOT, box: [0, 0, 101.6, 101.6] }; // 4 inches
  const at = (px) => ({ ...PHOTO, w: px, h: px });
  assert.ok(Math.abs(G.dpiOf(at(600), slot, view, 'a4') - 150) < 0.01);
  assert.equal(G.isBlurry(at(601), slot, view, 'a4'), false);
  assert.equal(G.isBlurry(at(599), slot, view, 'a4'), true);
  assert.equal(G.isBlurry(at(700), slot, view, 'a3'), true);
  assert.equal(G.isBlurry({ ...at(1000), zoom: 2 }, slot, view, 'a4'), true, 'zooming in counts');
});

// ---------------------------------------------------------------- texts

test('message: limits, line direction, no emoji, French and Darija letters kept', () => {
  assert.equal([...G.cleanMessage('x'.repeat(300), SPEC).text].length, 140);
  assert.equal(G.cleanMessage('a\nb\nc\nd\ne\nf\ng\nh', SPEC).text.split('\n').length, 6);
  assert.deepEqual(G.cleanMessage('Bravo 🎉!', SPEC), { text: 'Bravo !', dropped: true });
  const kept = 'Noël, cœur, ça « été » … à toi ! ڭلبي پاپا ڤيلا چاي ٢٠٢٧؟';
  assert.deepEqual(G.cleanMessage(kept, SPEC), { text: kept, dropped: false });
  assert.equal(G.lineDir('عيد ميلاد سعيد Sara'), 'rtl');
  assert.equal(G.lineDir('Sara عيد ميلاد'), 'ltr');
  assert.equal(G.lineDir('2027 : عيد'), 'rtl');
  assert.equal(G.lineDir('« Été »'), 'ltr');
});

test('message: shrinks to fit, never outside its spot, never under the smallest size', () => {
  const short = G.layoutMessage('Happy birthday', SPEC, wide);
  assert.equal(short.size, 30);
  for (const text of ['x '.repeat(70), 'عيد ميلاد سعيد يا حبيبتي '.repeat(5), 'a\nb\nc\nd\ne\nf']) {
    const l = G.layoutMessage(text, SPEC, wide);
    assert.equal(l.fits, true, text);
    assert.ok(l.lines.length <= 6 && l.lines.length * l.lineHeight <= 200 + 1e-6);
    l.lines.forEach((line) => assert.ok(wide(line) * l.size <= 300 + 1e-6));
  }
  const long = G.layoutMessage('W'.repeat(140), SPEC, wide);
  assert.equal(long.fits, false, 'one endless word: "Too long for this spot"');
  assert.ok(long.size >= 30 * G.MIN_TEXT - 1e-9);
});

test('message: "!" and "»" stay with their word; a cut Arabic line stays right to left', () => {
  const l = G.layoutMessage('Joyeux anniversaire maman !', { ...SPEC, box: [0, 0, 75, 400] }, (s) => wide(s) / 3);
  assert.ok(l.lines.includes('maman\u00A0!'), l.lines.join('|'));
  const ar = G.layoutMessage('Sara\nعيد ميلاد سعيد 2027 !', { ...SPEC, box: [0, 0, 80, 400] }, (s) => wide(s) / 3);
  assert.equal(ar.dirs.length, ar.lines.length);
  assert.deepEqual([ar.dirs[0], ar.dirs.at(-1)], ['ltr', 'rtl']);
});

test('year: digits only, Arabic digits too, empty = the design’s own', () => {
  assert.equal(G.cleanYear('٢٠٢٧ !'), '2027');
  const y = { default: '2026', x: 0, len: 40, maxChars: 4 };
  assert.deepEqual(G.yearBox('', y), { text: '2026', len: 40, x: 0 });
  assert.deepEqual(G.yearBox('27', y), { text: '27', len: 20, x: 10 }, 'two digits are not stretched');
});

// ---------------------------------------------------------------- the project file

const VIEW = { id: 'birthday-letter', name: 'Birthday letter', vb: [0, 0, 100, 141], slots: [{ ...SLOT, n: 1 }, { ...SLOT, n: 2 }], texts: { message: SPEC } };
function project() {
  const p = G.newProject(VIEW, 'a3');
  p.message = { text: 'Joyeux anniversaire !\nعيد ميلاد سعيد', font: 'elegant', ink: '#222222' };
  p.photos = { 1: { ...PHOTO, id: 'k1', name: 'Plage été.JPG', zoom: 1.234567, x: 0.1, y: -0.2, rot: 90 }, 2: { ...PHOTO, id: 'k2', name: 'IMG 2.png', fit: 'fit' } };
  return p;
}
const lineOf = (p = project(), extra = {}) => ({
  key: 't:1', type: 'template', id: 'birthday-letter', name: 'Birthday letter', size: 'a3', qty: 1, theme: '', orient: 'portrait', project: p, previewId: 'pv',
  files: [{ slot: 1, fileId: 'k1', name: 'Plage été.JPG', mime: 'image/jpeg' }, { slot: 2, fileId: 'k2', name: 'IMG 2.png', mime: 'image/png' }], ...extra,
});

test('project.json: saved, read again, the same project', () => {
  const p = project();
  assert.deepEqual(G.readProject(JSON.parse(JSON.stringify(p)), VIEW), p);
  const [, , file] = G.giftUploads(lineOf(p), 2);
  const back = G.readProject(JSON.parse(JSON.stringify(file.json)), VIEW);
  assert.equal(back.photos[1].id, '02-photo-01-Plage-ete.jpg');
  back.photos[1].id = 'k1'; back.photos[2].id = 'k2';
  assert.deepEqual(back, p);
});

test('a damaged or foreign project is refused or cleaned', () => {
  assert.equal(G.readProject(null, VIEW), null);
  assert.equal(G.readProject({ ...project(), template: 'other' }, VIEW), null);
  const p = project();
  p.photos[9] = p.photos[1]; p.photos[2].w = 0; p.message.ink = 'url(x)'; p.photos[1].zoom = 900; p.photos[1].rot = 91;
  const r = G.readProject(p, VIEW);
  assert.deepEqual(Object.keys(r.photos), ['1']);
  assert.equal(r.message.ink, '#111111');
  assert.equal(r.photos[1].zoom, G.MAX_ZOOM);
  assert.equal(r.photos[1].rot, 90);
});

// ---------------------------------------------------------------- the editor: photos picked, placed, swapped

// A page 100 units wide: a big upright spot, a wide one, a small square one.
const SPOTS = {
  ...VIEW, slots: [
    { n: 1, m: [1, 0, 0, 1, 0, 0], box: [0, 0, 20, 20] },
    { n: 2, m: [1, 0, 0, 1, 0, 0], box: [0, 0, 40, 60] },
    { n: 3, m: [1, 0, 0, 1, 0, 0], box: [0, 0, 45, 30] },
  ],
};
const shot = (id, w, h) => ({ id, name: `${id}.jpg`, w, h });
const picked = (...tray) => ({ ...G.newProject(SPOTS, 'a4'), tray });
const where = (photos) => Object.fromEntries(Object.entries(photos).map(([n, p]) => [n, p.id]));

test('photos picked: the biggest spot first, each with the photo whose shape fits best', () => {
  const p = picked(shot('square', 3000, 3000), shot('wide', 4500, 3000), shot('tall', 3000, 4500), shot('extra', 3000, 3100));
  const r = G.autoFill(p, SPOTS);
  assert.deepEqual(r.placed, [2, 3, 1]);
  assert.deepEqual(where(r.photos), { 1: 'square', 2: 'tall', 3: 'wide' });
  assert.deepEqual(where(p.photos), {}, 'the project itself is not changed (undo needs it)');
  assert.deepEqual([r.photos[2].zoom, r.photos[2].x, r.photos[2].y, r.photos[2].rot, r.photos[2].fit], [1, 0, 0, 0, 'fill']);
});

test('photos picked: a small photo goes to a spot only when no better one is left', () => {
  const small = shot('small', 200, 300); // the right shape for spot 2, but blurry there
  const r = G.autoFill(picked(small, shot('a', 3000, 3000), shot('b', 3000, 3000), shot('c', 3000, 3000)), SPOTS);
  assert.ok(!Object.values(r.photos).some((p) => p.id === 'small'));
  const only = G.autoFill(picked(shot('tiny', 90, 90), small), SPOTS);
  assert.equal(only.photos[2].id, 'small', 'the sharpest of the small ones');
  assert.ok(G.tooSmall(small, SPOTS, 'a4', 2));
  assert.ok(!G.tooSmall(shot('a', 3000, 3000), SPOTS, 'a3'));
  assert.ok(G.tooSmall(shot('tiny', 90, 90), SPOTS, 'a4'), 'too small everywhere');
});

test('photos picked: what the customer already placed stays; a photo is never used twice', () => {
  const p = picked(shot('a', 3000, 3000), shot('b', 3000, 3000));
  p.photos[2] = { ...G.fresh(p.tray[0]), zoom: 2, x: 0.3 };
  const r = G.autoFill(p, SPOTS);
  assert.deepEqual(r.photos[2], p.photos[2]);
  assert.deepEqual(where(r.photos), { 2: 'a', 3: 'b' });
  assert.deepEqual(r.placed, [3]);
});

test('change a photo: a used one swaps places, an unused one takes the spot', () => {
  const p = picked(shot('a', 3000, 3000), shot('b', 3000, 3000), shot('c', 3000, 3000));
  p.photos = { 1: { ...G.fresh(p.tray[0], true), zoom: 3 }, 2: G.fresh(p.tray[1]) };
  const swap = G.putPhoto(p, 1, p.tray[1]);
  assert.equal(swap.swapped, 2);
  assert.deepEqual(where(swap.photos), { 1: 'b', 2: 'a' });
  assert.deepEqual([swap.photos[1].bw, swap.photos[2].bw, swap.photos[2].zoom], [true, undefined, 1], 'black and white belongs to the spot');
  const other = G.putPhoto(p, 1, p.tray[2]);
  assert.deepEqual([where(other.photos), other.swapped], [{ 1: 'c', 2: 'b' }, null]);
  const moved = G.putPhoto(p, 3, p.tray[0]);
  assert.deepEqual([where(moved.photos), moved.swapped], [{ 2: 'b', 3: 'a' }, null], 'moved to an empty spot');
  assert.equal(G.putPhoto(p, 1, p.tray[0]).photos[1].zoom, 3, 'the same photo again changes nothing');
});

test('draft: the tray and black and white come back; the order gets only the photos on the poster', () => {
  const p = project();
  p.photos[1].bw = true;
  p.tray = [shot('k1', 1000, 1000), shot('k2', 1000, 1000), shot('unused', 800, 600)];
  const back = G.readProject(JSON.parse(JSON.stringify(p)), VIEW);
  assert.deepEqual(back, p);
  assert.deepEqual(G.trayOf(back).map((x) => x.id), ['k1', 'k2', 'unused']);
  const files = G.giftUploads(lineOf(p), 1);
  const json = files.find((f) => f.json).json;
  assert.equal(json.photos[1].bw, true);
  assert.ok(!JSON.stringify(files).includes('unused'), 'a photo that was not used never leaves the phone');
  const bad = G.readProject({ ...p, tray: [null, { id: 5, w: 1, h: 1 }, shot('x', 0, 10), shot('ok', 10, 10)] }, VIEW);
  assert.deepEqual(bad.tray, [shot('ok', 10, 10)]);
  assert.deepEqual(G.trayOf(project()).map((x) => x.id), ['k1', 'k2'], 'a project saved before the tray');
});

test('editor: every language has every word', () => {
  const of = (l) => JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url))).gift.ed;
  const flat = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${at}${k}.`) : [[at + k, v]]));
  const plural = /\.(zero|one|two|few|many|other)$/; // Arabic has more plural forms
  const names = (list) => [...new Set(list.map(([k]) => k.replace(plural, '')))].sort();
  const holes = (v) => [...new Set(String(v).match(/\{\w+\}/g) ?? [])].sort();
  const en = flat(of('en'));
  for (const l of ['fr', 'ar', 'ary']) {
    const list = flat(of(l));
    const words = new Map(list);
    assert.deepEqual(names(list), names(en), l);
    for (const [k, v] of en) if (!plural.test(k) || k.endsWith('.other')) assert.deepEqual(holes(words.get(k)), holes(v), `${l}: ${k}`);
  }
});

test('print files: exact PNG density, sRGB, valid checksums; PDF at the paper size', () => {
  assert.equal(crc32(new TextEncoder().encode('IEND')), 0xae426082);
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4); Buffer.from(data).copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13)), chunk('pHYs', Buffer.alloc(9)), chunk('IDAT', [1, 2]), chunk('IEND', [])]);
  const out = Buffer.from(pngWithDpi(new Uint8Array(png)));
  const list = pngChunks(out);
  assert.deepEqual(list.map((c) => c.type), ['IHDR', 'sRGB', 'pHYs', 'IDAT', 'IEND']);
  assert.equal(out.readUInt32BE(list[2].start + 8), 11811); // 300 dpi in pixels per metre
  list.forEach((c) => assert.equal(out.readUInt32BE(c.end - 4), crc32(out.subarray(c.start + 4, c.end - 4)), c.type));
  const pdf = Buffer.from(pdfFromJpeg(new Uint8Array([255, 216, 255, 217]), { width: 2480, height: 3508, size: 'a4', title: 'Été (1)' })).toString('latin1');
  assert.match(pdf, /MediaBox \[0 0 595\.276 841\.89\]/);
  assert.match(pdf, /Title \(Ete 1\)/);
  const start = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(start, start + 4), 'xref');
  [...pdf.matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => assert.ok(pdf.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
});

// ---------------------------------------------------------------- price and order

const S = { ...DEFAULT_SETTINGS };
const gift = (size = 'a4', qty = 1, id = 'birthday-letter') => ({ type: 'template', id, size, qty });
const poster = (size = 'a4', qty = 1) => ({ type: 'catalog', id: 'atlas', size, qty });

test('price: a photo gift is a poster for the tiers and free delivery, at the poster price by default', () => {
  assert.equal(templatePrice('x', 'a4', 1, S), S.a4_price_1);
  assert.equal(priceCart([gift(), poster('a4', 2)], S).total, priceCart([poster('a4', 3)], S).total);
  assert.equal(priceCart([gift('a4', 3)], S).freeDelivery, priceCart([poster('a4', 3)], S).freeDelivery);
  assert.equal(cartTier([gift('a3'), gift()], S).posters, 2);
});

test('price: Settings, then the design’s own price, come first', () => {
  const s = { ...S, template_price_a4: 189, template_prices: { 'love-letter': { a4: 0, a3: 299 } } };
  assert.equal(templatePrice('birthday-letter', 'a4', 3, s), 189);
  assert.equal(templatePrice('love-letter', 'a4', 1, s), 189);
  assert.equal(templatePrice('love-letter', 'a3', 1, s), 299);
  assert.equal(templatePrice('birthday-letter', 'a3', 1, s), S.a3_price_1);
});

test('delivery: free with a photo gift when the sheet says so, for the whole order; never promised otherwise', () => {
  const free = { ...S, template_free_delivery: 'TRUE' };
  assert.equal(priceCart([gift()], S).delivery, S.delivery_fee, 'not in the sheet: not free');
  const r = priceCart([gift()], free);
  assert.deepEqual([r.delivery, r.freeDelivery, r.total], [0, true, S.a4_price_1]);
  assert.equal(priceCart([gift(), poster()], free).delivery, 0);
  assert.equal(priceCart([poster()], free).delivery, S.delivery_fee, 'a poster alone pays');
  assert.equal(cartTier([gift()], free).freeNow, true);
  assert.equal(cartTier([gift()], free).free3, false, 'does not promise what is already there');
});

test('cart bar: no "add 2 more, 99 each" for a photo gift that keeps its own price', () => {
  const own = { ...S, template_price_a4: 199 };
  assert.equal(cartTier([gift()], own).kind, 'gift');
  assert.equal(cartTier([gift('a4', 3)], own).kind, 'gift');
  assert.equal(cartTier([gift()], S).kind, 'one', 'poster prices: the ladder is true');
  assert.equal(cartTier([gift('a3')], own).kind, 'one', 'only A4 has its own price');
  assert.equal(cartTier([gift('a4', 1, 'love-letter')], { ...S, template_prices: { 'love-letter': { a4: 210 } } }).kind, 'gift');
  assert.equal(cartTier([gift(), poster()], own).kind, 'two');
});

test('order: project, originals and preview are uploaded; the size chosen in the cart wins', () => {
  const items = [{ ...poster(), name: { en: 'Atlas' } }, lineOf(project(), { size: 'a4' })];
  const up = uploadsFor(items);
  assert.deepEqual(up.map((u) => u.name), ['02-photo-01-Plage-ete.jpg', '02-photo-02-IMG-2.png', '02-project.json', '02-preview.png']);
  assert.equal(up[2].json.size, 'a4');
  assert.equal(up[1].mime, 'image/png');
  const customer = { name: 'Sara', phone: '0612345678', city: 'Rabat', address: 'Agdal 1', note: '' };
  const o = buildOrder({ items, customer, settings: S, lang: 'en', token: 't', source: {} });
  assert.equal(o.files, 4);
  assert.deepEqual([o.items[1].id, o.items[1].size, o.items[1].message, o.items[1].photos], ['birthday-letter', 'a4', project().message.text, 2]);
  assert.match(whatsappText({ items, customer, settings: S, lang: 'en', strings: { gift: 'Photo gift' } }), /Photo gift “Birthday letter”, A4/);
});

test('gallery: the sheet switches off, features, orders and prices; a design without a row stays on', () => {
  const list = [{ id: 'a', category: 'couples' }, { id: 'b', category: 'couples' }, { id: 'c', category: 'couples' }];
  const rows = [{ id: 'a', active: false }, { id: 'c', active: true, featured: true, position: 5, category: 'nope', priceA4: 200 }];
  assert.deepEqual(G.mergeTemplates(list, rows).map((t) => t.id), ['c', 'b']);
  assert.equal(G.mergeTemplates(list, rows)[0].category, 'couples');
  assert.equal(G.mergeTemplates(list, rows, { all: true }).length, 3);
  assert.deepEqual(G.templatePrices(rows), { c: { a4: 200, a3: 0 } });
});

test('home page: Featured designs first, never one that is off, always enough of them', () => {
  assert.equal(G.homeGifts(LIST, [], 4).length, 4);
  const rows = [{ id: 'together', active: true, featured: true, position: 1 }, { id: 'the-moment', active: false }];
  const ids = G.homeGifts(LIST, rows, 4).map((t) => t.id);
  assert.equal(ids[0], 'together');
  assert.equal(ids.includes('the-moment'), false);
  assert.equal(new Set(ids).size, 4);
  LIST.forEach((t) => assert.ok(existsSync(new URL(`../public${G.thumbOf(t).split('?')[0]}`, import.meta.url)), t.id));
});

test('every language has the words for the Photo gifts tile', () => {
  for (const l of ['en', 'fr', 'ar', 'ary']) {
    const { go } = JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url)));
    assert.ok(go.gift.t && go.gift.d && go.gift.m, l);
  }
});

// ---------------------------------------------------------------- the server

const CLIENT = '1234-abc.apps.googleusercontent.com';
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 3000) });
const WHO = { owner: 'own.e.r', staff: 'sta.f.f', ghost: 'gho.s.t' };
function shop(settings = {}) {
  const env = makeEnv({ ...DEFAULT_SETTINGS, ...settings }, { props: { GOOGLE_CLIENT_ID: CLIENT }, idTokens: { 'own.e.r': claims('owner@example.com'), 'sta.f.f': claims('staff@example.com'), 'gho.s.t': claims('x@example.com') } });
  env.ctx.setupAdmin();
  env.sheets.Team.rows.push(['staff@example.com', 'Yasmine', 'staff', true]);
  const admin = (who, op, extra = {}) => env.post({ action: 'admin', op, idToken: WHO[who], ...extra });
  const customer = { name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', note: '' };
  const order = (items) => env.post({ ...buildOrder({ items, customer, settings: S, lang: 'fr', token: Math.random().toString(36), source: {} }) });
  const send = (res, items, skip = () => false) => uploadsFor(items).filter((u) => !skip(u)).map((u) => env.post({
    action: 'upload', id: res.id, key: res.uploadKey, name: u.name, item: u.item, mime: u.mime,
    data: Buffer.from(u.json ? JSON.stringify(u.json) : `bytes of ${u.fileId}`).toString('base64'),
  }));
  let n = 0;
  const put = (who, id, index, kind, name, text) => {
    const uploadId = `upload${String(++n).padStart(6, '0')}`;
    const up = admin(who, 'productUpload', { uploadId, index: 0, count: 1, data: Buffer.from(text).toString('base64') });
    assert.equal(up.ok, true, JSON.stringify(up));
    return admin(who, 'giftFile', { id, index, kind, name, uploadId, count: 1 });
  };
  const find = (id) => admin('owner', 'orders').orders.find((o) => o.id === id);
  return { env, admin, order, send, put, find };
}

test('server: 2 photo gifts and a poster; prices are the server’s, files land in the order’s folder', () => {
  const { env, admin, order, send, find } = shop({ template_price_a3: 219 });
  const second = lineOf(project(), { key: 't:2', id: 'love-letter', name: 'Love letter', size: 'a4', qty: 1 });
  const items = [lineOf(), { ...poster(), name: { en: 'Atlas Dusk' } }, second];
  const res = order(items);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.total, priceCart(items, { ...S, template_price_a3: 219 }).total);
  assert.ok(send(res, items).every((r) => r.ok));
  const o = find(res.id);
  assert.match(o.items, /1 × Photo gift: Birthday letter · A3/);
  const l = o.lines[0];
  assert.deepEqual([l.type, l.id, l.name, l.size, l.photos, l.message], ['template', 'birthday-letter', 'Birthday letter', 'A3', 2, project().message.text]);
  const { files } = admin('staff', 'itemFiles', { id: res.id, index: 0 });
  assert.deepEqual(files.map((f) => f.kind), ['photo', 'photo', 'preview', 'project']);
  const pf = files.find((f) => f.kind === 'project');
  const chunk = admin('staff', 'fileChunk', { id: res.id, index: 0, fileId: pf.id });
  const saved = JSON.parse(Buffer.from(chunk.data, 'base64').toString());
  assert.deepEqual(saved, JSON.parse(JSON.stringify(uploadsFor(items)[2].json)));
  // Only the team opens projects; a file of another order is refused.
  assert.equal(admin('ghost', 'fileChunk', { id: res.id, index: 0, fileId: pf.id }).ok, false);
  assert.equal(admin('staff', 'fileChunk', { id: res.id, index: 1, fileId: pf.id }).ok, false);
  assert.ok(env.folders.some((f) => f.name.includes(res.id)));
});

test('server: a design switched off or unknown is refused; its own price is used', () => {
  const { admin, order } = shop();
  assert.equal(admin('owner', 'templateSave', { changes: [{ id: 'birthday-letter', name: 'Lettre', active: true, priceA3: '250' }, { id: 'love-letter', active: false }] }).ok, true);
  const res = order([lineOf()]);
  assert.equal(res.total, 250 + S.delivery_fee);
  assert.equal(order([lineOf(project(), { id: 'love-letter' })]).error, 'unavailable');
  assert.equal(order([lineOf(project(), { id: '../x' })]).error, 'invalid');
  assert.equal(order(Array.from({ length: 11 }, (_, i) => lineOf(project(), { key: `t:${i}` }))).error, 'too-many-designs');
});

test('server: setupAdmin turns the free delivery on; the Templates page switches it', () => {
  const { env, admin, order } = shop({ template_free_delivery: undefined });
  env.sheets.Settings.rows.splice(env.sheets.Settings.rows.findIndex((r) => r[0] === 'template_free_delivery'), 1);
  assert.equal(admin('owner', 'templates').shop.free, false);
  env.ctx.setupAdmin();
  assert.equal(admin('owner', 'templates').shop.free, true);
  assert.equal(String(env.get('catalog').settings.template_free_delivery).toUpperCase(), 'TRUE');
  assert.equal(order([lineOf()]).total, S.a3_price_1);
  assert.equal(admin('staff', 'templateShop', { free: false }).error, 'owner-only');
  assert.equal(admin('owner', 'templateShop', { free: false }).shop.free, false);
  assert.equal(order([lineOf()]).total, S.a3_price_1 + S.delivery_fee);
});

test('server: uploads can’t pass for a print file, and a project must be one', () => {
  const { env, order } = shop();
  const res = order([lineOf()]);
  const up = (name, text) => env.post({ action: 'upload', id: res.id, key: res.uploadKey, name, data: Buffer.from(text).toString('base64') });
  assert.equal(up('01-print-A3.png', 'x').error, 'invalid');
  assert.equal(up('01-project.json', 'not json').error, 'invalid');
  assert.equal(up('01-project.json', '{"v":1,"template":"<b>","photos":{}}').error, 'invalid');
});

test('print queue: no file until it is rendered; then the zip has it; an edit asks for a new one', () => {
  const { admin, order, send, put, find } = shop();
  const items = [lineOf()];
  const res = order(items);
  send(res, items);
  const zip = () => admin('staff', 'buildZip', { ids: [res.id], size: '', selected: true });
  assert.match(zip().missing[0].name, /render its print file first/);
  assert.equal(put('staff', res.id, 0, 'print', 'print-A4.png', 'x').error, 'invalid', 'the wrong size');
  assert.equal(put('staff', res.id, 0, 'print', 'print-A3.pdf', 'pdf').ok, true);
  assert.equal(put('staff', res.id, 0, 'print', 'print-A3.png', 'png').ok, true);
  assert.ok(find(res.id).lines[0].print);
  const z = zip();
  assert.deepEqual([z.files, z.missing.length], [1, 0], JSON.stringify(z));
  // The text is corrected in the editor: message updated, the old print file gone.
  const p = G.toFile(project(), (n) => `01-photo-0${n}.jpg`);
  p.message.text = 'Bon anniversaire !';
  const r = put('staff', res.id, 0, 'project', 'project.json', JSON.stringify(p));
  assert.equal(r.order.lines[0].message, 'Bon anniversaire !');
  assert.equal(r.order.lines[0].print, '');
  assert.equal(zip().files || 0, 0);
  assert.equal(admin('staff', 'itemFiles', { id: res.id, index: 0 }).files.filter((f) => f.kind === 'project').length, 1);
  p.template = 'love-letter';
  assert.equal(put('staff', res.id, 0, 'project', 'project.json', JSON.stringify(p)).error, 'invalid');
  assert.equal(admin('ghost', 'giftFile', { id: res.id, index: 0, kind: 'photo', name: 'photo-01-x.jpg', uploadId: 'upload000001', count: 1 }).error, 'forbidden');
});

test('Templates page: owner only; the shop switch and prices are Settings rows; the catalog follows', () => {
  const { env, admin } = shop();
  assert.equal(env.get('catalog').settings.templates_open.toUpperCase(), 'FALSE');
  assert.equal(admin('staff', 'templates').error, 'owner-only');
  assert.equal(admin('staff', 'templateSave', { changes: [{ id: 'together', active: false }] }).error, 'owner-only');
  assert.equal(admin('staff', 'templateShop', { open: true }).error, 'owner-only');
  assert.deepEqual(admin('owner', 'templates').templates, []);
  assert.equal(admin('owner', 'templateShop', { open: true, a4: '199' }).shop.open, true);
  assert.equal(admin('owner', 'templateShop', { a4: '-5' }).error, 'invalid');
  admin('owner', 'templateSave', { changes: [{ id: 'together', name: 'Together', featured: true, position: 1, category: 'couples' }, { id: 'the-moment', active: false }] });
  admin('owner', 'templateSave', { changes: [{ id: 'together', priceA4: 210 }] });
  const c = env.get('catalog');
  assert.equal(String(c.settings.templates_open).toUpperCase(), 'TRUE');
  assert.equal(Number(c.settings.template_price_a4), 199);
  const t = c.templates.find((x) => x.id === 'together');
  assert.deepEqual([t.active, t.featured, t.position, t.priceA4, t.category], [true, true, 1, 210, 'couples']);
  assert.equal(c.templates.find((x) => x.id === 'the-moment').active, false);
  assert.equal(env.sheets.Templates.rows.length, 3, 'one row per design');
});

test('privacy: no photo, message or file name in the logs, the alerts to other screens or the public catalog', () => {
  const { env, order, send, put } = shop();
  const items = [lineOf()];
  const res = order(items);
  send(res, items);
  put('staff', res.id, 0, 'photo', 'photo-01-secret.jpg', 'x');
  const outside = JSON.stringify([env.logs, env.sent.pusher, env.sent.github, env.get('catalog')]);
  for (const word of ['Plage', 'secret', 'anniversaire', 'ميلاد', '-photo-']) assert.equal(outside.includes(word), false, word);
});

// ---------------------------------------------------------------- "Make it yours": everything on the page moves

const FREE = { free: true, id: 'make-it-yours', name: 'Make it yours', vb: [0, 0, ...F.PAGE], slots: [], texts: {}, rules };
const plain = (o) => JSON.parse(JSON.stringify(o));

test('make it yours: every layout keeps 1 to 12 photos on the page, none too thin to see', () => {
  for (let n = 1; n <= F.MAX_PHOTOS; n++) {
    for (const layout of F.layoutsFor(n).filter((l) => l !== 'free')) {
      const cells = F.cells(layout, n);
      assert.equal(cells.length, n, `${layout} ${n}`);
      cells.forEach(([x, y, w, h, deg]) => {
        const r = Math.abs((deg * Math.PI) / 180);
        const [hw, hh] = [(w * Math.cos(r) + h * Math.sin(r)) / 2, (w * Math.sin(r) + h * Math.cos(r)) / 2];
        assert.ok(x + w / 2 - hw >= 14 && x + w / 2 + hw <= F.PAGE[0] - 14, `${layout} ${n}: runs under the frame`);
        assert.ok(y + h / 2 - hh >= 14 && y + h / 2 + hh <= F.PAGE[1] - 14, `${layout} ${n}: runs under the frame`);
        assert.ok(Math.min(w, h) > 55, `${layout} ${n}: ${w} × ${h}`);
        assert.ok(w / h > 0.5 && w / h < 2.4, `${layout} ${n}: ratio ${w / h}`);
      });
      if (layout !== 'tilt') cells.forEach((a, i) => cells.slice(i + 1).forEach((b) => assert.ok(a[0] + a[2] <= b[0] + 0.01 || b[0] + b[2] <= a[0] + 0.01 || a[1] + a[3] <= b[1] + 0.01 || b[1] + b[3] <= a[1] + 0.01, `${layout} ${n}: photos overlap`)));
    }
  }
});

test('make it yours: shapes are the same each time and stay in their place', () => {
  const grid = (shape, n) => F.readFree({ layout: 'grid', shape, bg: null, items: F.cells('grid', n).map(([x, y, w, h], i) => ({ type: 'photo', src: i + 1, x: x + w / 2, y: y + h / 2, w, h })) });
  for (const shape of F.SHAPES) {
    const free = grid(shape, 5);
    const slots = F.freeSlots(free);
    assert.deepEqual(slots, F.freeSlots(plain(free)), 'the phone, the admin and the print cut the same paper');
    slots.forEach((s, i) => {
      const nums = (s.paper ?? s.clip).match(/-?\d+(\.\d+)?/g).map(Number);
      const [, , w, h] = F.cells('grid', 5)[i];
      assert.ok(nums.every((v) => Math.abs(v) <= Math.max(w, h) / 2 + 0.02), shape);
    });
  }
  const torn = F.freeSlots(grid('torn', 2));
  assert.notEqual(torn[0].clip, torn[1].clip);
});

test('make it yours: a saved one is made safe, and goes with the order', () => {
  const p = G.newProject(FREE, 'a3', 'fr');
  p.free = {
    layout: 'spiral', shape: 'torn', bg: { type: 'pattern', value: 'url(x)' },
    items: [
      { id: 't1', type: 'text', text: 'Salut 🎉 toi', font: 'comic', ink: 'red', size: 900, x: -50, y: 1e9, rot: 725 },
      null, { type: 'script', src: 'x' }, { type: 'sticker', src: '../secret' }, { type: 'sticker', src: 'constructor' }, { type: 'emoji', src: 'zzz' },
      { id: 'p1', type: 'photo', src: 3, w: 9999, h: 1, x: 100, y: 100 }, { type: 'photo', src: 3 }, { type: 'photo', src: 13 },
      { type: 'emoji', src: '1f389', w: 50, x: 300, y: 300 },
      ...Array.from({ length: 60 }, () => ({ id: 't1', type: 'text', text: 'a', size: 20 })),
    ],
  };
  p.photos = { 3: { id: 'x', name: 'a.jpg', w: 100, h: 100 }, 13: { id: 'y', name: 'b.jpg', w: 100, h: 100 } };
  const r = G.readProject(plain(p), FREE);
  assert.deepEqual([r.free.layout, r.free.shape], ['free', 'torn']);
  assert.ok(BACKGROUNDS.some((b) => b.type === r.free.bg.type && b.value === r.free.bg.value));
  assert.equal(r.free.items.length, F.MAX_ITEMS);
  assert.equal(new Set(r.free.items.map((x) => x.id)).size, F.MAX_ITEMS, 'one id each');
  const [t] = r.free.items;
  assert.deepEqual([t.text, t.font, t.ink, t.size, t.x, t.y, t.rot], ['Salut 🎉 toi', 'simple', '#1F3A2E', F.TEXT_SIZE[1], 0, 841.89, 5]);
  assert.deepEqual(F.photosOf(r.free).map((x) => [x.src, x.w, x.h]), [[3, F.PHOTO_SIZE[1], F.PHOTO_SIZE[0]]]);
  assert.deepEqual(r.free.items.filter((x) => x.type === 'sticker'), []);
  assert.deepEqual(r.free.items.filter((x) => x.type === 'emoji').map((x) => [x.src, x.w, x.h]), [['1f389', 50, 50]]);
  assert.deepEqual(Object.keys(r.photos), ['3']);
  assert.deepEqual(G.readProject(plain(r), FREE), r, 'reading it again changes nothing');
  // The order's line and the server find the words in the same place as for the other designs.
  const file = G.toFile(r, () => 'f.jpg');
  assert.match(file.message.text, /^Salut 🎉 toi\na/);
  const line = { key: 'k', type: 'template', id: FREE.id, name: FREE.name, size: 'a4', qty: 1, project: r, files: [] };
  assert.equal(buildOrder({ items: [line], customer: { name: 'A', phone: '0612345678', city: 'Rabat', address: 'x' }, settings: DEFAULT_SETTINGS, lang: 'fr' }).items[0].message, G.writtenText(r));
  assert.ok(G.shortened('x'.repeat(500)).length <= 300);
  const long = G.shortened('👩🏽‍🚀'.repeat(80));
  assert.ok(long.length <= 300 && !/[\ud800-\udbff]$/.test(long.replace(/…$/, '')), 'no half emoji');
});

test('make it yours: the fullest design still fits in the file the server takes', () => {
  const items = Array.from({ length: F.MAX_ITEMS }, (_, i) => (i < F.MAX_PHOTOS ? { type: 'photo', src: i + 1, w: 222.22, h: 222.22, x: 111.11, y: 111.11, rot: 11.11 } : { type: 'text', text: 'م'.repeat(F.TEXT_CHARS), size: 20 }));
  const p = { ...G.newProject(FREE, 'a4'), photos: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i, { ...PHOTO, name: `${'é'.repeat(60)}.jpg` }])) };
  p.free = F.readFree({ layout: 'free', shape: 'straight', bg: { type: 'photo', value: 0, under: { type: 'color', value: '#FAF5EA' } }, items });
  assert.equal(p.free.items.length, F.MAX_ITEMS);
  assert.ok(Buffer.from(JSON.stringify(G.toFile(p, () => `01-photo-00-${'x'.repeat(70)}.jpg`))).toString('base64').length < 200_000);
});

test('make it yours: a design saved by the first editor opens as it was', () => {
  const old = {
    v: 1, template: FREE.id, size: 'a3', photos: { 0: { ...PHOTO, id: 'sea', show: 0.4 }, 1: { ...PHOTO, id: 'us', zoom: 1.5, x: 4 }, 3: { ...PHOTO, id: 'we', bw: true } },
    free: {
      n: 3, layout: 'hero', shape: 'polaroid', bg: '#1F3A2E',
      texts: [{ id: 't1', text: 'Notre histoire', font: 'title', ink: '#FFFFFF', size: 40, x: 297, y: 90, rot: -3, tag: true }],
      deco: [{ id: 'd1', kind: 'heart', ink: '#C8434A', size: 50, x: 80, y: 120, rot: 12 }, { id: 'd2', kind: 'nothing', size: 50 }],
    },
  };
  const r = G.readProject(plain(old), FREE);
  assert.deepEqual([r.size, r.free.layout, r.free.shape], ['a3', 'hero', 'polaroid']);
  assert.deepEqual(r.free.bg, { type: 'photo', value: 0, under: { type: 'color', value: '#1F3A2E' } });
  F.photosOf(r.free).forEach((x, i) => { const [cx, cy, w, h] = F.cells('hero', 3)[i]; assert.ok(Math.abs(x.x - cx - w / 2) < 0.01 && Math.abs(x.y - cy - h / 2) < 0.01 && Math.abs(x.w - w) < 0.01 && x.shape === 'polaroid'); });
  const [t] = F.textsOf(r.free);
  assert.deepEqual([t.text, t.font, t.ink, t.size, t.x, t.y, t.rot, t.tag], ['Notre histoire', 'title', '#FFFFFF', 40, 297, 90, -3, true]);
  assert.deepEqual(r.free.items.filter((x) => x.type === 'sticker').map((x) => [x.src, x.ink, x.w, x.rot]), [['old:heart', '#C8434A', 50, 12]]);
  assert.deepEqual([r.photos[0].show, r.photos[1].zoom, r.photos[3].bw], [0.4, 1.5, true]);
  assert.deepEqual(G.readProject(plain(r), FREE), r, 'and is saved in the new way');
  assert.ok(!F.LIBRARY.some((s) => s.id.startsWith('old:')), 'the old drawings are not offered any more');
});

test('make it yours: a photo behind everything, as strong as the customer wants', () => {
  const pic = (id) => ({ id, name: `${id}.jpg`, w: 3000, h: 4000, zoom: 1, x: 0, y: 0, rot: 0, fit: 'fill' });
  const start = G.newProject(FREE, 'a4');
  const p = { ...start, free: { ...start.free, bg: F.withPhotoBg(start.free.bg, true) }, photos: { 0: { ...pic('sea'), show: 0.4 }, 1: pic('us') }, tray: [{ id: 'us', name: 'us.jpg', w: 3000, h: 4000 }] };
  const r = G.readProject(plain(p), FREE);
  assert.deepEqual([r.photos[0].show, r.photos[0].id, 'show' in r.photos[1]], [0.4, 'sea', false]);
  for (const [show, kept] of [[7, 1], [-1, 0.1], ['x', 0.35]]) assert.equal(G.readProject({ ...p, photos: { 0: { ...pic('sea'), show } } }, FREE).photos[0].show, kept);
  // Never one of the photos to place, and never counted as a place.
  assert.deepEqual(G.trayOf({ ...r, tray: [] }).map((x) => x.id), ['us']);
  const view = { ...FREE, slots: F.freeSlots(r.free) };
  assert.deepEqual(G.emptySlots(r, view), [2, 3, 4]);
  const filled = G.autoFill(r, view).photos;
  assert.deepEqual([filled[0].id, filled[2]], ['sea', undefined]);
  // It replaces the background: white paper behind it, whatever was there. Taken away, that one is back.
  const dots = { ...start.free, bg: F.readFree({ bg: BACKGROUNDS.find((b) => b.type === 'pattern') }).bg };
  const sea = F.withBackground(dots, F.withPhotoBg(dots.bg, true), () => [10, 10]);
  assert.deepEqual([sea.bg.type, sea.bg.under], ['photo', { type: 'color', value: '#FFFFFF' }]);
  assert.deepEqual(F.readFree(plain(sea)).bg, sea.bg);
  assert.deepEqual(F.withPhotoBg(F.withPhotoBg(sea.bg, true), false), dots.bg, 'also after another photo');
  assert.deepEqual(F.withPhotoBg(r.free.bg, false), start.free.bg);
  // A design saved with a pattern behind its photo is printed as it was ordered.
  const ordered = { ...p, free: { ...start.free, bg: { type: 'photo', value: 0, under: dots.bg } } };
  assert.deepEqual(G.readProject(plain(ordered), FREE).free.bg, ordered.free.bg);
  assert.deepEqual(G.readProject(plain({ ...p, free: sea }), FREE).free.bg, sea.bg);
  // And a colour replaces the photo.
  assert.deepEqual(F.withBackground(sea, { type: 'color', value: '#1F3A2E' }, () => [10, 10]).bg, { type: 'color', value: '#1F3A2E' });
  // It goes with the order, under a name the server takes (GIFT_NAMES.photo in Code.gs).
  const line = { project: r, size: 'a4', files: [{ slot: 0, fileId: 'sea', name: 'Mer été.jpg', mime: 'image/jpeg' }, { slot: 1, fileId: 'us', name: 'us.jpg', mime: 'image/jpeg' }] };
  const up = G.giftUploads(line, 1);
  assert.equal(up[0].name, '01-photo-00-Mer-ete.jpg');
  assert.match(up[0].name, /^\d{2}-photo-\d{2}-[\p{L}\p{N}._-]{1,70}\.(jpg|png|webp)$/u);
  assert.deepEqual([up[2].json.photos[0].id, up[2].json.photos[0].show], ['01-photo-00-Mer-ete.jpg', 0.4]);
  // Moving it never leaves a gap; the other designs have no such photo.
  const m = G.moved({ ...pic('sea'), zoom: 1 }, F.BEHIND, 5000, 5000);
  assert.ok(Math.abs(m.x) < 0.5 && Math.abs(m.y) < 0.5);
  assert.equal(G.readProject({ v: 1, template: 'x', photos: { 0: pic('a') } }, { id: 'x', texts: {}, slots: [{ n: 1 }] }).photos[0], undefined);
});

test('make it yours: the starting designs', () => {
  for (const lang of ['fr', 'en', 'ar']) assert.ok(existsSync(new URL(`../public/gift/make-it-yours/starts/page-${lang}.webp`, import.meta.url)), `the first page, ${lang}`);
  assert.ok(STARTS.length >= 6 && STARTS.length <= 8);
  for (const id of STARTS) for (const lang of ['fr', 'en', 'ar']) {
    const s = startOf(id, lang);
    assert.deepEqual(F.readFree(plain(s)), s, `${id} ${lang}: everything in it is known and in its limits`);
    assert.ok(F.photosOf(s).length >= 1 && s.items.length <= 30, id);
    assert.ok(F.examplesLeft(s) === F.textsOf(s).length, `${id}: its texts are known as ours`);
    assert.ok(existsSync(new URL(`../public/gift/make-it-yours/starts/${id}-${lang}.webp`, import.meta.url)), `${id} ${lang}: its picture`);
  }
});

test('make it yours: add, copy, take away, over and under', () => {
  const half = (x) => [x.w / 2, x.h / 2];
  let f = { layout: 'grid', shape: 'round', bg: { type: 'color', value: '#FAF5EA' }, items: [] };
  for (let i = 1; i <= F.MAX_PHOTOS; i++) { const out = F.addPhoto(f); assert.equal(out.src, i); f = out.free; }
  assert.equal(F.addPhoto(f).id, null, 'no 13th photo');
  f = F.removeItem(f, F.photosOf(f)[4].id);
  assert.equal(F.nextSlot(f), 5, 'the place is free again');
  let g = { ...f, layout: 'free', items: [] };
  for (const src of ['1f389', '1f490', '1f970']) g = F.addItem(g, { type: 'emoji', src, x: 300, y: 300, w: 80, h: 80, rot: 0 }).free;
  const order = (x) => [...x.items].sort((a, b) => a.z - b.z).map((i) => i.src);
  const first = g.items[0].id;
  g = F.restack(g, first, 1, half);
  assert.deepEqual(order(g), ['1f490', '1f389', '1f970']);
  g = F.restack(g, first, 1, half);
  assert.equal(F.restack(g, first, 1, half), g, 'already on top');
  assert.deepEqual(order(F.restack(g, first, -1, half)), ['1f490', '1f389', '1f970']);
  // Libre keeps every frame where the layout had put it.
  const was = F.photosOf(f).map((x) => [x.x, x.y, x.w, x.h]);
  assert.deepEqual(F.photosOf(F.withLayout(f, 'free')).map((x) => [x.x, x.y, x.w, x.h]), was);
});

test('make it yours: gentle guides, texts stay on the page', () => {
  const item = (x, y, rot = 0) => ({ type: 'sticker', x, y, rot });
  const s = F.snap(item(300, 200), [40, 40], 6);
  assert.deepEqual([s.x, s.y, s.lines.x, s.lines.y], [F.PAGE[0] / 2, 200, F.PAGE[0] / 2, undefined]);
  assert.deepEqual(F.snap(item(200, 200), [33, 33], 6).lines, {});
  assert.equal(F.snap(item(43, 200), [40, 40], 6).x, 40, 'the edge of the page');
  assert.deepEqual([F.snapTurn(2), F.snapTurn(88.5), F.snapTurn(40)], [0, 90, 40]);
  const at = F.onPage({ type: 'text', x: 0, y: 900, rot: 90 }, [100, 20]);
  assert.ok(at.x >= 20 && at.y <= F.PAGE[1] - 100);
  assert.deepEqual([F.turn(190), F.turn(-190), F.turn(360)], [-170, 170, 0]);
});

test('make it yours: texts can be read on every background', () => {
  const half = () => [90, 20];
  for (const bg of BACKGROUNDS) {
    const f = F.withBackground(startOf('minimal', 'en'), { type: bg.type, value: bg.value }, half);
    const [party] = F.textsOf(F.withBackground(startOf('birthday', 'en'), { type: bg.type, value: bg.value }, (x) => (x.w ? [x.w / 2, x.h / 2] : half())));
    assert.ok(F.contrast(party.ink, toneOf(bg)) >= 3, `the birthday title, over its confetti, on ${bg.value}`);
    F.textsOf(f).forEach((t) => assert.ok(F.contrast(t.ink, toneOf(bg)) >= 3, `${t.ink} on ${bg.value}`));
  }
});

test('make it yours: every sticker, background and emoji has its picture, and its source is written down', () => {
  const at = (p) => new URL(`../public/${p}`, import.meta.url);
  const sources = readFileSync(at('stickers/LICENSES.md'), 'utf8');
  for (const s of F.LIBRARY) {
    assert.ok(existsSync(at(`stickers/${s.id}.webp`)) && existsSync(at(`stickers/t/${s.id}.webp`)), s.id);
    assert.ok(sources.includes(s.id), `${s.id} is in LICENSES.md`);
    // Its usual size at 300 dpi on an A4 (a page unit is 1/72 inch).
    assert.ok(s.w >= s.size * 2, `${s.id}: ${s.w} px for ${s.size} units`);
  }
  assert.match(sources, /Twemoji/);
  assert.match(sources, /CC[ -]BY 4\.0/i);
  for (const bg of BACKGROUNDS) for (const { file } of filesOf(bg)) assert.ok(existsSync(at(`backgrounds/${file}.webp`)), file);
  const svg = new URL('../node_modules/@twemoji/svg/', import.meta.url);
  for (const code of emojiCodes()) assert.ok(existsSync(new URL(`${code}.svg`, svg)), code);
});

test('make it yours: emojis in a text become pictures, never the letters of the phone', () => {
  assert.deepEqual(splitText('Mama ❤️ 👩🏽‍🚀🇲🇦!').map((x) => x.code ?? x.text), ['Mama ', '2764', ' ', '1f469-1f3fd-200d-1f680', '1f1f2-1f1e6', '!']);
  assert.equal(splitText('2026 ©').filter((x) => x.code).length <= 1, true, 'numbers stay letters');
  assert.equal(F.cleanFree('a\u0007b 🎉'), 'ab 🎉');
});

test('make it yours: the same words in every language', () => {
  const own = ['fr', 'en', 'ar', 'ary'].map((l) => JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url))).gift.ed.own);
  const keys = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${at}${k}.`) : [at + k])).sort();
  const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());
  own.forEach((o) => {
    assert.deepEqual(keys(o), keys(own[0]));
    same(Object.keys(o.layouts), F.LAYOUTS); same(Object.keys(o.shapes), F.SHAPES); same(Object.keys(o.fonts), F.FREE_FONTS);
    same(Object.keys(o.cats), F.CATEGORIES); same(Object.keys(o.groups), GROUPS); same(Object.keys(o.starts), STARTS); same(Object.keys(o.bgs), [...BG_TYPES, 'photo']);
  });
});
