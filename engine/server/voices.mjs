// Who sounds like what. Every teammate has a gender (from the name Gemini gave them and the avatar they wear) and ONE voice from
// Gradium's catalog, different from everyone else's in the company. The catalog snapshot (voice-catalog.json, made by
// tools/voices-snapshot.mjs) holds the best conversational voices per language and gender; ids are public catalog data.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const LANGUAGES = ['en', 'fr', 'de', 'es', 'pt'];
const CATALOG = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./voice-catalog.json', import.meta.url)), 'utf8')).voices;

export const cleanGender = (g) => { const v = String(g ?? '').trim().toLowerCase(); return v === 'male' || v === 'female' ? v : null; };
export const cleanLanguage = (l) => { const v = String(l ?? '').trim().toLowerCase().slice(0, 2); return LANGUAGES.includes(v) ? v : 'en'; };

const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

/** The agent avatar rows of the art config: [{ id, gender }]. */
export const agentRows = (packs) => (packs.byKind.default_art?.default_art?.characters?.rows ?? []).filter((r) => r.for === 'agent').map((r) => ({ id: r.id, gender: cleanGender(r.gender) }));
export const rowOfRole = (packs, role) => (packs.byKind.default_art?.default_art?.characters?.rows ?? []).find((r) => r.for === role);

/**
 * Give each person { id, gender } a voice: { id, name, language, gender }. The same gender never repeats while a voice of that
 * language is left (a company has a handful of people, a language has two dozen voices); `taken` are voice ids already in use.
 * The pick is spread by `seed` so two companies do not sound alike, and favours the best-ranked voices.
 */
export function pickVoices(people, { language = 'en', seed = '', taken = [] } = {}) {
  const used = new Set(taken), out = new Map();
  for (const p of people) {
    const gender = cleanGender(p.gender) ?? (hash(p.id) % 2 ? 'male' : 'female');
    const pool = CATALOG.filter((v) => v.language === language && v.gender === gender && !used.has(v.id)).slice(0, 18);
    const fallback = CATALOG.filter((v) => v.gender === gender && !used.has(v.id));
    const list = pool.length ? pool : fallback.length ? fallback : CATALOG.filter((v) => v.gender === gender);
    const v = list[hash(`${seed}/${p.id}`) % list.length];
    used.add(v.id);
    out.set(p.id, { id: v.id, name: v.name, language: v.language, gender });
  }
  return out;
}

/** The gender a teammate has: their own, or the one of the avatar they wear (a row of the art config). */
export function genderOf(ctx, m) {
  const own = cleanGender(m.gender); if (own) return own;
  if (m.role === 'companion') return cleanGender(rowOfRole(ctx.packs, 'companion')?.gender) ?? 'female';
  const rows = agentRows(ctx.packs);
  if (m.avatar) { const av = String(m.avatar).replace(/^portrait_/, ''); const r = rows.find((x) => x.id === av || x.id === `agent_${av}`); if (r?.gender) return r.gender; }
  const agents = ctx.crew.filter((c) => c.role === 'agent'), k = Math.max(0, agents.findIndex((c) => c.id === m.id));
  return rows.length ? rows[k % rows.length].gender ?? 'female' : 'female';
}
