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
 * A silent background video that always moves (the owner's rule), with its
 * pause button. Phones refuse to start a video by themselves in battery saver,
 * and no page can change that, but they do play animated pictures: the same clip
 * as `<data-src>-anim.avif` / `.webp` then takes its place. The visitor's first
 * touch allows the real video, which carries on from the same moment.
 * `active()`: false while the page shows something else in its place.
 * Returns sync(), to call when active() changes.
 */
export function backgroundVideo(video, btn, { active = () => true } = {}) {
  let wanted = true; // false once the visitor pauses it
  let ready = false;
  let visible = true;
  let watching = 0;
  let picture = null; // the animated picture, while it stands in for the video
  let since = 0;
  const base = video.dataset.src;
  const label = (paused) => {
    btn.setAttribute('aria-pressed', String(paused));
    btn.setAttribute('aria-label', paused ? btn.dataset.labelPlay : btn.dataset.labelPause);
    btn.hidden = false;
  };
  const GESTURES = ['touchend', 'click', 'keydown'];
  const onGesture = (e) => { if (!btn.contains(e.target)) sync(); }; // the button has its own click
  const listen = (on) => GESTURES.forEach((g) => (on ? addEventListener : removeEventListener)(g, onGesture, { capture: true, passive: true }));

  function dropPicture() {
    picture?.remove();
    picture = null;
  }
  function showPicture() {
    video.classList.remove('is-playing');
    listen(true);
    if (picture || !wanted) return;
    // A copy of the still picture, so it gets the same place and styles.
    const img = video.parentElement.querySelector('img').cloneNode();
    img.removeAttribute('fetchpriority');
    img.dataset.anim = '';
    picture = img;
    const files = [`${base}-anim.avif`, `${base}-anim.webp`];
    img.onerror = () => {
      if (files.length) img.src = files.shift();
      else if (picture === img) { dropPicture(); label(true); } // the first touch or the button, then
    };
    img.onload = () => {
      if (picture !== img) return;
      since = performance.now();
      video.before(img);
      label(false);
    };
    img.src = files.shift();
  }

  // Downloaded but no picture comes: the phone says it reads this format and does not.
  const watch = () => {
    clearTimeout(watching);
    watching = setTimeout(() => {
      if (video.paused || video.currentTime > 0) return;
      if (!video.buffered.length && video.networkState === HTMLMediaElement.NETWORK_LOADING) return watch(); // only slow
      if (/\.webm$/.test(video.getAttribute('src') || '')) {
        video.src = `${base}.mp4`;
        play();
      } else showPicture();
    }, 5000);
  };
  // Should be playing, and is not.
  const stopped = () => ready && wanted && visible && active() && !document.hidden && video.paused;
  function play() {
    video.play().catch((err) => {
      if (err?.name === 'NotAllowedError') showPicture();
      else setTimeout(() => { if (stopped()) showPicture(); }, 800); // not just a pause or a new source in between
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
  video.addEventListener('playing', () => {
    listen(false);
    if (picture) {
      const old = picture;
      picture = null;
      if (since && video.duration) video.currentTime = ((performance.now() - since) / 1000) % video.duration;
      setTimeout(() => old.remove(), 1000); // under the video while that fades in
    }
    video.classList.add('is-playing');
    label(false);
  });
  video.addEventListener('pause', () => setTimeout(() => { if (stopped() && !picture) sync(); }, 800)); // the phone stopped it
  video.addEventListener('error', () => { if (/\.mp4$/.test(video.getAttribute('src') || '')) showPicture(); });
  btn.addEventListener('click', () => {
    wanted = btn.getAttribute('aria-pressed') === 'true'; // it says "play"
    ready = true;
    label(!wanted);
    if (!wanted) { listen(false); dropPicture(); }
    sync();
  });
  new IntersectionObserver((list) => { visible = list.at(-1).isIntersecting; sync(); }).observe(video);
  // Back from another app or page: phones pause the video and leave it so.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
  whenCalm(() => { ready = true; sync(); });
  return sync;
}
