// Tiny global store (no library): get/set/subscribe + a React hook, and an event bus between React and the map.
import { useSyncExternalStore } from 'react';

export type Toast = { id: number; kind: 'deed' | 'level' | 'xp' | 'info' | 'error'; title: string; body?: string; xp?: number; icon?: string };
export type Live = { role?: string; thread?: string; kind?: string; party?: string; steps: any[]; working: boolean; error?: string | null; updatedAt?: number };
export type BrowserHumanNeed = { kind: 'captcha' | 'login'; reason: string };
export type BrowserFrame = { url?: string; title?: string; image?: string; active?: boolean; signed?: boolean; interactive?: boolean; needsHuman?: BrowserHumanNeed | null; at?: number };
export type BrowserModalTarget = { role: string; interactive?: boolean; url?: string; signed?: boolean };
export type ActivityNote = { text: string; at: number; error?: boolean; party?: string; thread?: string };
/** A request for access still waiting for the CEO. The member walks over and asks in a balloon over their head. */
export type OpenSignoff = { id: string; thread: string; role: string; capability: string; scope: string; why?: string; risk?: string; signin?: boolean };
export type Modal = null | 'parties' | 'deeds' | 'settings' | 'member' | 'add' | 'request' | 'browser';

type State = {
  companyId: string | null;
  company: any | null;
  talkingTo: string | null;           // crew member whose panel is open
  modal: Modal;
  partyId: string | null;             // party whose chat panel is open
  partyEdit: string | null;           // party open in the Party Hall form ('' = a new one, null = the list)
  toasts: Toast[];
  live: Record<string, Live>;         // threadId -> streaming turn
  browsers: Record<string, BrowserFrame>;   // crew member id -> what their browser last showed
  activityNotes: Record<string, ActivityNote>; // brief final lines, kept per member across party handoffs
  threadsVersion: number;             // bump to refetch thread lists
  following: string[];                // crew members walking with the CEO right now (the map reports them)
  openSignoffs: OpenSignoff[];              // requests for access waiting for the CEO
  request: OpenSignoff | null;          // the exact request being reviewed, including its originating chat
  browserModal: BrowserModalTarget | null; // which member's browser is open in the big in-app modal
};

let state: State = { companyId: null, company: null, talkingTo: null, modal: null, partyId: null, partyEdit: null, toasts: [], live: {}, browsers: {}, activityNotes: {}, threadsVersion: 0, following: [], openSignoffs: [], request: null, browserModal: null };
const subs = new Set<() => void>();
export const getState = () => state;
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  subs.forEach((f) => f());
}
export const subscribe = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

let toastId = 1;
export function toast(t: Omit<Toast, 'id'>, ms = 4500) {
  const id = toastId++;
  setState((s) => ({ toasts: [...s.toasts, { ...t, id }].slice(-4) }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), ms);
}

/** Theme string with {placeholders}; falls back to the given text or the key's last part. */
export function str(path: string, vars: Record<string, string> = {}, fallback?: string): string {
  const strings = state.company?.theme?.strings ?? {};
  const v = path.split('.').reduce<any>((o, k) => (o == null ? o : o[k]), strings);
  const s = typeof v === 'string' ? v : fallback ?? path.split('.').pop()!.replace(/_/g, ' ');
  return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

/** A crew member of the open company, by id. */
export const memberOf = (id: string | null | undefined) => state.company?.crew?.find((c: any) => c.id === id) ?? null;
/** Escape closes what is on top: a dialog, then a member's chat, then the party room it was opened from. */
export const closeTop = (s: State): Partial<State> => (s.modal ? { modal: null } : s.talkingTo ? { talkingTo: null } : { partyId: null });
export const openRequest = (request: OpenSignoff) => setState({ request, modal: 'request' });
export const openBrowserModal = (target: BrowserModalTarget) => setState({ browserModal: target, modal: 'browser' });

// Event bus between React and the Phaser scene.
type Handler = (payload: any) => void;
const bus = new Map<string, Set<Handler>>();
export const on = (ev: string, h: Handler) => { if (!bus.has(ev)) bus.set(ev, new Set()); bus.get(ev)!.add(h); return () => bus.get(ev)!.delete(h); };
export const emit = (ev: string, payload?: any) => bus.get(ev)?.forEach((h) => h(payload));
on('following', (ids: string[]) => setState({ following: ids }));   // the map says who is following the CEO
/** Tell the map who has a request waiting, so they walk over to the CEO. */
export const announceAsking = () => emit('asking', [...new Set(state.openSignoffs.map((w) => w.role))]);
export function setOpenSignoffs(update: (list: OpenSignoff[]) => OpenSignoff[]) { setState((s) => ({ openSignoffs: update(s.openSignoffs) })); announceAsking(); }
