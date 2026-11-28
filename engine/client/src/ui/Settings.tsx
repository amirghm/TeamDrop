// Company settings: name and purpose, model endpoints (OpenAI-compatible; the key is read from an environment variable
// you name, never stored), the shared drive, the desks folder, the sign-offs you granted, and sound.
import { IconButton } from './IconButton';
import { CompanyProfileFields, profileOf } from './CompanyProfile';
import { useEffect, useRef, useState } from 'react';
import { api, companyLogo } from '../api';
import { emit, setState, toast, useStore } from '../store';
import { play, setSfxVolume } from '../audio/sfx';
import { notify, notifyPrefs, setNotifyPrefs } from '../notify';
import { FolderPicker, useFolderDialog } from './FolderPicker';
import { openAbout, APP_VERSION, BrandIcon } from './Brand';
import { AddYourBrain } from './AddYourBrain';
import { setHintShown, useHintShown } from './hintPref';
import { useConfirm } from './ConfirmDialog';

/** The same test as the server's: a variable name is SHOUTED; anything else in the key box is a key (and is masked). */
const looksLikeEnvName = (s: string) => /^[A-Z_][A-Z0-9_]{1,63}$/.test(String(s).trim());

const tail = (p: string) => { const parts = p.split('/').filter(Boolean); return parts.length > 3 ? `…/${parts.slice(-2).join('/')}` : p; };
const close = () => setState({ modal: null });

