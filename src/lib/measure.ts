import type { CriblApi } from '../../shared/api';
import { countQuery, sizeQuery } from '../../shared/plan/query';
import { fromFullCount, sparseNote, SPARSE_NOTE, UNCONFIRMED_NOTE, unevenNote, type Estimate, type Sample } from '../../shared/plan/suggest';
import { quiet, noteQuiet } from '../../shared/app/bestEffort';

/**
 * Runs one count search over [earliest, latest) and measures it: events, bytes of _raw, and how long
 * Cribl spent searching. Falls back to a plain count when adding up _raw lengths fails (some sources
 * have no _raw). Throws when the search fails, times out, or `isCurrent` turns false (superseded).
 */
export async function measureWindow(api: CriblApi, query: string, earliest: number, latest: number, isCurrent: () => boolean, exact?: string, o: { timeoutMs?: number; span?: boolean } = {}): Promise<Sample & { first?: number; last?: number }> {
  const timeoutMs = o.timeoutMs ?? 90_000;
  // `span`: also the first and last event time (a whole-range count, 1.3.62), to size sparse data.
  const withSpan = (q: string) => (o.span ? `${q}, first=min(_time), last=max(_time)` : q);
  // `exact`: a count query that already returns `events` (Migrate from Splunk counts with Splunk).
  let q = exact ?? withSpan(sizeQuery(query));
  for (let attempt = 0; ; attempt++) {
    const t0 = Date.now();
    const id = await api.createJob(q, earliest, latest);
    try {
      if (!(await api.waitForJob(id, { timeoutMs, timeoutMessage: `Counting took longer than ${Math.round(timeoutMs / 60_000) >= 2 ? `${Math.round(timeoutMs / 60_000)} minutes` : `${Math.round(timeoutMs / 1000)} seconds`}.`, isCurrent }))) {
        throw new Error('superseded');
      }
      const res = await api.results(id, 1);
      const info = (await api.listJobs({ ids: [id], limit: 1 }).catch(quiet('measure')))?.items[0];
      const ran = info?.started && info.completed ? info.completed - info.started : Date.now() - t0;
      const events = Number(res.rows[0]?.events ?? 0);
      const bytes = Number(res.rows[0]?.bytes);
      const first = Number(res.rows[0]?.first);
      const last = Number(res.rows[0]?.last);
      return {
        ...(o.span && Number.isFinite(first) && Number.isFinite(last) && first > 0 && last >= first ? { first, last } : {}),
        seconds: latest - earliest,
        events: Number.isFinite(events) ? events : 0,
        bytes: Number.isFinite(bytes) && bytes > 0 ? bytes : undefined,
        searchSeconds: ran / 1000,
      };
    } catch (err) {
      await api.cancelJob(id).catch(quiet('measure'));
      if (attempt === 0 && !exact && isCurrent() && q !== withSpan(countQuery(query)) && !/longer than/.test(String(err))) {
        q = withSpan(countQuery(query));
        continue;
      }
      throw err;
    }
  }
}

/** True when the query returns at least one row over the range (one cheap search that stops at the first). */
export async function hasAnyEvent(api: CriblApi, query: string, earliest: number, latest: number, timeoutMs = 180_000): Promise<boolean> {
  const r = await api.runAndWait(`${query.trim()} | limit 1`, earliest, latest, 1, timeoutMs);
  return r.rows.length > 0;
}

/**
 * Sparse samples (1.3.62): every window empty, or at least half of them (looksSparse). Counts the
 * whole selected range, so the estimate reflects it (with the first and last event, to size for
 * bursts). If the count can't finish: with some events sampled, the sampled estimate stays (noted);
 * with none, one search that stops at the first event says whether there is anything, and if that
 * fails too the estimate is dropped (sized by time), never reported as "no events".
 */
export async function recheckSparse(api: CriblApi, query: string, earliest: number, latest: number, est: Estimate, isCurrent: () => boolean): Promise<{ est?: Estimate; note?: string }> {
  const range = latest - earliest;
  try {
    const full = fromFullCount(await measureWindow(api, query, earliest, latest, isCurrent, undefined, { timeoutMs: 300_000, span: true }), range);
    if (!full) return { est };
    if (full.events === 0) return { est: full };
    return { est: full, note: est.events > 0 ? unevenNote(full.events, est.events) : sparseNote(full.events) };
  } catch (quietErr) {
    noteQuiet('measure', quietErr);
    if (!isCurrent()) return { est };
    if (est.events > 0) return { est, note: "Most sampled windows were empty and the count over the whole range didn't finish, so the estimate is a rough guess from the samples." };
    const found = await hasAnyEvent(api, query, earliest, latest).catch(quiet('measure'));
    if (found === false) return { est: { ...est, coverage: 1 } };
    return { note: found ? SPARSE_NOTE : UNCONFIRMED_NOTE };
  }
}
