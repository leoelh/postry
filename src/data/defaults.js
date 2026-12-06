// Fallback data used at build time and until the live Google Sheet answers.
// The sheet's Settings and Products tabs are the source of truth: the site
// refreshes from them in the browser, and Apps Script recomputes every total.

export const DEFAULT_SETTINGS = {
  a4_price_1: 139,
  a4_price_2: 109,
  a4_price_3plus: 99,
  a3_price_1: 179,
  a3_price_2: 159,
  a3_price_3plus: 149,
  delivery_fee: 35,
  free_delivery_from: 3,
  discount_from: 5,
  discount_percent: 10,
  whatsapp: '212703530147',
  instagram: 'https://www.instagram.com/postry_art/',
  max_uploads: 6,
  store_open: true,
  iris_price_1: 219,
  iris_price_2: 269,
  iris_price_3: 319,
  iris_price_4plus: 369,
  iris_extra_eye: 50,
  iris_free_delivery: true,
};

// The starter posters; their images ship with the site in /public/art.
export const DEFAULT_PRODUCTS = [
  { id: 'toi-contre-toi', name: { en: "It's You vs You", fr: 'Toi contre toi', ar: 'أنت ضد نفسك' }, category: 'Motivation', image: '/art/toi-contre-toi.webp', position: 1 },
  { id: 'tout-va-bien', name: { en: "I'm OK", fr: 'Tout va bien', ar: 'أنا بخير' }, category: 'Humour', image: '/art/tout-va-bien.webp', position: 2 },
  { id: 'liberte', name: { en: 'Freedom', fr: 'Liberté', ar: 'الحرية' }, category: 'Ville', image: '/art/liberte.webp', position: 3 },
  { id: 'canard-perplexe', name: { en: 'Puzzled Duck', fr: 'Le canard perplexe', ar: 'البطة الحائرة' }, category: 'Humour', image: '/art/canard-perplexe.webp', position: 4 },
  { id: 'beurk-les-gens', name: { en: 'Ew, People', fr: 'Beurk, les gens', ar: 'أُف، الناس' }, category: 'Humour', image: '/art/beurk-les-gens.webp', position: 5 },
];
