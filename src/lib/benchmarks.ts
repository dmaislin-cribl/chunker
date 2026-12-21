// Benchmarks in the browser (1.3.117): the store, start, commands, exports and deleting the copies.
// The backend engine does the work (shared/engine/benchmark.ts); the page queues commands while a
// benchmark is active and writes a finished one directly.
import { BENCH_PREFIX, benchCsv, benchHtml, benchMarkdown, reportModel, type Benchmark } from '../../shared/benchmark';
import { BenchStore, benchActive, type BenchCommand } from '../../shared/benchStore';
import { rerun } from '../../shared/engine/benchmark';
import { fileStamp, safeFileName } from '../../shared/resultsExport';
import { kickBackend } from './backend';
import { api, store } from './clients';
import { fmtTime } from './format';

export const benches = new BenchStore(store.kv);

export async function startBenchmark(b: Benchmark): Promise<void> {
  await benches.save(b);
  kickBackend();
}

export async function benchCommand(b: Benchmark, cmd: BenchCommand): Promise<void> {
  await benches.queueCommand(b.id, cmd);
  kickBackend();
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
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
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
