// /admin/orders: Google sign-in, the orders (table or cards), one order in a
// side panel, the team. The page holds no data of its own. Each request
// carries the Google ID token; Apps Script verifies it, checks the Team tab,
// and decides what this person may see (staff never receive costs, profit,
// sums or the Team tab).
import { CONFIG } from '../config.js';
import { post, apiUrl } from '../lib/api.js';
import { DEFAULT_PRODUCTS } from '../data/defaults.js';
import {
  STATUSES, TONE, MESSAGE_KINDS, telLink, waLink, message, suggestedMessage,
  dateRange, filterOrders, countByStatus, headStats, parseItems, itemsShort, needsAction, when,
} from '../lib/admin.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = new Intl.NumberFormat('en-GB');
const mad = (n) => `${fmt.format(Math.round(Number(n) || 0))} MAD`;
const PAGE = 50;
const TOKEN_KEY = 'postry-admin-idt';
const FILTER_KEY = 'postry-admin-filters';
const THEME_KEY = 'postry-admin-theme';
const LANG_NAME = { fr: 'French', en: 'English', ar: 'Arabic' };
const MESSAGE_LABEL = { confirm: 'Confirm the order', shipped: 'Order shipped', thanks: 'Thank you (delivered)' };

const ICON = {
  wa: '<path d="M4 20l1.3-3.9A8 8 0 1 1 12 20a8 8 0 0 1-4.1-1.1z"/><path d="M9.5 9.5c.3 1.6 1.5 3.4 3.6 4.4l1.2-1.1 1.7.8"/>',
  call: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z"/>',
  open: '<path d="M9 6l6 6-6 6"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  drive: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-5-5-9 8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
};
const svg = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

const state = {
  user: null, orders: null, statuses: STATUSES, costsSet: false, sheetUrl: '', loadedAt: 0, team: null,
  shown: PAGE, busy: false, loading: false, panelPushed: false, lastRowId: '',
  f: { status: 'all', city: '', date: '', from: '', to: '', q: '', hideTests: true },
};
try { Object.assign(state.f, JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}')); } catch {}

// ---------------------------------------------------------------- theme

const root = document.documentElement;
function syncTheme() {
  const dark = root.dataset.theme !== 'light';
  $$('[data-theme-toggle]').forEach((b) => {
    b.setAttribute('aria-checked', String(dark));
    const label = $('span', b);
    if (label) label.textContent = dark ? 'Dark mode' : 'Light mode';
    b.querySelector('svg').outerHTML = svg(dark ? 'moon' : 'sun');
  });
  $('meta[name="theme-color"]').content = dark ? '#0E0F12' : '#F4F4F1';
}
$$('[data-theme-toggle]').forEach((b) => b.addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
  try { localStorage.setItem(THEME_KEY, root.dataset.theme); } catch {}
  syncTheme();
}));
syncTheme();

// ---------------------------------------------------------------- sign-in

let session = null; // { token, exp, email, name }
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
    session = { token: resp.credential, exp: p.exp, email: p.email, name: p.given_name || p.name || p.email };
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
  parkToast();
  if ($('[data-panel]').open) $('[data-panel]').close();
  $('[data-panel]').innerHTML = '';
  $('[data-app]').hidden = true;
  $('[data-rows]').innerHTML = '';
  $('[data-cards]').innerHTML = '';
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
    theme: root.dataset.theme === 'light' ? 'outline' : 'filled_black',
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
  'not-configured': 'The admin is not set up on the server yet (Team tab). See apps-script/DEPLOY.md, section 8.',
  'not-set-up': 'The admin columns are missing in the sheet: run setupAdmin in Apps Script.',
  'owner-only': 'Only the owner can do that.',
  'not-found': 'This order is no longer in the sheet.',
  invalid: 'That value is not allowed.',
  'unknown-action': 'Apps Script still runs the old code: publish a new version (Deploy ▸ Manage deployments).',
  'no-endpoint': 'The site has no Apps Script address (src/config.js).',
  network: 'No connection to the sheet. Check the internet and try again.',
  timeout: 'The sheet took too long to answer. Try again.',
};
const problem = (err) => PROBLEMS[err?.code || err?.message] || `Something went wrong (${err?.code || err?.message || 'error'}).`;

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
      gate({ title: 'Sign-in refused', text: 'The server did not accept this Google sign-in.', msg: 'Check that ADMIN_GOOGLE_CLIENT_ID in src/config.js and GOOGLE_CLIENT_ID in Code.gs are the same client ID.', other: true });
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
  showApp();
  if (!quiet || !state.orders) skeleton();
  $('[data-refresh]').classList.add('is-spinning');
  try {
    const r = await call('orders');
    Object.assign(state, {
      user: r.user, orders: r.orders, statuses: r.statuses || STATUSES,
      costsSet: !!r.costsSet, sheetUrl: r.sheetUrl || '', loadedAt: Date.now(),
    });
    showApp();
    route({ fromLoad: true });
  } catch (err) {
    if (err.code === 'forbidden') return;
    if (!state.orders) {
      // Nothing to show yet: only the message (no loading tiles or empty table behind it).
      $('[data-tiles]').innerHTML = '';
      $('[data-rows]').innerHTML = '';
      $('[data-cards]').innerHTML = '';
      $('[data-table]').hidden = true;
      $('[data-cards]').hidden = true;
    } else {
      toast(`Not refreshed. ${problem(err)}`);
      return;
    }
    $('[data-problem-text]').textContent = problem(err);
    $('[data-problem]').hidden = false;
  } finally {
    state.loading = false;
    $('[data-refresh]').classList.remove('is-spinning');
  }
}

