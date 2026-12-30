// The Templates page of /admin (owner): the photo gift designs. The designs
// themselves are part of the site (src/data/templates.json); here they are
// switched on or off, featured, put in order, filed under a category and given
// their own price (Templates tab of the sheet). Also the switch that shows the
// photo gifts on the shop, and their usual prices (Settings tab).
import LIST from '../data/templates.json';
import { CATEGORIES, mergeTemplates, mockOf } from '../lib/gift.js';
import { swap, reset, plural } from './admin-ui.js';

const CAT = { couples: 'Couples', 'family-baby': 'Family & baby', 'friends-birthdays': 'Friends & birthdays', calendars: 'Calendars', 'minimal-text': 'Minimal / text' };
let data = null;      // { templates (the sheet's rows), shop: { open, a4, a3, free }, posters: { a4, a3 } }
let loading = false;
let failed = '';
let busy = '';        // id being saved, or 'shop'
let price = null;     // the two usual prices while they are typed
let edit = null;      // the template in the dialog
let dlg = null;

export function forgetTemplates() { data = null; failed = ''; price = null; edit = null; }

const all = () => mergeTemplates(LIST, data.templates, { all: true });
const MONEY = /^\d{0,4}([.,]\d{1,2})?$/;

async function load(ctx) {
  if (loading) return;
  loading = true; failed = '';
  try { data = await ctx.call('templates'); } catch (err) { failed = ctx.problem(err); }
  loading = false;
  ctx.rerender();
}

/** Sends a change; the answer is the new state of the page. */
async function send(op, body, key, ctx, done) {
  if (busy) return false;
  busy = key;
  ctx.rerender();
  let ok = false;
  try {
    data = await ctx.call(op, body, { write: true });
    ok = true;
    if (done) ctx.toast(done);
  } catch (err) {
    ctx.toast(`Not saved. ${ctx.problem(err)}`, { danger: true });
  }
  busy = '';
  ctx.rerender();
  return ok;
}

function tile(t, i, list, { esc, svg }) {
  const sw = (field, label) => `<button class="tsw${t[field] ? ' is-on' : ''}" type="button" role="switch" aria-checked="${!!t[field]}" data-t-toggle="${field}"${busy ? ' disabled' : ''} aria-label="${label}: ${esc(t.name)}"><span class="tsw__dot" aria-hidden="true"></span>${label}</button>`;
  const near = (j) => list[j] && list[j].featured === t.featured; // featured designs stay first
  const own = [t.priceA4 && `A4 ${t.priceA4}`, t.priceA3 && `A3 ${t.priceA3}`].filter(Boolean).join(' · ');
  return `<li class="ptile${t.active ? '' : ' is-off'}${busy === t.id ? ' is-busy' : ''}" data-t="${esc(t.id)}">
    <button class="ptile__img ptile__img--gift" type="button" data-t-edit aria-label="Edit ${esc(t.name)}"><img src="${esc(mockOf(t))}" alt="" loading="lazy" decoding="async" /></button>
    <div class="ptile__body">
      <button class="ptile__name" type="button" data-t-edit title="${esc(t.name)}">${esc(t.name)}</button>
      <span class="ptile__meta"><span class="ptile__cat">${esc(CAT[t.category] || t.category)}</span><span class="num">${t.free ? `1 to ${t.photos} photos` : plural(t.photos, 'photo')}</span></span>
      ${own ? `<span class="ptile__meta"><span class="ptile__cat">Own price: ${esc(own)} MAD</span></span>` : ''}
      <span class="ptile__sw">${sw('active', 'On')}${sw('featured', 'Featured')}
        <span class="tmove"><button class="iconbtn iconbtn--ghost" type="button" data-t-move="-1" aria-label="Move ${esc(t.name)} earlier"${busy || !near(i - 1) ? ' disabled' : ''}>←</button><button class="iconbtn iconbtn--ghost" type="button" data-t-move="1" aria-label="Move ${esc(t.name)} later"${busy || !near(i + 1) ? ' disabled' : ''}>→</button></span></span>
    </div></li>`;
}

