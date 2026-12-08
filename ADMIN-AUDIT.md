# Admin layout audit (/admin)

## Re-check (Deliverable 2): status after the designer's and the realtime engineer's changes

How it was checked:
- Rebuilt with `node admin-harness.mjs build` at 19:10 on 2026-12-08, from the working tree with the redesign and `admin-live.js`. Code.gs seeding works again.
- Full audit (5 views x 7 widths x 2 themes): `pageScrollX` is 0 in all 70 runs, with no console errors. The only CLIPPED items are the icon labels hidden on purpose ("Enable alerts", "New-order sound", and "Dark/Light mode" on tablets). They are hidden with `clip-path: inset(50%)` rather than the `.visually-hidden` class, so they are not a bug.
- `body.adm` now has `overflow-x: clip`. That hides any future sideways overflow from `scrollWidth`, so the hand checks also measured element edges against the viewport. Nothing sticks out at any width.
- After screenshots are in `admin-shots/after/`: 70 harness shots plus `manual-*`.

| Item | Status | Evidence (after) |
|---|---|---|
| A1 phone cards widen the page | **Fixed** | At 360/390: `scrollWidth` is 360/390, card right edges are at 344/374 (16 px gutter back), `.card__acts` is `147px 147px` with the status button on its own row, and no status label is cut. `table-360-dark.png` |
| A2 table view scrolls sideways at 768/1024 | **Fixed** | `.tablewrap { position: relative }` is in place, and the audit shows 0 at 768/1024. |
| A3 side panel off-screen at 360 | **Fixed** | The panel is at [0..360]. The new sticky footer is at y 775 to 844 with a safe-area bottom padding. Scrolled to the bottom, the last section ends at 743, above the footer (32 px of padding), and nothing is wider than the panel. `manual-panel-360-bottom.png` |
| A4 status menu has no max-height | **Fixed** | `.menu` has max-height `calc(100dvh - 1.5rem)` and `overflow-y: auto`, and the sheet has 80dvh. Results: at 1440x900 (last row) the menu flips above (560 to 866); from the bulk bar at 1440 it sits at 525 to 831; at 1024x560 (last row) it is at 220 to 526; at 390 the sheet is at 541 to 844. Everything stays inside the viewport. One leftover is listed as N4. |
| A5 pipeline card ID with no title | **Fixed** | `title` is on `.kcard__top .sub` (admin.js line 573). The check for cut text without a title found 0 in the pipeline at 390/768/1440. |
| A6 print-queue customer with no title | **Fixed** | `title` is on `.pq__cust` (line 1463). 0 untitled cut text at 390/1440. |
| A7 sidebar name/role with no title | **Fixed (differently)** | `.side__name` and `.side__role` now wrap (`overflow-wrap: anywhere`) instead of truncating, so nothing is hidden. Sign-out has `title="Sign out <email>"`. |
| A8 collapsed pipeline columns 320 px on phones | **Fixed** | Collapsed columns measure `min48` at 390. |
| A9 snap only on phones, no max column width | **Fixed** | Snap is `x proximity` at 768/1440 and `x mandatory` on phones, with `scroll-padding` set. Columns are 272 px from 768 up and `min(20rem, 100vw - 3.5rem)` = 320 px at 390. No card is wider than its column, and no column header overflows. `manual-pipeline-390.png`, `-768`, `-1440` |
| A10 phone card total wraps | **Fixed** | `.card__mid .num { flex: none; white-space: nowrap }`. 0 wrapped totals at 360/390. |
| A11 table names and IDs truncate with a title | **Fixed** | `.c-cust .name`, `.oid`, `.c-city .trunc` and `.c-items .trunc` truncate, each with a `title` (rowHtml lines 511 to 514). Cards, kcards and the panel title also carry `title`. |
| A12 vw/vh and missing min-width | **Fixed** | No `100vh`. `.panel` and `.help` use `100%`. `min-width: 0` was added on `.main`, on the section children, and on `.card__top .sub`, `.card__mid .name` and `.kcol__name` (which now has a `title`). The only `vw` left is in clamp gutters and phone column widths, which are fine. |

