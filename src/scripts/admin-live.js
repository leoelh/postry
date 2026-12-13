// /admin live updates: new orders and changes made by the rest of the team
// appear on their own, through Pusher Channels (hosted WebSockets).
//
// - Connects only after sign-in, to one private channel; the pass for it comes
//   from Apps Script (admin op "pusherAuth", same Google sign-in and Team tab
//   check as every other request). Disconnects on sign-out and when the
//   Google session runs out; reconnects after the next sign-in.
// - Events carry ids and statuses only (order.courier: the order id only). The orders themselves always come
//   from the signed "orders" request (admin.js load()).
// - Not connected (not set up, offline, blocked): admin.js checks for orders
//   every 15 s while the tab is visible; connected: every 60 s, as a safety net.
// - Never redraws during a drag, with the status menu open, or while a field
//   of the order panel is being typed in: the update waits and is applied after.
//
// pusher-js comes from Pusher's CDN, pinned to one version with Subresource
// Integrity: it loads only for signed-in team members (the public store and
// the sign-in screen never download it) and stays out of the admin bundle.
import { CONFIG } from '../config.js';
import { applyLiveStatus, newOrdersText, titleWithCount } from '../lib/admin.js';

const CHANNEL = 'private-postry-admin';
const PUSHER_SRC = 'https://js.pusher.com/8.4.0/pusher.min.js';
const PUSHER_SRI = 'sha384-F0kpynobTwTZnUdhUu3W6P6QcdLW2hKKDTh6ECx+p/osH1JYIKlYqUjNc4ObdiTj';
const CHIME_KEY = 'postry-admin-chime';
const ALERTS_KEY = 'postry-admin-alerts-asked';
const NEW_MS = 60_000; // how long a new order stays highlighted once the page is in view
const TOAST_MS = 12_000;
const LABEL = { live: 'Live', reconnecting: 'Reconnecting…', offline: 'Offline' };
const HINT = {
  live: 'Live: new orders and team changes appear on their own',
  reconnecting: 'Reconnecting. Meanwhile the page checks for new orders every 15 s',
  offline: 'Not connected. The page checks for new orders every 15 s',
};
const BELL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>';
const ALERT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M8 14h5"/></svg>';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

let h = null; // hooks from admin.js (see initLive)
let started = false; // signed in, orders on screen
let pusher = null;
let channel = null;
let subscribed = false;
let state = 'offline';
let paused = false; // Google session ran out: disconnected until the next sign-in
let resubTimer = 0;
let unread = 0;
let note = null; // { id, by, until }: "Updated by …" in the open panel
const fresh = new Map(); // order id -> highlight ends (ms; Infinity until the page is seen)
let chimeOn = store.get(CHIME_KEY) !== 'off';
let audio = null;

// ---------------------------------------------------------------- what admin.js calls

/**
 * Once, at start. hooks: { state, call, load, valid, renderAll, refocusAfterRender,
 * openPanel, panelId, panel, dirty, dragging, menuOpen, pending }.
 */
export function initLive(hooks) {
  h = hooks;
  observeRows();
  observeTitle();
  observePanel();
  addEventListener('focus', clearUnread);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const end = Date.now() + NEW_MS;
    fresh.forEach((v, id) => { if (v === Infinity) fresh.set(id, end); });
    if (document.hasFocus()) clearUnread();
  });
  addEventListener('online', () => setState(liveState()));
  addEventListener('offline', () => setState('offline'));
  // Sound needs one tap or key on the page first (browser rule): get it ready then.
  const unlock = () => { if (chimeOn) ensureAudio(); };
  addEventListener('pointerdown', unlock, { capture: true, passive: true });
  addEventListener('keydown', unlock, { capture: true });
  setInterval(tick, 5_000);
}

/** After every successful load(): starts the connection the first time, announces new orders. */
export function liveLoaded(merged, { quiet = false } = {}) {
  if (!h) return;
  try {
    if (!started) start();
    merged.removed.forEach((id) => fresh.delete(id));
    if (quiet && merged.added.length) announce(merged.added);
  } catch (err) {
    console.warn('live updates:', err); // never breaks the orders on screen
  }
}

/** Sign-out: off the channel, nothing left on screen. */
export function stopLive() {
  started = false;
  disconnect();
  unread = 0;
  fresh.clear();
  note = null;
  syncTitle();
  $('[data-order-toast]')?.setAttribute('hidden', '');
  mountUi();
}

/** True while the socket is up and the channel is subscribed (admin.js then polls every 60 s, else 15 s). */
export const liveConnected = () => state === 'live';

/** This page's socket id: Apps Script leaves it out when telling the team about our own change. */
export const liveSocketId = () => (pusher?.connection?.state === 'connected' && pusher.connection.socket_id) || '';

