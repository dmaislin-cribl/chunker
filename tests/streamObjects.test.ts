// 1.3.93: the Stream map's record of the app's objects, the cleanup rules, and a cleanup that commits and
// deploys only the app's own files (holding, writing nothing, when someone else's change is in the way).
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { appRulesetId } from '../shared/stream/breakers.ts';
import { collectorId } from '../shared/stream/collect.ts';
import { driveRun } from '../shared/app/driver.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { AWAITING_APPROVAL,
  DEFAULT_CLEANUP, type ObjRecord, type RunLink, UNDO_PREFIX, activeUses, cleanupGroup, cleanupSettings, confHash, dueFor, groupMap, inQuietHours, inventoryCsv, inventoryOf, isKindFile,
  readGroup, readRecords, recordKey, restoreObject, runUses, sweepStreamObjects, touchRecord, undoCopy, type UndoEntry,
} from '../shared/stream/streamObjects.ts';
import { DEFAULT_SETTINGS, type CollectConfig, type Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const DIR = 'groups/default/local/cribl';
const DAY = 86_400_000;
const CT = { arrayField: 'Records', timeField: 'eventTime' };
const SRC = { kind: 's3' as const, bucket: 'trail', path: '/archive/', newRuleset: CT };
const COLLECT: CollectConfig = { group: 'default', source: SRC };
const JOB = collectorId(SRC);
const RS = appRulesetId(CT);

function setup(cribl = new FakeCribl()) {
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  const t = { clock: 1_700_000_000_000 };
  const finish = async (id = 'r1') => {
    await store.saveRun(createRun(config({ delivery: 'collect', query: '', collect: COLLECT, concurrency: 2 }), 'browser', id, t.clock));
    let r: Run | undefined;
    for (let i = 0; i < 80; i++) {
      r = await driveRun(id, { api, store, engine: 'browser', now: () => t.clock });
      if (r?.status === 'completed') return r;
      t.clock += 20_000;
    }
    throw new Error(`not finished: ${r?.status} ${r?.log.at(-1)?.message}`);
  };
  const ctx = (by = 'tester') => ({ kv: store.kv, by, now: () => t.clock });
  return { cribl, g: cribl.stream.get('default')!, api, store, t, finish, ctx };
}

describe('cleanup rules: pure', () => {
  it('defaults match Settings: press only, Collectors and rulesets after 7 days unused, Routes kept', () => {
    expect(cleanupSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_CLEANUP);
    expect(cleanupSettings({})).toEqual(DEFAULT_CLEANUP);
    expect(cleanupSettings({ objectCleanupMode: 'auto', cleanupUnusedDays: 0, cleanupRoutes: 'after_run' })).toMatchObject({ mode: 'auto', days: 1, rules: { routes: 'after_run' } });
  });

  it('quiet hours in UTC, also past midnight', () => {
    const at = (h: number) => Date.UTC(2026, 11, 19, h, 30);
    expect(inQuietHours({ quietStart: 22, quietEnd: 6 }, at(23))).toBe(true);
    expect(inQuietHours({ quietStart: 22, quietEnd: 6 }, at(3))).toBe(true);
    expect(inQuietHours({ quietStart: 22, quietEnd: 6 }, at(12))).toBe(false);
    expect(inQuietHours({ quietStart: 1, quietEnd: 4 }, at(2))).toBe(true);
    expect(inQuietHours({ quietStart: 1, quietEnd: 4 }, at(5))).toBe(false);
  });

  it('due only when nothing uses it, not kept, not edited in Stream, and old enough', () => {
    const now = 100 * DAY;
    const base = { kind: 'collector' as const, status: 'left_over' as const, lastUsed: now - 8 * DAY };
    expect(dueFor(base, DEFAULT_CLEANUP, now)).toMatchObject({ due: true, why: 'Unused for 8 days.' });
    expect(dueFor({ ...base, lastUsed: now - 2 * DAY }, DEFAULT_CLEANUP, now)).toMatchObject({ due: false, why: 'Due in 5 days if no run uses it.' });
    expect(dueFor({ ...base, blocked: 'Run x uses it.' }, DEFAULT_CLEANUP, now).due).toBe(false);
    expect(dueFor({ ...base, keep: true }, DEFAULT_CLEANUP, now).due).toBe(false);
    expect(dueFor({ ...base, edited: true }, DEFAULT_CLEANUP, now).why).toMatch(/Changed in Stream/);
    expect(dueFor({ ...base, kind: 'route' }, DEFAULT_CLEANUP, now).due).toBe(false);
    expect(dueFor({ ...base, lastUsed: now }, { ...DEFAULT_CLEANUP, rules: { ...DEFAULT_CLEANUP.rules, collectors: 'after_run' } }, now).due).toBe(true);
    // 1.3.111: the app's rulesets are kept by default (reused by every run; a removal costs a deploy).
    expect(dueFor({ kind: 'ruleset', status: 'left_over', lastUsed: now - 30 * DAY }, DEFAULT_CLEANUP, now)).toMatchObject({ due: false, why: 'Kept until you remove it (Settings).' });
    expect(dueFor({ kind: 'ruleset', status: 'left_over' }, { ...DEFAULT_CLEANUP, rules: { ...DEFAULT_CLEANUP.rules, rulesets: 'unused' } }, now).why).toBe('Not used yet.');
  });

  it('hashes ignore key order and status; records keep runs newest first; undo copies drop anything like a credential', () => {
    expect(confHash({ a: 1, b: { c: 2 }, status: 'x' })).toBe(confHash({ b: { c: 2 }, a: 1 }));
    expect(confHash({ a: 1 })).not.toBe(confHash({ a: 2 }));
    const o = { group: 'default', kind: 'collector' as const, id: 'chunker_x' };
    const r1 = touchRecord(undefined, o, { id: 'r1', name: 'one' }, 10);
    const r2 = touchRecord({ ...r1, confHash: 'h', hold: 'x' }, o, { id: 'r2', name: 'two' }, 20, true);
    expect(r2).toMatchObject({ firstSeen: 10, runs: [{ id: 'r2' }, { id: 'r1' }] });
    expect(r2.confHash).toBeUndefined();
    expect(r2.hold).toBeUndefined();
    expect(undoCopy({ id: 'a', collector: { conf: { bucket: 'b', awsSecretKey: 's', assumeRoleArn: 'arn' } }, status: {} })).toEqual({ id: 'a', collector: { conf: { bucket: 'b', assumeRoleArn: 'arn' } } });
  });
});

describe('the inventory and the map', () => {
  it('records what a Stream Replay run used, and finds every app object with its file, last use and rule', async () => {
    const t = setup();
    t.g.inputs.set('in_s3_trail', { id: 'in_s3_trail', type: 's3', breakerRulesets: ['AWS Ruleset'] });
    await t.finish();
    const recs = await readRecords(t.store.kv);
    expect(recs.get(recordKey('default', 'collector', JOB))).toMatchObject({ runs: [{ id: 'r1' }] });
    expect(recs.get(recordKey('default', 'ruleset', RS))).toMatchObject({ runs: [{ id: 'r1' }] });
    const snap = await readGroup(t.api, 'default');
    const summaries = await t.store.summaries();
    const items = inventoryOf(snap, recs, runUses(summaries), await activeUses(t.store, summaries), DEFAULT_CLEANUP, t.t.clock + 8 * DAY);
    const job = items.find((i) => i.id === JOB)!;
    expect(job).toMatchObject({ kind: 'collector', status: 'left_over', lastRun: { id: 'r1' }, due: true, detail: 'S3 bucket trail, path /archive/' });
    // The app's Collector uses its ruleset, so the ruleset waits for the Collector.
    expect(items.find((i) => i.id === RS)).toMatchObject({ kind: 'ruleset', status: 'in_use', due: false, blocked: `Collector ${JOB} uses it.` });
    expect(inventoryCsv(items).split('\n')[0]).toMatch(/^worker_group,type,id,status,file/);
    expect(inventoryCsv(items)).toContain(`default,Collector,${JOB},left_over,jobs.yml`);

    const map = groupMap(snap);
    expect(map.nodes.find((n) => n.key === `job:${JOB}`)).toMatchObject({ column: 'sources', mine: true, item: `collector/${JOB}` });
    expect(map.nodes.find((n) => n.key === 'in:in_s3_trail')).toMatchObject({ mine: false });
    expect(map.edges).toContainEqual({ from: `job:${JOB}`, to: `rs:${RS}`, mine: true });
    expect(map.edges).toContainEqual({ from: 'in:in_s3_trail', to: 'rs:AWS Ruleset', mine: false });
    const mine = groupMap(snap, { onlyMine: true });
    expect(mine.nodes.every((n) => n.mine)).toBe(true);
  });

  it('a saved Collector\'s run-only ruleset (1.3.118): in use while the run is active, and a dashed edge on the map naming the run', async () => {
    const cribl = new FakeCribl();
    const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
    const api = new CriblApi(f, '/api/v1');
    const store = new RunStore(new KvStore(f, '/api/v1'));
    const spec = { arrayField: 'Records', timeField: 'eventTime' };
    const run = createRun(config({ name: 'ct replay', delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'saved', id: 'Windows', newRuleset: spec } } }), 'browser', 'rs1', 1_700_000_000_000);
    await store.saveRun({ ...run, status: 'running' });
    const links: RunLink[] = [];
    const use = await activeUses(store, await store.summaries(), links);
    const id = appRulesetId(spec);
    expect(use.get(`default/ruleset/${id}`)).toEqual([{ id: 'rs1', name: 'ct replay' }]);
    expect(links).toEqual([{ group: 'default', collector: 'Windows', rulesets: [id], run: { id: 'rs1', name: 'ct replay' } }]);
    const map = groupMap(await readGroup(api, 'default'), { links });
    expect(map.edges).toContainEqual({ from: 'job:Windows', to: `rs:${id}`, mine: true, runs: ['ct replay'] });
    expect(map.nodes.find((n) => n.key === `rs:${id}`)).toMatchObject({ column: 'breakers', mine: true });
    expect(groupMap(await readGroup(api, 'default')).edges.some((e) => e.to === `rs:${id}`)).toBe(false);
  });

  it('flags an object changed in Stream since the app saved it, and no rule removes it', async () => {
    const t = setup();
    await t.finish();
    const summaries = await t.store.summaries();
    const recs = await readRecords(t.store.kv);
    const snap = await readGroup(t.api, 'default');
    const conf = snap.jobs.find((j) => j.id === JOB)!;
    recs.set(recordKey('default', 'collector', JOB), { ...recs.get(recordKey('default', 'collector', JOB))!, confHash: confHash(conf) });
    t.g.savedJobs.set(JOB, { ...conf, description: 'edited by someone' });
    const items = inventoryOf(await readGroup(t.api, 'default'), recs, runUses(summaries), new Map(), DEFAULT_CLEANUP, t.t.clock + 30 * DAY);
    expect(items.find((i) => i.id === JOB)).toMatchObject({ edited: true, due: false });
  });
});

