// Ad tracking through the Meta Pixel and (behind CONFIG.TIKTOK_ENABLED) TikTok,
// loaded by components/Pixels.astro. Without pixel IDs these calls do nothing.
const TIKTOK_NAMES = { ViewContent: 'ViewContent', AddToCart: 'AddToCart', InitiateCheckout: 'InitiateCheckout', Purchase: 'CompletePayment' };

// The ad pages whose events all carry the page's name (content_name).
const LP_NAMES = {
  couple: 'lp_couple', iris: 'lp_iris',
  'photo-love': 'lp_photo_love', 'photo-birthday': 'lp_photo_birthday', 'photo-friends': 'lp_photo_friends', 'vision-board': 'lp_vision_board',
  'saint-valentin': 'lp_saint_valentin', 'pour-lui': 'lp_pour_lui', maman: 'lp_maman', chambre: 'lp_chambre', cadeau: 'lp_cadeau', objectifs: 'lp_objectifs',
};

// Once per page: starting checkout (a retried order must not count twice) and
// seeing the same product.
const sent = new Set();
const onceKey = (event, d) =>
  event === 'InitiateCheckout' ? event
  : event === 'ViewContent' ? `${event}:${d.content_name ?? ''}:${(d.content_ids ?? []).join()}`
  : '';

/** The name an ad page reports itself with: 'lp_couple', or 'lp-fan-football' on the older ones. */
export const lpName = (info) => LP_NAMES[info?.lp] ?? ['lp', info?.lp, info?.c].filter(Boolean).join('-');

/** track('Purchase', { value: 347 }, { eventID: 'PST-…' }) — the event id lets Meta drop duplicates. */
export function track(event, data = {}, { eventID } = {}) {
  const key = onceKey(event, data);
  if (key && sent.has(key)) return;
  if (key) sent.add(key);
  // Every event says in which language the page is, to see which one sells.
  const page = { lang: globalThis.document?.documentElement.lang || undefined, content_name: LP_NAMES[globalThis.postryLp?.lp] };
  if (!page.content_name) delete page.content_name;
  const payload = { currency: 'MAD', ...page, ...data };
  try { if (typeof window.fbq === 'function') window.fbq('track', event, payload, eventID ? { eventID } : undefined); } catch {}
  try { if (window.ttq && TIKTOK_NAMES[event]) window.ttq.track(TIKTOK_NAMES[event], payload, eventID ? { event_id: eventID } : undefined); } catch {}
}

/**
 * Events of our own (not a standard Pixel event): 'TierStep' { step: 1|2|3 }
 * when a cart first reaches a step, 'CompleteSetAdd' when a suggestion from
 * "Complete your set" goes into the cart. Meta: trackCustom; TikTok: as named.
 */
export function trackCustom(event, data = {}) {
  const payload = { lang: globalThis.document?.documentElement.lang || undefined, ...data };
  try { if (typeof window.fbq === 'function') window.fbq('trackCustom', event, payload); } catch {}
  try { if (window.ttq) window.ttq.track(event, payload); } catch {}
}
