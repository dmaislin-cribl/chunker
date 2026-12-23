// 1.3.127: Ask Chunker's toolsets. Every step sends Chunker the whole tool list, so the list is
// kept small: a core set always, and areas that load when Chunker calls load_tools, when the user is
// on that area's page, or when Chunker calls one of an area's tools (the app loads it and runs the
// call). A loaded area stays for the rest of the chat: Cribl answers a call to a tool it no longer
// offers with an error. plan_run's spec is split the same way: an area's spec fields come with it.
// Long field descriptions are cut to their first sentence on the wire; tool_help gives the full text.
// Outside AI clients (backend/agent.ts, MCP) still get the whole catalog, uncut.
// Pure, for tests.

export type ToolArea = 'runs' | 'stream' | 'lake' | 'schedules' | 'alerts' | 'searches' | 'migrate' | 'benchmarks' | 'datasets' | 'settings';

export const CORE_TOOLS = [
  'describe_app', 'list_runs', 'get_run', 'get_run_logs', 'get_chunk', 'list_datasets', 'list_templates', 'list_schedules', 'get_settings',
  'search_logs', 'get_health', 'get_activity', 'list_search_jobs', 'plan_run', 'open_in_new_run', 'start_run', 'pause_run', 'resume_run', 'stop_run',
  'check_http_dataset', 'load_tools', 'tool_help', 'read_result',
];

export interface AreaDef {
  /** One line for the briefing and load_tools. */
  what: string;
  tools: string[];
  /** plan_run spec fields that come with the area. */
  spec?: string[];
  /** Pages (pathname) that load it. */
  pages?: RegExp;
  /** Guidance returned once by load_tools (moved out of the briefing). */
  guide?: string;
}

