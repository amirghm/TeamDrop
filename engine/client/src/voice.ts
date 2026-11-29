// Talking with the team out loud (Gradium). The microphone streams to Gradium's speech-to-text, the replies are read out by each
// teammate's own voice (text-to-speech), and the whole thing is a loop: listen, send, wait for the answer, speak, listen again.
// The browser opens the speech sockets itself with a single-use token the server hands out (the API key never leaves the server).
//   all hands : what you say goes to the team room; the server picks who answers
//   call      : what you say goes to one teammate
import { useSyncExternalStore } from 'react';
import { api } from './api';
import { play } from './audio/sfx';
import { emit, getState, memberOf, on, setState, toast } from './store';
import { sentencesOf, spokenText } from './speechText';
export { sentencesOf, spokenText };

export type Phase = 'idle' | 'starting' | 'listening' | 'thinking' | 'speaking';
export type VoiceState = { mode: 'off' | 'on'; phase: Phase; target: string | null; heard: string; saying: { who: string; text: string } | null; error: string; muted: boolean; near: string | null; ptt: boolean; holding: boolean };

let state: VoiceState = { mode: 'off', phase: 'idle', target: null, heard: '', saying: null, error: '', muted: false, near: null, ptt: false, holding: false };
const subs = new Set<() => void>();
const set = (patch: Partial<VoiceState>) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };
// who the CEO stands next to in the office (the person the "E" prompt shows), told by the scene
on('near', (id: string | null) => { if (id !== state.near) set({ near: id ?? null }); });
let viaTalkButton = false;                     // the big talk button: where the CEO stands decides who hears them; a call from a teammate's panel stays with that teammate
export const voiceState = () => state;
export function useVoice(): VoiceState { return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state); }

type Token = { token: string; tts: string; asr: string };
const fetchToken = () => api<Token>('/voice/token');
const socketUrl = (base: string, token: string) => `${base}?token=${encodeURIComponent(token)}`;
const b64ToBytes = (b64: string) => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

let audio: AudioContext | null = null;
/** One audio context for playing, started by a click (the browser allows sound only after one). */
function player() { audio ??= new AudioContext(); if (audio.state === 'suspended') void audio.resume(); return audio; }

// ---------------------------------------------------------------- speaking
let speakChain: Promise<void> = Promise.resolve();
let speakGen = 0;                                          // bumped by stopSpeaking: lines queued before it are dropped
const utterances = new Set<Utterance>();

/**
 * One teammate's spoken answer, streamed: each sentence is sent the moment it is complete and the audio plays as it arrives.
 * Utterances play one after the other (the `gate`). The speech service allows only two sessions at once (the microphone has one),
 * so a teammate's socket opens only when it is their turn to be heard; until then their sentences wait.
 */
const SESSION_CHARS = 1000;                                 // text per speech session (the service refuses a session beyond about 1,200)

