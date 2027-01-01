// Postry site configuration. Edit these values, commit, and Netlify redeploys.
export const CONFIG = {
  // Google Apps Script web app URL (ends in /exec). Filled in at step 6.
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbwfXvBPcIH-yUotQ2a86fitNOhm4Kjjae0lKYw0VOiI31WXh1TIc_NfrFl88grEHzkbTA/exec',

  // Meta (Facebook/Instagram) Pixel ID. Leave empty to disable.
  META_PIXEL_ID: '832090396576009',

  // TikTok Pixel: set the ID and switch TIKTOK_ENABLED to true to turn it on.
  TIKTOK_PIXEL_ID: '',
  TIKTOK_ENABLED: false,

  // Google Sign-In for /admin: the OAuth client ID ("….apps.googleusercontent.com").
  // It is public by design (every Google sign-in button shows it). Access is
  // decided in Apps Script: Google checks the token, the Team tab decides who
  // gets in. See apps-script/DEPLOY.md, section 8.
  ADMIN_GOOGLE_CLIENT_ID: '177631437212-7lqqorgr78iphrdbgr3b5j3slkls42o5.apps.googleusercontent.com',

  // Live orders in /admin (Pusher Channels): the app's "key" and "cluster".
  // Both are public by design; the secret stays in Apps Script's Script
  // Properties. Empty: /admin checks for new orders every 15 s instead.
  // See apps-script/DEPLOY.md, section 11.
  PUSHER_KEY: 'a31dd986502253176f44',
  PUSHER_CLUSTER: 'eu',

  // Language served at "/" (the others live under /en and /ar).
  DEFAULT_LANG: 'en',
};
