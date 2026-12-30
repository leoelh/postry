// Sending an order's files: a few at a time, never too much at once, one failure stops nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AT_ONCE, sendFiles } from '../src/lib/send-files.js';

const pause = (ms = 1) => new Promise((r) => setTimeout(r, ms));
const files = (...sizes) => sizes.map((size, i) => ({ i, size }));
const read = async (f) => f;

test('files: several on their way together, each sent once, all counted', async () => {
  let now = 0;
  let most = 0;
  const sent = [];
  const steps = [];
  const failed = await sendFiles(files(...Array(15).fill(1000)), {
    read, onDone: (n) => steps.push(n),
    send: async (f) => { most = Math.max(most, ++now); await pause(f.i % 3); now--; sent.push(f.i); },
  });
  assert.equal(failed, 0);
  assert.equal(most, AT_ONCE);
  assert.deepEqual(sent.sort((a, b) => a - b), [...Array(15).keys()]);
  assert.deepEqual(steps, [...Array(15).keys()].map((n) => n + 1));
});

test('files: big ones wait for each other, one bigger than the limit goes alone', async () => {
  let bytes = 0;
  let most = 0;
  let withBig = 0;
  await sendFiles(files(6, 6, 6, 30, 1, 6), {
    read, max: 13,
    send: async (f) => {
      bytes += f.size;
      if (f.size === 30) withBig = bytes; else if (bytes <= 30) most = Math.max(most, bytes);
      await pause(2);
      bytes -= f.size;
    },
  });
  assert.ok(most <= 13, `${most} at once`);
  assert.equal(withBig, 30);
});

test('files: a missing or refused one is counted, the others still go', async () => {
  const sent = [];
  const failed = await sendFiles(files(1, 2, 3, 4), {
    read: async (f) => (f.i === 1 ? undefined : f),
    send: async (f) => { if (f.i === 2) throw new Error('network'); sent.push(f.i); },
  });
  assert.equal(failed, 2);
  assert.deepEqual(sent, [0, 3]);
  assert.equal(await sendFiles([], { read, send: pause }), 0);
});