export function Settings({ focusCompany = false }: { focusCompany?: boolean }) {
  const wid = useStore((s) => s.companyId)!;
  const company = useStore((s) => s.company);
  const [s, setS] = useState<any>(null);
  const [w, setW] = useState({ name: company.company.name, ...profileOf(company.company) });
  const [logo, setLogo] = useState<File | null>(null);
  const [profile, setProfile] = useState({ name: company.profile?.name ?? '', about: company.profile?.about ?? '' });
  const [saving, setSaving] = useState(false);
  const companyHeading = useRef<HTMLHeadingElement>(null);
  const ready = !!s;
  useEffect(() => { api(`/companies/${wid}/settings`).then(setS).catch((e) => toast({ kind: 'error', title: e.message })); }, [wid]);
  useEffect(() => {
    if (!ready || !focusCompany) return;
    companyHeading.current?.focus({ preventScroll: true });
    companyHeading.current?.scrollIntoView({ block: 'start' });
  }, [ready, focusCompany]);
  if (!s) return null;
  const endpoints: any[] = s.providers.filter((p: any) => p.id === 'openai-compatible');
  const presets = s.catalog.find((c: any) => c.id === 'openai-compatible')?.presets ?? {};
  const setEndpoint = (p: any, patch: any) => setS((x: any) => ({ ...x, providers: x.providers.map((q: any) => (q === p ? { ...q, ...patch } : q)) }));
  const addEndpoint = (name: string) => {
    const p = presets[name] ?? {};
    let n = name, k = 1; while (s.providers.some((q: any) => q.name === n)) n = `${name}-${++k}`;
    setS((x: any) => ({ ...x, providers: [...x.providers, { id: 'openai-compatible', name: n, base_url: p.base_url ?? '', api: p.api, api_key_env: '' }] }));
  };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const logoUpload = logo ? await readLogo(logo) : undefined;
      // the key box takes a key or a variable name: untouched keeps what is saved, emptied forgets it, anything typed is sent for the server to sort out
      const providers = s.providers.map(({ key_input, has_key, ...q }: any) => (key_input === undefined ? q : key_input === '' ? { ...q, api_key_env: '', remove_key: true } : { ...q, api_key: key_input }));
      await api(`/companies/${wid}/settings`, { method: 'PUT', body: { providers } });
      const savedProfile = await api('/profile', { method: 'PUT', body: profile });
      const next = await api(`/companies/${wid}`, { method: 'PUT', body: { ...w, logo_upload: logoUpload } });
      const updated = { ...next, profile: savedProfile };
      setState({ company: updated, modal: null }); emit('company', updated); play('seal.approved');
    } catch (e: any) { toast({ kind: 'error', title: e.message }); play('ui.error'); }
    finally { setSaving(false); }
  };
  return (
    <div className="modal-bg" onPointerDown={(e) => e.stopPropagation()} onClick={close}>
      <div className="modal panel settings" role="dialog" aria-modal="true" aria-labelledby="settings-heading" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        <header className="row between"><div className="settings-brand"><BrandIcon size={44} /><div><h2 id="settings-heading">Settings</h2><span className="muted small">TeamDrop · v{APP_VERSION}</span></div></div><IconButton icon="close" title="Close" onClick={close} /></header>
        <h3>Your profile</h3>
        <label>Your name<input className="field" dir="auto" autoComplete="nickname" value={profile.name} maxLength={80} placeholder="What should the team call you?" onChange={event => setProfile({ ...profile, name: event.target.value })} /></label>
        <label><span id="profile-about-label">About me</span><textarea dir="auto" aria-labelledby="profile-about-label" className="field" rows={3} value={profile.about} maxLength={2000} placeholder="Your role, interests, and how you like to work." onChange={event => setProfile({ ...profile, about: event.target.value })} /></label>
        <p className="muted small">Shared across your companies in this data folder. Your team uses this as context when you work together.</p>
        <h3 ref={companyHeading} tabIndex={-1}>Company</h3>
        <CompanyLogoField companyId={wid} revision={company.company.logo_revision} file={logo} onChange={setLogo} disabled={saving} />
        <label>Name<input className="field" dir="auto" value={w.name} maxLength={60} onChange={(e) => setW({ ...w, name: e.target.value })} /></label>
        <CompanyProfileFields value={w} onChange={(next) => setW({ ...w, ...next })} />
        <p className="muted small">Every teammate reads this.</p>

        <h3>Models</h3>
        <p className="muted">Found on this computer: {s.detected.map((d: any) => d.label).join(', ') || 'no agent CLI'} <button className="link" onClick={async () => { const d = await api('/detect', { body: {} }).catch(() => null); if (d) setS({ ...s, detected: d }); }}>look again</button>. Pick each member's brain in their settings (⚙).</p>
        <AddYourBrain onFound={(d) => setS({ ...s, detected: d })} />
        <h4>Model endpoints (OpenAI-compatible)</h4>
        {endpoints.map((p, i) => (
          <div key={i} className="endpoint endpoint-row">
            <b>{p.name}</b>
            <input className="field" placeholder="base URL" value={p.base_url ?? ''} onChange={(e) => setEndpoint(p, { base_url: e.target.value })} />
            <span className="key-box">
              <input className="field" type={looksLikeEnvName(p.key_input ?? p.api_key_env ?? '') ? 'text' : 'password'} autoComplete="off" spellCheck={false} title="Paste a key or an environment variable name. A saved key is never shown; paste a new one to replace it."
                placeholder={p.has_key && p.key_input === undefined ? 'Key saved ✓' : 'API key, or env var name'}
                value={p.key_input ?? (p.has_key ? '' : p.api_key_env ?? '')} onChange={(e) => setEndpoint(p, { key_input: e.target.value })} />
              {p.has_key && p.key_input === undefined && <button type="button" className="btn small" title="Forget the key saved on this computer" onClick={() => setEndpoint(p, { key_input: '' })}>Forget key</button>}
            </span>
            <button className="btn small" onClick={() => setS((x: any) => ({ ...x, providers: x.providers.filter((q: any) => q !== p) }))}>Remove</button>
          </div>
        ))}
        <div className="row wrap">{Object.keys(presets).map((p) => <button key={p} className="btn small" onClick={() => addEndpoint(p)}>+ {p}</button>)}</div>
        <p className="muted small">Paste the key itself and it stays on this computer (never in the company file, a chat or a message), or type the name of an environment variable such as <code>OPENROUTER_API_KEY</code> set before TeamDrop starts. <b>+ openai-compatible</b> is for any other address.</p>

        <ProjectFolder />
        <DefaultFolder />
        <h3>Sound</h3>
        <label className="form-row"><span>Effects</span><input type="range" min={0} max={1} step={0.05} defaultValue={0.8} onChange={(e) => { setSfxVolume(Number(e.target.value)); play('ui.click'); }} /></label>
        <h3>Office</h3>
        <HintSetting />
        <h3>Notifications</h3>
        <NotifySettings />
        <h3>Close the company</h3>
        <DeleteCompany />
        <div className="settings-about"><p className="muted small">Saved on this computer in <code>{s.storage.company}</code></p><button className="link" onClick={openAbout}>About TeamDrop</button></div>
        <div className="row end"><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></div>
      </div>
    </div>
  );
}

const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

