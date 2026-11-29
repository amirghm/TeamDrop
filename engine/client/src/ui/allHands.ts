import { api } from '../api';
import { emit, getState, setState, toast } from '../store';
import { play } from '../audio/sfx';

/** Load the company again (a room made after it was loaded is not in it yet) and tell the map. */
export async function reloadCompany(wid: string) {
  const w = await api(`/companies/${wid}/company`);
  setState({ company: w }); emit('company', w);
}

/** Open the all-hands room, which a new company only gets the first time it is asked for: the company is reloaded first, so the room is there to show. */
export async function openAllHandsRoom() {
  const wid = getState().companyId; if (!wid) return;
  play('ui.open');
  try {
    const r = await api(`/companies/${wid}/allhands`);
    if (!(getState().company.parties ?? []).some((p: any) => p.id === r.party)) await reloadCompany(wid);
    setState({ modal: null, talkingTo: null, partyEdit: null, partyId: r.party });
  } catch (e: any) { toast({ kind: 'error', title: e.message }); }
}