function showApp() {
  $('[data-app]').hidden = false;
  const owner = state.user?.role === 'owner';
  $$('[data-owner]').forEach((el) => (el.hidden = !owner));
  const name = state.user?.name || session?.name || '';
  $$('[data-avatar]').forEach((av) => (av.textContent = (name || '?').trim().charAt(0).toUpperCase()));
  $('[data-me-name]').textContent = name;
  $('[data-me-role]').textContent = state.user ? `${state.user.role === 'owner' ? 'Owner' : 'Staff'} · ${state.user.email}` : '';
  $$('[data-signout]').forEach((b) => (b.title = `Sign out ${state.user?.email || ''}`.trim()));
}

/** Loading: skeleton rows and cards. */
function skeleton() {
  $('[data-view="list"]').hidden = false;
  $('[data-table]').hidden = false;
  $('[data-cards]').hidden = false;
  $('[data-tiles]').innerHTML = Array.from({ length: 4 }, () => '<div class="tile tile--skel"><span class="skel skel--sm"></span><span class="skel skel--lg"></span></div>').join('');
  $('[data-rows]').innerHTML = Array.from({ length: 6 }, () =>
    `<tr class="row--skel">${'<td><span class="skel"></span></td>'.repeat(7)}</tr>`).join('');
  $('[data-cards]').innerHTML = Array.from({ length: 4 }, () => '<li class="card card--skel"><span class="skel skel--sm"></span><span class="skel skel--lg"></span><span class="skel"></span></li>').join('');
  $('[data-empty]').hidden = true;
  $('[data-more]').hidden = true;
}

// ---------------------------------------------------------------- product pictures (public catalog)

const pictures = new Map(); // lower-case poster name or id -> image url
function addPictures(products) {
  (products || []).forEach((p) => {
    const img = String(p.image || '').replace(/=w\d+$/, '=w200');
    if (!img) return;
    [p.id, p.name?.fr, p.name?.en, p.name?.ar].filter(Boolean).forEach((k) => pictures.set(String(k).trim().toLowerCase(), img));
  });
}
addPictures(DEFAULT_PRODUCTS);
(async () => {
  try {
    const url = apiUrl();
    if (!url) return;
    const res = await fetch(`${url}?action=catalog`);
    const data = await res.json();
    if (data?.ok) {
      addPictures(data.products);
      const open = currentId();
      if (open && $('[data-panel]').open) refreshPanel(find(open));
    }
  } catch {}
})();

// ---------------------------------------------------------------- routing

const currentId = () => new URLSearchParams(location.search).get('id');

function route({ fromLoad = false } = {}) {
  if (!state.orders) return;
  const p = new URLSearchParams(location.search);
  const id = p.get('id');
  const view = p.get('view') === 'team' && state.user?.role === 'owner' ? 'team' : 'list';
  $$('[data-view]').forEach((v) => (v.hidden = v.dataset.view !== view));
  $$('[data-tab]').forEach((a) => (a.dataset.tab === view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  document.title = `${id || (view === 'team' ? 'Team' : 'Orders')} · Postry admin`;
  if (view === 'list') renderList();
  else renderTeam();
  if (id) openPanel(id, { push: false });
  else if ($('[data-panel]').open) closePanel({ fromHistory: true });
}

function go(url) {
  if (dirty() && !confirm('Leave without saving your changes to this order?')) return;
  if ($('[data-panel]').open) { $('[data-panel]').close(); state.panelPushed = false; }
  history.pushState({}, '', url);
  route();
  scrollTo(0, 0);
}

addEventListener('popstate', () => route());

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});

// ---------------------------------------------------------------- orders list

function saveFilters() {
  try { sessionStorage.setItem(FILTER_KEY, JSON.stringify(state.f)); } catch {}
}
const range = () => dateRange(state.f.date, new Date(), { from: state.f.from, to: state.f.to });
const pill = (s) => `<span class="pill" data-tone="${TONE[s] || 'off'}"><i aria-hidden="true"></i>${esc(s)}</span>`;
const find = (id) => state.orders?.find((o) => o.id === id);

function badges(o) {
  const out = [];
  if (o.test) out.push('<span class="badge badge--test">Test</span>');
  else {
    if (o.flags?.some((f) => f.type === 'duplicate')) out.push('<span class="badge">Possible duplicate</span>');
    if (o.flags?.some((f) => f.type === 'test-like')) out.push('<span class="badge">Looks like a test</span>');
  }
  return out.join('');
}

const STATUS_OPTIONS = () => [
  ['all', 'All statuses'], ['toconfirm', 'To confirm (New + No answer)'],
  ...state.statuses.map((s) => [s, s]), ['flagged', 'Flagged'], ['test', 'Marked as test'],
];

