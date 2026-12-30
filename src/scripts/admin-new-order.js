// "New order" in /admin: an order taken by hand (WhatsApp, a call, in person).
// Shop posters (size, quantity), the customer's own designs and Iris prints,
// priced live with the site's priceCart; the price can be changed (the order
// says so). Saved by op "addOrder": the server checks and prices it again,
// writes the row with the chosen status and, for the trigger stage with
// auto-send on, marks it for Ameex like any other move. Photos, if any, go to
// the order's Drive folder right after (the site's own upload).
import { CITIES } from '../data/cities.js';
import { SETTINGS as BAKED_SETTINGS } from '../lib/catalog-data.js';
import { prepareImage } from '../lib/images.js';
import { post, toBase64 } from '../lib/api.js';
import { sendFiles } from '../lib/send-files.js';
import { priceCart } from '../lib/pricing.js';
import {
  MANUAL_STATUSES, MANUAL_SOURCES, MAX_QTY, newLine, manualItems, manualPrice, manualErrors, manualBody, searchPosters,
} from '../lib/manual-order.js';
import { MAX_EYES } from '../lib/iris.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const LANGS = [['fr', 'French'], ['ar', 'Arabic (Darija)'], ['en', 'English']];
const MAX_PHOTOS = 12;

let ctx = null; // { state, esc, svg, call, toast, problem, catalog, onAdded }
let f = null; // the form being filled
const dlg = () => $('[data-nord]');

const blank = () => ({
  customer: { name: '', phone: '', city: '', address: '', note: '' },
  lines: [newLine('catalog')],
  total: '', lang: 'fr', status: 'New', source: 'WhatsApp',
  photos: [], search: {}, saving: false, progress: '', tried: false, errors: {},
  token: `adm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`,
});

const settings = () => ({ ...BAKED_SETTINGS, ...(ctx.catalog().settings || {}) });
const products = () => ctx.catalog().products || [];
const productOf = (id) => products().find((p) => String(p.id) === String(id));
const thumbUrl = (p) => String(p?.image || '').replace(/=w\d+$/, '=w160');
const money = (n) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(n) || 0)} MAD`;

/** Opens an empty form (or the one left open, unsent, if it was only closed). */
export function openNewOrder() {
  if (!f || f.done) f = blank();
  render();
  const d = dlg();
  if (!d.open) d.showModal();
  $('[data-no-f="name"]', d)?.focus();
}

// ---------------------------------------------------------------- markup

function err(key) {
  const m = f.tried && f.errors[key];
  return m ? `<p class="fld__err" id="no-${key}-err">${ctx.esc(m)}</p>` : '';
}
const bad = (key) => (f.tried && f.errors[key] ? ` aria-invalid="true" aria-describedby="no-${key}-err"` : '');

function input(key, label, { type = 'text', mode = '', auto = '', list = '', wide = false, area = false } = {}) {
  const { esc } = ctx;
  const v = f.customer[key];
  const attrs = `id="no-${key}" data-no-f="${key}"${bad(key)}${mode ? ` inputmode="${mode}"` : ''}${auto ? ` autocomplete="${auto}"` : ''}${list ? ` list="${list}"` : ''}`;
  const el = area
    ? `<textarea class="input fld__area" rows="2" dir="auto" ${attrs}>${esc(v)}</textarea>`
    : `<input class="input" type="${type}" dir="auto" value="${esc(v)}" ${attrs} />`;
  return `<div class="fld${wide ? ' fld--wide' : ''}${f.tried && f.errors[key] ? ' is-bad' : ''}"><label class="fld__l" for="no-${key}">${label}</label><div class="fld__in">${el}</div>${err(key)}</div>`;
}

const opts = (list, cur) => list.map(([v, t]) => `<option value="${ctx.esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${ctx.esc(t)}</option>`).join('');
const sizeSel = (l) => `<label class="nord__mini"><span>Size</span><select class="input" data-no-l="size">${opts([['a4', 'A4'], ['a3', 'A3']], l.size)}</select></label>`;
const qtySel = (l) => `<label class="nord__mini nord__mini--qty"><span>Qty</span><input class="input num" type="number" min="1" max="${MAX_QTY}" step="1" inputmode="numeric" value="${l.qty}" data-no-l="qty" /></label>`;
const removeBtn = (l, what) => `<button class="iconbtn iconbtn--ghost nord__rm" type="button" data-no-rm aria-label="Remove this ${what}" title="Remove">${ctx.svg('close', 16)}</button>`;

