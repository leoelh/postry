// A silent clip (720 x 1280), packed for src/lib/canvas-video.js. By hand, only when it changes (needs ffmpeg):
//   node scripts/hero-frames.mjs hero-real-phone     public/media/hero-real-phone.mp4 -> .frames (the home page's header)
//   node scripts/hero-frames.mjs gift-demo-fr        the same for another clip of public/media (none: hero.mp4)
// File: [header length, 4 bytes][header, JSON][the frames' H.264 data, one after the other].
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const NAME = process.argv[2] ?? 'hero';
const FROM = `public/media/${NAME}.mp4`;
const TO = `public/media/${NAME}.frames`;
const FPS = 30;

// No B-frames: every frame comes out as soon as it goes in. A key frame every 2 s, to start again from.
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', FROM, '-vf', `fps=${FPS},scale=720:1280`, '-an',
  '-c:v', 'libx264', '-preset', 'veryslow', '-profile:v', 'main', '-level', '3.1', '-bf', '0', '-refs', '2',
  '-g', String(FPS * 2), '-crf', '29', '-pix_fmt', 'yuv420p', '-bsf:v', 'h264_metadata=aud=insert', '-f', 'h264', '-'],
{ maxBuffer: 1 << 28 });

// Split at the start codes (00 00 01).
const nals = [];
let from = -1;
for (let i = 0; i + 2 < raw.length; i++) {
  if (raw[i] || raw[i + 1] || raw[i + 2] !== 1) continue;
  if (from >= 0) nals.push(raw.subarray(from, raw[i - 1] === 0 ? i - 1 : i));
  from = i + 3;
  i += 2;
}
nals.push(raw.subarray(from));

let sps, pps;
const frames = []; // { key, parts }
for (const nal of nals) {
  const type = nal[0] & 31;
  if (type === 9) frames.push({ key: false, parts: [] });
  else if (type === 7) sps ??= nal;
  else if (type === 8) pps ??= nal;
  else if (type === 1 || type === 5) {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(nal.length);
    frames.at(-1).parts.push(size, nal);
    if (type === 5) frames.at(-1).key = true;
  }
}
const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const avcC = Buffer.concat([Buffer.from([1, sps[1], sps[2], sps[3], 0xff, 0xe1]), u16(sps.length), sps, Buffer.from([1]), u16(pps.length), pps]);
const data = frames.map((f) => Buffer.concat(f.parts));
const header = Buffer.from(JSON.stringify({
  codec: `avc1.${sps.subarray(1, 4).toString('hex')}`,
  width: 720, height: 1280, fps: FPS,
  description: avcC.toString('base64'),
  keys: frames.flatMap((f, i) => (f.key ? [i] : [])),
  sizes: data.map((d) => d.length),
}));
const length = Buffer.alloc(4);
length.writeUInt32BE(header.length);
const out = Buffer.concat([length, header, ...data]);
writeFileSync(TO, out);
console.log(`${TO}: ${frames.length} frames, ${(out.length / 1e6).toFixed(2)} MB`);
