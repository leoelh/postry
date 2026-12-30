// Print files from a canvas: a PNG that says 300 dpi and sRGB, and a one-page
// PDF at the exact paper size. Bytes in, bytes out: no DOM, tested in Node.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The PNG's own chunks: [{ type, start, end }]. */
export function pngChunks(bytes) {
  if (PNG.some((b, i) => bytes[i] !== b)) throw new Error('not a PNG');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  for (let at = 8; at < bytes.length;) {
    const end = at + 12 + dv.getUint32(at);
    out.push({ type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), start: at, end });
    at = end;
  }
  return out;
}

/** The same PNG, marked with its resolution and as sRGB. */
export function pngWithDpi(bytes, dpi = 300) {
  const phys = new Uint8Array(9);
  const dv = new DataView(phys.buffer);
  dv.setUint32(0, Math.round(dpi / 0.0254));
  dv.setUint32(4, Math.round(dpi / 0.0254));
  phys[8] = 1; // per metre
  const keep = pngChunks(bytes).filter((c) => !['pHYs', 'sRGB', 'gAMA', 'cHRM', 'iCCP'].includes(c.type)).map((c) => bytes.subarray(c.start, c.end));
  return join([Uint8Array.from(PNG), keep[0], chunk('sRGB', Uint8Array.of(0)), chunk('pHYs', phys), ...keep.slice(1)]);
}

export function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const PAGE_PT = { a4: [595.276, 841.89], a3: [841.89, 1190.551] };

/** A PDF of one page filled by one JPEG (kept as it is, not compressed again). */
export function pdfFromJpeg(jpeg, { width, height, size, title = 'Postry' }) {
  const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
  const [pw, ph] = PAGE_PT[size === 'a3' ? 'a3' : 'a4'];
  const draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
  const safe = String(title).normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '');
  const objects = [
    [enc('<< /Type /Catalog /Pages 2 0 R >>')],
    [enc('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [enc(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)],
    [enc(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`), jpeg, enc('\nendstream')],
    [enc(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)],
    [enc(`<< /Title (${safe}) /Producer (Postry) >>`)],
  ];
  const parts = [enc('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
  let at = parts[0].length;
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(at);
    for (const p of [enc(`${i + 1} 0 obj\n`), ...body, enc('\nendobj\n')]) { parts.push(p); at += p.length; }
  });
  parts.push(enc(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}` +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return join(parts);
}
