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

// Moroccan Darija (Arabic script): only the ad landing pages use it. It is the
// Arabic site with Darija wording on top, so layout, prices (درهم) and orders
// stay exactly the Arabic ones (lang stays 'ar').
const DIALECTS = { darija: merge(ar, ary) };

/**
 * Strings for a language. A page can ask for a dialect by setting
 * Astro.locals.dialect = 'darija'; components pass it along:
 * t(lang, Astro.locals.dialect).
 */
export const t = (lang, dialect) => (lang === 'ar' && dialect && DIALECTS[dialect]) || DICTS[lang];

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
