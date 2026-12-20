// Shared domain types. Imported by the UI (src/), the backend endpoints (backend/) and the tests,
// so the browser and the server-side engine always agree on the shape of a run.
//
// 1.3.109: the types live in shared/types/, one file per area; this file re-exports them all, so
// imports of './types.js' keep working.
export * from './types/basics.js';
export * from './types/stream.js';
export * from './types/chunk.js';
export * from './types/lake.js';
export * from './types/config.js';
export * from './types/alert.js';
export * from './types/run.js';
export * from './types/settings.js';
export { CACHE_DATASET_PREFIX } from './ids.js';
