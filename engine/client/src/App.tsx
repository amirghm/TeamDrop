import { useEffect, useState } from 'react';
import { api } from './api';
import { setState } from './store';
import { Title } from './screens/Title';
import { Drop } from './screens/Drop';
import { Game } from './screens/Game';
import { AboutLauncher, BrandIcon } from './ui/Brand';

type Screen = { name: 'title' } | { name: 'onboarding' } | { name: 'game'; company: string };

export function App() {
  return <><AppScreen /><AboutLauncher /></>;
}

function AppScreen() {
  const [screen, setScreen] = useState<Screen>({ name: 'title' });
  const [boot, setBoot] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api('/boot').then(setBoot).catch((e) => setError(e.message)); }, [screen.name]);

  const open = (id: string) => {
    try { localStorage.setItem('td.lastCompany', id); } catch { /* storage unavailable */ }
    setState({ companyId: id }); setScreen({ name: 'game', company: id });
  };
  // reopen the last company after a reload (per-browser convenience only)
  useEffect(() => {
    if (!boot || screen.name !== 'title') return;
    let last: string | null = null;
    try { last = localStorage.getItem('td.lastCompany'); if (sessionStorage.getItem('td.atTitle')) last = null; } catch { /* ignore */ }
    if (last && boot.companies.some((w: any) => w.id === last)) open(last);
  }, [boot]);

  if (error) return <div className="fatal">Cannot reach the TeamDrop server: {error}</div>;
  if (!boot) return <div className="startup-state" role="status"><BrandIcon size={80} /><span>Opening your companies…</span></div>;
  if (screen.name === 'onboarding') return <Drop canGoBack={boot.companies.length > 0} onDone={open} onCancel={() => setScreen({ name: 'title' })} />;
  if (screen.name === 'game') return <Game wid={screen.company} onExit={() => { try { sessionStorage.setItem('td.atTitle', '1'); } catch { /* ignore */ } setScreen({ name: 'title' }); }} />;
  return <Title companies={boot.companies} version={boot.version} onOpen={open} onNew={() => setScreen({ name: 'onboarding' })} />;
}
