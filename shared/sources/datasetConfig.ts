// Dataset settings (1.3.153): a Cribl Search dataset's record, edited the way Core Search edits it,
// switched between Search v1 and v2, duplicated, and kept for Put back. Pure.
//
// What the API does (Cribl source, the v1 API's Datasets._update; read live on demo):
//  - GET /m/default_search/search/datasets/:id gives the whole record (items[0]).
//  - PATCH replaces it: a field left out is removed. So every save is "GET fresh, change, PATCH all"
//    (forSave), and fields the form doesn't know are sent back as they were.
//  - The API serves no form schemas, so the model below is written from Cribl's schemas (S3,
//    AzureBlob, Gcs, AwsSecurityLake, CriblLake, CriblLocal, PartitionInfo, SearchExecution, Base).
//  - Core never switches an existing dataset between v1 and v2 (the radio is off after create); the
//    backend takes it, except a v2 dataset with metadata.enableAcceleration ("searchVersion mismatch").

import { largeRulesetIds, searchRecordKind, SEARCH_DEFAULT_RULESET } from './searchRulesets.js';

export type SearchVersion = 'v1' | 'v2';
export type Rec = Record<string, unknown>;

/** Fields Cribl computes or keeps per user: never sent back. `type` is recomputed by Cribl but is harmless to send. */
export const READ_ONLY_FIELDS: readonly string[] = [
  'lastUsed', 'favorites', 'isFavorited', 'favoriteCount', 'searchCount30d',
  'totalEventCount', 'totalByteCount', 'minEventTime', 'maxEventTime',
  'intelligenceEnabled', 'criblLakeCacheServerId', 'engineDeleted', 'lakeStorageFormat',
];
/** Fields Cribl refuses to change (shown read-only). */
export const FIXED_FIELDS: readonly string[] = ['id', 'provider', 'type'];

export const LAKEHOUSE_DATASET_TYPES: ReadonlySet<string> = new Set(['cribl_search', 'cribl_local']);
/** Types with a full form; every other type gets the JSON editor. */
export const FORM_TYPES: ReadonlySet<string> = new Set(['s3', 'azure_blob', 'gcs', 'amazon_security_lake', 'cribl_lake', 'cribl_search', 'cribl_local']);
/** Types that run on Search v1 or v2. */
export const VERSIONED_TYPES: ReadonlySet<string> = new Set(['s3', 'azure_blob', 'cribl_lake']);

export const PARTITION_SCHEMES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'none', label: 'Defined in Path' },
  { value: 'ddss', label: 'Splunk DDSS' },
  { value: 'smart_store', label: 'Splunk SmartStore' },
];
/** Splunk buckets: the journal files, and their datatype (Core sets both when DDSS or SmartStore is picked). */
export const SPLUNK_JOURNAL_GLOB = '**/{journal,journal.zst,journal.gz,journal.lz4}';
export const SPLUNK_JOURNAL_DATATYPE = 'splunk_journal';
export const DEFAULT_V2_DATATYPE = 'generic_ndjson';
export const ASL_DEFAULT_PATH = '${vendor}/${sourceLocation}/${pathVersion}/region=${region}/accountId=${accountId}/eventDay=${_time:%Y%m%d}/';
export const STALE_FLUSH = { min: 10, max: 43_200_000, default: 10_000 } as const;
export const RETENTION_DAYS = { min: 1, max: 3650, default: 3650 } as const;
export const MAX_EXPECTED_LATEST_SECONDS = 7 * 86_400;
export const POOL_ROUTING_KEY = /^\S(?:[\s\S]*\S)?$/;
export const DATASET_ID = /^[A-Za-z0-9_-]+$/;
export const DATASET_ID_MAX = 512;

type Option = { value: string; label: string };
const opts = (pairs: Array<[string, string]>): Option[] => pairs.map(([value, label]) => ({ value, label }));

/** Each storage type's classes (Cribl's enums; the first is the default). */
export const STORAGE_CLASSES: Readonly<Record<string, readonly Option[]>> = {
  s3: opts([['STANDARD', 'S3 Standard'], ['INTELLIGEN', 'S3 Intelligent-Tiering'], ['STANDARD_I', 'S3 Standard-IA'], ['ONEZONE_IA', 'S3 One Zone-IA'], ['GLACIER_IR', 'S3 Glacier Instant Retrieval'], ['REDUCED_RE', 'Reduced Redundancy'], ['_RESTORED', 'Restored from Glacier']]),
  azure_blob: opts([['Hot', 'Hot'], ['Cool', 'Cool'], ['Cold', 'Cold']]),
  gcs: opts([['STANDARD', 'Standard'], ['NEARLINE', 'Nearline'], ['COLDLINE', 'Coldline'], ['ARCHIVE', 'Archive'], ['MULTI_REGI', 'Multi-Regional'], ['REGIONAL', 'Regional'], ['DURABLE_RE', 'Durable Reduced Availability']]),
};

// ---- Reading a record -----------------------------------------------------------------------------

const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isObj) : []);
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export const typeOf = (raw: Rec): string => str(raw.type) ?? '';
export const isLakehouseRecord = (raw: Rec): boolean => LAKEHOUSE_DATASET_TYPES.has(typeOf(raw)) || raw.provider === 'lakehouse';
/** azure_blob v1 names its bucket containerName. */
const bucketKey = (type: string) => (type === 'azure_blob' ? 'containerName' : 'bucket');
const hasRegion = (type: string) => type === 's3';

/** The dataset's Search version: v2 when it says so, else v1 (missing means v1, as in Core). Undefined for types without one. */
export function versionOf(raw: Rec): SearchVersion | undefined {
  if (!VERSIONED_TYPES.has(typeOf(raw))) return undefined;
  const v = str(raw.searchVersion) ?? str(isObj(raw.searchConfig) ? raw.searchConfig.searchVersion : undefined);
  return v === 'v2' ? 'v2' : 'v1';
}

