// The Expenses page of /admin (owner only): ads and every other cost, as rules
// in the sheet's Expenses tab. A recurring rule (daily, weekly, monthly,
// yearly) is counted day by day by the server, never copied into rows.
// "Change from a date" ends a rule the day before and starts a new one, so the
// past keeps its amount; "Override a day" sets one day's real amount.
// Every call is owner-only on the server (Code.gs: expenses, expenseSave…).

import { money, dayLabel, WEEKDAYS, MONTHS } from '../lib/owner.js';
import { swap, reset, plural } from './admin-ui.js';

const PAGE = 40;
const KINDS = [['once', 'Once'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']];

let data = null;
let loading = false;
let failed = '';
let shown = PAGE;
let show = 'all';     // all | recurring | once | off
let quick = null;     // the quick-add form
let quickBusy = false;
const busy = new Set();
let form = null;      // the dialog: { mode, … }
let formBusy = false;
let formErr = '';

export function forgetExpenses() { data = null; failed = ''; quick = null; }

const blankQuick = () => ({ name: '', amount: '', currency: 'USD', category: 'Ads', newCat: '', day: data?.today || '', platform: '' });

async function fetchExpenses(ctx, quiet = false) {
  if (loading) return;
  loading = true; failed = '';
  if (!quiet) ctx.rerender();
  try {
    data = await ctx.call('expenses');
    if (!quick) quick = blankQuick();
  } catch (err) {
    failed = ctx.problem(err);
  } finally {
    loading = false;
    ctx.rerender();
  }
}

const isAds = (c) => /^ads?$/i.test(String(c || '').trim());
const amountText = (x) => (x.currency === 'USD' ? `$${x.amount}` : money(x.amount));
const madHint = (x) => (x.currency === 'USD' ? ` <span class="muted">≈ ${money(x.mad)}</span>` : '');

function catSelect(esc, name, value, attrs) {
  const cats = data.categories;
  return `<select class="input" ${attrs}>
    ${cats.map((c) => `<option${c === value ? ' selected' : ''}>${esc(c)}</option>`).join('')}
    ${value && !cats.includes(value) && value !== '__new' ? `<option selected>${esc(value)}</option>` : ''}
    <option value="__new"${value === '__new' ? ' selected' : ''}>New category…</option></select>`;
}

function quickCard(esc) {
  const q = quick;
  return `<section class="sec sec--card xq" aria-labelledby="xq-t">
    <h2 class="sec__t" id="xq-t">Add a one-off expense</h2>
    <div class="xq__f">
      <label class="lbl xq__name">What<input class="input" data-f="xq:name" data-xq="name" value="${esc(q.name)}" placeholder="${isAds(q.category) ? 'Meta ads' : 'Bubble wrap'}" maxlength="80" /></label>
      <label class="lbl xq__amt">Amount
        <span class="xq__money"><input class="input num" data-f="xq:amount" data-xq="amount" value="${esc(q.amount)}" inputmode="decimal" placeholder="0" />
        <span class="seg" role="group" aria-label="Currency">${['USD', 'MAD'].map((c) => `<button type="button" aria-pressed="${q.currency === c}" data-xq-cur="${c}">${c === 'USD' ? '$' : 'DH'}</button>`).join('')}</span></span></label>
      <label class="lbl">Category${catSelect(esc, 'cat', q.category, 'data-f="xq:cat" data-xq="category"')}</label>
      ${q.category === '__new' ? `<label class="lbl">New category<input class="input" data-f="xq:newcat" data-xq="newCat" value="${esc(q.newCat)}" maxlength="40" /></label>` : ''}
      <label class="lbl">Day<input class="input" type="date" data-f="xq:day" data-xq="day" value="${esc(q.day)}" /></label>
      ${isAds(q.category) ? `<label class="lbl">Platform / campaign<input class="input" data-f="xq:platform" data-xq="platform" value="${esc(q.platform)}" placeholder="Meta · Winter sale" maxlength="80" /></label>` : ''}
      <button class="btn btn--gold xq__go" type="button" data-xq-add${quickBusy ? ' disabled' : ''}>${quickBusy ? 'Adding…' : 'Add'}</button>
    </div>
    ${q.currency === 'USD' && Number(q.amount) > 0 ? `<p class="sub">≈ ${money(Number(String(q.amount).replace(',', '.')) * data.usdToMad)} at ${data.usdToMad} DH per dollar (Settings).</p>` : ''}
  </section>`;
}

function upcomingCard(esc) {
  const up = data.upcoming;
  return `<section class="sec sec--card upc2" aria-labelledby="up-t">
    <h2 class="sec__t" id="up-t">Upcoming · next 30 days <span class="num upc2__total">${money(up.total)}</span></h2>
    ${up.list.length ? `<ul class="upc__list">${up.list.slice(0, 12).map((x) => `<li><span class="num">${esc(dayLabel(x.day))}</span><span dir="auto">${esc(x.name)}${x.override ? ' <span class="muted">(this day only)</span>' : ''}</span><span class="num">${money(x.mad)}</span></li>`).join('')}</ul>
      ${up.list.length > 12 ? `<p class="sub">and ${up.list.length - 12} more.</p>` : ''}` : '<p class="sub">Nothing planned in the next 30 days.</p>'}
  </section>`;
}

function ruleRow(x, overrides, { esc, svg }) {
  const b = busy.has(x.id);
  const recurring = x.repeat.kind !== 'once';
  const ended = x.end && x.end < data.today;
  const ov = overrides.filter((o) => o.repeat.of === x.id).sort((a, c) => (a.start < c.start ? 1 : -1));
  return `<li class="xr${x.active ? '' : ' is-off'}${ended ? ' is-ended' : ''}" data-x="${esc(x.id)}">
    <button class="switch switch--sm" type="button" role="switch" aria-checked="${x.active}" data-x-active aria-label="${esc(x.name)} counted"${b ? ' disabled' : ''}><span class="switch__dot"></span></button>
    <div class="xr__main">
      <span class="xr__name" dir="auto">${esc(x.name)}</span>
      <span class="xr__meta"><span class="pill pill--soft">${esc(x.category)}</span>${x.platform ? `<span dir="auto">${esc(x.platform)}</span>` : ''}<span class="num muted">${esc(x.id)}</span></span>
      ${x.note ? `<span class="xr__note" dir="auto">${esc(x.note)}</span>` : ''}
      ${ov.length ? `<span class="xr__ov">${ov.slice(0, 4).map((o) => `<span>${esc(dayLabel(o.start))}: ${amountText(o)} instead</span>`).join('')}${ov.length > 4 ? `<span>+${ov.length - 4} more</span>` : ''}</span>` : ''}
    </div>
    <div class="xr__amt num"><b>${amountText(x)}</b>${madHint(x)}</div>
    <div class="xr__when"><span>${esc(x.repeatText)}</span><span class="muted num">${recurring ? `${esc(dayLabel(x.start, true))} → ${x.end ? esc(dayLabel(x.end, true)) : 'no end'}` : esc(dayLabel(x.start, true))}</span>${ended ? '<span class="muted">Ended</span>' : ''}</div>
    <div class="xr__acts">
      <button class="btn btn--ghost btn--sm" type="button" data-x-edit>Edit</button>
      ${recurring && !ended ? `<button class="btn btn--ghost btn--sm" type="button" data-x-change>Change from a date</button><button class="btn btn--ghost btn--sm" type="button" data-x-override>Override a day</button>` : ''}
    </div>
  </li>`;
}

/** @param {{ esc, svg, call, toast, problem, rerender }} ctx */
export function renderExpenses(box, ctx) {
  const { esc } = ctx;
  if (!data && !loading && !failed) queueMicrotask(() => fetchExpenses(ctx));
  const head = `
    <div class="head">
      <div><h1 class="head__title">Expenses</h1><p class="head__sub">Ads and every other cost. Recurring ones count day by day in Profit; past days keep their amount.</p></div>
      <div class="head__acts"><a class="btn btn--ghost btn--sm" href="/admin/orders/?view=profit" data-nav>Profit</a>
      <button class="btn btn--gold btn--sm" type="button" data-x-new${data ? '' : ' disabled'}>New expense</button></div>
    </div>`;
  if (!data) {
    swap(box, head + (failed
      ? `<div class="state state--error"><p class="state__title">Expenses did not load</p><p class="state__text">${esc(failed)}</p><button class="btn btn--ghost btn--sm" type="button" data-x-reload>Try again</button></div>`
      : '<div class="state"><p class="state__text">Loading expenses…</p></div>'));
    return;
  }
  const overrides = data.rules.filter((x) => x.repeat.kind === 'override');
  const rules = data.rules.filter((x) => x.repeat.kind !== 'override');
  const pick = rules.filter((x) => (show === 'recurring' ? x.repeat.kind !== 'once' : show === 'once' ? x.repeat.kind === 'once' : show === 'off' ? !x.active : true))
    .sort((a, b) => (a.repeat.kind === 'once') - (b.repeat.kind === 'once') || (a.active === b.active ? 0 : a.active ? -1 : 1) || (a.start < b.start ? 1 : a.start > b.start ? -1 : 0));
  const count = (f) => rules.filter(f).length;
  swap(box, `${head}
    <div class="xl">
      <div class="xl__main">${quickCard(esc)}
        <section class="sec sec--card" aria-labelledby="xr-t">
          <div class="chcard__head"><h2 class="sec__t" id="xr-t">Rules <span class="sec__hint">${plural(rules.length, 'expense')}</span></h2>
          <div class="seg" role="group" aria-label="Show" data-keep-scroll="xseg">${[['all', 'All', rules.length], ['recurring', 'Recurring', count((x) => x.repeat.kind !== 'once')], ['once', 'One-off', count((x) => x.repeat.kind === 'once')], ['off', 'Off', count((x) => !x.active)]]
            .map(([k, l, n]) => `<button type="button" aria-pressed="${show === k}" data-x-show="${k}">${l} <span class="muted num">${n}</span></button>`).join('')}</div></div>
          ${pick.length ? `<ul class="xlist">${pick.slice(0, shown).map((x) => ruleRow(x, overrides, ctx)).join('')}</ul>` : `<div class="chempty">${rules.length ? 'Nothing here.' : 'No expenses yet. Add your ad spend above, or a recurring cost with New expense.'}</div>`}
          ${pick.length > shown ? `<p><button class="btn btn--ghost btn--sm" type="button" data-x-more>Show ${Math.min(PAGE, pick.length - shown)} more</button></p>` : ''}
        </section>
      </div>
      <aside class="xl__side">${upcomingCard(esc)}
        <p class="sub">Dollars are counted at ${data.usdToMad} DH (Settings ▸ Costs).</p></aside>
    </div>`);
}

// ---------------------------------------------------------------- dialog

let dlg = null;
function dialog(getCtx) {
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.className = 'amxb xdlg';
  dlg.setAttribute('aria-labelledby', 'xdlg-t');
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => { form = null; formErr = ''; });
  dlg.addEventListener('input', (e) => {
    const el = e.target.closest('[data-xf]');
    if (!el || !form) return;
    form[el.dataset.xf] = el.type === 'checkbox' ? el.checked : el.value;
    renderDialog(getCtx());
  });
  dlg.addEventListener('click', (e) => onDialog(e, getCtx()));
  return dlg;
}

function renderDialog(ctx) {
  if (!form || !dlg) return;
  const { esc, svg } = ctx;
  const f = form;
  const cur = `<span class="seg" role="group" aria-label="Currency">${['USD', 'MAD'].map((c) => `<button type="button" aria-pressed="${f.currency === c}" data-xf-cur="${c}">${c === 'USD' ? '$' : 'DH'}</button>`).join('')}</span>`;
  const amount = `<label class="lbl">Amount<span class="xq__money"><input class="input num" data-f="xf:amount" data-xf="amount" value="${esc(f.amount)}" inputmode="decimal" />${cur}</span></label>`;
  let title = '';
  let body = '';
  if (f.mode === 'change') {
    title = `Change from a date · ${esc(f.rule.name)}`;
    body = `<p class="sub">Now ${amountText(f.rule)} (${esc(f.rule.repeatText.toLowerCase())}). Days before the date keep that amount; from the date on, the new one counts.</p>
      <div class="xf__grid"><label class="lbl">From<input class="input" type="date" data-f="xf:from" data-xf="from" value="${esc(f.from)}" min="${esc(f.rule.start)}" /></label>${amount}</div>`;
  } else if (f.mode === 'override') {
    title = `Override a day · ${esc(f.rule.name)}`;
    body = `<p class="sub">The real amount of one day, instead of ${amountText(f.rule)}. Example: ads were $5 on 12 Dec.</p>
      <div class="xf__grid"><label class="lbl">Day<input class="input" type="date" data-f="xf:day" data-xf="day" value="${esc(f.day)}" min="${esc(f.rule.start)}" /></label>${amount}</div>`;
  } else {
    title = f.id ? `Edit ${esc(f.id)}` : 'New expense';
    const k = f.kind;
    body = `
      <div class="xf__grid">
        <label class="lbl xf__wide">Name<input class="input" data-f="xf:name" data-xf="name" value="${esc(f.name)}" maxlength="80" placeholder="Meta ads, Rent, Domain…" /></label>
        <label class="lbl">Category${catSelect(esc, 'cat', f.category, 'data-f="xf:cat" data-xf="category"')}</label>
        ${f.category === '__new' ? `<label class="lbl">New category<input class="input" data-f="xf:newcat" data-xf="newCat" value="${esc(f.newCat || '')}" maxlength="40" /></label>` : ''}
        ${amount}
        <div class="lbl xf__wide">Repeat<div class="seg xf__kinds" role="group" aria-label="Repeat" data-keep-scroll="xkinds">${KINDS.map(([v, l]) => `<button type="button" aria-pressed="${k === v}" data-xf-kind="${v}">${l}</button>`).join('')}</div></div>
        ${k === 'weekly' ? `<label class="lbl">On<select class="input" data-f="xf:wd" data-xf="weekday">${WEEKDAYS.map((d, i) => `<option value="${(i + 1) % 7}"${Number(f.weekday) === (i + 1) % 7 ? ' selected' : ''}>${d}</option>`).join('')}</select></label>` : ''}
        ${k === 'monthly' ? `<label class="lbl">On day <small>31 = the month’s last day</small><input class="input num" data-f="xf:md" data-xf="day" value="${esc(f.day)}" inputmode="numeric" /></label>` : ''}
        ${k === 'yearly' ? `<label class="lbl">On day<input class="input num" data-f="xf:yd" data-xf="day" value="${esc(f.day)}" inputmode="numeric" /></label>
          <label class="lbl">Month<select class="input" data-f="xf:ym" data-xf="month">${MONTHS.map((m, i) => `<option value="${i}"${Number(f.month) === i ? ' selected' : ''}>${m}</option>`).join('')}</select></label>` : ''}
        <label class="lbl">${k === 'once' ? 'Day' : 'Starts'}<input class="input" type="date" data-f="xf:start" data-xf="start" value="${esc(f.start)}" /></label>
        ${k !== 'once' ? `<label class="lbl">Ends <small>optional</small><input class="input" type="date" data-f="xf:end" data-xf="end" value="${esc(f.end)}" min="${esc(f.start)}" /></label>` : ''}
        ${isAds(f.category) ? `<label class="lbl xf__wide">Platform / campaign <small>links ad spend to a source</small><input class="input" data-f="xf:platform" data-xf="platform" value="${esc(f.platform)}" maxlength="80" placeholder="Meta · Winter sale" /></label>` : ''}
        <label class="lbl xf__wide">Note<input class="input" data-f="xf:note" data-xf="note" value="${esc(f.note)}" maxlength="200" /></label>
        <label class="check check--sm"><input type="checkbox" data-xf="active" ${f.active ? 'checked' : ''} />Counted (on)</label>
      </div>
      ${f.id && f.wasRecurring ? '<p class="sub">To change the amount without touching past days, use “Change from a date” instead.</p>' : ''}`;
  }
  swap(dlg, `
    <div class="amxb__head"><h2 class="amxb__title" id="xdlg-t">${title}</h2><button class="iconbtn iconbtn--ghost" type="button" data-xf-close aria-label="Close">${svg('close')}</button></div>
    <div class="xf">${body}${formErr ? `<p class="bad" role="alert">${esc(formErr)}</p>` : ''}</div>
    <div class="amxb__foot"><div class="amxb__btns">
      <button class="btn btn--ghost btn--sm" type="button" data-xf-close>Cancel</button>
      <button class="btn btn--gold btn--sm" type="button" data-xf-save${formBusy ? ' disabled' : ''}>${formBusy ? 'Saving…' : 'Save'}</button>
    </div></div>`);
}

function openForm(f, ctx) {
  form = f;
  formErr = '';
  const d = dialog(ctx.getCtx);
  reset(d);
  renderDialog(ctx);
  d.showModal();
}

const num = (v) => Number(String(v ?? '').replace(',', '.'));

async function onDialog(e, ctx) {
  const t = e.target;
  if (t === dlg || t.closest('[data-xf-close]')) { dlg.close(); return; }
  if (!form) return;
  const c = t.closest('[data-xf-cur]');
  if (c) { form.currency = c.dataset.xfCur; renderDialog(ctx); return; }
  const k = t.closest('[data-xf-kind]');
  if (k) { form.kind = k.dataset.xfKind; renderDialog(ctx); return; }
  if (!t.closest('[data-xf-save]') || formBusy) return;
  const f = form;
  const amount = num(f.amount);
  if (!(amount >= 0) || String(f.amount).trim() === '') { formErr = 'Enter the amount (a number, 0 or more).'; renderDialog(ctx); return; }
  let op;
  let body;
  if (f.mode === 'change') {
    if (!f.from) { formErr = 'Choose the date of the change.'; renderDialog(ctx); return; }
    op = 'expenseChange'; body = { id: f.rule.id, from: f.from, amount, currency: f.currency };
  } else if (f.mode === 'override') {
    if (!f.day) { formErr = 'Choose the day.'; renderDialog(ctx); return; }
    op = 'expenseOverride'; body = { id: f.rule.id, day: f.day, amount, currency: f.currency };
  } else {
    const category = f.category === '__new' ? String(f.newCat || '').trim() : f.category;
    if (!String(f.name).trim()) { formErr = 'Give the expense a name.'; renderDialog(ctx); return; }
    if (!category) { formErr = 'Choose a category.'; renderDialog(ctx); return; }
    if (!f.start) { formErr = 'Choose the day it starts.'; renderDialog(ctx); return; }
    if (f.kind !== 'once' && f.end && f.end < f.start) { formErr = 'The end is before the start.'; renderDialog(ctx); return; }
    const day = Math.floor(num(f.day));
    if ((f.kind === 'monthly' || f.kind === 'yearly') && !(day >= 1 && day <= 31)) { formErr = 'The day of the month is 1 to 31.'; renderDialog(ctx); return; }
    const repeat = { kind: f.kind };
    if (f.kind === 'weekly') repeat.weekday = Number(f.weekday);
    if (f.kind === 'monthly') repeat.day = day;
    if (f.kind === 'yearly') { repeat.day = day; repeat.month = Number(f.month); }
    op = 'expenseSave';
    body = { expense: { id: f.id || undefined, name: f.name.trim(), category, amount, currency: f.currency, repeat, start: f.start, end: f.kind === 'once' ? '' : f.end || '', platform: isAds(category) ? f.platform : '', note: f.note, active: !!f.active } };
  }
  formBusy = true; formErr = '';
  renderDialog(ctx);
  try {
    await ctx.call(op, body, { write: true });
    dlg.close();
    ctx.toast({ expenseChange: 'Changed. Days before keep the old amount.', expenseOverride: 'That day’s amount is saved.', expenseSave: 'Saved.' }[op]);
    ctx.changed();
    await fetchExpenses(ctx, true);
  } catch (err) {
    formErr = `Not saved. ${ctx.problem(err)}`;
  }
  formBusy = false;
  if (dlg.open) renderDialog(ctx);
}

function formFor(x) {
  const r = x?.repeat || { kind: 'monthly' };
  const start = x?.start || data.today;
  const d = new Date(`${start}T12:00:00Z`);
  return {
    mode: 'edit', id: x?.id || '', name: x?.name || '', category: x?.category || 'Ads', newCat: '',
    amount: x ? String(x.amount) : '', currency: x?.currency || 'MAD', kind: x ? r.kind : 'monthly',
    weekday: r.weekday ?? d.getUTCDay(), day: r.day ?? d.getUTCDate(), month: r.month ?? d.getUTCMonth(),
    start, end: x?.end || '', platform: x?.platform || '', note: x?.note || '', active: x ? x.active : true,
    wasRecurring: !!x && r.kind !== 'once',
  };
}

/** @param {() => { esc, svg, call, toast, problem, rerender, changed }} getCtx */
export function bindExpenses(box, getCtx) {
  const ctxWith = () => ({ ...getCtx(), getCtx });
  box.addEventListener('input', (e) => {
    const el = e.target.closest('[data-xq]');
    if (!el || !quick) return;
    quick[el.dataset.xq] = el.value;
    getCtx().rerender();
  });
  box.addEventListener('click', async (e) => {
    const ctx = getCtx();
    const t = e.target;
    if (t.closest('[data-x-reload]')) { failed = ''; ctx.rerender(); return; }
    if (t.closest('[data-x-new]')) { openForm(formFor(null), ctxWith()); return; }
    if (t.closest('[data-x-more]')) { shown += PAGE; ctx.rerender(); return; }
    const sh = t.closest('[data-x-show]');
    if (sh) { show = sh.dataset.xShow; shown = PAGE; ctx.rerender(); return; }
    const qc = t.closest('[data-xq-cur]');
    if (qc) { quick.currency = qc.dataset.xqCur; ctx.rerender(); return; }
    if (t.closest('[data-xq-add]') && !quickBusy) {
      const q = quick;
      const amount = num(q.amount);
      const category = q.category === '__new' ? q.newCat.trim() : q.category;
      const name = q.name.trim() || (isAds(category) ? `${q.platform.trim() || 'Ads'}` : '');
      if (!name) { ctx.toast('Say what it was (the name).'); return; }
      if (!(amount > 0)) { ctx.toast('Enter the amount.'); return; }
      if (!category) { ctx.toast('Choose a category.'); return; }
      quickBusy = true;
      ctx.rerender();
      try {
        await ctx.call('expenseSave', { expense: { name, category, amount, currency: q.currency, repeat: { kind: 'once' }, start: q.day || data.today, platform: isAds(category) ? q.platform : '', note: '', active: true } }, { write: true });
        ctx.toast(`Added: ${name}, ${q.currency === 'USD' ? `$${amount}` : money(amount)}.`);
        quick = { ...blankQuick(), currency: q.currency, category: q.category === '__new' ? category : q.category, platform: q.platform };
        ctx.changed();
        await fetchExpenses(ctx, true);
      } catch (err) {
        ctx.toast(`Not added. ${ctx.problem(err)}`, { danger: true });
      }
      quickBusy = false;
      ctx.rerender();
      return;
    }
    const row = t.closest('[data-x]');
    if (!row) return;
    const x = data.rules.find((r) => r.id === row.dataset.x);
    if (!x) return;
    if (t.closest('[data-x-edit]')) { openForm(formFor(x), ctxWith()); return; }
    if (t.closest('[data-x-change]')) { openForm({ mode: 'change', rule: x, from: data.today > x.start ? data.today : x.start, amount: String(x.amount), currency: x.currency }, ctxWith()); return; }
    if (t.closest('[data-x-override]')) { openForm({ mode: 'override', rule: x, day: data.today, amount: '', currency: x.currency }, ctxWith()); return; }
    if (t.closest('[data-x-active]') && !busy.has(x.id)) {
      const was = x.active;
      x.active = !was;
      busy.add(x.id);
      ctx.rerender();
      try {
        await ctx.call('expenseActive', { id: x.id, active: !was }, { write: true });
        ctx.changed();
        await fetchExpenses(ctx, true);
      } catch (err) {
        x.active = was;
        ctx.toast(`Not saved. ${ctx.problem(err)}`, { danger: true });
      }
      busy.delete(x.id);
      ctx.rerender();
    }
  });
  box.addEventListener('change', (e) => {
    const el = e.target.closest('select[data-xq]');
    if (el && quick) { quick[el.dataset.xq] = el.value; getCtx().rerender(); }
  });
}
