// A company: one folder in <home>/companies/<id>/ with company.yaml (name, what it is for, the team, settings), plus the
// files the engine keeps beside it (grants.yaml, threads/, parties/, saves/, workbenches/, houses/). The context below is what
// every other module reads: packs, the company document, the team as plain member views, and the map plan.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import spawn from 'cross-spawn';
import YAML from 'yaml';
import { loadPacks, packRoots, homeDir, readYaml, REPO, resolveTheme } from '../../tools/lib/packs.mjs';
import { newSeed } from '../../tools/lib/scenery.mjs';
import { officePlan } from './office.mjs';
import { addCliDirs } from '../../tools/lib/cli-path.mjs';
import { checkProject } from './benches.mjs';
import { DATA_SCHEMA, isNewer, migrateDoc, newerMessage, schemaOf } from './schema.mjs';
import { agentRows, cleanGender, cleanLanguage, genderOf, pickVoices } from './voices.mjs';

const core = loadPacks([path.join(REPO, 'packs', 'core')]);
addCliDirs(core.byKind.providers?.providers?.bin_dirs);
export const HOME = process.env.TEAMDROP_HOME ? path.resolve(process.env.TEAMDROP_HOME) : homeDir(core.byKind.defaults?.defaults);
const companiesDir = () => path.join(HOME, 'companies');
export const allPacks = () => loadPacks(packRoots(HOME));

const bad = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

/**
 * The company profile, cleaned: what it does (`about`), its slogan, mission and website, and its brand (colors, voice,
 * logo). Only the fields given are returned, so a partial update leaves the others alone; an empty string clears one.
 */
