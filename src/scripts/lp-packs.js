// Packs of frames (components/lp/LpPack.astro), on the ad pages and in the store: every frame holds
// a design of the shop or the customer's own photo, and can be changed at any time.
// Own photos stay in memory here; a copy is stored for the order when the pack
// is added to the cart, so removing it from the cart never empties a frame.
import * as cart from '../lib/cart.js';
import { state, lang, findProduct, productName, paintPoster, storeOpen, nudgeClosed } from '../lib/store.js';
import { money, fill, plural } from '../lib/format.js';
import { putFile, newId } from '../lib/uploads.js';
import { track } from '../lib/track.js';
import { packSizes, packPrice, packMode, resizeSizes, mixable, fillFrom, resizePack, photoPlaces } from '../lib/lp.js';
import { openPicker, closePicker, refreshPicker, say } from './lp-picker.js';
import { packOffer } from '../lib/tiers.js';

const UI = JSON.parse(document.getElementById('lp-ui').textContent);
const K = UI.pk;
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const tpl = document.getElementById('lp-slot-tpl');
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const maxUploads = () => Number(state.settings.max_uploads) || 20;
const inCart = () => cart.read().filter((i) => i.type === 'design').length;
const ownIn = (pack) => pack.slots.filter((x) => x?.u || x?.busy).length;
const list = (v) => (v || '').split(',').filter(Boolean);

const packs = $$('[data-lp-pack]').map((el) => ({
  el,
  main: el.hasAttribute('data-main'),
  n: Number(el.dataset.n), mat: false,
  sizes: packSizes(Number(el.dataset.n), el.dataset.mode), // the size of each frame
  pool: list(el.dataset.pool),
  slots: $$('[data-slot]', el).map((li) => (li.dataset.slot ? { p: li.dataset.slot, auto: true } : null)),
}));
export const builder = packs.find((p) => p.main);

// ---------- Painting ----------
function paintSlot(li, x, i, size, mat) { // size: a4 | a3
  const p = x?.p && findProduct(x.p);
  const btn = li.querySelector('[data-slot-btn]');
  const img = li.querySelector('img');
  const state_ = x?.busy ? 'busy' : x?.u || p ? 'on' : 'empty';
  li.dataset.state = state_;
  li.querySelector('[data-fr]').className = ['fr', `fr--${size}`, (x?.u ? x.u.orient : p?.orient) === 'landscape' && 'fr--land', mat && state_ === 'on' && 'fr--mat'].filter(Boolean).join(' ');
  const n = i + 1;
  btn.setAttribute('aria-label', state_ === 'on' ? fill(K.changeA, { n, name: x.u ? K.mine : productName(p) }) : fill(K.emptyA, { n }));
  if (p) paintPoster(img, p);
  else {
    $$('source', li).forEach((s) => s.removeAttribute('srcset'));
    const src = x?.u?.thumb ?? BLANK;
    if (img.getAttribute('src') !== src) img.src = src;
  }
}

function render(pack, { slots = true } = {}) {
  const { el, n, sizes } = pack;
  const mode = packMode(sizes);
  const wall = el.querySelector('[data-wall]');
  wall.dataset.n = n;
  wall.dataset.mode = mode;
  if (slots) {
    while (wall.children.length > n) wall.lastElementChild.remove();
    while (wall.children.length < n) wall.append(tpl.content.firstElementChild.cloneNode(true));
    // A single frame is drawn about twice as wide: it takes the sharper file.
    const wide = n === 1 ? '211px' : tpl.content.querySelector('source').sizes;
    $$('source', wall).forEach((s) => { if (s.sizes !== wide) s.sizes = wide; });
    [...wall.children].forEach((li, i) => paintSlot(li, pack.slots[i], i, sizes[i], pack.mat));
  }
  $$('[data-pk-n]', el).forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.pkN) === n)));
  $$('[data-pk-mode]', el).forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.pkMode === mode));
    if (b.dataset.pkMode === 'mix') b.hidden = !mixable(n) && mode !== 'mix';
  });
  const r = packPrice(sizes, state.settings);
  el.querySelector('[data-pk-total]').textContent = money(r.goods, lang);
  el.querySelector('[data-pk-note]').textContent = [
    n > 1 ? fill(K.each, { price: money(r.each, lang) }) : '',
    r.discount ? fill(K.disc, { pct: String(state.settings.discount_percent) }) : '',
    r.free ? UI.setShipFree : fill(UI.setShip, { fee: money(r.delivery, lang) }),
  ].filter(Boolean).join(' · ');
  // "One at a time: 482 MAD · you save 185 MAD": the 1-poster price for each, delivery once.
  const save = el.querySelector('[data-pk-save]');
  if (save) {
    const o = packOffer(sizes, state.settings);
    save.hidden = !(n > 1 && o.save > 0);
    save.innerHTML = fill(K.save, { single: money(o.single, lang), save: `<b>${money(o.save, lang)}</b>` });
  }
  const left = pack.slots.filter((x) => !x).length;
  if (!pack.done) el.querySelector('[data-pk-add] [data-l]').textContent = left ? plural(K.more, left, lang) : K.add;
}

