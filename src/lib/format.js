// Formatting helpers shared by the build (Astro) and the browser.
// Kept separate from i18n/index.js so the browser never downloads all three dictionaries.

/** Currency label: "DH" (fr), "MAD" (en) or "درهم" (ar). */
export const currency = (lang) => ({ ar: 'درهم', fr: 'DH' })[lang] ?? 'MAD';

/** 139 -> "139"; 49.5 -> "49,50" (fr/ar) or "49.50" (en). Western digits in every language. */
export const amount = (n, lang) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', lang === 'en' ? '.' : ',');
};

/** "139 MAD" / "139 درهم". */
export const money = (n, lang) => `${amount(n, lang)} ${currency(lang)}`;

/** Replace {name} placeholders. */
export const fill = (str, vars = {}) => String(str ?? '').replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

/**
 * Pick a plural form and fill {n}: plural({one:'{n} poster', other:'{n} posters'}, 3, 'en').
 * Forms are keyed by Intl.PluralRules categories (Arabic uses zero/one/two/few/many/other).
 */
export const plural = (forms, n, lang, vars = {}) => {
  if (typeof forms === 'string') return fill(forms, { n, ...vars });
  // An explicit zero form wins (French counts 0 as "one" otherwise).
  const cat = n === 0 && forms.zero ? 'zero' : new Intl.PluralRules(lang).select(n);
  return fill(forms[cat] ?? forms.other, { n, ...vars });
};