function posterLine(l, unit) {
  const { esc } = ctx;
  const p = l.id ? productOf(l.id) : null;
  const head = p || l.id
    ? `<div class="nord__pick">
        ${p && thumbUrl(p) ? `<img class="nord__th" src="${esc(thumbUrl(p))}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : '<span class="nord__th nord__th--none" aria-hidden="true"></span>'}
        <span class="nord__pn"><strong dir="auto">${esc(p?.name?.en || p?.name?.fr || l.id)}</strong><span class="sub num">${esc(l.id)}${p?.category ? ` · ${esc(p.category)}` : ''}</span></span>
        <button class="linkbtn" type="button" data-no-change>Change</button>
      </div>`
    : `<div class="nord__search">
        <input class="input" type="search" placeholder="Search a poster by name or ID" aria-label="Search a poster" autocomplete="off" spellcheck="false" value="${esc(f.search[l.key] || '')}" data-no-q />
        <ul class="nord__res" data-no-res role="listbox" aria-label="Posters">${resultsHtml(l)}</ul>
      </div>`;
  return `
    <li class="nord__line" data-no-line="${esc(l.key)}">
      <span class="nord__kind">Poster</span>
      <div class="nord__main">${head}</div>
      <div class="nord__ctl">${sizeSel(l)}${qtySel(l)}<span class="nord__unit num" title="Price of one">${l.id ? money(unit) : ''}</span>${removeBtn(l, 'poster')}</div>
    </li>`;
}

function resultsHtml(l) {
  const { esc } = ctx;
  const q = f.search[l.key] || '';
  if (!q.trim()) return '';
  if (!products().length) return '<li class="nord__none">Loading the posters…</li>';
  const found = searchPosters(products(), q, 8);
  if (!found.length) return `<li class="nord__none">No active poster matches “${esc(q)}”.</li>`;
  return found.map((p) => `
    <li><button class="nord__opt" type="button" role="option" aria-selected="false" data-no-pick="${esc(p.id)}">
      ${thumbUrl(p) ? `<img class="nord__th" src="${esc(thumbUrl(p))}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : '<span class="nord__th nord__th--none" aria-hidden="true"></span>'}
      <span class="nord__pn"><strong dir="auto">${esc(p.name?.en || p.name?.fr || p.id)}</strong><span class="sub num">${esc(p.id)}${p.category ? ` · ${esc(p.category)}` : ''}</span></span>
    </button></li>`).join('');
}

function designLine(l, unit) {
  return `
    <li class="nord__line" data-no-line="${ctx.esc(l.key)}">
      <span class="nord__kind">Own design</span>
      <div class="nord__main"><p class="sub">The customer’s picture, printed as a poster.</p>
        <label class="nord__mini"><span>Orientation</span><select class="input" data-no-l="orient">${opts([['portrait', 'Vertical'], ['landscape', 'Horizontal']], l.orient)}</select></label></div>
      <div class="nord__ctl">${sizeSel(l)}${qtySel(l)}<span class="nord__unit num">${money(unit)}</span>${removeBtn(l, 'design')}</div>
    </li>`;
}

function irisLine(l, unit) {
  const { esc } = ctx;
  const eyes = Array.from({ length: MAX_EYES }, (_, i) => [i + 1, `${i + 1} eye${i ? 's' : ''}`]);
  return `
    <li class="nord__line" data-no-line="${esc(l.key)}">
      <span class="nord__kind">Iris (A5)</span>
      <div class="nord__main nord__iris">
        <label class="nord__mini"><span>Eyes</span><select class="input" data-no-l="eyes">${opts(eyes, l.eyes)}</select></label>
        <label class="nord__mini"><span>Background</span><select class="input" data-no-l="bg">${opts([['black', 'Black'], ['white', 'White']], l.bg)}</select></label>
        <label class="nord__mini nord__mini--grow"><span>Names (optional)</span><input class="input" dir="auto" maxlength="40" value="${esc(l.names)}" data-no-l="names" /></label>
        <label class="nord__mini nord__mini--grow"><span>Date (optional)</span><input class="input" dir="auto" maxlength="20" value="${esc(l.date)}" data-no-l="date" /></label>
      </div>
      <div class="nord__ctl">${qtySel(l)}<span class="nord__unit num">${money(unit)}</span>${removeBtn(l, 'Iris')}</div>
    </li>`;
}

