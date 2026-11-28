// Talking with the team out loud (Gradium). The server's part is small: it keeps the API key and hands the browser a short-lived
// single-use token for each speech socket, and it decides who answers when the CEO speaks to the whole team.
import { askJson } from './designer.mjs';
import { mentionOf } from './parties.mjs';
import { ROUTER_MODEL } from './mediator.mjs';
import { saveCompany, ensureVoices } from './company.mjs';
import { pickVoices, cleanGender, cleanLanguage } from './voices.mjs';

const API = 'https://api.gradium.ai/api';
export const voiceConfigured = () => !!process.env.GRADIUM_API_KEY;

export class VoiceError extends Error { constructor(msg, status = 502) { super(msg); this.status = status; } }

/** A single-use token for one speech socket, valid a few minutes: { token, expires_at, tts, asr }. */
export async function speechToken() {
  if (!voiceConfigured()) throw new VoiceError('add GRADIUM_API_KEY to the .env file to talk with the team', 503);
  const res = await fetch(`${API}/api-keys/token`, { headers: { 'x-api-key': process.env.GRADIUM_API_KEY }, signal: AbortSignal.timeout(10_000) })
    .catch((e) => { throw new VoiceError(`could not reach Gradium (${e.message})`); });
  if (res.status === 401 || res.status === 403) throw new VoiceError('the Gradium key is not valid (check GRADIUM_API_KEY in .env)', 401);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new VoiceError(`Gradium: HTTP ${res.status}`);
  return { token: data.token, expires_at: data.expires_at, tts: 'wss://api.gradium.ai/api/speech/tts', asr: 'wss://api.gradium.ai/api/speech/asr' };
}

const ALL = /\b(everyone|everybody|all of you|the whole team|team|alle|tous|todos|todo el equipo|todos vocês)\b/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A teammate called by name in the sentence ("Maya, how is the launch?"), the earliest name wins; otherwise null. */
export function nameCalled(ctx, text, members) {
  const t = String(text ?? '');
  let best = null;
  for (const id of members) {
    const m = ctx.member(id); if (!m) continue;
    for (const alias of new Set([m.name, m.name.split(/\s+/)[0]])) {
      const hit = new RegExp(`(?<![\\p{L}\\p{N}_])${esc(alias)}(?![\\p{L}\\p{N}_])`, 'iu').exec(t);
      if (hit && (!best || hit.index < best.at)) best = { id, at: hit.index };
    }
  }
  return best?.id ?? mentionOf(ctx, t, members) ?? null;
}

const SCHEMA = { type: 'OBJECT', properties: { who: { type: 'ARRAY', items: { type: 'STRING' }, description: 'The ids of the people who should answer: usually exactly one, at most three.' } }, required: ['who'] };

/**
 * Who answers when the CEO speaks to the whole team: a teammate called by name, else (a question for everyone) up to three, else
 * the one whose job and objectives fit the question best (a quick Gemini call), else the last speaker or the first teammate.
 * Returns teammate ids, never empty.
 */
export async function whoAnswers(ctx, text, members, { last = null } = {}) {
  const named = nameCalled(ctx, text, members);
  if (named) return [named];
  if (ALL.test(text)) return members.slice(0, 3);
  const people = members.map((id) => { const m = ctx.member(id); return `${id}: ${m.name}, ${m.job || 'teammate'}. ${m.function || ''} ${m.objectives?.length ? 'Objectives: ' + m.objectives.join(' | ') : ''}`.trim(); }).join('\n');
  try {
    const out = await askJson({
      model: ROUTER_MODEL(), temperature: 0, timeoutMs: 8000,
      system: 'You route what the CEO says out loud to the right teammate of the company. Pick the one person whose position owns the topic. If it is a follow-up to the last speaker, pick the last speaker. Answer with ids from the list only.',
      prompt: `Teammates:\n${people}\n\nLast speaker: ${last ?? 'nobody'}\nThe CEO said: "${String(text).slice(0, 600)}"`,
      schema: SCHEMA,
    });
    const picked = [...new Set((out.who ?? []).filter((id) => members.includes(id)))].slice(0, 3);
    if (picked.length) return picked;
  } catch { /* the router is a convenience: fall through to a safe choice */ }
  return [members.includes(last) ? last : members[0]];
}

const GENDERS = { type: 'OBJECT', properties: { people: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, gender: { type: 'STRING', enum: ['male', 'female'] } }, required: ['id', 'gender'] } } }, required: ['people'] };

/**
 * A company made before genders were set: a teammate got the gender of their avatar by position, which can contradict their name
 * (a woman's name on a man's sprite). Once, a quick Gemini call reads the first names, and the voices follow the names.
 * Never throws: with no answer the avatar's gender stays.
 */
export async function legacyGenders(ctx) {
  ctx = ensureVoices(ctx);
  const todo = (ctx.doc.crew ?? []).filter((m) => m.role === 'agent' && m.gender_by === 'avatar');
  if (!todo.length) return ctx;
  try {
    const out = await askJson({ system: 'You tell the likely gender of a person from their first name.', prompt: `First names, with ids:\n${todo.map((m) => `${m.id}: ${m.name}`).join('\n')}`, schema: GENDERS });
    const by = new Map((out.people ?? []).map((x) => [x.id, cleanGender(x.gender)]));
    const language = cleanLanguage(ctx.doc.language);
    const changed = todo.filter((m) => by.get(m.id) && by.get(m.id) !== m.gender);
    const keep = (ctx.doc.crew ?? []).filter((m) => m.voice?.id && !changed.some((c) => c.id === m.id)).map((m) => m.voice.id);
    const voices = pickVoices(changed.map((m) => ({ id: m.id, gender: by.get(m.id) })), { language, seed: ctx.id, taken: keep });
    return saveCompany(ctx, (d) => { for (const m of d.crew ?? []) { if (m.gender_by !== 'avatar') continue; const g = by.get(m.id); if (g && g !== m.gender) { m.gender = g; const v = voices.get(m.id); if (v) m.voice = { id: v.id, name: v.name, language: v.language }; } if (g) m.gender_by = 'name'; } });
  } catch { return ctx; }
}
