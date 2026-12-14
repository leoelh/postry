// The Products page of /admin (owner and staff): the posters of the sheet's
// Products tab as a grid. Search, filters, Active / Featured switches that save
// at once, an edit dialog (names, category, orientation, position), drag to
// reorder, and "Add posters": pictures uploaded in 3 MB chunks to Drive
// (Postry products/<category>), the original file, never compressed.
// Only the owner deletes (the row goes to "Products archive"; Drive keeps the
// file) and publishes. The server checks the role on every call (Code.gs).

import {
  filterProducts, byPosition, chunkRanges, toBase64, hex, nameFromFile, UPLOAD_MAX, PRODUCT_TYPES,
} from '../lib/owner.js';
import { swap, reset, plural } from './admin-ui.js';

const PAGE = 60;
const RUNS_URL = 'https://github.com/leoelh/postry/actions/workflows/deploy.yml';

let data = null;          // { canDelete, canPublish, products, categories }
let loading = false;
let failed = '';
let f = { q: '', category: '', active: '', featured: '' };
let shown = PAGE;
let mode = 'grid';        // grid | add
let changed = false;      // something saved since the page loaded: offer Publish
let publishing = false;
let publishNote = '';
const busy = new Set();   // ids being saved
let drafts = [];          // the "Add posters" review list
let adding = false;
let edit = null;          // the product in the edit dialog (a copy, with its edits)
let editBusy = false;
let editErr = '';
let dragId = '';

export function forgetProducts() {
  data = null; failed = ''; drafts.forEach((d) => URL.revokeObjectURL(d.url)); drafts = []; edit = null; changed = false;
}

const keyOf = (p) => `${p.id}|${p.row}`;
const findP = (key) => data?.products.find((p) => keyOf(p) === key);

async function fetchProducts(ctx) {
  if (loading) return;
  loading = true; failed = '';
  ctx.rerender();
  try {
    data = await ctx.call('products', {}, { timeout: 60000 });
    data.products.sort(byPosition);
  } catch (err) {
    failed = ctx.problem(err);
  } finally {
    loading = false;
    ctx.rerender();
  }
}

// ---------------------------------------------------------------- grid

function tile(p, { esc, svg }, canDrag) {
  const key = keyOf(p);
  const saving = busy.has(key);
  const sw = (field, label) => `
    <button class="tsw${p[field] ? ' is-on' : ''}" type="button" role="switch" aria-checked="${!!p[field]}" data-p-toggle="${field}" ${saving ? 'disabled' : ''}
      aria-label="${label}: ${esc(p.en)}"><span class="tsw__dot" aria-hidden="true"></span>${label}</button>`;
  return `
    <li class="ptile${p.active ? '' : ' is-off'}${saving ? ' is-busy' : ''}" data-p="${esc(key)}"${canDrag ? ' draggable="true"' : ''}>
      <button class="ptile__img${p.orient === 'Horizontal' ? ' is-wide' : ''}" type="button" data-p-edit aria-label="Edit ${esc(p.en)}">
        ${p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : `<span class="ptile__none">${svg('image', 22)}</span>`}
        ${p.dupId ? '<span class="ptile__flag" title="Two rows share this ID">Same ID</span>' : ''}
      </button>
      <div class="ptile__body">
        <button class="ptile__name" type="button" data-p-edit title="${esc(p.en)}" dir="auto">${esc(p.en || '(no name)')}</button>
        <span class="ptile__meta"><span class="ptile__cat">${esc(p.category || 'No category')}</span><span class="ptile__id num">${esc(p.id)}</span></span>
        <span class="ptile__sw">${sw('active', 'Active')}${sw('featured', 'Featured')}</span>
      </div>
    </li>`;
}

