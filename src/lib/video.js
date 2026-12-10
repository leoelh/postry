// Background videos: after the page has loaded, and only on a connection that
// can take it. Otherwise the still picture simply stays.

/** False with "save data" on, or on a 2G/3G connection. Browsers that do not say (Safari): true. */
export function videoFits(conn = typeof navigator === 'undefined' ? undefined : navigator.connection) {
  return !conn || !(conn.saveData || /(^|-)2g$|^3g$/.test(conn.effectiveType || ''));
}

/** Run `cb` once the page has loaded and the browser is idle, if a video fits. */
export function whenVideoFits(cb) {
  if (!videoFits()) return;
  const start = () => (window.requestIdleCallback ?? ((f) => setTimeout(f, 300)))(cb);
  if (document.readyState === 'complete') start();
  else addEventListener('load', start, { once: true });
}

/**
 * data-src="/media/hero" -> hero.webm where the browser plays it well, else hero.mp4.
 * data-codec: what is in the .webm (VP9 unless it says otherwise; the hero is AV1).
 */
export function setVideoSource(video) {
  const base = video.dataset.src;
  const webm = video.canPlayType(`video/webm; codecs="${video.dataset.codec || 'vp9'}"`) === 'probably';
  video.src = `${base}.${webm ? 'webm' : 'mp4'}`;
  if (webm) video.addEventListener('error', () => { video.src = `${base}.mp4`; video.play().catch(() => {}); }, { once: true });
}
