// The ad pages with one angle each (/lp/saint-valentin, pour-lui, maman,
// chambre, cadeau, objectifs): one data file per page in src/data/sell/, with its
// products, their order and its texts. A new file is a new page (src/views/lp/Sell.astro).
const files = import.meta.glob('../data/sell/*.json', { eager: true, import: 'default' });
export const SELL_PAGES = Object.fromEntries(Object.entries(files).map(([f, d]) => [f.split('/').pop().replace('.json', ''), d]));
/** Pages that are gone, and where their links lead now (Moved.astro). */
export const MOVED = { fiancailles: 'cadeau' };
export const sellPagePaths = () => [...Object.keys(SELL_PAGES), ...Object.keys(MOVED)].map((angle) => ({ params: { angle } }));
