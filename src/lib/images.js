// Turn a picked file into what the shop needs: a resized JPEG for printing,
// a small preview for the cart, and quality signals (resolution, sharpness).
import { isHeic, heicSize } from './photo-files.js';

// "Your design": 3500 px / 0.9. Iris: 4000 px / 0.95 (owner's decision).

/** Decode with an <img>: applies EXIF rotation and opens HEIC where the OS can (iPhone Safari). */
function decode(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}

function draw(img, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; // transparent PNGs print on white, not black
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return c;
}

const toBlob = (canvas, quality) =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', quality));

/**
 * Sharpness: variance of the Laplacian on a ~512 px grayscale copy.
 * Sharp photos score well above 100; soft or shaken ones fall under ~25.
 * Flat graphics can score low too, so callers treat it as a soft warning.
 */
function sharpness(img, w, h) {
  const k = Math.min(1, 512 / Math.max(w, h));
  const sw = Math.max(8, Math.round(w * k));
  const sh = Math.max(8, Math.round(h * k));
  const { data } = draw(img, sw, sh).getContext('2d').getImageData(0, 0, sw, sh);
  const g = new Float32Array(sw * sh);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const i = y * sw + x;
      const v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - sw] - g[i + sw];
      sum += v; sum2 += v * v; n++;
    }
  }
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

/**
 * @returns {Promise<{blob:Blob, thumb:string, width:number, height:number, sharpness:number}>}
 * width/height are the ORIGINAL pixel size (what print quality depends on).
 */
export async function prepareImage(file, { max = 3500, quality = 0.9, thumb = 480 } = {}) {
  const { img, url } = await decode(file);
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error('decode');
    const k = Math.min(1, max / Math.max(w, h));
    const blob = await toBlob(draw(img, Math.round(w * k), Math.round(h * k)), quality);
    const t = Math.min(1, thumb / Math.max(w, h));
    const thumbUrl = draw(img, Math.round(w * t), Math.round(h * t)).toDataURL('image/jpeg', 0.8);
    return { blob, thumb: thumbUrl, width: w, height: h, sharpness: sharpness(img, w, h) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A HEIC photo this browser can't open: the file is kept as it is (Drive and
 * the print shop open it), with a plain preview in its proportions.
 */
async function keepHeic(file, thumb) {
  const size = heicSize(new Uint8Array(await file.slice(0, 262144).arrayBuffer()));
  const w = size?.width ?? 3;
  const h = size?.height ?? 4;
  const k = Math.min(thumb, 300) / Math.max(w, h);
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const g = c.getContext('2d');
  g.fillStyle = '#efeae2';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#4f4943';
  g.font = '600 26px Manrope, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('HEIC', c.width / 2, c.height / 2);
  return { blob: file, mime: 'image/heic', thumb: c.toDataURL('image/jpeg', 0.8), width: size?.width ?? 0, height: size?.height ?? 0, sharpness: 100 };
}

/** prepareImage, but a HEIC photo the browser can't show is taken too (`mime` is then image/heic). */
export async function preparePhoto(file, opts = {}) {
  try {
    return await prepareImage(file, opts);
  } catch (err) {
    if (isHeic(file) && file.size < 20e6) return keepHeic(file, opts.thumb ?? 480);
    throw err;
  }
}

/**
 * Print-quality verdict for a poster size, from the original pixels.
 * A4 short side 21 cm, A3 29.7 cm: 1500 px / 2100 px give about 180 dpi.
 */
export function quality({ width, height, sharpness: s }, size) {
  const short = Math.min(width, height);
  const need = size === 'a3' ? 2100 : 1500;
  if (short < 800) return { level: 'bad', key: 'tiny' };
  if (short < 1500) return { level: 'warn', key: 'low' };
  if (short < need) return { level: 'warn', key: 'lowA3' };
  if (s < 25) return { level: 'warn', key: 'blurry' };
  return { level: 'ok', key: 'good' };
}
