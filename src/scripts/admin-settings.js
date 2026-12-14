// The Settings page of /admin (owner only): every row of the sheet's Settings
// tab, grouped, with the right input for each. Only changed rows are saved
// (op saveSettings); the server checks the owner, validates each value again
// and logs every change in the Settings log tab (shown under History).
// Secrets are not here: they stay in Apps Script's Script Properties.

import { checkSetting, tierWarnings, previewTotals, settingChanges, money, NUMERIC } from '../lib/owner.js';
import { swap, plural } from './admin-ui.js';

let data = null;   // { groups, rows, warnings }
let loading = false;
let failed = '';
let edits = {};    // key → what the owner typed (string or boolean)
let saving = false;
let note = null;   // { ok, text, publish }
let publishing = false;
let tab = 'edit';  // edit | history
let log = null;    // { entries, total }
let logLoading = false;

export function forgetSettings() {
  data = null; edits = {}; note = null; log = null; failed = '';
}

const valuesNow = () => {
  const s = {};
  (data?.rows || []).forEach((r) => {
    if (r.key in edits) {
      const c = checkSetting(r, edits[r.key]);
      s[r.key] = 'value' in c ? c.value : edits[r.key];
    } else s[r.key] = r.value;
  });
  return s;
};
const errorOf = (r) => (r.key in edits ? checkSetting(r, edits[r.key]).error || '' : '');
const shown = (r) => (r.key in edits ? edits[r.key] : r.value);

async function fetchSettings(ctx) {
  if (loading) return;
  loading = true; failed = '';
  ctx.rerender();
  try {
    data = await ctx.call('settings');
    edits = {};
  } catch (err) {
    failed = ctx.problem(err);
  } finally {
    loading = false;
    ctx.rerender();
  }
}

async function fetchLog(ctx, more = false) {
  if (logLoading) return;
  logLoading = true;
  ctx.rerender();
  try {
    const r = await ctx.call('settingsLog', { offset: more && log ? log.entries.length : 0 });
    log = { entries: [...(more && log ? log.entries : []), ...(r.entries || [])], total: r.total || 0 };
  } catch (err) {
    ctx.toast(ctx.problem(err), { danger: true });
  } finally {
    logLoading = false;
    ctx.rerender();
  }
}

