// The eight starting designs of "Make it yours" ("Départs"). Each one is a whole
// page of ordinary items: everything in it can be moved, changed or removed.
// Small pictures of them: made by hand with scripts/starts.mjs -> public/gift/make-it-yours/starts/.
import { PAGE, freeSlots, ratioOf, readFree, savedPhotoBg, withLayout } from './gift-free.js';
import { WORDS } from './gift-words.js';

const CX = PAGE[0] / 2;
const [INK, BROWN, GREEN, RED, WHITE] = ['#191715', '#2E231C', '#1F3A2E', '#7A1C2B', '#FFFFFF'];
const photo = (x, y, w, h, rot = 0, shape = 'straight') => ({ type: 'photo', x, y, w, h, rot, shape });
const st = (src, x, y, w, rot = 0, ink = undefined) => ({ type: 'sticker', src, x, y, w, rot, ...(ink ? { ink } : {}) });
const em = (src, x, y, w, rot = 0) => ({ type: 'emoji', src, x, y, w, rot });
const tx = (word, font, ink, size, x, y, rot = 0) => ({ type: 'text', word, font, ink, size, x, y, rot });

const MADE = {
  polaroids: { shape: 'polaroid', bg: ['texture', 'kraft'], items: [
    st('paper-letter', 516, 124, 220, 9), st('paper-news-tear', 92, 742, 250, -14),
    photo(176, 262, 232, 282, -7, 'polaroid'), photo(420, 318, 226, 274, 6, 'polaroid'), photo(190, 568, 226, 274, 5, 'polaroid'), photo(424, 612, 232, 282, -5, 'polaroid'),
    st('tape-rose-dots', 176, 124, 120, -11), st('tape-sage-stripes', 430, 184, 118, 9), st('tape-cherries', 186, 432, 118, 4), st('tape-paper', 428, 474, 116, -8),
    st('flower-spray-red', 68, 420, 92, -12), st('heart-red-1', 304, 446, 62, 10), st('seal-bordeaux', 540, 458, 72, 12),
    tx('story', 'handwritten', BROWN, 58, 220, 68, -3), tx('since', 'handwritten', BROWN, 26, 424, 786, -2), st('doodle-arrow-loop', 276, 760, 96, -14, BROWN)] },
  letter: { shape: 'straight', bg: ['color', '#6B1D2A'], items: [
    st('paper-crumpled', CX, 392, 568, 0), photo(CX, 268, 306, 352, -2), st('tape-ivory-script', CX - 4, 92, 176, -4),
    tx('love', 'handwritten', RED, 54, 232, 500, -3), tx('letter', 'handwritten', BROWN, 30, CX, 590, -2),
    st('post-envelope-red', 420, 735, 262, -4), st('seal-bordeaux', 196, 716, 124, -10), st('flower-rose-dry', 90, 590, 84, -18), st('flower-fern', 532, 470, 104, 24), st('post-stamp-heart', 508, 146, 82, 9)] },
  gingham: { shape: 'polaroid', bg: ['pattern', 'gingham-rose'], items: [
    photo(CX, 340, 404, 486, -2, 'polaroid'), st('tape-bordeaux-hearts', 118, 128, 150, -40), st('tape-bordeaux-hearts', 474, 122, 150, 36),
    st('bow-red', CX - 6, 112, 176, 2), st('label-cream', CX, 668, 356, 2), tx('you', 'title', RED, 56, CX, 662, 2), tx('forever', 'handwritten', BROWN, 31, CX, 772, 1),
    st('cherries', 92, 742, 104, -10), st('heart-pink-1', 506, 752, 76, 12), st('heart-red-2', 548, 690, 42, 24)] },
  birthday: { shape: 'polaroid', bg: ['texture', 'water-rose'], items: [
    st('party-bunting', CX, 62, 560, 0), st('party-confetti', CX, 250, 500, 0),
    photo(206, 372, 272, 334, -5, 'polaroid'), photo(428, 476, 236, 290, 6, 'polaroid'), st('tape-daisies', 200, 206, 134, -8), st('tape-rose-dots', 438, 330, 126, 9),
    st('party-balloons', 526, 232, 118, 6), st('party-cake', 122, 650, 164, -4), st('party-gift', 262, 690, 92, 5), em('1f389', 540, 660, 60, 10),
    tx('birthday', 'title', RED, 47, 246, 146), tx('wish', 'handwritten', BROWN, 33, 414, 756, -2)] },
  grid: { shape: 'straight', layout: 'full', bg: ['color', '#FFFFFF'], photos: 9, items: [
    st('label-cream', CX, 424, 330, -3), tx('year', 'handwritten', INK, 42, CX, 420, -3), st('tape-black', CX + 6, 356, 118, 3), st('thing-camera', 500, 742, 138, 9),
    st('doodle-sparkle-1', 82, 90, 56, 0, WHITE), st('doodle-sparkle-2', 122, 138, 30, 0, WHITE), st('doodle-heart-loop', 520, 92, 70, 12, WHITE)] },
  minimal: { shape: 'arch', bg: ['color', '#FAF5EA'], items: [
    tx('family', 'title', GREEN, 84, CX, 112), photo(CX, 438, 384, 500, 0, 'arch'), tx('tiny', 'simple', GREEN, 17, CX, 752), st('doodle-branch', 92, 690, 64, -12, '#93A488'), st('doodle-heart-thin', CX, 794, 20, 0, RED)] },
  scrapbook: { shape: 'torn', bg: ['pattern', 'grid-cream'], items: [
    st('paper-kraft', 446, 200, 290, 6), st('paper-news', 118, 640, 226, -9),
    photo(206, 250, 306, 352, -4, 'torn'), photo(438, 424, 254, 300, 5, 'torn'), photo(206, 606, 288, 244, 3, 'torn'),
    st('tape-terracotta-checks', 196, 76, 142, 3), st('tape-blue-gingham', 452, 278, 130, 9), st('flower-yellow', 524, 622, 122, 10), st('thing-star', 72, 440, 86, -10), st('thing-butterfly', 66, 92, 88, -14), st('heart-navy', 338, 500, 82, 6),
    st('label-kraft', 388, 730, 340, -3), tx('friends', 'handwritten', BROWN, 42, 388, 726, -3), tx('best', 'simple', BROWN, 15, 396, 810, -2)] },
  film: { shape: 'straight', bg: ['texture', 'linen'], items: [
    ...[0, 1, 2, 3].map((i) => photo(176, 163.5 + i * 171.6, 234, 162)), st('frame-film-tall', 176, 421, 330, 0),
    photo(436, 322, 232, 292, 4, 'polaroid'), st('tape-clear-2', 440, 176, 118, -5), st('seal-bordeaux', 532, 476, 76, 10),
    tx('scene', 'title', INK, 38, 464, 592), tx('cut', 'handwritten', RED, 30, 456, 690, -3), st('doodle-star-1', 388, 762, 46, -8, INK), st('doodle-heart-scribble', 456, 766, 54, 6, '#C8434A'), st('doodle-star-3', 524, 762, 46, 10, INK)] },
};
export const STARTS = Object.keys(MADE);

/** One of them as project.free, its texts in this language. */
export function startOf(id, lang = 'en') {
  const { shape, layout = 'free', bg: [type, value], items, photos = 0 } = MADE[id];
  const all = [...Array.from({ length: photos }, () => photo(CX, CX, 150, 190)), ...items];
  let n = 0;
  const raw = {
    layout: 'free', shape, bg: { type, value },
    items: all.map(({ word, ...it }, z) => ({
      ...it, z, ...(it.type === 'photo' ? { src: ++n } : {}), ...(it.type === 'sticker' ? { h: it.w * ratioOf(it) } : {}),
      ...(word ? { text: WORDS[word][lang] ?? WORDS[word].en } : {}),
    })),
  };
  const free = readFree(raw);
  return layout === 'free' ? free : withLayoutKept(free, layout);
}
/** In a layout, without the strips it would put behind the texts: these sit on a label. */
const withLayoutKept = (free, layout) => { const next = withLayout(free, layout); return { ...next, items: next.items.map(({ tag, ...x }) => x) }; };

/** What the project rules (gift.js) need of this gift: they never load it for the other designs. */
export const rules = {
  fresh: (lang) => startOf(STARTS[0], lang),
  read: readFree,
  places: freeSlots,
  background: savedPhotoBg,
};
