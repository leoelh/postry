// Sends the files of an order, a few at a time. Each request to Apps Script
// takes about 2 seconds whatever its size: one by one, a gift with 13 photos
// kept the customer waiting for close to a minute.
export const AT_ONCE = 6;
export const MAX_BYTES = 16e6; // on their way together: a phone holds each photo in memory several times

/**
 * `read(file)` gives its Blob (or null when it is gone), `send(file, blob, i)`
 * uploads it, `onDone(n)` is told how many are finished, sent or not.
 * One that fails never stops the others. Returns how many failed.
 */
export async function sendFiles(list, { read, send, onDone = () => {}, at = AT_ONCE, max = MAX_BYTES }) {
  let next = 0;
  let bytes = 0;
  let done = 0;
  let failed = 0;
  let waiting = [];
  // Takes its place among the bytes on their way; a file bigger than `max` goes alone.
  const enter = async (size) => {
    while (bytes && bytes + size > max) await new Promise((go) => waiting.push(go));
    bytes += size;
  };
  const leave = (size) => {
    bytes -= size;
    const all = waiting;
    waiting = [];
    all.forEach((go) => go());
  };
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      try {
        const blob = await read(list[i]);
        if (!blob) throw new Error('missing');
        await enter(blob.size);
        try { await send(list[i], blob, i); } finally { leave(blob.size); }
      } catch {
        failed++;
      }
      onDone(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(at, list.length) }, worker));
  return failed;
}
