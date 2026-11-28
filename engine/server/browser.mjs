// A small browser for the team. Each member that browses gets its OWN private Chrome profile (no cookies of yours),
// driven headless through playwright-core and the Chrome or Edge already installed on this computer.
//
// Two kinds of browsing, never mixed:
//  - plain:  a clean profile. Pages must be on a domain the member holds a net.fetch signoff for.
//  - signed: the CEO's saved sign-ins (see openSignIn). Only with browser_open{signed_in:true}, only on domains
//            the member holds a net.session signoff for, and anything that posts, sends, buys or deletes (a submit-type
//            click, a form POST, Enter in a comment box) also needs a net.act signoff. The CEO signs in themselves, in a
//            real window; members never see or type passwords.
//
// Safety, enforced here on every call (not by the model):
//  - signoffs are re-read on each call, so one granted a moment ago applies at once; redirects, link clicks and frames
//    are checked the same way (redirects are followed by us, one hop at a time: Chrome follows them inside its network
//    stack without letting us intercept);
//  - addresses on this computer or network (localhost, 192.168.x.x, ...) are always blocked, so a page can never reach
//    the TeamDrop server or your router;
//  - no typing into password or payment fields, no downloads, no file: or other non-web addresses.
//
// While a member browses, small JPEG frames are pushed to the game ({type:'browser', role, url, title, image, active,
// signed}) so the CEO can watch.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import { grantsOf } from './gate.mjs';
import { BROWSER_TOOLS, isBrowserTool } from './browser-tools.mjs';
import { vaultDir } from './house.mjs';
import { captureSignInStorage } from './signin-storage.mjs';

const sessions = new Map();     // `${company}:${role}:${kind}` -> session
const current = new Map();      // `${company}:${role}` -> the kind the member last opened a page in
let shared = null;              // the one headless Chrome process every session's context lives in
const signins = new Map();      // `${company}:${role}` -> the open sign-in window
const openingSignins = new Map(); // concurrent requests share one launch

const DEFAULTS = {
  enabled: true, viewport: { width: 1024, height: 640 }, text_chars: 12000, max_elements: 60,
  idle_seconds: 300, active_seconds: 6, frame_ms: 900, jpeg_quality: 55, nav_timeout_seconds: 20, allow_private: false,
  act_words: ['post', 'publish', 'send', 'submit', 'buy', 'purchase', 'pay', 'order', 'checkout', 'delete', 'remove', 'confirm', 'subscribe', 'unsubscribe', 'follow', 'unfollow', 'like', 'comment', 'reply', 'share', 'upload', 'save', 'update', 'book', 'reserve', 'approve', 'accept', 'withdraw', 'transfer', 'donate', 'schedule', 'sign out', 'log out', 'logout'],
};
const cfgOf = (ctx) => ({ ...DEFAULTS, ...(ctx.interactions?.agent?.browser ?? {}), ...(process.env.TD_BROWSER_ALLOW_PRIVATE === '1' ? { allow_private: true } : {}) });

// ---------- Chrome ----------
const CHROME_PATHS = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium'],
};
/** Where Chrome and Edge usually are on Windows: both Program Files folders (read from the environment, since Windows can be on any drive) and the per-user install in %LOCALAPPDATA%, which is Chrome's default for many people. */
export function windowsBrowserPaths(env = process.env) {
  const roots = [env.PROGRAMFILES || 'C:\\Program Files', env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', env.LOCALAPPDATA].filter(Boolean);
  return [['Google', 'Chrome', 'chrome.exe'], ['Microsoft', 'Edge', 'msedge.exe']].flatMap(([vendor, product, exe]) => roots.map((r) => path.win32.join(r, vendor, product, 'Application', exe)));
}
/** The Chrome-family browser on this computer, or null. TD_CHROME can name one. */
export const findChrome = () => [process.env.TD_CHROME, ...(process.platform === 'win32' ? windowsBrowserPaths() : CHROME_PATHS[process.platform] ?? [])].filter(Boolean).find((p) => fs.existsSync(p)) ?? null;
export const browserAvailable = () => !!findChrome();

async function chrome() {
  const exe = findChrome();
  if (!exe) throw new Error('Browsing needs Google Chrome or Microsoft Edge installed on this computer.');
  if (shared) { try { const b = await shared; if (b.isConnected()) return b; } catch { /* launch again */ } shared = null; }
  const mine = shared = import('playwright-core').then(({ chromium }) => chromium.launch({ executablePath: exe, headless: true, args: ['--disable-dev-shm-usage', '--mute-audio'] }));
  try {
    const b = await mine;
    // only this browser's own state: a slow "disconnected" from an old Chrome must not wipe a newer one
    b.on('disconnected', () => { if (shared === mine) shared = null; for (const [k, s] of sessions) if (s.browser === b) { stopTimers(s); sessions.delete(k); } });
    return b;
  } catch (e) { if (shared === mine) shared = null; throw new Error(`Could not start the browser: ${String(e.message).split('\n')[0]}`); }
}

// ---------- the rules ----------
const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];
export function privateIp(ip) {
  if (net.isIPv4(ip)) return PRIVATE_V4.some((r) => r.test(ip));
  if (net.isIPv6(ip)) { const x = ip.toLowerCase(); return x === '::1' || x === '::' || x.startsWith('fe80') || x.startsWith('fc') || x.startsWith('fd') || (x.startsWith('::ffff:') && privateIp(x.slice(7))); }
  return false;
}
const dnsCache = new Map();    // host -> { at, priv }
/** True for localhost, internal names, private addresses, and names that resolve to them. */
export async function isPrivateHost(host) {
  const h = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (net.isIP(h)) return privateIp(h);
  const hit = dnsCache.get(h);
  if (hit && Date.now() - hit.at < 60000) return hit.priv;
  let priv = false;
  try { priv = (await dns.lookup(h, { all: true })).some((a) => privateIp(a.address)); } catch { /* Chrome reports names that do not resolve */ }
  dnsCache.set(h, { at: Date.now(), priv });
  return priv;
}
const CAP = { plain: 'net.fetch', signed: 'net.session' };
/** The domains a member may open in a kind of browsing (plain = net.fetch signoffs, signed = net.session signoffs). */
export const domainsOf = (ctx, role, kind = 'plain') => grantsOf(ctx, role).filter((g) => g.capability === CAP[kind]).map((g) => g.scope);
export const allowsHost = (domains, host) => domains.includes('*') || domains.some((d) => host === d || host.endsWith('.' + d));
/** Does the member hold a sign-off of this capability that covers the host? */
const holds = (ctx, role, capability, host) => allowsHost(grantsOf(ctx, role).filter((g) => g.capability === capability).map((g) => g.scope), host);

