#!/usr/bin/env node
// Turn the drawn app icon (a 1024 px picture whose corners are flat magenta) into the transparent icons the app uses.
//   node tools/icon-build.mjs <icon_raw.png> <outdir>     writes icon.png (512), icon-192.png and icon-64.png
import fs from 'node:fs';
import { decodePng, encodePng } from './lib/pngcodec.mjs';

const isKey = (d, i) => d[i] > 190 && d[i + 2] > 190 && d[i + 1] < 110;       // magenta, and not the warm pinks of the faces

export function build(file, outDir) {
  const img = decodePng(fs.readFileSync(file)), { width: W, height: H, data: d } = img;
  // only the magenta touching the border is background (flood fill from the edges)
  const seen = new Uint8Array(W * H), stack = [];
  const push = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const p = y * W + x; if (!seen[p] && isKey(d, p * 4)) { seen[p] = 1; stack.push(p); } };
  for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); } for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
  while (stack.length) { const p = stack.pop(), x = p % W, y = (p - x) / W; push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1); }
  for (let p = 0; p < W * H; p++) if (seen[p]) { d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = 0; d[p * 4 + 3] = 0; }
  // a one pixel fringe of magenta at the cut edge goes too
  for (let p = 0; p < W * H; p++) if (!seen[p] && d[p * 4 + 3] && isKey(d, p * 4)) d[p * 4 + 3] = 0;
  const scale = (size) => {
    const out = Buffer.alloc(size * size * 4), k = W / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = Math.floor(y * k); yy < Math.floor((y + 1) * k); yy++) for (let xx = Math.floor(x * k); xx < Math.floor((x + 1) * k); xx++) { const i = (yy * W + xx) * 4, al = d[i + 3]; r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; n++; }
      const o = (y * size + x) * 4; if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a / n; }
    }
    return { width: size, height: size, data: out };
  };
  fs.mkdirSync(outDir, { recursive: true });
  for (const [name, size] of [['icon.png', 512], ['icon-192.png', 192], ['icon-64.png', 64]]) fs.writeFileSync(`${outDir}/${name}`, encodePng(scale(size)));
}

if (process.argv[1] === new URL(import.meta.url).pathname) build(process.argv[2], process.argv[3]);
