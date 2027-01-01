// The editor of "Make it yours": the page on top, six tabs under the thumb, and
// everything on the page moved with the fingers. Same options and same answer as
// mountEditor (gift-editor.js), which hands over to it, so the shop's page and
// the admin use it like the editor of the other designs.
import '../styles/gift-free.css';
import { autoFill, emptySlots, fresh, isBlurry, moved, place, trayOf, writtenText, zoomed, EDIT_ZOOM, MAX_TRAY, SHOW } from '../lib/gift.js';
import {
  BEHIND, CATEGORIES, FREE_FONTS, INKS, LIBRARY, MAX_ITEMS, MAX_PHOTOS, PAGE, PHOTO_SIZE, SHAPES, TEXT_CHARS, TEXT_SIZE,
  addItem, addPhoto, cleanFree, examplesLeft, inkOn, isStrong, isTintable, itemOf, layoutsFor, nextSlot, onPage, photosOf, ratioOf, removeItem, restack,
  sampleShape, slotOfItem, snap, snapTurn, stickerOf, textsOf, turn, widthsOf, withBackground, withItem, withLayout, withPhotoBg,
} from '../lib/gift-free.js';
import { BACKGROUNDS, BG_TYPES, paintBg, toneOf } from '../lib/gift-bg.js';
import { GROUPS, TONES, charOf, emojiUrl, emojisOf, splitText, toned } from '../lib/emoji.js';
import { STARTS, startOf } from '../lib/gift-starts.js';
import { FAMILY, canvasOf, loadFonts, loadMessageFont, snapshot, toGrey, workingCopy } from '../lib/gift-draw.js';
import { FreeStage, halfOf } from '../lib/gift-free-draw.js';
import { stickerThumb } from '../lib/gift-art.js';
import { fill, plural } from '../lib/format.js';

