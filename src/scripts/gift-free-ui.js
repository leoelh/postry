// The two steps only the fully editable gift has: "Style" (layout, shape of the
// photos, background) and "Texts & decorations", where things are added, dragged,
// pinched and turned on the poster. The editor (gift-editor.js) mounts it and
// keeps what is common: photos, undo, saving, the last step.
import { cleanMessage } from '../lib/gift.js';
import {
  BACKGROUNDS, DECO, DECO_KINDS, DECO_SIZE, FREE_FONTS, INKS, MAX_DECO, MAX_TEXTS, PAGE, SHAPES, SHOW, TEXT_CHARS, TEXT_LINES, TEXT_SIZE,
  freeId, freeSlots, inkOn, isStrong, layoutsFor, onPage, sampleShape, turn, withBackground, withLayout,
} from '../lib/gift-free.js';
import { FAMILY, halfOf, loadMessageFont } from '../lib/gift-draw.js';
import { fill } from '../lib/format.js';

const [W, H] = PAGE;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const X = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>';

const PIC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/></svg>';
const decoSvg = (kind) => `<svg viewBox="-54 -54 108 108" width="30" height="30" aria-hidden="true">${DECO[kind].map((p) => `<path d="${p.d}" ${p.line ? `fill="none" stroke="currentColor" stroke-width="${p.line}" stroke-linecap="round" stroke-linejoin="round"` : `fill="${p.fill ?? 'currentColor'}"`}${p.alpha ? ` opacity="${p.alpha}"` : ''}/>`).join('')}</svg>`;
const swatches = (list, name, t) => list.map((c, i) => `<button type="button" data-${name}="${c}" aria-label="${esc(fill(t.inkN, { n: i + 1 }))}"><i style="background:${c}"></i></button>`).join('');

/** The two panels, in the sheet. */
export const freeViews = (t) => {
  const F = t.own;
  return `<div class="ge__view" data-view="look">
      <h2 data-title tabindex="-1">${esc(F.layout)}</h2>
      <div class="ge__tiles" role="group" aria-label="${esc(F.layout)}" data-layouts></div>
      <h2>${esc(F.shape)}</h2>
      <div class="ge__tiles" role="group" aria-label="${esc(F.shape)}">${SHAPES.map((s) => {
        const p = sampleShape(s);
        return `<button type="button" data-shape="${s}"><svg viewBox="-54 -64 108 128" width="29" height="34" aria-hidden="true">${p.paper ? `<path d="${p.paper}" class="ge__paper"/>` : ''}<path d="${p.clip}" class="ge__ph"/></svg><span>${esc(F.shapes[s])}</span></button>`;
      }).join('')}</div>
      <h2>${esc(F.bg)}</h2>
      <div class="ge__inks ge__bgs" role="group" aria-label="${esc(F.bg)}">${swatches(BACKGROUNDS, 'bg', t)}</div>
      <button type="button" class="ge__tag ge__bgadd" data-bgadd>${PIC}<span></span></button>
      <div class="ge__bgp" data-bgp hidden>
        <div class="ge__row"><span class="ge__bgt" data-bgthumb></span><h2>${esc(F.bgPhoto)}</h2>
          <button type="button" class="ge__link ge__link--dim" data-bgdel>${esc(F.remove)}</button>
          <button type="button" class="ge__link" data-bgadd>${esc(t.change)}</button></div>
        <div class="ge__slides"><label class="ge__slide"><span>${esc(F.show)} <b class="num" data-bgpct dir="ltr"></b></span><input type="range" min="${SHOW[0] * 100}" max="${SHOW[1] * 100}" step="1" data-bgshow /></label>
          <label class="ge__slide"><span>${esc(t.zoom)}</span><input type="range" min="100" max="400" step="1" data-bgzoom /></label></div>
        <p class="ge__sub" data-bghint></p>
      </div>
      <input type="file" accept="image/jpeg,image/png,image/webp" data-bgfile hidden />
      <button type="button" class="ge__main" data-next></button>
    </div>
    <div class="ge__view" data-view="text">
      <div class="ge__part" data-part="list">
        <h2 data-title tabindex="-1">${esc(F.items)}</h2>
        <p class="ge__sub">${esc(F.itemsHint)}</p>
        <div class="ge__chips" data-chips></div>
        <h2>${esc(F.deco)}</h2>
        <div class="ge__decos" role="group" aria-label="${esc(F.deco)}">${DECO_KINDS.map((k) => `<button type="button" data-adddeco="${k}" aria-label="${esc(F.kinds[k])}">${decoSvg(k)}</button>`).join('')}</div>
        <button type="button" class="ge__main" data-next></button>
      </div>
      <div class="ge__part" data-part="item" hidden>
        <div class="ge__row"><h2 data-title tabindex="-1" data-item-t></h2>
          <button type="button" class="ge__link ge__link--dim" data-item-del>${X}<span>${esc(F.remove)}</span></button>
          <button type="button" class="ge__link" data-item-done>${esc(t.done)}</button></div>
        <label class="ge__msg" data-for="text"><span class="visually-hidden">${esc(F.text)}</span>
          <textarea data-ftext dir="auto" rows="2" maxlength="${TEXT_CHARS}" placeholder="${esc(F.textPh)}" autocomplete="off"></textarea></label>
        <div class="ge__fonts" data-for="text" role="group" aria-label="${esc(t.font)}">${FREE_FONTS.map((f) => `<button type="button" data-ffont="${f}">${esc(F.fonts[f])}</button>`).join('')}</div>
        <div class="ge__inks" role="group" aria-label="${esc(F.colour)}">${swatches(INKS, 'fink', t)}</div>
        <div class="ge__slides"><label class="ge__slide"><span>${esc(F.size)}</span><input type="range" step="1" data-fsize /></label>
          <label class="ge__slide"><span>${esc(F.tilt)}</span><input type="range" step="1" data-frot /></label></div>
        <button type="button" class="ge__tag" data-for="text" data-ftag>${esc(F.tag)}</button>
      </div>
    </div>`;
};

