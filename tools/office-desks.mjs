#!/usr/bin/env node
// Turns a painted desk sheet (desks on a flat magenta background, in a grid) into the office's desk sprites:
// the magenta becomes transparent and each desk's bounding box is written to desks.json.
//   node tools/office-desks.mjs <painted.png> [cols=4] [rows=2]
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from './lib/pngcodec.mjs';
import { ART_DIR } from '../engine/server/office-art.mjs';

const [src, cols = 4, rows = 2] = process.argv.slice(2);
if (!src) { console.error('usage: node tools/office-desks.mjs <painted.png> [cols] [rows]'); process.exit(1); }
const img = decodePng(fs.readFileSync(src));
const { width: W, height: H, data } = img;
// background: close to pure magenta (and the soft, pinkish edge pixels around the art)
const isKey = (r, g, b) => r > 150 && b > 150 && g < 110 && Math.abs(r - b) < 90;
for (let i = 0; i < W * H * 4; i += 4) if (isKey(data[i], data[i + 1], data[i + 2])) data[i + 3] = 0;
// pull magenta spill out of the edge pixels that stay: a pixel next to the background loses its pink cast
for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
  const i = (y * W + x) * 4;
  if (!data[i + 3]) continue;
  const edge = [-4, 4, -W * 4, W * 4].some((d) => data[i + d + 3] === 0);
  if (edge && data[i] > data[i + 1] + 40 && data[i + 2] > data[i + 1] + 40) { const g = data[i + 1]; data[i] = Math.min(data[i], g + 30); data[i + 2] = Math.min(data[i + 2], g + 30); }
}
const cw = W / cols, ch = H / rows, cells = [];
for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = Math.floor(r * ch); y < Math.floor((r + 1) * ch); y++) for (let x = Math.floor(c * cw); x < Math.floor((c + 1) * cw); x++) {
    if (data[(y * W + x) * 4 + 3] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  if (x1 >= 0) cells.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}
fs.mkdirSync(ART_DIR, { recursive: true });
fs.writeFileSync(path.join(ART_DIR, 'desks.png'), encodePng(img));
fs.writeFileSync(path.join(ART_DIR, 'desks.json'), JSON.stringify({ note: 'one desk with its chair per cell; the chair is at the bottom', cells }, null, 2) + '\n');
console.log(`${cells.length} desks`, cells.map((c) => `${c.w}x${c.h}`).join(' '));
