// The print file of a "Design your gift" project, made in the admin's browser:
// the full design.svg with the original photos in it, at 300 dpi.
//   A4 = 2480 × 3508 px, A3 = 3508 × 4961 px.
import { PRINT_PX, yearBox } from './gift.js';
import { BEHIND } from './gift-free.js';
import { canvasOf, drawBehind, drawFreeSlot, drawFreeTop, drawMessage, drawPhoto, freeView, giftUrl, loadImage, loadFonts, toBlob, toGrey, YEAR_FONTS } from './gift-draw.js';
import { readDesign, rebuild, sized } from './gift-svg.js';
import { pdfFromJpeg, pngWithDpi } from './gift-files.js';

const dataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const escXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** A slot's photo, cropped as the customer set it, at the slot's size in print pixels. */
async function bake(blob, photo, slot, bw, k) {
  const [x, y, w, h] = slot.box;
  const unit = Math.sqrt(Math.abs(slot.m[0] * slot.m[3] - slot.m[1] * slot.m[2])) * k; // print pixels per slot unit
  const c = canvasOf(w * unit, h * unit);
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const ctx = c.getContext('2d', { willReadFrequently: bw });
    ctx.scale(c.width / w, c.height / h);
    ctx.translate(-x, -y);
    drawPhoto(ctx, img, photo, slot);
  } finally {
    URL.revokeObjectURL(url);
  }
  return bw ? toGrey(c) : c;
}

/** The fully editable gift: no design file, everything is drawn straight at print size. */
async function renderFree({ view, project, photoBlob, w, h, k, say }) {
  await loadFonts(view, project);
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = project.free.bg;
  ctx.fillRect(0, 0, w, h);
  // Centred, like the other designs: less than a pixel each side.
  ctx.setTransform(k, 0, 0, k, (w - view.vb[2] * k) / 2, (h - view.vb[3] * k) / 2);
  const back = project.photos[0];
  if (back) {
    say('Placing the background photo…');
    const pic = await bake(await photoBlob(0, back), back, BEHIND, false, k);
    drawBehind(ctx, back, (c) => { c.imageSmoothingQuality = 'high'; c.drawImage(pic, ...BEHIND.box); });
    pic.width = pic.height = 1;
  }
  for (const [i, s] of view.slots.entries()) {
    say(`Placing photo ${i + 1} of ${view.slots.length}…`);
    const photo = project.photos[s.n];
    const pic = await bake(await photoBlob(s.n, photo), photo, s, photo.bw === true, k);
    drawFreeSlot(ctx, s, k, (c) => { c.imageSmoothingQuality = 'high'; c.drawImage(pic, ...s.box); });
    pic.width = pic.height = 1; // 12 photos at this size would be a lot of memory
  }
  say('Drawing the print file…');
  drawFreeTop(ctx, project.free);
  return canvas;
}

/**
 * Renders a project at print size. photoBlob(slot number, photo) gives the
 * original picture. Returns the canvas; `say` reports the steps.
 */
export async function renderPrint({ view: given, project, photoBlob, size = project.size, say = () => {} }) {
  const view = given.free ? freeView(given, project.free) : given;
  const missing = view.slots.filter((s) => !project.photos[s.n]).map((s) => s.n);
  if (missing.length) throw new Error(`photo ${missing.join(', ')} is missing`);
  const [w, h] = PRINT_PX[size === 'a3' ? 'a3' : 'a4'];
  const k = Math.max(w / view.vb[2], h / view.vb[3]);

  if (view.free) return renderFree({ view, project, photoBlob, w, h, k, say });

  say('Loading the design…');
  const [svg] = await Promise.all([
    fetch(giftUrl(view.id, 'print.svg', view.v)).then((r) => { if (!r.ok) throw new Error('the design could not be loaded'); return r.text(); }),
    loadFonts(view, project),
  ]);
  if (readDesign(svg).slots.length !== view.slots.length) throw new Error('the design and its map do not match');

  const photos = new Map();
  for (const [i, s] of view.slots.entries()) {
    say(`Placing photo ${i + 1} of ${view.slots.length}…`);
    const photo = project.photos[s.n];
    photos.set(s.n, await dataUrl(await toBlob(await bake(await photoBlob(s.n, photo), photo, s, s.bw || photo.bw === true, k), 'image/jpeg', 0.96)));
  }

  say('Drawing the print file…');
  const y = view.texts.year;
  let font = '';
  if (y) {
    const blob = await (await fetch(YEAR_FONTS[`${y.font} ${y.weight}`])).blob();
    font = `<style>@font-face{font-family:"PostryYear";font-weight:${y.weight};src:url(${await dataUrl(new Blob([blob], { type: 'font/woff2' }))}) format("woff2")}</style>`;
  }
  const page = sized(svg, w, h, font);
  const full = rebuild(page, readDesign(page),
    (s) => `<image x="${s.box[0]}" y="${s.box[1]}" width="${s.box[2]}" height="${s.box[3]}" preserveAspectRatio="none" xlink:href="${photos.get(s.n)}"/>`,
    (t) => {
      const b = yearBox(project.texts.year, y);
      return `<text x="${b.x}" y="${t.y}" font-size="${t.size}" font-family="PostryYear" font-weight="${t.weight}" fill="${escXml(t.fill)}" textLength="${b.len}" lengthAdjust="spacingAndGlyphs">${escXml(b.text)}</text>`;
    });

  const url = URL.createObjectURL(new Blob([full], { type: 'image/svg+xml' }));
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext('2d', { alpha: false });
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
  // Centred like the design (preserveAspectRatio slice): less than a pixel each side.
  const spec = view.texts.message;
  if (spec && project.message?.text.trim()) {
    const layer = canvasOf(view.vb[2] * k, view.vb[3] * k);
    drawMessage(layer.getContext('2d'), view, project.message, k);
    ctx.drawImage(layer, (w - layer.width) / 2, (h - layer.height) / 2);
  }
  return canvas;
}

/** { png, pdf } blobs of a rendered print. */
export async function printFiles(canvas, { size, title }) {
  const png = pngWithDpi(new Uint8Array(await (await toBlob(canvas, 'image/png')).arrayBuffer()));
  const jpeg = new Uint8Array(await (await toBlob(canvas, 'image/jpeg', 0.96)).arrayBuffer());
  const pdf = pdfFromJpeg(jpeg, { width: canvas.width, height: canvas.height, size, title });
  return { png: new Blob([png], { type: 'image/png' }), pdf: new Blob([pdf], { type: 'application/pdf' }) };
}
