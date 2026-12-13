// The Ameex workflow in /admin:
//  - the bulk review table: "Send to Ameex (N)" for many orders at once, every
//    field editable, rows with a problem unticked, sent 20 a call with a
//    progress bar and a result per row (a failed row can be sent again alone);
//  - the Ameex page (?view=ameex): Ready to ship, Needs attention (stuck
//    deliveries, oldest first, with Call and WhatsApp), the daily pickup sheet
//    (A4, printable) and, for the owner only, Cash from Ameex.
// Every parcel still goes through the server's single send (op ameexSendMany
// runs it per order: under the lock, refused if Tracking already has a code),
// so nothing is ever sent twice, whatever is clicked or retried.
import {
  readyToShip, needsAttention, cashFromAmeex, pickupList, bulkProblems, bulkBlocked, chunk, checkCod,
  safeColor, intlPhone, telLink, ameexProductText,
} from '../lib/admin.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const TAB_KEY = 'postry-admin-amx-tab';
// Ameex can't be used right now: the rest of the send is not tried.
const STOPS = ['ameex-auth', 'ameex-down', 'ameex-busy', 'ameex-not-set', 'ameex-key-mode', 'ameex-later', 'network', 'timeout', 'forbidden', 'server'];

let ctx = null; // { state, esc, mad, svg, when, call, problem, toast, applyOrder, reload, openOrder, showReady, rerender }

// ---------------------------------------------------------------- bulk review table

const bulk = { rows: [], cities: [], names: new Map(), options: '', mode: 'sandbox', batch: 20, loading: false, error: '', sending: false, done: 0, total: 0, skipped: 0 };
const dlg = () => $('[data-amxb]');

const TEXT = {
  'not-found': () => 'Not in the sheet any more (archived or deleted).',
  sent: (r) => `Already sent: ${r.tracking}.`,
  'not-confirmed': (r) => `Not Confirmed (${r.status || 'no status'}): confirm it first.`,
  receiver: () => 'Receiver name missing.',
  city: (r) => `No Ameex city for “${r.city || '?'}”: choose one.`,
  phone: () => 'Phone not valid: 06…, 07… or 05…, 10 digits.',
  cod: () => 'COD not valid.',
  'cod-negative': () => 'COD below 0: not allowed.',
  'cod-zero': () => 'COD 0: nothing to collect. Tick it to send anyway.',
  test: () => 'Test order: it goes to the Ameex sandbox.',
};

const isDone = (r) => !!r.result?.ok;
const fixedProblem = (r) => (r.problems || []).some((p) => ['not-found', 'sent', 'not-confirmed'].includes(p));
const locked = (r) => isDone(r) || r.busy || fixedProblem(r);
const sendable = (r) => !isDone(r) && !bulkBlocked(r);
const ticked = () => bulk.rows.filter((r) => r.on && sendable(r));

/** Opens the review table for these orders (ids in screen order). */
export async function openBulkSend(ids, { skipped = 0 } = {}) {
  if (!ids.length) return;
  Object.assign(bulk, { rows: [], loading: true, error: '', sending: false, done: 0, total: 0, skipped });
  const d = dlg();
  render();
  if (!d.open) d.showModal();
  try {
    const r = await ctx.call('ameexPrepareMany', { ids }, { timeout: 90000 });
    bulk.cities = r.cities || [];
    bulk.names = new Map(bulk.cities.map((c) => [String(c.id), c.name]));
    bulk.options = bulk.cities.map((c) => `<option value="${ctx.esc(c.id)}">${ctx.esc(c.name)}</option>`).join('');
    bulk.mode = r.mode || 'sandbox';
    bulk.batch = Math.max(1, Math.min(20, Number(r.batch) || 20));
    bulk.rows = (r.parcels || []).map((p) => {
      const row = { ...p, cod: String(p.cod ?? ''), picking: false, result: null, busy: false };
      row.on = bulkProblems(row).length === 0; // anything to look at: unticked
      return row;
    });
  } catch (err) {
    bulk.error = err.code === 'forbidden' ? '' : ctx.problem(err);
    if (err.code === 'forbidden') d.close();
  }
  bulk.loading = false;
  render();
}