class Utterance {
  private ws: WebSocket | null = null;
  private rate = 48000; private next = 0; private ready = false; private ended = false; private closed = false; private sent = false;
  private queue: string[] = []; private held: AudioBuffer[] = []; private open = false; private tries = 0;
  private sources = new Set<AudioBufferSourceNode>();
  readonly done: Promise<void>;
  private finishIt!: (e?: Error) => void;
  constructor(private voiceId: string, private gen: number, gate: Promise<void>) {
    const ctx = player();
    this.done = new Promise<void>((resolve, reject) => { this.finishIt = (e) => { if (this.closed) return; this.closed = true; utterances.delete(this); try { this.ws?.close(); } catch { /* closed */ } e ? reject(e) : resolve(); }; });
    utterances.add(this);
    void gate.then(() => { if (this.closed) return; this.open = true; void this.connect(); });
  }
  private dialing = false;
  private async connect() {
    if (this.dialing || this.ws) return; this.dialing = true;
    try {
      const t = await fetchToken();                          // a token lives only a few seconds: fetched when it is used
      if (this.gen !== speakGen || this.closed) return this.finishIt();
      const ws = this.ws = new WebSocket(socketUrl(t.tts, t.token)), ctx = player(); this.dialing = false;
      const retry = () => { if (this.ws !== ws || this.tries >= 8) return false; this.tries++; this.ws = null; this.ready = false; try { ws.close(); } catch { /* closed */ } setTimeout(() => void this.connect(), 350); return true; };
      ws.onopen = () => ws.send(JSON.stringify({ type: 'setup', voice_id: this.voiceId, model_name: 'default', output_format: 'pcm' }));
      ws.onerror = () => { if (this.ws === ws) this.finishIt(new Error('the voice connection failed')); };
      ws.onclose = () => { if (this.ws !== ws) return; if (!this.endSent && this.carryOn(ws)) return; this.ended = true; this.maybeFinish(ctx); };
      ws.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === 'ready') { this.rate = Number(m.sample_rate) || 48000; this.ready = true; this.drain(); }
        else if (m.type === 'audio') {
          const bytes = b64ToBytes(m.audio), n = Math.floor(bytes.length / 2), view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
          const buf = ctx.createBuffer(1, n, this.rate), ch = buf.getChannelData(0);
          for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
          if (this.open) this.play(ctx, buf); else this.held.push(buf);
        } else if (m.type === 'end_of_stream') { if (this.carryOn(ws)) return; this.ended = true; this.maybeFinish(ctx); }
        else if (m.type === 'error') { if (/concurrency|expired/i.test(String(m.message)) && retry()) return; if (/too long/i.test(String(m.message)) && this.carryOn(ws)) return; this.finishIt(new Error(String(m.message ?? 'the voice failed').split('\n')[0])); }
      };
    } catch (e: any) { this.dialing = false; this.finishIt(e); }
  }
  private play(ctx: AudioContext, buf: AudioBuffer) {
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    const at = Math.max(this.next, ctx.currentTime + 0.02); src.start(at); this.next = at + buf.duration; this.sent = true;
    this.sources.add(src); src.onended = () => this.sources.delete(src);
  }
  private flushHeld(ctx: AudioContext) { for (const b of this.held.splice(0)) this.play(ctx, b); }
  private maybeFinish(ctx: AudioContext) {
    if (this.closed || !this.ended || !this.open || this.held.length) return;
    setTimeout(() => this.finishIt(), Math.max(0, (this.next - ctx.currentTime) * 1000) + 60);
  }
  /**
   * Send what is waiting. The speech service ends a session that has been given too much text ("Session is too long", about 1,200
   * characters), so a long answer is spoken over several sessions: before the limit the current one is finished (`end_of_stream`, its
   * audio still arrives) and the rest goes to a new one, whose audio is scheduled right after, so the listener hears one voice.
   */
  private drain() {
    if (this.closed || this.endSent) return;
    if (!this.ws) {                                          // the session ended on its own: a new one carries on with what is left
      if (this.open && this.queue.length) void this.connect();
      else if (this.open && this.ending) { this.ending = false; this.endSent = true; this.ended = true; this.maybeFinish(player()); }
      return;
    }
    if (!this.ready || this.ws.readyState !== 1 || this.rotating) return;
    while (this.queue.length) {
      const q = this.queue[0];
      if (this.chars > 0 && this.chars + q.length > SESSION_CHARS) { this.rotating = true; this.ws.send(JSON.stringify({ type: 'end_of_stream' })); return; }
      this.queue.shift(); this.chars += q.length; this.ws.send(JSON.stringify({ type: 'text', text: q }));
    }
    if (this.ending) { this.ws.send(JSON.stringify({ type: 'end_of_stream' })); this.ending = false; this.endSent = true; }
  }
  /** The current session is over (rotated, or cut by the service): a new one takes the rest, unless the answer is complete. */
  private carryOn(ws: WebSocket): boolean {
    if (this.ws !== ws || this.closed || this.endSent) return false;
    if (!this.rotating && ++this.tries > 8) return false;       // a planned rotation is free; a cut session counts as a try
    this.rotating = false; this.ws = null; this.ready = false; this.chars = 0;
    try { ws.close(); } catch { /* closed */ }
    this.drain();
    return true;
  }
  private rotating = false; private endSent = false; private chars = 0;
  private ending = false;
  /** A complete sentence to say (sent at once when the socket is ready, else as soon as it is). */
  push(sentence: string) { if (!sentence.trim() || this.closed) return; this.queue.push(sentence); this.drain(); }
  /** No more text: the voice finishes what it has. */
  end() { if (this.closed) return; this.ending = true; this.drain(); }
  stopNow() { this.sources.forEach((x) => { try { x.stop(); } catch { /* ended */ } }); this.finishIt(); }
}

