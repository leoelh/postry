# Postry

Premium framed posters, FR / EN / AR. Static Astro site; orders go to the
Postry Google Sheet through the Apps Script in `apps-script/`.

## Where things live

| What | Where |
| --- | --- |
| Code | github.com/leoelh/postry |
| Hosting | GitHub Pages, rebuilt by `.github/workflows/deploy.yml` on every push to `main` |
| Domain | postry.store (Namecheap DNS points to GitHub Pages) |
| Orders, prices, products | Postry Google Sheet (Orders / Products / Settings tabs) |
| Customer photos | Google Drive, folder "Postry orders" |
| Order alerts | Email + Telegram bot @Postry_Orders_Bot |
| Order script | `apps-script/Code.gs`, set-up guide in `apps-script/DEPLOY.md` |

## Working on it

```
npm install
npm run dev      # http://localhost:4321
npm test         # pricing, order and Apps Script tests
npm run build    # what GitHub runs; output in dist/
```

Settings that are not in the sheet (Apps Script URL, Meta / TikTok pixel IDs)
are in `src/config.js`. Push to `main` and the site updates in 1–2 minutes (see the repo's Actions tab).
