// The "+ Add" buttons of a list of posters (QuickAdd.astro): one tap puts the
// poster in the cart, in the size of the list's A4 / A3 switch (SizeSwitch.astro).
import * as cart from '../lib/cart.js';
import { state, findProduct, productName, storeOpen, nudgeClosed } from '../lib/store.js';
import { fill } from '../lib/format.js';
import { priceCart, unitPrice } from '../lib/pricing.js';
import { track } from '../lib/track.js';

/** Wires `list` (inside a [data-size]). Returns wire(li, product) for cards made later. */
export function quickAdds(list) {
  const box = list.closest('[data-size]');
  const size = () => (box?.dataset.size === 'a3' ? 'a3' : 'a4');
  const label = (b, p) => b.setAttribute('aria-label', fill(b.dataset.aria, { name: productName(p), size: size().toUpperCase() }));

  function wire(li, p) {
    const b = li.querySelector('[data-quick-add]');
    b.dataset.quickAdd = p.id;
    label(b, p);
  }
  box?.addEventListener('size', () => list.querySelectorAll('[data-quick-add]').forEach((b) => {
    const p = findProduct(b.dataset.quickAdd);
    if (p) label(b, p);
  }));
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick-add]');
    const p = b && findProduct(b.dataset.quickAdd);
    if (!p) return;
    if (!storeOpen()) { nudgeClosed(); return; }
    cart.add({ type: 'catalog', id: p.id, size: size(), qty: 1, name: p.name, image: p.image, category: p.category, orient: p.orient });
    track('AddToCart', { content_ids: [p.id], content_type: 'product', value: unitPrice(size(), priceCart(cart.read(), state.settings).posterCount, state.settings) });
    const text = b.querySelector('[data-quick-label]');
    const base = b.dataset.base ?? (b.dataset.base = text.textContent);
    b.classList.add('is-done');
    text.textContent = b.dataset.added;
    setTimeout(() => { b.classList.remove('is-done'); text.textContent = base; }, 1600);
  });
  return { wire, size };
}
