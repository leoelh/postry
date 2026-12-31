// Poster cards in the browser: the same card as components/ProductCard.astro,
// filled from its <template>. Only used for what the HTML does not already show
// (the rest of a long list, or a change in the sheet).
import { lang, links, catLabel, productName, paintPoster, paintPrices } from './store.js';

/** What a list of posters shows; two equal lists need no new cards. */
export const cardSig = (list) => list.map((p) => `${p.id}|${p.image}|${p.category}|${productName(p)}`).join(',');

/** A name in the cart or a list. On the Arabic pages, one in Latin letters keeps the English look and word order. */
export function paintName(el, text) {
  el.textContent = text;
  if (lang !== 'ar') return;
  const latin = !/[\u0600-\u06ff]/.test(text);
  el.lang = latin ? 'en' : 'ar';
  el.dir = latin ? 'ltr' : 'rtl';
}

/** Fill a cloned card. `plain`: no link and no language marks (landing pages). */
export function fillCard(li, p, { plain = false, eager = false } = {}) {
  const name = productName(p);
  const a = li.querySelector('.product');
  a.dataset.product = p.id;
  if (plain) a.removeAttribute('href');
  else a.href = `${links.catalog}?p=${encodeURIComponent(p.id)}`;
  li.querySelector('.fr').classList.toggle('fr--land', p.orient === 'landscape');
  const img = li.querySelector('img');
  if (eager) img.loading = 'eager';
  img.alt = name;
  paintPoster(img, p);
  const nameEl = li.querySelector('[data-name]');
  nameEl.textContent = name;
  if (lang === 'ar' && !plain) { nameEl.lang = 'en'; nameEl.dir = 'ltr'; } // English names keep the English look
  li.querySelector('[data-cat-label]').textContent = catLabel(p.category);
  paintPrices(li); // the template has the prices of the day the site was built
  return li;
}