function rowMsg(r) {
  if (r.busy) return { tone: 'busy', text: 'Sending…' };
  if (r.result?.ok) return { tone: 'ok', text: r.result.already ? 'Already sent (Tracking has a code).' : `Sent: ${r.result.code}${r.result.sandbox ? ' (sandbox)' : ''}` };
  if (r.result) return { tone: 'bad', text: ctx.problem({ code: r.result.error, detail: r.result.message }), retry: !['ameex-already', 'not-found'].includes(r.result.error) };
  const ps = bulkProblems(r);
  if (!ps.length) return { tone: '', text: '' };
  return { tone: ps.some((p) => ['cod-zero', 'test'].includes(p)) && !bulkBlocked(r) ? 'warn' : 'bad', text: ps.map((p) => TEXT[p]?.(r) || p).join(' ') };
}

function rowState(r) {
  if (r.busy) return 'busy';
  if (r.result?.ok) return 'sent';
  if (r.result) return 'failed';
  return bulkProblems(r).length ? 'problem' : 'ok';
}

function cityHtml(r, i) {
  const { esc } = ctx;
  const off = locked(r);
  const name = bulk.names.get(String(r.cityId)) || '';
  if (r.cityId && name && !r.picking) {
    return `<span class="amxb__cityname" dir="auto" title="${esc(r.city)} → ${esc(name)}">${esc(name)}</span>${off ? '' : `<button type="button" class="linkbtn amxb__change" data-amxb-city aria-label="Change the Ameex city of ${esc(r.id)}">Change</button>`}`;
  }
  return `<select class="input amxb__select" data-f="cityId" aria-label="Ameex city for ${esc(r.id)} (${esc(r.city)})"${off ? ' disabled' : ''}><option value="">Choose (“${esc(r.city || '?')}”)…</option>${bulk.options}</select>`;
}

function rowHtml(r, i) {
  const { esc } = ctx;
  const m = rowMsg(r);
  const off = locked(r);
  const field = (key, label, extra = '') =>
    `<label class="amxb__f amxb__f--${key}"><span class="amxb__l">${label}</span><input class="input amxb__in" data-f="${key}" value="${esc(r[key])}" autocomplete="off"${off ? ' disabled' : ''} ${extra}/></label>`;
  return `<div class="amxb__row" role="listitem" data-row="${i}" data-state="${rowState(r)}">
    <label class="amxb__tick"><input type="checkbox" class="cb" data-amxb-on${r.on && sendable(r) ? ' checked' : ''}${sendable(r) && !r.busy ? '' : ' disabled'} /><span class="visually-hidden">Send ${esc(r.id)}</span></label>
    <div class="amxb__who"><button type="button" class="linkbtn amxb__id num" data-amxb-open="${esc(r.id)}">${esc(r.id)}</button><span class="amxb__city sub" dir="auto">${esc(r.city)}${r.mode === 'sandbox' && bulk.mode === 'live' ? ' · <b>sandbox</b>' : ''}</span></div>
    ${field('receiver', 'Receiver', 'dir="auto" maxlength="80"')}
    ${field('phone', 'Phone', 'inputmode="tel" maxlength="20"')}
    <div class="amxb__f amxb__f--cityId"><span class="amxb__l">Ameex city</span><span class="amxb__cityctl">${cityHtml(r, i)}</span></div>
    ${field('cod', 'COD (DH)', 'inputmode="decimal" maxlength="9"')}
    ${field('product', 'Product', 'maxlength="120"')}
    <p class="amxb__msg" data-tone="${m.tone}" role="${m.tone === 'bad' ? 'alert' : 'status'}"><span>${esc(m.text)}</span>${m.retry && !bulk.sending ? `<button type="button" class="btn btn--ghost btn--sm" data-amxb-retry>Send again</button>` : ''}</p>
  </div>`;
}