/** The record without Cribl's computed fields (what the form and the JSON editor edit). */
export function editable(raw: Rec): Rec {
  const out = clone(raw);
  for (const k of READ_ONLY_FIELDS) delete out[k];
  if (!isLakehouseRecord(raw)) delete out.engine;
  return out;
}

/** Undefined values dropped, so a JSON round trip and a compare agree. */
function tidy(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(tidy);
  if (!isObj(v)) return v;
  const out: Rec = {};
  for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = tidy(x);
  return out;
}

/**
 * The full record to PATCH: the edited one, with the fields Cribl refuses to change taken from the
 * fresh read, and nothing read-only. Fields the edit kept (known or not) go back as they are;
 * fields the user removed (in the JSON editor) are left out, which removes them, as PATCH does.
 */
export function forSave(fresh: Rec, edited: Rec): Rec {
  const out = editable(tidy(edited) as Rec);
  for (const k of FIXED_FIELDS) if (fresh[k] !== undefined) out[k] = fresh[k];
  if (isLakehouseRecord(fresh)) {
    if (fresh.engine !== undefined) out.engine = fresh.engine;
    if (fresh.breakerRulesets !== undefined) out.breakerRulesets = clone(fresh.breakerRulesets);
    else delete out.breakerRulesets;
  }
  return out;
}

