// 1.3.128: the sample report on Benchmarks (/benchmarks/sample): Amazon S3 federated search against a
// Lakehouse copy of the same 24 hours of CloudTrail. The numbers are illustrative, shaped like a real
// run (three rounds, cold then warm, waits for compute, one spin-up restarted), and the report says so
// at the top and in its caveats (`Benchmark.sample`). Pure and deterministic: the same report every time.
import { rng } from '../arcade/arcade.js';
import { benchCopies, defaultTests, schedule, type BenchExec, type BenchTestId, type Benchmark, type BenchmarkSpec } from './benchmark.js';

export const SAMPLE_BENCH_ID = 'sample';

const DAY = Date.UTC(2026, 10, 30) / 1000; // 2026-11-30 00:00 UTC
const EVENTS = 96_480; // CloudTrail files read as events, each holding a Records array
const RECORDS = 4_823_400;
const SOURCE_BYTES = 3_214_000_000;

/** Median search time (ms) per test: S3 federated (whole files, unrolled at search time) vs Lakehouse. */
const MEDIANS: Partial<Record<BenchTestId, [s3: number, lakehouse: number]>> = {
  show: [3_120, 520],
  count: [38_600, 1_480],
  records: [92_400, 1_910],
  groupBy: [97_800, 3_940],
  needle: [94_300, 1_560],
  timechart: [101_200, 5_820],
  term: [44_900, 4_610],
  filterCount: [95_100, 2_730],
  distinct: [106_700, 7_950],
  top10: [109_300, 8_840],
  newest: [49_800, 2_960],
  project: [93_600, 1_840],
  narrow: [5_900, 690],
};

/** Bytes and events read per search: S3 reads whole files; Lakehouse reads the columns asked for, and prunes. */
function reads(test: BenchTestId, lh: boolean): { bytes: number; events: number } {
  if (!lh) {
    if (test === 'show') return { bytes: 41_200_000, events: 1_240 };
    if (test === 'narrow') return { bytes: 336_000_000, events: 10_090 };
    return { bytes: SOURCE_BYTES, events: EVENTS };
  }
  const mb: Partial<Record<BenchTestId, number>> = { show: 0.08, count: 0, records: 0, groupBy: 61, needle: 3.8, timechart: 112, term: 690, filterCount: 74, distinct: 215, top10: 215, newest: 0.09, project: 148, narrow: 0 };
  const ev: Partial<Record<BenchTestId, number>> = { show: 100, needle: 18_400, narrow: 502_100, newest: 100 };
  return { bytes: (mb[test] ?? 50) * 1_000_000, events: ev[test] ?? RECORDS };
}

const TOP = 'AssumeRole=612480, GetObject=548211, Decrypt=402937, DescribeInstances=288104, PutObject=231560';
const NEEDLE_TOP = '1f3e9c2a-7b41-4d8e-9a55-2c0b6e4f8a13=3, 8c1d0b7e-2f9a-4e63-b1d4-5a7c9e2f0b68=2, 2a9e4c7f-6b13-48d2-a0e5-9f1c3d7b6e24=2, 5d7b2e9a-1c48-4f36-8e02-b6a4c9d1f7e3=2, 9e4a1c6d-3b72-4f85-a9d0-7c2e5b8f1a46=2';

/** Each dataset's answer, as the engine would record it (they agree where they should). */
function answer(test: BenchTestId, lh: boolean): string {
  // 1.3.139: the same search on the source reads whole events: the record fields sit inside Records.
  if (!lh) switch (test) {
    case 'groupBy': return `=${EVENTS}`;
    case 'needle': case 'filterCount': case 'distinct': return '0';
    case 'top10': return `=${EVENTS}`;
    default: break;
  }
  switch (test) {
    case 'show': case 'newest': case 'project': return '100 rows';
    case 'count': return lh ? String(RECORDS) : String(EVENTS);
    case 'records': return String(RECORDS);
    case 'groupBy': return TOP;
    case 'needle': return '3';
    case 'timechart': return '48 points';
    case 'term': return lh ? '3' : '1';
    case 'filterCount': return '1672318';
    case 'distinct': return lh ? '4821004' : '4819771';
    case 'top10': return NEEDLE_TOP;
    case 'narrow': return lh ? '481930' : '9662';
    default: return '1 row';
  }
}

