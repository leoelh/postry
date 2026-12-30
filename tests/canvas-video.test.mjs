import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keyBefore, readHeader } from '../src/lib/canvas-video.js';

const file = new Uint8Array(readFileSync(new URL('../public/media/hero.frames', import.meta.url)));

test('the packed header clip: complete, and every frame where the header says', () => {
  const clip = readHeader(file);
  assert.equal(clip.total, file.length);
  assert.equal(clip.sizes.length, Math.round(13.2 * clip.fps), 'as long as hero.mp4');
  assert.match(clip.codec, /^avc1\.[0-9a-f]{6}$/);
  const view = new DataView(file.buffer, file.byteOffset);
  clip.offsets.forEach((at, i) => {
    let type = 0;
    for (let p = at; p < at + clip.sizes[i]; p += 4 + view.getUint32(p)) type = file[p + 4] & 31;
    assert.equal(type, clip.keys.includes(i) ? 5 : 1, `frame ${i}`);
  });
});

test('the header is read as soon as it has arrived, not before', () => {
  const length = 4 + new DataView(file.buffer, file.byteOffset).getUint32(0);
  assert.equal(readHeader(file, 3), null);
  assert.equal(readHeader(file, length - 1), null);
  assert.equal(readHeader(file, length).width, 720);
});

test('the clip starts again from the key frame before', () => {
  assert.deepEqual([0, 59, 60, 395].map((n) => keyBefore([0, 60, 120], n)), [0, 0, 60, 120]);
});
