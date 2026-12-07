import fr from './fr.json';
import en from './en.json';
import ar from './ar.json';

// English is the main language: it lives at the site root.
export const LANGS = ['en', 'fr', 'ar'];

export const LANG_META = {
  en: { dir: 'ltr', short: 'EN', name: 'English', prefix: '', locale: 'en_US' },
  fr: { dir: 'ltr', short: 'FR', name: 'Français', prefix: '/fr', locale: 'fr_MA' },
  ar: { dir: 'rtl', short: 'ع', name: 'العربية', prefix: '/ar', locale: 'ar_MA' },
};

const DICTS = { fr, en, ar };

export const t = (lang) => DICTS[lang];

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
