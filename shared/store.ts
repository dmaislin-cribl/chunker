// App KV store layout. Each run gets its own keys so the browser and the backend never rewrite one
// shared array (the original app kept every run in a single `runs/history` value).
//
//   settings                         Settings
//   runs/doc/<runId>                 Run (full document; written only by whoever holds the lease)
//   runs/sum/<runId>                 RunSummary (small; for the Runs list)
//   active/<engine>/<runId>          marker: run still needs an engine (removed when it finishes)
//   cmd/<runId>/<commandId>          Command queued by the UI, consumed by the engine
//   lease/<name>                     { holder, until } — one engine pass at a time; lease/stream/<group> for Routing table writes
//   health/engine                    EngineHealth (shared/health.ts), written by ticks that drove a run
//   jobs/<jobId>                     TrackedJob: a search started from a query panel or the job viewer
//   prefs/<user>                     UserPrefs
//   diag/<runId>                     Diagnosis: the latest Diagnose slowness result for the run
//   schedules/doc/<id>               Schedule
//   schedules/next/<id>/<epoch s>    marker: the schedule's next start (listed by every engine tick)
//   templates/<id>                   RunTemplate (shared/templates.ts)
//   archive/sum/<runId>              ArchivedRun: a deleted run's row (shared/archive.ts, 1.3.111)
//   archive/doc/<runId>, archive/part/<runId>/<gen>/<n>   the deleted run's document, packed as runs/doc

import type { SectionId } from './sectionModes.js';
import { ARCHIVE_DOC, ARCHIVE_SUM, archivePartKey, archivePartPrefix, archiveRow, archiveSettings, prunable, restoredRun, type ArchiveSettings, type ArchivedRun } from './archive.js';
import { lineageEntries, lineageKey, lineagePrefix, type LineageEntry } from './lineage.js';
import { isPacked, packDoc, partKey, partPrefix, unpackDoc } from './runDoc.js';
import { sharingText } from './sharing.js';
import { datasetsWrittenBy } from './datasets.js';
import type { Diagnosis } from './flow.js';
import { ApiError, type CallBudget, type FetchFn } from './api.js';
import { errMsg } from './text.js';
import { leafChunks } from './chunking.js';
import { restoreOwed } from './groupScale.js';
import { runStats } from './runStats.js';
import { destinationKey } from './deliver.js';
import { collectorId } from './collect.js';
import type { AuditEntry } from './audit.js';
import { migrateRun } from './migrate.js';
import { alertEvents } from './notify.js';
import type { RunTemplate } from './templates.js';
import { nextKey, parseNextKey, type Schedule } from './schedules.js';
import {
  DEFAULT_SETTINGS,
  type Command,
  type EngineKind,
  type Run,
  type RunConfig,
  type RunSummary,
  type Settings,
} from './types.js';



/** Alerts a run has sent (claimAlert). */
export const ALERT_LEDGER_PREFIX = 'alertsent/';
/** The engine couldn't save a run: `runerr/<runId>` = {count, first, at, message} (shared/driver.ts). */
export const SAVE_ERROR_PREFIX = 'runerr/';
/** The characters Cribl's App Platform KV store accepts in a key (anything else answers HTTP 400). */
export const KV_KEY = /^[A-Za-z0-9/_.-]+$/;
/** `s` with every character a KV key can't hold replaced by `_`. */
export const kvSafe = (s: string): string => s.replace(/[^A-Za-z0-9/_.-]/g, '_');
/** Throws before the request when Cribl would refuse the key, naming it. */
export function assertKvKey(key: string): void {
  if (!KV_KEY.test(key)) throw new Error(`"${key}" is not a valid app store key: Cribl allows only letters, digits, / _ . and -.`);
}

/** Cribl's limit for one app-store value (MAX_KV_VALUE_SIZE, 100 KiB). */
export const KV_VALUE_MAX_BYTES = 100 * 1024;

export class KvStore {
  private readonly fetchFn: FetchFn;
  private readonly base: string;
  private readonly budget?: CallBudget;

  constructor(fetchFn: FetchFn, base: string, budget?: CallBudget) {
    this.fetchFn = fetchFn;
    this.base = base.replace(/\/$/, '');
    this.budget = budget;
  }

  private url(key: string): string {
    assertKvKey(key);
    return `${this.base}/kvstore/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  async get<T>(key: string): Promise<T | undefined> {
    this.budget?.take();
    const res = await this.fetchFn(this.url(key));
    if (res.status === 404) return undefined;
    if (!res.ok) throw new ApiError(res.status, `Could not read "${key}" from the app store (HTTP ${res.status}).`);
    const text = await res.text();
    if (!text) return undefined;
    let value: unknown = JSON.parse(text);
    // Some KV front ends return the stored string JSON-encoded a second time.
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        /* a genuine string value */
      }
    }
    return value as T;
  }

  async put(key: string, value: unknown): Promise<void> {
    const body = JSON.stringify(value);
    // Cribl refuses a value over 100 KiB with HTTP 413 (MAX_KV_VALUE_SIZE): say so, without the call.
    const bytes = new TextEncoder().encode(body).length;
    if (bytes > KV_VALUE_MAX_BYTES) throw new ApiError(413, `Could not save "${key}" to the app store: it is ${Math.ceil(bytes / 1024)} KB, over Cribl's ${KV_VALUE_MAX_BYTES / 1024} KB limit for one value.`);
    this.budget?.take();
    const res = await this.fetchFn(this.url(key), {
      method: 'PUT',
      headers: { 'content-type': 'text/plain' },
      body,
    });
    if (!res.ok) {
      const why = res.status === 413 ? `: ${(await res.text().catch(() => '')).slice(0, 200) || 'the app store is full or the value is too big'}` : '';
      throw new ApiError(res.status, `Could not save "${key}" to the app store (HTTP ${res.status})${why}.`);
    }
  }

