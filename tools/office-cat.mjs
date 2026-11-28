#!/usr/bin/env node
// Turns the painted cat sheets (poses on flat magenta) into the office cat's sprite sheet, packs/core/art/office/cat.png:
// one row of square cells, the cat standing on the bottom edge of each, every pose at the same scale.
//   main painting, 4 x 4: walking toward the viewer, walking right, walking away (4 frames each: stride, standing,
//   stride, passing), then the idle poses: sit, loaf, sleep, stretch.
//   diagonal painting, 4 x 2 (optional): walking down-right, walking up-right; scaled to match the main one's cat.
//   node tools/office-cat.mjs <painted.png> [diagonal.png] [--cell 128]
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from './lib/pngcodec.mjs';
import { ART_DIR } from '../engine/server/office-art.mjs';

const args = process.argv.slice(2), at = args.indexOf('--cell'), CELL = at >= 0 ? Number(args.splice(at, 2)[1]) : 128;
const [src, diag] = args;
if (!src) { console.error('usage: node tools/office-cat.mjs <painted.png> [diagonal.png] [--cell 128]'); process.exit(1); }
const MARGIN = Math.round(CELL * 0.04);
const isKey = (r, g, b) => r > 150 && b > 150 && g < 110 && Math.abs(r - b) < 90;

/** One painting: magenta keyed out, and each pose's box. `walkRows`: how many rows are walk cycles (they share an anchor). */
function poses(file, cols, rows, walkRows) {
  const img = decodePng(fs.readFileSync(file)), { width: W, height: H, data } = img;
  for (let i = 0; i < W * H * 4; i += 4) if (isKey(data[i], data[i + 1], data[i + 2])) data[i + 3] = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {     // pull the magenta spill out of the edge pixels
    const i = (y * W + x) * 4;
    if (!data[i + 3] || ![-4, 4, -W * 4, W * 4].some((d) => data[i + d + 3] === 0)) continue;
    if (data[i] > data[i + 1] + 40 && data[i + 2] > data[i + 1] + 40) { const g = data[i + 1]; data[i] = Math.min(data[i], g + 30); data[i + 2] = Math.min(data[i + 2], g + 30); }
  }
  const cw = W / cols, ch = H / rows, boxes = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = Math.floor(r * ch); y < Math.floor((r + 1) * ch); y++) for (let x = Math.floor(c * cw); x < Math.floor((c + 1) * cw); x++) {
      if (data[(y * W + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    boxes.push({ x0, y0, x1, y1, r, c, img, cw, ch });
  }
  // walking rows share one anchor (their average centre and lowest foot), so the cat does not jitter between frames
  for (const b of boxes) {
    if (b.r >= walkRows) { b.cx = (b.x0 + b.x1) / 2; b.base = b.y1; continue; }
    const row = boxes.filter((o) => o.r === b.r);
    b.cx = row.reduce((s, o) => s + (o.x0 + o.x1) / 2 - o.c * cw, 0) / row.length + b.c * cw;
    b.base = Math.max(...row.map((o) => o.y1));
  }
  return boxes;
}
const fit = (b) => Math.min((CELL / 2 - MARGIN) / Math.max(b.cx - b.x0, b.x1 - b.cx + 1), (CELL - 2 * MARGIN) / (b.base - b.y0 + 1));
const main = poses(src, 4, 4, 3);
const k = Math.min(...main.map(fit));                       // one scale for every pose: the biggest one fits its cell
const all = main.map((b) => ({ ...b, k }));
if (diag) {
  // the diagonal painting's cat is drawn at its own size: match its standing cat to the side view's standing cat
  const d = poses(diag, 4, 2, 2), height = (b) => b.base - b.y0 + 1;
  const kd = Math.min(k * height(main[5]) / height(d[1]) * 1.08, ...d.map(fit));
  all.push(...d.map((b) => ({ ...b, k: kd })));
}
const out = { width: CELL * all.length, height: CELL, data: Buffer.alloc(CELL * all.length * CELL * 4) };
all.forEach((b, i) => {
  const { data, width: W } = b.img, step = 1 / b.k;
  // area-average sampling: each output pixel averages the painted pixels it covers (alpha-weighted colour)
  for (let oy = 0; oy < CELL; oy++) for (let ox = 0; ox < CELL; ox++) {
    const sx0 = b.cx + (ox - CELL / 2) / b.k, sy0 = b.base + 1 + (oy - (CELL - MARGIN)) / b.k;
    let r = 0, g = 0, bl = 0, al = 0, n = 0;
    for (let y = Math.floor(sy0); y < Math.ceil(sy0 + step); y++) for (let x = Math.floor(sx0); x < Math.ceil(sx0 + step); x++) {
      n++;
      if (x < b.c * b.cw || x >= (b.c + 1) * b.cw || y < b.r * b.ch || y >= (b.r + 1) * b.ch) continue;
      const j = (y * W + x) * 4, w = data[j + 3];
      r += data[j] * w; g += data[j + 1] * w; bl += data[j + 2] * w; al += w;
    }
    if (!al) continue;
    const o = (oy * out.width + i * CELL + ox) * 4;
    out.data[o] = Math.round(r / al); out.data[o + 1] = Math.round(g / al); out.data[o + 2] = Math.round(bl / al); out.data[o + 3] = Math.round(al / n);
  }
});
const boxes = all;
fs.mkdirSync(ART_DIR, { recursive: true });
fs.writeFileSync(path.join(ART_DIR, 'cat.png'), encodePng(out));
console.log(`cat.png: ${boxes.length} cells of ${CELL}px, scale ${k.toFixed(3)}${diag ? `, diagonals ${all[16].k.toFixed(3)}` : ''}`);