### New issues found in the re-check

**N1. Content hidden: "Awaiting advance" is cut in the table at 1312 px and wider** (both themes)
- **Where:** table view at 1312, 1440 and 1920 px. The status button shows "Awaiting adva…" (94 of 102 px of label visible). At 1280 px the table still scrolls and the column is 176 px, so there is no cut. Screenshot: `admin-shots/after/manual-table-1440-status-cut.png`.
- **Cause:** the fixed table layout (`@media (min-width: 82rem)`) gives the status column `th:nth-child(7) { width: 10.5rem }` (168 px). With 12 px of cell padding on each side, plus the dot, gap, chevron and button padding, "Awaiting advance" doesn't fit. `.stbtn` has an `aria-label` but no `title`, so there is no tooltip either.
- **Fix (admin.css, inside `@media (min-width: 82rem)`):**
```css
.tablewrap[data-table] th:nth-child(7) { width: 11.25rem; } /* was 10.5rem: fits "Awaiting advance" + a saving mark */
```
  Optional safety net, in `statusButton()` (admin.js about line 535): add `title="${esc(o.status)}"` to the button.

**N2. Cosmetic: the Duplicate badge is clipped mid-word at about 1312 px**
- **Where:** table view, just above the 82rem breakpoint (measured at 1312; fine at 1440 and 1920).
- **Cause:** `.tablewrap[data-table] .c-cust__meta .badges { min-width: 0; overflow: hidden; }` on a `nowrap` row next to the phone number. The badge has a `title`, but its text is cut with no ellipsis.
- **Fix (admin.css, inside `@media (min-width: 82rem)`):**
```css
.tablewrap[data-table] .c-cust__meta { flex-wrap: wrap; row-gap: 2px; }
.tablewrap[data-table] .c-cust__meta .badges { overflow: visible; }
```

**N3. Hidden text without a tooltip: the card's order ID and date at 360 px**
- **Where:** table view (cards) at 360 px. "PST-261206-EZ42 · 19:11" is cut next to the checkbox and the status chip. It fits at 390.
- **Cause:** `.card__top .sub` now has an ellipsis (admin.css line 722), but `cardHtml()` (admin.js about line 525) has no `title`.
- **Fix (markup, `cardHtml()`):**
```js
<span class="sub num" title="${esc(o.id)} · ${esc(when(o.date))}">${esc(o.id)} · ${esc(when(o.date))}</span>
```

**N4. Cosmetic: on short windows the status menu can cover its own button**
- **Where:** 1024x560, on a row in the middle of the screen. The button is at y 280 to 308, and the 306 px menu is placed at 12 to 318, so it covers the button. It stays inside the viewport, scrolls, and works.
- **Cause:** there is no room above or below the button, so the JS falls back to top 12.
- **Fix (optional):** open towards the larger side and cap the height to that side. In `openMenu()`:
```js
const spaceBelow = innerHeight - r.bottom - 18, spaceAbove = r.top - 18;
const down = h <= spaceBelow || spaceBelow >= spaceAbove;
menu.style.maxHeight = `${Math.max(160, down ? spaceBelow : spaceAbove)}px`;
menu.style.top = `${down ? r.bottom + 6 : Math.max(12, r.top - 6 - Math.min(h, spaceAbove))}px`;
```

**N5. Cosmetic: the "New-order sound" button has no tooltip where it is icon-only**
- **Where:** tablets (768 to 1151 px, icon sidebar) and phones (bottom bar).
- **What happens:** "Enable alerts" has a `title`; the bell does not. Its name comes from a hidden `<span>`, which works for screen readers but gives mouse users on tablets no tooltip.
- **Fix (admin-live.js, `mountUi()` about line 455):** after creating `bell`, set
```js
bell.title = 'New-order sound';
```
  Also update the title on toggle, for example `'New-order sound: on'` and `'New-order sound: off'`.

