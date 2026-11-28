// Reading a company's website: the one input TeamDrop starts from. Fetches the home page (and a couple of its own
// stylesheets), and pulls out what a model needs to understand the company: title, descriptions, headings, visible
// text, the logo or icon, and the colors the site really uses.
// Only public http(s) sites: localhost, private networks and link-local addresses are refused, on every redirect too.
import dns from 'node:dns/promises';
import net from 'node:net';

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

/** Addresses a public website never lives at. */
export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('ff');
}

async function checkHost(hostname, allowPrivate) {
  if (allowPrivate) return;
  const host = hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new SiteError('that address is not a public website');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => { throw new SiteError(`could not find ${host}`); });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new SiteError('that address is not a public website');
}

/** GET with a size cap, a timeout and a check of every redirect. Resolves { url, type, body }. */
async function get(url, { maxBytes, allowPrivate, accept }) {
  let at = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = new URL(at);
    if (!/^https?:$/.test(u.protocol)) throw new SiteError('the website redirected somewhere that is not a website');
    await checkHost(u.hostname, allowPrivate);
    const res = await fetch(at, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': UA, accept } })
      .catch((e) => { throw new SiteError(e.name === 'TimeoutError' ? 'the website took too long to answer' : `could not reach the website (${e.cause?.code ?? e.message})`); });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { at = new URL(res.headers.get('location'), at).href; continue; }
    if (!res.ok) throw new SiteError(`the website answered ${res.status}`);
    const chunks = []; let size = 0;
    for await (const chunk of res.body ?? []) { size += chunk.length; if (size > maxBytes) break; chunks.push(chunk); }
    const bytes = Buffer.concat(chunks);
    return { url: at, type: res.headers.get('content-type') ?? '', bytes, body: bytes.toString('utf8'), cut: size > maxBytes };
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
    if (key && content && !(key in out)) out[key] = squash(content).slice(0, 500);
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

/** A picture from the site (its share image or logo) for a model to look at: { mime, data (base64) } or null. */
export async function fetchImage(url, { allowPrivate = false, maxBytes = 3_000_000 } = {}) {
  if (!url) return null;
  try {
    const r = await get(url, { maxBytes, allowPrivate, accept: 'image/png,image/jpeg,image/webp,image/gif' });
    const mime = r.type.split(';')[0].trim().toLowerCase();
    if (r.cut || !/^image\/(png|jpeg|webp|gif)$/.test(mime)) return null;
    return { mime, data: r.bytes.toString('base64') };
  } catch { return null; }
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
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => ({ rel: (attr(tag, 'rel') ?? '').toLowerCase(), href: attr(tag, 'href') }));
  const icon = links.find((l) => l.rel.includes('apple-touch-icon')) ?? links.find((l) => /\bicon\b/.test(l.rel));
  const headings = [...html.matchAll(/<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => squash(m[2].replace(/<[^>]+>/g, ' '))).filter((h) => h && h.length < 160).slice(0, 12);
  // the site's own colors: inline <style>, style="" attributes, and its first stylesheets on the same site
  let css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n') + '\n' + [...html.matchAll(/\bstyle\s*=\s*"([^"]*)"/gi)].map((m) => m[1]).join('\n');
  const host = new URL(page.url).hostname;
  const sheets = links.filter((l) => l.rel.includes('stylesheet')).map((l) => abs(l.href)).filter((h) => h && new URL(h).hostname.replace(/^www\./, '').endsWith(host.replace(/^www\./, ''))).slice(0, 2);
  for (const href of sheets) { try { css += '\n' + (await get(href, { maxBytes: CSS_BYTES, allowPrivate, accept: 'text/css' })).body; } catch { /* a stylesheet that does not load only loses some colors */ } }
  const theme = meta['theme-color'] && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(meta['theme-color']) ? hex6(meta['theme-color']) : null;
  return {
    url: page.url, host,
    title: squash((/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html) ?? [])[1] ?? '').slice(0, 200),
    description: meta['og:description'] ?? meta.description ?? meta['twitter:description'] ?? '',
    site_name: meta['og:site_name'] ?? meta['application-name'] ?? '',
    headings,
    text: visibleText(html),
    logo: abs(meta['og:logo']) ?? abs(icon?.href) ?? null,
    image: abs(meta['og:image'] ?? meta['twitter:image']) ?? null,
    theme_color: theme,
    colors: cssColors(css),
  };
}