/** Start an utterance in the voice of `voiceId`: it waits its turn behind the ones before it. */
export function utterance(voiceId: string): Utterance {
  const prev = speakChain, u = new Utterance(voiceId, speakGen, prev);
  speakChain = u.done.catch(() => {});
  return u;
}

/** Read a whole text aloud (a welcome, an acknowledgement). Resolves when it has been heard. */
export function speak(text: string, voiceId: string): Promise<void> {
  const sentences = spokenText(text);
  if (!sentences.length || !voiceId) return Promise.resolve();
  const u = utterance(voiceId);
  sentences.forEach((x) => u.push(x)); u.end();
  return u.done.catch((e) => { set({ error: String(e?.message ?? e) }); });
}
export const isSpeaking = () => utterances.size > 0;

/** Stop talking now and forget what was waiting to be said. */
export function stopSpeaking() {
  speakGen++;
  for (const u of [...utterances]) u.stopNow();
  speakChain = Promise.resolve();
}

// ---------------------------------------------------------------- listening
const WORKLET = `class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; this.want = Math.round(sampleRate * 0.08); }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
    this.buf.push(new Float32Array(ch)); this.n += ch.length;
    if (this.n >= this.want) {
      const out = new Int16Array(this.n); let o = 0;
      for (const b of this.buf) for (let i = 0; i < b.length; i++) out[o++] = Math.max(-32768, Math.min(32767, Math.round(b[i] * 32767)));
      this.port.postMessage(out.buffer, [out.buffer]); this.buf = []; this.n = 0;
    }
    return true;
  }
}
registerProcessor('td-tap', Tap);`;

