// Auto-send to Ameex on the admin page: the 10-second Undo window, then the
// orders go to the server 20 a call (op ameexAuto), one call after the other.
// Pure: the page hands it the call, the checks and the timers, so the tests
// run it on a fake clock (tests/kanban.test.mjs).
//
// - An order already waiting or being sent is never added twice (a second
//   drag, a double click): the server's lock and Tracking check stay the real
//   guard; this only saves a useless call.
// - Undo drops a whole move: nothing of it is sent.
// - When the time is up, each order must still be eligible (still in the
//   trigger stage, no parcel) and its status saved first: the server sends
//   only orders whose saved status is the trigger stage.

export const UNDO_MS = 10_000;
export const BATCH = 20;

/**
 * deps:
 *   send(ids) -> Promise<results[]>   one server call (at most BATCH ids)
 *   eligible(id) -> bool              still to send (status, no Tracking)
 *   saved(id) -> bool                 its status change reached the sheet
 *   onChange()                        something to redraw (waiting/sending sets)
 *   onDone({ ids, results, error })   one move finished (all its calls)
 *   setTimer / clearTimer             setTimeout / clearTimeout (fakes in tests)
 */
export function createAutoSend({
  send, eligible = () => true, saved = () => true, onChange = () => {}, onDone = () => {},
  setTimer = setTimeout, clearTimer = clearTimeout, delay = UNDO_MS, poll = 500, maxWait = 60_000,
} = {}) {
  const moves = new Map(); // key -> { ids, timer, at }
  const waiting = new Set(); // ids inside the Undo window
  const sending = new Set(); // ids whose call is running
  let n = 0;
  const sleep = (ms) => new Promise((resolve) => setTimer(resolve, ms));

  const busy = (id) => waiting.has(id) || sending.has(id);

  /** Starts the Undo window for these ids. -> { key, ids } (the ids really added), or null. */
  function schedule(ids, now = Date.now()) {
    const fresh = [...new Set(ids || [])].filter((id) => !busy(id));
    if (!fresh.length) return null;
    const key = `m${++n}`;
    fresh.forEach((id) => waiting.add(id));
    const move = { ids: fresh, at: now + delay, timer: setTimer(() => fire(key), delay) };
    moves.set(key, move);
    onChange();
    return { key, ids: fresh };
  }

  /** Undo: nothing of that move is sent. -> the ids dropped. */
  function undo(key) {
    const move = moves.get(key);
    if (!move) return [];
    clearTimer(move.timer);
    moves.delete(key);
    move.ids.forEach((id) => waiting.delete(id));
    onChange();
    return move.ids;
  }

  /** Drops these ids from the moves still waiting (moved elsewhere by hand meanwhile). */
  function drop(ids) {
    const out = new Set(ids);
    moves.forEach((move, key) => {
      move.ids = move.ids.filter((id) => !out.has(id));
      if (!move.ids.length) { clearTimer(move.timer); moves.delete(key); }
    });
    ids.forEach((id) => waiting.delete(id));
    onChange();
  }

  async function fire(key) {
    const move = moves.get(key);
    if (!move) return;
    moves.delete(key);
    move.ids.forEach((id) => waiting.delete(id));
    await run(move.ids);
  }

  /** Sends now, without the Undo window (Retry, the Send button). */
  function sendNow(ids) {
    const fresh = [...new Set(ids || [])].filter((id) => !busy(id));
    if (!fresh.length) return Promise.resolve(null);
    return run(fresh);
  }

  async function run(ids) {
    ids.forEach((id) => sending.add(id));
    onChange();
    // The status of each order must be saved first (the page saves in batches).
    for (let waited = 0; ids.some((id) => eligible(id) && !saved(id)) && waited < maxWait; waited += poll) await sleep(poll);
    const todo = ids.filter((id) => eligible(id) && saved(id));
    ids.filter((id) => !todo.includes(id)).forEach((id) => sending.delete(id));
    const results = [];
    let error = null;
    for (let i = 0; i < todo.length; i += BATCH) {
      const part = todo.slice(i, i + BATCH);
      try {
        const r = await send(part);
        results.push(...(r || []));
      } catch (err) {
        // The orders keep their "Auto send" mark on the server: the 5-minute check sends them.
        error = err;
        todo.slice(i).forEach((id) => sending.delete(id));
        break;
      } finally {
        part.forEach((id) => sending.delete(id));
        onChange();
      }
    }
    const out = { ids: todo, skipped: ids.filter((id) => !todo.includes(id)), results, error };
    onChange();
    onDone(out);
    return out;
  }

  return {
    schedule, undo, drop, sendNow,
    /** 'waiting' (Undo window), 'sending' or ''. */
    stateOf: (id) => (sending.has(id) ? 'sending' : waiting.has(id) ? 'waiting' : ''),
    /** Seconds left in a move's Undo window. */
    secondsLeft: (key, now = Date.now()) => { const m = moves.get(key); return m ? Math.max(0, Math.ceil((m.at - now) / 1000)) : 0; },
    pending: () => waiting.size + sending.size,
  };
}
