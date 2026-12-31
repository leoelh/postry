// The order form: the fields, sending the order, then the customer's photos,
// then the thank-you page. One per page (OrderFields.astro): in the cart
// (CartDrawer.astro), on the checkout page and on the ad landing pages
// (OrderForm.astro). What is ordered is painted by those two.
import * as cart from '../lib/cart.js';
import { priceCart } from '../lib/pricing.js';
import { state, lang, links, findProduct, storeOpen, nameIn, markClosed, nudgeClosed } from '../lib/store.js';
import { money, fill } from '../lib/format.js';
import { getFile, cleanup } from '../lib/uploads.js';
import { post, tell, warm, toBase64, apiUrl } from '../lib/api.js';
import { sendFiles } from '../lib/send-files.js';
import { normalizePhone, buildOrder, uploadsFor, whatsappText } from '../lib/order.js';
import { getSource, sourceLabel } from '../lib/source.js';
import { track } from '../lib/track.js';
import { step } from '../lib/steps.js';

const SAVED = 'postry-customer';
/** The texts of the form, in the page's language. */
export const orderTexts = () => JSON.parse(document.getElementById('co-t').textContent);

/**
 * mountOrderForm(form, …) -> { submit(), isBusy(), paintButton() }
 *   button(total)  the words on the button: [text, second part]
 *   side           where the button and the progress are, when they are not in the form
 *   onBusy(on)     the order is being sent / is not any more
 *   noItems()      sent with an empty cart
 *   panel          true in the cart: the thank-you page takes the place of its step in the history
 */