function footHtml() {
  const { esc, mad, state } = ctx;
  const owner = state.user?.role === 'owner';
  const on = ticked();
  const can = bulk.rows.filter(sendable);
  const sent = bulk.rows.filter(isDone).length;
  const failed = bulk.rows.filter((r) => r.result && !r.result.ok).length;
  const cod = on.reduce((n, r) => n + (checkCod(r.cod, { confirmZero: true }).value || 0), 0);
  const pct = bulk.total ? Math.round((bulk.done / bulk.total) * 100) : 0;
  return `
    <label class="check check--sm amxb__all"><input type="checkbox" data-amxb-all${can.length && on.length === can.length ? ' checked' : ''}${can.length && !bulk.sending ? '' : ' disabled'} /><span>Select all (${can.length})</span></label>
    <div class="amxb__prog"${bulk.total ? '' : ' hidden'}>
      <progress max="${bulk.total}" value="${bulk.done}" aria-label="Parcels sent">${pct}%</progress>
      <span class="num" role="status">${bulk.sending ? `Sending ${bulk.done} of ${bulk.total}…` : `${sent} sent${failed ? ` · ${failed} not sent` : ''}`}</span>
    </div>
    <span class="amxb__sum sub">${on.length} ticked${owner && on.length ? ` · COD ${esc(mad(cod))}` : ''}</span>
    <div class="amxb__btns">
      <button type="button" class="btn btn--ghost" data-amxb-close${bulk.sending ? ' disabled' : ''}>${sent ? 'Done' : 'Cancel'}</button>
      <button type="button" class="btn btn--gold" data-amxb-send${on.length && !bulk.sending ? '' : ' disabled'}>${bulk.sending ? 'Sending…' : `Send ${on.length} parcel${on.length === 1 ? '' : 's'}`}</button>
    </div>`;
}

