// 1.3.141: fields to accelerate on Lakehouse datasets and views over them, best candidate first.
import { describe, expect, it } from 'vitest';
import {
  accelChange, accelChanges, describeAccelChange, type AccelChange,
  accelCsv, accelTarget, historyUse, idProblem, measureQuery, queryFieldUse, rankSample, readMeasure, recommended, storedFields, worthRemoving, MAX_RECOMMENDED,
} from '../shared/sources/acceleration.ts';
import { CriblApi, type SearchDataset } from '../shared/api.ts';
import { callTool, type ToolContext } from '../shared/agent/tools.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { FakeCribl } from './fakeCribl.ts';

const ds = (over: Partial<SearchDataset>): SearchDataset => ({ id: 'x', lakehouse: false, migratable: false, ...over });
const ALL: SearchDataset[] = [
  ds({ id: 'web_lh', type: 'cribl_search', provider: 'lakehouse', lakehouse: true, acceleratedFields: ['host'] }),
  ds({ id: 'metrics', type: 'cribl_search', provider: 'metrics', lakehouse: true }),
  ds({ id: 'web_lake', type: 'cribl_lake', provider: 'cribl_lake' }),
  ds({ id: 'web_errors', type: 'dataset_view', view: true, query: 'dataset="web_lh" | where status >= 500' }),
  ds({ id: 'lake_view', type: 'dataset_view', view: true, query: 'dataset="web_lake"' }),
  ds({ id: 'hidden_view', type: 'dataset_view', view: true, query: '' }),
];

/** 400 web events: host (4 values), status (5), request_id (unique), msg (one long text), method (one value), user (sparse), headers (object). */
const rows = Array.from({ length: 400 }, (_, i) => ({
  _time: 1_700_000_000 + i, _raw: 'x', dataset: 'web_lh', source: 'http',
  host: `web-${i % 4}`, status: [200, 200, 404, 500, 302][i % 5], request_id: `r-${i}`,
  msg: 'y'.repeat(2000), method: 'GET', ...(i % 10 === 0 ? { user: `u${i % 7}` } : {}), headers: { ua: 'curl' }, 'kubernetes.pod': 'p1',
}));

const history = [
  'dataset="web_lh" | where status == 500 | summarize count() by host',
  'dataset="web_lh" status=404 | summarize n=count() by bin(_time, 1h), host',
  "dataset=\"web_lh\" | where ['status'] >= 500 and host has \"web\"",
  'dataset="web_errors" | where request_id == "r-1"',
  'dataset="other" | where status == 1 | summarize count() by nope',
  'let x = 5; dataset="web_lh" | where msg contains "fail" | timestats count() by status',
];