const [W, H] = PAGE;
const ACCEPT = 'image/jpeg,image/png,image/webp'; // iPhones turn HEIC photos into JPEG for this list
const RECENT = 'postry-emoji';
const WORDS = { fr: () => import('../data/emoji/words-fr.json'), en: () => import('../data/emoji/words-en.json'), ar: () => import('../data/emoji/words-ar.json') };
const I = {
  back: '<path d="M15 5l-7 7 7 7"/>', undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>', redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>',
  check: '<path d="M4 12l5 5L20 6"/>', plus: '<path d="M12 5v14M5 12h14"/>', photos: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/>',
  text: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>', stickers: '<path d="M20 12V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2h6z"/><path d="M12 20c0-5 3-8 8-8"/>',
  emojis: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.2a4.2 4.2 0 007 0M9 9.5v.5M15 9.5v.5"/>', bg: '<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/>',
  starts: '<rect x="4" y="4" width="7" height="9" rx="1.4"/><rect x="13" y="4" width="7" height="5" rx="1.4"/><rect x="4" y="15" width="7" height="5" rx="1.4"/><rect x="13" y="11" width="7" height="9" rx="1.4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>', front: '<rect x="8" y="8" width="12" height="12" rx="2" fill="currentColor"/><path d="M4 14V6a2 2 0 012-2h8"/>',
  behind: '<rect x="4" y="4" width="12" height="12" rx="2"/><path d="M20 10v8a2 2 0 01-2 2h-8" /><path d="M20 10v8a2 2 0 01-2 2h-8v-2h8v-8z" fill="currentColor"/>', colour: '<path d="M12 3.5S6 10 6 14.5a6 6 0 0012 0C18 10 12 3.5 12 3.5z"/><path d="M12 20.500a6 6 0 006-6c0-1.4-.6-3-1.4-4.500z" fill="currentColor"/>',
  bin: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>', turn: '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>', bw: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 010 16z" fill="currentColor"/>',
  change: '<path d="M4 9h13l-3-3M20 15H7l3 3"/>', alert: '<path d="M12 3l10 18H2L12 3zM12 10v5M12 18v.5"/>', find: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  size: '<path d="M9 20H4v-5M15 4h5v5M4 20L20 4"/>', frame: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.500M12 3l2.5 2.500M12 21l-2.5-2.500M12 21l2.5-2.500M3 12l2.5-2.500M3 12l2.5 2.500M21 12l-2.5-2.500M21 12l-2.5 2.5"/>',
  inside: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 8v8M8 12h8"/>',
};
const icon = (n, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const copy = (o) => JSON.parse(JSON.stringify(o));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;
const TABS = ['photos', 'text', 'stickers', 'emojis', 'bg', 'starts'];
const FORMATS = { portrait: 0.8, square: 1, landscape: 1.3 };
const LAYOUT_PICS = {
  free: '<rect x="3" y="4" width="11" height="13" rx="1" transform="rotate(-9 8 10)"/><rect x="14" y="13" width="12" height="14" rx="1" transform="rotate(8 20 20)"/>',
  grid: '<rect x="3" y="4" width="11" height="11" rx="1"/><rect x="16" y="4" width="11" height="11" rx="1"/><rect x="3" y="17" width="11" height="11" rx="1"/><rect x="16" y="17" width="11" height="11" rx="1"/>',
  hero: '<rect x="3" y="4" width="24" height="15" rx="1"/><rect x="3" y="21" width="11" height="7" rx="1"/><rect x="16" y="21" width="11" height="7" rx="1"/>',
  columns: '<rect x="3" y="4" width="11" height="14" rx="1"/><rect x="3" y="20" width="11" height="8" rx="1"/><rect x="16" y="4" width="11" height="8" rx="1"/><rect x="16" y="14" width="11" height="14" rx="1"/>',
  tilt: '<rect x="4" y="5" width="10" height="11" rx="1" transform="rotate(-8 9 10)"/><rect x="16" y="5" width="10" height="11" rx="1" transform="rotate(7 21 10)"/><rect x="4" y="18" width="10" height="11" rx="1" transform="rotate(6 9 23)"/><rect x="16" y="18" width="10" height="11" rx="1" transform="rotate(-7 21 23)"/>',
  full: '<path d="M1 1h13v14H1zM16 1h13v14H16zM1 17h13v14H1zM16 17h13v14H16z"/>',
};

export async function mountFreeEditor(root, {
  view, project, files, t, lang, title = '', back = '', sizeText = () => '', frameText = () => '', sizes = true,
  cta = null, extras = () => [], onAdd = () => {}, onReset = () => {}, onChange = () => {}, onLost = () => {}, keepLost = false, isNew = false,
}) {
  const F = t.own;
  const words = lang in WORDS ? lang : 'en';
  project.tray = trayOf(project);
  let tab = isNew ? 'starts' : 'photos';
  let sel = null;       // the id of the item being worked on
  let inside = false;   // a photo: the fingers move the subject, not the frame
  let inking = false;   // the colours of a sticker are open
  let review = false;
  let adding = null;    // { done, count } while photos come in
  let pending = 0;
  let dead = false;
  let category = CATEGORIES[0];
  let group = GROUPS[0];
  let tone = '';
  let handmade = !isNew; // the customer placed the frames: new ones go around them
  let bgType = project.free.bg.type === 'photo' ? 'photo' : project.free.bg.type;
  let recent = [];
  try { recent = JSON.parse(localStorage.getItem(RECENT) ?? '[]').filter((x) => typeof x === 'string').slice(0, 16); tone = TONES.includes(localStorage.getItem(`${RECENT}-tone`)) ? localStorage.getItem(`${RECENT}-tone`) : ''; } catch {}

  const inkRow = (name) => `<div class="fe__inks" role="group" aria-label="${esc(F.colour)}">${INKS.map((c, i) => `<button type="button" data-${name}="${c}" aria-label="${esc(fill(t.inkN, { n: i + 1 }))}"><i style="background:${c}"></i></button>`).join('')}<label class="fe__any" aria-label="${esc(F.anyColour)}">${icon('plus', 16)}<input type="color" data-any="${name}" value="#7A1C2B" /></label></div>`;
  const chips = (list, name, label, aria) => `<div class="fe__chips" role="group" aria-label="${esc(aria)}">${list.map((k) => `<button type="button" data-${name}="${k}">${esc(label(k))}</button>`).join('')}</div>`;
  root.classList.add('fe');
  root.classList.toggle('fe--bare', !back);
  root.innerHTML = `<div class="fe__in">
    <header class="fe__top">
      ${back ? `<a class="fe__round" href="${esc(back)}" aria-label="${esc(t.back)}"><span class="fe__flip">${icon('back')}</span></a>` : ''}
      <div class="fe__name">${title ? `<h1 lang="en">${esc(title)}</h1>` : ''}<p>${icon('check', 12)}<span data-saved></span></p></div>
      <button type="button" class="fe__round" data-undo aria-label="${esc(t.undo)}"><span class="fe__flip">${icon('undo')}</span></button>
      <button type="button" class="fe__round" data-redo aria-label="${esc(F.redo)}"><span class="fe__flip">${icon('redo')}</span></button>
      <button type="button" class="fe__finish" data-finish></button>
    </header>
    <div class="fe__stage" data-stage dir="ltr">
      <div class="fe__poster" data-poster>
        <canvas class="fe__page" data-canvas></canvas>
        <div data-spots></div>
        <i class="fe__line fe__line--x" data-line-x hidden></i><i class="fe__line fe__line--y" data-line-y hidden></i>
        <div class="fe__sel" data-sel hidden><i class="fe__grip fe__grip--e" data-grip="e"></i><i class="fe__grip fe__grip--s" data-grip="s"></i><i class="fe__grip fe__grip--c" data-grip="c">${icon('size', 14)}</i></div>
      </div>
      <div class="fe__tools" data-tools role="toolbar" aria-label="${esc(F.tools)}" dir="auto" hidden>
        <button type="button" data-do="copy" aria-label="${esc(F.copy)}">${icon('copy')}</button><button type="button" data-do="front" aria-label="${esc(F.front)}">${icon('front')}</button>
        <button type="button" data-do="behind" aria-label="${esc(F.behind)}">${icon('behind')}</button><button type="button" data-do="colour" aria-label="${esc(F.colour)}">${icon('colour')}</button>
        <button type="button" data-do="bin" aria-label="${esc(F.remove)}">${icon('bin')}</button></div>
      <p class="fe__toast" data-toast role="status" dir="auto"></p>
    </div>
    <section class="fe__sheet" data-sheet>
      <div class="fe__view" data-view="photos">
        <button type="button" class="fe__main" data-add>${icon('plus', 18)}<span></span></button>
        <div class="fe__strip" data-tray></div>
        <p class="fe__sub" data-photos-h></p>
        <h2>${esc(F.layout)}</h2>
        <div class="fe__tiles" role="group" aria-label="${esc(F.layout)}" data-layouts></div>
        <h2>${esc(F.shapeAll)}</h2>
        <div class="fe__tiles" role="group" aria-label="${esc(F.shapeAll)}" data-shapes="all"></div>
        <p class="fe__note">${esc(t.privacy)}</p>
        <button type="button" class="fe__link fe__link--dim" data-reset>${esc(t.reset)}</button>
      </div>
      <div class="fe__view" data-view="photo">
        <div class="fe__seg" role="group" aria-label="${esc(F.moveWhat)}"><button type="button" data-inside="0">${icon('frame', 18)}<span>${esc(F.moveFrame)}</span></button><button type="button" data-inside="1">${icon('inside', 18)}<span>${esc(F.moveInside)}</span></button></div>
        <p class="fe__warn" data-warn hidden>${icon('alert', 16)}<span></span></p>
        <label class="fe__slide" data-zoomrow><span>${esc(t.zoom)}</span><input type="range" min="100" max="${EDIT_ZOOM * 100}" step="1" data-zoom /></label>
        <div class="fe__acts"><button type="button" data-change>${icon('photos')}<span></span></button><button type="button" data-quarter>${icon('turn')}<span>${esc(t.rotate)}</span></button><button type="button" data-bw>${icon('bw')}<span>${esc(t.bw)}</span></button><button type="button" data-done>${icon('check')}<span>${esc(t.done)}</span></button></div>
        <h2>${esc(F.shape)}</h2>
        <div class="fe__tiles" role="group" aria-label="${esc(F.shape)}" data-shapes="one"></div>
        ${chips(Object.keys(FORMATS), 'format', (k) => F.formats[k], F.format)}
      </div>
      <div class="fe__view" data-view="text">
        <button type="button" class="fe__main" data-addtext>${icon('plus', 18)}<span>${esc(F.addText)}</span></button>
        <div class="fe__list" data-texts></div>
        <p class="fe__sub">${esc(F.textHint)}</p>
      </div>
      <div class="fe__view" data-view="write">
        <label class="fe__msg"><span class="visually-hidden">${esc(F.text)}</span><textarea data-area dir="auto" rows="2" maxlength="${TEXT_CHARS * 3}" placeholder="${esc(F.textPh)}" autocomplete="off"></textarea><button type="button" class="fe__ok" data-done aria-label="${esc(t.done)}">${icon('check', 18)}</button></label>
        <div class="fe__fonts" role="group" aria-label="${esc(t.font)}">${FREE_FONTS.map((f) => `<button type="button" data-font="${f}">${esc(F.fonts[f])}</button>`).join('')}</div>
        ${inkRow('ink')}
        <label class="fe__slide"><span>${esc(F.size)}</span><input type="range" min="${TEXT_SIZE[0]}" max="${TEXT_SIZE[1]}" step="1" data-size-t /></label>
        <button type="button" class="fe__toggle" data-strip>${esc(F.tag)}</button>
      </div>
      <div class="fe__view" data-view="ink"><div class="fe__row"><h2>${esc(F.colour)}</h2><button type="button" class="fe__link" data-inked>${esc(t.done)}</button></div>${inkRow('ink')}</div>
      <div class="fe__view fe__view--lib" data-view="stickers">${chips(CATEGORIES, 'cat', (k) => F.cats[k], F.tabs.stickers)}<div class="fe__lib" data-lib></div></div>
      <div class="fe__view fe__view--lib" data-view="emojis">
        <div class="fe__find">${icon('find', 18)}<input type="search" data-find placeholder="${esc(F.find)}" aria-label="${esc(F.find)}" autocomplete="off" enterkeyhint="search" /><div class="fe__tones" role="group" aria-label="${esc(F.skin)}" data-tones>${['', ...TONES].map((c, i) => `<button type="button" data-tone="${c}" aria-label="${esc(fill(F.skinN, { n: i + 1 }))}"><i style="background:${['#FFCC4D', '#F7DECE', '#F3D2A2', '#D5AB88', '#AF7E57', '#7C533E'][i]}"></i></button>`).join('')}</div></div>
        ${chips(GROUPS, 'group', (k) => F.groups[k], F.tabs.emojis)}<div class="fe__emo" data-emo></div></div>
      <div class="fe__view" data-view="bg">${chips([...BG_TYPES, 'photo'], 'bgtype', (k) => F.bgs[k], F.tabs.bg)}
        <div class="fe__sw" data-sw></div>
        <div data-bgphoto hidden><button type="button" class="fe__main" data-bgadd>${icon('plus', 18)}<span></span></button>
          <div data-bgset hidden><label class="fe__slide"><span>${esc(F.show)}</span><input type="range" min="${SHOW[0] * 100}" max="${SHOW[1] * 100}" step="1" data-bgshow /></label><label class="fe__slide"><span>${esc(t.zoom)}</span><input type="range" min="100" max="400" step="1" data-bgzoom /></label>
          <p class="fe__sub" data-bghint></p><button type="button" class="fe__link fe__link--dim" data-bgdel>${esc(F.remove)}</button></div></div></div>
      <div class="fe__view" data-view="starts"><p class="fe__sub">${esc(F.startsHint)}</p><div class="fe__starts" role="group" aria-label="${esc(F.tabs.starts)}">${STARTS.map((s) => `<button type="button" data-start="${s}"><img src="/gift/${esc(view.id)}/starts/${s}-${esc(lang)}.webp" alt="" width="300" height="424" decoding="async" /><span>${esc(F.starts[s])}</span></button>`).join('')}<button type="button" data-start=""><i class="fe__blank">${icon('plus', 24)}</i><span>${esc(F.blank)}</span></button></div></div>
      <div class="fe__view" data-view="review">
        ${sizes ? `<div class="fe__sizes" role="group" aria-label="${esc(t.size)}">${['a4', 'a3'].map((s) => `<button type="button" data-size="${s}"><b></b><span></span></button>`).join('')}</div>` : `<h2>${esc(t.steps.review)}</h2>`}
        <ul class="fe__checks" data-checks role="list"></ul>
        ${cta ? '<button type="button" class="fe__main" data-buy></button>' : ''}
      </div>
    </section>
    <nav class="fe__tabs" aria-label="${esc(F.tabsA)}">${TABS.map((k) => `<button type="button" data-tab="${k}">${icon(k, 22)}<span>${esc(F.tabs[k])}</span></button>`).join('')}</nav>
    <input type="file" accept="${ACCEPT}" multiple data-file hidden /><input type="file" accept="${ACCEPT}" data-bgfile hidden /></div>`;

  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const [stageBox, poster, selBox, tools, sheet, input, bgInput, area, find] = ['stage', 'poster', 'sel', 'tools', 'sheet', 'file', 'bgfile', 'area', 'find'].map((k) => $(`[data-${k}]`));
  const free = () => project.free;
  const item = () => (sel ? itemOf(free(), sel) : null);
  const photoOf = (n) => project.photos[n] ?? null;
  /** The view with the places of the photos as they are now: what gift.js works with. */
  const placed = () => ({ ...view, slots: photosOf(free()).map(slotOfItem) });
  const slotAt = (n) => { const it = photosOf(free()).find((p) => p.src === n); return n === 0 ? BEHIND : it ? slotOfItem(it) : null; };
  const missing = () => emptySlots(project, placed());
  const soft = (n) => !!photoOf(n) && !!slotAt(n) && isBlurry(photoOf(n), slotAt(n), view, project.size);

  // ---------------------------------------------------------------- drawing
  const copies = new Map(); // photo id -> { img, grey, max, full }: what the preview draws, and its black and white
  const thumbs = new Map(); // photo id -> small canvas
  const images = new Map(); // place -> the picture to draw
  const gone = new Set();
  const opening = new Set();
  let frame = 0;
  const canvas = $('[data-canvas]');
  const stage = new FreeStage(canvas, view, { ghost: F.textPh, onReady: () => draw() });
  let waiting = false; // a new visitor sees a picture of the starting design until the page itself can be drawn whole
  let turns = 0;
  let coming = 0; // a starting design was just chosen: what is on the screen stays until the new one can be drawn whole
  function live() {
    waiting = false;
    draw();
  }
  /** Holds the drawing until the fonts and pictures of the page are there, 1.5 s at most. */
  function whole() {
    const mine = coming = ++turns;
    const go = () => { if (coming === mine) { coming = 0; live(); } };
    Promise.all([loadFonts(view, project), stage.art.ready(free(), stage.k)]).then(go, go);
    setTimeout(go, 1500);
  }
  const draw = () => {
    if (frame || dead || waiting || coming) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (dead) return;
      if (coming) return;
      stage.draw(project, images, { editing: sel ?? '', whole: g?.on && g.inside ? sel : '' });
      if (canvas.style.background) canvas.style.background = ''; // the picture shown before
      paintSel();
    });
  };
  const need = (n) => { const s = slotAt(n); return s ? Math.round(clamp(2.2 * Math.max(s.box[2], s.box[3]) * (view.w / W) * Math.min(1.6, photoOf(n)?.zoom ?? 1), 640, 1500)) : 640; };
  function picture(n) {
    const c = copies.get(photoOf(n)?.id);
    if (!c) return null;
    if (!photoOf(n).bw) return c.img;
    if (!c.grey) {
      const x = canvasOf(c.img.width, c.img.height);
      x.getContext('2d', { willReadFrequently: true }).drawImage(c.img, 0, 0);
      c.grey = toGrey(x);
    }
    return c.grey;
  }
  function thumb(id, img) {
    const c = canvasOf(120, 150);
    const k = Math.max(c.width / img.width, c.height / img.height);
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
    thumbs.set(id, c);
  }
  function show() {
    images.clear();
    stage.rev++;
    for (const n of Object.keys(project.photos).map(Number)) { const c = picture(n); if (c) images.set(n, c); }
    draw();
    if (sel) warm();
  }
  /** Opens the pictures the design needs and lets go of the others. */
  async function sync() {
    const used = new Set(Object.values(project.photos).map((p) => p.id));
    for (const id of [...copies.keys()]) if (!used.has(id)) copies.delete(id);
    show();
    for (const n of Object.keys(project.photos).map(Number)) {
      const p = photoOf(n);
      const had = copies.get(p?.id);
      if (!p || (had && (had.full || had.max >= need(n) * 0.7)) || opening.has(p.id) || gone.has(p.id)) continue;
      opening.add(p.id); pending++; refresh();
      try {
        const blob = await files.get(p.id);
        if (!blob) throw new Error('missing');
        const max = need(n);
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
    refresh();
  }
  function drop(id) {
    for (const [n, p] of Object.entries(project.photos)) if (p.id === id) delete project.photos[n];
    project.tray = project.tray.filter((p) => p.id !== id);
    if (!photoOf(0)) setFree({ ...free(), bg: withPhotoBg(free().bg, false) });
    onChange(project);
  }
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

  // ---------------------------------------------------------------- changes, undo and redo
  const past = [];
  const future = [];
  let lastKey = '';
  let lastAt = 0;
  const shot = () => JSON.stringify({ ...project, tray: undefined });
  /** Call before a change. The same `key` again within a second is the same step (a slider, typing). */
  function keep(key = '') {
    const now = Date.now();
    if (!key || key !== lastKey || now - lastAt > 1200) { past.push(shot()); if (past.length > 80) past.shift(); future.length = 0; }
    lastKey = key;
    lastAt = now;
  }
  function setFree(next) { project.free = next; }
  function changed() { live(); refresh(); onChange(project); if (sel) warm(); }
  /** One change of the chosen item, kept on the page. */
  function change(key, fn) {
    const it = item();
    if (!it) return;
    keep(key && `${key}${it.id}`);
    setFree(withItem(free(), settle(fn(it))));
    changed();
  }
  const settle = (it) => onPage(it, halfOf(it));
  function step(from, to, word) {
    if (!from.length) return;
    to.push(shot());
    project = { ...JSON.parse(from.pop()), tray: project.tray };
    project.tray = trayOf(project); // with the photos that came back
    lastKey = '';
    if (!item()) { sel = null; inside = false; }
    loadFonts(view, project).then(draw, () => {});
    changed();
    sync().then(openTray);
    say(word);
  }

  let sayTimer = 0;
  function say(text, ms = 2400) {
    const el = $('[data-toast]');
    clearTimeout(sayTimer);
    el.textContent = text || '';
    el.classList.toggle('is-on', !!text);
    if (text) sayTimer = setTimeout(() => el.classList.remove('is-on'), ms);
  }

  // ---------------------------------------------------------------- the page on the screen
  let w0 = 0;
  let typing = '';
  function layout() {
    const [bw, bh] = [stageBox.clientWidth, stageBox.clientHeight - (root.clientWidth < 832 ? 14 : 0)]; // the round top of the sheet
    if (!bw || !bh) return;
    const it = item();
    const close = typing === 'text' && it; // under the keyboard there is little room: the page stays big and the text stays in sight
    w0 = Math.max(80, close ? bw - 28 : Math.min(bw - 28, ((bh - 24) * W) / H));
    const h0 = (w0 * H) / W;
    const top = close ? clamp(bh / 2 - (it.y * w0) / W, Math.min(12, bh - h0 - 12), 12) : (bh - h0) / 2;
    Object.assign(poster.style, { left: `${(bw - w0) / 2}px`, top: `${top}px`, width: `${w0}px`, height: `${h0}px` });
    if (stage.resize(w0 * Math.min(3, devicePixelRatio || 1))) draw();
    paintSel();
  }
  const resize = new ResizeObserver(layout);

  /** The line around the chosen item, its handles and its small toolbar. */
  function paintSel() {
    const it = review ? null : item();
    selBox.hidden = !it;
    tools.hidden = !it || !!g?.on || typing === 'text';
    if (!it) return;
    const u = w0 / W;
    const [hw, hh] = halfOf(it);
    const pad = it.type === 'photo' ? 0 : 5;
    const [w, h] = [hw * 2 * u + pad * 2, hh * 2 * u + pad * 2];
    Object.assign(selBox.style, { width: `${w.toFixed(1)}px`, height: `${h.toFixed(1)}px`, transform: `translate(${(it.x * u - w / 2).toFixed(1)}px, ${(it.y * u - h / 2).toFixed(1)}px) rotate(${it.rot}deg)` });
    selBox.dataset.kind = it.type === 'photo' ? (inside ? 'inside' : 'photo') : it.type;
    if (tools.hidden) return;
    const r = (it.rot * Math.PI) / 180;
    const by = (Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r))) / 2;
    const [px, py] = [poster.offsetLeft + it.x * u, poster.offsetTop + it.y * u];
    const [tw, th] = [tools.offsetWidth, tools.offsetHeight];
    let y = py - by - th - 12;
    if (y < 6) y = py + by + 26;
    if (y + th > stageBox.clientHeight - 6) y = 6;
    tools.style.transform = `translate(${clamp(px - tw / 2, 6, Math.max(6, stageBox.clientWidth - tw - 6)).toFixed(0)}px, ${y.toFixed(0)}px)`;
  }
  function lines(at = {}) {
    for (const k of ['x', 'y']) {
      const el = $(`[data-line-${k}]`);
      el.hidden = at[k] === undefined;
      if (at[k] !== undefined) el.style[k === 'x' ? 'left' : 'top'] = `${(at[k] / (k === 'x' ? W : H)) * 100}%`;
    }
  }

  // What is under the finger: the top thing that shows there. The window of a frame lets the finger through.
  const alphas = new Map();
  function alphaOf(src) {
    if (!alphas.has(src)) {
      const img = stage.art.get(stickerThumb(src), { ink: stickerOf(src).tint ? '#000000' : '', px: 1 });
      if (!img) return null;
      const c = canvasOf(64, (64 * img.height) / img.width);
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, c.width, c.height);
      alphas.set(src, { w: c.width, h: c.height, d: x.getImageData(0, 0, c.width, c.height).data });
    }
    return alphas.get(src);
  }
  /** Where a point of the page is in an item, from its middle, before its turn. */
  const local = (it, x, y) => { const a = (-it.rot * Math.PI) / 180; return [(x - it.x) * Math.cos(a) - (y - it.y) * Math.sin(a), (x - it.x) * Math.sin(a) + (y - it.y) * Math.cos(a)]; };
  function holds(it, x, y, { box = false } = {}) {
    const [hw, hh] = halfOf(it);
    const [u, v] = local(it, x, y);
    const least = (22 * W) / w0; // a small thing is at least a finger wide
    const [bw, bh] = it.type === 'photo' ? [hw, hh] : [Math.max(hw, least), Math.max(hh, least)];
    if (Math.abs(u) > bw || Math.abs(v) > bh) return false;
    const a = !box && it.type === 'sticker' && stickerOf(it.src) && Math.min(hw, hh) > least * 1.3 ? alphaOf(it.src) : null;
    if (!a) return true;
    const [cx, cy] = [((u / hw + 1) / 2) * a.w, ((v / hh + 1) / 2) * a.h];
    const near = Math.ceil((least * 0.45 * a.w) / (hw * 2));
    for (let j = -near; j <= near; j++) for (let i = -near; i <= near; i++) {
      const [px, py] = [Math.round(cx + i), Math.round(cy + j)];
      if (px >= 0 && py >= 0 && px < a.w && py < a.h && a.d[(py * a.w + px) * 4 + 3] > 40) return true;
    }
    return false;
  }
  const at = (e) => { const r = poster.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
  const hit = (e) => { const [x, y] = at(e); return x < 0 || y < 0 || x > W || y > H ? null : free().items.findLast((it) => holds(it, x, y)) ?? null; };

  // ---------------------------------------------------------------- moving with the fingers
  const fingers = new Map();
  let g = null;     // the move going on: { on, it, photo, inside, from, grip }
  let last = { id: null, at: 0 };
  const mid = () => {
    const p = [...fingers.values()];
    const [a, b] = p;
    return { x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length, d: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, a: b ? (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI : 0 };
  };
  /** Starts again from here: when a finger comes or goes, the item does not jump. */
  const grab = (more) => { g = { ...g, ...more, from: mid(), it: g?.behind ? null : copy(item()), photo: g?.behind ? copy(photoOf(0)) : item()?.type === 'photo' ? copy(photoOf(item().src)) : null }; };
  function begin() {
    g.on = true;
    g.inside = !g.grip && !g.behind && inside && g.it.type === 'photo' && !!g.photo;
    keep();
    stage.hold(g.behind ? 0 : sel, { project, images });
    stageBox.classList.add('is-moving');
  }
  stageBox.addEventListener('pointerdown', (e) => {
    if (e.button || review || e.target.closest('[data-tools]')) return;
    if (document.activeElement === area || document.activeElement === find) document.activeElement.blur();
    const grip = e.target.closest('[data-grip]')?.dataset.grip;
    if (fingers.size > 1) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stageBox.setPointerCapture(e.pointerId); } catch {}
    if (fingers.size === 2) {
      if (!g || g.grip) return;
      if (!g.on && !g.behind) aim();
      if (item() || g.behind) grab({ tap: null });
      return;
    }
    const [x, y] = at(e);
    const now = item();
    const top = hit(e);
    const mine = grip || (now && holds(now, x, y, { box: true })) ? now : null;
    g = { on: false, tap: { top, was: sel, at: e.timeStamp }, grip, behind: !mine && !top && tab === 'bg' && !!photoOf(0) && !now };
    g.next = mine ? null : top; // what one finger takes, once it moves
    g.free = !mine && !top && !g.behind; // the finger is on nothing: only two fingers move something
    grab();
  });
  /** Two fingers work on the chosen item wherever they are, unless they are both on another one, away from it. */
  function aim() {
    const now = item();
    const [a, b] = [...fingers.values()].map((f) => at({ clientX: f.x, clientY: f.y }));
    const under = free().items.findLast((it) => holds(it, ...a) && holds(it, ...b));
    const near = now && Math.hypot((a[0] + b[0]) / 2 - now.x, (a[1] + b[1]) / 2 - now.y) < Math.hypot(...halfOf(now)) + Math.hypot(a[0] - b[0], a[1] - b[1]) / 2;
    const it = near || !under ? now ?? g.next : under;
    if (it && it.id !== sel) select(it.id, { quiet: true });
  }
  stageBox.addEventListener('pointermove', (e) => {
    if (!g || !fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = mid();
    const [dx, dy] = [now.x - g.from.x, now.y - g.from.y];
    if (!g.on) {
      if (Math.hypot(dx, dy) < (e.pointerType === 'mouse' ? 3 : 6) && Math.abs(now.d - g.from.d) < 5) return;
      if (g.free && !g.from.d) return;
      if (g.next && !g.from.d) { select(g.next.id, { quiet: true }); g.it = copy(item()); g.photo = g.it.type === 'photo' ? copy(photoOf(g.it.src)) : null; }
      if (!g.it && !g.behind) return;
      const far = Math.hypot(dx, dy) || 1; // the first pixels told a move from a tap: the item does not jump over them
      Object.assign(g, { tap: null, next: null, from: { ...g.from, x: g.from.x + (dx / far) * Math.min(far, 6), y: g.from.y + (dy / far) * Math.min(far, 6) } });
      begin();
      return;
    }
    const u = W / w0;
    const k = g.from.d && now.d ? now.d / g.from.d : 1;
    if (g.behind || g.inside) {
      const n = g.behind ? 0 : g.it.src;
      const s = g.behind ? BEHIND : slotOfItem(g.it);
      const p = k === 1 ? g.photo : zoomed(g.photo, s, Math.min(EDIT_ZOOM, g.photo.zoom * k));
      project.photos[n] = moved(p, s, dx * u, dy * u);
      if (!g.behind) $('[data-zoom]').value = String(Math.round(project.photos[n].zoom * 100));
    } else if (g.grip) grip(now, u);
    else {
      let it = sizedBy(g.it, k);
      if (g.from.d && now.d) it.rot = snapTurn(g.it.rot + now.a - g.from.a);
      it.x = g.it.x + dx * u;
      it.y = g.it.y + dy * u;
      const s = snap(it, halfOf(it), 6 * u);
      it = settle({ ...it, x: s.x, y: s.y });
      lines({ ...(s.lines.x !== undefined && Math.abs(it.x - s.x) < 0.1 ? { x: s.lines.x } : {}), ...(s.lines.y !== undefined && Math.abs(it.y - s.y) < 0.1 ? { y: s.lines.y } : {}) });
      moveTo(it);
    }
    draw();
  });
  /** The item moved by the customer. A photo that leaves its place leaves the layout too. */
  function moveTo(it) {
    if (it.type === 'photo') handmade = true;
    const next = withItem(free(), it);
    setFree(it.type === 'photo' && next.layout !== 'free' ? { ...next, layout: 'free' } : next);
  }
  function sizedBy(it, k) {
    if (k === 1) return { ...it };
    if (it.type === 'text') return { ...it, size: r2(clamp(it.size * k, ...TEXT_SIZE)) };
    const [lo, hi] = widthsOf(it);
    if (it.type === 'photo') { const q = clamp(k, lo / Math.min(it.w, it.h), hi / Math.max(it.w, it.h)); return { ...it, w: r2(it.w * q), h: r2(it.h * q) }; }
    const w = r2(clamp(it.w * k, lo, hi));
    return { ...it, w, h: r2(w * ratioOf(it)) };
  }
  /** The corner: size and turn together. The sides of a photo: its proportions. */
  function grip(now, u) {
    const { it } = g;
    const r = poster.getBoundingClientRect();
    const [cx, cy] = [r.left + it.x / u, r.top + it.y / u];
    if (g.grip === 'c') {
      const a = Math.atan2(g.from.y - cy, g.from.x - cx);
      const b = Math.atan2(now.y - cy, now.x - cx);
      const k = Math.hypot(now.x - cx, now.y - cy) / Math.max(8, Math.hypot(g.from.x - cx, g.from.y - cy));
      moveTo(settle({ ...sizedBy(it, k), rot: snapTurn(it.rot + ((b - a) * 180) / Math.PI) }));
      return;
    }
    const a = (it.rot * Math.PI) / 180;
    const [dx, dy] = [(now.x - g.from.x) * u, (now.y - g.from.y) * u];
    const wide = g.grip === 'e';
    const add = wide ? dx * Math.cos(a) + dy * Math.sin(a) : dy * Math.cos(a) - dx * Math.sin(a);
    const key = wide ? 'w' : 'h';
    const size = clamp(it[key] + add, ...PHOTO_SIZE);
    const half = (size - it[key]) / 2;
    moveTo({ ...it, [key]: r2(size), x: r2(it.x + half * (wide ? Math.cos(a) : -Math.sin(a))), y: r2(it.y + half * (wide ? Math.sin(a) : Math.cos(a))) });
  }
  const letGo = (e) => {
    if (!fingers.delete(e.pointerId) || !g) return;
    if (fingers.size) { grab(); return; }
    const { on, tap: tapped } = g;
    const behind = g.behind;
    g = null;
    lines();
    stageBox.classList.remove('is-moving');
    if (on) {
      stage.release();
      changed();
      if (!behind && item()?.type === 'photo') sync();
      return;
    }
    if (tapped && e.type === 'pointerup') tap(tapped, e.timeStamp);
  };
  stageBox.addEventListener('pointerup', letGo);
  stageBox.addEventListener('pointercancel', letGo);
  function tap({ top, was, at: down }, when) {
    const twice = top && last.id === top.id && down - last.at < 380;
    last = { id: top?.id ?? null, at: when };
    if (!top) return select(null);
    if (top.id !== sel) select(top.id);
    else refresh();
    if (top.type === 'photo' && (!photoOf(top.src) || twice)) { last.id = null; pick(top.src); }
    else if (top.type === 'text' && (twice || was === top.id)) area.focus({ preventScroll: true });
  }
  stageBox.addEventListener('wheel', (e) => {
    if (review) return;
    const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.008 : 0.0015));
    const it = item();
    if (it) {
      e.preventDefault();
      if (it.type === 'photo' && inside && photoOf(it.src)) zoomPhoto(it.src, photoOf(it.src).zoom * k);
      else if (e.altKey) change('turn', (x) => ({ ...x, rot: turn(x.rot + Math.sign(e.deltaY) * 2) }));
      else { keep(`size${it.id}`); moveTo(settle(sizedBy(it, k))); changed(); }
    } else if (tab === 'bg' && photoOf(0)) { e.preventDefault(); zoomPhoto(0, photoOf(0).zoom * k); }
  }, { passive: false });
  function zoomPhoto(n, z) {
    if (!photoOf(n)) return;
    keep(`zoom${n}`);
    project.photos[n] = zoomed(photoOf(n), slotAt(n), Math.min(EDIT_ZOOM, z));
    changed();
  }
  // With a keyboard: Tab goes from one thing to the next, the arrows move it.
  root.addEventListener('keydown', (e) => {
    const field = e.target.closest('input, textarea');
    if ((e.ctrlKey || e.metaKey) && !field && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) step(future, past, F.redone); else step(past, future, t.undone); return; }
    if (e.key === 'Escape' && sel && !review) { e.preventDefault(); e.stopPropagation(); const id = sel; select(null); $(`[data-spot="${id}"]`)?.focus({ preventScroll: true }); return; }
    if (field || !item() || !e.target.closest('[data-stage]')) return;
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const far = e.shiftKey ? 12 : 3;
    const it = item();
    if (by) {
      e.preventDefault();
      if (inside && it.type === 'photo' && photoOf(it.src)) { keep(`move${it.id}`); project.photos[it.src] = moved(photoOf(it.src), slotOfItem(it), by[0] * far, by[1] * far); changed(); }
      else { keep(`move${it.id}`); moveTo(settle({ ...it, x: r2(it.x + by[0] * far), y: r2(it.y + by[1] * far) })); changed(); }
    } else if (e.key === '+' || e.key === '=' || e.key === '-') {
      const k = e.key === '-' ? 1 / 1.06 : 1.06;
      if (inside && it.type === 'photo') zoomPhoto(it.src, (photoOf(it.src)?.zoom ?? 1) * k); else { keep(`size${it.id}`); moveTo(settle(sizedBy(it, k))); changed(); }
    } else if (e.key === '<' || e.key === '>') change('turn', (x) => ({ ...x, rot: turn(x.rot + (e.key === '<' ? -2 : 2)) }));
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); act('bin'); }
  });
  stageBox.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  stageBox.addEventListener('drop', (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    const it = hit(e);
    addFiles(e.dataTransfer.files, it?.type === 'photo' ? it.src : null);
  });

  // ---------------------------------------------------------------- choosing
  function select(id, { quiet = false } = {}) {
    const was = item();
    const it = id ? itemOf(free(), id) : null;
    if (was && was.id !== id && was.type === 'text' && !was.text.trim()) setFree(removeItem(free(), was.id)); // left empty: gone
    if (id !== sel) inking = false;
    sel = it ? id : null;
    // In a layout the photo is what one moves; free, it is the frame.
    if (!was || was.id !== id) inside = it?.type === 'photo' && free().layout !== 'free' && !!photoOf(it.src);
    if (it?.type === 'photo') tab = 'photos';
    else if (it?.type === 'text') tab = 'text';
    else if (it?.type === 'sticker' && tab !== 'emojis') tab = 'stickers';
    else if (it?.type === 'emoji' && tab !== 'stickers') tab = 'emojis';
    draw();
    if (!quiet) { refresh(); warm(); } else paintSel();
  }
  let warmTimer = 0;
  /** What is around the chosen item is drawn ahead: it follows the finger from the first touch. */
  function warm() {
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => { if (!dead && !g && item()) stage.warm(sel, { project, images }); }, 200);
  }
  function act(what) {
    const it = item();
    if (!it) return;
    if (what === 'colour') {
      if (it.type === 'text') { $('[data-view="write"] .fe__inks').scrollIntoView({ block: 'nearest' }); return; }
      inking = !inking;
      return refresh();
    }
    if (what === 'bin') {
      keep();
      const list = free().items;
      setFree(removeItem(free(), it.id));
      if (it.type === 'photo') delete project.photos[it.src];
      sel = null;
      inside = false;
      changed();
      if (list.length) say(F.removed);
      return;
    }
    if (what === 'copy') {
      const src = it.type === 'photo' ? nextSlot(free()) : null;
      if (it.type === 'photo' && !src) return say(fill(F.maxPhotos, { n: MAX_PHOTOS }));
      if (free().items.length >= MAX_ITEMS) return say(fill(F.maxItems, { n: MAX_ITEMS }));
      keep();
      const { id: _, z: __, ...rest } = it;
      const out = addItem(it.type === 'photo' ? { ...free(), layout: 'free' } : free(), { ...rest, x: it.x + 18, y: it.y + 18, ...(src ? { src } : {}) });
      setFree(withItem(out.free, settle(itemOf(out.free, out.id))));
      if (src && photoOf(it.src)) project.photos[src] = copy(photoOf(it.src));
      select(out.id);
      changed();
      sync();
      return;
    }
    const next = restack(free(), it.id, what === 'front' ? 1 : -1, halfOf);
    if (next === free()) return say(what === 'front' ? F.isFront : F.isBehind);
    keep();
    setFree(next);
    changed();
  }
  /** Something new, in the middle of the page and chosen. */
  function put(thing) {
    if (free().items.length >= MAX_ITEMS) return say(fill(F.maxItems, { n: MAX_ITEMS }));
    keep();
    // Not exactly over the last one added there.
    let off = 0;
    while (off < 96 && free().items.some((x) => x.type !== 'photo' && Math.hypot(x.x - W / 2 - off, x.y - H / 2 - off) < 12)) off += 16;
    const out = addItem(free(), { x: W / 2 + off, y: H / 2 + off, rot: 0, ...thing });
    setFree(out.free);
    select(out.id, { quiet: true });
    changed();
    return out.id;
  }

  // ---------------------------------------------------------------- the panels
  const screen = () => {
    if (review) return 'review';
    const it = item();
    if (it?.type === 'photo') return 'photo';
    if (it?.type === 'text') return 'write';
    if (inking && it && isTintable(it)) return 'ink';
    return tab;
  };
  let screenWas = '';
  function refresh() {
    if (dead) return;
    const now = screen();
    const focusIn = sheet.contains(document.activeElement);
    $$('[data-view]').forEach((v) => { v.hidden = v.dataset.view !== now; });
    root.dataset.screen = now;
    $('[data-undo]').setAttribute('aria-disabled', String(!past.length));
    $('[data-redo]').setAttribute('aria-disabled', String(!future.length));
    $('[data-finish]').textContent = review ? F.edit : F.finish;
    $('.fe__tabs').hidden = review;
    $$('[data-tab]').forEach((b) => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    paintSpots();
    const it = item();
    $('[data-do="colour"]').hidden = !it || !isTintable(it);
    ({ photos: paintPhotos, photo: paintPhoto, text: paintTexts, write: paintWrite, ink: paintInk, stickers: paintLib, emojis: paintEmojis, bg: paintBgs, review: paintReview })[now]?.();
    if (screenWas !== now) {
      sheet.scrollTop = 0;
      if (focusIn && !document.activeElement?.offsetParent) sheet.focus({ preventScroll: true });
      screenWas = now;
      layout();
    }
    paintSel();
  }
  const nameOf = (it) => (it.type === 'photo' ? `${fill(t.slot, { n: photosOf(free()).indexOf(it) + 1 })}${photoOf(it.src) ? '' : `, ${t.empty}`}` : it.type === 'text' ? `${F.text} : ${it.text.trim() || F.textPh}` : it.type === 'emoji' ? F.tabs.emojis : F.cats[stickerOf(it.src)?.cat] ?? F.tabs.stickers);
  function paintSpots() {
    const box = $('[data-spots]');
    const key = free().items.map((x) => x.id).join();
    if (box.dataset.key !== key) {
      const had = box.contains(document.activeElement) ? document.activeElement.dataset.spot : '';
      box.dataset.key = key;
      box.innerHTML = free().items.map((x) => `<button type="button" class="fe__spot" data-spot="${x.id}"></button>`).join('');
      if (had) box.querySelector(`[data-spot="${had}"]`)?.focus({ preventScroll: true });
    }
    for (const it of free().items) {
      const b = box.querySelector(`[data-spot="${it.id}"]`);
      b.setAttribute('aria-pressed', String(it.id === sel));
      b.setAttribute('aria-label', nameOf(it) + (it.id === sel ? `, ${F.keys}` : ''));
      b.style.left = `${(it.x / W) * 100}%`;
      b.style.top = `${(it.y / H) * 100}%`;
    }
  }
  const press = (name, value) => $$(`[data-${name}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(`data-${name}`) === String(value))));

  const shapeTiles = SHAPES.map((s) => { const p = sampleShape(s); return `<button type="button" data-shape="${s}"><svg viewBox="-54 -64 108 128" width="29" height="34" aria-hidden="true">${p.paper ? `<path d="${p.paper}" class="fe__paper"/>` : ''}<path d="${p.clip}" class="fe__ph"/></svg><span>${esc(F.shapes[s])}</span></button>`; }).join('');
  $$('[data-shapes]').forEach((b) => { b.innerHTML = shapeTiles; });
  $('[data-layouts]').innerHTML = Object.keys(LAYOUT_PICS).map((k) => `<button type="button" data-layout="${k}"><svg viewBox="0 0 30 32" width="30" height="32" aria-hidden="true" class="fe__ph">${LAYOUT_PICS[k]}</svg><span>${esc(F.layouts[k])}</span></button>`).join('');

  function paintPhotos() {
    const list = photosOf(free());
    const empty = missing().length;
    const b = $('[data-add]');
    b.querySelector('span').textContent = adding ? `${t.adding}${adding.count > 1 ? ` ${adding.done}/${adding.count}` : ''}` : t.add;
    b.setAttribute('aria-disabled', String(!!adding));
    $('[data-photos-h]').textContent = empty && list.length > empty ? plural(F.emptyLeft, empty, lang) : empty ? F.photosHint : F.photosDone;
    const box = $('[data-tray]');
    const { tray } = project;
    box.hidden = !tray.length;
    const ids = tray.map((p) => p.id).join();
    if (box.dataset.ids !== ids) {
      box.dataset.ids = ids;
      box.replaceChildren(...tray.map((p) => Object.assign(document.createElement('button'), { type: 'button' })));
      tray.forEach((p, i) => { box.children[i].dataset.pick = p.id; });
    }
    tray.forEach((p, i) => {
      const el = box.children[i];
      const pic = thumbs.get(p.id);
      if (pic && el.firstChild !== pic) el.replaceChildren(pic);
      const used = list.findIndex((x) => photoOf(x.src)?.id === p.id);
      el.classList.toggle('is-used', used >= 0);
      el.setAttribute('aria-label', used >= 0 ? fill(t.inSpot, { n: used + 1 }) : t.use);
    });
    const can = layoutsFor(list.length);
    $$('[data-layout]').forEach((x) => { x.hidden = !can.includes(x.dataset.layout); });
    press('layout', free().layout);
    const shapes = new Set(list.map((x) => x.shape));
    $$('[data-shapes="all"] [data-shape]').forEach((x) => x.setAttribute('aria-pressed', String(shapes.size === 1 && shapes.has(x.dataset.shape))));
  }
  function paintPhoto() {
    const it = item();
    const p = photoOf(it.src);
    press('inside', Number(inside));
    $('.fe__seg').hidden = !p;
    $('[data-zoomrow]').hidden = !p;
    $('[data-change] span').textContent = p ? t.change : F.choose;
    ['quarter', 'bw'].forEach((k) => { $(`[data-${k}]`).hidden = !p; });
    if (p) { $('[data-zoom]').value = String(Math.round(place(p, slotOfItem(it)).zoom * 100)); $('[data-bw]').setAttribute('aria-pressed', String(p.bw === true)); }
    const warn = $('[data-warn]');
    warn.hidden = !soft(it.src);
    warn.querySelector('span').textContent = fill(F.quality, { size: project.size.toUpperCase() });
    $$('[data-shapes="one"] [data-shape]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.shape === it.shape)));
    const near = Object.keys(FORMATS).find((k) => Math.abs(it.w / it.h - FORMATS[k]) < 0.02);
    press('format', near ?? '-');
  }
  function paintTexts() {
    $('[data-texts]').innerHTML = textsOf(free()).map((x) => `<button type="button" data-goto="${x.id}" dir="auto" style="font-family:${FAMILY[x.font].replace(/"/g, '&quot;')}">${splitText(x.text.trim().replace(/\n/g, ' ') || F.textPh).map((c) => (c.code ? `<img src="${emojiUrl(c.code)}" alt="${esc(c.raw)}" width="20" height="20" />` : esc(c.text))).join('')}</button>`).join('');
  }
  /** The names of the writing styles are written in them: loaded once they are seen. */
  let fonts = null;
  const paintInk = () => press('ink', item()?.ink);
  function paintWrite() {
    fonts ??= Promise.all(FREE_FONTS.map(loadMessageFont)).catch(() => { fonts = null; });
    const it = item();
    if (area.value !== it.text && document.activeElement !== area) area.value = it.text;
    press('font', it.font);
    paintInk();
    $('[data-size-t]').value = String(Math.round(it.size));
    $('[data-strip]').setAttribute('aria-pressed', String(it.tag === true));
  }
  function paintLib() {
    press('cat', category);
    const box = $('[data-lib]');
    if (box.dataset.cat === category) return;
    box.dataset.cat = category;
    box.scrollTop = 0;
    box.innerHTML = LIBRARY.filter((s) => s.cat === category).map((s, i) => `<button type="button" data-sticker="${s.id}" aria-label="${esc(F.cats[category])} ${i + 1}"><img src="${stickerThumb(s.id)}" alt="" loading="lazy" decoding="async" width="${s.w}" height="${s.h}" draggable="false" /></button>`).join('');
  }
  let dictionary = null;
  const plain = (s) => s.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f]/g, '').trim();
  async function paintEmojis() {
    press('group', find.value.trim() ? '' : group);
    press('tone', tone);
    const q = plain(find.value);
    const key = `${q}|${group}|${tone}`;
    const box = $('[data-emo]');
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    let list;
    if (q) {
      dictionary ??= (await WORDS[words]()).default;
      if (box.dataset.key !== key) return;
      const parts = q.split(/\s+/);
      const all = GROUPS.flatMap(emojisOf);
      const score = ({ code }) => { const w = ` ${dictionary[code] ?? ''} `; return parts.every((p) => w.includes(` ${p}`)) ? (parts.every((p) => w.includes(` ${p} `)) ? 2 : 1) : 0; };
      list = all.map((e) => [e, score(e)]).filter(([, s]) => s).sort((a, b) => b[1] - a[1]).slice(0, 120).map(([e]) => e);
    } else list = emojisOf(group);
    const cell = (code) => `<button type="button" data-emoji="${code}" aria-label="${esc(charOf(code))}"><img src="${emojiUrl(code)}" alt="" loading="lazy" decoding="async" width="32" height="32" draggable="false" /></button>`;
    box.scrollTop = 0;
    const own = !q && group === GROUPS[0] ? recent : [];
    box.innerHTML = list.length ? [...own, ...list.map((e) => (e.tones && tone ? toned(e.code, tone) : e.code)).filter((c) => !own.includes(c))].map(cell).join('') : `<p class="fe__sub">${esc(F.noEmoji)}</p>`;
  }
  const swatches = new Map();
  function paintBgs() {
    press('bgtype', bgType);
    const { bg } = free();
    const isPhoto = bgType === 'photo';
    $('[data-sw]').hidden = isPhoto;
    $('[data-bgphoto]').hidden = !isPhoto;
    if (isPhoto) {
      const p = photoOf(0);
      $('[data-bgadd] span').textContent = p ? F.bgChange : F.bgAdd;
      $('[data-bgset]').hidden = !p;
      if (p) {
        $('[data-bgshow]').value = String(Math.round(p.show * 100));
        $('[data-bgzoom]').value = String(Math.round(p.zoom * 100));
        $('[data-bghint]').textContent = isStrong(p) && soft(0) ? F.bgSoft : F.bgHint;
      }
      return;
    }
    const box = $('[data-sw]');
    if (box.dataset.type !== bgType) {
      box.dataset.type = bgType;
      const list = BACKGROUNDS.filter((b) => b.type === bgType);
      box.innerHTML = list.map((b, i) => `<button type="button" data-bg="${b.value}" aria-label="${esc(F.bgs[bgType])} ${i + 1}"></button>`).join('') + (bgType === 'color' ? `<label class="fe__any" aria-label="${esc(F.anyColour)}">${icon('plus', 18)}<input type="color" data-any="bg" value="#E8CFC6" /></label>` : '');
      list.forEach((b, i) => {
        const el = box.children[i];
        if (b.type === 'color') { el.style.background = b.value; return; }
        if (b.type === 'texture') { el.style.background = `${b.tone} url(/backgrounds/${b.value}-s.webp) center / cover`; return; }
        // The same drawing as on the page, seen closer.
        const key = b.value;
        const paint = () => {
          const c = swatches.get(key) ?? canvasOf(120, 120);
          const x = c.getContext('2d');
          const k = b.type === 'gradient' ? [120 / W, 120 / H] : [0.72, 0.72];
          x.setTransform(k[0], 0, 0, k[1], b.type === 'gradient' ? 0 : 60 - (W / 2) * k[0], b.type === 'gradient' ? 0 : 60 - (H / 2) * k[1]);
          let waits = false;
          paintBg(x, b, (file, ink) => { const img = stage.art.bg(file, ink); waits ||= !img; return img; });
          swatches.set(key, c);
          el.replaceChildren(c);
          if (waits) setTimeout(() => { if (!dead && el.isConnected) paint(); }, 250);
        };
        paint();
      });
    }
    press('bg', bg.type === bgType ? bg.value : '-');
  }
  function paintReview() {
    const size = project.size.toUpperCase();
    $$('[data-size]').forEach((b) => {
      const s = b.dataset.size;
      b.setAttribute('aria-pressed', String(s === project.size));
      b.querySelector('b').textContent = [`\u2066${s.toUpperCase()}\u2069`, sizeText(s)].filter(Boolean).join(' · ');
      b.querySelector('span').textContent = fill(t.framed, { cm: `\u2066${frameText(s)}\u2069` });
    });
    const list = photosOf(free());
    const low = list.filter((x) => soft(x.src));
    const first = textsOf(free())[0];
    const rows = [
      { ok: 1, text: fill(t.cPhotos, { n: list.length - missing().length, total: list.length }) },
      !writtenText(project) ? { ok: 0, text: F.cNone, fix: 'tab:text', label: t.addOne } : examplesLeft(free()) ? { ok: 0, text: F.cExamples, fix: first ? `item:${first.id}` : 'tab:text', label: t.edit } : { ok: 1, text: F.cTexts },
      low.length ? { ok: -1, text: low.length === 1 ? fill(t.cSoft, { n: list.indexOf(low[0]) + 1, size }) : plural(t.cSoftN, low.length, lang, { size }), fix: `item:${low[0].id}`, label: t.fix } : { ok: 1, text: fill(t.cGood, { size }) },
      ...(isStrong(photoOf(0)) && soft(0) ? [{ ok: -1, text: F.bgSoft, fix: 'tab:bg', label: t.fix }] : []),
      ...extras().map((text) => ({ ok: 1, text })),
    ];
    $('[data-checks]').innerHTML = rows.map((r) => `<li><i class="${r.ok > 0 ? 'is-ok' : r.ok < 0 ? 'is-bad' : ''}" aria-hidden="true">${r.ok > 0 ? '✓' : r.ok < 0 ? '!' : '–'}</i><span>${esc(r.text)}</span>${r.fix ? `<button type="button" class="fe__link" data-fix="${r.fix}">${esc(r.label)}</button>` : ''}</li>`).join('');
    if (cta) {
      const b = $('[data-buy]');
      const { text, disabled = false } = cta();
      b.textContent = text;
      b.disabled = disabled || pending > 0;
    }
  }
  function finish() {
    if (review) { review = false; return refresh(); }
    if (item()?.type === 'text') select(null, { quiet: true });
    if (adding) return;
    if (!photosOf(free()).length) { tab = 'photos'; select(null); return say(t.addFirst); }
    if (missing().length) return focusMissing();
    sel = null;
    review = true;
    say('');
    draw();
    refresh();
  }
  function focusMissing() {
    review = false;
    const it = photosOf(free()).find((p) => !photoOf(p.src));
    if (!it) return;
    select(it.id);
    say(plural(F.fillOrRemove, missing().length, lang), 4500);
  }

  // ---------------------------------------------------------------- photos in
  let into = null; // the place a chosen photo goes to
  const pick = (n = null) => { if (adding) return; into = n; input.multiple = n === null; input.value = ''; input.click(); };
  const kindOf = (list) => [...list].filter((f) => /^image\//.test(f.type) || !f.type || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
  async function take(file, max) {
    const w = await workingCopy(file, { max });
    const kept = await files.put(file, { w: w.w, h: w.h });
    const p = { id: kept.id, name: kept.name ?? file.name ?? '', w: kept.w ?? w.w, h: kept.h ?? w.h };
    thumb(p.id, w.img);
    copies.set(p.id, { img: w.img, grey: null, max, full: Math.max(w.w, w.h) <= max });
    return p;
  }
  async function addFiles(list, where = null) {
    const todo = kindOf(list).slice(0, Math.max(0, MAX_TRAY - project.tray.length));
    if (adding || !list.length) return;
    if (!todo.length) return say(fill(t.trayFull, { n: MAX_TRAY }), 4000);
    adding = { done: 0, count: todo.length };
    refresh();
    const came = [];
    let bad = '';
    for (const file of todo) {
      try { came.push(await take(file, todo.length > 8 ? 900 : 1200)); } catch (err) { bad ||= err?.code === 'storage' ? t.storage : fill(t.badFile, { name: file.name }); }
      if (dead) return;
      adding.done++;
      refresh();
    }
    adding = null;
    if (!came.length) { refresh(); return say(bad, 6000); }
    keep();
    project.tray.push(...came);
    const rest = placeThem(came, where);
    say(bad || (rest ? plural(F.notPlaced, rest, lang) : where !== null ? '' : plural(t.placed, came.length, lang)), bad || rest ? 6000 : 2600);
    changed();
    sync();
  }
  /** Puts photos in the empty places first (the shapes that fit best), then in new frames. Returns how many had no room. */
  function placeThem(came, where = null) {
    let left = [...came];
    if (where !== null && slotAt(where)) { const p = left.shift(); project.photos[where] = fresh(p, photoOf(where)?.bw); const it = item(); if (it?.src === where && free().layout !== 'free') inside = true; }
    const one = { ...project, tray: left, photos: Object.fromEntries(Object.entries(project.photos).map(([n, p]) => [n, { ...p, id: `used ${n}` }])) };
    const { photos, placed: done } = autoFill(one, placed());
    done.forEach((n) => { project.photos[n] = photos[n]; left = left.filter((p) => p.id !== photos[n].id); });
    const extra = Math.min(left.length, MAX_PHOTOS - photosOf(free()).length);
    const tidy = extra > 1 && !handmade && free().layout === 'free';
    while (left.length) {
      const ratio = clamp(left[0].w / left[0].h, 0.7, 1.45);
      const size = Math.sqrt(210 * 262);
      const [w, h] = [r2(size * Math.sqrt(ratio)), r2(size / Math.sqrt(ratio))];
      const out = addPhoto(free(), { w, h, ...(free().layout === 'free' ? roomFor(w, h) : {}), rot: free().layout === 'free' ? [-4, 3, -2, 5, -5, 2][photosOf(free()).length % 6] : 0 });
      if (!out.id) break;
      setFree(out.free);
      project.photos[out.src] = fresh(left.shift());
      if (came.length === 1 && free().layout === 'free') { sel = out.id; inside = false; tab = 'photos'; }
    }
    if (tidy) setFree(withLayout(free(), 'tilt')); // many more photos than frames: all of them side by side
    return left.length;
  }
  /** Where a new frame hides the least of the other photos. */
  function roomFor(w, h) {
    const others = photosOf(free());
    let best = null;
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 10; j++) {
      const [x, y] = [w / 2 + 20 + (i / 8) * Math.max(0, W - w - 40), h / 2 + 20 + (j / 10) * Math.max(0, H - h - 40)];
      const over = others.reduce((n, o) => n + Math.max(0, Math.min(x + w / 2, o.x + o.w / 2) - Math.max(x - w / 2, o.x - o.w / 2)) * Math.max(0, Math.min(y + h / 2, o.y + o.h / 2) - Math.max(y - h / 2, o.y - o.h / 2)), 0);
      const cost = over + Math.hypot(x - W / 2, y - H / 2) * 12; // as close to the middle as it can
      if (!best || cost < best.cost) best = { cost, x: r2(x), y: r2(y) };
    }
    return { x: best.x, y: best.y };
  }
  input.addEventListener('change', () => addFiles(input.files, into));
  bgInput.addEventListener('change', async () => {
    const [file] = kindOf(bgInput.files);
    if (!file || adding) return;
    adding = { done: 0, count: 1 };
    try {
      const p = await take(file, 1500);
      if (dead) return;
      keep();
      project.photos[0] = { ...fresh(p), show: photoOf(0)?.show ?? SHOW[2] };
      photoBehind(true);
      adding = null;
      changed();
      sync();
    } catch (err) { adding = null; say(err?.code === 'storage' ? t.storage : fill(t.badFile, { name: file.name }), 6000); }
  });

  /** Another starting design: the photos already added go into it. */
  function start(id) {
    const mine = photosOf(free()).map((p) => photoOf(p.src)).filter(Boolean);
    keep();
    const next = id ? startOf(id, lang) : { layout: 'free', shape: 'straight', bg: { type: 'color', value: '#FAF5EA' }, items: [] };
    const back0 = photoOf(0);
    project.photos = back0 ? { 0: back0 } : {};
    setFree(next);
    if (back0) photoBehind(true);
    handmade = false;
    if (!back0) bgType = next.bg.type;
    sel = null;
    inside = false;
    photosOf(free()).forEach((p, i) => { if (mine[i]) project.photos[p.src] = fresh(mine[i], mine[i].bw); });
    whole();
    if (!mine.length) tab = 'photos';
    say(mine.length ? F.started : F.startPhotos, 3600);
    changed();
    sync();
  }

  // ---------------------------------------------------------------- texts
  async function setFont(font) {
    try { await loadMessageFont(font); } catch { return say(t.offline, 4000); }
    if (!dead) change('', (x) => ({ ...x, font }));
  }
  area.addEventListener('input', () => {
    const it = item();
    if (it?.type !== 'text') return;
    const text = cleanFree(area.value);
    if (text !== area.value && !/[\u200d\ufe0f]$/.test(area.value)) { const end = area.selectionStart - (area.value.length - text.length); area.value = text; area.setSelectionRange(Math.max(0, end), Math.max(0, end)); }
    change('text', (x) => ({ ...x, text }));
    if (typing) layout();
  });
  function addText() {
    const bare = inkOn(toneOf(free().bg));
    const over = free().items.some((x) => x.type === 'photo' && holds(x, W / 2, H / 2));
    const id = put({ type: 'text', text: '', font: 'handwritten', ink: bare, size: 40, ...(over ? { tag: true } : {}) });
    if (id) { loadMessageFont('handwritten').then(draw, () => {}); area.value = ''; area.focus({ preventScroll: true }); }
  }
  let findTimer = 0;
  find.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(paintEmojis, 120); });
  // While the phone's keyboard is open, the page and the field share what is left of the screen.
  const vv = globalThis.visualViewport;
  function fitKeyboard() {
    const on = document.activeElement === area ? 'text' : document.activeElement === find ? 'find' : '';
    const now = on && vv && innerHeight - vv.height > 140 ? on : '';
    if (now !== typing) { typing = now; if (now) root.dataset.typing = now; else delete root.dataset.typing; }
    root.style.setProperty('--vh', typing ? `${vv.height}px` : '');
    root.style.setProperty('--vt', typing ? `${vv.offsetTop}px` : '');
    layout();
  }
  vv?.addEventListener('resize', fitKeyboard);
  vv?.addEventListener('scroll', fitKeyboard);
  root.addEventListener('focusin', () => setTimeout(fitKeyboard, 60));
  root.addEventListener('focusout', () => setTimeout(fitKeyboard));
  root.addEventListener('mousedown', (e) => { if (e.target.closest('[data-font], [data-ink]')) e.preventDefault(); }); // the keyboard stays

  // ---------------------------------------------------------------- buttons
  /** One background at a time: a photo takes the place of a colour or a pattern, and the other way round. */
  function setBg(bg) { keep(bg.type === 'color' ? 'bg' : ''); delete project.photos[0]; setFree(withBackground(free(), bg, halfOf)); changed(); }
  const photoBehind = (on) => setFree(withBackground(free(), withPhotoBg(free().bg, on), halfOf));
  function ink(c, key = '') { change(key, (x) => ({ ...x, ink: c.toUpperCase() })); }
  root.addEventListener('input', (e) => {
    const d = e.target.dataset;
    const v = Number(e.target.value) / 100;
    if ('zoom' in d && item()) zoomPhoto(item().src, v);
    else if ('sizeT' in d) change('size', (x) => ({ ...x, size: v * 100 }));
    else if ('bgzoom' in d) zoomPhoto(0, v);
    else if ('bgshow' in d && photoOf(0)) { keep('show'); project.photos[0] = { ...photoOf(0), show: v }; changed(); }
    else if (d.any === 'bg') setBg({ type: 'color', value: e.target.value.toUpperCase() });
    else if (d.any) ink(e.target.value, 'ink');
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    const d = b.dataset;
    if (d.tab) { if (d.tab === tab && sel && d.tab !== 'text' && d.tab !== 'photos') return; tab = d.tab; select(null); }
    else if (d.spot) { if (e.detail === 0) select(d.spot); }
    else if (d.do) act(d.do);
    else if ('undo' in d) step(past, future, t.undone);
    else if ('redo' in d) step(future, past, F.redone);
    else if ('finish' in d) finish();
    else if ('add' in d) pick();
    else if (d.pick) {
      const it = photosOf(free()).find((x) => photoOf(x.src)?.id === d.pick);
      if (it) return select(it.id);
      keep();
      if (placeThem([project.tray.find((p) => p.id === d.pick)])) say(fill(F.maxPhotos, { n: MAX_PHOTOS }));
      changed();
      sync();
    } else if (d.layout) { keep(); setFree(withLayout(free(), d.layout)); changed(); sync(); }
    else if (d.shape) {
      const all = b.parentElement.dataset.shapes === 'all';
      keep();
      setFree({ ...free(), ...(all ? { shape: d.shape } : {}), items: free().items.map((x) => (x.type === 'photo' && (all || x.id === sel) ? { ...x, shape: d.shape } : x)) });
      changed();
    } else if (d.inside) { inside = d.inside === '1'; draw(); refresh(); if (inside) say(F.insideHint); }
    else if ('change' in d) pick(item().src);
    else if ('quarter' in d) { keep(); const { src } = item(); project.photos[src] = zoomed({ ...photoOf(src), rot: (photoOf(src).rot + 90) % 360, x: 0, y: 0 }, slotAt(src), photoOf(src).zoom); changed(); }
    else if ('bw' in d) { keep(); const { src } = item(); const { bw, ...p } = photoOf(src); project.photos[src] = bw ? p : { ...p, bw: true }; changed(); show(); }
    else if (d.format) { const it = item(); const s = Math.sqrt(it.w * it.h); const q = Math.sqrt(FORMATS[d.format]); keep(); moveTo(settle({ ...it, w: r2(s * q), h: r2(s / q) })); changed(); sync(); }
    else if ('done' in d) { area.blur(); select(null); }
    else if ('inked' in d) { inking = false; refresh(); }
    else if ('addtext' in d) addText();
    else if (d.goto) select(d.goto);
    else if (d.font) setFont(d.font);
    else if (d.ink) ink(d.ink);
    else if ('strip' in d) change('', ({ tag, ...x }) => (tag ? x : { ...x, tag: true }));
    else if (d.cat) { category = d.cat; refresh(); b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }
    else if (d.sticker) {
      const s = stickerOf(d.sticker);
      put({ type: 'sticker', src: d.sticker, w: s.size, h: r2(s.size * (s.h / s.w)), ...(s.tint ? { ink: inkOn(toneOf(free().bg)) } : {}) });
    } else if (d.group) { group = d.group; find.value = ''; refresh(); b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }
    else if ('tone' in d) { tone = d.tone; try { localStorage.setItem(`${RECENT}-tone`, tone); } catch {} refresh(); }
    else if (d.emoji) {
      recent = [d.emoji, ...recent.filter((c) => c !== d.emoji)].slice(0, 16);
      try { localStorage.setItem(RECENT, JSON.stringify(recent)); } catch {}
      put({ type: 'emoji', src: d.emoji, w: 84, h: 84 });
    } else if (d.bgtype) { bgType = d.bgtype; refresh(); }
    else if (d.bg) setBg({ type: bgType, value: d.bg });
    else if ('bgadd' in d) { bgInput.value = ''; bgInput.click(); }
    else if ('bgdel' in d) { keep(); delete project.photos[0]; photoBehind(false); changed(); sync(); }
    else if ('start' in d) start(d.start);
    else if (d.size) { if (d.size !== project.size) { keep(); project.size = d.size; changed(); } }
    else if (d.fix) { review = false; const [k, v] = d.fix.split(':'); if (k === 'item') select(v); else { tab = v; if (v === 'bg') bgType = 'photo'; select(null); } }
    else if ('buy' in d) onAdd();
    else if ('reset' in d) onReset();
  });
  root.addEventListener('change', (e) => { if (e.target.type === 'range' || e.target.type === 'color') lastKey = ''; if ('zoom' in e.target.dataset) sync(); });
  $$('[data-font]').forEach((b) => { b.style.fontFamily = FAMILY[b.dataset.font]; });
  sheet.tabIndex = -1;

  const api = {
    view,
    get project() { return project; },
    get busy() { return !!adding || pending > 0; },
    /** The photos still to be added, by their place: none of a page without photos is missing, one is. */
    get missing() { return photosOf(free()).length ? missing() : [1]; },
    /** Every chosen photo is really there (a lost or loading one must not go to print). */
    get ready() { return !adding && !pending && Object.keys(project.photos).every((n) => images.has(Number(n))); },
    focusMissing() { if (photosOf(free()).length) focusMissing(); else { review = false; tab = 'photos'; select(null); say(t.addFirst); } },
    snapshot: (height) => snapshot(view, project, images, height),
    /** Opens another project. `fresh`: a new start, with nothing to undo. */
    setProject(next, { fresh: clean = false } = {}) {
      if (clean) { past.length = 0; future.length = 0; } else keep();
      project = next;
      project.tray = trayOf(project);
      gone.clear();
      handmade = false;
      sel = null; inside = false; review = false;
      tab = Object.keys(project.photos).length ? 'photos' : 'starts';
      bgType = free().bg.type;
      loadFonts(view, project).then(draw, () => {});
      changed();
      return sync().then(openTray);
    },
    note: (text, { stay = false } = {}) => say(text, stay ? 8000 : 2800),
    setSaved(text, ok = true) { const el = $('[data-saved]'); el.textContent = ok ? F.saved : text; el.parentElement.classList.toggle('is-ok', ok); },
    refresh, select,
    destroy() {
      dead = true;
      resize.disconnect();
      vv?.removeEventListener('resize', fitKeyboard);
      vv?.removeEventListener('scroll', fitKeyboard);
      cancelAnimationFrame(frame);
      clearTimeout(sayTimer);
      clearTimeout(warmTimer);
      root.replaceChildren();
    },
  };

  const fontsIn = () => loadFonts(view, project).catch(() => say(t.offline, 6000));
  if (isNew) {
    // Nothing to work on yet: the picture of this design, the same as the page itself.
    waiting = true;
    canvas.style.background = `url("/gift/${view.id}/starts/page-${lang}.webp") center / 100% 100%`;
    const touched = new AbortController();
    const wake = () => {
      touched.abort();
      Promise.all([fontsIn(), stage.art.ready(free(), stage.k).catch(() => {})]).then(live);
    };
    ['pointerdown', 'keydown', 'focusin'].forEach((e) => root.addEventListener(e, wake, { capture: true, signal: touched.signal }));
  } else fontsIn().then(draw);
  resize.observe(stageBox);
  refresh();
  draw();
  sync().then(openTray);
  return api;
}
