# Connecting the site to the Google Sheet

About 10 minutes. You only do this once. Afterwards you only redeploy if `Code.gs` changes.

## 1. Paste the code

1. Open the **Postry** Google Sheet.
2. Menu **Extensions ▸ Apps Script**. A new tab opens on the script editor.
3. The editor shows one file, `Code.gs`. Click in the code area, press **Ctrl + A**, then **Delete**.
4. In VS Code, open `apps-script/Code.gs`, press **Ctrl + A** then **Ctrl + C**. Back in the editor, press **Ctrl + V**.
5. Press **Ctrl + S** to save. Name the project `Postry`.
6. Click ⚙ **Project Settings** (left bar) and set **Time zone** to `(GMT+01:00) Casablanca`. Then click `<>` to go back to the editor.

Only `Code.gs` needs pasting. Leave "Show appsscript.json" unticked: `apps-script/appsscript.json` is just a record of the same settings you choose in step 6 and in "Publish it" below.

## 2. Run setup once

1. In the function picker at the top (next to ▷ Run), choose **setup**, then click **▷ Run**.
2. Google asks for permission. Click **Review permissions**, choose your account, then **Advanced ▸ Go to Postry (unsafe)** and **Allow**.
   - It says "unsafe" only because you wrote the script yourself and Google hasn't reviewed it. It only touches this sheet and your Drive.
3. The log at the bottom should end with `Ready. Orders folder: https://drive.google.com/…`.

What setup changes:
- It creates a **Postry orders** folder in your Drive. Each order with photos gets its own sub-folder there, named `PST-261206-A7K2 - Customer name`.
- It sets the **Phone** column to plain text, so numbers keep their leading 0.
- It turns **Status** into a dropdown: New, Confirmed, Printing, Shipped, Delivered, Returned, Cancelled, No answer.

## 3. Publish it as a web app

1. Top right: **Deploy ▸ New deployment**.
2. Click the ⚙ next to "Select type" and choose **Web app**.
3. Fill in:
   - Description: `Postry v1`
   - Execute as: **Me**
   - Who has access: **Anyone**
4. Click **Deploy**, then copy the **Web app URL** (it ends in `/exec`).
5. Paste it into `src/config.js` as `APPS_SCRIPT_URL: 'https://script.google.com/macros/s/…/exec'`, or send it to me and I'll add it.

Check that it works: open that URL with `?action=catalog` at the end. You should see your prices and products as text.

## 4. Updating the code later

Every time you change `Code.gs`, publishing it takes three more clicks:

1. **Deploy ▸ Manage deployments**.
2. Click ✏ (edit). Under **Version**, choose **New version**.
3. Click **Deploy**.

The URL stays the same, so the site needs no change.
(If you use "New deployment" instead, you get a new URL and must update `src/config.js`.)

## 5. New-order alerts (email + Telegram)

Each new order sends you an email and a Telegram message. Each alert has the order number, the total, the customer and items, and buttons: **WhatsApp the customer**, **Photos**, **Open the sheet**.

They leave a few seconds after the order: the customer does not wait for them. If the customer closes the page at that very moment, they come within 5 minutes.

**Email.** It goes to the Google account that owns the script; nothing to set up. To send it somewhere else, add a script property `NOTIFY_EMAIL` (see step b below).

**Telegram (about 3 minutes):**

a. Create your bot:
   1. In Telegram, search for **@BotFather** (blue check mark) and press **Start**.
   2. Send `/newbot`.
   3. Give it a name, e.g. `Postry Orders`.
   4. Give it a username that ends in `bot`, e.g. `postry_orders_bot`.
   5. BotFather replies with a **token** like `7012345678:AAH…`. Copy it. Keep it private: anyone with it can control the bot.
   6. Tap the link to your new bot and press **Start**. The script needs one message from you to find your chat.

b. Give the token to the script:
   1. In Apps Script, open ⚙ **Project Settings** and scroll to **Script Properties**.
   2. Click **Add script property**. Property: `TELEGRAM_TOKEN`; Value: paste the token.
   3. Click **Save script properties**.

c. Test both alerts:
   1. Back in the editor, choose **testNotify** in the function picker and click **▷ Run**.
   2. Google asks for two new permissions, to send email and to connect to Telegram. Allow them the same way as before.
   3. You should get a test email and a Telegram message.

d. Publish the new version: **Deploy ▸ Manage deployments ▸ ✏ ▸ Version: New version ▸ Deploy**.

## 6. Adding posters from Drive (works from your phone)

Run once:
1. Paste the latest `Code.gs`.
2. Choose **setupProducts** in the function picker and click **▷ Run**. Allow the new permission; it lets the script check the folder on a schedule.
3. Publish the new version: **Deploy ▸ Manage deployments ▸ ✏ ▸ Version: New version ▸ Deploy**.

This creates a Drive folder **Postry products** with sub-folders **Morocco**, **Nature** and **Abstract**.

To add a poster:
- Put the image in the right category sub-folder, from your computer or the Google Drive app on your phone.
- Name the file with the poster's **French title**, e.g. `Nuit au Sahara.jpg`.
- Within 10 minutes the script adds a row in **Products**: id, French name, English and Arabic translations, category, image link, position, with **Active unticked**. It also makes the image viewable and sends you a Telegram message.
- Check the names and the category, then **tick Active**: the poster is on the site within about 30 minutes, or in a few minutes with **Publish catalog** (section 13). Nothing goes on the site until you tick it.
- A picture already in the Products tab is never added twice, whatever its link looks like (`…/view`, `…/view?usp=drivesdk`, `open?id=…`): the script compares the Drive file itself.

