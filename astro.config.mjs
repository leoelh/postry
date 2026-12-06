import { defineConfig } from 'astro/config';

// Static build: `npm run build` writes plain HTML/CSS/JS to dist/ for Netlify.
export default defineConfig({
  // The live domain (used for canonical and hreflang URLs).
  site: 'https://postry.store',
  trailingSlash: 'ignore',
  build: { format: 'directory' },
});
