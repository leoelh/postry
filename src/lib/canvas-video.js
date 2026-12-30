// A silent clip drawn frame by frame on a <canvas>, for phones that refuse to
// start a <video> (battery saver). The phone's own H.264 decoder does the work,
// off the page's thread. (Animated AVIF pictures froze the whole page on iPhone.)
// The file is made by scripts/hero-frames.mjs.

const AHEAD = 8; // frames asked for before their turn; phones only lend a few at a time
const PATIENCE = 5000; // no picture after this long with the data there: give up

/** Reads the header once enough bytes are there; null before that. */
export function readHeader(bytes, have = bytes.length) {
  if (have < 4) return null;
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  if (have < 4 + length) return null;
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
  let at = 4 + length;
  const offsets = head.sizes.map((size) => { const o = at; at += size; return o; });
  return { ...head, offsets, total: at, description: Uint8Array.from(atob(head.description), (c) => c.charCodeAt(0)) };
}

/** The key frame to start decoding from, to show frame `n`. */
export const keyBefore = (keys, n) => keys.findLast((k) => k <= n) ?? 0;

export const canDraw = () => typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';

/**
 * canvasVideo(canvas, url, { onStart, onFail }) -> { play(seconds?), pause(), drop() }
 * onStart: the first picture is drawn. onFail: this phone cannot; nothing runs any more.
 */
export function canvasVideo(canvas, url, { onStart, onFail }) {
  const pen = canvas.getContext('2d', { alpha: false });
  let bytes = new Uint8Array(0);
  let have = 0;
  let clip = null; // the header
  let loading = null;
  let decoder = null;
  let queue = []; // decoded, waiting for their turn: { n, frame }
  let shown = 0; // number of the frame on screen; counts on over the loops
  let fed = 0; // next frame to decode
  let from = 0; // frames before this one are only decoded to reach it
  let clock = 0; // the moment frame 0 was due
  let waiting = 0; // since when nothing was there to show
  let tick = 0;
  let running = false;
  let started = false;
  let dead = false;

  const fail = () => {
    if (dead) return;
    drop();
    onFail?.();
  };

  async function load() {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const add = (part) => {
      if (have + part.length > bytes.length) {
        const more = new Uint8Array(Math.max(clip?.total ?? 0, (have + part.length) * 2));
        more.set(bytes.subarray(0, have));
        bytes = more;
      }
      bytes.set(part, have);
      have += part.length;
      clip ??= readHeader(bytes, have);
    };
    const reader = res.body?.getReader?.();
    if (!reader) return add(new Uint8Array(await res.arrayBuffer()));
    for (let r = await reader.read(); !r.done && !dead; r = await reader.read()) add(r.value);
    if (dead) reader.cancel().catch(() => {});
  }

  function closeDecoder() {
    queue.forEach((q) => q.frame.close());
    queue = [];
    if (decoder && decoder.state !== 'closed') decoder.close();
    decoder = null;
  }

  function openDecoder() {
    const count = clip.sizes.length;
    from = shown;
    fed = shown - (shown % count) + keyBefore(clip.keys, shown % count);
    const mine = new VideoDecoder({
      output(frame) {
        const n = Math.round((frame.timestamp * clip.fps) / 1e6);
        if (decoder !== mine || n < from) return frame.close();
        queue.push({ n, frame });
      },
      error() { if (decoder === mine) fail(); },
    });
    decoder = mine;
    decoder.configure({ codec: clip.codec, description: clip.description, codedWidth: clip.width, codedHeight: clip.height, optimizeForLatency: true });
    clock = 0;
  }

  /** Is the next frame downloaded? */
  const arrived = () => {
    const i = fed % clip.sizes.length;
    return clip.offsets[i] + clip.sizes[i] <= have;
  };

  function feed() {
    // From the key frame up to where it stopped, then a few frames ahead of the screen.
    while (fed < Math.max(shown, from) + AHEAD && decoder.decodeQueueSize < AHEAD && arrived()) {
      const i = fed % clip.sizes.length;
      decoder.decode(new EncodedVideoChunk({
        type: clip.keys.includes(i) ? 'key' : 'delta',
        timestamp: Math.round((fed * 1e6) / clip.fps),
        data: bytes.subarray(clip.offsets[i], clip.offsets[i] + clip.sizes[i]),
      }));
      fed += 1;
    }
  }

  function step(now) {
    if (!running) return;
    tick = requestAnimationFrame(step);
    if (!clip) return;
    try {
      if (!decoder) openDecoder();
      feed();
      if (!queue.length) {
        // Slow network: the picture waits. Data there and still nothing: this phone cannot.
        if (!arrived()) waiting = 0;
        else if (!waiting) waiting = now;
        else if (now - waiting > PATIENCE) fail();
        return;
      }
      waiting = 0;
      const gap = 1000 / clip.fps;
      // Late (first picture, slow network, busy phone): go on from here, no jump.
      if (!clock || now - (clock + queue[0].n * gap) > 250) clock = now - queue[0].n * gap;
      let next = null;
      while (queue.length && clock + queue[0].n * gap <= now + 2) {
        next?.frame.close();
        next = queue.shift();
      }
      if (!next) return;
      pen.drawImage(next.frame, 0, 0, canvas.width, canvas.height);
      next.frame.close();
      shown = next.n + 1;
      if (!started) { started = true; onStart?.(); }
    } catch { fail(); }
  }

  function play(seconds) {
    if (dead || running) return;
    if (seconds) shown = Math.round(seconds * 30);
    loading ??= load().catch(() => { if (!clip || have < clip.total) fail(); });
    running = true;
    waiting = 0;
    clock = 0;
    tick = requestAnimationFrame(step);
  }
  function pause() {
    running = false;
    cancelAnimationFrame(tick);
    closeDecoder(); // phones take it back anyway while the page is away
  }
  function drop() {
    dead = true;
    pause();
  }
  return { play, pause, drop };
}
