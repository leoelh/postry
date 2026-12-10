// How pictures are compressed, everywhere on the site (posters.mjs, photo.mjs).
export const ENC = {
  avif: (s) => s.avif({ quality: 50, effort: 4 }),
  webp: (s) => s.webp({ quality: 72, effort: 5 }),
};
