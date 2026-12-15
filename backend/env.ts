// Base path for Cribl API calls from a backend endpoint. The runtime's wrapped `fetch` sends product
// paths (`/api/v1/m/...`, `/api/v1/products/...`) to the Leader unprefixed and routes
// `/api/v1/kvstore/...` to this installation's own KV store, attaching the capability token
// (CRIBL-44255, app-backend-runtime sdk.ts).
export const API_BASE = '/api/v1';

/** Max Cribl API calls one tick makes when the workspace's limit is unknown. Backend callbacks are
 * rate-limited per installation (AppBackendCallbackLimiter; admin setting Leader requests limit,
 * `apps.appBackendMaxCallbacksPerInstallation`: 30 on older Leaders, 50 by default, 100 seen live).
 * Ticks fire every minute, so 25 leaves room for a manual kick and the agent endpoint. */
export const CALL_BUDGET_PER_TICK = 25;
/** The most one tick uses, whatever the workspace allows (a tick also has only TICK_WORK_MS). */
export const CALL_BUDGET_MAX = 300;
/** Share of the workspace's limit one tick may use: a UI kick and the cron tick can land in the same minute (2 × 45%), leaving 10% for Billy (1.3.59). */
export const CALL_BUDGET_SHARE = 0.45;
/** How long a read of the workspace's limit is reused, and how long a throttled tick falls back to 25. */
export const CALL_LIMIT_TTL_MS = 10 * 60_000;

/** Calls one tick may make: 45% of the workspace's limit, never below 25 (unless the limit itself is
 * lower: then the limit less 5), never above CALL_BUDGET_MAX. Unknown → 25. */
export function callBudgetFor(limit: number | undefined): number {
  if (!limit || !Number.isFinite(limit) || limit <= 0) return CALL_BUDGET_PER_TICK;
  const share = Math.max(CALL_BUDGET_PER_TICK, Math.floor(limit * CALL_BUDGET_SHARE));
  return Math.max(1, Math.min(CALL_BUDGET_MAX, share, limit - 5));
}

/** How long one tick keeps working before returning. The cron fires every minute; the lease stops
 * overlapping ticks from both driving. Must stay below the endpoint timeout in config/backend.yml. */
export const TICK_WORK_MS = 50_000;
export const LEASE_TTL_MS = 90_000;

export const APP_ID = 'chunker';
export const ENGINE_VERSION = 2;
