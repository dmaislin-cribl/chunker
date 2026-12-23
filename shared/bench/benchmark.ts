// Benchmarks (1.3.117): copy one time window of a source into Lake and Lakehouse datasets, then time the
// same plain-language searches on the source and on every copy, over exactly the same window.
// 1.3.127: more datasets can be searched as they are beside the baseline (`spec.others`): other sources,
// or the sources and destinations of runs (Runs > Benchmark searches). Copies are then optional.
// Pure: the wizard, the engine (shared/engine/benchmark.ts), the report and the tests read this file.
//
// Fairness rules, built in and stated in the report:
//  - Searches start only once every copy holds what the source holds (whole copies: the same events;
//    split copies: one event per record of the source).
//  - Every dataset is searched over the same earliest and latest.
//  - One search at a time; the order of datasets rotates each round.
//  - Times come from Cribl's own job timestamps: waiting for compute is kept apart from searching.
//  - When the source holds arrays of records, the record questions are asked of every dataset: whole
//    events unroll the array at search time, split copies already hold one record per event.
//
// 1.3.145: the code lives in one module per area; this file re-exports them all, so imports of
// './benchmark.js' keep working.
export * from './benchModel.js';
export * from './benchNames.js';
export * from './benchSource.js';
export * from './benchTests.js';
export * from './benchCopy.js';
export * from './benchScore.js';
export * from './benchJobs.js';
export * from './benchWords.js';
export * from './benchReport.js';
export * from './benchExport.js';
