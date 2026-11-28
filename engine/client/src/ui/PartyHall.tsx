// The Meeting Room: your projects. A project is a name, a goal and one or more teammates who work together in one shared
// chat. The first member leads: they answer first, and hand work to the others.
import { IconButton } from './IconButton';
import { useState } from 'react';
import { api } from '../api';
import { emit, setState, toast, useStore } from '../store';
import { play } from '../audio/sfx';
import { Portrait } from './Portrait';
import { useConfirm } from './ConfirmDialog';

const close = () => setState({ modal: null, partyEdit: null });

export function PartyHall() {
  const company = useStore((s) => s.company);
  const edit = useStore((s) => s.partyEdit);
  const wid = useStore((s) => s.companyId)!;
  const parties: any[] = (company.parties ?? []).filter((p: any) => !p.all_hands);        // projects only: the all-hands room has its own row
  const openAllHands = async () => {
    play('ui.open');
    try { const r = await api(`/companies/${wid}/allhands`); setState({ modal: null, partyEdit: null, talkingTo: null, partyId: r.party }); }
    catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  const open = (id: string) => { play('ui.open'); setState({ modal: null, partyEdit: null, talkingTo: null, partyId: id }); };
  const editing = edit === null ? null : edit === '' ? {} : parties.find((p) => p.id === edit) ?? null;
  return (
    <div className="modal-bg" onPointerDown={(e) => e.stopPropagation()} onClick={close}>
      <div className="modal panel party-hall" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        <header className="row between">
          <h2>{editing ? (editing.id ? 'Edit project' : 'New project') : 'Meeting Room'}</h2>
          <span className="row">
            {editing && <button className="btn small" onClick={() => setState({ partyEdit: null })}>← All projects</button>}
            <IconButton icon="close" title="Close" onClick={close} />
          </span>
        </header>
        {editing
          ? <PartyForm key={editing.id ?? 'new'} party={editing} onDone={(id) => { setState({ partyEdit: null }); if (id) open(id); }} />
          : (
            <>
              <p className="muted">A project is a group of teammates with a goal, working together in one shared chat. Write in the chat and they join you, answer and hand work to each other until the job is done.</p>
              <div className="party-list">
                <div className="party-item all-hands">
                  <button type="button" className="party-open" aria-label="Open the all-hands chat" onClick={openAllHands}>
                    <span className="party-title">All hands</span>
                    <span className="party-goal muted">The whole team in one chat. Everything you say to them by voice lands here.</span>
                  </button>
                  <div className="row party-item-actions"><button className="btn small primary" onClick={openAllHands}>Open chat</button></div>
                </div>
                {parties.length === 0 && <p className="empty">No projects yet. Form one: give it a name, a goal and the members.</p>}
                {parties.map((p) => (
                  <div key={p.id} className="party-item">
                    <button type="button" className="party-open" aria-label={`Open ${p.name} chat`} onClick={() => open(p.id)}>
                      <span className="party-title" dir="auto">{p.name}</span>
                      <span className="party-crew">{p.members.map((m: string, i: number) => <span key={m} className={i === 0 ? 'lead' : ''} title={i === 0 ? 'leader' : ''}><Portrait role={m} size={28} /></span>)}</span>
                      {p.goal && <span className="party-goal muted" dir="auto">{p.goal}</span>}
                    </button>
                    <div className="row party-item-actions"><button className="btn small primary" onClick={() => open(p.id)}>Open chat</button><button className="btn small" onClick={() => setState({ partyEdit: p.id })}>Edit</button></div>
                  </div>
                ))}
              </div>
              <div className="row end"><button className="btn primary" onClick={() => { play('ui.click'); setState({ partyEdit: '' }); }}>+ New project</button></div>
            </>
          )}
      </div>
    </div>
  );
}

function PartyForm({ party, onDone }: { party: any; onDone: (openId?: string) => void }) {
  const wid = useStore((s) => s.companyId)!;
  const crew: any[] = useStore((s) => s.company.crew);
  const [name, setName] = useState<string>(party.name ?? '');
  const [goal, setGoal] = useState<string>(party.goal ?? '');
  const [members, setMembers] = useState<string[]>(party.members ?? []);
  const [busy, setBusy] = useState(false);
  const [confirm, dialog] = useConfirm();
  const apply = (w: any) => { setState({ company: w }); emit('company', w); };
  const toggle = (id: string) => setMembers((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const save = async () => {
    setBusy(true);
    try {
      const body = { name, goal, members };
      const w = party.id ? await api(`/companies/${wid}/parties/${party.id}`, { method: 'PUT', body }) : await api(`/companies/${wid}/parties`, { body });
      apply(w); play('seal.approved'); onDone(party.id ? undefined : w.added);
    } catch (e: any) { toast({ kind: 'error', title: e.message }); play('ui.error'); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!(await confirm({ title: `Disband ${party.name}?`, body: 'The project is removed. Its chats stay on your disk.', ok: 'Disband', danger: true }))) return;
    try { apply(await api(`/companies/${wid}/parties/${party.id}`, { method: 'DELETE' })); onDone(); } catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  return (
    <form className="party-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label>Name<input className="field" dir="auto" autoFocus value={name} maxLength={60} placeholder="e.g. Launch plan" onChange={(e) => setName(e.target.value)} /></label>
      <label>Goal<textarea className="field" dir="auto" rows={3} value={goal} maxLength={2000} placeholder="What this project is here to get done" onChange={(e) => setGoal(e.target.value)} /></label>
      <div>
        <b className="small">Members</b> <span className="muted small">(the first one you pick leads)</span>
        <div className="party-pick">
          {crew.map((c) => {
            const at = members.indexOf(c.id);
            return <button type="button" key={c.id} className={`chip ${at >= 0 ? 'on' : ''}`} onClick={() => toggle(c.id)}>{at === 0 ? '♛ ' : at > 0 ? `${at + 1}. ` : ''}<bdi>{c.name}</bdi>{c.job && <> · <bdi>{c.job}</bdi></>}</button>;
          })}
        </div>
      </div>
      <div className="row between">
        {party.id ? <button type="button" className="btn danger" onClick={remove}>Disband</button> : <span />}
        <span className="row"><button type="button" className="btn" onClick={() => onDone()}>Cancel</button><button className="btn primary" disabled={busy || !name.trim() || !members.length}>{party.id ? 'Save' : 'Form the project'}</button></span>
      </div>
      {dialog}
    </form>
  );
}
