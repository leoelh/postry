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
 * data-mp4: there is no .webm (the mp4 is as light, and every phone plays it).
 */
export function setVideoSource(video) {
  const base = video.dataset.src;
  const webm = !('mp4' in video.dataset) && video.canPlayType(`video/webm; codecs="${video.dataset.codec || 'vp9'}"`) === 'probably';
  video.src = `${base}.${webm ? 'webm' : 'mp4'}`;
  if (webm) video.addEventListener('error', () => { video.src = `${base}.mp4`; video.play().catch(() => {}); }, { once: true });
}

/**
 * A silent background video that always moves (the owner's rule), with its
 * pause button. Phones refuse to start a video by themselves in battery saver,
 * and no page can change that: canvas-video.js then draws the same clip
 * (`<data-src>.frames`) in its place, and keeps doing so. A phone too old for
 * that shows the still picture, and starts the video at the first touch.
 * `active()`: false while the page shows something else in its place.
 * Returns sync(), to call when active() changes.
 */
export function backgroundVideo(video, btn, { active = () => true } = {}) {
  let wanted = true; // false once the visitor pauses it
  let ready = false;
  let visible = false; // until the browser says it is on screen: nothing is downloaded for a film never seen
  let watching = 0;
  let drawn = null; // the clip drawn by the page, once the phone refused the video
  let cannotDraw = false; // too old for that: the first touch or the button starts the video
  const base = video.dataset.src;
  const label = (paused) => {
    btn.setAttribute('aria-pressed', String(paused));
    btn.setAttribute('aria-label', paused ? btn.dataset.labelPlay : btn.dataset.labelPause);
    btn.hidden = false;
  };
  const GESTURES = ['touchend', 'click', 'keydown'];
  const onGesture = (e) => { if (!btn.contains(e.target)) sync(); }; // the button has its own click
  const listen = (on) => GESTURES.forEach((g) => (on ? addEventListener : removeEventListener)(g, onGesture, { capture: true, passive: true }));

  function giveUp() {
    drawn = null;
    cannotDraw = true;
    label(true);
    listen(wanted);
  }
  async function draw() {
    if (drawn) return;
    video.classList.remove('is-playing');
    if (cannotDraw) return giveUp();
    drawn = { play() {}, pause() {} }; // until the code is there
    const { canDraw, canvasVideo } = await import('./canvas-video.js').catch(() => ({ canDraw: () => false }));
    if (!canDraw()) return giveUp();
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    drawn = canvasVideo(canvas, `${base}.frames`, {
      onStart() { video.before(canvas); label(false); },
      onFail() { canvas.remove(); giveUp(); },
    });
    video.pause();
    if (due()) drawn.play(video.currentTime);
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
      } else draw();
    }, 5000);
  };
  const due = () => ready && wanted && visible && active() && !document.hidden;
  function play() {
    video.play().catch((err) => {
      if (err?.name === 'NotAllowedError') draw();
      else setTimeout(() => { if (due() && video.paused) draw(); }, 800); // not just a pause or a new source in between
    });
    watch();
  }
  function sync() {
    if (!ready) return;
    if (drawn) return due() ? drawn.play() : drawn.pause();
    if (due()) {
      if (!video.getAttribute('src')) setVideoSource(video);
      if (video.paused) play();
    } else video.pause();
  }

  video.muted = true;
  video.addEventListener('playing', () => {
    listen(false);
    video.classList.add('is-playing');
    label(false);
  });
  video.addEventListener('pause', () => setTimeout(() => { if (due() && !drawn) sync(); }, 800)); // the phone stopped it
  video.addEventListener('error', () => { if (/\.mp4$/.test(video.getAttribute('src') || '')) draw(); });
  btn.addEventListener('click', () => {
    wanted = btn.getAttribute('aria-pressed') === 'true'; // it says "play"
    ready = true;
    label(!wanted);
    if (!wanted) listen(false);
    sync();
  });
  new IntersectionObserver((list) => { visible = list.at(-1).isIntersecting; sync(); }).observe(video);
  // Back from another app or page: phones pause the video and leave it so.
  document.addEventListener('visibilitychange', () => sync());
  addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
  whenCalm(() => { ready = true; sync(); });
  return sync;
}
