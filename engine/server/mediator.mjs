// The mediator: who is the CEO talking to when they speak out loud, and what do they want done? It decides from each sentence:
//   person  : one teammate (called by name, or the one the CEO is already talking with); the answer goes into a NEW chat in that
//             teammate's conversations, and the talk ends (resets) when the CEO says goodbye, turns to the team, or goes quiet
//   team    : the whole team. The room answers (the right person, or a few), nobody gathers anywhere
//   (when the CEO uses the big talk button, standing next to a teammate sends the words to them, and standing away from everyone sends them to the team)
//   action  : "come to me", "go to the meeting room", "go to the sofa", "back to your desks": the team moves, only because it was asked
// Rules answer first (a name, "everyone", goodbye, a move), so most sentences cost no model call; the rest go to a small fast Gemini
// model (GEMINI_ROUTER_MODEL in .env, default the quickest measured: gemini-3.1-flash-lite) with the last few lines of the conversation.
import { askJson } from './designer.mjs';

const API = 'https://generativelanguage.googleapis.com/v1beta';
import { nameCalled } from './voice.mjs';

/** The small fast model that routes what is said (GEMINI_ROUTER_MODEL in .env). */
export const ROUTER_MODEL = () => process.env.GEMINI_ROUTER_MODEL || 'gemini-3.1-flash-lite';
export const IDLE_MS = 150_000;                       // a conversation with a person that went quiet this long is over

