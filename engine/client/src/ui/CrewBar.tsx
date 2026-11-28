// Every crew member at a glance: portrait, working / waiting-for-you marks, and "+" to add an agent.
import { IconButton } from './IconButton';
import { useState } from 'react';
import { api, artImage } from '../api';
import { emit, setState, toast, useStore } from '../store';
import { play } from '../audio/sfx';
import { loadGenerated } from '../game/pixels';
import { Portrait } from './Portrait';
import { AvatarPicker } from './AvatarPicker';
import { useBrainChoices } from './MemberSettings';
import { ModelPicker } from './ModelPicker';
import { FolderPicker, useFolderDialog } from './FolderPicker';

const tail = (p: string) => { const parts = p.split('/').filter(Boolean); return parts.length > 3 ? `…/${parts.slice(-2).join('/')}` : p; };
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'agent';

export function CrewBar() {
  const company = useStore((s) => s.company);
  const talkingTo = useStore((s) => s.talkingTo);
  const modal = useStore((s) => s.modal);
  const live = useStore((s) => s.live);
  const working = new Set(Object.values(live).filter((l: any) => l.working).map((l: any) => l.role));
  return (
    <>
      <nav className="crew-bar panel" aria-label="Crew" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        {company.crew.map((c: any) => (
          <button key={c.id} className={`cb-item ${talkingTo === c.id ? 'on' : ''} ${working.has(c.id) ? 'working' : ''}`}
            title={`${c.name}${c.job ? ` · ${c.job}` : ''}`} onClick={() => { play('ui.open'); setState({ talkingTo: c.id }); }}>
            <Portrait role={c.id} size={32} />
            {working.has(c.id) && <span className="cb-work">⚒</span>}
          </button>
        ))}
        <button className="cb-item cb-add" title="Add an agent" onClick={() => { play('ui.open'); setState({ modal: 'add' }); }}>+</button>
      </nav>
      {modal === 'add' && <AddAgent onClose={() => setState({ modal: null })} />}
    </>
  );
}

function AddAgent({ onClose }: { onClose: () => void }) {
  const wid = useStore((s) => s.companyId)!;
  const company = useStore((s) => s.company);
  const comp = company.crew.find((c: any) => c.role === 'companion');
  const agents = (company.crew ?? []).filter((c: any) => c.role === 'agent');
  const defaultAvatar = `agent_${(agents.length % 14) + 1}`;
  const [f, setF] = useState({
    name: '',
    job: '',
    function: '',
    avatar: defaultAvatar,
    brain: { provider: comp?.brain?.provider ?? 'none', name: comp?.brain?.name, model: comp?.brain?.model ?? '' },
  });
  const [folder, setFolder] = useState('');
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const { native, choose } = useFolderDialog('fs.write');
  const { opts, choices, label, failed } = useBrainChoices(wid);
  const brainValue = `${f.brain.provider}${f.brain.name ? '#' + f.brain.name : ''}`;
  if (opts && !choices.some((p) => p.value === brainValue)) choices.push({ value: brainValue, label: `${label(f.brain.provider)} (not found here)` });
  const defaultWs = `${company.benches?.base ?? ''}/${slug(f.name)}`;
  const ws = folder.trim() || defaultWs;
  const pickFolder = async () => {
    if (!native) { setTyping(true); return; }
    try { const p = await choose(folder.trim() || defaultWs || company.benches?.base); if (p) setFolder(p); } catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  const add = async () => {
    setBusy(true);
    try {
      const trimmedFolder = folder.trim();
      const w = await api(`/companies/${wid}/crew`, { body: { ...f, ...(trimmedFolder ? { bench: trimmedFolder } : {}) } });
      await loadGenerated(w.art.atlas, (name) => artImage(name));
      setState({ company: w, talkingTo: w.added, modal: null });
      emit('company', w);
      play('seal.approved');
    }
    catch (e: any) { toast({ kind: 'error', title: e.message }); } finally { setBusy(false); }
  };
  return (
    <div className="modal-bg" onPointerDown={(e) => e.stopPropagation()} onClick={onClose}>
      <form className="modal panel add-agent" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <header className="row between"><h2>New agent</h2><IconButton icon="close" title="Close" onClick={onClose} /></header>
        <p className="muted">An agent is a name, a job title and a job description. It uses your companion's brain unless you pick another.</p>
        <div className="add-agent-face-row">
          <div className="add-agent-preview">
            <Portrait avatar={f.avatar} size={54} />
          </div>
          <div className="add-agent-picker-col">
            <span className="field-label">Choose face</span>
            <AvatarPicker
              value={f.avatar}
              onChange={(avatar) => setF({ ...f, avatar })}
              avatars={company?.art?.agent_avatars}
              columns={7}
              size={34}
            />
          </div>
        </div>
        <label>Name<input className="field" dir="auto" autoFocus value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Job title<input className="field" dir="auto" value={f.job} maxLength={40} placeholder="e.g. Researcher" onChange={(e) => setF({ ...f, job: e.target.value })} /></label>
        <label>Job description<textarea className="field" dir="auto" rows={3} value={f.function} maxLength={400} placeholder="What they do for you" onChange={(e) => setF({ ...f, function: e.target.value })} /></label>
        <div className="row">
          <label className="grow">Brain<select className="field" value={brainValue} onChange={(e) => { const [provider, name] = e.target.value.split('#'); setF({ ...f, brain: { provider, name: name || undefined, model: '' } }); }}>
            {choices.length ? choices.map((p) => <option key={p.value} value={p.value}>{p.label}</option>) : <option value={brainValue}>{failed ? 'Cannot reach the server, retrying…' : 'Loading…'}</option>}</select></label>
          <label className="grow">Model<ModelPicker wid={wid} provider={f.brain.provider} name={f.brain.name} tier="balanced" value={f.brain.model || undefined} onChange={(model) => setF({ ...f, brain: { ...f.brain, model: model ?? '' } })} /></label>
        </div>
        <section className="project-folder">
          <b>Initial folder <span className="muted">(optional)</span></b>
          <div className="pf-row">
            {folder ? <code className="pf-path" title={folder}>{tail(folder)}</code> : <span className="muted">None: chats start on its own workbench</span>}
            <button type="button" className="btn small" onClick={pickFolder}>{folder ? 'Change' : 'Choose a folder'}</button>
            {folder && <button type="button" className="btn small" onClick={() => { setFolder(''); setTyping(false); }}>Clear</button>}
          </div>
          {typing && <FolderPicker label="Folder" value={folder} onChange={setFolder} capability="fs.write" />}
          <p className="muted small"><bdi>{f.name.trim() || 'The agent'}</bdi> always has a workbench of its own. A folder you pick here is where its chats start: it can read and change files there, and read the project folder. Anything else needs a signoff you approve.</p>
        </section>
        <div className="row end"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.name.trim()}>Add to crew</button></div>
      </form>
    </div>
  );
}