const fail = (msg) => { throw new Error(msg); };

// ---------- the CEO's saved sign-ins (one set per teammate, in its vault) ----------
const sessionFile = (ctx, role) => path.join(vaultDir(ctx, role), 'session.json');
/** The member's saved sign-ins (Playwright storage state: cookies and local storage), or undefined. */
function loadSession(ctx, role) { try { return JSON.parse(fs.readFileSync(sessionFile(ctx, role), 'utf8')); } catch { return undefined; } }
export function saveSession(ctx, role, state) { fs.writeFileSync(sessionFile(ctx, role), JSON.stringify(state), { mode: 0o600 }); }
const SLD = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);
const siteOf = (domain) => { const p = String(domain).replace(/^\./, '').toLowerCase().split('.'); return p.length > 2 && SLD.has(p.at(-2)) ? p.slice(-3).join('.') : p.slice(-2).join('.'); };
/** Sites the CEO has signed in to for this member: [{ domain, cookies }], most cookies first. */
export function sessionSites(ctx, role) {
  const counts = new Map();
  for (const c of loadSession(ctx, role)?.cookies ?? []) counts.set(siteOf(c.domain), (counts.get(siteOf(c.domain)) ?? 0) + 1);
  return [...counts].map(([domain, cookies]) => ({ domain, cookies })).sort((a, b) => b.cookies - a.cookies || a.domain.localeCompare(b.domain));
}
/** Has the CEO signed in to a site that covers this host (www.youtube.com is covered by youtube.com)? */
export const signedInTo = (ctx, role, host) => sessionSites(ctx, role).some((s) => host === s.domain || host.endsWith('.' + s.domain));
export const signInState = (ctx, role, site = '') => ({ role, available: browserAvailable(), open: signins.has(`${ctx.id}:${role}`), sites: sessionSites(ctx, role), ...(site ? { site, signed: signedInTo(ctx, role, site) } : {}) });

/**
 * Open a real, visible Chrome window for the CEO to sign in to sites AS this member. Whatever they sign in to is
 * saved periodically to the member's vault (cookies, local storage and IndexedDB, on this computer only); the
 * member uses it only through signoffs. Resolves once the window is up. `emit` hears { type: 'signin', role, open, sites }.
 */
