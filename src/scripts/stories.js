// The customers' stories viewer (Stories.astro): tap = next, hold = pause, swipe down = close.
const DURATION = 6000; // ms per story
const HOLD = 220;      // a press longer than this pauses instead of tapping
const SEEN_KEY = 'postry-stories-seen';

export function stories(root) {
  const { hl, ui } = JSON.parse(root.querySelector('[data-sv-data]').textContent);
  const dlg = root.querySelector('[data-sv]');
  const bars = root.querySelector('[data-sv-bars]');
  const img = root.querySelector('[data-sv-img]');
  const label = root.querySelector('[data-sv-label]');
  const stage = root.querySelector('[data-sv-stage]');
  const pauseBtn = root.querySelector('[data-sv-pause]');
  const rtl = document.documentElement.dir === 'rtl';

  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch {}
  const paint = () => root.querySelectorAll('[data-ring]').forEach((r) => r.classList.toggle('is-seen', seen.includes(r.dataset.ring)));
  paint();

  let h = 0, s = 0, anim = null, userPaused = false, token = 0;

  const fills = () => [...bars.querySelectorAll('i')];
  function buildBars() {
    bars.innerHTML = hl[h].items.map(() => '<span><i></i></span>').join('');
    label.textContent = hl[h].label;
    if (!seen.includes(hl[h].id)) { seen.push(hl[h].id); try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch {} paint(); }
  }

  function show() {
    const item = hl[h].items[s];
    const my = ++token;
    anim?.cancel(); anim = null;
    fills().forEach((f, k) => { f.style.transform = `scaleX(${k < s ? 1 : 0})`; });
    img.classList.remove('is-in');
    img.alt = `${ui.alt} (${s + 1}/${hl[h].items.length})`;
    img.src = item.src;
    const start = () => {
      if (my !== token || !dlg.open) return;
      img.classList.add('is-in');
      anim = fills()[s].animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: DURATION, easing: 'linear', fill: 'forwards' });
      anim.onfinish = () => { if (my === token) next(); };
      if (userPaused) anim.pause();
    };
    img.decode ? img.decode().then(start, start) : (img.complete ? start() : img.addEventListener('load', start, { once: true }));
    // warm up the next picture
    const n = hl[h].items[s + 1] ?? hl[h + 1]?.items[0];
    if (n) { const pre = new Image(); pre.src = n.src; }
  }

  function next() {
    if (s < hl[h].items.length - 1) { s++; show(); }
    else if (h < hl.length - 1) { h++; s = 0; buildBars(); show(); }
    else dlg.close();
  }
  function prev() {
    if (s > 0) { s--; show(); }
    else if (h > 0) { h--; s = hl[h].items.length - 1; buildBars(); show(); }
    else show(); // restart the first story
  }
  function setPaused(p) {
    if (!anim) return;
    p ? anim.pause() : anim.play();
  }
  function togglePause() {
    userPaused = !userPaused;
    setPaused(userPaused);
    pauseBtn.setAttribute('aria-pressed', String(userPaused));
    pauseBtn.setAttribute('aria-label', userPaused ? ui.play : ui.pause);
  }

  root.querySelectorAll('[data-story-open]').forEach((b) => b.addEventListener('click', () => {
    h = Number(b.dataset.storyOpen); s = 0; userPaused = false;
    pauseBtn.setAttribute('aria-pressed', 'false'); pauseBtn.setAttribute('aria-label', ui.pause);
    buildBars();
    dlg.showModal();
    show();
  }));
  dlg.addEventListener('close', () => { token++; anim?.cancel(); anim = null; img.removeAttribute('src'); });
  root.querySelector('[data-sv-close]').addEventListener('click', () => dlg.close());
  pauseBtn.addEventListener('click', togglePause);
  // Clicking the dimmed backdrop (the dialog box itself) closes it.
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); rtl ? prev() : next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); rtl ? next() : prev(); }
  });

  // Press handling on the stage: tap = navigate, hold = pause, swipe down = close.
  let downAt = 0, y0 = 0, held = false, swallow = false;
  stage.addEventListener('pointerdown', (e) => {
    downAt = performance.now(); y0 = e.clientY; held = false; swallow = false;
    window.setTimeout(() => { if (downAt && performance.now() - downAt >= HOLD) { held = true; setPaused(true); stage.classList.add('is-held'); } }, HOLD);
  });
  const release = (e) => {
    if (!downAt) return;
    const dy = e.clientY - y0;
    downAt = 0;
    stage.classList.remove('is-held');
    if (dy > 90) { swallow = true; dlg.close(); return; }
    if (held) { held = false; swallow = true; if (!userPaused) setPaused(false); }
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  // A hold must not also count as a tap on the zone underneath.
  const zone = (fn) => (e) => { if (swallow) { swallow = false; e.preventDefault(); return; } fn(); };
  root.querySelector('[data-sv-prev]').addEventListener('click', zone(prev));
  root.querySelector('[data-sv-next]').addEventListener('click', zone(next));
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  // Pause while the tab is hidden.
  document.addEventListener('visibilitychange', () => { if (dlg.open) setPaused(document.hidden || userPaused); });
}
