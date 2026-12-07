// /admin/orders: Google sign-in, the order list, one order, the team.
// The page holds no data of its own. Each request carries the Google ID token;
// Apps Script verifies it, checks the Team tab, and decides what this person
// may see (staff never receive costs, profit, sums or the Team tab).
import { CONFIG } from '../config.js';
import { post } from '../lib/api.js';
import {
  STATUSES, TONE, MESSAGE_KINDS, telLink, waLink, message, suggestedMessage,
  dateRange, filterOrders, countByStatus, ownerTotals, when,
} from '../lib/admin.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = new Intl.NumberFormat('en-GB');
const mad = (n) => `${fmt.format(Math.round(Number(n) || 0))} MAD`;
const PAGE = 60;
const TOKEN_KEY = 'postry-admin-idt';
const FILTER_KEY = 'postry-admin-filters';
const LANG_NAME = { fr: 'French', en: 'English', ar: 'Arabic' };
const MESSAGE_LABEL = { confirm: 'Confirm the order', shipped: 'Order shipped', thanks: 'Thank you (delivered)' };

const state = {
  user: null, orders: null, statuses: STATUSES, costsSet: false, sheetUrl: '', loadedAt: 0, team: null,
  shown: PAGE, listScroll: 0, busy: false,
  f: { status: 'all', city: '', date: '', from: '', to: '', q: '' },
};
try { Object.assign(state.f, JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}')); } catch {}

// ---------------------------------------------------------------- sign-in

let session = null; // { token, exp, email, name, picture }
let waiters = [];
try {
  const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
  if (saved && saved.exp * 1000 > Date.now() + 60_000) session = saved;
} catch {}

const valid = () => session && session.exp * 1000 > Date.now() + 60_000;

function decodeJwt(jwt) {
  const b64 = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

function onCredential(resp) {
  try {
    const p = decodeJwt(resp.credential);
    session = { token: resp.credential, exp: p.exp, email: p.email, name: p.given_name || p.name || p.email, picture: p.picture || '' };
    sessionStorage.setItem(TOKEN_KEY, JSON.stringify(session));
  } catch {
    return gate({ msg: 'Google sent an unreadable answer. Try again.' });
  }
  closeGate();
  const w = waiters; waiters = [];
  w.forEach((resolve) => resolve(session.token));
  if (!state.orders) load();
}

/** A valid token, asking the person to sign in again when the hour is up. */
function token() {
  if (valid()) return Promise.resolve(session.token);
  return new Promise((resolve) => {
    waiters.push(resolve);
    gate(state.orders
      ? { title: 'Session ended', text: 'For safety, Google sign-ins last an hour. Sign in again to carry on: nothing you typed is lost.' }
      : {});
    try { google.accounts.id.prompt(); } catch {}
  });
}

function forget() {
  session = null;
  sessionStorage.removeItem(TOKEN_KEY);
  try { google.accounts.id.disableAutoSelect(); } catch {}
}

function gate({ title = 'Sign in', text = 'Use the Google account the owner added to the team.', msg = '', other = false } = {}) {
  $('[data-gate-title]').textContent = title;
  $('[data-gate-text]').textContent = text;
  $('[data-gate-msg]').textContent = msg;
  $('[data-switch]').hidden = !other;
  const g = $('[data-gate]');
  g.hidden = false;
  g.classList.toggle('gate--over', !!state.orders);
}
const closeGate = () => { $('[data-gate]').hidden = true; };

function signOut() {
  forget();
  // Customer data leaves the screen and memory.
  Object.assign(state, { user: null, orders: null, team: null, costsSet: false, sheetUrl: '' });
  $('[data-app]').hidden = true;
  $('[data-cards]').innerHTML = '';
  $('[data-view="detail"]').innerHTML = '';
  $('[data-view="team"]').innerHTML = '';
  gate({ text: 'You are signed out.' });
}

function initGoogle() {
  if (!CONFIG.ADMIN_GOOGLE_CLIENT_ID) {
    return gate({ msg: 'Sign-in is not set up yet: the Google client ID is missing in src/config.js (apps-script/DEPLOY.md, section 8).' });
  }
  google.accounts.id.initialize({
    client_id: CONFIG.ADMIN_GOOGLE_CLIENT_ID,
    callback: onCredential,
    auto_select: true,
    cancel_on_tap_outside: false,
    itp_support: true,
    use_fedcm_for_prompt: true,
  });
  google.accounts.id.renderButton($('[data-gsi]'), {
    theme: document.documentElement.dataset.theme === 'dark' ? 'filled_black' : 'outline',
    size: 'large', shape: 'pill', text: 'signin_with', width: 280,
  });
  if (!valid()) google.accounts.id.prompt();
}

function whenGoogleReady(fn, tries = 0) {
  if (window.google?.accounts?.id) return fn();
  if (tries > 100) return gate({ msg: 'Google sign-in could not load. Check the connection, or turn off a blocker for accounts.google.com, then reload.' });
  setTimeout(() => whenGoogleReady(fn, tries + 1), 100);
}

// ---------------------------------------------------------------- server

const PROBLEMS = {
  'not-configured': 'The admin is not set up on the server yet (GOOGLE_CLIENT_ID script property or Team tab). See apps-script/DEPLOY.md, section 8.',
  'not-set-up': 'The admin columns are missing in the sheet: run setupAdmin in Apps Script.',
  'owner-only': 'Only the owner can do that.',
  'not-found': 'This order is no longer in the sheet.',
  invalid: 'That value is not allowed.',
  'no-endpoint': 'The site has no Apps Script address (src/config.js).',
  network: 'No connection to the sheet. Check the internet and try again.',
  timeout: 'The sheet took too long to answer. Try again.',
};
const problem = (err) => PROBLEMS[err?.code || err?.message] || `Something went wrong (${esc(err?.code || err?.message || 'error')}).`;

async function call(op, extra = {}, { write = false, again = false } = {}) {
  const idToken = await token();
  try {
    return await post({ action: 'admin', op, idToken, ...extra }, { timeout: 40000, retries: write ? 0 : 1 });
  } catch (err) {
    if (err.code === 'auth' && !again) {
      // Expired or revoked: sign in again, then repeat the request once.
      session = null;
      sessionStorage.removeItem(TOKEN_KEY);
      return call(op, extra, { write, again: true });
    }
    if (err.code === 'auth') {
      // A fresh token refused too: the site and Apps Script disagree on the client ID.
      forget();
      gate({ title: 'Sign-in refused', text: 'The server did not accept this Google sign-in.', msg: 'Check that ADMIN_GOOGLE_CLIENT_ID in src/config.js and the GOOGLE_CLIENT_ID script property are the same client ID.', other: true });
    }
    if (err.code === 'forbidden') {
      const who = session?.email;
      forget();
      if (state.orders) signOut();
      gate({ title: 'No access', text: `${who || 'This account'} is not on the team, or has been switched off.`, msg: 'Ask the owner to add it to the Team tab, or use another account.', other: true });
    }
    throw err;
  }
}

async function load({ quiet = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $('[data-problem]').hidden = true;
  if (!quiet) $('[data-loading]').hidden = false;
  $('[data-refresh]')?.classList.add('is-spinning');
  try {
    const r = await call('orders');
    Object.assign(state, {
      user: r.user, orders: r.orders, statuses: r.statuses || STATUSES,
      costsSet: !!r.costsSet, sheetUrl: r.sheetUrl || '', loadedAt: Date.now(),
    });
    showApp();
    route({ keepScroll: quiet });
  } catch (err) {
    if (err.code === 'forbidden') return;
    showApp();
    $('[data-problem-text]').textContent = problem(err);
    $('[data-problem]').hidden = false;
    $$('[data-view]').forEach((v) => (v.hidden = true));
  } finally {
    state.loading = false;
    $('[data-loading]').hidden = true;
    $('[data-refresh]')?.classList.remove('is-spinning');
  }
}

function showApp() {
  $('[data-app]').hidden = false;
  const owner = state.user?.role === 'owner';
  $$('[data-owner]').forEach((el) => (el.hidden = !owner));
  const av = $('[data-avatar]');
  av.textContent = (state.user?.name || session?.name || '?').trim().charAt(0).toUpperCase();
  $('[data-signout]').title = `${state.user?.email || ''} · ${state.user?.role || ''} · sign out`;
}

// ---------------------------------------------------------------- routing

function route({ keepScroll = false } = {}) {
  if (!state.orders) return;
  const p = new URLSearchParams(location.search);
  const id = p.get('id');
  const view = id ? 'detail' : p.get('view') === 'team' && state.user?.role === 'owner' ? 'team' : 'list';
  $$('[data-view]').forEach((v) => (v.hidden = v.dataset.view !== view));
  $$('[data-tab]').forEach((a) => a.setAttribute('aria-current', String(a.dataset.tab === (view === 'detail' ? 'list' : view))));
  document.title = `${view === 'detail' ? id : view === 'team' ? 'Team' : 'Orders'} · Postry admin`;
  if (view === 'list') {
    renderList();
    if (!keepScroll) requestAnimationFrame(() => scrollTo(0, state.listScroll));
  } else {
    if (view === 'detail') renderDetail(id);
    else renderTeam();
    if (!keepScroll) scrollTo(0, 0);
  }
}

function go(url) {
  const leavingList = !new URLSearchParams(location.search).get('id') && !$('[data-view="list"]').hidden;
  if (leavingList) state.listScroll = scrollY;
  if (dirty() && !confirm('Leave without saving your changes to this order?')) return;
  history.pushState({}, '', url);
  route();
}

addEventListener('popstate', () => route());

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav], a[data-order]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});