/**
 * ed: { root, poster, canvas, stageBox, scene (the photo behind everything), t, get project, get step, keep, changed, draw, refresh, say, reshape }
 * The editor calls: paint() on each refresh, down/move/up/wheel for the fingers, enter() when the step opens.
 */
export function mountFree(ed) {
  const { root, poster, t } = ed;
  const F = t.own;
  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const area = $('[data-ftext]');
  const size = $('[data-fsize]');
  const rot = $('[data-frot]');
  const frame = document.createElement('button');
  frame.type = 'button';
  frame.className = 'ge__frame';
  frame.hidden = true;
  poster.append(frame);

  let chosen = null; // the id of the text or decoration being changed
  const free = () => ed.project.free;
  const all = () => [...free().deco, ...free().texts]; // in the order they are drawn
  const item = () => all().find((x) => x.id === chosen) ?? null;
  const put = (next) => {
    const k = next.kind ? 'deco' : 'texts';
    ed.project.free = { ...free(), [k]: free()[k].map((x) => (x.id === next.id ? next : x)) };
  };
  const placed = (x) => onPage(x, halfOf(x), !x.kind);
  const change = (key, fn) => {
    const x = item();
    if (!x) return;
    ed.keep(key && key + x.id);
    put(placed(fn(x)));
    ed.changed();
  };
  const drop = (id) => { ed.project.free = { ...free(), texts: free().texts.filter((x) => x.id !== id), deco: free().deco.filter((x) => x.id !== id) }; };

  function choose(id) {
    const was = item();
    chosen = id;
    if (was && was.id !== id && !was.kind && !was.text.trim()) { drop(was.id); ed.changed(); return; } // left empty: gone
    ed.refresh();
  }

  function addText() {
    if (free().texts.length >= MAX_TEXTS) return ed.say(fill(F.maxTexts, { n: MAX_TEXTS }));
    ed.keep();
    const id = freeId(free().texts, 't');
    // Above or under the photos while there is room, then over them on a strip.
    const room = free().layout === 'full' ? undefined : [752, 88, 796, 126].find((v) => free().texts.every((q) => Math.abs(q.y - v) > 34 + q.size * 0.3));
    const y = room ?? H * 0.42 + ((free().texts.length * 46) % 190);
    ed.project.free = { ...free(), texts: [...free().texts, { id, text: '', font: 'handwritten', ink: inkOn(free().bg), size: 28, x: W / 2, y, rot: 0, ...(room ? {} : { tag: true }) }] };
    chosen = id;
    ed.changed();
    area.focus({ preventScroll: true });
  }
  function addDeco(kind) {
    const n = free().deco.length;
    if (n >= MAX_DECO) return ed.say(fill(F.maxDeco, { n: MAX_DECO }));
    ed.keep();
    const id = freeId(free().deco, 'd');
    const spots = [[0.1, 0.055], [0.9, 0.055], [0.1, 0.93], [0.9, 0.93], [0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.3, 0.86], [0.7, 0.86], [0.3, 0.2], [0.7, 0.2], [0.5, 0.96]];
    const ink = ['heart', 'heartline', 'bow'].includes(kind) ? INKS[5] : ['star', 'sparkle', 'tape'].includes(kind) ? INKS[4] : kind === 'flower' ? INKS[6] : inkOn(free().bg);
    ed.project.free = { ...free(), deco: [...free().deco, { id, kind, ink, size: kind === 'tape' ? 110 : 60, x: W * spots[n][0], y: H * spots[n][1], rot: 0 }] };
    chosen = id;
    ed.changed();
  }

  // ---------------------------------------------------------------- fingers on the poster
  const at = (e) => {
    const r = ed.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H, W / r.width];
  };
  /** The text or decoration under this point, the top one first; the chosen one wins. */
  function hit(e) {
    const [x, y, unit] = at(e);
    const on = (it) => {
      const a = (-it.rot * Math.PI) / 180;
      const [dx, dy] = [x - it.x, y - it.y];
      const [hw, hh] = halfOf(it).map((v) => Math.max(v + 3 * unit, 20 * unit)); // a fingertip, at least
      return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= hw && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= hh;
    };
    const now = item();
    if (now && on(now)) return now;
    return all().reverse().find(on) ?? null;
  }
  const fingers = new Map();
  let g = null;
  const pose = () => {
    const p = [...fingers.values()];
    const [a, b] = p;
    return { x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length, d: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, a: b ? (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI : 0 };
  };
  const grab = (on = false) => { g = { from: pose(), item: item(), on }; };

  /** True when the finger is for a text or a decoration. */
  function down(e) {
    if (fingers.size) {
      if (fingers.size > 1 || !g) return true;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      grab(g.on);
      return true;
    }
    const it = hit(e);
    if (!it) { if (chosen) { area.blur(); choose(null); return true; } return false; }
    if (it.id !== chosen) { area.blur(); choose(it.id); }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    grab();
    return true;
  }
  function move(e) {
    if (!g || !fingers.has(e.pointerId)) return false;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = pose();
    const [dx, dy] = [now.x - g.from.x, now.y - g.from.y];
    if (!g.on) {
      if (Math.hypot(dx, dy) < 4 && Math.abs(now.d - g.from.d) < 4) return true;
      g.on = true;
      ed.keep();
      ed.stageBox.classList.add('is-moving');
    }
    try { ed.stageBox.setPointerCapture(e.pointerId); } catch {}
    const unit = W / ed.canvas.getBoundingClientRect().width;
    let next = { ...g.item, x: g.item.x + dx * unit, y: g.item.y + dy * unit };
    if (g.from.d && now.d) {
      const [lo, hi] = next.kind ? DECO_SIZE : TEXT_SIZE;
      const r = turn(next.rot + now.a - g.from.a);
      next = { ...next, size: Math.min(hi, Math.max(lo, next.size * (now.d / g.from.d))), rot: Math.abs(r) < 3 ? 0 : r };
    }
    if (Math.abs(next.x - W / 2) < 6) next.x = W / 2; // it holds a little in the middle
    put(placed(next));
    ed.draw();
    paintFrame();
    paintSliders();
    return true;
  }
  function up(e) {
    if (!fingers.delete(e.pointerId) || !g) return;
    const was = g.on;
    if (fingers.size) grab(was); else { g = null; ed.stageBox.classList.remove('is-moving'); }
    if (was) ed.changed();
  }
  function wheel(e) {
    if (!item()) return false;
    const [lo, hi] = item().kind ? DECO_SIZE : TEXT_SIZE;
    change('size', (x) => ({ ...x, size: Math.min(hi, Math.max(lo, x.size * Math.exp(-e.deltaY * 0.0012))) }));
    return true;
  }
  frame.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const u = e.shiftKey ? 18 : 4;
    if (by) { e.preventDefault(); change('move', (x) => ({ ...x, x: x.x + by[0] * u, y: x.y + by[1] * u })); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); choose(null); }
  });
  const remove = () => { ed.keep(); drop(chosen); chosen = null; area.blur(); ed.changed(); };

  // ---------------------------------------------------------------- the panels
  area.addEventListener('input', () => {
    const { text, dropped } = cleanMessage(area.value, { maxChars: TEXT_CHARS, maxLines: TEXT_LINES });
    if (dropped) ed.say(t.emoji, 4000);
    change('text', (x) => ({ ...x, text }));
  });
  size.addEventListener('input', () => change('size', (x) => ({ ...x, size: Number(size.value) })));
  rot.addEventListener('input', () => change('rot', (x) => ({ ...x, rot: Math.abs(Number(rot.value)) < 2 ? 0 : Number(rot.value) })));
  const bgFile = $('[data-bgfile]');
  const show = $('[data-bgshow]');
  const bgZoom = $('[data-bgzoom]');
  bgFile.addEventListener('change', () => ed.scene.set(bgFile.files[0]).then(() => { if (ed.scene.photo) $('[data-bgp]').scrollIntoView({ block: 'end' }); }));
  show.addEventListener('input', () => ed.scene.edit('show', (p) => ({ ...p, show: Number(show.value) / 100 })));
  bgZoom.addEventListener('input', () => ed.scene.zoom(Number(bgZoom.value) / 100));
  $$('[data-ffont]').forEach((b) => { b.style.fontFamily = FAMILY[b.dataset.ffont]; });
  // The keyboard stays open while the style is changed.
  root.addEventListener('mousedown', (e) => { if (e.target.closest('[data-ffont], [data-fink]')) e.preventDefault(); });

  /** A button of these panels: true when it was one. */
  function click(b) {
    const d = b.dataset;
    if (d.layout) { ed.keep(); ed.project.free = withLayout(free(), d.layout); ed.reshape(); }
    else if (d.shape) { ed.keep(); ed.project.free = { ...free(), shape: d.shape }; ed.reshape(); }
    else if (d.bg) { ed.keep(); ed.project.free = withBackground(free(), d.bg); ed.changed(); }
    else if ('bgadd' in d) { if (!ed.scene.busy) { bgFile.value = ''; bgFile.click(); } }
    else if ('bgdel' in d) ed.scene.remove();
    else if ('addtext' in d) addText();
    else if (d.adddeco) addDeco(d.adddeco);
    else if (d.item) choose(d.item);
    else if ('itemDone' in d) { area.blur(); choose(null); }
    else if ('itemDel' in d) remove();
    else if (d.ffont) loadMessageFont(d.ffont).then(() => change('', (x) => ({ ...x, font: d.ffont })), () => ed.say(t.offline, 4000));
    else if (d.fink) change('', (x) => ({ ...x, ink: d.fink }));
    else if ('ftag' in d) change('', ({ tag, ...x }) => (tag ? x : { ...x, tag: true }));
    else return false;
    return true;
  }

  let drawn = '';
  function paintLook() {
    const key = `${free().n}`;
    if (drawn !== key) {
      drawn = key;
      $('[data-layouts]').innerHTML = layoutsFor(free().n).map((l) => `<button type="button" data-layout="${l}"><svg viewBox="0 0 ${W} ${H}" width="26" height="37" aria-hidden="true">${freeSlots({ n: free().n, layout: l, shape: 'straight' }).map((s) => `<path d="${s.clip}" class="ge__ph" transform="matrix(${s.m.map((v) => v.toFixed(3)).join(' ')})"/>`).join('')}</svg><span>${esc(F.layouts[l])}</span></button>`).join('');
    }
    const press = (sel, k, v) => $$(sel).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[k] === v)));
    press('[data-layout]', 'layout', free().layout);
    press('[data-shape]', 'shape', free().shape);
    press('[data-bg]', 'bg', free().bg);
    const { photo, thumb, soft, busy } = ed.scene;
    const first = $('.ge__bgadd');
    first.hidden = !!photo;
    first.setAttribute('aria-disabled', String(busy));
    first.querySelector('span').textContent = busy ? t.adding : F.bgAdd;
    $('[data-bgp]').hidden = !photo;
    if (!photo) return;
    if (thumb && $('[data-bgthumb]').firstChild !== thumb) $('[data-bgthumb]').replaceChildren(thumb);
    show.value = String(Math.round(photo.show * 100));
    $('[data-bgpct]').textContent = `${show.value}%`;
    bgZoom.value = String(Math.round(photo.zoom * 100));
    $('[data-bghint]').textContent = soft ? `${F.bgSoft} ${F.bgRead}` : isStrong(photo) ? F.bgRead : F.bgHint;
  }
  function paintSliders() {
    const x = item();
    if (!x) return;
    [size.min, size.max] = x.kind ? DECO_SIZE : TEXT_SIZE;
    [rot.min, rot.max] = x.kind ? [-180, 180] : [-90, 90];
    size.value = String(Math.round(x.size));
    rot.value = String(Math.round(x.rot));
  }
  function paintItems() {
    const x = item();
    if (chosen && !x) chosen = null; // undone
    $('[data-part="list"]').hidden = !!x;
    $('[data-part="item"]').hidden = !x;
    if (!x) {
      const n = free().texts.length;
      $('[data-chips]').innerHTML = `<button type="button" class="is-add" data-addtext aria-disabled="${n >= MAX_TEXTS}"><span>+ ${esc(F.addText)} (${n}/${MAX_TEXTS})</span></button>${free().texts.map((q) => `<button type="button" data-item="${q.id}" dir="auto"><span>${esc(q.text.replace(/\n/g, ' ') || F.text)}</span></button>`).join('')}`;
      return;
    }
    $('[data-item-t]').textContent = x.kind ? F.kinds[x.kind] : F.text;
    $$('[data-part="item"] [data-for="text"]').forEach((el) => { el.hidden = !!x.kind; });
    $$('[data-fink]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fink === x.ink)));
    if (!x.kind) {
      if (area.value !== x.text) area.value = x.text;
      $$('[data-ffont]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ffont === x.font)));
      $('[data-ftag]').setAttribute('aria-pressed', String(!!x.tag));
    }
    paintSliders();
  }
  function paintFrame() {
    const x = ed.step === 'text' ? item() : null;
    frame.hidden = !x;
    if (!x) return;
    const [hw, hh] = halfOf(x).map((v) => v + 5);
    frame.setAttribute('aria-label', F.moveA);
    Object.assign(frame.style, { left: `${(x.x / W) * 100}%`, top: `${(x.y / H) * 100}%`, width: `${((hw * 2) / W) * 100}%`, height: `${((hh * 2) / H) * 100}%`, transform: `translate(-50%, -50%) rotate(${x.rot}deg)` });
  }

  return {
    area, click, down, move, up, wheel, hit, paintLook, paintItems, paintFrame,
    get chosen() { return chosen; },
    choose,
    /** The step is opened (perhaps on one of its things) or left. */
    enter(id = null) { chosen = id; Promise.all(FREE_FONTS.map(loadMessageFont)).then(ed.draw, () => {}); },
    leave() { const x = item(); chosen = null; if (x && !x.kind && !x.text.trim()) { drop(x.id); ed.changed(); } },
    /** What to come closer to while the keyboard takes half the screen. */
    target(u) {
      const x = item();
      if (!x || !root.classList.contains('is-typing')) return null;
      const [hw, hh] = halfOf(x);
      return { x: x.x * u, y: x.y * u, w: Math.max(hw * 2.2, W * 0.5) * u, h: Math.max(hh * 2.6, H * 0.1) * u };
    },
  };
}
