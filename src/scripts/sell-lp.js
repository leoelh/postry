// The ad pages with one angle each (src/views/lp/Sell.astro). The cart, the packs
// and the live prices are those of every ad page (lp.js); the order form is the
// shop's, in the cart (CartDrawer.astro).
import LIST from '../data/templates.json';
import * as cart from '../lib/cart.js';
import { state, lang, findProduct, giftTemplates } from '../lib/store.js';
import { giftsShown } from '../lib/gift-open.js';
import { money } from '../lib/format.js';
import { packOffer } from '../lib/tiers.js';
import { under } from '../lib/lp.js';
import { whatsappText } from '../lib/order.js';
import { lpName, trackCustom } from '../lib/track.js';
import { noteTemplate } from '../lib/source.js';
import { startSteps, step } from '../lib/steps.js';
import { backgroundVideo } from '../lib/video.js';
import { quickAdds } from './quick-add.js';

const K = JSON.parse(document.getElementById('sell-t').textContent);
const info = window.postryLp;
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const openOrder = () => document.dispatchEvent(new CustomEvent('cart:open', { detail: { form: true } }));

// ---------- The products: one tap each ----------
const grid = document.querySelector('[data-sell-grid]');
if (grid) quickAdds(grid);
let chip = 'all';
function paint() {
  if (grid) {
    // The first ones still in the shop, of the passion chosen.
    let left = Number(grid.dataset.show);
    $$('[data-poster]', grid).forEach((li) => {
      li.hidden = !(li.dataset.k.split(' ').includes(chip) && findProduct(li.dataset.poster) && left-- > 0);
    });
    const on = giftsShown(state.settings) ? new Set(giftTemplates(LIST).map((t) => t.id)) : new Set();
    $$('[data-gift]', grid).forEach((li) => (li.hidden = !on.has(li.dataset.gift)));
  }
  // "less than 300 DH": follows the price of three posters.
  $$('[data-under]').forEach((n) => (n.textContent = money(under(packOffer('a4', state.settings).total), lang)));
}
document.addEventListener('store:update', paint);
paint();
$$('[data-chip]').forEach((b) => b.addEventListener('click', () => {
  chip = b.dataset.chip;
  $$('[data-chip]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  paint();
}));

// ---------- Made with their eyes or their photos: it unfolds in the page ----------
const unfold = (name) => document.querySelector(`[data-fold="${name}"]`)?.removeAttribute('hidden');
$$('[data-iris-go]').forEach((b) => b.addEventListener('click', () => {
  unfold('iris');
  // A family first says how many they are.
  document.dispatchEvent(new CustomEvent('iris:set', { detail: { eyes: Number(b.dataset.irisGo), step: 'family' in b.dataset ? 1 : 2 } }));
}));
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-lp-file]') && e.target.files.length) unfold('own'); }, true); // before lp.js puts the photo in its frame

// ---------- Ordering ----------
document.querySelector('[data-order-now]').addEventListener('click', () => {
  if (cart.count()) openOrder();
  else document.getElementById('pick').scrollIntoView({ behavior: 'smooth' });
});
// The same order, written for WhatsApp with what the form already says.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('[data-wa-order]');
  if (!a) return;
  const items = cart.read();
  const f = document.querySelector('[data-cart] [data-form]').elements;
  const city = f.city.value === '__other' ? f.cityOther.value : f.city.value;
  const text = items.length ? whatsappText({
    items, settings: state.settings, lang, strings: JSON.parse(document.getElementById('co-t').textContent),
    customer: { name: f.name.value, phone: f.phone.value, city, address: f.address.value, note: f.note.value },
  }) : K.hello;
  a.href = `https://wa.me/${state.settings.whatsapp}?text=${encodeURIComponent(text)}`;
  trackCustom('lp_whatsapp_order', { content_name: lpName(info), content_category: `v=${info.v}` });
}, true);
// Back from the photo gift editor: on to the order.
if (location.hash === '#order') {
  history.replaceState(history.state, '', location.pathname + location.search);
  if (cart.count()) openOrder();
}
addEventListener('pageshow', (e) => { if (e.persisted) document.dispatchEvent(new CustomEvent('cart:change', { detail: { items: cart.read() } })); });

// ---------- Visits (Admin ▸ Analytics) ----------
startSteps({ lp: info.lp, v: info.v, lang });
step('lp_view');
document.addEventListener('cart:change', (e) => { if (e.detail?.added) step('add_to_cart'); });
document.addEventListener('click', (e) => {
  const li = e.target.closest?.('[data-gift] a') && e.target.closest('[data-gift]');
  if (!li) return;
  noteTemplate(li.dataset.gift);
  step('template_click', { template: li.dataset.gift });
}, true);
document.querySelector('[data-more-products]').addEventListener('click', () => trackCustom('lp_more_products', { content_name: lpName(info), content_category: `v=${info.v}` }));

// ---------- The tutorials, filmed ----------
$$('[data-film]').forEach((v) => backgroundVideo(v, v.parentElement.querySelector('[data-film-btn]')));
