// Pointer tilt on framed posters (mouse only, never on touch).
// The frame leans toward the cursor; values are eased each frame so the
// motion stays smooth and can be interrupted at any point.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

export function initTilt(root = document) {
  if (!finePointer || reduceMotion) return;
  root.querySelectorAll('[data-tilt]:not([data-tilt-on])').forEach((el) => {
    el.setAttribute('data-tilt-on', '');
    const host = el.closest('.lift-host, .hero__stage, .iris__visual') || el;
    const MAX = 9; // degrees
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const tick = () => {
      x += (tx - x) * 0.12;
      y += (ty - y) * 0.12;
      el.style.transform = `perspective(900px) rotateX(${y.toFixed(2)}deg) rotateY(${x.toFixed(2)}deg)`;
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.01 ? requestAnimationFrame(tick) : 0;
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };
    host.addEventListener('pointermove', (e) => {
      const r = host.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 2 * MAX;
      ty = -((e.clientY - r.top) / r.height - 0.5) * 2 * MAX;
      kick();
    });
    host.addEventListener('pointerleave', () => { tx = 0; ty = 0; kick(); });
  });
}