export const TOOL_AREAS: Record<ToolArea, AreaDef> = {
  runs: {
    what: 'fix or change a run: retry, re-run chunks, resize or re-pace, send a Lake cache, refresh counts, validate, run again, templates',
    tools: ['retry_failed_chunks', 'retry_run', 'rerun_chunks', 'resize_run', 'send_cache', 'refresh_counts', 'validate_run', 'chunk_queries', 'run_again', 'start_from_template'],
    pages: /^\/runs\/(?!new)[^/]+|^\/templates/,
  },
  stream: {
    what: 'Cribl Stream: Send to Stream, Stream Replay (Collectors), Routes, Worker Group room, task slots and Scale up for a run, Stream cleanup',
    tools: ['list_worker_groups', 'stream_capacity', 'list_stream_destinations', 'create_collector', 'stream_cleanup', 'scale_start_now', 'scale_put_back'],
    spec: ['collect', 'sendGroup', 'sendUrl', 'routeTo', 'routeCleanup', 'enableSource', 'routeReuse', 'routeToLake', 'routePipeline', 'manualRouting', 'streamPressure', 'checkLakeArrival', 'lakeArrivalWaitSeconds'],
    pages: /^\/stream|^\/cleanup\/stream/,
    guide: [
      'Stream Replay (delivery collect) reads archived data with a Stream Collector, one Collector run per chunk of time, sent through a Worker Group to a Destination or the group\'s Routes; no search runs. Its source is a saved Collector, a Cribl Lake dataset, an S3 bucket or a Search dataset\'s bucket; create_collector makes a kept chunker_ Collector from a Search S3 provider, never with access keys. JSON files holding one array of records (CloudTrail\'s Records) need event breaking on that array and its time field: tell the user to press Check a sample on the Sources step before starting.',
      'To replay into one Lakehouse or Lake dataset, give collect.land: for Lakehouse each run adds dataset and datatype to its events, so the shared Dataset rules are never edited; a new dataset keeps old event times. If plan_run says older events would get today\'s time, ask before setting land.widen.',
      'One Collector run uses at most half of a group\'s task slots (2 per Worker Process by default), so concurrency 2 or more fills it; stream_capacity gives slots. collect.scale {to, fill?, maxHours?} (Cribl-managed groups only) resizes the group for the run (to = estimatedIngestRate from stream_capacity\'s sizes), waits for the new Workers (minutes), and puts the size back when the run ends; it costs money while set, so only when the user asks.',
    ].join('\n'),
  },
  lake: {
    what: 'Lake cache delivery to several destinations, Lakehouse engines (sizing, create)',
    tools: ['list_lakehouse_engines', 'engine_sizing_guide', 'create_engine'],
    spec: ['destinations', 'autoSend', 'deleteCacheAfterSend'],
  },
  schedules: {
    what: 'schedules and Continuous Copy: create, change, turn on or off',
    tools: ['create_schedule', 'update_schedule', 'set_schedule_enabled', 'create_copy'],
    pages: /^\/schedules|^\/copies/,
  },
  alerts: {
    what: 'alerts: notification targets, alert events, progress alerts, limits',
    tools: ['list_notification_targets', 'create_notification_target'],
    spec: ['alert', 'stageMessages', 'alertEvents', 'progressEveryJobs', 'progressEveryMinutes', 'alertLimitCount', 'alertLimitMinutes', 'alertLimitFinishCounts', 'alertTargets'],
    pages: /^\/settings/,
  },
  searches: {
    what: 'Cribl Search jobs: run a search, read a job and its results, cancel one',
    tools: ['get_search_job', 'get_job_results', 'run_search', 'cancel_search_job'],
    pages: /^\/jobs|^\/logs|^\/explore/,
  },
  migrate: {
    what: 'migrate from Splunk or another tool (Exabeam, Elastic, Datadog, Grafana, Databricks, Cortex XSIAM, any API), and Generic HTTP API datasets',
    // check_http_dataset and sourceLimit are core: any Generic HTTP API dataset needs them (live eval, 1.3.127).
    tools: [],
    spec: ['splunk', 'vendor'],
    guide: [
      'Generic HTTP API datasets (type api_http) don\'t get the time range: pass it as arguments with tokens, startTime=\'{{earliest}}\' endTime=\'{{latest}}\' (or :epoch, :epoch_ms, :ms, :date). The app fills each search\'s window. Or let startISO = strftime(earliestTime(), \'%Y-%m-%dT%H:%M:%SZ\'); then | where startTime == startISO; earliestTime() and latestTime() follow each chunk. Never hard-code dates. Every other provider argument must be set in the query (Exabeam: exaFilter=\'…\'), or Cribl fails the search with "must be set to exact values by Provider"; ask the user for the value. plan_run adds a provider\'s missing time arguments as tokens by itself and says so: tell the user.',
      'Many such APIs cap events per call and can\'t page (Exabeam\'s Search API: at most 3,000): give plan_run spec.sourceLimit, so chunks stay under it; a chunk that returns that many was cut off by the API. More, smaller chunks run in parallel; an API call\'s time doesn\'t follow the window, so the app gives no search-time estimate for them. list_datasets gives each dataset\'s kind and provider; check_http_dataset reads a Generic HTTP provider\'s own arguments (which are time start/end) and says what the query is missing. Events with no time of their own are stamped with their chunk\'s end, so a query that doesn\'t pass the time arguments delivers the same events once per chunk.',
      'Migrating from another tool (Exabeam, Grafana Loki/Prometheus/Tempo, Elastic, Datadog, Databricks, Cortex XSIAM, and through "any API": New Relic, Microsoft Sentinel, CrowdStrike LogScale, OpenSearch, Graylog, Jaeger or a custom endpoint): give plan_run spec.vendor {vendor, backend?, stream?, query, params?} instead of a query, with the query in the tool\'s own language and no time range. It uses the app\'s connection for that tool (if there is none, tell the user to open New run, pick the Migrate from … goal and press Connect). Each API caps events per call, so chunks are split when they reach it. XSIAM XQL runs as a query per chunk (start, wait, read at most 1,000). Suggest Test query before a long run: these connectors follow the vendors\' API docs.',
      'Migrating from Splunk: data still on the search head (hot, warm, cold) is read through Generic HTTP API datasets calling Splunk\'s search API; give plan_run spec.splunk {mode, spl} instead of a query; it uses the app\'s Splunk connection (if there is none, tell the user to press Connect to Splunk in New run\'s Migrate from Splunk goal), or name their own datasets (dataset, statusDataset, resultsDataset). oneshot = one call per chunk, at most 50,000 events (the app sizes under it and flags chunks that hit it). paged = for big volumes: each chunk starts a Splunk search job, waits for it and reads its results a page at a time, checked against Splunk\'s resultCount. SPL has no earliest=/latest=. Buckets archived to S3 (DDSS, SmartStore) are an ordinary S3 dataset with the Splunk partitioning type: plan those with a query. Keep parallel searches within the Splunk role\'s search quota. Splunk Cloud data archived in DDAA must be restored first: plan_run cannot do that; tell the user to choose Splunk Cloud Platform and Archived in DDAA in New run\'s Migrate from Splunk, which walks the restore and makes the run wait for it.',
    ].join('\n'),
  },
  benchmarks: {
    what: 'benchmarks: how fast the same searches are on a source vs Lake and Lakehouse copies',
    tools: ['benchmarks', 'benchmark_change'],
    pages: /^\/benchmarks/,
    guide: 'Benchmarks: benchmarks {action: plan}, say what it found; if recordsArray is set, ask whole, split or both before benchmark_change start. Read results with benchmarks {action: get}.',
  },
  datasets: {
    what: 'dataset settings (read, change, duplicate as v1/v2) and Lakehouse accelerated fields',
    tools: ['fields_to_accelerate', 'accelerate_fields', 'get_dataset_config', 'update_dataset_config', 'duplicate_dataset'],
    pages: /^\/explore/,
    guide: 'Accelerated fields: fields_to_accelerate ranks a Lakehouse dataset\'s (or a view\'s) fields from the searches people run and the data; recommend only Best and Good ones, at most 15 per dataset, and say what each costs. accelerate_fields changes them on the Lakehouse dataset (for a view, the dataset in accelerateOn). Settings: get_dataset_config first (its hash goes to update_dataset_config); to test Search v1 against v2, duplicate_dataset {version} rather than switching in place.',
  },
  settings: {
    what: 'change the app\'s settings',
    tools: ['update_settings'],
    pages: /^\/settings/,
  },
};

