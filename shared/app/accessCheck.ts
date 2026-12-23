// 1.3.148: the access check a wizard runs when it opens. Runs execute on Cribl with the app's own grants
// (config/policies.yml), so the check runs in the app's backend: one read-only GET per area, and each
// refusal is named with what it stops. Cribl has no endpoint that answers "may I?" for Search's runtime
// permissions (GET …/search/srr/<name> is a role rule, live 404), so only real reads are checked.
// The jobs read is listJobs' own query: live, `output=short&limit=1` alone was HTTP 400.

export type AccessArea = 'datasets' | 'jobs' | 'lake' | 'lakehouse' | 'stream' | 'targets';

export interface AccessProbe {
  id: AccessArea;
  /** What the app reads, in plain words. */
  title: string;
  /** The read-only call (relative to the API base). */
  path: string;
  /** What stops working when it is refused. */
  stops: string;
  /** Nothing in the wizard works without it. */
  required?: boolean;
}

export const ACCESS_PROBES: readonly AccessProbe[] = [
  { id: 'datasets', title: 'Cribl Search datasets', path: '/m/default_search/search/datasets', stops: 'Runs and benchmarks can\'t list or read datasets.', required: true },
  { id: 'jobs', title: 'Cribl Search jobs', path: '/m/default_search/search/jobs?output=short&sortExp=timeCreated&sortDir=desc&limit=1&offset=0', stops: 'Runs and benchmarks can\'t start or follow searches.', required: true },
  { id: 'lake', title: 'Cribl Lake datasets', path: '/products/lake/lakes/default/datasets', stops: 'Copies and caches in Cribl Lake won\'t work.' },
  { id: 'lakehouse', title: 'Lakehouse engines', path: '/m/default_search/search/local_search/engines', stops: 'Copies into Lakehouse datasets won\'t work.' },
  { id: 'stream', title: 'Stream Worker Groups', path: '/products/stream/groups', stops: 'Sends to Stream and Stream Replay won\'t work.' },
  { id: 'targets', title: 'Notification targets', path: '/notification-targets', stops: 'Alerts when a run finishes won\'t be sent.' },
];

export const ACCESS_AREAS = ACCESS_PROBES.map((p) => p.id);

/** ok; refused (401/403: a grant is missing); absent (404: not on this workspace, e.g. no Lake); error (couldn't tell). */
export type AccessState = 'ok' | 'refused' | 'absent' | 'error';

export interface AccessResult { id: AccessArea; state: AccessState; status?: number; message?: string }

export function accessState(status: number): AccessState {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 401 || status === 403) return 'refused';
  if (status === 404) return 'absent';
  return 'error';
}

/**
 * Reads the areas asked for (unknown ids are dropped), one after another. Never writes.
 * 1.3.149: one at a time, and each body read and dropped: live, two or more areas in one backend call
 * answered 502 when they ran together and each body was cancelled (one area alone answered 200).
 */
export async function runAccessCheck(fetchFn: (url: string, init?: RequestInit) => Promise<Response>, base: string, ids: readonly string[]): Promise<AccessResult[]> {
  const out: AccessResult[] = [];
  for (const p of ACCESS_PROBES.filter((x) => ids.includes(x.id))) {
    try {
      const res = await fetchFn(`${base}${p.path}`, { method: 'GET' });
      const state = accessState(res.status);
      // Only the status matters; the body is read and dropped (dataset and target lists stay out of the answer).
      await res.text().catch(() => undefined);
      out.push(state === 'ok' ? { id: p.id, state } : { id: p.id, state, status: res.status });
    } catch (e) {
      out.push({ id: p.id, state: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/** Parses the backend's `?access=a,b` list. */
export function accessAreasOf(param: string | null): AccessArea[] {
  if (!param) return [];
  const want = new Set(param.split(','));
  return ACCESS_AREAS.filter((a) => want.has(a));
}

export interface AccessProblem { id: AccessArea; tone: 'danger' | 'warning'; title: string; text: string }

/** What to tell the user: refusals (danger when required), and checks that couldn't tell. Absent areas aren't problems. */
export function accessProblems(results: readonly AccessResult[]): AccessProblem[] {
  const out: AccessProblem[] = [];
  for (const r of results) {
    const p = ACCESS_PROBES.find((x) => x.id === r.id);
    if (!p || r.state === 'ok' || r.state === 'absent') continue;
    if (r.state === 'refused') {
      out.push({ id: r.id, tone: p.required ? 'danger' : 'warning', title: `${p.title}: refused (HTTP ${r.status})`,
        text: `${p.stops} The app asks for GET ${p.path.split('?')[0]} in its policies; ask a Cribl admin to check the app's Permissions tab.` });
    } else {
      out.push({ id: r.id, tone: 'warning', title: `${p.title}: couldn't check`, text: r.status ? `Cribl answered HTTP ${r.status}. Check again in a moment.` : `${r.message ?? 'No answer'}. Check again in a moment.` });
    }
  }
  return out.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'danger' ? -1 : 1));
}