// ---------- Changing a pack ----------
/** What may be filled in by the page: never the frames meant for the customer's own photos. */
function setPack(pack, { n = pack.n, mode } = {}) {
  pack.slots = resizePack(pack.slots, n, pack.pool);
  // "Mix" on a pack that is one already leaves the customer's own mix alone.
  if (!mode || (mode === 'mix' && !mixable(n))) pack.sizes = resizeSizes(pack.sizes, n);
  else pack.sizes = packSizes(n, mode);
  pack.n = n;
  render(pack);
}
export const setBuilder = (opts) => builder && setPack(builder, opts);

/** Fill the pack from a theme; photos and designs the customer chose stay. */
export function setTheme(pack, ids) {
  pack.pool = ids;
  pack.slots = fillFrom(pack.slots.map((x) => (x?.auto ? null : x)), ids.filter(findProduct));
  render(pack);
}

/** One more frame, after the others. */
function addFrame(pack, slot, size) {
  pack.slots = [...pack.slots, slot];
  pack.sizes = [...pack.sizes, size];
  pack.n = pack.slots.length;
}

/**
 * Own photos into a pack: at the frame that was tapped, then wherever there is
 * room; the pack grows to hold them all. `more`: frames of their own, in that
 * size, after the ones the pack has.
 */
async function putPhotos(pack, files, at = -1, more = '') {
  const room = maxUploads() - inCart() - ownIn(pack) + (pack.slots[at]?.u ? 1 : 0);
  const take = [...files].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name)).slice(0, Math.max(0, room));
  if (files.length > room) say(fill(UI.pick.limit, { max: maxUploads() }));
  if (!take.length) return;
  if (more) take.forEach(() => addFrame(pack, null, more));
  else if (at < 0 || take.length > 1) {
    const free = photoPlaces(pack.slots, Infinity).filter((i) => i !== at).length + (at >= 0 ? 1 : 0);
    if (take.length > free) setPack(pack, { n: pack.n + take.length - free });
  }
  let places = more ? take.map((_, k) => pack.n - take.length + k) : photoPlaces(pack.slots, take.length);
  if (at >= 0) places = [at, ...photoPlaces(pack.slots, take.length).filter((i) => i !== at)].slice(0, take.length);
  if (places.length < take.length) say(UI.pick.full);
  const before = places.map((i) => pack.slots[i]);
  places.forEach((i) => (pack.slots[i] = { busy: true }));
  render(pack);
  const { prepareImage } = await import('../lib/images.js'); // only when someone uploads
  for (const [k, i] of places.entries()) {
    const mark = pack.slots[i];
    let next = before[k];
    try {
      const out = await prepareImage(take[k], { max: 3500, quality: 0.9 });
      next = { u: { blob: out.blob, thumb: out.thumb, name: take[k].name || 'image', width: out.width, height: out.height, orient: out.width > out.height ? 'landscape' : 'portrait' } };
    } catch {
      say(fill(UI.pick.bad, { name: take[k].name }));
    }
    // The frame may have moved or gone while the photo was being prepared.
    const where = pack.slots.indexOf(mark);
    if (where >= 0) pack.slots[where] = next;
    render(pack);
  }
}

/** Photos sent from anywhere on the page go to the builder, which comes into view. */
export function photosToBuilder(files) {
  if (!builder || !files.length) return;
  builder.el.querySelector('.lpk__stage').scrollIntoView({ block: 'center', behavior: 'smooth' });
  putPhotos(builder, files);
}

function openSlot(pack, i) {
  const cur = pack.slots[i];
  if (cur?.busy) return;
  const wasEmpty = !cur;
  openPicker({
    title: fill(UI.pick.slotTitle, { n: i + 1, total: pack.n }),
    first: pack.pool,
    marked: new Set(pack.slots.map((x) => x?.p).filter(Boolean)),
    orient: cur?.u?.orient,
    onOrient: (o) => { cur.u.orient = o; render(pack); },
    onRemove: cur ? () => { pack.slots[i] = null; render(pack); } : null,
    onFiles: (files) => putPhotos(pack, files, i),
    onPick: (p) => {
      pack.slots[i] = { p: p.id };
      render(pack);
      // Filling an empty pack: straight on to the next empty frame, and once it is
      // full the designs stay, for as many more as they like.
      const next = wasEmpty ? pack.slots.findIndex((x) => !x) : -1;
      if (next >= 0) openSlot(pack, next);
      else if (wasEmpty) openMore(pack);
      else closePicker();
    },
  });
}

