// /admin: Google sign-in, orders (table or pipeline), one order in a side
// panel, the print queue, the team. The page holds no data of its own. Each
// request carries the Google ID token; Apps Script verifies it, checks the
// Team tab, and decides what this person may see (staff never receive costs,
// profit, sums or the Team tab; the page never adds up money for them).
//
// Status changes show at once and are saved in the background: they wait in
// a queue and go to Apps Script in batches (op "updateStatuses"). A change
// that fails goes back to what the sheet holds and is marked "Not saved".
import { CONFIG } from '../config.js';
import { post, apiUrl } from '../lib/api.js';
import { DEFAULT_PRODUCTS } from '../data/defaults.js';
import {
  STATUSES, KEY_STATUSES, PIPELINE, COLLAPSED, TONE, telLink, waLink, renderTemplate, templateFor, advanceOf, remainingOf,
  dateRange, filterOrders, countByStatus, headStats, itemsShort, needsAction, when, rangeIds, printQueue, mergeOrders, courierCsv,
  lineFiles, orderFiles, isUploadLine, driveOpenUrl, driveDownloadUrl,
  codFor, codMismatch, checkCod, canSendToAmeex, hasAmeexParcel, paidByAmeex, safeColor,
  autoSendIds, needsSendButton, isStale, timeAgo, customerHistory, historyOf, historyText, historyBad, callBackState,
  columnOrders, columnStats,
} from '../lib/admin.js';
import { createAutoSend } from '../lib/autosend.js';
import { initLive, liveLoaded, stopLive, liveConnected, liveSocketId, liveTyping } from './admin-live.js';
import { renderDashboard, bindDashboard, renderCustomers, bindCustomers } from './admin-views.js';
import { renderArchive, bindArchive, forgetArchive } from './admin-archive.js';
import { renderProducts, bindProducts, forgetProducts } from './admin-products.js';
import { renderTemplates, bindTemplates, forgetTemplates } from './admin-templates.js';
import { initGifts, forgetGifts, isGift, loadGifts, giftHtml, giftQueueHtml, onGiftClick, printGift } from './admin-gifts.js';
import { renderSettings, bindSettings, forgetSettings, settingsDirty } from './admin-settings.js';
import { renderProfit, bindProfit, forgetProfit, refreshProfit } from './admin-profit.js';
import { renderAnalytics, bindAnalytics, forgetAnalytics, refreshAnalytics } from './admin-analytics.js';
import { renderExpenses, bindExpenses, forgetExpenses } from './admin-expenses.js';
import { viewFor, money as money2, signedMoney } from '../lib/owner.js';
import { initAmeex, renderAmeexView, openBulkSend, attentionCount } from './admin-ameex.js';
import { initNewOrder, openNewOrder } from './admin-new-order.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = new Intl.NumberFormat('en-GB');
const mad = (n) => `${fmt.format(Math.round(Number(n) || 0))} MAD`;
const PAGE = 50;
const COLUMN_PAGE = 30; // cards per board column, then "Load more"
const TOKEN_KEY = 'postry-admin-idt';
const FILTER_KEY = 'postry-admin-filters';
const THEME_KEY = 'postry-admin-theme-v2'; // v2: light (Shopify style) by default
const LAYOUT_KEY = 'postry-admin-layout';
const COLLAPSE_KEY = 'postry-admin-collapsed';
const STAGE_KEY = 'postry-admin-stage'; // the column shown on a phone
const LANG_NAME = { fr: 'French', en: 'English', ar: 'Arabic' };
const WA_LABEL = { New: 'Confirm on WhatsApp', Shipped: 'Shipped message', Delivered: 'Thank-you message' };
const finePointer = () => matchMedia('(pointer: fine)').matches;
const phone = () => matchMedia('(max-width: 47.99rem)').matches;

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
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  restore: '<path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.6"/><path d="M4 4v4.6h4.6"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  alert: '<path d="M12 4 2.5 20h19zM12 10v4M12 17h.01"/>',
  print: '<path d="M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const svg = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

