import { setState, useStore } from '../store';
import { play } from '../audio/sfx';
import { Portrait } from './Portrait';
import { Icon } from './Icon';

export function Hud({ onExit }: { onExit: () => void }) {
  const company = useStore((s) => s.company);
  const parties = (company.parties ?? []).filter((p: any) => !p.all_hands);       // the all-hands room is always there: only projects are counted
  const open = (modal: 'settings' | 'parties') => { play('ui.open'); setState({ modal, partyEdit: null }); };
  return (
    <div className="hud" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div className="hud-left panel">
        <button type="button" className="hud-profile" title="Edit your profile" onClick={() => open('settings')}><Portrait role="ceo" size={40} /></button>
        <div>
          <div className="hud-title"><span className="ellip" dir="auto">{company.company.name}</span></div>
          {company.company.slogan && <div className="hud-sub hud-slogan"><span className="ellip" dir="auto">{company.company.slogan}</span></div>}
          <div className="hud-sub"><span className="ellip" dir="auto">{company.profile?.name || 'You'}</span><small className="hud-rank"> · CEO</small></div>
        </div>
      </div>
      <div className="hud-right">
        <button className="btn" onClick={() => open('parties')}><Icon name="users" size={18} /> Projects <b>{parties.length}</b></button>
        <button className="btn" title="Settings" onClick={() => open('settings')}><Icon name="gear" size={18} /></button>
        <button className="btn" title="All companies" onClick={() => { play('ui.click'); onExit(); }}><Icon name="home" size={18} /></button>
      </div>
    </div>
  );
}
