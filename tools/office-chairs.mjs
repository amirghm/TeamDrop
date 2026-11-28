#!/usr/bin/env node
// Cuts the chair out of every desk sprite (packs/core/art/office/desks.png) into chairs.png, at the same place, so the office
// can draw a seated teammate between the desk and the chair: the chair's back covers them, the desk stays behind them.
// The chair is the grey, low-saturation part below the desk top, in the middle of the cell; its box goes into desks.json.
//   node tools/office-chairs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from './lib/pngcodec.mjs';
import { ART_DIR } from '../engine/server/office-art.mjs';

const img = decodePng(fs.readFileSync(path.join(ART_DIR, 'desks.png')));
const meta = JSON.parse(fs.readFileSync(path.join(ART_DIR, 'desks.json'), 'utf8'));
const { width: W, data } = img;
const out = { width: img.width, height: img.height, data: Buffer.alloc(data.length) };
const chairy = (r, g, b) => { const hi = Math.max(r, g, b), lo = Math.min(r, g, b); return hi < 70 || (hi - lo) / hi < 0.3; };
meta.cells = meta.cells.map((c) => {
  // the desk's front edge: the lowest row, in the middle third, where most pixels are colored wood
  const x0 = c.x + Math.round(c.w * 0.25), x1 = c.x + Math.round(c.w * 0.75), y0 = c.y + Math.round(c.h * 0.5);
  const keep = new Uint8Array(W * img.height);
  for (let y = y0; y < c.y + c.h; y++) for (let x = x0; x < x1; x++) {
    const i = (y * W + x) * 4;
    if (data[i + 3] > 0 && chairy(data[i], data[i + 1], data[i + 2])) keep[y * W + x] = 1;
  }
  // only the chair itself: the largest connected group of those pixels (the desk's dark edges and shadows are separate)
  const seen = new Uint8Array(W * img.height); let best = [];
  for (let p = 0; p < keep.length; p++) if (keep[p] && !seen[p]) {
    const group = [], stack = [p]; seen[p] = 1;
    while (stack.length) { const q = stack.pop(); group.push(q); for (const d of [1, -1, W, -W]) if (keep[q + d] && !seen[q + d]) { seen[q + d] = 1; stack.push(q + d); } }
    if (group.length > best.length) best = group;
  }
  // the desk's dark edge lines touch the chair's top: rows in the top quarter much wider than the chair's usual row are
  // the desk's, and so is everything above the last of them
  const rows = new Map();
  for (const q of best) { const x = q % W, y = Math.floor(q / W), r = rows.get(y) ?? [x, x]; rows.set(y, [Math.min(r[0], x), Math.max(r[1], x)]); }
  const ys = [...rows.keys()].sort((a, b) => a - b), spans = ys.map((y) => rows.get(y)[1] - rows.get(y)[0]);
  const usual = [...spans].sort((a, b) => a - b)[Math.floor(spans.length / 2)], quarter = ys[0] + (ys[ys.length - 1] - ys[0]) / 4;
  const cut = Math.max(ys[0] - 1, ...ys.filter((y, i) => y <= quarter && spans[i] > usual * 1.25));
  const [lo, hi] = ys.filter((y) => y > cut).reduce(([a, b], y) => [Math.min(a, rows.get(y)[0]), Math.max(b, rows.get(y)[1])], [Infinity, -1]);
  best = best.filter((q) => Math.floor(q / W) > cut && q % W >= lo && q % W <= hi);
  let bx0 = Infinity, by0 = Infinity, bx1 = -1, by1 = -1;
  for (const q of best) { const x = q % W, y = Math.floor(q / W), i = q * 4; data.copy(out.data, i, i, i + 4); bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
  return { x: c.x, y: c.y, w: c.w, h: c.h, chair: { x: bx0 - c.x, y: by0 - c.y, w: bx1 - bx0 + 1, h: by1 - by0 + 1 } };
});
meta.note = 'one desk with its chair per cell; the chair is at the bottom (`chair`: its box inside the cell, cut into chairs.png by tools/office-chairs.mjs)';
fs.writeFileSync(path.join(ART_DIR, 'chairs.png'), encodePng(out));
fs.writeFileSync(path.join(ART_DIR, 'desks.json'), JSON.stringify(meta, null, 2) + '\n');
console.log(meta.cells.map((c) => `${c.chair.w}x${c.chair.h}@${c.chair.x},${c.chair.y}`).join(' '));
