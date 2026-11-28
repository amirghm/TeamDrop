import { play } from '../audio/sfx';
import { openAbout, BrandIcon } from '../ui/Brand';

export function Title({ companies, version, onOpen, onNew }: { companies: any[]; version: string; onOpen: (id: string) => void; onNew: () => void }) {
  return (
    <div className="title-screen">
      <div className="title-card panel">
        <BrandIcon size={96} />
        <h1 className="logo">TeamDrop</h1>
        <p className="title-motto">Drop a link. Get your team.</p>
        <p className="tagline">Your company. A team of AI agents.<br />An office you run as the CEO.</p>
        <div className="company-list">
          {companies.map((w) => (
            <button key={w.id} className="company-item" disabled={!!w.newer} title={w.newer ? 'Saved by a newer TeamDrop: update TeamDrop to open it' : undefined} onClick={() => { play('ui.open'); onOpen(w.id); }}>
              <span className="company-name" dir="auto">{w.name}</span>
              {w.newer ? <span className="company-sub">Saved by a newer TeamDrop. Update TeamDrop to open it; nothing was changed.</span> : w.about && <span className="company-sub" dir="auto">{w.about}</span>}
            </button>
          ))}
          {!companies.length && <p className="muted">No companies yet. Drop a link to get one.</p>}
        </div>
        <button className="btn primary big" onClick={() => { play('ui.click'); onNew(); }}>Drop a link</button>
        <footer className="title-footer"><span>Local first · Open source</span><button className="link" onClick={openAbout}>About TeamDrop <span className="muted">v{version}</span></button></footer>
      </div>
    </div>
  );
}