**N6. Cosmetic, low: the WhatsApp message previews in the panel are cut to 3 lines without a title**
- **Where:** the panel at every width.
- **Cause:** `.wa__text` uses `-webkit-line-clamp: 3`. This is intended: the full text opens in WhatsApp.
- **Fix (optional, admin.js about line 1223):** add `title="${esc(text)}"` to the `.wa` link.

### Live UI (new) checked
- **Header dot:** forced visible with the longest label, "Reconnecting…", because `PUSHER_KEY` is empty in this build so the dot is normally hidden.
  - At 360 and 390 the head wraps. The dot (126 px) and the refresh button go on a second line under "Orders", and nothing is cut (`manual-live-360.png`).
  - At 768, 1024 and 1440 it sits in `.head__acts` before "?" and refresh, with its label fully visible. It has a `title` (connection hint).
- **Sidebar sound and alerts buttons:**
  - At 1440 they are full-width rows (215 px) above the theme toggle.
  - At 768 and 1024 they are 44 px icon buttons in the icon sidebar.
  - On phones (360, 390) they join the bottom tab bar as two 52 px icon buttons after Orders, Print queue and Team. Tab links are 83 px wide at 360 and 93 px at 390, with no label cut. The bar ends at x=356 at 360 px, inside safe-area padding.
  - The bulk bar (718 to 772 at 390) still sits above the tab bar (783 to 844).
  - `Notification.permission` is `default` in the harness, so "Enable alerts" was visible without forcing.
- **Not checked:** a real Pusher connection and the live "new order" highlight, toast and sound, because there is no key in this build. Landscape notch insets were not checked either, because the harness has no notch emulation.

Key screenshots:

| Area | Before | After |
|---|---|---|
| Table at 360 | `admin-shots/before/table-360-dark.png` | `admin-shots/after/table-360-dark.png` |
| Table at 768 | `admin-shots/before/table-768-dark.png` | `admin-shots/after/table-768-dark.png` |
| Panel at 360, scrolled to the bottom | `admin-shots/before/manual-panel-360-bottom.png` | `admin-shots/after/manual-panel-360-bottom.png` |
| Bulk bar at 390 | `admin-shots/before/manual-bulk-390.png` | `admin-shots/after/manual-bulk-390.png` |
| Status menu at 1440 (bottom row) | `admin-shots/before/manual-menu-1440-bottom.png` | `admin-shots/after/manual-menu-1440-bottom.png` |
| Status menu at 1024x560 | none | `admin-shots/after/manual-menu-1024x560-bottom.png`, `manual-menu-1024x560-middle.png` |
| Pipeline at 390 | `admin-shots/before/pipeline-390-dark.png` | `admin-shots/after/manual-pipeline-390.png` |
| Live UI | none | `admin-shots/after/manual-live-360.png`, `manual-live-768.png`, `manual-live-1440.png` |
| N1 | none | `admin-shots/after/manual-table-1440-status-cut.png` |

---

# Deliverable 1: the original "before" audit (kept for reference)

Build: `node admin-harness.mjs build` on branch `admin-premium-live`, 2026-12-08 18:42.
Audit: `node admin-harness.mjs audit`: 5 views x 7 widths (360 to 1920) x dark/light. No console errors anywhere.
Screenshots: `admin-shots/before/` (70 harness shots, 9 `manual-*` shots, 1 `proposed-fix-*` shot).
Dark and light give the same measurements in every case, so the theme is not repeated below.

## Summary for the designer