function field(r, esc) {
  const id = `set-${r.key}`;
  const err = errorOf(r);
  const v = shown(r);
  const changed = r.key in edits && String(valuesNow()[r.key]) !== String(r.value);
  const f = `data-f="set:${esc(r.key)}" data-sk="${esc(r.key)}" id="${esc(id)}"${err ? ` aria-invalid="true" aria-describedby="${esc(id)}-err"` : ''}`;
  let input;
  if (r.type === 'bool') {
    const on = v === true || String(v).toUpperCase() === 'TRUE';
    input = `<button class="switch" type="button" role="switch" aria-checked="${on}" ${f}><span class="switch__dot"></span><span class="switch__t">${on ? 'On' : 'Off'}</span></button>`;
  } else if (r.type === 'select') {
    input = `<select class="input" ${f}>${(r.options || []).map((o) => `<option${o === String(v) ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  } else if (r.type === 'textarea') {
    input = `<textarea class="input fld__area" rows="3" ${f} dir="auto">${esc(v)}</textarea>`;
  } else {
    const suffix = { money: 'DH', percent: '%', rate: 'DH' }[r.type];
    const mode = NUMERIC.includes(r.type) ? ` inputmode="${r.type === 'int' ? 'numeric' : 'decimal'}"` : r.type === 'phone' ? ' inputmode="tel"' : r.type === 'url' ? ' inputmode="url"' : '';
    const el = `<input class="input${NUMERIC.includes(r.type) ? ' num' : ''}" type="text" value="${esc(v)}"${mode} autocomplete="off" spellcheck="false" ${f} />`;
    input = suffix ? `<span class="affix">${el}<span class="affix__t">${suffix}</span></span>` : el;
  }
  return `
    <div class="fld${changed ? ' is-changed' : ''}${err ? ' is-bad' : ''}${r.type === 'textarea' ? ' fld--wide' : ''}">
      <label class="fld__l" for="${esc(id)}">${esc(r.label)}${changed ? '<span class="fld__dot" title="Changed, not saved yet"></span>' : ''}</label>
      <div class="fld__in">${input}</div>
      ${err ? `<p class="fld__err" id="${esc(id)}-err">${esc(err)}</p>` : r.help ? `<p class="fld__help">${esc(r.help)}</p>` : ''}
    </div>`;
}

function preview(esc) {
  const before = previewTotals(Object.fromEntries(data.rows.map((r) => [r.key, r.value])));
  const after = previewTotals(valuesNow());
  const warns = tierWarnings(valuesNow());
  return `
    <section class="sec sec--card prev" aria-labelledby="prev-t">
      <h2 class="sec__t" id="prev-t">Preview</h2>
      <p class="sub">What a customer pays, delivery included, with the prices on this page.</p>
      <ul class="prev__list">${after.map((p, i) => {
        const was = before[i].total;
        const diff = p.total !== was;
        return `<li class="prev__row"><span class="prev__l">${esc(p.label)}</span>
          <span class="prev__v num">${diff ? `<s class="prev__was">${money(was)}</s>` : ''}<strong>${money(p.total)}</strong></span>
          <span class="prev__d">${p.delivery ? `delivery ${money(p.delivery)}` : 'free delivery'}${p.discount ? ` · −${money(p.discount)} discount` : ''}</span></li>`;
      }).join('')}</ul>
      ${warns.length ? `<div class="warnbox" role="status"><strong>Check these prices</strong><ul>${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul><p>You can still save.</p></div>` : ''}
    </section>`;
}

function historyView(esc, when) {
  if (!log) return '<div class="state"><p class="state__text">Loading the history…</p></div>';
  if (!log.entries.length) return '<div class="state"><p class="state__title">No changes yet</p><p class="state__text">Every change saved here is listed with who made it.</p></div>';
  const cell = (v) => (v === '' ? '<span class="muted">empty</span>' : `<span dir="auto">${esc(v.length > 80 ? `${v.slice(0, 80)}…` : v)}</span>`);
  return `
    <div class="sec sec--card hist">
      <ul class="hist__list">${log.entries.map((e) => `
        <li class="hist__row">
          <span class="hist__when" title="${esc(e.at)}">${esc(when(e.at))}</span>
          <span class="hist__what"><strong>${esc(e.label)}</strong> <span class="hist__key">${esc(e.key)}</span></span>
          <span class="hist__chg">${cell(e.was)} <span aria-hidden="true">→</span><span class="sr">changed to</span> ${cell(e.now)}</span>
          <span class="hist__who">${esc(e.who)}</span>
        </li>`).join('')}</ul>
      ${log.entries.length < log.total ? `<p><button class="btn btn--ghost btn--sm" type="button" data-log-more${logLoading ? ' disabled' : ''}>Show older changes</button></p>` : ''}
    </div>`;
}

/** @param {{ state, esc, svg, when, call, toast, problem, rerender }} ctx */
export function renderSettings(box, ctx) {
  const { esc, when } = ctx;
  if (!data && !loading && !failed) queueMicrotask(() => fetchSettings(ctx));
  if (tab === 'history' && !log && !logLoading) queueMicrotask(() => fetchLog(ctx));
  const head = `
    <div class="head">
      <div><h1 class="head__title">Settings</h1>
      <p class="head__sub">Prices, delivery and the shop. Saved in the sheet’s Settings tab; every change is kept in History.</p></div>
      <div class="seg" role="group" aria-label="Settings view">
        <button type="button" aria-pressed="${tab === 'edit'}" data-set-tab="edit">Edit</button>
        <button type="button" aria-pressed="${tab === 'history'}" data-set-tab="history">History</button>
      </div>
    </div>`;
  if (!data) {
    swap(box, head + (failed
      ? `<div class="state"><p class="state__title">Settings did not load</p><p class="state__text">${esc(failed)}</p><button class="btn btn--ghost btn--sm" type="button" data-set-reload>Try again</button></div>`
      : '<div class="state"><p class="state__text">Loading settings…</p></div>'));
    return;
  }
  if (tab === 'history') { swap(box, head + historyView(esc, when)); return; }

  const changes = settingChanges(data.rows, edits);
  const bad = data.rows.filter((r) => errorOf(r)).length;
  const groups = [...data.groups, ...new Set(data.rows.map((r) => r.group))].filter((g, i, a) => a.indexOf(g) === i);
  const cards = groups.map((g) => {
    const rows = data.rows.filter((r) => r.group === g);
    if (!rows.length) return '';
    return `<section class="sec sec--card setg" aria-labelledby="setg-${esc(g)}">
      <h2 class="sec__t" id="setg-${esc(g)}">${esc(g)}${g === 'Costs' ? ' <span class="pill pill--soft">Only you</span>' : ''}</h2>
      <div class="setg__rows">${rows.map((r) => field(r, esc)).join('')}</div>
    </section>`;
  }).join('');

  const done = note ? `
    <div class="notice${note.ok ? ' notice--ok' : ' notice--bad'}" role="status">
      <p>${esc(note.text)}</p>
      ${note.publish ? `<button class="btn btn--gold btn--sm" type="button" data-set-publish${publishing ? ' disabled' : ''}>${publishing ? 'Publishing…' : 'Publish now'}</button>` : ''}
    </div>` : '';

  swap(box, `${head}${done}
    <div class="setl">
      <div class="setl__main">${cards}</div>
      <aside class="setl__side">${preview(esc)}</aside>
    </div>
    <div class="savebar" ${changes.length || bad ? '' : 'hidden'}>
      <span class="savebar__t">${bad ? `<span class="bad">${plural(bad, 'value')} to fix</span>` : plural(changes.length, 'change')}</span>
      <button class="btn btn--ghost btn--sm" type="button" data-set-discard${saving ? ' disabled' : ''}>Discard</button>
      <button class="btn btn--gold btn--sm" type="button" data-set-save${saving || bad || !changes.length ? ' disabled' : ''}>${saving ? 'Saving…' : 'Save'}</button>
    </div>`);
}

async function save(ctx) {
  const changes = settingChanges(data.rows, edits);
  if (!changes.length || saving) return;
  saving = true; note = null;
  ctx.rerender();
  try {
    const r = await ctx.call('saveSettings', { changes }, { write: true });
    if (r.ok === false) throw Object.assign(new Error(r.error), { code: r.error, detail: r.message });
    const fresh = await ctx.call('settings');
    data = fresh; edits = {}; log = null;
    const n = r.changed?.length || 0;
    note = {
      ok: true, publish: !!r.publish,
      text: n ? `Saved ${plural(n, 'change')}.${r.publish ? ' The shop follows within a minute (a page left open: when the customer comes back to it). Publish now also updates the pages’ built-in copy, which shows for a split second before.' : ''}` : 'Nothing to save: the sheet already had these values.',
    };
    // The Orders page uses the auto-send and advance settings: it takes the new ones now.
    if (n) ctx.reloadOrders?.();
  } catch (err) {
    const text = err.code === 'settings-changed'
      ? `Someone changed ${err.detail || 'these settings'} in the meantime. Reload to see the sheet's values, then make your change again.`
      : err.code === 'invalid' && err.detail ? `Not saved:\n${err.detail}` : `Not saved. ${ctx.problem(err)}`;
    note = { ok: false, text };
  } finally {
    saving = false;
    ctx.rerender();
  }
}

/** @param {() => { call, toast, problem, rerender }} getCtx */
export function bindSettings(box, getCtx) {
  box.addEventListener('input', (e) => {
    const el = e.target.closest('[data-sk]');
    if (!el || el.tagName === 'BUTTON') return;
    edits[el.dataset.sk] = el.value;
    getCtx().rerender();
  });
  box.addEventListener('change', (e) => {
    const el = e.target.closest('select[data-sk]');
    if (!el) return;
    edits[el.dataset.sk] = el.value;
    getCtx().rerender();
  });
  box.addEventListener('click', async (e) => {
    const ctx = getCtx();
    const t = e.target;
    const sw = t.closest('button[data-sk]');
    if (sw) {
      const row = data.rows.find((r) => r.key === sw.dataset.sk);
      const on = sw.getAttribute('aria-checked') === 'true';
      if (row && !on === row.value) delete edits[row.key];
      else edits[sw.dataset.sk] = !on;
      ctx.rerender();
      return;
    }
    const tb = t.closest('[data-set-tab]');
    if (tb) {
      tab = tb.dataset.setTab;
      if (tab === 'history') log = null;
      ctx.rerender();
      return;
    }
    if (t.closest('[data-set-reload]')) { failed = ''; data = null; ctx.rerender(); return; }
    if (t.closest('[data-set-discard]')) { edits = {}; note = null; ctx.rerender(); return; }
    if (t.closest('[data-set-save]')) { save(ctx); return; }
    if (t.closest('[data-log-more]')) { fetchLog(ctx, true); return; }
    if (t.closest('[data-set-publish]') && !publishing) {
      publishing = true;
      ctx.rerender();
      try {
        await ctx.call('publishCatalog', {}, { write: true });
        note = { ok: true, publish: false, text: 'Publishing. The shop will show the new values in about 3 minutes.' };
      } catch (err) {
        note = { ...note, ok: false, text: ctx.problem(err) };
      }
      publishing = false;
      ctx.rerender();
    }
  });
}

/** Leaving the page with unsaved edits? */
export const settingsDirty = () => !!data && settingChanges(data.rows, edits).length > 0;
