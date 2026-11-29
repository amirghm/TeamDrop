// Reading a company's website: the one input TeamDrop starts from. Fetches the home page (and a couple of its own
// stylesheets), and pulls out what a model needs to understand the company: title, descriptions, headings, visible
// text, the logo or icon, and the colors the site really uses.
// Only public http(s) sites: localhost, private networks and link-local addresses are refused, on every redirect too.
import { decodePng } from '../../tools/lib/pngcodec.mjs';
import { icoToPng, isIco } from './ico.mjs';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { isPrivateAddress, publicLookup } from './netguard.mjs';

const PAGE_BYTES = 1_500_000, CSS_BYTES = 400_000, TEXT_CHARS = 12_000, TIMEOUT_MS = 12_000, MAX_REDIRECTS = 5;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 TeamDrop';

export class SiteError extends Error { constructor(msg) { super(msg); this.status = 400; } }

/** A website as typed by a person ("acme.com", "https://acme.com/about") → a normalized https URL. */
export function siteUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) throw new SiteError('give the website of your company');
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`); } catch { throw new SiteError(`not a website: ${s}`); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || u.username || u.password) throw new SiteError(`not a website: ${s}`);
  u.hash = '';
  return u.href;
}

export { isPrivateAddress };

async function checkHost(hostname, allowPrivate) {
  if (allowPrivate) return;
  const host = hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new SiteError('that address is not a public website');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => { throw new SiteError(`could not find ${host}`); });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new SiteError('that address is not a public website');
}

/**
 * One GET without following redirects. For public sites the connection uses `publicLookup`: the address that was checked is the
 * address that is connected to. Resolves { status, headers, stream } with the body already decompressed.
 */
function open(url, { accept, allowPrivate }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'GET', headers: { 'user-agent': UA, accept, 'accept-language': 'en-US,en;q=0.9', 'accept-encoding': 'gzip, deflate, br' }, ...(allowPrivate ? {} : { lookup: publicLookup }), signal: AbortSignal.timeout(TIMEOUT_MS) }, (res) => {
      const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : res;
      resolve({ status: res.statusCode ?? 0, headers: res.headers, stream, close: () => { res.destroy(); stream.destroy(); } });
    });
    req.on('error', reject);
    req.end();
  });
}

/** GET with a size cap, a timeout and a check of every redirect. Resolves { url, type, body }. */
async function get(url, { maxBytes, allowPrivate, accept }) {
  let at = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = new URL(at);
    if (!/^https?:$/.test(u.protocol)) throw new SiteError('the website redirected somewhere that is not a website');
    await checkHost(u.hostname, allowPrivate);
    const res = await open(at, { accept, allowPrivate })
      .catch((e) => { throw new SiteError(e.code === 'EPRIVATE' ? 'that address is not a public website' : e.name === 'TimeoutError' || e.name === 'AbortError' ? 'the website took too long to answer' : `could not reach the website (${e.code ?? e.message})`); });
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) { res.close(); at = new URL(location, at).href; continue; }
    if (res.status < 200 || res.status >= 300) { res.close(); throw new SiteError(`the website answered ${res.status}`); }
    const chunks = []; let size = 0;
    try { for await (const chunk of res.stream) { size += chunk.length; if (size > maxBytes) break; chunks.push(chunk); } }
    catch (e) { if (!size) throw new SiteError(`could not read the website (${e.code ?? e.message})`); }          // a body cut short still gives what arrived
    finally { res.close(); }
    const bytes = Buffer.concat(chunks);
    return { url: at, type: String(res.headers['content-type'] ?? ''), bytes, body: bytes.toString('utf8'), cut: size > maxBytes };
  }
  throw new SiteError('the website redirected too many times');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export const decode = (s) => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const squash = (s) => decode(s).replace(/\s+/g, ' ').trim();
const attr = (tag, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? decode(m[2] ?? m[3] ?? m[4] ?? '').trim() : null; };

/** <meta> values by name or property (lower-case keys). */
function metas(html) {
  const out = {};
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? attr(tag, 'itemprop') ?? '').toLowerCase();
    const content = attr(tag, 'content');
    if (key && content && !(key in out) && !/^(__proto__|constructor|prototype)$/.test(key)) out[key] = squash(content).slice(0, 500);
  }
  return out;
}

/** The visible text of a page, roughly: no scripts, styles, svg or markup. */
export function visibleText(html) {
  return squash(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|section|article|header|footer|br|tr)>/gi, '. ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/(\. ){2,}/g, '. ').slice(0, TEXT_CHARS);
}

const hex6 = (h) => { h = h.toLowerCase(); return h.length === 4 ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h.slice(0, 7); };
const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
/** How grey a color is (0 = pure grey, 1 = fully saturated). */
export function saturation(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (l > 0.94 || l < 0.06) return 0;   // near white or near black reads as a neutral, however tinted
  return max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
}

/** The colors CSS really uses, most used first, as { hex, count }. Greys are kept apart: they say little about a brand. */
export function cssColors(css) {
  const counts = new Map();
  const add = (hex) => counts.set(hex, (counts.get(hex) ?? 0) + 1);
  for (const [, h] of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z])/gi)) add(hex6('#' + h));
  for (const [, r, g, b] of css.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi)) add(toHex(+r, +g, +b));
  const all = [...counts].map(([hex, count]) => ({ hex, count })).sort((a, b) => b.count - a.count);
  return { brand: all.filter((c) => saturation(c.hex) > 0.18).slice(0, 12), neutral: all.filter((c) => saturation(c.hex) <= 0.18).slice(0, 6) };
}

/** Colors the stylesheet gives brand-like names (--brand, --primary, --accent…): far better evidence than how often a hex appears. */
export function cssBrandVars(css) {
  const out = [], seen = new Set();
  for (const [, name, val] of String(css).matchAll(/--([\w-]{2,40})\s*:\s*(#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z])|rgba?\(\s*\d{1,3}[\s,]+\d{1,3}[\s,]+\d{1,3}(?:[\s,/]+[\d.]+%?)?\s*\))/gi)) {
    if (!/brand|primary|accent|theme|main/i.test(name) || /error|danger|success|warn|border|text|bg|background|surface|shadow|hover|disabled/i.test(name)) continue;
    if (/^(bs|fa|wp|tw|mdc|mat|ion|swiper|pswp)-/i.test(name)) continue;                                  // a framework's own variables are not the brand's
    const m = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+)(%?))?/i.exec(val);
    if (m && (+m[1] > 255 || +m[2] > 255 || +m[3] > 255 || (m[4] !== undefined && parseFloat(m[4]) / (m[5] ? 100 : 1) < 0.5))) continue;   // out of range, or mostly transparent
    const hex = m ? toHex(+m[1], +m[2], +m[3]) : hex6(val);
    if (saturation(hex) > 0.18 && !seen.has(hex)) { seen.add(hex); out.push({ name, hex }); }
  }
  return out.slice(0, 6);
}

/** The dominant saturated colors measured from the pixels of a PNG logo (base64): [{ hex, share }], biggest first; [] when it cannot be read. */
export function logoPalette(base64, n = 4) {
  try {
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length < 33 || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 4_000_000) return [];       // a small file can inflate to gigabytes: read the size first
    const { width, height, data } = decodePng(bytes);
    const bins = new Map(); let total = 0;
    const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20000)));
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 200) continue;                                      // transparent: not part of the logo
      total++;
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      const b = bins.get(key) ?? { r: 0, g: 0, b: 0, n: 0 }; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2]; b.n++; bins.set(key, b);
    }
    if (!total) return [];
    const colors = [...bins.values()].map((b) => ({ hex: toHex(b.r / b.n, b.g / b.n, b.b / b.n), share: b.n / total })).filter((c) => saturation(c.hex) > 0.25).sort((a, b) => b.share - a.share);
    const picked = [];
    for (const c of colors) {                                               // near neighbours are one color
      const d = (h1, h2) => [1, 3, 5].reduce((sum, k) => sum + Math.abs(parseInt(h1.slice(k, k + 2), 16) - parseInt(h2.slice(k, k + 2), 16)), 0);
      if (picked.every((p) => d(p.hex, c.hex) > 90)) picked.push({ hex: c.hex, share: Math.round(c.share * 100) / 100 });
      if (picked.length === n) break;
    }
    return picked.filter((c) => c.share >= 0.02);
  } catch { return []; }
}

/** A picture from the site (its share image or logo) for a model to look at: { mime, data (base64) } or null. */
export async function fetchImage(url, { allowPrivate = false, maxBytes = 3_000_000 } = {}) {
  if (!url) return null;
  try {
    const r = await get(url, { maxBytes, allowPrivate, accept: 'image/png,image/jpeg,image/webp,image/gif,image/x-icon,image/*;q=0.5' });
    if (r.cut) return null;
    if (isIco(r.bytes)) { const png = icoToPng(r.bytes); return png ? { mime: 'image/png', data: png.toString('base64') } : null; }       // a favicon: its biggest picture, as PNG
    const mime = r.type.split(';')[0].trim().toLowerCase();
    if (!/^image\/(png|jpeg|webp|gif)$/.test(mime)) return null;
    return { mime, data: r.bytes.toString('base64') };
  } catch { return null; }
}

/**
 * Where a site's logo may be, best first: its icons (the biggest apple-touch-icon, then PNG icons, then .ico), then the logo its page names
 * (og:logo, schema.org), then the well-known file names. SVG is left out: it cannot be drawn on the lobby wall.
 */
export function logoCandidates({ html, links, meta, abs, origin }) {
  const sizeOf = (l) => { const m = /(\d+)x(\d+)/.exec(l.sizes); return m ? Math.min(+m[1], +m[2]) : 0; };
  const icons = links.filter((l) => /icon/.test(l.rel) && !l.rel.includes('mask') && l.href && !/svg/.test(l.type) && !/\.svg(\?|$)/i.test(l.href))
    .map((l) => ({ url: abs(l.href), score: (l.rel.includes('apple-touch-icon') ? 1000 : /png/.test(l.type) || /\.png(\?|$)/i.test(l.href) ? 500 : 200) + sizeOf(l) }))
    .filter((c) => c.url).sort((a, b) => b.score - a.score).map((c) => c.url);
  const named = [abs(meta['og:logo'])];
  for (const [, body] of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const [, u] of body.matchAll(/"logo"\s*:\s*(?:"([^"]+)"|\{[^}]*?"url"\s*:\s*"([^"]+)")/g).map((m) => [m[0], m[1] ?? m[2]])) named.push(abs(u));
  }
  const wellKnown = ['/apple-touch-icon.png', '/favicon.ico', '/favicon.png'].map((p) => `${origin}${p}`);
  const ok = (u) => u && !/\.svg(\?|$)/i.test(u), list = [...new Set([...icons, ...named, ...wellKnown].filter(ok))].slice(0, 7);
  list.declared = list.find((u) => [...icons, ...named].includes(u)) ?? null;        // the first one the page itself names (the answer when none can be read)
  return list;
}

/** The first candidate that really is a picture we can use: { url, image: { mime, data } } or null. They are fetched together, the order decides. */
export async function pickLogo(urls, { allowPrivate = false } = {}) {
  const images = await Promise.all(urls.map((u) => fetchImage(u, { allowPrivate, maxBytes: 1_500_000 })));
  const i = images.findIndex(Boolean);
  return i < 0 ? null : { url: urls[i], image: images[i] };
}

/**
 * Read a company's website. Resolves {
 *   url, host, title, description, site_name, headings[], text, logo, theme_color, colors: { brand[], neutral[] }
 * }. `allowPrivate` is for tests only.
 */
export async function readSite(raw, { allowPrivate = false } = {}) {
  const page = await get(siteUrl(raw), { maxBytes: PAGE_BYTES, allowPrivate, accept: 'text/html,application/xhtml+xml' });
  if (page.type && !/html|xml|text\/plain/i.test(page.type)) throw new SiteError('that address is not a web page');
  const html = page.body;
  const meta = metas(html);
  const abs = (href) => { try { return href ? new URL(href, page.url).href : null; } catch { return null; } };
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => ({ rel: (attr(tag, 'rel') ?? '').toLowerCase(), href: attr(tag, 'href'), sizes: attr(tag, 'sizes') ?? '', type: (attr(tag, 'type') ?? '').toLowerCase() }));
  const headings = [...html.matchAll(/<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => squash(m[2].replace(/<[^>]+>/g, ' '))).filter((h) => h && h.length < 160).slice(0, 12);
  // the site's own colors: inline <style>, style="" attributes, and its first stylesheets on the same site
  let css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n') + '\n' + [...html.matchAll(/\bstyle\s*=\s*"([^"]*)"/gi)].map((m) => m[1]).join('\n');
  const host = new URL(page.url).hostname;
  // its stylesheets, also from the site's CDN (most sites serve CSS from another host); the fetch itself refuses private addresses
  const own = (h) => new URL(h).hostname.replace(/^www\./, '').endsWith(host.replace(/^www\./, ''));
  const sheets = links.filter((l) => l.rel.includes('stylesheet')).map((l) => abs(l.href)).filter((h) => h && /^https?:/i.test(h)).sort((a, b) => Number(own(b)) - Number(own(a))).slice(0, 3);       // the site's own first
  for (const href of sheets) { try { css += '\n' + (await get(href, { maxBytes: CSS_BYTES, allowPrivate, accept: 'text/css' })).body; } catch { /* a stylesheet that does not load only loses some colors */ } }
  const candidates = logoCandidates({ html, links, meta, abs, origin: new URL(page.url).origin });
  const logo = await pickLogo(candidates, { allowPrivate });
  const theme = meta['theme-color'] && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(meta['theme-color']) ? hex6(meta['theme-color']) : null;
  return {
    url: page.url, host,
    title: squash((/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html) ?? [])[1] ?? '').slice(0, 200),
    description: meta['og:description'] ?? meta.description ?? meta['twitter:description'] ?? '',
    site_name: meta['og:site_name'] ?? meta['application-name'] ?? '',
    headings,
    text: visibleText(html),
    logo: logo?.url ?? candidates.declared ?? null, logo_image: logo?.image ?? null,
    image: abs(meta['og:image'] ?? meta['twitter:image']) ?? null,
    theme_color: theme,
    colors: cssColors(css),
    brand_vars: cssBrandVars(css),
  };
}
