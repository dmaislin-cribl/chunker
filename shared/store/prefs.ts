// Tracked jobs and per-user preferences (1.3.134: split out of shared/store.ts).
import type { SectionId } from '../app/sectionModes.js';
import { KV_KEY } from './kv.js';

/** A search started from the app outside a run (query panels, job viewer reruns). */
export interface TrackedJob {
  id: string;
  query: string;
  /** Where it was started, e.g. "Run Weekly summary · Results" or "Dataset firewall · Search". */
  source: string;
  at: number;
  earliest?: number | string;
  latest?: number | string;
}

/** A user's prefs key: `prefs/<user id>`, or `prefsx/<hex of the id>` when the id has a character a
 * KV key can't hold (`@` in an email, `|` in an SSO id). Hex is unambiguous, so no two users share one. */
export function prefsKey(user: string): string {
  return KV_KEY.test(user) ? `prefs/${user}` : `prefsx/${[...new TextEncoder().encode(user)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Preferences kept per Cribl user, under prefsKey(user). */
export interface UserPrefs {
  /** Older builds: the user chose "Don't show this again" on the tour (no longer read). */
  tourDismissed?: boolean;
  /** The welcome page has been shown to this user. */
  welcomeSeen?: boolean;
  /** "Show this page when the app starts" on Welcome. Before 1.3.46 Welcome opened only the first time
   * unless this was ticked; now false (Don't show again, or unticked) is what keeps it closed. */
  welcomeAtStart?: boolean;
  /** Run alerts this user dismissed on the Runs page (run ids, newest last, at most 200). */
  dismissedAlerts?: string[];
  /** Panels this user minimized, by place (for example the flow diagram on New run: "flow:newrun"). */
  collapsed?: Record<string, boolean>;
  /** Diagram sizes this user picked, by place: "small", "medium", "large", "full", or a slider width in pixels ("1080"). */
  sizes?: Record<string, string>;
  /** 1.3.116: the visualization style this user picked per panel (shared/app/vizStyles.ts VIZ_PANELS). */
  vizStyle?: Record<string, string>;
  /** When this user last opened Ask Billy (epoch ms), for "What happened since". */
  billySeenAt?: number;
  /** Easy (the default) picks chunk sizes and run settings for you; Expert shows every control. */
  mode?: 'easy' | 'expert';
  /** 1.3.117: New run sections switched away from `mode`, by section (shared/app/sectionModes.ts). */
  sectionModes?: Partial<Record<SectionId, 'easy' | 'expert'>>;
}

/** Whether the welcome page opens by itself: at every start until the user chooses Don't show again. */
export function showWelcomeOnStart(prefs: UserPrefs, path: string): boolean {
  return path === '/' && prefs.welcomeAtStart !== false;
}

/**
 * Where the app opens: Welcome until the user chooses Don't show again, New run after that. Only when
 * the app opened on its default page (/) and the user is still there, so a link straight into a page,
 * or a click made before the preferences arrived, is never undone.
 */
export function startRedirect(prefs: UserPrefs | undefined, startPath: string, currentPath: string): '/welcome' | '/runs/new' | undefined {
  if (startPath !== '/' || currentPath !== startPath) return undefined;
  return prefs && showWelcomeOnStart(prefs, startPath) ? '/welcome' : '/runs/new';
}

