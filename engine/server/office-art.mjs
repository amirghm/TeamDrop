// The office's art for one company: the painted office and the desk sprites, graded toward the company's brand colors
// (grade.mjs) and cached on disk, so each brand is only graded once.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '../../tools/lib/pngcodec.mjs';
import { gradeImage } from './grade.mjs';
import { brandRegions } from './office.mjs';

export const ART_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../packs/core/art/office');
const GRADE_VERSION = 1;
/** office: the painted office (32 px per tile). desks: the desk sprites (desks.json says where each one is). */
export const ASSETS = { office: 'office.png', desks: 'desks.png' };
const PX = 32;

function regionsFor(asset, colors) {
  const r = brandRegions(colors);
  if (asset === 'desks') return { base: r.base && { color: r.base.color, strength: 0.3 }, regions: [] };
  return { base: r.base, regions: r.regions.map((g) => ({ ...g, x: g.x * PX, y: g.y * PX, w: g.w * PX, h: g.h * PX })) };
}

/** The PNG bytes of one office asset for these brand colors (ungraded when there are none). */
export function officeArt(asset, colors = [], { home } = {}) {
  const file = ASSETS[asset];
  if (!file) return null;
  const src = path.join(ART_DIR, file);
  if (!fs.existsSync(src)) return null;
  const brand = (colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 2).map((c) => c.toLowerCase());
  if (!brand.length) return fs.readFileSync(src);
  const stat = fs.statSync(src);
  const key = crypto.createHash('sha1').update(JSON.stringify([GRADE_VERSION, asset, stat.size, stat.mtimeMs, brand])).digest('hex').slice(0, 20);
  const cacheDir = home ? path.join(home, 'cache', 'office') : null;
  const cached = cacheDir && path.join(cacheDir, `${key}.png`);
  if (cached && fs.existsSync(cached)) return fs.readFileSync(cached);
  const img = gradeImage(decodePng(fs.readFileSync(src)), regionsFor(asset, brand));
  const out = encodePng(img, { level: 2 });   // fast: the graded copy is a local cache, size matters little
  if (cacheDir) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cached + '.tmp', out); fs.renameSync(cached + '.tmp', cached); }
  return out;
}

/** Where each desk sprite sits in desks.png: [{ x, y, w, h }]. */
export function deskCells() {
  try { return JSON.parse(fs.readFileSync(path.join(ART_DIR, 'desks.json'), 'utf8')).cells ?? []; } catch { return []; }
}