/** A field of the order panel has the focus: no redraw now. */
export function liveTyping() {
  const a = document.activeElement;
  return !!(a && h?.panel?.open && h.panel.contains(a) && a.matches('input, textarea, select, [contenteditable="true"]'));
}

// ---------------------------------------------------------------- connection

function start() {
  started = true;
  paused = false;
  mountUi();
  if (!CONFIG.PUSHER_KEY) return; // not set up: 15 s polling, no dot
  connect();
}

function liveState() {
  if (!navigator.onLine) return 'offline';
  const c = pusher?.connection?.state;
  if (c === 'connected') return subscribed ? 'live' : 'reconnecting';
  if (c === 'connecting' || c === 'initialized') return 'reconnecting';
  return 'offline';
}

function loadPusher() {
  if (window.Pusher) return Promise.resolve(window.Pusher);
  return new Promise((resolve, reject) => {
    let s = $(`script[src="${PUSHER_SRC}"]`);
    if (!s) {
      s = document.createElement('script');
      s.src = PUSHER_SRC;
      s.integrity = PUSHER_SRI;
      s.crossOrigin = 'anonymous';
      s.referrerPolicy = 'no-referrer';
      s.async = true;
      document.head.appendChild(s);
    }
    s.addEventListener('load', () => (window.Pusher ? resolve(window.Pusher) : reject(new Error('pusher-js'))));
    s.addEventListener('error', () => { s.remove(); reject(new Error('pusher-js')); });
  });
}

async function connect() {
  setState('reconnecting');
  let Pusher;
  try {
    Pusher = await loadPusher();
  } catch {
    setState('offline'); // blocked or offline: polling carries on; tick() tries again
    return;
  }
  if (!started || paused || pusher) return;
  subscribed = false;
  pusher = new Pusher(CONFIG.PUSHER_KEY, {
    cluster: CONFIG.PUSHER_CLUSTER || 'eu',
    forceTLS: true,
    channelAuthorization: { customHandler: authorize },
  });
  pusher.connection.bind('state_change', () => setState(liveState()));
  subscribe();
}

function subscribe() {
  if (!pusher) return;
  clearTimeout(resubTimer);
  subscribed = false;
  channel = pusher.subscribe(CHANNEL);
  channel.bind('pusher:subscription_succeeded', () => {
    subscribed = true;
    setState(liveState());
    // Back after a gap (or just connected): catch up on what was missed.
    if (Date.now() - (h.state.loadedAt || 0) > 5_000) refreshSoon(0);
  });
  channel.bind('pusher:subscription_error', () => {
    subscribed = false;
    setState(liveState());
    pusher?.unsubscribe(CHANNEL);
    channel = null;
    resubTimer = setTimeout(() => { if (started && !paused && h.valid()) subscribe(); }, 30_000);
  });
  channel.bind('order.created', onCreated);
  channel.bind('order.updated', onUpdated);
  channel.bind('order.courier', onCourier);
  // If the socket drops and comes back, pusher-js subscribes again by itself
  // (subscription_succeeded again: the page catches up).
}

/** The pass for the private channel, through the signed admin API. */
function authorize({ socketId, channelName }, callback) {
  if (!h.valid()) return callback(new Error('session'), null); // never pops the sign-in screen
  h.call('pusherAuth', { socketId, channel: channelName })
    .then((r) => callback(null, { auth: r.auth }))
    .catch((err) => callback(err instanceof Error ? err : new Error('auth'), null));
}

function disconnect() {
  clearTimeout(resubTimer);
  try { pusher?.disconnect(); } catch {}
  pusher = null;
  channel = null;
  subscribed = false;
  setState('offline');
}

/** Every 5 s: session ran out -> off; signed in again -> back on; highlights that ended. */
function tick() {
  if (started && CONFIG.PUSHER_KEY) {
    if (!h.valid() && !paused) { paused = true; disconnect(); }
    else if (h.valid() && paused) { paused = false; connect(); }
    else if (!pusher && !paused && navigator.onLine) connect(); // pusher-js could not load earlier
  }
  const now = Date.now();
  let gone = false;
  fresh.forEach((end, id) => { if (end <= now) { fresh.delete(id); gone = true; } });
  if (gone) markRows();
  if (note && note.until <= now) { note = null; $('.panel__updated', h.panel)?.remove(); }
}

// ---------------------------------------------------------------- events

/** order.created { id, createdAt }: fetch the orders (signed), then announce what is new. */
function onCreated(data) {
  const id = String(data?.id || '');
  if (!id || h.state.orders?.some((o) => o.id === id)) return; // already here (polling was faster)
  refreshSoon(0, id);
}

