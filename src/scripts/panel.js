// What slides over the page: the cart, the menu, a poster's sheet. One way to
// open and close them all, 280 ms each way (the look is .pnl in global.css):
// the ✕, a tap outside, a swipe back, Esc and the phone's Back button all close
// it, and the page behind stays still.
const TIME = 280;

/** Resolves right after the next picture on screen: a tap shows its answer (:active) first, the bigger work comes after. */
export const painted = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); });

// ---------- One step in the browser's history ----------
// An open panel is a step of its own, so that Back closes it instead of leaving
// the page. Closed any other way, the step is taken back; that takes the browser
// a moment, and what comes next has to wait for it.
let back = null;
/** Resolves once the browser is back on the page's own step. */
export const settled = () => back ?? Promise.resolve();
function stepBack() {
  back ??= new Promise((done) => {
    const end = () => {
      clearTimeout(late);
      removeEventListener('popstate', end);
      // Going back also puts the page where it was scrolled to: a scroll of ours comes after that.
      setTimeout(() => { back = null; done(); }, 60);
    };
    const late = setTimeout(end, 500);
    addEventListener('popstate', end);
    history.back();
  });
}

const panels = new WeakMap();
/** Closes the panel an element is in, or any other window; resolves when the page can move on. */
export function closeAround(el) {
  const dlg = el.closest('dialog');
  const p = dlg && panels.get(dlg);
  if (p) return p.close();
  dlg?.close();
  return settled();
}

/**
 * slidePanel(dialog.pnl, …) -> { open(), close(), isOpen() }
 *   key       its name in the history ({ [key]: 1 })
 *   url()     the address while it is open (a poster's ?p=)
 *   links     true: its links replace the panel's step, so Back returns to the page
 *   busy()    true while it must stay (an order being sent)
 *   onOpen, onClose (already off the screen)
 * Inside: [data-panel] (what slides), [data-panel-dim], [data-panel-close].
 */
export function slidePanel(dlg, { key, url, links = false, busy = () => false, onOpen, onClose } = {}) {
  const panel = dlg.querySelector('[data-panel]');
  const dim = dlg.querySelector('[data-panel-dim]');
  let shown = false;
  let timer = 0;
  const mine = () => Boolean(history.state?.[key]);

  function open() {
    if (shown) return;
    if (back) { settled().then(open); return; }
    shown = true;
    clearTimeout(timer);
    if (!mine()) {
      history.replaceState({ ...(history.state ?? {}), y: Math.round(scrollY) }, ''); // where Back finds the page again (Catalog.astro)
      history.pushState({ ...history.state, [key]: 1 }, '', url?.());
    }
    if (!dlg.open) dlg.showModal();
    // The browser moves to the button it focuses, still off the screen: put it back.
    dlg.scrollLeft = dlg.scrollTop = 0;
    onOpen?.();
    void panel.offsetWidth; // where it starts from
    dlg.classList.add('is-in');
  }

  function hide() {
    if (!shown) return;
    shown = false;
    dlg.classList.remove('is-in', 'is-drag');
    panel.style.transform = '';
    dim.style.opacity = '';
    timer = setTimeout(() => dlg.close(), TIME + 20);
  }

  function close() {
    if (busy()) return settled();
    hide();
    if (mine()) stepBack();
    return settled();
  }

  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); }); // Esc, or Back on some Androids
  dlg.addEventListener('close', () => {
    clearTimeout(timer);
    if (shown) { // closed by the browser itself
      shown = false;
      dlg.classList.remove('is-in', 'is-drag');
      if (mine()) stepBack();
    }
    onClose?.();
  });
  addEventListener('popstate', () => {
    if (!shown || mine()) return;
    if (busy()) history.pushState({ ...(history.state ?? {}), [key]: 1 }, '', url?.());
    else hide();
  });
  // Back from another page, which the phone kept as it was left.
  addEventListener('pageshow', (e) => { if (e.persisted && shown && !mine()) { hide(); dlg.close(); } });

  dim.addEventListener('click', close);
  // A mouse wheel over a part that does not scroll never moves the page behind (fingers: touch-action in .pnl).
  dlg.addEventListener('wheel', (e) => {
    for (let el = e.target; el && el !== dlg; el = el.parentElement) if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
    e.preventDefault();
  }, { passive: false });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-panel-close]')) { close(); return; }
    const a = links && e.target.closest('a[href]');
    if (!a || a.target || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    hide();
    location.replace(a.href);
  });

  const p = { open, close, isOpen: () => shown };
  panels.set(dlg, p);
  return p;
}

/** Swipe a side panel back to where it came from. (Up and down stays the browser's: touch-action in .pnl.) */
export function swipeBack(dlg, p) {
  const panel = dlg.querySelector('[data-panel]');
  const dim = dlg.querySelector('[data-panel-dim]');
  let g = null;
  panel.addEventListener('pointerdown', (e) => {
    g = null;
    if (e.pointerType === 'mouse' || !e.isPrimary || e.target.closest('input, textarea, select, [data-cs-row]')) return;
    const box = panel.getBoundingClientRect();
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), d: 0, on: false, width: box.width, way: Number(getComputedStyle(panel).getPropertyValue('--way')) };
  });
  panel.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const d = (e.clientX - g.x) * g.way;
    if (!g.on) {
      const dy = Math.abs(e.clientY - g.y);
      if (Math.abs(d) < 8 && dy < 8) return;
      if (d < dy) { g = null; return; }
      g.on = true;
      panel.setPointerCapture(g.id);
      dlg.classList.add('is-drag');
    }
    g.d = Math.max(0, d);
    panel.style.transform = `translate3d(${g.d * g.way}px, 0, 0)`;
    dim.style.opacity = String(1 - g.d / g.width);
  });
  const end = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const { on, d, t, width } = g;
    g = null;
    if (!on) return;
    dlg.classList.remove('is-drag');
    if (e.type === 'pointerup' && (d > width * 0.3 || d / Math.max(1, performance.now() - t) > 0.45)) { p.close(); if (!p.isOpen()) return; }
    panel.style.transform = '';
    dim.style.opacity = '';
  };
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
}
