// TeamDrop local server. Binds to 127.0.0.1 only; every API call and the WebSocket need the per-launch token
// (injected into the page it serves), and Host must be localhost (DNS-rebinding guard).
import './env-init.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { WebSocketServer } from 'ws';
import { HOME, allPacks, listCompanies, companyCtx, saveCompany, createCompany, ensureVoices, cleanMember, cleanProfile, detected, migrateCompanies, addYourselfMessage, deleteCompany } from './company.mjs';
import { atlasFor, sheetImage } from './art.mjs';
import { readSite } from './site.mjs';
import { designCompany } from './designer.mjs';
import { startDrop, dropState, dropLogo } from './drop.mjs';
import { webResearch } from './research.mjs';
import { speechToken, whoAnswers, legacyGenders } from './voice.mjs';
import { mediate, lastLines, ACK, IDLE_MS } from './mediator.mjs';
import { cleanLanguage } from './voices.mjs';
import { officeArt, deskCells, companyLogo, logoForCompany, saveLogoUpload } from './office-art.mjs';
import { claudeAuthStatus, startClaudeLogin, sendClaudeLoginCode, claudeLoginState } from './agents/claude-auth.mjs';
import { listThreads, createThread, deleteThread, getThread, updateThread, readEvents, appendEvent, accessMessage } from './threads.mjs';
import { runTurn, stopTurn, stopAllTurns, activeTurnCount, brainOf, isWorking, requestAccess, openSignoffs } from './agents/runner.mjs';
import { openShared } from './party-files.mjs';
import { listParties, getParty, saveParty, deleteParty, removeFromParties, ensureAllHands, partyChats, createPartyChat, runParty, resumeParty, stopParty, stopAllParties, partyBusy } from './parties.mjs';
import { adoptLegacyKeys, cleanProviders, hasKey, keyFor, looksLikeEnvName } from './keys.mjs';
import { saveAttachmentStream, saveAttachment, publicFiles, getAttachment, resolveAttachments, replyFile, allowReplyFile, addReferences } from './attachments.mjs';
import { listGrants, grant, revoke, checkFolder, checkScope, deny, holds } from './gate.mjs';
import { browseFolder, pickNative, nativeDialog, browseConfig } from './browse.mjs';
import { benchesOf, benchOf, benchBase, checkBench, newBenchId, projectOf, checkProject, MAX_BENCHES } from './benches.mjs';
import { listSecrets, setSecret, removeSecret, hasSecret, redactSecrets, askSecret } from './house.mjs';
import { listModels } from './models.mjs';
import * as browse from './browser.mjs';
import { readProfile, saveProfile } from './profile.mjs';
import { notes, chats, editNote, dropNote, dropChat, recall } from './memory.mjs';
import { apiAuthorized } from './bridge-token.mjs';
import { REPO, resolveTheme } from '../../tools/lib/packs.mjs';

let PORT = Number(process.env.TD_PORT ?? 4317);
const TOKEN = process.env.TD_TOKEN || crypto.randomBytes(24).toString('hex');
process.env.TD_TOKEN = TOKEN; process.env.TD_PORT = String(PORT);   // the tool bridge calls back to this port, but with its own per-turn token (bridge-token.mjs), never this one
const DIST = path.join(REPO, 'engine', 'client', 'dist');
const LOCAL_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, ...(process.env.TD_DEV_HOSTS ?? '').split(',').filter(Boolean)]);
const VERSION = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;

// ---------- helpers ----------
const sockets = new Map(); // companyId -> Set<ws>
const emitTo = (id) => (msg) => { for (const ws of sockets.get(id) ?? []) if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
// The page may not be framed (no clickjacking of the sign-off buttons), runs only its own scripts, and talks only to this server and the voice service.
const PAGE_CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: data:; "
  + "connect-src 'self' wss://api.gradium.ai; worker-src 'self' blob:; frame-src 'self' blob: data: about:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'permissions-policy': 'camera=(), geolocation=(), payment=(), usb=()' };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...SAFE }); res.end(JSON.stringify(body)); };
const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
async function body(req, limit = 1e6) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > limit) fail('body too large', 413); }
  try { return s ? JSON.parse(s) : {}; } catch { fail('invalid JSON'); }
}
const trim = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : undefined);
const withoutSecrets = (o) => JSON.parse(JSON.stringify(o ?? {}, (k, v) => (/^(api_key|key|token|secret)$/i.test(k) ? undefined : v)));

/** The sprite sheets a company's map needs: the office paints its own floor and furniture, so it skips the village's sheets. */
function officeAtlas(ctx) {
  const atlas = atlasFor(ctx);
  if (ctx.scenery().kind !== 'office' || !atlas?.sheets) return atlas;
  return { ...atlas, sheets: atlas.sheets.filter((s) => !/^(world|buildings)\b/.test(String(s.image))) };
}

/** Everything the client needs to draw a company. */
function companyView(ctx) {
  ctx = ensureVoices(ctx);                          // a teammate of an older company gets a gender and a voice the first time
  const working = new Set(listThreads(ctx).filter((t) => t.state === 'working' && isWorking(t.id)).map((t) => (t.kind === 'party' ? t.speaker : t.role)).filter(Boolean));
  const k = ctx.packs.byKind;
  const scenery = k.scenery?.scenery ?? {};
  const profile = readProfile(HOME);
  return {
    company: { id: ctx.id, name: ctx.doc.name, about: ctx.doc.about ?? '', slogan: ctx.doc.slogan ?? '', mission: ctx.doc.mission ?? '', brief: ctx.doc.brief ?? '', website: ctx.doc.website ?? '', brand: ctx.doc.brand ?? {}, logo_revision: ctx.doc.logo_file ?? ctx.doc.brand?.logo ?? '', project: (({ path: p, chosen, exists }) => ({ path: p, chosen, exists }))(projectOf(ctx)) },
    profile,
    crew: ctx.crew.map((c) => {
      const b = brainOf(ctx, c.id);
      return { id: c.id, role: c.role, order: c.order, name: c.name, job: c.job, function: c.function, personality: ctx.doc.crew.find((m) => m.id === c.id)?.personality ?? '', look: c.look, home: c.home,
        avatar: c.avatar ?? null, gender: c.gender ?? null, speech: c.speech ?? null, intro: c.intro ?? '', objectives: c.objectives ?? [],
        brain: c.brain ?? null, brain_label: b.provider === 'none' ? null : `${b.label}${b.model ? ' · ' + b.model : ''}`, working: working.has(c.id),
        benches: benchesOf(ctx, c.id) };
    }),
    theme: { palette: ctx.theme.palette ?? {}, buildings: ctx.theme.buildings ?? {}, strings: ctx.theme.strings ?? {} },
    interactions: { reactions: ctx.interactions.reactions ?? {}, chat: ctx.interactions.agent?.chat ?? {} },
    permissions: { answers: k.permissions?.permissions?.answers ?? [], capabilities: Object.fromEntries(Object.entries(k.permissions?.permissions?.capabilities ?? {}).map(([id, c]) => [id, { label: c.label ?? id, risk: c.risk ?? 'medium', seal: c.seal ?? null }])) },
    benches: { base: benchBase(ctx).path, custom: benchBase(ctx).custom },
    parties: listParties(ctx),
    scenery: ctx.scenery(),
    office: { brand: ctx.doc.brand?.colors ?? [], cells: deskCells() },
    art: { scenery, creatures: k.default_art?.default_art?.creatures ?? {}, house_sprites: k.default_art?.default_art?.illustrated_houses ?? [], atlas: officeAtlas(ctx), agent_avatars: (k.default_art?.default_art?.characters?.rows ?? []).filter((r) => r.for === 'agent').map((r) => r.id) },
  };
}
const companyChanged = (id) => emitTo(id)({ type: 'company' });