/** order.updated { ids, status, by }: the status on screen at once, the full orders right after. */
function onUpdated(data) {
  if (!data || !Array.isArray(data.ids)) return;
  whenIdle(() => {
    if (!h.state.orders) return;
    const changed = applyLiveStatus(h.state.orders, data, { pending: h.pending() });
    const me = String(h.state.user?.name || '').trim().split(/\s+/)[0];
    const open = h.panelId();
    const told = !!(open && data.ids.includes(open) && data.by && data.by !== me);
    if (told) {
      note = { id: open, by: String(data.by).slice(0, 40), until: Date.now() + 60_000 };
      $('.panel__updated', h.panel)?.remove(); // a newer name
    }
    if (changed.length || told) { h.renderAll(); h.refocusAfterRender(); }
  });
  refreshSoon(1_500);
}

/** order.courier { id }: an Ameex parcel moved (webhook or the 30-min check): fetch the orders. */
function onCourier(data) {
  if (!data || !data.id || !h.state.orders?.some((o) => o.id === String(data.id))) return;
  refreshSoon(500);
}

let refreshTimer = 0;
let refreshWaiting = false;
let expect = '';
let retried = '';
/** One quiet load() soon; bursts of events share it. */
function refreshSoon(ms, id = '') {
  if (id) expect = id;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (refreshWaiting) return; // one is already waiting for the page to be free
    refreshWaiting = true;
    whenIdle(async () => {
      refreshWaiting = false;
      const want = expect;
      expect = '';
      await h.load({ quiet: true });
      // Not in the sheet's answer yet: one more try a little later.
      if (want && retried !== want && !h.state.orders?.some((o) => o.id === want)) {
        retried = want;
        refreshSoon(3_000, want);
      }
    }, () => { refreshWaiting = false; });
  }, ms);
}

/** Runs fn once nothing is in the way (drag, menu, typing, a load, the sign-in screen). */
function whenIdle(fn, dropped = () => {}) {
  const busy = () => !started || !h.valid() || h.dragging() || h.menuOpen() || h.state.loading || liveTyping();
  if (!started) return void dropped();
  if (!busy()) return void fn();
  const wait = setInterval(() => {
    if (!started) { clearInterval(wait); return void dropped(); }
    if (busy()) return;
    clearInterval(wait);
    fn();
  }, 300);
}

// ---------------------------------------------------------------- new orders: highlight, toast, sound, title, notification

function announce(ids) {
  const orders = ids.map((id) => h.state.orders?.find((o) => o.id === id)).filter(Boolean);
  if (!orders.length) return;
  const end = document.visibilityState === 'visible' ? Date.now() + NEW_MS : Infinity;
  orders.forEach((o) => fresh.set(o.id, end));
  markRows();
  const text = newOrdersText(orders);
  orderToast(text, orders[0].id);
  if (chimeOn) chime();
  const away = document.visibilityState !== 'visible' || !document.hasFocus();
  if (away) { unread += orders.length; syncTitle(); }
  if (away && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(text, { tag: `postry-order-${orders[0].id}`, icon: '/favicon.svg' });
      n.onclick = () => { window.focus(); n.close(); openOrder(orders[0].id); };
    } catch {}
  }
}

function openOrder(id) {
  if (h.panelId() !== id && h.dirty() && !confirm('Leave without saving your changes to this order?')) return;
  fresh.delete(id);
  h.openPanel(id);
  markRows();
}

function orderToast(text, id) {
  let t = $('[data-order-toast]');
  if (!t) {
    t = document.createElement('div');
    t.className = 'toast toast--order';
    t.dataset.orderToast = '';
    t.setAttribute('role', 'status');
    t.setAttribute('aria-live', 'polite');
    t.innerHTML = '<span class="toast__text" data-order-toast-text></span><span class="toast__acts"><button type="button" class="toast__open">Open</button></span>';
    $('.toast__open', t).addEventListener('click', () => { t.hidden = true; openOrder(t.dataset.id); });
  }
  $('[data-order-toast-text]', t).textContent = text;
  t.dataset.id = id;
  (h.panel?.open ? h.panel : document.body).appendChild(t); // the open panel is modal: the toast goes inside it
  t.hidden = false;
  clearTimeout(orderToast.timer);
  orderToast.timer = setTimeout(() => (t.hidden = true), TOAST_MS);
}

function ensureAudio() {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch { audio = null; }
  return audio;
}

/** Two soft notes, made on the spot (no sound file). */
function chime() {
  const ctx = ensureAudio();
  if (!ctx || ctx.state !== 'running') return;
  const t0 = ctx.currentTime + 0.02;
  [[659.25, 0], [987.77, 0.14]].forEach(([freq, at]) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0 + at);
    gain.gain.exponentialRampToValueAtTime(0.08, t0 + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + at);
    osc.stop(t0 + at + 0.65);
  });
}

