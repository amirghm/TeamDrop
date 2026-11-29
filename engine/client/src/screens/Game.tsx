// The game screen: the Phaser map underneath, React panels on top, live server events wired to both.
import { useEffect, useRef, useState } from 'react';
import Phaser from 'phaser';
import { api, artImage, connect } from '../api';
import { announceAsking, closeTop, emit, getState, on, setOpenSignoffs, setState, toast, useStore } from '../store';
import { play } from '../audio/sfx';
import { initNotifications, notify } from '../notify';
import { CompanyScene } from '../game/CompanyScene';
import { PANELS } from '../game/commands';
import { loadGenerated } from '../game/pixels';
import { applyUiTheme, resetUiTheme, brandPalette, BODY_FONT } from '../theme';
import { Hud } from '../ui/Hud';
import { CrewBar } from '../ui/CrewBar';
import { MemberPanel } from '../ui/MemberPanel';
import { MemberSettings } from '../ui/MemberSettings';
import { PartyHall } from '../ui/PartyHall';
import { PartyPanel } from '../ui/PartyPanel';
import { Settings } from '../ui/Settings';
import { RequestDialog } from '../ui/Requests';
import { BrowserModal } from '../ui/BrowserModal';
import { Toasts } from '../ui/Toasts';
import { AgentBalloons } from '../ui/AgentBalloons';
import { VoiceDock } from '../ui/VoiceDock';
import { stop as stopVoice, introduce, pttDown, pttUp } from '../voice';
import { lastActivityLine } from '../activity';
import { useHintShown } from '../ui/hintPref';