Tips:
- Use the **artwork itself**: a flat, portrait image in A4/A3 proportions (1 : 1.41), at least 1600 px wide. Not a photo of a framed poster, because the site draws the frame.
- The translations are automatic. Fix any name directly in the Products tab.
- A new sub-folder (e.g. `Cities`) becomes a new filter on the site. Its name shows exactly as you type it, in every language.
- To hide a poster, untick **Active** (don't delete the row: the script would add the picture again from the Drive folder). Deleting or renaming the file in Drive doesn't change the site once the poster has been added.
- To reorder posters, change the **Position** numbers (1 shows first).

## 7. Choosing the home page favourites

Run once:
1. Paste the latest `Code.gs`.
2. Choose **setupFeatured** in the function picker and click **▷ Run**. A **Featured** column of tick boxes appears at the end of the **Products** tab.
3. Publish the new version: **Deploy ▸ Manage deployments ▸ ✏ ▸ Version: New version ▸ Deploy**.

Then tick the posters you want in **Les favoris de l'atelier** on the home page:
- Up to 8 show, in **Position** order. Only active posters count.
- With nothing ticked, the home page shows the first 8 active posters.
- Changes appear on the site within about 2 minutes.

## 8. The admin area (postry.store/admin)

A private page for you and your team: orders, one-tap status, tracking, notes, WhatsApp and Call buttons. You sign in with Google. Apps Script checks every request: Google confirms the sign-in is real, then the **Team** tab decides who gets in and what they see.

About 20 minutes, once. You need: the latest `Code.gs`, and your Google account **mohamedelhayyany@gmail.com**.

### a. Create the Google sign-in (Google Cloud, about 10 minutes)

1. Open **console.cloud.google.com** and sign in with mohamedelhayyany@gmail.com. Accept the terms if asked.
2. At the top, click the project picker (next to the Google Cloud logo) ▸ **New project**. Name: `Postry Admin`. Click **Create**, then pick that project in the project picker.
3. Menu ☰ ▸ **APIs & Services** ▸ **OAuth consent screen**. Google may call it **Google Auth Platform**. Click **Get started** and fill in:
   - App name: `Postry Admin`. User support email: your email. **Next**.
   - Audience: **External**. **Next**.
   - Contact information: your email. **Next**. Tick the policy box, then **Create**.
4. Left menu ▸ **Branding**. Under **Authorised domains**, click **Add domain** and type `postry.store`. Click **Save**.
5. Left menu ▸ **Audience**. Under Publishing status, click **Publish app**, then **Confirm**.
   - Why: while the app is in "Testing", only people you list as test users can sign in. The admin asks Google only for the name and email, so publishing needs no review from Google.
   - Another way: stay in Testing and add each team member's email under **Test users**.
6. Left menu ▸ **Clients** ▸ **Create client**:
   - Application type: **Web application**. Name: `Postry admin site`.
   - **Authorised JavaScript origins**: click **Add URI** for each of `https://postry.store` and `https://www.postry.store`. To test on your computer, also add `http://localhost:4321`.
   - **Authorised redirect URIs**: leave empty.
   - Click **Create**.
7. Copy the **Client ID**. It looks like `1234567890-abc…xyz.apps.googleusercontent.com`.
   - The client ID is not a secret: every "Sign in with Google" button shows it.
   - Google may also show a **client secret**. You don't need it. Don't paste it anywhere.

### b. Give the client ID to the site

In `src/config.js`, set `ADMIN_GOOGLE_CLIENT_ID: '…apps.googleusercontent.com'`, then commit and push. Or send me the client ID and I'll add it.

### c. Apps Script already knows the client ID

`Code.gs` holds the same client ID (`GOOGLE_CLIENT_ID` near the top of the ADMIN section), so there is nothing to add here.
- Apps Script only accepts sign-ins made for this client ID. If the site and `Code.gs` don't match, the page says "Sign-in refused".
- A `GOOGLE_CLIENT_ID` script property, if you ever add one, overrides it.

### d. Paste the code and run setupAdmin

1. Paste the latest `Code.gs` (section 1, steps 3–5).
2. Make sure the editor is signed in as **mohamedelhayyany@gmail.com**: the Team tab is seeded with the account that runs setupAdmin.
3. Choose **setupAdmin** in the function picker and click **▷ Run**. If Google asks for permission, allow it as before.
4. The log should end with `Admin ready. Team: mohamedelhayyany@gmail.com (owner)`.

What setupAdmin does (safe to run again):
- **Orders**: adds columns after **Source**: Language, Status updated at, Updated by, Courier, Tracking, Admin notes, Test, Status log.
  - The existing **Status**, **Notes** and **Source** columns don't change.
  - Status gets the new dropdown: New, Confirmed, Printing, Shipped, Delivered, Returned, Cancelled, No answer.
  - Past orders get Courier `Ameex`, and their Language taken from Notes.
- **Team**: a new tab, `Email | Name | Role | Active`, with you as owner.
- **Script properties**: packs the old one-per-image `shared:…` entries into a few `sharedImages:…` ones. Past 50 entries, the Script Properties page turns read-only.
- **Settings**: four new rows, `cost_a4`, `cost_a3`, `cost_iris` and `cost_shipping`. Fill in your costs in MAD:
  - what one A4, one A3 and one Iris print cost you to make;
  - what Ameex charges you per parcel.
  - These rows are never sent to the site or to staff.

### e. Publish the new version (don't skip this)

**Deploy ▸ Manage deployments ▸ ✏ ▸ Version: New version ▸ Deploy**. The URL stays the same.

Until you do this, the live web app still runs the old code. The admin then shows "Something went wrong (unknown-action)".

### f. Sign in

Open **postry.store/admin** on your phone and tap **Sign in with Google**.

Tip: add it to your home screen. In Safari, tap Share ▸ Add to Home Screen. In Chrome, tap ⋮ ▸ Add to Home screen.

### Adding staff (no code change)

In the **Team** tab, add a row: their Google email, their name, `staff`, and tick **Active**. They can sign in at once.
- To remove someone, untick **Active**. It takes effect on their next tap.
- To make someone a second owner, use the role `owner`.
- Staff need a Google account (any Gmail works). Type the email exactly as they sign in.

| | Owner | Staff |
| --- | --- | --- |
| See orders, filter, search | ✓ | ✓ |
| Change status, tracking, courier, admin notes | ✓ | ✓ |
| WhatsApp and Call buttons, design files | ✓ | ✓ |
| Each order's own total (to confirm cash on delivery) | ✓ | ✓ |
| Delivered/underway totals, costs, estimated profit | ✓ | never sent to them |
| Mark an order as Test | ✓ | refused by the server |
| Team page | ✓ | refused by the server |

Staff restrictions are enforced in `Code.gs`: their requests simply never contain costs, profit, totals or the Team tab.

### Good to know

- **Sign-in lasts an hour.** That is how long Google's sign-in token lasts. Then the page asks again, often with one tap, and keeps whatever you were typing.
- **Every status change is logged** in the order row: **Status updated at**, **Updated by** (the email), and a line in **Status log** (date · old → new · who).
  - A status changed by hand in the sheet is logged too, as "… (in the sheet)".
  - Google often doesn't reveal who edited by hand, so it may say "someone (in the sheet)".
- **Flags.** The list flags likely duplicates (the same phone within 24 h) and likely tests ("test" in the name or address). Open one and tap **Mark as test**: it leaves the counts and totals, and moves under the **Test** filter.
- **WhatsApp messages** are written in the customer's language: the Language column, French if it is empty. The one for the current status is highlighted.
- **Courier** is `Ameex` by default. The Ameex API (automatic tracking) comes in a later phase.
- **Privacy.** The site's code holds no password, key or customer data. The public order form can only add orders: it can never read the Orders or Team tabs. The admin pages aren't indexed by search engines and load no ad pixels.

## 9. Admin, round 2: pipeline, print queue, duplicates, advance

Do these in this order. About 10 minutes.

1. **Paste the latest `Code.gs`** (section 1, steps 3–5) and press **Ctrl + S**.
2. **Run setupAdmin again** (function picker ▸ **setupAdmin** ▸ **▷ Run**). Allow any new permission it asks for: it adds a daily clean-up of print zips. It is safe to run again, and it:
   - adds 6 columns at the end of **Orders**: Flags, Items data, Advance paid (tick boxes), Advance amount, Advance date, WhatsApp sent. Existing columns don't move.
   - updates the **Status** dropdown with **Awaiting advance**. Without this step the sheet refuses that status.
   - checks every existing order for duplicates and writes "Possible duplicate of PST-…" in **Flags**.
   - adds `advance_amount` (80) and `advance_payment_info` to **Settings**.
   - creates the **Messages** tab with the three WhatsApp templates.
   - The log ends with how many duplicates it flagged.
3. **Settings ▸ `advance_payment_info`** (optional): where customers send the 80 DH, for example `CIH Bank · RIB 230 780 … · Mohamed E.`. It goes into the WhatsApp confirmation message and is never shown on the site. Left empty, the message says instead: "Ghadi nsiftolek les infos dyal l virement f message jay." You then send your details yourself in WhatsApp.
4. **Publish the new version**: **Deploy ▸ Manage deployments ▸ ✏ ▸ Version: New version ▸ Deploy**.

### What changed

- **Status changes save in the background.** The order moves at once, and the header shows "Saving 3…", then "All saved". If a save fails, the order goes back to its previous status and shows a red **Not saved · Retry**.
- **Selection and bulk changes.**
  - Tick boxes on every row; Shift + click selects a range; Ctrl / ⌘ + click adds one order.
  - **Select all** takes every order the filters show.
  - With orders selected, a bar appears: **Change status to…** (on a phone, **Move to…**).
- **Keyboard (computer).** ↑ ↓ move, Space selects, Enter opens, Esc clears the selection. Keys 1–9 set the status: 1 New, 2 No answer, 3 Awaiting advance, 4 Confirmed, 5 Printing, 6 Shipped, 7 Delivered, 8 Returned, 9 Cancelled. The **?** button lists them.
- **Pipeline.** Switch with **Table | Pipeline**; the page remembers your choice.
  - Drag a card to another column. Dragging a selected card moves the whole selection.
  - Returned and Cancelled are narrow columns on the right; click one to open it.
  - On a phone: tick cards, then **Move to…**.
- **Auto-refresh.** New orders arrive every 60 seconds, without losing your selection or what you are typing.
- **Duplicates.** A new order is flagged when it has the same phone as another order in the last 7 days, or the same name and city in the last 24 hours. The phone is compared without spaces, dots or dashes, with +212 / 00212 read as 0.
  - Flagged orders show a **Duplicate** badge; the **Flagged** filter lists duplicates and tests.
  - In the order: **Merge into PST-…** (owner only, asks to confirm) joins its items to the first order, recalculates the total with your Settings prices, and cancels this one with "Merged into PST-…".
  - **Not a duplicate** clears the flag for good. **Cancel this order** cancels it.
- **Downloads and print queue.**
  - New orders save each item in **Items data** (product, size, quantity, picture). Older orders are matched to **Products** by poster name.
  - Each item in an order has a **Download** button for the full-quality file, named like `PST-261207-V8V3_A4_Wanted-Nami.jpg`.
  - The **Print queue** page lists Confirmed orders with the advance paid, by size: A4, A3, A5 (Iris). **Download all**, or per size, builds a zip in Drive ▸ **Postry print zips** and downloads it. A poster ordered twice is in the zip twice (`_1of2`, `_2of2`). Zips older than 7 days are deleted automatically.
  - **Mark all as Printing** moves those orders on in one click. Staff can use the print queue.
  - Catalog downloads use the picture linked in **Products**. For a sharp print, link the full-size file there.
- **WhatsApp + advance.**
  - The WhatsApp button sends the template that fits the status: the confirmation (Darija + French, with items, delivery, total, the 80 DH advance, the rest, the address and your payment info), Shipped, or Delivered.
  - Once the confirmation goes out, the order gets a ✓, and you get one-tap **Awaiting advance / No answer / Confirmed**.
  - **Advance received** ticks Advance paid with the amount and date, and moves the order to Confirmed.
  - The site's cart, checkout and thank-you page say "Advance of 80 DH to send after confirmation, the rest on delivery" (FR / EN / AR). The amount comes from `advance_amount`; at 0 the notice disappears.
- **Your figures.** "Revenue this week" counts advances received this week plus the balance collected on orders delivered this week. "In delivery" shows the balance still to collect.

### Editing the WhatsApp messages

In the **Messages** tab, change the **Template** text: the next message sent uses it. Rows: `New` (the confirmation), `Shipped`, `Delivered`. Placeholders:

- `{first name}` (or `{name}`), `{order ID}`, `{items}` (one line per poster), `{fee}` ("35 DH" or "Gratuite")
- `{total}`, `{advance}`, `{remaining}` (total − advance), `{payment info}`
- `{address}`, `{city}`, `{tracking}`

## 10. Frame sizes and orientation

The site shows each frame's outside size (A4 frame 23 × 30 cm, A3 frame
30 × 40 cm) and whether a print hangs vertical or horizontal. Both come from
the sheet:

