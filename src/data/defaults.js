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

// Placeholder artwork lives in /public/art until real product images arrive.
export const DEFAULT_PRODUCTS = [
  { id: 'majorelle', name: { en: 'Majorelle', fr: 'Majorelle', ar: 'ماجوريل' }, category: 'Morocco', image: '/art/majorelle.svg', position: 1 },
  { id: 'atlas', name: { en: 'Atlas Dusk', fr: "Crépuscule de l'Atlas", ar: 'غروب الأطلس' }, category: 'Nature', image: '/art/atlas.svg', position: 2 },
  { id: 'zellige', name: { en: 'Zellige', fr: 'Zellige', ar: 'زليج' }, category: 'Abstract', image: '/art/zellige.svg', position: 3 },
  { id: 'dunes', name: { en: 'Erg Chebbi', fr: 'Erg Chebbi', ar: 'عرق الشبي' }, category: 'Nature', image: '/art/dunes.svg', position: 4 },
  { id: 'arches', name: { en: 'Medina Arches', fr: 'Arches de la Médina', ar: 'أقواس المدينة' }, category: 'Morocco', image: '/art/arches.svg', position: 5 },
  { id: 'essaouira', name: { en: 'Essaouira Blue', fr: 'Essaouira Bleue', ar: 'الصويرة الزرقاء' }, category: 'Morocco', image: '/art/essaouira.svg', position: 6 },
  { id: 'sun', name: { en: 'Sahara Sun', fr: 'Soleil du Sahara', ar: 'شمس الصحراء' }, category: 'Abstract', image: '/art/sun.svg', position: 7 },
  { id: 'riad', name: { en: 'Riad Fountain', fr: 'Fontaine du Riad', ar: 'نافورة الرياض' }, category: 'Abstract', image: '/art/riad.svg', position: 8 },
];