function clearUnread() {
  if (!unread) return;
  unread = 0;
  syncTitle();
}

function syncTitle() {
  const want = titleWithCount(document.title, unread);
  if (document.title !== want) document.title = want;
}

/** admin.js sets the title on every route: put the count back in front. */
function observeTitle() {
  let el = $('head > title');
  if (!el) { el = document.createElement('title'); document.head.appendChild(el); }
  new MutationObserver(syncTitle).observe(el, { childList: true, characterData: true, subtree: true });
}

/** The lists are redrawn as a whole: put .is-new back on the new orders each time. */
function markRows() {
  $$('[data-rows] .row[data-id], [data-cards] .row[data-id], [data-board] .row[data-id]').forEach((r) => {
    r.classList.toggle('is-new', fresh.has(r.dataset.id));
  });
}
function observeRows() {
  const obs = new MutationObserver(markRows);
  ['[data-rows]', '[data-cards]', '[data-board]'].forEach((s) => { const el = $(s); if (el) obs.observe(el, { childList: true }); });
}

/** "Updated by …" in the open panel, put back after each redraw of it. */
function observePanel() {
  const panel = h.panel;
  if (!panel) return;
  new MutationObserver(() => {
    const id = h.panelId();
    if (id && fresh.delete(id)) markRows(); // opened: no longer new
    if (!note || note.id !== id || !panel.open) return;
    if ($('.panel__updated', panel)) return;
    const p = document.createElement('p');
    p.className = 'panel__updated';
    p.setAttribute('role', 'status');
    p.textContent = `Updated by ${note.by}`;
    ($('.p-head__main', panel) || panel).appendChild(p);
  }).observe(panel, { childList: true });
}

// ---------------------------------------------------------------- header dot, sidebar buttons

function setState(next) {
  state = next;
  const dot = $('[data-live]');
  if (!dot) return;
  dot.dataset.state = next;
  dot.title = HINT[next];
  const label = $('.live__label', dot);
  if (label && label.textContent !== LABEL[next]) label.textContent = LABEL[next];
}

/** The dot, the sound switch and "Enable alerts": taken from the page when it has them, else added. */
function mountUi() {
  let dot = $('[data-live]');
  if (!dot) {
    const where = $('[data-view="list"] .head__acts');
    if (where) {
      dot = document.createElement('span');
      dot.className = 'live';
      dot.dataset.live = '';
      dot.innerHTML = '<i class="live__dot" aria-hidden="true"></i><span class="live__label"></span>';
      where.prepend(dot);
    }
  }
  if (dot) {
    dot.hidden = !started || !CONFIG.PUSHER_KEY;
    setState(state);
  }

  const end = $('.side__end');
  let bell = $('[data-chime]');
  if (!bell && end) {
    bell = document.createElement('button');
    bell.type = 'button';
    bell.className = 'side__btn side__chime';
    bell.dataset.chime = '';
    bell.innerHTML = `${BELL}<span>New-order sound</span>`;
    end.prepend(bell);
  }
  // Bound once, whether the button came from the page or was added above.
  if (bell && !bell.dataset.bound) {
    bell.dataset.bound = '1';
    bell.addEventListener('click', () => {
      chimeOn = !chimeOn;
      store.set(CHIME_KEY, chimeOn ? 'on' : 'off');
      bell.setAttribute('aria-pressed', String(chimeOn));
      bell.title = `New-order sound: ${chimeOn ? 'on' : 'off'}`;
      if (chimeOn) { ensureAudio(); chime(); } // a sample, so the volume can be judged
    });
  }
  if (bell) {
    bell.setAttribute('aria-pressed', String(chimeOn));
    bell.title = `New-order sound: ${chimeOn ? 'on' : 'off'}`; // tooltip where the button is icon-only
    bell.hidden = !started;
  }

  let ask = $('[data-alerts]');
  if (!ask && end) {
    ask = document.createElement('button');
    ask.type = 'button';
    ask.className = 'side__btn side__alerts';
    ask.dataset.alerts = '';
    ask.innerHTML = `${ALERT}<span>Enable alerts</span>`;
    ask.title = 'Show a notification for new orders while this tab is in the background';
    end.prepend(ask);
  }
  if (ask && !ask.dataset.bound) {
    ask.dataset.bound = '1';
    ask.addEventListener('click', async () => {
      store.set(ALERTS_KEY, '1'); // asked once, whatever the answer
      ask.hidden = true;
      try { await Notification.requestPermission(); } catch {}
    });
  }
  if (ask) {
    const can = 'Notification' in window && Notification.permission === 'default' && !store.get(ALERTS_KEY);
    ask.hidden = !started || !can;
  }
}