1. Paste the new `Code.gs`, then **Deploy ▸ Manage deployments ▸ ✏️ Edit ▸
   Version: New version ▸ Deploy** (same web app URL).
2. Run **setupFrames** once (Run ▸ setupFrames). It adds two Settings rows,
   `a4_frame_cm` = `23 × 30` and `a3_frame_cm` = `30 × 40` (short side first;
   a horizontal frame swaps them), and an **Orientation** column to the
   Products tab with a Vertical / Horizontal dropdown.
3. In **Orientation**, choose **Horizontal** for every poster that is wider
   than tall. Empty means Vertical.

Customers who upload their own design choose vertical or horizontal
themselves. The Orders sheet, the WhatsApp messages and the print queue say
it on every line, e.g. `Custom design · A4 · 30 × 23 cm · horizontal`.

## 11. Live orders in the admin (Pusher, free)

With this on, a new order appears in every open admin page within a second or two: it slides in at the top with a soft sound and a "New order" message. When someone in the team changes a status, everyone else sees it at once. The dot next to the refresh button says **Live**.

Without it, the admin still works: it checks for new orders every 15 seconds while it is open.

About 10 minutes, once. Pusher is a service that keeps the connection open, because Apps Script can't do that itself. The free plan (200,000 messages a day, 100 open pages at once) is far more than Postry needs.

