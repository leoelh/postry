// Customer proof shown as Instagram-style story highlights on the home page.
// Screenshots live in /public/reviews (names, numbers and profile pictures
// blurred). Each highlight is one circle; its items play as stories in order.
// `label` is a key of T.reviews.labels; `cover` is an image or an icon name.
const shot = (n) => ({ src: `/reviews/review-${n}.webp`, w: 720, h: 1480 });

export const HIGHLIGHTS = [
  { id: 'walls', label: 'walls', cover: { src: '/reviews/review-5.webp' }, items: [2, 5, 6].map(shot) },
  { id: 'reviews', label: 'reviews', cover: { src: '/reviews/review-2.webp' }, items: [10, 9, 16].map(shot) },
  { id: 'delivery', label: 'delivery', cover: { icon: 'truck' }, items: [13, 17].map(shot) },
];