/** Stable JSON: keys sorted, so two reads of the same record hash the same. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** A short hash of the editable record: Save refuses when the dataset's hash changed since the page read it. */
export function configHash(raw: Rec): string {
  const t = stableJson(editable(raw));
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(36)}.${t.length}`;
}

// ---- The form model -------------------------------------------------------------------------------

export type FieldKind = 'text' | 'textarea' | 'number' | 'boolean' | 'enum' | 'multi' | 'list' | 'json';

export interface ConfigField {
  /** Dotted path from the record (`bucket`, `metadata.earliest`) or, inside an `item` list, from the item. */
  key: string;
  title: string;
  help?: string;
  kind: FieldKind;
  options?: readonly Option[];
  default?: unknown;
  min?: number;
  max?: number;
  required?: true;
  /** Takes ${…} tokens. */
  templated?: true;
  /** Shown and changeable in Expert mode only. */
  expert?: true;
  /** Shown, never changeable (Cribl refuses it). */
  readOnly?: true;
  /** Changeable in Expert mode only (shown read-only in Easy). */
  expertEdit?: true;
  /** Shown only when another field (same level) has this value. */
  showIf?: { key: string; is: unknown };
  /** `list`: the fields of each item; `max`: at most this many items (v2: one path in the UI). */
  item?: ConfigField[];
  /** `list` of strings: what one item is called. */
  itemName?: string;
}

export interface ConfigSection {
  id: 'general' | 'version' | 'location' | 'processing' | 'lakehouse' | 'advanced';
  title: string;
  help?: string;
  fields: ConfigField[];
}

const DESCRIPTION: ConfigField = { key: 'description', title: 'Description', kind: 'textarea' };
const FIXED: ConfigField[] = [
  { key: 'id', title: 'ID', kind: 'text', readOnly: true, help: 'Fixed after the dataset is created. Use Duplicate as… to make one with another ID.' },
  { key: 'provider', title: 'Dataset provider', kind: 'text', readOnly: true },
  { key: 'type', title: 'Type', kind: 'text', readOnly: true },
];
const TAGS: ConfigField = { key: 'tags', title: 'Tags', kind: 'text', help: 'Comma-separated.', expert: true };
const VERSION: ConfigField = {
  key: 'searchVersion', title: 'Search version', kind: 'enum', options: opts([['v1', 'Search v1'], ['v2', 'Search v2']]), default: 'v1', expertEdit: true,
  help: 'Core Search fixes this when the dataset is made. To test the other version, Duplicate as… makes a copy over the same data. In Expert mode the app can switch this dataset itself; its settings are kept for Put back.',
};
const SCHEME: ConfigField = { key: 'partitioningScheme', title: 'Partitioning scheme', kind: 'enum', options: PARTITION_SCHEMES, default: 'none', help: 'How the objects are laid out. Splunk DDSS and SmartStore read Splunk buckets (journal files).' };
const AUTO_REGION: ConfigField = { key: 'autoDetectRegion', title: 'Auto-detect region', kind: 'boolean', default: true };
const REGION: ConfigField = { key: 'region', title: 'Region', kind: 'text', required: true, showIf: { key: 'autoDetectRegion', is: false }, help: 'The bucket\'s region, e.g. us-east-1.' };
const V1_FILTER: ConfigField = { key: 'filter', title: 'Path filter', kind: 'text', default: 'true', help: 'A JavaScript expression on the path tokens, e.g. region == \'us-east-1\'. true reads every object.' };

function bucketField(type: string): ConfigField {
  return type === 'azure_blob'
    ? { key: 'containerName', title: 'Container path', kind: 'text', required: true, templated: true, help: 'The container and path, with ${…} tokens, e.g. logs/${_time:%Y}/${_time:%m}/' }
    : { key: 'bucket', title: 'Bucket path', kind: 'text', required: true, templated: true, help: 'The bucket and path, with ${…} tokens, e.g. my-bucket/AWSLogs/${accountId}/CloudTrail/${region}/${_time:%Y}/${_time:%m}/${_time:%d}/' };
}

function v1Location(type: string): ConfigField[] {
  const region = hasRegion(type) ? [AUTO_REGION, REGION] : [];
  const one = [bucketField(type), V1_FILTER, ...region, SCHEME];
  return [...one, { key: 'extraPaths', title: 'More paths', kind: 'list', itemName: 'path', item: one.map((f) => ({ ...f })), help: 'Other locations the dataset also reads, each with its own filter.' }];
}

const FILTERS: ConfigField = {
  key: 'filters', title: 'Filters', kind: 'list', itemName: 'filter', required: true,
  help: 'Each object goes to the first filter its path matches (a glob); the datatype parses it. Keep ** last.',
  item: [
    { key: 'filter', title: 'Path glob', kind: 'text', required: true, default: '**' },
    { key: 'dataTypeId', title: 'Datatype', kind: 'enum', required: true, default: DEFAULT_V2_DATATYPE },
  ],
};

function v2Location(type: string): ConfigField[] {
  const path: ConfigField[] = type === 'cribl_lake'
    ? [FILTERS]
    : [
      { key: 'bucket', title: type === 'azure_blob' ? 'Container path' : 'Bucket path', kind: 'text', required: true, templated: true, help: 'The bucket (or container) and path, with ${…} tokens.' },
      ...(hasRegion(type) ? [AUTO_REGION, REGION] : []),
      SCHEME,
      FILTERS,
    ];
  const exec: ConfigField = type === 'cribl_lake'
    ? { key: 'searchExecution.backendId', title: 'Executor', kind: 'enum', options: opts([['dynamic', 'Dynamic (Cribl picks)']]), expert: true }
    : {
      key: 'searchExecution', title: 'Executor', kind: 'json', expert: true,
      help: '{"backendId": "dynamic"}, or {"backendId": "byo", "poolRoutingKey": "<key>"} to run on your own pool.',
    };
  return [{ key: 'paths', title: 'Path', kind: 'list', itemName: 'path', required: true, max: 1, item: path }, exec];
}

function advanced(type: string, version: SearchVersion | undefined): ConfigField[] {
  const classes = STORAGE_CLASSES[type];
  return [
    ...(classes ? [{ key: 'storageClasses', title: 'Storage classes', kind: 'multi' as const, options: classes, default: [classes[0]!.value], required: true as const, help: 'Only objects in these classes are read. At least one.' }] : []),
    ...(type === 's3' || type === 'azure_blob' || type === 'gcs'
      ? [{ key: 'skipEventTimeFilter', title: 'Skip event time filter', kind: 'boolean' as const, default: false, help: 'Trust the path\'s time tokens and skip checking each event\'s time. Needs a ${_time…} (or ${__earliest}/${__latest}) token in every path, or Splunk DDSS/SmartStore.' }]
      : []),
    ...(version !== 'v2' && type !== 'cribl_lake' ? [{ key: 'metadata.earliest', title: 'SmartStore earliest', kind: 'text' as const, showIf: { key: 'partitioningScheme', is: 'smart_store' }, help: 'Splunk SmartStore: the earliest time to read, e.g. -30d.' }] : []),
    { key: 'metadata.enableAcceleration', title: 'Acceleration', kind: 'boolean', expert: true, help: 'Cribl keeps a summary of the objects to search faster. A v2 dataset with it on can\'t be switched to v1.' },
    { key: 'metadata.scanMode', title: 'Scan mode', kind: 'enum', options: opts([['quick', 'Quick'], ['detailed', 'Detailed']]), expert: true },
  ];
}

/** The sections and fields of a type's form (empty for types edited as JSON only). */
export function fieldModel(type: string, version?: SearchVersion): ConfigSection[] {
  if (!FORM_TYPES.has(type)) return [];
  const general: ConfigSection = { id: 'general', title: 'General', fields: [...FIXED, DESCRIPTION, TAGS] };
  if (LAKEHOUSE_DATASET_TYPES.has(type)) {
    return [general, {
      id: 'lakehouse', title: 'Lakehouse', help: 'A Lakehouse dataset holds its own data on an engine. Accelerated fields are set on their own page.',
      fields: [
        { key: 'engine', title: 'Engine', kind: 'text', readOnly: true },
        { key: 'retentionPeriod', title: 'Retention (days)', kind: 'number', min: RETENTION_DAYS.min, max: RETENTION_DAYS.max, default: RETENTION_DAYS.default, required: true },
        { key: 'expectedRelativeTimeRange.earliest', title: 'Expected earliest', kind: 'text', help: 'Events older than this get the time they arrive, e.g. -30d. Empty: no limit.' },
        { key: 'expectedRelativeTimeRange.latest', title: 'Expected latest', kind: 'text', default: '1d', help: 'Events further ahead than this get the time they arrive. At most 7 days, e.g. 1d.' },
        { key: 'breakerRulesets', title: 'Datatypes', kind: 'multi', readOnly: true },
      ],
    }];
  }
  const v = VERSIONED_TYPES.has(type) ? (version ?? 'v1') : undefined;
  const sections: ConfigSection[] = [general];
  if (v) sections.push({ id: 'version', title: 'Search version', fields: [VERSION] });
  if (type === 'amazon_security_lake') {
    sections.push({
      id: 'location', title: 'Location', fields: [
        { key: 'path', title: 'Path template', kind: 'text', templated: true, default: ASL_DEFAULT_PATH },
        V1_FILTER,
        { key: 'selectedBuckets', title: 'Buckets', kind: 'list', itemName: 'bucket', required: true, item: [{ key: 'name', title: 'Bucket', kind: 'text', required: true }, { key: 'region', title: 'Region', kind: 'text', required: true }] },
      ],
    });
  } else if (type === 'cribl_lake') {
    if (v === 'v2') sections.push({ id: 'location', title: 'Filters', fields: v2Location(type) });
  } else {
    sections.push({ id: 'location', title: 'Location', fields: v === 'v2' ? v2Location(type) : v1Location(type) });
  }
  if (v !== 'v2') {
    sections.push({
      id: 'processing', title: 'Processing', help: 'On Search v1, a dataset\'s datatypes are Event Breaker rulesets, tried in order.',
      fields: [
        { key: 'breakerRulesets', title: 'Datatypes', kind: 'multi', default: [SEARCH_DEFAULT_RULESET], help: 'Event Breaker rulesets, in order. Cribl Search is the default.' },
        { key: 'staleChannelFlushMs', title: 'Event Breaker buffer timeout (ms)', kind: 'number', min: STALE_FLUSH.min, max: STALE_FLUSH.max, default: STALE_FLUSH.default, expert: true },
      ],
    });
  }
  sections.push({ id: 'advanced', title: 'Advanced', fields: advanced(type, v) });
  return sections;
}

// ---- Values by path -------------------------------------------------------------------------------

export function getPath(rec: Rec, key: string): unknown {
  let x: unknown = rec;
  for (const k of key.split('.')) x = isObj(x) ? x[k] : Array.isArray(x) && /^\d+$/.test(k) ? x[Number(k)] : undefined;
  return x;
}

/** A copy of `rec` with `key` set (undefined removes it; emptied objects on the way stay). */
export function setPath(rec: Rec, key: string, value: unknown): Rec {
  const out = clone(rec);
  const parts = key.split('.');
  let at: Rec | unknown[] = out;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    const next = Array.isArray(at) ? at[Number(k)] : at[k];
    const made = isObj(next) || Array.isArray(next) ? next : /^\d+$/.test(parts[i + 1]!) ? [] : {};
    if (Array.isArray(at)) at[Number(k)] = made; else at[k] = made;
    at = made as Rec | unknown[];
  }
  const last = parts[parts.length - 1]!;
  if (Array.isArray(at)) at[Number(last)] = value;
  else if (value === undefined) delete at[last];
  else at[last] = value;
  return out;
}

// ---- Switching versions ---------------------------------------------------------------------------

export interface VersionChange {
  config?: Rec;
  /** Refused, and why. */
  problem?: string;
  /** v2 datatypes the v1 record can't keep (v1 breaks with rulesets instead). */
  lost: string[];
  /** Plain lines on what changed and what to check. */
  notes: string[];
}

/** A v2 datatype for the data, from the names: one listed that fits, else generic_ndjson. */
export function guessV2Datatype(raw: Rec, datatypes: readonly string[] = []): string {
  const scheme = str(raw.partitioningScheme);
  if (scheme === 'ddss' || scheme === 'smart_store') return SPLUNK_JOURNAL_DATATYPE;
  const rulesets = (Array.isArray(raw.breakerRulesets) ? raw.breakerRulesets : []).filter((x): x is string => typeof x === 'string');
  const k = searchRecordKind({ id: str(raw.id), paths: [str(raw[bucketKey(typeOf(raw))]) ?? ''], rulesets });
  if (k?.kind === 'cloudtrail') {
    // Event datatypes first: live on demo the list also holds cloudtrail_digest (digest files, not events).
    const ct = datatypes.filter((d) => /cloudtrail/i.test(d) && !/digest|insight/i.test(d));
    const hit = ct.find((d) => /event|ndjson|records/i.test(d)) ?? ct[0];
    if (hit) return hit;
  }
  return DEFAULT_V2_DATATYPE;
}

/** The v1 rulesets for v2 datatypes: the app's large-record rulesets for CloudTrail or Event Hubs, else Search's default. */
export function v1RulesetsFor(raw: Rec, dataTypeIds: readonly string[], haveAws = true): string[] {
  const paths = arr(raw.paths).map((p) => str(p.bucket) ?? '');
  const k = searchRecordKind({ id: str(raw.id), paths, datatypes: [...dataTypeIds] });
  return k ? largeRulesetIds(k.kind, haveAws) : [SEARCH_DEFAULT_RULESET];
}

/**
 * The record switched to `target`. v2→v1: paths[0] becomes the top-level location, the rest More
 * paths (filter true), the path globs and datatypes go (returned in `lost`), and the rulesets are the
 * app's large-record ones for CloudTrail or Event Hubs (else Search's default). v1→v2: one path with
 * one `**` filter and a guessed datatype; the v1 fields are kept, as Core keeps them. Refused for a
 * v2 dataset with acceleration on (Cribl answers "searchVersion mismatch").
 */
export function toVersion(raw: Rec, target: SearchVersion, ctx: { datatypes?: readonly string[]; haveAws?: boolean } = {}): VersionChange {
  const type = typeOf(raw);
  const from = versionOf(raw);
  if (!from) return { problem: `A ${type || 'dataset of this type'} has no Search version to switch.`, lost: [], notes: [] };
  const cfg = editable(raw);
  if (from === target) return { config: cfg, lost: [], notes: [] };
  const setVersion = (c: Rec) => {
    c.searchVersion = target;
    if (isObj(c.searchConfig) && c.searchConfig.searchVersion !== undefined) c.searchConfig = { ...c.searchConfig, searchVersion: target };
  };
  const notes: string[] = [];
  if (target === 'v1') {
    if (isObj(cfg.metadata) && cfg.metadata.enableAcceleration === true) {
      return { problem: 'Cribl won\'t switch a v2 dataset with acceleration on to v1 ("searchVersion mismatch"). Turn acceleration off first, or Duplicate as v1.', lost: [], notes: [] };
    }
    const paths = arr(cfg.paths);
    const filters = paths.flatMap((p) => arr(p.filters));
    const lost = [...new Set(filters.map((f) => str(f.dataTypeId)).filter((x): x is string => !!x))];
    const globs = [...new Set(filters.map((f) => str(f.filter)).filter((g): g is string => !!g && g !== '**'))];
    if (type !== 'cribl_lake') {
      const key = bucketKey(type);
      const loc = (p: Rec): Rec => ({
        [key]: p.bucket,
        ...(hasRegion(type) ? { autoDetectRegion: p.autoDetectRegion ?? true, ...(p.region !== undefined ? { region: p.region } : {}) } : {}),
        partitioningScheme: p.partitioningScheme ?? 'none',
      });
      const p0 = paths[0] ?? {};
      Object.assign(cfg, loc(p0), { filter: 'true' });
      if (key !== 'bucket') delete cfg.bucket;
      if (!hasRegion(type)) { delete cfg.region; delete cfg.autoDetectRegion; }
      const extra = paths.slice(1).map((p) => ({ ...loc(p), filter: 'true' }));
      if (extra.length) cfg.extraPaths = extra; else delete cfg.extraPaths;
      if (extra.length) notes.push(`${extra.length} more path${extra.length === 1 ? '' : 's'} became More paths.`);
    }
    if (globs.length) notes.push(`v1 has no path globs: ${globs.join(', ')} ${globs.length === 1 ? 'is' : 'are'} gone and every object is read (set a Path filter to narrow it).`);
    const rulesets = v1RulesetsFor(raw, lost, ctx.haveAws);
    cfg.breakerRulesets = rulesets;
    if (rulesets[0] !== SEARCH_DEFAULT_RULESET) notes.push(`Datatypes: ${rulesets.join(', ')}, so each record of the arrays is an event of up to 134,217,728 bytes.`);
    if (lost.length) notes.push(`The v2 datatype${lost.length === 1 ? '' : 's'} ${lost.join(', ')} ${lost.length === 1 ? 'isn\'t' : 'aren\'t'} used on v1.`);
    delete cfg.paths;
    delete cfg.searchExecution;
    setVersion(cfg);
    return { config: cfg, lost, notes };
  }
  // v1 → v2
  const dataTypeId = guessV2Datatype(raw, ctx.datatypes);
  const scheme = str(raw.partitioningScheme) ?? 'none';
  const filter = { filter: dataTypeId === SPLUNK_JOURNAL_DATATYPE ? SPLUNK_JOURNAL_GLOB : '**', dataTypeId };
  if (type === 'cribl_lake') {
    cfg.paths = [{ filters: [filter] }];
  } else {
    const key = bucketKey(type);
    cfg.paths = [{
      bucket: raw[key],
      ...(hasRegion(type) ? { autoDetectRegion: raw.autoDetectRegion ?? true, ...(raw.region !== undefined ? { region: raw.region } : {}) } : {}),
      partitioningScheme: scheme,
      filters: [filter],
    }];
    const extra = arr(raw.extraPaths).length;
    if (extra) notes.push(`More paths (${extra}) aren't carried: the v2 form takes one path. They stay in the record, unused, as Core leaves them.`);
    if (str(raw.filter) && raw.filter !== 'true') notes.push(`The v1 Path filter (${String(raw.filter)}) isn't used on v2: narrow with a path glob instead.`);
  }
  notes.push(`Every object is parsed with datatype ${dataTypeId}${dataTypeId === DEFAULT_V2_DATATYPE ? ' (a guess: pick the right one)' : ''}.`);
  setVersion(cfg);
  return { config: cfg, lost: [], notes };
}

