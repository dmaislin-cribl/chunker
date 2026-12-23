// Benchmarks in the browser (1.3.117): the store, start, commands, exports and deleting the copies.
// The backend engine does the work (shared/engine/benchmark.ts); the page queues commands while a
// benchmark is active and writes a finished one directly.
import { BENCH_PREFIX, benchCsv, benchHtml, benchMarkdown, reportModel, type BenchTestId, type Benchmark, type LibSearch } from '../../shared/bench/benchmark';
import { BenchLibrary } from '../../shared/bench/benchLibrary';
import { BenchTemplates } from '../../shared/bench/benchTemplates';
import { draftSummary, type DraftedSummary } from '../../shared/bench/benchSummaryAi';
import { BenchStore, benchActive, type BenchCommand } from '../../shared/bench/benchStore';
import { addDatasets, addTests, editTests, renameBench, resumeBench, type AddDatasets, type TestEdits, removeCanceled, removeCanceledJobs, rerun, retryFailed, runMissing, setNote, setTestNote } from '../../shared/engine/benchmark';
import { fileStamp, safeFileName } from '../../shared/run/resultsExport';
import { kickBackend } from './backend';
import { api, store } from './clients';
import { fmtTime } from './format';
import { saveFile } from './download';

export const benches = new BenchStore(store.kv);
/** 1.3.128: the library of performance searches (bench/lib/<id>). */
export const benchLibrary = new BenchLibrary(store.kv);
/** 1.3.138: New benchmark templates (KV bench/tpl/<id>). */
export const benchTemplates = new BenchTemplates(store.kv);

export async function startBenchmark(b: Benchmark): Promise<void> {
  await benches.save(b);
  kickBackend();
}

export async function benchCommand(b: Benchmark, cmd: BenchCommand): Promise<void> {
  await benches.queueCommand(b.id, cmd);
  kickBackend();
}

/**
 * 1.3.128: delete a benchmark and its report from the app. A running or waiting one is stopped first
 * (its engine owns the document while it runs), so a pass in flight can't save it back. The copies
 * (datasets) and their copy runs stay. `onStatus` says what it is doing.
 */
export async function deleteBenchmark(id: string, by?: string, onStatus?: (text: string) => void, waitMs = 90_000): Promise<void> {
  const b = await benches.get(id);
  if (b && benchActive(b)) {
    onStatus?.(`Stopping ${b.name}…`);
    await benchCommand(b, { kind: 'stop', at: Date.now(), ...(by ? { by } : {}) });
    const until = Date.now() + waitMs;
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const now = await benches.get(id);
      if (!now || !benchActive(now)) break;
      if (Date.now() > until) throw new Error(`${b.name} is still stopping. Try again in a minute.`);
    }
  }
  await benches.delete(id);
}

/** Run the searches again: new rounds on the same copies (a finished or stopped benchmark only). */
export async function runAgain(b: Benchmark, repeats: number, by?: string): Promise<void> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) throw new Error('The benchmark is still running.');
  const next = structuredClone(fresh);
  rerun(next, Date.now(), repeats, by);
  next.updatedAt = Date.now();
  await benches.save(next);
  kickBackend();
}

/**
 * 1.3.128: Run what wasn't run, or Re-run the failed: a command while the benchmark is active (the
 * engine owns it then), else applied here and saved. Returns how many searches will run (idle only).
 */
export async function fillIn(b: Benchmark, kind: 'runMissing' | 'retryFailed', by?: string, only?: { test: BenchTestId; target: string }): Promise<number | undefined> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, kind === 'runMissing' ? { kind, at: Date.now(), ...(by ? { by } : {}), ...only } : { kind, at: Date.now(), ...(by ? { by } : {}) });
    return undefined;
  }
  const next = structuredClone(fresh);
  const n = kind === 'runMissing' ? runMissing(next, Date.now(), by, only) : retryFailed(next, Date.now(), by);
  if (!n) return 0;
  next.updatedAt = Date.now();
  await benches.save(next);
  kickBackend();
  return n;
}

