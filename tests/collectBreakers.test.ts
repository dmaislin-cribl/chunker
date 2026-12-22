// 1.3.92: a ruleset the app makes for its S3 Collector, saved, committed and deployed with the
// Collector: only the app's own files (jobs.yml, breakers.yml), never anyone else's changes.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { appRulesetId, buildAppRuleset, collectorRulesets, rulesetSpecProblem, sameRuleset, splitPreview } from '../shared/stream/breakers.ts';
import { buildCollector, collectorId } from '../shared/stream/collect.ts';
import { driveRun } from '../shared/app/driver.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import type { CollectConfig, Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const DIR = 'groups/default/local/cribl';
const CT = { arrayField: 'Records', timeField: 'eventTime' };
const SRC = { kind: 's3' as const, bucket: 'trail', path: '/archive/', newRuleset: CT };

function setup(collect: CollectConfig, cribl = new FakeCribl(), id = 'r1') {
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  const run = createRun(config({ delivery: 'collect', query: '', collect, concurrency: 2 }), 'browser', id, clock);
  const until = async (pred: (r: Run) => boolean, max = 80) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = await driveRun(id, { api, store, engine: 'browser', now: () => clock });
      if (r && pred(r)) return r;
      clock += 20_000;
    }
    throw new Error(`not met; last ${r?.status}: ${r?.log.at(-1)?.message}`);
  };
  return { cribl, g: cribl.stream.get('default')!, store, run, until };
}

describe('the app\'s own ruleset: pure', () => {
  it('names it, builds it like Cribl\'s CloudTrail rule with condition true, and checks the fields', () => {
    expect(appRulesetId(CT)).toBe('chunker_json_array_records_eventtime');
    const r = buildAppRuleset(CT);
    expect(r).toMatchObject({ id: 'chunker_json_array_records_eventtime', lib: 'custom', rules: [{ type: 'json_array', condition: 'true', jsonArrayField: 'Records', jsonTimeField: 'eventTime', maxEventBytes: 134217728, eventBreakerRegex: '/[\\n\\r]+(?!\\s)/' }] });
    expect(sameRuleset(r, buildAppRuleset(CT))).toBe(true);
    expect(sameRuleset(r, buildAppRuleset({ arrayField: 'Records' }))).toBe(false);
    expect(rulesetSpecProblem({ arrayField: 'a b' })).toMatch(/field name/);
    expect(rulesetSpecProblem({ arrayField: 'data.items', timeField: 'ts' })).toBeUndefined();
    expect(splitPreview([{ _raw: JSON.stringify({ Records: [{}, {}, {}] }) }, { _raw: 'x' }], CT)).toBe(3);
    expect(splitPreview([{ _raw: '{"a":1}' }], CT)).toBeUndefined();
  });

  it('a Collector per set of rulesets, so changing them never alters one another run uses', () => {
    const plain = { kind: 's3' as const, bucket: 'trail', path: '/archive/' };
    expect(collectorId(plain)).toBe('chunker_s3_trail_archive');
    expect(collectorRulesets(SRC)).toEqual(['chunker_json_array_records_eventtime']);
    expect(collectorRulesets({ ...SRC, breakerRulesets: ['AWS Ruleset', 'chunker_json_array_records_eventtime'] })).toEqual(['chunker_json_array_records_eventtime', 'AWS Ruleset']);
    const a = collectorId(SRC);
    const b = collectorId({ ...plain, breakerRulesets: ['AWS Ruleset'] });
    expect(a).toMatch(/^chunker_s3_trail_archive_b[0-9a-z]+$/);
    expect(b).not.toBe(a);
    expect(buildCollector(SRC, 'd').input).toMatchObject({ breakerRulesets: ['chunker_json_array_records_eventtime'] });
  });
});

describe('the app\'s own ruleset: commit and deploy only the app\'s files', () => {
  it('makes the ruleset and the Collector, commits only breakers.yml and jobs.yml, and leaves other uncommitted work alone', async () => {
    const t = setup({ group: 'default', source: SRC });
    t.g.pending.add('groups/default/data/lookups/misp_domain.csv');
    await t.store.saveRun(t.run);
    const r = await t.until((x) => x.collect?.state === 'ready');
    const rs = t.cribl.breakerRulesets.find((x) => typeof x !== 'string' && x.id === 'chunker_json_array_records_eventtime');
    expect(rs).toBeDefined();
    const id = collectorId(SRC);
    expect((t.g.savedJobs.get(id) as any).input.breakerRulesets).toEqual(['chunker_json_array_records_eventtime']);
    const commit = t.g.commits.at(-1)!;
    expect([...commit.files!].sort()).toEqual([`${DIR}/breakers.yml`, `${DIR}/jobs.yml`]);
    expect(t.g.pending.has('groups/default/data/lookups/misp_domain.csv')).toBe(true);
    expect(t.g.deploys.map((d) => d.version)).toEqual([commit.commit]);
    expect(r.log.some((l) => /Made Event Breaker ruleset chunker_json_array_records_eventtime/.test(l.message))).toBe(true);
    expect(r.log.some((l) => /Committed only .*breakers\.yml.*jobs\.yml.*Left 1 other uncommitted file in default as it was \(.*misp_domain\.csv\)/.test(l.message))).toBe(true);
    // A second run with the same ruleset reuses both: nothing written, committed or deployed.
    const second = setup({ group: 'default', source: SRC }, t.cribl, 'r2');
    await second.store.saveRun(second.run);
    const r2 = await second.until((x) => x.collect?.state === 'ready');
    expect(r2.log.some((l) => /Using Collector .* and Event Breaker ruleset chunker_json_array_records_eventtime, saved by an earlier run/.test(l.message))).toBe(true);
    expect(t.g.deploys).toHaveLength(1);
  });

  it('holds while someone has uncommitted ruleset changes, writing nothing, then carries on', async () => {
    const t = setup({ group: 'default', source: SRC });
    t.g.pending.add(`${DIR}/breakers.yml`);
    await t.store.saveRun(t.run);
    const held = await t.until((x) => !!x.collect?.hold);
    expect(held.collect?.hold).toMatch(/uncommitted changes in .*breakers\.yml.*its Collector and Event Breaker ruleset.*Cribl commits whole files/);
    expect(t.cribl.breakerRulesets.some((x) => typeof x !== 'string' && x.id.startsWith('chunker_'))).toBe(false);
    expect(t.g.savedJobs.has(collectorId(SRC))).toBe(false);
    t.cribl.userCommitAndDeploy('default', [`${DIR}/breakers.yml`], 'their ruleset', true);
    const r = await t.until((x) => x.collect?.state === 'ready');
    expect([...t.g.commits.at(-1)!.files!].sort()).toEqual([`${DIR}/breakers.yml`, `${DIR}/jobs.yml`]);
    expect(r.collect?.hold).toBeUndefined();
  });

  it('picking a different existing ruleset saves a new Collector and commits only jobs.yml', async () => {
    const t = setup({ group: 'default', source: { kind: 's3', bucket: 'trail', path: '/archive/', breakerRulesets: ['AWS Ruleset'] } });
    t.g.pending.add(`${DIR}/outputs.yml`);
    await t.store.saveRun(t.run);
    await t.until((x) => x.collect?.state === 'ready');
    expect(t.g.commits.at(-1)!.files).toEqual([`${DIR}/jobs.yml`]);
    expect(t.g.pending.has(`${DIR}/outputs.yml`)).toBe(true);
  });
});