/** "Add another poster": every design chosen is one more frame. The pack's price is a price, never a limit. */
function openMore(pack) {
  const empty = pack.slots.findIndex((x) => !x);
  if (empty >= 0) return openSlot(pack, empty);
  openPicker({
    title: K.another,
    first: pack.pool,
    size: packMode(pack.sizes) === 'a3' ? 'a3' : 'a4',
    count: (id) => pack.slots.filter((x) => x?.p === id).length,
    sum: () => {
      const r = packPrice(pack.sizes, state.settings);
      return [plural(K.frames, pack.n, lang), money(r.goods, lang), r.free ? UI.setShipFree : ''].filter(Boolean).join(' · ');
    },
    goLabel: K.see,
    go: () => pack.el.querySelector('[data-pk-add]').scrollIntoView({ block: 'center', behavior: 'smooth' }),
    onFiles: (files, size) => putPhotos(pack, files, -1, size),
    onPick: (p, size) => { addFrame(pack, { p: p.id }, size); render(pack); refreshPicker(); },
  });
}

// ---------- To the cart ----------
async function addPack(pack, btn) {
  if (!storeOpen()) return nudgeClosed();
  if (pack.adding || pack.slots.some((x) => x?.busy)) return;
  const empty = pack.slots.findIndex((x) => !x);
  if (empty >= 0) return openSlot(pack, empty);
  const own = pack.slots.filter((x) => x.u).length;
  if (own && inCart() + own > maxUploads()) return say(fill(UI.pick.limit, { max: maxUploads() }));
  const sizes = [...pack.sizes];
  const mat = pack.mat ? { mat: true } : {};
  const lines = [];
  pack.adding = true;
  btn.disabled = true;
  try {
    for (const [i, x] of pack.slots.entries()) {
      if (x.u) {
        const id = newId();
        await putFile(id, x.u.blob);
        lines.push({ key: `d:${id}`, type: 'design', fileId: id, size: sizes[i], qty: 1, fit: 'cover', orient: x.u.orient, image: x.u.thumb, fileName: x.u.name, width: x.u.width, height: x.u.height, ...mat });
      } else {
        const p = findProduct(x.p);
        if (p) lines.push({ type: 'catalog', id: p.id, size: sizes[i], qty: 1, name: p.name, image: p.image, category: p.category, orient: p.orient, ...mat });
      }
    }
  } catch {
    say(UI.pick.storage);
    lines.length = 0;
  }
  pack.adding = false;
  btn.disabled = false;
  if (!lines.length) return;
  lines.forEach((l) => cart.add(l));
  track('AddToCart', {
    content_ids: lines.filter((l) => l.id).map((l) => l.id), content_type: 'product', num_items: lines.length,
    value: packPrice(sizes, state.settings).goods,
  });
  btn.querySelector('[data-l]').textContent = K.added;
  document.dispatchEvent(new CustomEvent('pack:added'));
  clearTimeout(pack.done);
  pack.done = setTimeout(() => { pack.done = 0; render(pack, { slots: false }); }, 2000);
}

// ---------- Clicks ----------
packs.forEach((pack) => {
  pack.el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-slot-btn')) openSlot(pack, [...b.closest('[data-wall]').children].indexOf(b.closest('[data-slot]')));
    else if (b.hasAttribute('data-pk-more')) openMore(pack);
    else if (b.dataset.pkN) setPack(pack, { n: Number(b.dataset.pkN) });
    else if (b.dataset.pkMode) setPack(pack, { mode: b.dataset.pkMode });
    else if (b.dataset.pkTheme !== undefined) {
      $$('[data-pk-theme]', pack.el).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      setTheme(pack, list(b.dataset.pkTheme));
    } else if (b.hasAttribute('data-pk-add')) addPack(pack, b);
  });
  pack.el.querySelector('[data-pk-mat]').addEventListener('change', (e) => { pack.mat = e.target.checked; render(pack); });
});

/** A design switched off in the sheet leaves the packs; another of the theme takes its place. */
export function checkPacks() {
  packs.forEach((pack) => {
    pack.pool = pack.pool.filter(findProduct);
    const gone = pack.slots.map((x) => Boolean(x?.p && !findProduct(x.p)));
    const any = gone.some(Boolean);
    if (any) {
      const used = fillFrom(pack.slots.map((x, i) => (gone[i] ? null : x ?? { hold: true })), pack.pool);
      pack.slots = used.map((x) => (x?.hold ? null : x));
    }
    render(pack, { slots: any });
  });
}
