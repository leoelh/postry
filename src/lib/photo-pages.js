// The photo gift ad pages (/lp/photo-love …): one data file per page in
// src/data/lp/. Everything on a page is there: its texts, designs and their
// order, the "most chosen" design, the deadline. A new file is a new page.
const files = import.meta.glob('../data/lp/*.json', { eager: true, import: 'default' });
export const PHOTO_PAGES = Object.fromEntries(Object.entries(files).map(([f, d]) => [f.split('/').pop().replace('.json', ''), d]));
export const photoPagePaths = () => Object.keys(PHOTO_PAGES).map((page) => ({ params: { page } }));

/** "Order before 9 February": shown until that day begins, never after. Written into the page as it is (PhotoGift.astro). */
export function deadlineOn(date, now) {
  const [y, m, d] = String(date).split('-').map(Number);
  return now < new Date(y, m - 1, d);
}

/** The reviews of a page: `page` in src/data/reviews.json is a page, a list of pages, or left out (every page). */
export const reviewsFor = (list, page) => list.filter((r) => r.name && r.text && (!r.page || [r.page].flat().includes(page)));