export const AREA_NAMES = Object.keys(TOOL_AREAS) as ToolArea[];

/** The area a tool belongs to; undefined for a core tool (or one not in any area: it is sent always). */
export function areaOf(tool: string): ToolArea | undefined {
  return AREA_NAMES.find((a) => TOOL_AREAS[a].tools.includes(tool));
}

/** The areas a page loads by itself. */
export function areasForPage(pathname: string): ToolArea[] {
  return AREA_NAMES.filter((a) => TOOL_AREAS[a].pages?.test(pathname));
}

/** spec fields that belong to an area (the rest are always sent). */
const AREA_SPEC = new Set(AREA_NAMES.flatMap((a) => TOOL_AREAS[a].spec ?? []));

/**
 * 1.3.141: what a chat's loaded tools may weigh, as sent (JSON characters). Areas load as they're needed;
 * past this, the area used longest ago is put down (calling one of its tools loads it again), so adding
 * areas never makes a chat's tool list grow without end.
 */
export const LOADED_BUDGET = 30_000;

export interface ToolsetOptions {
  budget?: number;
  /** The size of what this toolset sends now (native.ts budgetedToolset gives the real one). */
  measure?: (t: Toolset) => number;
}

/** One chat's loaded areas. */
export class Toolset {
  readonly loaded = new Set<ToolArea>();
  /** Areas put down to stay in the budget, newest last. */
  readonly dropped: ToolArea[] = [];
  private used = new Map<ToolArea, number>();
  private tick = 0;

  private readonly opts: ToolsetOptions;

  constructor(opts: ToolsetOptions = {}) {
    this.opts = opts;
  }

  /** Adds areas; returns the ones that were new. Areas used longest ago are put down past the budget. */
  load(areas: Iterable<string>): ToolArea[] {
    const added: ToolArea[] = [];
    const asked = new Set<ToolArea>();
    for (const a of areas) {
      if (!(a in TOOL_AREAS)) continue;
      asked.add(a as ToolArea);
      this.used.set(a as ToolArea, ++this.tick);
      if (this.loaded.has(a as ToolArea)) continue;
      this.loaded.add(a as ToolArea);
      added.push(a as ToolArea);
    }
    if (added.length) this.fit(asked);
    return added;
  }

