// Background videos: after the page has loaded, and only on a connection that
// can take it. Otherwise the still picture simply stays.

/**
 * False with "save data" on, or on a 2G connection. Browsers that do not say
 * (Safari): true. "3g" plays: phones on an ordinary 4G signal often say 3g.
 */
export function videoFits(conn = typeof navigator === 'undefined' ? undefined : navigator.connection) {
  return !conn || !(conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''));
}

/** Run `cb` once the page has loaded and the browser is idle; a page that stays busy does not hold it up. */
function whenCalm(cb) {
  let done = false;
  const go = () => { if (!done) { done = true; cb(); } };
  const start = () => (window.requestIdleCallback ? requestIdleCallback(go, { timeout: 1500 }) : setTimeout(go, 300));
  if (document.readyState === 'complete') return start();
  addEventListener('load', start, { once: true });
  setTimeout(start, 6000); // one slow picture must not cost the video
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

/**
 * A silent background video that starts by itself, with its pause button.
 * Phones refuse that in battery saver / Low Power Mode: it then starts at the
 * first touch, and the button shows "play". With "save data" on only the button
 * starts it. `active()`: false while the page shows something else in its place.
 * Returns sync(), to call when active() changes.
 */
export function backgroundVideo(video, btn, { active = () => true } = {}) {
  let wanted = videoFits(); // plays, unless the visitor (or their data saver) says no
  let ready = false;
  let visible = true;
  let watching = 0;
  const label = (paused) => {
    btn.setAttribute('aria-pressed', String(paused));
    btn.setAttribute('aria-label', paused ? btn.dataset.labelPlay : btn.dataset.labelPause);
  };
  const GESTURES = ['touchend', 'click', 'keydown'];
  const onGesture = (e) => { if (!btn.contains(e.target)) sync(); }; // the button has its own click
  const listen = (on) => GESTURES.forEach((g) => (on ? addEventListener : removeEventListener)(g, onGesture, { capture: true, passive: true }));

  // Downloaded but no picture comes: the phone says it reads this format and does not. The .mp4 then.
  const watch = () => {
    clearTimeout(watching);
    if (!/\.webm$/.test(video.getAttribute('src') || '')) return;
    watching = setTimeout(() => {
      if (video.paused || video.currentTime > 0) return;
      if (!video.buffered.length && video.networkState === HTMLMediaElement.NETWORK_LOADING) return watch(); // only slow
      video.src = `${video.dataset.src}.mp4`;
      play();
    }, 5000);
  };
  function play() {
    video.play().then(() => listen(false), (err) => {
      if (err?.name !== 'NotAllowedError') return; // a pause or a new source came in between
      label(true);
      btn.hidden = false;
      listen(true);
    });
    watch();
  }
  function sync() {
    if (!ready) return;
    if (wanted && visible && active()) {
      if (!video.getAttribute('src')) setVideoSource(video);
      if (video.paused) play();
    } else video.pause();
  }

  video.muted = true;
  video.addEventListener('playing', () => { video.classList.add('is-playing'); label(false); btn.hidden = false; });
  btn.addEventListener('click', () => {
    wanted = video.paused; // what the button shows, also when the phone itself refused
    ready = true;
    label(!wanted);
    if (!wanted) listen(false);
    sync();
  });
  new IntersectionObserver((list) => { visible = list.at(-1).isIntersecting; sync(); }).observe(video);
  // Back from another app or page: phones pause the video and leave it so.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
  if (!wanted) { label(true); btn.hidden = false; }
  whenCalm(() => { ready = true; sync(); });
  return sync;
}
