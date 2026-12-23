// 1.3.148: the wizard's access check (shared/app/accessCheck.ts) and its backend route.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_AREAS, ACCESS_PROBES, accessAreasOf, accessProblems, accessState, runAccessCheck } from '../shared/app/accessCheck.ts';
import { onRequest } from '../backend/engine.ts';
import { FakeCribl } from './fakeCribl.ts';
import POLICIES from '../config/policies.yml?raw';

describe('access check', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('classes statuses', () => {
    expect([200, 204, 401, 403, 404, 429, 500].map(accessState)).toEqual(['ok', 'ok', 'refused', 'refused', 'absent', 'error', 'error']);
  });

  it('reads only the areas asked for, all with GET, and every area answers on the made-up Cribl', async () => {
    const cribl = new FakeCribl();
    const r = await runAccessCheck(cribl.fetch, '/api/v1', [...ACCESS_AREAS, 'nope']);
    expect(r.map((x) => x.id)).toEqual(ACCESS_AREAS);
    expect(r.every((x) => x.state === 'ok')).toBe(true);
    expect(cribl.calls.every((c) => c.startsWith('GET '))).toBe(true);
    expect(accessProblems(r)).toEqual([]);
    expect(accessAreasOf('jobs,nope,datasets')).toEqual(['datasets', 'jobs']);
    expect(accessAreasOf(null)).toEqual([]);
  });

  it('reads one area at a time and reads each body (live: parallel calls with cancelled bodies were 502)', async () => {
    const cribl = new FakeCribl();
    let open = 0, most = 0, read = 0;
    const f = async (u: string, i?: RequestInit) => {
      open++; most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      const res = await cribl.fetch(u, i);
      open--;
      const text = res.text.bind(res);
      return Object.assign(res, { text: () => { read++; return text(); } });
    };
    const r = await runAccessCheck(f, '/api/v1', ACCESS_AREAS);
    expect(r).toHaveLength(ACCESS_AREAS.length);
    expect(most).toBe(1);
    expect(read).toBe(ACCESS_AREAS.length);
  });

  it('names a refusal with what it stops, required ones first; absent areas are not problems', async () => {
    const cribl = new FakeCribl();
    cribl.refusePaths = /^\/(notification-targets|m\/default_search\/search\/jobs)$/;
    const r = await runAccessCheck(cribl.fetch, '/api/v1', ['targets', 'jobs', 'stream']);
    const p = accessProblems([...r, { id: 'lake', state: 'absent', status: 404 }]);
    expect(p.map((x) => [x.id, x.tone])).toEqual([['jobs', 'danger'], ['targets', 'warning']]);
    expect(p[0]!.text).toMatch(/GET \/m\/default_search\/search\/jobs in its policies/);
    expect(p[1]!.title).toBe('Notification targets: refused (HTTP 403)');
    const err = accessProblems([{ id: 'stream', state: 'error', message: 'network down' }]);
    expect(err[0]).toMatchObject({ tone: 'warning', title: 'Stream Worker Groups: couldn\'t check' });
  });

  it('the backend answers ?access= with statuses only', async () => {
    const cribl = new FakeCribl();
    cribl.refusePaths = /^\/products\/stream\/groups$/;
    vi.stubGlobal('fetch', cribl.fetch);
    const res = await onRequest(new Request('https://leader.test/endpoints/engine?access=datasets,stream'), { appId: 'chunker', invocationId: 'i' });
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, access: [{ id: 'datasets', state: 'ok' }, { id: 'stream', state: 'refused', status: 403 }] });
    expect(JSON.stringify(body)).not.toMatch(/items/);
    const plain = await (await onRequest(new Request('https://leader.test/endpoints/engine'), { appId: 'chunker', invocationId: 'i' })).json();
    expect(plain.access).toBeUndefined();
  });

  it('every probe is declared with GET in config/policies.yml (the backend has only the app\'s grants)', () => {
    const yml = POLICIES;
    for (const p of ACCESS_PROBES) {
      const path = p.path.split('?')[0]!;
      const m = yml.match(new RegExp(`object: '${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\s*\\n\\s*actions: \\[([^\\]]*)\\]`));
      expect(m?.[1], path).toMatch(/'GET'|'\*'/);
    }
  });
});
