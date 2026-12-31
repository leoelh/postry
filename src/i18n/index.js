import fr from './fr.json';
import en from './en.json';
import ar from './ar.json';
import ary from './ary.json';

// English is the main language: it lives at the site root.
export const LANGS = ['en', 'fr', 'ar'];

export const LANG_META = {
  en: { dir: 'ltr', short: 'EN', name: 'English', prefix: '', locale: 'en_US' },
  fr: { dir: 'ltr', short: 'FR', name: 'Français', prefix: '/fr', locale: 'fr_MA' },
  ar: { dir: 'rtl', short: 'ع', name: 'العربية', prefix: '/ar', locale: 'ar_MA' },
};

const DICTS = { fr, en, ar };

/** Deep merge: `over` replaces matching keys of `base`; arrays are replaced whole. */
const merge = (base, over) => {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], over[k]) : over[k];
  return out;
};

// Moroccan Darija (Arabic script): the Arabic site speaks Darija (owner's
// choice, 2026-12-08). It is the Arabic dictionary with Darija wording on top,
// so layout, prices (درهم) and orders stay exactly the Arabic ones (lang stays 'ar').
const DARIJA = merge(ar, ary);

// On the Arabic shop pages the big section titles stay in English (owner's
// choice), as do poster names and categories (see Base.astro, catEn).
// Rendered with lang="en" (SplitText, enAttrs below) so they get the English look.
const EN_TITLES = [
  'hero.giant', 'hero.story.titles', 'featured.title', 'ladder.title', 'styles.title', 'yd.title', 'irisHome.title',
  'how.title', 'faq.title', 'reviews.title', 'quality.title', 'home.stories.title', 'go.title',
  'packs.title', 'packs.ready', 'packs.home',
  'catalog.title', 'catalog.more.title', 'design.title', 'design.tips.title',
  'irisPage.title', 'irisPage.how.title', 'checkout.title', 'thanks.title', 'win.wall', 'gift.title', 'gift.pageTitle', 'gift.models',
  'irisPage.size.title', 'irisPage.pick.title', 'irisPage.pick.em',
  'catalog.titleEm', 'cart.headline', 'checkout.where', 'win.pack.title', 'win.alike',
];
const at = (o, path) => path.split('.').reduce((v, k) => v?.[k], o);
const withEnglishTitles = (base) => {
  const over = {};
  for (const path of EN_TITLES) {
    const keys = path.split('.');
    let o = over;
    keys.slice(0, -1).forEach((k) => (o = o[k] ??= {}));
    o[keys.at(-1)] = at(en, path);
  }
  return merge(base, over);
};

const DIALECTS = {
  site: withEnglishTitles(DARIJA), // the Arabic shop pages
  darija: DARIJA,                  // the Darija ad landing pages (/ar/darija, /ar/darija-iris)
  msa: ar,                         // standard Arabic: legal texts, /ar/lp, /ar/lp-iris
};

/**
 * Strings for a language. Arabic pages get the Darija site wording unless the
 * page sets Astro.locals.dialect ('darija' or 'msa'); components pass it along:
 * t(lang, Astro.locals.dialect).
 */
export const t = (lang, dialect) => (lang === 'ar' ? DIALECTS[dialect] ?? DIALECTS.site : DICTS[lang]);

/** lang="en" dir="ltr" for an English title on an Arabic page (it keeps the English look). */
export const enAttrs = (text, lang) =>
  lang === 'ar' && text && !/[؀-ۿ]/.test(String(text)) ? { lang: 'en', dir: 'ltr' } : {};

/** URL of a page in a language: href('fr', 'catalogue') -> '/fr/catalogue'. */
export const href = (lang, slug = '') =>
  `${LANG_META[lang].prefix}/${slug}`.replace(/\/+$/, '') || '/';

/** Static paths for a page generated in every language ("/", "/fr", "/ar"). */
export const langPaths = () =>
  LANGS.map((lang) => ({ params: { lang: lang === 'en' ? undefined : lang }, props: { lang } }));

export { fill, currency, amount, money, plural } from '../lib/format.js';
import { currency, amount } from '../lib/format.js';

/**
 * Price as HTML, tagged with its Settings key so the browser can refresh it
 * from the live Google Sheet: priceTag('a4_price_1', 139, 'fr').
 */
export const priceTag = (key, value, lang) =>
  `<span class="price" data-price="${key}"><span class="num">${amount(value, lang)}</span> <span class="cur">${currency(lang)}</span></span>`;

/**
 * Total of a pack, delivery included, as HTML the browser refreshes from the
 * live Settings (store.js hydrate): packTag(297, 'fr', '3:a4').
 */
export const packTag = (total, lang, spec = '3:a4') =>
  `<span class="price" data-pack-total="${spec}"><span class="num">${amount(total, lang)}</span> <span class="cur">${currency(lang)}</span></span>`;
