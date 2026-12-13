// Is Cribl Search v2 compute running, or asleep? v2 datasets (searchVersion "v2") run on compute that
// Cribl starts on demand and stops after an idle spell, so the first search after a quiet spell waits
// while a machine starts: about 15 s from a stopped one, a few minutes for a new one. `.show compute`
// (a read-only dot-command; about 0.2 s, checked live 2026-12-13) lists one row per budget slot:
// a running node has `sessionLifecycle.instanceState: "running"`, `status: "healthy"`, its `region`
// and, when idle, `budgetSlotState.scheduledStop.stopScheduledAtMs`; an empty slot is
// `budgetSlotState.type: "unassigned"` with no instance. Pure; tested in tests/compute.test.ts.

export const SHOW_COMPUTE = '.show compute';

export interface ComputeStatus {
  /** Regions with a running v2 machine, and when the first of them stops if it stays idle (ms). */
  running: Array<{ region: string; provider?: string; busy: boolean; stopAt?: number }>;
  checkedAt: number;
}

/** Reads `.show compute` rows into the regions with a running machine. */
export function computeStatus(rows: Record<string, unknown>[], now: number): ComputeStatus {
  const byRegion = new Map<string, ComputeStatus['running'][number]>();
  for (const r of rows) {
    const life = r.sessionLifecycle as { instanceState?: string } | undefined;
    if (life?.instanceState !== 'running' || !r.instanceId) continue;
    const region = String(r.region ?? 'unknown region');
    const slot = r.budgetSlotState as { type?: string; scheduledStop?: { stopScheduledAtMs?: number } } | undefined;
    const busy = Array.isArray(r.currentAllocations) && r.currentAllocations.length > 0;
    const stop = slot?.type === 'scheduledStop' ? Number(slot.scheduledStop?.stopScheduledAtMs) : NaN;
    const had = byRegion.get(region);
    const stopAt = busy || had?.busy ? undefined : Number.isFinite(stop) ? Math.max(stop, had?.stopAt ?? 0) : had?.stopAt;
    byRegion.set(region, { region, provider: typeof r.cloudProviderId === 'string' ? r.cloudProviderId : had?.provider, busy: busy || !!had?.busy, ...(stopAt ? { stopAt } : {}) });
  }
  return { running: [...byRegion.values()].sort((a, b) => a.region.localeCompare(b.region)), checkedAt: now };
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16) + ' UTC';

/** One line for New run and the Fields drawer. */
export function computeText(s: ComputeStatus): { ready: boolean; title: string; text: string } {
  if (!s.running.length) {
    return {
      ready: false,
      title: 'Search v2 compute is asleep',
      text: 'The first search on a v2 dataset starts it, so sampling fields, Test query and the first chunks wait: about 15 seconds when Cribl restarts a stopped machine, a few minutes for a new one. Nothing is wrong; the app waits for it and shows Provisioning instances... meanwhile.',
    };
  }
  const where = s.running.map((r) => r.region).join(', ');
  const stop = s.running.map((r) => r.stopAt).filter((x): x is number => !!x);
  return {
    ready: true,
    title: `Search v2 compute is running in ${where}`,
    text: `Searches on v2 datasets there start right away.${stop.length && !s.running.some((r) => r.busy) ? ` If nothing uses it, Cribl stops it at ${hhmm(Math.min(...stop))}.` : ''} A v2 dataset in another region still starts its own compute first.`,
  };
}
