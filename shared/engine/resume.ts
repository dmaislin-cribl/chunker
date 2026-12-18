// Resume a tagged export that failed part-way (1.3.73, shared/resume.ts): before the chunk's next
// attempt, count what its earlier attempts wrote until two counts RESUME_SETTLE_MS apart agree. Then
// the next attempt skips those events (an anti-join), or, when they are more than one join can read,
// the chunk is split into partitions that each skip their share.
import { ApiError, isTerminalJobStatus } from '../api.js';
import { RESUME_COUNT_TRIES, RESUME_SETTLE_MS, RIGHT_SLACK_SECONDS, partitionChunk, partsFor, resumable, resumeCountQuery, resumeSampleQuery, suggestKeyField } from '../resume.js';
import { splitChunk } from '../chunking.js';
import type { Chunk, Run } from '../types.js';
import { type EngineDeps, clip, errMessage, log } from './core.js';

/**
 * A chunk that timed out or was dropped twice is halved in time before its next attempt (1.3.75), so
 * each search reads less. Halves that skip earlier attempts count those again in their own window.
 */
function halveHeavy(run: Run, c: Chunk, now: number): boolean {
  if ((c.heavy ?? 0) < 2 || c.part) return false;
  const halves = splitChunk(c, run.config.minChunkSeconds);
  if (!halves) return false;
  for (const h of halves) if (h.skipTags?.length) h.resume = {};
  c.status = 'split';
  c.completedAt = now;
  run.chunks.splice(run.chunks.indexOf(c) + 1, 0, ...halves);
  log(run, now, 'info', `Timed out or dropped by Cribl Search ${c.heavy} times, so it was split in half by time (${halves[0].id} and ${halves[1].id}); each half reads less.${halves.some((h) => h.skipTags?.length) ? ' Each still writes only the events not written yet.' : ''}`, c.id);
  return true;
}

function settled(run: Run, c: Chunk, n: number, now: number): void {
  delete c.resume;
  delete c.notBefore;
  if (n === 0) {
    // Nothing landed: the next attempt is a plain one (no join), and the kept tags count nothing.
    delete c.skipTags;
    log(run, now, 'info', 'The failed attempt wrote nothing, so the next attempt writes the whole chunk.', c.id);
    halveHeavy(run, c, now);
    return;
  }
  if (!run.config.export?.keyField) {
    // 1.3.75: events were written but there is no event ID field yet: find one in them first.
    c.resume = { needKey: true, count: n };
    return;
  }
  if (halveHeavy(run, c, now)) return;
  const k = partsFor(n);
  if (k === 1) {
    log(run, now, 'info', `Earlier attempts wrote ${n.toLocaleString()} of this chunk's events. The next attempt writes only the rest.`, c.id);
    return;
  }
  const parts = partitionChunk(c, k);
  c.status = 'split';
  c.completedAt = now;
  run.chunks.splice(run.chunks.indexOf(c) + 1, 0, ...parts);
  log(run, now, 'info', `Earlier attempts wrote ${n.toLocaleString()} of this chunk's events, more than one search can skip at once (Cribl joins read at most 50,000). Split into ${k} parts by event ID (${parts[0].id} to ${parts[k - 1].id}); each writes only its missing events.`, c.id);
}

/** No event ID field could be found: write the chunk again in full, and report the earlier attempt's
 * events as duplicates (Validation), as before 1.3.73. */
function noKey(run: Run, c: Chunk, now: number): void {
  const skip = new Set(c.skipTags ?? []);
  c.keptTags = (c.keptTags ?? []).filter((t) => !skip.has(t));
  if (!c.keptTags.length) delete c.keptTags;
  delete c.skipTags;
  delete c.resume;
  log(run, now, 'warn', 'No field unique per event was found in what the failed attempt wrote, so the next attempt writes the whole chunk again. Validation reports the earlier attempt\'s events and gives a query that leaves them out. Set Event ID field in New run to avoid this.', c.id);
  halveHeavy(run, c, now);
}

function giveUp(run: Run, c: Chunk, now: number): void {
  const why = c.resume?.error;
  delete c.resume;
  c.status = 'failed';
  c.completedAt = now;
  c.error = clip(`Could not count what the earlier attempts wrote${why ? `: ${why}` : ''}. Retry counts again and then writes only the missing events.`);
  log(run, now, 'error', `Failed: ${c.error}`, c.id);
}