// ---- Checks ---------------------------------------------------------------------------------------

export interface ConfigProblem {
  key: string;
  text: string;
}

const UNIT_RANK: Record<string, number> = { year: 6, month: 5, day: 4, hour: 3, minute: 2, second: 1 };
const STRF_UNIT: Record<string, string> = { Y: 'year', y: 'year', G: 'year', m: 'month', b: 'month', B: 'month', h: 'month', d: 'day', e: 'day', j: 'day', H: 'hour', I: 'hour', k: 'hour', l: 'hour', M: 'minute', S: 'second', s: 'second' };

/** The time units a path's ${_time:…} tokens use, in order. */
export function pathTimeUnits(path: string): string[] {
  const out: string[] = [];
  for (const m of path.matchAll(/\$\{_time:([^}]*)\}/g)) {
    for (const c of m[1]!.matchAll(/%([A-Za-z])/g)) {
      const u = STRF_UNIT[c[1]!];
      if (u) out.push(u);
    }
  }
  return out;
}

/** Cribl's rules for a path's time tokens: no unit twice, and larger units before smaller ones. */
export function pathTokenProblem(path: string): string | undefined {
  const units = pathTimeUnits(path);
  const seen = new Set<string>();
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    if (seen.has(u)) return `The ${u} appears twice in the path's time tokens.`;
    seen.add(u);
    if (i && UNIT_RANK[u]! > UNIT_RANK[units[i - 1]!]!) return `The path's time tokens must go from larger to smaller (year, month, day, hour, minute, second): the ${u} comes after the ${units[i - 1]}.`;
  }
  return undefined;
}

