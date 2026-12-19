// Easy or Expert mode, per user (UserPrefs.mode in KV, prefs/<user>). Easy is the default: New run
// picks the recommended chunks and run settings and shows only what was chosen and why; Expert shows
// every control. Read once per app load; every component that asks shares the answer.
import { useSyncExternalStore } from 'react';
import type { UserPrefs } from '../../shared/store';
import { store } from './clients';
import { currentUserKey } from './env';

export type Mode = 'easy' | 'expert';

let mode: Mode = 'easy';
let loaded: Promise<void> | undefined;
/** 1.3.108: the user chose a mode before the saved one was read, so the read mustn't undo it. */
let chosen = false;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function load(): void {
  loaded ??= currentUserKey()
    .then((u) => store.userPrefs(u))
    .then((p) => {
      if (!chosen && p.mode && p.mode !== mode) { mode = p.mode; emit(); }
    }, () => undefined);
}

/** The user's mode, and a setter that saves it. */
export function useMode(): [Mode, (m: Mode) => void] {
  load();
  const m = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => mode);
  return [m, setMode];
}

export function setMode(next: Mode): void {
  chosen = true;
  if (next === mode) return;
  mode = next;
  emit();
  void currentUserKey().then(async (u) => {
    // Never save over preferences that couldn't be read.
    const p: UserPrefs = await store.userPrefs(u);
    await store.saveUserPrefs(u, { ...p, mode: next });
  }).catch(() => undefined);
}

/** After Factory defaults (1.3.86) cleared the saved mode: back to Easy here too, without saving again. */
export function resetModeLocal(): void {
  if (mode === 'easy') return;
  mode = 'easy';
  emit();
}
