#!/usr/bin/env node
// The avatar portraits (portraits.png) in the office clothes of tools/character-office.mjs, with Codex image generation.
//   node tools/portrait-office.mjs plan  <portraits.png> <characters.png> <workdir>
//   node tools/portrait-office.mjs run   <workdir> [--jobs 4]
//   node tools/portrait-office.mjs build <portraits.png> <workdir> <out.png>      (the build of portrait-sheet.mjs)
// A job is a 2x2 grid of four portraits. Two references: the old portraits (the face, hair, skin and the pixel-art mood
// to keep) and the same four people as the new sprites (the clothes to put on; nothing from a fantasy world).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from './lib/pngcodec.mjs';
import { build } from './portrait-sheet.mjs';
import { LOOKS } from './character-office.mjs';

const GRID = 1024, COLS = 4, PER = 4, FRAMES = 4;
const names = (j, k) => `portraits_${j}_${k}.png`;
const magenta = () => { const d = Buffer.alloc(GRID * GRID * 4); for (let i = 0; i < GRID * GRID; i++) { d[i * 4] = 255; d[i * 4 + 2] = 255; d[i * 4 + 3] = 255; } return d; };
const put = (d, cx, cy, src, sw, sh, size, fit) => {
  const sc = fit ? Math.min(size / sw, size / sh) * 0.9 : size / sw, ox = Math.round((size - sw * sc) / 2), oy = fit ? Math.round(size - sh * sc - size * 0.04) : 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = Math.floor((x - ox) / sc), sy = Math.floor((y - oy) / sc); if (sx < 0 || sy < 0 || sx >= sw || sy >= sh) continue;
    const j = (sy * sw + sx) * 4; if (src[j + 3] < 8) continue; const i = ((cy + y) * GRID + cx + x) * 4; d[i] = src[j]; d[i + 1] = src[j + 1]; d[i + 2] = src[j + 2];
  }
};

export function plan(portraitsFile, charactersFile, work) {
  const p = decodePng(fs.readFileSync(portraitsFile)), pc = p.width / COLS, ch = decodePng(fs.readFileSync(charactersFile)), cc = 128, H = GRID / 2;
  fs.mkdirSync(work, { recursive: true });
  for (let j = 0; j < 4; j++) {
    const a = magenta(), b = magenta();
    for (let k = 0; k < PER; k++) {
      const idx = j * PER + k, cx = (k % 2) * H, cy = Math.floor(k / 2) * H, gx = (idx % COLS) * pc, gy = Math.floor(idx / COLS) * pc;
      const old = Buffer.alloc(pc * pc * 4), sp = Buffer.alloc(cc * cc * 4);
      for (let y = 0; y < pc; y++) p.data.copy(old, y * pc * 4, ((gy + y) * p.width + gx) * 4, ((gy + y) * p.width + gx + pc) * 4);
      for (let y = 0; y < cc; y++) ch.data.copy(sp, y * cc * 4, ((idx * cc + y) * ch.width + FRAMES * 0 + 1 * cc) * 4, ((idx * cc + y) * ch.width + 2 * cc) * 4);   // row idx, front, frame 1
      put(a, cx, cy, old, pc, pc, H, false); put(b, cx, cy, sp, cc, cc, H, true);
    }
    fs.writeFileSync(`${work}/${names(j, 'old')}`, encodePng({ width: GRID, height: GRID, data: a }));
    fs.writeFileSync(`${work}/${names(j, 'new')}`, encodePng({ width: GRID, height: GRID, data: b }));
  }
  console.log('8 references in ' + work);
}

const who = (j) => [0, 1, 2, 3].map((k) => `${['top-left', 'top-right', 'bottom-left', 'bottom-right'][k]}: ${LOOKS[j * PER + k] ? `wears ${LOOKS[j * PER + k].wear}${LOOKS[j * PER + k].keep.includes('BLACK') ? '; this one is BLACK: deep dark-brown skin and short black curly hair instead of the old pale face' : ''}` : 'wears what the sprite wears'}`).join('\n');
const prompt = (j) => `Use your image generation tool (edit mode, with ${names(j, 'old')} and ${names(j, 'new')} attached) to redraw four game character avatar portraits, now in modern office clothes.
${names(j, 'old')} is a 2x2 grid (each cell 512x512, flat magenta #FF00FF): the four OLD head-and-shoulders portraits. They show each person's face, hair, skin and the pixel-art style to keep. ${names(j, 'new')} is the same 2x2 grid with the same four people as small full-body sprites in their NEW office clothes: copy the outfit (and the missing hats, hoods, scarves and turbans) from there.
Redraw EVERY cell as a head-and-shoulders portrait in exactly the old portraits' pixel-art style and level of detail (do NOT make it fancier or more detailed): the same face, expression, hair, skin tone and framing as the old portrait, facing the viewer, but wearing the outfit of the new sprite at the neck and shoulders (collar, tie, lapels, cardigan...). Remove every hood, hat, feather, turban and scarf of the old portrait unless the new sprite wears it.
Outfits, in reading order:
${who(j)}
Do not mix characters up. No grid lines, no text, no shadows, no ground. Keep the background flat pure magenta #FF00FF.
Output exactly one ${GRID}x${GRID} PNG. Save it into the current folder as portraits_${j}_out.png (copy the generated file there), then reply with that file name only.`;

const runJob = (work, j) => new Promise((resolve) => {
  const child = spawn('codex', ['exec', '--skip-git-repo-check', '-C', work, '--sandbox', 'workspace-write', '-i', `${work}/${names(j, 'old')}`, '-i', `${work}/${names(j, 'new')}`, '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  child.stdin.end(prompt(j));
  child.on('close', (code) => { fs.writeFileSync(`${work}/portraits_${j}.log`, log); resolve(code === 0 && fs.existsSync(`${work}/portraits_${j}_out.png`)); });
});

export async function run(work, concurrency = 4) {
  const todo = [0, 1, 2, 3].filter((j) => !fs.existsSync(`${work}/portraits_${j}_out.png`)); let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => { while (next < todo.length) { const j = todo[next++], t0 = Date.now(), ok = await runJob(work, j); console.log(`job ${j}: ${ok ? 'drawn' : 'FAILED'} in ${Math.round((Date.now() - t0) / 1000)}s`); } }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...a] = process.argv.slice(2), flag = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
  if (cmd === 'plan') plan(a[0], a[1], a[2]);
  else if (cmd === 'run') await run(a[0], +flag('--jobs', 4));
  else if (cmd === 'build') build(a[0], a[1], a[2], 512);
  else console.log('usage: plan | run | build');
}