const timeInPath = (p: string) => /\$\{_time[:}]/.test(p) || /\$\{__(earliest|latest)\}/.test(p);
const splunkScheme = (s: unknown) => s === 'ddss' || s === 'smart_store';
const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim());

/** Seconds of a relative time (`1d`, `+7d`, `-12h`, `now`); undefined when it isn't one. */
export function relativeSeconds(t: string): number | undefined {
  if (t.trim() === 'now') return 0;
  const m = t.trim().match(/^([+-]?)(\d+)\s*(s|m|h|d|w)$/);
  if (!m) return undefined;
  const n = Number(m[2]) * { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 }[m[3] as 's']!;
  return m[1] === '-' ? -n : n;
}

interface Loc { key: string; pathKey: string; path: string; scheme: unknown; autoRegion: unknown; region: unknown }

function locations(type: string, cfg: Rec, v: SearchVersion | undefined): Loc[] {
  if (type === 'amazon_security_lake') return [{ key: '', pathKey: 'path', path: str(cfg.path) ?? '', scheme: 'none', autoRegion: true, region: undefined }];
  if (type === 'cribl_lake' || !(type === 's3' || type === 'azure_blob' || type === 'gcs')) return [];
  if (v === 'v2') return arr(cfg.paths).map((p, i) => ({ key: `paths.${i}`, pathKey: `paths.${i}.bucket`, path: str(p.bucket) ?? '', scheme: p.partitioningScheme, autoRegion: p.autoDetectRegion, region: p.region }));
  const key = bucketKey(type);
  return [
    { key: '', pathKey: key, path: str(cfg[key]) ?? '', scheme: cfg.partitioningScheme, autoRegion: cfg.autoDetectRegion, region: cfg.region },
    ...arr(cfg.extraPaths).map((p, i) => ({ key: `extraPaths.${i}`, pathKey: `extraPaths.${i}.${key}`, path: str(p[key]) ?? '', scheme: p.partitioningScheme, autoRegion: p.autoDetectRegion, region: p.region })),
  ];
}

