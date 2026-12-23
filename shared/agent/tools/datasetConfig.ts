// 1.3.153 Ask Chunker, area datasets: dataset settings (shared/sources/datasetConfig.ts), as on a
// dataset's Settings tab. get_dataset_config reads; update_dataset_config and duplicate_dataset are
// changes behind an approval card built from changeLines, with the same checks the tab runs. A change
// carries the `hash` get_dataset_config returned, so a dataset someone changed since is never
// overwritten (ChangedSinceError). The old settings are kept for Put back before every save. No delete.
import { ChangedSinceError, type CriblApi } from '../../api.js';
import {
  FIXED_FIELDS, READ_ONLY_FIELDS, changeLines, configHash, configProblems, copyIdFor, datasetIdProblem, duplicateConfig, editable, forSave, hideSecrets,
  isLakehouseRecord, setPath, toVersion, typeOf, versionOf, type Rec, type SearchVersion,
} from '../../sources/datasetConfig.js';
import { editability } from '../../sources/datasets.js';
import { SEARCH_AWS_SHIPPED, searchRulesetAdvice, type RulesetWrite } from '../../sources/searchRulesets.js';
import { errMsg } from '../../text.js';
import { confirmFirst, fail, nowMs, ok, str, UNTRUSTED } from '../kit.js';
import type { AgentTool, Json, ToolContext, ToolOutcome } from './types.js';

const NOT_CHANGEABLE = new Set([...READ_ONLY_FIELDS, ...FIXED_FIELDS]);
const HIDDEN = '(hidden)';

const editOf = (raw: Rec) => editability({ id: String(raw.id ?? ''), type: typeOf(raw) || undefined, provider: str(raw.provider), lakehouse: isLakehouseRecord(raw) });
const versionArg = (v: unknown): SearchVersion | undefined | 'bad' => (v === undefined || v === null || v === '' ? undefined : v === 'v1' || v === 'v2' ? v : 'bad');
const pathsOf = (raw: Rec): string[] => [str(raw.bucket), str(raw.containerName), ...(Array.isArray(raw.paths) ? raw.paths.map((p) => str((p as Rec)?.bucket)) : [])].filter((x): x is string => !!x);
const holdsHidden = (v: unknown): boolean => (typeof v === 'string' ? v === HIDDEN : Array.isArray(v) ? v.some(holdsHidden) : !!v && typeof v === 'object' ? Object.values(v).some(holdsHidden) : false);

const noDataset = (id: string): ToolOutcome => fail(`${id} isn't a Cribl Search dataset (a Dataset view, or no such id). Use list_datasets to find it.`);
const readRaw = (ctx: ToolContext, id: string): Promise<Rec | undefined> => ctx.api.searchDatasetConfig(id);

/** The Search group's datatypes and v1 rulesets, for version switches and ruleset advice. Best effort. */
async function context(api: CriblApi): Promise<{ datatypes: string[]; rulesets: Rec[]; haveAws: boolean }> {
  const [types, rulesets] = await Promise.all([api.searchDatatypes().catch(() => []), api.searchRulesets().catch(() => [])]);
  const datatypes = types.map((t) => str(t.id)).filter((x): x is string => !!x);
  return { datatypes, rulesets, haveAws: rulesets.some((r) => r.id === SEARCH_AWS_SHIPPED) };
}

/** `changes` (dotted keys, as get_dataset_config's fields) applied over `base`; or the reason it can't be. */
function applyChanges(base: Rec, changes: unknown): Rec | string {
  if (changes === undefined || changes === null) return base;
  if (typeof changes !== 'object' || Array.isArray(changes)) return 'changes must be an object of field: value (dotted keys like "paths.0.partitioningScheme").';
  let out = base;
  for (const [key, value] of Object.entries(changes as Json)) {
    const top = key.split('.')[0]!;
    if (NOT_CHANGEABLE.has(top)) return `${key} can't be changed: Cribl sets it or refuses changes to it.`;
    if (top === 'searchVersion') return 'Use version (v1 or v2) to switch the Search version, not changes.searchVersion.';
    if (holdsHidden(value)) return `${key} holds "${HIDDEN}": that is a value Chunker can't see. Leave the field out to keep it.`;
    out = setPath(out, key, value);
  }
  return out;
}

async function writeRulesets(api: CriblApi, writes: RulesetWrite[]): Promise<string[]> {
  const done: string[] = [];
  for (const w of writes) done.push(`${w.id}: ${await api.saveSearchRuleset(w.body)}`);
  return done;
}

