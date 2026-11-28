// Drop a link, get a team: one box. The server reads the site, maps it, reads its key pages, looks at the market, designs the
// company and builds the office; this screen only shows how far it is, then opens the new company. No form to fill.
import { useEffect, useRef, useState } from 'react';
import { api, dropLogo } from '../api';
import { play } from '../audio/sfx';
import { BrandIcon } from '../ui/Brand';
import { applyUiTheme, brandPalette, resetUiTheme } from '../theme';

type Step = { id: string; label: string; state: 'wait' | 'run' | 'done' | 'skip' | 'fail'; detail: string };
type Job = { id: string; done: boolean; logo?: boolean; error: string | null; steps: Step[]; brand: { host: string; title: string; colors: string[] } | null; team: { name: string; job: string }[]; company: string | null };

export function Drop({ canGoBack, onDone, onCancel }: { canGoBack: boolean; onDone: (id: string) => void; onCancel: () => void }) {
  const [link, setLink] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // the business's own logo takes the app icon's place as soon as the site has given it
  const hasLogo = !!job?.logo, jobId = job?.id;
  useEffect(() => {
    if (!hasLogo || !jobId) return;
    let url: string | null = null, dead = false;
    void dropLogo(jobId).then((b) => { if (b && !dead) { url = URL.createObjectURL(b); setLogoUrl(url); } }).catch(() => {});
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [hasLogo, jobId]);
  // the screen takes on the brand's colors as soon as they are known
  const colors = job?.brand?.colors?.join(',') ?? '';
  useEffect(() => { if (colors) applyUiTheme(brandPalette(colors.split(','))); return () => resetUiTheme(); }, [colors]);

  const start = async () => {
    if (!link.trim() || starting) return;
    setStarting(true); setError(''); setLogoUrl(null);
    try {
      const { id } = await api('/drop/start', { body: { website: link.trim() } });
      play('ui.click');
      let last = '';
      for (;;) {
        const j: Job = await api(`/drop/${id}`);
        if (!alive.current) return;
        setJob(j);
        const now = j.steps.map((s) => s.state).join();
        if (now !== last) { last = now; if (j.steps.some((s) => s.state === 'done')) play('ui.click'); }
        if (j.done) {
          if (j.error) { setError(j.error); play('ui.error'); setStarting(false); return; }
          play('trial.passed'); try { sessionStorage.setItem('td.intro', j.company ?? ''); } catch { /* storage unavailable */ } setTimeout(() => alive.current && j.company && onDone(j.company), 900); return;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    } catch (e: any) { setError(e.message); play('ui.error'); setStarting(false); }
  };

  const building = starting && job;
  return (
    <div className="title-screen">
      <div className="title-card panel drop-card">
        {building && logoUrl ? <img className="drop-logo" src={logoUrl} alt="" width={72} height={72} draggable={false} /> : <BrandIcon size={building ? 56 : 88} />}
        {!building ? (
          <form onSubmit={(e) => { e.preventDefault(); void start(); }}>
            <h1 className="logo small">Drop a link</h1>
            <p className="title-motto">Paste your company's website. We build the team.</p>
            <input className="field drop-input" autoFocus dir="auto" inputMode="url" spellCheck={false} value={link} placeholder="lanterntea.com" onChange={(e) => setLink(e.target.value)} />
            {error && <p className="error" role="alert">{error}</p>}
            <div className="row between drop-actions">
              {canGoBack ? <button type="button" className="btn" onClick={onCancel}>Back</button> : <span />}
              <button className="btn primary big" disabled={!link.trim() || starting}>{starting ? 'Starting…' : 'Build my team'}</button>
            </div>
          </form>
        ) : (
          <div className="drop-progress" role="status" aria-live="polite">
            <h1 className="logo small" dir="auto">{job.brand?.title || job.brand?.host || 'Your company'}</h1>
            {job.brand && job.brand.colors.length > 0 && <div className="drop-colors">{job.brand.colors.map((c) => <i key={c} style={{ background: c }} title={c} />)}</div>}
            <ol className="drop-steps">
              {job.steps.filter((s) => s.state !== 'skip' || s.detail).map((s) => (
                <li key={s.id} className={s.state}>
                  <span className="drop-mark">{s.state === 'done' ? '✓' : s.state === 'run' ? <span className="spin" /> : s.state === 'fail' ? '✕' : s.state === 'skip' ? '–' : '·'}</span>
                  <span className="drop-label">{s.label}{s.detail && s.state !== 'wait' && <small dir="auto">{s.detail}</small>}</span>
                </li>
              ))}
            </ol>
            {job.team.length > 0 && <div className="drop-team">{job.team.map((t, i) => <span key={t.name} style={{ animationDelay: `${i * 90}ms` }}><b>{t.name}</b> {t.job}</span>)}</div>}
            {error && (<><p className="error" role="alert">{error}</p><button className="btn" onClick={() => { setJob(null); setLogoUrl(null); setStarting(false); setError(''); }}>Try another link</button></>)}
          </div>
        )}
      </div>
    </div>
  );
}
