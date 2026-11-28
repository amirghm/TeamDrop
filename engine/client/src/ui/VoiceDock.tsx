// The way to talk with the team out loud: one round button. Tap it, speak, and the right teammate answers in their own voice;
// everything said lands in the "All hands" room (the chat button next to it). A call with one teammate starts from their panel.
import { api } from '../api';
import { play } from '../audio/sfx';
import { memberOf, setState, toast, useStore } from '../store';
import { sendNow, startAllHands, stop, toggleMute, useVoice } from '../voice';
import type { VoiceState } from '../voice';

const Mic = () => <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 00-3 3v7a3 3 0 006 0V5a3 3 0 00-3-3z" /><path d="M19 10v2a7 7 0 01-14 0v-2M12 19v3M8 22h8" /></svg>;
export const MicOn = () => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 00-3 3v7a3 3 0 006 0V5a3 3 0 00-3-3z" /><path d="M19 10v2a7 7 0 01-14 0v-2M12 19v3" /></svg>;
export const MicOff = () => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 1l22 22" /><path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V5a3 3 0 00-5.94-.6" /><path d="M17 16.95A7 7 0 015 12v-2M19 10v2a7 7 0 01-.11 1.23M12 19v3" /></svg>;
const Hang = () => <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>;
const HINT: Record<string, string> = { starting: 'Starting the microphone…', listening: 'Listening… go ahead', thinking: 'Thinking…', speaking: 'Speaking… Space to interrupt' };
const PHASE: Record<string, string> = { starting: 'Starting the microphone…', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' };

/** What is being said: who you are talking with, what was heard from you, and the answer being read out. */
export function VoiceCaption({ v, compact = false, onOpen }: { v: VoiceState; compact?: boolean; onOpen?: () => void }) {
  const active = v.mode !== 'off', who = v.target ? memberOf(v.target) : null;
  if (!(active || v.error || v.saying)) return null;
  return (
    <>
        <div className={`voice-caption ${v.error ? 'err' : ''} ${onOpen && !v.error ? 'open' : ''}`} role="status" aria-live="polite"
          {...(onOpen && !v.error ? { tabIndex: 0, title: who ? `Open the chat with ${who.name}` : 'Open the all-hands chat', onClick: onOpen, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); } } : {})}>
          {v.error ? <span>{v.error}</span> : <>
            <small>{who ? `Talking with ${who.name}` : active ? 'All hands' : 'Meet the team'} · {v.muted ? 'Muted' : PHASE[v.phase] ?? ''}</small>
            {/* in a chat panel the exchange is the chat itself: only what is being heard from you shows, until it is sent */}
            {v.heard && (!compact || v.phase === 'listening' || v.phase === 'starting') && <div className="you"><b>You</b> {v.heard}</div>}
            {v.heard && v.phase === 'listening' && <button type="button" className="btn small primary voice-send" onClick={(e) => { e.stopPropagation(); play('ui.click'); sendNow(); }}>Send now</button>}
            {!compact && v.saying && <div className="them"><b>{v.saying.who}</b> {v.saying.text}</div>}
          </>}
        </div>
    </>
  );
}

/** At the end of a conversation panel while a talk is on: what is being said, and the button to hang up. */
export function VoicePanelBar() {
  const v = useVoice();
  if (v.mode === 'off') return null;
  return (
    <div className="voice-bar">
      <VoiceCaption v={v} compact />
      <button type="button" className="btn hangup" onClick={() => { play('ui.click'); stop(); }}>Hang up</button>
    </div>
  );
}

export function VoiceDock() {
  const v = useVoice(), wid = useStore((s) => s.companyId)!;
  const talkingTo = useStore((s) => s.talkingTo), partyId = useStore((s) => s.partyId), modal = useStore((s) => s.modal);
  const active = v.mode !== 'off', who = v.target ? memberOf(v.target) : null;
  // next to a teammate the big button talks to them; away from everyone it is the whole team (all hands)
  const nearName = v.near ? memberOf(v.near)?.name ?? null : null, audience = nearName ?? 'All hands';
  if (talkingTo || partyId || modal) return null;                            // a panel is open: a call's captions and its hang-up button are in the panel
  // the caption opens where the conversation is: the chat with the teammate you are talking with, or the all-hands room
  const openChat = async () => {
    play('ui.open');
    if (who) { setState({ modal: null, partyEdit: null, partyId: null, talkingTo: who.id }); return; }
    try { const r = await api(`/companies/${wid}/allhands`); setState({ modal: null, talkingTo: null, partyEdit: null, partyId: r.party }); }
    catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  return (
    <div className="voice-dock" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <VoiceCaption v={v} onOpen={openChat} />
      <div className="voice-row">
        {active && <button type="button" className={`voice-mute ${v.muted ? 'on' : ''}`} aria-pressed={v.muted} aria-label={v.muted ? 'Unmute the microphone' : 'Mute the microphone'}
          title={v.muted ? 'Muted: nothing you say is sent. Tap to unmute' : 'Mute: stop sending what you say'} onClick={() => { play('ui.click'); toggleMute(); }}>{v.muted ? <MicOff /> : <MicOn />}</button>}
        <button type="button" className={`voice-btn ${active ? `on ${v.phase}` : ''}`} aria-label={active ? 'Stop talking' : `Talk to ${nearName ?? 'the team'}`} title={active ? 'Hang up' : `Talk to ${nearName ?? 'the team'}: tap and speak`}
          onClick={() => { play('ui.click'); if (active) stop(); else startAllHands(); }}>
          {active ? <Hang /> : <Mic />}
        </button>
      </div>
      {/* always one line, so the buttons never move: what it says follows the call */}
      <small className={`voice-hint ${active && v.muted && !v.holding && (v.phase === 'listening' || v.phase === 'starting') ? 'muted' : ''}`}>{!active ? `Hold Space to talk to ${nearName ?? 'the team'}` : v.holding ? `${audience} · Listening…` : v.muted && (v.phase === 'listening' || v.phase === 'starting') ? (v.ptt ? 'Muted · hold Space to talk' : 'Muted: nothing is sent') : `${audience} · ${HINT[v.phase] ?? 'Listening…'}`}</small>
    </div>
  );
}