const rulesetIds = (cfg: Rec): string[] => (Array.isArray(cfg.breakerRulesets) ? cfg.breakerRulesets.filter((x): x is string => typeof x === 'string') : []);

export const DATASET_CONFIG_TOOLS: AgentTool[] = [
  {
    name: 'get_dataset_config',
    title: 'Read dataset settings',
    description: 'A Cribl Search dataset\'s settings as its Settings tab shows them: the editable record (paths, partitioning scheme, filters and datatypes on v2; bucket, path filter, rulesets on v1), its Search version, whether it can be changed or duplicated, advice for CloudTrail or Event Hubs records, and the hash update_dataset_config needs. Credentials read "(hidden)". Read-only.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string', description: 'Dataset id (list_datasets).' } } },
    async run(ctx, args) {
      const id = str(args.id)?.trim();
      if (!id) return fail('Give id.');
      const raw = await readRaw(ctx, id);
      if (!raw) return noDataset(id);
      const e = editOf(raw);
      const version = versionOf(raw);
      const c = version === 'v1' ? await context(ctx.api) : undefined;
      const advice = c ? searchRulesetAdvice(rulesetIds(raw), c.rulesets, { id, paths: pathsOf(raw) }) : undefined;
      return ok({
        id, type: typeOf(raw), version, hash: configHash(raw),
        changeable: e.ok ? { how: e.mode, versionSwitch: e.versioned, duplicable: e.duplicable, note: e.note } : { no: e.reason },
        ...(advice ? { largeRecords: { advice: advice.text, use: advice.use } } : {}),
        config: hideSecrets(editable(raw)),
        note: UNTRUSTED,
      }, e.ok
        ? 'To change it, call update_dataset_config with this hash and only the fields that change. To compare v1 and v2 side by side, duplicate_dataset with version.'
        : `This dataset can't be changed here: ${e.reason}`);
    },
  },
  {
    name: 'update_dataset_config',
    title: 'Change dataset settings',
    description: 'Change a Cribl Search dataset\'s settings, as Save on its Settings tab: changes = {dotted field: value} over the current record, and/or version v1|v2 to switch it in place (Core Search can\'t; v2→v1 drops the per-path datatypes and uses rulesets, and CloudTrail or Event Hubs data gets the app\'s large-record rulesets at 134,217,728 bytes). hash from get_dataset_config is required: if the dataset changed since, nothing is written. The old settings are kept for Put back. Prefer duplicate_dataset to test another version.',
    readOnly: false,
    inputSchema: {
      type: 'object', required: ['id', 'hash'],
      properties: {
        id: { type: 'string' },
        hash: { type: 'string', description: 'get_dataset_config hash.' },
        changes: { type: 'object', description: 'Fields to set, dotted keys as in config ("description", "paths.0.partitioningScheme", "paths.0.filters.0.dataTypeId", "breakerRulesets").' },
        version: { type: 'string', enum: ['v1', 'v2'], description: 'Switch the Search version in place (applied before changes).' },
      },
    },
    async run(ctx, args, { confirm }) {
      const id = str(args.id)?.trim();
      const hash = str(args.hash)?.trim();
      if (!id) return fail('Give id.');
      if (!hash) return fail('Call get_dataset_config first and pass its hash, so a dataset someone changed since is never overwritten.');
      const version = versionArg(args.version);
      if (version === 'bad') return fail('version is v1 or v2.');
      const fresh = await readRaw(ctx, id);
      if (!fresh) return noDataset(id);
      const e = editOf(fresh);
      if (!e.ok) return fail(`${id} can't be changed: ${e.reason}`);
      if (configHash(fresh) !== hash) return fail(`${id} changed in Cribl since get_dataset_config read it. Read it again, show the user what it is now, then make the change again.`);
      const c = version ? await context(ctx.api) : undefined;
      let base = editable(fresh);
      const notes: string[] = [];
      if (version && version !== versionOf(fresh)) {
        if (!e.versioned) return fail(`A ${typeOf(fresh)} dataset has no Search version to switch.`);
        const conv = toVersion(fresh, version, { datatypes: c!.datatypes, haveAws: c!.haveAws });
        if (!conv.config) return fail(conv.problem ?? 'That switch isn\'t possible.');
        base = conv.config;
        notes.push(...conv.notes, `Switches ${id} from Search ${versionOf(fresh) ?? 'v1'} to ${version} in place (Core Search never does this). The settings it had are kept for Put back.`);
      }
      const next = applyChanges(base, args.changes);
      if (typeof next === 'string') return fail(next);
      const lines = changeLines(fresh, next);
      if (!lines.length) return ok({ id, changes: [] }, 'Nothing changes: the dataset is already set that way.');
      const problems = configProblems(forSave(fresh, next), fresh);
      if (problems.length) return fail(`Cribl would refuse these settings: ${problems.map((p) => p.text).join(' ')}`, { problems });
      const writes = await ctx.api.searchRulesetWrites(rulesetIds(next));
      if (!confirm) return confirmFirst([`Changes ${id} in Cribl Search at once:`, ...lines, ...writes.map((w) => w.line), ...notes, 'Runs, benchmarks, schedules or copies reading this dataset see the new settings from their next search.']);
      try {
        const rulesets = await writeRulesets(ctx.api, writes);
        await ctx.api.updateSearchDataset(id, next, hash, async (before) => {
          await ctx.store.keepDatasetConfig(id, before, next, { by: ctx.user, via: version ? 'version' : 'agent', now: nowMs(ctx) });
        });
        return ok({ id, changes: lines, rulesets }, `${id} is changed. Its earlier settings are kept: Put back is on its Settings tab.`);
      } catch (err) {
        if (err instanceof ChangedSinceError) return fail(`${id} changed in Cribl since get_dataset_config read it, so nothing was written. Read it again and make the change again.`);
        return fail(errMsg(err));
      }
    },
  },
  {
    name: 'duplicate_dataset',
    title: 'Duplicate a dataset',
    description: 'Make a new Cribl Search dataset with another dataset\'s settings, as Duplicate as… on its Settings tab: same provider and bucket, no data copied, nothing read until searched. version v1|v2 converts the copy (e.g. CloudTrail_V2 → CloudTrail_V2_v1 to compare Search v1 and v2, also in Benchmarks; CloudTrail or Event Hubs data on v1 gets the app\'s large-record rulesets at 134,217,728 bytes). newId defaults to <id>_<version>. changes as update_dataset_config. Lakehouse datasets can\'t be copied.',
    readOnly: false,
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string' },
        newId: { type: 'string', description: 'Letters, digits, - and _.' },
        version: { type: 'string', enum: ['v1', 'v2'] },
        changes: { type: 'object', description: 'Fields to set on the copy, dotted keys as in get_dataset_config config.' },
      },
    },
    async run(ctx, args, { confirm }) {
      const id = str(args.id)?.trim();
      if (!id) return fail('Give id.');
      const version = versionArg(args.version);
      if (version === 'bad') return fail('version is v1 or v2.');
      const src = await readRaw(ctx, id);
      if (!src) return noDataset(id);
      const e = editOf(src);
      if (!e.ok) return fail(`${id} can't be copied: ${e.reason}`);
      if (!e.duplicable) return fail('A Lakehouse dataset holds its own data on its engine, so a copy would be empty.');
      if (version && !e.versioned) return fail(`A ${typeOf(src)} dataset has no Search version to choose.`);
      const existing = (await ctx.api.searchDatasets()).map((d) => d.id);
      const newId = str(args.newId)?.trim() || copyIdFor(id, version ?? versionOf(src), existing);
      const idProblem = datasetIdProblem(newId, existing);
      if (idProblem) return fail(idProblem);
      const c = await context(ctx.api);
      const dup = duplicateConfig(src, newId, version, undefined, { datatypes: c.datatypes, haveAws: c.haveAws });
      if (!dup.config) return fail(dup.problem ?? 'It can\'t be copied.');
      const body = applyChanges(dup.config, args.changes);
      if (typeof body === 'string') return fail(body);
      const problems = configProblems(body);
      if (problems.length) return fail(`Cribl would refuse these settings: ${problems.map((p) => p.text).join(' ')}`, { problems });
      const writes = await ctx.api.searchRulesetWrites(rulesetIds(body));
      const to = versionOf(body);
      const lines = changeLines({ ...editable(src), id: newId }, body);
      if (!confirm) {
        return confirmFirst([
          `Creates dataset ${newId} in Cribl Search: a copy of ${id}${to ? ` on Search ${to}` : ''}, same provider and bucket. No data is copied, and nothing is read until it is searched. ${id} is not changed.`,
          ...lines.map((l) => `Differs from ${id}: ${l}`),
          ...writes.map((w) => w.line),
          ...dup.notes,
        ]);
      }
      try {
        const rulesets = await writeRulesets(ctx.api, writes);
        if (!(await ctx.api.createSearchDatasetRaw(body))) return fail(`${newId} already exists. Give another newId.`);
        return ok({ id: newId, from: id, version: to, rulesets }, `${newId} is made. Search it with dataset="${newId}", or compare it with ${id} in Benchmarks.`);
      } catch (err) {
        return fail(errMsg(err));
      }
    },
  },
];
