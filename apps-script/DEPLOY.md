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
- It turns **Status** into a dropdown: New, Confirmed, Shipped, Delivered, Cancelled, Returned.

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
- Within 10 minutes it's on the site. The script fills the row in **Products**: id, French name, English and Arabic translations, category, image link, position. It also makes the image viewable and sends you a Telegram message.

Tips:
- Use the **artwork itself**: a flat, portrait image in A4/A3 proportions (1 : 1.41), at least 1600 px wide. Not a photo of a framed poster, because the site draws the frame.
- The translations are automatic. Fix any name directly in the Products tab.
- A new sub-folder (e.g. `Cities`) becomes a new filter on the site. Its name shows exactly as you type it, in every language.
- To hide a poster, set **Active** to `FALSE`. Deleting or renaming the file in Drive doesn't change the site once the poster has been added.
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

## Day-to-day, in the sheet

| You want to… | Do this |
| --- | --- |
| Change a price, the delivery fee or the discount | Edit the **Value** column in **Settings**. The site picks it up within a few minutes. |
| Pause orders (holidays) | Set `store_open` to `FALSE`. The site shows a notice and the order button is disabled. |
| Add a poster | Drop the image in Drive ▸ **Postry products** ▸ category folder, named with the French title (see section 6). Or add a row by hand: `TRUE`, a short id without spaces, the three names, the category, the Drive link of the image and the position. A row without an image link stays hidden. |
| Hide a poster | Set **Active** to `FALSE`. |
| Choose the home page favourites | Tick **Featured** (up to 8, in Position order). |
| Follow an order | Change **Status**. Open the **Design files** link to see the customer's photos. |

Product images: upload them to Google Drive and paste the share link. The script makes the file viewable by link on its own. Use portrait images in A4/A3 proportions, at least 1600 px wide.

## Good to know

- **Prices:** the total in the sheet is always recalculated from Settings. If someone tampered with the price on the site, you'll see "Check: the site showed … MAD" in **Notes**.
- **Double clicks:** pressing the button twice, or a retry after a bad connection, still creates only one order.
- **Missing photos:** if a photo fails to upload, the order is still saved. The customer is asked to send the photo on WhatsApp with their order number.
- **Details for the print workshop:** each folder also holds `00-order-details.json` with all the details: Iris crops for each eye, the names and date, and image sizes.
- **Language:** the customer's language is noted in **Notes** ("Language: Arabic"), so you can confirm in the right language.
- **Errors:** to see what went wrong, open **Executions** in the left bar of the Apps Script editor.
