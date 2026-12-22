// 1.3.141 Fields to accelerate: the reads behind a scan (a sample, the Search history, each view's stored
// fields), shared by the page (src/pages/AccelerationPage.tsx) and Ask Chunker's fields_to_accelerate.
// Read-only. The ranking itself is pure: ./acceleration.ts.
import type { CriblApi, SearchDataset } from '../api';
import { ACCEL_SAMPLE, HISTORY_JOBS, accelTarget, historyUse, rankSample, storedFields, type AccelCandidate, type AccelTarget } from './acceleration';

const DAY = 86_400;
const SAMPLE_TIMEOUT_MS = 3 * 60_000;
const STORE_SAMPLE = 200;
const HISTORY_PAGE = 200;
const nowSec = () => Math.floor(Date.now() / 1000);

type Api = Pick<CriblApi, 'runAndWait' | 'listJobs'>;

/** A sample of the newest events: the last day, else the dataset's own newest day, else all time. */
export async function accelSample(api: Api, id: string, d: SearchDataset | undefined, limit: number, signal?: AbortSignal): Promise<{ rows: Record<string, unknown>[]; window: string }> {
  const q = `dataset="${id.replace(/"/g, '\\"')}" | limit ${limit}`;
  const now = nowSec();
  const day = await api.runAndWait(q, now - DAY, now, limit, SAMPLE_TIMEOUT_MS, undefined, signal);
  if (day.rows.length) return { rows: day.rows, window: 'the last 24 hours' };
  const last = d?.maxEventTime ? Math.floor(d.maxEventTime / 1000) : undefined;
  if (last) {
    const r = await api.runAndWait(q, last - DAY, last + 1, limit, SAMPLE_TIMEOUT_MS, undefined, signal);
    if (r.rows.length) return { rows: r.rows, window: 'its newest day of events' };
  }
  const all = await api.runAndWait(q, 0, now, limit, SAMPLE_TIMEOUT_MS, undefined, signal);
  return { rows: all.rows, window: 'all time' };
}

/** The queries of recent searches people ran (searches started by apps, this one included, are left out). */
export async function accelHistory(api: Api, signal?: AbortSignal, max = HISTORY_JOBS): Promise<string[]> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let offset = 0; offset < max; offset += HISTORY_PAGE) {
    if (signal?.aborted) break;
    const page = await api.listJobs({ limit: HISTORY_PAGE, offset });
    let fresh = 0;
    for (const j of page.items) {
      if (seen.has(j.id)) continue;
      seen.add(j.id);
      fresh++;
      if (!j.appId && !j.appOwned && j.query) out.push(j.query);
    }
    if (page.items.length < HISTORY_PAGE || !fresh) break;
  }
  return out;
}

export interface AccelScan {
  t: AccelTarget;
  rows: Record<string, unknown>[];
  window: string;
  /** For a view: the top-level fields its datasets hold, together and by dataset. */
  stored?: Set<string>;
  storedBy?: Record<string, string[]>;
  fields: AccelCandidate[];
}

/** Scans one dataset or view (a sample, and for a view each of its datasets' fields), ranked. */
export async function scanAcceleration(api: Api, id: string, all: SearchDataset[], o: { history?: string[]; signal?: AbortSignal; onStep?: (text: string) => void; sample?: number } = {}): Promise<AccelScan | { t: AccelTarget }> {
  const t = accelTarget(id, all);
  if (t.why) return { t };
  const limit = o.sample ?? ACCEL_SAMPLE;
  o.onStep?.(`Sampling the newest ${limit.toLocaleString('en-US')} events`);
  const { rows, window } = await accelSample(api, t.id, all.find((x) => x.id === t.id), limit, o.signal);
  let stored: Set<string> | undefined;
  let storedBy: Record<string, string[]> | undefined;
  if (t.kind === 'view' && t.stores.length) {
    o.onStep?.(`Reading the fields ${t.stores.join(', ')} holds`);
    stored = new Set<string>();
    storedBy = {};
    for (const st of t.stores) {
      const f = [...storedFields((await accelSample(api, st, all.find((x) => x.id === st), STORE_SAMPLE, o.signal)).rows)];
      storedBy[st] = f;
      for (const x of f) stored.add(x);
    }
  }
  const fields = rankSample(rows, { accelerated: t.accelerated, ...(o.history ? { history: historyUse(o.history, [t.id, ...t.stores]) } : {}), ...(stored ? { stored } : {}) });
  return { t, rows, window, ...(stored ? { stored, storedBy } : {}), fields };
}