export async function openSignIn(ctx, role, { url = '', emit = null } = {}) {
  let start = '';
  if (url) {
    let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`); } catch { fail('that is not a web address'); }
    if (!/^https?:$/.test(u.protocol)) fail('that is not a web address');
    start = u.href;
  }
  const wkey = `${ctx.id}:${role}`;
  if (openingSignins.has(wkey)) { await openingSignins.get(wkey); return signInState(ctx, role); }
  if (signins.has(wkey)) { await signins.get(wkey).page.bringToFront().catch(() => {}); return signInState(ctx, role); }
  const opening = launchSignIn(ctx, role, wkey, start, emit);
  openingSignins.set(wkey, opening);
  try { await opening; } finally { if (openingSignins.get(wkey) === opening) openingSignins.delete(wkey); }
  return signInState(ctx, role);
}

async function launchSignIn(ctx, role, wkey, start, emit) {
  const exe = findChrome();
  if (!exe) fail('Signing in needs Google Chrome or Microsoft Edge installed on this computer.');
  const { chromium } = await import('playwright-core');
  // not flagged as automated: this is the CEO's own window, and some sign-in pages refuse automated browsers
  const browser = await chromium.launch({ executablePath: exe, headless: process.env.TD_SIGNIN_HEADLESS === '1', ignoreDefaultArgs: ['--enable-automation'], args: ['--no-first-run', '--no-default-browser-check'] });
  let previous = loadSession(ctx, role) ?? { cookies: [], origins: [] };
  let context, page;
  try { context = await browser.newContext({ viewport: null, storageState: previous }); page = await context.newPage(); }
  catch (e) { await browser.close().catch(() => {}); throw e; }
  const w = { browser, context, page, timer: null, debounce: null };
  signins.set(wkey, w);
  let saving = null, closed = false;
  const save = () => {
    if (closed) return Promise.resolve();
    if (saving) return saving;
    saving = captureSignInStorage(context, previous).then((st) => {
      if (!closed) { saveSession(ctx, role, st); previous = st; }
    }).catch(() => {}).finally(() => { saving = null; });
    return saving;
  };
  w.save = save;
  w.timer = setInterval(save, 3000); w.timer.unref?.();
  const later = () => { clearTimeout(w.debounce); w.debounce = setTimeout(save, 600); };
  context.on('page', (p) => p.on('framenavigated', later));
  w.page.on('framenavigated', later);
  browser.on('disconnected', async () => {
    closed = true;
    clearInterval(w.timer); clearTimeout(w.debounce);
    if (signins.get(wkey) === w) signins.delete(wkey);
    await closeKind(ctx, 'signed', role);          // the member picks up the new sign-ins the next time it opens a page
    emit?.({ type: 'signin', ...signInState(ctx, role) });
  });
  if (start) await w.page.goto(start, { timeout: 20000, waitUntil: 'domcontentloaded' }).catch(() => {});
  emit?.({ type: 'signin', ...signInState(ctx, role) });
}
/** For tests: the member's open sign-in window ({ context, page, save, browser }), or null. */
export const signInWindow = (ctx, role) => signins.get(`${ctx.id}:${role}`) ?? null;

/** Delete every saved sign-in of the member. */
export async function forgetSignIns(ctx, role) {
  try { fs.rmSync(sessionFile(ctx, role), { force: true }); } catch { /* nothing saved */ }
  await closeKind(ctx, 'signed', role);
  return signInState(ctx, role);
}

// ---------- sessions ----------
const rkey = (ctx, role) => `${ctx.id}:${role}`;
const skey = (ctx, role, kind) => `${rkey(ctx, role)}:${kind}`;
const stopTimers = (s) => {
  clearInterval(s.timer); clearTimeout(s.idle); clearInterval(s.saveTimer); clearTimeout(s.saveDebounce);
  s.timer = s.idle = s.saveTimer = s.saveDebounce = null;
};

/**
 * Inspect Document HTTP redirects inside Chromium's native network stack (CDP Fetch Response stage) so we never
 * proxy pages through Node's `route.fetch()` (whose 16KB header limit causes `ERR_FAILED` on Google/YouTube/etc.),
 * while still blocking redirects to private IPs or ungranted domains before Chrome ever connects to the target.
 */
const guards = new WeakMap();   // page -> the promise of its redirect guard: a page is guarded once, and nothing loads before that is done
const guardOf = (s, page) => { if (!guards.has(page)) guards.set(page, attachRedirectGuard(s, page)); return guards.get(page); };
async function attachRedirectGuard(s, page) {
  let cdp;
  try { cdp = await s.context.newCDPSession(page); } catch { return; }
  let mainFrameId = null;
  try { mainFrameId = (await cdp.send('Page.getFrameTree')).frameTree.frame.id; } catch {}
  await cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Response' }] }).catch(() => {});
  cdp.on('Fetch.requestPaused', async (ev) => {
    const failReq = (reason = 'BlockedByClient') => cdp.send('Fetch.failRequest', { requestId: ev.requestId, errorReason: reason }).catch(() => {});
    const cont = () => cdp.send('Fetch.continueResponse', { requestId: ev.requestId }).catch(() => {});
    if (ev.responseErrorReason) return failReq(ev.responseErrorReason);
    const loc = ev.responseHeaders?.find((h) => h.name.toLowerCase() === 'location')?.value;
    if (![301, 302, 303, 307, 308].includes(ev.responseStatusCode) || !loc) {
      if (ev.frameId === mainFrameId) s.hops = 0;
      return cont();
    }
    const main = !mainFrameId || ev.frameId === mainFrameId;
    let target;
    try { target = new URL(loc, ev.request.url); } catch { return failReq(); }
    if (!/^https?:$/.test(target.protocol)) return failReq();
    if (++s.hops > 20) return failReq();
    if (!s.cfg.allow_private && await isPrivateHost(target.hostname)) {
      if (main) s.denied.push({ host: target.hostname, private: true });
      return failReq();
    }
    if (!s.interactive || s.agentBusy) {
      if (!allowsHost(domainsOf(s.ctx, s.role, s.kind), target.hostname)) {
        if (main) s.denied.push({ host: target.hostname, url: target.href });
        return failReq();
      }
    }
    return cont();
  });
}

async function sessionOf(ctx, role, kind) {
  const key = skey(ctx, role, kind), cfg = cfgOf(ctx);
  let s = sessions.get(key);
  if (s?.page && !s.page.isClosed()) return s;
  const browser = await chrome();
  const ua = `Mozilla/5.0 (${process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64'}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36 TeamDrop/1`;
  const context = await browser.newContext({ viewport: cfg.viewport, acceptDownloads: false, serviceWorkers: 'block', locale: 'en-US', userAgent: ua, permissions: [], ...(kind === 'signed' ? { storageState: loadSession(ctx, role) } : {}) });
  s = { key, ctx, role, kind, browser, context, page: null, queue: Promise.resolve(), denied: [], hops: 0, last: null, hash: '', timer: null, idle: null, saveTimer: null, saveDebounce: null, activeUntil: 0, emit: null, cfg, interactive: false, agentBusy: 0, needsHuman: null, waiting: [] };
  context.on('page', (p) => { s.page = p; p.on('dialog', (d) => d.dismiss().catch(() => {})); const g = guardOf(s, p); for (const w of s.waiting.splice(0)) w(g); });
  const guardRoute = async (route) => {
    const req = route.request();
    let u; try { u = new URL(req.url()); } catch { return route.abort('blockedbyclient'); }
    // allow inline/local browser-internal resources (SPAs use blob:/data:/about: for frames, workers and assets)
    if (/^(data|blob|about):$/i.test(u.protocol)) return route.continue();
    if (!/^https?:$/.test(u.protocol)) return route.abort('blockedbyclient');
    // a page loads nothing until its redirect guard is attached, or its first redirect would go unchecked. A popup's first request
    // comes before its page exists (frame() throws): then wait for that page to appear and for its guard.
    if (req.resourceType() === 'document') {
      try { await guardOf(s, req.frame().page()); }
      catch { await new Promise((r) => { s.waiting.push(r); setTimeout(r, 3000); }); }
    }
    // a blocked page the member asked for is reported; a blocked frame, ad or tracker on an allowed page is just not loaded
    const main = req.resourceType() === 'document' && (() => { try { return !req.frame().parentFrame(); } catch { return true; } })();
    if (!s.cfg.allow_private && await isPrivateHost(u.hostname)) { if (main) s.denied.push({ host: u.hostname, private: true }); return route.abort('blockedbyclient'); }
    // when the CEO is interacting directly in the in-app browser, allow OAuth/CAPTCHA/login navigations (private hosts stay blocked above).
    // Never while the member is running a tool of their own: the member's pages always need their sign-offs.
    if (s.interactive && !s.agentBusy) return route.continue();
    if (req.resourceType() !== 'document') return route.continue();
    // pages and frames: the domain must be granted (redirects are checked natively by attachRedirectGuard)
    if (!allowsHost(domainsOf(s.ctx, s.role, s.kind), u.hostname)) { if (main) s.denied.push({ host: u.hostname, url: u.href }); return route.abort('blockedbyclient'); }
    // a form submission (POST) while signed in changes things as the CEO
    if (s.kind === 'signed' && !['GET', 'HEAD'].includes(req.method()) && !holds(s.ctx, s.role, 'net.act', u.hostname)) { if (main) s.denied.push({ host: u.hostname, url: u.href, act: true }); return route.abort('blockedbyclient'); }
    return route.continue();
  };
  // a request still waiting when the browser closes is not an error
  await context.route('**/*', (route) => guardRoute(route).catch((e) => { if (!/closed/i.test(String(e?.message))) throw e; }));
  s.page = await context.newPage();
  await guardOf(s, s.page);
  sessions.set(key, s);
  return s;
}

async function closeSession(s) {
  stopTimers(s);
  sessions.delete(s.key);
  if (![...sessions.values()].some((x) => x.ctx.id === s.ctx.id && x.role === s.role)) { current.delete(rkey(s.ctx, s.role)); s.emit?.({ type: 'browser', role: s.role, closed: true }); }
  await s.context.close().catch(() => {});
  if (!sessions.size && shared) { const b = shared; shared = null; b.then((x) => x.close()).catch(() => {}); }
}
async function closeKind(ctx, kind, role = null) { for (const s of [...sessions.values()]) if (s.ctx.id === ctx.id && s.kind === kind && (!role || s.role === role)) await closeSession(s); }
export async function close(ctx, role) { for (const s of [...sessions.values()]) if (s.ctx.id === ctx.id && s.role === role) await closeSession(s); }
export async function closeAll() {
  await Promise.allSettled([...openingSignins.values()]);
  for (const s of [...sessions.values()]) await closeSession(s);
  for (const w of [...signins.values()]) { clearInterval(w.timer); clearTimeout(w.debounce); await w.save(); await w.browser.close().catch(() => {}); }
  signins.clear();
}

/** The last frame this member's browser showed (for a panel opened later), or null. */
export function latest(ctx, role) {
  const list = [...sessions.values()].filter((s) => s.ctx.id === ctx.id && s.role === role && s.last).sort((a, b) => b.last.at - a.last.at);
  return list[0] ? { ...list[0].last, active: !!list[0].timer, signed: list[0].kind === 'signed', interactive: !!list[0].interactive, needsHuman: list[0].needsHuman ?? null } : null;
}

// ---------- the live view ----------
async function frame(s) {
  if (!s.page || s.page.isClosed()) return;
  try {
    const buf = await s.page.screenshot({ type: 'jpeg', quality: s.interactive ? Math.max(s.cfg.jpeg_quality, 72) : s.cfg.jpeg_quality, timeout: 4000 });
    const hash = crypto.createHash('md5').update(buf).digest('hex');
    s.last = { url: s.page.url(), title: await s.page.title().catch(() => ''), image: buf.toString('base64'), at: Date.now() };
    if (hash !== s.hash || s.final || s.interactive) {
      s.hash = hash;
      s.emit?.({ type: 'browser', role: s.role, ...s.last, active: !!s.timer || !!s.interactive, signed: s.kind === 'signed', interactive: !!s.interactive, needsHuman: s.needsHuman ?? null });
    }
  } catch { /* the page is changing; the next frame will do */ }
}
/** Keep sending frames while the member is busy; one last frame when it stops. */
function pulse(s) {
  s.activeUntil = Date.now() + s.cfg.active_seconds * 1000;
  clearTimeout(s.idle);
  s.idle = setTimeout(() => closeSession(s), s.cfg.idle_seconds * 1000); s.idle.unref?.();
  if (s.timer) return;
  s.timer = setInterval(async () => {
    if (s.interactive || Date.now() < s.activeUntil) return frame(s);
    clearInterval(s.timer); s.timer = null; s.final = true; await frame(s); s.final = false;
  }, s.interactive ? 250 : s.cfg.frame_ms);
  s.timer.unref?.();
}

/** Detect CAPTCHA, bot-verification, or login walls so the app can gently invite the CEO into the in-app browser. */
export function detectHumanNeeded({ url = '', title = '', text = '', hasCaptchaDom = false } = {}, signed = false) {
  const hay = `${title}\n${text.slice(0, 2000)}`.toLowerCase();
  const u = String(url).toLowerCase();
  if (hasCaptchaDom || /challenges\.cloudflare\.com|\/cdn-cgi\/challenge|recaptcha|hcaptcha|turnstile|arkoselabs|funcaptcha/.test(u)
    || /\b(verify you are human|just a moment|checking your browser|i'?m not a robot|are you a robot|unusual traffic|complete the security check|human verification|attention required! \| cloudflare|please verify you are a human)\b/.test(hay)) {
    return { kind: 'captcha', reason: 'Verification or CAPTCHA detected — complete it in the in-app browser' };
  }
  if (signed && (/accounts\.google\.com\/(v3\/signin|signin|servicelogin)|\/(login|signin|sign-in|log-in)(\/|\?|$)/.test(u)
    || /\b(sign in to continue|log in to continue|enter your password|session expired)\b/.test(hay))) {
    return { kind: 'login', reason: 'This site needs you to sign in — open the in-app browser' };
  }
  return null;
}

/** Save a signed-in interactive session's cookies/storage back to the member's vault and notify the UI. */
async function persistSignedSession(s) {
  if (s.kind !== 'signed' || !s.context) return;
  try {
    const previous = loadSession(s.ctx, s.role) ?? { cookies: [], origins: [] };
    const st = await captureSignInStorage(s.context, previous);
    saveSession(s.ctx, s.role, st);
    s.emit?.({ type: 'signin', ...signInState(s.ctx, s.role) });
  } catch { /* context closing */ }
}

/**
 * Open or take over a member's browser right inside TeamDrop (no separate Chrome window needed).
 * Used for expanding the live preview to interact, solving CAPTCHAs/verifications, or signing in to a site.
 */
export async function openInteractive(ctx, role, { url = '', signed = false, emit = null } = {}) {
  const cfg = cfgOf(ctx);
  if (cfg.enabled === false) fail('the browser is switched off for this company');
  let start = '';
  if (url) {
    let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`); } catch { fail('that is not a web address'); }
    if (!/^https?:$/.test(u.protocol)) fail('only http and https addresses can be opened');
    if (!cfg.allow_private && await isPrivateHost(u.hostname)) fail(`${u.hostname} is on this computer or network and is always blocked`);
    start = u.href;
  }
  const kind = signed ? 'signed' : (current.get(rkey(ctx, role)) ?? 'plain');
  const s = await sessionOf(ctx, role, kind);
  current.set(rkey(ctx, role), kind);
  s.emit = emit ?? s.emit;
  s.cfg = cfg;
  s.interactive = true;
  s.needsHuman = null;
  // restart frame timer at interactive cadence
  clearInterval(s.timer); s.timer = null;
  pulse(s);
  if (kind === 'signed' && !s.saveTimer) {
    s.saveTimer = setInterval(() => { void persistSignedSession(s); }, 3000);
    s.saveTimer.unref?.();
  }
  if (start) {
    await s.page.goto(start, { timeout: cfg.nav_timeout_seconds * 1000, waitUntil: 'domcontentloaded' }).catch(() => {});
    if (kind === 'signed') void persistSignedSession(s);
  }
  await frame(s);
  return { url: s.page.url(), title: await s.page.title().catch(() => ''), signed: kind === 'signed', interactive: true, viewport: cfg.viewport, image: s.last?.image ?? null };
}

/** Forward a single user input event from the in-app browser modal to the live Playwright page. */
export async function interact(ctx, role, action = {}) {
  const s = [...sessions.values()].find((x) => x.ctx.id === ctx.id && x.role === role && x.interactive);
  if (!s?.page || s.page.isClosed()) fail('no interactive browser session is open');
  s.needsHuman = null;
  pulse(s);
  const { width, height } = s.cfg.viewport;
  const clamp = (n, max) => Math.max(0, Math.min(max, Number(n) || 0));
  const type = String(action.type ?? '');
  if (type === 'click') {
    await s.page.mouse.click(clamp(action.x, width), clamp(action.y, height), { button: action.button === 'right' ? 'right' : 'left', clickCount: action.clickCount === 2 ? 2 : 1 }).catch(() => {});
  } else if (type === 'wheel') {
    await s.page.mouse.wheel(Number(action.deltaX) || 0, Number(action.deltaY) || 0).catch(() => {});
  } else if (type === 'key' && action.key) {
    await s.page.keyboard.press(String(action.key)).catch(() => {});
  } else if (type === 'text' && typeof action.text === 'string' && action.text.length) {
    await s.page.keyboard.insertText(action.text).catch(() => {});
  } else if (type === 'goto' && action.url) {
    let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(String(action.url)) ? String(action.url) : `https://${action.url}`); } catch { fail('that is not a web address'); }
    if (!/^https?:$/.test(u.protocol)) fail('only http and https addresses can be opened');
    if (!s.cfg.allow_private && await isPrivateHost(u.hostname)) fail(`${u.hostname} is on this computer or network and is always blocked`);
    await s.page.goto(u.href, { timeout: s.cfg.nav_timeout_seconds * 1000, waitUntil: 'domcontentloaded' }).catch(() => {});
  } else if (type === 'back') {
    await s.page.goBack({ timeout: 8000 }).catch(() => {});
  } else if (type === 'forward') {
    await s.page.goForward({ timeout: 8000 }).catch(() => {});
  } else if (type === 'reload') {
    await s.page.reload({ timeout: 15000, waitUntil: 'domcontentloaded' }).catch(() => {});
  }
  await frame(s);
  if (s.kind === 'signed') {
    clearTimeout(s.saveDebounce);
    s.saveDebounce = setTimeout(() => { void persistSignedSession(s); }, 600);
    s.saveDebounce.unref?.();
  }
  return { ok: true, url: s.page.url(), title: await s.page.title().catch(() => ''), image: s.last?.image ?? null };
}

/** Finish interactive mode, save any new sign-ins to the member's vault, and hand control back cleanly. */
export async function closeInteractive(ctx, role, { emit = null } = {}) {
  const list = [...sessions.values()].filter((x) => x.ctx.id === ctx.id && x.role === role);
  for (const s of list) {
    if (!s.interactive) continue;
    s.emit = emit ?? s.emit;
    s.interactive = false;
    clearInterval(s.saveTimer); clearTimeout(s.saveDebounce);
    s.saveTimer = s.saveDebounce = null;
    if (s.kind === 'signed') await persistSignedSession(s);
    clearInterval(s.timer); s.timer = null;
    s.final = true; await frame(s); s.final = false;
  }
  return { ok: true, signin: signInState(ctx, role) };
}

// ---------- reading a page ----------
async function snapshot(s) {
  const { max_elements: maxEls, text_chars: maxChars } = s.cfg;
  // belt and braces: whatever happened on the way, the member only ever reads a page on an allowed domain
  const here = (() => { try { return new URL(s.page.url()); } catch { return null; } })();
  if (here && /^https?:$/.test(here.protocol) && (!allowsHost(domainsOf(s.ctx, s.role, s.kind), here.hostname) || (!s.cfg.allow_private && await isPrivateHost(here.hostname)))) {
    await s.page.goto('about:blank').catch(() => {});
    fail(`the page ended up on ${here.hostname}, which this member may not read`);
  }
  const signed = s.kind === 'signed';
  const actSource = `(?:^|[^a-z])(?:${(s.cfg.act_words ?? []).map((w) => String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:[^a-z]|$)`;
  const d = await s.page.evaluate(({ maxEls, signed, actSource }) => {
    document.querySelectorAll('[data-td-id]').forEach((e) => { e.removeAttribute('data-td-id'); e.removeAttribute('data-td-act'); });
    const actRe = new RegExp(actSource, 'i');
    const visible = (e) => { const r = e.getBoundingClientRect(), st = getComputedStyle(e); return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none' && r.bottom > -innerHeight && r.top < innerHeight * 4; };
    const label = (e) => (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.getAttribute('title') || e.name || e.value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    // while signed in, a click that submits a form (not a plain search) or whose label says it posts, sends, buys or deletes acts as the CEO
    const acts = (e, tag, type, text) => {
      if (!signed) return false;
      const submits = type === 'submit' || (tag === 'button' && !type && e.form);
      if (submits && e.form && (e.form.getAttribute('method') || 'get').toLowerCase() !== 'get') return true;
      return actRe.test(text);
    };
    const els = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link]')].filter(visible).slice(0, maxEls);
    const items = els.map((e, i) => {
      e.setAttribute('data-td-id', String(i + 1));
      const tag = e.tagName.toLowerCase(), type = (e.getAttribute('type') || '').toLowerCase(), text = label(e);
      const typing = (tag === 'input' && !['submit', 'button', 'reset', 'checkbox', 'radio'].includes(type)) || tag === 'textarea' || tag === 'select';
      const act = !typing && acts(e, tag, type, text);
      if (act) e.setAttribute('data-td-act', '1');
      const flag = act ? ' (acts as you: needs approval)' : '';
      if (tag === 'a') return `[${i + 1}] link "${text}" → ${String(e.href).slice(0, 120)}${flag}`;
      if (tag === 'select') return `[${i + 1}] select "${text || e.name}" = "${e.value}"`;
      if (tag === 'input' && ['submit', 'button', 'reset'].includes(type)) return `[${i + 1}] button "${text}"${flag}`;
      if (tag === 'input' && ['checkbox', 'radio'].includes(type)) return `[${i + 1}] ${type} "${text}" ${e.checked ? '(checked)' : ''}`;
      if (tag === 'input' || tag === 'textarea') return type === 'password' ? `[${i + 1}] password field (you cannot type here)` : `[${i + 1}] field${type ? `(${type})` : ''} "${text}" = "${String(e.value).slice(0, 60)}"`;
      return `[${i + 1}] button "${text}"${flag}`;
    });
    const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    const hasCaptchaDom = !!document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile, #challenge-running, #cf-challenge-running');
    return { title: document.title, url: location.href, text: document.body?.innerText ?? '', items, percent: Math.min(100, Math.round((scrollY / max) * 100)), hasCaptchaDom };
  }, { maxEls, signed, actSource });
  s.needsHuman = detectHumanNeeded(d, signed);
  const text = d.text.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
  const body = text.length > maxChars ? `${text.slice(0, maxChars)}\n… (${text.length - maxChars} more characters; use browser_read with scroll to see more)` : text;
  const humanNote = s.needsHuman ? `\nNote: ${s.needsHuman.reason}. Do not try to bypass this — ask the CEO to open the in-app browser preview to handle it, then continue once they are done.` : '';
  return `Page: ${d.title || '(no title)'}\nURL: ${d.url}${signed ? '\nSigned in as the CEO: be careful, and never act without approval' : ''}${humanNote}\nScrolled: ${d.percent}%\n\n${body || '(no text on this page)'}\n\nElements:\n${d.items.join('\n') || '(none)'}`;
}

/** Turn pages the browser refused into signoff requests, and say so. */
function settle(s, onRequest) {
  const denied = s.denied.splice(0);
  const seen = new Set(), notes = [];
  for (const d of denied) {
    const id = `${d.host}|${d.act ? 'act' : ''}`;
    if (seen.has(id)) continue; seen.add(id);
    if (d.private) { notes.push(`${d.host} is on this computer or network and is always blocked`); continue; }
    if (d.act) { onRequest?.({ capability: 'net.act', scope: d.host, why: `submit a form at ${String(d.url ?? d.host).slice(0, 80)}` }); notes.push(`submitting at ${d.host} acts as the CEO. The CEO has been asked to approve; wait for their answer`); continue; }
    onRequest?.({ capability: CAP[s.kind], scope: d.host, why: `open ${String(d.url ?? d.host).slice(0, 80)}${s.kind === 'signed' ? ' signed in as you' : ''}` });
    notes.push(`no sign-off for ${d.host}. The CEO has been asked; wait for their answer`);
  }
  return notes;
}

const settled = async (s) => { await s.page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {}); await s.page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {}); };

/** Acting as the CEO (signed in only): ask for a net.act signoff, or say why not. */
function needAct(s, onRequest, what) {
  const host = (() => { try { return new URL(s.page.url()).hostname; } catch { return ''; } })();
  if (holds(s.ctx, s.role, 'net.act', host)) return;
  onRequest?.({ capability: 'net.act', scope: host, why: what });
  fail(`${what} would act as the CEO on ${host}. The CEO has been asked to approve; wait for their answer`);
}

const IMPL = {
  async browser_open(s, { url }, o) {
    const u = (() => { try { return new URL(/^[a-z][a-z0-9+.-]*:/i.test(String(url)) ? String(url) : `https://${url}`); } catch { return fail('that is not a web address'); } })();
    await s.page.goto(u.href, { timeout: s.cfg.nav_timeout_seconds * 1000, waitUntil: 'domcontentloaded' }).catch((e) => {
      const notes = settle(s, o.onRequest);
      if (notes.length) fail(notes.join('; '));
      const reason = String(e.message).split('\n')[0].replace(/^page\.goto: /, '');
      s.needsHuman = { kind: 'captcha', reason: `Could not load ${u.hostname} automatically (${reason}) — open the in-app browser to inspect or sign in` };
      fail(`could not open ${u.href} automatically (${reason}). The CEO can open the in-app browser preview to load or verify it directly.`);
    });
    await settled(s);
    const notes = settle(s, o.onRequest);
    if (notes.length) { await s.page.goto('about:blank').catch(() => {}); fail(notes.join('; ')); }
    return snapshot(s);
  },
  async browser_read(s, { scroll }) {
    if (scroll) await s.page.evaluate((dir) => (dir === 'top' ? scrollTo(0, 0) : scrollBy(0, (dir === 'down' ? 1 : -1) * innerHeight * 0.85)), scroll);
    return snapshot(s);
  },
  async browser_click(s, { id }, o) {
    const el = s.page.locator(`[data-td-id="${Number(id)}"]`);
    if (!(await el.count())) fail(`there is no element [${id}] on this page; call browser_read to get the current numbers`);
    if (s.kind === 'signed' && (await el.first().getAttribute('data-td-act'))) {
      const text = await el.first().evaluate((e) => (e.getAttribute('aria-label') || e.innerText || e.value || '').replace(/\s+/g, ' ').trim().slice(0, 60));
      needAct(s, o.onRequest, `clicking "${text}"`);
    }
    await el.first().click({ timeout: 5000 }).catch((e) => fail(`could not click [${id}]: ${String(e.message).split('\n')[0]}`));
    await settled(s);
    const notes = settle(s, o.onRequest);
    if (notes.length) { if (/^chrome-error:/.test(s.page.url())) await s.page.goBack().catch(() => {}); fail(`${notes.join('; ')}. You are still on the previous page`); }
    return snapshot(s);
  },
  async browser_type(s, { id, text, submit }, o) {
    const el = s.page.locator(`[data-td-id="${Number(id)}"]`);
    if (!(await el.count())) fail(`there is no element [${id}] on this page; call browser_read to get the current numbers`);
    const info = await el.first().evaluate((e) => ({ type: (e.getAttribute('type') || '').toLowerCase(), hint: `${e.name ?? ''} ${e.id ?? ''} ${e.getAttribute('autocomplete') ?? ''} ${e.getAttribute('aria-label') ?? ''}`, label: (e.getAttribute('aria-label') || e.placeholder || e.name || '').slice(0, 40), inForm: !!e.form, method: e.form ? (e.form.getAttribute('method') || 'get').toLowerCase() : null }));
    if (info.type === 'password' || /passw|passwd|card.?n|cc-|cvv|cvc|\bssn\b|iban/i.test(info.hint)) fail('you cannot type passwords or payment details; ask the CEO to do that themselves');
    // Enter in a signed-in comment box or message field posts it; Enter in a plain search form does not
    if (submit && s.kind === 'signed' && !(info.inForm && info.method === 'get') && info.type !== 'search') needAct(s, o.onRequest, `pressing Enter in "${info.label || 'a field'}"`);
    await el.first().fill(String(text), { timeout: 5000 }).catch((e) => fail(`could not type into [${id}]: ${String(e.message).split('\n')[0]}`));
    if (submit) { await s.page.keyboard.press('Enter'); await settled(s); const notes = settle(s, o.onRequest); if (notes.length) fail(notes.join('; ')); }
    return snapshot(s);
  },
  async browser_back(s) {
    await s.page.goBack({ timeout: 8000 }).catch(() => fail('there is no earlier page'));
    await settled(s);
    return snapshot(s);
  },
  async browser_screenshot(s, { post = true, caption = '' } = {}, o) {
    if (!s.page || s.page.isClosed()) fail('no page is open to screenshot');
    const buf = await s.page.screenshot({ type: 'jpeg', quality: s.cfg.jpeg_quality ?? 85, timeout: 5000 });
    const url = s.page.url(), title = await s.page.title().catch(() => '');
    const b64 = buf.toString('base64');
    const desc = caption ? ` "${caption}"` : '';
    const note = `Screenshot of ${url}${title ? ` ("${title}")` : ''}${desc} (${buf.length} bytes)`;
    return {
      output: note,
      images: [{ data: b64, type: 'image/jpeg', name: 'screenshot.jpg' }],
      image: { data: b64, type: 'image/jpeg' },
      post: post !== false,
      caption: caption || undefined,
    };
  },
};

/**
 * Run one browser tool for a member. `emit` receives live frames; `onRequest` receives signoff requests for sites the
 * member may not open yet (net.fetch), signed-in use (net.session) or acting as the CEO (net.act). Rejects with a
 * plain message the model can act on.
 */
export async function callTool(ctx, role, name, args = {}, { emit = null, onRequest = null } = {}) {
  if (!isBrowserTool(name)) fail(`unknown tool ${name}`);
  const cfg = cfgOf(ctx);
  if (cfg.enabled === false) fail('the browser is switched off for this company');
  // closing needs no page, and never starts a browser
  if (name === 'browser_close') {
    const mine = [...sessions.values()].filter((x) => x.ctx.id === ctx.id && x.role === role);
    if (!mine.length) return 'No browser was open.';
    if (mine.some((x) => x.interactive)) return 'The CEO is using the browser window right now, so it stays open. Carry on, or finish and tell them you are done.';
    await close(ctx, role);
    return 'Browser closed. Use browser_open if you need a page again.';
  }
  let kind;
  // before opening Chrome at all: a page the member has no sign-off for, or that is private, never starts a browser
  if (name === 'browser_open') {
    let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(String(args.url)) ? String(args.url) : `https://${args.url}`); } catch { fail('that is not a web address'); }
    if (!/^https?:$/.test(u.protocol)) fail('only http and https addresses can be opened');
    if (!cfg.allow_private && await isPrivateHost(u.hostname)) fail(`${u.hostname} is on this computer or network and is always blocked`);
    if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && !cfg.allow_private) fail('open sites by their domain name, not by an IP address');
    kind = args.signed_in === true ? 'signed' : 'plain';
    // no sign-in for this site yet: a card in the chat lets the CEO sign in right there and approve
    if (kind === 'signed' && !signedInTo(ctx, role, u.hostname)) {
      onRequest?.({ capability: 'net.session', scope: u.hostname, signin: true, why: `sign in to ${u.hostname} for you, then let you use it` });
      fail(`the CEO is not signed in to ${u.hostname} for you yet. A card in the chat asks them to sign in and approve; wait for their answer, then try again.`);
    }
    if (!allowsHost(domainsOf(ctx, role, kind), u.hostname)) {
      onRequest?.({ capability: CAP[kind], scope: u.hostname, why: `open ${u.href.slice(0, 80)}${kind === 'signed' ? ' signed in as you' : ''}` });
      fail(`no sign-off for ${u.hostname}${kind === 'signed' ? ' (signed in)' : ''}. The CEO has been asked; wait for their answer.`);
    }
    current.set(rkey(ctx, role), kind);
  } else {
    kind = current.get(rkey(ctx, role));
    if (!kind || !sessions.has(skey(ctx, role, kind))) fail('no page is open yet; use browser_open first');
  }
  const s = await sessionOf(ctx, role, kind);
  s.emit = emit ?? s.emit; s.cfg = cfg;
  // one action at a time per member, in order
  const run = s.queue.then(async () => {
    pulse(s);
    s.agentBusy++;
    try { return await IMPL[name](s, args, { onRequest }); }
    finally { s.agentBusy--; await frame(s); }
  });
  s.queue = run.catch(() => {});
  return run;
}

export const toolSpecs = BROWSER_TOOLS;
