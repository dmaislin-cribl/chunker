// Easy or Expert mode, per user (UserPrefs.mode in KV, prefs/<user>). Easy is the default: New run
// picks the recommended chunks and run settings and shows only what was chosen and why; Expert shows
// every control. 1.3.117: each New run section has its own switch, remembered per section
// (UserPrefs.sectionModes; rules in shared/app/sectionModes.ts). Read once per app load; every component
// that asks shares the answer.
import { useSyncExternalStore } from 'react';
import { sectionMode, withAllSections, withSectionMode, type SectionId } from '../../shared/app/sectionModes';
import type { UserPrefs } from '../../shared/store';
import { store } from './clients';
import { currentUserKey } from './env';
import { quiet } from '../../shared/app/bestEffort';

export type Mode = 'easy' | 'expert';

type ModePrefs = Pick<UserPrefs, 'mode' | 'sectionModes'>;

let state: ModePrefs = {};
let loaded: Promise<void> | undefined;
/** 1.3.108: the user chose a mode before the saved one was read, so the read mustn't undo it. */
let chosen = false;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function load(): void {
  loaded ??= currentUserKey()
    .then((u) => store.userPrefs(u))
    .then((p) => {
      if (chosen) return;
      const next: ModePrefs = { mode: p.mode, sectionModes: p.sectionModes };
      if (next.mode !== state.mode || JSON.stringify(next.sectionModes) !== JSON.stringify(state.sectionModes)) { state = next; emit(); }
    }, () => undefined);
}

/** Saves the mode fields over the latest saved preferences (never over preferences that couldn't be read). */
function save(change: (p: UserPrefs) => UserPrefs): void {
  void currentUserKey().then(async (u) => {
    const p: UserPrefs = await store.userPrefs(u);
    await store.saveUserPrefs(u, change(p));
  }).catch(quiet('mode'));
}

/** The user's default mode (every section that wasn't switched), and a setter that saves it. */
export function useMode(): [Mode, (m: Mode) => void] {
  load();
  const m = useSyncExternalStore(subscribe, () => state.mode ?? 'easy');
  return [m, setMode];
}

/** Every section's choice, for Settings' list and the page header's "All sections". */
export function useModePrefs(): ModePrefs {
  load();
  return useSyncExternalStore(subscribe, () => state);
}

/** One section's mode, and a setter that remembers it for this section only. */
export function useSectionMode(id: SectionId): [Mode, (m: Mode) => void] {
  load();
  const m = useSyncExternalStore(subscribe, () => sectionMode(state, id));
  return [m, (next: Mode) => setSectionMode(id, next)];
}

/** The default: Settings' choice. Sections switched on their own keep their choice. */
export function setMode(next: Mode): void {
  chosen = true;
  if (next === (state.mode ?? 'easy')) return;
  state = { ...state, mode: next };
  emit();
  save((p) => ({ ...p, mode: next }));
}

/** "All sections" on New run: the default changes and every section follows it again. */
export function setAllSections(next: Mode): void {
  chosen = true;
  state = withAllSections(state, next);
  emit();
  save((p) => withAllSections(p, next));
}

export function setSectionMode(id: SectionId, next: Mode): void {
  chosen = true;
  if (sectionMode(state, id) === next) return;
  state = withSectionMode(state, id, next);
  emit();
  save((p) => withSectionMode(p, id, next));
}

/** Settings' Reset: every section back to the default, the default kept. */
export function resetSections(): void {
  chosen = true;
  if (!state.sectionModes) return;
  state = { mode: state.mode };
  emit();
  save((p) => { const out = { ...p }; delete out.sectionModes; return out; });
}

/** After Factory defaults (1.3.86) cleared the saved mode: back to Easy here too, without saving again. */
export function resetModeLocal(): void {
  if (!state.mode && !state.sectionModes) return;
  state = {};
  emit();
}