function CompanyLogoField({ companyId, revision, file, onChange, disabled }: {
  companyId: string; revision: string; file: File | null; onChange: (file: File | null) => void; disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false, url = '';
    setPreview('');
    const pending = file ? Promise.resolve(file) : revision ? companyLogo(companyId) : Promise.resolve(null);
    void pending.then((blob) => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setPreview(url);
    }).catch(() => { if (!cancelled) setError('Could not load the company logo.'); });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [companyId, revision, file]);

  const choose = (next: File | undefined) => {
    if (!next) return;
    if (next.size > 2 * 1024 * 1024) { setError('Use a logo that is 2 MB or smaller.'); return; }
    if (!LOGO_TYPES.includes(next.type)) { setError('Choose a PNG, JPEG, WebP, or GIF image.'); return; }
    setError('');
    onChange(next);
  };

  return <div className="company-logo-field">
    <div className="company-logo-preview">
      {preview && <img src={preview} alt="Company logo" onError={() => { setPreview(''); setError('Could not display the company logo.'); }} />}
      {!preview && <span aria-hidden="true">{(file || revision) ? '—' : '+'}</span>}
    </div>
    <div className="company-logo-actions">
      <b>Company logo</b>
      <div className="row wrap">
        <button type="button" className="btn small" disabled={disabled} onClick={() => input.current?.click()}>{file || revision ? 'Change logo' : 'Upload logo'}</button>
        {file && <button type="button" className="link small" disabled={disabled} onClick={() => { setError(''); onChange(null); }}>Undo selection</button>}
      </div>
      {error && <p className="error small" role="alert">{error}</p>}
    </div>
    <input ref={input} type="file" hidden accept={LOGO_TYPES.join(',')} onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
  </div>;
}

async function readLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
  } catch { throw new Error('Could not read that logo. Choose a different image.'); }
  finally { URL.revokeObjectURL(url); }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    reader.onerror = () => reject(new Error('Could not read the logo file.'));
    reader.readAsDataURL(file);
  });
}

