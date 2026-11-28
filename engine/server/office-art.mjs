// The office's art for one company: the painted office and the desk sprites, graded toward the company's brand colors
// (grade.mjs) and cached on disk, so each brand is only graded once.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '../../tools/lib/pngcodec.mjs';
import { gradeImage } from './grade.mjs';
import { brandRegions } from './office.mjs';
import { imageType } from './attachments.mjs';

export const ART_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../packs/core/art/office');
const GRADE_VERSION = 1;
/** office: the painted office (32 px per tile). desks: the desk sprites (desks.json says where each one is). chairs: each
 * desk's chair on its own, at the same place (tools/office-chairs.mjs), drawn over whoever sits on it. */
export const ASSETS = { office: 'office.png', desks: 'desks.png', chairs: 'chairs.png' };
const PX = 32;

function regionsFor(asset, colors) {
  const r = brandRegions(colors);
  if (asset !== 'office') return { base: r.base && { color: r.base.color, strength: 0.3 }, regions: [] };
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

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const logoPath = (ctx, revision) => path.join(ctx.dir, `logo-${revision}.image`);

/** Write the image before updating company.yaml, so the active revision always points to a complete file. */
export function saveLogoUpload(ctx, upload) {
  const bytes = typeof upload === 'string' ? Buffer.from(upload, 'base64') : Buffer.alloc(0);
  if (bytes.length > MAX_LOGO_BYTES) throw Object.assign(new Error('Use a logo under 2 MB.'), { status: 413 });
  if (!imageType(bytes)) throw Object.assign(new Error('Choose a PNG, JPEG, WebP, or GIF image.'), { status: 400 });
  const revision = crypto.createHash('sha256').update(bytes).digest('hex');
  const file = logoPath(ctx, revision);
  if (!fs.existsSync(file)) {
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, file);
    } finally { fs.rmSync(temp, { force: true }); }
  }
  return revision;
}

/** An uploaded logo takes precedence over the logo discovered from the company's website. */
export async function logoForCompany(ctx) {
  const revision = ctx.doc.logo_file;
  if (typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision)) {
    const file = logoPath(ctx, revision);
    if (fs.existsSync(file)) {
      const bytes = fs.readFileSync(file), mime = imageType(bytes);
      if (mime) return { mime, bytes };
    }
  }
  return companyLogo(ctx.doc.brand?.logo, { home: ctx.home });
}

/**
 * The company's logo (the website's icon or og:logo, `brand.logo`), fetched once through the site reader's guard (public
 * addresses only, images only, size-capped) and cached on disk, so the office can draw it on the lobby's wall.
 * Returns { mime, bytes } or null. A logo that cannot be had is remembered for an hour, so a dead link is not fetched on every view.
 */
export async function companyLogo(url, { home, allowPrivate = false } = {}) {
  if (!url || !home) return null;
  const dir = path.join(home, 'cache', 'logo'), key = crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 16);
  const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
  for (const [mime, ext] of Object.entries(EXT)) { const f = path.join(dir, `${key}.${ext}`); if (fs.existsSync(f)) return { mime, bytes: fs.readFileSync(f) }; }
  const none = path.join(dir, `${key}.none`);
  if (fs.existsSync(none) && Date.now() - fs.statSync(none).mtimeMs < 3600_000) return null;
  const { fetchImage } = await import('./site.mjs');
  const img = await fetchImage(url, { allowPrivate, maxBytes: 1_000_000 });
  fs.mkdirSync(dir, { recursive: true });
  if (!img) { fs.writeFileSync(none, ''); return null; }
  const bytes = Buffer.from(img.data, 'base64');
  fs.writeFileSync(path.join(dir, `${key}.${EXT[img.mime]}`), bytes);
  return { mime: img.mime, bytes };
}
