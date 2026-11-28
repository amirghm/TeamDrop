// Settings of one teammate: name, job title, job description, personality, the brain they think with, their
// workbenches, their vault and their memory.
import { IconButton } from './IconButton';
import { useEffect, useState } from 'react';
import { api, artImage } from '../api';
import { emit, memberOf, setState, toast, useStore } from '../store';
import { play } from '../audio/sfx';
import { loadGenerated } from '../game/pixels';
import { Portrait } from './Portrait';
import { AvatarPicker } from './AvatarPicker';
import { useConfirm } from './ConfirmDialog';
import { ModelPicker } from './ModelPicker';
import { Workbenches } from './Workbenches';
import { VaultPanel } from './VaultPanel';
import { MemoryPanel } from './MemoryPanel';
import { MemberSignoffs } from './SignoffsList';
import { AddYourBrain } from './AddYourBrain';

/** The brains this company can use: detected CLIs plus the API endpoints set up in Settings. */
export function useBrainChoices(wid: string) {
  const [opts, setOpts] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  // the server may be restarting (development) or slow: keep trying instead of leaving the list empty for good
  const [round, setRound] = useState(0);
  useEffect(() => {
    let stop = false, timer: any, tries = 0;
    const load = () => api(`/companies/${wid}/settings`).then((o) => { if (!stop) { setOpts(o); setFailed(false); } }).catch(() => {
      if (stop) return;
      setFailed(true); if (++tries < 20) timer = setTimeout(load, Math.min(500 * tries, 3000));
    });
    load();
    return () => { stop = true; clearTimeout(timer); };
  }, [wid, round]);
  const label = (id: string) => opts?.catalog.find((x: any) => x.id === id)?.label ?? id;
  const choices = opts ? [{ value: 'none', label: 'No brain yet' },
    ...opts.detected.map((d: any) => ({ value: d.id, label: d.label })),
    ...opts.providers.map((p: any) => ({ value: `${p.id}#${p.name ?? ''}`, label: `${label(p.id)}${p.name ? ' · ' + p.name : ''}` }))] : [];
  return { opts, choices, label, failed, reload: () => setRound((n) => n + 1) };
}

export function MemberSettings({ id }: { id: string }) {
  const wid = useStore((s) => s.companyId)!;
  const company = useStore((s) => s.company);
  const c = memberOf(id);
  const agents = (company?.crew ?? []).filter((m: any) => m.role === 'agent');
  const agentIdx = agents.findIndex((m: any) => m.id === id);
  const fallbackAvatar = `agent_${((agentIdx >= 0 ? agentIdx : 0) % 14) + 1}`;
  const [f, setF] = useState<any>(() => ({ name: c.name, job: c.job ?? '', function: c.function ?? '', personality: c.personality ?? '', avatar: c.avatar || fallbackAvatar, form: c.look?.form ?? 'person', brain: { provider: c.brain?.provider ?? 'none', name: c.brain?.name, model: c.brain?.model ?? '' } }));
  const { opts, choices, label, failed, reload } = useBrainChoices(wid);
  const [confirm, dialog] = useConfirm();
  const close = () => setState({ modal: null });
  const brainValue = `${f.brain.provider}${f.brain.name ? '#' + f.brain.name : ''}`;
  if (opts && !choices.some((p) => p.value === brainValue)) choices.push({ value: brainValue, label: `${label(f.brain.provider)} (not found here)` });
  const save = async () => {
    try {
      const w = await api(`/companies/${wid}/crew/${id}`, { method: 'PUT', body: f });
      await loadGenerated(w.art.atlas, (name) => artImage(name));
      setState({ company: w, modal: null }); emit('company', w); play('seal.approved');
    } catch (e: any) { toast({ kind: 'error', title: e.message }); play('ui.error'); }
  };
  const remove = async () => {
    if (!(await confirm({ title: `Remove ${c.name}?`, body: `${c.name} leaves the team and loses every sign-off you granted. Their house and workbench folders stay on your disk.`, ok: 'Remove', danger: true }))) return;
    try {
      const w = await api(`/companies/${wid}/crew/${id}`, { method: 'DELETE' });
      await loadGenerated(w.art.atlas, (name) => artImage(name));
      setState({ company: w, modal: null, talkingTo: null }); emit('company', w);
    }
    catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  return (
    <div className="modal-bg" onPointerDown={(e) => e.stopPropagation()} onClick={close}>
      <div className="modal panel member-settings" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        <header className="row between"><h2><bdi>{f.name}</bdi> <small>{c.role === 'companion' ? (c.job || 'Secretary') : 'agent'}</small></h2><IconButton icon="close" title="Close" onClick={close} /></header>
        <div className="cs-grid">
          <div className="cs-preview">
            <Portrait role={id} avatar={c.role === 'agent' ? f.avatar : undefined} size={96} />
            {c.role === 'agent' && (
              <div className="cs-avatar-box">
                <span className="cs-avatar-label">Change face</span>
                <AvatarPicker
                  value={f.avatar}
                  onChange={(avatar) => setF({ ...f, avatar })}
                  avatars={company?.art?.agent_avatars}
                  columns={4}
                  size={34}
                />
              </div>
            )}
          </div>
          <div className="cs-fields">
            <label>Name<input className="field" dir="auto" value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label>Job title<input className="field" dir="auto" value={f.job} maxLength={40} placeholder="e.g. Writer" onChange={(e) => setF({ ...f, job: e.target.value })} /></label>
            {c.role === 'agent' && <label>Job description<textarea className="field" dir="auto" rows={3} value={f.function} maxLength={400} placeholder="What they do for you" onChange={(e) => setF({ ...f, function: e.target.value })} /></label>}
            <label>Personality<input className="field" dir="auto" value={f.personality} maxLength={200} placeholder="How they speak (optional)" onChange={(e) => setF({ ...f, personality: e.target.value })} /></label>
            <div className="row">
              <label className="grow">Brain<select className="field" value={brainValue} onChange={(e) => { const [provider, name] = e.target.value.split('#'); setF({ ...f, brain: { provider, name: name || undefined, model: '' } }); }}>
                {choices.length ? choices.map((p) => <option key={p.value} value={p.value}>{p.label}</option>) : <option value={brainValue}>{failed ? 'Cannot reach the server, retrying…' : 'Loading…'}</option>}</select></label>
              <label className="grow">Model<ModelPicker wid={wid} provider={f.brain.provider} name={f.brain.name} tier="balanced" value={f.brain.model || undefined} onChange={(model) => setF({ ...f, brain: { ...f.brain, model: model ?? '' } })} /></label>
            </div>
            <AddYourBrain onFound={reload} />
            <Workbenches id={id} />
            <VaultPanel id={id} />
            <MemoryPanel id={id} />
            <MemberSignoffs id={id} />
          </div>
        </div>
        <div className="row between modal-foot">
          {c.role === 'agent' ? <button className="btn danger" onClick={remove}>Remove from crew</button> : <span />}
          <span className="row"><button className="btn" onClick={close}>Cancel</button><button className="btn primary" onClick={save}>Save</button></span>
        </div>
        {dialog}
      </div>
    </div>
  );
}