function renderList() {
  const f = state.f;
  const base = { city: f.city, range: range(), q: f.q, hideTests: f.hideTests };
  const scoped = filterOrders(state.orders, { ...base, status: 'all' }).concat(f.hideTests ? filterOrders(state.orders, { ...base, status: 'test' }) : []);
  const counts = countByStatus(scoped, { hideTests: f.hideTests });
  const list = filterOrders(state.orders, { ...base, status: f.status });

  renderTiles();

  // Filters
  $('[data-status]').innerHTML = STATUS_OPTIONS().map(([v, l]) => `<option value="${esc(v)}"${v === f.status ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const cities = [...new Set(state.orders.map((o) => o.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  if (f.city && !cities.includes(f.city)) cities.unshift(f.city);
  $('[data-city]').innerHTML = `<option value="">All cities</option>` + cities.map((c) => `<option${c === f.city ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('[data-date]').value = f.date;
  $('[data-range]').hidden = f.date !== 'custom';
  $('[data-from]').value = f.from;
  $('[data-to]').value = f.to;
  $('[data-hide-tests]').checked = f.hideTests;
  if ($('[data-q]').value !== f.q) $('[data-q]').value = f.q;

  // Status pills with counts (they wrap; nothing is cut off)
  const p = (value, label, n, tone) =>
    `<button type="button" class="spill" data-pill="${esc(value)}" aria-pressed="${f.status === value}"${tone ? ` data-tone="${tone}"` : ''}>` +
    `${tone ? '<i aria-hidden="true"></i>' : ''}${esc(label)} <span class="num">${n}</span></button>`;
  $('[data-pills]').innerHTML =
    p('all', 'All', counts.all) +
    state.statuses.map((s) => p(s, s, counts[s] ?? 0, TONE[s] || 'off')).join('') +
    (counts.flagged ? p('flagged', 'Flagged', counts.flagged) : '') +
    (counts.test && (!f.hideTests || f.status === 'test') ? p('test', 'Test', counts.test) : '');

  const shown = list.slice(0, state.shown);
  $('[data-count]').textContent = `${list.length} ${list.length === 1 ? 'order' : 'orders'}${list.length > shown.length ? `, showing ${shown.length}` : ''}`;
  $('[data-rows]').innerHTML = shown.map(rowHtml).join('');
  $('[data-cards]').innerHTML = shown.map(cardHtml).join('');
  $('[data-table]').hidden = !list.length;
  $('[data-cards]').hidden = !list.length;
  $('[data-more]').hidden = list.length <= state.shown;
  $('[data-empty]').hidden = list.length > 0;
  const none = state.orders.length === 0;
  $('[data-empty] .state__title').textContent = none ? 'No orders yet' : 'No orders match these filters';
  $('[data-clear]').hidden = none;
  $('[data-problem]').hidden = true;

  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  $('[data-updated]').textContent = `${today} · updated ${new Date(state.loadedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

  // Roving focus: one row of the table, and one card, in the Tab order.
  ['[data-rows]', '[data-cards]'].forEach((sel) => {
    const rows = $$(`${sel} .row`);
    const keep = rows.find((r) => r.dataset.id === state.lastRowId) || rows[0];
    if (keep) keep.tabIndex = 0;
  });
}

function rowHtml(o) {
  const tone = TONE[o.status] || 'off';
  return `<tr class="row${needsAction(o) ? ' row--act' : ''}${o.test ? ' row--test' : ''}" data-id="${esc(o.id)}" tabindex="-1" data-tone="${tone}">
    <td><span class="oid num">${esc(o.id)}</span><span class="sub">${esc(when(o.date))}</span></td>
    <td class="c-cust"><span class="name" dir="auto">${esc(o.name)}</span>${badges(o) ? `<span class="badges">${badges(o)}</span>` : ''}<span class="sub num">${esc(o.phone)}</span></td>
    <td dir="auto">${esc(o.city)}</td>
    <td class="c-items">${esc(itemsShort(o.items) || `${o.qty} items`)}</td>
    <td class="r num strong">${mad(o.total)}</td>
    <td>${statusButton(o)}</td>
    <td class="r"><span class="acts">
      <a class="act act--wa" href="${esc(waLink(o.phone, message(suggestedMessage(o.status), o)))}" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp ${esc(o.name)}" title="WhatsApp">${svg('wa', 17)}</a>
      <a class="act" href="${esc(telLink(o.phone))}" aria-label="Call ${esc(o.name)}" title="Call">${svg('call', 17)}</a>
      <button class="act" type="button" data-open aria-label="Open order ${esc(o.id)}" title="Open">${svg('open', 17)}</button>
    </span></td>
  </tr>`;
}

function cardHtml(o) {
  const tone = TONE[o.status] || 'off';
  return `<li class="row card${needsAction(o) ? ' row--act' : ''}${o.test ? ' row--test' : ''}" data-id="${esc(o.id)}" tabindex="-1" data-tone="${tone}">
    <div class="card__top"><span class="sub num">${esc(o.id)} · ${esc(when(o.date))}</span>${pill(o.status)}</div>
    <div class="card__mid"><span class="name" dir="auto">${esc(o.name)}</span><span class="num strong">${mad(o.total)}</span></div>
    <div class="card__meta"><span dir="auto">${esc(o.city)}</span> · ${esc(itemsShort(o.items) || `${o.qty} items`)} · <span class="num">${esc(o.phone)}</span></div>
    ${badges(o) ? `<div class="badges">${badges(o)}</div>` : ''}
    <div class="card__acts">
      <a class="btn btn--wa" href="${esc(waLink(o.phone, message(suggestedMessage(o.status), o)))}" target="_blank" rel="noopener noreferrer">${svg('wa', 16)}WhatsApp</a>
      <a class="btn btn--ghost" href="${esc(telLink(o.phone))}">${svg('call', 16)}Call</a>
      ${statusButton(o, true)}
    </div>
  </li>`;
}

const statusButton = (o, wide = false) =>
  `<button type="button" class="stbtn${wide ? ' stbtn--wide' : ''}" data-tone="${TONE[o.status] || 'off'}" data-status-btn aria-haspopup="listbox" aria-expanded="false" aria-label="Status ${esc(o.status)}. Change">` +
  `<i aria-hidden="true"></i><span>${esc(o.status)}</span>${svg('chevron', 14)}</button>`;

/** Owner: money and estimated profit. Staff: counts only (the server sends them no costs). */
function renderTiles() {
  const owner = state.user?.role === 'owner';
  const s = headStats(state.orders, new Date(), { money: owner });
  const tile = (key, label, value, sub, gold = false) =>
    `<button type="button" class="tile${gold ? ' tile--gold' : ''}" data-tile="${key}">` +
    `<span class="tile__label">${label}</span><span class="tile__value num">${value}</span><span class="tile__sub">${sub}</span></button>`;
  const profit = owner
    ? (state.costsSet ? `${s.deliveredWeek} ${s.deliveredWeek === 1 ? 'order' : 'orders'} · est. profit ${mad(s.deliveredWeekProfit)}` : `${s.deliveredWeek} orders · add costs in Settings for profit`)
    : 'orders since Monday';
  $('[data-tiles]').innerHTML =
    tile('toconfirm', 'To confirm', s.toConfirm, 'New + No answer', s.toConfirm > 0) +
    tile('today', 'Orders today', s.today, owner ? `${mad(s.todayValue)} ordered` : 'since midnight') +
    tile('shipped', 'In delivery', s.inDelivery, owner ? `${mad(s.inDeliveryValue)} to collect` : 'shipped, on the road') +
    tile('delivered', 'Delivered this week', owner ? mad(s.deliveredWeekValue) : s.deliveredWeek, profit);
  const n = $('[data-nav-count]');
  n.textContent = s.toConfirm;
  n.hidden = !s.toConfirm;
}

$('[data-tiles]').addEventListener('click', (e) => {
  const t = e.target.closest('[data-tile]');
  if (!t) return;
  const k = t.dataset.tile;
  Object.assign(state.f, k === 'today' ? { status: 'all', date: 'today' } : { status: { toconfirm: 'toconfirm', shipped: 'Shipped', delivered: 'Delivered' }[k], date: '' });
  state.shown = PAGE;
  saveFilters();
  renderList();
});
$('[data-pills]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pill]');
  if (!b) return;
  state.f.status = b.dataset.pill;
  state.shown = PAGE;
  saveFilters();
  renderList();
});
const onFilter = (key, read) => (e) => { state.f[key] = read(e.target); state.shown = PAGE; saveFilters(); renderList(); };
$('[data-status]').addEventListener('change', onFilter('status', (t) => t.value));
$('[data-city]').addEventListener('change', onFilter('city', (t) => t.value));
$('[data-date]').addEventListener('change', onFilter('date', (t) => t.value));
$('[data-from]').addEventListener('change', onFilter('from', (t) => t.value));
$('[data-to]').addEventListener('change', onFilter('to', (t) => t.value));
$('[data-hide-tests]').addEventListener('change', onFilter('hideTests', (t) => t.checked));
let qTimer;
$('[data-q]').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { state.f.q = e.target.value; state.shown = PAGE; saveFilters(); renderList(); }, 150);
});
$('[data-clear]').addEventListener('click', () => {
  Object.assign(state.f, { status: 'all', city: '', date: '', from: '', to: '', q: '', hideTests: true });
  saveFilters();
  renderList();
});
$('[data-more]').addEventListener('click', () => { state.shown += PAGE; renderList(); });
$('[data-refresh]').addEventListener('click', () => load({ quiet: true }));
$('[data-retry]').addEventListener('click', () => load());
$$('[data-signout]').forEach((b) => b.addEventListener('click', () => {
  if (dirty() ? confirm('Sign out without saving your changes?') : confirm(`Sign out ${state.user?.email || ''}?`)) signOut();
}));
$('[data-switch]').addEventListener('click', () => { forget(); gate(); try { google.accounts.id.prompt(); } catch {} });

// Rows and cards: click opens; arrow keys move; Enter opens.
const visibleRows = () => $$('[data-rows] .row, [data-cards] .row').filter((r) => r.offsetParent !== null);

function onListClick(e) {
  const btn = e.target.closest('[data-status-btn]');
  const row = e.target.closest('.row');
  if (!row) return;
  if (btn) return openMenu(btn, find(row.dataset.id));
  if (e.target.closest('a, button:not([data-open])')) return;
  openPanel(row.dataset.id);
}

function onListKey(e) {
  const row = e.target.closest('.row');
  if (!row || e.target !== row) return;
  const rows = visibleRows();
  const i = rows.indexOf(row);
  const to = (j) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, j))];
    if (!r) return;
    rows.forEach((x) => (x.tabIndex = -1));
    r.tabIndex = 0;
    r.focus();
    state.lastRowId = r.dataset.id;
  };
  if (e.key === 'ArrowDown') { e.preventDefault(); to(i + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); to(i - 1); }
  else if (e.key === 'Home') { e.preventDefault(); to(0); }
  else if (e.key === 'End') { e.preventDefault(); to(rows.length - 1); }
  else if (e.key === 'Enter') { e.preventDefault(); openPanel(row.dataset.id); }
}
[$('[data-rows]'), $('[data-cards]')].forEach((el) => {
  el.addEventListener('click', onListClick);
  el.addEventListener('keydown', onListKey);
  el.addEventListener('focusin', (e) => { const r = e.target.closest('.row'); if (r) state.lastRowId = r.dataset.id; });
});

// Coming back to the tab after a while: fetch new orders (not while an order is open).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.orders || !valid()) return;
  if (Date.now() - state.loadedAt > 120_000 && !$('[data-panel]').open) load({ quiet: true });
});

// ---------------------------------------------------------------- status menu (table and cards)

const menu = $('[data-menu]');
let menuFor = null; // { order, button }

function openMenu(button, o) {
  if (!o || state.busy) return;
  closeMenu();
  menuFor = { order: o, button };
  menu.innerHTML = state.statuses.map((s) =>
    `<button type="button" role="option" class="menu__opt" data-tone="${TONE[s] || 'off'}" data-value="${esc(s)}" aria-selected="${s === o.status}" tabindex="-1"><i aria-hidden="true"></i>${esc(s)}</button>`).join('');
  menu.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  const phone = matchMedia('(max-width: 47.99rem)').matches;
  if (phone) {
    menu.removeAttribute('style');
    menu.classList.add('menu--sheet');
  } else {
    menu.classList.remove('menu--sheet');
    const r = button.getBoundingClientRect();
    const h = menu.offsetHeight;
    const below = r.bottom + 6 + h < innerHeight;
    menu.style.left = `${Math.min(r.left, innerWidth - menu.offsetWidth - 12)}px`;
    menu.style.top = `${below ? r.bottom + 6 : Math.max(12, r.top - 6 - h)}px`;
  }
  ($('[aria-selected="true"]', menu) || menu.firstElementChild).focus();
}

function closeMenu({ refocus = false } = {}) {
  if (!menuFor) return;
  menu.hidden = true;
  menuFor.button.setAttribute('aria-expanded', 'false');
  if (refocus && menuFor.button.isConnected) menuFor.button.focus();
  menuFor = null;
}

menu.addEventListener('click', (e) => {
  const opt = e.target.closest('[data-value]');
  if (!opt || !menuFor) return;
  const { order } = menuFor;
  closeMenu({ refocus: true });
  setStatus(order, opt.dataset.value);
});
menu.addEventListener('keydown', (e) => {
  const opts = $$('[data-value]', menu);
  const i = opts.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); opts[(i + 1) % opts.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length].focus(); }
  else if (e.key === 'Home') { e.preventDefault(); opts[0].focus(); }
  else if (e.key === 'End') { e.preventDefault(); opts[opts.length - 1].focus(); }
  else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu({ refocus: true }); }
});
document.addEventListener('pointerdown', (e) => {
  if (menuFor && !menu.contains(e.target) && !menuFor.button.contains(e.target)) closeMenu();
});
addEventListener('resize', () => closeMenu());
addEventListener('scroll', () => { if (menuFor && !menu.classList.contains('menu--sheet')) closeMenu(); }, { passive: true });

// ---------------------------------------------------------------- one order: side panel

const panel = $('[data-panel]');
let panelFor = '';

function openPanel(id, { push = true } = {}) {
  const o = find(id);
  if (!o) {
    toast(`Order ${id} is not in the list. It may be newer: refresh.`);
    if (!push) history.replaceState({}, '', '/admin/orders/');
    return;
  }
  closeMenu();
  if (push && currentId() !== id) {
    // From the list: a new history entry (Back closes the panel). From a link inside the panel: replace it.
    if (panel.open) history.replaceState({ panel: true }, '', `?id=${encodeURIComponent(id)}`);
    else { history.pushState({ panel: true }, '', `?id=${encodeURIComponent(id)}`); state.panelPushed = true; }
  }
  document.title = `${id} · Postry admin`;
  state.lastRowId = id;
  renderPanel(o);
  if (!panel.open) panel.showModal();
  $('[data-close]', panel).focus();
}

/** Closes the panel, after asking if there are unsaved edits. */
function closePanel({ fromHistory = false } = {}) {
  if (!fromHistory && dirty() && !confirm('Close without saving your changes to this order?')) return;
  panelFor = '';
  parkToast();
  if (panel.open) panel.close();
  document.title = 'Orders · Postry admin';
  if (!fromHistory) {
    if (state.panelPushed) { state.panelPushed = false; history.back(); }
    else history.replaceState({}, '', '/admin/orders/');
  }
  renderList();
  const row = visibleRows().find((r) => r.dataset.id === state.lastRowId);
  if (row) { visibleRows().forEach((x) => (x.tabIndex = -1)); row.tabIndex = 0; row.focus({ preventScroll: true }); }
}

panel.addEventListener('cancel', (e) => { e.preventDefault(); closePanel(); }); // Esc
panel.addEventListener('click', (e) => {
  if (e.target === panel) return closePanel(); // the dimmed backdrop
  if (e.target.closest('[data-close]')) return closePanel();
  const ref = e.target.closest('[data-ref]');
  if (ref) { e.preventDefault(); return openPanel(ref.dataset.ref); }
  const s = e.target.closest('[data-set]');
  if (s) return setStatus(find(panelFor), s.dataset.set);
  if (e.target.closest('[data-test]')) {
    const o = find(panelFor);
    return saveFields(o, { test: !o.test }, o.test ? 'No longer a test order' : 'Marked as test');
  }
});

function thumb(line) {
  if (line.kind === 'iris') return `<span class="thumb thumb--iris">${svg('eye', 20)}</span>`;
  if (line.kind === 'design') return `<span class="thumb thumb--design">${svg('image', 20)}</span>`;
  const src = pictures.get(line.name.trim().toLowerCase());
  return src ? `<img class="thumb" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="thumb thumb--design">${svg('image', 20)}</span>`;
}

function renderPanel(o) {
  parkToast();
  panelFor = o.id;
  const owner = state.user?.role === 'owner';
  const dup = o.flags?.find((f) => f.type === 'duplicate');
  const testLike = o.flags?.some((f) => f.type === 'test-like');
  const suggested = suggestedMessage(o.status);
  const lang = LANG_NAME[o.lang] || 'French';
  const log = o.log ? o.log.split('\n').reverse() : [];
  const items = parseItems(o.items);

  panel.innerHTML = `
  <header class="p-head">
    <div class="p-head__main">
      <p class="sub num">${esc(o.id)} · placed ${esc(when(o.date))}</p>
      <h2 class="p-title" id="panel-title" dir="auto">${esc(o.name)}</h2>
      <div class="p-pills">${pill(o.status)}${o.test ? '<span class="badge badge--test">Test</span>' : ''}<span class="p-total num">${mad(o.total)}</span></div>
    </div>
    <button class="iconbtn" type="button" data-close aria-label="Close">${svg('close')}</button>
  </header>

  <div class="p-body">
    ${(dup || testLike || o.test) ? `<div class="notice">
      ${o.test ? '<p><b>Marked as test.</b> Left out of the counts and totals.</p>' : ''}
      ${dup ? `<p><b>Possible duplicate:</b> same phone as ${dup.refs.map((r) => `<a href="?id=${encodeURIComponent(r)}" data-ref="${esc(r)}" class="num">${esc(r)}</a>`).join(', ')} within 24 h.</p>` : ''}
      ${testLike ? '<p><b>Looks like a test:</b> the name or address contains “test”.</p>' : ''}
      ${owner ? `<button class="btn btn--ghost btn--sm" type="button" data-test>${o.test ? 'Not a test' : 'Mark as test'}</button>` : ''}
    </div>` : ''}

    <section class="sec">
      <h3 class="sec__t">Status</h3>
      <div class="sgrid">
        ${state.statuses.map((s) => `<button type="button" class="sbtn" data-set="${esc(s)}" data-tone="${TONE[s] || 'off'}" aria-pressed="${s === o.status}"><i aria-hidden="true"></i>${esc(s)}</button>`).join('')}
      </div>
      ${o.statusBy ? `<p class="sub">Set by ${esc(o.statusBy)} · ${esc(when(o.statusAt))}</p>` : ''}
    </section>

    <section class="sec">
      <h3 class="sec__t">Customer</h3>
      <dl class="kv">
        <div><dt>Phone</dt><dd><a class="num" href="${esc(telLink(o.phone))}">${esc(o.phone)}</a></dd></div>
        <div><dt>Address</dt><dd dir="auto">${esc(o.address)}</dd></div>
        <div><dt>City</dt><dd dir="auto">${esc(o.city)}</dd></div>
        <div><dt>Language</dt><dd>${lang}</dd></div>
      </dl>
      <div class="duo">
        <a class="btn btn--gold" href="${esc(telLink(o.phone))}">${svg('call', 16)}Call</a>
        <a class="btn btn--wa" href="${esc(waLink(o.phone, message(suggested, o)))}" target="_blank" rel="noopener noreferrer">${svg('wa', 16)}WhatsApp</a>
      </div>
    </section>

    <section class="sec">
      <h3 class="sec__t">Items</h3>
      <ul class="items" role="list">
        ${items.lines.map((l) => `<li class="item">${thumb(l)}<span class="item__main"><span class="item__name" dir="auto">${esc(l.name)}</span><span class="sub">${esc([`× ${l.qty}`, l.detail].filter(Boolean).join(' · '))}</span></span><span class="num strong">${mad(l.total)}</span></li>`).join('')}
        ${!items.lines.length && o.items ? `<li class="pre">${esc(o.items)}</li>` : ''}
      </ul>
      <dl class="sums">
        ${items.extras.map((x) => { const [k, ...v] = x.split(':'); return `<div><dt>${esc(k)}</dt><dd class="num">${esc(v.join(':').trim())}</dd></div>`; }).join('')}
        <div class="sums__total"><dt>Total, cash on delivery</dt><dd class="num">${mad(o.total)}</dd></div>
        ${typeof o.cost === 'number' ? `<div class="sums__owner"><dt>Est. cost <span class="owner-tag">owner</span></dt><dd class="num">${mad(o.cost)}</dd></div><div class="sums__owner"><dt>Est. profit <span class="owner-tag">owner</span></dt><dd class="num">${mad(o.profit)}</dd></div>` : ''}
      </dl>
      ${o.files ? `<a class="btn btn--ghost btn--block" href="${esc(o.files)}" target="_blank" rel="noopener noreferrer">${svg('drive', 16)}Design files (Drive)</a>` : ''}
    </section>

    <section class="sec">
      <h3 class="sec__t">Shipping and notes</h3>
      <form class="form" data-save novalidate>
        <div class="duo">
          <label class="lbl"><span>Courier</span><input class="input" name="courier" value="${esc(o.courier)}" autocomplete="off" /></label>
          <label class="lbl"><span>Tracking number</span><input class="input" name="tracking" value="${esc(o.tracking)}" autocomplete="off" autocapitalize="characters" spellcheck="false" data-tracking /></label>
        </div>
        <label class="lbl"><span>Admin notes <small>team only</small></span><textarea class="input" name="adminNotes" rows="3" dir="auto">${esc(o.adminNotes)}</textarea></label>
        <button class="btn btn--gold btn--block" type="submit" data-save-btn disabled>Save</button>
      </form>
    </section>

    <section class="sec">
      <h3 class="sec__t">WhatsApp messages <span class="sec__hint">in ${lang}</span></h3>
      <div class="wa-list">
        ${MESSAGE_KINDS.map((k) => `<a class="wa${k === suggested ? ' wa--now' : ''}" href="${esc(waLink(o.phone, message(k, o)))}" target="_blank" rel="noopener noreferrer">
          <span class="wa__label">${MESSAGE_LABEL[k]}${k === suggested ? ' <span class="wa__now">for this status</span>' : ''}</span>
          <span class="wa__text" dir="auto">${esc(message(k, o))}</span></a>`).join('')}
      </div>
    </section>

    ${o.notes || o.source ? `<section class="sec">
      ${o.notes ? `<h3 class="sec__t">Customer notes</h3><p class="pre" dir="auto">${esc(o.notes)}</p>` : ''}
      ${o.source ? `<h3 class="sec__t">Source</h3><p class="sub">${esc(o.source)}</p>` : ''}
    </section>` : ''}

    <section class="sec">
      <h3 class="sec__t">Status history</h3>
      ${log.length ? `<ol class="log" role="list">${log.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>` : '<p class="sub">No status changes yet.</p>'}
    </section>
  </div>`;

  if (!$('[data-toast]').hidden) panel.appendChild($('[data-toast]'));
  const form = $('[data-save]', panel);
  const saveBtn = $('[data-save-btn]', form);
  form.addEventListener('input', () => (saveBtn.disabled = !dirty()));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (dirty()) saveFields(o, formValues(form), 'Saved');
  });
}

function formValues(form) {
  return { courier: form.courier.value.trim(), tracking: form.tracking.value.trim(), adminNotes: form.adminNotes.value.trim() };
}

/** Unsaved shipping/notes edits in the open panel. */
function dirty() {
  const form = panel.open && $('[data-save]', panel);
  const o = form && find(panelFor);
  if (!o) return false;
  const v = formValues(form);
  return v.courier !== (o.courier || '') || v.tracking !== (o.tracking || '') || v.adminNotes !== (o.adminNotes || '');
}

/** Re-render the open panel for this order, keeping what is being typed and the scroll. */
function refreshPanel(o) {
  if (!o || !panel.open || panelFor !== o.id) return;
  const form = $('[data-save]', panel);
  const typed = form && dirty() ? formValues(form) : null;
  const body = $('.p-body', panel);
  const top = body ? body.scrollTop : 0;
  const focusSet = document.activeElement?.dataset?.set;
  renderPanel(o);
  $('.p-body', panel).scrollTop = top;
  if (typed) {
    const f = $('[data-save]', panel);
    Object.entries(typed).forEach(([k, v]) => (f[k].value = v));
    $('[data-save-btn]', f).disabled = false;
  }
  if (focusSet) $(`[data-set="${CSS.escape(focusSet)}"]`, panel)?.focus();
}

/** Re-render the list behind (rows, counts, tiles) and keep focus on the same control. */
function refreshList(o) {
  if ($('[data-view="list"]').hidden) return;
  const hadFocus = o && document.activeElement?.closest?.('.row')?.dataset.id === o.id;
  const onStatus = hadFocus && document.activeElement.matches('[data-status-btn]');
  renderList();
  if (hadFocus) {
    const row = visibleRows().find((r) => r.dataset.id === o.id);
    (onStatus ? $('[data-status-btn]', row || document.body) : row)?.focus({ preventScroll: true });
  }
}

async function setStatus(o, status, { undo = false } = {}) {
  if (!o || status === o.status || state.busy) return;
  const prev = { status: o.status, statusAt: o.statusAt, statusBy: o.statusBy };
  state.busy = true;
  Object.assign(o, { status, statusBy: state.user.email, statusAt: new Date().toISOString() }); // shown at once
  refreshPanel(o);
  refreshList(o);
  $$('[data-set], [data-status-btn]').forEach((b) => (b.disabled = true));
  try {
    const r = await call('update', { id: o.id, status }, { write: true });
    Object.assign(o, r.order);
    state.busy = false;
    refreshPanel(o);
    refreshList(o);
    const needsTracking = status === 'Shipped' && !o.tracking;
    toast(needsTracking ? `${o.id}: Shipped. Add the tracking number.` : `${o.id}: ${status}`, undo ? null : () => setStatus(o, prev.status, { undo: true }));
    if (needsTracking && panel.open && panelFor === o.id) $('[data-tracking]', panel)?.focus();
  } catch (err) {
    Object.assign(o, prev);
    state.busy = false;
    refreshPanel(o);
    refreshList(o);
    if (err.code !== 'forbidden') toast(`Not changed. ${problem(err)}`);
  }
}

async function saveFields(o, fields, done) {
  if (!o || state.busy) return;
  state.busy = true;
  const btns = $$('button', panel);
  btns.forEach((b) => (b.disabled = true));
  try {
    const r = await call('update', { id: o.id, ...fields }, { write: true });
    Object.assign(o, r.order);
    state.busy = false;
    if (panel.open && panelFor === o.id) renderPanel(o);
    refreshList(o);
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
    box.innerHTML = '<div class="head"><h1 class="head__title">Team</h1></div><div class="tiles"><div class="tile tile--skel"><span class="skel skel--sm"></span><span class="skel skel--lg"></span></div></div>';
    try {
      const r = await call('team');
      state.team = r.team;
      state.sheetUrl = r.sheetUrl || state.sheetUrl;
    } catch (err) {
      box.innerHTML = `<div class="head"><h1 class="head__title">Team</h1></div><div class="state state--error"><p class="state__title">Couldn't load the team</p><p class="state__text">${esc(problem(err))}</p></div>`;
      return;
    }
  }
  box.innerHTML = `
    <div class="head"><div><h1 class="head__title">Team</h1><p class="head__sub">${state.team.filter((m) => m.active).length} with access</p></div></div>
    <div class="tablewrap">
      <table class="tbl tbl--team">
        <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Access</th></tr></thead>
        <tbody>${state.team.map((m) => `<tr class="${m.active ? '' : 'row--off'}"><td class="strong">${esc(m.name || '—')}</td><td>${esc(m.email)}</td><td>${esc(m.role)}</td><td>${m.active ? '<span class="pill" data-tone="done"><i aria-hidden="true"></i>Active</span>' : '<span class="pill" data-tone="off"><i aria-hidden="true"></i>Inactive</span>'}</td></tr>`).join('')}</tbody>
      </table>
    </div>
    <div class="sec sec--card">
      <h2 class="sec__t">Add or remove someone</h2>
      <p>In the sheet's <b>Team</b> tab, add a row: their Google email, name, role (<b>staff</b> or <b>owner</b>) and tick <b>Active</b>. To remove access, untick Active. It works at once, no code change.</p>
      <p class="sub">Staff see orders, change status, add tracking and notes, and call or WhatsApp customers. They never see costs, profit, totals or this page.</p>
      ${state.sheetUrl ? `<a class="btn btn--ghost" href="${esc(state.sheetUrl)}" target="_blank" rel="noopener noreferrer">Open the sheet</a>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- toast

let toastTimer;
/** The toast lives in the body, or inside the open panel (a modal dialog covers everything else). */
function parkToast() {
  const t = $('[data-toast]');
  if (t.parentNode !== document.body) document.body.appendChild(t);
}
function toast(text, undo) {
  const t = $('[data-toast]');
  $('[data-toast-text]').textContent = text;
  const u = $('[data-toast-undo]');
  u.hidden = !undo;
  u.onclick = undo ? () => { t.hidden = true; undo(); } : null;
  // Above the open panel (a modal dialog is in the top layer).
  (panel.open ? panel : document.body).appendChild(t);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), undo ? 6000 : 3500);
}

// ---------------------------------------------------------------- start

if (valid()) { closeGate(); load(); }
else gate();
whenGoogleReady(initGoogle);