function filters({ esc, svg }) {
  const segs = (name, opts) => `<div class="seg" role="group" aria-label="${name}">${opts.map(([v, l]) =>
    `<button type="button" aria-pressed="${f[name.toLowerCase()] === v}" data-p-filter="${name.toLowerCase()}" data-v="${v}">${l}</button>`).join('')}</div>`;
  return `
    <div class="pbar">
      <label class="field pbar__q">${svg('search', 16)}<span class="sr">Search posters</span>
        <input type="search" placeholder="Name or ID" value="${esc(f.q)}" data-f="p:q" data-p-q autocomplete="off" /></label>
      <select class="input pbar__cat" data-p-cat aria-label="Category"><option value="">All categories</option>
        ${data.categories.map((c) => `<option${c === f.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      ${segs('Active', [['', 'All'], ['on', 'On'], ['off', 'Off']])}
      ${segs('Featured', [['', 'All'], ['on', 'Featured'], ['off', 'Not featured']])}
    </div>`;
}

function publishBox({ esc }) {
  if (!changed && !publishNote) return '';
  if (!data.canPublish) return '<div class="notice" role="status"><p>Saved in the sheet. The shop shows the change within 30 minutes.</p></div>';
  return `<div class="notice" role="status">
    <p>${publishNote ? esc(publishNote) : 'Saved in the sheet. The shop shows it within 30 minutes, or publish now (about 3 minutes).'}${publishNote.startsWith('Publishing') ? ` <a href="${RUNS_URL}" target="_blank" rel="noopener noreferrer">Follow it on GitHub</a>` : ''}</p>
    ${changed ? `<button class="btn btn--gold btn--sm" type="button" data-p-publish${publishing ? ' disabled' : ''}>${publishing ? 'Publishing…' : 'Publish now'}</button>` : ''}
  </div>`;
}

// ---------------------------------------------------------------- add posters

const draftCats = () => data.categories;

function draftRow(d, { esc, svg }) {
  const dis = adding || d.state === 'done' ? ' disabled' : '';
  const k = esc(d.key);
  const stateText = {
    hashing: 'Checking the picture…', ready: '', uploading: `Uploading ${Math.round(d.progress * 100)}%`, saving: 'Adding to Products…',
    done: `Added as ${d.id}`, error: d.error,
  }[d.state] || '';
  return `
    <li class="draft" data-d="${k}" data-state="${d.state}">
      <div class="draft__img${d.orient === 'Horizontal' ? ' is-wide' : ''}"><img src="${esc(d.url)}" alt="" /></div>
      <div class="draft__f">
        <div class="draft__names">
          <label class="lbl">English name<input class="input" data-f="d:${k}:en" data-d-f="en" value="${esc(d.en)}" maxlength="80" ${dis} /></label>
          <label class="lbl">French${d.fr && d.frAuto ? ' <small>suggested</small>' : ''}<input class="input" data-f="d:${k}:fr" data-d-f="fr" value="${esc(d.fr)}" maxlength="80" ${dis} /></label>
          <label class="lbl">Arabic${d.ar && d.arAuto ? ' <small>suggested</small>' : ''}<input class="input" data-f="d:${k}:ar" data-d-f="ar" value="${esc(d.ar)}" maxlength="80" dir="rtl" lang="ar" ${dis} /></label>
        </div>
        <div class="draft__opts">
          <label class="lbl">Category
            <select class="input" data-f="d:${k}:cat" data-d-f="category"${dis}>
              <option value="">Choose…</option>
              ${draftCats().map((c) => `<option${c === d.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}
              ${d.category && !draftCats().includes(d.category) ? `<option selected>${esc(d.category)}</option>` : ''}
              <option value="__new">New category…</option>
            </select></label>
          ${d.newCat ? `<label class="lbl">New category<input class="input" data-f="d:${k}:newcat" data-d-f="newcat" value="${esc(d.newCatText || '')}" maxlength="40" ${dis} /></label>` : ''}
          <div class="seg draft__orient" role="group" aria-label="Orientation">
            ${['Vertical', 'Horizontal'].map((o) => `<button type="button" aria-pressed="${d.orient === o}" data-d-orient="${o}"${dis}>${o}</button>`).join('')}
          </div>
          <label class="check check--sm"><input type="checkbox" data-d-f="active" ${d.active ? 'checked' : ''}${dis} />Active on the shop</label>
          <label class="check check--sm"><input type="checkbox" data-d-f="featured" ${d.featured ? 'checked' : ''}${dis} />Featured</label>
        </div>
        ${d.dup ? `<p class="draft__dup">${svg('alert', 14)}<span>Already in Products: <b>${esc(d.dup.id)}</b> · ${esc(d.dup.en)}.</span>
          ${d.state !== 'done' ? `<label class="check check--sm"><input type="checkbox" data-d-f="force" ${d.force ? 'checked' : ''}${dis} />Add it anyway</label>` : ''}</p>` : ''}
        <p class="draft__state" role="status">${esc(stateText)}${d.state === 'uploading' ? `<progress max="1" value="${d.progress}"></progress>` : ''}</p>
      </div>
      <button class="iconbtn iconbtn--ghost draft__x" type="button" data-d-remove aria-label="Remove ${esc(d.en || d.name)} from the list"${adding ? ' disabled' : ''}>${svg('close', 16)}</button>
    </li>`;
}

function addView(ctx) {
  const { esc, svg } = ctx;
  const todo = drafts.filter((d) => d.state !== 'done');
  const blocked = todo.filter((d) => draftProblem(d));
  return `
    <div class="head">
      <div><h1 class="head__title">Add posters</h1>
      <p class="head__sub">Each picture is saved as it is in Drive (Postry products/category), named after its English name. Check the names, then add them.</p></div>
      <div class="head__acts"><button class="btn btn--ghost btn--sm" type="button" data-p-back${adding ? ' disabled' : ''}>Back to products</button></div>
    </div>
    <label class="drop" data-drop>
      <input type="file" accept="${PRODUCT_TYPES.join(',')}" multiple data-p-files class="sr" />
      ${svg('image', 22)}<span><b>Choose pictures</b> or drop them here</span><span class="sub">JPEG, PNG, WebP or TIFF, up to 45 MB each</span>
    </label>
    ${drafts.length ? `<ul class="drafts">${drafts.map((d) => draftRow(d, ctx)).join('')}</ul>` : ''}
    ${todo.length ? `<div class="savebar">
      <span class="savebar__t">${blocked.length ? `<span class="bad">${esc(draftProblem(blocked[0]))}</span>` : plural(todo.length, 'poster')}</span>
      <button class="btn btn--gold btn--sm" type="button" data-d-add${adding || blocked.length ? ' disabled' : ''}>${adding ? 'Adding…' : `Add ${plural(todo.length, 'poster')}`}</button>
    </div>` : ''}`;
}

function draftProblem(d) {
  if (d.state === 'hashing') return 'Still checking the pictures…';
  if (!d.en.trim()) return 'Every poster needs an English name';
  if (!(d.newCat ? d.newCatText?.trim() : d.category)) return 'Choose a category for every poster';
  if (d.dup && !d.force) return 'A picture is already in Products: remove it or tick “Add it anyway”';
  if (d.tooBig) return 'A picture is over 45 MB';
  return '';
}

async function addFiles(files, ctx) {
  const list = [...files].filter((file) => PRODUCT_TYPES.includes(file.type));
  if (list.length < files.length) ctx.toast('Some files were skipped: only JPEG, PNG, WebP or TIFF pictures.');
  const cat = f.category || '';
  const fresh = list.map((file) => ({
    key: Math.random().toString(36).slice(2, 10), file, name: file.name, url: URL.createObjectURL(file),
    en: nameFromFile(file.name), fr: '', ar: '', frAuto: false, arAuto: false, category: cat, newCat: false, newCatText: '',
    orient: 'Vertical', active: false, featured: false, force: false, dup: null, tooBig: file.size > UPLOAD_MAX,
    state: 'hashing', progress: 0, error: '', hash: '', id: '',
  }));
  drafts.push(...fresh);
  ctx.rerender();
  for (const d of fresh) {
    // Orientation from the picture itself.
    const img = new Image();
    img.onload = () => { d.orient = img.naturalWidth > img.naturalHeight ? 'Horizontal' : 'Vertical'; ctx.rerender(); };
    img.src = d.url;
    try {
      d.hash = hex(await crypto.subtle.digest('SHA-256', await d.file.arrayBuffer()));
    } catch { d.hash = ''; }
    // The same picture twice in this list, or already in the loaded products.
    const twin = drafts.find((x) => x !== d && x.hash && x.hash === d.hash && drafts.indexOf(x) < drafts.indexOf(d));
    const known = data.products.find((p) => p.hash && p.hash === d.hash);
    if (twin) d.dup = { id: 'this list', en: twin.en || twin.name };
    else if (known) d.dup = { id: known.id, en: known.en };
    d.state = 'ready';
    if (d.en) suggest(d, ctx);
  }
  // Older posters may not have their picture hash yet: ask the server too.
  const hashes = fresh.filter((d) => d.hash && !d.dup).map((d) => d.hash);
  if (hashes.length) {
    try {
      const r = await ctx.call('productCheck', { hashes });
      fresh.forEach((d) => { if (!d.dup && r.dups?.[d.hash]) d.dup = r.dups[d.hash]; });
    } catch {}
  }
  ctx.rerender();
}

/** French and Arabic suggestions for one draft, half a second after its English name stops changing. */
function suggest(d, ctx) {
  const en = d.en.trim();
  if (!en || (d.fr && !d.frAuto && d.ar && !d.arAuto)) return;
  clearTimeout(d.timer);
  d.timer = setTimeout(async () => {
    try {
      const r = await ctx.call('productTranslate', { text: en });
      if (d.en.trim() !== en) return;
      if (!d.fr || d.frAuto) { d.fr = r.fr || ''; d.frAuto = true; }
      if (!d.ar || d.arAuto) { d.ar = r.ar || ''; d.arAuto = true; }
      ctx.rerender();
    } catch {}
  }, 500);
}

async function uploadOne(d, ctx) {
  const ranges = chunkRanges(d.file.size);
  const uploadId = (crypto.randomUUID?.() || `${Date.now()}${Math.random()}`).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 32);
  d.state = 'uploading'; d.progress = 0; d.error = '';
  ctx.rerender();
  for (let i = 0; i < ranges.length; i++) {
    const [a, b] = ranges[i];
    const data64 = toBase64(new Uint8Array(await d.file.slice(a, b).arrayBuffer()));
    let tries = 0;
    for (;;) {
      try {
        await ctx.call('productUpload', { uploadId, index: i, count: ranges.length, data: data64 }, { write: true, timeout: 120000 });
        break;
      } catch (err) {
        if (++tries >= 3 || !['network', 'timeout'].includes(err.code)) throw err;
      }
    }
    d.progress = (i + 1) / ranges.length;
    ctx.rerender();
  }
  d.state = 'saving';
  ctx.rerender();
  const r = await ctx.call('productAdd', {
    uploadId, count: ranges.length, mime: d.file.type, hash: d.hash,
    en: d.en.trim(), fr: d.fr.trim(), ar: d.ar.trim(), category: (d.newCat ? d.newCatText : d.category).trim(),
    orient: d.orient, active: d.active, featured: d.featured, force: !!d.force,
  }, { write: true, timeout: 120000 });
  d.state = 'done';
  d.id = r.product.id;
  data.products.push(r.product);
  const cat = r.product.category;
  if (cat && !data.categories.includes(cat)) data.categories = [...data.categories, cat].sort((x, y) => x.localeCompare(y));
}

async function addAll(ctx) {
  if (adding) return;
  adding = true;
  ctx.rerender();
  let ok = 0;
  for (const d of drafts.filter((x) => x.state !== 'done')) {
    try {
      await uploadOne(d, ctx);
      ok++;
      changed = true;
    } catch (err) {
      d.state = 'error';
      if (err.code === 'product-duplicate') {
        const [id, ...en] = String(err.detail || '').split(' · ');
        d.dup = { id, en: en.join(' · ') };
        d.error = 'Not added: this picture is already in Products.';
      } else d.error = `Not added. ${ctx.problem(err)}`;
    }
    ctx.rerender();
  }
  adding = false;
  data.products.sort(byPosition);
  if (ok) ctx.toast(`${plural(ok, 'poster')} added${drafts.some((d) => d.state === 'error') ? '; some were not' : ''}.`);
  ctx.rerender();
}

// ---------------------------------------------------------------- edit dialog

let dlg = null;
function dialog(ctx) {
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.className = 'amxb pdlg';
  dlg.setAttribute('aria-labelledby', 'pdlg-t');
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => { edit = null; editErr = ''; });
  dlg.addEventListener('click', (e) => onDialogClick(e, ctx()));
  dlg.addEventListener('input', (e) => {
    const el = e.target.closest('[data-e]');
    if (!el || !edit) return;
    const k = el.dataset.e;
    if (k === 'category' && el.value === '__new') { edit.newCat = true; edit.category = ''; }
    else if (k === 'category') { edit.newCat = false; edit.category = el.value; }
    else edit[k] = el.type === 'checkbox' ? el.checked : el.value;
    renderDialog(ctx());
  });
  return dlg;
}

function renderDialog(ctx) {
  if (!edit || !dlg) return;
  const { esc, svg } = ctx;
  const p = findP(edit.key) || edit.orig;
  const dirty = ['en', 'fr', 'ar', 'category', 'orient', 'position', 'active', 'featured'].some((k) => String(edit[k]) !== String(p[k]));
  const cats = data.categories;
  const html = `
    <div class="amxb__head">
      <div><h2 class="amxb__title" id="pdlg-t">Edit poster</h2><p class="sub num">${esc(p.id)}${/^https:\/\//.test(p.image || '') ? ` · <a href="${esc(p.image)}" target="_blank" rel="noopener noreferrer">Open in Drive</a>` : ''}</p></div>
      <button class="iconbtn iconbtn--ghost" type="button" data-e-close aria-label="Close">${svg('close')}</button>
    </div>
    <div class="pdlg__body">
      <div class="pdlg__img${edit.orient === 'Horizontal' ? ' is-wide' : ''}">${p.thumb ? `<img src="${esc(p.thumb)}" alt="" referrerpolicy="no-referrer" />` : svg('image', 28)}</div>
      <div class="pdlg__f">
        <label class="lbl">English name <small>also the Drive file name</small><input class="input" data-f="e:en" data-e="en" value="${esc(edit.en)}" maxlength="80" /></label>
        <label class="lbl">French<input class="input" data-f="e:fr" data-e="fr" value="${esc(edit.fr)}" maxlength="80" /></label>
        <label class="lbl">Arabic<input class="input" data-f="e:ar" data-e="ar" value="${esc(edit.ar)}" maxlength="80" dir="rtl" lang="ar" /></label>
        <button class="btn btn--ghost btn--sm" type="button" data-e-suggest>Suggest French and Arabic from English</button>
        <div class="pdlg__row">
          <label class="lbl">Category
            <select class="input" data-f="e:cat" data-e="category">
              ${cats.map((c) => `<option${c === edit.category && !edit.newCat ? ' selected' : ''}>${esc(c)}</option>`).join('')}
              ${edit.category && !cats.includes(edit.category) && !edit.newCat ? `<option selected>${esc(edit.category)}</option>` : ''}
              <option value="__new"${edit.newCat ? ' selected' : ''}>New category…</option>
            </select></label>
          ${edit.newCat ? `<label class="lbl">New category<input class="input" data-f="e:newcat" data-e="newCatText" value="${esc(edit.newCatText || '')}" maxlength="40" /></label>` : ''}
          <label class="lbl">Position<input class="input num" data-f="e:pos" data-e="position" value="${esc(edit.position)}" inputmode="numeric" /></label>
        </div>
        <div class="pdlg__row">
          <div class="seg" role="group" aria-label="Orientation">${['Vertical', 'Horizontal'].map((o) => `<button type="button" aria-pressed="${edit.orient === o}" data-e-orient="${o}">${o}</button>`).join('')}</div>
          <label class="check check--sm"><input type="checkbox" data-e="active" ${edit.active ? 'checked' : ''} />Active</label>
          <label class="check check--sm"><input type="checkbox" data-e="featured" ${edit.featured ? 'checked' : ''} />Featured</label>
        </div>
        ${editErr ? `<p class="bad" role="alert">${esc(editErr)}</p>` : ''}
      </div>
    </div>
    <div class="amxb__foot">
      ${data.canDelete ? `<button class="btn btn--ghost btn--sm pdlg__del" type="button" data-e-delete${editBusy ? ' disabled' : ''}>${svg('trash', 16)}Delete</button>` : ''}
      <div class="amxb__btns">
        <button class="btn btn--ghost btn--sm" type="button" data-e-close>Cancel</button>
        <button class="btn btn--gold btn--sm" type="button" data-e-save${editBusy || !dirty ? ' disabled' : ''}>${editBusy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>`;
  swap(dlg, html);
}

function openEdit(p, ctx) {
  edit = { key: keyOf(p), orig: p, en: p.en, fr: p.fr, ar: p.ar, category: p.category, orient: p.orient, position: p.position, active: p.active, featured: p.featured, newCat: false, newCatText: '' };
  editErr = '';
  const d = dialog(ctx.getCtx);
  reset(d);
  renderDialog(ctx);
  d.showModal();
}

async function onDialogClick(e, ctx) {
  const t = e.target;
  if (t === dlg || t.closest('[data-e-close]')) { dlg.close(); return; }
  if (!edit) return;
  const o = t.closest('[data-e-orient]');
  if (o) { edit.orient = o.dataset.eOrient; renderDialog(ctx); return; }
  if (t.closest('[data-e-suggest]')) {
    try {
      const r = await ctx.call('productTranslate', { text: edit.en });
      if (edit) { edit.fr = r.fr || edit.fr; edit.ar = r.ar || edit.ar; renderDialog(ctx); }
    } catch (err) { editErr = ctx.problem(err); renderDialog(ctx); }
    return;
  }
  if (t.closest('[data-e-save]') && !editBusy) {
    const p = findP(edit.key);
    if (!p) { editErr = 'This poster changed in the sheet. Close and open it again.'; renderDialog(ctx); return; }
    const cat = edit.newCat ? String(edit.newCatText || '').trim() : edit.category;
    const fields = {};
    ['en', 'fr', 'ar', 'orient', 'active', 'featured'].forEach((k) => { if (String(edit[k]).trim() !== String(p[k])) fields[k] = typeof edit[k] === 'string' ? edit[k].trim() : edit[k]; });
    if (cat !== p.category) fields.category = cat;
    if (!String(edit.en).trim()) { editErr = 'The English name can’t be empty.'; renderDialog(ctx); return; }
    const pos = Number(edit.position);
    if (String(edit.position) !== String(p.position) && !(Number.isInteger(pos) && pos >= 1)) { editErr = 'The position is a whole number, 1 or more.'; renderDialog(ctx); return; }
    editBusy = true; editErr = '';
    renderDialog(ctx);
    try {
      let renamed = false;
      if (Object.keys(fields).length) {
        const r = await ctx.call('productSave', { id: p.id, row: p.row, fields }, { write: true });
        Object.assign(p, r.product);
        renamed = !!r.renamed;
      }
      if (String(edit.position) !== String(p.position)) await moveTo(p, pos, ctx);
      changed = true;
      if (fields.category && !data.categories.includes(fields.category)) data.categories = [...data.categories, fields.category].sort((a, b) => a.localeCompare(b));
      dlg.close();
      ctx.toast(renamed ? 'Saved. The Drive file has the new name too.' : 'Saved.');
    } catch (err) {
      editErr = `Not saved. ${ctx.problem(err)}`;
    }
    editBusy = false;
    renderDialog(ctx);
    ctx.rerender();
    return;
  }
  if (t.closest('[data-e-delete]') && !editBusy) {
    const p = findP(edit.key);
    if (!p || !confirm(`Delete “${p.en}”? It goes off the shop and its row moves to the Products archive tab. The picture stays in Drive.`)) return;
    editBusy = true;
    renderDialog(ctx);
    try {
      await ctx.call('productDelete', { id: p.id, row: p.row }, { write: true });
      changed = true;
      dlg.close();
      ctx.toast(`${p.en} deleted. Its row is in the Products archive tab.`);
      data = null; // rows below it moved up: load again
    } catch (err) {
      editErr = `Not deleted. ${ctx.problem(err)}`;
    }
    editBusy = false;
    if (dlg.open) renderDialog(ctx);
    ctx.rerender();
  }
}

/** Moves a poster to position n (1 = first) in the full list. */
async function moveTo(p, n, ctx) {
  const order = data.products.slice().sort(byPosition).filter((x) => x !== p);
  const before = order[n - 1];
  await move(p, before, ctx);
}

async function move(p, before, ctx) {
  const r = await ctx.call('productMove', { id: p.id, row: p.row, before: before?.id, beforeRow: before?.row }, { write: true });
  const pos = new Map((r.positions || []).map((x) => [`${x.id}|${x.row}`, x.position]));
  data.products.forEach((x) => { if (pos.has(keyOf(x))) x.position = pos.get(keyOf(x)); });
  data.products.sort(byPosition);
  changed = true;
}

// ---------------------------------------------------------------- page

/** @param {{ state, esc, svg, call, toast, problem, rerender }} ctx */
export function renderProducts(box, ctx) {
  const { esc } = ctx;
  if (!data && !loading && !failed) queueMicrotask(() => fetchProducts(ctx));
  if (mode === 'add' && data) { swap(box, addView(ctx)); return; }
  const head = (sub) => `
    <div class="head">
      <div><h1 class="head__title">Products</h1><p class="head__sub">${sub}</p></div>
      <div class="head__acts"><button class="btn btn--gold btn--sm" type="button" data-p-add${data ? '' : ' disabled'}>${ctx.svg('image', 16)}Add posters</button></div>
    </div>`;
  if (!data) {
    swap(box, head('Posters of the shop') + (failed
      ? `<div class="state state--error"><p class="state__title">Products did not load</p><p class="state__text">${esc(failed)}</p><button class="btn btn--ghost btn--sm" type="button" data-p-reload>Try again</button></div>`
      : '<div class="state"><p class="state__text">Loading products…</p></div>'));
    return;
  }
  const all = data.products;
  const list = filterProducts(all, f);
  const on = all.filter((p) => p.active).length;
  const canDrag = matchMedia('(pointer: fine)').matches && !adding;
  swap(box, `${head(`${plural(all.length, 'poster')} · ${on} on the shop${data.canDelete ? '' : ' · only the owner can delete'}`)}
    ${publishBox(ctx)}
    ${filters(ctx)}
    <p class="sub pcount">${list.length === all.length ? `${plural(all.length, 'poster')}, in shop order${canDrag ? ' · drag a tile to move it' : ''}` : `${plural(list.length, 'poster')} found`}</p>
    ${list.length ? `<ul class="pgrid">${list.slice(0, shown).map((p) => tile(p, ctx, canDrag)).join('')}</ul>`
      : '<div class="state"><p class="state__title">No poster matches</p><p class="state__text">Change the search or the filters.</p></div>'}
    ${list.length > shown ? `<p class="more"><button class="btn btn--ghost btn--sm" type="button" data-p-more>Show ${Math.min(PAGE, list.length - shown)} more <span class="muted">(${list.length - shown} left)</span></button></p>` : ''}`);
}

/** @param {() => { esc, svg, call, toast, problem, rerender }} getCtx */
export function bindProducts(box, getCtx) {
  const ctxWith = () => ({ ...getCtx(), getCtx });
  box.addEventListener('input', (e) => {
    const ctx = getCtx();
    if (e.target.closest('[data-p-q]')) { f.q = e.target.value; shown = PAGE; ctx.rerender(); return; }
    const df = e.target.closest('[data-d-f]');
    if (df) {
      const d = drafts.find((x) => x.key === df.closest('[data-d]').dataset.d);
      if (!d) return;
      const k = df.dataset.dF;
      if (df.type === 'checkbox') d[k] = df.checked;
      else if (k === 'category') {
        d.newCat = df.value === '__new';
        d.category = d.newCat ? '' : df.value;
      } else if (k === 'newcat') d.newCatText = df.value;
      else {
        d[k] = df.value;
        if (k === 'fr') d.frAuto = false;
        if (k === 'ar') d.arAuto = false;
        if (k === 'en') suggest(d, ctx);
      }
      ctx.rerender();
    }
  });
  box.addEventListener('change', (e) => {
    const ctx = getCtx();
    if (e.target.closest('[data-p-cat]')) { f.category = e.target.value; shown = PAGE; ctx.rerender(); return; }
    if (e.target.closest('[data-p-files]')) { addFiles(e.target.files, ctx); e.target.value = ''; }
  });
  box.addEventListener('click', async (e) => {
    const ctx = getCtx();
    const t = e.target;
    const flt = t.closest('[data-p-filter]');
    if (flt) { f[flt.dataset.pFilter] = flt.dataset.v; shown = PAGE; ctx.rerender(); return; }
    if (t.closest('[data-p-more]')) { shown += PAGE; ctx.rerender(); return; }
    if (t.closest('[data-p-reload]')) { failed = ''; ctx.rerender(); return; }
    if (t.closest('[data-p-add]')) { mode = 'add'; ctx.rerender(); scrollTo(0, 0); return; }
    if (t.closest('[data-p-back]')) {
      mode = 'grid';
      drafts.filter((d) => d.state === 'done').forEach((d) => URL.revokeObjectURL(d.url));
      drafts = drafts.filter((d) => d.state !== 'done');
      ctx.rerender(); return;
    }
    if (t.closest('[data-d-add]')) { addAll(ctx); return; }
    const dr = t.closest('[data-d]');
    if (dr) {
      const d = drafts.find((x) => x.key === dr.dataset.d);
      if (!d) return;
      if (t.closest('[data-d-remove]')) { URL.revokeObjectURL(d.url); drafts = drafts.filter((x) => x !== d); ctx.rerender(); return; }
      const o = t.closest('[data-d-orient]');
      if (o) { d.orient = o.dataset.dOrient; ctx.rerender(); }
      return;
    }
    if (t.closest('[data-p-publish]') && !publishing) {
      publishing = true;
      ctx.rerender();
      try {
        await ctx.call('publishCatalog', {}, { write: true });
        publishNote = 'Publishing. The shop will be up to date in about 3 minutes.';
        changed = false;
      } catch (err) {
        publishNote = ctx.problem(err);
      }
      publishing = false;
      ctx.rerender();
      return;
    }
    const tileEl = t.closest('[data-p]');
    if (!tileEl) return;
    const p = findP(tileEl.dataset.p);
    if (!p) return;
    if (t.closest('[data-p-edit]')) { openEdit(p, ctxWith()); return; }
    const tg = t.closest('[data-p-toggle]');
    if (tg && !busy.has(keyOf(p))) {
      const field = tg.dataset.pToggle;
      const was = p[field];
      p[field] = !was;
      busy.add(keyOf(p));
      ctx.rerender();
      try {
        await ctx.call('productSave', { id: p.id, row: p.row, fields: { [field]: !was } }, { write: true });
        changed = true;
        publishNote = '';
      } catch (err) {
        p[field] = was;
        ctx.toast(`Not saved. ${ctx.problem(err)}`, { danger: true });
      }
      busy.delete(keyOf(p));
      ctx.rerender();
    }
  });

  // Drag a tile onto another: it goes just before it.
  box.addEventListener('dragstart', (e) => {
    const el = e.target.closest?.('[data-p]');
    if (!el) return;
    dragId = el.dataset.p;
    el.classList.add('is-drag');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  box.addEventListener('dragend', (e) => {
    e.target.closest?.('[data-p]')?.classList.remove('is-drag');
    box.querySelectorAll('.is-over').forEach((x) => x.classList.remove('is-over'));
    dragId = '';
  });
  box.addEventListener('dragover', (e) => {
    const el = e.target.closest?.('[data-p]');
    if (!dragId || !el || el.dataset.p === dragId) return;
    e.preventDefault();
    box.querySelectorAll('.is-over').forEach((x) => x !== el && x.classList.remove('is-over'));
    el.classList.add('is-over');
  });
  box.addEventListener('drop', async (e) => {
    const el = e.target.closest?.('[data-p]');
    if (!dragId || !el) return;
    e.preventDefault();
    const ctx = getCtx();
    const p = findP(dragId);
    const before = findP(el.dataset.p);
    dragId = '';
    if (!p || !before || p === before) return;
    // Show it at once, then save.
    const snapshot = data.products.map((x) => [x, x.position]);
    const order = data.products.slice().sort(byPosition).filter((x) => x !== p);
    order.splice(order.indexOf(before), 0, p);
    order.forEach((x, i) => (x.position = i + 1));
    data.products.sort(byPosition);
    busy.add(keyOf(p));
    ctx.rerender();
    try {
      await move(p, before, ctx);
      publishNote = '';
    } catch (err) {
      snapshot.forEach(([x, pos]) => (x.position = pos));
      data.products.sort(byPosition);
      ctx.toast(`Not moved. ${ctx.problem(err)}`, { danger: true });
    }
    busy.delete(keyOf(p));
    ctx.rerender();
  });

  // Pictures dropped on the "Add posters" page.
  box.addEventListener('dragover', (e) => { if (mode === 'add' && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); box.querySelector('[data-drop]')?.classList.add('is-over'); } });
  box.addEventListener('dragleave', (e) => { if (e.target.closest?.('[data-drop]')) e.target.closest('[data-drop]').classList.remove('is-over'); });
  box.addEventListener('drop', (e) => {
    if (mode !== 'add' || !e.dataTransfer?.files?.length) return;
    e.preventDefault();
    box.querySelector('[data-drop]')?.classList.remove('is-over');
    addFiles(e.dataTransfer.files, getCtx());
  });
}

/** Unsaved drafts or an upload running? */
export const productsBusy = () => adding || drafts.some((d) => d.state !== 'done');