const at = (base: string, k: string) => (base ? `${base}.${k}` : k);

/**
 * What Cribl would refuse (or the form must not send), each with the field it belongs to. `before`
 * is the record as read: fields Cribl won't change are checked against it.
 */
export function configProblems(cfg: unknown, before?: Rec): ConfigProblem[] {
  if (!isObj(cfg)) return [{ key: '', text: 'The settings must be a JSON object.' }];
  const out: ConfigProblem[] = [];
  const add = (key: string, text: string) => out.push({ key, text });
  const type = typeOf(cfg) || (before ? typeOf(before) : '');
  if (before) {
    for (const k of FIXED_FIELDS) if (before[k] !== undefined && cfg[k] !== before[k]) add(k, `Cribl doesn't change a dataset's ${k === 'id' ? 'ID' : k}. Use Duplicate as… for a new one.`);
    if (isLakehouseRecord(before)) {
      if (cfg.engine !== before.engine) add('engine', 'A Lakehouse dataset stays on its engine.');
      if (stableJson(cfg.breakerRulesets) !== stableJson(before.breakerRulesets)) add('breakerRulesets', 'Cribl refuses a change to a Lakehouse dataset\'s datatypes.');
    }
    if (versionOf(before) === 'v2' && versionOf(cfg) === 'v1' && isObj(before.metadata) && before.metadata.enableAcceleration === true) {
      add('searchVersion', 'Cribl won\'t switch a v2 dataset with acceleration on to v1 ("searchVersion mismatch"). Turn acceleration off first, or Duplicate as v1.');
    }
  }
  if (cfg.description !== undefined && typeof cfg.description !== 'string') add('description', 'The description must be text.');
  if (cfg.tags !== undefined && typeof cfg.tags !== 'string') add('tags', 'Tags must be text (comma-separated).');
  if (cfg.staleChannelFlushMs !== undefined) {
    const n = cfg.staleChannelFlushMs;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < STALE_FLUSH.min || n > STALE_FLUSH.max) add('staleChannelFlushMs', `The Event Breaker buffer timeout must be ${STALE_FLUSH.min} to ${STALE_FLUSH.max.toLocaleString('en-US')} ms.`);
  }
  if (cfg.breakerRulesets !== undefined && !isLakehouseRecord(cfg) && (!Array.isArray(cfg.breakerRulesets) || cfg.breakerRulesets.some((r) => typeof r !== 'string' || !r))) add('breakerRulesets', 'Datatypes must be a list of ruleset names.');

  if (isLakehouseRecord(cfg)) {
    const r = cfg.retentionPeriod;
    if (typeof r !== 'number' || !Number.isInteger(r) || r < RETENTION_DAYS.min || r > RETENTION_DAYS.max) add('retentionPeriod', `Retention must be a whole number of days, ${RETENTION_DAYS.min} to ${RETENTION_DAYS.max}.`);
    const range = cfg.expectedRelativeTimeRange;
    if (range !== undefined) {
      if (!isObj(range)) add('expectedRelativeTimeRange', 'The expected time range must be an object with latest (and earliest).');
      else {
        const latest = str(range.latest);
        if (latest === undefined) add('expectedRelativeTimeRange.latest', 'Expected latest is required, e.g. 1d.');
        else {
          const s = relativeSeconds(latest);
          if (s === undefined) add('expectedRelativeTimeRange.latest', `${latest} isn't a relative time like 1d.`);
          else if (s > MAX_EXPECTED_LATEST_SECONDS) add('expectedRelativeTimeRange.latest', 'Expected latest can be at most 7 days ahead.');
        }
        if (range.earliest !== undefined && range.earliest !== '' && (typeof range.earliest !== 'string' || relativeSeconds(range.earliest) === undefined)) add('expectedRelativeTimeRange.earliest', `${String(range.earliest)} isn't a relative time like -30d.`);
      }
    }
    return out;
  }

  const v = versionOf(cfg);
  if (v === 'v2') {
    const paths = cfg.paths;
    if (!Array.isArray(paths) || !paths.length) add('paths', 'A v2 dataset needs a path.');
    arr(paths).forEach((p, i) => {
      if (type !== 'cribl_lake' && blank(p.bucket)) add(`paths.${i}.bucket`, 'The bucket path is required.');
      const filters = p.filters;
      if (!Array.isArray(filters) || !filters.length) add(`paths.${i}.filters`, 'A path needs at least one filter.');
      arr(filters).forEach((f, j) => {
        if (blank(f.filter)) add(`paths.${i}.filters.${j}.filter`, 'Each filter needs a path glob (** for everything).');
        if (blank(f.dataTypeId)) add(`paths.${i}.filters.${j}.dataTypeId`, 'Each filter needs a datatype.');
      });
    });
    const ex = cfg.searchExecution;
    if (ex !== undefined) {
      if (!isObj(ex)) add('searchExecution', 'The executor must be an object with backendId.');
      else if (ex.backendId === 'dynamic') {
        if (ex.poolRoutingKey !== undefined) add('searchExecution', 'A dynamic executor takes no pool routing key.');
      } else if (ex.backendId === 'byo' && type !== 'cribl_lake') {
        if (typeof ex.poolRoutingKey !== 'string' || !POOL_ROUTING_KEY.test(ex.poolRoutingKey)) add('searchExecution', 'Your own pool needs a pool routing key (no spaces at either end).');
      } else add('searchExecution', type === 'cribl_lake' ? 'The executor\'s backendId must be dynamic.' : 'The executor\'s backendId must be dynamic or byo.');
    }
  } else if (type === 'amazon_security_lake') {
    const b = cfg.selectedBuckets;
    if (!Array.isArray(b) || !b.length) add('selectedBuckets', 'Pick at least one Security Lake bucket.');
    const names = new Set<string>();
    arr(b).forEach((x, i) => {
      if (blank(x.name)) add(`selectedBuckets.${i}.name`, 'Each bucket needs a name.');
      else if (names.has(String(x.name))) add(`selectedBuckets.${i}.name`, `${String(x.name)} is listed twice.`);
      else names.add(String(x.name));
      if (blank(x.region)) add(`selectedBuckets.${i}.region`, 'Each bucket needs its region.');
    });
  } else if (type === 's3' || type === 'azure_blob' || type === 'gcs') {
    const key = bucketKey(type);
    if (blank(cfg[key])) add(key, type === 'azure_blob' ? 'The container path is required.' : 'The bucket path is required.');
    arr(cfg.extraPaths).forEach((p, i) => { if (blank(p[key])) add(`extraPaths.${i}.${key}`, 'Each extra path needs its bucket path.'); });
  }

  const locs = locations(type, cfg, v);
  for (const l of locs) {
    if (hasRegion(type) && l.autoRegion === false && blank(l.region)) add(at(l.key, 'region'), 'Pick a region, or turn Auto-detect region back on.');
    const tp = l.path ? pathTokenProblem(l.path) : undefined;
    if (tp) add(l.pathKey, tp);
    if (l.scheme !== undefined && !PARTITION_SCHEMES.some((s) => s.value === l.scheme)) add(at(l.key, 'partitioningScheme'), `${String(l.scheme)} isn't a partitioning scheme.`);
  }
  const schemes = locs.map((l) => l.scheme ?? 'none');
  if (schemes.includes('smart_store') && schemes.some((s) => s !== 'smart_store')) add('partitioningScheme', 'Splunk SmartStore can\'t be mixed with other partitioning schemes in one dataset.');
  if (cfg.skipEventTimeFilter === true) {
    const bad = locs.filter((l) => !timeInPath(l.path) && !splunkScheme(l.scheme));
    if (bad.length || !locs.length) add('skipEventTimeFilter', 'Skip event time filter needs a ${_time…} (or ${__earliest} / ${__latest}) token in every path, or Splunk DDSS/SmartStore.');
  }
  const classes = STORAGE_CLASSES[type];
  if (cfg.storageClasses !== undefined && classes) {
    const sc = cfg.storageClasses;
    if (!Array.isArray(sc) || !sc.length) add('storageClasses', 'Pick at least one storage class.');
    else {
      const bad = sc.filter((x) => !classes.some((c) => c.value === x));
      if (bad.length) add('storageClasses', `${bad.join(', ')} ${bad.length === 1 ? 'isn\'t a storage class' : 'aren\'t storage classes'} for this type.`);
    }
  }
  const meta = cfg.metadata;
  if (meta !== undefined && !isObj(meta)) add('metadata', 'metadata must be an object.');
  else if (isObj(meta) && meta.scanMode !== undefined && meta.scanMode !== 'quick' && meta.scanMode !== 'detailed') add('metadata.scanMode', 'Scan mode must be quick or detailed.');
  return out;
}

