import { defineConfig } from 'astro/config';
import earlyScripts from './scripts/early-scripts.mjs';
import emojiPictures from './scripts/emoji.mjs';

// Static build: `npm run build` writes plain HTML/CSS/JS to dist/ for Netlify.
export default defineConfig({
  // The live domain (used for canonical and hreflang URLs).
  site: 'https://postry.store',
  trailingSlash: 'ignore',
  // The styles are in the page itself: nothing to fetch before the first paint.
  build: { format: 'directory', inlineStylesheets: 'always' },
  integrations: [earlyScripts(), emojiPictures()],
});