/** Unit price of each form line (0 for a poster line with no poster yet), from the site's priceCart. */
function unitPrices() {
  const priced = priceCart(manualItems(f.lines), settings()).lines;
  let i = 0;
  // manualItems keeps the lines' order and skips only poster lines with no poster picked.
  return f.lines.map((l) => (l.type === 'catalog' && !l.id ? 0 : priced[i++]?.unit ?? 0));
}

function linesHtml() {
  const units = unitPrices();
  return f.lines.map((l, i) => {
    if (l.type === 'design') return designLine(l, units[i]);
    if (l.type === 'iris') return irisLine(l, units[i]);
    return posterLine(l, units[i]);
  }).join('');
}

function priceHtml() {
  const { esc } = ctx;
  const p = manualPrice(f.lines, settings(), f.total);
  const typed = String(f.total).trim() !== '';
  return `
    <dl class="nord__sum">
      <div><dt>Prints</dt><dd class="num">${money(p.subtotal)}</dd></div>
      ${p.discount ? `<div><dt>Discount</dt><dd class="num">−${money(p.discount)}</dd></div>` : ''}
      <div><dt>Delivery</dt><dd class="num">${p.items.length ? (p.delivery ? money(p.delivery) : 'Free') : '—'}</dd></div>
      <div class="nord__shop"><dt>Shop price</dt><dd class="num">${money(p.shop)}</dd></div>
    </dl>
    <div class="fld${f.tried && f.errors.total ? ' is-bad' : ''}">
      <label class="fld__l" for="no-total">Price agreed with the customer</label>
      <div class="fld__in"><span class="affix"><input class="input num" id="no-total" type="text" inputmode="decimal" autocomplete="off" placeholder="${esc(String(p.shop))}" value="${esc(f.total)}" data-no-total${bad('total')} /><span class="affix__t">MAD</span></span></div>
      ${err('total') || `<p class="fld__help">${typed && p.manual ? `The order notes say it was set by hand (shop price ${money(p.shop)}).` : 'Leave it empty to charge the shop price.'}</p>`}
    </div>
    <p class="nord__total"><span>Total</span><strong class="num">${money(p.total)}</strong></p>`;
}

function photosHtml() {
  const { esc } = ctx;
  const needs = f.lines.some((l) => l.type === 'design' || l.type === 'iris');
  if (!needs) return '';
  return `
    <section class="nord__sec" aria-labelledby="no-ph-t">
      <h3 class="nord__h" id="no-ph-t">Customer’s photos <span class="sub">optional</span></h3>
      <p class="sub">They go to the order’s Drive folder. You can also add them there later.</p>
      <div class="nord__photos">
        ${f.photos.map((ph, i) => `<figure class="nord__photo"><img src="${esc(ph.thumb)}" alt="Photo ${i + 1}" /><button class="iconbtn nord__phrm" type="button" data-no-phrm="${i}" aria-label="Remove photo ${i + 1}">${ctx.svg('close', 14)}</button></figure>`).join('')}
        ${f.photos.length < MAX_PHOTOS ? `<label class="nord__add"><input type="file" accept="image/*" multiple data-no-files hidden />${ctx.svg('plus', 18)}<span>Add photos</span></label>` : ''}
      </div>
    </section>`;
}

function statusHint() {
  const a = ctx.state.auto || {};
  if (a.on && f.status === a.stage) return 'Auto-send is on: it goes to Ameex 10 s after you add it. Undo is in the message that appears.';
  if (f.status === 'Confirmed') return 'Confirmed: ready to send to Ameex.';
  return '';
}