/** Parses the JSON editor's text: the record, or why it can't be one. */
export function parseConfigJson(text: string): { config?: Rec; problem?: string } {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return { problem: `Not valid JSON: ${(e as Error).message}` };
  }
  return isObj(v) ? { config: v } : { problem: 'The settings must be a JSON object ({ … }).' };
}

// ---- What changes ---------------------------------------------------------------------------------

const SECRET_KEY = /secret|password|passwd|passphrase|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|sas|connection[-_]?string/i;
const SECRET_VALUE = /AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AccountKey=|SharedAccessSignature|sig=[A-Za-z0-9%]{20,}/;

const LABELS: Record<string, string> = {
  description: 'Description', tags: 'Tags', searchVersion: 'Search version', bucket: 'Bucket path', containerName: 'Container path', filter: 'Path filter',
  autoDetectRegion: 'Auto-detect region', region: 'Region', partitioningScheme: 'Partitioning scheme', extraPaths: 'More path', paths: 'Path', filters: 'Filter',
  dataTypeId: 'Datatype', breakerRulesets: 'Datatypes', staleChannelFlushMs: 'Event Breaker buffer timeout', storageClasses: 'Storage classes',
  skipEventTimeFilter: 'Skip event time filter', metadata: 'Metadata', earliest: 'earliest', latest: 'latest', enableAcceleration: 'Acceleration', scanMode: 'Scan mode',
  searchExecution: 'Executor', backendId: 'backend', poolRoutingKey: 'pool routing key', retentionPeriod: 'Retention (days)', expectedRelativeTimeRange: 'Expected time range',
  selectedBuckets: 'Bucket', name: 'name', path: 'Path template',
};
const label = (parts: string[]) => parts.map((p) => (/^\d+$/.test(p) ? String(Number(p) + 1) : LABELS[p] ?? p)).join(' ').replace(/ (\d+) /g, ' $1 · ').replace(/ (\d+)$/, ' $1');

function show(v: unknown, key: string): string {
  if (v === undefined) return '—';
  if (SECRET_KEY.test(key) || (typeof v === 'string' && SECRET_VALUE.test(v))) return '(hidden)';
  if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) return v.length ? v.join(', ') : '(none)';
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > 140 ? `${t.slice(0, 137)}…` : t || '(empty)';
}

const isPrimList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x !== 'object' || x === null);

/** A copy of `v` with every credential-looking key's value, and credential-looking string, as `(hidden)` (for Ask Chunker). */
export function hideSecrets<T>(v: T): T {
  const walk = (x: unknown, key: string): unknown => {
    if (Array.isArray(x)) return x.map((y) => walk(y, key));
    if (isObj(x)) return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, SECRET_KEY.test(k) && y !== undefined && y !== null && y !== '' && typeof y !== 'boolean' ? '(hidden)' : walk(y, k)]));
    return typeof x === 'string' && SECRET_VALUE.test(x) ? '(hidden)' : x;
  };
  return walk(v, '') as T;
}