const store = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const state = {
  user: null, orders: null, statuses: STATUSES, costsSet: false, sheetUrl: '', loadedAt: 0, team: null,
  messages: {}, advance: { amount: 80, info: '' },
  shown: PAGE, loading: false, panelPushed: false, lastRowId: '', confirmMerge: null, downloading: false, popupsBlocked: '',
  amx: null, // the Ameex summary being checked in the panel
  fix: null, // Courier failed: the Ameex cities for the fix form in the panel
  auto: { on: false, stage: 'Confirmed' }, // auto-send to Ameex (Settings tab)
  layout: store(LAYOUT_KEY, 'table') === 'pipeline' ? 'pipeline' : 'table', // List or Board, remembered
  collapsed: new Set(Array.isArray(store(COLLAPSE_KEY, null)) ? store(COLLAPSE_KEY, null) : COLLAPSED),
  colShown: {}, // status -> cards shown in its column (COLUMN_PAGE more each "Load more")
  stage: STATUSES.includes(store(STAGE_KEY, 'New')) ? store(STAGE_KEY, 'New') : 'New',
  f: { status: 'all', city: '', date: '', from: '', to: '', q: '', hideTests: true },
};
try { Object.assign(state.f, JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}')); } catch {}

// Selection, and the status save queue.
const sel = new Set();
let custHistory = new Map(); // customer key -> { orders, returned, refused, ... }
let anchor = '';
const queue = new Map(); // id -> status, waiting to be sent
const inflight = new Map(); // id -> status, being saved
const failed = new Map(); // id -> status that could not be saved
const quietIds = new Set(); // queued changes that must not start auto-send (an Undo)
const advSaving = new Set(); // "Advance received" on its way (it moves the order to Confirmed)
let flushTimer = 0;
let everSaved = false;
let dragIds = null;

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
      ? { title: 'Session ended', text: 'For safety, Google sign-ins last an hour. Sign in again to carry on: nothing you typed or changed is lost.' }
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
const gateOpen = () => !$('[data-gate]').hidden;

function signOut() {
  forget();
  // Customer data leaves the screen and memory.
  Object.assign(state, { user: null, orders: null, team: null, costsSet: false, sheetUrl: '', messages: {} });
  sel.clear(); queue.clear(); failed.clear();
  stopLive();
  parkToast();
  if (panel.open) panel.close();
  panel.innerHTML = '';
  $('[data-app]').hidden = true;
  ['[data-rows]', '[data-cards]', '[data-board]', '[data-view="team"]', '[data-view="print"]', '[data-view="dashboard"]', '[data-view="customers"]', '[data-view="archive"]',
    '[data-view="products"]', '[data-view="templates"]', '[data-view="settings"]', '[data-view="profit"]', '[data-view="analytics"]', '[data-view="expenses"]'].forEach((s) => { $(s).innerHTML = ''; $(s)._html = ''; });
  forgetArchive(); forgetProducts(); forgetTemplates(); forgetGifts(); forgetSettings(); forgetProfit(); forgetAnalytics(); forgetExpenses();
  $$('dialog.pdlg, dialog.xdlg').forEach((d) => { if (d.open) d.close(); d.innerHTML = ''; d._html = ''; });
  renderBulk();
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
  'not-set-up': 'Columns are missing in the sheet: run setupAdmin in Apps Script.',
  'owner-only': 'Only the owner can do that.',
  'not-found': 'Not found in the sheet.',
  invalid: 'That value is not allowed.',
  'publish-not-set': 'The GitHub token is not set up yet. See apps-script/DEPLOY.md, section 13.',
  'publish-token': 'GitHub refused the token: it has expired or lacks access. Make a new one (apps-script/DEPLOY.md, section 13).',
  'publish-recent': 'Already requested less than a minute ago. It is on its way.',
  'publish-failed': 'GitHub did not answer. Try again in a minute; the shop also updates by itself every 30 minutes.',
  'unknown-action': 'Apps Script still runs the old code: publish a new version (Deploy ▸ Manage deployments).',
  'unknown-op': 'Apps Script still runs the old code: publish a new version (Deploy ▸ Manage deployments).',
  'no-endpoint': 'The site has no Apps Script address (src/config.js).',
  'ameex-not-set': 'Ameex is not connected yet: its keys are missing in Apps Script (Script Properties).',
  'ameex-not-set-up': 'Run setupAmeex once in Apps Script: it makes the Ameex cities tab.',
  'ameex-key-mode': 'The Ameex keys do not match AMEEX_MODE (a test_ key is for the sandbox, the other one for live).',
  'ameex-auth': 'Ameex refused the keys. Check AMEEX_API_ID and AMEEX_API_KEY in Apps Script.',
  'ameex-busy': 'Ameex is busy (too many requests). Try again in a minute.',
  'ameex-down': 'Ameex did not answer. Try again in a moment.',
  'ameex-already': 'This order already has a parcel (Tracking is filled in). Nothing was sent.',
  'ameex-not-confirmed': 'Only Confirmed orders go to Ameex.',
  'ameex-phone': 'The phone must be a Moroccan number: 06…, 07… or 05….',
  'ameex-city': 'Choose the Ameex city.',
  'ameex-cod': 'The COD amount must be a number.',
  'ameex-cod-negative': 'The COD amount can’t be negative.',
  'ameex-cod-zero': 'Tick the box to send with nothing to collect (0 DH).',
  'ameex-no-code': 'Ameex answered without a parcel code. Check in Ameex before sending again.',
  'ameex-no-parcel': 'This order has no Ameex parcel.',
  'ameex-no-status': 'Ameex has no status for this parcel yet.',
  'ameex-refused': 'Ameex refused the parcel.',
  'ameex-later': 'Not sent: that call ran out of time. Send it again.',
  'settings-changed': 'Someone changed these settings in the meantime. Reload, then make your change again.',
  'not-final': 'Only Delivered or Returned orders have frozen costs.',
  'not-returned': 'Only a Returned order can have its frame reused.',
  'upload-missing': 'Part of the picture did not arrive. Add it again.',
  'upload-corrupt': 'The picture arrived damaged. Add it again.',
  'product-type': 'Only JPEG, PNG, WebP or TIFF pictures.',
  'product-duplicate': 'This picture is already in Products.',
  'product-dup-id': 'Two rows of the Products tab share this ID. Fix it in the sheet first.',
  'too-large': 'The picture is over 45 MB.',
  network: 'No connection to the sheet. Check the internet and try again.',
  timeout: 'The sheet took too long to answer. Try again.',
};
const problem = (err) => (err?.code === 'ameex-refused' && err.detail ? `Ameex refused it: ${err.detail}` : null) ||
  PROBLEMS[err?.code || err?.message] || `Something went wrong (${err?.code || err?.message || 'error'}).`;

async function call(op, extra = {}, { write = false, again = false, timeout = 40000 } = {}) {
  const idToken = await token();
  try {
    // socketId: this page's live connection, left out when Apps Script tells the team about this change.
    return await post({ action: 'admin', op, idToken, socketId: liveSocketId() || undefined, ...extra }, { timeout, retries: write ? 0 : 1 });
  } catch (err) {
    if (err.code === 'auth' && !again) {
      // Expired or revoked: sign in again, then repeat the request once.
      session = null;
      sessionStorage.removeItem(TOKEN_KEY);
      return call(op, extra, { write, again: true, timeout });
    }
    if (err.code === 'auth') {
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

/** Loads the orders. Quiet: in the background (auto-refresh), keeping selection and unsaved changes. */
async function load({ quiet = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $('[data-problem]').hidden = true;
  showApp();
  if (!state.orders) skeleton();
  $('[data-refresh]').classList.add('is-spinning');
  try {
    const r = await call('orders');
    // One per id, newest first. A change still on its way wins over the sheet (_saved: what the sheet holds).
    const merged = mergeOrders(state.orders, r.orders, { pending: new Map([...inflight, ...queue]) });
    const orders = merged.orders;
    const ids = new Set(orders.map((o) => o.id));
    [...sel].forEach((id) => { if (!ids.has(id)) sel.delete(id); });
    Object.assign(state, {
      user: r.user, orders, statuses: r.statuses || STATUSES,
      costsSet: !!r.costsSet, sheetUrl: r.sheetUrl || '', loadedAt: Date.now(),
      messages: r.messages || {}, advance: r.advance || state.advance,
      auto: r.autoSend ? { on: !!r.autoSend.on, stage: r.autoSend.stage || 'Confirmed' } : { on: false, stage: 'Confirmed' },
    });
    custHistory = customerHistory(orders); // "3 orders · 1 returned" on cards and in the panel
    showApp();
    if (quiet) { renderAll(); refocusAfterRender(); }
    else route({ fromLoad: true });
    liveLoaded(merged, { quiet }); // live updates: connect once signed in, announce new orders
  } catch (err) {
    if (err.code === 'forbidden') return;
    if (!state.orders) {
      $('[data-tiles]').innerHTML = '';
      ['[data-rows]', '[data-cards]', '[data-board]'].forEach((s) => ($(s).innerHTML = ''));
      $('[data-table]').hidden = true;
      $('[data-cards]').hidden = true;
      $('[data-board]').hidden = true;
      $('[data-problem-text]').textContent = problem(err);
      $('[data-problem]').hidden = false;
    } else if (!quiet) {
      toast(`Not refreshed. ${problem(err)}`);
    }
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

/** Loading: skeleton rows, cards and tiles. */
function skeleton() {
  $('[data-view="list"]').hidden = false;
  $('[data-table]').hidden = state.layout !== 'table';
  $('[data-cards]').hidden = state.layout !== 'table';
  $('[data-board]').hidden = true;
  $('[data-tiles]').innerHTML = Array.from({ length: 4 }, () => '<div class="tile tile--skel"><span class="skel skel--sm"></span><span class="skel skel--lg"></span></div>').join('');
  $('[data-rows]').innerHTML = Array.from({ length: 6 }, () => `<tr class="row--skel">${'<td><span class="skel"></span></td>'.repeat(8)}</tr>`).join('');
  $('[data-cards]').innerHTML = Array.from({ length: 4 }, () => '<li class="card card--skel"><span class="skel skel--sm"></span><span class="skel skel--lg"></span><span class="skel"></span></li>').join('');
  $('[data-empty]').hidden = true;
  $('[data-more]').hidden = true;
}

// ---------------------------------------------------------------- product pictures (public catalog)

const pictures = new Map(); // lower-case poster name or id -> image url
function addPictures(products) {
  (products || []).forEach((p) => {
    const img = String(p.image || '').replace(/=w\d+$/, '=w400');
    if (!img) return;
    [p.id, p.name?.fr, p.name?.en, p.name?.ar].filter(Boolean).forEach((k) => pictures.set(String(k).trim().toLowerCase(), img));
  });
}
addPictures(DEFAULT_PRODUCTS);
let shopCatalog = { settings: null, products: [] }; // active posters and shop prices: the "New order" form
(async () => {
  try {
    const url = apiUrl();
    if (!url) return;
    const res = await fetch(`${url}?action=catalog`);
    const data = await res.json();
    if (data?.ok) {
      shopCatalog = { settings: data.settings || null, products: data.products || [] };
      addPictures(data.products);
      if (panel.open) refreshPanel(find(panelFor));
      if (state.orders && currentView() === 'print') renderPrint();
    }
  } catch {}
})();

/** What the WhatsApp templates need besides the order: the Settings advance and where to send it. */
const msgVars = () => ({ advance: state.advance.amount, info: state.advance.info });

const thumbOf = (l) => l.thumb || (isGift(l) && /^[a-z0-9-]+$/.test(l.id || '') ? `/gift/${l.id}/mock.webp` : '') || (l.type === 'catalog' ? pictures.get(String(l.name || '').trim().toLowerCase()) : '') || '';

// ---------------------------------------------------------------- routing

const currentId = () => new URLSearchParams(location.search).get('id');
function currentView() {
  // Staff asking for an owner page (Settings, Profit, Expenses, Team, Archive) get the orders.
  return viewFor(new URLSearchParams(location.search).get('view'), state.user?.role);
}

function route() {
  if (!state.orders) return;
  const id = currentId();
  const view = currentView();
  $$('[data-view]').forEach((v) => (v.hidden = v.dataset.view !== view));
  $$('[data-tab]').forEach((a) => (a.dataset.tab === view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  document.title = `${id || { team: 'Team', print: 'Print queue', list: 'Orders', dashboard: 'Dashboard', customers: 'Customers', archive: 'Archive', products: 'Products', templates: 'Templates', ameex: 'Ameex', settings: 'Settings', profit: 'Profit', analytics: 'Analytics', expenses: 'Expenses' }[view]} · Postry admin`;
  renderAll();
  if (id) openPanel(id, { push: false });
  else if (panel.open) closePanel({ fromHistory: true });
}

function go(url) {
  if (dirty() && !confirm('Leave without saving your changes to this order?')) return;
  if (currentView() === 'settings' && settingsDirty() && !url.includes('view=settings') && !confirm('Leave Settings without saving your changes?')) return;
  document.getElementById('more-menu')?.hidePopover?.();
  if (panel.open) { panel.close(); state.panelPushed = false; }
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

// Dashboard and Customers (src/scripts/admin-views.js): computed from the loaded orders.
const viewCtx = () => ({ state, esc, mad, svg, when });
bindDashboard($('[data-view="dashboard"]'), () => renderAll());
bindCustomers($('[data-view="customers"]'), { rerender: () => renderAll(), openOrder: (id) => openPanel(id) });
// Archive (owner, src/scripts/admin-archive.js): archived orders, restore or delete for good.
const archiveCtx = () => ({ state, esc, mad, svg, when, call, toast, problem, rerender: () => { if (currentView() === 'archive') renderAll(); }, reloadOrders: () => load({ quiet: true }) });
bindArchive($('[data-view="archive"]'), archiveCtx);
// Products (owner and staff, src/scripts/admin-products.js): edit, add and reorder posters; publish (owner).
const productsCtx = () => ({ state, esc, svg, call, toast, problem, rerender: () => { if (currentView() === 'products') renderAll(); } });
bindProducts($('[data-view="products"]'), productsCtx);
bindTemplates($('[data-view="templates"]'), () => ownerCtx('templates'));
// Settings, Profit, Expenses (owner, src/scripts/admin-settings.js, -profit.js, -expenses.js).
// The server refuses these ops to staff; the page never asks for them unless the owner is signed in.
const ownerCtx = (view) => ({ state, esc, svg, when, call, toast, problem, rerender: () => { if (currentView() === view) renderAll(); }, reloadOrders: () => load({ quiet: true }) });
bindSettings($('[data-view="settings"]'), () => ownerCtx('settings'));
bindProfit($('[data-view="profit"]'), () => ({ ...ownerCtx('profit'), openOrder: (id) => openPanel(id) }));
bindAnalytics($('[data-view="analytics"]'), () => ownerCtx('analytics'));
bindExpenses($('[data-view="expenses"]'), () => ({ ...ownerCtx('expenses'), changed: () => { refreshProfit(); refreshAnalytics(); } }));
/** The server's answer for one order, keeping a status change still on its way. */
function applyOrder(order) {
  const o = find(order.id);
  if (!o) return;
  const keep = queue.get(o.id) ?? inflight.get(o.id);
  Object.assign(o, order);
  o._saved = order.status;
  if (keep) o.status = keep;
}
// Photo gifts (src/scripts/admin-gifts.js): the print file and the editor of an order's templates.
initGifts({
  esc, svg, call, problem, find: (id) => find(id), applyOrder, toast: (...a) => toast(...a), saveBlob: (...a) => saveBlob(...a), fetchChunks: (...a) => fetchChunks(...a),
  redraw: (o) => { redrawItems(o); if (currentView() === 'print' && state.orders) renderPrint(); },
});
// Ameex (src/scripts/admin-ameex.js): the bulk review table and the Ameex page.
initAmeex({
  state, esc, mad, svg, when, call, problem, toast: (...a) => toast(...a),
  applyOrder,
  reload: () => load({ quiet: true }),
  openOrder: (id) => openPanel(id),
  showReady: () => {
    Object.assign(state.f, { status: 'ready', date: '', city: '', q: '' });
    state.shown = PAGE;
    saveFilters();
    go('/admin/orders/');
  },
  rerender: () => renderAll(),
});

initNewOrder({
  state, esc, svg, call, problem, toast: (...a) => toast(...a),
  catalog: () => shopCatalog,
  onAdded: (order, { missed }) => addedOrder(order, missed),
});

/**
 * An order just added by hand: on screen at once, its panel open. In the
 * trigger stage with auto-send on, the server marked it: it goes to Ameex
 * after the usual 10-second Undo (Undo moves it back to New).
 */
function addedOrder(order, missed) {
  if (!order?.id) { load({ quiet: true }); return; }
  if (!find(order.id)) {
    order._saved = order.status;
    state.orders = [order, ...(state.orders || [])];
    custHistory = customerHistory(state.orders);
  }
  renderAll();
  openPanel(order.id);
  const photos = missed ? ` ${plural(missed, 'photo')} not uploaded: add ${missed === 1 ? 'it' : 'them'} in the Drive folder.` : '';
  const auto = state.auto.on && order.status === state.auto.stage && order.autoQueued && !String(order.tracking || '').trim();
  const move = auto ? autosend.schedule([order.id]) : null;
  if (move) {
    autoToast(move, () => { autosend.undo(move.key); applyChanges({ [order.id]: 'New' }, false, { auto: false }); });
    return;
  }
  toast(`${order.id} added · ${mad(order.total)}.${photos}`, { danger: !!missed });
}

/** Redraws whatever is on screen (list or pipeline, print queue, panel, bars). */
function renderAll() {
  if (!state.orders) return;
  const view = currentView();
  if (view === 'list') renderList();
  else if (view === 'print') renderPrint();
  else if (view === 'dashboard') renderDashboard($('[data-view="dashboard"]'), viewCtx());
  else if (view === 'customers') renderCustomers($('[data-view="customers"]'), viewCtx());
  else if (view === 'archive') renderArchive($('[data-view="archive"]'), archiveCtx());
  else if (view === 'products') renderProducts($('[data-view="products"]'), productsCtx());
  else if (view === 'templates') renderTemplates($('[data-view="templates"]'), ownerCtx('templates'));
  else if (view === 'settings') renderSettings($('[data-view="settings"]'), ownerCtx('settings'));
  else if (view === 'profit') renderProfit($('[data-view="profit"]'), { ...ownerCtx('profit'), openOrder: (id) => openPanel(id) });
  else if (view === 'analytics') renderAnalytics($('[data-view="analytics"]'), ownerCtx('analytics'));
  else if (view === 'expenses') renderExpenses($('[data-view="expenses"]'), { ...ownerCtx('expenses'), changed: () => { refreshProfit(); refreshAnalytics(); } });
  else if (view === 'ameex') renderAmeexView($('[data-view="ameex"]'));
  else renderTeam();
  renderNavCounts();
  if (panel.open) refreshPanel(find(panelFor));
  renderSaveState();
  renderBulk();
}

// ---------------------------------------------------------------- orders: list, cards, pipeline

function saveFilters() {
  try { sessionStorage.setItem(FILTER_KEY, JSON.stringify(state.f)); } catch {}
}
const range = () => dateRange(state.f.date, new Date(), { from: state.f.from, to: state.f.to });
const pill = (s) => `<span class="pill" data-tone="${TONE[s] || 'off'}"><i aria-hidden="true"></i>${esc(s)}</span>`;
const find = (id) => state.orders?.find((o) => o.id === id);
const filtered = (status = state.f.status) => filterOrders(state.orders, { city: state.f.city, range: range(), q: state.f.q, hideTests: state.f.hideTests, status });

const PAID_BADGE = '<span class="badge badge--ok" title="Ameex paid this order\'s COD to us">Paid by Ameex</span>';

function badges(o) {
  const out = [];
  if (o.test) out.push('<span class="badge badge--test">Test</span>');
  if (paidByAmeex(o)) out.push(PAID_BADGE);
  const dup = o.flags?.find((f) => f.type === 'duplicate');
  if (dup) out.push(`<a class="badge badge--dup" href="?id=${encodeURIComponent(dup.refs[0])}" data-ref="${esc(dup.refs[0])}" title="Possible duplicate of ${esc(dup.refs.join(', '))}">Duplicate</a>`);
  if (!o.test && o.flags?.some((f) => f.type === 'test-like')) out.push('<span class="badge">Looks like a test</span>');
  if (o.mergedInto) out.push(`<a class="badge badge--test" href="?id=${encodeURIComponent(o.mergedInto)}" data-ref="${esc(o.mergedInto)}">Merged</a>`);
  return out.join('');
}

const STATUS_OPTIONS = () => [
  ['all', 'All statuses'], ['toconfirm', 'To confirm (New + No answer)'], ['ready', 'Ready to ship (Confirmed, not sent)'],
  ...state.statuses.map((s) => [s, s]), ['flagged', 'Flagged (tests, duplicates)'], ['test', 'Marked as test'],
];

function renderList() {
  const f = state.f;
  const base = { city: f.city, range: range(), q: f.q, hideTests: f.hideTests };
  const scoped = filterOrders(state.orders, { ...base, status: 'all' }).concat(f.hideTests ? filterOrders(state.orders, { ...base, status: 'test' }) : []);
  const counts = countByStatus(scoped, { hideTests: f.hideTests });
  const list = filtered();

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
    p('ready', 'Ready to ship', counts.ready, 'road') +
    state.statuses.map((s) => p(s, s, counts[s] ?? 0, TONE[s] || 'off')).join('') +
    p('flagged', 'Flagged', counts.flagged);

  // Toolbar: select all, count, layout
  const ids = state.layout === 'pipeline' ? boardShown(list) : list.map((o) => o.id);
  state.visibleIds = ids;
  $('[data-sel-all-label]').textContent = ids.length ? `Select all ${ids.length}` : 'Select all';
  const nSel = ids.filter((id) => sel.has(id)).length;
  $$('[data-sel-all]').forEach((cb) => {
    cb.checked = ids.length > 0 && nSel === ids.length;
    cb.indeterminate = nSel > 0 && nSel < ids.length;
  });
  $('[data-count]').textContent = `${list.length} ${list.length === 1 ? 'order' : 'orders'}`;
  $$('[data-layout]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layout === state.layout)));

  const table = state.layout === 'table';
  $('[data-view="list"]').classList.toggle('is-board', !table);
  $('[data-table]').hidden = !table || !list.length;
  $('[data-cards]').hidden = !table || !list.length;
  $('[data-board]').hidden = table;
  if (table) {
    const shown = list.slice(0, state.shown);
    $('[data-rows]').innerHTML = shown.map(rowHtml).join('');
    $('[data-cards]').innerHTML = shown.map(cardHtml).join('');
    $('[data-more]').hidden = list.length <= state.shown;
    $('[data-board]').innerHTML = '';
  } else {
    // A redraw (live update, save) keeps where each column and the board were scrolled.
    const boardEl = $('[data-board]');
    const keep = { left: boardEl.scrollLeft, cols: Object.fromEntries($$('.kcol[data-col]', boardEl).map((c) => [c.dataset.col, $('.kcol__body', c)?.scrollTop || 0])) };
    boardEl.innerHTML = boardHtml(list);
    boardEl.classList.toggle('board--phone', isPhoneBoard());
    boardEl.scrollLeft = keep.left;
    $$('.kcol[data-col]', boardEl).forEach((c) => { const b = $('.kcol__body', c); if (b && keep.cols[c.dataset.col]) b.scrollTop = keep.cols[c.dataset.col]; });
    syncColumns();
    $('[data-rows]').innerHTML = '';
    $('[data-cards]').innerHTML = '';
    $('[data-more]').hidden = true;
  }
  $('[data-empty]').hidden = list.length > 0 || !table;
  const none = state.orders.length === 0;
  $('[data-empty] .state__title').textContent = none ? 'No orders yet' : 'No orders match these filters';
  $('[data-clear]').hidden = none;
  $('[data-problem]').hidden = true;

  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  $('[data-updated]').textContent = `${today} · updated ${new Date(state.loadedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

  // Roving focus: one row of the table, one card, one pipeline card in the Tab order.
  ['[data-rows]', '[data-cards]', '[data-board]'].forEach((s) => {
    const rows = $$(`${s} .row`);
    const keep = rows.find((r) => r.dataset.id === state.lastRowId) || rows[0];
    if (keep) keep.tabIndex = 0;
  });
}

const checkbox = (o) => `<input type="checkbox" class="cb" data-sel ${sel.has(o.id) ? 'checked' : ''} aria-label="Select ${esc(o.id)}" />`;

/** Saving / not saved marks next to the status. */
function saveMark(o) {
  if (failed.has(o.id)) return `<button type="button" class="unsaved" data-retry-id="${esc(o.id)}" title="${esc(failed.get(o.id))} could not be saved">Not saved · Retry</button>`;
  if (queue.has(o.id) || inflight.has(o.id)) return '<span class="saving" role="img" aria-label="Saving"></span>';
  return '';
}

/** The WhatsApp button for an order: the template that fits its status, ✓ once the confirmation went out. */
function waButton(o, { label = '', small = false } = {}) {
  const kind = templateFor(o.status);
  const text = renderTemplate(state.messages[kind], o, msgVars());
  const sent = kind === 'New' && o.waSent;
  const title = `${WA_LABEL[kind]}${sent ? ` (sent ${when(o.waSent)})` : ''}`;
  const cls = label ? 'btn btn--wa' : small ? 'act act--wa act--sm' : 'act act--wa';
  return `<a class="${cls}" href="${esc(waLink(o.phone, text))}" target="_blank" rel="noopener noreferrer" data-wa="${esc(kind)}" aria-label="${esc(title)}" title="${esc(title)}">` +
    `${svg('wa', label ? 16 : small ? 15 : 17)}${label ? esc(label === true ? (kind === 'New' ? 'Confirm' : 'WhatsApp') : label) : ''}${sent ? `<span class="sent">${svg('check', 12)}</span>` : ''}</a>`;
}
const callButton = (o, small = false) => `<a class="act${small ? ' act--sm' : ''}" href="${esc(telLink(o.phone))}" aria-label="Call ${esc(o.name)}" title="Call">${svg('call', small ? 15 : 17)}</a>`;

function rowHtml(o) {
  const tone = TONE[o.status] || 'off';
  return `<tr class="row${needsAction(o) ? ' row--act' : ''}${o.test ? ' row--test' : ''}${sel.has(o.id) ? ' is-sel' : ''}" data-id="${esc(o.id)}" tabindex="-1" data-tone="${tone}" aria-selected="${sel.has(o.id)}">
    <td class="c-sel">${checkbox(o)}</td>
    <td class="c-oid"><span class="oid num" title="${esc(o.id)}">${esc(o.id)}</span><span class="sub">${esc(when(o.date))}</span></td>
    <td class="c-cust"><span class="name" dir="auto" title="${esc(o.name)}">${esc(o.name)}</span><span class="c-cust__meta"><span class="sub num">${esc(o.phone)}</span>${badges(o) ? `<span class="badges">${badges(o)}</span>` : ''}</span></td>
    <td class="c-city"><span class="trunc" dir="auto" title="${esc(o.city)}">${esc(o.city)}</span></td>
    <td class="c-items"><span class="trunc" title="${esc(itemsShort(o.items) || `${o.qty} items`)}">${esc(itemsShort(o.items) || `${o.qty} items`)}</span></td>
    <td class="r num strong c-total">${mad(o.total)}</td>
    <td><span class="c-status">${statusButton(o)}${saveMark(o)}</span></td>
    <td class="r"><span class="acts">${waButton(o)}${callButton(o)}
      <button class="act" type="button" data-open aria-label="Open order ${esc(o.id)}" title="Open">${svg('open', 17)}</button>
    </span></td>
  </tr>`;
}

function cardHtml(o) {
  const tone = TONE[o.status] || 'off';
  return `<li class="row card${needsAction(o) ? ' row--act' : ''}${o.test ? ' row--test' : ''}${sel.has(o.id) ? ' is-sel' : ''}" data-id="${esc(o.id)}" tabindex="-1" data-tone="${tone}" aria-selected="${sel.has(o.id)}">
    <div class="card__top">${checkbox(o)}<span class="sub num" title="${esc(o.id)} · ${esc(when(o.date))}">${esc(o.id)} · ${esc(when(o.date))}</span>${pill(o.status)}</div>
    <div class="card__mid"><span class="name" dir="auto" title="${esc(o.name)}">${esc(o.name)}</span><span class="num strong">${mad(o.total)}</span></div>
    <div class="card__meta" title="${esc(o.address || o.city)}"><span dir="auto">${esc(o.city)}</span> · ${esc(itemsShort(o.items) || `${o.qty} items`)} · <span class="num">${esc(o.phone)}</span></div>
    ${badges(o) || saveMark(o) ? `<div class="badges">${badges(o)}${saveMark(o)}</div>` : ''}
    <div class="card__acts">
      ${waButton(o, { label: true })}
      <a class="btn btn--ghost" href="${esc(telLink(o.phone))}">${svg('call', 16)}Call</a>
      ${statusButton(o, true)}
    </div>
  </li>`;
}

const statusButton = (o, wide = false) =>
  `<button type="button" class="stbtn${wide ? ' stbtn--wide' : ''}" data-tone="${TONE[o.status] || 'off'}" data-status-btn aria-haspopup="listbox" aria-expanded="false" aria-label="Status ${esc(o.status)}. Change" title="${esc(o.status)}">` +
  `<i aria-hidden="true"></i><span>${esc(o.status)}</span>${svg('chevron', 14)}</button>`;

// Board (kanban). Columns follow the pipeline; Delivered, Returned and Cancelled
// start collapsed (remembered). COLUMN_PAGE cards a column, then "Load more".
// On a phone: one column at a time, a swipeable strip of the stages above it.
const isPhoneBoard = () => phone();
const shownIn = (s) => state.colShown[s] || COLUMN_PAGE;
/** The statuses whose cards are on screen: the open columns (on a phone, the one chosen). */
const openColumns = () => (isPhoneBoard() ? [state.stage] : PIPELINE.filter((s) => !state.collapsed.has(s)));
/** The cards on screen, in column order ("Select all" and shift-click ranges take these). */
const boardShown = (list) => openColumns().flatMap((s) => columnOrders(list, s).slice(0, shownIn(s)).map((o) => o.id));
/** Every order of one column (with the filters), shown or not. */
const columnIds = (s) => columnOrders(filtered(), s).map((o) => o.id);
/** The column checkboxes: ticked when the whole column is selected, a dash when part of it. */
function syncColumns() {
  $$('[data-sel-col]').forEach((cb) => {
    const ids = columnIds(cb.dataset.selCol);
    const n = ids.filter((id) => sel.has(id)).length;
    cb.checked = ids.length > 0 && n === ids.length;
    cb.indeterminate = n > 0 && n < ids.length;
  });
  $('[data-board]')?.classList.toggle('has-sel', sel.size > 0);
}

const COLLAPSE_ICON = '<path d="M15 6l-6 6 6 6"/>';
const EXPAND_ICON = '<path d="M9 6l6 6-6 6"/>';
const icon = (path, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

function boardHtml(list) {
  const owner = state.user?.role === 'owner';
  const cols = Object.fromEntries(PIPELINE.map((s) => [s, columnOrders(list, s)]));
  const column = (s) => {
    const items = cols[s];
    const st = columnStats(items, s);
    const name = esc(s);
    if (state.collapsed.has(s) && !isPhoneBoard()) {
      return `<button type="button" class="kcol kcol--min" data-tone="${TONE[s]}" data-drop="${name}" data-collapse="${name}" aria-expanded="false" aria-label="${name}: ${st.n} ${st.n === 1 ? 'order' : 'orders'}. Show the column" title="Show ${name}">
        <i aria-hidden="true"></i><span class="kcol__vname">${name}</span><span class="kcol__n num">${st.n}</span></button>`;
    }
    const shown = items.slice(0, shownIn(s));
    const meta = [
      owner && st.n ? `<span class="num">${mad(st.total)}</span>` : '',
      owner && st.cod !== null && st.n ? `<span class="kcol__cod" title="Cash Ameex still has to collect on these parcels"><span>COD on the road</span> <b class="num">${mad(st.cod)}</b></span>` : '',
    ].filter(Boolean).join('<span class="kcol__dot" aria-hidden="true">·</span>');
    return `<section class="kcol" data-tone="${TONE[s]}" data-col="${name}" aria-labelledby="kc-${TONE[s]}">
      <header class="kcol__head">
        <div class="kcol__title">
          <i aria-hidden="true"></i><h2 class="kcol__name" id="kc-${TONE[s]}">${name}</h2><span class="kcol__n num" aria-label="${st.n} orders">${st.n}</span>
          ${isPhoneBoard() ? '' : `<button type="button" class="iconbtn iconbtn--ghost kcol__fold" data-collapse="${name}" aria-expanded="true" aria-label="Collapse ${name}" title="Collapse">${icon(COLLAPSE_ICON)}</button>`}
        </div>
        ${meta || st.n ? `<div class="kcol__meta">${meta}${st.n ? `<label class="kcol__selall"><input type="checkbox" class="cb" data-sel-col="${name}" aria-label="Select all ${st.n} in ${name}" /><span>Select column</span></label>` : ''}</div>` : ''}
      </header>
      <div class="kcol__body" data-drop="${name}">
        ${shown.map(kcardHtml).join('') || `<p class="kcol__empty">${s === 'Courier failed' ? 'Nothing refused by Ameex' : 'No orders'}</p>`}
        ${items.length > shown.length ? `<button type="button" class="kcol__more" data-more-col="${name}">Load ${Math.min(COLUMN_PAGE, items.length - shown.length)} more <span class="num">(${items.length - shown.length} left)</span></button>` : ''}
      </div>
    </section>`;
  };
  const tabs = isPhoneBoard() ? `<div class="btabs" role="tablist" aria-label="Stages">${PIPELINE.map((s) =>
    `<button type="button" role="tab" class="btab" data-tone="${TONE[s]}" data-stage="${esc(s)}" aria-selected="${s === state.stage}" tabindex="${s === state.stage ? 0 : -1}"><i aria-hidden="true"></i><span>${esc(s)}</span><span class="btab__n num">${cols[s].length}</span></button>`).join('')}</div>` : '';
  return `${tabs}<div class="board__inner">${(isPhoneBoard() ? [state.stage] : PIPELINE).map(column).join('')}</div>`;
}

/** Up to 3 poster pictures and "+N" for the other designs. */
function thumbsHtml(o) {
  const lines = o.lines || [];
  if (!lines.length) return '';
  const one = (l) => {
    if (l.type === 'iris') return `<span class="kthumb kthumb--icon" title="${esc(l.name)}">${svg('eye', 13)}</span>`;
    const src = thumbOf(l);
    return src ? `<img class="kthumb" src="${esc(src)}" alt="" title="${esc(l.name)}" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="kthumb kthumb--icon" title="${esc(l.name)}">${svg('image', 13)}</span>`;
  };
  const more = lines.length - 3;
  return `<span class="kthumbs" aria-label="${esc(itemsShort(o.items) || `${o.qty} items`)}">${lines.slice(0, 3).map(one).join('')}${more > 0 ? `<span class="kthumb kthumb--more num">+${more}</span>` : ''}</span>`;
}

/** Where the order stands with auto-send: Sending…, waiting in the Undo window, queued (marked), Send, Retry. */
function autoChip(o) {
  const st = autosend.stateOf(o.id);
  if (st === 'sending') return '<span class="achip achip--busy" role="status"><span class="saving" aria-hidden="true"></span>Sending…</span>';
  if (st === 'waiting') return '<span class="achip achip--wait">Sending in 10 s</span>';
  if (o.status === 'Courier failed' && !String(o.tracking || '').trim()) {
    return `<button type="button" class="achip achip--retry" data-auto-retry title="Send it to Ameex again (fix the order first)">${svg('refresh', 12)}Retry</button>`;
  }
  if (needsSendButton(o, state.auto)) return `<button type="button" class="achip achip--send" data-auto-send title="Moved in the sheet: it was not sent by itself">${svg('truck', 12)}Send</button>`;
  if (o.autoQueued && o.status === state.auto.stage && !String(o.tracking || '').trim()) return '<span class="achip achip--wait" title="Will be sent to Ameex">Queued for Ameex</span>';
  return '';
}

const callTime = (iso) => {
  const d = new Date(iso);
  const t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${t}`;
};

/** The card's third line: only what is true. */
function cardBadges(o) {
  const out = [];
  if (o.advancePaid) out.push(`<span class="badge badge--ok">${svg('check', 11)}Advance</span>`);
  if (o.courierStatus && hasAmeexParcel(o)) {
    const c = safeColor(o.courierColor);
    out.push(`<span class="cbadge"${c ? ` style="--c:${c}"` : ''} title="Ameex: ${esc(o.courierStatus)}"><i aria-hidden="true"></i>${esc(o.courierStatus)}</span>`);
  }
  if (paidByAmeex(o)) out.push(PAID_BADGE);
  if (o.status === 'Courier failed' && o.courierFailure) out.push(`<span class="badge badge--fail" title="${esc(o.courierFailure)}">${svg('alert', 11)}<span>${esc(o.courierFailure)}</span></span>`);
  const dup = o.flags?.find((f) => f.type === 'duplicate');
  if (dup) out.push(`<a class="badge badge--dup" href="?id=${encodeURIComponent(dup.refs[0])}" data-ref="${esc(dup.refs[0])}" title="Possible duplicate of ${esc(dup.refs.join(', '))}">Duplicate ⚠</a>`);
  if (o.test) out.push('<span class="badge badge--test">Test</span>');
  if (o.status === 'No answer' && o.callBack) {
    const st = callBackState(o);
    out.push(`<span class="badge badge--call" data-due="${st}" title="Call back at ${esc(when(o.callBack))}">${svg('call', 11)}${esc(callTime(o.callBack))}</span>`);
  }
  const h = historyOf(o, custHistory);
  if (h) out.push(`<span class="badge badge--hist${historyBad(h) ? ' badge--bad' : ''}" title="This customer: ${esc(historyText(h))}">${esc(historyText(h))}</span>`);
  const a = autoChip(o);
  if (a) out.push(a);
  const m = saveMark(o);
  if (m) out.push(m);
  return out.join('');
}

function kcardHtml(o) {
  const tone = TONE[o.status] || 'off';
  const drag = finePointer() ? ' draggable="true"' : '';
  const stale = isStale(o);
  const b = cardBadges(o);
  const st = autosend.stateOf(o.id);
  const cls = ['row', 'kcard', needsAction(o) && 'row--act', o.test && 'row--test', sel.has(o.id) && 'is-sel', stale && 'is-stale',
    o.status === 'Courier failed' && 'is-failed', st === 'sending' && 'is-sending'].filter(Boolean).join(' ');
  return `<article class="${cls}" data-id="${esc(o.id)}" tabindex="-1" data-tone="${tone}" aria-selected="${sel.has(o.id)}"${drag}${stale ? ` title="Waiting since ${esc(when(o.statusAt || o.date))}"` : ''}>
    <span class="kcard__cb">${checkbox(o)}</span>
    <div class="kcard__l1"><span class="kcard__id num">${esc(o.id)}</span><span class="kcard__total num">${mad(o.total)}</span><time class="kcard__ago num" datetime="${esc(o.date)}" title="Placed ${esc(when(o.date))}">${esc(timeAgo(o.date))}</time></div>
    <div class="kcard__l2"><span class="kcard__who"><span class="kcard__name" dir="auto" title="${esc(o.name)}">${esc(o.name)}</span><span class="kcard__city" dir="auto" title="${esc(o.city)}">${esc(o.city)}</span></span>${thumbsHtml(o)}</div>
    ${b ? `<div class="kcard__l3 badges">${b}</div>` : ''}
    <div class="kcard__quick" role="group" aria-label="Quick actions">${o.status === 'Awaiting advance' && !o.advancePaid ? `<button type="button" class="act act--sm act--adv" data-adv title="Advance received" aria-label="Advance received for ${esc(o.id)}">${svg('cash', 15)}</button>` : ''}${waButton(o, { small: true })}${callButton(o, true)}<button class="act act--sm" type="button" data-open aria-label="Open order ${esc(o.id)}" title="Open">${svg('open', 15)}</button></div>
  </article>`;
}

/** Owner: money and estimated profit. Staff: counts only (the server sends them no costs). */
function renderTiles() {
  const owner = state.user?.role === 'owner';
  const s = headStats(state.orders, new Date(), { money: owner });
  // Orders today vs all of yesterday, from the orders already loaded (tests left out, as in headStats).
  const [y0, y1] = dateRange('yesterday', new Date());
  const yday = state.orders.filter((o) => !o.test && new Date(o.date) >= y0 && new Date(o.date) < y1).length;
  const diff = s.today - yday;
  const trend = `<span class="tile__trend num" data-trend="${diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat'}" title="${yday} yesterday">${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${Math.abs(diff)} vs yesterday</span>`;
  const unit = (v) => String(v).replace(/ MAD$/, '<span class="tile__unit">MAD</span>');
  const tile = (key, label, value, sub, gold = false, extra = '') =>
    `<button type="button" class="tile${gold ? ' tile--gold' : ''}" data-tile="${key}">` +
    `<span class="tile__head"><span class="tile__label">${label}</span>${extra}</span><span class="tile__value num">${unit(value)}</span><span class="tile__sub">${sub}</span></button>`;
  const week = owner
    ? `${s.deliveredWeek} delivered · ${s.advancesWeek} advances${state.costsSet ? ` · est. profit ${mad(s.deliveredWeekProfit)}` : ''}`
    : 'orders since Monday';
  $('[data-tiles]').innerHTML =
    tile('toconfirm', 'To confirm', s.toConfirm, `New + No answer${s.awaiting ? ` · ${s.awaiting} awaiting advance` : ''}`, s.toConfirm > 0) +
    tile('today', 'Orders today', s.today, owner ? `${mad(s.todayValue)} ordered` : 'since midnight', false, trend) +
    tile('shipped', 'In delivery', s.inDelivery, owner ? `${mad(s.toCollect)} to collect` : 'shipped, on the road') +
    tile('delivered', owner ? 'Revenue this week' : 'Delivered this week', owner ? mad(s.revenueWeek) : s.deliveredWeek, week);
}

function renderNavCounts() {
  const s = headStats(state.orders, new Date(), { money: false });
  const n = $('[data-nav-count]');
  n.textContent = s.toConfirm;
  n.hidden = !s.toConfirm;
  const q = printQueue(state.orders, state.auto, state.advance.amount);
  const files = q.A4.length + q.A3.length + q.A5.length;
  const pn = $('[data-print-count]');
  pn.textContent = files;
  pn.hidden = !files;
  const att = attentionCount(state.orders);
  const an = $('[data-amx-count]');
  an.textContent = att;
  an.hidden = !att;
  an.title = `${att} deliver${att === 1 ? 'y' : 'ies'} stuck at Ameex`;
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
const onFilter = (key, read) => (e) => { state.f[key] = read(e.target); state.shown = PAGE; saveFilters(); renderList(); renderBulk(); };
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
$('[data-new-order]').addEventListener('click', () => openNewOrder());
$('[data-retry]').addEventListener('click', () => load());
$$('[data-signout]').forEach((b) => b.addEventListener('click', () => {
  if (unsaved() && !confirm('Some status changes are not saved yet. Sign out anyway?')) return;
  if (dirty() ? confirm('Sign out without saving your changes?') : confirm(`Sign out ${state.user?.email || ''}?`)) signOut();
}));
$('[data-switch]').addEventListener('click', () => { forget(); gate(); try { google.accounts.id.prompt(); } catch {} });
$$('[data-layout]').forEach((b) => b.addEventListener('click', () => {
  state.layout = b.dataset.layout;
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(state.layout)); } catch {}
  renderList();
}));
$$('[data-sel-all]').forEach((cb) => cb.addEventListener('change', () => {
  const ids = state.visibleIds || [];
  const all = ids.length && ids.every((id) => sel.has(id));
  ids.forEach((id) => (all ? sel.delete(id) : sel.add(id)));
  syncSel();
}));

// ---------------------------------------------------------------- selection

function toggleSel(id) {
  if (sel.has(id)) sel.delete(id);
  else sel.add(id);
  anchor = id;
  syncSel();
}
function selectRange(from, to) {
  rangeIds(state.visibleIds || [], from, to).forEach((id) => sel.add(id));
  anchor = to;
  syncSel();
}
function clearSel() {
  sel.clear();
  syncSel();
}
/** Updates the checkboxes and highlights in place (no redraw, focus stays). */
function syncSel() {
  $$('.row[data-id]').forEach((r) => {
    const on = sel.has(r.dataset.id);
    r.classList.toggle('is-sel', on);
    r.setAttribute('aria-selected', String(on));
    const cb = $('[data-sel]', r);
    if (cb) cb.checked = on;
  });
  const ids = state.visibleIds || [];
  const nSel = ids.filter((id) => sel.has(id)).length;
  $$('[data-sel-all]').forEach((cb) => {
    cb.checked = ids.length > 0 && nSel === ids.length;
    cb.indeterminate = nSel > 0 && nSel < ids.length;
  });
  syncColumns();
  renderBulk();
}

function renderBulk() {
  const bar = $('[data-bulk]');
  const n = sel.size;
  bar.hidden = !n || !state.orders || currentView() !== 'list';
  $('[data-bulk-n]').textContent = `${n} selected`;
  const ready = n ? selectedOrders().filter((o) => canSendToAmeex(o)).length : 0;
  const amx = $('[data-bulk-ameex]');
  amx.hidden = !ready;
  amx.setAttribute('aria-label', `Send ${ready} to Ameex`);
  $('[data-bulk-ameex-n]').textContent = ready;
  document.body.classList.toggle('has-bulk', !bar.hidden);
}
$('[data-bulk-status]').addEventListener('click', (e) => openMenu(e.currentTarget, [...sel]));
$('[data-bulk-clear]').addEventListener('click', clearSel);
$('[data-bulk-adv]').addEventListener('click', bulkAdvance);
$('[data-bulk-csv]').addEventListener('click', bulkCsv);
$('[data-bulk-print]').addEventListener('click', () => downloadZip(selectedOrders().filter((o) => !o.test).map((o) => o.id), '', { selected: true }));
// Send to Ameex (N): the selected orders that are ready (Confirmed, no Tracking) in one review table.
$('[data-bulk-ameex]').addEventListener('click', () => {
  const list = selectedOrders();
  const ready = list.filter((o) => canSendToAmeex(o));
  openBulkSend(ready.map((o) => o.id), { skipped: list.length - ready.length });
});
$('[data-bulk-archive]').addEventListener('click', bulkArchive);
// A pipeline column's checkbox: the whole column in or out of the selection.
$('[data-board]').addEventListener('change', (e) => {
  const cb = e.target.closest('[data-sel-col]');
  if (!cb) return;
  const ids = columnIds(cb.dataset.selCol);
  const all = ids.length && ids.every((id) => sel.has(id));
  ids.forEach((id) => (all ? sel.delete(id) : sel.add(id)));
  syncSel();
});

/** The selected orders, in the order they are on screen. */
function selectedOrders() {
  const at = new Map((state.visibleIds || []).map((id, i) => [id, i]));
  return [...sel].map(find).filter(Boolean).sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9));
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Advance received for every selected order that is still waiting for it (one call). */
async function bulkAdvance() {
  const todo = selectedOrders().filter((o) => !o.advancePaid);
  if (!todo.length) return toast('The selected orders already have their advance.');
  if (!confirm(`Advance received for ${plural(todo.length, 'order')}?\n\nEach one is ticked with today's date and ${mad(state.advance.amount)}; orders still waiting move to Confirmed.`)) return;
  const before = new Map(todo.map((o) => [o.id, { advancePaid: o.advancePaid, advanceAmount: o.advanceAmount, advanceDate: o.advanceDate, status: o.status }]));
  const now = new Date().toISOString();
  const moved = {};
  todo.forEach((o) => {
    const moves = ['New', 'No answer', 'Awaiting advance'].includes(o.status) && !queue.has(o.id) && !inflight.has(o.id);
    if (moves) moved[o.id] = 'Confirmed';
    Object.assign(o, { advancePaid: true, advanceAmount: advanceOf(o, state.advance.amount), advanceDate: now }, moves ? { status: 'Confirmed' } : {});
    advSaving.add(o.id);
  });
  const was = Object.fromEntries(todo.map((o) => [o.id, before.get(o.id).status]));
  const toSend = autoSendIds(moved, was, find, state.auto);
  const move = toSend.length ? autosend.schedule(toSend) : null;
  renderAll();
  try {
    const r = await call('advanceReceived', { ids: todo.map((o) => o.id) }, { write: true, timeout: 90000 });
    let done = 0;
    (r.results || []).forEach((x) => {
      const o = find(x.orderId);
      if (!o) return;
      if (!x.ok) { Object.assign(o, before.get(o.id)); return; }
      const keep = queue.get(o.id) ?? inflight.get(o.id);
      Object.assign(o, x.order);
      o._saved = x.order.status;
      if (keep) o.status = keep;
      if (!x.skipped) done++;
    });
    if (move) {
      autoToast(move, () => {
        autosend.undo(move.key);
        const back = {};
        move.ids.forEach((id) => { if (find(id)?.status === 'Confirmed') back[id] = was[id]; });
        applyChanges(back, false, { auto: false });
      });
    } else toast(`Advance received for ${plural(done, 'order')}`);
  } catch (err) {
    todo.forEach((o) => Object.assign(o, before.get(o.id)));
    if (move) autosend.undo(move.key);
    if (err.code !== 'forbidden') toast(`Advances not saved. ${problem(err)}`, { danger: true });
  } finally {
    todo.forEach((o) => advSaving.delete(o.id));
  }
  renderAll();
}

/** The selected orders as a CSV file for the courier (amount to collect after the advance). */
function bulkCsv() {
  const list = selectedOrders();
  if (!list.length) return;
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const url = URL.createObjectURL(new Blob([courierCsv(list)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `postry-courier-${day}-${list.length}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast(`CSV downloaded: ${plural(list.length, 'order')}`);
}

/** Owner: the selected orders go to the Archive tab (Undo, or restore them later from Archive). */
async function bulkArchive() {
  if (state.user?.role !== 'owner') return;
  const list = selectedOrders();
  if (!list.length) return;
  if (list.some((o) => queue.has(o.id) || inflight.has(o.id))) return toast('A status change is still being saved: try again in a moment.');
  if (list.length > 20 && !confirm(`Archive ${list.length} orders?\n\nThey leave the list for everyone. You can put them back from Archive.`)) return;
  const ids = list.map((o) => o.id);
  const gone = new Set(ids);
  const keep = state.orders;
  state.orders = state.orders.filter((o) => !gone.has(o.id));
  ids.forEach((id) => sel.delete(id));
  renderAll();
  try {
    const r = await call('archive', { ids }, { write: true, timeout: 90000 });
    forgetArchive();
    const n = r.archived?.length || 0;
    toast(`${plural(n, 'order')} archived`, { undo: () => restoreFromBulk(r.archived || []), ms: 10000 });
    if (r.missing?.length) load({ quiet: true });
  } catch (err) {
    const back = new Set(state.orders.map((o) => o.id));
    state.orders = keep.filter((o) => gone.has(o.id) && !back.has(o.id)).concat(state.orders);
    state.orders.sort((a, b) => new Date(b.date) - new Date(a.date));
    if (err.code !== 'forbidden') toast(`Not archived. ${problem(err)}`, { danger: true });
    renderAll();
  }
}

async function restoreFromBulk(ids) {
  if (!ids.length) return;
  try {
    const r = await call('restore', { ids }, { write: true, timeout: 90000 });
    forgetArchive();
    await load({ quiet: true });
    toast(`${plural(r.restored?.length || 0, 'order')} back in the list`);
  } catch (err) {
    if (err.code !== 'forbidden') toast(`Not restored. ${problem(err)} They are in Archive.`, { danger: true });
  }
}

// Clicks on rows, cards and pipeline cards.
function onListClick(e) {
  const row = e.target.closest('.row');
  if (!row) return;
  const id = row.dataset.id;
  const o = find(id);
  if (e.target.closest('[data-sel]')) {
    // No preventDefault: a cancelled click puts the box back after this runs. syncSel sets it right.
    if (e.shiftKey && anchor) selectRange(anchor, id);
    else toggleSel(id);
    return;
  }
  const btn = e.target.closest('[data-status-btn]');
  if (btn) return openMenu(btn, [id]);
  if (e.target.closest('[data-retry-id]')) return retry(id);
  const ref = e.target.closest('[data-ref]');
  if (ref) { e.preventDefault(); return openPanel(ref.dataset.ref); }
  const wa = e.target.closest('[data-wa]');
  if (wa) return onWhatsApp(o, wa.dataset.wa);
  if (e.target.closest('[data-adv]')) return advanceReceived(o);
  if (e.target.closest('[data-auto-send], [data-auto-retry]')) return sendToAmeexNow([id]);
  if (e.target.closest('a, button:not([data-open])')) return;
  if (e.metaKey || e.ctrlKey) { toggleSel(id); return; }
  if (e.shiftKey && anchor) { selectRange(anchor, id); return; }
  openPanel(id);
}
['[data-rows]', '[data-cards]', '[data-board]'].forEach((s) => {
  const el = $(s);
  el.addEventListener('click', onListClick);
  el.addEventListener('focusin', (e) => { const r = e.target.closest('.row'); if (r) state.lastRowId = r.dataset.id; });
});
$('[data-board]').addEventListener('click', (e) => {
  if (dragIds) return;
  // Collapse / show a column (remembered).
  const x = e.target.closest('[data-collapse]');
  if (x) {
    const s = x.dataset.collapse;
    if (state.collapsed.has(s)) state.collapsed.delete(s); else state.collapsed.add(s);
    try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...state.collapsed])); } catch {}
    renderList();
    $(`[data-board] [data-collapse="${CSS.escape(s)}"]`)?.focus();
    return;
  }
  const more = e.target.closest('[data-more-col]');
  if (more) {
    const s = more.dataset.moreCol;
    state.colShown[s] = shownIn(s) + COLUMN_PAGE;
    renderList();
    return;
  }
  const tab = e.target.closest('[data-stage]');
  if (tab) showStage(tab.dataset.stage);
});

/** Phone: the column of this stage (the tab strip scrolls to it). */
function showStage(s, { focus = true } = {}) {
  if (!STATUSES.includes(s)) return;
  state.stage = s;
  try { localStorage.setItem(STAGE_KEY, JSON.stringify(s)); } catch {}
  renderList();
  const tab = $(`[data-board] [data-stage="${CSS.escape(s)}"]`);
  tab?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  if (focus) tab?.focus({ preventScroll: true });
}
$('[data-board]').addEventListener('keydown', (e) => {
  const tab = e.target.closest('[data-stage]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const i = STATUSES.indexOf(tab.dataset.stage);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? STATUSES.length - 1 : Math.max(0, Math.min(STATUSES.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
  showStage(STATUSES[next]);
});
// Phone: swipe the column sideways for the next or previous stage.
let swipe = null;
$('[data-board]').addEventListener('touchstart', (e) => {
  if (!isPhoneBoard() || e.touches.length !== 1 || e.target.closest('.btabs')) return;
  swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
$('[data-board]').addEventListener('touchend', (e) => {
  if (!swipe) return;
  const dx = e.changedTouches[0].clientX - swipe.x;
  const dy = e.changedTouches[0].clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2) return;
  const i = STATUSES.indexOf(state.stage) + (dx < 0 ? 1 : -1);
  if (i >= 0 && i < STATUSES.length) showStage(STATUSES[i], { focus: false });
}, { passive: true });
matchMedia('(max-width: 47.99rem)').addEventListener('change', () => {
  if (state.orders && currentView() === 'list' && state.layout === 'pipeline') renderList();
});

// Phone: a long press on a card opens its actions (WhatsApp, Call, Open, Move to, Select).
const csheet = $('[data-csheet]');
let press = null;
let pressed = false;
$('[data-board]').addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.kcard');
  if (!card || e.pointerType === 'mouse' || e.target.closest('a, button, input')) return;
  press = { id: card.dataset.id, x: e.clientX, y: e.clientY, timer: setTimeout(() => { press = null; pressed = true; openCardSheet(card.dataset.id); }, 480) };
});
const endPress = (e) => {
  if (!press) return;
  if (e.type === 'pointermove' && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 10) return;
  clearTimeout(press.timer);
  press = null;
};
['pointerup', 'pointercancel', 'pointermove'].forEach((t) => $('[data-board]').addEventListener(t, endPress));
$('[data-board]').addEventListener('contextmenu', (e) => { if (e.target.closest('.kcard') && !finePointer()) e.preventDefault(); });
// The click that ends a long press does not open the order.
$('[data-board]').addEventListener('click', (e) => { if (pressed) { pressed = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);

function openCardSheet(id) {
  const o = find(id);
  if (!o) return;
  const kind = templateFor(o.status);
  csheet.innerHTML = `
    <div class="csheet__head"><p class="sub num">${esc(o.id)} · ${mad(o.total)}</p><h2 class="csheet__title" id="csheet-title" dir="auto">${esc(o.name)}</h2>${pill(o.status)}</div>
    <div class="csheet__acts">
      <a class="csheet__btn" href="${esc(waLink(o.phone, renderTemplate(state.messages[kind], o, msgVars())))}" target="_blank" rel="noopener noreferrer" data-wa="${esc(kind)}">${svg('wa', 18)}WhatsApp</a>
      <a class="csheet__btn" href="${esc(telLink(o.phone))}">${svg('call', 18)}Call</a>
      <button type="button" class="csheet__btn" data-cs="open">${svg('open', 18)}Open</button>
      <button type="button" class="csheet__btn" data-cs="move">${svg('chevron', 18)}Move to…</button>
      <button type="button" class="csheet__btn" data-cs="select">${svg('check', 18)}${sel.has(o.id) ? 'Unselect' : 'Select'}</button>
    </div>
    <button type="button" class="btn btn--ghost btn--block" data-cs="close">Close</button>`;
  csheet.dataset.id = id;
  csheet.showModal();
  $('.csheet__btn', csheet)?.focus();
}
csheet.addEventListener('click', (e) => {
  const id = csheet.dataset.id;
  const o = find(id);
  if (e.target === csheet || e.target.closest('[data-cs="close"]')) return csheet.close();
  const wa = e.target.closest('[data-wa]');
  if (wa) { csheet.close(); return onWhatsApp(o, wa.dataset.wa); }
  if (e.target.closest('a')) return csheet.close();
  const act = e.target.closest('[data-cs]')?.dataset.cs;
  if (!act) return;
  csheet.close();
  const card = $(`[data-board] .kcard[data-id="${CSS.escape(id)}"]`);
  if (act === 'open') openPanel(id);
  else if (act === 'select') toggleSel(id);
  else if (act === 'move' && card) openMenu(card, sel.has(id) && sel.size > 1 ? [...sel] : [id]);
});

// Pipeline drag and drop (mouse only). Dragging a selected card moves the whole selection.
const board = $('[data-board]');
board.addEventListener('dragstart', (e) => {
  const card = e.target.closest('.kcard');
  if (!card) return;
  const id = card.dataset.id;
  dragIds = sel.has(id) ? [...sel] : [id];
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragIds.join(','));
  requestAnimationFrame(() => dragIds?.forEach((x) => $(`.kcard[data-id="${CSS.escape(x)}"]`)?.classList.add('is-dragging')));
  if (dragIds.length > 1) {
    const ghost = document.createElement('div');
    ghost.className = 'dragghost';
    ghost.textContent = `${dragIds.length} orders`;
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 20, 20);
    setTimeout(() => ghost.remove(), 0);
  }
});
board.addEventListener('dragover', (e) => {
  const zone = e.target.closest('[data-drop]');
  if (!zone || !dragIds) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  $$('.is-over', board).forEach((z) => z !== zone && z.classList.remove('is-over'));
  zone.classList.add('is-over');
});
board.addEventListener('dragleave', (e) => {
  const zone = e.target.closest('[data-drop]');
  if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('is-over');
});
board.addEventListener('drop', (e) => {
  const zone = e.target.closest('[data-drop]');
  if (!zone || !dragIds) return;
  e.preventDefault();
  const ids = dragIds;
  dragIds = null;
  setStatuses(ids, zone.dataset.drop);
});
board.addEventListener('dragend', () => {
  dragIds = null;
  $$('.is-dragging, .is-over', board).forEach((x) => x.classList.remove('is-dragging', 'is-over'));
});

// ---------------------------------------------------------------- keyboard (desktop)

const help = $('[data-help]');
$('[data-help-open]').addEventListener('click', () => help.showModal());
help.addEventListener('click', (e) => { if (e.target === help || e.target.closest('[data-help-close]')) help.close(); });

const visibleRows = () => $$('[data-rows] .row, [data-cards] .row, [data-board] .row').filter((r) => r.offsetParent !== null);

function focusRow(r) {
  if (!r) return;
  $$('.row[tabindex="0"]').forEach((x) => (x.tabIndex = -1));
  r.tabIndex = 0;
  r.focus();
  r.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  state.lastRowId = r.dataset.id;
}

function moveFocus(row, key) {
  if (row?.classList.contains('kcard') && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    const cols = $$('[data-board] .kcol__body').filter((c) => $('.kcard', c));
    const col = row.closest('.kcol__body');
    const ci = cols.indexOf(col);
    const i = $$('.kcard', col).indexOf(row);
    const next = cols[ci + (key === 'ArrowRight' ? 1 : -1)];
    if (next) { const cards = $$('.kcard', next); focusRow(cards[Math.min(i, cards.length - 1)]); }
    return;
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') return;
  if (row?.classList.contains('kcard')) {
    const cards = $$('.kcard', row.closest('.kcol__body'));
    const i = cards.indexOf(row);
    return focusRow(cards[Math.max(0, Math.min(cards.length - 1, i + (key === 'ArrowDown' ? 1 : -1)))]);
  }
  const rows = visibleRows();
  if (!row) return focusRow(rows[0]);
  const i = rows.indexOf(row);
  focusRow(rows[Math.max(0, Math.min(rows.length - 1, i + (key === 'ArrowDown' ? 1 : -1)))]);
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.altKey || gateOpen() || !state.orders) return;
  if (panel.open || help.open || !menu.hidden) return;
  const t = e.target;
  if (t.closest?.('input:not([data-sel]), textarea, select, [contenteditable="true"]')) return;
  if (currentView() !== 'list') return;
  const row = t.closest?.('.row') || null;
  const k = e.key;
  if (k === '?') { e.preventDefault(); help.showModal(); return; }
  if (e.ctrlKey || e.metaKey) return;
  if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(k)) { e.preventDefault(); moveFocus(row, k); return; }
  if (k === ' ' && row) { e.preventDefault(); toggleSel(row.dataset.id); return; }
  if (k === 'Enter' && row && t === row) { e.preventDefault(); openPanel(row.dataset.id); return; }
  if (/^[1-9]$/.test(k)) {
    const status = KEY_STATUSES[Number(k) - 1];
    const ids = sel.size ? [...sel] : row ? [row.dataset.id] : [];
    if (status && ids.length) { e.preventDefault(); setStatuses(ids, status); }
    return;
  }
  if (k === 'Escape' && sel.size) { e.preventDefault(); clearSel(); }
});

// ---------------------------------------------------------------- status changes: instant, queued, batched

/**
 * Changes the status of these orders at once on screen; the save goes in the queue.
 * auto: false for an Undo (moving an order back must not send it to Ameex).
 */
function setStatuses(ids, status, { undoable = true, auto = true } = {}) {
  const changes = {};
  ids.forEach((id) => { const o = find(id); if (o && o.status !== status) changes[id] = status; });
  applyChanges(changes, undoable, { auto });
}

function applyChanges(changes, undoable, { auto = true } = {}) {
  const ids = Object.keys(changes);
  if (!ids.length) return;
  const before = {};
  const now = new Date().toISOString();
  ids.forEach((id) => {
    const o = find(id);
    before[id] = o.status;
    Object.assign(o, { status: changes[id], statusBy: state.user.email, statusAt: now });
    if (changes[id] !== state.auto.stage) o.autoQueued = '';
    if (changes[id] !== 'Courier failed') o.courierFailure = '';
    failed.delete(id);
    queue.set(id, changes[id]);
    if (auto) quietIds.delete(id); else quietIds.add(id);
  });
  // Moved out of the trigger stage by hand during the Undo window: not sent.
  autosend.drop(ids.filter((id) => changes[id] !== state.auto.stage));
  // Orders entering the trigger stage go to Ameex after the 10-second Undo window.
  const toSend = auto ? autoSendIds(changes, before, find, state.auto) : [];
  const move = toSend.length ? autosend.schedule(toSend) : null;
  renderAll();
  refocusAfterRender();
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 350); // keys pressed in a row go in one call
  const undo = () => { if (move) autosend.undo(move.key); applyChanges(before, false, { auto: false }); };
  if (move) return autoToast(move, undo);
  if (!undoable) return;
  const label = ids.length === 1 ? `${ids[0]} → ${changes[ids[0]]}` : `${ids.length} orders → ${changes[ids[0]]}`;
  const one = ids.length === 1 && find(ids[0]);
  if (one && changes[one.id] === 'Shipped' && !one.tracking && panel.open && panelFor === one.id) {
    toast(`${label}. Add the tracking number.`, { undo });
    $('[data-tracking]', panel)?.focus();
  } else {
    toast(label, { undo });
  }
}

// ---------------------------------------------------------------- auto-send to Ameex
// With ameex_auto_send on, orders moved into the trigger stage (status change,
// drag, "Move to", "Advance received") wait 10 seconds (Undo), then go to the
// server 20 a call (op ameexAuto). The server checks each one again under its
// lock (still in the stage, no Tracking): nothing is ever sent twice.

/** "Sending 3 orders to Ameex in 10 s · Undo", counting down. */
function autoToast(move, undo) {
  const n = move.ids.length;
  const text = () => `Sending ${n === 1 ? move.ids[0] : `${n} orders`} to Ameex in ${autosend.secondsLeft(move.key)} s`;
  let last = false;
  const tick = () => {
    if (autosend.secondsLeft(move.key)) return text();
    if (last) return null;
    last = true;
    return `Sending ${n === 1 ? move.ids[0] : `${n} orders`} to Ameex…`;
  };
  toast(text(), { undo, ms: 11_000, tick });
}

const autosend = createAutoSend({
  send: async (ids) => {
    const r = await call('ameexAuto', { ids }, { write: true, timeout: 330_000 });
    applyAuto(r.results || []);
    return r.results || [];
  },
  // Still to send: in the trigger stage (or Courier failed: Retry), no parcel, its move saved.
  eligible: (id) => {
    const o = find(id);
    return !!o && [state.auto.stage, 'Courier failed'].includes(o.status) && !String(o.tracking || '').trim() && !failed.has(id);
  },
  saved: (id) => !queue.has(id) && !inflight.has(id) && !advSaving.has(id),
  onChange: () => { if (!dragIds && state.orders) renderAll(); },
  onDone: ({ results, error }) => {
    if (error) {
      if (error.code !== 'forbidden') toast(`Not sent to Ameex. ${problem(error)}${state.auto.on ? ' The 5-minute check sends them.' : ''}`, { danger: true });
      return;
    }
    const ok = results.filter((x) => x.ok).length;
    const bad = results.filter((x) => x.failed).length;
    const later = results.filter((x) => x.pending).length;
    if (results.some((x) => x.skipped)) load({ quiet: true });
    if (!ok && !bad && !later) return;
    const parts = [ok && `${plural(ok, 'order')} sent to Ameex`, bad && `${bad} refused (Courier failed)`, later && `${later} waiting: Ameex is busy, sent within 5 minutes`].filter(Boolean);
    toast(parts.join(' · '), { danger: bad > 0 });
  },
});

/** The orders the server sent back: on screen at once (a status change still being saved keeps its status). */
function applyAuto(results) {
  results.forEach((x) => {
    const o = x.order && find(x.id);
    if (!o) return;
    const keep = queue.get(o.id) ?? inflight.get(o.id);
    Object.assign(o, x.order);
    o._saved = x.order.status;
    if (keep) o.status = keep;
  });
}

/** Retry (Courier failed) and the Send button (moved in the sheet): now, without the Undo window. */
function sendToAmeexNow(ids) {
  autosend.sendNow(ids);
}

/** Sends everything in the queue as one call; changes made meanwhile wait for the next one. */
async function flush() {
  if (inflight.size || !queue.size) return;
  const batch = [...queue];
  queue.clear();
  batch.forEach(([id, s]) => inflight.set(id, s));
  renderSaveState();
  let results = null;
  let error = null;
  try {
    const r = await call('updateStatuses', { changes: batch.map(([orderId, status]) => (quietIds.has(orderId) ? { orderId, status, noAuto: true } : { orderId, status })) }, { write: true });
    results = r.results || [];
  } catch (err) {
    error = err;
  }
  const byId = new Map((results || []).map((x) => [x.orderId, x]));
  batch.forEach(([id, s]) => {
    inflight.delete(id);
    if (!queue.has(id)) quietIds.delete(id);
    const o = find(id);
    if (!o) return;
    const res = byId.get(id);
    if (res?.ok) {
      const later = queue.get(id);
      Object.assign(o, res.order);
      o._saved = res.order.status;
      if (later) o.status = later; // a newer change is already waiting
    } else if (!queue.has(id)) {
      o.status = o._saved; // back to what the sheet holds
      failed.set(id, s);
    }
  });
  everSaved = true;
  if (error && error.code !== 'forbidden') toast(`Not saved. ${problem(error)}`, { danger: true });
  else if (results?.some((x) => !x.ok)) toast(`${results.filter((x) => !x.ok).length} not saved: not found in the sheet.`, { danger: true });
  renderAll();
  refocusAfterRender();
  if (queue.size) flush();
}

function retry(id) {
  const s = failed.get(id);
  if (!s) return;
  failed.delete(id);
  setStatuses([id], s, { undoable: false });
}

const unsaved = () => queue.size + inflight.size > 0;

function renderSaveState() {
  const el = $('[data-savestate]');
  const saving = queue.size + inflight.size;
  if (saving) { el.textContent = `Saving ${saving}…`; el.dataset.state = 'saving'; }
  else if (failed.size) { el.textContent = `${failed.size} not saved`; el.dataset.state = 'error'; }
  else if (everSaved) { el.textContent = 'All saved'; el.dataset.state = 'ok'; }
  else { el.textContent = ''; el.dataset.state = ''; }
}

addEventListener('beforeunload', (e) => {
  if (unsaved() || (currentView() === 'settings' && settingsDirty())) { e.preventDefault(); e.returnValue = ''; }
});

/** After a redraw, focus goes back to the row (or its status button) that had it. */
let focusMemo = null;
document.addEventListener('focusin', (e) => {
  const row = e.target.closest?.('.row');
  if (row) focusMemo = { id: row.dataset.id, status: e.target.matches('[data-status-btn]') };
});
function refocusAfterRender() {
  if (!focusMemo || panel.open || !menu.hidden) return;
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return;
  const row = visibleRows().find((r) => r.dataset.id === focusMemo.id);
  if (!row) return;
  (focusMemo.status ? $('[data-status-btn]', row) : row)?.focus({ preventScroll: true });
}

// Background refresh: every 60 s while live updates are connected (a safety
// net), every 15 s when they are not (not set up, offline). Selection, queue
// and typing stay; never during a drag, with the menu open or while typing in the panel.
const refreshEvery = () => (liveConnected() ? 60_000 : 15_000);
let refreshTried = 0;
setInterval(() => {
  if (document.visibilityState !== 'visible' || !state.orders || !valid() || dragIds || !menu.hidden || state.loading || liveTyping()) return;
  if (Date.now() - Math.max(state.loadedAt, refreshTried) < refreshEvery()) return;
  refreshTried = Date.now();
  load({ quiet: true });
}, 1_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.orders || !valid()) return;
  if (Date.now() - state.loadedAt > refreshEvery()) load({ quiet: true });
});

// ---------------------------------------------------------------- status menu (rows, cards, bulk bar)

const menu = $('[data-menu]');
let menuFor = null; // { ids, button }

function openMenu(button, ids) {
  if (!ids.length) return;
  closeMenu();
  menuFor = { ids, button };
  const current = ids.length === 1 ? find(ids[0])?.status : '';
  menu.innerHTML = state.statuses.map((s) => {
    const k = KEY_STATUSES.indexOf(s);
    return `<button type="button" role="option" class="menu__opt" data-tone="${TONE[s] || 'off'}" data-value="${esc(s)}" aria-selected="${s === current}" tabindex="-1"><i aria-hidden="true"></i><span>${esc(s)}</span>${k >= 0 ? `<kbd>${k + 1}</kbd>` : '<kbd class="kbd--none" aria-hidden="true"></kbd>'}</button>`;
  }).join('');
  menu.setAttribute('aria-label', ids.length > 1 ? `Move ${ids.length} orders to` : 'Change status');
  menu.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  if (phone()) {
    menu.removeAttribute('style');
    menu.classList.add('menu--sheet');
  } else {
    menu.classList.remove('menu--sheet');
    const r = button.getBoundingClientRect();
    const h = menu.offsetHeight;
    const below = r.bottom + 6 + h < innerHeight;
    menu.style.left = `${Math.max(12, Math.min(r.left, innerWidth - menu.offsetWidth - 12))}px`;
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
  const { ids } = menuFor;
  closeMenu({ refocus: true });
  setStatuses(ids, opt.dataset.value);
});
menu.addEventListener('keydown', (e) => {
  const opts = $$('[data-value]', menu);
  const i = opts.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); opts[(i + 1) % opts.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length].focus(); }
  else if (e.key === 'Home') { e.preventDefault(); opts[0].focus(); }
  else if (e.key === 'End') { e.preventDefault(); opts[opts.length - 1].focus(); }
  else if (/^[1-9]$/.test(e.key)) {
    const opt = opts.find((x) => x.dataset.value === KEY_STATUSES[Number(e.key) - 1]);
    if (opt) { e.preventDefault(); opt.click(); }
  }
  else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu({ refocus: true }); }
});
document.addEventListener('pointerdown', (e) => {
  if (menuFor && !menu.contains(e.target) && !menuFor.button.contains(e.target)) closeMenu();
});
addEventListener('resize', () => closeMenu());
addEventListener('scroll', () => { if (menuFor && !menu.classList.contains('menu--sheet')) closeMenu(); }, { passive: true });

// ---------------------------------------------------------------- WhatsApp and the advance

/** A WhatsApp button was used (the link opens WhatsApp by itself). */
function onWhatsApp(o, kind) {
  if (!o || kind !== 'New') return;
  o.waSent = new Date().toISOString(); // ✓ at once
  renderAll();
  call('whatsappSent', { id: o.id }, { write: true })
    .then((r) => { const s = o.status; Object.assign(o, r.order); o.status = s; renderAll(); })
    .catch((err) => { if (err.code !== 'forbidden') toast(`"WhatsApp sent" not saved. ${problem(err)}`, { danger: true }); });
  if (['New', 'No answer'].includes(o.status)) {
    toast(`Sent to ${o.name.split(/\s+/)[0] || o.id}? Move ${o.id} to:`, {
      actions: [
        { label: 'Awaiting advance', fn: () => setStatuses([o.id], 'Awaiting advance') },
        { label: 'No answer', fn: () => setStatuses([o.id], 'No answer') },
        { label: 'Confirmed', fn: () => setStatuses([o.id], 'Confirmed') },
      ],
      ms: 12000,
    });
  }
}

/** One tap: the advance arrived. Ticks it and moves the order on to Confirmed. */
async function advanceReceived(o) {
  if (!o || o.advancePaid) return;
  const before = { advancePaid: o.advancePaid, advanceAmount: o.advanceAmount, advanceDate: o.advanceDate, status: o.status };
  const moves = ['New', 'No answer', 'Awaiting advance'].includes(o.status) && !queue.has(o.id) && !inflight.has(o.id);
  Object.assign(o, { advancePaid: true, advanceAmount: advanceOf(o, state.advance.amount), advanceDate: new Date().toISOString() }, moves ? { status: 'Confirmed' } : {});
  // It moves to Confirmed: with auto-send on, it goes to Ameex after the Undo window.
  const toSend = moves ? autoSendIds({ [o.id]: 'Confirmed' }, { [o.id]: before.status }, find, state.auto) : [];
  const move = toSend.length ? autosend.schedule(toSend) : null;
  advSaving.add(o.id);
  renderAll();
  try {
    const r = await call('advanceReceived', { id: o.id }, { write: true });
    const keep = queue.get(o.id) ?? inflight.get(o.id);
    Object.assign(o, r.order);
    o._saved = r.order.status;
    if (keep) o.status = keep;
    // Undo: the order goes back to where it was (the advance stays received) and is not sent.
    if (move) autoToast(move, () => { autosend.undo(move.key); setStatuses([o.id], before.status, { undoable: false, auto: false }); });
    else toast(`${o.id}: advance of ${mad(o.advanceAmount)} received${moves ? ' · Confirmed' : ''}`);
  } catch (err) {
    Object.assign(o, before);
    if (move) autosend.undo(move.key);
    if (err.code !== 'forbidden') toast(`Advance not saved. ${problem(err)}`, { danger: true });
  } finally {
    advSaving.delete(o.id);
  }
  renderAll();
}

// ---------------------------------------------------------------- one order: side panel

const panel = $('[data-panel]');
let panelFor = '';

function openPanel(id, { push = true } = {}) {
  const o = find(id);
  if (!o) {
    toast(`Order ${id} is not in the list. It may be newer: refresh.`);
    if (!push) { const url = new URL(location.href); url.searchParams.delete('id'); history.replaceState({}, '', url); }
    return;
  }
  closeMenu();
  if (push && currentId() !== id) {
    const url = new URL(location.href);
    url.searchParams.set('id', id);
    // From the list: a new history entry (Back closes the panel). From a link inside the panel: replace it.
    if (panel.open) history.replaceState({ panel: true }, '', url);
    else { history.pushState({ panel: true }, '', url); state.panelPushed = true; }
  }
  document.title = `${id} · Postry admin`;
  state.lastRowId = id;
  if (panelFor !== id) state.confirmMerge = null;
  renderPanel(o);
  if (!panel.open) panel.showModal();
  $('[data-close]', panel).focus();
  loadUploads(o);
}

/** Closes the panel, after asking if there are unsaved edits. */
function closePanel({ fromHistory = false } = {}) {
  if (!fromHistory && dirty() && !confirm('Close without saving your changes to this order?')) return;
  panelFor = '';
  state.confirmMerge = null;
  state.amx = null;
  state.fix = null;
  parkToast();
  if (panel.open) panel.close();
  if (!fromHistory) {
    if (state.panelPushed) { state.panelPushed = false; history.back(); }
    else { const url = new URL(location.href); url.searchParams.delete('id'); history.replaceState({}, '', url); }
  }
  renderAll();
  const row = visibleRows().find((r) => r.dataset.id === state.lastRowId);
  if (row) focusRow(row);
}

panel.addEventListener('cancel', (e) => { e.preventDefault(); closePanel(); }); // Esc
panel.addEventListener('click', (e) => {
  if (e.target === panel) return closePanel(); // the dimmed backdrop
  if (e.target.closest('[data-close]')) return closePanel();
  const o = find(panelFor);
  if (!o) return;
  const ref = e.target.closest('[data-ref]');
  if (ref) { e.preventDefault(); return openPanel(ref.dataset.ref); }
  const s = e.target.closest('[data-set]');
  if (s) return setStatuses([o.id], s.dataset.set);
  const wa = e.target.closest('[data-wa]');
  if (wa) return onWhatsApp(o, wa.dataset.wa);
  if (e.target.closest('[data-adv]')) return advanceReceived(o);
  if (e.target.closest('[data-adv-undo]')) return saveFields(o, { advancePaid: false }, 'Advance unticked');
  const cp = e.target.closest('[data-copy]');
  if (cp) return copyName(cp);
  if (onGiftClick(e, o)) return;
  if (e.target.closest('[data-dl-all]')) return downloadAll(o);
  if (e.target.closest('[data-test]')) return saveFields(o, { test: !o.test }, o.test ? 'No longer a test order' : 'Marked as test');
  const nd = e.target.closest('[data-notdup]');
  if (nd) return notDuplicate(o, nd.dataset.notdup);
  const mg = e.target.closest('[data-merge]');
  if (mg) { state.confirmMerge = { id: o.id, into: mg.dataset.merge }; refreshPanel(o); return $('[data-merge-yes]', panel)?.focus(); }
  if (e.target.closest('[data-merge-no]')) { state.confirmMerge = null; return refreshPanel(o); }
  if (e.target.closest('[data-merge-yes]')) return merge(o, state.confirmMerge.into);
  if (e.target.closest('[data-cancel-order]')) return setStatuses([o.id], 'Cancelled');
  if (e.target.closest('[data-amx-open]')) return openAmeex(o);
  if (e.target.closest('[data-amx-cancel]')) { state.amx = null; refreshPanel(o); return $('[data-amx-open]', panel)?.focus(); }
  if (e.target.closest('[data-amx-refresh]')) return refreshAmeex(o);
  if (e.target.closest('[data-auto-send], [data-auto-retry]')) return sendToAmeexNow([o.id]);
  const quick = e.target.closest('[data-cb-quick]');
  if (quick) {
    const q = quick.dataset.cbQuick;
    const d = q === 'tomorrow' ? new Date(new Date().setHours(24 + 10, 0, 0, 0)) : new Date(Date.now() + Number(q) * 60000);
    return saveFields(o, { callBack: d.toISOString() }, `Call back ${callTime(d.toISOString())}`);
  }
  if (e.target.closest('[data-cb-clear]')) return saveFields(o, { callBack: '' }, 'Call-back time cleared');
  if (e.target.closest('[data-recalc]')) {
    if (!confirm('Recalculate this order’s costs with today’s Settings? Its frozen costs are replaced.')) return;
    return ownerCost(o, 'recalcCost', {}, 'Costs recalculated with today’s Settings');
  }
  const fr = e.target.closest('[data-frame-reused]');
  if (fr) return ownerCost(o, 'frameReused', { on: fr.checked }, fr.checked ? 'Frame cost removed (reused)' : 'Frame cost counted again');
  const next = e.target.closest('[data-next]');
  if (next) return setStatuses([o.id], next.dataset.next);
});

/** Owner only: the order's revenue, costs and profit (frozen once Delivered or Returned). Staff orders carry no money field. */
function profitBox(o) {
  const m = o.money;
  const p = m.parts;
  const final = o.status === 'Delivered' || o.status === 'Returned';
  const line = (label, v, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><dt>${label}</dt><dd class="num">${v}</dd></div>`;
  const minus = (v) => (v ? `−${money2(v)}` : money2(0));
  const note = m.expected ? 'expected, if delivered' : m.frozen ? `costs frozen ${esc(when(m.frozenAt))}` : 'today’s costs';
  return `<div class="pbox">
    <p class="pbox__t"><span>Profit <span class="owner-tag">owner</span></span><span class="sub">${note}</span></p>
    <dl class="sums sums--sm">
      ${line(o.status === 'Returned' ? 'Revenue (advance kept)' : o.test ? 'Revenue (test order)' : o.status === 'Cancelled' ? 'Revenue (cancelled)' : 'Revenue', money2(m.revenue))}
      ${line('Printing', minus(p.print))}
      ${line(`Frames${m.frameReused ? ' (reused)' : ''}`, minus(p.frame))}
      ${line('Packaging', minus(p.packaging))}
      ${line(`Shipping${o.status === 'Returned' ? ' (returns cost 0)' : ''}`, minus(p.shipping))}
      ${m.profit === null
        ? `<div class="sums__total"><dt>Profit</dt><dd><span class="flag" title="Set them in Settings ▸ Costs">Costs missing: ${esc(m.missing.join(', '))}</span></dd></div>`
        : line('Profit <span class="sub">before ads</span>', signedMoney(m.profit), `sums__total${m.profit < 0 ? ' bad' : ''}`)}
    </dl>
    ${o.status === 'Returned' ? `<label class="check check--sm"><input type="checkbox" data-frame-reused ${m.frameReused ? 'checked' : ''} />Frame reused (back in stock)</label>` : ''}
    ${final ? '<button class="btn btn--ghost btn--sm" type="button" data-recalc>Recalculate with today’s costs</button>' : ''}
  </div>`;
}

async function ownerCost(o, op, extra, done) {
  try {
    const r = await call(op, { id: o.id, ...extra }, { write: true });
    const s = o.status;
    Object.assign(o, r.order);
    o.status = s;
    refreshProfit();
    refreshAnalytics();
    renderAll();
    toast(done);
  } catch (err) {
    toast(`Not saved. ${problem(err)}`, { danger: true });
    renderAll();
  }
}

function thumb(l) {
  if (l.type === 'iris') return `<span class="thumb thumb--iris">${svg('eye', 20)}</span>`;
  const src = thumbOf(l);
  if (src) return `<img class="thumb" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`;
  return `<span class="thumb thumb--design">${svg('image', 20)}</span>`;
}

function renderPanel(o) {
  parkToast();
  panelFor = o.id;
  const owner = state.user?.role === 'owner';
  const dup = o.flags?.find((f) => f.type === 'duplicate');
  const testLike = o.flags?.some((f) => f.type === 'test-like');
  const kind = templateFor(o.status);
  const lang = LANG_NAME[o.lang] || 'French';
  const log = o.log ? o.log.split('\n').reverse() : [];
  const lines = o.lines || [];
  const extras = String(o.items || '').split('\n').filter((l) => /^(Discount|Delivery):/.test(l.trim()));
  const adv = advanceOf(o, state.advance.amount);
  const rest = remainingOf(o, state.advance.amount);
  const noAdvance = !o.advancePaid && !(Number(state.advance.amount) > 0); // Settings advance 0: nothing to tick
  const cm = state.confirmMerge && state.confirmMerge.id === o.id ? state.confirmMerge : null;
  const offerNext = o.waSent && ['New', 'No answer'].includes(o.status);
  const hist = historyOf(o, custHistory);

  panel.innerHTML = `
  <header class="p-head">
    <div class="p-head__main">
      <p class="sub num">${esc(o.id)} · placed ${esc(when(o.date))}</p>
      <h2 class="p-title" id="panel-title" dir="auto" title="${esc(o.name)}">${esc(o.name)}</h2>
      <div class="p-pills">${pill(o.status)}${saveMark(o)}${o.test ? '<span class="badge badge--test">Test</span>' : ''}${paidByAmeex(o) ? PAID_BADGE : ''}${o.waSent ? `<span class="badge badge--ok">${svg('check', 12)} WhatsApp sent ${esc(when(o.waSent))}</span>` : ''}<span class="p-total num">${mad(o.total)}</span></div>
    </div>
    <button class="iconbtn" type="button" data-close aria-label="Close">${svg('close')}</button>
  </header>

  <div class="p-body">
    ${o.mergedInto ? `<div class="notice"><p><b>Merged into <a href="?id=${encodeURIComponent(o.mergedInto)}" data-ref="${esc(o.mergedInto)}" class="num">${esc(o.mergedInto)}</a>.</b> Its items are in that order now.</p></div>` : ''}
    ${(dup || testLike || o.test) ? `<div class="notice">
      ${o.test ? '<p><b>Marked as test.</b> Left out of the counts and totals.</p>' : ''}
      ${testLike ? '<p><b>Looks like a test:</b> the name or address contains “test”.</p>' : ''}
      ${dup ? `<p><b>Possible duplicate of</b> ${dup.refs.map((r) => `<a href="?id=${encodeURIComponent(r)}" data-ref="${esc(r)}" class="num">${esc(r)}</a>`).join(', ')}: same phone within 7 days, or same name and city within 24 h.</p>
        ${cm ? `<div class="confirm" role="group" aria-label="Confirm merge">
          <p><b>Merge <span class="nowrap">${esc(o.id)}</span> into <span class="nowrap">${esc(cm.into)}</span>?</b> Its items join <span class="nowrap">${esc(cm.into)}</span>, the total is recalculated with your prices, and <span class="nowrap">${esc(o.id)}</span> becomes Cancelled.</p>
          <div class="confirm__acts"><button class="btn btn--gold btn--sm" type="button" data-merge-yes>Merge</button><button class="btn btn--ghost btn--sm" type="button" data-merge-no>Keep both</button></div>
        </div>` : `<div class="notice__acts">
          ${owner ? dup.refs.map((r) => `<button class="btn btn--gold btn--sm" type="button" data-merge="${esc(r)}">Merge into ${esc(r)}</button>`).join('') : ''}
          ${dup.refs.map((r) => `<button class="btn btn--ghost btn--sm" type="button" data-notdup="${esc(r)}">Not a duplicate${dup.refs.length > 1 ? ` of ${esc(r)}` : ''}</button>`).join('')}
          ${o.status !== 'Cancelled' ? '<button class="btn btn--ghost btn--sm" type="button" data-cancel-order>Cancel this order</button>' : ''}
        </div>`}` : ''}
      ${owner && !dup ? `<button class="btn btn--ghost btn--sm" type="button" data-test>${o.test ? 'Not a test' : 'Mark as test'}</button>` : ''}
    </div>` : ''}

    <section class="sec">
      <h3 class="sec__t">Status</h3>
      <div class="sgrid">
        ${state.statuses.map((s) => { const k = KEY_STATUSES.indexOf(s); return `<button type="button" class="sbtn" data-set="${esc(s)}" data-tone="${TONE[s] || 'off'}" aria-pressed="${s === o.status}"><i aria-hidden="true"></i><span>${esc(s)}</span>${k >= 0 ? `<kbd>${k + 1}</kbd>` : ''}</button>`; }).join('')}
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
        ${hist ? `<div><dt>History</dt><dd class="${historyBad(hist) ? 'hist--bad' : ''}">${esc(historyText(hist))}</dd></div>` : ''}
      </dl>
      ${o.status === 'No answer' || o.callBack ? callBackHtml(o) : ''}
    </section>

    <section class="sec">
      <h3 class="sec__t">Items</h3>
      <div data-items>${itemsHtml(o)}</div>
      <dl class="sums">
        ${extras.map((x) => { const [k, ...v] = x.split(':'); return `<div><dt>${esc(k)}</dt><dd class="num">${esc(v.join(':').trim())}</dd></div>`; }).join('')}
        <div class="sums__total"><dt>Total</dt><dd class="num">${mad(o.total)}</dd></div>
      </dl>
      ${o.money ? profitBox(o) : ''}
      ${o.files ? `<a class="btn btn--ghost btn--block" href="${esc(o.files)}" target="_blank" rel="noopener noreferrer">${svg('drive', 16)}Design files (Drive)</a>` : ''}
    </section>

    <section class="sec">
      <h3 class="sec__t">Payment <span class="sec__hint">${noAdvance ? 'all on delivery' : 'advance by transfer, rest on delivery'}</span></h3>
      ${o.advancePaid
        ? `<p class="adv">${svg('check', 16)} <span><b>${mad(o.advanceAmount)}</b> received ${esc(when(o.advanceDate))}</span> <button type="button" class="linkbtn" data-adv-undo>Undo</button></p>`
        : noAdvance ? '<p class="sub">No advance asked: the advance amount in Settings is 0.</p>'
        : `<button class="btn btn--gold btn--block" type="button" data-adv>${svg('cash', 16)}Advance received (${mad(adv)})</button>`}
      <dl class="sums">
        <div><dt>Order total</dt><dd class="num">${mad(o.total)}</dd></div>
        ${noAdvance ? '' : `<div><dt>Advance${o.advancePaid ? ' (received)' : ' (expected)'}</dt><dd class="num">${mad(adv)}</dd></div>`}
        <div class="sums__total"><dt>To collect on delivery</dt><dd class="num">${mad(rest)}</dd></div>
      </dl>
    </section>

    <section class="sec">
      <h3 class="sec__t">Messages <span class="sec__hint">WhatsApp · Darija + French</span></h3>
      ${kind === 'New' && !String(state.advance.info || '').trim() ? '<p class="sub">No payment details in Settings yet: the message tells the customer you will send them in your next message.</p>' : ''}
      ${offerNext ? `<div class="next"><span>Confirmation sent ${esc(when(o.waSent))}. Move to:</span>
        <button class="btn btn--ghost btn--sm" type="button" data-next="Awaiting advance">Awaiting advance</button>
        <button class="btn btn--ghost btn--sm" type="button" data-next="No answer">No answer</button>
        <button class="btn btn--ghost btn--sm" type="button" data-next="Confirmed">Confirmed</button></div>` : ''}
      <details class="wa-more">
        <summary>All messages</summary>
        <div class="wa-list">
          ${['New', 'Shipped', 'Delivered'].map((k) => `<a class="wa${k === kind ? ' wa--now' : ''}" href="${esc(waLink(o.phone, renderTemplate(state.messages[k], o, msgVars())))}" target="_blank" rel="noopener noreferrer" data-wa="${k}">
            <span class="wa__label">${WA_LABEL[k]}${k === kind ? ' <span class="wa__now">for this status</span>' : ''}</span>
            <span class="wa__text" dir="auto">${esc(renderTemplate(state.messages[k], o, msgVars()))}</span></a>`).join('')}
        </div>
      </details>
    </section>

    ${ameexHtml(o)}

    <section class="sec">
      <h3 class="sec__t">Delivery and notes</h3>
      <form class="form" data-save novalidate>
        <div class="duo">
          <label class="lbl"><span>Courier</span><input class="input" name="courier" value="${esc(o.courier)}" autocomplete="off" /></label>
          <label class="lbl"><span>Tracking number</span><input class="input" name="tracking" value="${esc(o.tracking)}" autocomplete="off" autocapitalize="characters" spellcheck="false" data-tracking /></label>
        </div>
        <label class="lbl"><span>Admin notes <small>team only</small></span><textarea class="input" name="adminNotes" rows="3" dir="auto">${esc(o.adminNotes)}</textarea></label>
        <button class="btn btn--gold btn--block" type="submit" data-save-btn disabled>Save</button>
      </form>
    </section>

    ${o.notes || o.source ? `<section class="sec">
      ${o.notes ? `<h3 class="sec__t">Customer notes</h3><p class="pre" dir="auto">${esc(o.notes)}</p>` : ''}
      ${o.source ? `<h3 class="sec__t">Source</h3><p class="sub">${esc(o.source)}</p>` : ''}
    </section>` : ''}

    <section class="sec">
      <h3 class="sec__t">Status history</h3>
      ${log.length ? `<ol class="log" role="list">${log.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>` : '<p class="sub">No status changes yet.</p>'}
    </section>
  </div>

  <footer class="p-foot">
    ${waButton(o, { label: WA_LABEL[kind] })}
    <a class="btn btn--ghost" href="${esc(telLink(o.phone))}">${svg('call', 16)}Call</a>
  </footer>`;

  if (!$('[data-toast]').hidden) panel.appendChild($('[data-toast]'));
  const form = $('[data-save]', panel);
  const saveBtn = $('[data-save-btn]', form);
  form.addEventListener('input', () => (saveBtn.disabled = !dirty()));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (dirty()) saveFields(o, formValues(form), 'Saved');
  });
  bindAmeexForm(o);
  $('[data-cb-form]', panel)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = e.target.at.value;
    if (!v) return;
    saveFields(o, { callBack: new Date(v).toISOString() }, `Call back ${callTime(new Date(v).toISOString())}`);
  });
  $('[data-fix-form]', panel)?.addEventListener('submit', (e) => { e.preventDefault(); fixAndRetry(o, e.target); });
  if (o.status === 'Courier failed' && !String(o.tracking || '').trim() && state.fix?.id !== o.id) loadFix(o);
}

// ---------------------------------------------------------------- call back (No answer)

const localInput = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function callBackHtml(o) {
  const st = callBackState(o);
  return `<form class="cbk" data-cb-form>
    <p class="cbk__now">${o.callBack ? `<span class="badge badge--call" data-due="${st}">${svg('call', 11)}Call back ${esc(callTime(o.callBack))}${st === 'due' ? ' · now' : ''}</span>` : '<span class="sub">No call-back time yet</span>'}</p>
    <div class="cbk__row">
      <label class="lbl cbk__at"><span>Call back at</span><input class="input" type="datetime-local" name="at" value="${esc(o.callBack ? localInput(o.callBack) : '')}" /></label>
      <button class="btn btn--gold btn--sm" type="submit">Save</button>
    </div>
    <div class="cbk__quick" role="group" aria-label="Quick times">
      <button type="button" class="btn btn--ghost btn--sm" data-cb-quick="60">In 1 h</button>
      <button type="button" class="btn btn--ghost btn--sm" data-cb-quick="180">In 3 h</button>
      <button type="button" class="btn btn--ghost btn--sm" data-cb-quick="tomorrow">Tomorrow 10:00</button>
      ${o.callBack ? '<button type="button" class="linkbtn" data-cb-clear>Clear</button>' : ''}
    </div>
  </form>`;
}

// ---------------------------------------------------------------- Courier failed: fix, then Retry

/** The Ameex cities for the fix form (op ameexPrepare), once per order opened. */
async function loadFix(o) {
  state.fix = { id: o.id, loading: true };
  try {
    const r = await call('ameexPrepare', { id: o.id });
    if (state.fix?.id !== o.id) return;
    state.fix = { id: o.id, cities: r.cities || [], cityId: r.cityId || '' };
  } catch (err) {
    if (state.fix?.id !== o.id) return;
    state.fix = { id: o.id, error: err.code === 'forbidden' ? '' : problem(err) };
  }
  refreshPanel(find(o.id));
}

function fixHtml(o) {
  const f = state.fix && state.fix.id === o.id ? state.fix : { loading: true };
  const options = (f.cities || []).map((c) => `<option value="${esc(c.id)}"${c.id === (o.ameexCityId || f.cityId) ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  const busy = autosend.stateOf(o.id);
  return `<section class="sec sec--fail" data-amx aria-labelledby="amx-t">
    <h3 class="sec__t" id="amx-t">Ameex <span class="sec__hint">not sent</span></h3>
    <p class="amx__fail" role="alert">${svg('alert', 16)}<span><b>${esc(o.courierFailure || 'Ameex did not take this parcel.')}</b></span></p>
    <p class="sub">Fix what is wrong, then Retry. Or drag the card back to ${esc(state.auto.stage)}.</p>
    <form class="form" data-fix-form novalidate>
      <div class="duo">
        <label class="lbl"><span>Phone</span><input class="input num" name="phone" value="${esc(o.phone)}" inputmode="tel" autocomplete="off" /></label>
        <label class="lbl"><span>City at Ameex <small>${esc(o.city)}</small></span>
          ${f.loading ? '<span class="sub">Loading the cities…</span>' : f.error ? `<span class="amx__err">${esc(f.error)}</span>` : `<select class="input" name="cityId"><option value="">Choose the city…</option>${options}</select>`}</label>
      </div>
      <label class="lbl"><span>Address</span><textarea class="input amx__addr" name="address" rows="2" dir="auto">${esc(o.address)}</textarea></label>
      <p class="amx__err" data-fix-err role="alert"></p>
      <div class="confirm__acts">
        <button class="btn btn--gold" type="submit" data-fix-send${busy ? ' disabled' : ''}>${busy ? '<span class="saving" aria-hidden="true"></span>Sending…' : `${svg('refresh', 16)}Save and retry`}</button>
        <button class="btn btn--ghost" type="button" data-amx-open>Send by hand…</button>
      </div>
    </form>
  </section>`;
}

/** Saves what changed (phone, address, Ameex city), then sends it again. */
async function fixAndRetry(o, form) {
  const err = $('[data-fix-err]', form);
  const ch = {};
  const phone = form.phone.value.trim();
  const address = form.address.value.trim();
  const cityId = form.cityId?.value ?? '';
  if (phone !== o.phone) ch.phone = phone;
  if (address !== o.address) ch.address = address;
  if (form.cityId && cityId && cityId !== o.ameexCityId) ch.ameexCityId = cityId;
  const btn = $('[data-fix-send]', form);
  btn.disabled = true;
  try {
    if (Object.keys(ch).length) {
      const r = await call('update', { id: o.id, ...ch }, { write: true });
      const keep = queue.get(o.id) ?? inflight.get(o.id);
      Object.assign(o, r.order);
      o._saved = r.order.status;
      if (keep) o.status = keep;
    }
    sendToAmeexNow([o.id]);
  } catch (e) {
    btn.disabled = false;
    if (e.code !== 'forbidden') err.textContent = problem(e);
  }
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

/** Re-render the open panel for this order, keeping what is being typed, the scroll and the focus. */
function refreshPanel(o) {
  if (!o || !panel.open || panelFor !== o.id) return;
  const form = $('[data-save]', panel);
  const typed = form && dirty() ? formValues(form) : null;
  const body = $('.p-body', panel);
  const top = body ? body.scrollTop : 0;
  const focusSet = document.activeElement?.dataset?.set;
  const moreOpen = $('.wa-more', panel)?.open;
  const amxForm = $('[data-amx-form]', panel);
  const amxFocus = amxForm && amxForm.contains(document.activeElement) ? document.activeElement.name : '';
  const amxZero = !!amxForm?.confirmZero?.checked;
  renderPanel(o);
  $('.p-body', panel).scrollTop = top;
  if (moreOpen) $('.wa-more', panel).open = true;
  if (typed) {
    const f = $('[data-save]', panel);
    Object.entries(typed).forEach(([k, v]) => (f[k].value = v));
    $('[data-save-btn]', f).disabled = false;
  }
  if (focusSet) $(`[data-set="${CSS.escape(focusSet)}"]`, panel)?.focus();
  const f2 = $('[data-amx-form]', panel);
  if (f2) {
    f2.confirmZero.checked = amxZero;
    syncAmeexForm(f2);
    if (amxFocus && f2[amxFocus]) f2[amxFocus].focus();
  }
}

async function saveFields(o, fields, done) {
  if (!o) return;
  const btns = $$('button', panel);
  btns.forEach((b) => (b.disabled = true));
  try {
    const r = await call('update', { id: o.id, ...fields }, { write: true });
    const keep = queue.get(o.id) ?? inflight.get(o.id);
    Object.assign(o, r.order);
    o._saved = r.order.status;
    if (keep) o.status = keep;
    renderAll();
    toast(done);
  } catch (err) {
    btns.forEach((b) => (b.disabled = false));
    if (err.code !== 'forbidden') toast(`Not saved. ${problem(err)}`, { danger: true });
  }
}

async function notDuplicate(o, of) {
  try {
    const r = await call('notDuplicate', { id: o.id, of }, { write: true });
    r.orders.forEach((x) => { const t = find(x.id); if (t) { const keep = queue.get(t.id) ?? inflight.get(t.id); Object.assign(t, x); t._saved = x.status; if (keep) t.status = keep; } });
    renderAll();
    toast(`${o.id} and ${of}: not duplicates`);
  } catch (err) {
    if (err.code !== 'forbidden') toast(`Not saved. ${problem(err)}`, { danger: true });
  }
}

async function merge(o, into) {
  const yes = $('[data-merge-yes]', panel);
  if (yes) { yes.disabled = true; yes.textContent = 'Merging…'; }
  try {
    const r = await call('merge', { id: o.id, into }, { write: true });
    r.orders.forEach((x) => { const t = find(x.id); if (t) { Object.assign(t, x); t._saved = x.status; } });
    state.confirmMerge = null;
    openPanel(into);
    renderAll();
    toast(`${o.id} merged into ${into}`);
  } catch (err) {
    state.confirmMerge = null;
    refreshPanel(o);
    if (err.code !== 'forbidden') toast(`Not merged. ${problem(err)}`, { danger: true });
  }
}

// ---------------------------------------------------------------- Ameex (courier)
// "Send to Ameex" on a Confirmed order opens a summary to check and edit
// (op ameexPrepare), then sends it (op ameexSend). The keys never come here:
// every call to Ameex goes through Apps Script. state.amx holds the summary
// being edited, so a redraw of the panel keeps what was typed.

const AMX_FIELDS = ['receiver', 'phone', 'cityId', 'address', 'product', 'comment', 'cod'];
const COD_NOTE = {
  empty: 'Type the amount the courier collects.',
  nan: 'The amount must be a number.',
  negative: 'The amount can’t be negative.',
  zero: 'Nothing to collect: tick the box below to send it like this.',
};

function ameexHtml(o) {
  if (hasAmeexParcel(o)) {
    const color = safeColor(o.courierColor);
    const still = codMismatch(o);
    return `<section class="sec" data-amx aria-labelledby="amx-t">
      <h3 class="sec__t" id="amx-t">Ameex <span class="sec__hint">courier</span></h3>
      <div class="amx__top">
        <span class="amx__code num" title="Parcel code">${esc(o.tracking)}</span>
        ${o.courierStatus ? `<span class="cbadge"${color ? ` style="--c:${color}"` : ''}><i aria-hidden="true"></i>${esc(o.courierStatus)}</span>` : '<span class="cbadge cbadge--none">Waiting for Ameex</span>'}
      </div>
      <dl class="kv">
        <div><dt>Last update</dt><dd>${o.courierAt ? esc(when(o.courierAt)) : '—'}</dd></div>
        <div><dt>COD sent</dt><dd class="num">${o.codAmount === null || o.codAmount === undefined ? '—' : mad(o.codAmount)}</dd></div>
      </dl>
      ${still !== null ? `<p class="amx__warn" role="alert">${svg('alert', 16)}<span>Ameex still has ${fmt.format(still)} DH — update it in Ameex. <span class="sub">This order now comes to ${fmt.format(codFor(o))} DH to collect.</span></span></p>` : ''}
      <button class="btn btn--ghost btn--sm" type="button" data-amx-refresh>${svg('refresh', 15)}Refresh</button>
    </section>`;
  }
  if (!canSendToAmeex(o)) return '';
  const a = state.amx && state.amx.id === o.id ? state.amx : null;
  if (!a && o.status === 'Courier failed') return fixHtml(o);
  if (!a) {
    const chip = autoChip(o);
    return `<section class="sec" data-amx aria-labelledby="amx-t">
      <h3 class="sec__t" id="amx-t">Ameex <span class="sec__hint">${state.auto.on ? `auto-send on: ${esc(state.auto.stage)} orders go by themselves` : 'courier'}</span></h3>
      ${chip ? `<p class="amx__auto">${chip}</p>` : ''}
      <button class="btn btn--gold btn--block" type="button" data-amx-open>${svg('truck', 16)}Send to Ameex</button>
    </section>`;
  }
  if (a.loading || a.error) {
    return `<section class="sec" data-amx aria-labelledby="amx-t" aria-busy="${!!a.loading}">
      <h3 class="sec__t" id="amx-t">Ameex <span class="sec__hint">courier</span></h3>
      ${a.loading ? '<p class="sub">Getting the summary…</p>' : `<p class="amx__err" role="alert">${esc(a.error)}</p>
        <div class="confirm__acts"><button class="btn btn--gold btn--sm" type="button" data-amx-open>Try again</button><button class="btn btn--ghost btn--sm" type="button" data-amx-cancel>Close</button></div>`}
    </section>`;
  }
  const d = a.data;
  const matched = a.cities.find((c) => c.id === a.matchedId);
  const options = a.cities.map((c) => `<option value="${esc(c.id)}"${c.id === d.cityId ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  const adv = o.advancePaid ? Number(o.advanceAmount) || 0 : 0;
  return `<section class="sec sec--amx" data-amx aria-labelledby="amx-t">
    <h3 class="sec__t" id="amx-t">Send to Ameex <span class="amx__mode amx__mode--${a.mode}">${a.mode === 'live' ? 'Live: a real parcel' : 'Sandbox: a test parcel'}</span></h3>
    <form class="form" data-amx-form novalidate>
      <div class="duo">
        <label class="lbl"><span>Receiver</span><input class="input" name="receiver" value="${esc(d.receiver)}" autocomplete="off" dir="auto" required /></label>
        <label class="lbl"><span>Phone</span><input class="input num" name="phone" value="${esc(d.phone)}" inputmode="tel" autocomplete="off" required /></label>
      </div>
      <label class="lbl"><span>City at Ameex <small>${matched ? `matched to “${esc(a.city)}”` : `no match for “${esc(a.city)}”: choose it`}</small></span>
        <select class="input" name="cityId" required${matched ? '' : ' data-amx-nomatch'}><option value="">Choose the city…</option>${options}</select></label>
      <label class="lbl"><span>Address</span><textarea class="input amx__addr" name="address" rows="2" dir="auto" required>${esc(d.address)}</textarea></label>
      <div class="duo">
        <label class="lbl"><span>Product</span><input class="input" name="product" value="${esc(d.product)}" autocomplete="off" /></label>
        <div class="lbl"><span>Order number</span><span class="amx__ro num">${esc(a.orderNum)}</span></div>
      </div>
      <label class="lbl"><span>Comment <small>for the courier</small></span><input class="input" name="comment" value="${esc(d.comment)}" autocomplete="off" dir="auto" /></label>
      <div class="amx__cod">
        <label class="lbl"><span>COD amount <small>DH, collected on delivery</small></span><input class="input num" name="cod" value="${esc(d.cod)}" inputmode="decimal" autocomplete="off" required aria-describedby="amx-cod-note" /></label>
        <p class="sub" id="amx-cod-note" data-amx-codnote>${adv ? `Total ${fmt.format(o.total)} − advance ${fmt.format(adv)} = ${fmt.format(codFor(o))} DH` : `Total ${fmt.format(o.total)} DH, no advance paid`}</p>
      </div>
      <label class="check amx__zero" data-amx-zero hidden><input type="checkbox" name="confirmZero" /><span>Yes, send it with nothing to collect (0 DH)</span></label>
      <p class="amx__err" data-amx-err role="alert"></p>
      <div class="confirm__acts">
        <button class="btn btn--gold" type="submit" data-amx-send>${svg('truck', 16)}Send to Ameex</button>
        <button class="btn btn--ghost" type="button" data-amx-cancel>Cancel</button>
      </div>
    </form>
  </section>`;
}

/** The COD note, the 0 DH box and the Send button follow what is typed. */
function syncAmeexForm(form) {
  const a = state.amx;
  if (!form || !a?.data) return;
  const zeroBox = form.confirmZero;
  const c = checkCod(form.cod.value, { confirmZero: zeroBox.checked });
  $('[data-amx-zero]', form).hidden = !(c.error === 'zero' || (c.ok && c.value === 0));
  const note = $('[data-amx-codnote]', form);
  const o = find(a.id);
  const adv = o?.advancePaid ? Number(o.advanceAmount) || 0 : 0;
  const base = o ? (adv ? `Total ${fmt.format(o.total)} − advance ${fmt.format(adv)} = ${fmt.format(codFor(o))} DH` : `Total ${fmt.format(o.total)} DH, no advance paid`) : '';
  const changed = c.ok && o && c.value !== codFor(o) ? ` · you changed it to ${fmt.format(c.value)} DH` : '';
  note.textContent = c.ok ? base + changed : COD_NOTE[c.error];
  note.classList.toggle('amx__bad', !c.ok && c.error !== 'zero');
  form.cod.setAttribute('aria-invalid', String(!c.ok && c.error !== 'zero'));
  $('[data-amx-send]', form).disabled = !c.ok || !form.cityId.value || !!a.sending;
}

function bindAmeexForm(o) {
  const form = $('[data-amx-form]', panel);
  if (!form) return;
  syncAmeexForm(form);
  form.addEventListener('input', (e) => {
    const name = e.target.name;
    if (AMX_FIELDS.includes(name)) state.amx.data[name] = e.target.value;
    $('[data-amx-err]', form).textContent = '';
    syncAmeexForm(form);
  });
  form.addEventListener('change', () => syncAmeexForm(form));
  form.addEventListener('submit', (e) => { e.preventDefault(); sendAmeex(o, form); });
}

async function openAmeex(o) {
  state.amx = { id: o.id, loading: true };
  refreshPanel(o);
  try {
    const r = await call('ameexPrepare', { id: o.id });
    if (state.amx?.id !== o.id) return; // closed meanwhile
    state.amx = {
      id: o.id, mode: r.mode, city: r.city, orderNum: r.orderNum, cities: r.cities || [], matchedId: r.cityId,
      data: { receiver: r.receiver, phone: r.phone, cityId: r.cityId, address: r.address, product: r.product, comment: r.comment, cod: String(r.cod) },
    };
    refreshPanel(o);
    const form = $('[data-amx-form]', panel);
    (form?.querySelector('[data-amx-nomatch]') || form?.receiver)?.focus();
  } catch (err) {
    if (err.code === 'forbidden') return;
    if (state.amx?.id === o.id) { state.amx = { id: o.id, error: problem(err) }; refreshPanel(o); }
  }
}

async function sendAmeex(o, form) {
  const a = state.amx;
  if (!a?.data || a.sending) return;
  const c = checkCod(form.cod.value, { confirmZero: form.confirmZero.checked });
  const err = $('[data-amx-err]', form);
  if (!c.ok) { err.textContent = PROBLEMS[c.error === 'negative' ? 'ameex-cod-negative' : c.error === 'zero' ? 'ameex-cod-zero' : 'ameex-cod']; return form.cod.focus(); }
  if (!form.cityId.value) { err.textContent = PROBLEMS['ameex-city']; return form.cityId.focus(); }
  a.sending = true;
  const btn = $('[data-amx-send]', form);
  btn.disabled = true;
  btn.lastChild.textContent = 'Sending…';
  try {
    const d = a.data;
    const r = await call('ameexSend', {
      id: o.id, receiver: d.receiver, phone: d.phone, cityId: form.cityId.value, address: d.address, product: d.product, comment: d.comment,
      cod: c.value, confirmZero: c.value === 0 && form.confirmZero.checked,
    }, { write: true, timeout: 60000 });
    const keep = queue.get(o.id) ?? inflight.get(o.id);
    Object.assign(o, r.order);
    o._saved = r.order.status;
    if (keep) o.status = keep;
    state.amx = null;
    renderAll();
    toast(`${o.id} sent to Ameex${r.sandbox ? ' (sandbox)' : ''}: ${r.code}`);
  } catch (e) {
    a.sending = false;
    if (e.code === 'forbidden') return;
    if (e.code === 'ameex-already') { state.amx = null; load({ quiet: true }); toast(problem(e), { danger: true }); return; }
    const f = $('[data-amx-form]', panel);
    if (f) { $('[data-amx-err]', f).textContent = problem(e); btn.lastChild.textContent = 'Send to Ameex'; syncAmeexForm(f); }
  }
}

async function refreshAmeex(o) {
  const btn = $('[data-amx-refresh]', panel);
  if (btn) { btn.disabled = true; btn.classList.add('is-spinning'); }
  try {
    const r = await call('ameexRefresh', { id: o.id });
    const keep = queue.get(o.id) ?? inflight.get(o.id);
    Object.assign(o, r.order);
    o._saved = r.order.status;
    if (keep) o.status = keep;
    renderAll();
    toast(`${o.id}: ${o.courierStatus || 'no status yet'} at Ameex`);
  } catch (err) {
    if (btn) { btn.disabled = false; btn.classList.remove('is-spinning'); }
    if (err.code !== 'forbidden') toast(`Not refreshed. ${problem(err)}`, { danger: true });
  }
}

// ---------------------------------------------------------------- downloads (full quality, through the admin)

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', zip: 'application/zip' };

/** Fetches a file in base64 pieces (op fileChunk / zipChunk) and hands it to the browser. */
async function fetchChunks(op, args, onProgress) {
  const parts = [];
  let offset = 0;
  let name = '';
  let size = 0;
  do {
    const r = await call(op, { ...args, offset }, { timeout: 120000 });
    name = r.name;
    size = r.size;
    const bin = atob(r.data);
    parts.push(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    offset = r.next;
    onProgress?.(Math.min(1, (r.offset + bin.length) / (size || 1)));
  } while (offset !== null && offset !== undefined);
  const ext = name.split('.').pop().toLowerCase();
  return { blob: new Blob(parts, { type: MIME[ext] || 'application/octet-stream' }), name };
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  (panel.open ? panel : document.body).appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

// ---------------------------------------------------------------- print files (order panel)
// Each item links straight to its file in Drive: a catalog poster to its
// product picture (the line's image link), an upload (custom design, Iris) to
// the customer's file, whose id comes from op itemFiles when the panel opens.
// Links are built from the Drive file id alone.

/** `${order}|${index}|${pos}` -> { files:[{id,name}] } | { loading:true } | { error:true }, for this session. */
const uploads = new Map();
const uploadKey = (o, i) => `${o.id}|${i}|${o.lines[i].pos ?? ''}|${o.lines[i].from ?? ''}`;
const uploadsOf = (o) => (i) => uploads.get(uploadKey(o, i))?.files ?? null;

/** Drive file id -> small picture (data URL) of a customer's photo, for this session. The files are private: the server sends them. */
const photoPics = new Map();

/** Asks for the customer's photos of an order (its design and Iris lines, once), then for their small pictures. */
function loadUploads(o) {
  loadGifts(o);
  const todo = (o.lines || []).map((l, i) => i).filter((i) => {
    const got = isUploadLine(o.lines[i]) && uploads.get(uploadKey(o, i));
    return got !== false && (!got || got.error);
  });
  if (!todo.length) return;
  const keep = (i, files) => uploads.set(uploadKey(o, i), { files: (files || []).filter((f) => f.id), listed: (files || []).length });
  todo.forEach((i) => uploads.set(uploadKey(o, i), { loading: true }));
  call('orderPhotos', { id: o.id })
    .then(({ lines }) => {
      todo.forEach((i) => keep(i, lines.find((x) => x.index === i)?.files));
      redrawItems(o);
      return call('orderPhotos', { id: o.id, thumbs: true })
        .then(({ thumbs }) => Object.entries(thumbs || {}).forEach(([id, src]) => photoPics.set(id, src)))
        .catch(() => {}); // the buttons are there all the same
    })
    // An older Apps Script: one line at a time, without pictures.
    .catch(() => Promise.all(todo.map((i) => call('itemFiles', { id: o.id, index: i })
      .then(({ files }) => keep(i, files))
      .catch(() => uploads.set(uploadKey(o, i), { error: true })))))
    .finally(() => redrawItems(o));
}

/** The small picture of a customer's photo, before its buttons. */
const photoPic = (f, what) => (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(photoPics.get(f.id) || '')
  ? `<img class="ifile__pic" src="${photoPics.get(f.id)}" alt="${esc(`Photo: ${what} ${f.label || ''}`.trim())}" />` : '');

/** Redraws the Items list of the open panel only (the rest keeps focus, scroll and typing). */
function redrawItems(o) {
  if (!panel.open || panelFor !== o.id) return;
  const box = $('[data-items]', panel);
  if (box) box.innerHTML = itemsHtml(find(o.id) || o);
}

function fileButtons(o, l, i) {
  const got = uploads.get(isUploadLine(l) ? uploadKey(o, i) : '');
  const files = lineFiles(l, isUploadLine(l) ? got?.files ?? null : undefined);
  if (files === null) {
    return got?.error
      ? `<span class="ifile__none">Could not list the files.</span>${o.files ? `<a class="btn btn--ghost btn--sm" href="${esc(o.files)}" target="_blank" rel="noopener noreferrer">${svg('drive', 15)}Open folder</a>` : ''}`
      : '<span class="ifile__none">Finding the files…</span>';
  }
  if (!files.length) {
    // An older Apps Script lists the uploads without their id: the order folder still has them.
    if (got?.listed && o.files) return `<a class="btn btn--ghost btn--sm" href="${esc(o.files)}" target="_blank" rel="noopener noreferrer">${svg('drive', 15)}Open folder</a>`;
    return '<span class="ifile__none">No file linked</span>';
  }
  const what = `${l.name} ${l.size}`.trim();
  return files.map((f) => `<span class="ifile">${photoPic(f, what)}${f.label ? `<span class="ifile__n">${esc(f.label)}</span>` : ''}` +
    `<a class="btn btn--ghost btn--sm" href="${esc(driveOpenUrl(f.id))}" target="_blank" rel="noopener noreferrer" aria-label="Open file: ${esc(what)} ${esc(f.label)}">${svg('external', 15)}Open file</a>` +
    `<a class="btn btn--ghost btn--sm" href="${esc(driveDownloadUrl(f.id))}" target="_blank" rel="noopener noreferrer" aria-label="Download: ${esc(what)} ${esc(f.label)}">${svg('download', 15)}Download</a></span>`).join('');
}

/** The Items list of the order panel: one line per item, its files under it, Download all for 2+ files. */
function itemsHtml(o) {
  const lines = o.lines || [];
  const all = orderFiles(lines, uploadsOf(o));
  const blocked = state.popupsBlocked === o.id;
  // Copy name: the poster's name for a catalog item; for an upload, the order id (its Drive folder is named after it).
  const copyText = (l) => (isUploadLine(l) || isGift(l) ? o.id : l.name);
  return `<ul class="items" role="list">
    ${lines.map((l, i) => `<li class="item item--file">
      <div class="item__row">${thumb(l)}<span class="item__main"><span class="item__name" dir="auto" title="${esc(l.name)}">${esc(l.name)}</span><span class="sub">${esc([l.size, l.cm && `${l.cm} cm`, l.orient, l.mat && 'white margin', l.theme, `× ${l.qty}`].filter(Boolean).join(' · '))}${l.from ? ` · from ${esc(l.from)}` : ''}</span></span><span class="num strong">${mad(l.total)}</span>
        <button class="act act--sm" type="button" data-copy="${esc(copyText(l))}" aria-label="Copy name: ${esc(copyText(l))}" title="Copy “${esc(copyText(l))}” to search Drive">${svg('copy', 15)}</button></div>
      ${isGift(l) ? giftHtml(o, l, i) : `<div class="item__files">${fileButtons(o, l, i)}</div>`}
    </li>`).join('')}
    ${!lines.length && o.items ? `<li class="pre">${esc(o.items)}</li>` : ''}
  </ul>
  ${all.length > 1 ? `<div class="files-all">
    <button class="btn btn--ghost btn--sm" type="button" data-dl-all>${svg('download', 15)}<span>Download all (${all.length} files)</span></button>
    ${blocked ? '<p class="files-all__msg" role="alert">Your browser blocked the downloads. Allow pop-ups for this site (icon at the end of the address bar), then tap Download all again.</p>' : ''}
  </div>` : ''}`;
}

/** Opens each file's download link, one after the other. Pop-up blockers often let only the first through. */
function downloadAll(o) {
  const ids = orderFiles(o.lines, uploadsOf(o));
  let blocked = false;
  ids.forEach((id) => {
    // No "noopener" here: with it open() returns null even when the tab opened, and a block could not be seen.
    const w = window.open(driveDownloadUrl(id), '_blank');
    if (w) w.opener = null;
    else blocked = true;
  });
  state.popupsBlocked = blocked ? o.id : '';
  redrawItems(o);
  if (!blocked) toast(`${ids.length} downloads started`);
}

async function copyName(button) {
  const text = button.dataset.copy;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    t.setAttribute('readonly', '');
    t.style.cssText = 'position:fixed;opacity:0';
    (panel.open ? panel : document.body).appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  button.innerHTML = svg('check', 15);
  setTimeout(() => (button.innerHTML = svg('copy', 15)), 1400);
  toast(`Copied: ${text}`);
}

// ---------------------------------------------------------------- print queue

const SIZE_LABEL = { A4: 'A4', A3: 'A3', A5: 'A5 (Iris)' };

function renderPrint() {
  const box = $('[data-view="print"]');
  const q = printQueue(state.orders, state.auto, state.advance.amount);
  const all = [...q.A4, ...q.A3, ...q.A5];
  const orderIds = [...new Set(all.map((x) => x.order.id))];
  const copies = (list) => list.reduce((n, x) => n + (x.line.type === 'iris' ? 1 : x.line.qty), 0);
  const group = (size) => {
    const list = q[size];
    if (!list.length) return '';
    return `<section class="pq" aria-label="${SIZE_LABEL[size]}">
      <header class="pq__head"><h2 class="pq__title">${SIZE_LABEL[size]} <span class="pq__n num">${copies(list)}</span></h2>
        <button class="btn btn--ghost btn--sm" type="button" data-zip="${size}">${svg('download', 15)}Download ${size}</button></header>
      <ul class="pq__list" role="list">
        ${list.map(({ order: o, line: l, index }) => `<li class="pq__line">${thumb(l)}
          <span class="pq__main"><span class="item__name" dir="auto" title="${esc(l.name)}">${esc(l.name)}</span><span class="sub">${esc([SIZE_LABEL[size], l.cm && `${l.cm} cm`].filter(Boolean).join(' · '))} · × ${l.qty}</span>${l.orient ? `<span class="pq__orient" data-orient="${esc(l.orient)}"><i aria-hidden="true"></i>${esc(l.orient)}</span>` : ''}${l.mat ? '<span class="pq__orient pq__mat" title="Print with a white border inside the frame"><i aria-hidden="true"></i>White margin</span>' : ''}${isGift(l) ? giftQueueHtml(o, l, index) : ''}</span>
          <a class="pq__order num" href="?id=${encodeURIComponent(o.id)}" data-ref="${esc(o.id)}">${esc(o.id)}</a>
          <span class="pq__cust" dir="auto" title="${esc(o.name)}">${esc(o.name)}</span></li>`).join('')}
      </ul>
    </section>`;
  };
  box.innerHTML = `
    <div class="head">
      <div><h1 class="head__title">Print queue</h1><p class="head__sub">${state.auto.on && state.auto.stage === 'Confirmed' ? 'Courier success' : 'Confirmed and Courier success'} orders${Number(state.advance.amount) > 0 ? ' with the advance paid' : ''} · ${orderIds.length} ${orderIds.length === 1 ? 'order' : 'orders'}, ${copies(all)} prints</p></div>
      ${all.length ? `<div class="head__acts">
        <button class="btn btn--ghost" type="button" data-zip="">${svg('download', 16)}Download all</button>
        <button class="btn btn--gold" type="button" data-print-all>Mark all as Printing</button></div>` : ''}
    </div>
    <p class="pq__progress" data-zip-progress role="status" aria-live="polite" hidden></p>
    ${all.length ? `<div class="pq__groups">${group('A4')}${group('A3')}${group('A5')}</div>`
      : `<div class="state"><p class="state__title">Nothing to print</p><p class="state__text">${state.auto.on && state.auto.stage === 'Confirmed' ? 'Orders appear here once Ameex has taken them (Courier success)' : 'Orders appear here once they are Confirmed (or sent to Ameex)'}${Number(state.advance.amount) > 0 ? ' and their advance is received.' : '.'}</p></div>`}`;
  box.dataset.ids = orderIds.join(',');
}

$('[data-view="print"]').addEventListener('click', (e) => {
  const ref = e.target.closest('[data-ref]');
  if (ref) { e.preventDefault(); return openPanel(ref.dataset.ref); }
  const gift = e.target.closest('[data-gift-render]');
  if (gift) { const o = find(gift.dataset.giftRender); if (o) printGift(o, Number(gift.dataset.i)); return; }
  const box = $('[data-view="print"]');
  const ids = (box.dataset.ids || '').split(',').filter(Boolean);
  const zip = e.target.closest('[data-zip]');
  if (zip) return downloadZip(ids, zip.dataset.zip);
  if (e.target.closest('[data-print-all]')) setStatuses(ids, 'Printing');
});

/** Zips the print files. selected: the orders picked on the board or list, whatever their status. */
async function downloadZip(ids, size, { selected = false } = {}) {
  if (!ids.length) return;
  if (state.downloading) return toast('A download is already running.');
  state.downloading = true;
  const say = (t) => {
    const line = currentView() === 'print' && $('[data-zip-progress]');
    if (line) { line.hidden = false; line.textContent = t; } else toast(t, { ms: 9000 });
  };
  try {
    say('Preparing the zip in Drive… (about a second per file)');
    const r = await call('buildZip', selected ? { ids, size, selected: true } : { ids, size }, { timeout: 330000 });
    const missing = r.missing.length ? ` Missing: ${r.missing.map((m) => `${m.orderId} ${m.name}`).join(', ')}.` : '';
    if (!r.parts.length) say(`No files found to zip.${missing}`);
    for (let i = 0; i < r.parts.length; i++) {
      const part = r.parts[i];
      const label = r.parts.length > 1 ? ` (part ${i + 1} of ${r.parts.length})` : '';
      const { blob, name } = await fetchChunks('zipChunk', { zipId: part.zipId }, (p) => say(`Downloading ${part.name}${label}… ${Math.round(p * 100)}%`));
      saveBlob(blob, name);
    }
    if (r.parts.length) say(`Downloaded ${r.files} files.${missing}`);
  } catch (err) {
    if (err.code !== 'forbidden') say(`Download failed. ${problem(err)}`);
  } finally {
    state.downloading = false;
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
      <p class="sub">Staff see orders, change status, add tracking and notes, use the print queue, and call or WhatsApp customers. They never see costs, profit, totals or this page.</p>
      ${state.sheetUrl ? `<a class="btn btn--ghost" href="${esc(state.sheetUrl)}" target="_blank" rel="noopener noreferrer">Open the sheet</a>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- toast

let toastTimer;
let toastTick;
/** The toast lives in the body, or inside the open panel (a modal dialog covers everything else). */
function parkToast() {
  const t = $('[data-toast]');
  if (t.parentNode !== document.body) document.body.appendChild(t);
}
/** toast(text, { undo, actions:[{label, fn}], danger, ms, tick }); tick() -> the new text each second (null: stop). */
function toast(text, { undo, actions = [], danger = false, ms, tick } = {}) {
  const t = $('[data-toast]');
  $('[data-toast-text]').textContent = text;
  clearInterval(toastTick);
  if (tick) {
    toastTick = setInterval(() => {
      const next = t.hidden ? null : tick();
      if (next === null) clearInterval(toastTick);
      else $('[data-toast-text]').textContent = next;
    }, 1000);
  }
  const box = $('[data-toast-acts]');
  const acts = undo ? [{ label: 'Undo', fn: undo }] : actions;
  box.innerHTML = acts.map((a, i) => `<button type="button" data-i="${i}">${esc(a.label)}</button>`).join('');
  box.onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; t.hidden = true; acts[Number(b.dataset.i)].fn(); };
  t.classList.toggle('toast--danger', danger);
  t.classList.toggle('toast--wide', acts.length > 1);
  (panel.open ? panel : document.body).appendChild(t);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms ?? (acts.length ? 7000 : 3500));
}

// ---------------------------------------------------------------- start

// Live updates (src/scripts/admin-live.js): what it may read and call here.
initLive({
  state, call, load, valid, renderAll, refocusAfterRender, openPanel, dirty, panel,
  panelId: () => (panel.open ? panelFor : ''),
  dragging: () => !!dragIds,
  menuOpen: () => !menu.hidden,
  pending: () => new Map([...inflight, ...queue]),
});

if (valid()) { closeGate(); load(); }
else gate();
whenGoogleReady(initGoogle);
