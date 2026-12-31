// The posters of the home page's three stories (src/views/Home.astro).
// Pure: no DOM, so the tests can read it.
//
// Girls: its first poster ticked Featured in the sheet; until one is ticked,
// the owner's pick (Pink Leopard), then simply the first of the category.
// Cars: the headline says "Ferrari", so the picture is always a Ferrari.

const GIRLS = { category: 'Girls', pick: 'draft-309' };
const CARS = { category: 'Voitures', pick: 'draft-285' }; // Ferrari SF-24

const named = (p) => Object.values(p.name ?? {}).join(' ');

/** @param {Array} products  bakedCatalog().products (active, sorted by position) */
export function storyPosters(products) {
  const girls = products.filter((p) => p.category === GIRLS.category);
  const ferraris = products.filter((p) => p.category === CARS.category && /ferrari/i.test(named(p)));
  return {
    girls: girls.find((p) => p.featured) ?? girls.find((p) => p.id === GIRLS.pick) ?? girls[0],
    cars: ferraris.find((p) => p.featured) ?? ferraris.find((p) => p.id === CARS.pick) ?? ferraris[0],
  };
}

const TRIO = ['draft-090', 'draft-149', 'draft-150']; // Amore, Mon Chéri, Ciao Bella

/** Three posters for her room: the featured ones first, then the owner's trio. */
export function girlsTrio(products) {
  const girls = products.filter((p) => p.category === GIRLS.category);
  const trio = TRIO.map((id) => girls.find((p) => p.id === id)).filter(Boolean);
  return [...new Set([...girls.filter((p) => p.featured), ...trio, ...girls])].slice(0, 3);
}

/** The A4 beside the big Ferrari: another car, a featured one first. */
export function carBeside(products) {
  const big = storyPosters(products).cars;
  const cars = products.filter((p) => p.category === CARS.category && p !== big);
  return cars.find((p) => p.featured) ?? cars[0];
}