export function sampleSpec(): BenchmarkSpec {
  const array = { field: 'Records', perEvent: 50, timeField: 'eventTime', keys: ['eventVersion', 'userIdentity', 'eventTime', 'eventSource', 'eventName', 'awsRegion', 'sourceIPAddress', 'userAgent', 'requestParameters', 'responseElements', 'requestID', 'eventID', 'readOnly', 'eventType', 'recipientAccountId'] };
  const fields = {
    groupBy: 'eventName',
    timeBy: 'awsRegion',
    needle: { field: 'requestID', value: '1f3e9c2a-7b41-4d8e-9a55-2c0b6e4f8a13', type: 'string' as const },
    filter: { field: 'eventSource', value: 's3.amazonaws.com', type: 'string' as const },
    project: ['eventName', 'sourceIPAddress', 'awsRegion'],
  };
  return {
    name: 'Sample: Amazon S3 federated search vs Lakehouse (CloudTrail, 24 hours)',
    source: { datasetId: 'aws_cloudtrail', kind: 'Amazon S3', type: 's3', array },
    earliest: DAY,
    latest: DAY + 86_400,
    timeZone: 'utc',
    shapes: ['split'],
    dests: ['lakehouse'],
    lakehouse: { engineId: 'lakehouse_medium' },
    retentionDays: 7,
    tests: defaultTests(array, fields),
    fields,
    n: 100,
    repeats: 3,
    timeoutMinutes: 10,
    sameSearch: true,
  };
}

/** The sample benchmark, finished, with every search filled in. */
export function sampleBenchmark(): Benchmark {
  const spec = sampleSpec();
  const created = (DAY + 86_400 + 9 * 3600) * 1000; // the next morning, 09:00 UTC
  const copies = benchCopies(SAMPLE_BENCH_ID, spec).map((c) => ({ ...c, status: 'completed' as const, events: RECORDS, copyMs: 38 * 60_000 + 12_000 }));
  const b: Benchmark = {
    v: 1, id: SAMPLE_BENCH_ID, name: spec.name, createdAt: created, createdBy: 'Sample', updatedAt: created, phase: 'done', spec, copies,
    checks: [
      { key: 'source', events: EVENTS, records: RECORDS, first: DAY, last: DAY + 86_399, ok: true },
      { key: copies[0]!.key, events: RECORDS, expected: RECORDS, first: DAY, last: DAY + 86_399, ok: true },
    ],
    execs: [], env: { engine: { id: 'lakehouse_medium', size: 'medium' }, sourceBytes: SOURCE_BYTES }, log: [], sample: true,
  };
  const r = rng(20261201);
  const jitter = (x: number, pct: number) => Math.round(x * (1 + (r() * 2 - 1) * pct));
  let at = created + 40 * 60_000 + 30_000; // copy done, counts checked
  b.execs = schedule(b).map((e): BenchExec => {
    const lh = e.target !== 'source';
    const [s3, lhMs] = MEDIANS[e.test] ?? [10_000, 1_000];
    const cold = e.round === 0 ? (lh ? 1.35 : 1.07) : 1;
    const runMs = jitter((lh ? lhMs : s3) * cold, lh ? 0.06 : 0.04);
    const waitMs = lh ? 40 + Math.round(r() * 120) : 300 + Math.round(r() * 900);
    const createdAt = at;
    at += waitMs + runMs + 1_500 + Math.round(r() * 2_500);
    const spun = lh && e.round === 0 && e.test === 'show';
    return {
      ...e, status: 'done', jobId: `${createdAt}.sample`, submittedAt: createdAt - 200,
      createdAt, startedAt: createdAt + waitMs, completedAt: createdAt + waitMs + runMs,
      totalMs: waitMs + runMs, waitMs, runMs, ...reads(e.test, lh), results: e.test === 'show' || e.test === 'newest' || e.test === 'project' ? 100 : 1,
      answer: answer(e.test, lh), others: r() < 0.08 ? 1 : 0,
      ...(spun ? { spinning: true, spinupMs: 41_300, restarts: 1 } : {}),
    };
  });
  b.finishedAt = at;
  b.updatedAt = at;
  b.log = [
    { at: created, level: 'info', message: 'Started: one Lakehouse copy of aws_cloudtrail (one event per record), 24 hours.' },
    { at: created + 38 * 60_000 + 20_000, level: 'info', message: 'Copy finished: 4,823,400 events written to Lakehouse.' },
    { at: created + 40 * 60_000, level: 'info', message: 'Counts match: the copy holds one event for each of the source\'s 4,823,400 records.' },
    { at: created + 40 * 60_000 + 30_000, level: 'info', message: `Searching: ${spec.tests.length} tests on 2 datasets, 3 rounds (${b.execs.length} searches), one at a time.` },
    { at: created + 41 * 60_000, level: 'info', message: 'show on lh_split: compute is spinning up. The search is started again once it has, so spin-up isn\'t timed.' },
    { at, level: 'info', message: `Done: ${b.execs.length} searches, 0 failed.` },
  ];
  return b;
}
