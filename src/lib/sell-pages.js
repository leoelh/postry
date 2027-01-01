// The ad pages with one angle each (/lp/saint-valentin, pour-lui, maman,
// chambre, fiancailles): one data file per page in src/data/sell/, with its
// products, their order and its texts. A new file is a new page (src/views/lp/Sell.astro).
const files = import.meta.glob('../data/sell/*.json', { eager: true, import: 'default' });
export const SELL_PAGES = Object.fromEntries(Object.entries(files).map(([f, d]) => [f.split('/').pop().replace('.json', ''), d]));
export const sellPagePaths = () => Object.keys(SELL_PAGES).map((angle) => ({ params: { angle } }));