/** What the speech service says when it ends a call that has been quiet too long (about two minutes). */
const TIMED_OUT = /time ?out|timed out|inactiv|idle|no (audio|speech)|session (expired|limit|duration)|max(imum)? (duration|length|time)|too long|expired/i;
const RATES = [8000, 16000, 22050, 24000, 44100, 48000];
const toB64 = (buf: ArrayBuffer) => { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

type Session = { stop: () => void };
let mic: Session | null = null;
let muted = false;

/**
 * Listen until the person has said something and stopped: resolves what they said ('' if the session is stopped first). The
 * microphone stays open between turns (`muted` while a teammate is talking, so the speakers are not heard as the CEO).
 */
function listenOnce(language: string, onPartial: (text: string) => void): { done: Promise<string>; cancel: () => void; send: () => void; inject: (text: string) => void; release: () => void } {
  let cancelled = false, cancel = () => { cancelled = true; }, send = () => {}, inject = (_text: string) => {}, release = () => {};
  const done = new Promise<string>(async (resolve) => {
    let stream: MediaStream | null = null, ctx: AudioContext | null = null, ws: WebSocket | null = null, node: AudioWorkletNode | null = null;
    let text = '', lastText = 0, finished = false, timer = 0, endTimer = 0;
    const end = (value: string) => {
      if (finished) return; finished = true; clearInterval(timer); clearTimeout(endTimer);
      try { node?.disconnect(); } catch { /* gone */ } try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* gone */ }
      try { void ctx?.close(); } catch { /* closed */ }
      try { ws?.send(JSON.stringify({ type: 'end_of_stream' })); ws?.close(); } catch { /* closed */ }
      mic = null; resolve(value.trim());
    };
    cancel = () => { cancelled = true; end(''); };
    inject = (typed: string) => end(typed);                  // something typed while a call is on: it is what you said
    send = () => { if (text) end(text); };               // the "Send" button: what was heard so far goes now
    // Space let go: the service finishes the words it still holds, then the socket closes and what was heard is the turn (a safety timer in case it does not)
    release = () => { if (finished) return; try { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'end_of_stream' })); } catch { /* closed */ } setTimeout(() => end(text), 1800); };
    if (cancelled) return end('');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      ctx = new AudioContext();
      const rate = RATES.includes(ctx.sampleRate) ? ctx.sampleRate : 48000;     // an odd rate falls back to 48k (the context resamples)
      if (ctx.sampleRate !== rate) { await ctx.close(); ctx = new AudioContext({ sampleRate: rate }); }
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
      const t = await fetchToken();
      if (cancelled) return end('');
      ws = new WebSocket(socketUrl(t.asr, t.token));
      node = new AudioWorkletNode(ctx, 'td-tap');
      ctx.createMediaStreamSource(stream).connect(node);
      mic = { stop: () => end('') };
      const early: ArrayBuffer[] = [];                       // what is said before the socket is ready is kept, not lost
      const gate = () => state.holding || (!state.ptt && !muted && !state.muted);        // push to talk: only while Space is held
      node.port.onmessage = (e) => { if (gate()) { early.push(e.data as ArrayBuffer); if (early.length > 80) early.shift(); } };
      const openedAt = Date.now();
      ws.onopen = () => ws!.send(JSON.stringify({ type: 'setup', model_name: 'default', input_format: `pcm_${rate}`, json_config: { language, delay_in_frames: 14 } }));       // a little more look-ahead than the default: better words, and the turn is only over when you are
      ws.onerror = () => { if (!text && Date.now() - openedAt > 20_000) { end(''); return; } set({ error: 'the microphone connection failed' }); end(text); };       // a long quiet connection that drops is the call timing out
      ws.onclose = () => end(text);
      ws.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === 'ready') { for (const b of early.splice(0)) ws!.send(JSON.stringify({ type: 'audio', audio: toB64(b) })); node!.port.onmessage = (e) => { if (gate() && ws?.readyState === 1) ws.send(JSON.stringify({ type: 'audio', audio: toB64(e.data as ArrayBuffer) })); }; }
        else if (m.type === 'text' && m.text) { text += (text ? ' ' : '') + String(m.text).trim(); lastText = Date.now(); clearTimeout(endTimer); endTimer = 0; onPartial(text); }
        else if (m.type === 'step' && text && Array.isArray(m.vad)) {
          // you are done when the model is fairly sure nothing more comes in the next two seconds, you have been quiet for a moment, and
          // nothing new is heard in the half second after that (a pause to think does not end the turn)
          const p = m.vad.find((v: any) => v.horizon_s === 2)?.inactivity_prob ?? 0;
          if (!state.ptt && !state.muted && p > 0.6 && Date.now() - lastText > 900 && !endTimer) endTimer = window.setTimeout(() => end(text), 500);
          else if (p <= 0.4 && endTimer) { clearTimeout(endTimer); endTimer = 0; }
        } else if (m.type === 'error') { if (!TIMED_OUT.test(String(m.message ?? ''))) set({ error: String(m.message ?? 'listening failed') }); end(text); }       // the service ending a quiet call is no error: the call just ends
      };
      timer = window.setInterval(() => { if (!state.ptt && !state.muted && text && Date.now() - lastText > 2600) end(text); }, 200);
    } catch (e: any) {
      set({ error: e?.name === 'NotAllowedError' ? 'Allow the microphone to talk with the team' : String(e?.message ?? e) });
      end('');
    }
  });
  return { done, cancel: () => cancel(), send: () => send(), inject: (t: string) => inject(t), release: () => release() };
}