export function Game({ wid, onExit }: { wid: string; onExit: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const company = useStore((s) => s.company);
  const showHint = useHintShown();
  const talkingTo = useStore((s) => s.talkingTo);
  const modal = useStore((s) => s.modal);
  const partyId = useStore((s) => s.partyId);
  const [err, setErr] = useState<string | null>(null);
  // the interface follows the company's brand colors, also when they are changed in Settings
  const brandColors = company?.company?.brand?.colors?.join(',') ?? '';
  useEffect(() => { if (company?.theme) applyUiTheme(brandPalette(brandColors ? brandColors.split(',') : [], company.theme.palette)); }, [brandColors]);

  // load the company, then start Phaser once the art and fonts are ready
  useEffect(() => {
    let game: Phaser.Game | null = null, dead = false, offIntro: (() => void) | null = null;
    (async () => {
      try {
        const w = await api(`/companies/${wid}/company`);
        if (dead) return;
        await loadGenerated(w.art.atlas, (name) => artImage(name));
        setState({ companyId: wid, company: w, talkingTo: null, modal: null, partyId: null, partyEdit: null, live: {}, browsers: {}, activityNotes: {}, openSignoffs: [], request: null });
        void loadOpenSignoffs(wid);
        // a company that was just dropped: the team introduces itself out loud, once
        try { if (sessionStorage.getItem('td.intro') === wid) { sessionStorage.removeItem('td.intro'); offIntro = on('scene-ready', () => { offIntro?.(); setTimeout(() => void introduce(wid), 1200); }); } } catch { /* storage unavailable */ }       // once the office is on screen, so the team can walk over                    // requests for access that were waiting before this window opened
        // what each member's browser last showed (a window opened after they stopped browsing)
        for (const c of w.crew) api(`/companies/${wid}/browser/${c.id}`).then((f) => { if (!dead && f?.image) handleBrowser({ ...f, role: c.id, active: false }); }).catch(() => {});
        applyUiTheme(brandPalette(w.company?.brand?.colors, w.theme.palette));
        await Promise.all(['400', '600', '700'].map((weight) => document.fonts.load(`${weight} 8px "${BODY_FONT}"`)));
        if (dead) return;
        game = new Phaser.Game({
          type: Phaser.AUTO, parent: host.current!, backgroundColor: w.theme.palette?.ink ?? '#111',
          scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
          render: { antialias: true, pixelArt: false, roundPixels: false },
          physics: { default: 'arcade', arcade: { debug: false } }, scene: [],
          input: { windowEvents: false },
        });
        game.scene.add('company', CompanyScene, true, { company: w });
        if (import.meta.env.DEV) (window as any).__tdGame = game;
      } catch (e: any) { setErr(e.message); }
    })();
    return () => { dead = true; offIntro?.(); game?.destroy(true); resetUiTheme(); stopVoice(); };
  }, [wid]);

  // walkie-talkie: hold Space to talk (it starts the call), let go to send; Space over a teammate who is talking interrupts them
  useEffect(() => {
    const typing = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (el.isContentEditable || /^(INPUT|SELECT)$/.test(el.tagName) || (el.tagName === 'TEXTAREA' && !(el as HTMLTextAreaElement).readOnly)); };
    let held = false;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (held) { e.preventDefault(); return; }                                       // key repeat while held
      if (typing(e.target) || getState().modal || document.querySelector('.confirm-bg')) return;
      e.preventDefault(); held = true;
      (document.activeElement as HTMLElement | null)?.blur?.();                       // a focused button would also "click" on Space
      pttDown();
    };
    const up = (e: KeyboardEvent) => { if (e.code !== 'Space' || !held) return; e.preventDefault(); held = false; pttUp(); };
    const lost = () => { if (held) { held = false; pttUp(); } };
    window.addEventListener('keydown', down, true); window.addEventListener('keyup', up, true); window.addEventListener('blur', lost);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', lost); };
  }, []);

  // live events
  useEffect(() => {
    const refreshCompany = () => api(`/companies/${wid}/company`).then(async (w) => { await loadGenerated(w.art.atlas, (name) => artImage(name)); setState({ company: w }); emit('company', w); });
    const meetings = new Map<string, string[]>();
    const close = connect(wid, (m) => {
      if (m.type === 'connection.restored') { setState((s) => ({ threadsVersion: s.threadsVersion + 1, live: {} })); void refreshCompany(); void loadOpenSignoffs(wid); }
      if (m.type === 'company') void refreshCompany().catch((e) => toast({ kind: 'error', title: e.message }));
      if (m.type === 'thread.event') handleThreadEvent(m);
      if (m.type === 'thread.deleted') {
        setOpenSignoffs((list) => list.filter((w) => w.thread !== m.thread));
        setState((s) => {
          const live = { ...s.live };
          delete live[m.thread];
          const activityNotes = Object.fromEntries(Object.entries(s.activityNotes).filter(([, note]) => note.thread !== m.thread));
          return { live, activityNotes, threadsVersion: s.threadsVersion + 1 };
        });
      }
      // a project's chat starts: its team meets around the meeting table; when it is done they go back to their desks
      if (m.type === 'party.gather') { meetings.set(m.thread, m.members); emit('gather', { ids: m.members }); }
      // the meeting ends with the project's turns, however they end (done, or an error): everyone goes back to their desk
      if (m.type === 'party.idle') emit('party-idle', m);
      if (m.type === 'party.done' || m.type === 'party.idle') { const ids = meetings.get(m.thread) ?? m.members; meetings.delete(m.thread); if (ids?.length) setTimeout(() => emit('meeting-over', { ids }), 3500); }
      if (m.type === 'browser') handleBrowser(m);
      if (m.type === 'profile') setState(s => ({ company: s.company ? { ...s.company, profile: m.profile } : s.company }));
      if (m.type === 'signin') emit('signin', m);
      if (m.type === 'command') {
        emit('command', m);
        for (const c of m.commands ?? []) if (c.do === 'show' && PANELS[c.panel]) setState({ modal: PANELS[c.panel] });
      }
    });
    const offs = [
      on('talk', (role) => setState({ talkingTo: role })),
      on('scene-ready', announceAsking),          // a scene (re)started: tell it who is asking
      on('parties', () => setState({ modal: 'parties', partyEdit: null })),
      on('company-settings', () => setState({ modal: 'company-settings', partyEdit: null })),
    ];
    const stopBadge = initNotifications();
    return () => { close(); offs.forEach((o) => o()); stopBadge(); };
  }, [wid]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setState(closeTop); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (err) return <div className="fatal">{err} <button className="btn" onClick={onExit}>Back</button></div>;
  return (
    <div className="game">
      <div ref={host} className="phaser-host" />
      {company && <Hud onExit={onExit} />}
      {company && <CrewBar />}
      {company && <VoiceDock />}
      {company && <AgentBalloons />}
      {company && talkingTo && <MemberPanel key={`${wid}:${talkingTo}`} id={talkingTo} />}
      {company && partyId && <PartyPanel key={`${wid}:${partyId}`} id={partyId} hidden={!!talkingTo} />}
      {company && modal === 'parties' && <PartyHall />}
      {company && (modal === 'settings' || modal === 'company-settings') && <Settings focusCompany={modal === 'company-settings'} />}
      {company && modal === 'request' && <RequestDialog />}
      {company && modal === 'browser' && <BrowserModal />}
      {company && modal === 'member' && talkingTo && <MemberSettings key={`settings:${talkingTo}`} id={talkingTo} />}
      <Toasts />
      {company && showHint && !talkingTo && !partyId && !modal && <div className="hint">WASD or click to walk · E to talk · hold Space to talk by voice · your secretary waits at the reception · projects meet in the Meeting Room</div>}
    </div>
  );
}

/** Requests for access still waiting for the CEO: their members walk over and ask. */
const loadOpenSignoffs = (wid: string) => api(`/companies/${wid}/signoffs/open`).then((list) => setOpenSignoffs(() => list)).catch(() => {});

/** A frame from a member's browser: keep the latest per member, and tell the map who is browsing right now. */
function handleBrowser(m: any) {
  setState((s) => {
    const next = { ...s.browsers };
    if (m.closed) delete next[m.role];
    else next[m.role] = {
      ...next[m.role],
      ...(m.image ? { url: m.url, title: m.title, image: m.image, signed: !!m.signed } : {}),
      active: !!m.active,
      interactive: !!m.interactive,
      needsHuman: m.needsHuman ?? null,
      at: Date.now(),
    };
    return { browsers: next };
  });
  const b = getState().browsers;
  emit('browsing', Object.keys(b).filter((r) => b[r].active));
  emit('screen-browser', { role: m.role, closed: !!m.closed, image: m.image ?? null, url: m.url ?? '', title: m.title ?? '', active: !!m.active });   // the page on the teammate's monitor
}

