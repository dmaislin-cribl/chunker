// Ids, dataset names and labels, and the datasets a benchmark searches.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { arraysKey, BENCH_PREFIX, type BenchCopy, type BenchDest, type Benchmark, type BenchmarkSpec, type BenchOther, type BenchShape, type BenchTarget } from './benchModel.js';

// ---- Ids and names -------------------------------------------------------------------------------

export function newBenchId(now = Date.now()): string {
  return `b${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export const copyKey = (dest: BenchDest, shape: BenchShape) => `${dest === 'lake' ? 'lk' : 'lh'}_${shape}`;

export function copyDatasetId(benchId: string, dest: BenchDest, shape: BenchShape): string {
  return `${BENCH_PREFIX}${benchId}_${copyKey(dest, shape)}`;
}

/** The copy run's id: deterministic, so a repeated engine pass finds the run it already made. */
export const copyRunId = (benchId: string, key: string) => `${benchId}${key.replace('_', '')}`;

export const DEST_LABEL: Record<BenchDest, string> = { lake: 'Cribl Lake', lakehouse: 'Lakehouse' };
export const SHAPE_LABEL: Record<BenchShape, string> = { whole: 'whole events', split: 'one event per record' };

export function copyLabel(c: Pick<BenchCopy, 'dest' | 'shape'>, withShape: boolean): string {
  return withShape ? `${DEST_LABEL[c.dest]} (${SHAPE_LABEL[c.shape]})` : DEST_LABEL[c.dest];
}

export function benchCopies(benchId: string, spec: BenchmarkSpec): BenchCopy[] {
  const shapes: BenchShape[] = spec.source.array ? spec.shapes : ['whole'];
  return spec.dests.flatMap((dest) => shapes.map((shape) => {
    const key = copyKey(dest, shape);
    return { key, shape, dest, datasetId: copyDatasetId(benchId, dest, shape), runId: copyRunId(benchId, key) };
  }));
}

const SIDE_LABEL = { source: 'source', destination: 'destination' } as const;

/** How a dataset searched as it is reads in the report. */
export function otherLabel(o: Pick<BenchOther, 'datasetId' | 'from'>): string {
  return o.from ? `${o.datasetId} (${o.from.runName ?? o.from.runId}, ${SIDE_LABEL[o.from.side]})` : o.datasetId;
}

/**
 * The source first (the baseline), then the datasets searched as they are, then each copy that wasn't
 * left out. With arrayModes arrays and expand, each dataset holding whole events also gets a Records-as-
 * arrays variant right after it (record questions only; its other questions are the dataset's own).
 */
export function benchTargets(b: Pick<Benchmark, 'spec' | 'copies'>): BenchTarget[] {
  const names = b.spec.labels;
  const built = builtTargets(b);
  return names ? built.map((t) => (names[t.key]?.trim() ? { ...t, label: names[t.key]!.trim() } : t)) : built;
}

/** 1.3.130: the targets with the names the app gives them (what Rename shows as each default). */
export function builtTargets(b: Pick<Benchmark, 'spec' | 'copies'>): BenchTarget[] {
  const base = baseTargets(b);
  if (b.spec.sameSearch) return base;
  const modes = b.spec.source.array ? b.spec.arrayModes ?? ['expand'] : ['expand'];  // left out: expand (benchmarks before 1.3.137)
  if (!modes.includes('arrays')) return base;
  const both = modes.includes('expand');
  return base.flatMap((t) => {
    if (t.stored !== 'whole') return [t];
    const arr: BenchTarget = { ...t, key: arraysKey(t.key), label: `${t.label}, Records as arrays`, arrays: true, variantOf: t.key };
    return both ? [{ ...t, label: `${t.label}, mv-expand` }, arr] : [{ ...arr, key: t.key, variantOf: undefined }];
  });
}

function baseTargets(b: Pick<Benchmark, 'spec' | 'copies'>): BenchTarget[] {
  const arr = !!b.spec.source.array;
  const both = arr && new Set(b.copies.map((c) => c.shape)).size > 1;
  const many = (b.spec.others ?? []).length > 0;
  return [
    { key: 'source', label: many ? `Baseline: ${b.spec.source.datasetId}` : `Source: ${b.spec.source.datasetId}`, datasetId: b.spec.source.datasetId, stored: arr ? 'whole' : 'flat', role: 'source' },
    ...(b.spec.others ?? []).map((o): BenchTarget => ({
      key: o.key,
      label: otherLabel(o),
      datasetId: o.datasetId,
      stored: arr && o.hasArray ? 'whole' : 'flat',
      role: 'other',
      ...(o.earliest !== undefined && o.latest !== undefined && (o.earliest !== b.spec.earliest || o.latest !== b.spec.latest) ? { earliest: o.earliest, latest: o.latest } : {}),
      ...(o.from ? { from: o.from } : {}),
    })),
    ...b.copies.filter((c) => !c.skipped).map((c): BenchTarget => ({
      key: c.key,
      label: copyLabel(c, both),
      datasetId: c.datasetId,
      stored: !arr ? 'flat' : c.shape,
      role: c.dest,
    })),
  ];
}

/** The window a dataset is searched over: its own (a run's range) or the benchmark's. */
export function targetWindow(s: Pick<BenchmarkSpec, 'earliest' | 'latest'>, t: Pick<BenchTarget, 'earliest' | 'latest'> | undefined): { earliest: number; latest: number } {
  return t?.earliest !== undefined && t.latest !== undefined ? { earliest: t.earliest, latest: t.latest } : { earliest: s.earliest, latest: s.latest };
}

/** Every dataset is searched over the same window. */
export const sameWindow = (b: Pick<Benchmark, 'spec' | 'copies'>) => benchTargets(b).every((t) => t.earliest === undefined);