  async delete(key: string): Promise<void> {
    this.budget?.take();
    const res = await this.fetchFn(this.url(key), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new ApiError(res.status, `Could not delete "${key}" (HTTP ${res.status}).`);
  }

  async keys(prefix: string): Promise<string[]> {
    this.budget?.take();
    const res = await this.fetchFn(`${this.base}/kvstore/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prefix }),
    });
    if (!res.ok) throw new ApiError(res.status, `Could not list app store keys (HTTP ${res.status}).`);
    return normalizeKeyList(await res.json()).filter((k) => k.startsWith(prefix));
  }
}

/** The key-list response has been seen as a bare array, `{items}`, or `{keys}`, of strings or `{key}`. */
export function normalizeKeyList(body: unknown): string[] {
  const list = Array.isArray(body)
    ? body
    : ((body as { items?: unknown[]; keys?: unknown[] })?.items ?? (body as { keys?: unknown[] })?.keys ?? []);
  return list
    .map((k) => (typeof k === 'string' ? k : ((k as { key?: string; id?: string })?.key ?? (k as { id?: string })?.id)))
    .filter((k): k is string => typeof k === 'string');
}

/** Where a run's events go, as one comparable string, e.g. `send:group:default` or `export:lake:web`. */
/** Joins the keys of a run with several destinations. */
export const TARGET_SEP = '\n';

export function deliveryTarget(c: RunConfig): string | undefined {
  if (c.delivery === 'lake' && c.lake?.destinations?.length) {
    const keys = c.lake.destinations.map(destinationKey).filter((k): k is string => !!k);
    return keys.length ? keys.join(TARGET_SEP) : undefined;
  }
  if ((c.delivery === 'direct' || c.delivery === 'lake') && c.send) return `send:${c.send.url ? `url:${c.send.url}` : `group:${c.send.group}`}`;
  if (c.delivery === 'collect' && c.collect) return `collect:${c.collect.group}:${collectorId(c.collect.source)}:${c.collect.output ? `output:${c.collect.output}` : 'routes'}${c.collect.land ? `:land:${c.collect.land.dataset}` : ''}`;
  if (c.delivery === 'export' && c.export) return `export:${c.export.kind}:${c.export.create?.baseId ?? c.export.datasetId}`;
  return undefined;
}

export function summarize(run: Run): RunSummary {
  let done = 0;
  let failed = 0;
  let events = 0;
  let hasEvents = false;
  const leaves = leafChunks(run.chunks);
  let running = 0;
  for (const c of leaves) {
    if (c.status === 'running' || c.status === 'launching') running++;
    if (c.status === 'completed') done++;
    if (c.status === 'failed') failed++;
    const n = c.sentCount ?? c.eventCount;
    if (n !== undefined) {
      events += n;
      hasEvents = true;
    }
  }
  return {
    id: run.id,
    name: run.config.name,
    ...(run.config.copyId ? { copyId: run.config.copyId } : {}),
    status: run.status,
    engine: run.engine,
    delivery: run.config.delivery,
    earliest: run.config.earliest,
    latest: run.config.latest,
    timeZone: run.config.timeZone,
    chunkLabel: run.config.chunkLabel,
    running,
    total: leaves.length,
    done,
    failed,
    events: run.cache?.sendEvents ?? run.cache?.verifyCount ?? (hasEvents ? events : undefined),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    datasetId: run.config.lake?.datasetId ?? run.config.export?.datasetId,
    writesTo: datasetsWrittenBy(run.config),
    target: deliveryTarget(run.config),
    ...(run.config.splunk?.restore ? { restore: { indexes: run.config.splunk.restore.indexes, requestedAt: run.config.splunk.restore.requestedAt, ...(run.restore ? { state: run.restore.state } : {}) } } : {}),
    query: run.config.query.slice(0, 2000),
    finishedAt: run.finishedAt,
    alertOn: run.config.alert ? alertEvents(run.config.alert) : undefined,
    alertTargets: run.config.alert?.notify?.length ? run.config.alert.notify.map((t) => t.id) : undefined,
    after: run.after,
    part: run.part,
    concurrency: run.throttle?.limit ?? run.config.concurrency,
    startAt: run.startAt,
    ...(run.sharing && run.status === 'running' && (run.sharing.state !== 'normal' || run.sharing.ask || run.sharing.share !== undefined)
      ? { sharing: { state: run.sharing.state, text: sharingText(run.sharing), ...(run.sharing.why ? { why: run.sharing.why } : {}), ...(run.sharing.ask ? { ask: { why: run.sharing.ask.why, deadline: run.sharing.ask.deadline, at: run.sharing.ask.at } } : {}) } }
      : {}),
    stats: runStats(run),
    ...streamHoldOf(run),
    ...(run.trial && run.trial.state !== 'done' ? { trial: { state: run.trial.state, ...(run.trial.verdict ? { verdict: run.trial.verdict } : {}) } } : {}),
  };
}

function streamHoldOf(run: Run): Pick<RunSummary, 'streamHold' | 'streamCleanup'> {
  const hold = (run.streamSetup ?? []).flatMap((s) => (s.state === 'pending' && s.awaiting && run.status === 'running' ? [{ group: s.group, awaiting: s.awaiting }] : []));
  // 1.3.92: a Stream Replay Collector waiting for someone else's commit or deploy.
  const c = run.collect;
  if (c?.state === 'pending' && c.hold && run.status === 'running' && run.config.collect) hold.push({ group: run.config.collect.group, awaiting: c.holdFor ?? 'commit' });
  const FIN = new Set<Run['status']>(['completed', 'completed_with_errors', 'failed', 'canceled']);
  const cleanup = FIN.has(run.status) ? [...new Set((run.streamSetup ?? []).filter((s) => s.cleanupUncommitted && s.cleanup === 'completed').map((s) => s.group))] : [];
  return { ...(hold.length ? { streamHold: hold } : {}), ...(cleanup.length ? { streamCleanup: cleanup } : {}) };
}

/** Run states that still need an engine to do something without user input. */
/**
 * Wake-up markers share the schedules' `schedules/next/<id>/<epoch>` keys, so the backend's one
 * list call per tick finds them; this prefix (never a schedule id) tells them apart.
 */
/** `.` because schedule ids are base36 and KV keys refuse `~` (1.3.57; `late~` never saved on a live Leader). */
export const LATE_WAKE_PREFIX = 'late.';
export const lateWakeId = (runId: string): string => `${LATE_WAKE_PREFIX}${runId}`;

export function needsEngine(run: Run): boolean {
  if (run.status === 'running') return true;
  // 1.3.127: the Worker Group's original size is still owed back (or its safety deadline, while paused).
  if (restoreOwed(run.scale) && (FINISHED.has(run.status) || run.status === 'paused')) return true;
  // Searches whose cancel failed: the engine keeps trying, whatever the run's status.
  if (run.pendingCancels?.length) return true;
  // A paused run needs the engine only until the chunks that were running finish.
  // ...or while the tried window is being checked (1.3.116, Check again on a paused run).
  if (run.status === 'paused') return run.chunks.some((c) => c.status === 'running' || c.status === 'launching') || run.trial?.state === 'checking' || run.trial?.state === 'sending';
  // A finished run still owes the cleanup of the Stream Routes it added (shared/streamRouting.ts).
  if (run.streamSetup?.some((s) => s.cleanup === 'pending' || s.cleanup === 'running') && FINISHED.has(run.status)) return true;
  // ...and checks, for up to a day, for the commit and deploy that make that cleanup live.
  if (run.streamSetup?.some((s) => s.cleanupUncommitted && s.cleanup === 'completed' && s.cleanupWatchUntil !== undefined) && FINISHED.has(run.status)) return true;
  // The Lake arrival check: minutes, not days, so the run stays active until it is done.
  if ((run.arrivalCheck?.state === 'pending' || run.arrivalCheck?.state === 'running') && FINISHED.has(run.status)) return true;
  // Send the alert again: the engine sends it (as the app, so the app can delete its alert search later).
  if (run.alertResend && FINISHED.has(run.status)) return true;
  // Checking Cribl's logs for the finish alert's notifications: minutes after the send time.
  if ((run.alerted?.confirm?.state === 'pending' || run.alerted?.confirm?.state === 'running') && FINISHED.has(run.status)) return true;
  // A late recount in progress. A pending one waits idle: the backend wakes it from its marker
  // (lateWakeKey), so a long wait costs nothing per tick; the browser engine has no markers.
  if (run.lateCheck?.state === 'running' && FINISHED.has(run.status)) return true;
  if (run.lateCheck?.state === 'pending' && FINISHED.has(run.status) && run.engine === 'browser') return true;
  // A Lake run waiting for the user only needs the engine once Send is requested.
  return run.status === 'waiting_to_send' && !!run.cache?.sendRequested;
}

const FINISHED = new Set<Run['status']>(['completed', 'completed_with_errors', 'failed', 'canceled']);

/** A search started from the app outside a run (query panels, job viewer reruns). */
export interface TrackedJob {
  id: string;
  query: string;
  /** Where it was started, e.g. "Run Weekly summary · Results" or "Dataset firewall · Search". */
  source: string;
  at: number;
  earliest?: number | string;
  latest?: number | string;
}

/** A user's prefs key: `prefs/<user id>`, or `prefsx/<hex of the id>` when the id has a character a
 * KV key can't hold (`@` in an email, `|` in an SSO id). Hex is unambiguous, so no two users share one. */
export function prefsKey(user: string): string {
  return KV_KEY.test(user) ? `prefs/${user}` : `prefsx/${[...new TextEncoder().encode(user)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Preferences kept per Cribl user, under prefsKey(user). */
export interface UserPrefs {
  /** Older builds: the user chose "Don't show this again" on the tour (no longer read). */
  tourDismissed?: boolean;
  /** The welcome page has been shown to this user. */
  welcomeSeen?: boolean;
  /** "Show this page when the app starts" on Welcome. Before 1.3.46 Welcome opened only the first time
   * unless this was ticked; now false (Don't show again, or unticked) is what keeps it closed. */
  welcomeAtStart?: boolean;
  /** Run alerts this user dismissed on the Runs page (run ids, newest last, at most 200). */
  dismissedAlerts?: string[];
  /** Panels this user minimized, by place (for example the flow diagram on New run: "flow:newrun"). */
  collapsed?: Record<string, boolean>;
  /** Diagram sizes this user picked, by place: "small", "medium", "large", "full", or a slider width in pixels ("1080"). */
  sizes?: Record<string, string>;
  /** 1.3.116: the visualization style this user picked per panel (shared/vizStyles.ts VIZ_PANELS). */
  vizStyle?: Record<string, string>;
  /** When this user last opened Ask Billy (epoch ms), for "What happened since". */
  billySeenAt?: number;
  /** Easy (the default) picks chunk sizes and run settings for you; Expert shows every control. */
  mode?: 'easy' | 'expert';
  /** 1.3.117: New run sections switched away from `mode`, by section (shared/sectionModes.ts). */
  sectionModes?: Partial<Record<SectionId, 'easy' | 'expert'>>;
}

/** Whether the welcome page opens by itself: at every start until the user chooses Don't show again. */
export function showWelcomeOnStart(prefs: UserPrefs, path: string): boolean {
  return path === '/' && prefs.welcomeAtStart !== false;
}

/**
 * Where the app opens: Welcome until the user chooses Don't show again, New run after that. Only when
 * the app opened on its default page (/) and the user is still there, so a link straight into a page,
 * or a click made before the preferences arrived, is never undone.
 */
export function startRedirect(prefs: UserPrefs | undefined, startPath: string, currentPath: string): '/welcome' | '/runs/new' | undefined {
  if (startPath !== '/' || currentPath !== startPath) return undefined;
  return prefs && showWelcomeOnStart(prefs, startPath) ? '/welcome' : '/runs/new';
}

export class RunStore {
  readonly kv: KvStore;
  constructor(kv: KvStore) {
    this.kv = kv;
  }

  // Reads within a few seconds share one request (start-up, StrictMode, the assistant's tool calls).
  private settingsRead?: { at: number; value: Promise<Settings> };
  static readonly SETTINGS_TTL_MS = 5000;

  settings(): Promise<Settings> {
    const now = Date.now();
    if (this.settingsRead && now - this.settingsRead.at < RunStore.SETTINGS_TTL_MS) return this.settingsRead.value.then((s) => ({ ...s }));
    const value = this.kv.get<Partial<Settings>>('settings').then((v) => ({ ...DEFAULT_SETTINGS, ...v }));
    const read = { at: now, value };
    this.settingsRead = read;
    value.catch(() => { if (this.settingsRead === read) this.settingsRead = undefined; });
    return value.then((s) => ({ ...s }));
  }

  async saveSettings(s: Settings): Promise<void> {
    this.settingsRead = undefined;
    await this.kv.put('settings', s);
    this.settingsRead = undefined;
  }

  /** One user's own preferences (for example, whether the tour has been dismissed). */
  // One read of a user's prefs is shared for PREFS_TTL_MS (a page asks from several places at once);
  // a failed read is never cached, and a save replaces it. Throws when the prefs can't be read, so
  // callers never save over prefs they couldn't read.
  static readonly PREFS_TTL_MS = 5000;
  private prefsRead = new Map<string, { at: number; value: Promise<UserPrefs> }>();

  userPrefs(user: string): Promise<UserPrefs> {
    const now = Date.now();
    const hit = this.prefsRead.get(user);
    if (hit && now - hit.at < RunStore.PREFS_TTL_MS) return hit.value.then((p) => structuredClone(p));
    const value = this.kv.get<UserPrefs>(prefsKey(user)).then((p) => p ?? {});
    const read = { at: now, value };
    this.prefsRead.set(user, read);
    value.catch(() => { if (this.prefsRead.get(user) === read) this.prefsRead.delete(user); });
    return value.then((p) => structuredClone(p));
  }

  async saveUserPrefs(user: string, prefs: UserPrefs): Promise<void> {
    this.prefsRead.delete(user);
    await this.kv.put(prefsKey(user), prefs);
    this.prefsRead.set(user, { at: Date.now(), value: Promise.resolve(structuredClone(prefs)) });
  }

  /** The run, migrated to the current schema (shared/migrate.ts). */
  async getRun(id: string): Promise<Run | undefined> {
    const raw = await this.readRunDoc(id);
    return raw && migrateRun(raw).doc;
  }

  /** Last stored generation of a split run, so the next save can delete its parts. */
  private readonly runParts = new Map<string, { gen: string; parts: number }>();

  /** Reads `runs/doc/<id>`: plain JSON, or packed and possibly split (shared/runDoc.ts). */
  private async readRunDoc(id: string, again = true): Promise<Run | undefined> {
    const head = await this.kv.get<unknown>(`runs/doc/${id}`);
    if (!isPacked(head)) return head as Run | undefined;
    const rest: string[] = [];
    if (head.parts > 1 && head.gen) {
      for (let n = 1; n < head.parts; n++) {
        const part = await this.kv.get<string>(partKey(id, head.gen, n));
        // A save replaced this generation while we read it: read the new one.
        if (typeof part !== 'string') {
          if (again) return this.readRunDoc(id, false);
          throw new ApiError(500, `Run "${id}" is stored in parts and part ${n} is missing.`);
        }
        rest.push(part);
      }
      this.runParts.set(id, { gen: head.gen, parts: head.parts });
    } else this.runParts.delete(id);
    return unpackDoc<Run>(head, rest);
  }

  /**
   * Writes `runs/doc/<id>`. A run too big for one value (Cribl's 100 KiB) is gzipped, and split
   * when still too big: new parts first, then the envelope, then the old generation's parts.
   */
  async putRunDoc(run: Run): Promise<void> {
    const prev = this.runParts.get(run.id);
    const gen = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const { head, parts } = packDoc(run, gen);
    for (const [i, part] of parts.entries()) await this.kv.put(partKey(run.id, gen, i + 1), part);
    await this.kv.put(`runs/doc/${run.id}`, head);
    if (parts.length) this.runParts.set(run.id, { gen, parts: parts.length + 1 });
    else this.runParts.delete(run.id);
    if (prev && prev.gen !== gen) {
      for (let n = 1; n < prev.parts; n++) await this.kv.delete(partKey(run.id, prev.gen, n)).catch(() => undefined);
    }
  }

  /**
   * Writes the run, its summary, and its active marker. The marker is only rewritten when it
   * changes (`wasActive`), which keeps a backend tick's API calls down.
   * Pass `engineChanged` when a run moves between engines, to clear the old engine's marker.
   */
  async saveRun(run: Run, opts: { wasActive?: boolean; engineChanged?: boolean } = {}): Promise<void> {
    // Order matters if a write fails part-way: a run that needs the engine gets its marker first,
    // so it is never left active with no marker (stuck); an idle run loses its marker last, so a
    // leftover marker only costs a check (driveRun removes it).
    const active = needsEngine(run);
    const markerChange = opts.wasActive === undefined || opts.wasActive !== active || !!opts.engineChanged;
    if (markerChange && active) await this.kv.put(`active/${run.engine}/${run.id}`, run.updatedAt);
    await this.putRunDoc(run);
    await this.kv.put(`runs/sum/${run.id}`, summarize(run));
    if (markerChange && !active) await this.kv.delete(`active/${run.engine}/${run.id}`);
    // A pending late recount: a wake-up marker the backend's schedule check already lists.
    if (run.lateCheck?.state === 'pending' && run.engine === 'backend' && !active) {
      await this.kv.put(nextKey(lateWakeId(run.id), Math.ceil(run.lateCheck.dueAt / 1000)), run.lateCheck.dueAt);
    }
    if (opts.engineChanged) {
      const other: EngineKind = run.engine === 'backend' ? 'browser' : 'backend';
      await this.kv.delete(`active/${other}/${run.id}`);
    }
    // 1.3.110: the time range an ended run wrote into each dataset (shared/lineage.ts). Best effort:
    // a failed write never fails the save, and an unchanged record is not written again.
    await this.saveLineage(run).catch(() => undefined);
  }

  private readonly lineageWritten = new Map<string, string>();

  /** Writes the run's lineage records (one per dataset it wrote); nothing while it is still going. */
  async saveLineage(run: Run): Promise<void> {
    for (const e of lineageEntries(run)) {
      const key = lineageKey(e.datasetId, e.runId);
      const json = JSON.stringify(e);
      if (this.lineageWritten.get(key) === json) continue;
      await this.kv.put(key, e);
      this.lineageWritten.set(key, json);
    }
  }

  /** Every lineage record of a dataset, newest first. Kept after the runs are deleted. */
  async lineage(datasetId: string): Promise<LineageEntry[]> {
    const keys = await this.kv.keys(lineagePrefix(datasetId));
    const out: LineageEntry[] = [];
    for (const k of keys.slice(0, 200)) {
      const e = await this.kv.get<LineageEntry>(k).catch(() => undefined);
      if (e && e.datasetId === datasetId) out.push(e);
    }
    return out.sort((a, b) => b.finishedAt - a.finishedAt);
  }

  /** Forgets one run's record for a dataset (New run's Forget). */
  async deleteLineage(datasetId: string, runId: string): Promise<void> {
    await this.kv.delete(lineageKey(datasetId, runId));
    this.lineageWritten.delete(lineageKey(datasetId, runId));
  }

  async activeRunIds(engine: EngineKind): Promise<string[]> {
    const prefix = `active/${engine}/`;
    return (await this.kv.keys(prefix)).map((k) => k.slice(prefix.length)).filter(Boolean);
  }

  /** Names of active runs (either engine) other than `exceptRunId` whose Stream setup uses this Route. */
  async runsUsingRoute(routeId: string, exceptRunId: string): Promise<string[]> {
    const ids = [...new Set([...(await this.activeRunIds('browser')), ...(await this.activeRunIds('backend'))])].filter((id) => id !== exceptRunId);
    const names: string[] = [];
    for (const id of ids) {
      const r = await this.getRun(id);
      if (r && needsEngine(r) && (r.streamSetup ?? []).some((s) => s.routeId === routeId)) names.push(r.config.name);
    }
    return names;
  }

  async summaries(): Promise<RunSummary[]> {
    const keys = await this.kv.keys('runs/sum/');
    const out: RunSummary[] = [];
    const queue = [...keys];
    await Promise.all(
      Array.from({ length: Math.min(8, queue.length) }, async () => {
        for (let k = queue.shift(); k; k = queue.shift()) {
          const s = await this.kv.get<RunSummary>(k).catch(() => undefined);
          if (s) out.push(s);
        }
      }),
    );
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * Deletes a run. 1.3.111: first keeps a copy in the run archive (Settings > Run archive; shared/archive.ts),
   * unless `archive` is false (runs a schedule or continuous copy prunes). When the copy can't be written,
   * nothing is deleted; a run whose document can't be read is deleted without one.
   */
  async deleteRun(id: string, opts: { archive?: boolean; by?: string; now?: number } = {}): Promise<{ archived: boolean }> {
    let archived = false;
    if (opts.archive !== false) {
      const cfg = archiveSettings(await this.settings().catch(() => ({})));
      const run = cfg.enabled ? await this.getRun(id).catch(() => undefined) : undefined;
      if (run) {
        try {
          await this.archiveRun(run, { by: opts.by, why: 'deleted', now: opts.now });
        } catch (e) {
          throw new Error(`Could not keep a copy of "${run.config.name}" in the run archive (${errMsg(e)}), so it was not deleted. Try again, or turn the archive off in Settings > Run archive.`);
        }
        archived = true;
        await this.pruneArchive(opts.now ?? Date.now(), cfg).catch(() => 0);
      }
    }
    await this.removeRun(id);
    return { archived };
  }

  private async removeRun(id: string): Promise<void> {
    for (const c of await this.kv.keys(`cmd/${id}/`)) await this.kv.delete(c);
    for (const k of await this.kv.keys(`${ALERT_LEDGER_PREFIX}${id}/`).catch(() => [] as string[])) await this.kv.delete(k).catch(() => undefined);
    await this.kv.delete(`${SAVE_ERROR_PREFIX}${id}`).catch(() => undefined);
    await this.kv.delete(`active/backend/${id}`);
    await this.kv.delete(`active/browser/${id}`);
    await this.kv.delete(`runs/sum/${id}`);
    await this.kv.delete(`runs/doc/${id}`);
    for (const k of await this.kv.keys(partPrefix(id)).catch(() => [] as string[])) await this.kv.delete(k).catch(() => undefined);
    this.runParts.delete(id);
    await this.kv.delete(`diag/${id}`);
  }

  // ---- Run archive (1.3.111, shared/archive.ts) ----

  /** Keeps a copy of the run: the whole document, packed as runs are, and a row for the list. */
  async archiveRun(run: Run, p: { by?: string; why?: ArchivedRun['why']; now?: number } = {}): Promise<void> {
    const now = p.now ?? Date.now();
    const gen = `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const { head, parts } = packDoc(run, gen);
    const old = await this.kv.keys(archivePartPrefix(run.id)).catch(() => [] as string[]);
    for (const [i, part] of parts.entries()) await this.kv.put(archivePartKey(run.id, gen, i + 1), part);
    await this.kv.put(`${ARCHIVE_DOC}${run.id}`, head);
    await this.kv.put(`${ARCHIVE_SUM}${run.id}`, archiveRow(summarize(run), { at: now, by: p.by, why: p.why ?? 'deleted', chunks: run.chunks.length }));
    for (const k of old) if (!k.startsWith(`${archivePartPrefix(run.id)}${gen}/`)) await this.kv.delete(k).catch(() => undefined);
  }

  /** The archive's rows, newest first. */
  async archived(): Promise<ArchivedRun[]> {
    const keys = await this.kv.keys(ARCHIVE_SUM);
    const out: ArchivedRun[] = [];
    const queue = [...keys];
    await Promise.all(
      Array.from({ length: Math.min(8, queue.length) }, async () => {
        for (let k = queue.shift(); k; k = queue.shift()) {
          const r = await this.kv.get<ArchivedRun>(k).catch(() => undefined);
          if (r?.id) out.push(r);
        }
      }),
    );
    return out.sort((a, b) => b.archivedAt - a.archivedAt);
  }

  /** An archived run's whole document. */
  async getArchived(id: string): Promise<Run | undefined> {
    const head = await this.kv.get<unknown>(`${ARCHIVE_DOC}${id}`);
    if (!head) return undefined;
    if (!isPacked(head)) return migrateRun(head as Run).doc;
    const rest: string[] = [];
    if (head.parts > 1 && head.gen) {
      for (let n = 1; n < head.parts; n++) {
        const part = await this.kv.get<string>(archivePartKey(id, head.gen, n));
        if (typeof part !== 'string') throw new ApiError(500, `Archived run "${id}" is stored in parts and part ${n} is missing.`);
        rest.push(part);
      }
    }
    return migrateRun(unpackDoc<Run>(head, rest)).doc;
  }

  async deleteArchived(id: string): Promise<void> {
    await this.kv.delete(`${ARCHIVE_SUM}${id}`);
    await this.kv.delete(`${ARCHIVE_DOC}${id}`);
    for (const k of await this.kv.keys(archivePartPrefix(id)).catch(() => [] as string[])) await this.kv.delete(k).catch(() => undefined);
  }

  /** Drops archived runs past the limits (Settings > Run archive). Returns how many. */
  async pruneArchive(now = Date.now(), cfg?: ArchiveSettings): Promise<number> {
    const c = cfg ?? archiveSettings(await this.settings());
    const ids = prunable(await this.archived(), now, c);
    for (const id of ids) await this.deleteArchived(id);
    return ids.length;
  }

  /** Puts an archived run back on the Runs page, ended and needing no engine (restoredRun), and takes it out of the archive. */
  async restoreArchived(id: string, p: { by?: string; now?: number } = {}): Promise<Run> {
    const run = await this.getArchived(id);
    if (!run) throw new Error('That run is no longer in the archive.');
    if (await this.kv.get(`runs/sum/${id}`)) throw new Error(`"${run.config.name}" is already on the Runs page.`);
    const back = restoredRun(run, p.now ?? Date.now(), p.by);
    await this.saveRun(back, { wasActive: false });
    await this.deleteArchived(id);
    return back;
  }

  /** The latest Diagnose slowness result for a run (shared/flow.ts). */
  async diagnosis(runId: string): Promise<Diagnosis | undefined> {
    return this.kv.get<Diagnosis>(`diag/${runId}`);
  }

  saveDiagnosis(d: Diagnosis): Promise<void> {
    return this.kv.put(`diag/${d.runId}`, d);
  }

  /** Remembers a search the user started in the app, so it can be found again after leaving. */
  async trackJob(job: TrackedJob): Promise<void> {
    await this.kv.put(`jobs/${job.id}`, job);
  }

  async trackedJobs(): Promise<TrackedJob[]> {
    const keys = await this.kv.keys('jobs/');
    const jobs = await Promise.all(keys.map((k) => this.kv.get<TrackedJob>(k).catch(() => undefined)));
    return jobs.filter((j): j is TrackedJob => !!j?.id).sort((a, b) => b.at - a.at);
  }

  async untrackJob(id: string): Promise<void> {
    await this.kv.delete(`jobs/${id}`);
  }

  async queueCommand(cmd: Command): Promise<void> {
    await this.kv.put(`cmd/${cmd.runId}/${cmd.id}`, cmd);
  }

  /**
   * Reads queued commands, oldest first, without removing them. Remove them with `ackCommands`
   * once the run they changed is saved; `appliedCommands` stops one being applied twice.
   * A command that could not be read stays queued for the next pass.
   */
  async peekCommands(runId: string): Promise<{ commands: Command[]; keys: string[] }> {
    const keys = await this.kv.keys(`cmd/${runId}/`);
    const read: { c: Command; k: string }[] = [];
    for (const k of keys) {
      try {
        const c = await this.kv.get<Command>(k);
        if (c) read.push({ c, k });
        else read.push({ c: undefined as never, k }); // gone or empty: safe to remove
      } catch {
        /* read failed: leave it for the next pass */
      }
    }
    const ok = read.filter((r) => r.c);
    return { commands: ok.map((r) => r.c).sort((a, b) => a.at - b.at), keys: read.map((r) => r.k) };
  }

  /**
   * The alert ledger, kept apart from the run so it holds even when the run can't be saved:
   * `alertsent/<runId>/<key>/<ms>` (`:` in the key becomes `_`: KV keys allow only KV_KEY characters), written before an alert is sent. One list and one write.
   */
  async claimAlert(runId: string, key: string, at: number, max: number, windowMs = 3_600_000): Promise<'new' | 'seen' | 'cap'> {
    const prefix = `${ALERT_LEDGER_PREFIX}${runId}/`;
    const keys = await this.kv.keys(prefix);
    const safe = kvSafe(key);
    if (keys.some((k) => k.slice(prefix.length).replace(/\/\d+$/, '') === safe)) return 'seen';
    const recent = keys.filter((k) => at - Number(k.match(/\/(\d+)$/)?.[1] ?? 0) < windowMs).length;
    if (recent >= max) return 'cap';
    await this.kv.put(`${prefix}${safe}/${at}`, { at });
    return 'new';
  }

  async ackCommands(keys: string[]): Promise<void> {
    for (const k of keys) await this.kv.delete(k).catch(() => undefined);
  }

  /** Reads and removes queued commands, oldest first. */
  async takeCommands(runId: string): Promise<Command[]> {
    const { commands, keys } = await this.peekCommands(runId);
    await this.ackCommands(keys);
    return commands;
  }

  // ---- Audit log (shared/audit.ts) ----

  saveAudit(e: AuditEntry): Promise<void> {
    return this.kv.put(`audit/${e.id}`, e);
  }

  async audit(): Promise<AuditEntry[]> {
    const keys = await this.kv.keys('audit/');
    const all = await Promise.all(keys.map((k) => this.kv.get<AuditEntry>(k).catch(() => undefined)));
    return all.filter((e): e is AuditEntry => !!e?.id).sort((a, b) => b.at - a.at);
  }

  // ---- Schedules (see shared/schedules.ts) ----

  getSchedule(id: string): Promise<Schedule | undefined> {
    return this.kv.get<Schedule>(`schedules/doc/${id}`);
  }

  async schedules(): Promise<Schedule[]> {
    const keys = await this.kv.keys('schedules/doc/');
    const all = await Promise.all(keys.map((k) => this.kv.get<Schedule>(k).catch(() => undefined)));
    return all.filter((s): s is Schedule => !!s?.id).sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Saves a schedule and moves its "next" marker, which is what the engine tick lists. */
  async saveSchedule(s: Schedule, previous?: Pick<Schedule, 'nextAt' | 'enabled'>): Promise<void> {
    // New marker first, old one last: a failure part-way leaves an extra marker (the tick sees it
    // is stale and drops it), never a schedule with no marker that silently stops firing.
    const was = previous?.enabled && previous.nextAt !== undefined ? nextKey(s.id, previous.nextAt) : undefined;
    const now = s.enabled && s.nextAt !== undefined ? nextKey(s.id, s.nextAt) : undefined;
    if (now && now !== was) await this.kv.put(now, s.nextAt);
    await this.kv.put(`schedules/doc/${s.id}`, s);
    if (was && was !== now) await this.kv.delete(was);
  }

  /** Makes sure an enabled schedule has the marker for its next start (repairs a lost marker). */
  async ensureScheduleMarker(s: Schedule): Promise<void> {
    if (s.enabled && s.nextAt !== undefined) await this.kv.put(nextKey(s.id, s.nextAt), s.nextAt);
  }

  async templates(): Promise<RunTemplate[]> {
    const keys = await this.kv.keys('templates/');
    const all = await Promise.all(keys.map((k) => this.kv.get<RunTemplate>(k).catch(() => undefined)));
    return all.filter((t): t is RunTemplate => !!t?.id).sort((a, b) => a.name.localeCompare(b.name));
  }

  getTemplate(id: string): Promise<RunTemplate | undefined> {
    return this.kv.get<RunTemplate>(`templates/${id}`);
  }

  async saveTemplate(t: RunTemplate): Promise<void> {
    await this.kv.put(`templates/${t.id}`, t);
  }

  async deleteTemplate(id: string): Promise<void> {
    await this.kv.delete(`templates/${id}`);
  }

  async deleteSchedule(id: string): Promise<void> {
    for (const k of await this.kv.keys(`schedules/next/${id}/`)) await this.kv.delete(k);
    await this.kv.delete(`schedules/doc/${id}`);
  }

  /** Schedules whose next start is at or before `now` (epoch seconds), oldest first. One KV call. */
  async dueSchedules(now: number): Promise<{ id: string; at: number; key: string }[]> {
    return (await this.kv.keys('schedules/next/'))
      .map((key) => ({ key, ...parseNextKey(key) }))
      .filter((d): d is { key: string; id: string; at: number } => d.id !== undefined && d.at !== undefined && d.at <= now)
      .sort((a, b) => a.at - b.at);
  }

  /**
   * Best-effort lease. The KV store has no compare-and-set, so this writes, then reads back to
   * confirm. Two engines racing in the same ~100 ms can both win; the engine step is written to
   * tolerate that (idempotent state transitions, launch intents) rather than relying on the lease.
   */
  async acquireLease(name: string, holder: string, ttlMs: number, now = Date.now()): Promise<boolean> {
    const key = `lease/${name}`;
    const cur = await this.kv.get<{ holder: string; until: number }>(key).catch(() => undefined);
    if (cur && cur.until > now && cur.holder !== holder) return false;
    await this.kv.put(key, { holder, until: now + ttlMs });
    const check = await this.kv.get<{ holder: string }>(key).catch(() => undefined);
    return check?.holder === holder;
  }

  /**
   * Gives the lease up. `held` (1.3.58): the caller knows it still holds it (it ran well inside the
   * TTL), so one delete is enough and saves a read of the call budget.
   */
  async releaseLease(name: string, holder: string, held = false): Promise<void> {
    const key = `lease/${name}`;
    if (!held) {
      const cur = await this.kv.get<{ holder: string }>(key).catch(() => undefined);
      if (cur?.holder !== holder) return;
    }
    await this.kv.delete(key);
  }
}