export function renderTemplates(box, ctx) {
  const { esc, svg } = ctx;
  if (!data) {
    swap(box, `<div class="head"><div><h1 class="head__title">Templates</h1><p class="head__sub">Photo gifts customers fill in themselves</p></div></div>${failed
      ? `<div class="state state--error"><p class="state__title">Templates did not load</p><p class="state__text">${esc(failed)}</p><button class="btn btn--ghost btn--sm" type="button" data-t-reload>Try again</button></div>`
      : '<div class="state"><p class="state__text">Loading templates…</p></div>'}`);
    if (!failed) load(ctx);
    return;
  }
  const list = all();
  const { shop, posters } = data;
  const p = price || { a4: shop.a4 || '', a3: shop.a3 || '' };
  const bad = !MONEY.test(p.a4) || !MONEY.test(p.a3);
  swap(box, `
    <div class="head"><div><h1 class="head__title">Templates</h1><p class="head__sub">${plural(list.length, 'design')} · ${list.filter((t) => t.active).length} on</p></div>
      <div class="head__acts"><a class="btn btn--ghost btn--sm" href="/cadeau-photo?preview" target="_blank" rel="noopener">${svg('external', 16)}Try the page</a></div></div>
    <section class="sec sec--card tshop">
      <div class="tshop__on"><button class="tsw${shop.open ? ' is-on' : ''}" type="button" role="switch" aria-checked="${!!shop.open}" data-t-open${busy ? ' disabled' : ''}><span class="tsw__dot" aria-hidden="true"></span>${shop.open ? 'On the shop' : 'Hidden from customers'}</button>
        <p class="sub">${shop.open ? 'Customers see the photo gifts. Switch off to hide the page.' : 'Only “Try the page” shows them. Check the Canva licences, then switch on.'}</p></div>
      <div class="tshop__on"><button class="tsw${shop.free ? ' is-on' : ''}" type="button" role="switch" aria-checked="${!!shop.free}" data-t-free${busy ? ' disabled' : ''}><span class="tsw__dot" aria-hidden="true"></span>Free delivery</button>
        <p class="sub">${shop.free ? 'Any order with a photo gift is delivered free, posters included.' : 'Off: photo gifts pay delivery like posters.'}</p></div>
      <div class="tshop__p">
        <label class="lbl">Price A4 (MAD)<input class="input num" inputmode="decimal" data-f="t:a4" data-t-price="a4" value="${esc(p.a4)}" placeholder="${esc(posters.a4)}" /></label>
        <label class="lbl">Price A3 (MAD)<input class="input num" inputmode="decimal" data-f="t:a3" data-t-price="a3" value="${esc(p.a3)}" placeholder="${esc(posters.a3)}" /></label>
        <button class="btn btn--gold btn--sm" type="button" data-t-prices${busy || bad || !price ? ' disabled' : ''}>Save prices</button>
      </div>
      <p class="sub">Empty = the same prices as the posters, with the 2 and 3+ poster prices. A price typed here is the same for 1, 2 or 3+. A photo gift always counts as a poster for free delivery and the discount.</p>
    </section>
    <ul class="pgrid">${list.map((t, i) => tile(t, i, list, ctx)).join('')}</ul>`);
}

// ---------------------------------------------------------------- the dialog of one design

function renderDialog({ esc, svg }, err = '') {
  swap(dlg, `
    <div class="amxb__head"><div><h2 class="amxb__title" id="tdlg-t">Edit design</h2><p class="sub">${esc(edit.id)}</p></div><button class="iconbtn iconbtn--ghost" type="button" data-td-close aria-label="Close">${svg('close')}</button></div>
    <div class="pdlg__body"><div class="pdlg__img"><img src="${esc(mockOf(edit))}" alt="" /></div>
      <div class="pdlg__f">
        <label class="lbl">Name on the shop<input class="input" data-f="td:name" data-td="name" value="${esc(edit.name)}" maxlength="60" /></label>
        <label class="lbl">Category<select class="input" data-f="td:cat" data-td="category">${CATEGORIES.map((c) => `<option value="${c}"${c === edit.category ? ' selected' : ''}>${esc(CAT[c])}</option>`).join('')}</select></label>
        <div class="pdlg__row"><label class="lbl">Own price A4<input class="input num" inputmode="decimal" data-f="td:a4" data-td="priceA4" value="${esc(edit.priceA4 ?? '')}" /></label>
          <label class="lbl">Own price A3<input class="input num" inputmode="decimal" data-f="td:a3" data-td="priceA3" value="${esc(edit.priceA3 ?? '')}" /></label></div>
        <p class="sub">Empty = the usual photo gift price.</p>
        ${err ? `<p class="bad" role="alert">${esc(err)}</p>` : ''}
      </div></div>
    <div class="amxb__foot"><div class="amxb__btns"><button class="btn btn--ghost btn--sm" type="button" data-td-close>Cancel</button><button class="btn btn--gold btn--sm" type="button" data-td-save>Save</button></div></div>`);
}

