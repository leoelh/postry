// Are the photo gifts on the shop? Settings templates_open (Admin ▸ Templates).
// While it is off, "?preview" on the gallery lets the owner try them in this tab.
const yes = (v) => v === true || String(v ?? '').trim().toUpperCase() === 'TRUE';
export const giftsOpen = (settings) => yes(settings?.templates_open);

/** An order with a photo gift is delivered free (Settings template_free_delivery). */
export const giftsFree = (settings) => yes(settings?.template_free_delivery);

export function giftsPreview() {
  try {
    if (new URLSearchParams(location.search).has('preview')) sessionStorage.setItem('postry-gift-preview', '1');
    return sessionStorage.getItem('postry-gift-preview') === '1';
  } catch { return typeof location !== 'undefined' && new URLSearchParams(location.search).has('preview'); }
}
export const giftsShown = (settings) => giftsOpen(settings) || giftsPreview();
