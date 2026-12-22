// Export pacing (1.3.73, 1.3.75). Exports run one chunk at a time unless the run says otherwise: a run
// made before 1.3.73, by Run again of one, a template or a schedule carries no waitForEach, and heavy
// exports side by side made Cribl Search drop or time out their searches. Pure, for tests.
import type { RunConfig } from '../types.js';

/** The pause after each chunk when a run waits for each but sets none. */
export const DEFAULT_EXPORT_PAUSE_SECONDS = 10; // 60 until 1.3.80

/** Whether the run starts each chunk only after the last one finished. */
export function waitsForEach(config: Pick<RunConfig, 'waitForEach' | 'delivery'>): boolean {
  return config.waitForEach ?? config.delivery === 'export';
}

/** Seconds to wait after each chunk (only while waitsForEach). */
export function pauseAfterEach(config: Pick<RunConfig, 'waitForEach' | 'delivery' | 'pauseSeconds'>): number {
  if (!waitsForEach(config)) return 0;
  return config.pauseSeconds ?? (config.waitForEach === undefined ? DEFAULT_EXPORT_PAUSE_SECONDS : 0);
}