describe('cleanup commits and deploys only the app\'s files', () => {
  it('removes the Collector and its ruleset, commits only jobs.yml and breakers.yml, deploys once, and leaves other work alone', async () => {
    const t = setup();
    await t.finish();
    t.g.pending.add('groups/default/data/lookups/misp_domain.csv');
    const deploys = t.g.deploys.length;
    const res = await cleanupGroup(t.api, 'default', [{ kind: 'ruleset', id: RS }, { kind: 'collector', id: JOB }], new Map(), t.ctx());
    expect(res.hold).toBeUndefined();
    expect(res.removed).toEqual([{ kind: 'collector', id: JOB }, { kind: 'ruleset', id: RS }]);
    expect([...t.g.commits.at(-1)!.files!].sort()).toEqual([`${DIR}/breakers.yml`, `${DIR}/jobs.yml`]);
    expect(t.g.commits.at(-1)!.message).toMatch(/^Chunker: clean up 2 objects/);
    expect(t.g.deploys).toHaveLength(deploys + 1);
    expect(t.g.pending.has('groups/default/data/lookups/misp_domain.csv')).toBe(true);
    expect(res.leftAlone).toEqual(['groups/default/data/lookups/misp_domain.csv']);
    expect(t.g.savedJobs.has(JOB)).toBe(false);
    expect((await t.store.kv.keys(UNDO_PREFIX)).length).toBe(2);
    expect(await t.store.kv.get(recordKey('default', 'collector', JOB))).toBeUndefined();
  });

  it('holds, writing nothing, when jobs.yml has someone else\'s uncommitted change', async () => {
    const t = setup();
    await t.finish();
    t.g.pending.add(`${DIR}/jobs.yml`);
    const commits = t.g.commits.length;
    const res = await cleanupGroup(t.api, 'default', [{ kind: 'collector', id: JOB }], new Map(), t.ctx());
    expect(res).toMatchObject({ holdFor: 'commit', removed: [] });
    expect(res.hold).toMatch(/uncommitted changes in jobs\.yml.*Cribl commits whole files/);
    expect(t.g.savedJobs.has(JOB)).toBe(true);
    expect(t.g.commits).toHaveLength(commits);
  });

  it('holds when the group has commits not deployed yet (a deploy would make them live)', async () => {
    const t = setup();
    await t.finish();
    t.g.pending.add(`${DIR}/outputs.yml`);
    t.cribl.userApproved = true;
    await t.api.commitFiles('default', [`${DIR}/outputs.yml`], 'someone else');
    t.cribl.userApproved = false;
    const res = await cleanupGroup(t.api, 'default', [{ kind: 'collector', id: JOB }], new Map(), t.ctx());
    expect(res.holdFor).toBe('deploy');
    expect(t.g.savedJobs.has(JOB)).toBe(true);
  });

  it('skips what an active run uses, and a ruleset a Source outside the app uses', async () => {
    const t = setup();
    await t.finish();
    t.g.inputs.set('in_other', { id: 'in_other', type: 's3', breakerRulesets: [RS] });
    const res = await cleanupGroup(t.api, 'default', [{ kind: 'collector', id: JOB }, { kind: 'ruleset', id: RS }], new Map([[`default/collector/${JOB}`, [{ id: 'r9', name: 'busy' }]]]), t.ctx());
    expect(res.skipped.map((s) => s.why)).toEqual(['Run busy uses it.', 'Source in_other uses it.']);
    expect(res.removed).toEqual([]);
  });

  it('puts a removed Collector back, committing only jobs.yml, and marks it Keep', async () => {
    const t = setup();
    await t.finish();
    await cleanupGroup(t.api, 'default', [{ kind: 'collector', id: JOB }], new Map(), t.ctx());
    const key = (await t.store.kv.keys(UNDO_PREFIX))[0];
    const u = (await t.store.kv.get<UndoEntry>(key))!;
    const res = await restoreObject(t.api, u, t.ctx());
    expect(res.error).toBeUndefined();
    expect(t.g.savedJobs.has(JOB)).toBe(true);
    expect(t.g.commits.at(-1)).toMatchObject({ files: [`${DIR}/jobs.yml`], message: `Chunker: put back Collector ${JOB}` });
    expect(await t.store.kv.get<ObjRecord>(recordKey('default', 'collector', JOB))).toMatchObject({ keep: true });
    expect(await t.store.kv.keys(UNDO_PREFIX)).toEqual([]);
  });
});

