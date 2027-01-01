// Run by hand when a starting design of "Make it yours" changes: draws the small
// pictures the editor shows, with the editor's own code, in each language.
//   npx astro dev --port 4420      (in another window)
//   node scripts/starts.mjs http://localhost:4420 <folder with node_modules/playwright-core>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const [, , site = 'http://localhost:4420', tools = '.'] = process.argv;
const { chromium } = createRequire(path.resolve(tools, 'x.js'))('playwright-core');
const OUT = 'public/gift/make-it-yours/starts';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
await page.goto(`${site}/legal`).catch(() => page.goto(site));
const starts = await page.evaluate(async () => (await import('/src/lib/gift-starts.js')).STARTS);
for (const id of starts) {
  for (const lang of ['fr', 'en', 'ar']) {
    const url = await page.evaluate(async ([start, l]) => {
      const [{ startOf }, { snapshot, loadView }] = await Promise.all([import('/src/lib/gift-starts.js'), import('/src/lib/gift-draw.js')]);
      const view = await loadView({ free: true, id: 'make-it-yours', name: '' });
      const c = await snapshot(view, { free: startOf(start, l), photos: {} }, new Map(), 1754);
      return c.toDataURL('image/png');
    }, [id, lang]);
    await sharp(Buffer.from(url.split(',')[1], 'base64')).resize(300).webp({ quality: 80 }).toFile(path.join(OUT, `${id}-${lang}.webp`));
    // The first one is what a new visitor sees until they touch something: as sharp as the page.
    if (id === starts[0]) await sharp(Buffer.from(url.split(',')[1], 'base64')).resize(1000).webp({ quality: 76 }).toFile(path.join(OUT, `page-${lang}.webp`));
    if (process.env.BIG && lang === 'fr') fs.writeFileSync(path.join(process.env.BIG, `${id}.png`), Buffer.from(url.split(',')[1], 'base64'));
  }
}
await browser.close();
console.log(`${starts.length} starting designs`);