/** Renames the benchmark and its datasets' labels (1.3.130). Active: a command; idle: written directly. */
export async function renameBenchmark(b: Benchmark, change: { name?: string; labels?: Record<string, string> }, by?: string): Promise<void> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, { kind: 'rename', at: Date.now(), ...(by ? { by } : {}), ...change });
    return;
  }
  const next = structuredClone(fresh);
  renameBench(next, Date.now(), change, by);
  next.updatedAt = Date.now();
  await benches.save(next);
}

/** Adds searches to a benchmark (1.3.130): they run on every dataset, on the same copies. Returns how many searches were queued (undefined when the engine takes it). */
export async function addSearches(b: Benchmark, tests: BenchTestId[], searches: LibSearch[], by?: string): Promise<number | undefined> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, { kind: 'addTests', at: Date.now(), ...(by ? { by } : {}), tests, ...(searches.length ? { searches } : {}) });
    return undefined;
  }
  const next = structuredClone(fresh);
  const n = addTests(next, Date.now(), tests, searches, by);
  next.updatedAt = Date.now();
  await benches.save(next);
  if (n) kickBackend();
  return n;
}

/** 1.3.138: Edit searches on a stopped or finished benchmark; `run` then times what the edit left empty. */
export async function editBenchSearches(b: Benchmark, edits: TestEdits, run: boolean, by?: string): Promise<{ dropped: number; changed: string[]; queued: number }> {
  const next = structuredClone((await benches.get(b.id)) ?? b);
  const out = editTests(next, Date.now(), edits, by);
  const queued = run ? (next.phase === 'stopped' && !next.execs.length ? (resumeBench(next, Date.now(), by) ? 1 : 0) : runMissing(next, Date.now(), by)) : 0;
  next.updatedAt = Date.now();
  await benches.save(next);
  if (queued) kickBackend();
  return { ...out, queued };
}

/**
 * 1.3.143: Remove canceled searches from the results. Active: a command (the engine owns it); idle: applied
 * here and saved. Returns how many were removed (idle only).
 */
export async function removeCanceledSearches(b: Benchmark, by?: string): Promise<number | undefined> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, { kind: 'removeCanceled', at: Date.now(), ...(by ? { by } : {}) });
    return undefined;
  }
  const next = structuredClone(fresh);
  const n = removeCanceled(next, Date.now(), by);
  if (n) await benches.save(next);
  return n;
}

/** 1.3.144: Remove canceled jobs from the benchmark's Search jobs. Active: a command; idle: written directly. */
export async function removeCanceledBenchJobs(b: Benchmark, by?: string): Promise<number | undefined> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, { kind: 'removeCanceledJobs', at: Date.now(), ...(by ? { by } : {}) });
    return undefined;
  }
  const next = structuredClone(fresh);
  const n = removeCanceledJobs(next, Date.now(), by);
  if (n) await benches.save(next);
  return n;
}

/** 1.3.143: the timeout per search from the Settings card. Active: a command; idle: written directly. */
export async function saveBenchTimeout(b: Benchmark, minutes: number, by?: string): Promise<void> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, { kind: 'timeout', minutes, at: Date.now(), ...(by ? { by } : {}) });
    return;
  }
  const next = structuredClone(fresh);
  editTests(next, Date.now(), { timeoutMinutes: minutes }, by);
  next.updatedAt = Date.now();
  await benches.save(next);
}

/** 1.3.139: the executive summary someone writes for the report. Active: a command; idle: written directly. */
export async function saveBenchNote(b: Benchmark, text: string, by?: string, how: { from?: 'ai' | 'numbers'; basis?: string } = {}): Promise<void> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, { kind: 'note', at: Date.now(), text, ...(by ? { by } : {}), ...how });
    return;
  }
  const next = structuredClone(fresh);
  if (setNote(next, Date.now(), text, by, how)) await benches.save(next);
}

/** 1.3.144: Ask Chunker drafts the executive summary (Cribl AI's chat agent, no tools); else the numbers do. */
export async function draftBenchSummary(b: Benchmark): Promise<DraftedSummary> {
  const session = `bench-summary-${b.id}-${Date.now()}`;
  return draftSummary(b, (agent, messages) => api.billyChat(agent, messages, session, window.CRIBL_APP_ID ?? 'chunker'));
}