### a. Create the Pusher app

1. Open **dashboard.pusher.com** and sign up (Google sign-in works).
2. Choose **Channels** ▸ **Create app**:
   - Name: `postry-admin`.
   - Cluster: **eu (EU, Ireland)**. This is the closest to Morocco.
   - Front end: **Vanilla JS**. Back end: anything; it isn't used.
   - Click **Create app**.
3. Open **App Keys**. You will need four values: **app_id**, **key**, **secret** and **cluster** (`eu`).
   - The **secret** is a password. It only goes in Apps Script (step b). Never put it in the site's code, a message or a screenshot.
   - The **key** and the cluster are public: every admin page shows them to the browser.
4. Open **App Settings** and leave the defaults:
   - **Enable client events**: off. Pages only listen; only Apps Script sends.
   - **Enable authorized connections**: off. Each page is checked another way: it must ask Apps Script for a pass, and Apps Script gives one only to a signed-in Active member of the Team tab.

### b. Give the four values to Apps Script

In Apps Script, open ⚙ **Project Settings** ▸ **Script Properties** ▸ **Add script property**, four times:

| Property | Value |
| --- | --- |
| `PUSHER_APP_ID` | the app_id (only digits) |
| `PUSHER_KEY` | the key |
| `PUSHER_SECRET` | the secret |
| `PUSHER_CLUSTER` | `eu` |