// ---------------------------------------------------------------- the conversation
let session = 0;                                            // bumped when a conversation ends: a loop belonging to an older one stops
let current: { cancel: () => void; send: () => void; inject: (text: string) => void; release: () => void } | null = null;
let cancelAnswer: (() => void) | null = null;          // ends the wait for the teammate's answer (Space pressed over them)
let lastActive = 0;
let typed: string | null = null;                              // something typed while the teammate was talking: it is heard next

/**
 * Wait for the answer to what was just said and read it out in the speaker's voice: a person's turn ends with their answer, the
 * team's when the room goes quiet. Resolves once everything was heard (or the turn failed, or the conversation ended).
 */
function answers(thread: string, kind: 'person' | 'team', gen: number, first: string | null): Promise<void> {
  return new Promise((resolve) => {
    let idle = false;
    const offs: Array<() => void> = [];
    const finish = () => { offs.forEach((f) => f()); if (cancelAnswer === finish) cancelAnswer = null; resolve(); };
    cancelAnswer = finish;
    // each speaker streams: their words are spoken sentence by sentence while the model is still writing
    type Live = { u: Utterance; buf: string; said: string; closed: boolean; who: string };
    const lives = new Map<string, Live>();
    const liveFor = (role: string): Live | null => {
      const who = memberOf(role); if (!who?.speech?.id) return null;
      let l = lives.get(role);
      if (!l) { l = { u: utterance(who.speech.id), buf: '', said: '', closed: false, who: who.name }; lives.set(role, l); l.u.done.catch((e) => set({ error: String(e?.message ?? e) })); set({ phase: 'speaking' }); }
      return l;
    };
    const say = (l: Live, sentences: string[]) => { for (const x of sentences) { for (const piece of spokenText(x)) { if (l.said.length > 1500) break; l.u.push(piece); l.said += (l.said ? ' ' : '') + piece; } } set({ saying: { who: l.who, text: l.said } }); };
    if (kind === 'person' && first) liveFor(first);                      // the socket opens now, while the answer is being written
    offs.push(on('thread-ev', (m: any) => {
      if (gen !== session || m.thread !== thread || !m.role) return;
      const ev = m.ev;
      if (ev.type === 'delta') {
        const l = liveFor(m.role); if (!l || l.closed) return;
        l.buf += ev.text;
        const r = sentencesOf(l.buf); l.buf = r.rest; l.closed = r.closed; say(l, r.done);
      } else if (ev.type === 'tool') {
        // a tool call splits the answer: what was written before it is spoken now, and the next sentence after it is spoken too
        const l = lives.get(m.role);
        if (l) { if (!l.closed) { const r = sentencesOf(l.buf, true); say(l, r.done); } l.buf = ''; l.closed = false; }
      } else if (ev.type === 'turn.done') {
        const l = liveFor(m.role);
        if (l) {
          if (!l.said && !l.buf) l.buf = ev.text ?? '';                    // a brain that did not stream: the whole answer now
          const r = sentencesOf(l.buf, true); l.buf = ''; say(l, r.done);
          // worked with tools first: what was spoken so far was the opening line; the first paragraph of the final answer is the result
          const head = sentencesOf(ev.text ?? '', true).done, plain = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
          if (head.length && !plain(l.said).includes(plain(head.join(' ')).slice(0, 40))) say(l, head);
          l.u.end(); lives.delete(m.role);
        }
        if (kind === 'person') idle = true;
      } else if (ev.type === 'turn.error') { set({ error: ev.message ?? 'the teammate hit a problem' }); for (const l of lives.values()) l.u.end(); idle = true; }
    }));
    offs.push(on('party-idle', (m: any) => { if (gen === session && m.thread === thread) idle = true; }));
    const poll = window.setInterval(() => { if (gen !== session || (idle && !isSpeaking())) { clearInterval(poll); finish(); } }, 200);
    offs.push(() => clearInterval(poll));
    const cap = window.setTimeout(finish, 15 * 60_000);                // real work with tools takes as long as it takes
    offs.push(() => clearTimeout(cap));
  });
}

