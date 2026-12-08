// The Archive page of /admin (owner only): orders the owner archived from the
// list. They can go back to Orders (Restore) or be deleted for good. The
// server checks the owner on every call (Code.gs: archived, restore, purge).

import { TONE, intlPhone } from '../lib/admin.js';

let list = null;      // archived orders, once loaded
let total = 0;
let loading = false;
let failed = '';
let busy = false;
let q = '';
const pick = new Set();

/** Signed out, or the archive changed elsewhere: load it again next time. */
export function forgetArchive() {
  list = null;
  total = 0;
  failed = '';
  pick.clear();
}

const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function shownOrders() {
  const t = norm(q).trim();
  if (!t) return list || [];
  const d = t.replace(/\D/g, '');
  return (list || []).filter((o) => norm(o.id).includes(t) || norm(o.name).includes(t) || norm(o.city).includes(t)
    || (d.length >= 3 && intlPhone(o.phone).includes(d.replace(/^0/, ''))));
}

async function fetchArchive(ctx) {
  if (loading) return;
  loading = true;
  failed = '';
  ctx.rerender();
  try {
    const r = await ctx.call('archived');
    list = r.orders || [];
    total = r.total ?? list.length;
    const ids = new Set(list.map((o) => o.id));
    [...pick].forEach((id) => { if (!ids.has(id)) pick.delete(id); });
  } catch (err) {
    if (err.code !== 'forbidden') failed = ctx.problem(err);
  } finally {
    loading = false;
    ctx.rerender();
  }
}

/**
 * @param {HTMLElement} box   the [data-view="archive"] section
 * @param {{ state, esc, mad, svg, when, call, toast, problem, rerender }} ctx
 */