function render() {
  const { esc, svg } = ctx;
  f.errors = manualErrors({ customer: f.customer, lines: f.lines, total: f.total, settings: settings() });
  const d = dlg();
  const hint = statusHint();
  d.innerHTML = `
    <form class="nord__form" data-no-form novalidate>
      <div class="amxb__head">
        <div>
          <h2 class="amxb__title" id="nord-title">${svg('plus', 18)} New order</h2>
          <p class="sub">An order taken on WhatsApp, by phone or in person. Same prices as the site.</p>
        </div>
        <button class="iconbtn iconbtn--ghost" type="button" data-no-close aria-label="Close"${f.saving ? ' disabled' : ''}>${svg('close')}</button>
      </div>
      <div class="nord__body">
        <section class="nord__sec" aria-labelledby="no-c-t">
          <h3 class="nord__h" id="no-c-t">Customer</h3>
          <div class="nord__grid">
            ${input('name', 'Name', { auto: 'off' })}
            ${input('phone', 'Phone', { type: 'tel', mode: 'tel', auto: 'off' })}
            ${input('city', 'City', { list: 'no-cities', auto: 'off' })}
            <div class="fld"><label class="fld__l" for="no-lang">Language</label><div class="fld__in"><select class="input" id="no-lang" data-no-lang>${opts(LANGS, f.lang)}</select></div></div>
            ${input('address', 'Address', { wide: true, auto: 'off' })}
            ${input('note', 'Note (optional)', { wide: true, area: true })}
          </div>
          <datalist id="no-cities">${CITIES.map((c) => `<option value="${esc(c.fr)}"></option>`).join('')}</datalist>
        </section>
        <section class="nord__sec" aria-labelledby="no-i-t">
          <h3 class="nord__h" id="no-i-t">What they ordered</h3>
          <ul class="nord__lines" data-no-lines>${linesHtml()}</ul>
          ${err('items')}
          <div class="nord__adds">
            <button class="btn btn--ghost btn--sm" type="button" data-no-add="catalog">${svg('plus', 15)} Poster</button>
            <button class="btn btn--ghost btn--sm" type="button" data-no-add="design">${svg('plus', 15)} Own design</button>
            <button class="btn btn--ghost btn--sm" type="button" data-no-add="iris">${svg('plus', 15)} Iris</button>
          </div>
        </section>
        <div data-no-photos>${photosHtml()}</div>
        <section class="nord__sec nord__split" aria-labelledby="no-p-t">
          <div>
            <h3 class="nord__h" id="no-p-t">Price</h3>
            <div class="nord__price" data-no-price>${priceHtml()}</div>
          </div>
          <div class="nord__meta">
            <h3 class="nord__h">Order</h3>
            <div class="fld"><label class="fld__l" for="no-status">Status</label><div class="fld__in"><select class="input" id="no-status" data-no-status>${opts(MANUAL_STATUSES.map((s) => [s, s]), f.status)}</select></div>
              <p class="fld__help" data-no-hint${hint ? '' : ' hidden'}>${esc(hint)}</p></div>
            <div class="fld"><label class="fld__l" for="no-source">Came from</label><div class="fld__in"><select class="input" id="no-source" data-no-source>${opts(MANUAL_SOURCES.map((s) => [s, s]), f.source)}</select></div></div>
          </div>
        </section>
      </div>
      <div class="amxb__foot">
        <p class="amxb__prog" role="status" aria-live="polite"${f.progress ? '' : ' hidden'}><span class="saving" aria-hidden="true"></span><span>${esc(f.progress)}</span></p>
        <div class="amxb__btns">
          <button class="btn btn--ghost" type="button" data-no-close${f.saving ? ' disabled' : ''}>Cancel</button>
          <button class="btn btn--gold" type="submit"${f.saving ? ' disabled' : ''}>${f.saving ? 'Adding…' : 'Add order'}</button>
        </div>
      </div>
    </form>`;
}

/** Redraws the lines and the price without touching the customer fields (keeps focus and typing). */
function refreshItems({ focusLine = '', focusSel = '' } = {}) {
  const d = dlg();
  f.errors = manualErrors({ customer: f.customer, lines: f.lines, total: f.total, settings: settings() });
  $('[data-no-lines]', d).innerHTML = linesHtml();
  const itemsErr = $('#no-items-err', d);
  if (itemsErr && !(f.tried && f.errors.items)) itemsErr.remove();
  $('[data-no-photos]', d).innerHTML = photosHtml();
  refreshPrice();
  if (focusLine) $(`[data-no-line="${focusLine}"] ${focusSel || 'input, select'}`, d)?.focus();
}

function refreshPrice() {
  const d = dlg();
  const box = $('[data-no-price]', d);
  const typing = document.activeElement?.matches?.('[data-no-total]');
  if (typing) {
    // Only the sums: the field being typed in stays as it is.
    const p = manualPrice(f.lines, settings(), f.total);
    const tmp = document.createElement('div');
    tmp.innerHTML = priceHtml();
    $('.nord__sum', box).replaceWith($('.nord__sum', tmp));
    $('.nord__total', box).replaceWith($('.nord__total', tmp));
    const help = $('.fld__help', box);
    if (help) help.textContent = p.manual ? `The order notes say it was set by hand (shop price ${money(p.shop)}).` : 'Leave it empty to charge the shop price.';
    return;
  }
  box.innerHTML = priceHtml();
}

