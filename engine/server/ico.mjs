// A favicon is most often an .ico: one or more sizes, each a PNG or an old-style bitmap. The reader and the lobby wall only draw PNG, JPEG, WebP and
// GIF, so the biggest picture inside an .ico is handed on as a PNG.
import { encodePng } from '../../tools/lib/pngcodec.mjs';

export const isIco = (b) => b.length > 22 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0 && b.readUInt16LE(4) > 0 && b.readUInt16LE(4) <= 64;
const PNG_SIG = Buffer.from('89504e470d0a1a0a', 'hex');

/** The largest picture of an .ico as PNG bytes, or null when it cannot be read (unsupported depth, a damaged file, a huge size). */
export function icoToPng(buf) {
  try {
    if (!isIco(buf)) return null;
    const count = buf.readUInt16LE(4), entries = [];
    for (let i = 0; i < count; i++) {
      const at = 6 + i * 16; if (at + 16 > buf.length) break;
      const size = buf.readUInt32LE(at + 8), offset = buf.readUInt32LE(at + 12);
      if (offset + size > buf.length || size < 16) continue;
      entries.push({ w: buf[at] || 256, h: buf[at + 1] || 256, size, offset });
    }
    entries.sort((a, b) => b.w * b.h - a.w * a.h);
    for (const e of entries) {
      const body = buf.subarray(e.offset, e.offset + e.size);
      if (body.subarray(0, 8).equals(PNG_SIG)) return Buffer.from(body);
      const png = dibToPng(body, e.w, e.h); if (png) return png;
    }
  } catch { /* a damaged icon is no icon */ }
  return null;
}

function dibToPng(d, w0, h0) {
  const headerSize = d.readUInt32LE(0); if (headerSize < 40) return null;
  const w = d.readInt32LE(4), h2 = d.readInt32LE(8), bpp = d.readUInt16LE(14), compression = d.readUInt32LE(16);
  const h = Math.abs(h2) / 2;                                                           // the height counts the picture and its mask
  if (compression !== 0 || w <= 0 || w > 512 || h <= 0 || h > 512 || ![32, 24, 8, 4].includes(bpp) || (w0 && w !== w0 && w0 !== 256)) return null;
  const clrUsed = d.readUInt32LE(32) || (bpp <= 8 ? 1 << bpp : 0);
  const palette = []; let at = headerSize;
  for (let i = 0; i < (bpp <= 8 ? clrUsed : 0); i++, at += 4) palette.push([d[at + 2], d[at + 1], d[at]]);
  const stride = ((w * bpp + 31) >> 5) << 2, maskStride = ((w + 31) >> 5) << 2, maskAt = at + stride * h;
  const out = Buffer.alloc(w * h * 4); let anyAlpha = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const row = at + (h - 1 - y) * stride, o = (y * w + x) * 4;
    let r, g, b, a = 255;
    if (bpp === 32) { const p = row + x * 4; b = d[p]; g = d[p + 1]; r = d[p + 2]; a = d[p + 3]; if (a) anyAlpha = true; }
    else if (bpp === 24) { const p = row + x * 3; b = d[p]; g = d[p + 1]; r = d[p + 2]; }
    else { const v = bpp === 8 ? d[row + x] : (d[row + (x >> 1)] >> (x & 1 ? 0 : 4)) & 15; [r, g, b] = palette[v] ?? [0, 0, 0]; }
    out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
  }
  if (bpp !== 32 || !anyAlpha) {                                                        // no alpha channel: the 1-bit mask says what is see-through
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const mrow = maskAt + (h - 1 - y) * maskStride, bit = mrow + (x >> 3) < d.length ? (d[mrow + (x >> 3)] >> (7 - (x & 7))) & 1 : 0;
      out[(y * w + x) * 4 + 3] = bit ? 0 : 255;
    }
  }
  return encodePng({ width: w, height: h, data: out });
}