const ALL = /\b(everyone|everybody|all of you|you all|whole team|the team|team|guys|folks|alle zusammen|ihr alle|das team|tous|toute l'équipe|todos|el equipo|todo el equipo|todos vocês|a equipe)\b/i;
const ACTIONS = [
  ['summon', /\b(come (here|over|to me)|come see me|come and see me|get over here|over here|kommt (mal )?(zu mir|her)|komm(t)? (mal )?her|venez (ici|me voir)|viens (ici|me voir)|vengan|ven aquí|venham|vem aqui)\b/i],
  ['gather', /\b(meeting room|conference room|let'?s (have a )?meeting|team meeting|gather (up|everyone|in)|besprechungsraum|meetingraum|salle de réunion|sala de reuniones|sala de reunião)\b/i],
  ['sofa', /\b(sofa|couch|lounge|sofa room|take a (short )?break|chill out|relax a bit|auf das sofa|aufs sofa|canapé|el sofá|o sofá)\b/i],
  ['dismiss', /\b(back to (your )?(desks?|work|seats?)|get back to work|go back to (your )?(desks?|work)|dismissed|zurück an (die|eure) arbeit|zurück an eure plätze|retournez (à|au) (vos|votre)|vuelvan a (sus|su)|voltem para)\b/i],
];
const BYE = /^(ok(ay)?[,. ]+)?(thanks?( you)?( (a lot|so much))?|thank you( (so much|very much))?|bye( bye)?|goodbye|that'?s (all|it|enough)|talk (to you )?later|see you( later)?|never ?mind|cheers|danke( schön)?|tschüss|merci|au revoir|gracias|adiós|obrigad[oa]|tchau)\b[^?]{0,40}$/i;
const words = (t) => String(t).trim().split(/\s+/).filter(Boolean).length;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    mode: { type: 'STRING', enum: ['person', 'team'], description: 'person: the CEO is talking with ONE teammate (named, or continuing with the current partner). team: everyone, or no one in particular.' },
    who: { type: 'ARRAY', items: { type: 'STRING' }, description: 'person: exactly one id. team: the one or two ids whose position owns the topic (most often one).' },
  },
  required: ['mode', 'who'],
};

const line = (ctx, e) => `${e.role ? ctx.member(e.role)?.name ?? e.role : 'CEO'}: ${String(e.text).replace(/\s+/g, ' ').slice(0, 160)}`;

/**
 * Decide what a spoken sentence is. `state`: { target (the teammate the CEO is talking with now, or null), pinned (a call started from
 * that teammate's panel), recent: lines of the current conversation (newest last) }. Returns
 * { mode: 'person' | 'team', who: ids, end: boolean, action: null | { type, who: ids }, via: 'rule' | 'model' | 'fallback' }.
 */
export async function mediate(ctx, text, members, { target = null, recent = [], near } = {}) {
  const t = String(text ?? '').trim();
  const named = [...new Set(members.filter((id) => nameCalled(ctx, t, [id])))];
  const everyone = ALL.test(t);
  const out = (o) => ({ mode: 'team', who: [], end: false, action: null, via: 'rule', ...o });

  // a move: "come to me", "go to the meeting room", "go to the sofa", "back to your desks": for the people named, else everyone
  for (const [type, re] of ACTIONS) if (re.test(t)) return out({ action: { type, who: named.length && !everyone ? named : members } });

  if (target && words(t) <= 8 && BYE.test(t)) return out({ mode: 'person', who: [target], end: true });
  if (named.length > 1) return out({ mode: 'team', who: named.slice(0, 3) });
  if (named.length === 1 && !everyone) return out({ mode: 'person', who: named });
  if (everyone) return out({ mode: 'team', who: members.slice(0, 3) });
  // where the CEO stands decides (`near` is sent only by the big talk button): next to a teammate it is for them, away from everyone it is for the whole team
  if (near !== undefined) return near && members.includes(near) ? out({ mode: 'person', who: [near], via: 'near' }) : out({ mode: 'team', who: [], via: 'far' });
  if (target && words(t) <= 3) return out({ mode: 'person', who: [target] });            // "yes", "go on", "why?": the same person

  // the rest needs understanding. Gemini Decision 1 (GEMINI_ROUTER_MODEL=gemini-decision-1) answers typed questions with probabilities and writes no text;
  // any other model is asked for JSON
  if (/decision/i.test(ROUTER_MODEL())) {
    try { return out({ ...(await decide(ctx, t, members, { target, recent })), via: 'decision' }); }
    catch { return out({ mode: target ? 'person' : 'team', who: [target ?? members[0]], via: 'fallback' }); }
  }
  const people = members.map((id) => { const m = ctx.member(id); return `${id}: ${m.name}, ${m.job || 'teammate'}. ${(m.function || '').slice(0, 140)}`; }).join('\n');
  try {
    const r = await askJson({
      model: ROUTER_MODEL(), temperature: 0, timeoutMs: 6000,
      system: 'You route what the CEO says out loud in a company chat. If a conversation with one teammate is going on and the new sentence is a follow-up to it (same topic, or a short reply, or an answer to their question), it is "person" with that teammate. If the new sentence is a new topic that another teammate\'s position owns, or is for no one in particular, it is "team" with the one teammate (rarely two) whose position owns the topic. A teammate\'s name in the sentence means that teammate. Use only ids from the list.',
      prompt: `Teammates:\n${people}\n\nCurrent conversation partner: ${target ?? 'none'}\nLast lines:\n${recent.slice(-4).join('\n') || '(none)'}\n\nThe CEO now says: "${t.slice(0, 500)}"`,
      schema: SCHEMA,
    });
    const who = [...new Set((out2(r.who)).filter((id) => members.includes(id)))].slice(0, 2);
    if (r.mode === 'person' && (who[0] || target)) return out({ mode: 'person', who: [who[0] ?? target], via: 'model' });
    return out({ mode: 'team', who: who.length ? who : [members[0]], via: 'model' });
  } catch {
    return out({ mode: target ? 'person' : 'team', who: [target ?? members[0]], via: 'fallback' });
  }
}
/**
 * Gemini Decision 1 (the Decisions API): no text is written, each typed question comes back as a probability.
 * One call: "is this a follow-up to the person the CEO is talking with?" (yes/no) and "whose position owns this?" (a choice among the teammates).
 */
export async function decide(ctx, text, members, { target = null, recent = [] } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no GEMINI_API_KEY');
  const owners = Object.fromEntries(members.map((id) => { const m = ctx.member(id); return [id, `${m.name}, ${m.job || 'teammate'}. ${(m.function || '').slice(0, 140)}`]; }));
  const partner = target ? ctx.member(target)?.name ?? target : null;
  const questions = {
    owner: { type: 'choice', instructions: 'Whose position owns what the CEO is saying or asking about now?', criteria: owners },
    ...(target ? { follow_up: { type: 'noul', instructions: `Is the CEO's new sentence a follow-up to their conversation with ${partner} (the same topic, a short reply, or an answer to ${partner}'s question), and not a new topic?`, criteria: { true_description: `It continues the conversation with ${partner}.`, false_description: 'It is a new topic or a general question.' } } } : {}),
  };
  const input = `Conversation partner: ${partner ?? 'none'}\nLast lines:\n${recent.slice(-4).join('\n') || '(none)'}\n\nThe CEO now says: "${text.slice(0, 500)}"`;
  const res = await fetch(`${API}/decisions`, { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, signal: AbortSignal.timeout(6000), body: JSON.stringify({ model: ROUTER_MODEL(), input, questions }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`);
  const owner = members.includes(data.answers?.owner?.choice) ? data.answers.owner.choice : members[0];
  if (target && (data.answers?.follow_up?.noul ?? 0) >= 0.5) return { mode: 'person', who: [target] };
  return { mode: 'team', who: [owner] };
}
const out2 = (v) => (Array.isArray(v) ? v.map(String) : []);

export const lastLines = (ctx, events, n = 4) => events.filter((e) => (e.type === 'ceo.message' || e.type === 'agent.text') && e.text).slice(-n).map((e) => line(ctx, e));

/** The words the assistant says when the team is sent somewhere (the company language), and where they go. */
export const ACK = {
  en: { summon1: 'On my way!', sofa1: 'Off to the sofa!', summon: 'On our way!', gather: 'Heading to the meeting room!', sofa: 'To the sofa we go!', dismiss: 'Back to work!' },
  de: { summon1: 'Ich komme!', sofa1: 'Ab aufs Sofa!', summon: 'Wir kommen!', gather: 'Auf zum Besprechungsraum!', sofa: 'Ab aufs Sofa!', dismiss: 'Zurück an die Arbeit!' },
  fr: { summon1: "J'arrive !", sofa1: 'Direction le canapé !', summon: 'On arrive !', gather: 'On file en salle de réunion !', sofa: 'Direction le canapé !', dismiss: 'Retour au travail !' },
  es: { summon1: '¡Voy!', sofa1: '¡Al sofá!', summon: '¡Vamos!', gather: '¡A la sala de reuniones!', sofa: '¡Al sofá!', dismiss: '¡De vuelta al trabajo!' },
  pt: { summon1: 'Já vou!', sofa1: 'Vou para o sofá!', summon: 'Já vamos!', gather: 'Para a sala de reuniões!', sofa: 'Para o sofá!', dismiss: 'De volta ao trabalho!' },
};