/**
 * One plain line per changed field (`Path 1 · Filter 2 · Datatype: a → b`), paths and filters by row.
 * Read-only fields are ignored; secret-looking values are hidden.
 */
export function changeLines(before: Rec, after: Rec): string[] {
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, parts: string[]) => {
    if (stableJson(a) === stableJson(b)) return;
    const key = parts[parts.length - 1] ?? '';
    if (isObj(a) && isObj(b)) {
      for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) walk(a[k], b[k], [...parts, k]);
      return;
    }
    const rows = (v: unknown) => Array.isArray(v) && v.length > 0 && !isPrimList(v);
    if ((Array.isArray(a) || a === undefined) && (Array.isArray(b) || b === undefined) && (rows(a) || rows(b))) {
      a = a ?? [];
      b = b ?? [];
      if (!Array.isArray(a) || !Array.isArray(b)) return;
      const n = Math.max(a.length, b.length);
      for (let i = 0; i < n; i++) {
        if (i >= a.length) out.push(`${label([...parts, String(i)])}: added (${show(b[i], key)})`);
        else if (i >= b.length) out.push(`${label([...parts, String(i)])}: removed`);
        else walk(a[i], b[i], [...parts, String(i)]);
      }
      return;
    }
    if (isObj(b) && a === undefined) {
      for (const k of Object.keys(b).sort()) walk(undefined, b[k], [...parts, k]);
      return;
    }
    if (isObj(a) && b === undefined) {
      out.push(`${label(parts)}: removed`);
      return;
    }
    out.push(`${label(parts)}: ${show(a, key)} → ${show(b, key)}`);
  };
  walk(editable(before), editable(after), []);
  return out;
}

// ---- Duplicate ------------------------------------------------------------------------------------

/** Why `id` can't be a new dataset's ID (Cribl's rule, and not taken), or undefined. */
export function datasetIdProblem(id: string, existing: Iterable<string>): string | undefined {
  if (!id) return 'Give the copy an ID.';
  if (id.length > DATASET_ID_MAX) return `An ID can be at most ${DATASET_ID_MAX} characters.`;
  if (!DATASET_ID.test(id)) return 'An ID takes letters, digits, - and _ only.';
  const lower = id.toLowerCase();
  for (const e of existing) {
    if (e === id) return `${id} already exists.`;
    if (e.toLowerCase() === lower) return `${e} already exists (only the case differs), so the two would be hard to tell apart.`;
  }
  return undefined;
}

/** The default ID of a copy on `version`: `<id>_v1` (or the next free `<id>_v1_2`…). */
export function copyIdFor(id: string, version: SearchVersion | undefined, existing: Iterable<string>): string {
  const taken = new Set([...existing].map((e) => e.toLowerCase()));
  const base = `${id}_${version ?? 'copy'}`;
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i++) if (!taken.has(`${base}_${i}`.toLowerCase())) return `${base}_${i}`;
  return `${base}_${Date.now().toString(36)}`;
}

/**
 * The body to POST for a copy of `raw` called `newId`, on `version` (converted with toVersion), with
 * `edits` (the form's values) over it. No read-only fields and no timeCreated or run info. Lakehouse
 * datasets are refused: one holds its own data, so a copy would be empty.
 */
export function duplicateConfig(raw: Rec, newId: string, version?: SearchVersion, edits?: Rec, ctx: { datatypes?: readonly string[]; haveAws?: boolean } = {}): VersionChange {
  if (isLakehouseRecord(raw)) return { problem: 'A Lakehouse dataset holds its own data on its engine, so a copy would be empty. Make a new Lakehouse dataset instead.', lost: [], notes: [] };
  const conv = version && versionOf(raw) && version !== versionOf(raw) ? toVersion(raw, version, ctx) : { config: editable(raw), lost: [], notes: [] };
  if (!conv.config) return conv;
  const cfg: Rec = { ...conv.config, ...(edits ? clone(edits) : {}) };
  cfg.id = newId;
  cfg.provider = raw.provider;
  cfg.type = raw.type;
  delete cfg.timeCreated;
  delete cfg.managedBy;
  if (isObj(cfg.metadata)) {
    const { latestRunInfo: _drop, ...meta } = cfg.metadata;
    cfg.metadata = meta;
  }
  return { ...conv, config: cfg };
}

// ---- History (Put back) ---------------------------------------------------------------------------

/** Whether a record may be kept in the app's store: nothing that looks like a credential. */
export function keepable(raw: unknown): { ok: true } | { ok: false; why: string } {
  const hits: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (isObj(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (SECRET_KEY.test(k) && x !== undefined && x !== null && x !== '' && typeof x !== 'boolean') hits.push(path ? `${path}.${k}` : k);
        else walk(x, path ? `${path}.${k}` : k);
      }
      return;
    }
    if (typeof v === 'string' && SECRET_VALUE.test(v)) hits.push(path || '(value)');
  };
  walk(raw, '');
  return hits.length ? { ok: false, why: `It holds ${hits.length === 1 ? 'a field' : 'fields'} that may be a credential (${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', …' : ''}), so the app keeps only what changed.` } : { ok: true };
}

/** One kept earlier version of a dataset's settings. */
export interface DatasetConfigVersion {
  datasetId: string;
  /** When it was replaced (epoch ms), and by whom. */
  at: number;
  by?: string;
  /** The record as it was (editable fields); absent when it wasn't keepable. */
  record?: Rec;
  /** What the save changed, for the list. */
  changes: string[];
  /** Why the record wasn't kept. */
  notKept?: string;
  /** What did it: a save, Put back, a version switch, or Ask Chunker. */
  via?: 'save' | 'putBack' | 'version' | 'agent';
}

export const CONFIG_HISTORY_KEEP = 10;
export const CONFIG_HISTORY_DAYS = 90;
export const CONFIG_HISTORY_PREFIX = 'dsconfig/';
