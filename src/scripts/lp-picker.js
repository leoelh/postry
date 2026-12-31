// The window with every design (components/lp/LpPicker.astro). It only shows and
// returns choices: what happens with them is up to whoever opens it.
import { state, findProduct, productName, catLabel, paintPoster } from '../lib/store.js';
import { fill } from '../lib/format.js';
import { searchable, searchPosters } from '../lib/lp.js';

const UI = JSON.parse(document.getElementById('lp-ui').textContent).pick;
const dlg = document.querySelector('[data-lpp]');
const $ = (sel) => dlg.querySelector(sel);
const $$ = (sel) => [...dlg.querySelectorAll(sel)];
const tpl = document.getElementById('lpp-tile');
const toast = document.querySelector('[data-lp-toast]');
const grid = $('[data-lpp-grid]'), body = $('[data-lpp-body]'), q = $('[data-lpp-q]');
const STEP = 36;

let opts = {};
let cat = '', size = 'a4';
let found = [], shown = 0;

let timer = 0;
/** A short message: in the window when it is open, else at the bottom of the page. */
export function say(msg) {
  const box = dlg.open ? $('[data-lpp-alert]') : toast;
  [toast, $('[data-lpp-alert]')].forEach((b) => (b.hidden = b !== box));
  box.textContent = msg;
  clearTimeout(timer);
  timer = setTimeout(() => (box.hidden = true), 7000);
}

// ---------- The grid: made as it is scrolled ----------
function paintMark(li) {
  const b = li.firstElementChild;
  const n = opts.count ? opts.count(li.dataset.id) : 0;
  b.classList.toggle('is-in', n > 0 || Boolean(opts.marked?.has(li.dataset.id)));
  const badge = b.querySelector('[data-n]');
  badge.hidden = !n;
  badge.textContent = n;
}
function more() {
  const next = found.slice(shown, shown + STEP);
  shown += next.length;
  grid.append(...next.map((p) => {
    const li = tpl.content.firstElementChild.cloneNode(true);
    li.dataset.id = p.id;
    const name = productName(p);
    li.querySelector('[data-name]').textContent = name;
    li.firstElementChild.setAttribute('aria-label', name);
    paintPoster(li.querySelector('img'), p);
    li.querySelector('.fr').classList.toggle('fr--land', p.orient === 'landscape');
    paintMark(li);
    return li;
  }));
}
function search() {
  const all = searchable(state.products);
  found = searchPosters(all, q.value, cat);
  if (opts.first?.length && !q.value && !cat) {
    const top = opts.first.map((id) => found.find((p) => p.id === id)).filter(Boolean);
    found = [...new Set([...top, ...found])];
  }
  grid.replaceChildren();
  shown = 0;
  body.scrollTop = 0;
  more();
  const none = $('[data-lpp-none]');
  none.hidden = found.length > 0;
  none.textContent = found.length ? '' : fill(UI.none, { q: q.value });
}
body.addEventListener('scroll', () => {
  while (shown < found.length && body.scrollHeight - body.scrollTop - body.clientHeight < 900) more();
}, { passive: true });

function paintChips() {
  const box = $('[data-lpp-chips]');
  const cats = [...new Set(state.products.map((p) => p.category))].filter(Boolean);
  while (box.children.length > 1) box.lastElementChild.remove();
  cats.forEach((c) => {
    const b = box.firstElementChild.cloneNode(false);
    b.dataset.cat = c;
    b.textContent = catLabel(c);
    box.append(b);
  });
  [...box.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cat === cat)));
}

// ---------- Open, close ----------
export const pickerOpen = () => dlg.open;
/**
 * { title, cat, first: ids shown first, marked: Set of ids, count(id), sum(): footer html,
 *   size (a4 | a3, to start with), orient, onOrient, onRemove, onPick(product, size), onFiles(files, size),
 *   go(), goLabel }
 */
export function openPicker(o) {
  const again = dlg.open;
  opts = o;
  cat = again ? cat : o.cat ?? '';
  if (!again) q.value = '';
  $('[data-lpp-title]').textContent = o.title;
  $('[data-lpp-own]').hidden = !o.onRemove;
  $('[data-lpp-orients]').style.visibility = o.orient ? '' : 'hidden';
  paintOrient();
  $('[data-lpp-sizes]').hidden = !o.sum;
  $('[data-lpp-alert]').hidden = true;
  $('[data-lpp-go]').textContent = o.goLabel ?? UI.go;
  if (o.size) setSize(o.size);
  if (!again) {
    // The phone's Back button closes the window instead of leaving the page.
    history.pushState({ ...(history.state ?? {}), lpp: 1 }, '');
    dlg.showModal();
    paintChips();
    search();
  } else [...grid.children].forEach(paintMark);
  refreshPicker();
}
export function closePicker(then) {
  if (!dlg.open) return then?.();
  if (then) addEventListener('popstate', () => setTimeout(then, 30), { once: true });
  dlg.close();
}
/** The cart or the sheet changed. */
export function refreshPicker() {
  if (!dlg.open) return;
  const s = opts.sum?.() ?? '';
  $('[data-lpp-foot]').hidden = !s;
  $('[data-lpp-sum]').textContent = s;
  [...grid.children].forEach((li) => { li.hidden = !findProduct(li.dataset.id); paintMark(li); });
}
dlg.addEventListener('close', () => { if (history.state?.lpp) history.back(); });
addEventListener('popstate', () => { if (dlg.open && !history.state?.lpp) dlg.close(); });

function setSize(z) {
  size = z;
  $$('[data-lpp-size]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.lppSize === z)));
  dlg.dataset.size = z; // the frames grow with it
}
function paintOrient() {
  $$('[data-lpp-orient]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lppOrient === opts.orient)));
}

dlg.addEventListener('click', (e) => {
  if (e.target === dlg) return closePicker();
  const b = e.target.closest('button');
  if (!b) return;
  if (b.hasAttribute('data-lpp-close')) closePicker();
  else if (b.hasAttribute('data-lpp-go')) closePicker(opts.go);
  else if (b.dataset.lppSize) setSize(b.dataset.lppSize);
  else if (b.dataset.lppOrient) {
    opts.orient = b.dataset.lppOrient;
    opts.onOrient?.(opts.orient);
    paintOrient();
  } else if (b.hasAttribute('data-lpp-remove')) { opts.onRemove?.(); closePicker(); }
  else if (b.dataset.cat !== undefined) { cat = b.dataset.cat; paintChips(); search(); }
  else if (b.classList.contains('lpp__tile')) {
    const p = findProduct(b.parentNode.dataset.id);
    if (p) opts.onPick?.(p, size);
  }
});
let typing = 0;
q.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(search, 140); });
q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); q.blur(); } });
$('[data-lpp-file]').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  const to = opts.onFiles, z = size;
  if (files.length) closePicker(() => to?.(files, z));
});
