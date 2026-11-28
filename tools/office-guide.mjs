#!/usr/bin/env node
// Draws the office plan (engine/server/office.mjs) as flat colored blocks: the guide an image model paints the office
// over, so every wall, desk and sofa in the painting sits exactly where the plan says.
//   node tools/office-guide.mjs [out.png] [--grid]     (32 px per tile: 1536 x 1024)
import fs from 'node:fs';
import { encodePng } from './lib/pngcodec.mjs';
import { W, H, AREAS, WALLS, FURNITURE, DESKS } from '../engine/server/office.mjs';

const PX = 32;
const out = process.argv.find((a) => a.endsWith('.png')) ?? 'office-guide.png';
const grid = process.argv.includes('--grid');
const img = { width: W * PX, height: H * PX, data: Buffer.alloc(W * PX * H * PX * 4) };
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function rect(x, y, w, h, color, inset = 0) {
  const [r, g, b] = rgb(color);
  for (let j = Math.round(y * PX + inset); j < Math.round((y + h) * PX - inset); j++) for (let i = Math.round(x * PX + inset); i < Math.round((x + w) * PX - inset); i++) {
    const k = (j * img.width + i) * 4; img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
  }
}
export const COLORS = {
  wood: '#c9a274', carpet: '#5f7896', tile: '#ddd6c8', rug: '#b87d5c',
  backwall: '#4a4f5c', wall: '#2f323a', glass: '#9fd3e6', planter: '#3f7d3a',
  desk: '#7a4f2a', monitor: '#1d2230', chair: '#2a2a30', table: '#8a5a33', screen: '#1d2230', logo: '#f2f0ea', counter: '#e6e1d6',
  plant: '#2f9e44', sofa: '#2b7a78', armchair: '#d9a441', shelf: '#6b4226', bar: '#5a3a22', tank: '#3aa6d9', whiteboard: '#ffffff', printer: '#9aa0a8',
};
rect(0, 0, W, H, '#000000');
for (const a of AREAS) rect(a.x, a.y, a.w, a.h, COLORS[a.kind]);
for (const w of WALLS) rect(w.x, w.y, w.w, w.h, COLORS[w.kind]);
// windows on the back wall, between the things that hang on it
for (const x of [2, 12, 16, 30, 46 - 3]) if (!FURNITURE.some((f) => f.y < 4 && x + 2 > f.x && x < f.x + f.w)) rect(x, 1, 2, 2, '#a8d8f0', 3);
for (const f of FURNITURE) rect(f.x, f.y, f.w, f.h, COLORS[f.kind], f.kind === 'plant' ? 4 : 1);
// each desk: two monitors on it, a chair where its teammate sits
for (const d of DESKS) { rect(d.x + 0.5, d.y + 0.2, 1.2, 0.8, COLORS.monitor); rect(d.x + 2.3, d.y + 0.2, 1.2, 0.8, COLORS.monitor); rect(d.seat.x - 0.5, d.seat.y - 0.8, 1, 1, COLORS.chair, 2); }
if (grid) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rect(x, y, 1, 1 / PX, '#000000');
fs.writeFileSync(out, encodePng(img));
console.log(`${out}: ${img.width}x${img.height}, ${W}x${H} tiles of ${PX}px`);