/** The company's shared drive: shared by the whole team (read for everyone, writes by signoff). */
function ProjectFolder() {
  const wid = useStore((s) => s.companyId)!;
  const project = useStore((s) => s.company)?.company?.project;
  const { native, choose } = useFolderDialog('fs.write');
  const [folder, setFolder] = useState(project?.path ?? '');
  const [typing, setTyping] = useState(false);
  const save = async (p: string | null) => {
    try { const w = await api(`/companies/${wid}`, { method: 'PUT', body: { project: p } }); setState({ company: w }); emit('company', w); setTyping(false); }
    catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  const change = async () => {
    if (!native) { setTyping(true); return; }
    try { const p = await choose(project?.path); if (p) await save(p); } catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  if (!project) return null;
  return (
    <>
      <h3>Shared drive</h3>
      <p className="muted">The one folder the whole team works on. Everyone can read it; changing files in it needs your sign-off.</p>
      {!typing ? (
        <div className="pf-row">
          <code className="pf-path" title={project.path}>{tail(project.path)}</code>
          {!project.exists && <span className="error small">missing</span>}
          <button className="btn small" onClick={change}>Change</button>
          {project.chosen && <button className="btn small" onClick={() => save(null)}>Back to the company's own folder</button>}
        </div>
      ) : (
        <>
          <FolderPicker label="Shared drive" value={folder} onChange={setFolder} capability="fs.write" />
          <div className="row"><button className="btn small primary" disabled={!folder.trim()} onClick={() => save(folder)}>Use this folder</button><button className="btn small" onClick={() => setTyping(false)}>Cancel</button></div>
        </>
      )}
    </>
  );
}

/** The folder every teammate's own work folder is made in. */
function DefaultFolder() {
  const wid = useStore((s) => s.companyId)!;
  const space = useStore((s) => s.company)?.benches;
  const { native, choose } = useFolderDialog('fs.write');
  const [folder, setFolder] = useState(space?.base ?? '');
  const [typing, setTyping] = useState(false);
  const save = async (base: string | null) => {
    try { const w = await api(`/companies/${wid}`, { method: 'PUT', body: { bench_base: base } }); setState({ company: w }); emit('company', w); setTyping(false); }
    catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  const change = async () => {
    if (!native) { setTyping(true); return; }
    try { const p = await choose(space?.base); if (p) await save(p); } catch (e: any) { toast({ kind: 'error', title: e.message }); }
  };
  if (!space) return null;
  return (
    <>
      <h3>Desks</h3>
      <p className="muted">Each teammate's own desk is made inside this folder, unless you give them another folder in their settings. They can have more desks there too.</p>
      {!typing ? (
        <div className="pf-row">
          <code className="pf-path" title={space.base}>{tail(space.base)}</code>
          <button className="btn small" onClick={change}>Change</button>
          {space.custom && <button className="btn small" onClick={() => save(null)}>Back to the company folder</button>}
        </div>
      ) : (
        <>
          <FolderPicker label="Default folder" value={folder} onChange={setFolder} capability="fs.write" />
          <div className="row"><button className="btn small primary" disabled={!folder.trim()} onClick={() => save(folder)}>Use this folder</button><button className="btn small" onClick={() => setTyping(false)}>Cancel</button></div>
        </>
      )}
    </>
  );
}

/** How the team gets your attention: a chime when someone needs you, and desktop notifications while the window is out of sight. */
function NotifySettings() {
  const [prefs, setPrefs] = useState(notifyPrefs());
  const set = (patch: Partial<typeof prefs>) => { setNotifyPrefs(patch); setPrefs(notifyPrefs()); };
  const mac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
  const sendTest = async () => {
    const r = await notify({ kind: 'attention', title: 'TeamDrop', body: 'This is how a notification looks.' }, { force: true });
    const chime = r.sound ? 'The chime played.' : 'The chime is switched off.';
    const banner = { sent: mac ? 'A desktop notification was sent to macOS. No banner? macOS holds banners while the display is asleep (they wait in Notification Center) and a Focus mode mutes them; also check System Settings → Notifications → TeamDrop allows banners and sounds.' : 'A desktop notification was sent.', blocked: 'Desktop notifications are blocked here. Allow them for TeamDrop in your system or browser settings.', unsupported: 'This window cannot show desktop notifications.', off: 'Desktop notifications are switched off above.', 'not-needed': '' }[r.desktop];
    toast({ kind: r.desktop === 'blocked' || r.desktop === 'unsupported' ? 'error' : 'info', title: 'Test sent', body: `${chime} ${banner}`.trim() }, 9000);
  };
  return (
    <>
      <label className="check"><input type="checkbox" checked={prefs.sound} onChange={(e) => set({ sound: e.target.checked })} /> Play a chime when someone needs me</label>
      <label className="check"><input type="checkbox" checked={prefs.desktop} onChange={(e) => set({ desktop: e.target.checked })} /> Show a desktop notification when TeamDrop is in the background</label>
      <p className="muted small">The team's work itself (tool calls, typing) is silent. A notification means someone is waiting for your answer, or a job ended while you were away.</p>
      <div className="row"><button className="btn small" onClick={() => void sendTest()}>Send a test</button></div>
    </>
  );
}

/** The tip line at the bottom of the office. */
function HintSetting() {
  const shown = useHintShown();
  return <label className="check"><input type="checkbox" checked={shown} onChange={(e) => setHintShown(e.target.checked)} /> Show the tips at the bottom of the office (how to walk and talk)</label>;
}

/** Permanently close the company: its team, chats, memory and keys go. The folders it worked in are yours and stay. */
function DeleteCompany() {
  const wid = useStore((s) => s.companyId)!, name = useStore((s) => s.company.company.name) as string;
  const [ask, dialog] = useConfirm();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    let typed = '';
    const yes = await ask({ title: `Close ${name} for good?`, danger: true, ok: 'Delete the company',
      body: 'This deletes the team, every chat, their memory, saved keys and sign-ins. It cannot be undone. The folders your team worked in are not touched.',
      input: { label: `Type "${name}" to confirm`, max: 120 }, onText: (t) => { typed = t; } });
    if (!yes) return;
    if (typed.trim() !== name.trim()) { toast({ kind: 'error', title: 'The name did not match: nothing was deleted' }); return; }
    setBusy(true);
    try {
      await api(`/companies/${wid}`, { method: 'DELETE', body: { confirm: typed } });
      try { localStorage.removeItem('td.lastCompany'); sessionStorage.setItem('td.atTitle', '1'); } catch { /* storage unavailable */ }
      location.reload();
    } catch (e: any) { toast({ kind: 'error', title: e.message }); setBusy(false); }
  };
  return (
    <>
      <p className="muted small">Close this company and delete everything TeamDrop keeps for it. Your own folders stay.</p>
      <div className="row"><button type="button" className="btn small danger" disabled={busy} onClick={() => void go()}>{busy ? 'Deleting…' : 'Delete this company…'}</button></div>
      {dialog}
    </>
  );
}