function openDialog(t, getCtx) {
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.className = 'amxb pdlg';
    dlg.setAttribute('aria-labelledby', 'tdlg-t');
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => { edit = null; });
    dlg.addEventListener('input', (e) => { const k = e.target.dataset.td; if (k && edit) edit[k] = e.target.value; });
    dlg.addEventListener('click', async (e) => {
      if (e.target === dlg || e.target.closest('[data-td-close]')) return dlg.close();
      if (!e.target.closest('[data-td-save]') || !edit) return;
      const ctx = getCtx();
      if (!String(edit.name).trim()) return renderDialog(ctx, 'The name can’t be empty.');
      if (!MONEY.test(edit.priceA4 ?? '') || !MONEY.test(edit.priceA3 ?? '')) return renderDialog(ctx, 'A price is a number, like 189.');
      const change = { id: edit.id, name: edit.name.trim(), category: edit.category, priceA4: edit.priceA4 || 0, priceA3: edit.priceA3 || 0 };
      const { id } = edit;
      dlg.close();
      await send('templateSave', { changes: [change] }, id, ctx, 'Saved. The shop follows within a minute.');
    });
  }
  edit = { ...t, priceA4: t.priceA4 ?? '', priceA3: t.priceA3 ?? '' };
  reset(dlg);
  renderDialog(getCtx());
  dlg.showModal();
}

export function bindTemplates(box, getCtx) {
  box.addEventListener('input', (e) => {
    const k = e.target.dataset.tPrice;
    if (!k || !data) return;
    price = { a4: String(data.shop.a4 || ''), a3: String(data.shop.a3 || ''), ...price, [k]: e.target.value.trim() };
    getCtx().rerender();
  });
  box.addEventListener('click', async (e) => {
    const ctx = getCtx();
    if (e.target.closest('[data-t-reload]')) { failed = ''; ctx.rerender(); return; }
    if (!data || busy) return;
    if (e.target.closest('[data-t-open]')) {
      const open = !data.shop.open;
      if (open && !confirm('Show the photo gifts to customers now?')) return;
      await send('templateShop', { open }, 'shop', ctx, open ? 'The photo gifts are on the shop.' : 'Hidden from customers.');
      return;
    }
    if (e.target.closest('[data-t-free]')) {
      const free = !data.shop.free;
      await send('templateShop', { free }, 'shop', ctx, free ? 'Free delivery with a photo gift.' : 'Photo gifts pay delivery again.');
      return;
    }
    if (e.target.closest('[data-t-prices]') && price) {
      if (await send('templateShop', { a4: price.a4 || 0, a3: price.a3 || 0 }, 'shop', ctx, 'Prices saved.')) { price = null; ctx.rerender(); }
      return;
    }
    const li = e.target.closest('[data-t]');
    if (!li) return;
    const list = all();
    const i = list.findIndex((t) => t.id === li.dataset.t);
    const t = list[i];
    if (e.target.closest('[data-t-edit]')) { openDialog(t, getCtx); return; }
    const sw = e.target.closest('[data-t-toggle]');
    if (sw) { const k = sw.dataset.tToggle; await send('templateSave', { changes: [{ id: t.id, name: t.name, category: t.category, [k]: !t[k] }] }, t.id, ctx); return; }
    const mv = e.target.closest('[data-t-move]');
    if (mv) {
      const j = i + Number(mv.dataset.tMove);
      if (!list[j]) return;
      [list[i], list[j]] = [list[j], list[i]];
      // Every design gets its place written down, so the order no longer depends on the built-in list.
      const changes = list.map((x, n) => ({ x, n: n + 1 })).filter(({ x, n }) => x.position !== n).map(({ x, n }) => ({ id: x.id, name: x.name, category: x.category, position: n }));
      const d = mv.dataset.tMove;
      await send('templateSave', { changes }, t.id, ctx);
      box.querySelector(`[data-t="${CSS.escape(t.id)}"] [data-t-move="${d}"]`)?.focus();
    }
  });
}