// ---------------------------------------------------------------- list

function saveFilters() {
  try { sessionStorage.setItem(FILTER_KEY, JSON.stringify(state.f)); } catch {}
}

const range = () => dateRange(state.f.date, new Date(), { from: state.f.from, to: state.f.to });
const pill = (s) => `<span class="pill" data-tone="${TONE[s] || 'off'}"><i aria-hidden="true"></i>${esc(s)}</span>`;

function badges(o) {
  const out = [];
  if (o.test) out.push('<span class="badge badge--test">Test</span>');
  else {
    if (o.flags?.some((f) => f.type === 'duplicate')) out.push('<span class="badge">Possible duplicate</span>');
    if (o.flags?.some((f) => f.type === 'test-like')) out.push('<span class="badge">Looks like a test</span>');
  }
  return out.join('');
}

function renderList() {
  const f = state.f;
  const base = { city: f.city, range: range(), q: f.q };
  const scoped = filterOrders(state.orders, { ...base, status: 'all' }).concat(filterOrders(state.orders, { ...base, status: 'test' }));
  const counts = countByStatus(scoped);
  const list = filterOrders(state.orders, { ...base, status: f.status });

  // Status chips with counts (Test orders count only under Test).
  const chip = (value, label, n, tone) =>
    `<button type="button" class="chip" data-status="${esc(value)}" aria-pressed="${f.status === value}"${tone ? ` data-tone="${tone}"` : ''}>` +
    `${tone ? '<i aria-hidden="true"></i>' : ''}${esc(label)} <span class="chip__n num">${n}</span></button>`;
  $('[data-chips]').innerHTML =
    chip('all', 'All', counts.all) +
    state.statuses.map((s) => chip(s, s, counts[s] ?? 0, TONE[s] || 'off')).join('') +
    (counts.flagged ? chip('flagged', 'Flagged', counts.flagged) : '') +
    (counts.test || f.status === 'test' ? chip('test', 'Test', counts.test) : '');

  // City options: every city in the orders.
  const cities = [...new Set(state.orders.map((o) => o.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  if (f.city && !cities.includes(f.city)) cities.unshift(f.city);
  $('[data-city]').innerHTML = `<option value="">All cities</option>` + cities.map((c) => `<option${c === f.city ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('[data-date]').value = f.date;
  $('[data-range]').hidden = f.date !== 'custom';
  $('[data-from]').value = f.from;
  $('[data-to]').value = f.to;
  if ($('[data-q]').value !== f.q) $('[data-q]').value = f.q;

  renderTiles(scoped);

  $('[data-count]').textContent = `${list.length} ${list.length === 1 ? 'order' : 'orders'}`;
  $('[data-cards]').innerHTML = list.slice(0, state.shown).map(card).join('');
  $('[data-more]').hidden = list.length <= state.shown;
  $('[data-empty]').hidden = list.length > 0;
  $('[data-updated]').textContent = state.loadedAt ? `Updated ${when(new Date(state.loadedAt).toISOString())}` : '';
}

function card(o) {
  const items = `${o.qty} ${o.qty === 1 ? 'item' : 'items'}`;
  return `<li><a class="card" href="?id=${encodeURIComponent(o.id)}" data-order data-tone="${TONE[o.status] || 'off'}"${o.test ? ' data-test' : ''}>
    <span class="card__row"><span class="card__id num">${esc(o.id)}</span>${pill(o.status)}</span>
    <span class="card__name" dir="auto">${esc(o.name)}</span>
    <span class="card__meta"><span dir="auto">${esc(o.city)}</span> · ${items} · ${esc(when(o.date))}</span>
    <span class="card__row"><span class="card__total num">${mad(o.total)}</span><span class="badges">${badges(o)}</span></span>
  </a></li>`;
}

/** Owner only: totals for the dates, city and search shown (Test orders left out). */
function renderTiles(orders) {
  const box = $('[data-tiles]');
  if (state.user?.role !== 'owner') { box.hidden = true; box.innerHTML = ''; return; }
  const t = ownerTotals(orders);
  const tile = (label, value, sub) => `<div class="tile"><p class="tile__label">${label}</p><p class="tile__value num">${value}</p><p class="tile__sub">${sub}</p></div>`;
  box.innerHTML =
    tile('Delivered', mad(t.delivered), `${t.deliveredCount} ${t.deliveredCount === 1 ? 'order' : 'orders'}`) +
    tile('Underway', mad(t.inProgress), `${t.inProgressCount} confirmed to shipped`) +
    (state.costsSet
      ? tile('Est. profit', mad(t.profit), 'Delivered, minus costs and returns')
      : tile('Est. profit', '—', 'Add your costs in Settings: cost_a4, cost_a3, cost_iris, cost_shipping'));
  box.hidden = false;
}

$('[data-chips]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-status]');
  if (!b) return;
  state.f.status = b.dataset.status;
  state.shown = PAGE;
  saveFilters();
  renderList();
});
$('[data-city]').addEventListener('change', (e) => { state.f.city = e.target.value; state.shown = PAGE; saveFilters(); renderList(); });
$('[data-date]').addEventListener('change', (e) => { state.f.date = e.target.value; state.shown = PAGE; saveFilters(); renderList(); });
$('[data-from]').addEventListener('change', (e) => { state.f.from = e.target.value; saveFilters(); renderList(); });
$('[data-to]').addEventListener('change', (e) => { state.f.to = e.target.value; saveFilters(); renderList(); });
let qTimer;
$('[data-q]').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { state.f.q = e.target.value; state.shown = PAGE; saveFilters(); renderList(); }, 150);
});
$('[data-more]').addEventListener('click', () => { state.shown += PAGE; renderList(); });
$('[data-refresh]').addEventListener('click', () => load({ quiet: true }));
$('[data-retry]').addEventListener('click', () => load());
$('[data-signout]').addEventListener('click', () => { if (!dirty() || confirm('Sign out without saving your changes?')) signOut(); });
$('[data-switch]').addEventListener('click', () => { forget(); gate(); try { google.accounts.id.prompt(); } catch {} });

// Coming back to the tab after a while: fetch new orders (list only, so nothing typed is lost).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.orders || !valid()) return;
  if (Date.now() - state.loadedAt > 120_000 && !$('[data-view="list"]').hidden) load({ quiet: true });
});

// ---------------------------------------------------------------- one order

const find = (id) => state.orders?.find((o) => o.id === id);
let detailFor = '';

function renderDetail(id) {
  const box = $('[data-view="detail"]');
  const o = find(id);
  if (!o) {
    box.innerHTML = `<a class="back" href="/admin/orders/" data-nav>← Orders</a><p class="empty">Order ${esc(id)} is not in the list. It may be newer: <button class="linkbtn" type="button" data-reload>refresh</button>.</p>`;
    $('[data-reload]', box).addEventListener('click', () => load());
    return;
  }
  detailFor = id;
  const owner = state.user?.role === 'owner';
  const dup = o.flags?.find((f) => f.type === 'duplicate');
  const testLike = o.flags?.some((f) => f.type === 'test-like');
  const suggested = suggestedMessage(o.status);
  const lang = LANG_NAME[o.lang] || 'French';
  const log = o.log ? o.log.split('\n').reverse() : [];

  box.innerHTML = `
  <a class="back" href="/admin/orders/" data-nav>← Orders</a>
  <header class="d-head" data-tone="${TONE[o.status] || 'off'}">
    <p class="d-when">Placed ${esc(when(o.date))}</p>
    <h1 class="d-id num">${esc(o.id)}</h1>
    <div class="d-pills">${pill(o.status)}${o.test ? '<span class="badge badge--test">Test</span>' : ''}</div>
    ${o.statusBy ? `<p class="d-upd">Status set by ${esc(o.statusBy)} · ${esc(when(o.statusAt))}</p>` : ''}
  </header>

  ${(dup || testLike || o.test) ? `<div class="flag">
    ${o.test ? '<p><b>Marked as test.</b> Left out of the counts and totals.</p>' : ''}
    ${dup ? `<p><b>Possible duplicate:</b> same phone as ${dup.refs.map((r) => `<a href="?id=${encodeURIComponent(r)}" data-order class="num">${esc(r)}</a>`).join(', ')} within 24 h.</p>` : ''}
    ${testLike ? '<p><b>Looks like a test:</b> the name or address contains “test”.</p>' : ''}
    ${owner ? `<button class="btn btn--outline btn--sm" type="button" data-test>${o.test ? 'Not a test' : 'Mark as test'}</button>` : ''}
  </div>` : ''}

  <section class="box">
    <h2 class="box__t">Customer</h2>
    <p class="d-name" dir="auto">${esc(o.name)}</p>
    <p class="d-line"><a class="num" href="${esc(telLink(o.phone))}">${esc(o.phone)}</a></p>
    <p class="d-line" dir="auto">${esc(o.address)}</p>
    <p class="d-line" dir="auto">${esc(o.city)}</p>
    <p class="d-muted">Speaks ${lang}</p>
    <div class="d-actions">
      <a class="btn btn--solid" href="${esc(telLink(o.phone))}">Call</a>
      <a class="btn btn--outline" href="${esc(waLink(o.phone, message(suggested, o)))}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
    </div>
  </section>

  <section class="box">
    <h2 class="box__t">Status</h2>
    <div class="status-grid" data-statuses>
      ${state.statuses.map((s) => `<button type="button" class="sbtn" data-set="${esc(s)}" data-tone="${TONE[s] || 'off'}" aria-pressed="${s === o.status}"><i aria-hidden="true"></i>${esc(s)}</button>`).join('')}
    </div>
  </section>

  <section class="box">
    <h2 class="box__t">WhatsApp messages <span class="box__hint">in ${lang}</span></h2>
    <div class="wa-list">
      ${MESSAGE_KINDS.map((k) => `<a class="wa${k === suggested ? ' wa--now' : ''}" href="${esc(waLink(o.phone, message(k, o)))}" target="_blank" rel="noopener noreferrer" data-wa="${k}">
        <span class="wa__label">${MESSAGE_LABEL[k]}${k === suggested ? ' <span class="wa__now">for this status</span>' : ''}</span>
        <span class="wa__text" dir="auto">${esc(message(k, o))}</span></a>`).join('')}
    </div>
  </section>

  <section class="box">
    <h2 class="box__t">Shipping and notes</h2>
    <form class="form" data-save novalidate>
      <div class="form__row">
        <label class="field"><span>Courier</span><input name="courier" value="${esc(o.courier)}" autocomplete="off" /></label>
        <label class="field"><span>Tracking number</span><input name="tracking" value="${esc(o.tracking)}" autocomplete="off" autocapitalize="characters" spellcheck="false" data-tracking /></label>
      </div>
      <label class="field"><span>Admin notes <small>(team only)</small></span><textarea name="adminNotes" rows="3" dir="auto">${esc(o.adminNotes)}</textarea></label>
      <button class="btn btn--solid btn--block" type="submit" data-save-btn disabled>Save</button>
    </form>
  </section>

  <section class="box">
    <h2 class="box__t">Order</h2>
    <pre class="items" dir="auto">${esc(o.items)}</pre>
    <dl class="sums">
      <div><dt>Total (cash on delivery)</dt><dd class="num">${mad(o.total)}</dd></div>
      ${typeof o.cost === 'number' ? `<div class="sums__owner"><dt>Est. cost</dt><dd class="num">${mad(o.cost)}</dd></div><div class="sums__owner"><dt>Est. profit</dt><dd class="num">${mad(o.profit)}</dd></div>` : ''}
    </dl>
    ${o.files ? `<a class="btn btn--outline btn--block" href="${esc(o.files)}" target="_blank" rel="noopener noreferrer">Design files (Drive)</a>` : ''}
    ${o.notes ? `<h3 class="box__sub">Customer notes</h3><p class="pre" dir="auto">${esc(o.notes)}</p>` : ''}
    ${o.source ? `<h3 class="box__sub">Source</h3><p class="d-muted">${esc(o.source)}</p>` : ''}
  </section>

  ${log.length ? `<section class="box"><h2 class="box__t">History</h2><ol class="log" role="list">${log.map((l) => `<li>${esc(l)}</li>`).join('')}</ol></section>` : ''}
  `;

  $('[data-statuses]', box).addEventListener('click', (e) => {
    const b = e.target.closest('[data-set]');
    if (b) setStatus(o, b.dataset.set);
  });
  $('[data-test]', box)?.addEventListener('click', () => saveFields(o, { test: !o.test }, o.test ? 'No longer a test order' : 'Marked as test'));

  const form = $('[data-save]', box);
  const saveBtn = $('[data-save-btn]', form);
  form.addEventListener('input', () => (saveBtn.disabled = !dirty()));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!dirty()) return;
    saveFields(o, formValues(form), 'Saved');
  });
}

function formValues(form) {
  return { courier: form.courier.value.trim(), tracking: form.tracking.value.trim(), adminNotes: form.adminNotes.value.trim() };
}

/** Unsaved shipping/notes edits on the open order. */
function dirty() {
  const form = $('[data-view="detail"]:not([hidden]) [data-save]');
  const o = form && find(detailFor);
  if (!o) return false;
  const v = formValues(form);
  return v.courier !== (o.courier || '') || v.tracking !== (o.tracking || '') || v.adminNotes !== (o.adminNotes || '');
}

const isOpen = (id) => new URLSearchParams(location.search).get('id') === id;

/** Re-render the open order, keeping what is being typed in the form. */
function refreshDetail(o) {
  if (!isOpen(o.id)) return; // the person has moved on to another page
  const form = $('[data-view="detail"] [data-save]');
  const typed = form && dirty() ? formValues(form) : null;
  renderDetail(o.id);
  if (typed) {
    const f = $('[data-view="detail"] [data-save]');
    Object.entries(typed).forEach(([k, v]) => (f[k].value = v));
    $('[data-save-btn]', f).disabled = false;
  }
}

async function setStatus(o, status, { undo = false } = {}) {
  if (status === o.status || state.busy) return;
  const prev = { status: o.status, statusAt: o.statusAt, statusBy: o.statusBy };
  state.busy = true;
  Object.assign(o, { status, statusBy: state.user.email, statusAt: new Date().toISOString() }); // shown at once
  refreshDetail(o);
  $$('[data-set]').forEach((b) => (b.disabled = true));
  try {
    const r = await call('update', { id: o.id, status }, { write: true });
    Object.assign(o, r.order);
    state.busy = false;
    refreshDetail(o);
    const needsTracking = status === 'Shipped' && !o.tracking;
    toast(needsTracking ? `Shipped. Add the tracking number below.` : `Status: ${status}`, undo ? null : () => setStatus(o, prev.status, { undo: true }));
    if (needsTracking) $('[data-tracking]')?.focus({ preventScroll: false });
  } catch (err) {
    Object.assign(o, prev);
    state.busy = false;
    refreshDetail(o);
    if (err.code !== 'forbidden') toast(`Not changed. ${problem(err)}`);
  }
}

async function saveFields(o, fields, done) {
  if (state.busy) return;
  state.busy = true;
  const btns = $$('[data-view="detail"] button');
  btns.forEach((b) => (b.disabled = true));
  try {
    const r = await call('update', { id: o.id, ...fields }, { write: true });
    Object.assign(o, r.order);
    state.busy = false;
    if (isOpen(o.id)) renderDetail(o.id);
    toast(done);
  } catch (err) {
    state.busy = false;
    btns.forEach((b) => (b.disabled = false));
    if (err.code !== 'forbidden') toast(`Not saved. ${problem(err)}`);
  }
}

// ---------------------------------------------------------------- team (owner)

async function renderTeam() {
  const box = $('[data-view="team"]');
  if (!state.team) {
    box.innerHTML = '<div class="loading"><span class="loading__bar"></span><span class="loading__bar"></span></div>';
    try {
      const r = await call('team');
      state.team = r.team;
      state.sheetUrl = r.sheetUrl || state.sheetUrl;
    } catch (err) {
      box.innerHTML = `<p class="empty">${problem(err)}</p>`;
      return;
    }
  }
  box.innerHTML = `
    <div class="head"><h1 class="head__title">Team</h1></div>
    <ul class="team" role="list">
      ${state.team.map((m) => `<li class="member${m.active ? '' : ' member--off'}">
        <span class="member__name">${esc(m.name || m.email)}</span>
        <span class="member__email">${esc(m.email)}</span>
        <span class="member__tags"><span class="badge">${esc(m.role)}</span>${m.active ? '' : '<span class="badge">Inactive</span>'}</span>
      </li>`).join('')}
    </ul>
    <div class="box">
      <h2 class="box__t">Add or remove someone</h2>
      <p>In the sheet's <b>Team</b> tab, add a row: their Google email, name, role (<b>staff</b> or <b>owner</b>) and tick <b>Active</b>. To remove access, untick Active. It works at once, no code change.</p>
      <p class="d-muted">Staff see orders, change status, add tracking and notes, and call or WhatsApp customers. They never see costs, profit, totals or this page.</p>
      ${state.sheetUrl ? `<a class="btn btn--outline btn--block" href="${esc(state.sheetUrl)}" target="_blank" rel="noopener noreferrer">Open the sheet</a>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- toast

let toastTimer;
function toast(text, undo) {
  const t = $('[data-toast]');
  $('[data-toast-text]').textContent = text;
  const u = $('[data-toast-undo]');
  u.hidden = !undo;
  u.onclick = undo ? () => { t.hidden = true; undo(); } : null;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), undo ? 6000 : 3500);
}

// ---------------------------------------------------------------- start

if (valid()) { closeGate(); load(); }
else gate();
whenGoogleReady(initGoogle);
