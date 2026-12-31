// The photo gift editor: the shop's page and the admin's "Open in editor" mount
// the same one. Three steps (Photos, Message, Review), the poster in the middle
// and a sheet of controls under the thumb. It knows the design, the photos and
// the texts; where photos are kept (files), what is saved (onChange) and what
// the last button does (onAdd) belong to the page.
import '../styles/gift-editor.css';
import { autoFill, cleanMessage, cleanYear, emptySlots, fresh, isBlurry, moved, writtenText, putPhoto, tooSmall, trayOf, zoomed, EDIT_ZOOM, MAX_TRAY } from '../lib/gift.js';
import { FAMILY, FreeStage, Stage, canvasOf, freeView, loadFonts, loadMessageFont, messageLayout, snapshot, toGrey, workingCopy } from '../lib/gift-draw.js';
import { BEHIND, MAX_PHOTOS, SHOW, examplesLeft, isStrong, layoutsFor } from '../lib/gift-free.js';
import { freeViews, mountFree } from './gift-free-ui.js';
import { fill, plural } from '../lib/format.js';

const IDEAS = ['Joyeux anniversaire !', 'Happy birthday', 'عيد ميلاد سعيد'];
const ACCEPT = 'image/jpeg,image/png,image/webp'; // iPhones turn HEIC photos into JPEG for this list
const HINT_KEY = 'postry-gift-hint'; // "Drag to move" was understood
const I = {
  back: ['<path d="M15 5l-7 7 7 7"/>', 2],
  next: ['<path d="M9 5l7 7-7 7"/>', 2.2],
  undo: ['<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>', 2],
  check: ['<path d="M4 12l5 5L20 6"/>', 3],
  plus: ['<path d="M12 5v14M5 12h14"/>', 2.4],
  minus: ['<path d="M5 12h14"/>', 2.4],
  photo: ['<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/>', 1.8],
  change: ['<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M21 15l-5-5-8 8"/>', 2],
  rotate: ['<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>', 2],
  bw: ['<circle cx="12" cy="12" r="8"/><path d="M12 4v16"/><path d="M12 4a8 8 0 010 16z" fill="currentColor"/>', 2],
  reset: ['<path d="M4 4v6h6"/><path d="M4.5 15a8 8 0 101.8-8.3L4 10"/>', 2],
  alert: ['<path d="M12 3l10 18H2L12 3zM12 10v5M12 18v.5"/>', 2.2],
  hand: ['<path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11.5V4a1.5 1.5 0 013 0v7.5M14 11.5V6a1.5 1.5 0 013 0v7c0 4-2.5 7-6 7s-5-2-6.5-4.5L3 12.5a1.5 1.5 0 012.5-1.5L8 13.5"/>', 2],
};
const icon = (n, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${I[n][1]}" aria-hidden="true">${I[n][0]}</svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const copy = (o) => JSON.parse(JSON.stringify(o));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * mountEditor(root, options) -> { project, missing, focusMissing, snapshot, setProject, note, setSaved, refresh, destroy }
 *   view      loadView()'s answer        project   the project to open
 *   files     { get(id) -> Blob, put(file, { w, h }) -> { id, name } }
 *   t, lang   the strings (gift.ed)      title, back   the design's name and the way out (the shop)
 *   sizeText  (size) -> "149 MAD"        frameText (size) -> "23 × 30"
 *   cta       () -> { text, disabled }   the last button (none in the admin), onAdd() when tapped
 *   extras    () -> ["Free delivery"]    more lines in the last step's list
 *   onChange  (project) after every change          onReset  "Start again"
 *   onLost    a saved photo is gone      keepLost  leave it in the project (the admin)
 */
export async function mountEditor(root, {
  view: given, project, files, t, lang, title = '', back = '', sizeText = () => '', frameText = () => '', sizes = true,
  cta = null, extras = () => [], onAdd = () => {}, onReset = () => {}, onChange = () => {}, onLost = () => {}, keepLost = false,
}) {
  // The fully editable gift: its places follow what the customer chooses (reshape).
  const free = given.free === true;
  let view, slotOf, order, total;
  const read = () => {
    view = free ? freeView(given, project.free) : given;
    slotOf = new Map(view.slots.map((s) => [s.n, s]));
    order = [...slotOf.keys()].sort((a, b) => a - b);
    total = order.length;
  };
  read();
  const msg = view.texts.message;
  const year = view.texts.year;
  const [vx, vy, vw, vh] = view.vb;
  const unitsPerPx = vw / view.w; // the masks' pixels -> page units
  const steps = ['photos', ...(free ? ['look'] : []), ...(msg || year || free ? ['text'] : []), 'review'];
  const stepName = { photos: t.steps.photos, look: t.own.look, text: free ? t.own.step : msg ? t.steps.message : t.steps.year, review: t.steps.review };

  project.tray = trayOf(project);
  let step = 'photos';
  let selected = null;  // the spot being worked on
  let picking = false;  // choosing another photo for it
  let adding = null;    // { done, count, first } while photos come in
  let pending = 0;      // pictures being opened
  let dead = false;

  const spots = () => order.map((n) => {
    const [x, y, w, h] = slotOf.get(n).mask.at;
    return `<button type="button" class="ge__spot" data-spot="${n}" style="left:${(x / view.w) * 100}%;top:${(y / view.h) * 100}%;width:${(w / view.w) * 100}%;height:${(h / view.h) * 100}%">
      <span class="ge__badge" aria-hidden="true"><i>${icon('plus', 14)}</i><b dir="auto">${esc(fill(t.slot, { n }))}</b></span><span class="ge__bang" aria-hidden="true">!</span></button>`;
  }).join('');

  root.classList.add('ge');
  root.classList.toggle('ge--bare', !back);
  root.innerHTML = `
    <header class="ge__top">
      ${back ? `<a class="ge__round" href="${esc(back)}" aria-label="${esc(t.back)}"><span class="ge__flip">${icon('back')}</span></a>` : ''}
      <div class="ge__name">${title ? `<h1 lang="en">${esc(title)}</h1>` : ''}<p>${icon('check', 12)}<span data-saved></span></p></div>
      <button type="button" class="ge__round" data-undo aria-label="${esc(t.undo)}">${icon('undo')}</button>
    </header>
    <nav class="ge__steps" aria-label="${esc(t.stepsA)}">${steps.map((s) => `<button type="button" data-step="${s}"><i></i><span>${esc(stepName[s])}</span></button>`).join('')}</nav>
    <div class="ge__stage" data-stage dir="ltr">
      <div class="ge__poster" data-poster>
        <canvas class="ge__page" data-canvas></canvas>
        <canvas class="ge__ring" data-ring hidden></canvas>
        ${spots()}
      </div>
      <p class="ge__hint" data-hint dir="auto" hidden>${icon('hand', 16)}<span></span></p>
      <p class="ge__toast" data-toast role="status" dir="auto"></p>
    </div>
    <section class="ge__sheet" data-sheet>
      <div class="ge__view ge__empty" data-view="empty">
        <div class="ge__hello"><span class="ge__medal">${icon('photo', 26)}</span>
          <h2 data-title tabindex="-1">${esc(t.emptyT)}</h2><p>${esc(free ? fill(t.own.empty, { n: MAX_PHOTOS }) : plural(t.emptyD, total, lang))}</p><small>${esc(t.privacy)}</small></div>
        <div class="ge__skels" data-skels hidden><i></i><i></i><i></i><i></i></div>
        <button type="button" class="ge__main" data-add>${icon('plus', 18)}<span></span></button>
      </div>
      <div class="ge__view" data-view="tray">
        <div class="ge__row"><h2 data-title tabindex="-1" data-tray-t></h2>
          <button type="button" class="ge__link ge__link--dim" data-reset>${esc(t.reset)}</button>
          <button type="button" class="ge__link" data-add>${icon('plus', 14)}<span>${esc(t.addMore)}</span></button></div>
        <p class="ge__sub" data-tray-h></p>
        <div class="ge__tray" data-tray></div>
        ${free ? `<div class="ge__count2" role="group" aria-label="${esc(t.own.count)}"><span>${esc(t.own.count)}</span><button type="button" class="ge__round" data-n="-1" aria-label="${esc(t.own.fewer)}">${icon('minus', 16)}</button><b class="num" data-count-n aria-live="polite"></b><button type="button" class="ge__round" data-n="1" aria-label="${esc(t.own.more)}">${icon('plus', 16)}</button></div>` : ''}
        <button type="button" class="ge__alt" data-cancel>${esc(t.cancel)}</button>
        <button type="button" class="ge__main" data-next></button>
      </div>
      <div class="ge__view" data-view="adjust">
        <div class="ge__row ge__row--mid"><button type="button" class="ge__round" data-go="-1" aria-label="${esc(t.prevA)}"><span class="ge__flip">${icon('back', 18)}</span></button>
          <h2 data-title tabindex="-1" data-adjust-t></h2>
          <button type="button" class="ge__round" data-go="1" aria-label="${esc(t.nextA)}"><span class="ge__flip">${icon('next', 18)}</span></button></div>
        <p class="ge__warn" data-warn hidden>${icon('alert', 16)}<span></span></p>
        <div class="ge__zoom"><button type="button" class="ge__round" data-z="-1" aria-label="${esc(t.zoomOutA)}">${icon('minus', 18)}</button>
          <label><span><span>${esc(t.zoom)}</span><span class="num" data-pct></span></span><input type="range" min="100" max="${EDIT_ZOOM * 100}" step="1" data-slider aria-label="${esc(t.zoom)}" /></label>
          <button type="button" class="ge__round" data-z="1" aria-label="${esc(t.zoomInA)}">${icon('plus', 18)}</button></div>
        <div class="ge__acts"><button type="button" data-change>${icon('change')}${esc(t.change)}</button><button type="button" data-rotate>${icon('rotate')}${esc(t.rotate)}</button>
          <button type="button" data-bw>${icon('bw')}${esc(t.bw)}</button><button type="button" data-clear>${icon('reset')}${esc(t.resetPhoto)}</button>${free ? `<button type="button" data-off>${icon('minus')}${esc(t.own.remove)}</button>` : ''}</div>
        <button type="button" class="ge__main" data-done>${esc(t.done)}</button>
      </div>
      ${free ? freeViews(t) : ''}
      ${msg || year ? `<div class="ge__view" data-view="text">
        ${msg ? `<label class="ge__msg"><span class="ge__row"><span>${esc(t.msg)} <small>${esc(t.optional)}</small></span><span class="ge__count num" data-count dir="ltr"></span></span>
          <textarea data-msg dir="auto" rows="2" maxlength="${msg.maxChars}" placeholder="${esc(t.msgPh)}" autocomplete="off" aria-describedby="ge-spell"></textarea></label>
        <div class="ge__ideas">${IDEAS.map((x) => `<button type="button" data-idea="${esc(x)}" dir="auto"><span>${esc(x)}</span></button>`).join('')}</div>
        <div class="ge__fonts" role="group" aria-label="${esc(t.font)}">${msg.fonts.map((f) => `<button type="button" data-font="${f}">${esc(t.fonts[f])}</button>`).join('')}</div>
        <div class="ge__inks" role="group" aria-label="${esc(t.ink)}"><span>${esc(t.ink)}</span>${msg.inks.map((c, i) => `<button type="button" data-ink="${esc(c)}" aria-label="${esc(fill(t.inkN, { n: i + 1 }))}"><i style="background:${esc(c)}"></i></button>`).join('')}<small id="ge-spell">${esc(t.spell)}</small></div>` : ''}
        ${year ? `<label class="ge__year"><span>${esc(t.year)}</span><input data-year inputmode="numeric" autocomplete="off" dir="ltr" maxlength="${year.maxChars}" placeholder="${esc(year.default)}" /></label>` : ''}
        <button type="button" class="ge__main" data-next></button>
      </div>` : ''}
      <div class="ge__view" data-view="review">
        ${sizes ? `<div class="ge__sizes" role="group" aria-label="${esc(t.size)}">${['a4', 'a3'].map((s) => `<button type="button" data-size="${s}"><b></b><span></span></button>`).join('')}</div>` : `<h2 data-title tabindex="-1">${esc(t.steps.review)}</h2>`}
        <ul class="ge__checks" data-checks role="list"></ul>
        ${cta ? '<button type="button" class="ge__main" data-buy></button>' : ''}
      </div>
    </section>
    <input type="file" accept="${ACCEPT}" multiple data-file hidden />`;

  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const stageBox = $('[data-stage]');
  const poster = $('[data-poster]');
  const ring = $('[data-ring]');
  const sheet = $('[data-sheet]');
  const input = $('[data-file]');
  const slider = $('[data-slider]');
  const area = $('[data-msg]');
  const yearIn = $('[data-year]');
  const stage = free ? new FreeStage($('[data-canvas]'), view) : new Stage($('[data-canvas]'), view);
  const photoOf = (n) => project.photos[n] ?? null;
  const inTray = (id) => project.tray.find((p) => p.id === id);
  const filled = () => total - emptySlots(project, view).length;
  // The places, and the photo behind everything (0) of the fully editable gift.
  const every = () => (free ? [0, ...order] : order);
  const behind = { ...BEHIND, mask: { at: [0, 0, view.w, view.h] } };
  const placeOf = (n) => (n === 0 ? behind : slotOf.get(n));
  const soft = (n) => !!photoOf(n) && isBlurry(photoOf(n), placeOf(n), view, project.size);
  const softBehind = () => free && isStrong(photoOf(0)) && soft(0);

  // ---------------------------------------------------------------- drawing
  const copies = new Map(); // photo id -> { img, grey, max, full }: what the preview draws, and its black and white
  const thumbs = new Map(); // photo id -> small canvas for the tray
  const images = new Map(); // slot -> the picture to draw
  const gone = new Set();   // photos that could not be opened (keepLost)
  const opening = new Set();
  let frame = 0;
  const draw = () => {
    if (frame || dead) return;
    frame = requestAnimationFrame(() => { frame = 0; if (!dead) stage.draw(project, images, { ghost: step === 'text' && msg ? t.ghost : '' }); });
  };

  /** The preview's copy only needs what the screen shows, zoom included: phones have little canvas memory. */
  const need = (s) => Math.round(Math.min(1500, Math.max(640, 2.2 * Math.max(s.mask.at[2], s.mask.at[3]))));
  const isGrey = (n) => placeOf(n).bw || photoOf(n)?.bw === true;
  /** Is this copy good enough for that slot? */
  const serves = (c, n) => !!c && (c.full || c.max >= need(placeOf(n)) * 0.7) && !!(isGrey(n) ? c.grey ?? c.img : c.img);
  function picture(n) {
    const c = copies.get(photoOf(n)?.id);
    if (!c) return null;
    if (!isGrey(n)) return c.img;
    if (!c.grey && c.img) {
      const g = canvasOf(c.img.width, c.img.height);
      g.getContext('2d', { willReadFrequently: true }).drawImage(c.img, 0, 0);
      c.grey = toGrey(g);
      if (placeOf(n).bw) c.img = null; // this design never shows its colours
    }
    return c.grey ?? c.img;
  }
  function thumb(id, img) {
    const c = canvasOf(144, 176);
    const k = Math.max(c.width / img.width, c.height / img.height);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
    thumbs.set(id, c);
  }
  function show() {
    images.clear();
    for (const n of every()) { const c = picture(n); if (c) images.set(n, c); }
    draw();
  }

  /** Opens the pictures the project needs and lets go of the others. */
  async function sync() {
    const used = new Set(Object.values(project.photos).map((p) => p.id));
    for (const id of [...copies.keys()]) if (!used.has(id)) copies.delete(id);
    show();
    for (const n of every()) {
      const p = photoOf(n);
      if (!p || serves(copies.get(p.id), n) || opening.has(p.id) || gone.has(p.id)) continue;
      opening.add(p.id); pending++; refresh();
      try {
        const blob = await files.get(p.id);
        if (!blob) throw new Error('missing');
        const max = need(placeOf(n));
        const w = await workingCopy(blob, { max });
        if (dead) return;
        if (!thumbs.has(p.id)) thumb(p.id, w.img);
        copies.set(p.id, { img: w.img, grey: null, max, full: Math.max(w.w, w.h) <= max });
      } catch {
        if (dead) return;
        if (keepLost) gone.add(p.id); else drop(p.id);
        onLost(n);
      }
      opening.delete(p.id); pending--;
      show();
      refresh();
    }
    onReady();
  }
  function drop(id) {
    for (const n of every()) if (photoOf(n)?.id === id) delete project.photos[n];
    project.tray = project.tray.filter((p) => p.id !== id);
    onChange(project);
  }
  let told = null;
  const onReady = () => { if (told !== api?.ready) { told = api?.ready; refresh(); } };
  /** Small pictures of the photos that wait in the tray (a draft opened again). */
  async function openTray() {
    for (const { id } of [...project.tray]) {
      if (dead) return;
      if (thumbs.has(id) || Object.values(project.photos).some((p) => p.id === id)) continue;
      try {
        const blob = await files.get(id);
        if (!blob) throw new Error('missing');
        thumb(id, (await workingCopy(blob, { max: 240 })).img);
      } catch { if (!keepLost) drop(id); }
      refresh();
    }
  }

  // ---------------------------------------------------------------- changes and undo
  const past = [];
  let lastKey = '';
  let lastAt = 0;
  /** Call before a change. The same `key` again within a second is the same step (a slider, typing). */
  function keep(key = '') {
    const now = Date.now();
    if (!key || key !== lastKey || now - lastAt > 1200) { past.push(JSON.stringify(project)); if (past.length > 60) past.shift(); }
    lastKey = key;
    lastAt = now;
  }
  function changed() { draw(); refresh(); onChange(project); }
  function edit(key, fn) {
    const p = photoOf(selected);
    if (!p) return;
    keep(key && `${key}${selected}`);
    project.photos[selected] = fn(p, slotOf.get(selected));
    changed();
  }
  const zoomTo = (p, s, z) => zoomed(p, s, Math.min(EDIT_ZOOM, z));
  function undo() {
    if (!past.length) return;
    const was = JSON.parse(past.pop());
    const now = new Set(project.tray.map((p) => p.id));
    // Photos added since stay in the tray; ones cleared by "Start again" come back.
    project = { ...was, tray: [...project.tray, ...(was.tray ?? []).filter((p) => !now.has(p.id))] };
    lastKey = '';
    if (msg || free) loadFonts(view, project).then(draw, () => {});
    if (free) rebuild();
    picking = false;
    if (selected && !photoOf(selected)) selected = null;
    if (step !== 'photos' && filled() < total) step = 'photos';
    changed();
    sync().then(openTray);
    say(t.undone);
  }

  /** The places follow n, layout and shape: spots, masks and outlines are made again. */
  function rebuild() {
    read();
    stage.view = view;
    outlines.clear();
    alphas.clear();
    ringOf = '';
    for (const n of Object.keys(project.photos).map(Number)) if (n && !slotOf.has(n)) delete project.photos[n]; // it stays in the tray
    if (selected && !slotOf.has(selected)) { selected = null; picking = false; }
    $$('[data-spot]').forEach((b) => b.remove());
    ring.insertAdjacentHTML('afterend', spots());
    images.clear();
    for (const n of every()) { const c = picture(n); if (c) images.set(n, c); }
  }
  function reshape() { rebuild(); changed(); sync(); }
  /** How many photos on the poster. The layout stays unless that number does not have it. */
  function setCount(n) {
    const { layout } = project.free;
    project.free = { ...project.free, n, layout: layoutsFor(n).includes(layout) ? layout : 'grid' };
    rebuild();
  }
  /** Takes one photo off the poster: the ones after it move up. */
  function takeOff(k) {
    if (total < 2) return;
    keep();
    const rest = order.filter((n) => n !== k).map((n) => project.photos[n]);
    project.photos = Object.fromEntries([photoOf(0), ...rest].map((p, i) => [i, p]).filter(([, p]) => p));
    selected = null;
    picking = false;
    setCount(total - 1);
    changed();
    sync();
  }

  let sayTimer = 0;
  /** A short word at the top of the poster. */
  function say(text, ms = 2400) {
    const el = $('[data-toast]');
    clearTimeout(sayTimer);
    el.textContent = text || '';
    el.classList.toggle('is-on', !!text);
    if (text) sayTimer = setTimeout(() => el.classList.remove('is-on'), ms);
  }

  // ---------------------------------------------------------------- the poster: size, zoom, ring
  let w0 = 0; // the poster's width on the screen, not zoomed
  let shrink = 0;
  let sized = false;
  function target() {
    const px = w0 / view.w;
    if (step === 'photos' && selected) {
      const [x, y, w, h] = slotOf.get(selected).mask.at;
      return { x: (x + w / 2) * px, y: (y + h / 2) * px, w: w * px * 1.12, h: h * px * 1.12 };
    }
    if (step === 'text' && free) return ui.target(w0 / vw);
    if (step === 'text' && msg) {
      const u = w0 / vw;
      return { x: (msg.center[0] - vx) * u, y: (msg.center[1] - vy) * u, w: msg.box[2] * u * 1.25, h: msg.box[3] * u * 1.25 };
    }
    if (step === 'text') {
      const [x, y, w, h] = year.mask.at;
      return { x: (x + w / 2) * px, y: (y + h / 2) * px, w: w * px * 1.6, h: h * px * 1.6 };
    }
    return null;
  }
  function layout() {
    const W = stageBox.clientWidth;
    const H = stageBox.clientHeight;
    if (!W || !H) return;
    w0 = Math.max(80, Math.min(W * (290 / 390), ((H - 38) * vw) / vh));
    const h0 = (w0 * vh) / vw;
    const left = (W - w0) / 2;
    const top = (H - h0) / 2;
    const to = target();
    let k = step === 'review' ? 0.86 : 1;
    let dx = (w0 - k * w0) / 2;
    let dy = step === 'review' ? (h0 - k * h0) / 2 - 8 : 0;
    if (to) {
      k = Math.max(1, Math.min((W * 0.82) / to.w, (H * 0.8) / to.h, 4)); // a photo as big as the page stays as it is
      dx = W / 2 - left - k * to.x;
      dy = H / 2 - top - k * to.y;
    }
    Object.assign(poster.style, { left: `${left}px`, top: `${top}px`, width: `${w0}px`, height: `${h0}px`, transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${k.toFixed(4)})` });
    poster.style.setProperty('--inv', (1 / k).toFixed(4));
    poster.style.setProperty('--edge', `${(w0 * 8) / 290}px`);
    $$('[data-spot]').forEach((b) => { const { at } = slotOf.get(Number(b.dataset.spot)).mask; b.classList.toggle('is-tiny', (Math.min(at[2], at[3]) * w0) / view.w < 62); });
    // Sharper at once when it comes closer; lighter again once it has gone back.
    const dots = w0 * k * Math.min(3, devicePixelRatio || 1);
    clearTimeout(shrink);
    if (!sized || dots >= stage.canvas.width || calm()) { sized = true; if (stage.resize(dots)) draw(); } else shrink = setTimeout(() => { if (!dead && stage.resize(dots)) draw(); }, 480);
    paintRing(k);
  }
  let ringOf = '';
  const outlines = new Map();
  /**
   * The shape to draw the line around: the mask without its soft edges, and
   * with what crosses the photo (a flower, a tape) closed: grown, then shrunk back.
   */
  function outline(n) {
    if (outlines.has(n)) return outlines.get(n);
    const img = view.masks.get(n);
    const [iw, ih] = [img.naturalWidth || img.width, img.naturalHeight || img.height];
    const k = Math.min(1, 420 / Math.max(iw, ih));
    const [w, h] = [iw * k, ih * k];
    const r = Math.min(w, h) * 0.12;
    const m = Math.ceil(r) + 2;
    const make = (draw) => { const c = canvasOf(w + 2 * m, h + 2 * m); const x = c.getContext('2d', { willReadFrequently: true }); draw(x, c); return c; };
    // Wider in steps of 1, 2, 4… pixels: each step fills the gaps of the next, so the edge is smooth.
    const grow = (src) => {
      let out = src;
      for (let d = 1, left = r; left > 0; left -= d, d *= 2) {
        const [from, by] = [out, Math.min(d, left)];
        out = make((x) => { x.drawImage(from, 0, 0); for (let a = 0; a < 16; a++) x.drawImage(from, Math.cos((a * Math.PI) / 8) * by, Math.sin((a * Math.PI) / 8) * by); });
      }
      return out;
    };
    const not = (src) => make((x, c) => { x.fillRect(0, 0, c.width, c.height); x.globalCompositeOperation = 'destination-out'; x.drawImage(src, 0, 0); });
    const mask = make((x, c) => {
      x.drawImage(img, m, m, w, h);
      const px = x.getImageData(0, 0, c.width, c.height);
      for (let i = 3; i < px.data.length; i += 4) px.data[i] = px.data[i] > 127 ? 255 : 0;
      x.putImageData(px, 0, 0);
    });
    const made = { img: not(grow(not(grow(mask)))), m, w, h };
    outlines.set(n, made);
    return made;
  }
  /** The line around the photo being adjusted: it follows the shape one sees, not a box. */
  function paintRing(k) {
    const on = step === 'photos' && selected;
    ring.hidden = !on;
    if (!on) { ringOf = ''; return; }
    const key = `${selected}|${k}|${w0}`;
    if (key === ringOf) return;
    ringOf = key;
    const { at } = slotOf.get(selected).mask;
    const shape = outline(selected);
    const s = (w0 / view.w) * k;  // screen pixels per mask pixel
    const d = Math.min(2, devicePixelRatio || 1);
    const pad = 6;
    const [w, h] = [at[2] * s, at[3] * s];
    const put = (x, dx, dy) => x.drawImage(shape.img, shape.m, shape.m, shape.w, shape.h, (pad + dx) * d, (pad + dy) * d, w * d, h * d);
    const layer = (r, colour) => {
      const c = canvasOf((w + 2 * pad) * d, (h + 2 * pad) * d);
      const x = c.getContext('2d');
      for (let a = 0; a < 24; a++) put(x, Math.cos((a * Math.PI) / 12) * r, Math.sin((a * Math.PI) / 12) * r);
      x.globalCompositeOperation = 'source-in';
      x.fillStyle = colour;
      x.fillRect(0, 0, c.width, c.height);
      return c;
    };
    ring.width = Math.round((w + 2 * pad) * d);
    ring.height = Math.round((h + 2 * pad) * d);
    const ctx = ring.getContext('2d');
    ctx.drawImage(layer(3.5, getComputedStyle(root).getPropertyValue('--e-seal').trim() || '#17392F'), 0, 0);
    ctx.drawImage(layer(1.5, '#FBF8F3'), 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    put(ctx, 0, 0);
    Object.assign(ring.style, { left: `${(at[0] * s - pad) / k}px`, top: `${(at[1] * s - pad) / k}px`, width: `${(w + 2 * pad) / k}px`, height: `${(h + 2 * pad) / k}px` });
  }
  const resize = new ResizeObserver(layout);

  // What is under the finger: the photo that shows there (its mask), the top one first.
  const alphas = new Map();
  function alpha(s) {
    if (!alphas.has(s.n)) {
      const c = canvasOf(s.mask.at[2] / 4, s.mask.at[3] / 4);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(view.masks.get(s.n), 0, 0, c.width, c.height);
      alphas.set(s.n, { w: c.width, h: c.height, d: ctx.getImageData(0, 0, c.width, c.height).data });
    }
    return alphas.get(s.n);
  }
  /** A slot number, 'text' (the note), or null. */
  function hit(e) {
    const r = stage.canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * view.w;
    const y = ((e.clientY - r.top) / r.height) * view.h;
    if (x < 0 || y < 0 || x >= view.w || y >= view.h) return null;
    if (msg && !selected) {
      const a = (-msg.rotation * Math.PI) / 180;
      const dx = vx + x * unitsPerPx - msg.center[0];
      const dy = vy + y * unitsPerPx - msg.center[1];
      if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < msg.box[2] / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < msg.box[3] / 2) return 'text';
    }
    const inside = [...view.slots].reverse().filter(({ mask: { at } }) => x >= at[0] && y >= at[1] && x < at[0] + at[2] && y < at[1] + at[3]);
    const seen = inside.find((s) => {
      const m = alpha(s);
      const i = (Math.min(m.h - 1, Math.floor(((y - s.mask.at[1]) / s.mask.at[3]) * m.h)) * m.w + Math.min(m.w - 1, Math.floor(((x - s.mask.at[0]) / s.mask.at[2]) * m.w))) * 4 + 3;
      return m.d[i] > 100;
    });
    return (seen ?? inside.at(-1))?.n ?? null;
  }

  // ---------------------------------------------------------------- where one is
  function go(next) {
    if (next !== 'photos' && filled() < total) return say(fill(t.fillFirst, { n: filled(), total }));
    say('');
    if (free && step === 'text' && next !== 'text') ui.leave();
    step = next;
    selected = null;
    picking = false;
    if (free && step === 'text') ui.enter();
    if (step === 'text' && msg) Promise.all(msg.fonts.map(loadMessageFont)).catch(() => {}); // the names of the styles are written in them
    draw();
    refresh();
  }
  const after = () => steps[steps.indexOf(step) + 1];
  function select(n) {
    if (n && step !== 'photos') { if (free && step === 'text') ui.leave(); step = 'photos'; }
    selected = n;
    picking = false;
    refresh();
  }
  const screen = () => {
    if (step !== 'photos') return step;
    if (!project.tray.length || adding?.first) return 'empty';
    return selected && photoOf(selected) && !picking ? 'adjust' : 'tray';
  };

  let screenWas = '';
  function refresh() {
    if (dead) return;
    const now = screen();
    const count = filled();
    const all = count === total;
    const inside = sheet.contains(document.activeElement);
    $$('[data-view]').forEach((v) => { v.hidden = v.dataset.view !== now; });
    root.dataset.step = step;
    $('[data-undo]').setAttribute('aria-disabled', String(!past.length));
    $$('[data-step]').forEach((b) => {
      const at = steps.indexOf(b.dataset.step);
      b.classList.toggle('is-done', at <= steps.indexOf(step));
      if (b.dataset.step === step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    order.forEach((n) => {
      const b = $(`[data-spot="${n}"]`);
      const blurry = soft(n);
      b.classList.toggle('is-empty', !photoOf(n));
      b.classList.toggle('is-soft', blurry);
      b.classList.toggle('is-sel', n === selected);
      b.setAttribute('aria-pressed', String(n === selected));
      b.setAttribute('aria-label', [fill(t.slot, { n }), photoOf(n) ? '' : t.empty, blurry ? t.small : '', n === selected && photoOf(n) ? t.keys : ''].filter(Boolean).join(', '));
    });

    if (now === 'empty') {
      const b = $('[data-view="empty"] [data-add]');
      $('[data-skels]').hidden = !adding;
      b.querySelector('span').textContent = adding ? `${t.adding}${adding.count > 1 ? ` ${adding.done}/${adding.count}` : ''}` : t.add;
      b.setAttribute('aria-disabled', String(!!adding));
    } else if (now === 'tray') paintTray(all, count);
    else if (now === 'adjust') paintAdjust();
    else if (now === 'look') ui.paintLook();
    else if (now === 'text') { if (free) ui.paintItems(); else paintText(); }
    else if (now === 'review') paintReview();
    $$('[data-next]').forEach((b) => {
      const text = step === 'text' && msg && !project.message.text.trim() ? t.skip : after() === 'review' ? t.nextReview : free ? (after() === 'look' ? t.own.nextLook : t.own.nextText) : msg ? t.nextMsg : t.nextYear;
      b.textContent = all ? text : fill(t.fillAll, { n: count, total });
      b.classList.toggle('is-waiting', !all);
    });
    $('[data-hint]').hidden = now !== 'adjust' || understood;
    if (free) ui.paintFrame();
    layout();
    // The button that was pressed is gone with its panel: the keyboard goes on from the new one.
    if (screenWas && screenWas !== now && inside && !document.activeElement?.offsetParent) $(`[data-view="${now}"] [data-title]`)?.focus({ preventScroll: true });
    if (screenWas !== now) sheet.scrollTop = 0;
    screenWas = now;
  }

  function paintTray(all, count) {
    const { tray } = project;
    const forOne = picking || (selected && !photoOf(selected));
    $('[data-tray-t]').textContent = forOne ? fill(t.trayFor, { n: selected }) : fill(t.tray, { n: tray.length });
    $('[data-tray-h]').textContent = forOne ? t.trayPick : all ? t.trayAdjust : t.trayNext;
    $('[data-reset]').hidden = !!forOne;
    $('[data-cancel]').hidden = !forOne || !photoOf(selected);
    $('[data-view="tray"] [data-next]').hidden = !!picking;
    if (free) {
      $('.ge__count2').hidden = !!forOne;
      $('[data-count-n]').textContent = total;
      $('[data-n="-1"]').setAttribute('aria-disabled', String(total < 2));
      $('[data-n="1"]').setAttribute('aria-disabled', String(total >= MAX_PHOTOS));
    }
    const box = $('[data-tray]');
    const ids = [...tray.map((p) => p.id), ...Array.from({ length: adding ? adding.count - adding.done : 0 }, (_, i) => `+${i}`)].join();
    if (box.dataset.ids !== ids) {
      box.dataset.ids = ids;
      box.replaceChildren(...tray.map((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.pick = p.id;
        b.innerHTML = `<b class="num"></b><span>${esc(t.small)}</span>`;
        return b;
      }), ...Array.from({ length: adding ? adding.count - adding.done : 0 }, () => Object.assign(document.createElement('i'), { className: 'ge__skel' })));
      if (adding) box.scrollTo({ left: box.scrollWidth * (getComputedStyle(root).direction === 'rtl' ? -1 : 1) });
    }
    const where = new Map(order.filter(photoOf).map((n) => [photoOf(n).id, n]));
    const mine = selected ? photoOf(selected)?.id : null;
    tray.forEach((p) => {
      const b = box.querySelector(`[data-pick="${CSS.escape(p.id)}"]`);
      const pic = thumbs.get(p.id);
      if (pic && b.firstChild !== pic) { if (b.firstChild.nodeName === 'CANVAS') b.firstChild.remove(); b.prepend(pic); }
      const n = where.get(p.id);
      const low = n && !forOne ? soft(n) : tooSmall(p, view, project.size, forOne ? selected : null);
      b.querySelector('b').textContent = n ?? '';
      b.classList.toggle('is-used', !!n);
      b.classList.toggle('is-low', low);
      b.classList.toggle('is-mine', !!forOne && p.id === mine);
      b.setAttribute('aria-label', [n ? fill(t.inSpot, { n }) : '', low ? t.smallA : '', t.use].filter(Boolean).join('. '));
    });
  }

  function paintAdjust() {
    const p = photoOf(selected);
    const always = slotOf.get(selected).bw;
    if (free) $('[data-off]').setAttribute('aria-disabled', String(total < 2));
    $('[data-adjust-t]').textContent = fill(t.of, { n: selected, total });
    const warn = $('[data-warn]');
    warn.hidden = !soft(selected);
    warn.querySelector('span').textContent = fill(t.quality, { size: project.size.toUpperCase() });
    const pct = Math.round(p.zoom * 100);
    $('[data-pct]').textContent = `${pct}%`;
    if (Number(slider.value) !== pct) slider.value = String(pct);
    const bw = $('[data-bw]');
    bw.setAttribute('aria-pressed', String(always || p.bw === true));
    bw.setAttribute('aria-disabled', String(always));
  }

  function paintText() {
    if (msg) {
      const { text, font, ink } = project.message;
      if (area.value !== text) area.value = text;
      const n = [...text].length;
      const c = $('[data-count]');
      c.textContent = `${n} / ${msg.maxChars}`;
      c.classList.toggle('is-near', n > msg.maxChars - 15);
      $$('[data-font]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.font === font)));
      $$('[data-ink]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ink === ink)));
    }
    if (year && yearIn.value !== project.texts.year) yearIn.value = project.texts.year;
  }

  function paintReview() {
    const size = project.size.toUpperCase();
    $$('[data-size]').forEach((b) => {
      const s = b.dataset.size;
      b.setAttribute('aria-pressed', String(s === project.size));
      b.querySelector('b').textContent = [`\u2066${s.toUpperCase()}\u2069`, sizeText(s)].filter(Boolean).join(' · ');
      b.querySelector('span').textContent = fill(t.framed, { cm: `\u2066${frameText(s)}\u2069` });
    });
    const low = order.filter(soft);
    const rows = [
      { ok: 1, text: fill(t.cPhotos, { n: filled(), total }), fix: 'photos', label: t.edit },
      ...(msg ? [project.message.text.trim() ? { ok: 1, text: t.cMsg, fix: 'text', label: t.edit } : { ok: 0, text: t.cNoMsg, fix: 'text', label: t.addOne }] : []),
      ...(free ? [!writtenText(project) ? { ok: 0, text: t.own.cNone, fix: 'text', label: t.addOne }
        : examplesLeft(project.free) ? { ok: 0, text: t.own.cExamples, fix: 'text', label: t.edit }
          : { ok: 1, text: t.own.cTexts, fix: 'text', label: t.edit }] : []),
      ...(year ? [{ ok: 1, text: fill(t.cYear, { year: `\u2066${project.texts.year || year.default}\u2069` }), fix: 'text', label: t.edit }] : []),
      low.length ? { ok: -1, text: low.length === 1 ? fill(t.cSoft, { n: low[0], size }) : plural(t.cSoftN, low.length, lang, { size }), fix: `spot:${low[0]}`, label: t.fix } : { ok: 1, text: fill(t.cGood, { size }) },
      ...(softBehind() ? [{ ok: -1, text: t.own.bgSoft, fix: 'look', label: t.fix }] : []),
      ...extras().map((text) => ({ ok: 1, text })),
    ];
    $('[data-checks]').innerHTML = rows.map((r) => `<li><i class="${r.ok > 0 ? 'is-ok' : r.ok < 0 ? 'is-bad' : ''}" aria-hidden="true">${r.ok > 0 ? '✓' : r.ok < 0 ? '!' : '–'}</i><span>${esc(r.text)}</span>${r.fix ? `<button type="button" class="ge__link" data-fix="${r.fix}">${esc(r.label)}</button>` : ''}</li>`).join('');
    if (cta) {
      const b = $('[data-buy]');
      const { text, disabled = false } = cta();
      b.textContent = text;
      b.disabled = disabled || pending > 0;
    }
  }

  // ---------------------------------------------------------------- photos in
  const pick = () => { if (adding) return; input.value = ''; input.click(); };
  async function addFiles(list, into = null) {
    const picked = [...list].filter((f) => /^image\//.test(f.type) || !f.type || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    if (!picked.length || adding) return;
    const todo = picked.slice(0, Math.max(0, MAX_TRAY - project.tray.length));
    if (!todo.length) return say(fill(t.trayFull, { n: MAX_TRAY }), 4000);
    adding = { done: 0, count: todo.length, first: !project.tray.length };
    refresh();
    const max = todo.length > 16 ? 640 : 1000;
    const came = [];
    let bad = '';
    for (const file of todo) {
      try {
        const w = await workingCopy(file, { max });
        const kept = await files.put(file, { w: w.w, h: w.h });
        if (dead) return;
        const p = { id: kept.id, name: kept.name ?? file.name ?? '', w: kept.w ?? w.w, h: kept.h ?? w.h };
        thumb(p.id, w.img);
        copies.set(p.id, { img: w.img, grey: null, max, full: Math.max(w.w, w.h) <= max });
        project.tray.push(p);
        came.push(p);
      } catch (err) {
        if (dead) return;
        bad ||= err?.code === 'storage' ? t.storage : fill(t.badFile, { name: file.name });
      }
      adding.done++;
      refresh();
    }
    adding = null;
    if (came.length) {
      const spot = into ?? (selected && (picking || !photoOf(selected)) && came.length === 1 ? selected : null);
      const before = JSON.stringify(project);
      // As many places as photos: the layout makes room by itself, up to 12.
      if (free && !spot) {
        const want = Math.min(MAX_PHOTOS, Math.max(project.tray.length === came.length ? 1 : total, filled() + came.length));
        if (want !== total) setCount(want);
      }
      if (spot) project.photos = putPhoto(project, spot, came[0]).photos;
      const { photos, placed } = autoFill(project, view);
      project.photos = photos;
      const n = placed.length + (spot ? 1 : 0);
      if (n) { past.push(before); lastKey = ''; }
      if (spot) { selected = spot; picking = false; } else if (selected && placed.includes(selected)) { selected = null; picking = false; }
      say(bad || (spot ? fill(t.placedIn, { n: spot }) : n ? plural(t.placed, n, lang) : t.added), bad ? 6000 : 2800);
      changed();
      sync();
    } else { refresh(); say(bad, 6000); }
    if (picked.length > todo.length) say(fill(t.trayFull, { n: MAX_TRAY }), 4000);
  }
  input.addEventListener('change', () => addFiles(input.files));

  /** The photo behind everything: { photo, thumb, soft, set(file), edit(key, fn), remove() }. */
  const scene = {
    get photo() { return free ? photoOf(0) : null; },
    get thumb() { return thumbs.get(photoOf(0)?.id); },
    get soft() { return softBehind(); },
    busy: false,
    async set(file) {
      if (!file || scene.busy) return;
      scene.busy = true;
      refresh();
      try {
        const w = await workingCopy(file, { max: 1500 });
        const kept = await files.put(file, { w: w.w, h: w.h });
        if (dead) return;
        const p = { id: kept.id, name: kept.name ?? file.name ?? '', w: kept.w ?? w.w, h: kept.h ?? w.h };
        thumb(p.id, w.img);
        copies.set(p.id, { img: w.img, grey: null, max: 1500, full: Math.max(w.w, w.h) <= 1500 });
        keep();
        project.photos[0] = { ...fresh(p), show: photoOf(0)?.show ?? SHOW[2] };
        scene.busy = false;
        changed();
        sync();
      } catch (err) {
        if (!dead) say(err?.code === 'storage' ? t.storage : fill(t.badFile, { name: file.name }), 6000);
      }
      scene.busy = false;
      refresh();
    },
    edit(key, fn) {
      if (!photoOf(0)) return;
      keep(key && `${key}0`);
      project.photos[0] = fn(photoOf(0));
      changed();
    },
    zoom: (z) => scene.edit('zoom', (p) => zoomTo(p, behind, z)),
    remove() { keep(); delete project.photos[0]; changed(); sync(); },
  };

  function usePhoto(id) {
    const n = selected ?? emptySlots(project, view)[0];
    if (!n) return say(t.tapFirst);
    const p = inTray(id);
    if (photoOf(n)?.id === id) { picking = false; return refresh(); }
    keep();
    const { photos, swapped } = putPhoto(project, n, p);
    project.photos = photos;
    picking = false;
    say(swapped ? fill(t.swapped, { a: Math.min(n, swapped), b: Math.max(n, swapped) }) : fill(t.placedIn, { n }));
    changed();
    sync();
  }

  // ---------------------------------------------------------------- moving with the fingers
  let understood = false;
  try { understood = localStorage.getItem(HINT_KEY) === '1'; } catch {}
  const gotIt = () => { if (understood) return; understood = true; $('[data-hint]').hidden = true; try { localStorage.setItem(HINT_KEY, '1'); } catch {} };
  $('[data-hint] span').textContent = matchMedia('(pointer: coarse)').matches ? t.move : t.moveMouse;

  const fingers = new Map();
  let g = null;
  let tapped = 0;
  const unit = () => vw / stage.canvas.getBoundingClientRect().width;
  const mid = () => { const p = [...fingers.values()]; return { x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 }; };
  const grab = (on = false, n = selected, tapped = null) => { g = { from: mid(), photo: copy(photoOf(n)), slot: placeOf(n), n, on, tapped }; };
  function tap(n) {
    if (n === null) return;
    if (n === 'text') { if (step === 'text') area.focus(); else go('text'); return; }
    if (!project.tray.length) { if (!adding) say(t.addFirst); return; }
    if (n !== selected) { say(''); select(n); }
  }
  stageBox.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    tapped = Date.now();
    if (fingers.size) { // the second finger, wherever it lands
      if (fingers.size > 1 || !g) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      grab(g.on, g.n);
      return;
    }
    // Style: a drag moves the photo behind everything; a tap is a tap, once the finger is up.
    if (step === 'look' && photoOf(0)) {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      grab(false, 0, e);
      return;
    }
    press(e);
  });
  function press(e) {
    if (free && !selected && filled() === total) { // its texts and decorations are on top of the photos
      const it = step === 'text' ? null : ui.hit(e);
      if (it) { go('text'); ui.choose(it.id); }
      if (step === 'text' && ui.down(e)) return;
    }
    const n = hit(e);
    if (n === null || n !== selected || !photoOf(n) || step !== 'photos') { tap(n); return; }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    grab();
  }
  stageBox.addEventListener('pointermove', (e) => {
    if (free && ui.move(e)) return;
    if (!g || !fingers.has(e.pointerId) || (g.n !== 0 && g.n !== selected)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = mid();
    const dx = now.x - g.from.x;
    const dy = now.y - g.from.y;
    if (!g.on) {
      if (Math.hypot(dx, dy) < 3 && Math.abs(now.d - g.from.d) < 3) return;
      g.on = true;
      keep();
      gotIt();
      stageBox.classList.add('is-moving');
    }
    try { stageBox.setPointerCapture(e.pointerId); } catch {}
    let p = g.photo;
    if (g.from.d && now.d) p = zoomTo(p, g.slot, p.zoom * (now.d / g.from.d));
    project.photos[g.n] = moved(p, g.slot, dx * unit(), dy * unit());
    draw();
    if (screenWas === 'adjust') paintAdjust(); else if (screenWas === 'look') ui.paintLook();
  });
  const letGo = (e) => {
    if (free) ui.up(e);
    if (!fingers.delete(e.pointerId) || !g) return;
    const { on: was, n, tapped: at } = g;
    if (fingers.size && photoOf(n)) grab(was, n); else { g = null; stageBox.classList.remove('is-moving'); }
    if (was) { tapped = Date.now(); changed(); } else if (at && e.type === 'pointerup') { press(at); ui.up(e); fingers.clear(); g = null; }
  };
  addEventListener('pointerup', letGo);
  addEventListener('pointercancel', letGo);
  // A keyboard or a screen reader presses the spot itself.
  poster.addEventListener('click', (e) => {
    const b = e.target.closest('[data-spot]');
    if (b && (e.detail === 0 || Date.now() - tapped > 900)) tap(Number(b.dataset.spot));
  });
  stageBox.addEventListener('wheel', (e) => {
    if (free && step === 'text' && ui.wheel(e)) return e.preventDefault();
    if (step === 'look' && photoOf(0)) { e.preventDefault(); scene.zoom(photoOf(0).zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.008 : 0.0015))); return; }
    if (step !== 'photos' || !photoOf(selected)) return;
    e.preventDefault();
    gotIt();
    edit('zoom', (p, s) => zoomTo(p, s, p.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.008 : 0.0015))));
  }, { passive: false });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selected) {
      e.preventDefault(); e.stopPropagation();
      const n = selected;
      if (picking) { picking = false; refresh(); } else { select(null); $(`[data-spot="${n}"]`).focus({ preventScroll: true }); }
      return;
    }
    if (!e.target.closest('[data-spot]') || !photoOf(selected)) return;
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const u = (vw / 100) * (e.shiftKey ? 3 : 1);
    if (by) { e.preventDefault(); edit('move', (p, s) => moved(p, s, by[0] * u, by[1] * u)); }
    else if (e.key === '+' || e.key === '=') edit('zoom', (p, s) => zoomTo(p, s, p.zoom * 1.08));
    else if (e.key === '-') edit('zoom', (p, s) => zoomTo(p, s, p.zoom / 1.08));
  });
  // Photos dropped from a computer's folder.
  stageBox.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  stageBox.addEventListener('drop', (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    const n = hit(e);
    if (step === 'photos') addFiles(e.dataTransfer.files, typeof n === 'number' ? n : null);
  });

  // ---------------------------------------------------------------- texts
  async function setMessage(change, key) {
    const was = project.message;
    const next = { ...was, ...change };
    if (change.font) { try { await loadMessageFont(change.font); } catch { return say(t.offline, 4000); } if (dead) return; }
    const cleaned = cleanMessage(next.text, msg);
    next.text = cleaned.text;
    const fits = (text) => !text.trim() || messageLayout({ ...next, text }, msg).fits;
    if (!fits(next.text) && (change.font || [...next.text].length > [...was.text].length)) {
      // Too long: what was typed is taken back; a pasted text keeps what fits.
      const chars = [...next.text];
      let n = chars.length;
      if (change.font || !next.text.startsWith(was.text) || chars.length - [...was.text].length < 3) n = -1;
      while (n > 0 && !fits(chars.slice(0, n).join(''))) n--;
      say(t.long);
      if (n < 0) {
        const at = area.selectionStart - (area.value.length - was.text.length);
        area.value = was.text;
        if (document.activeElement === area) area.setSelectionRange(Math.max(0, at), Math.max(0, at));
        return refresh();
      }
      next.text = chars.slice(0, n).join('');
    } else if (cleaned.dropped) say(t.emoji, 4000);
    keep(key);
    project.message = next;
    changed();
  }
  area?.addEventListener('input', () => setMessage({ text: area.value }, 'text'));
  yearIn?.addEventListener('input', () => {
    keep('year');
    project.texts.year = cleanYear(yearIn.value, year.maxChars);
    changed();
  });
  // While the phone's keyboard is open, the poster and the text box share what is left of the screen.
  const ui = free ? mountFree({
    root, poster, stageBox, scene, t, keep, changed, draw, refresh, say, reshape, canvas: stage.canvas,
    get project() { return project; }, get step() { return step; },
  }) : null;
  const vv = globalThis.visualViewport;
  function fitKeyboard() {
    const typing = !!vv && (document.activeElement === area || document.activeElement === yearIn || (free && document.activeElement === ui.area)) && !!document.activeElement && innerHeight - vv.height > 140;
    root.classList.toggle('is-typing', typing);
    root.style.setProperty('--vh', typing ? `${vv.height}px` : '');
    root.style.setProperty('--vt', typing ? `${vv.offsetTop}px` : '');
    if (free) layout();
  }
  vv?.addEventListener('resize', fitKeyboard);
  vv?.addEventListener('scroll', fitKeyboard);
  root.addEventListener('focusout', () => setTimeout(fitKeyboard));
  root.addEventListener('mousedown', (e) => { if (e.target.closest('[data-idea], [data-font], [data-ink]')) e.preventDefault(); }); // the keyboard stays

  // ---------------------------------------------------------------- buttons
  slider.addEventListener('input', () => { gotIt(); edit('zoom', (p, s) => zoomTo(p, s, Number(slider.value) / 100)); });
  slider.addEventListener('change', () => { lastKey = ''; });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    const d = b.dataset;
    if (free && ui.click(b)) return;
    if (d.n && free) {
      const n = total + Number(d.n);
      if (n < 1 || n > MAX_PHOTOS) return;
      keep();
      setCount(n);
      project.photos = autoFill(project, view).photos;
      changed();
      sync();
    } else if ('off' in d) takeOff(selected);
    else if (d.step) go(d.step);
    else if ('undo' in d) undo();
    else if ('add' in d) pick();
    else if (d.pick) usePhoto(d.pick);
    else if ('cancel' in d) { picking = false; refresh(); }
    else if ('next' in d) go(after());
    else if (d.go) {
      const at = (order.indexOf(selected) + Number(d.go) + total) % total;
      select(order[at]);
    } else if (d.z) edit('zoom', (p, s) => zoomTo(p, s, Math.max(1, p.zoom + 0.25 * Number(d.z))));
    else if ('change' in d) { picking = true; refresh(); }
    else if ('rotate' in d) edit('', (p, s) => zoomTo({ ...p, rot: (p.rot + 90) % 360, x: 0, y: 0 }, s, p.zoom));
    else if ('bw' in d) {
      if (slotOf.get(selected).bw) return say(t.bwAlways);
      edit('', ({ bw, ...p }) => (bw ? p : { ...p, bw: true }));
      sync();
    } else if ('clear' in d) { edit('', (p) => fresh(p)); sync(); }
    else if ('done' in d) select(null);
    else if (d.idea) setMessage({ text: project.message.text.trim() ? `${project.message.text.trimEnd()}\n${d.idea}` : d.idea });
    else if (d.font) setMessage({ font: d.font });
    else if (d.ink) setMessage({ ink: d.ink });
    else if (d.size) { if (d.size !== project.size) { keep(); project.size = d.size; changed(); } }
    else if (d.fix) { const n = Number(d.fix.split(':')[1]); if (n) select(n); else go(d.fix); }
    else if ('buy' in d) onAdd();
    else if ('reset' in d) onReset();
  });
  $$('[data-font]').forEach((b) => { b.style.fontFamily = FAMILY[b.dataset.font]; });

  const api = {
    get view() { return view; },
    get project() { return project; },
    get busy() { return !!adding || pending > 0; },
    get missing() { return emptySlots(project, view); },
    /** Every chosen photo is really there (a lost or loading one must not go to print). */
    get ready() { return !adding && !pending && !scene.busy && order.every((n) => photoOf(n) && images.has(n)) && (!scene.photo || images.has(0)); },
    focusMissing() { step = 'photos'; select(emptySlots(project, view)[0] ?? null); },
    snapshot: (height) => snapshot(view, project, images, height),
    /** Opens another project. `fresh`: a new start, with nothing to undo. */
    setProject(next, { fresh: clean = false } = {}) {
      if (clean) past.length = 0; else keep();
      project = next;
      project.tray = trayOf(project);
      if (free) { ui.leave(); rebuild(); loadFonts(view, project).then(draw, () => {}); }
      gone.clear();
      step = 'photos';
      selected = null;
      picking = false;
      changed();
      return sync().then(openTray);
    },
    /** What the page has to say: `stay` for something to act on. */
    note: (text, { stay = false } = {}) => say(text, stay ? 8000 : 2800),
    setSaved(text, ok = true) { const el = $('[data-saved]'); el.textContent = text; el.parentElement.classList.toggle('is-ok', ok); },
    refresh, select,
    destroy() {
      dead = true;
      resize.disconnect();
      removeEventListener('pointerup', letGo);
      removeEventListener('pointercancel', letGo);
      vv?.removeEventListener('resize', fitKeyboard);
      vv?.removeEventListener('scroll', fitKeyboard);
      cancelAnimationFrame(frame);
      clearTimeout(sayTimer);
      clearTimeout(shrink);
      root.replaceChildren();
    },
  };

  await loadFonts(view, project).catch(() => say(t.offline, 6000));
  resize.observe(stageBox);
  refresh();
  sync().then(openTray);
  return api;
}