describe('which files are the app\'s', () => {
  it('matches only the group\'s local files, never Cribl\'s shipped default/cribl copies (1.3.111)', () => {
    const g = 'groups/default';
    expect(isKindFile('collector', `${g}/local/cribl/jobs.yml`)).toBe(true);
    expect(isKindFile('ruleset', `${g}/local/cribl/breakers.yml`)).toBe(true);
    expect(isKindFile('route', `${g}/local/cribl/pipelines/route.yml`)).toBe(true);
    expect(isKindFile('router', `${g}/local/cribl/outputs.yml`)).toBe(true);
    for (const kind of ['collector', 'ruleset', 'route', 'router', 'lake'] as const) {
      for (const f of ['jobs.yml', 'breakers.yml', 'pipelines/route.yml', 'outputs.yml']) expect(isKindFile(kind, `${g}/default/cribl/${f}`)).toBe(false);
    }
    expect(isKindFile('route', `${g}/local/cribl/packs/x/pipelines/route.yml`)).toBe(false);
  });

  it('a shipped default/cribl/outputs.yml left uncommitted does not hold a cleanup', async () => {
    const t = setup();
    await t.finish();
    t.g.pending.add('groups/default/default/cribl/outputs.yml');
    t.g.pending.add('groups/default/default/cribl/pipelines/route.yml');
    await t.store.saveSettings({ ...(await t.store.settings()), objectCleanupMode: 'auto' });
    await approve(t, 'collector', JOB);
    const res = await sweepStreamObjects(t.api, t.store, t.t.clock + 8 * DAY, 100);
    expect(res).toMatchObject({ removed: [{ kind: 'collector', id: JOB }] });
    expect(res).not.toHaveProperty('holdFor');
  });
});


