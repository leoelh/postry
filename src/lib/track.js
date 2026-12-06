// Ad tracking through the Meta Pixel and (behind CONFIG.TIKTOK_ENABLED) TikTok,
// loaded by components/Pixels.astro. Without pixel IDs these calls do nothing.
const TIKTOK_NAMES = { ViewContent: 'ViewContent', AddToCart: 'AddToCart', InitiateCheckout: 'InitiateCheckout', Purchase: 'CompletePayment' };

/** track('Purchase', { value: 347 }, { eventID: 'PST-…' }) — the event id lets Meta drop duplicates. */
export function track(event, data = {}, { eventID } = {}) {
  const payload = { currency: 'MAD', ...data };
  try { if (typeof window.fbq === 'function') window.fbq('track', event, payload, eventID ? { eventID } : undefined); } catch {}
  try { if (window.ttq && TIKTOK_NAMES[event]) window.ttq.track(TIKTOK_NAMES[event], payload, eventID ? { event_id: eventID } : undefined); } catch {}
}
