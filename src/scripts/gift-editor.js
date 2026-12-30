// The photo gift editor: the shop's page and the admin's "Open in editor" mount
// the same one. It knows the design, the photos and the texts; where photos are
// kept (files), what is saved (onChange) and the buttons under it belong to the page.
import '../styles/gift-editor.css';
import { cleanMessage, cleanYear, emptySlots, isBlurry, moved, zoomed, MAX_ZOOM } from '../lib/gift.js';
import { FAMILY, Stage, loadFonts, loadMessageFont, messageLayout, snapshot, workingCopy } from '../lib/gift-draw.js';
import { fill, plural } from '../lib/format.js';

const IDEAS = ['Joyeux anniversaire !', 'Happy birthday', 'عيد ميلاد سعيد'];
const ACCEPT = 'image/jpeg,image/png,image/webp'; // iPhones turn HEIC photos into JPEG for this list
const I = {
  undo: '<path d="M8.5 5 4 9.5 8.5 14"/><path d="M4 9.5h9.5a6 6 0 0 1 0 12H10"/>',
  again: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 3.5v4.8h-4.8"/>',
  rotate: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 3.5v4.8h4.8"/>',
  swap: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><circle cx="8.7" cy="10" r="1.6"/><path d="m4 17 5-4 3.2 2.4L16 11l4.5 4.5"/>',
  bin: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
  loupe: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4M11 8.5v5M8.5 11h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4Z"/><path d="M12 10v4.2M12 16.9v.1"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const copy = (o) => JSON.parse(JSON.stringify(o));

/**
 * mountEditor(root, options) -> { project, missing, focusMissing, snapshot, setProject, note, destroy }
 *   view      loadView()'s answer        project   the project to open
 *   files     { get(id) -> Blob, put(file, { w, h }) -> { id, name } }
 *   t, lang   the strings (gift.ed)      sizeText  (size) -> "149 MAD"
 *   onChange  (project) after every change          onLost  a saved photo is gone
 *   keepLost  leave a photo that can't be opened in the project (the admin)
 */
export async function mountEditor(root, { view, project, files, t, lang, sizeText = () => '', onChange = () => {}, onLost = () => {}, keepLost = false, sizes = true }) {
  const slotOf = new Map(view.slots.map((s) => [s.n, s]));
  const order = [...slotOf.keys()].sort((a, b) => a - b);
  const msg = view.texts.message;
  const year = view.texts.year;
  const [vx, vy, vw, vh] = view.vb;
  const pxToUnit = vw / view.w; // the masks' pixels -> page units
  let selected = null;
  let tab = 'photos';
  let near = null;     // what the preview is zoomed on: 'photo' | 'message' | null
  let busy = 0;
  let dead = false;

  const tabs = ['photos', ...(msg ? ['message'] : []), ...(year ? ['year'] : []), ...(sizes ? ['size'] : [])];
  root.classList.add('ge');
  root.innerHTML = `
    <div class="ge__stage" data-stage>
      <div class="ge__paper" data-paper>
        <canvas data-canvas></canvas>
        <svg class="ge__marks" data-marks viewBox="${view.vb.join(' ')}" preserveAspectRatio="none" aria-hidden="true"></svg>
      </div>
      <button type="button" class="ge__loupe" data-near hidden>${icon('loupe')}<span></span></button>
    </div>
    <div class="ge__side">
      <div class="ge__bar">
        <p class="ge__count" data-count></p>
        <button type="button" class="ge__tool" data-undo disabled>${icon('undo')}<span>${esc(t.undo)}</span></button>
        <button type="button" class="ge__tool" data-reset>${icon('again')}<span>${esc(t.reset)}</span></button>
      </div>
      ${tabs.length > 1 ? `<div class="ge__tabs" role="tablist">${tabs.map((x) => `<button type="button" role="tab" id="ge-tab-${x}" aria-controls="ge-p-${x}" data-tab="${x}">${esc(t.tabs[x])}</button>`).join('')}</div>` : ''}
      <p class="ge__note" data-note role="status" hidden></p>
      <div class="ge__panel" id="ge-p-photos" role="tabpanel" aria-labelledby="ge-tab-photos" data-panel="photos">
        <div class="ge__strip" data-strip>${order.map((n) => `<button type="button" class="ge__chip" data-chip="${n}"><canvas width="96" height="96"></canvas><b>${n}</b></button>`).join('')}</div>
        <div class="ge__none" data-none>
          <button type="button" class="ge__add" data-add>${icon('plus')}<span></span></button>
          <p class="ge__hint" data-hint></p>
        </div>
        <div class="ge__edit" data-edit hidden>
          <p class="ge__warn" data-blurry hidden>${icon('alert')}<span>${esc(t.blurry)}</span><button type="button" data-replace>${esc(t.replace)}</button></p>
          <div class="ge__zoom">
            <button type="button" data-z="-1" aria-label="${esc(t.zoomOutA)}">${icon('minus')}</button>
            <input type="range" min="0" max="100" step="1" data-slider aria-label="${esc(t.zoom)}" />
            <button type="button" data-z="1" aria-label="${esc(t.zoomInA)}">${icon('plus')}</button>
          </div>
          <div class="ge__acts">
            <button type="button" class="ge__tool" data-rotate>${icon('rotate')}<span>${esc(t.rotate)}</span></button>
            <div class="ge__seg" role="group" aria-label="${esc(t.frame)}">
              <button type="button" data-fit="fill">${esc(t.fill)}</button><button type="button" data-fit="fit">${esc(t.fit)}</button>
            </div>
            <button type="button" class="ge__tool" data-replace>${icon('swap')}<span>${esc(t.replace)}</span></button>
            <button type="button" class="ge__tool" data-remove>${icon('bin')}<span>${esc(t.remove)}</span></button>
          </div>
          <p class="ge__hint" data-edit-hint></p>
        </div>
      </div>
      ${msg ? `<div class="ge__panel" id="ge-p-message" role="tabpanel" aria-labelledby="ge-tab-message" data-panel="message" hidden>
        <label class="ge__label" for="ge-msg">${esc(t.msg)} <small>${esc(t.optional)}</small><span class="ge__left" data-left></span></label>
        <textarea id="ge-msg" data-msg dir="auto" rows="3" maxlength="${msg.maxChars}" placeholder="${esc(t.msgPh)}" autocomplete="off" aria-describedby="ge-spell"></textarea>
        <div class="ge__ideas">${IDEAS.map((x) => `<button type="button" data-idea="${esc(x)}" dir="auto">${esc(x)}</button>`).join('')}</div>
        <div class="ge__row"><span class="ge__label">${esc(t.font)}</span>
          <div class="ge__seg" role="group" aria-label="${esc(t.font)}">${msg.fonts.map((f) => `<button type="button" data-font="${f}">${esc(t.fonts[f])}</button>`).join('')}</div></div>
        <div class="ge__row"><span class="ge__label">${esc(t.ink)}</span>
          <div class="ge__inks" role="group" aria-label="${esc(t.ink)}">${msg.inks.map((c, i) => `<button type="button" data-ink="${esc(c)}" style="--ink:${esc(c)}" aria-label="${esc(fill(t.inkN, { n: i + 1 }))}"></button>`).join('')}</div></div>
        <p class="ge__hint" id="ge-spell">${esc(t.spell)}</p>
      </div>` : ''}
      ${year ? `<div class="ge__panel" id="ge-p-year" role="tabpanel" aria-labelledby="ge-tab-year" data-panel="year" hidden>
        <label class="ge__label" for="ge-year">${esc(t.year)}</label>
        <input id="ge-year" class="ge__year" data-year inputmode="numeric" autocomplete="off" dir="ltr" maxlength="${year.maxChars}" placeholder="${esc(year.default)}" />
      </div>` : ''}
      ${sizes ? `<div class="ge__panel" id="ge-p-size" role="tabpanel" aria-labelledby="ge-tab-size" data-panel="size" hidden>
        <div class="ge__sizes" role="group" aria-label="${esc(t.size)}">${['a4', 'a3'].map((s) => `<button type="button" data-size="${s}"><b>${s.toUpperCase()}</b><span data-size-text></span></button>`).join('')}</div>
      </div>` : ''}
    </div>
    <input type="file" accept="${ACCEPT}" data-file hidden />`;

  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const stageBox = $('[data-stage]');
  const paper = $('[data-paper]');
  const marks = $('[data-marks]');
  const input = $('[data-file]');
  const slider = $('[data-slider]');
  const area = $('[data-msg]');
  const stage = new Stage($('[data-canvas]'), view);

  // ---------------------------------------------------------------- drawing
  const images = new Map(); // slot -> working copy (grey where the slot prints in black and white)
  const have = new Map();   // slot -> id of the photo it is, or is being loaded
  let frame = 0;
  const draw = () => { if (!frame && !dead) frame = requestAnimationFrame(() => { frame = 0; if (!dead) stage.draw(project, images); }); };

  /** The working copy only needs what the preview shows, zoom included: phones have little canvas memory. */
  const copyMax = (s) => Math.round(Math.min(1500, Math.max(640, 2.2 * Math.max(s.mask.at[2], s.mask.at[3]))));

  /** Loads the pictures the project uses and lets go of the others (opening, undo). */
  async function sync() {
    for (const n of [...have.keys()]) if (project.photos[n]?.id !== have.get(n)) { have.delete(n); images.delete(n); }
    draw();
    for (const n of order) {
      const p = project.photos[n];
      if (!p || have.has(n)) continue;
      have.set(n, p.id);
      busy++; refresh();
      try {
        const blob = await files.get(p.id);
        if (!blob) throw new Error('missing');
        const w = await workingCopy(blob, { max: copyMax(slotOf.get(n)), grey: slotOf.get(n).bw });
        if (!dead && have.get(n) === p.id && project.photos[n]?.id === p.id) { images.set(n, w.img); chip(n); draw(); }
      } catch {
        if (have.get(n) === p.id) have.delete(n);
        if (project.photos[n]?.id === p.id) { if (!keepLost) { delete project.photos[n]; onChange(project); } onLost(n); }
      }
      busy--;
      if (dead) return;
      refresh();
    }
  }

  function chip(n) {
    const c = $(`[data-chip="${n}"] canvas`);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 96, 96);
    const img = images.get(n);
    if (!img) return;
    const k = Math.max(96 / img.width, 96 / img.height);
    ctx.drawImage(img, (96 - img.width * k) / 2, (96 - img.height * k) / 2, img.width * k, img.height * k);
  }

  // ---------------------------------------------------------------- changes and undo
  const past = [];
  let lastKey = '';
  let lastAt = 0;
  /** Call before a change. The same `key` again within a second is the same step (a slider, typing). */
  function step(key = '') {
    const now = Date.now();
    if (!key || key !== lastKey || now - lastAt > 1200) { past.push(JSON.stringify(project)); if (past.length > 60) past.shift(); }
    lastKey = key;
    lastAt = now;
  }
  function changed() { draw(); refresh(); onChange(project); }
  function edit(key, fn) {
    const p = project.photos[selected];
    if (!p) return;
    step(key && `${key}${selected}`);
    project.photos[selected] = fn(p, slotOf.get(selected));
    changed();
  }

  let noteTimer = 0;
  function note(text, { stay = false } = {}) {
    const n = $('[data-note]');
    n.textContent = text || '';
    n.hidden = !text;
    clearTimeout(noteTimer);
    if (text && !stay) noteTimer = setTimeout(() => { n.hidden = true; }, 6000);
  }

  // ---------------------------------------------------------------- the preview: size, zoom, marks
  const unitBox = (s) => { const [x, y, w, h] = s.mask.at; return [vx + x * pxToUnit, vy + y * pxToUnit, w * pxToUnit, h * pxToUnit]; };
  function layout() {
    const W = stageBox.clientWidth;
    const H = stageBox.clientHeight;
    if (!W || !H) return;
    const pad = 12;
    const w = Math.min(W - 2 * pad, ((H - 2 * pad) * vw) / vh);
    const h = (w * vh) / vw;
    paper.style.width = `${w}px`;
    paper.style.height = `${h}px`;
    let k = 1, tx = 0, ty = 0;
    const box = near === 'photo' && selected ? unitBox(slotOf.get(selected)) : near === 'message' && msg ? msg.box : null;
    if (box) {
      const u = w / vw;
      k = Math.min(5, Math.max(1.2, Math.min((W * 0.86) / (box[2] * u), (H * 0.8) / (box[3] * u))));
      tx = (w / 2 - (box[0] - vx + box[2] / 2) * u) * k;
      ty = (h / 2 - (box[1] - vy + box[3] / 2) * u) * k;
    }
    paper.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`;
    if (stage.resize(w * k * Math.min(3, devicePixelRatio || 1))) draw();
    // The + badges keep their size on the screen.
    const b = (Math.min(13, w * 0.045) * vw) / w / k;
    marks.style.setProperty('--b', b);
    marks.style.setProperty('--line', `${vw / w / k}`);
    $$('[data-badge]').forEach((g) => g.setAttribute('transform', `translate(${g.dataset.badge}) scale(${b / 10})`));
  }
  const resize = new ResizeObserver(layout);

  marks.innerHTML = view.slots.map((s) => {
    const [x, y, w, h] = s.box;
    const [a, b, c, d, e, f] = s.m;
    const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([px, py]) => `${a * px + c * py + e},${b * px + d * py + f}`).join(' ');
    const [bx, by, bw, bh] = unitBox(s);
    return `<g data-mark="${s.n}"><polygon points="${pts}"/><g data-badge="${bx + bw / 2} ${by + bh / 2}"><circle r="10"/><path d="M-4 0H4M0-4V4"/></g></g>`;
  }).join('') + (msg ? `<rect class="ge__spot" data-spot x="${msg.box[0]}" y="${msg.box[1]}" width="${msg.box[2]}" height="${msg.box[3]}" transform="rotate(${msg.rotation} ${msg.center.join(' ')})"/>` : '');

  // What is under the finger: the photo that shows there (its mask), the top one first.
  const alphas = new Map();
  function alpha(s) {
    if (!alphas.has(s.n)) {
      const img = view.masks.get(s.n);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(s.mask.at[2] / 4));
      c.height = Math.max(1, Math.round(s.mask.at[3] / 4));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, c.width, c.height);
      alphas.set(s.n, { w: c.width, h: c.height, d: ctx.getImageData(0, 0, c.width, c.height).data });
    }
    return alphas.get(s.n);
  }
  function hit(e) {
    const r = paper.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * view.w;
    const y = ((e.clientY - r.top) / r.height) * view.h;
    if (msg) {
      const a = (-msg.rotation * Math.PI) / 180;
      const dx = vx + x * pxToUnit - msg.center[0];
      const dy = vy + y * pxToUnit - msg.center[1];
      if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < msg.box[2] / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < msg.box[3] / 2) return 'message';
    }
    const inside = [...view.slots].reverse().filter(({ mask: { at } }) => x >= at[0] && y >= at[1] && x < at[0] + at[2] && y < at[1] + at[3]);
    const seen = inside.find((s) => {
      const m = alpha(s);
      const i = (Math.min(m.h - 1, Math.floor(((y - s.mask.at[1]) / s.mask.at[3]) * m.h)) * m.w + Math.min(m.w - 1, Math.floor(((x - s.mask.at[0]) / s.mask.at[2]) * m.w))) * 4 + 3;
      return m.d[i] > 100;
    });
    return seen?.n ?? null;
  }

  // ---------------------------------------------------------------- the panels
  function show(next, { focus = false } = {}) {
    tab = next;
    if (tab !== 'photos') selected = null;
    if (near && near !== (tab === 'message' ? 'message' : 'photo')) near = null;
    if (tab === 'message') Promise.all(msg.fonts.map(loadMessageFont)).catch(() => {}); // the names of the styles are written in them
    refresh();
    if (focus) $(`[data-tab="${tab}"]`)?.focus();
  }
  function select(n) {
    selected = n;
    if (n) tab = 'photos';
    if (!n && near === 'photo') near = null;
    if (near === 'message') near = null;
    refresh();
    if (n) {
      const c = $(`[data-chip="${n}"]`);
      const s = c.parentElement;
      s.scrollTo({ left: c.offsetLeft - (s.clientWidth - c.offsetWidth) / 2, behavior: 'smooth' });
    }
  }

  function refresh() {
    if (dead) return;
    const empty = emptySlots(project, view);
    const total = order.length;
    const photo = selected ? project.photos[selected] : null;
    if (selected && !photo) selected = null;
    $('[data-count]').textContent = busy ? t.busy : fill(t.progress, { n: total - empty.length, total });
    $('[data-undo]').disabled = !past.length;
    $$('[data-tab]').forEach((b) => { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
    $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });

    // Photos
    let blurry = 0;
    order.forEach((n) => {
      const p = project.photos[n];
      const c = $(`[data-chip="${n}"]`);
      const soft = !!p && isBlurry(p, slotOf.get(n), view, project.size);
      if (soft) blurry++;
      c.classList.toggle('is-empty', !p);
      c.classList.toggle('is-soft', soft);
      c.setAttribute('aria-pressed', String(n === selected));
      c.setAttribute('aria-label', `${fill(t.slot, { n })}${p ? '' : `, ${t.empty}`}${soft ? `, ${t.blurry}` : ''}`);
      if (!images.has(n)) chip(n);
      const m = marks.querySelector(`[data-mark="${n}"]`);
      m.classList.toggle('is-empty', !p);
      m.classList.toggle('is-sel', n === selected);
    });
    $('[data-none]').hidden = !!selected;
    $('[data-edit]').hidden = !selected;
    const add = $('[data-add]');
    add.hidden = !empty.length;
    add.disabled = busy > 0;
    add.querySelector('span').textContent = empty.length === total ? t.add : plural(t.addMore, empty.length, lang);
    $('[data-hint]').textContent = [empty.length > 1 ? t.addHint : empty.length ? '' : t.tap, blurry ? plural(t.blurryN, blurry, lang) : ''].filter(Boolean).join(' ');
    if (selected) {
      const s = slotOf.get(selected);
      $('[data-blurry]').hidden = !isBlurry(photo, s, view, project.size);
      if (document.activeElement !== slider || !sliding) slider.value = String(Math.round((Math.log(photo.zoom) / Math.log(MAX_ZOOM)) * 100));
      $$('[data-fit]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fit === photo.fit)));
      $('[data-edit-hint]').textContent = [t.move, s.bw ? t.bw : ''].filter(Boolean).join(' ');
    }
    paper.classList.toggle('is-editing', !!selected);
    if (selected) { paper.tabIndex = 0; paper.setAttribute('role', 'group'); paper.setAttribute('aria-label', `${fill(t.slot, { n: selected })}. ${t.keys}`); } else paper.removeAttribute('tabindex');

    // Texts
    if (msg) {
      const text = project.message.text;
      if (area.value !== text) area.value = text;
      const left = $('[data-left]');
      left.textContent = `${[...text].length}/${msg.maxChars}`;
      left.classList.toggle('is-near', [...text].length > msg.maxChars * 0.85);
      $$('[data-font]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.font === project.message.font)));
      $$('[data-ink]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ink === project.message.ink)));
      marks.querySelector('[data-spot]').classList.toggle('is-on', tab === 'message' || !text);
    }
    if (year && $('[data-year]').value !== project.texts.year) $('[data-year]').value = project.texts.year;
    $$('[data-size]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.size === project.size));
      b.querySelector('[data-size-text]').textContent = sizeText(b.dataset.size);
    });

    const loupe = $('[data-near]');
    const can = tab === 'message' ? 'message' : selected ? 'photo' : null;
    loupe.hidden = !can;
    loupe.setAttribute('aria-pressed', String(!!near));
    loupe.querySelector('span').textContent = near ? t.seeAll : can === 'message' ? t.zoomMsg : t.zoomIn;
    layout();
  }

  // ---------------------------------------------------------------- photos in
  let pickFor = null;
  function pick(n = null) {
    pickFor = n;
    input.multiple = emptySlots(project, view).length > 1 && !(n && project.photos[n]);
    input.value = '';
    input.click();
  }
  async function addFiles(list, first = null) {
    const picked = [...list].filter((f) => /^image\//.test(f.type) || !f.type || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    const free = emptySlots(project, view).filter((n) => n !== first);
    const to = first ? [first, ...free] : free;
    if (!picked.length || !to.length) return;
    note('');
    step();
    busy++;
    refresh();
    const bad = [];
    let placed = null;
    for (const [i, file] of picked.slice(0, to.length).entries()) {
      const n = to[i];
      const s = slotOf.get(n);
      try {
        const w = await workingCopy(file, { max: copyMax(s), grey: s.bw });
        const kept = await files.put(file, { w: w.w, h: w.h });
        if (dead) return;
        project.photos[n] = { id: kept.id, name: kept.name ?? file.name ?? '', w: kept.w ?? w.w, h: kept.h ?? w.h, zoom: 1, x: 0, y: 0, rot: 0, fit: 'fill' };
        have.set(n, kept.id);
        images.set(n, w.img);
        chip(n);
        placed = n;
        changed();
      } catch (err) {
        bad.push(err?.code === 'storage' ? t.storage : fill(t.badFile, { name: file.name }));
      }
    }
    busy--;
    if (placed === null) past.pop();
    if (first && placed === first && picked.length === 1) select(first); else refresh();
    if (placed !== null) onChange(project); // not busy any more: the page's button can be used
    if (bad.length) note(bad[0], { stay: true });
    else if (picked.length > to.length) note(fill(t.tooMany, { n: to.length }));
  }
  input.addEventListener('change', () => addFiles(input.files, pickFor));

  // ---------------------------------------------------------------- moving with the fingers
  const fingers = new Map();
  let g = null;
  let dragged = false;
  const unit = () => vw / paper.getBoundingClientRect().width;
  const mid = () => { const p = [...fingers.values()]; return { x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 }; };
  const grab = (on = false) => { g = { from: mid(), photo: copy(project.photos[selected]), slot: slotOf.get(selected), n: selected, on }; };
  paper.addEventListener('pointerdown', (e) => {
    if (e.button || fingers.size > 1) return;
    if (!fingers.size) dragged = false;
    // With a mouse, press and drag a photo in one go; with a finger, tap it first (so the page still scrolls).
    if (e.pointerType === 'mouse') { const n = hit(e); if (n && n !== 'message' && project.photos[n] && n !== selected) select(n); }
    if (!selected) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    grab(g?.on && fingers.size > 1);
  });
  paper.addEventListener('pointermove', (e) => {
    if (!g || !fingers.has(e.pointerId) || g.n !== selected) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = mid();
    const dx = now.x - g.from.x;
    const dy = now.y - g.from.y;
    if (!g.on) {
      if (Math.hypot(dx, dy) < 5 && Math.abs(now.d - g.from.d) < 5) return;
      g.on = dragged = true;
      step();
      try { paper.setPointerCapture(e.pointerId); } catch {}
    }
    let p = g.photo;
    if (g.from.d && now.d) p = zoomed(p, g.slot, p.zoom * (now.d / g.from.d));
    project.photos[selected] = moved(p, g.slot, dx * unit(), dy * unit());
    draw();
  });
  const letGo = (e) => {
    if (!fingers.delete(e.pointerId) || !g) return;
    const was = g.on;
    if (fingers.size && project.photos[selected]) grab(was); else g = null;
    if (was) changed();
  };
  paper.addEventListener('pointerup', letGo);
  paper.addEventListener('pointercancel', letGo);
  addEventListener('pointerup', letGo);
  paper.addEventListener('click', (e) => {
    if (dragged) { dragged = false; return; }
    const n = hit(e);
    if (n === 'message') { show('message'); return; }
    if (!n) { select(null); return; }
    if (project.photos[n]) select(n === selected ? null : n); else if (!busy) pick(n);
  });
  stageBox.addEventListener('click', (e) => { if (e.target === stageBox) select(null); });
  paper.addEventListener('wheel', (e) => {
    if (!selected || !e.ctrlKey) return; // a pinch on a laptop's touchpad
    e.preventDefault();
    edit('zoom', (p, s) => zoomed(p, s, p.zoom * Math.exp(-e.deltaY / 120)));
  }, { passive: false });
  paper.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const u = (vw / 100) * (e.shiftKey ? 3 : 1);
    if (by) { e.preventDefault(); edit('move', (p, s) => moved(p, s, by[0] * u, by[1] * u)); }
    else if (e.key === '+' || e.key === '=') edit('zoom', (p, s) => zoomed(p, s, p.zoom * 1.08));
    else if (e.key === '-') edit('zoom', (p, s) => zoomed(p, s, p.zoom / 1.08));
    else if (e.key === 'Escape') { const n = selected; select(null); $(`[data-chip="${n}"]`)?.focus(); }
  });
  // Photos dropped from a computer's folder.
  stageBox.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  stageBox.addEventListener('drop', (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    const n = hit(e);
    if (!busy) addFiles(e.dataTransfer.files, typeof n === 'number' ? n : null);
  });

  // ---------------------------------------------------------------- texts
  async function setMessage(change, key) {
    const was = project.message;
    const next = { ...was, ...change };
    if (change.font) { try { await loadMessageFont(change.font); } catch { return note(t.offline); } if (dead) return; }
    const cleaned = cleanMessage(next.text, msg);
    next.text = cleaned.text;
    const fits = (text) => !text.trim() || messageLayout({ ...next, text }, msg).fits;
    if (!fits(next.text) && (change.font || [...next.text].length > [...was.text].length)) {
      // Too long: what was typed is taken back; a pasted text keeps what fits.
      const chars = [...next.text];
      let n = chars.length;
      if (change.font || !next.text.startsWith(was.text) || chars.length - [...was.text].length < 3) n = -1;
      while (n > 0 && !fits(chars.slice(0, n).join(''))) n--;
      note(t.long);
      if (n < 0) {
        const at = area.selectionStart - (area.value.length - was.text.length);
        area.value = was.text;
        if (document.activeElement === area) area.setSelectionRange(Math.max(0, at), Math.max(0, at));
        return refresh();
      }
      next.text = chars.slice(0, n).join('');
    } else if (cleaned.dropped) note(t.emoji);
    step(key);
    project.message = next;
    changed();
  }
  area?.addEventListener('input', () => setMessage({ text: area.value }, 'text'));
  $('[data-year]')?.addEventListener('input', (e) => {
    step('year');
    project.texts.year = cleanYear(e.target.value, year.maxChars);
    changed();
  });

  // ---------------------------------------------------------------- buttons
  let sliding = false;
  slider.addEventListener('input', () => { sliding = true; edit('zoom', (p, s) => zoomed(p, s, MAX_ZOOM ** (Number(slider.value) / 100))); });
  slider.addEventListener('change', () => { sliding = false; });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    const d = b.dataset;
    if (d.tab) show(d.tab);
    else if (d.chip) { const n = Number(d.chip); if (project.photos[n]) select(n === selected ? null : n); else if (!busy) pick(n); }
    else if ('add' in d) pick();
    else if ('replace' in d) { if (!busy) pick(selected); }
    else if ('remove' in d) { const n = selected; step(); delete project.photos[n]; have.delete(n); images.delete(n); select(null); changed(); $(`[data-chip="${n}"]`).focus(); }
    else if ('rotate' in d) edit('', (p, s) => {
      const next = { ...p, rot: (p.rot + 90) % 360, x: 0, y: 0 };
      return zoomed(next, s, p.zoom);
    });
    else if (d.fit) edit('', (p) => ({ ...p, fit: d.fit, zoom: 1, x: 0, y: 0 }));
    else if (d.z) edit('zoom', (p, s) => zoomed(p, s, p.zoom * (d.z === '1' ? 1.12 : 1 / 1.12)));
    else if (d.idea) setMessage({ text: d.idea });
    else if (d.font) setMessage({ font: d.font });
    else if (d.ink) setMessage({ ink: d.ink });
    else if (d.size) { step(); project.size = d.size; changed(); }
    else if ('near' in d) { near = near ? null : tab === 'message' ? 'message' : 'photo'; refresh(); }
    else if ('undo' in d && past.length) {
      project = JSON.parse(past.pop());
      lastKey = '';
      if (selected && !project.photos[selected]) selected = null;
      if (msg) loadMessageFont(project.message.font).then(draw, () => {});
      changed();
      sync();
    } else if ('reset' in d) root.dispatchEvent(new CustomEvent('gift:reset'));
  });
  $('[role="tablist"]')?.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const by = getComputedStyle(root).direction === 'rtl' ? -step : step;
    show(tabs[(tabs.indexOf(tab) + by + tabs.length) % tabs.length], { focus: true });
  });
  $$('[data-font]').forEach((b) => { b.style.fontFamily = FAMILY[b.dataset.font]; });

  await loadFonts(view, project).catch(() => note(t.offline, { stay: true }));
  resize.observe(stageBox);
  refresh();
  sync();

  return {
    view,
    get project() { return project; },
    get busy() { return busy > 0; },
    get missing() { return emptySlots(project, view); },
    /** Every chosen photo is really there (a lost or loading one must not go to print). */
    get ready() { return !busy && order.every((n) => project.photos[n] && images.has(n)); },
    focusMissing() { show('photos'); const n = emptySlots(project, view)[0]; if (n) $(`[data-chip="${n}"]`).focus(); },
    snapshot: (height) => snapshot(view, project, images, height),
    setProject(next, { fresh = false } = {}) {
      if (fresh) past.length = 0; else step();
      project = next;
      selected = null;
      near = null;
      tab = 'photos';
      changed();
      return sync();
    },
    refresh, note, select,
    destroy() { dead = true; resize.disconnect(); removeEventListener('pointerup', letGo); cancelAnimationFrame(frame); clearTimeout(noteTimer); root.replaceChildren(); },
  };
}