export async function countResumes(run: Run, deps: EngineDeps): Promise<void> {
  if (!resumable(run.config) || !run.chunks.some((c) => c.resume)) return;
  for (const c of [...run.chunks]) {
    const r = c.resume;
    if (!r || c.status !== 'pending') continue;
    const now = deps.now();
    if (!c.skipTags?.length) {
      delete c.resume;
      continue;
    }
    // 1.3.75: the count found events but the run has no event ID field: sample one of them and pick it.
    if (r.needKey) {
      if (r.keyJobId) {
        if (deps.canSpend && !deps.canSpend(3)) return;
        let status: string;
        try {
          status = await deps.api.jobStatus(r.keyJobId);
        } catch (e) {
          delete r.keyJobId;
          r.error = errMessage(e);
          continue;
        }
        if (!isTerminalJobStatus(status)) continue;
        const jobId = r.keyJobId;
        delete r.keyJobId;
        const rows = status === 'completed' ? await deps.api.results(jobId, 1).then((x) => x.rows, () => undefined) : undefined;
        if (!rows) {
          r.error = `The search for an event ID field ${status === 'completed' ? 'could not be read' : status}.`;
          if ((r.tries ?? 0) >= RESUME_COUNT_TRIES) noKey(run, c, now);
          continue;
        }
        const key = rows[0] ? suggestKeyField(Object.keys(rows[0])) : undefined;
        if (!key) {
          noKey(run, c, now);
          continue;
        }
        run.config.export = { ...run.config.export!, keyField: key };
        log(run, now, 'info', `Found ${key} in the events the failed attempt wrote and uses it as the event ID field.`, c.id);
        settled(run, c, r.count ?? 0, now);
        continue;
      }
      if ((r.tries ?? 0) >= RESUME_COUNT_TRIES) {
        noKey(run, c, now);
        continue;
      }
      if (deps.canSpend && !deps.canSpend(4)) return;
      r.tries = (r.tries ?? 0) + 1;
      try {
        r.keyJobId = await deps.api.createJob(resumeSampleQuery(run.config, run.id, c), c.earliest - RIGHT_SLACK_SECONDS, c.latest + RIGHT_SLACK_SECONDS);
      } catch (e) {
        r.error = errMessage(e);
        c.notBefore = now + 15_000;
      }
      continue;
    }
    if (r.jobId) {
      if (deps.canSpend && !deps.canSpend(3)) return;
      let status: string;
      try {
        status = await deps.api.jobStatus(r.jobId);
      } catch (e) {
        delete r.jobId;
        r.error = errMessage(e);
        continue;
      }
      if (!isTerminalJobStatus(status)) continue;
      const jobId = r.jobId;
      delete r.jobId;
      if (status !== 'completed') {
        r.error = (await deps.api.jobFailureReason(jobId).catch(() => undefined)) ?? `The count search ${status}.`;
        if ((r.tries ?? 0) >= RESUME_COUNT_TRIES) giveUp(run, c, now);
        continue;
      }
      let n: number;
      try {
        const { rows } = await deps.api.results(jobId, 10);
        n = Number(rows[0]?.n ?? 0);
      } catch (e) {
        r.error = `Could not read the count: ${errMessage(e)}`;
        continue;
      }
      if (!Number.isFinite(n)) {
        r.error = 'The count search returned no number.';
        continue;
      }
      // Lake data becomes searchable gradually: resume only once two counts agree.
      if (r.count === n && r.countedAt !== undefined) settled(run, c, n, now);
      else {
        r.count = n;
        r.countedAt = now;
        c.notBefore = now + RESUME_SETTLE_MS;
        delete r.error;
      }
      continue;
    }
    if ((c.notBefore ?? 0) > now) continue;
    if ((r.tries ?? 0) >= RESUME_COUNT_TRIES) {
      giveUp(run, c, now);
      continue;
    }
    if (deps.canSpend && !deps.canSpend(4)) return;
    r.tries = (r.tries ?? 0) + 1;
    try {
      r.jobId = await deps.api.createJob(resumeCountQuery(run.config, run.id, c), c.earliest - RIGHT_SLACK_SECONDS, c.latest + RIGHT_SLACK_SECONDS);
    } catch (e) {
      r.error = errMessage(e);
      if (e instanceof ApiError && (e.status === 429 || e.status === 503)) r.tries -= 1;
      c.notBefore = now + 15_000;
    }
  }
}
