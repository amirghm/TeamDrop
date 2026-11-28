#!/usr/bin/env node
// Dress the characters for the office, with Codex image generation. Same people, same pixel-art mood, same proportions:
// only the clothes (and hats, hoods, masks, capes: nothing from a fantasy world) become what people wear at work.
//   node tools/character-office.mjs plan  <characters.png> <workdir>      one reference strip per row (the five standing views)
//   node tools/character-office.mjs run   <workdir> [--jobs 3] [--only 0,2]
//   node tools/character-office.mjs build <characters.png> <workdir> <out.png> [--cell 128]   merge the drawn rows into the sheet
// A job asks the model for one picture per character: 5 columns (front, front-right, right, back-right, back) by 4 rows
// (the four walk frames: contact, passing, contact, passing), the same layout tools/character-walk.mjs builds from.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from './lib/pngcodec.mjs';
import { cutSheet, FRAMES } from './character-walk.mjs';

const DIRS = 5;
const pad = (r) => String(r).padStart(2, '0');
const ref = (r) => `char_${pad(r)}_ref.png`, out = (r) => `office_${pad(r)}_out.png`;

/** Row of characters.png -> what the person wears at work. `keep` is who they are (never changes); `wear` is the new outfit. */
export const LOOKS = {
  0:  { keep: 'messy short red-orange hair, light skin, friendly young face', wear: 'a navy blazer over a white shirt with a teal tie (the teal of the old scarf stays as the accent colour), dark trousers, brown leather shoes' },
  1:  { noBack: true, keep: 'wavy silver-grey hair, calm warm face, no beard', wear: 'a charcoal blazer with a small gold pin on the lapel over a cream blouse, dark trousers, polished shoes' },
  2:  { keep: 'messy wavy brown hair, tanned skin', wear: 'a white shirt with sleeves rolled up, a brown waistcoat and a loosened tie, dark trousers, boots' },
  3:  { keep: 'copper-red hair in a high bun, warm tanned skin', wear: 'a green blouse tucked into dark trousers, a staff lanyard around the neck, flat shoes' },
  4:  { keep: 'the same calm face, the same hair length and the same pixel-art mood. This character is BLACK: deep dark-brown skin, short black curly hair', wear: 'a white shirt under a dark grey blazer with a yellow-gold pocket square, dark trousers, shoes' },
  5:  { keep: 'wavy purple-dark hair, round glasses', wear: 'a navy cardigan over a white t-shirt, dark jeans, white sneakers' },
  6:  { keep: 'copper-red hair in a bun, light skin', wear: 'a teal sweater vest over a white collared shirt, dark trousers, loafers' },
  7:  { style: 6, keep: 'long chestnut-brown hair falling past the shoulders, drawn as a few big smooth chunky shapes in only 3 flat tones (NO fine strands, NO curls, NO highlights per lock), warm tanned skin, two small plain dot eyes and a tiny mouth like the simple style image', wear: 'a cream blouse under a brown blazer, dark trousers, boots' },
  8:  { keep: 'a FULL DARK-BROWN BEARD covering the chin and jaw, clearly visible in the front, three-quarter and side views (this is his most important feature, never leave it out), orange-red hair showing under the cap, a stern friendly face. NOT squashed or squat: the head is NOT wider than the shoulders and the body keeps the reference proportions and full height, not shorter or wider', wear: 'a plain brick-orange baseball cap (a normal modern cap with a short brim, NO bandana, NO headscarf), an orange sweater over a collared shirt, dark trousers, shoes' },
  9:  { keep: 'red-orange hair, freckled light skin', wear: 'an olive green sweater with a collared shirt under it, dark trousers, sneakers (no hood)' },
  10: { keep: 'a curly white-grey afro-like hairstyle, warm brown skin, kind face', wear: 'a plum cardigan over a light blouse, dark trousers, flat shoes (no fur hood)' },
  11: { keep: 'a bald head or very short white hair, a full grey beard, kind wise face', wear: 'a teal cardigan with gold buttons over a white shirt, dark trousers (no turban)' },
  12: { keep: 'short messy blond hair, light skin', wear: 'a blue shirt with a dark vest and a thin tie, dark trousers, shoes (no hat, no feather)' },
  13: { keep: 'short brown hair with a side parting, rosy cheeks', wear: 'a magenta blouse under a dark blazer, a thin gold necklace, dark trousers (no hat, no feather)' },
};

