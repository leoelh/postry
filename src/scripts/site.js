// Site-wide behaviour: header state, mobile menu, cart count.
// (What fades up on scroll is CSS only: global.css.)
import { count as cartCount } from '../lib/cart.js';
import { loadLive } from '../lib/store.js';
import { posterRescue } from '../lib/catalog-data.js';
import { captureSource } from '../lib/source.js';
// ---- Header changes colour once the page has scrolled ----
const sentinel = document.querySelector('[data-scroll-sentinel]');
if (sentinel && 'IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => {
    document.documentElement.classList.toggle('is-scrolled', !e.isIntersecting);
  }).observe(sentinel);
}

// ---- The phone's menu and its language list: two buttons, each opens its own thing only ----
/** A button that shows and hides a panel. Opening one closes the others. */
const panels = [];
function togglePanel(btn, panel, { outside = false } = {}) {
  if (!btn || !panel) return;
  const isOpen = () => panel.classList.contains('is-open');
  const setOpen = (open) => {
    if (open) panels.forEach((p) => p.panel !== panel && p.setOpen(false));
    btn.setAttribute('aria-expanded', String(open));
    panel.classList.toggle('is-open', open);
  };
  panels.push({ panel, setOpen });
  btn.addEventListener('click', () => setOpen(!isOpen()));
  panel.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) { setOpen(false); btn.focus(); } });
  if (outside) document.addEventListener('click', (e) => { if (isOpen() && !btn.contains(e.target) && !panel.contains(e.target)) setOpen(false); });
}
togglePanel(document.querySelector('[data-menu-btn]'), document.querySelector('[data-menu]'));
togglePanel(document.querySelector('[data-lang-open]'), document.querySelector('[data-lang-list]'), { outside: true });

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
const themeBtns = document.querySelectorAll('[data-theme-toggle]');
if (themeBtns.length) {
  const root = document.documentElement;
  const sync = () => themeBtns.forEach((b) => b.setAttribute('aria-pressed', String(root.dataset.theme === 'dark')));
  sync();
  themeBtns.forEach((b) => b.addEventListener('click', () => {
    const dark = root.dataset.theme !== 'dark';
    if (dark) root.dataset.theme = 'dark'; else delete root.dataset.theme;
    try { localStorage.setItem('postry-theme', dark ? 'dark' : 'light'); } catch {}
    sync();
  }));
}