export function mountOrderForm(form, { button, side = form, onBusy, noItems, panel = false }) {
  const C = orderTexts();
  const $ = (sel) => form.querySelector(sel) ?? side.querySelector(sel);
  const F = (name) => form.elements.namedItem(name);
  let busy = false;
  const setBusy = (on) => { busy = on; onBusy?.(on); };

  // ---------- The button ----------
  function paintButton() {
    const items = cart.read();
    const open = storeOpen();
    if (!busy) {
      const [text, more] = button(items.length ? money(priceCart(items, state.settings).total, lang) : '');
      $('[data-submit-label]').textContent = text;
      $('[data-submit-price]').textContent = more;
    }
    $('[data-closed]').hidden = open;
    $('[data-submit]').disabled = !open || busy;
  }

  // ---------- Fields: what this browser remembers of the last order ----------
  try {
    const s = JSON.parse(localStorage.getItem(SAVED) || 'null');
    if (s) for (const k of ['name', 'phone', 'address']) if (s[k]) F(k).value ||= s[k];
    if (s?.city && !F('city').value) {
      const known = [...F('city').options].some((o) => o.value === s.city);
      F('city').value = known ? s.city : '__other';
      if (!known) F('cityOther').value = s.city;
    }
  } catch {}
  const syncOther = () => {
    const other = F('city').value === '__other';
    $('[data-other]').hidden = !other;
    F('cityOther').required = other;
  };
  F('city').addEventListener('change', () => { syncOther(); if (F('city').value === '__other') F('cityOther').focus(); });
  syncOther();

  const customer = () => ({
    name: F('name').value,
    phone: F('phone').value,
    city: F('city').value === '__other' ? F('cityOther').value : F('city').value,
    address: F('address').value,
    note: F('note').value,
  });

  let tried = false;
  function validate() {
    const c = customer();
    const errs = {
      name: c.name.trim().length < 3,
      phone: !normalizePhone(c.phone),
      city: !F('city').value,
      cityOther: F('city').value === '__other' && c.city.trim().length < 2,
      address: c.address.trim().length < 6,
    };
    for (const [k, bad] of Object.entries(errs)) {
      const el = F(k);
      el.toggleAttribute('aria-invalid', bad);
      el.closest('.f').classList.toggle('is-bad', bad);
    }
    $('[data-errsum]').hidden = !Object.values(errs).some(Boolean);
    return Object.entries(errs).find(([, bad]) => bad)?.[0] ?? null;
  }
  // After the first attempt, errors clear as the customer fixes them.
  form.addEventListener('input', () => { if (tried) validate(); });
  form.addEventListener('change', () => { if (tried) validate(); });
  F('phone').addEventListener('blur', () => {
    const n = normalizePhone(F('phone').value);
    if (n) F('phone').value = n.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
  });
  // "Next" on the phone's keyboard goes to the next field; it never sends a half-filled order.
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    const all = [...form.querySelectorAll('input, select, textarea')].filter((x) => x.offsetParent);
    all[all.indexOf(e.target) + 1]?.focus();
  });

  // ---------- Sending ----------
  const progress = (text, frac) => {
    $('[data-progress]').hidden = false;
    $('[data-progress-text]').textContent = text;
    $('[data-bar]').style.transform = `scaleX(${Math.max(0.04, frac)})`;
  };
  const leaveGuard = (e) => { e.preventDefault(); e.returnValue = ''; };

  /** One token per cart + customer: a retry of the same order is not saved twice. */
  function tokenFor(sig) {
    try {
      const saved = JSON.parse(sessionStorage.getItem('postry-token') || 'null');
      if (saved?.sig === sig) return saved.token;
      const token = (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/-/g, '').slice(0, 20);
      sessionStorage.setItem('postry-token', JSON.stringify({ sig, token }));
      return token;
    } catch { return `${Date.now()}`; }
  }

  function showFail() {
    const items = cart.read();
    const text = whatsappText({ items, customer: customer(), settings: state.settings, lang, strings: C });
    $('[data-wa-fallback]').href = `https://wa.me/${state.settings.whatsapp}?text=${encodeURIComponent(text)}`;
    $('[data-fail]').hidden = false;
    $('[data-fail]').focus();
    $('[data-fail]').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function submit() {
    if (busy) return;
    tried = true;
    const bad = validate();
    if (bad) {
      F(bad).focus();
      return;
    }
    if (!storeOpen()) { nudgeClosed(); return; }
    const items = cart.read();
    if (!items.length) { noItems?.(); return; }
    const c = customer();
    try { localStorage.setItem(SAVED, JSON.stringify({ name: c.name, phone: c.phone, city: c.city, address: c.address })); } catch {}

    setBusy(true);
    $('[data-fail]').hidden = true;
    $('[data-submit]').disabled = true;
    $('[data-submit-label]').textContent = C.sending;
    $('[data-submit-price]').textContent = '';
    addEventListener('beforeunload', leaveGuard);
    const uploads = uploadsFor(items);
    const steps = 1 + uploads.length;
    progress(C.sending, 0.5 / steps);
    track('InitiateCheckout', { value: priceCart(items, state.settings).total, num_items: items.length });
    step('checkout_start');

    const src = getSource();
    const body = {
      after: true, // answer first: the alerts are asked for below
      ...buildOrder({
        items, customer: c, settings: state.settings, lang,
        token: tokenFor(JSON.stringify([items.map((i) => [i.key, i.qty, i.size, i.previewId]), c])),
        source: { ...src, label: sourceLabel(src) },
      }),
    };

    let res;
    try {
      if (!apiUrl()) throw new Error('no-endpoint');
      res = await post(body, { timeout: 45000, retries: 2 });
    } catch (err) {
      setBusy(false);
      removeEventListener('beforeunload', leaveGuard);
      $('[data-progress]').hidden = true;
      // Closed in the admin meanwhile: the page says so (no "send it on WhatsApp" fallback).
      if (err?.code === 'closed') { markClosed(); paintButton(); nudgeClosed(); return; }
      paintButton();
      showFail();
      return;
    }

    // The order is saved. Its alerts go out meanwhile, and its images a few at a time.
    if (res.after) tell({ action: 'after', id: res.id });
    const sent = (n) => progress(fill(C.uploading, { n: Math.min(n + 1, uploads.length), total: uploads.length }), (1 + n) / steps);
    if (uploads.length) sent(0);
    const failed = await sendFiles(uploads, {
      read: (u) => (u.json ? new Blob([JSON.stringify(u.json)], { type: 'application/json' }) : getFile(u.fileId)),
      send: async (u, blob, i) => post(
        { action: 'upload', id: res.id, key: res.uploadKey, name: u.name, item: u.item, index: i + 1, of: uploads.length, mime: u.mime || 'image/jpeg', data: await toBase64(blob) },
        { timeout: 120000, retries: 2 },
      ),
      onDone: sent,
    });
    // The photos are in: their links go in the order's row (nobody waits for it).
    if (uploads.length) tell({ action: 'files', id: res.id, key: res.uploadKey });
    else progress(C.sending, 1);

    const hasIris = items.some((i) => i.type === 'iris');
    try {
      sessionStorage.setItem('postry-last-order', JSON.stringify({
        id: res.id, total: res.total ?? body.clientTotal, name: c.name.trim().split(' ')[0], hasIris, failed,
        num: items.reduce((n, i) => n + (i.qty || 1), 0),
        // What was ordered, for the thanks page (names, sizes in cm, orientation).
        lines: priceCart(items, state.settings).lines.map((l) => ({
          type: l.type, qty: l.qty, total: l.total, size: l.size, orient: l.orient, mat: l.mat, format: l.format, eyes: l.eyes,
          name: l.type === 'catalog' ? nameIn(findProduct(l.id)?.name) || nameIn(l.name) || l.id : l.type === 'template' ? l.name : '',
        })),
      }));
      sessionStorage.removeItem('postry-token');
    } catch {}
    cart.clear();
    if (!failed) await Promise.race([cleanup([]), new Promise((r) => setTimeout(r, 800))]); // the sent photos leave this browser first
    removeEventListener('beforeunload', leaveGuard);
    const thanks = `${links.thanks}?id=${encodeURIComponent(res.id)}`;
    if (panel) location.replace(thanks); else location.href = thanks;
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  // The form is touched with something in the cart: checkout starts (counted once per page by track.js).
  form.addEventListener('focusin', () => {
    const items = cart.read();
    if (!items.length) return;
    if (panel) track('InitiateCheckout', { value: priceCart(items, state.settings).total, num_items: items.length });
    step('checkout_start');
    warm(items.filter((i) => i.type === 'catalog').map((i) => String(i.id)));
  });
  $('[data-retry]').addEventListener('click', () => submit());

  document.addEventListener('cart:change', paintButton);
  document.addEventListener('store:update', paintButton);
  paintButton();
  return { submit, isBusy: () => busy, paintButton };
}
