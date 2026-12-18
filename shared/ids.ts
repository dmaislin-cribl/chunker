// Ids of the objects the app creates in Cribl, in one place. Every Stream write checks its target
// with assertAppId, so the app can only ever change or delete what it created itself: Cribl's
// policies can't express a prefix (a grant covers /m/*/system/outputs/* whole), so this is the guard.

/** Everything the app creates in Stream and Search (Routes, Output Routers, Destinations, alerts). */
export const APP_PREFIX = 'chunker_';
/** What the app's objects were called before it was renamed Chunker (1.3.57). Cleanup still lists,
 * and may delete, what the Search Splitter app left; nothing new is made with it. */
export const LEGACY_APP_PREFIXES = ['search_splitter_'] as const;
/** Every prefix of an object the app (or Search Splitter, its earlier name) made. */
export const APP_PREFIXES: readonly string[] = [APP_PREFIX, ...LEGACY_APP_PREFIXES];
/** Routes and Output Routers. */
export const ROUTE_PREFIX = APP_PREFIX;
/** Cribl Lake Destinations the app creates for a Lake dataset (kept after runs; offered in pickers). */
export const LAKE_OUTPUT_PREFIX = `${APP_PREFIX}lake_`;
/** The Lake dataset run alerts are written to, and the saved searches that read it. */
export const ALERTS_DATASET = `${APP_PREFIX}alerts`;
export const ALERT_SEARCH_PREFIX = `${APP_PREFIX}alert_`;
/** Temporary Lake cache datasets (the name predates the app's rename; kept so old caches are found). */
export const CACHE_DATASET_PREFIX = 'SearchChunker2_Cache_';
/** Cribl's own datasets that dataset lists leave out (1.3.80). The app still searches cribl_internal_logs itself. */
export const UNLISTED_DATASETS: ReadonlySet<string> = new Set(['cribl_internal_logs', 'cribl_lookups']);
/** Whether a dataset belongs in a list the user picks from: not a temporary cache and not one of Cribl's own. */
export const listedDataset = (id: string): boolean => !id.startsWith(CACHE_DATASET_PREFIX) && !UNLISTED_DATASETS.has(id);
/** The only Source the app may change (turn on), and only when asked. */
export const CRIBL_HTTP_ID = 'in_cribl_http';

/** The id of the Cribl Lake Destination the app creates for a Lake dataset. */
export function lakeOutputId(datasetId: string): string {
  return `${LAKE_OUTPUT_PREFIX}${datasetId.replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 120);
}

/** The prefix `id` starts with (chunker_, or search_splitter_ from before the rename), if any. */
export function appPrefixOf(id: string): string | undefined {
  return APP_PREFIXES.find((p) => id.startsWith(p) && id.length > p.length);
}

/** `id` without its app prefix, or undefined when it isn't the app's. */
export const stripAppPrefix = (id: string): string | undefined => {
  const p = appPrefixOf(id);
  return p === undefined ? undefined : id.slice(p.length);
};

export function isAppId(id: unknown): id is string {
  return typeof id === 'string' && appPrefixOf(id) !== undefined;
}

/** A Cribl Lake Destination the app made, under either name. */
export const isAppLakeOutput = (id: string): boolean => stripAppPrefix(id)?.startsWith('lake_') === true;
/** A reusable Route or Output Router (one per group and Destination set), under either name. */
export const isSharedRouteId = (id: string): boolean => stripAppPrefix(id)?.startsWith('shared_') === true;
/** An alert saved search the app made, under either name. */
export const isAlertSearchId = (id: string): boolean => stripAppPrefix(id)?.startsWith('alert_') === true;

/** Throws unless `id` is one of the app's own objects. `what` names it in the error ("Route", "Destination"). */
export function assertAppId(id: unknown, what: string, action = 'change'): asserts id is string {
  if (!isAppId(id)) throw new Error(`Refusing to ${action} ${what} ${String(id)}: the app only ${action}s its own (${APP_PREFIX}*).`);
}
