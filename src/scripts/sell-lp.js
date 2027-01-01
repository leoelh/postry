// The ad pages with one angle each (src/views/lp/Sell.astro). The cart, the packs
// and the live prices are those of every ad page (lp.js); the order form is the
// shop's, in the cart (CartDrawer.astro).
import LIST from '../data/templates.json';
import * as cart from '../lib/cart.js';
import { builtIn, state, lang, findProduct, giftTemplates } from '../lib/store.js';
import { giftsShown } from '../lib/gift-open.js';
import { money } from '../lib/format.js';
import { packOffer } from '../lib/tiers.js';
import { eligible, ordered, searchable, searchPosters, under } from '../lib/lp.js';
import { cardSig, fillCard } from '../lib/card.js';
import { whatsappText } from '../lib/order.js';
import { lpName, trackCustom } from '../lib/track.js';
import { noteTemplate } from '../lib/source.js';
import { startSteps, step } from '../lib/steps.js';
import { backgroundVideo } from '../lib/video.js';
import { quickAdds } from './quick-add.js';
import { builder, setBuilder } from './lp-packs.js';

const K = JSON.parse(document.getElementById('sell-t').textContent);
const info = window.postryLp;
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const openOrder = () => document.dispatchEvent(new CustomEvent('cart:open', { detail: { form: true } }));

// ---------- The products: one tap each ----------
const grid = document.querySelector('[data-sell-grid]');
if (grid) quickAdds(grid);
function paint() {
  if (grid) {
    // The first ones still in the shop.
    let left = Number(grid.dataset.show);
    $$('[data-poster]', grid).forEach((li) => {
      li.hidden = !(findProduct(li.dataset.poster) && left-- > 0);
    });
  }
  const on = giftsShown(state.settings) ? new Set(giftTemplates(LIST).map((t) => t.id)) : new Set();
  $$('[data-gift]').forEach((li) => (li.hidden = !on.has(li.dataset.gift)));
  // "less than 300 DH": follows the price of three posters.
  $$('[data-under]').forEach((n) => (n.textContent = money(under(packOffer('a4', state.settings).total), lang)));
}
document.addEventListener('store:update', paint);
paint();

// ---------- Every poster: search and categories (LpPosters.astro) ----------
const box = document.querySelector('[data-posters]');
const listEl = box.querySelector('[data-pp-grid]');
const quick = quickAdds(listEl);
const first = box.dataset.first.split(',');
const SHOW = Number(box.dataset.show) - (matchMedia('(min-width: 64rem)').matches ? 0 : 2);
const cards = new Map($$('li', listEl).map((li) => [cardSig([findProduct(li.dataset.id) ?? builtIn.find((p) => p.id === li.dataset.id)]), li]));
let cat = '', query = '', limit = SHOW;
function cardFor(p) {
  const key = cardSig([p]);
  if (!cards.has(key)) {
    const li = box.querySelector('[data-pp-tpl]').content.firstElementChild.cloneNode(true);
    li.dataset.id = p.id;
    fillCard(li, p, { plain: true });
    quick.wire(li, p);
    cards.set(key, li);
  }
  return cards.get(key);
}
function paintList() {
  const all = ordered(eligible(state.products), first);
  // A search looks everywhere, as in the packs' window.
  const list = query || cat ? searchPosters(query ? ordered(searchable(state.products), first) : all, query, cat) : all;
  const now = list.slice(0, limit).map(cardFor);
  if (now.length !== listEl.children.length || now.some((li, i) => listEl.children[i] !== li)) listEl.replaceChildren(...now);
  $$('[data-pp-cat]', box).forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.ppCat === cat));
    b.hidden = Boolean(b.dataset.ppCat) && !all.some((p) => p.category === b.dataset.ppCat);
  });
  box.querySelector('[data-pp-none]').hidden = list.length > 0;
  box.querySelector('[data-pp-more]').hidden = list.length <= limit;
}
box.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pp-cat], [data-pp-more]');
  if (!b) return;
  if (b.hasAttribute('data-pp-more')) limit += SHOW * 2;
  else { cat = b.dataset.ppCat; limit = SHOW; }
  paintList();
});
box.querySelector('[data-pp-search]').addEventListener('input', (e) => { query = e.target.value.trim(); cat = ''; limit = SHOW; paintList(); });
document.addEventListener('store:update', paintList);
paintList();
listEl.dataset.on = '';

// ---------- Made with their eyes or their photos: it unfolds in the page ----------
const unfold = (name) => document.querySelector(`[data-fold="${name}"]`)?.removeAttribute('hidden');
$$('[data-iris-go]').forEach((b) => b.addEventListener('click', () => {
  unfold('iris');
  // One, two or the whole family: the choice comes first, with the page's own one ticked.
  document.dispatchEvent(new CustomEvent('iris:set', { detail: { eyes: Number(b.dataset.irisGo), step: 1 } }));
}));
// "Your photo": one big frame, unless they already started a pack. Before lp.js puts the photo in it.
document.addEventListener('change', (e) => {
  if (!e.target.matches?.('[data-own-photo]') || !e.target.files.length) return;
  if (builder.slots.every((x) => !x || x.auto)) setBuilder({ n: 1, mode: 'a3' });
}, true);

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