1. **A1 (page scrolls sideways): phones, table view.** At 360 px the whole page is 30 px wider than the screen. At 390 px the cards run to the right edge with no gutter. The cause is the card's status button ("Awaiting advance"), which can't shrink. Fix: `minmax(0, …)` columns on `.main > section` and `.card__acts`, with the status button on its own row.
2. **A2 (page scrolls sideways): table view at 768 and 1024 px.** The page is +297 px wide at 768 and +48 px at 1024. Two visually hidden labels in the table escape the table's scroll box. Fix: `.tablewrap { position: relative; }`.
3. **A3 (clipped): side panel at 360 px.** Because of A1 the panel is shifted 30 px to the right, so its right edge and the close button are partly off-screen. Fix: A1, plus `inset: 0; width: auto` instead of `100vw` on phones.
4. **A4 (hidden): status menu.** It has no max-height or scroll. It is 354 px tall, so on any window shorter than about 380 px the bottom options can't be reached. Flip and shift near edges work.
5. **A5 to A7 (hidden text without a tooltip).** These cut text with "…" and have no `title`: the order ID and date on pipeline cards, the customer name in the print queue, and the sidebar name and "Owner · email".
6. **A8 (cosmetic): pipeline on phones.** The collapsed "Returned" and "Cancelled" columns are 320 px wide instead of 48 px.
7. **A9 (cosmetic): pipeline snap.** Snap only works below 768 px, and phone columns have no max width.
8. **A10 (cosmetic): phone cards.** The total wraps to 2 lines ("353 / MAD") next to long names.
9. **A11 (cosmetic, design call): table cells don't truncate.** Long names and order IDs wrap instead of truncating with "…" and a tooltip. Nothing is hidden, but rows get tall.
10. **A12 (cosmetic): `100vw` and a few missing `min-width: 0`** in admin.css. There is no `100vh` left: everything already uses `dvh`.

These passed: print and team views at every width, bulk bar (390 and 1440), the status menu flipping up and staying inside the viewport (1440x900, 1024x700), the phone status sheet, the pipeline (no card wider than its column, no page overflow), safe-area insets on the tab bar, bulk bar, panel, toast and sheet, and `dir="auto"` on every name, city and address.

All the CSS fixes for A1, A2, A3 and A8 below were injected into the live build and re-measured. The result was no page overflow at 360, 390, 768 and 1024 (table, pipeline and panel), no status label cut, the panel at exactly [0..360] at 360, and collapsed columns at 48 px. See `admin-shots/before/proposed-fix-table-360.png`.

---

## Severity 1: the page scrolls sideways

### A1. Phone cards force the page wider than the screen
- **Where:** table view (cards) at 360 and 390 px, both themes. Panel view at 360 too, because the table is behind it.
- **What happens:**
  - At 360 px, `scrollWidth` is 390 for a 360 px viewport (`pageScrollX: 30`).
  - The nav, the head, the tiles, the filters and the pills are all cut on the right. The refresh button, the "Orders today" tile, "Hide tests" and "Pipeline" are half off-screen (`table-360-dark.png`).
  - Mobile Chrome then widens the layout viewport to 390, which shifts fixed elements as well (see A3).
  - At 390 px nothing scrolls, but the cards and tiles end at x=390 instead of 374, so the right gutter is gone (`manual-bulk-390.png`).
- **Cause:**
  - The longest status button ("Awaiting advance", 167 px, `white-space: nowrap`) sits in `.card__acts { grid-template-columns: 1fr 1fr 1.3fr }`.
  - A bare `fr` track has an `auto` minimum, so the card can't go below 344 px of content (374 px with padding).
  - `.main > section` is `display: grid` with no columns, so its implicit `auto` column grows to 374 px. That makes every child of the section (head, tiles, filters, pills, cards) 374 px wide.
- **Fix (admin.css):**
```css
/* Shell: no child can widen the page */
.main > section { grid-template-columns: minmax(0, 1fr); }

/* Phone card actions: WhatsApp + Call on row 1, status full width on row 2 */
.card__acts { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.card__acts > * { min-width: 0; }
.card__acts .stbtn--wide { grid-column: 1 / -1; }

/* Status label can shorten instead of pushing (safety net) */
.stbtn span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
```
  The first rule alone stops the page scroll. Without the `.card__acts` change, though, the label inside the 1.3fr column is then cut at 360 px, even for short words like "Delivered" (measured). Putting the status on its own row is the change that keeps every label whole at 360 and 390 (measured: 0 cut).