/** The team is asked to move: "come to me", "go to the meeting room", "go to the sofa", "back to your desks". */
function enact(action: { type: string; who: string[] }) {
  const ids = action.who ?? [];
  if (action.type === 'summon') emit('summon', { ids });
  else if (action.type === 'gather') emit('gather', { ids });
  else if (action.type === 'dismiss') emit('dismiss', { ids });
  else if (action.type === 'sofa') for (const id of ids) emit('command', { role: id, commands: [{ do: '_sit', ms: 45000 }, { do: '_stand' }] });
}

async function loop(pinned: string | null, gen: number) {
  const wid = getState().companyId!, language = getState().company?.company?.language ?? 'en';
  let pin = pinned;
  while (gen === session) {
    set({ phase: 'listening', heard: '', saying: null });
    muted = false;
    const l = listenOnce(language, (t) => gen === session && set({ heard: t }));
    current = l;
    if (typed) { const t0 = typed; typed = null; l.inject(t0); }
    const heard = await l.done;
    if (gen !== session) return;
    if (!heard) {
      if (state.error) return stop();
      if (state.ptt) { if (Date.now() - lastActive > 90_000) return stop(); continue; }      // walkie-talkie: nothing said this time (a tap on Space); a call that sat unused ends quietly
      if (state.muted) { await new Promise((r) => setTimeout(r, 1000)); continue; }      // muted on purpose: the microphone is simply opened again
      return stop();                                                          // nothing was said and the service ended the quiet call (about two minutes): hang up, quietly
    }
    lastActive = Date.now();
    set({ phase: 'thinking', heard, error: '' });
    muted = true;
    try {
      // the server's mediator decides who this was for: a person (a new chat of theirs), the team, or a move for the team
      const r = await api(`/companies/${wid}/voice/say`, { body: { text: heard, ...(pin ? { pinned: pin } : viaTalkButton ? { near: state.near } : {}) } });
      pin = null;
      if (gen !== session) return;
      if (state.holding) continue;                                                       // Space was pressed again meanwhile: whatever they say now comes first
      if (r.mode === 'action') {
        enact(r.action);
        // the one who was asked answers in their own voice; for a group, the first of them; the assistant only when nobody in particular was named
        const crew: any[] = getState().company?.crew ?? [];
        const by = crew.find((c: any) => c.id === (r.by ?? r.action?.who?.[0]) && c.speech?.id) ?? crew.find((c: any) => c.role === 'companion');
        if (r.ack && by?.speech?.id) { set({ phase: 'speaking', saying: { who: by.name, text: r.ack } }); await speak(r.ack, by.speech.id); }
      } else if (r.mode === 'person') {
        set({ target: r.who[0] });
        setState((s) => ({ threadsVersion: s.threadsVersion + 1 }));                    // their new chat shows up in their conversations
        if (r.newChat) emit('focus-thread', { thread: r.thread });                      // and is the one on screen if their panel is open
        await answers(r.thread, 'person', gen, r.who[0]);
        if (r.end) set({ target: null });                                                 // goodbye: the talk with them is over
      } else {
        set({ target: null });
        await answers(r.thread, 'team', gen, r.who[0]);
      }
    } catch (e: any) { set({ error: e.message }); toast({ kind: 'error', title: e.message }); return stop(); }
  }
}

