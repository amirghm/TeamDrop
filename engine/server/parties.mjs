// Projects: a named group of teammates with a goal, and a shared room to talk in.
//
// A project has a name, a goal and one or more members (the first is the leader). Its chats are threads of kind "party":
// ONE shared transcript, every message tagged with who said it. When the CEO writes in the room:
//   1. the leader answers (or the member the CEO @mentions);
//   2. a member who needs a teammate writes @Name in the reply, and that teammate takes the next turn;
//   3. a reply that @mentions nobody ends the job. A cap on turns per message keeps a chat from running away.
// The project joins the CEO for a conversation and stays nearby between messages. A member who
// asks for a sign-off pauses the room; the CEO's answer picks it up again.
//
// Files: <company>/parties/<id>.json, and its shared folder <company>/parties/<id>/shared/ (party-files.mjs; kept when the project is deleted).
// Chats: threads/<tid>.jsonl like any other thread.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createThread, getThread, listThreads, readEvents, appendEvent, updateThread } from './threads.mjs';
import { runTurn, isWorking, stopTurn, openSignoffs } from './agents/runner.mjs';
import { publicFiles } from './attachments.mjs';
import { ensureShared, sharedDir, listShared, syncAttachments } from './party-files.mjs';

const dirOf = (ctx) => path.join(ctx.dir, 'parties');
/** An id becomes part of a file name here, so it can only be plain characters: never a path. */
const safeId = (id) => { if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/.test(String(id))) throw Object.assign(new Error('bad id'), { status: 400 }); return String(id); };
const fileOf = (ctx, id) => path.join(dirOf(ctx), `${safeId(id)}.json`);
const bad = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
export const MAX_MEMBERS = 12;

export function listParties(ctx) {
  if (!fs.existsSync(dirOf(ctx))) return [];
  return fs.readdirSync(dirOf(ctx)).filter((f) => f.endsWith('.json')).flatMap((f) => { try { return [JSON.parse(fs.readFileSync(path.join(dirOf(ctx), f), 'utf8'))]; } catch { return []; } })
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}
export function getParty(ctx, id) {
  if (!/^[\w-]{6,64}$/.test(String(id))) bad('unknown party', 404);
  try { return JSON.parse(fs.readFileSync(fileOf(ctx, id), 'utf8')); } catch { bad('unknown party', 404); }
}
function write(ctx, p) {
  fs.mkdirSync(dirOf(ctx), { recursive: true });
  p.updated_at = new Date().toISOString();
  fs.writeFileSync(fileOf(ctx, p.id) + '.tmp', JSON.stringify(p, null, 2));
  fs.renameSync(fileOf(ctx, p.id) + '.tmp', fileOf(ctx, p.id));
  return p;
}

/** Create or update a project: a name, a goal and 1 to MAX_MEMBERS teammates (the first leads). */
export function saveParty(ctx, input, id = null, { starter = false } = {}) {
  const name = str(input.name, 60);
  if (!name) bad('a project needs a name');
  const wanted = Array.isArray(input.members) ? input.members.map(String) : [];
  const members = [...new Set(wanted)].filter((m) => ctx.member(m));
  if (!members.length) bad('a project needs at least one member');
  if (members.length > MAX_MEMBERS) bad(`a project can have at most ${MAX_MEMBERS} members`);
  const now = new Date().toISOString();
  const p = id ? getParty(ctx, id) : { id: crypto.randomUUID(), created_at: now };
  Object.assign(p, { name, goal: str(input.goal, 2000), members });
  const saved = write(ctx, p);
  ensureShared(ctx, saved.id);          // its shared folder (party-files.mjs) is there from the start, and stays when the project is deleted
  return saved;
}
export function deleteParty(ctx, id) {
  const p = getParty(ctx, id);
  if (p.all_hands) bad('the all-hands room stays: it is where the whole team talks with you');
  if (partyChats(ctx, p.id).some((t) => partyBusy(t.id))) bad('this project is busy; stop it first', 409);
  fs.rmSync(fileOf(ctx, id), { force: true });
  return { ok: true };
}
/** A teammate left: take them out of every project. */
export function removeFromParties(ctx, member) {
  for (const p of listParties(ctx)) if (p.members.includes(member)) write(ctx, { ...p, members: p.members.filter((m) => m !== member) });
}

