// Site-wide behaviour: scroll reveals, pointer tilt, price count-up,
// header state, mobile menu, cart count.
import { initTilt } from '../lib/tilt.js';
import { count as cartCount } from '../lib/cart.js';
import { loadLive } from '../lib/store.js';
import { posterRescue } from '../lib/catalog-data.js';
import { captureSource } from '../lib/source.js';

// ---- Scroll reveal (marketing sections only; runs once per element) ----
// "?reveal=off" shows everything at once (handy for full-page screenshots).
const revealOff = new URLSearchParams(location.search).get('reveal') === 'off';
if (revealOff) document.documentElement.classList.remove('js');

const revealEls = document.querySelectorAll('[data-reveal], [data-split], [data-countup]');
const onReveal = (el) => {
  el.classList.add('is-in');
  if (el.hasAttribute('data-countup')) countUp(el);
};
if ('IntersectionObserver' in window && !revealOff) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        onReveal(e.target);
        io.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
  );
  revealEls.forEach((el) => io.observe(el));
} else {
  revealEls.forEach((el) => el.classList.add('is-in'));
}

// ---- Prices count up once when the pricing section appears ----
function countUp(section) {
  if (revealOff) return;
  const nums = section.querySelectorAll('.tier__price .num');
  const start = performance.now();
  const DURATION = 1100;
  const targets = [...nums].map((n) => ({ n, to: Number(n.textContent) || 0 }));
  const ease = (x) => 1 - Math.pow(1 - x, 4); // strong ease-out
  const frame = (now) => {
    const k = Math.min(1, (now - start) / DURATION);
    for (const { n, to } of targets) n.textContent = String(Math.round(to * ease(k)));
    if (k < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ---- Pointer tilt on framed posters (mouse only) ----
initTilt();

// ---- Header changes colour once the page has scrolled ----
const sentinel = document.querySelector('[data-scroll-sentinel]');
if (sentinel && 'IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => {
    document.documentElement.classList.toggle('is-scrolled', !e.isIntersecting);
  }).observe(sentinel);
}

// ---- Mobile menu ----
const menuBtn = document.querySelector('[data-menu-btn]');
const menu = document.querySelector('[data-menu]');
if (menuBtn && menu) {
  const setOpen = (open) => {
    menuBtn.setAttribute('aria-expanded', String(open));
    menu.classList.toggle('is-open', open);
  };
  menuBtn.addEventListener('click', () => setOpen(menuBtn.getAttribute('aria-expanded') !== 'true'));
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('is-open')) { setOpen(false); menuBtn.focus(); }
  });
}

// ---- Remember the chosen language ----
document.querySelectorAll('[data-lang-link]').forEach((a) =>
  a.addEventListener('click', () => { try { localStorage.setItem('postry-lang', a.lang); } catch {} }),
);

// ---- Cart count badge: live, with a small bump when something is added ----
const badges = document.querySelectorAll('[data-cart-count]');
const paintBadge = (bump) => {
  const n = cartCount();
  badges.forEach((el) => {
    el.textContent = String(n);
    el.hidden = n === 0;
    if (bump && n > 0) {
      el.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }],
        { duration: 320, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      );
    }
  });
};
paintBadge(false);
document.addEventListener('cart:change', (e) => paintBadge(Boolean(e.detail?.added)));

// ---- Remember where the visitor came from (UTM tags, ad click ids) ----
captureSource();

// ---- Live prices and products from the Google Sheet ----
// The page already shows the built-in catalog, so the check waits until the
// page is up. (A copy less than a minute old is used at once, without asking.)
// Coming back to a tab left open checks again: the shop may have closed, or prices changed.
const soon = () => (window.requestIdleCallback ?? ((f) => setTimeout(f, 300)))(() => loadLive(), { timeout: 3000 });
if (document.readyState === 'complete') soon(); else addEventListener('load', soon, { once: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadLive(); });

// ---- Poster pictures that fail to load ----
// Our own file is gone (a page kept open since before the last publish): take
// Google's copy. Google sometimes refuses a burst of requests for a moment:
// ask again a little later (up to 3 times).
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  const rescue = posterRescue(img.currentSrc || img.src);
  if (rescue) {
    img.closest('picture')?.querySelectorAll('source').forEach((s) => s.remove());
    img.src = rescue;
    return;
  }
  if (!(img.currentSrc || img.src).includes('googleusercontent.com')) return;
  const n = Number(img.dataset.retry || 0);
  if (n >= 3) return;
  img.dataset.retry = String(n + 1);
  const src = img.src;
  setTimeout(() => { if (img.src === src) img.src = src; }, 1500 * 2 ** n);
}, true);

// ---- Dark mode switch (the choice is saved; the page starts light) ----
const themeBtn = document.querySelector('[data-theme-toggle]');
if (themeBtn) {
  const root = document.documentElement;
  const sync = () => themeBtn.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
  sync();
  themeBtn.addEventListener('click', () => {
    const dark = root.dataset.theme !== 'dark';
    if (dark) root.dataset.theme = 'dark'; else delete root.dataset.theme;
    try { localStorage.setItem('postry-theme', dark ? 'dark' : 'light'); } catch {}
    sync();
  });
}