/** 1.3.143: a comment on one test's results. Active: a command; idle: written directly. */
export async function saveTestNote(b: Benchmark, test: BenchTestId, text: string, by?: string): Promise<void> {
  const fresh = (await benches.get(b.id)) ?? b;
  if (benchActive(fresh)) {
    await benchCommand(fresh, { kind: 'testNote', at: Date.now(), test, text, ...(by ? { by } : {}) });
    return;
  }
  const next = structuredClone(fresh);
  if (setTestNote(next, Date.now(), test, text, by)) await benches.save(next);
}

/** 1.3.138: a stopped benchmark goes on where it stopped (written directly: a stopped benchmark has no engine). */
export async function resumeBenchmark(b: Benchmark, by?: string): Promise<boolean> {
  const next = structuredClone((await benches.get(b.id)) ?? b);
  if (!resumeBench(next, Date.now(), by)) return false;
  next.updatedAt = Date.now();
  await benches.save(next);
  kickBackend();
  return true;
}

/** Adds datasets to a finished or stopped benchmark (1.3.130), as new columns of the same report. Returns the new targets. */
export async function addBenchDatasets(b: Benchmark, add: AddDatasets, by?: string): Promise<number> {
  const fresh = structuredClone((await benches.get(b.id)) ?? b);
  const added = addDatasets(fresh, Date.now(), add, by);
  if (!added.length) return 0;
  await benches.save(fresh);
  kickBackend();
  return added.length;
}

/** Deletes the copies' datasets (only the benchmark's own, chunker_bench_*). The benchmark and its report stay. */
export async function deleteCopies(b: Benchmark, lakeId: string): Promise<{ deleted: string[]; failed: Array<{ id: string; error: string }> }> {
  const deleted: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  for (const c of b.copies) {
    if (!c.datasetId.startsWith(BENCH_PREFIX)) continue;
    try {
      if (c.dest === 'lake') await api.deleteDataset(b.spec.lake?.lakeId ?? lakeId, c.datasetId);
      else await api.deleteSearchDataset(c.datasetId);
      deleted.push(c.datasetId);
    } catch (e) {
      failed.push({ id: c.datasetId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { deleted, failed };
}

export function download(name: string, text: string, type: string): void {
  saveFile(name, text, type);
}

const tz = (b: Benchmark) => b.spec.timeZone ?? 'utc';
const fileBase = (b: Benchmark) => `benchmark-${safeFileName(b.name)}-${fileStamp(Math.floor(Date.now() / 1000))}`;
const model = (b: Benchmark) => reportModel(b, (s) => fmtTime(s, tz(b)).slice(0, 16));

export type ExportKind = 'pdf' | 'html' | 'csv' | 'md' | 'json';

/**
 * PDF: the self-contained report opens in a new window and the print dialog offers Save as PDF. When
 * the browser refuses the window (the app's frame may not allow pop-ups), the same file is downloaded
 * to open and print. Returns what happened.
 */
export function exportBenchmark(b: Benchmark, kind: ExportKind): 'printed' | 'downloaded' {
  const base = fileBase(b);
  if (kind === 'csv') return download(`${base}.csv`, benchCsv(b), 'text/csv'), 'downloaded';
  if (kind === 'md') return download(`${base}.md`, benchMarkdown(b, model(b)), 'text/markdown'), 'downloaded';
  if (kind === 'json') return download(`${base}.json`, JSON.stringify(b, null, 2), 'application/json'), 'downloaded';
  const html = benchHtml(b, model(b));
  if (kind === 'pdf') {
    let w: Window | null = null;
    try {
      w = window.open('', `bench-${b.id}`, 'popup=yes,width=1000,height=800');
      if (w) {
        w.document.open();
        w.document.write(html);
        w.document.close();
        w.focus();
        setTimeout(() => w?.print(), 300);
        return 'printed';
      }
    } catch {
      // the frame refused the window, or it isn't ours to write: download instead
    }
  }
  download(`${base}.html`, html, 'text/html');
  return 'downloaded';
}
