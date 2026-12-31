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
  max_uploads: 20, // photos per order (each one can be printed several times)
  store_open: true,
  iris_price_1: 219,
  iris_price_2: 269,
  iris_price_3: 319,
  iris_price_4plus: 369,
  iris_extra_eye: 50,
  iris_free_delivery: true,
  advance_amount: 80, // sent by the customer after the WhatsApp confirmation; the rest on delivery
  // Outside size of each frame, short side first (vertical); horizontal swaps them.
  a4_frame_cm: '23 × 30',
  a3_frame_cm: '30 × 40',
  // Photo gifts (templates): 0 = the poster prices. Shown on the shop once templates_open is TRUE.
  template_price_a4: 0,
  template_price_a3: 0,
  // Only when the sheet says TRUE: the site must never promise a free delivery the server would charge.
  template_free_delivery: false,
  templates_open: false,
};

// The starter posters (the owner's 5, then the Postry Originals); images ship in /public/art.
export const DEFAULT_PRODUCTS = [
  { id: 'toi-contre-toi', name: { en: "It's You vs You", fr: 'Toi contre toi', ar: 'أنت ضد نفسك' }, category: 'Motivation', image: '/art/toi-contre-toi.webp', position: 1 },
  { id: 'tout-va-bien', name: { en: "I'm OK", fr: 'Tout va bien', ar: 'أنا بخير' }, category: 'Humour', image: '/art/tout-va-bien.webp', position: 2 },
  { id: 'liberte', name: { en: 'Freedom', fr: 'Liberté', ar: 'الحرية' }, category: 'Ville', image: '/art/liberte.webp', position: 3 },
  { id: 'canard-perplexe', name: { en: 'Puzzled Duck', fr: 'Le canard perplexe', ar: 'البطة الحائرة' }, category: 'Humour', image: '/art/canard-perplexe.webp', position: 4 },
  { id: 'beurk-les-gens', name: { en: 'Ew, People', fr: 'Beurk, les gens', ar: 'أُف، الناس' }, category: 'Humour', image: '/art/beurk-les-gens.webp', position: 5 },
  { id: 'do-more', name: { en: "Do More", fr: "Fais plus", ar: "افعل المزيد" }, category: 'Motivation', image: '/art/do-more.webp', position: 6 },
  { id: 'formes', name: { en: "Shapes", fr: "Formes", ar: "أشكال" }, category: 'Art', image: '/art/formes.webp', position: 7 },
  { id: 'chat-noir', name: { en: "Meow", fr: "Miaou", ar: "مياو" }, category: 'Art', image: '/art/chat-noir.webp', position: 8 },
  { id: 'un-pourcent', name: { en: "1% Better Every Day", fr: "1 % chaque jour", ar: "أفضل بـ1٪ كل يوم" }, category: 'Motivation', image: '/art/un-pourcent.webp', position: 9 },
  { id: 'soleil-retro', name: { en: "Golden Hour", fr: "Soleil", ar: "الشمس" }, category: 'Art', image: '/art/soleil-retro.webp', position: 10 },
  { id: 'vinyle-rose', name: { en: "Play It Loud", fr: "Play it loud", ar: "شغّلها بصوت عالٍ" }, category: 'Art', image: '/art/vinyle-rose.webp', position: 11 },
  { id: 'discipline', name: { en: "Discipline", fr: "Discipline", ar: "الانضباط" }, category: 'Motivation', image: '/art/discipline.webp', position: 12 },
  { id: 'marguerite', name: { en: "Daisy", fr: "Marguerite", ar: "زهرة الأقحوان" }, category: 'Art', image: '/art/marguerite.webp', position: 13 },
  { id: 'cafe-dabord', name: { en: "But First, Coffee", fr: "D'abord, un café", ar: "القهوة أولًا" }, category: 'Humour', image: '/art/cafe-dabord.webp', position: 14 },
  { id: 'decoupages', name: { en: "Cut-Outs", fr: "Découpages", ar: "قصاصات" }, category: 'Art', image: '/art/decoupages.webp', position: 15 },
  { id: 'routine', name: { en: "Gym, Study, Sleep, Repeat", fr: "La routine", ar: "رياضة، دراسة، نوم، تكرار" }, category: 'Motivation', image: '/art/routine.webp', position: 16 },
  { id: 'arches-boho', name: { en: "Arches", fr: "Arches", ar: "أقواس" }, category: 'Art', image: '/art/arches-boho.webp', position: 17 },
  { id: 'focus', name: { en: "Focus", fr: "Focus", ar: "تركيز" }, category: 'Motivation', image: '/art/focus.webp', position: 18 },
  { id: 'citrons', name: { en: "Lemonade", fr: "Limonade", ar: "ليموناضة" }, category: 'Art', image: '/art/citrons.webp', position: 19 },
];
