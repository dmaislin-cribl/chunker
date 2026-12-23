// Talks to the app's own backend endpoint (backend/engine.ts).
import { appFetch } from './appFetch';
import { apiUrl } from './env';
import { errMsg } from '../../shared/text';
import { quiet } from '../../shared/app/bestEffort';
import type { AccessArea, AccessResult } from '../../shared/app/accessCheck';

export type BackendState = { available: true } | { available: false; reason: string };

let probe: Promise<BackendState> | undefined;

/** Is the server-side engine deployed and reachable? Cached for the session. */
export function probeBackend(force = false): Promise<BackendState> {
  if (force) probe = undefined;
  probe ??= (async (): Promise<BackendState> => {
    try {
      const res = await appFetch(`${apiUrl()}/endpoints/engine`);
      if (!res.ok) return { available: false, reason: `The server-side engine answered HTTP ${res.status}.` };
      const body = await res.json().catch(quiet('backend'));
      return body?.ok ? { available: true } : { available: false, reason: 'The server-side engine gave an unexpected answer.' };
    } catch (e) {
      return { available: false, reason: `The server-side engine is not reachable (${errMsg(e)}).` };
    }
  })();
  return probe;
}

const ACCESS_TTL_MS = 5 * 60_000;
const accessCache = new Map<string, { at: number; p: Promise<AccessResult[]> }>();

/**
 * 1.3.148: the wizard's access check, made by the backend with the app's own grants (what runs use).
 * Shared for 5 minutes per set of areas; `force` (Check again) reads again. Throws when the backend can't answer.
 */
export function checkAccess(areas: readonly AccessArea[], force = false): Promise<AccessResult[]> {
  const key = [...areas].sort().join(',');
  const hit = accessCache.get(key);
  if (!force && hit && Date.now() - hit.at < ACCESS_TTL_MS) return hit.p;
  const p = (async () => {
    const res = await appFetch(`${apiUrl()}/endpoints/engine?access=${encodeURIComponent(key)}`);
    if (!res.ok) throw new Error(`The server-side engine answered HTTP ${res.status}.`);
    const body = await res.json() as { access?: AccessResult[] };
    return Array.isArray(body.access) ? body.access : [];
  })();
  accessCache.set(key, { at: Date.now(), p });
  p.catch(() => accessCache.delete(key));
  return p;
}

/** Asks the backend to run a tick now instead of waiting for the next minute. Fire and forget. */
export function kickBackend(): void {
  void appFetch(`${apiUrl()}/endpoints/engine`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Prefer: 'respond-async' },
    body: JSON.stringify({ kick: true }),
  }).catch(quiet('backend'));
}

export interface JobActionResult { id: string; done: boolean; status?: string; error?: string }

/** Cancel or delete the app's own searches as the app (the server-side engine's jobs are owned by the app). */
export async function backendJobAction(jobAction: 'cancel' | 'delete', jobIds: string[]): Promise<JobActionResult[]> {
  const res = await appFetch(`${apiUrl()}/endpoints/engine`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jobAction, jobIds }),
  });
  if (!res.ok) throw new Error(`The server-side engine answered HTTP ${res.status}.`);
  const body = await res.json().catch(quiet('backend'));
  return Array.isArray(body?.results) ? body.results : [];
}