### A2. Table view: the page scrolls sideways at 768 and 1024 px
- **Where:** table view (and panel view, with the table behind it) at 768 px (+297 px) and 1024 px (+48 px), both themes. At 1280 px and wider the table fits, so there is no overflow.
- **What happens:** the table scrolls inside its box correctly (`.tablewrap` has clientWidth 644 and scrollWidth 972 at 768). The whole page can also be dragged sideways to the far end of the table, which leaves an empty strip on the right.
- **Cause:**
  - `<span class="visually-hidden">Actions</span>` (in the last `<th>`) and `<caption class="visually-hidden">` (orders.astro lines 136 and 146) are `position: absolute`.
  - None of their ancestors is positioned, so their containing block is the page, not the scroll box. They sit at x≈1061 (at 768) and extend the document.
- **Fix (admin.css):**
```css
.tablewrap { position: relative; } /* keeps the visually-hidden th/caption inside the scroller */
```
  Measured after injecting it: `scrollWidth` equals the viewport at 768 and 1024.

---

## Severity 2: content hidden or clipped

### A3. Side panel off-screen on a 360 px phone
- **Where:** panel view at 360 px, both themes (`manual-panel-360-bottom.png`, `panel-360-dark.png`).
- **What happens:**
  - Because of A1 the layout viewport is 390 px. The panel (`inset: 0 0 0 auto; width: 100vw` = 360) therefore sits at x 30 to 390.
  - On a 360 px screen, the right 30 px of the panel is off-screen: the right edge of the close button, the right edge of every section, and the "Est. cost / Est. profit" values.
  - 30 px of the page shows through on the left.
- **Cause:** A1, plus `width: 100vw` on a fixed dialog.
- **Fix (admin.css):** fix A1 first. Then size the panel to the viewport box instead of `vw`:
```css
.panel { width: min(36rem, 100%); }                              /* was min(36rem, 100vw) */
@media (max-width: 47.99rem) { .panel { inset: 0; width: auto; border-left: 0; } } /* was width: 100vw */
```
  Measured with the fix: the panel is at [0..360] at 360 px.
- **Checked OK:** scrolled to the bottom at 360 px, the last section ends at 811 px with 32 px of padding plus the safe-area inset under it, and nothing in the panel is wider than the panel.

### A4. Status menu can be cut off on short windows (no scroll)
- **Where:** desktop and tablet popover (`.menu` without `.menu--sheet`). Width 768 px and up, any window shorter than about 380 px: a landscape tablet with the keyboard open, split screen, or a small laptop window.
- **What happens:**
  - The menu is 354 px tall (9 statuses). The JS places it at `Math.max(12, r.top - 6 - h)` when there is no room below. When neither side has room, it overflows the bottom of the viewport and can't be scrolled.
  - At the tested sizes it behaves well. At 1440x900 (last row), at 1024x700 and from the bulk bar at 1440 it flipped above the button and stayed inside the viewport, horizontally clamped 12 px from the edges (`manual-menu-1440-bottom.png`, `manual-menu-1024-bottom.png`, `manual-bulk-menu-1440.png`).
  - The phone sheet (`menu--sheet`, 292 px) was fine at 390 px (`manual-menu-390-sheet.png`, `manual-bulk-menu-390.png`).
  - Found by code reading, not reproduced at a tested size.
- **Fix (admin.css):**
```css
.menu { max-height: calc(100dvh - 24px); overflow-y: auto; overscroll-behavior: contain; }
.menu--sheet { max-height: 85dvh; }
```
  And in `openMenu()` (admin.js about line 998), keep the top inside the screen:
```js
menu.style.top = `${below ? r.bottom + 6 : Math.max(12, Math.min(r.top - 6 - h, innerHeight - menu.offsetHeight - 12))}px`;
```

