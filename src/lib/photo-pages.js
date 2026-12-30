// The photo gift ad pages (/lp/photo-love …): one data file per page in
// src/data/lp/. Everything on a page is there: its texts, designs and their
// order, the "most chosen" design, the deadline. A new file is a new page.
const files = import.meta.glob('../data/lp/*.json', { eager: true, import: 'default' });
export const PHOTO_PAGES = Object.fromEntries(Object.entries(files).map(([f, d]) => [f.split('/').pop().replace('.json', ''), d]));
export const photoPagePaths = () => Object.keys(PHOTO_PAGES).map((page) => ({ params: { page } }));
