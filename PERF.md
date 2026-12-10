# Speed: before and after

How fast the store opens on a phone, what was changed, and what is left to decide.

## Results

**Partly measured: the owner stopped the final run early.** Only `/` and `/catalogue/` have complete before/after results.

- **Better:** pages are far lighter, text appears sooner (first paint 1.96 → 1.16 s on `/`, 1.67 → 0.93 s on `/catalogue/`) and the catalogue no longer jumps.
- **Worse:** the Lighthouse score went down on both pages, because TBT went up. The cause has not been found yet.
- **Targets missed on both pages:** LCP, TBT and score.

Targets (phone, 4G): LCP under 2.0 s, CLS under 0.05, TBT under 150 ms, score 90 or more, and before any scroll less than 900 KB on the home page and 600 KB on a landing page.

- **LCP**: when the biggest thing on the first screen is visible.
- **CLS**: how much the page jumps while loading.
- **TBT**: how long the page cannot answer a tap while loading.

### Before → after

| Page | Score | LCP | TBT | CLS | Weight | Targets |
|---|---|---|---|---|---|---|
| `/` | 92 → 81 | 2.27 → 2.35 s | 227 → 593 ms | 0.000 → 0.000 | 3927 → 706 KB | CLS and weight met; score, LCP, TBT missed |
| `/catalogue/` | 93 → 79 | 1.82 → 2.26 s | 249 → 808 ms | 0.054 → 0.000 | 2846 → 255 KB | CLS met; score, LCP, TBT missed |
| `/ar/lp/` | not measured | | | | | |
| `/ar/darija/` | not measured | | | | | |
| `/ar/lp-iris/` | not measured | | | | | |
| `/ar/darija-iris/` | not measured | | | | | |

### New landing pages

| Page | Score | LCP | TBT | CLS | Weight | Targets |
|---|---|---|---|---|---|---|
| `/lp/gift/` | not measured | | | | | |
| `/lp/fan/?c=football` | not measured | | | | | |
| `/ar/lp-gift/` | not measured | | | | | |
| `/ar/lp-fan/?c=football` | not measured | | | | | |
| `/lp/photo/`, `/ar/lp-photo/` | not measured | | | | | |
| `/lp/pack/`, `/ar/lp-pack/` | not measured | | | | | |

TBT varied a lot between runs (`/`: 154 to 529 ms before, 369 to 828 ms after), so read it as a direction, not an exact figure. Computer speed (Lighthouse `benchmarkIndex`, median): `/` 1233 before, 1381 after; `/catalogue/` 1277 before, 1367 after.

An earlier run, before the last LCP fixes and while the computer was busy, gave the new landing pages an LCP of 2.6 to 4.2 s and 460 to 612 KB. The fixes made since have not been measured.

### Second round (10 December): less freezing while loading

The cause of the high TBT is layout, not scripts: the browser worked out the position of far more than the first screen, and again each time a font arrived.

- **Landing pages:** only the first screen is laid out at once; the other sections follow one by one when the phone is free. Packs no longer put five grids inside each other.
- **Darija pages:** the headline and price lines keep their height while the Arabic font loads, so the buttons no longer move (CLS up to 0.127 before, under 0.05 now).
- **Catalogue:** the cards after the first 24 wait for the visitor's first touch or scroll.

Live version → this round, median of 3, taken in turns:

| Page | TBT, run 1 | TBT, run 2 | Read it as |
|---|---|---|---|
| `/lp/pack/` | 2390 → 1101 ms | - | better |
| `/ar/lp-gift/` | 2156 → 1659 ms | 2797 → 2780 ms | better at best |
| `/catalogue/` | (cards not yet changed) | 2689 → 2165 ms | within the noise |
| `/` | 1110 → 1212 ms | - | no change; 706 → 865 KB, for the new row of packs |

**These figures cannot be compared with the table above.** The computer was 2 to 4 times slower this time (`benchmarkIndex` 320 to 800, against about 1300). Targets for TBT are still not met here. A reliable figure needs PageSpeed Insights on the live site.

### Third round (10 December): sharper hero video, same weight

Home page, old and new in turns, median of 3 (a busy computer, `benchmarkIndex` 730 to 900: compare the two, not with the tables above):

| | Score | FCP | LCP | TBT | CLS | Weight |
|---|---|---|---|---|---|---|
| before | 57 | 0.93 s | 3.51 s | 3514 ms | 0.000 | 837 KB |
| after | 61 | 0.93 s | 2.83 s | 3259 ms | 0.000 | 839 KB |

`hero.webm` is now AV1 (404 KB, as before, but encoded from the raw clip: SSIM 0.973 to 0.988). Browsers without AV1 (iPhones before the 15 Pro) get `hero.mp4`, 2.6 MB, after the page has loaded.

### How it was measured

- Lighthouse 12, its standard phone profile (slow 4G and a slowed-down processor, both simulated). Each number is the median of 3 runs.
- "Before" is `main` at `5991596`. "After" is this branch. Both were built and served from the same computer, with compression and cache times like GitHub Pages, and tested in turns so that both saw the same conditions.
- **The real site can only be measured after the merge.** Distance to the server, GitHub's network and the live Google Sheet are not in these numbers. After publishing, run the same pages through [PageSpeed Insights](https://pagespeed.web.dev) and compare.

## What changed

**Catalog**
- The posters and prices are in the page when it arrives. Before, customers looked at an empty grid until the Google Sheet answered.
- The sheet is then checked in the background, at most every 10 minutes per visitor. A new price or a switched-off poster is corrected on the page and in the cart.
- The site is rebuilt every 30 minutes if the sheet changed, or right away with **Publish catalog** in the admin (setup: `apps-script/DEPLOY.md`, section 13).
- If the sheet does not answer, the 30-minute run and the button publish nothing and the site keeps what it had. A push to `main` is always published, with the catalog saved in the repository; the next 30-minute run brings it up to date.

**Pictures**
- Each poster is prepared in 3 sizes (320, 640 and 1080 px) as AVIF and WebP, and the phone takes the one it needs. Before, the store loaded Google's 700 px copy (up to 260 KB for one poster) and the landing pages the 1600 px one.
- Only the first row loads at once; the rest load on scroll. Printing and the admin still use the original in Drive.

**First screen**
- The styles are inside the page, so nothing has to be fetched before the first paint.
- Titles and texts at the top of the catalogue, Iris and "Your design" pages no longer wait for the scripts to appear.
- Only the font of the main title is fetched early. Arabic fonts are only on Arabic pages.
- Scripts are fetched together and at low priority, after the main picture and the fonts.

**Videos**
- They start after the page has loaded, and not with "data saver" or on 2G/3G: the still picture stays.
- Re-encoded at 720p, MP4 plus WebM. Hero: 888 KB and 403 KB. Iris tutorial: 944 KB and 706 KB. The usual quality setting (CRF 28) gave 1.07 MB and 1.41 MB, so it was lowered (CRF 30 and 32) to stay under 1 MB.

**Advertising pixels**
- They load at the first touch or once the page is quiet. The page view is kept and sent then.

## Trade-offs

- **Styles inside each page.** The first page opens faster, but the styles are sent again with every page instead of being reused. That suits visitors arriving from an ad, who mostly see one or two pages.
- **GitHub Pages cache.** GitHub tells browsers to keep every file for only 10 minutes, and this cannot be changed. File names change with their content, so keeping them for a year would be safe, but returning visitors still have to check them again. It makes no difference on a first visit.
- **Cloudflare Pages (proposal, not done).** It allows one-year caching. It would mean moving the domain and the publishing step, so it belongs in its own pull request, and only if the real site is still under target after the merge.