Click **Save script properties**.
- If one of the four is missing, Apps Script sends nothing and the admin falls back to checking every 15 seconds. Orders are never affected.
- If Pusher is ever down, orders still save and the email and Telegram alerts still go out.

### c. Give the key to the site

In `src/config.js`, set `PUSHER_KEY: '…'` to the same key, and keep `PUSHER_CLUSTER: 'eu'`. Commit and push. Or send me the key (not the secret) and I'll add it.

### d. Publish a new version (same URL)

Paste the latest `Code.gs`, then **Deploy ▸ Manage deployments ▸ ✏️ Edit ▸ Version: New version ▸ Deploy**.
- Edit the existing deployment. Don't create a new one: the web app URL must stay the same.
- Until you do this, the admin shows **Offline** next to the refresh button and keeps checking every 15 seconds.

### e. Check it

1. Open the admin. After a few seconds the dot says **Live**.
2. In another tab, or on your phone, place a test order on the shop.
3. Within a second or two it appears at the top of the admin, with "New order · PST-… · city · 3 posters" and an **Open** button. Mark it as a test afterwards.

### Good to know

- **Sound**: the sidebar has a **New-order sound** switch. Each person's choice is remembered on their device. Browsers only play sound after you have clicked once on the page.
- **Notifications**: click **Enable alerts** in the sidebar once, then allow it. A notification then appears for new orders when the admin tab is in the background. The button is only there until you answer.
- **Tab title**: when the tab is in the background, its title shows how many new orders arrived, e.g. `(2) Orders · Postry admin`. The count clears when you come back to the tab.
- **The dot**:
  - **Live**: connected.
  - **Reconnecting…**: the connection dropped. It comes back on its own, and meanwhile the page checks every 15 seconds.
  - **Offline**: no connection. The page keeps checking every 15 seconds.
- **What goes through Pusher**: only order numbers, statuses and the first name of the person who made a change. Never a customer's name, phone, address or total: the page fetches those from Apps Script, with your Google sign-in.
- **Sign-out**: signing out, or the Google session running out, closes the connection. Signing in again reopens it.

## 12. Bulk actions and the Archive

Paste the new `Code.gs` and publish a new version (Deploy ▸ Manage deployments ▸ Edit ▸ New version). Nothing to set up: the **Archive** tab is made by itself the first time you archive an order.

- **Select**: tick orders in the table, tick a whole pipeline column with the box next to its name, or use **Select all** (in the pipeline: the cards on screen).
- **Change status to…**, **Advance received** (ticks the advance for every selected order still waiting for it, and moves New / No answer / Awaiting advance to Confirmed) and **CSV** (a file for the courier: name, phone, city, address, posters, amount to collect after the advance). Staff can use these.
- **Archive** (owner only): the orders' rows move from Orders to the Archive tab, with *Archived at* and *Archived by*. Undo is offered for 10 seconds. The admin's **Archive** page (owner only) lists them: **Restore** puts them back in Orders as they were; **Delete forever** removes them from the Archive tab. Design files in Drive are never deleted.
- Don't rename the Archive tab's headers: rows are moved back by matching column names.

## 13. The "Publish catalog" button

The shop's pages are built with the posters and prices already in them, so customers see them at once. GitHub rebuilds the pages **every 30 minutes** if something changed in the sheet. The **Publish catalog** button (admin ▸ **Products**, owner only) asks for it right away. It takes about 3 minutes, longer if many posters are new.

You don't have to wait for small changes: every open page also checks the sheet in the background (at most every 10 minutes per visitor), so a new price or a switched-off poster is corrected without a rebuild. Orders always use the sheet's prices.

Set it up once, about 5 minutes:

### a. Make a GitHub token