const backNote = (row) => LOOKS[row].noBack ? `\nThe reference deliberately leaves out the two back views (columns 4 and 5 are empty): draw them as the back of the head completely covered in the same silver-grey wavy hair down to the nape, with NO face, NO beard, NO skin and NO pale patch showing (only small ears at most), then the blazer from behind.` : '';
const styleNote = (row) => LOOKS[row].style == null ? '' : `\nA SECOND attached image, ${ref(LOOKS[row].style)}, is a STYLE reference only: draw with exactly that level of simplicity and flatness (small plain dot eyes, chunky flat-shaded hair and clothes, very few shades per colour), but keep THIS character's own design.`;
const prompt = (row) => `Use your image generation tool (edit mode, with ${ref(row)} attached as the reference image) to draw a new walking sprite sheet of this game character, now dressed for a modern office.
The reference is one strip on flat magenta (#FF00FF) with five standing views of the character: front, front three-quarter, right side, back three-quarter, back. It shows the character's body, face, size and pixel-art style.
KEEP EXACTLY: the same person: ${LOOKS[row].keep}; the same face, the same body shape and size, the same chibi proportions, the same crisp pixel art with a dark outline and the same warm painterly colour mood as the reference. ${styleNote(row)}${backNote(row)}
Do NOT make it fancier, more realistic or more detailed than the reference. Keep the character exactly as small as in the reference: a short chibi (about 2.5 heads tall), standing no taller than the reference does in its cell (about 70% of the cell height from the top of the head to the feet), never taller or with longer legs.
CHANGE ONLY THE CLOTHES: they now wear ${LOOKS[row].wear}. Nothing from a fantasy or adventure world (no hoods, capes, scarves, armour, masks, feathers, turbans, belts with pouches). Normal clean office clothes that read clearly at a small size.
Draw a new sheet of 5 columns x 4 rows (each cell the same size, the whole picture 1280x1024) on flat magenta (#FF00FF). Columns, left to right, are five views of the SAME character: 1 facing the viewer (front), 2 front three-quarter view turned to the viewer's right (face and chest visible, body angled), 3 right-facing side profile, 4 back three-quarter view turned to the right (we see the back of the head and a bit of the right side), 5 seen from directly behind. The four rows are the four frames of a natural walk cycle: row 1 = contact pose (one leg stepped forward, the other leg back with its heel lifted, and the OPPOSITE arm swung forward, the other arm back), row 2 = passing pose (legs together under the body, standing neutral, arms hanging by the sides, body slightly raised), row 3 = the mirrored contact pose (the other leg forward and the other arm forward), row 4 = passing pose again. Legs and arms must clearly move between the rows in every view. In a column the character keeps exactly the same size, centre and foot line.
No grid lines, no text, no shadows, no ground; each character is centred in its cell with space around it and never crosses a cell border. Keep the background flat pure magenta #FF00FF.
Save the picture into the current folder as ${out(row)} (copy the generated file there), then reply with that file name only.`;

export function plan(sheetFile, work, cell = 128) {
  const sheet = decodePng(fs.readFileSync(sheetFile)), S = 256, W = S * DIRS;
  fs.mkdirSync(work, { recursive: true });
  for (const r of Object.keys(LOOKS).map(Number)) {
    const d = Buffer.alloc(W * S * 4); for (let i = 0; i < W * S; i++) { d[i * 4] = 255; d[i * 4 + 2] = 255; d[i * 4 + 3] = 255; }
    for (let v = 0; v < (LOOKS[r].noBack ? 3 : DIRS); v++) {      // `noBack`: the old back views were flawed: leave them out of the reference
      const col = v * FRAMES + 1;                                    // frame 1: standing
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const sx = col * cell + Math.floor(x * cell / S), sy = r * cell + Math.floor(y * cell / S), j = (sy * sheet.width + sx) * 4;
        if (sheet.data[j + 3] > 8) { const i = (y * W + v * S + x) * 4; d[i] = sheet.data[j]; d[i + 1] = sheet.data[j + 1]; d[i + 2] = sheet.data[j + 2]; }
      }
    }
    fs.writeFileSync(`${work}/${ref(r)}`, encodePng({ width: W, height: S, data: d }));
  }
  console.log(`${Object.keys(LOOKS).length} references in ${work}`);
}

function runJob(work, row) {
  return new Promise((resolve) => {
    const child = spawn('codex', ['exec', '--skip-git-repo-check', '-C', work, '--sandbox', 'workspace-write', '-i', `${work}/${ref(row)}`, ...(LOOKS[row].style == null ? [] : ['-i', `${work}/${ref(LOOKS[row].style)}`]), '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
    child.stdin.end(prompt(row));
    child.on('close', (code) => { fs.writeFileSync(`${work}/office_${pad(row)}.log`, log); resolve(code === 0 && fs.existsSync(`${work}/${out(row)}`)); });
  });
}

export async function run(work, concurrency = 3, only = null) {
  const rows = (only ?? Object.keys(LOOKS).map(Number)).filter((r) => !fs.existsSync(`${work}/${out(r)}`));
  console.log(`${rows.length} character(s) to draw`);
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => { while (next < rows.length) { const r = rows[next++], t0 = Date.now(), ok = await runJob(work, r); console.log(`row ${r}: ${ok ? 'drawn' : 'FAILED'} in ${Math.round((Date.now() - t0) / 1000)}s`); } }));
}

/** Put every drawn row into a copy of the sheet; the rows not drawn stay as they are. */
export function build(sheetFile, work, outFile, cell = 128) {
  const sheet = decodePng(fs.readFileSync(sheetFile)), W = sheet.width;
  for (const r of Object.keys(LOOKS).map(Number)) {
    const file = `${work}/${out(r)}`; if (!fs.existsSync(file)) { console.log(`row ${r}: not drawn, kept`); continue; }
    cutSheet(decodePng(fs.readFileSync(file)), cell).forEach((frames, v) => frames.forEach((px, f) => {
      const col = v * FRAMES + f;
      for (let y = 0; y < cell; y++) px.copy(sheet.data, ((r * cell + y) * W + col * cell) * 4, y * cell * 4, (y + 1) * cell * 4);
    }));
    console.log(`row ${r}: placed`);
  }
  fs.writeFileSync(outFile, encodePng(sheet));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...a] = process.argv.slice(2), flag = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
  if (cmd === 'plan') plan(a[0], a[1]);
  else if (cmd === 'run') await run(a[0], +flag('--jobs', 3), flag('--only', null)?.split(',').map(Number) ?? null);
  else if (cmd === 'build') build(a[0], a[1], a[2], +flag('--cell', 128));
  else console.log('usage: plan | run | build (see the top of this file)');
}