/** Talk out loud: say anything, the mediator works out whether it is for the team or one person. */
export function startAllHands() { viaTalkButton = true; begin(null); }
/** Push to talk: hold Space to speak (it starts the call if there is none), let go and it is sent; Space over a teammate talking interrupts them. */
export function pttDown() {
  if (state.holding) return;
  const fresh = state.mode === 'off';
  if (fresh) { viaTalkButton = true; begin(null, true); }
  lastActive = Date.now();
  set({ holding: true, ptt: true, muted: false });                                // Space: the microphone is open for as long as it is held
  if (!fresh && (state.phase === 'speaking' || state.phase === 'thinking')) { stopSpeaking(); cancelAnswer?.(); }
}
export function pttUp() {
  if (!state.holding) return;
  lastActive = Date.now();
  set({ holding: false, muted: true });                                           // let go: it is sent, and the microphone is muted until Space is pressed again
  current?.release();
}
/** The same, with the call placed to one teammate: what you say first is for them (until you turn to someone else). */
export function startCall(role: string) { viaTalkButton = false; begin(role); }
function begin(pinned: string | null, ptt = false) {
  stop();
  player();                                                   // the click that got us here lets sound play
  const gen = ++session;
  typed = null;
  lastActive = Date.now();
  set({ mode: 'on', target: pinned, phase: 'starting', heard: '', saying: null, error: '', muted: false, ptt, holding: false });
  void loop(pinned, gen);
}
/** Hang up / stop listening, and stop talking. */
export function stop() {
  const wasOn = state.mode !== 'off', wid = getState().companyId;
  session++;
  current?.cancel(); current = null; mic?.stop(); mic = null; stopSpeaking(); muted = false;
  typed = null;
  set({ mode: 'off', phase: 'idle', target: null, heard: '', saying: null, muted: false, ptt: false, holding: false });
  if (wasOn) play('voice.end');                                                   // a tiny sound: the call is over (also when it ended by itself)
  if (wasOn && wid) void api(`/companies/${wid}/voice/end`, { body: {} }).catch(() => {});    // the next talk with a person starts a new chat
}
/** Write instead of speaking while a call is on: it goes where the mediator sends it, and the answer is spoken, like anything said. */
export function sendTyped(text: string) {
  const t = text.trim(); if (!t || state.mode === 'off') return;
  if (current && state.phase === 'listening') current.inject(t);
  else { typed = t; stopSpeaking(); }                                                // it is heard as soon as the teammate stops
}
/** Mute or unmute the microphone (to keep the noise around you out): typing still works. */
export function toggleMute() { state.ptt ? set({ ptt: false, muted: false }) : set({ muted: !state.muted }); }      // unmuting during walkie-talkie puts the microphone back to always-open
/** Send what has been heard so far, without waiting for the end of the sentence to be detected. */
export function sendNow() { current?.send(); }
/** Interrupt the teammate who is talking and go back to listening. */
export function interrupt() { stopSpeaking(); }

/** The first day: the assistant welcomes the CEO and each teammate says who they are, in their own voice, one after the other. */
export async function introduce(wid: string) {
  const company = getState().company?.company, crew: any[] = getState().company?.crew ?? [];
  if (!company || getState().companyId !== wid || state.mode !== 'off') return;
  const gen = ++session;
  player();
  const lines: Array<{ who: any; text: string }> = [];
  const dot = crew.find((c) => c.role === 'companion');
  if (dot?.speech && (company.language ?? 'en') === 'en') lines.push({ who: dot, text: `Welcome to ${company.name}! I am ${dot.name}, your assistant. Let me introduce the team.` });
  for (const m of crew) if (m.role === 'agent' && m.speech && m.intro) lines.push({ who: m, text: m.intro });
  // the first day: the whole team comes over to the CEO while they say who they are, so they can be seen, then they go back to their desks
  const team = crew.filter((c) => c.role === 'agent').map((c) => c.id);
  if (team.length) emit('summon', { ids: team });
  try {
    for (const l of lines) {
      if (gen !== session) return;
      set({ phase: 'speaking', saying: { who: l.who.name, text: spokenText(l.text).join(' ') } });
      if (l.who.role === 'agent') void api(`/companies/${wid}/allhands/intro`, { body: { role: l.who.id } }).catch(() => {});       // and it is written in the all-hands chat
      await speak(l.text, l.who.speech.id);
    }
  } finally {
    if (gen === session) set({ phase: 'idle', saying: null });
    if (team.length) setTimeout(() => emit('dismiss', { ids: team }), 2500);
  }
}
