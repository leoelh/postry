// Text of the ad landing pages (/lp/*, /ar/lp-*, /lp/en/*): lp.fr.json,
// lp.ary.json (Darija) and lp.en.json. Amounts are never typed there: {a4_from}, {advance}…
// come from the Settings tab and follow it live (see `rich`).
import fr from './lp.fr.json';
import ary from './lp.ary.json';
import en from './lp.en.json'; // the packs of the store, and the couple and iris ad pages
import { priceTag, packTag } from './index.js';
import { packOffer } from '../lib/tiers.js';
import { fill } from '../lib/format.js';
import { frameCm } from '../lib/frames.js';

export const lpT = (lang) => (lang === 'ar' ? ary : lang === 'en' ? en : fr);

/** Address of an ad page: /lp/couple/, /lp/en/couple/, /ar/lp-couple/. */
export const lpPath = (lang, lp) => (lang === 'ar' ? `/ar/lp-${lp}/` : lang === 'en' ? `/lp/en/${lp}/` : `/lp/${lp}/`);

/** The store number as people dial it: 212703530147 -> 0703530147. */
export const localPhone = (wa) => String(wa ?? '').replace(/^\+?212/, '0');

/** A string from the files above as HTML, its placeholders tagged so the browser can refresh them. */
export function rich(str, s, lang, extra = {}) {
  const set = (key) => `<span class="num" data-set="${key}">${s[key]}</span>`;
  const cm = (size) => `<span data-frame-cm="${size}">${frameCm(size, 'portrait', s)}</span>`;
  return fill(str, {
    a4_from: priceTag('a4_price_3plus', s.a4_price_3plus, lang),
    a4_one: priceTag('a4_price_1', s.a4_price_1, lang),
    a3_one: priceTag('a3_price_1', s.a3_price_1, lang),
    a3_from: priceTag('a3_price_3plus', s.a3_price_3plus, lang),
    advance: priceTag('advance_amount', s.advance_amount, lang),
    fee: priceTag('delivery_fee', s.delivery_fee, lang),
    iris1: priceTag('iris_price_1', s.iris_price_1, lang),
    iris_extra: priceTag('iris_extra_eye', s.iris_extra_eye, lang),
    iris2: priceTag('iris_price_2', s.iris_price_2, lang),
    free: set('free_delivery_from'),
    n3: '<span class="num">3</span>', // the last price step (src/lib/pricing.js, tierKey)
    pack3: packTag(packOffer('a4', s).total, lang, '3:a4'), // 3 A4 posters, delivery included
    cm_a4: cm('a4'), cm_a3: cm('a3'),
    wa: `<span class="num" dir="ltr" data-lp-phone>${localPhone(s.whatsapp)}</span>`,
    ...extra,
  });
}