  /** Marks the area of a tool Chunker just called as used. */
  touch(tool: string): void {
    const a = areaOf(tool);
    if (a && this.loaded.has(a)) this.used.set(a, ++this.tick);
  }

  /**
   * Puts down the least recently used areas until the list fits: others first, then those just asked for
   * in the order given; the last one asked for always stays.
   */
  private fit(asked: Set<ToolArea>): void {
    const { budget, measure } = this.opts;
    if (!budget || !measure) return;
    const last = [...asked].at(-1);
    while (measure(this) > budget) {
      const others = [...this.loaded].filter((a) => !asked.has(a)).sort((x, y) => (this.used.get(x) ?? 0) - (this.used.get(y) ?? 0));
      const old = others[0] ?? [...asked].find((a) => a !== last && this.loaded.has(a));
      if (!old) return;
      this.loaded.delete(old);
      this.dropped.push(old);
    }
  }

  /** Whether Chunker is offered this tool now. */
  offers(tool: string): boolean {
    const a = areaOf(tool);
    return !a || this.loaded.has(a);
  }

  /** Tool names offered now, in the catalog's order. */
  filter<T extends { name: string }>(all: T[]): T[] {
    return all.filter((t) => this.offers(t.name));
  }

  /** plan_run spec fields offered now. */
  specField(field: string): boolean {
    if (!AREA_SPEC.has(field)) return true;
    return [...this.loaded].some((a) => TOOL_AREAS[a].spec?.includes(field));
  }
}

/** The briefing's lines about areas. */
export function areasBriefing(): string {
  return `Your tools come in areas. You have the core tools now; call load_tools {areas} to add others (several at once is fine), then go on and call the tool you need without stopping: ${AREA_NAMES.map((a) => `${a} (${TOOL_AREAS[a].what})`).join('; ')}. plan_run's spec fields for Stream, Lake cache destinations, migrations and alerts come with their area. A Generic HTTP API dataset (list_datasets type api_http) doesn't get the time range by itself: call check_http_dataset before you plan or approve a query on one, and say what it found. A field description that ends in "…" is cut: call tool_help {tool, field} for the whole text before you rely on it.`;
}

// ---- Cutting long descriptions on the wire -------------------------------------------------

/** Descriptions longer than this keep their first sentence and end in "…". */
export const DESC_MAX = 110;

export function shortDescription(d: string, max = DESC_MAX): string {
  if (d.length <= max) return d;
  const cut = d.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(': '));
  const keep = stop >= 30 ? cut.slice(0, stop + 1) : cut.slice(0, cut.lastIndexOf(' ') > 30 ? cut.lastIndexOf(' ') : max);
  return `${keep.trimEnd()} …`;
}

type Json = Record<string, unknown>;

/** A schema with every nested description cut (the top one, the tool's own, is kept). */
export function compactSchema(s: unknown, max = DESC_MAX): unknown {
  if (Array.isArray(s)) return s.map((x) => compactSchema(x, max));
  if (!s || typeof s !== 'object') return s;
  const out: Json = {};
  for (const [k, v] of Object.entries(s as Json)) {
    if (k === 'description' && typeof v === 'string') out[k] = shortDescription(v, max);
    else if (k === 'properties' && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v as Json).map(([pk, pv]) => [pk, compactSchema(pv, max)]));
    else out[k] = compactSchema(v, max);
  }
  return out;
}

/** The full text of a field (dotted path, e.g. "collect.land") in a schema, with its own schema. */
export function fieldHelp(schema: unknown, path: string): Json | undefined {
  let at: unknown = schema;
  for (const part of path.split('.').filter(Boolean)) {
    const o = at as Json | undefined;
    const props = (o?.properties ?? (o?.items as Json | undefined)?.properties) as Json | undefined;
    if (!props || !(part in props)) return undefined;
    at = props[part];
  }
  return at && typeof at === 'object' ? (at as Json) : undefined;
}