### A5. Pipeline card: order ID and date truncated with no tooltip
- **Where:** pipeline view, all widths. Columns are 240 px wide from 768 px up. On phones they are 82vw.
- **What happens:**
  - `.kcard__top .sub` has `text-overflow: ellipsis` and no `title`.
  - It is cut when the date is long (older orders), when a saving or "Not saved" mark sits beside it, or at 240 px with a checkbox.
- **Fix (markup, `kcardHtml()` in src/scripts/admin.js about line 572):**
```js
<span class="sub num" title="${esc(o.id)} · ${esc(when(o.date))}">${esc(o.id)} · ${esc(when(o.date))}</span>
```

### A6. Print queue: customer name truncated with no tooltip
- **Where:** print view, all widths. On phones it is on its own line, but still on a single line with ellipsis.
- **Cause:** `.pq__cust` has an ellipsis but no `title`.
- **Fix (markup, print queue template in src/scripts/admin.js about line 1448):**
```js
<span class="pq__cust" dir="auto" title="${esc(o.name)}">${esc(o.name)}</span>
```

### A7. Sidebar: name and "Owner · email" truncated with no tooltip
- **Where:** sidebar from 1152 px up (the full sidebar). At 1440 px it reads "Owner · owner@e…" (`manual-menu-1440-bottom.png`).
- **Cause:** `.side__name` and `.side__role` have an ellipsis. Their text is set with `textContent` (admin.js lines 286 and 287), and there is no `title`.
- **Fix (src/scripts/admin.js lines 286 and 287):** also set the title.
```js
$('[data-me-name]').textContent = $('[data-me-name]').title = name;
const role = state.user ? `${state.user.role === 'owner' ? 'Owner' : 'Staff'} · ${state.user.email}` : '';
$('[data-me-role]').textContent = $('[data-me-role]').title = role;
```

---

## Severity 3: cosmetic

### A8. Pipeline on phones: collapsed side columns are 320 px wide
- **Where:** pipeline view at 360 and 390 px. The collapsed "Returned" and "Cancelled" columns measured 320 px (82vw). At 768 px and up they are 48 px, as intended.
- **What happens:** two wide, dashed, almost empty boxes with a vertical label at the end of the board, plus 2 extra snap stops.
- **Cause:** the phone rule `.kcol { flex-basis: 82vw }` also matches `<button class="kcol kcol--min">`, and it comes later than `.kcol--min { flex: 0 0 3rem }`.
- **Fix (admin.css, in the `max-width: 47.99rem` block after the `.kcol` rule):**
```css
.kcol--min { flex-basis: 3rem; }
```
  Measured with the fix: 48 px.

### A9. Pipeline: snap only on phones, and no max column width on phones
- **Where:** pipeline view. From 768 px up, `scroll-snap-type` is `none` (measured at 768 and 1440).
- **What is fine:**
  - Columns are a fixed 240 px wide from 768 px up, and 320 px wide at 390 px.
  - No card is wider than its column (0 at 390, 768 and 1440).
  - No column header overflows, and `max-height` uses `dvh`.
- **What happens:** on phones, columns are `82vw` with no cap. At 767 px wide (a large phone in landscape, or a small tablet) one column would be about 629 px wide.
- **Fix (admin.css):**
```css
.board { scroll-snap-type: x proximity; scroll-padding-inline: clamp(1rem, 3vw, 2.5rem); }
.kcol, .kcol--min { scroll-snap-align: start; }
@media (max-width: 47.99rem) {
  .board { scroll-padding-inline: 1rem; }
  .kcol { flex-basis: min(82vw, 20rem); }
}
```

### A10. Phone card: the total wraps onto 2 lines next to long names
- **Where:** table view (cards) at 360 and 390 px. In `manual-bulk-390.png`, "353" and "MAD" sit on 2 lines next to "Mohammed Amine El Fassi Fihri Alaoui Benjelloun".
- **Cause:** `.card__mid` is flex, and the total `.num.strong` can shrink and wrap.
- **Fix (admin.css):**
```css
.card__mid .name { min-width: 0; }
.card__mid .num { flex: none; white-space: nowrap; }
```

