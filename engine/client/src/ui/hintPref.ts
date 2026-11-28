import { useSyncExternalStore } from 'react';

// The tip line at the bottom of the office ("WASD or click to walk…"): shown or hidden, kept in this browser.
const KEY = 'teamdrop.hint';
const listeners = new Set<() => void>();
const read = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
let shown = read();

export function setHintShown(on: boolean) {
  shown = on;
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private window: the choice lasts until reload */ }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useHintShown = () => useSyncExternalStore(subscribe, () => shown);