/** One turn in a chat with one member. */
async function turn(ctx, tid, text, files = [], opts = {}) {
  const emit = emitTo(ctx.id), thread = getThread(ctx, tid);
  try { await runTurn(ctx, tid, text, emit, files, opts); }
  catch (e) { emit({ type: 'thread.event', thread: tid, role: thread.role, kind: thread.kind, party: thread.party, ev: { type: 'turn.error', message: e.message } }); }
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });
const W = (p) => companyCtx(p.id);

route('GET', '/api/boot', () => {
  const k = allPacks().byKind, theme = resolveTheme(k, k.defaults?.defaults?.theme ?? 'default') ?? {};
  return {
    version: VERSION, home: HOME, profile: readProfile(HOME), companies: listCompanies(), detected: detected(),
    templates: Object.values(k.template ?? {}).sort((a, b) => (a.order ?? 9) - (b.order ?? 9)).map((t) => ({ id: t.id, label: t.label, description: t.description, crew: t.crew ?? [], parties: (t.parties ?? []).map((p) => p.name) })),
    theme: { palette: theme.palette ?? {}, companion: theme.companion ?? {}, agent_names: theme.agent_names ?? [] },
    creatures: k.default_art?.default_art?.creatures ?? {},
    agent_avatars: (k.default_art?.default_art?.characters?.rows ?? []).filter((r) => r.for === 'agent').map((r) => r.id),
  };
});
route('POST', '/api/detect', () => detected(true));
route('GET', '/api/detect/add-yourself', () => ({ text: addYourselfMessage() }));
// Claude Code signed out: the chat's "Sign in" button (agents/claude-auth.mjs)
route('GET', '/api/brains/claude/auth', async () => ({ ...(await claudeAuthStatus()), login: claudeLoginState() }));
route('POST', '/api/brains/claude/login', () => startClaudeLogin());
route('POST', '/api/brains/claude/login/code', async ({ req }) => { const b = await body(req); if (!sendClaudeLoginCode(b.code)) fail('no sign-in is waiting for a code', 409); return claudeLoginState(); });
route('GET', '/api/profile', () => readProfile(HOME));
route('PUT', '/api/profile', async ({ req }) => {
  const profile = saveProfile(HOME, await body(req));
  for (const id of sockets.keys()) emitTo(id)({ type: 'profile', profile });
  return profile;
});
route('GET', '/api/art/:sheet', ({ p, res }) => {
  const image = sheetImage(allPacks(), String(p.sheet).replace(/\.png$/, ''));
  if (!image) fail('unknown sheet', 404);
  res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
  res.end(image);
});

// drop a link: read the company's website and let Gemini draft the company (profile, brief, management team). No starter projects.
// Nothing is saved: the client shows the draft, then founds the company with POST /api/companies.
route('POST', '/api/drop', async ({ req }) => {
  const b = await body(req);
  const site = await readSite(b.website);
  const draft = await designCompany(site);
  return { site: { url: site.url, host: site.host, title: site.title, logo: site.logo, image: site.image }, draft };
});

