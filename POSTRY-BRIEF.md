# Postry store: build brief for Claude Code

Build the e-commerce site for **Postry**, a premium framed-poster brand based in Marrakech, Morocco. Owner: Mohamed. The site is hosted on his own domain (registered at Namecheap) through Netlify, deployed from a GitHub repo.

## 1. Business model

- Premium-quality **framed** posters only (no unframed sales).
- Three ways to buy:
  1. **Catalog**: Postry's own designs, in A4 or A3.
  2. **Your design**: the customer uploads their own image, printed and framed in A4 or A3.
  3. **Iris** (signature product): the customer photographs their eye. Postry turns it into an artistic iris print in an **A5 frame**. Couples or families upload several eyes and Postry merges them into one composition. This is an emotional gift and priced higher.
- Payment is **cash on delivery** only. Delivery covers all of Morocco. Every order is confirmed by phone or WhatsApp before shipping.
- Customers often buy mixes (e.g. 2 × A4 + 1 × A3), so pricing is by **number of posters in the cart**, not fixed bundles.

## 2. Pricing (all editable in the Google Sheet "Settings" tab, never hardcoded only)

Unit costs (owner's): A4 print 8 + frame 25 = 33 MAD; A3 print 15 + frame 35 = 50 MAD; packaging 4 MAD/order; delivery cost 35–40 MAD/order; ads about 50–100 MAD/day (budget 25 MAD/delivered order). Target: **40%+ margin after ads** on every order.

Catalog and "your design" posters (A4/A3), price per poster depends on total posters in cart:

| Posters in cart | A4 each | A3 each | Delivery |
|---|---|---|---|
| 1 | 139 | 179 | 35 |
| 2 | 109 | 159 | 35 |
| 3–4 | 99 | 149 | free |
| 5+ | 99 −10% | 149 −10% | free |

Every mix of 1–8 posters is ≥ 41.4% margin after ads at these prices.

Iris (A5): priced per number of eyes, separate settings keys `iris_price_1`, `iris_price_2`, `iris_price_3`, `iris_price_4plus`, `iris_extra_eye`. The owner sets the values. Rule to check any price: order total ≥ (product costs + 69) ÷ 0.6, where 69 = packaging 4 + delivery 40 + ads 25. Suggested starting points to confirm with the owner: 249 solo, 349 duo, 449 family of 3–4. Iris prints count toward the free-delivery poster count.

The cart shows the tier logic live, with a nudge such as "Add 1 more poster: 99 MAD each and free delivery". The Apps Script **recalculates the total server-side** from Settings; never trust the client total.

## 3. Brand and design: premium, not cheap

- Feel: a gallery or high-end print studio. Lots of white space, editorial serif headlines (e.g. Cormorant Garamond or Playfair Display) with a clean sans for text, a restrained palette (ivory/off-white, deep ink, one refined accent), and no bright discount-store colors, badges or clutter.
- Real product photography is what makes it premium. Build image slots for lifestyle mockups (posters framed in rooms) and close-ups of frame and paper quality. Until the owner sends photos, use tasteful neutral placeholders, clearly marked.
- Smooth, subtle motion only (fade/slide on scroll, hover lift on frames). Fast loading, mobile-first (most traffic is from Instagram and Meta ads on phones).
- Sections: hero, the three ways to buy (Catalog / Your design / Iris), the pricing ladder ("The more you frame, the less you pay"), catalog with category filters, the Iris experience page, quality and packaging, how ordering works (order → we call to confirm → pay on delivery), FAQ, footer with Instagram and WhatsApp.
- Languages: **French (default), English, Arabic** with full RTL layout for Arabic and a language switcher. Product names come from the sheet per language.

## 4. Iris flow (the signature experience)

- Step 1: choose the format: Solo, Duo (couple), Family (3+).
- Step 2: upload one eye photo per person, labeled (e.g. "You", "Your partner", "Child 1"). Show a short guide on how to take a good iris photo: phone macro mode or close-up, daylight near a window, no flash, eye wide open, sharp focus, and the eye filling most of the frame. Show an example of a good and a bad photo.
- Step 3: choose a style or background (e.g. black or white background; merged/overlapping or side-by-side for duo and family) and optional names/date text.
- Live preview: show the uploaded eye(s) in a circular crop inside an A5 frame mockup. Make clear the final artwork is retouched by Postry and sent for approval on WhatsApp before printing.
- Validate the image: warn if it is too small (under about 1500 px on the short side) or blurry.

## 5. Ordering backend: Google Sheet + Apps Script

Spreadsheet ID: `1rHDKtnA3yjnEtphD0a6J38yrKGOdTSDCk5DEN0IFk2o` (already exists).

- `Orders` tab columns: Order ID | Date | Customer | Phone | City | Address | Items | Qty | Total (MAD) | Status | Notes | Design files. Status values: New, Confirmed, Shipped, Delivered, Cancelled, Returned. Phone column is plain text.
- `Products` tab columns: Active | ID | Name EN | Name FR | Name AR | Category | Image (Google Drive link) | Position. The owner adds products by adding rows.
- `Settings` tab: Setting | Value | What it does. Existing keys: a4_price_1, a4_price_2, a4_price_3plus, a3_price_1, a3_price_2, a3_price_3plus, delivery_fee (35), free_delivery_from (3), discount_from (5), discount_percent (10), whatsapp (212703530147), instagram (https://www.instagram.com/postry_art/), max_uploads (6), store_open. Add the iris keys.

Apps Script web app bound to the sheet (deployed as Me / Anyone):
- `doGet?action=catalog` returns JSON `{products, settings}` from the Products and Settings tabs. It turns Drive share links into direct image URLs (`https://lh3.googleusercontent.com/d/FILE_ID=w1600`) and sets those files to anyone-with-link view. Cache for 60 s.
- `doPost` takes the order as JSON (send as `text/plain` to avoid a CORS preflight). Uploaded images arrive as base64: compress client-side to at most ~3500 px, JPEG ~0.9, and keep originals for iris. Save them to a Drive folder `Postry orders/<Order ID> - <name>` and put the folder link in "Design files". Generate the order ID server-side (`PST-YYMMDD-XXXX`), recompute the total from Settings, dedupe double submits with a client token in CacheService, append the row with status "New", and return `{ok, id, total}`.
- Sanitize every text field: trim, cap the length, and prefix values starting with `= + - @` with `'` (except phone).

After the order: show a confirmation page with the order number and a "Message us on WhatsApp" button prefilled with the order ID. If the POST fails, fall back to sending the order on WhatsApp.

The order dashboard already exists as a separate Claude artifact reading this sheet, so no admin panel is needed on the site. A protected `/admin` page is optional later.

## 6. Checkout fields

Full name, phone (validate Moroccan numbers: `^(\+?212|0)[5-7]\d{8}$` after removing spaces), city (dropdown of major Moroccan cities + Other), address, optional note. Show the summary (subtotal, discount, delivery, total) and "Cash on delivery".

## 7. Tracking

- Meta Pixel (ID in a config constant): PageView, ViewContent, AddToCart, InitiateCheckout, Purchase (value, currency MAD).
- Add TikTok Pixel support behind a config flag.
- UTM parameters saved with the order (add an "Source" column to Orders).

## 8. Tech and deployment

- Static site (plain HTML/CSS/JS, or Astro if useful), no paid services. Images optimized (WebP), lazy-loaded.
- Repo on GitHub, deployed on Netlify (free) with automatic deploys on push.
- Connect the Namecheap domain: in Netlify add the custom domain, then in Namecheap set the DNS records Netlify gives (or switch to Netlify DNS). Enable HTTPS.
- Config file for: Apps Script URL, Meta Pixel ID, TikTok Pixel ID, default language.
- Test: full order of each type (catalog, upload, iris duo) lands in the sheet with the right total and files in Drive. Arabic RTL renders correctly. Lighthouse mobile performance is 90+.

## 9. Still to get from the owner

- A5 print + frame cost and the iris prices.
- Product photos and the final catalog designs.
- The domain name, the Meta Pixel ID, and when delivery costs 35 vs 40 MAD (by city).
