#!/usr/bin/env node
// Turns a painted cat sheet (4 x 4 poses on flat magenta) into the office cat's sprite sheet, packs/core/art/office/cat.png:
// one row of 16 square cells, the cat standing on the bottom edge of each, every pose at the same scale.
//   rows of the painting: walking toward the viewer, walking right, walking away (4 frames each: stride, standing, stride,
//   passing), then the idle poses: sit, loaf, sleep, stretch.
//   node tools/office-cat.mjs <painted.png> [cell=128]
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from './lib/pngcodec.mjs';
import { ART_DIR } from '../engine/server/office-art.mjs';

const [src, cellArg = 128] = process.argv.slice(2);
if (!src) { console.error('usage: node tools/office-cat.mjs <painted.png> [cell]'); process.exit(1); }
const CELL = Number(cellArg), MARGIN = Math.round(CELL * 0.04);
const img = decodePng(fs.readFileSync(src));
const { width: W, height: H, data } = img;
const isKey = (r, g, b) => r > 150 && b > 150 && g < 110 && Math.abs(r - b) < 90;
for (let i = 0; i < W * H * 4; i += 4) if (isKey(data[i], data[i + 1], data[i + 2])) data[i + 3] = 0;
// pull the magenta spill out of the edge pixels
for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
  const i = (y * W + x) * 4;
  if (!data[i + 3] || ![-4, 4, -W * 4, W * 4].some((d) => data[i + d + 3] === 0)) continue;
  if (data[i] > data[i + 1] + 40 && data[i + 2] > data[i + 1] + 40) { const g = data[i + 1]; data[i] = Math.min(data[i], g + 30); data[i + 2] = Math.min(data[i + 2], g + 30); }
}
// the bounding box of each pose; stray specks (a few pixels) are ignored
const cw = W / 4, ch = H / 4, boxes = [];
for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = Math.floor(r * ch); y < Math.floor((r + 1) * ch); y++) for (let x = Math.floor(c * cw); x < Math.floor((c + 1) * cw); x++) {
    if (data[(y * W + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  boxes.push({ x0, y0, x1, y1, r, c });
}
// walking rows share one anchor (their average centre and lowest foot), so the cat does not jitter between frames
const anchor = (b) => {
  if (b.r === 3) return { cx: (b.x0 + b.x1) / 2, base: b.y1 };
  const row = boxes.filter((o) => o.r === b.r);
  return { cx: row.reduce((s, o) => s + (o.x0 + o.x1) / 2 - o.c * cw, 0) / row.length + b.c * cw, base: Math.max(...row.map((o) => o.y1)) };
};
// one scale for every pose: the biggest one fits its cell
const k = Math.min(...boxes.map((b) => { const a = anchor(b); return Math.min((CELL / 2 - MARGIN) / Math.max(a.cx - b.x0, b.x1 - a.cx + 1), (CELL - 2 * MARGIN) / (a.base - b.y0 + 1)); }));
const out = { width: CELL * boxes.length, height: CELL, data: Buffer.alloc(CELL * boxes.length * CELL * 4) };
boxes.forEach((b, i) => {
  const a = anchor(b);
  // area-average sampling: each output pixel averages the painted pixels it covers (alpha-weighted colour)
  for (let oy = 0; oy < CELL; oy++) for (let ox = 0; ox < CELL; ox++) {
    const sx0 = a.cx + (ox - CELL / 2) / k, sy0 = a.base + 1 + (oy - (CELL - MARGIN)) / k, step = 1 / k;
    let r = 0, g = 0, bl = 0, al = 0, n = 0;
    for (let y = Math.floor(sy0); y < Math.ceil(sy0 + step); y++) for (let x = Math.floor(sx0); x < Math.ceil(sx0 + step); x++) {
      n++;
      if (x < b.c * cw || x >= (b.c + 1) * cw || y < b.r * ch || y >= (b.r + 1) * ch) continue;
      const j = (y * W + x) * 4, w = data[j + 3];
      r += data[j] * w; g += data[j + 1] * w; bl += data[j + 2] * w; al += w;
    }
    if (!al) continue;
    const o = (oy * out.width + i * CELL + ox) * 4;
    out.data[o] = Math.round(r / al); out.data[o + 1] = Math.round(g / al); out.data[o + 2] = Math.round(bl / al); out.data[o + 3] = Math.round(al / n);
  }
});
fs.mkdirSync(ART_DIR, { recursive: true });
fs.writeFileSync(path.join(ART_DIR, 'cat.png'), encodePng(out));
const front = boxes[1], frontHeight = Math.round((anchor(front).base - front.y0 + 1) * k);
console.log(`cat.png: ${boxes.length} cells of ${CELL}px, scale ${k.toFixed(3)}, standing cat ${frontHeight}px tall`);