export function renderArchive(box, ctx) {
  const { esc, mad, svg, when } = ctx;
  if (!list && !loading && !failed) queueMicrotask(() => fetchArchive(ctx));
  const head = `
    <div class="head">
      <div><h1 class="head__title">Archive</h1>
      <p class="head__sub">${list ? `${plural(total, 'archived order')} · ` : ''}only you see this page. Restore puts an order back in the list; Delete forever removes it from the sheet (its design files stay in Drive).</p></div>
      <button class="btn btn--ghost btn--sm" type="button" data-arch-reload${loading ? ' disabled' : ''}>${svg('restore', 16)}Refresh</button>
    </div>`;

  if (!list) {
    box.innerHTML = head + (failed
      ? `<div class="state"><p class="state__title">The archive did not load</p><p class="state__text">${esc(failed)}</p><button class="btn btn--ghost btn--sm" type="button" data-arch-reload>Try again</button></div>`
      : `<div class="state"><p class="state__text">Loading the archive…</p></div>`);
    return;
  }

  const shown = shownOrders();
  const nPick = shown.filter((o) => pick.has(o.id)).length;
  const row = (o) => `
    <li class="arow${pick.has(o.id) ? ' is-sel' : ''}" data-arch-id="${esc(o.id)}">
      <input type="checkbox" class="cb" data-arch-pick ${pick.has(o.id) ? 'checked' : ''} aria-label="Select ${esc(o.id)}" />
      <div class="arow__who">
        <span class="arow__name" dir="auto" title="${esc(o.name)}">${esc(o.name)}</span>
        <span class="sub"><span class="num">${esc(o.id)}</span> · <span class="num">${esc(o.phone)}</span> · <span dir="auto">${esc(o.city)}</span></span>
      </div>
      <span class="pill" data-tone="${TONE[o.status] || 'off'}"><i aria-hidden="true"></i>${esc(o.status || '—')}</span>
      <span class="arow__total num">${mad(o.total)}</span>
      <span class="arow__when sub" title="Ordered ${esc(when(o.date))}${o.archivedBy ? ` · archived by ${esc(o.archivedBy)}` : ''}">Archived ${esc(when(o.archivedAt))}</span>
    </li>`;

  const focused = document.activeElement?.matches?.('[data-arch-q]');
  box.innerHTML = head + (list.length ? `
    <div class="archbar">
      <label class="check check--sm"><input type="checkbox" data-arch-all ${shown.length && nPick === shown.length ? 'checked' : ''} /><span>Select all ${shown.length}</span></label>
      <label class="field field--search archbar__q">${svg('search', 16)}<span class="visually-hidden">Search the archive</span><input type="search" data-arch-q placeholder="Search name, phone, city or ID" value="${esc(q)}" autocomplete="off" spellcheck="false" enterkeyhint="search" /></label>
      <div class="archbar__acts">
        <button class="btn btn--gold btn--sm" type="button" data-arch-restore${pick.size && !busy ? '' : ' disabled'}>${svg('restore', 16)}Restore${pick.size ? ` ${pick.size}` : ''}</button>
        <button class="btn btn--ghost btn--sm btn--danger" type="button" data-arch-purge${pick.size && !busy ? '' : ' disabled'}>${svg('trash', 16)}Delete forever${pick.size ? ` ${pick.size}` : ''}</button>
      </div>
    </div>
    ${shown.length ? `<ul class="arows" role="list">${shown.slice(0, 500).map(row).join('')}</ul>${shown.length > 500 ? `<p class="sub">Showing 500 of ${shown.length}: search to narrow down.</p>` : ''}`
      : '<div class="state"><p class="state__title">Nothing matches this search</p></div>'}`
    : `<div class="state"><p class="state__title">The archive is empty</p><p class="state__text">Select orders in the list and choose Archive: they move here, out of everyone's way, and you can put them back at any time.</p></div>`);
  const all = box.querySelector('[data-arch-all]');
  if (all) all.indeterminate = nPick > 0 && nPick < shown.length;
  if (focused) {
    const input = box.querySelector('[data-arch-q]');
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

/** One set of listeners on the section. ctxOf() gives the current context. */
export function bindArchive(box, ctxOf) {
  let t = 0;
  box.addEventListener('input', (e) => {
    if (!e.target.matches('[data-arch-q]')) return;
    q = e.target.value;
    clearTimeout(t);
    t = setTimeout(() => ctxOf().rerender(), 120);
  });
  box.addEventListener('change', (e) => {
    const ctx = ctxOf();
    if (e.target.matches('[data-arch-all]')) {
      const ids = shownOrders().map((o) => o.id);
      const every = ids.length && ids.every((id) => pick.has(id));
      ids.forEach((id) => (every ? pick.delete(id) : pick.add(id)));
      return ctx.rerender();
    }
    if (e.target.matches('[data-arch-pick]')) {
      const id = e.target.closest('[data-arch-id]').dataset.archId;
      if (pick.has(id)) pick.delete(id); else pick.add(id);
      ctx.rerender();
    }
  });
  box.addEventListener('click', async (e) => {
    const ctx = ctxOf();
    if (e.target.closest('[data-arch-reload]')) { list = null; failed = ''; return fetchArchive(ctx); }
    // A tap on the row (not on a control) ticks it.
    const r = e.target.closest('[data-arch-id]');
    if (r && !e.target.closest('input, a, button')) {
      const id = r.dataset.archId;
      if (pick.has(id)) pick.delete(id); else pick.add(id);
      return ctx.rerender();
    }
    const restore = e.target.closest('[data-arch-restore]');
    const purge = e.target.closest('[data-arch-purge]');
    if ((!restore && !purge) || busy || !pick.size) return;
    const ids = [...pick];
    if (purge && !confirm(`Delete ${plural(ids.length, 'order')} forever?\n\nThey are removed from the sheet and cannot be brought back. Design files stay in Drive.`)) return;
    busy = true;
    ctx.rerender();
    try {
      const res = await ctx.call(restore ? 'restore' : 'purge', { ids }, { write: true, timeout: 90000 });
      const done = new Set(restore ? res.restored : res.deleted);
      list = list.filter((o) => !done.has(o.id));
      total = Math.max(0, total - done.size);
      done.forEach((id) => pick.delete(id));
      if (restore) {
        ctx.reloadOrders();
        const extra = res.exists?.length ? ` · ${plural(res.exists.length, 'order')} already in the list stayed here` : '';
        ctx.toast(`${plural(done.size, 'order')} back in the list${extra}`);
      } else {
        ctx.toast(`${plural(done.size, 'order')} deleted for good`);
      }
    } catch (err) {
      if (err.code !== 'forbidden') ctx.toast(`${restore ? 'Not restored' : 'Not deleted'}. ${ctx.problem(err)}`, { danger: true });
    } finally {
      busy = false;
      ctx.rerender();
    }
  });
}
