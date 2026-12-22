// 1.3.134 Alert flood guard. Three layers keep the app from ever flooding a channel:
//  1. Per run: RunAlert.limit (default 20 in any hour; shared/alerts/notify.ts alertLimit).
//  2. Per copy or schedule: their runs share that limit, and their finish alerts count toward it
//     (RunStore.claimAlert's group), so a copy that finishes a window every few minutes can't alert
//     every few minutes.
//  3. Workspace: every alert notification and System Message the app sends, all runs together, takes
//     one slot of Settings.alertFloodLimit (default 60) in any hour (RunStore.claimFlood). Past it,
//     nothing more goes out that hour; the run records what was held back, and one System Message (at
//     most one per clock hour) says the app is holding alerts back.
// Send test alert and Send test message, pressed by a person, take a slot too and are refused when full.
import type { SystemMessage } from './notify.js';
import type { RunConfig, Settings } from '../types.js';
import { quiet, noteQuiet } from '../app/bestEffort.js';

export const ALERT_FLOOD_DEFAULT = 60;
export const ALERT_FLOOD_RANGE: [number, number] = [5, 1000];
export const ALERT_FLOOD_WINDOW_MS = 3_600_000;

export function alertFloodLimit(s: Pick<Settings, 'alertFloodLimit'> | undefined): number {
  const v = s?.alertFloodLimit;
  const [lo, hi] = ALERT_FLOOD_RANGE;
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : ALERT_FLOOD_DEFAULT;
}

/** The group whose runs share one alert limit: a Continuous Copy or a schedule. */
export function alertGroup(cfg: Pick<RunConfig, 'copyId' | 'scheduleId'>): string | undefined {
  return cfg.copyId ? `copy_${cfg.copyId}` : cfg.scheduleId ? `schedule_${cfg.scheduleId}` : undefined;
}

export function floodText(max?: number): string {
  return `the workspace's alert limit (${max ? `${max} ` : ''}alerts and System Messages from Chunker in any hour, all runs together; Settings > Alert flood guard) was reached`;
}

/** The one System Message an hour that says alerts are being held back. */
export function floodNotice(max: number, at: number): SystemMessage {
  return {
    id: `chunker_alertflood_${Math.floor(at / ALERT_FLOOD_WINDOW_MS)}`,
    severity: 'warn',
    time: at,
    title: 'Chunker is holding back alerts',
    text: `Chunker sent ${max} alerts and System Messages in the last hour, its limit for the whole workspace, so it holds back the rest until the hour has passed. Each run's log says what it held back; runs carry on. Change the limit in Chunker's Settings > Alert flood guard.`,
  };
}

export interface FloodStore {
  settings(): Promise<Pick<Settings, 'alertFloodLimit'>>;
  claimFlood(at: number, max: number, windowMs?: number): Promise<{ ok: boolean; notice: boolean; count: number }>;
}

/**
 * Takes one slot for an alert or System Message about to go out. False = hold it back. When the
 * workspace first fills up in an hour, posts the one notice (outside the count). A failure to read the
 * ledger holds the message back: better one alert missed than a flood.
 */
export async function passFloodGate(store: FloodStore, post: ((m: SystemMessage) => Promise<void>) | undefined, at: number): Promise<boolean> {
  let max = ALERT_FLOOD_DEFAULT;
  try {
    max = alertFloodLimit(await store.settings());
  } catch (quietErr) {
    noteQuiet('flood', quietErr);
    /* default */
  }
  let r: { ok: boolean; notice: boolean };
  try {
    r = await store.claimFlood(at, max, ALERT_FLOOD_WINDOW_MS);
  } catch (quietErr) {
    noteQuiet('flood', quietErr);
    return false;
  }
  if (!r.ok && r.notice && post) await post(floodNotice(max, at)).catch(quiet('flood'));
  return r.ok;
}
