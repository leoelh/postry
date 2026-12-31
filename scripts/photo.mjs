// One photo -> AVIF and WebP at several widths, compressed like the posters, for
// components/Photo.astro. Run by hand when a photo changes; the results are committed.
//   node scripts/photo.mjs <photo> <public/where/name> <widths> [left,top,width,height] [fine]
// Never wider than the photo itself. `fine`: for a picture that fills a screen (WebP 85, and AVIF as good as a JPEG at 85).
// The two hero photos of the couple and iris ad pages were made with:
//   node scripts/photo.mjs incoming/iris/photo_2026-12-06_23-08-37.jpg public/iris/hero-hand 480,800,1200
//   node scripts/photo.mjs incoming/iris/photo_2026-12-06_23-08-37.jpg public/iris/hero-close 480,700 170,180,700,620
import sharp from 'sharp';
import { ENC } from './encode.mjs';

const [src, out, widths, crop, fine] = process.argv.slice(2);
if (!widths) { console.error('node scripts/photo.mjs <photo> <public/where/name> <widths> [left,top,width,height] [fine]'); process.exit(1); }
let base = sharp(src).rotate();
if (crop) {
  const [left, top, width, height] = crop.split(',').map(Number);
  base = base.extract({ left, top, width, height });
}
const buf = await base.toBuffer();
const FINE = { avif: (x) => x.avif({ quality: 60, effort: 7 }), webp: (x) => x.webp({ quality: 85, effort: 6 }) };
for (const w of widths.split(',').map(Number)) {
  for (const [ext, enc] of Object.entries(fine ? FINE : ENC)) {
    const r = await enc(sharp(buf).resize({ width: w, withoutEnlargement: true })).toFile(`${out}-${w}.${ext}`);
    console.log(`${out}-${w}.${ext} ${r.width}x${r.height} ${(r.size / 1024).toFixed(0)} KB`);
  }
}