const lineOf = (el) => f.lines.find((l) => l.key === el.closest('[data-no-line]')?.dataset.noLine);

// ---------------------------------------------------------------- saving

async function submit() {
  f.tried = true;
  f.errors = manualErrors({ customer: f.customer, lines: f.lines, total: f.total, settings: settings() });
  if (Object.keys(f.errors).length) {
    render();
    const first = $('[aria-invalid="true"]', dlg()) || $('#no-items-err', dlg());
    first?.scrollIntoView({ block: 'center' });
    if (first?.focus) first.focus();
    return;
  }
  f.saving = true;
  f.progress = 'Saving the order…';
  render();
  let r;
  try {
    r = await ctx.call('addOrder', manualBody(f), { write: true, timeout: 60_000 });
  } catch (e) {
    f.saving = false;
    f.progress = '';
    render();
    const text = {
      invalid: 'Check the customer’s details and the price.',
      unavailable: 'A poster is no longer active: remove it or switch it on in Products.',
      'too-many-designs': 'Too many own-design lines for one order.',
      empty: 'Add at least one item.',
    }[e?.code];
    ctx.toast(text ? `Not added. ${text}` : `Not added. ${ctx.problem(e)}`, { danger: true });
    return;
  }
  // The order exists now. Photos next, a few at a time, into its Drive folder.
  let missed = 0;
  if (r.uploadKey && f.photos.length) {
    const total = f.photos.length;
    const say = (n) => {
      f.progress = `Uploading photo ${Math.min(n + 1, total)} of ${total}…`;
      const p = $('.amxb__prog span:last-child', dlg());
      if (p) p.textContent = f.progress;
    };
    say(0);
    missed = await sendFiles(f.photos, {
      read: (p) => p.blob,
      send: async (p, blob, i) => post({ action: 'upload', id: r.id, key: r.uploadKey, name: `photo-${String(i + 1).padStart(2, '0')}.jpg`, item: 'Photo', index: i + 1, of: total, mime: 'image/jpeg', data: await toBase64(blob) }, { timeout: 120_000, retries: 2 }),
      onDone: say,
    });
  }
  f.done = true;
  f.saving = false;
  dlg().close();
  ctx.onAdded(r.order || { id: r.id }, { missed });
}