function render() {
  const d = dlg();
  if (!d || !ctx) return;
  const { esc, svg } = ctx;
  const look = bulk.rows.filter((r) => !isDone(r) && bulkProblems(r).length).length;
  d.innerHTML = `
    <div class="amxb__head">
      <div>
        <h2 class="amxb__title" id="amxb-title">${svg('truck', 18)} Send to Ameex <span class="amx__mode${bulk.mode === 'live' ? ' amx__mode--live' : ''}">${bulk.mode === 'live' ? 'Live' : 'Sandbox'}</span></h2>
        <p class="sub">${bulk.loading ? 'Getting the orders…' : `${bulk.rows.length} order${bulk.rows.length === 1 ? '' : 's'}${look ? ` · <b>${look} to look at</b> (unticked)` : ''}${bulk.skipped ? ` · ${bulk.skipped} selected not ready (not Confirmed, or already sent): left out` : ''}. Check, edit, then send.`}</p>
      </div>
      <button class="iconbtn iconbtn--ghost" type="button" data-amxb-close aria-label="Close"${bulk.sending ? ' disabled' : ''}>${svg('close')}</button>
    </div>
    ${bulk.error ? `<div class="state state--error" role="alert"><p class="state__title">Couldn't get the orders</p><p class="state__text">${esc(bulk.error)}</p></div>` : ''}
    ${bulk.loading ? '<div class="amxb__list">' + '<div class="amxb__row amxb__row--skel"><span class="skel"></span><span class="skel skel--lg"></span></div>'.repeat(3) + '</div>' : ''}
    ${!bulk.loading && bulk.rows.length ? `<div class="amxb__cols" aria-hidden="true"><span></span><span>Order</span><span>Receiver</span><span>Phone</span><span>Ameex city</span><span>COD (DH)</span><span>Product</span></div>
      <div class="amxb__list" role="list">${bulk.rows.map(rowHtml).join('')}</div>` : ''}
    <div class="amxb__foot" data-amxb-foot>${bulk.loading || bulk.error ? `<div class="amxb__btns"><button type="button" class="btn btn--ghost" data-amxb-close>Close</button></div>` : footHtml()}</div>`;
  $$('select[data-f="cityId"]', d).forEach((s) => { s.value = bulk.rows[Number(s.closest('[data-row]').dataset.row)].cityId || ''; });
}

/** One row changed: its state, tick and message, and the footer (focus stays where it is). */
function syncRow(i) {
  const d = dlg();
  const r = bulk.rows[i];
  const el = $(`[data-row="${i}"]`, d);
  if (!el) return;
  el.dataset.state = rowState(r);
  const cb = $('[data-amxb-on]', el);
  cb.checked = r.on && sendable(r);
  cb.disabled = !sendable(r) || r.busy;
  const m = rowMsg(r);
  const p = $('.amxb__msg', el);
  p.dataset.tone = m.tone;
  p.innerHTML = `<span>${ctx.esc(m.text)}</span>${m.retry && !bulk.sending ? '<button type="button" class="btn btn--ghost btn--sm" data-amxb-retry>Send again</button>' : ''}`;
  $('[data-amxb-foot]', d).innerHTML = footHtml();
}

const payload = (r) => {
  const c = checkCod(r.cod, { confirmZero: true });
  return { id: r.id, receiver: r.receiver.trim(), phone: r.phone.trim(), cityId: r.cityId, address: r.address, product: r.product.trim(), comment: r.comment, cod: c.value, confirmZero: c.value === 0 };
};

/** Sends these rows, 20 a call, one call after the other. */
async function sendRows(list) {
  const todo = list.filter((i) => sendable(bulk.rows[i]));
  if (!todo.length || bulk.sending) return;
  const zero = todo.filter((i) => bulkProblems(bulk.rows[i]).includes('cod-zero')).length;
  if (zero && !confirm(`${zero} parcel${zero === 1 ? '' : 's'} with COD 0: Ameex collects nothing from the customer. Send ${zero === 1 ? 'it' : 'them'} anyway?`)) return;
  if (bulk.mode === 'live' && todo.length > 1 && !confirm(`Send ${todo.length} real parcels to Ameex?`)) return;
  Object.assign(bulk, { sending: true, total: todo.length, done: 0 });
  todo.forEach((i) => Object.assign(bulk.rows[i], { busy: true, result: null }));
  render();
  let stop = '';
  let reload = false;
  let sent = 0;
  for (const group of chunk(todo, bulk.batch)) {
    if (stop) {
      group.forEach((i) => Object.assign(bulk.rows[i], { busy: false, result: { ok: false, error: stop } }));
      bulk.done += group.length;
      continue;
    }
    try {
      const r = await ctx.call('ameexSendMany', { parcels: group.map((i) => payload(bulk.rows[i])) }, { write: true, timeout: 330000 });
      (r.results || []).forEach((x, k) => {
        const row = bulk.rows[group[k]];
        if (!row) return;
        row.busy = false;
        if (x.ok) {
          row.result = { ok: true, code: x.code, sandbox: x.sandbox };
          row.on = false;
          sent++;
          if (x.order) ctx.applyOrder(x.order);
        } else if (x.error === 'ameex-already') {
          row.result = { ok: true, already: true }; // sent before (another click, or a call that timed out): never twice
          row.on = false;
          reload = true;
        } else {
          row.result = { ok: false, error: x.error, message: x.message };
          if (STOPS.includes(x.error)) stop = x.error;
        }
      });
    } catch (err) {
      // No answer (network, timeout): some may have gone. Sending them again is safe: the server refuses a second parcel.
      group.forEach((i) => Object.assign(bulk.rows[i], { busy: false, result: { ok: false, error: err.code || 'network', message: err.detail } }));
      stop = err.code || 'network';
      reload = true;
      if (err.code === 'forbidden') { bulk.sending = false; dlg().close(); return; }
    }
    bulk.done += group.length;
    render(); // fields of the sent rows lock
  }
  bulk.sending = false;
  render();
  ctx.rerender();
  if (reload) ctx.reload();
  const failed = todo.filter((i) => !bulk.rows[i].result?.ok).length;
  if (failed) $('.amxb__row[data-state="failed"] [data-amxb-retry]', dlg())?.focus();
  else $('[data-amxb-close]', $('[data-amxb-foot]', dlg()))?.focus();
  bulk.lastToast = `${sent} parcel${sent === 1 ? '' : 's'} sent to Ameex${failed ? ` · ${failed} not sent` : ''}`;
}

function bindBulk() {
  const d = dlg();
  d.addEventListener('cancel', (e) => { if (bulk.sending) e.preventDefault(); });
  d.addEventListener('close', () => {
    if (bulk.lastToast) { ctx.toast(bulk.lastToast); bulk.lastToast = ''; }
    bulk.rows = [];
  });
  d.addEventListener('input', (e) => {
    const f = e.target.closest('[data-f]');
    const el = e.target.closest('[data-row]');
    if (!f || !el || f.tagName === 'SELECT') return;
    const i = Number(el.dataset.row);
    const r = bulk.rows[i];
    const had = bulkProblems(r).length;
    r[f.dataset.f] = f.value;
    if (had && !bulkProblems(r).length) r.on = true; // fixed: ticked again
    if (r.result && !r.result.ok) r.result = null;
    syncRow(i);
  });
  d.addEventListener('change', (e) => {
    const el = e.target.closest('[data-row]');
    if (e.target.matches('[data-amxb-all]')) {
      const all = e.target.checked;
      bulk.rows.forEach((r) => { if (sendable(r)) r.on = all; });
      bulk.rows.forEach((_, i) => syncRow(i));
      return;
    }
    if (!el) return;
    const i = Number(el.dataset.row);
    const r = bulk.rows[i];
    if (e.target.matches('[data-amxb-on]')) { r.on = e.target.checked; syncRow(i); return; }
    if (e.target.matches('select[data-f="cityId"]')) {
      const had = bulkProblems(r).length;
      r.cityId = e.target.value;
      if (had && !bulkProblems(r).length) r.on = true;
      if (r.result && !r.result.ok) r.result = null;
      syncRow(i);
    }
  });
  d.addEventListener('click', (e) => {
    if (e.target.closest('[data-amxb-close]')) { if (!bulk.sending) d.close(); return; }
    if (e.target.closest('[data-amxb-send]')) { sendRows(bulk.rows.map((r, i) => (r.on ? i : -1)).filter((i) => i >= 0)); return; }
    const open = e.target.closest('[data-amxb-open]');
    if (open && !bulk.sending) { d.close(); ctx.openOrder(open.dataset.amxbOpen); return; }
    const el = e.target.closest('[data-row]');
    if (!el) return;
    const i = Number(el.dataset.row);
    if (e.target.closest('[data-amxb-retry]')) { bulk.rows[i].on = true; sendRows([i]); return; }
    if (e.target.closest('[data-amxb-city]')) {
      bulk.rows[i].picking = true;
      const ctl = $('.amxb__cityctl', el);
      ctl.innerHTML = cityHtml(bulk.rows[i], i);
      const s = $('select', ctl);
      s.value = bulk.rows[i].cityId || '';
      s.focus();
    }
  });
}

// ---------------------------------------------------------------- the Ameex page

let tab = (() => { try { return sessionStorage.getItem(TAB_KEY) || 'attention'; } catch { return 'attention'; } })();
let pickDay = '';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayOf = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const longDay = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Ready (Confirmed, not sent, tests left out), in the list's order: newest first. */
export const readyOrders = (orders) => (orders || []).filter((o) => readyToShip(o) && !o.test);
/** The menu badge: deliveries stuck at Ameex. */
export const attentionCount = (orders) => needsAttention(orders).length;

function badge(o) {
  const c = safeColor(o.courierColor);
  return `<span class="cbadge"${c ? ` style="--c:${c}"` : ''}><i aria-hidden="true"></i>${ctx.esc(o.courierStatus || o.courierCode || '?')}</span>`;
}

function attentionHtml(list) {
  const { esc, svg } = ctx;
  if (!list.length) return '<div class="state"><p class="state__title">Nothing stuck at Ameex</p><p class="state__text">Parcels with no answer, postponed, unreachable, refused or out of area show here, oldest first.</p></div>';
  return `<ul class="att" role="list">${list.map(({ order: o, days }) => `
    <li class="att__row">
      <div class="att__who">
        <button type="button" class="linkbtn att__name" data-amx-open="${esc(o.id)}" dir="auto" title="Open ${esc(o.id)}">${esc(o.name)}</button>
        <span class="sub"><span class="num">${esc(o.phone)}</span> · <span dir="auto">${esc(o.city)}</span></span>
      </div>
      <div class="att__st">${badge(o)}<span class="sub num" title="Parcel code">${esc(o.tracking)}</span></div>
      <span class="att__days num" title="Sent to Ameex ${days === null ? '' : `${days} day${days === 1 ? '' : 's'} ago`}"${days !== null && days >= 3 ? ' data-late' : ''}>${days === null ? '—' : days === 0 ? 'today' : `${days} d`}</span>
      <span class="att__acts">
        <a class="act" href="${esc(telLink(o.phone))}" aria-label="Call ${esc(o.name)}" title="Call">${svg('call', 17)}</a>
        <a class="act" href="https://wa.me/${esc(intlPhone(o.phone))}" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp ${esc(o.name)} (opens the chat, sends nothing)" title="WhatsApp">${svg('wa', 17)}</a>
      </span>
    </li>`).join('')}</ul>`;
}

function pickupHtml() {
  const { esc, mad, state, svg } = ctx;
  const owner = state.user?.role === 'owner';
  const day = pickDay || today();
  const p = pickupList(state.orders, dayOf(day));
  return `
    <div class="pick__bar">
      <label class="field field--date"><span>Day</span><input type="date" data-pick-day value="${esc(day)}" max="${esc(today())}" /></label>
      <button type="button" class="btn btn--gold" data-pick-print${p.count ? '' : ' disabled'}>${svg('print', 16)}Print (A4)</button>
    </div>
    <div class="pick__sheet" data-pick-sheet>
      <header class="pick__head">
        <p class="pick__brand">Postry <span>· Ameex pickup</span></p>
        <h2 class="pick__day">${esc(longDay(dayOf(day)))}</h2>
        <p class="pick__n">${plural(p.count, 'parcel')}</p>
      </header>
      ${p.count ? `<div class="pick__wrap"><table class="pick__tbl">
        <thead><tr><th scope="col" class="r">#</th><th scope="col">Code</th><th scope="col">Name</th><th scope="col">City</th><th scope="col" class="r">COD (DH)</th><th scope="col">Product</th><th scope="col" class="pick__tick"><span class="visually-hidden">Picked up</span></th></tr></thead>
        <tbody>${p.list.map((x, i) => `<tr>
          <td class="r num">${i + 1}</td><td class="num pick__code">${esc(x.code)}</td><td dir="auto">${esc(x.order.name)}</td><td dir="auto">${esc(x.order.city)}</td>
          <td class="r num">${esc(String(x.cod))}</td><td>${esc(ameexProductText(x.order))}</td><td class="pick__tick"><span class="pick__box"></span></td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row" colspan="4">${plural(p.count, 'parcel')}</th><td class="r num">${owner ? esc(mad(p.cod)) : ''}</td><td colspan="2"></td></tr></tfoot>
      </table></div>
      <div class="pick__sign"><span>Handed over by</span><span>Courier: name and signature</span><span>Time</span></div>`
    : '<div class="state"><p class="state__title">No parcels sent that day</p><p class="state__text">Parcels show here once they are sent to Ameex (tests left out).</p></div>'}
    </div>`;
}

function cashHtml() {
  const { esc, mad, state, when } = ctx;
  const c = cashFromAmeex(state.orders);
  const list = (rows, kind) => (rows.length ? `<ul class="cashl" role="list">${rows.map(({ order: o, amount }) => `
    <li class="cashl__row">
      <button type="button" class="linkbtn cashl__name" data-amx-open="${esc(o.id)}" dir="auto">${esc(o.name)}</button>
      <span class="sub num">${esc(o.tracking)}</span>
      <span class="sub">${kind === 'owed' ? `Delivered ${esc(when(o.statusAt || o.date))}` : `Paid ${esc(when(o.courierAt))}`}</span>
      <span class="cashl__amt num">${esc(mad(amount))}</span>
    </li>`).join('')}</ul>` : `<p class="dcard__empty">${kind === 'owed' ? 'Nothing owed: every delivered parcel is paid.' : 'Nothing paid yet this month.'}</p>`);
  const month = new Date().toLocaleDateString('en-GB', { month: 'long' });
  return `
    <div class="tiles cash__tiles">
      <div class="tile tile--gold"><span class="tile__head"><span class="tile__label">Ameex owes you</span></span><span class="tile__value num">${esc(mad(c.owed.total))}</span><span class="tile__sub">${plural(c.owed.list.length, 'delivered parcel')} not paid yet</span></div>
      <div class="tile"><span class="tile__head"><span class="tile__label">Paid in ${esc(month)}</span></span><span class="tile__value num">${esc(mad(c.paid.total))}</span><span class="tile__sub">${plural(c.paid.list.length, 'parcel')} marked “Remboursé”</span></div>
    </div>
    <div class="cash__grid">
      <section class="dcard"><h3 class="dcard__t">Owed: delivered, not paid</h3>${list(c.owed.list, 'owed')}</section>
      <section class="dcard"><h3 class="dcard__t">Paid this month</h3>${list(c.paid.list, 'paid')}</section>
    </div>
    <p class="sub cash__note">Amounts are the COD sent with each parcel (test orders left out). Ameex marks a parcel “Remboursé” once it has paid you.</p>`;
}

/**
 * @param {HTMLElement} box the [data-view="ameex"] section
 */
export function renderAmeexView(box) {
  const { esc, svg, state } = ctx;
  const owner = state.user?.role === 'owner';
  if (tab === 'cash' && !owner) tab = 'attention';
  const ready = readyOrders(state.orders);
  const att = needsAttention(state.orders);
  const tabs = [['attention', 'Needs attention', att.length], ['pickup', 'Pickup sheet', null]].concat(owner ? [['cash', 'Cash', null]] : []);
  box.innerHTML = `
    <div class="head">
      <div><h1 class="head__title">Ameex</h1><p class="head__sub">Ready to ship, stuck deliveries, today's pickup${owner ? ' and the cash Ameex owes you' : ''}</p></div>
    </div>
    <section class="dcard amxr">
      <div class="amxr__text">
        <h2 class="dcard__t">Ready to ship</h2>
        <p><span class="amxr__n num">${ready.length}</span> Confirmed order${ready.length === 1 ? '' : 's'} not sent to Ameex yet</p>
      </div>
      <div class="amxr__acts">
        <button type="button" class="btn btn--gold" data-amx-bulk-ready${ready.length ? '' : ' disabled'}>${svg('truck', 16)}Review and send${ready.length ? ` ${ready.length}` : ''}</button>
        <button type="button" class="btn btn--ghost" data-amx-ready-list>See them in Orders</button>
      </div>
    </section>
    <div class="seg amx__tabs" role="tablist" aria-label="Ameex">${tabs.map(([k, l, n]) => `<button type="button" role="tab" id="amx-tab-${k}" aria-controls="amx-panel" aria-selected="${k === tab}" data-amx-tab="${k}">${l}${n ? ` <span class="seg__n num">${n}</span>` : ''}</button>`).join('')}</div>
    <div id="amx-panel" role="tabpanel" aria-labelledby="amx-tab-${esc(tab)}" class="amx__panel amx__panel--${esc(tab)}">
      ${tab === 'attention' ? attentionHtml(att) : tab === 'pickup' ? pickupHtml() : cashHtml()}
    </div>`;
}

function bindView(box) {
  box.addEventListener('click', (e) => {
    const t = e.target.closest('[data-amx-tab]');
    if (t) {
      tab = t.dataset.amxTab;
      try { sessionStorage.setItem(TAB_KEY, tab); } catch {}
      renderAmeexView(box);
      $(`[data-amx-tab="${tab}"]`, box)?.focus();
      return;
    }
    if (e.target.closest('[data-amx-bulk-ready]')) return openBulkSend(readyOrders(ctx.state.orders).map((o) => o.id));
    if (e.target.closest('[data-amx-ready-list]')) return ctx.showReady();
    const open = e.target.closest('[data-amx-open]');
    if (open) return ctx.openOrder(open.dataset.amxOpen);
    if (e.target.closest('[data-pick-print]')) {
      // The sheet alone goes to the printer: a copy in its own box at the top of the page, black on white, A4.
      let root = $('.print-root');
      if (!root) { root = document.createElement('div'); root.className = 'print-root'; document.body.appendChild(root); }
      root.innerHTML = $('[data-pick-sheet]', box).outerHTML;
      document.documentElement.classList.add('print-pick');
      const done = () => { document.documentElement.classList.remove('print-pick'); root.innerHTML = ''; removeEventListener('afterprint', done); };
      addEventListener('afterprint', done);
      print();
    }
  });
  box.addEventListener('change', (e) => {
    if (!e.target.matches('[data-pick-day]')) return;
    pickDay = e.target.value || today();
    renderAmeexView(box);
    $('[data-pick-day]', box)?.focus();
  });
}

/** Wires the dialog and the page once. c: what this module may use from admin.js. */
export function initAmeex(c) {
  ctx = c;
  bindBulk();
  bindView($('[data-view="ameex"]'));
}