/** 1.3.134: the sweep removes only approved objects; approve them as the Stream map's button does. */
async function approve(t: { store: { kv: { get: <T>(k: string) => Promise<T | undefined>; put: (k: string, v: unknown) => Promise<void> } } }, kind: 'collector' | 'ruleset', id: string) {
  const key = recordKey('default', kind, id);
  const rec = (await t.store.kv.get<ObjRecord>(key)) ?? { group: 'default', kind, id, firstSeen: 0 };
  await t.store.kv.put(key, { ...rec, approvedAt: 1, approvedBy: 'test' });
}

describe('the backend sweep', () => {
  it('is Automatic in quiet hours by default, does nothing on press only, and acts by itself when Settings say Automatic', async () => {
    expect(DEFAULT_CLEANUP).toMatchObject({ mode: 'quiet', quietStart: 22, quietEnd: 6, rules: { collectors: 'unused', rulesets: 'keep', routes: 'keep' } });
    const t = setup();
    await t.finish();
    expect(await sweepStreamObjects(t.api, t.store, Date.UTC(2026, 11, 20, 12), 100)).toEqual({ skipped: 'outside quiet hours' });
    await t.store.saveSettings({ ...(await t.store.settings()), objectCleanupMode: 'press' });
    expect(await sweepStreamObjects(t.api, t.store, t.t.clock + 8 * DAY, 100)).toEqual({ skipped: 'on press only' });
    await t.store.saveSettings({ ...(await t.store.settings()), objectCleanupMode: 'quiet', cleanupQuietStart: 1, cleanupQuietEnd: 2 });
    const noon = Date.UTC(2026, 11, 20, 12);
    expect(await sweepStreamObjects(t.api, t.store, noon, 100)).toEqual({ skipped: 'outside quiet hours' });
    await t.store.saveSettings({ ...(await t.store.settings()), objectCleanupMode: 'auto' });
    // 1.3.134: due but not approved: the sweep only proposes, and says so on the record.
    expect(await sweepStreamObjects(t.api, t.store, t.t.clock + 8 * DAY, 100)).toMatchObject({ removed: [] });
    expect((await t.store.kv.get<ObjRecord>(recordKey('default', 'collector', JOB)))?.hold).toBe(AWAITING_APPROVAL);
    await approve(t, 'collector', JOB);
    const res = await sweepStreamObjects(t.api, t.store, t.t.clock + 8 * DAY, 100);
    expect(res).toMatchObject({ group: 'default', removed: [{ kind: 'collector', id: JOB }] });
    expect(t.g.commits.at(-1)!.files).toEqual([`${DIR}/jobs.yml`]);
    // The ruleset is kept by default, so the next sweep leaves it.
    expect(await sweepStreamObjects(t.api, t.store, t.t.clock + 8 * DAY, 100)).toMatchObject({ removed: [] });
    expect(t.cribl.breakerRulesets.some((r) => (typeof r === 'string' ? r : r.id) === RS)).toBe(true);
    // With the rule set to remove unused rulesets, the next sweep removes it.
    await t.store.saveSettings({ ...(await t.store.settings()), cleanupRulesets: 'unused' });
    await approve(t, 'ruleset', RS);
    const again = await sweepStreamObjects(t.api, t.store, t.t.clock + 8 * DAY, 100);
    expect(again).toMatchObject({ removed: [{ kind: 'ruleset', id: RS }] });
  });

  it('writes the hold on the records when someone else\'s change is in the way', async () => {
    const t = setup();
    await t.finish();
    await t.store.saveSettings({ ...(await t.store.settings()), objectCleanupMode: 'auto' });
    t.g.pending.add(`${DIR}/jobs.yml`);
    await approve(t, 'collector', JOB);
    const res = await sweepStreamObjects(t.api, t.store, t.t.clock + 8 * DAY, 100);
    expect(res).toMatchObject({ holdFor: 'commit' });
    expect((await t.store.kv.get<ObjRecord>(recordKey('default', 'collector', JOB)))?.hold).toMatch(/jobs\.yml/);
  });
});