async function addPhotos(files) {
  const room = MAX_PHOTOS - f.photos.length;
  const list = [...files].filter((x) => /^image\//.test(x.type)).slice(0, room);
  if (files.length > list.length) ctx.toast(`At most ${MAX_PHOTOS} photos here. Add the others in the Drive folder.`);
  for (const file of list) {
    try {
      const { blob, thumb } = await prepareImage(file, { max: 3500, quality: 0.9, thumb: 240 });
      f.photos.push({ blob, thumb });
    } catch {
      ctx.toast(`${file.name} could not be read. Try another photo.`, { danger: true });
    }
  }
  $('[data-no-photos]', dlg()).innerHTML = photosHtml();
}

// ---------------------------------------------------------------- events

function bind() {
  const d = dlg();
  d.addEventListener('cancel', (e) => { if (f?.saving) e.preventDefault(); });
  d.addEventListener('submit', (e) => { e.preventDefault(); if (!f.saving) submit(); });
  d.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-no-f]')) {
      f.customer[t.dataset.noF] = t.value;
      if (f.tried) clearFieldError(t);
      return;
    }
    if (t.matches('[data-no-total]')) { f.total = t.value; refreshPrice(); return; }
    if (t.matches('[data-no-q]')) {
      const l = lineOf(t);
      f.search[l.key] = t.value;
      $('[data-no-res]', t.closest('[data-no-line]')).innerHTML = resultsHtml(l);
      return;
    }
    if (t.matches('[data-no-l="names"], [data-no-l="date"]')) { lineOf(t)[t.dataset.noL] = t.value; return; }
    if (t.matches('[data-no-l="qty"]')) {
      const l = lineOf(t);
      const n = Math.floor(Number(t.value));
      if (Number.isFinite(n) && n >= 1) { l.qty = Math.min(MAX_QTY, n); refreshPrice(); refreshUnits(); }
    }
  });
  d.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-no-files]')) { addPhotos(t.files); return; }
    if (t.matches('[data-no-lang]')) { f.lang = t.value; return; }
    if (t.matches('[data-no-source]')) { f.source = t.value; return; }
    if (t.matches('[data-no-status]')) {
      f.status = t.value;
      const h = $('[data-no-hint]', d);
      const text = statusHint();
      h.textContent = text;
      h.hidden = !text;
      return;
    }
    if (t.matches('[data-no-l="qty"]')) {
      const l = lineOf(t);
      l.qty = Math.min(MAX_QTY, Math.max(1, Math.floor(Number(t.value)) || 1));
      t.value = l.qty;
      refreshItems();
      return;
    }
    if (t.matches('select[data-no-l]')) {
      const l = lineOf(t);
      l[t.dataset.noL] = t.dataset.noL === 'eyes' ? Number(t.value) : t.value;
      refreshItems({ focusLine: l.key, focusSel: `[data-no-l="${t.dataset.noL}"]` });
    }
  });
  d.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-no-close]')) { if (!f.saving) d.close(); return; }
    const add = t.closest('[data-no-add]');
    if (add) {
      const l = newLine(add.dataset.noAdd);
      f.lines.push(l);
      refreshItems({ focusLine: l.key });
      return;
    }
    const pick = t.closest('[data-no-pick]');
    if (pick) {
      const l = lineOf(pick);
      l.id = pick.dataset.noPick;
      delete f.search[l.key];
      refreshItems({ focusLine: l.key, focusSel: '[data-no-l="size"]' });
      return;
    }
    if (t.closest('[data-no-change]')) {
      const l = lineOf(t);
      l.id = '';
      refreshItems({ focusLine: l.key, focusSel: '[data-no-q]' });
      return;
    }
    if (t.closest('[data-no-rm]')) {
      const l = lineOf(t);
      const i = f.lines.indexOf(l);
      f.lines.splice(i, 1);
      refreshItems();
      const next = f.lines[Math.min(i, f.lines.length - 1)];
      if (next) $(`[data-no-line="${next.key}"] .nord__rm`, d)?.focus();
      else $('[data-no-add="catalog"]', d)?.focus();
      return;
    }
    const rm = t.closest('[data-no-phrm]');
    if (rm) {
      f.photos.splice(Number(rm.dataset.noPhrm), 1);
      $('[data-no-photos]', d).innerHTML = photosHtml();
      $('.nord__add', d)?.focus();
    }
  });
  // In the poster search: Enter picks the first match, arrows move through the list.
  d.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.matches('[data-no-q]') && e.key === 'Enter') {
      e.preventDefault();
      $('[data-no-pick]', t.closest('[data-no-line]'))?.click();
    } else if (t.matches('[data-no-q]') && e.key === 'ArrowDown') {
      e.preventDefault();
      $('[data-no-pick]', t.closest('[data-no-line]'))?.focus();
    } else if (t.matches('[data-no-pick]') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const all = $$('[data-no-pick]', t.closest('[data-no-line]'));
      const i = all.indexOf(t) + (e.key === 'ArrowDown' ? 1 : -1);
      if (i < 0) $('[data-no-q]', t.closest('[data-no-line]'))?.focus();
      else all[Math.min(i, all.length - 1)].focus();
    }
  });
}

/** Unit prices change with the number of posters (tiers): updated in place while a quantity is typed. */
function refreshUnits() {
  const units = unitPrices();
  f.lines.forEach((l, i) => {
    const el = $(`[data-no-line="${l.key}"] .nord__unit`, dlg());
    if (el && !(l.type === 'catalog' && !l.id)) el.textContent = money(units[i]);
  });
}

function clearFieldError(t) {
  const now = manualErrors({ customer: f.customer, lines: f.lines, total: f.total, settings: settings() });
  const key = t.dataset.noF;
  if (now[key]) return;
  const box = t.closest('.fld');
  box?.classList.remove('is-bad');
  t.removeAttribute('aria-invalid');
  t.removeAttribute('aria-describedby');
  $('.fld__err', box)?.remove();
}

/** Wires the dialog once. c: what this module may use from admin.js. */
export function initNewOrder(c) {
  ctx = c;
  bind();
}