1. On **github.com**, signed in to the account that owns `leoelh/postry`: your picture ▸ **Settings** ▸ **Developer settings** ▸ **Personal access tokens** ▸ **Fine-grained tokens** ▸ **Generate new token**.
2. Name: `postry publish catalog`. Expiration: up to one year. Put a reminder in your calendar: after that date the button stops working (the 30-minute rebuild doesn't).
3. **Repository access**: **Only select repositories** ▸ `postry`.
4. **Permissions** ▸ **Repository permissions** ▸ **Contents**: **Read and write**. GitHub asks for this one to start a rebuild. Leave everything else as it is.
5. **Generate token**, then copy it. GitHub shows it only once.

The token is a password: it can change the site's code. It only goes in the next step, never in a file, a message or a screenshot.

### b. Give it to Apps Script

⚙ **Project Settings** ▸ **Script Properties** ▸ **Add script property**: `GITHUB_TOKEN`, with the token as the value. **Save script properties**.

### c. Publish a new version (same URL)

Paste the latest `Code.gs`, then **Deploy ▸ Manage deployments ▸ ✏️ Edit ▸ Version: New version ▸ Deploy**.

### Good to know

- GitHub runs the 30-minute rebuild when it has room, so it is sometimes late by a few minutes or skipped once.
- On a public repository, GitHub switches scheduled runs off after **60 days without any commit**. It sends an email first; one click on **Enable workflow** in the repository's **Actions** tab turns them back on. The button keeps working.
- If the sheet doesn't answer during a rebuild, the 30-minute run and the button **publish nothing**: the site keeps what it had, and the run in the **Actions** tab says why. Click the button again a few minutes later. A code change pushed to `main` is still published, with the catalog saved in the repository (it can be older); the next 30-minute run brings it up to date.
- Two posters with the **same id**? The run shows a warning with their names. Give each its own id in the sheet: an order only carries the id, so the wrong poster could be printed.
- Replaced a picture **inside the same Drive file** (Manage versions)? The build can't see that. In **Actions** ▸ **Publish site** ▸ **Run workflow**, tick **Prepare every picture again**. A new file with a new link needs nothing.

## 14. Ameex: send parcels from the admin, statuses come back on their own

Every call to Ameex goes from Apps Script. The keys stay in Script Properties: never in the site, the repo or the logs.

### a. Give the keys to Apps Script

⚙ **Project Settings** ▸ **Script Properties** ▸ **Add script property**:

| Property | Value |
| --- | --- |
| `AMEEX_API_ID` | your Ameex API id |
| `AMEEX_API_KEY` | your Ameex API key. Start with the **test** key (it starts with `test_`): parcels go to the sandbox |
| `AMEEX_MODE` | `sandbox` (change to `live` only once the sandbox check is approved) |
| `AMEEX_WEBHOOK_TOKEN` | a long random text (16 characters or more). It is the `k=` of the webhook URL |
| `AMEEX_BUSINESS_ID` | optional: your Ameex business number (the one in `customer.ameex.ma/ameex/business/edit/…`). Live parcels name it as the sender ("Business"). Empty: `AMEEX_API_ID` is used |

Once live, add `AMEEX_TEST_API_ID` and `AMEEX_TEST_API_KEY` (the test keys) too: orders marked **Test** always go to the sandbox, and are refused without them. A `test_` key in live mode, or a live key in sandbox mode, is refused.

### b. Paste the code, run setupAmeex, publish

1. Paste the latest `Code.gs`, choose **setupAmeex** in the function list, click **Run**. It adds the Orders columns (COD amount, Courier status…), the **Ameex cities** and **Ameex statuses** tabs, and a check of every parcel every 30 minutes.
2. **Deploy ▸ Manage deployments ▸ ✏️ Edit ▸ Version: New version ▸ Deploy** (same URL).

### c. Fill in the two tabs

- **Ameex cities**: our cities matched to Ameex's. The empty ones are at the top: type the Ameex id (the list of all Ameex cities is in columns E–F). An order whose city has no match still goes: the send dialog asks for the city.
- **Ameex statuses**: column D is what each Ameex status does to our order. Empty = only the Courier status changes. Ameex never moves an order backwards, and never touches a Cancelled one.

### d. The webhook in Ameex

In Ameex ▸ webhook settings, paste: `<the web app URL ending in /exec>?k=<AMEEX_WEBHOOK_TOKEN>`. Without the right `k`, a call is refused. The status it posts is never trusted: Apps Script asks Ameex for the parcel's real status, then saves it. If Ameex marks the deliveries as failed (Apps Script answers with a redirect), statuses still arrive with the 30-minute check.

### e. Check in the sandbox

Run **ameexSandboxCheck** (sandbox mode only). It writes what happened in the **Ameex check** tab: the statuses and cities Ameex sent, 3 test parcels on 3 new orders marked Test (advance paid, no advance, edited amount), whether Ameex accepts a COD of 0, and the status of each parcel.

Before the first real order, with `AMEEX_MODE` = `live`, run **ameexLiveCheck**. It only reads: it asks Ameex for the live cities and statuses, creates no parcel, and writes to the **Ameex check** tab:
- whether every id in **Ameex cities** exists in live under the same name;
- which of our cities have no live match;
- which status codes differ from the **Ameex statuses** tab.

Live answers come without the `type` and `sandbox` fields the sandbox sends. That's expected.

If Ameex refuses a live parcel, its whole message shows in the send dialog. A line is also added to the **Ameex check** tab with Ameex's full answer and the names of the fields sent. Their values stay out of the tab, so no customer details or ids end up there. Each click sends one request: a refused parcel is never retried by itself.

### Good to know

- **Send to Ameex** shows on **Confirmed** orders. COD = the total, minus the advance once it is paid. You can change it; a negative amount is refused, 0 asks for a second yes.
- A parcel is never sent twice: refused when **Tracking** already has a code.
- If the advance or the total changes after the parcel is sent, the order shows "Ameex still has X DH — update it in Ameex." Change it in Ameex: the admin doesn't.
- When Ameex pays you the COD (its status **Remboursé**, code REFUNDED), the order keeps its status and gets a **Paid by Ameex** tag. The 30-min check follows Delivered parcels until then, for at most 45 days.
- Ameex shows each delivery to the webhook as failed (HTTP 302): Apps Script always answers with a redirect. The order is still updated, and the 30-min check catches anything missed.

## 15. The board and sending to Ameex by itself

### a. Update Apps Script (about 2 minutes)
1. Paste the new `Code.gs` and save.
2. **Run setupAdmin** (function picker ▸ **setupAdmin** ▸ **▷ Run**). It is safe to run again. It:
   - adds the statuses **Courier success** and **Courier failed** to the Status dropdown;
   - adds three columns to **Orders**: **Auto send**, **Courier failure**, **Call back at**;
   - adds `ameex_auto_send` (FALSE) and `ameex_auto_stage` (Confirmed) to **Settings**;
   - adds a 5-minute trigger, **ameexAutoSync**.
3. **Deploy ▸ Manage deployments ▸ ✏️ ▸ New version ▸ Deploy**.

### b. Turn it on
In **Settings**, set `ameex_auto_send` to `TRUE`. It starts as `FALSE`, so nothing is sent until you choose to.

### How it works
- Move an order to **Confirmed** in the admin: drag it, change its status, use **Move to…**, or click **Advance received**. A message says "Sending … to Ameex in 10 s · Undo". **Undo** puts the order back, and nothing is sent.
- After 10 s, the admin sends it, 20 orders per call. The card shows "Sending…".
- Ameex takes it: the order goes to **Courier success**, with its Tracking code and COD. The Status log says "Auto-sent to Ameex".
- Ameex refuses it, or it can't be sent: the order goes to **Courier failed**, and the reason is on the card. It isn't sent when:
  - the city has no Ameex city;
  - the phone is wrong;
  - the COD is 0;
  - the order is a Test;
  - the courier isn't Ameex.
- To send it again, open the order, fix it, then click **Save and retry**. You can also drag it back to **Confirmed**.
- An order that already has a Tracking code is never sent again.
- If the page closes before the send, the 5-minute trigger sends it.
- A status typed straight into the sheet is **not** sent by itself. The order shows a **Send** button on the board.
- If Ameex is down, the order stays in Confirmed, and the 5-minute trigger tries again.
- The print queue takes **Courier success** orders when auto-send is on. When it's off, it takes Confirmed ones too.

## 16. Settings, Products, Profit and Expenses in the admin

The sheet stays the database and the backup. The admin becomes the place to edit it.

**Once, after pasting the new `Code.gs` (3 steps):**

1. Pick **setupAdmin** in the function list and click **▷ Run**. It:
   - adds the new cost rows to **Settings** with their starting values: printing A4 8 / A3 15 / A5 8, frames A4 30 / A3 43 / 15×21 18, packaging 10, Ameex 35, 1 $ = 10 DH;
   - removes the old `cost_a4`, `cost_a3` and `cost_iris` rows;
   - makes the **Settings log**, **Expenses** and **Product IDs** tabs, and the **Image hash** column in **Products**;
   - adds a **Cost snapshot** column to Orders.
2. Click **Deploy ▸ Manage deployments ▸ ✏️ ▸ New version ▸ Deploy**.
3. Open **postry.store/admin** ▸ **Settings** ▸ **Costs**, and check the starting values are what you pay today.

**What changes:**

- **Settings** (you only): every row of the Settings tab, grouped, with a live price preview. Only the rows you change are written, and each change goes in **Settings log** (the **History** button). After a price or shop change, **Publish now** updates the site. The API keys stay in Script Properties: they are never shown here.
- **Products** (you and staff): search, filters, Active / Featured switches, and drag a tile to reorder. **Add posters** uploads the original picture to Drive ▸ **Postry products** ▸ category, named after its English name. A new poster starts off unless you tick **Active**. Only you can **Delete**: the poster goes off and its row moves to **Products archive**; the picture stays in Drive. The 10-minute import keeps working.
- **Profit** (you only): profit after product costs, packaging, delivery and every expense, with charts. An order counts on the day it is delivered or returned. Its costs are frozen then in **Cost snapshot**, so changing Settings later doesn't change the past. To use today's costs on one order, open it and click **Recalculate with today's costs**. On a Returned order, tick **Frame reused** if the frame went back in stock.
- **Expenses** (you only): ads and every other cost. A daily, weekly, monthly or yearly expense is counted day by day; nothing is copied. To change an amount without touching the past, use **Change from a date**. For one day's real amount ("ads were $5 on 12 Dec"), use **Override a day**. On ad expenses, write the platform and campaign (for example `Meta · Winter sale`) so ad spend matches the order sources.

## 17. New order by hand, and the shop's on/off switch

**Once, after pasting the new `Code.gs` (2 steps):**

1. Click **Deploy ▸ Manage deployments ▸ ✏️ ▸ New version ▸ Deploy**. (No setupAdmin this time: nothing new in the sheet.)
2. Wait for the site to publish the merged changes (about 3 minutes), then open **postry.store/admin**.

**What changes:**

- **New order** (you and staff), top right of **Orders**: for an order taken on WhatsApp, by phone or in person. Add shop posters (search by name or ID, size, quantity), the customer's own designs or an Iris. The price is the site's price. You can type the price you agreed on; the order's **Notes** then say "Price set by hand: … (shop price …)". Choose the status (New, No answer, Awaiting advance or Confirmed) and where it came from. Confirmed with auto-send on goes to Ameex after the usual 10 seconds, with **Undo**. Photos, if you add them, go to the order's Drive folder. It works even while the shop is closed, and it sends no "new order" email.
- **Shop closed** (`store_open` off): every page of the site shows a strip under the header. A tap on **Add** on a landing page says the shop is closed. The site checks the setting again at least every minute, and when a customer comes back to a page left open. An order sent in the meantime is refused, and the page says the shop is closed.
- **Auto-send from Printing** (`ameex_auto_stage` = Printing): an order sent to Ameex from Printing stays in **Printing**. Before, it went back to Courier success. Confirmed orders are in the print queue.
- **Advance 0**: no advance is asked. The print queue no longer waits for an advance tick, and the order panel says "No advance asked".

## 18. Analytics: targets, simulator and what sells best

The admin's **Analytics** page (owner only) has two tabs.

- **Target & simulator.** Set a goal for a period, either a number of orders or a profit in MAD. The page works out the money collected, costs, ads, profit, orders and ad budget per day, and frames to buy. It starts from your last 30 days: the order mix, return rate and ads per order. With fewer than 10 orders it uses a clearly marked example mix. Prices and costs always come from **Settings**. Move the sliders to try what-ifs. **Save target** writes the goal to a new **Targets** tab; the **Progress** card then tracks it against the pace.
- **What sells best.** For a period: posters (top 10, bottom 10, categories, never sold), bundles (1 A4, 3 A4, mix, Iris…), sources (source, campaign, ad, landing page, language) and cities. The **Insights** box writes a finding only when at least 10 orders are behind it.

**Ad spend by source:** in **Expenses**, give each ad expense a Platform / campaign / ad, e.g. `Meta / winter-sale / story-1` (`Meta · Winter sale` works too). The campaign must match the `utm_campaign` of your ad links (spaces and dashes count as the same).

After pasting the new `Code.gs`, run **setupAdmin** once to add the **Targets** tab. The page also adds the tab itself when you first save a target.

## 19. Photo gifts ("Design your gift")

Customers pick a design, add their photos and a message, and order it like a poster. The page stays **hidden** until you switch it on.

1. Paste the latest `Code.gs`, choose **setupAdmin**, click **▷ Run** (it adds the new rows to **Settings**).
2. **Deploy ▸ Manage deployments ▸ ✏️ Edit ▸ Version: New version ▸ Deploy** (same URL).
3. In the admin, open **Templates** ▸ **Try the page** and place a test order. When you are happy (and the Canva licences are checked), switch on **On the shop**.

- **Templates page** (owner): each design on or off, Featured (shown first), order with ← →, name, category and its own price. It writes to a **Templates** tab, made by itself. Prices left empty follow the posters.
- **Free delivery:** any order with a photo gift is delivered free, the posters in it included. Switch it off or on with **Free delivery** on the Templates page (`template_free_delivery` in **Settings**; **setupAdmin** adds it, on).
- **In an order:** the customer's message as text (check the spelling), the preview, **Download print file** and **Open in editor**. The print file is made in your browser (300 dpi, PNG and PDF, a few seconds) and a copy goes to the order's Drive folder. Use a computer with Chrome for this.
- **Print queue:** a photo gift shows **Render print file** until its file exists. After that, the zip includes it like any poster. Saving a change in the editor removes the old print file, so render it again.
- **Files in the folder:** `NN-photo-…` (the customer's originals), `NN-project.json` (the design, needed by the editor), `NN-preview.png`, `NN-print-A4.png` / `.pdf`. Don't rename them.
- **Add a design:** a new folder in `templates-src/` (`design.svg`, `map.json`, `mockup.webp`), then `npm run templates` and commit.

## Day-to-day, in the sheet

| You want to… | Do this |
| --- | --- |
| Change a price, the delivery fee or the discount | Use **Settings** in the admin (section 16), or edit the **Value** column in **Settings**. The site shows it within about a minute. **Publish catalog** (section 13) also updates the copy built into the pages. |
| Pause orders (holidays) | Switch **Shop open** off in the admin's **Settings** (or set `store_open` to `FALSE`). Within a minute, every page shows a "closed" strip, and orders are refused. Orders you add by hand in the admin still work. |
| Add a poster | Drop the image in Drive ▸ **Postry products** ▸ category folder, named with the French title (see section 6). Or add a row by hand: `TRUE`, a short id without spaces, the three names, the category, the Drive link of the image and the position. A row without an image link stays hidden. |
| Hide a poster | Set **Active** to `FALSE`. For it to go right now, also click **Publish catalog** (section 13). |
| Choose the home page favourites | Tick **Featured** (up to 8, in Position order). |
| Follow an order | Use **postry.store/admin** (sections 8 and 9), or change **Status** in the sheet. Open the **Design files** link to see the customer's photos. |
| Change the WhatsApp texts or the advance | **Messages** tab; `advance_amount` and `advance_payment_info` in **Settings**. |
| Give someone access to the admin | Add a row to the **Team** tab (section 8). Untick **Active** to remove it. |

Product images: upload them to Google Drive and paste the share link. The script makes the file viewable by link on its own. Use portrait images in A4/A3 proportions, at least 1600 px wide.

## Good to know

- **Prices:** the total in the sheet is always recalculated from Settings. If someone tampered with the price on the site, you'll see "Check: the site showed … MAD" in **Notes**.
- **Double clicks:** pressing the button twice, or a retry after a bad connection, still creates only one order.
- **Missing photos:** if a photo fails to upload, the order is still saved. The customer is asked to send the photo on WhatsApp with their order number.
- **Details for the print workshop:** each folder also holds `00-order-details.json` with all the details: Iris crops for each eye, the names and date, and image sizes.
- **Language:** the customer's language goes in the **Language** column (fr/en/ar) and is also noted in **Notes** ("Language: Arabic"), so you can confirm in the right language.
- **Errors:** to see what went wrong, open **Executions** in the left bar of the Apps Script editor.