const nameOf = (role?: string) => getState().company?.crew?.find((c: any) => c.id === role)?.name ?? 'Someone';
function handleThreadEvent(m: any) {
  emit('thread-ev', m);                                  // the voice loop listens for the answers
  const { thread, role, ev, kind, party } = m;
  const threadKind = kind ?? ev.thread?.kind;
  const partyId = party ?? ev.thread?.party;
  const put = (patch: any) => setState((s) => ({
    live: {
      ...s.live,
      [thread]: {
        ...(s.live[thread] ?? { steps: [], working: false }),
        role,
        thread,
        ...(threadKind ? { kind: threadKind } : {}),
        ...(partyId ? { party: partyId } : {}),
        updatedAt: Date.now(),
        ...patch
      }
    }
  }));
  const steps = () => [...(getState().live[thread]?.steps ?? [])];
  // steps grow in place: text and thinking append to the last step of their kind, tools update by id
  const grow = (type: 'text' | 'thinking', text: string) => {
    const list = steps(), last = list[list.length - 1];
    if (last?.t === type) list[list.length - 1] = { ...last, text: last.text + text }; else list.push({ t: type, text });
    put({ steps: list });
  };
  // The activity balloon owns work text; keep animations without stacking a second speech bubble.
  const react = (reaction: any) => { if (!reaction) return; emit('react', { role, reaction: { ...reaction, balloon: undefined, sfx: undefined } }); };      // animation only: the team's work is silent
  switch (ev.type) {
    case 'turn.start': put({ steps: [], working: true, error: null }); emit('working', { role, working: true }); react(ev.reaction); break;
    case 'delta': grow('text', ev.text); break;
    case 'thinking': grow('thinking', ev.text); break;
    case 'plan': { const list = steps(), i = list.findIndex((s) => s.t === 'plan'); if (i >= 0) list[i] = { t: 'plan', items: ev.items }; else list.push({ t: 'plan', items: ev.items }); put({ steps: list }); break; }
    case 'tool': put({ steps: [...steps(), { t: 'tool', id: ev.id, kind: ev.kind, name: ev.name, target: ev.target, detail: ev.detail, status: 'running' }] }); react(ev.reaction); break;
    case 'tool_result': put({ steps: steps().map((s: any) => (s.t === 'tool' && s.id === ev.id ? { ...s, status: ev.ok ? 'ok' : 'error', output: ev.output, attachments: ev.attachments, ms: ev.ms, test: ev.test } : s)) }); react(ev.reaction); break;
    case 'signoff.request':
      react(ev.reaction);
      setOpenSignoffs((list) => (list.some((w) => w.id === ev.id) ? list : [...list, { id: ev.id, thread, role: ev.role ?? role, capability: ev.capability, scope: ev.scope, why: ev.why, risk: ev.risk, signin: !!ev.signin }]));
      setState((s) => ({ threadsVersion: s.threadsVersion + 1 }));
      notify({ kind: 'attention', title: `${nameOf(ev.role ?? role)} needs your OK`, body: `${getState().company?.permissions?.capabilities?.[ev.capability]?.label ?? ev.capability} ${ev.scope ?? ''}`.trim(), role: ev.role ?? role });
      break;
    case 'signoff.answered': setOpenSignoffs((list) => list.filter((w) => w.id !== ev.id)); setState((s) => ({ threadsVersion: s.threadsVersion + 1 })); break;
    case 'turn.done':
      put({ working: false, steps: [] });
      if (role) {
        const pId = partyId ?? getState().live[thread]?.party;
        setState(s => ({ activityNotes: { ...s.activityNotes, [role]: { text: lastActivityLine(ev.text) || ev.meta?.balloon || '', at: Date.now(), party: pId, thread } } }));
      }
      emit('working', { role, working: false });
      setState((s) => ({ threadsVersion: s.threadsVersion + 1 }));
      notify({ kind: 'done', title: `${nameOf(role)} is done`, body: lastActivityLine(ev.text), role });
      break;
    case 'turn.error':
      put({ working: false, error: ev.message });
      if (role) {
        const pId = partyId ?? getState().live[thread]?.party;
        setState(s => ({ activityNotes: { ...s.activityNotes, [role]: { text: ev.message || 'Something went wrong.', at: Date.now(), error: true, party: pId, thread } } }));
      }
      emit('working', { role, working: false }); react(ev.reaction ?? { anim: 'faint' });
      notify({ kind: 'error', title: `${nameOf(role)} hit a problem`, body: ev.message, role });
      setState((s) => ({ threadsVersion: s.threadsVersion + 1 }));
      break;
    default: setState((s) => ({ threadsVersion: s.threadsVersion + 1 }));
  }
  // what the teammate's monitors show: the turn's steps as they come
  if (role) { const l = getState().live[thread]; emit('screen', { role, working: !!l?.working, steps: l?.steps ?? [] }); }
}