export function cleanProfile(input = {}) {
  const out = {};
  const url = (v) => { const s = str(v, 300); if (!s) return ''; const u = /^https?:\/\//i.test(s) ? s : `https://${s}`; try { const p = new URL(u); return /^https?:$/.test(p.protocol) && p.hostname.includes('.') ? p.href : bad(`not a website: ${s}`); } catch { return bad(`not a website: ${s}`); } };
  if (input.about !== undefined) out.about = str(input.about, 400);
  if (input.slogan !== undefined) out.slogan = str(input.slogan, 120);
  if (input.mission !== undefined) out.mission = str(input.mission, 400);
  if (input.brief !== undefined) out.brief = str(input.brief, 6000);          // the business brief: markdown every teammate reads
  if (input.website !== undefined) out.website = url(input.website);
  if (input.brand !== undefined) {
    const b = input.brand ?? {}, brand = {};
    const colors = (Array.isArray(b.colors) ? b.colors : []).map((c) => String(c).trim().toLowerCase()).filter((c) => /^#[0-9a-f]{6}$/.test(c));
    if (colors.length) brand.colors = [...new Set(colors)].slice(0, 6);
    if (str(b.voice, 200)) brand.voice = str(b.voice, 200);
    if (b.logo) brand.logo = url(b.logo);
    out.brand = brand;
  }
  return out;
}
export const slug = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// ---------- providers on this machine ----------
let detectedCache = null;
/** Agent CLIs found on this machine (providers.yaml > drivers.<driver>.detect). Cached; `force` probes again. */
export function detected(force = false) {
  if (detectedCache && !force) return detectedCache;
  const pack = allPacks().byKind.providers?.providers ?? {};
  addCliDirs(pack.bin_dirs);
  detectedCache = [];
  for (const [id, p] of Object.entries(pack.providers ?? {})) {
    const probe = Object.values(p.drivers ?? {}).find((d) => d?.detect)?.detect;
    if (!probe) continue;
    const r = spawn.sync(String(probe[0]), probe.slice(1).map(String), { encoding: 'utf8', timeout: 5000 });
    if (r.status === 0) detectedCache.push({ id, label: p.label, version: String(r.stdout || r.stderr).trim().split('\n')[0] });
  }
  return detectedCache;
}

/** The message the CEO copies to an AI that was not found, so it can add itself in a user pack (providers.yaml > add_yourself). */
export function addYourselfMessage() {
  const pack = allPacks().byKind.providers?.providers ?? {};
  const platform = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[process.platform] ?? process.platform;
  const known = Object.entries(pack.providers ?? {}).filter(([, p]) => p.drivers?.cli?.detect)
    .map(([id, p]) => `${id}: ${p.label}, looks for "${p.drivers.cli.detect[0]}"${p.models?.source === 'command' ? ` and lists models with models.command ${JSON.stringify(p.models.command)}` : ''}`).join('; ');
  const vars = { platform, packs_dir: path.join(HOME, 'packs').split(path.sep).join('/'), found: detected().map((d) => d.label).join(', ') || 'none', known };
  return String(pack.add_yourself ?? '').replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? all);
}

// ---------- listing and loading ----------
export function listCompanies() {
  if (!fs.existsSync(companiesDir())) return [];
  return fs.readdirSync(companiesDir()).filter((id) => fs.existsSync(path.join(companiesDir(), id, 'company.yaml'))).map((id) => {
    const w = readYaml(path.join(companiesDir(), id, 'company.yaml'));
    return { id, name: w.name, about: w.about, slogan: w.slogan ?? '', created_at: w.created_at, ...(isNewer(w) ? { newer: true } : {}) };
  }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/** The plain view of one teammate that every module uses. */
function memberView(m, order, packs, theme, doc) {
  const role = m.role === 'companion' ? 'companion' : 'agent';
  const def = packs.byKind.role?.[role] ?? {};
  return {
    id: m.id, role, order,
    name: m.name || (role === 'companion' ? theme.companion?.name : null) || m.id,
    job: m.job || def.job || '',
    function: m.function || '',
    objectives: Array.isArray(m.objectives) ? m.objectives : [],
    gender: m.gender ?? null, speech: m.voice ?? null, intro: m.intro ?? '',
    avatar: m.avatar ? String(m.avatar).replace(/^portrait_/, '') : null,
    voice: m.personality || (role === 'companion' ? theme.companion?.voice_style : theme.agent_voice) || 'a friendly voice',
    look: role === 'companion' ? { form: m.form ?? theme.companion?.form ?? 'person', species: m.species ?? theme.companion?.species ?? 'helper' } : null,
    brain: m.brain ?? null,
    benches: m.benches ?? [], default_bench: m.default_bench ?? 'main',
    prompt: def.prompt ?? 'You are {name}.',
    model_tier: def.model_tier,                          // the role pack's own tier, if it names one (brainOf picks the default)
    home: m.home ?? `${m.name ?? m.id}'s desk`,
    company: doc.name,
  };
}

const cache = new Map();
export function companyCtx(id, { fresh = false } = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(String(id))) bad('bad company id');
  const dir = path.join(companiesDir(), id);
  if (!fs.existsSync(path.join(dir, 'company.yaml'))) bad('company not found', 404);
  if (!fresh && cache.has(id)) return cache.get(id);
  const packs = loadPacks(packRoots(HOME, dir));
  let doc = readYaml(path.join(dir, 'company.yaml'));
  if (isNewer(doc)) bad(newerMessage(doc), 409);       // never read or change data from a newer TeamDrop
  if (doc.schema !== DATA_SCHEMA) { migrateOne(id); doc = readYaml(path.join(dir, 'company.yaml')); }   // a company copied in while the app runs
  const theme = resolveTheme(packs.byKind, doc.theme ?? packs.byKind.defaults?.defaults?.theme ?? 'default') ?? {};
  const crew = (doc.crew ?? []).map((m, i) => memberView(m, i, packs, theme, doc));
  const ctx = {
    home: HOME, id, dir, packs, doc, theme, crew,
    interactions: packs.byKind.interactions?.interactions ?? {},
    providers: packs.byKind.providers?.providers?.providers ?? {},
    member: (mid) => crew.find((c) => c.id === mid) ?? null,
    companionId: crew.find((c) => c.role === 'companion')?.id ?? null,
  };
  ctx.scenery = () => (ctx._plan ??= planOf(ctx));
  cache.set(id, ctx);
  return ctx;
}

/** Delete a company for good: everything TeamDrop keeps for it (its file, chats, memory, keys, sign-ins). The folders it worked in are the CEO's and stay. */
export function deleteCompany(id) {
  companyCtx(id);                                                     // checks the id and that it exists
  const dir = path.resolve(companiesDir(), id);
  if (path.dirname(dir) !== path.resolve(companiesDir())) bad('bad company id');
  fs.rmSync(dir, { recursive: true, force: true });
  cache.delete(id);
}

/** Edit company.yaml through a function, then reload the context. */
export function saveCompany(ctx, mutate) {
  const file = path.join(ctx.dir, 'company.yaml');
  const doc = readYaml(file);
  mutate(doc);
  writeDoc(ctx.dir, doc);
  cache.delete(ctx.id);
  return companyCtx(ctx.id);
}
/** company.yaml is written to a temporary file and renamed, so a crash or a full disk never leaves half a file. */
const writeDoc = (dir, doc) => {
  const file = path.join(dir, 'company.yaml'), tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `# An TeamDrop company. Edit freely while the game is closed.\n${YAML.stringify(doc)}`);
  fs.renameSync(tmp, file);
};

/**
 * Bring one company up to the current data format: its company.yaml is copied to <company>/backups/ first, then migrated.
 * A company from a newer TeamDrop is left exactly as it is. Returns what happened.
 */
function migrateOne(id) {
  const dir = path.join(companiesDir(), id), file = path.join(dir, 'company.yaml');
  const doc = readYaml(file);
  if (isNewer(doc)) return { id, status: 'newer', schema: schemaOf(doc) };
  if (doc.schema === DATA_SCHEMA) return { id, status: 'current' };
  const from = schemaOf(doc), steps = migrateDoc(doc);
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  const backup = path.join(dir, 'backups', `company-schema${from}-${new Date().toISOString().replace(/[:.]/g, '-')}.yaml`);
  fs.copyFileSync(file, backup);
  writeDoc(dir, doc);
  return { id, status: 'migrated', from, to: DATA_SCHEMA, steps: steps.map((m) => m.note), backup };
}

/** Run at start-up: every company on disk, once. A company that cannot be migrated is reported and left alone. */
export function migrateCompanies() {
  if (!fs.existsSync(companiesDir())) return [];
  return fs.readdirSync(companiesDir()).filter((id) => fs.existsSync(path.join(companiesDir(), id, 'company.yaml'))).map((id) => {
    try { return migrateOne(id); } catch (e) { return { id, status: 'error', error: e.message }; }
  }).filter((r) => r.status !== 'current');
}

/** The map: the office, with a desk for every teammate (engine/server/office.mjs). */
function planOf(ctx) {
  return officePlan({ agents: ctx.crew.filter((c) => c.role !== 'companion').length, seed: ctx.doc.seed ?? ctx.id });
}

// ---------- the team ----------
/** The harness a new team thinks with when none was picked: Antigravity (Gemini) if it is installed, else the first one found. */
export function defaultBrain(found = detected()) {
  const pick = found.find((d) => d.id === 'antigravity') ?? found[0];
  return { provider: pick?.id ?? 'none' };
}
const BRAIN = (b) => (b && typeof b === 'object' ? { provider: str(b.provider, 40) || 'none', ...(str(b.model, 120) ? { model: str(b.model, 120) } : {}), ...(str(b.name, 40) ? { name: str(b.name, 40) } : {}) } : undefined);
/** A clean teammate from client input (name, job, description, personality, brain, folder). */
export function cleanMember(input, taken, role = 'agent') {
  const name = str(input.name, 40);
  if (!name) bad('a teammate needs a name');
  let id = slug(name) || role, n = 1;
  while (taken.has(id)) id = `${slug(name) || role}-${++n}`;
  taken.add(id);
  const m = { id, role, name };
  if (str(input.job, 40)) m.job = str(input.job, 40);
  if (str(input.function, 400)) m.function = str(input.function, 400);
  if (str(input.personality, 200)) m.personality = str(input.personality, 200);
  const gender = cleanGender(input.gender); if (gender) m.gender = gender;
  if (str(input.intro, 300)) m.intro = str(input.intro, 300);
  if (input.voice && typeof input.voice === 'object' && /^[\w-]{6,40}$/.test(String(input.voice.id ?? ''))) m.voice = { id: String(input.voice.id), name: str(input.voice.name, 40), language: cleanLanguage(input.voice.language) };
  const objectives = (Array.isArray(input.objectives) ? input.objectives : []).map((o) => str(o, 200)).filter(Boolean).slice(0, 5);
  if (objectives.length) m.objectives = objectives;
  if (str(input.avatar, 40)) m.avatar = str(input.avatar, 40).replace(/^portrait_/, '');
  if (role === 'companion') { m.form = ['robot', 'creature', 'person'].includes(input.form) ? input.form : 'person'; if (m.form === 'creature') m.species = slug(input.species) || 'helper'; }
  const brain = BRAIN(input.brain); if (brain) m.brain = brain;
  return m;
}

// ---------- creating a company ----------
/**
 * Found a company: { name, website, about, slogan, mission, brand, template, project, companion: {name, form, species, brain},
 *   crew: [{name, job, function, personality}], projects: [{name, goal, members: [crew index]}], brain }.
 * `projects` (a draft read from the website) replaces the template's starter projects.
 * `project` is an existing folder the team works on together; without one the company gets its own <company>/project.
 * The template adds its starter projects (members point at teammates by their index in the template's crew).
 */
export function createCompany(input) {
  const packs = allPacks();
  const theme = resolveTheme(packs.byKind, packs.byKind.defaults?.defaults?.theme ?? 'default') ?? {};
  const name = str(input.name, 60);
  if (!name) bad('give your company a name');
  const template = packs.byKind.template?.[input.template] ?? packs.byKind.template?.blank ?? { crew: [], parties: [] };
  let id = slug(name) || 'company', n = 1;
  fs.mkdirSync(companiesDir(), { recursive: true });
  while (fs.existsSync(path.join(companiesDir(), id))) id = `${slug(name) || 'company'}-${++n}`;
  const project = input.project ? checkProject({ packs, dir: path.join(companiesDir(), id) }, String(input.project).trim()) : null;
  const taken = new Set(['ceo']);
  // no model picked: the first harness found on this computer, Antigravity (Gemini) first
  const brain = BRAIN(input.brain) ?? defaultBrain();
  const companion = cleanMember({ ...theme.companion, ...(input.companion ?? {}), brain: input.companion?.brain ?? brain }, taken, 'companion');
  // `slot` = the member's index in the template's crew, so starter projects still find them after edits in the form
  const own = Array.isArray(input.projects);
  const given = Array.isArray(input.crew) ? input.crew.map((c, i) => (own && !Number.isInteger(c?.slot) ? { ...c, slot: i } : c)) : (template.crew ?? []).map((c, i) => ({ ...c, name: theme.agent_names?.[i], slot: i }));
  const bySlot = new Map();
  const crew = given.slice(0, 30).filter((c) => str(c?.name, 40)).map((c) => { const m = cleanMember({ brain, ...c }, taken); if (Number.isInteger(c.slot)) bySlot.set(c.slot, m.id); return m; });
  // a drop knows each teammate's gender (from the name): they wear an avatar of that gender, and sound like it
  const rows = agentRows(packs), usedAvatar = new Set(crew.map((m) => m.avatar).filter(Boolean));
  for (const m of crew) {
    if (m.avatar || !m.gender) continue;
    const pick = rows.find((r) => r.gender === m.gender && !usedAvatar.has(r.id)) ?? rows.find((r) => !usedAvatar.has(r.id));
    if (pick) { m.avatar = pick.id; usedAvatar.add(pick.id); }
  }
  const language = cleanLanguage(input.language);
  const people = [{ id: companion.id, gender: genderOf({ packs, crew: [] }, { ...companion }) }, ...crew.map((m) => ({ id: m.id, gender: m.gender ?? genderOf({ packs, crew: crew.map((c) => ({ ...c, role: 'agent' })) }, m) }))];
  const voices = pickVoices(people, { language, seed: id });
  for (const m of [companion, ...crew]) { const v = voices.get(m.id); if (v && !m.voice) m.voice = { id: v.id, name: v.name, language: v.language }; m.gender ??= people.find((p) => p.id === m.id)?.gender; }
  const dir = path.join(companiesDir(), id);
  fs.mkdirSync(path.join(dir, 'workbenches'), { recursive: true });
  if (!project) fs.mkdirSync(path.join(dir, 'project'), { recursive: true });
  const doc = { id, name, about: '', language, ...cleanProfile(input), ...(project ? { project } : {}), template: template.id ?? 'blank', theme: theme.id ?? 'default', seed: newSeed(), created_at: new Date().toISOString(), schema: DATA_SCHEMA, crew: [companion, ...crew] };
  writeDoc(dir, doc);
  return { id, starters: (own ? input.projects.slice(0, 4) : (template.parties ?? [])).map((p) => ({ name: p.name, goal: p.goal, members: (p.members ?? []).map((i) => bySlot.get(i)).filter(Boolean) })) };
}

export const newId = () => crypto.randomUUID();

/**
 * Every teammate gets a gender and a voice, also in companies made before voices existed. Done once, when the voice is first
 * needed, and saved: a teammate keeps the voice they were given.
 */
export function ensureVoices(ctx) {
  const raw = ctx.doc.crew ?? [];
  if (raw.every((m) => m.role === 'ceo' || (m.voice?.id && m.gender))) return ctx;
  const language = cleanLanguage(ctx.doc.language);
  const people = raw.filter((m) => !(m.voice?.id && m.gender)).map((m) => ({ id: m.id, gender: genderOf(ctx, m) }));
  const voices = pickVoices(people, { language, seed: ctx.id, taken: raw.map((m) => m.voice?.id).filter(Boolean) });
  return saveCompany(ctx, (d) => { for (const m of d.crew ?? []) { const p = people.find((x) => x.id === m.id), v = voices.get(m.id); if (p) { if (!m.gender) { m.gender = p.gender; if (m.role === 'agent') m.gender_by = 'avatar'; } if (v && !m.voice?.id) m.voice = { id: v.id, name: v.name, language: v.language }; } } if (!d.language) d.language = language; });
}