// ---------- chats ----------
export const partyChats = (ctx, id) => listThreads(ctx, null, 'party').filter((t) => t.party === id);
export function createPartyChat(ctx, id, title) {
  const p = getParty(ctx, id);
  return createThread(ctx, { role: null, kind: 'party', party: p.id, title: str(title, 80) || null });
}

// ---------- the room ----------
const chains = new Set();            // project chats whose job is running now
const stopped = new Set();
export const partyBusy = (tid) => chains.has(tid) || isWorking(tid);
export function stopParty(tid) { if (chains.has(tid)) stopped.add(tid); stopTurn(tid); }
export function stopAllParties() { for (const tid of chains) stopParty(tid); }

const cfg = (ctx) => ({ max_turns: 12, message_chars: 2500, room_events: 40, ...(ctx.interactions.party ?? {}) });
const nameOf = (ctx, id) => ctx.member(id)?.name ?? id;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The first @mentioned teammate in a text (not `self`), earliest wins. Code blocks do not count. */
export function mentionOf(ctx, text, members, self = null) {
  const clean = String(text ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
  let best = null;
  for (const id of members) {
    if (id === self) continue;
    const m = ctx.member(id); if (!m) continue;
    for (const alias of new Set([m.name, m.name.split(/\s+/)[0]])) {
      const hit = new RegExp(`@${esc(alias)}(?![\\p{L}\\p{N}_])`, 'iu').exec(clean);
      if (hit && (!best || hit.index < best.at)) best = { id, at: hit.index };
    }
  }
  return best?.id ?? null;
}

/** `@all`, `@everyone`, `@everybody`, `@team` or `@crew` in the CEO's message (code blocks do not count), unless a member goes by that name. */
const ALL_WORDS = /(?:^|[^\p{L}\p{N}_])@(all|everyone|everybody|team|crew)(?![\p{L}\p{N}_])/iu;
export function asksEveryone(ctx, text, members) {
  const hit = ALL_WORDS.exec(String(text ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' '));
  if (!hit) return false;
  const word = hit[1].toLowerCase();
  return !members.some((id) => { const m = ctx.member(id); return m && [m.name, m.name.split(/\s+/)[0]].some((a) => a.toLowerCase() === word); });
}

/** Who answers a CEO's message: everyone, in the project's order, for `@all`; else the first @mentioned member, else the leader. Only the CEO can ask everyone. */
export function ceoSpeakers(ctx, text, members) {
  if (asksEveryone(ctx, text, members)) return [...members];
  return [mentionOf(ctx, text, members) ?? members[0]];
}

/** The room as plain lines, newest last: what the member is told to react to. */
const fill = (t, vars) => String(t ?? '').replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
const sharedCfg = (ctx) => ctx.interactions.agent?.party?.shared ?? {};

function transcript(ctx, tid, partyId, copies) {
  const { message_chars: max, room_events: n } = cfg(ctx);
  const cut = (t) => (t.length > max ? t.slice(0, max) + ' … (cut)' : t);
  const dir = sharedDir(ctx, partyId), tpl = sharedCfg(ctx).file_line;
  // who put which file in the shared folder: a line the next speaker can open (the folder is the place, the member's own tools do the reading)
  const filed = (who, list) => (tpl ? list.map((f) => fill(tpl, { who, name: f.name, path: f.path ?? path.join(dir, f.name) })) : []);
  const lines = readEvents(ctx, tid).flatMap((e) => {
    if (e.type === 'ceo.message') return [`CEO: ${cut(e.text)}`, ...filed('CEO', (e.attachments ?? []).flatMap((a) => copies.get(a.id) ?? []))];
    if (e.type === 'agent.text' && !e.partial) {
      const who = nameOf(ctx, e.role);
      const made = (e.steps ?? []).flatMap((s) => (s.attachments ?? []).flatMap((a) => copies.get(a.id) ?? []));
      return [`${who}: ${cut(e.text)}`, ...filed(who, [...made, ...(e.meta?.shared ?? []).map((name) => ({ name }))])];
    }
    if (e.type === 'signoff.answered') return [`[The CEO ${e.answer === 'deny' ? 'refused' : 'granted'} ${nameOf(ctx, e.role)} access to ${e.scope}]`];
    return [];
  });
  return lines.slice(-n).join('\n\n');
}

/** The shared folder, as a member is told about it (the wording is the pack's: interactions.yaml > agent.party.shared). */
function sharedText(ctx, partyId) {
  const c = sharedCfg(ctx); if (!c.instructions) return '';
  const names = listShared(ctx, partyId);
  return fill(c.instructions, { path: ensureShared(ctx, partyId), files: names.length ? fill(c.files_listed, { names: names.join(', ') }) : '' }).trim();
}

/** What one member is told on its turn. */
export function roomPrompt(ctx, party, tid, role) {
  const m = ctx.member(role);
  const copies = syncAttachments(ctx, party.id, tid, (r) => nameOf(ctx, r));      // first, so the folder listing below has what the room just shared
  const team = party.members.map((id) => ctx.member(id)).filter(Boolean)
    .map((x) => `${x.name} (${x.job || 'crew'}${x.function ? `: ${x.function}` : ''})${x.id === party.members[0] ? ' - leader' : ''}${x.id === role ? ' - you' : ''}`).join('; ');
  return [
    `You are ${m.name} in the project "${party.name}".`,
    party.goal ? `The project's goal: ${party.goal}` : '',
    `Project members: ${team}.`,
    sharedText(ctx, party.id),
    'This is the project room: everybody sees every message. Below is the conversation so far.',
    transcript(ctx, tid, party.id, copies),
    `Now it is your turn, ${m.name}. Do the part of the work that is really yours and reply in the room, truthfully: report only what you actually did or know, and if you lack information, a file or access, say what you need and ask the CEO. If you need a teammate to act next, write @Name in your reply and say exactly what you need from them; that teammate speaks next. A teammate answers only when you write @Name (a name without the @ does nothing), so never address or ask a teammate anything without it, and mention nobody unless you need them to act. When the job (or your part of it, with nobody else needed) is finished, reply with the result and mention nobody: that ends the job.`,
  ].filter(Boolean).join('\n\n');
}


/**
 * The CEO writes in a project chat: the room takes turns until the job is done (or someone needs the CEO).
 * Resolves when the room goes quiet. `files` are given to the first speaker.
 */
export async function runParty(ctx, tid, text, files, emit, { voice = false, speakers = null } = {}) {
  const thread = getThread(ctx, tid);
  if (thread.kind !== 'party') bad('not a project chat');
  const party = getParty(ctx, thread.party);
  const members = party.members.filter((m) => ctx.member(m));
  if (!members.length) bad('this project has no members left');
  if (partyBusy(tid)) bad('the project is still working', 409);
  const msg = String(text ?? '').trim();
  appendEvent(ctx, tid, { type: 'ceo.message', text: msg, ...(files.length ? { attachments: publicFiles(files) } : {}) });
  if (!thread.title) updateThread(ctx, tid, { title: msg.slice(0, 48) || files[0]?.name || 'Project chat' });
  await chain(ctx, tid, party, members, speakers?.length ? speakers.filter((m) => members.includes(m)) : ceoSpeakers(ctx, msg, members), files, emit, voice);
}

/** The CEO answered a sign-off of a member in the room: that member carries on. */
export async function resumeParty(ctx, tid, role, emit) {
  const thread = getThread(ctx, tid);
  const party = getParty(ctx, thread.party);
  const members = party.members.filter((m) => ctx.member(m));
  if (!members.includes(role) || partyBusy(tid)) return;
  const waiting = (thread.queue ?? []).filter((m) => members.includes(m) && m !== role);   // @all: the others still wait for their turn
  await chain(ctx, tid, party, members, [role, ...waiting], [], emit);
}

async function chain(ctx, tid, party, members, first, files, emit, voice = false) {
  chains.add(tid); stopped.delete(tid);
  const spoke = new Set();
  const queue = [first].flat().filter(Boolean), asked = new Set(queue);
  const cap = voice ? queue.length + 2 : cfg(ctx).max_turns;      // out loud, the room does not wander: each one asked speaks once, plus at most two answers to an @mention between teammates
  // asked (below): the CEO's own picks, who also get the attached files
  let turns = 0, paused = false, limit = false, ok = true;
  // A conversation brings the project to the CEO. Keep them there between replies instead of
  // replacing each member's movement queue with a trip to the hall and another trip home.
  if (!voice) emit({ type: 'party.gather', thread: tid, party: party.id, members });        // out loud, the team stays where it is unless the CEO says to come (the mediator)
  try {
    while (queue.length && !stopped.has(tid)) {
      const speaker = queue.shift();
      if (turns >= cap) { limit = true; break; }
      turns++;
      updateThread(ctx, tid, { speaker, queue: [...queue] });
      const r = await runTurn(ctx, tid, '', emit, asked.delete(speaker) ? files : [], { fromCEO: false, role: speaker, prompt: roomPrompt(ctx, party, tid, speaker), record: false, voice })
        .catch((e) => ({ ok: false, error: e.message }));
      if (!r.ok) { ok = false; break; }
      spoke.add(speaker);
      if (openSignoffs(ctx, tid).some((w) => w.role === speaker)) { paused = true; break; }   // the queue stays saved on the thread: answering the sign-off carries on with the rest
      const next = mentionOf(ctx, r.shown, members, speaker);
      if (next && !queue.includes(next)) queue.push(next);
    }
  } finally {
    chains.delete(tid);
    const wasStopped = stopped.delete(tid);
    try { updateThread(ctx, tid, { speaker: null, state: 'waiting', queue: paused ? queue : [] }); } catch { /* the chat was deleted */ }
    if (limit && !voice) appendEvent(ctx, tid, { type: 'party.paused', turns, text: `The project paused after ${turns} turns. Say "continue" to let it carry on.` });
    if (ok && !paused && !limit && !wasStopped && spoke.size) emit({ type: 'party.done', thread: tid, party: party.id, members: [...spoke] });
    emit({ type: 'party.idle', thread: tid });
  }
}


// ---------- all hands ----------
/**
 * The room where the whole team is, kept for the company's lifetime: everything said to the team out loud lands here, and every
 * answer too. Created the first time it is needed; teammates who joined since are added. Returns { party, thread }.
 */
export function ensureAllHands(ctx) {
  const agents = ctx.crew.filter((c) => c.role === 'agent').map((c) => c.id);
  if (!agents.length) bad('the team has no teammates yet');
  let party = listParties(ctx).find((p) => p.all_hands);
  if (!party) party = write(ctx, { id: crypto.randomUUID(), created_at: new Date().toISOString(), name: 'All hands', goal: 'The whole team, in one room: talk to everyone here, and only the right person answers.', members: agents, all_hands: true });
  else if (agents.some((m) => !party.members.includes(m)) || party.members.some((m) => !agents.includes(m))) party = write(ctx, { ...party, members: agents });
  ensureShared(ctx, party.id);
  const thread = partyChats(ctx, party.id)[0] ?? createPartyChat(ctx, party.id, 'All hands');
  return { party, thread };
}