### A11. Table: names and IDs wrap instead of truncating with a tooltip (design call)
- **Where:** table view, 768 to 1920 px.
- **What happens:**
  - `.name` uses `overflow-wrap: anywhere`, so long Latin and Arabic names wrap to 2 or 3 lines and nothing is hidden. `.oid` is `nowrap` with no ellipsis.
  - The address is not in the table or the cards; it appears only in the panel, wrapping in full. So nothing is clipped today, but rows get tall, and this differs from the brief ("truncate with ellipsis + title").
- **Fix, if the designer wants truncation:**
  - admin.css:
```css
.tbl .name { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tbl .oid { max-width: 11rem; overflow: hidden; text-overflow: ellipsis; }
```
  - Markup, `rowHtml()` in src/scripts/admin.js about line 510:
```js
<span class="oid num" title="${esc(o.id)}">…
<span class="name" dir="auto" title="${esc(o.name)}">…
```
  - Also add the same `title` to the `.name` spans in `cardHtml()` (line 526) and the `.kcard__name` div in `kcardHtml()` (line 573) if those get clamped too.
  - Also, the items cell wraps ("1 × Iris / Duo" at 1440); add `.c-items { white-space: nowrap; }` if that is not wanted.

### A12. admin.css: vh/vw and missing `min-width: 0`
- **`100vh`:** none. `.app`, `.panel`, `.kcol` and `.help` all use `dvh` already.
- **`100vw`:**
  - `.panel` `min(36rem, 100vw)` and the phone `width: 100vw`: fix in A3.
  - `.help` `calc(100vw - 2rem)`: better as `calc(100% - 2rem)`. A modal dialog's containing block is the viewport, and `100%` excludes a desktop scrollbar.
  - `.kcol` `82vw` on phones: fine, capped in A9.
- **Flex or grid children holding text without `min-width: 0`:**
  - `.main > section` and `.card__acts`: these cause A1.
  - `.card__mid .name`: A10.
  - `.card__top .sub` (`flex: 1`, no `min-width: 0`): it wraps today, so it causes no overflow. Add `min-width: 0` for safety.
  - `.kcol__name` is `nowrap` with no `min-width: 0`. There is no overflow today ("Awaiting advance" plus a 4-digit sum fits 240 px), but a 5-digit sum would push it out. Suggested:
```css
.kcol__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
```
    Its `aria-label` already names the column; add `title="${esc(s)}"` on `.kcol__name` in `boardHtml()` (admin.js about line 556).

---

## Checked and fine
- **Print and team views:** no page overflow and no clipped text at any width, in either theme.
- **Bulk bar, 3 rows selected:**
  - At 390 px (`manual-bulk-390.png`) it sits at y 720 to 774, above the tab bar (779 to 844), with nothing cut inside it. Scrolled to the bottom, the last card ends at 684, above the bar (`main` has 10rem of padding).
  - At 1440 px it is centred at y 830 to 884. The menu opened from it stays inside the viewport.
- **Safe areas:** `env(safe-area-inset-*)` is on the tab bar, the phone top bar, the bulk bar, the toast, the status sheet, the panel head and the panel body. Landscape left and right insets on notched phones were not checked: the harness has no notch emulation.
- **Arabic (RTL):** `dir="auto"` is on every name, city, address, item name and note in the row, card, pipeline card, panel and print queue templates. Arabic names render right-to-left and keep the column's left alignment.
- **Status pills, tiles and filters:** they wrap cleanly at every width once A1 is fixed.

## Notes on the test setup
- The harness audit and the "before" shots ran at 18:42 to 18:46 against the working-tree `apps-script/Code.gs`.
- Right after that, another agent's in-progress edit to `Code.gs` (Pusher live updates) made the sandbox seeding fail (`seed order failed: {"error":"server"}`).
- The manual checks (`qa-*.mjs` in the scratchpad) therefore used a copy of the harness, `qa-harness.mjs`, running the committed `HEAD:apps-script/Code.gs`. The admin front end (`dist/`) is the same build.