describe('what can be scanned', () => {
  it('takes Lakehouse log datasets and views over them, and says why not for the rest', () => {
    expect(accelTarget('web_lh', ALL)).toMatchObject({ kind: 'dataset', stores: ['web_lh'], accelerated: ['host'] });
    expect(accelTarget('web_errors', ALL)).toMatchObject({ kind: 'view', stores: ['web_lh'], accelerated: ['host'] });
    expect(accelTarget('hidden_view', ALL)).toMatchObject({ kind: 'view', queryHidden: true });
    expect(accelTarget('metrics', ALL).why).toMatch(/metrics dataset/);
    expect(accelTarget('web_lake', ALL).why).toMatch(/Not a Lakehouse dataset/);
    expect(accelTarget('lake_view', ALL).why).toMatch(/reads no Lakehouse dataset/);
    expect(accelTarget('gone', ALL).why).toMatch(/Not in Cribl Search/);
  });
  it('knows the names Cribl refuses', () => {
    expect(idProblem('host')).toBeUndefined();
    expect(idProblem('log-level_2')).toBeUndefined();
    expect(idProblem('_time')).toMatch(/starts with _/);
    for (const n of ['dataset', 'datatype', 'source', 'cribl_pipe']) expect(idProblem(n)).toMatch(/Cribl's own field/);
    expect(idProblem('kubernetes.pod')).toMatch(/nested/);
    expect(idProblem('has space')).toMatch(/letters, digits/);
    expect(idProblem('x'.repeat(65))).toMatch(/up to 64/);
  });
});

describe('Search history', () => {
  it('finds the fields a query filters and groups on, ignoring strings and let statements', () => {
    expect(queryFieldUse('dataset="web_lh" status=404 | where host == "a b" and bytes > 10 | summarize n=count() by bin(_time, 1h), user, region=geo')).toEqual({ filters: ['status', 'host', 'bytes'], groups: ['user', 'geo'] });
    expect(queryFieldUse("dataset=\"d\" | where ['my field'] in (\"a\", \"b\") | dedup session")).toEqual({ filters: ['my field'], groups: ['session'] });
    expect(queryFieldUse('let x = 5; dataset="d" | where msg contains "status == 5"').filters).toEqual(['msg']);
  });
  it('counts each field once per search, only for searches of the picked data', () => {
    const u = historyUse(history, ['web_lh']);
    expect(u.searches).toBe(4);
    expect(u.fields.status).toEqual({ filters: 3, groups: 1 });
    expect(u.fields.host).toEqual({ filters: 1, groups: 2 });
    expect(u.fields.nope).toBeUndefined();
    expect(historyUse(history, ['web_lh', 'web_errors']).fields.request_id).toEqual({ filters: 1, groups: 0 });
  });
});

describe('the ranking', () => {
  const ranked = rankSample(rows, { history: historyUse(history, ['web_lh']), accelerated: ['host', 'method'] });
  const by = (n: string) => ranked.find((c) => c.name === n)!;

  it('puts often-filtered, telling fields first and what Cribl refuses last', () => {
    expect(ranked.slice(0, 2).map((c) => c.name).sort()).toEqual(['host', 'status']);
    expect(by('status').grade).toBe('best');
    expect(by('method').grade).toBe('poor');
    expect(by('method').reasons.join(' ')).toMatch(/One value in the sample/);
    expect(by('msg').grade).toBe('poor');
    expect(by('msg').reasons.join(' ')).toMatch(/2,000 characters/);
    expect(by('request_id').reasons.join(' ')).toMatch(/like an ID/);
    expect(by('user').reasons.join(' ')).toMatch(/only 10% of events/);
    for (const n of ['_time', '_raw', 'dataset', 'source', 'headers', 'kubernetes.pod']) expect(by(n).grade, n).toBe('no');
    expect(by('headers').blocker).toMatch(/object/);
    const firstNo = ranked.findIndex((c) => c.grade === 'no');
    expect(ranked.slice(firstNo).every((c) => c.grade === 'no')).toBe(true);
    // Best to worst: by grade, then by score within a grade.
    const order = ['best', 'good', 'fair', 'poor', 'no'];
    for (let i = 1; i < ranked.length; i++) {
      const [x, y] = [ranked[i - 1]!, ranked[i]!];
      expect(order.indexOf(x.grade)).toBeLessThanOrEqual(order.indexOf(y.grade));
      if (x.grade === y.grade) expect(x.score).toBeGreaterThanOrEqual(y.score);
    }
    expect(by('status').reasons[0]).toBe('Filtered on in 3 and grouped by in 1 of 4 recent searches of this data.');
    expect(by('msg').reasons[0]).toBe('Filtered on in 1 of 4 recent searches of this data.');
  });
  it('recommends at most 15 and names accelerated fields that earn little', () => {
    expect(recommended(ranked).map((c) => c.name)).toContain('status');
    expect(recommended(ranked).length).toBeLessThanOrEqual(MAX_RECOMMENDED);
    expect(by('host').reasons).toContain('Already accelerated.');
    expect(worthRemoving(ranked).map((c) => c.name)).toEqual(['method']);
  });
  it('without history, ranks on the data alone and never calls an unsearched field best', () => {
    const plain = rankSample(rows, { accelerated: [] });
    expect(plain.find((c) => c.name === 'status')!.reasons.join(' ')).not.toMatch(/searches/i);
    expect(plain.filter((c) => c.grade !== 'no')[0]!.score).toBeGreaterThan(50);
    const searched = rankSample(rows, { history: { searches: 3, fields: {} }, accelerated: [] });
    expect(searched.some((c) => c.grade === 'best')).toBe(false);
  });
  it('never recommends a field no search uses, and marks timestamps', () => {
    const k8s = Array.from({ length: 300 }, (_, i) => ({ reason: ['Pulled', 'Killing', 'BackOff'][i % 3], message: `pod ${i % 40} restarted`, firstTimestamp: new Date(Date.UTC(2026, 11, 22, 0, i)).toISOString() }));
    const r = rankSample(k8s, { accelerated: [], history: { searches: 6, fields: { reason: { filters: 2, groups: 0 } } } });
    expect(recommended(r).map((c) => c.name)).toEqual(['reason']);
    expect(r.find((c) => c.name === 'message')!.grade).toBe('fair');
    const ts = r.find((c) => c.name === 'firstTimestamp')!;
    expect(ts.reasons.join(' ')).toMatch(/Looks like a timestamp/);
    expect(ts.score).toBeLessThan(r.find((c) => c.name === 'message')!.score);
    expect(rankSample(k8s, { accelerated: [] }).every((c) => c.grade !== 'best')).toBe(true);
  });
  it('a view: fields its query makes are not stored, so they can\'t be accelerated', () => {
    const view = rows.map((r) => ({ ...r, is_error: r.status >= 500 }));
    const v = rankSample(view, { accelerated: [], stored: storedFields(rows) });
    expect(v.find((c) => c.name === 'is_error')!.blocker).toMatch(/Made by the view's query/);
    expect(v.find((c) => c.name === 'status')!.grade).not.toBe('no');
  });
  it('measures exactly in one search and uses those figures', () => {
    const q = measureQuery('web_lh', ['host', 'my field']);
    expect(q).toBe("dataset=\"web_lh\" | summarize events=count(), p0=countif(isnotnull(host)), d0=dcount(host), l0=max(strlen(tostring(host))), p1=countif(isnotnull(['my field'])), d1=dcount(['my field']), l1=max(strlen(tostring(['my field'])))");
    const m = readMeasure({ events: 1_000_000, p0: 1_000_000, d0: 37, l0: 9, p1: '10', d1: '1', l1: '3' }, ['host', 'my field']);
    expect(m.host).toEqual({ events: 1_000_000, present: 1_000_000, distinct: 37, maxLen: 9 });
    const r = rankSample(rows, { accelerated: [], measured: { host: m.host! } });
    const host = r.find((c) => c.name === 'host')!;
    expect(host).toMatchObject({ exact: true, distinct: 37, coverage: 1 });
    expect(host.reasons.join(' ')).toMatch(/37 distinct values in the window/);
  });
  it('exports every field with its reasons', () => {
    const csv = accelCsv([{ id: 'web_errors', stores: ['web_lh'], fields: ranked }]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('dataset,accelerate_on,rank,field,grade,score,accelerated,type,coverage,distinct,max_length,filters,groups,exact,why');
    expect(lines).toHaveLength(ranked.length + 1);
    expect(lines[1]).toMatch(/^web_errors,web_lh,1,/);
  });
});

describe('Accelerate these', () => {
  it('plans the change on each dataset, refusing what Cribl refuses', () => {
    const c = accelChange('web_lh', ['host', 'method'], ['status', 'host', 'user'], ['method']);
    expect(c).toEqual({ dataset: 'web_lh', before: ['host', 'method'], after: ['host', 'status', 'user'], added: ['status', 'user'], removed: ['method'] });
    expect(describeAccelChange(c as AccelChange)).toEqual(['Accelerate on web_lh: status, user.', 'Stop accelerating on web_lh: method.', 'web_lh then has 3 accelerated fields: host, status, user.']);
    expect(accelChange('web_lh', [], ['_time', 'a.b'], [])).toMatchObject({ error: expect.stringMatching(/_time: .*a\.b: .*nested/) });
    const many = accelChange('web_lh', [], Array.from({ length: 16 }, (_, i) => `f${i}`), []) as AccelChange;
    expect(describeAccelChange(many).at(-1)).toMatch(/more than the 15 Cribl recommends/);
    // A view over two datasets: a field goes only to the datasets whose sample holds it.
    const two = accelChanges(['a', 'b'], [{ id: 'a', acceleratedFields: ['x'] }, { id: 'b' }], ['host', 'only_b'], [], { a: ['host'], b: ['host', 'only_b'] });
    expect(two).toEqual([
      { dataset: 'a', before: ['x'], after: ['x', 'host'], added: ['host'], removed: [] },
      { dataset: 'b', before: [], after: ['host', 'only_b'], added: ['host', 'only_b'], removed: [] },
    ]);
  });

  it('writes only acceleratedFields as {id}, keeping the rest of the dataset', async () => {
    const cribl = new FakeCribl();
    cribl.searchDatasetList = [{ id: 'web_lh', type: 'cribl_search', provider: 'lakehouse', engine: 'e1', retentionPeriod: '30d', acceleratedFields: [{ id: 'host', createdAt: 5 }] }, { id: 'lake_x', type: 'cribl_lake', provider: 'cribl_lake' }];
    const api = new CriblApi(cribl.fetch, '/api/v1');
    expect(await api.setAcceleratedFields('web_lh', ['host', 'status'])).toEqual(['host', 'status']);
    expect(cribl.searchDatasetList[0]).toEqual({ id: 'web_lh', type: 'cribl_search', provider: 'lakehouse', engine: 'e1', retentionPeriod: '30d', acceleratedFields: [{ id: 'host' }, { id: 'status' }] });
    await expect(api.setAcceleratedFields('lake_x', ['host'])).rejects.toThrow(/isn't a Lakehouse dataset/);
    await expect(api.setAcceleratedFields('web_lh', ['bad name'])).rejects.toThrow(/doesn't take bad name/);
    expect(cribl.datasetPatches).toEqual(['web_lh']);
  });

  it('Ask Chunker: ranks through the same scan, and changes fields only behind the card', async () => {
    const cribl = new FakeCribl();
    cribl.searchDatasetList = [{ id: 'web_lh', type: 'cribl_search', provider: 'lakehouse', acceleratedFields: [{ id: 'method' }] }];
    cribl.datasetViewList = [{ id: 'web_errors', query: 'dataset="web_lh" | where status >= 500' }];
    cribl.planner = (j) => (/limit \d+/.test(j.query) ? { polls: 1, final: 'completed', rows: rows.slice(0, 200) } : { polls: 1, final: 'completed', count: 0 });
    const api = new CriblApi(cribl.fetch, '/api/v1');
    const store = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
    const ctx: ToolContext = { api, store, where: 'browser' };
    const r = await callTool(ctx, 'fields_to_accelerate', { dataset: 'web_errors', top: 5 });
    expect(r.status).toBe('ok');
    const res = (r as { result: { accelerateOn: string[]; fields: Array<{ field: string }>; worthRemoving: string[] } }).result;
    expect(res.accelerateOn).toEqual(['web_lh']);
    expect(res.fields).toHaveLength(5);
    expect(res.worthRemoving).toEqual(['method']);
    expect((await callTool({ ...ctx, where: 'backend' }, 'fields_to_accelerate', { dataset: 'web_lh' })).status).toBe('error');

    expect(await callTool(ctx, 'accelerate_fields', { dataset: 'web_errors', add: ['host'] })).toMatchObject({ status: 'error', error: expect.stringMatching(/a view: accelerate on the Lakehouse dataset it reads, web_lh/) });
    const card = await callTool(ctx, 'accelerate_fields', { dataset: 'web_lh', add: ['host', 'status'], remove: ['method'] });
    expect(card.status).toBe('needs_confirmation');
    expect(JSON.stringify(card)).toMatch(/Accelerate on web_lh: host, status\./);
    expect(cribl.datasetPatches).toEqual([]);
    const done = await callTool(ctx, 'accelerate_fields', { dataset: 'web_lh', add: ['host', 'status'], remove: ['method'] }, true);
    expect(done).toMatchObject({ status: 'ok', result: { accelerated: ['host', 'status'] } });
    expect(cribl.searchDatasetList[0]!.acceleratedFields).toEqual([{ id: 'host' }, { id: 'status' }]);
    expect(await callTool(ctx, 'accelerate_fields', { dataset: 'web_lh', add: ['_raw'] }, true)).toMatchObject({ status: 'error' });
  });
});