// a drop with progress: POST starts a job (it founds the company when it is done), GET answers where it is
route('POST', '/api/drop/start', async ({ req }) => {
  const b = await body(req);
  return { id: startDrop(b.website, { found: (draft) => foundCompany({ name: draft.name, website: draft.website, about: draft.about, slogan: draft.slogan, mission: draft.mission, brief: draft.brief, language: draft.language, brand: draft.brand, crew: draft.team, projects: [], template: 'blank' }, { wait: true }) }) };
});
route('GET', '/api/drop/:job/logo', ({ p, res }) => {
  const logo = dropLogo(p.job);
  if (!logo) fail('no logo', 404);
  res.writeHead(200, { 'content-type': logo.mime, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
  res.end(logo.bytes);
});
route('GET', '/api/drop/:job', ({ p }) => dropState(p.job) ?? fail('no such drop', 404));

// companies
/** Found a company from its form (or a drop's draft): the folder, the starter projects, and its art graded to the brand. */
async function foundCompany(input, { wait = false } = {}) {
  const { id, starters } = createCompany(input);
  const ctx = companyCtx(id, { fresh: true });
  // grade the office art for the brand now, so it is ready (cached) by the time the office opens; a drop waits for it
  const grade = () => { for (const a of ['office', 'desks', 'chairs']) { try { officeArt(a, ctx.doc.brand?.colors ?? [], { home: HOME }); } catch { /* graded on first view instead */ } } };
  const logo = ctx.doc.brand?.logo ? companyLogo(ctx.doc.brand.logo, { home: HOME }).catch(() => {}) : null;   // and fetch its logo
  if (wait) { grade(); await logo; } else setImmediate(grade);
  for (const x of starters) { try { saveParty(ctx, x, null, { starter: true }); } catch { /* a starter that no longer fits the team is skipped */ } }
  return { id };
}
route('POST', '/api/companies', async ({ req }) => foundCompany(await body(req)));
route('GET', '/api/companies/:id/company', async ({ p }) => companyView(await legacyGenders(W(p))));
// the office art of a company, graded toward its brand colors (office-art.mjs): office (the painted office) or desks
route('GET', '/api/companies/:id/office/:asset', ({ p, res }) => {
  const ctx = W(p), png = officeArt(String(p.asset).replace(/\.png$/, ''), ctx.doc.brand?.colors ?? [], { home: HOME });
  if (!png) fail('unknown office art', 404);
  res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
  res.end(png);
});
// The logo used by Company settings, the lobby sign and the desk screens.
route('GET', '/api/companies/:id/logo', async ({ p, res }) => {
  const logo = await logoForCompany(W(p));
  if (!logo) fail('no logo', 404);
  res.writeHead(200, { 'content-type': logo.mime, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
  res.end(logo.bytes);
});
route('PUT', '/api/companies/:id', async ({ p, req }) => {
  const b = await body(req, 3_000_000), ctx = W(p), profile = cleanProfile(b);   // room for a 2 MB logo encoded as base64
  const folder = b.bench_base === undefined ? undefined : b.bench_base ? checkBench(ctx, String(b.bench_base).trim()) : null;
  const project = b.project === undefined ? undefined : b.project ? checkProject(ctx, String(b.project).trim()) : null;
  const logo = b.logo_upload === undefined ? undefined : saveLogoUpload(ctx, b.logo_upload);
  const next = saveCompany(ctx, (d) => {
    if (trim(b.name, 60)) d.name = trim(b.name, 60);
    Object.assign(d, profile);
    if (logo) d.logo_file = logo;
    if (folder !== undefined) { if (folder) d.benches = { base: folder }; else delete d.benches; }
    if (project !== undefined) { if (project) d.project = project; else delete d.project; }
  });
  companyChanged(p.id);
  return companyView(next);
});

// the team
route('POST', '/api/companies/:id/crew', async ({ p, req }) => {
  const ctx = W(p), b = await body(req);
  const rawFolder = b.bench ? String(b.bench).trim() : '';
  const folder = rawFolder ? checkBench(ctx, rawFolder) : null;
  let added;
  const next = saveCompany(ctx, (d) => {
    const m = cleanMember({ brain: d.crew.find((c) => c.role === 'companion')?.brain, ...b }, new Set(['ceo', ...d.crew.map((c) => c.id)]));
    // an initial folder is an extra workbench the member's chats start on; its own Main bench is never replaced
    if (folder) { const name = path.basename(folder) || 'Folder', id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'folder'; m.benches = [{ id: id === 'main' ? 'folder' : id, name, path: folder }]; m.default_bench = m.benches[0].id; }
    d.crew.push(m); added = m.id;
  });
  companyChanged(p.id);
  return { ...companyView(next), added };
});
route('PUT', '/api/companies/:id/crew/:mid', async ({ p, req }) => {
  const ctx = W(p), b = await body(req);
  if (!ctx.member(p.mid)) fail('unknown teammate', 404);
  const next = saveCompany(ctx, (d) => {
    const m = d.crew.find((x) => x.id === p.mid);
    if (trim(b.name, 40)) m.name = trim(b.name, 40);
    for (const [key, n] of [['job', 40], ['function', 400], ['personality', 200]]) if (b[key] !== undefined) { const v = trim(b[key], n); if (v) m[key] = v; else delete m[key]; }
    if (b.avatar !== undefined) { const v = trim(b.avatar, 40)?.replace(/^portrait_/, ''); if (v) m.avatar = v; else delete m.avatar; }
    if (m.role === 'companion' && ['robot', 'creature', 'person'].includes(b.form)) m.form = b.form;
    if (b.brain) m.brain = { provider: trim(b.brain.provider, 40) || 'none', ...(trim(b.brain.model, 120) ? { model: trim(b.brain.model, 120) } : {}), ...(trim(b.brain.name, 40) ? { name: trim(b.brain.name, 40) } : {}) };
  });
  companyChanged(p.id);
  return companyView(next);
});
// Close a company for good. The CEO has to type its name (the app asks); the team is stopped first, and the folders it worked in are not touched.
route('DELETE', '/api/companies/:id', async ({ p, req }) => {
  const ctx = W(p), b = await body(req, 10_000).catch(() => ({}));
  if (String(b?.confirm ?? '').trim() !== String(ctx.doc.name ?? '').trim()) fail('type the company name to confirm', 400);
  const threads = listThreads(ctx).map((t) => t.id);
  for (const tid of threads) { stopParty(tid); stopTurn(tid); }
  for (let i = 0; i < 40 && threads.some((tid) => isWorking(tid) || partyBusy(tid)); i++) await new Promise((r) => setTimeout(r, 100));
  if (threads.some((tid) => isWorking(tid) || partyBusy(tid))) fail('the team is still working: stop it and try again', 409);
  for (const m of ctx.crew) await browse.close(ctx, m.id).catch(() => {});
  deleteCompany(p.id);
  for (const ws of sockets.get(p.id) ?? []) { try { ws.close(); } catch { /* gone already */ } }
  sockets.delete(p.id);
  return { ok: true };
});
route('DELETE', '/api/companies/:id/crew/:mid', ({ p }) => {
  const ctx = W(p), m = ctx.member(p.mid);
  if (!m) fail('unknown teammate', 404);
  if (m.role === 'companion') fail('the assistant stays');
  if (listParties(ctx).some((x) => x.members.includes(p.mid) && partyChats(ctx, x.id).some((t) => partyBusy(t.id)))) fail(`${m.name} is busy in a project; stop it first`, 409);
  removeFromParties(ctx, p.mid);
  for (const g of listGrants(ctx).filter((x) => x.role === p.mid)) revoke(ctx, g.id);
  const next = saveCompany(ctx, (d) => { d.crew = d.crew.filter((x) => x.id !== p.mid); });
  companyChanged(p.id);
  return companyView(next);
});

// workbenches: the folders a member works in (several; one is the default; each chat starts on one)
const memberOr404 = (ctx, id) => { if (!ctx.member(id)) fail('unknown teammate', 404); };
route('POST', '/api/companies/:id/crew/:mid/benches', async ({ p, req }) => {
  const ctx = W(p), b = await body(req); memberOr404(ctx, p.mid);
  if (!String(b.path ?? '').trim()) fail('pick a folder for the desk');
  if (benchesOf(ctx, p.mid).length >= MAX_BENCHES) fail(`a member can have at most ${MAX_BENCHES} workbenches`);
  const folder = checkBench(ctx, String(b.path).trim());
  const name = trim(b.name, 40) || path.basename(folder);
  const id = newBenchId(ctx, p.mid, name);
  const next = saveCompany(ctx, (d) => { const m = d.crew.find((x) => x.id === p.mid); (m.benches ??= []).push({ id, name, path: folder }); if (b.default) m.default_bench = id; });
  companyChanged(p.id);
  return { ...companyView(next), added: id };
});
route('PUT', '/api/companies/:id/crew/:mid/benches/:bid', async ({ p, req }) => {
  const ctx = W(p), b = await body(req); memberOr404(ctx, p.mid);
  const bench = benchesOf(ctx, p.mid).find((x) => x.id === p.bid);
  if (!bench) fail('unknown workbench', 404);
  const folder = b.path === undefined ? undefined : b.path ? checkBench(ctx, String(b.path).trim()) : null;   // null on the Main bench = back to the default folder
  if (folder === null && p.bid !== 'main') fail('a desk needs a folder');
  const next = saveCompany(ctx, (d) => {
    const m = d.crew.find((x) => x.id === p.mid);
    m.benches ??= [];
    let e = m.benches.find((x) => x.id === p.bid);
    if (!e) { e = { id: p.bid, name: bench.name }; m.benches.unshift(e); }
    if (trim(b.name, 40)) e.name = trim(b.name, 40);
    if (folder) e.path = folder; else if (folder === null) delete e.path;
    if (p.bid === 'main' && !e.path && e.name === 'Main bench') m.benches = m.benches.filter((x) => x !== e);
    if (b.default === true) m.default_bench = p.bid;
  });
  companyChanged(p.id);
  return companyView(next);
});
route('DELETE', '/api/companies/:id/crew/:mid/benches/:bid', ({ p }) => {
  const ctx = W(p); memberOr404(ctx, p.mid);
  if (p.bid === 'main') fail('the Main bench stays');
  if (!benchesOf(ctx, p.mid).some((x) => x.id === p.bid)) fail('unknown workbench', 404);
  const next = saveCompany(ctx, (d) => { const m = d.crew.find((x) => x.id === p.mid); m.benches = (m.benches ?? []).filter((x) => x.id !== p.bid); if (m.default_bench === p.bid) delete m.default_bench; });
  companyChanged(p.id);
  return companyView(next);
});

// the vault in a member's house: secret NAMES only ever leave the server (values go in, never out)
route('GET', '/api/companies/:id/crew/:mid/vault', ({ p }) => { const ctx = W(p); memberOr404(ctx, p.mid); return { secrets: listSecrets(ctx, p.mid), signin: browse.signInState(ctx, p.mid) }; });
route('POST', '/api/companies/:id/crew/:mid/vault/secrets', async ({ p, req }) => {
  const ctx = W(p), b = await body(req); memberOr404(ctx, p.mid);
  const name = setSecret(ctx, p.mid, b.name, b.value);
  return { name, secrets: listSecrets(ctx, p.mid) };
});
route('DELETE', '/api/companies/:id/crew/:mid/vault/secrets/:name', ({ p }) => {
  const ctx = W(p); memberOr404(ctx, p.mid);
  removeSecret(ctx, p.mid, p.name);
  for (const g of listGrants(ctx).filter((x) => x.role === p.mid && x.capability === 'secret.use' && x.scope === p.name)) revoke(ctx, g.id);
  return { secrets: listSecrets(ctx, p.mid) };
});
// a member's memory (memory.mjs): the CEO reads it, corrects a note, and removes notes or chat summaries
route('GET', '/api/companies/:id/crew/:mid/memory', ({ p }) => { const ctx = W(p); memberOr404(ctx, p.mid); return { notes: notes(ctx, p.mid), chats: chats(ctx, p.mid) }; });
route('PUT', '/api/companies/:id/crew/:mid/memory/notes/:nid', async ({ p, req }) => { const ctx = W(p); memberOr404(ctx, p.mid); return { notes: editNote(ctx, p.mid, p.nid, (await body(req)).text) }; });
route('DELETE', '/api/companies/:id/crew/:mid/memory/notes/:nid', ({ p }) => { const ctx = W(p); memberOr404(ctx, p.mid); return { notes: dropNote(ctx, p.mid, p.nid) }; });
route('DELETE', '/api/companies/:id/crew/:mid/memory/chats/:tid', ({ p }) => { const ctx = W(p); memberOr404(ctx, p.mid); return { chats: dropChat(ctx, p.mid, p.tid) }; });
// signing in as a member: the CEO logs in to sites in a real window; the logins go to that member's vault
route('GET', '/api/companies/:id/crew/:mid/signin', ({ p, q }) => { const ctx = W(p); memberOr404(ctx, p.mid); return browse.signInState(ctx, p.mid, q.get('site') ?? ''); });
route('POST', '/api/companies/:id/crew/:mid/signin', async ({ p, req }) => {
  const ctx = W(p), b = await body(req); memberOr404(ctx, p.mid);
  try { return await browse.openSignIn(ctx, p.mid, { url: String(b.url ?? '').trim(), emit: emitTo(p.id) }); } catch (e) { fail(e.message); }
});
route('DELETE', '/api/companies/:id/crew/:mid/signin', async ({ p }) => { const ctx = W(p); memberOr404(ctx, p.mid); return browse.forgetSignIns(ctx, p.mid); });

// brains
route('GET', '/api/companies/:id/settings', ({ p }) => {
  const ctx = W(p);
  return {
    providers: (ctx.doc.providers ?? []).map((q) => ({ ...withoutSecrets(q), api_key_env: looksLikeEnvName(q.api_key_env) ? q.api_key_env : '', has_key: hasKey(ctx, q.name) || (!!q.api_key_env && !looksLikeEnvName(q.api_key_env)) })), detected: detected(),
    catalog: Object.entries(ctx.providers).map(([id, v]) => ({ id, label: v.label, drivers: Object.keys(v.drivers ?? {}), models: v.models ?? {}, presets: v.presets ?? null })),
    storage: { home: fs.realpathSync(HOME), company: fs.realpathSync(ctx.dir) },
  };
});
route('PUT', '/api/companies/:id/settings', async ({ p, req }) => {
  const b = await body(req);
  // a key is an environment variable name, or the key itself (kept apart from the company file, see keys.mjs); it never goes into the company file
  if (Array.isArray(b.providers)) { const ctx = W(p), list = cleanProviders(ctx, b.providers.slice(0, 20)); saveCompany(ctx, (d) => { d.providers = list; }); }
  companyChanged(p.id);
  return { ok: true };
});
route('GET', '/api/companies/:id/models', async ({ p, q }) => {
  const ctx = W(p), id = q.get('provider') ?? '', def = ctx.providers[id];
  if (!def) return { source: 'none', live: false, models: [], tiers: {} };
  const name = q.get('name') || undefined;
  const instance = (ctx.doc.providers ?? []).find((x) => x.id === id && (!name || x.name === name));
  return listModels({ id, def, instance: instance && { ...instance, api_key: keyFor(ctx, instance).key ?? undefined }, current: [q.get('current')].filter(Boolean) });
});

// chats (threads)
route('GET', '/api/companies/:id/threads', ({ p, q }) => listThreads(W(p), q.get('role'), q.get('kind')));
route('POST', '/api/companies/:id/threads', async ({ p, req }) => {
  const ctx = W(p), { role, title, bench } = await body(req);
  if (!ctx.member(role)) fail('unknown teammate');
  // a chat starts on one desk and stays there (the member's default unless another is picked)
  if (bench && !benchesOf(ctx, role).some((x) => x.id === bench)) fail('unknown workbench');
  return createThread(ctx, { role, kind: 'chat', title: trim(title, 80) || null, bench: benchOf(ctx, role, bench).id });
});
// the active workbench of a chat: picked on the new chat page, locked once the chat has begun (its CLI session belongs to that folder)
route('PUT', '/api/companies/:id/threads/:tid', async ({ p, req }) => {
  const { bench } = await body(req), ctx = W(p), t = getThread(ctx, p.tid);
  if (t.kind !== 'chat') fail('only a chat has a desk');
  if (!benchesOf(ctx, t.role).some((x) => x.id === bench)) fail('unknown workbench');
  if (readEvents(ctx, p.tid).some((e) => e.type === 'ceo.message')) fail('this chat has begun, so its desk stays');
  return updateThread(ctx, p.tid, { bench });
});
route('GET', '/api/companies/:id/threads/:tid', ({ p }) => { const ctx = W(p); return { thread: getThread(ctx, p.tid), events: readEvents(ctx, p.tid) }; });
const chatUploads = new Map();
route('DELETE', '/api/companies/:id/threads/:tid', ({ p }) => {
  const ctx = W(p);
  if (partyBusy(p.tid) || isWorking(p.tid)) fail('Stop this chat before deleting it.', 409);
  if (chatUploads.has(p.tid)) fail('Wait for uploads to finish before deleting this chat.', 409);
  deleteThread(ctx, p.tid);
  emitTo(p.id)({ type: 'thread.deleted', thread: p.tid });
  return { ok: true };
});
route('POST', '/api/companies/:id/threads/:tid/messages', async ({ p, req }) => {
  const { text, attachments, voice } = await body(req);
  const ctx = W(p), thread = getThread(ctx, p.tid);
  if (isWorking(p.tid) || partyBusy(p.tid)) fail(thread.kind === 'party' ? 'the project is still working' : 'this teammate is still working', 409);
  const msg = String(text ?? '').trim(), files = resolveAttachments(ctx, p.tid, attachments);
  if (!msg && !files.length) fail('empty message');
  if (msg.length > 20000) fail('message too long', 413);
  if (thread.kind === 'party') void runParty(ctx, p.tid, msg, files, emitTo(p.id), { voice: voice === true }).catch((e) => emitTo(p.id)({ type: 'thread.event', thread: p.tid, role: thread.speaker, kind: thread.kind, party: thread.party, ev: { type: 'turn.error', message: e.message } }));
  else void turn(ctx, p.tid, msg, files, { voice: voice === true });
  return { ok: true };
});
/** The CEO speaks while the team is still answering: they are cut off (talking over someone), then the new words are heard. */
async function interruptBusy(tid) {
  if (!(isWorking(tid) || partyBusy(tid))) return;
  stopParty(tid); stopTurn(tid);
  for (let i = 0; i < 40 && (isWorking(tid) || partyBusy(tid)); i++) await new Promise((r) => setTimeout(r, 100));
  if (isWorking(tid) || partyBusy(tid)) fail('the team is still answering', 409);
}
// talking with the team out loud (voice.mjs): a token for a speech socket, and the all-hands room
route('GET', '/api/voice/token', async () => speechToken());
route('GET', '/api/companies/:id/allhands', ({ p }) => {
  const ctx = W(p), had = listParties(ctx).some((x) => x.all_hands);
  const { party, thread } = ensureAllHands(ctx);
  if (!had) companyChanged(p.id);                                  // the room is new: everyone's company view gets it
  return { party: party.id, thread: thread.id, members: party.members };
});
// Everything said out loud goes through the mediator (mediator.mjs): a person (a NEW chat in their conversations), the team (the
// all-hands room; nobody gathers), or a move for the team. `pinned` is a call started from a teammate's panel.
const voiceSessions = new Map();                    // company id -> { target, thread, at }: the person the CEO is talking with now
route('POST', '/api/companies/:id/voice/say', async ({ p, req }) => {
  const ctx = W(p), b = await body(req), msg = String(b.text ?? '').trim();
  if (!msg) fail('nothing was said');
  if (msg.length > 2000) fail('too long', 413);
  const hadRoom = listParties(ctx).some((x) => x.all_hands);
  const { party, thread: room } = ensureAllHands(ctx), members = party.members, now = Date.now();
  if (!hadRoom) companyChanged(p.id);
  let s = voiceSessions.get(ctx.id);
  if (s && now - s.at > IDLE_MS) s = undefined;                                        // the talk went quiet: it is over
  const pinned = typeof b.pinned === 'string' && members.includes(b.pinned) ? b.pinned : null;
  if (pinned && s?.target !== pinned) s = { target: pinned, thread: null, at: now };
  const recent = lastLines(ctx, readEvents(ctx, s?.thread ?? room.id));
  const near = b.near === null ? null : typeof b.near === 'string' ? b.near : undefined;       // the big talk button says who the CEO stands next to (null: nobody)
  const d = await mediate(ctx, msg, members, { target: s?.target ?? null, recent, ...(pinned ? {} : { near }) });
  if (d.action) { const lang = ACK[cleanLanguage(ctx.doc.language)] ?? ACK.en; if (s) { s.at = now; voiceSessions.set(ctx.id, s); } const one = d.action.who?.length === 1;                                            // one person was asked: they answer for themselves, in the singular
    return { mode: 'action', action: d.action, ack: (one && lang[`${d.action.type}1`]) || lang[d.action.type], by: d.action.who?.[0] ?? null, via: d.via }; }
  if (d.mode === 'person') {
    const who = d.who[0]; let newChat = false;
    if (!s || s.target !== who || !s.thread) {
      // one voice chat per person per day: today's is picked up again, else a new one is made
      const today = new Date().toDateString();
      const t = listThreads(ctx, who, 'chat').find((x) => /^Voice chat/.test(x.title ?? '') && new Date(x.created_at).toDateString() === today)
        ?? createThread(ctx, { role: who, kind: 'chat', title: `Voice chat · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` });
      s = { target: who, thread: t.id, at: now }; newChat = true;                          // (the chat shown is the one the talk goes to)
    }
    s.at = now;
    await interruptBusy(s.thread);
    void turn(ctx, s.thread, msg, [], { voice: true });
    if (d.end) voiceSessions.delete(ctx.id); else voiceSessions.set(ctx.id, s);        // goodbye: it resets, the next talk is a new chat
    emitTo(p.id)({ type: 'thread.event', thread: s.thread, role: who, kind: 'chat', ev: { type: 'voice.chat', newChat } });
    return { mode: 'person', who: [who], thread: s.thread, newChat, end: d.end, via: d.via };
  }
  voiceSessions.delete(ctx.id);                                                         // turning to the team ends a talk with one person
  const speakers = d.who.length ? d.who : await whoAnswers(ctx, msg, members, {});
  await interruptBusy(room.id);
  void runParty(ctx, room.id, msg, [], emitTo(p.id), { voice: true, speakers }).catch((e) => emitTo(p.id)({ type: 'thread.event', thread: room.id, role: speakers[0], kind: 'party', party: party.id, ev: { type: 'turn.error', message: e.message } }));
  return { mode: 'team', who: speakers, thread: room.id, party: party.id, via: d.via };
});
// The first day: each teammate's introduction is also written into the all-hands chat (once), as they say it out loud.
route('POST', '/api/companies/:id/allhands/intro', async ({ p, req }) => {
  const b = await body(req), ctx = W(p), role = String(b.role ?? ''), m = ctx.member(role);
  if (!m || m.role !== 'agent' || !String(m.intro ?? '').trim()) return { ok: false };
  const had = listParties(ctx).some((x) => x.all_hands), { party, thread } = ensureAllHands(ctx);
  if (!had) companyChanged(p.id);
  if (!readEvents(ctx, thread.id).some((e) => e.type === 'agent.text' && e.role === role && e.meta?.intro)) {
    appendEvent(ctx, thread.id, { type: 'agent.text', role, text: String(m.intro).trim(), meta: { intro: true }, steps: [] });
    emitTo(p.id)({ type: 'thread.event', thread: thread.id, role, kind: 'party', party: party.id, ev: { type: 'intro', role } });
  }
  return { ok: true };
});
route('POST', '/api/companies/:id/voice/end', ({ p }) => { voiceSessions.delete(p.id); return { ok: true }; });
route('POST', '/api/companies/:id/threads/:tid/stop', ({ p }) => { stopParty(p.tid); stopTurn(p.tid); return { ok: true }; });
async function sendFile(res, file, download = false) {
  res.writeHead(200, { 'content-type': file.type, 'content-disposition': `${download || !file.type.startsWith('image/') ? 'attachment' : 'inline'}; filename="attachment"; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" });
  if (file.kind === 'reference') return pipeline(fs.createReadStream(file.path), res);
  res.end(file.data ?? fs.readFileSync(file.path));
}
route('POST', '/api/companies/:id/threads/:tid/references', async ({ p, req }) => {
  const { paths } = await body(req), ctx = W(p);
  getThread(ctx, p.tid);
  return addReferences(ctx, p.tid, paths);
});
route('POST', '/api/companies/:id/threads/:tid/attachments', async ({ p, req }) => {
  const ctx = W(p); getThread(ctx, p.tid);
  let name; try { name = decodeURIComponent(req.headers['x-file-name'] ?? 'attachment'); } catch { fail('Invalid file name'); }
  chatUploads.set(p.tid, (chatUploads.get(p.tid) ?? 0) + 1);
  try { return await saveAttachmentStream(ctx, p.tid, name, req); }
  finally {
    const remaining = chatUploads.get(p.tid) - 1;
    if (remaining) chatUploads.set(p.tid, remaining);
    else chatUploads.delete(p.tid);
  }
});
route('GET', '/api/companies/:id/threads/:tid/attachments/:aid', ({ p, q, res }) => sendFile(res, getAttachment(W(p), p.tid, p.aid), q.has('download')));
route('POST', '/api/companies/:id/threads/:tid/file-access', async ({ p, req }) => allowReplyFile(W(p), p.tid, (await body(req)).path));
route('GET', '/api/companies/:id/threads/:tid/file', ({ p, q, res }) => sendFile(res, replyFile(W(p), p.tid, q.get('path')), q.has('download')));

// signoffs
// every request for access still waiting for the CEO, across all threads: the team walks over and asks in a balloon
route('GET', '/api/companies/:id/signoffs/open', ({ p }) => {
  const ctx = W(p);
  return listThreads(ctx).flatMap((t) => openSignoffs(ctx, t.id).map((w) => ({ id: w.id, thread: t.id, role: w.role, capability: w.capability, scope: w.scope, why: w.why ?? '', risk: w.risk, signin: !!w.signin, at: w.at })));
});
route('POST', '/api/companies/:id/threads/:tid/signoffs/:wid', async ({ p, req }) => {
  const ctx = W(p), emit = emitTo(p.id), b = await body(req);
  const thread = getThread(ctx, p.tid);
  const events = readEvents(ctx, p.tid), ask = events.find((e) => e.type === 'signoff.request' && e.id === p.wid);
  if (!ask) fail('unknown request', 404);
  if (events.some((e) => e.type === 'signoff.answered' && e.id === p.wid)) fail('already answered', 409);
  if (!(ctx.packs.byKind.permissions?.permissions?.answers ?? []).some((a) => a.id === b.answer)) fail('unknown answer');
  if (b.answer === 'always' && ctx.packs.byKind.permissions?.permissions?.capabilities?.[ask.capability]?.seal === 'every_time') fail('this kind of signoff is never given for good; allow it once or for this session');
  let scope = ask.scope;
  if (b.answer === 'deny') { deny(ctx, { role: ask.role, capability: ask.capability, scope }); }
  else {
    scope = checkScope(ctx, ask.capability, b.scope ?? ask.scope);
    // a secret the member asked for is pasted into the card; it goes straight into their vault, never into the thread
    if (ask.capability === 'secret.use' && b.value) setSecret(ctx, ask.role, scope, b.value);
    if (ask.capability === 'secret.use' && !hasSecret(ctx, ask.role, scope)) fail(`paste the value of ${scope} first`);
    if (ask.signin && !browse.signedInTo(ctx, ask.role, scope)) fail(`sign in to ${scope} first, then allow`);
    if (!holds(ctx, ask.role, ask.capability, scope)) grant(ctx, { role: ask.role, capability: ask.capability, scope: ask.capability.startsWith('fs.') ? `${scope}/**` : scope, answer: b.answer });
  }
  const ev = appendEvent(ctx, p.tid, { type: 'signoff.answered', id: p.wid, role: ask.role, answer: b.answer, scope });
  emit({ type: 'thread.event', thread: p.tid, role: ask.role, kind: thread.kind, party: thread.party, ev });
  // pick the work back up once the member is idle (the CEO may answer while their last turn is still ending) and no
  // other request of theirs is waiting: a project room carries on, a chat continues on request
  const resume = thread.kind === 'party' ? b.continue !== false : b.answer !== 'deny' && b.continue !== false;
  if (resume) void (async () => {
    for (let i = 0; i < 600 && (isWorking(p.tid) || partyBusy(p.tid)); i++) await new Promise((r) => setTimeout(r, 500));
    if (isWorking(p.tid) || partyBusy(p.tid) || openSignoffs(ctx, p.tid).some((w) => w.role === ask.role)) return;
    if (thread.kind === 'party') await resumeParty(ctx, p.tid, ask.role, emit);
    else {
      await turn(ctx, p.tid, accessMessage(ctx, p.tid, ask.role));
    }
  })().catch(() => {});
  return { ok: true, scope };
});
route('GET', '/api/companies/:id/grants', ({ p }) => listGrants(W(p)));
route('DELETE', '/api/companies/:id/grants/:gid', ({ p }) => { revoke(W(p), p.gid); return { ok: true }; });

// folder picker. The two /api/fs routes work before a company exists (choosing the shared drive while founding one).
const noCompany = () => ({ packs: allPacks(), dir: path.join(HOME, 'companies', '_new') });
route('GET', '/api/fs/native', () => ({ native: browseConfig(noCompany()).native_dialog !== false ? nativeDialog()?.label ?? null : null }));
route('POST', '/api/fs/pick', async ({ req }) => {
  const b = await body(req), chosen = await pickNative(b.prompt, b.start);
  if (!chosen) return { path: null };
  try { return { path: checkFolder(noCompany(), 'fs.write', chosen) }; } catch (e) { fail(e.message); }
});
route('GET', '/api/companies/:id/fs/browse', ({ p, q }) => browseFolder(W(p), { dir: q.get('path') ?? '', capability: q.get('capability') ?? 'fs.write' }));
route('GET', '/api/companies/:id/fs/native', ({ p }) => ({ native: browseConfig(W(p)).native_dialog !== false ? nativeDialog()?.label ?? null : null }));
route('POST', '/api/companies/:id/fs/pick', async ({ p, req }) => {
  const ctx = W(p), b = await body(req), chosen = await pickNative(b.prompt, b.start);
  if (!chosen) return { path: null };
  try { return { path: checkFolder(ctx, b.capability === 'fs.read' ? 'fs.read' : 'fs.write', chosen) }; } catch (e) { fail(e.message); }
});

// the team browser: the latest frame (for a panel opened later), interactive in-app takeover, and the tool bridge
route('GET', '/api/companies/:id/browser/:role', ({ p }) => browse.latest(W(p), p.role) ?? {});
route('DELETE', '/api/companies/:id/browser/:role', async ({ p }) => { await browse.close(W(p), p.role); return { ok: true }; });
route('POST', '/api/companies/:id/browser/:role/interactive', async ({ p, req }) => {
  const ctx = W(p), b = await body(req); memberOr404(ctx, p.role);
  try { return await browse.openInteractive(ctx, p.role, { url: String(b.url ?? '').trim(), signed: !!b.signed, emit: emitTo(p.id) }); } catch (e) { fail(e.message); }
});
route('POST', '/api/companies/:id/browser/:role/interact', async ({ p, req }) => {
  const ctx = W(p), b = await body(req); memberOr404(ctx, p.role);
  try { return await browse.interact(ctx, p.role, b); } catch (e) { fail(e.message); }
});
route('DELETE', '/api/companies/:id/browser/:role/interactive', async ({ p }) => {
  const ctx = W(p); memberOr404(ctx, p.role);
  return browse.closeInteractive(ctx, p.role, { emit: emitTo(p.id) });
});
route('POST', '/api/companies/:id/browser/:role/:tool', async ({ p, q, req }) => {
  const ctx = W(p), emit = emitTo(p.id);
  if (!ctx.member(p.role)) fail('unknown teammate', 404);
  const thread = q.get('thread') ? (() => { try { return getThread(ctx, q.get('thread')); } catch { return null; } })() : null;
  // a site without a sign-off becomes a sign-off card in the member's thread right away (the brain is waiting on this call)
  const onRequest = (a) => { if (thread) requestAccess(ctx, thread, p.role, [a], (ev) => emit({ type: 'thread.event', thread: thread.id, role: p.role, kind: thread.kind, party: thread.party, ev })); };
  if (p.tool === 'recall') { try { return { ok: true, output: recall(ctx, p.role, await body(req), thread?.id) }; } catch (e) { return { ok: false, output: `error: ${e.message}` }; } }
  if (p.tool === 'web_research') { try { return { ok: true, output: await webResearch(ctx, p.role, await body(req)) }; } catch (e) { return { ok: false, output: `error: ${e.message}` }; } }
  if (p.tool === 'secret_ask') { try { return { ok: true, output: askSecret(ctx, p.role, await body(req), onRequest) }; } catch (e) { return { ok: false, output: `error: ${e.message}` }; } }
  try {
    const res = await browse.callTool(ctx, p.role, p.tool, await body(req), { emit, onRequest });
    const output = typeof res === 'object' && res !== null && 'output' in res ? res.output : res;
    const images = typeof res === 'object' && res !== null ? (res.images ?? (res.image ? [res.image] : undefined)) : undefined;
    if (thread && res?.post && images?.length) {
      for (const img of images) {
        if (img.data) {
          try {
            const data = Buffer.from(img.data, 'base64');
            const att = saveAttachment(ctx, thread.id, `screenshot-${Date.now()}.jpg`, data);
            emit({ type: 'thread.event', thread: thread.id, role: p.role, kind: thread.kind, party: thread.party, ev: { type: 'tool_result', name: p.tool, ok: true, output, attachments: publicFiles([att]) } });
          } catch {}
        }
      }
    }
    return { ok: true, output: redactSecrets(ctx, p.role, output), ...(images ? { images, image: images[0] } : {}) };
  }
  catch (e) { return { ok: false, output: `error: ${e.message}` }; }
});

// parties: a name, a goal and members; their chats are shared rooms (see parties.mjs)
route('GET', '/api/companies/:id/parties', ({ p }) => listParties(W(p)));
route('POST', '/api/companies/:id/parties', async ({ p, req }) => {
  const ctx = W(p), party = saveParty(ctx, await body(req));
  companyChanged(p.id);
  return { ...companyView(companyCtx(p.id, { fresh: true })), added: party.id };
});
route('PUT', '/api/companies/:id/parties/:pid', async ({ p, req }) => { const ctx = W(p); saveParty(ctx, await body(req), p.pid); companyChanged(p.id); return companyView(companyCtx(p.id, { fresh: true })); });
route('DELETE', '/api/companies/:id/parties/:pid', ({ p }) => { const ctx = W(p); deleteParty(ctx, p.pid); companyChanged(p.id); return companyView(companyCtx(p.id, { fresh: true })); });
route('POST', '/api/companies/:id/parties/:pid/shared/open', ({ p }) => { const ctx = W(p); getParty(ctx, p.pid); return { ok: true, path: openShared(ctx, p.pid) }; });   // the project's shared folder in the file manager
route('GET', '/api/companies/:id/parties/:pid/chats', ({ p }) => { const ctx = W(p); getParty(ctx, p.pid); return partyChats(ctx, p.pid); });
route('POST', '/api/companies/:id/parties/:pid/chats', async ({ p, req }) => createPartyChat(W(p), p.pid, (await body(req)).title));

// ---------- server ----------
function serveStatic(req, res) {
  if (!fs.existsSync(DIST)) { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('Client not built. Run "npm run dev" (development) or "npm run build".'); }
  // the request path is cleaned from the root ("/../../x" becomes "/x"), so it can never leave the built client
  const url = path.posix.normalize('/' + decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\0/g, ''));
  let file = path.join(DIST, url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  const ext = path.extname(file);
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json' }[ext] ?? 'application/octet-stream';
  let data = fs.readFileSync(file);
  if (ext === '.html') data = Buffer.from(String(data).replace('</head>', `<meta name="td-token" content="${TOKEN}"></head>`));
  res.writeHead(200, { 'content-type': type, ...SAFE, ...(ext === '.html' ? { 'content-security-policy': PAGE_CSP, 'x-frame-options': 'DENY', 'cache-control': 'no-store' } : {}) });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    if (!LOCAL_HOSTS.has(req.headers.host ?? '')) return json(res, 403, { error: 'host not allowed' });
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res);
    if (!apiAuthorized(req.headers['x-td-token'], TOKEN, req.method, url)) return json(res, 401, { error: 'missing or wrong token' });      // the launch token, or a tool bridge's own token for its own call
    for (const r of routes) {
      const m = r.method === req.method && url.pathname.match(r.re);
      if (m) { const data = await r.fn({ req, res, p: m.groups ?? {}, q: url.searchParams }); if (!res.writableEnded) json(res, 200, data); return; }
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    if (res.headersSent) { res.destroy?.(); return; }
    json(res, e.status ?? 500, { error: e.message, ...(e.code ? { code: e.code, path: e.path } : {}) });
    if (!e.status) console.error(e);
  }
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const id = url.searchParams.get('company');
  if (url.pathname !== '/ws' || url.searchParams.get('t') !== TOKEN || !LOCAL_HOSTS.has(req.headers.host ?? '') || !id) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (!sockets.has(id)) sockets.set(id, new Set());
    sockets.get(id).add(ws);
    ws.on('close', () => sockets.get(id)?.delete(ws));
  });
});

// bring every company on disk to the current data format (a backup of company.yaml is kept first); newer companies stay untouched
for (const r of migrateCompanies()) {
  if (r.status === 'migrated') console.log(`company ${r.id}: data format ${r.from} -> ${r.to} (${r.steps.join(', ')}); backup ${r.backup}`);
  else if (r.status === 'newer') console.warn(`company ${r.id}: saved by a newer TeamDrop (data format ${r.schema}); left untouched, update TeamDrop to open it`);
  else console.warn(`company ${r.id}: could not check its data format: ${r.error}`);
}

// a key typed where the variable name goes is moved into the key store (and scrubbed from the chats)
for (const { id } of listCompanies()) { try { const n = adoptLegacyKeys(companyCtx(id), saveCompany); if (n) console.log(`company ${id}: ${n} API key(s) moved out of the company file into the key store`); } catch (e) { console.warn(`company ${id}: could not check API keys: ${e.message}`); } }

server.listen(PORT, '127.0.0.1', () => {
  PORT = server.address?.()?.port ?? PORT;
  process.env.TD_PORT = String(PORT);
  LOCAL_HOSTS.add(`127.0.0.1:${PORT}`); LOCAL_HOSTS.add(`localhost:${PORT}`);
  console.log(`TeamDrop server on http://127.0.0.1:${PORT}  (home: ${HOME})`);
  if (!process.env.TD_TOKEN) console.log(`Open http://127.0.0.1:${PORT}/`);
});
