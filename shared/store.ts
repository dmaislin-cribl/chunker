// App KV store layout. Each run gets its own keys so the browser and the backend never rewrite one
// shared array (the original app kept every run in a single `runs/history` value).
//
//   settings                         Settings
//   runs/doc/<runId>                 Run (full document; written only by whoever holds the lease)
//   runs/sum/<runId>                 RunSummary (small; for the Runs list)
//   active/<engine>/<runId>          marker: run still needs an engine (removed when it finishes)
//   cmd/<runId>/<commandId>          Command queued by the UI, consumed by the engine
//   lease/<name>                     { holder, until } — one engine pass at a time; lease/stream/<group> for Routing table writes
//   health/engine                    EngineHealth (shared/app/health.ts), written by ticks that drove a run
//   jobs/<jobId>                     TrackedJob: a search started from a query panel or the job viewer
//   prefs/<user>                     UserPrefs
//   diag/<runId>                     Diagnosis: the latest Diagnose slowness result for the run
//   schedules/doc/<id>               Schedule
//   schedules/next/<id>/<epoch s>    marker: the schedule's next start (listed by every engine tick)
//   templates/<id>                   RunTemplate (shared/schedule/templates.ts)
//   archive/sum/<runId>              ArchivedRun: a deleted run's row (shared/run/archive.ts, 1.3.111)
//   archive/doc/<runId>, archive/part/<runId>/<gen>/<n>   the deleted run's document, packed as runs/doc

import { ARCHIVE_DOC, ARCHIVE_SUM, archivePartPrefix, archiveRow, archiveSettings, prunable, restoredRun, type ArchiveSettings, type ArchivedRun } from './run/archive.js';
import { lineageEntries, lineageKey, lineagePrefix, lineageSegment, type LineageEntry } from './run/lineage.js';
import { changeLines, CONFIG_HISTORY_DAYS, CONFIG_HISTORY_KEEP, CONFIG_HISTORY_PREFIX, editable, keepable, type DatasetConfigVersion, type Rec } from './sources/datasetConfig.js';
import { partPrefix } from './run/runDoc.js';
import { PackedDocs } from './store/packedDocs.js';
import { CommandQueue } from './store/commandQueue.js';
import type { Diagnosis } from './app/flow.js';
import { errMsg } from './text.js';
import type { AuditEntry } from './run/audit.js';
import { migrateRun } from './run/migrate.js';
import type { RunTemplate } from './schedule/templates.js';
import { nextKey, parseNextKey, type Schedule } from './schedule/schedules.js';
import {
  DEFAULT_SETTINGS,
  type Command,
  type EngineKind,
  type Run,
  type RunSummary,
  type Settings,
} from './types.js';
import { quiet } from './app/bestEffort.js';
export * from './store/kv.js';
export * from './store/summary.js';
export * from './store/prefs.js';
import { KvStore, pruneOld, ALERT_LEDGER_PREFIX, ALERT_GROUP_PREFIX, ALERT_FLOOD_PREFIX, ALERT_FLOOD_NOTICE_PREFIX, SAVE_ERROR_PREFIX, kvSafe } from './store/kv.js';
import { summarize, needsEngine, lateWakeId } from './store/summary.js';
import { prefsKey, type TrackedJob, type UserPrefs } from './store/prefs.js';

/** KV prefix of a dataset's kept settings; ids with other characters are encoded (KV keys take only [A-Za-z0-9/_.-]). */
export const datasetConfigPrefix = (datasetId: string): string => `${CONFIG_HISTORY_PREFIX}${lineageSegment(datasetId)}/`;

export class RunStore {
  readonly kv: KvStore;
  /** 1.3.146: run documents (runs/doc, runs/part), archived ones (archive/doc, archive/part) and the command queue. */
  private readonly runDocs: PackedDocs<Run>;
  private readonly archiveDocs: PackedDocs<Run>;
  private readonly commands: CommandQueue<Command>;
  constructor(kv: KvStore) {
    this.kv = kv;
    this.runDocs = new PackedDocs<Run>(kv, { doc: (id) => `runs/doc/${id}`, parts: partPrefix }, 'Run', 'tracked');
    this.archiveDocs = new PackedDocs<Run>(kv, { doc: (id) => `${ARCHIVE_DOC}${id}`, parts: archivePartPrefix }, 'Archived run', 'list');
    this.commands = new CommandQueue<Command>(kv, (runId) => `cmd/${runId}/`, 'store');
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

  /** The run, migrated to the current schema (shared/run/migrate.ts). */
  async getRun(id: string): Promise<Run | undefined> {
    const raw = await this.readRunDoc(id);
    return raw && migrateRun(raw).doc;
  }

  /** Reads `runs/doc/<id>`: plain JSON, or packed and possibly split (shared/run/runDoc.ts, shared/store/packedDocs.ts). */
  private readRunDoc(id: string): Promise<Run | undefined> {
    return this.runDocs.read(id);
  }

  /**
   * Writes `runs/doc/<id>`. A run too big for one value (Cribl's 100 KiB) is gzipped, and split
   * when still too big: new parts first, then the envelope, then the old generation's parts.
   */
  putRunDoc(run: Run): Promise<void> {
    return this.runDocs.write(run.id, run);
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
    // 1.3.110: the time range an ended run wrote into each dataset (shared/run/lineage.ts). Best effort:
    // a failed write never fails the save, and an unchanged record is not written again.
    await this.saveLineage(run).catch(quiet('store'));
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
      const e = await this.kv.get<LineageEntry>(k).catch(quiet('store'));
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

  /** 1.3.152: active runs (other than `exceptRunId`) that send to Destination `outputId` in `group`: a Stream Replay
   * landing (`collect.output`) or a routed setup. Routes alone don't show the landing, which goes through the Collector. */
  async runsUsingOutput(group: string, outputId: string, exceptRunId: string): Promise<string[]> {
    const ids = [...new Set([...(await this.activeRunIds('browser')), ...(await this.activeRunIds('backend'))])].filter((id) => id !== exceptRunId);
    const names: string[] = [];
    for (const id of ids) {
      const r = await this.getRun(id);
      if (!r || !needsEngine(r)) continue;
      const c = r.config.collect;
      const landing = c?.group === group && c.output === outputId;
      const routed = (r.streamSetup ?? []).some((s) => s.group === group && s.cleanup !== 'completed' && (s.outputs.includes(outputId) || s.createdOutputs?.includes(outputId)));
      if (landing || routed) names.push(r.config.name);
    }
    return names;
  }

  async summaries(): Promise<RunSummary[]> {
    const scanned = await this.kv.scan<RunSummary>('runs/sum/').catch(quiet('store'));
    if (scanned) return scanned.map((x) => x.value).filter((v): v is RunSummary => !!v && typeof v === 'object' && typeof v.createdAt === 'number').sort((a, b) => b.createdAt - a.createdAt);
    const keys = await this.kv.keys('runs/sum/');
    const out: RunSummary[] = [];
    const queue = [...keys];
    await Promise.all(
      Array.from({ length: Math.min(8, queue.length) }, async () => {
        for (let k = queue.shift(); k; k = queue.shift()) {
          const s = await this.kv.get<RunSummary>(k).catch(quiet('store'));
          if (s) out.push(s);
        }
      }),
    );
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * Deletes a run. 1.3.111: first keeps a copy in the run archive (Settings > Run archive; shared/run/archive.ts),
   * unless `archive` is false (runs a schedule or continuous copy prunes). When the copy can't be written,
   * nothing is deleted; a run whose document can't be read is deleted without one.
   */
  async deleteRun(id: string, opts: { archive?: boolean; by?: string; now?: number } = {}): Promise<{ archived: boolean }> {
    let archived = false;
    if (opts.archive !== false) {
      const cfg = archiveSettings(await this.settings().catch(quiet('store', ({}))));
      const run = cfg.enabled ? await this.getRun(id).catch(quiet('store')) : undefined;
      if (run) {
        try {
          await this.archiveRun(run, { by: opts.by, why: 'deleted', now: opts.now });
        } catch (e) {
          throw new Error(`Could not keep a copy of "${run.config.name}" in the run archive (${errMsg(e)}), so it was not deleted. Try again, or turn the archive off in Settings > Run archive.`);
        }
        archived = true;
        await this.pruneArchive(opts.now ?? Date.now(), cfg).catch(quiet('store', 0));
      }
    }
    await this.removeRun(id);
    return { archived };
  }

  private async removeRun(id: string): Promise<void> {
    await this.commands.clear(id, true);
    for (const k of await this.kv.keys(`${ALERT_LEDGER_PREFIX}${id}/`).catch(quiet('store', [] as string[]))) await this.kv.delete(k).catch(quiet('store'));
    await this.kv.delete(`${SAVE_ERROR_PREFIX}${id}`).catch(quiet('store'));
    await this.kv.delete(`active/backend/${id}`);
    await this.kv.delete(`active/browser/${id}`);
    await this.kv.delete(`runs/sum/${id}`);
    await this.runDocs.remove(id);
    await this.kv.delete(`diag/${id}`);
  }

  // ---- Run archive (1.3.111, shared/run/archive.ts) ----

  /** Keeps a copy of the run: the whole document, packed as runs are, and a row for the list. */
  async archiveRun(run: Run, p: { by?: string; why?: ArchivedRun['why']; now?: number } = {}): Promise<void> {
    const now = p.now ?? Date.now();
    await this.archiveDocs.write(run.id, run, now);
    await this.kv.put(`${ARCHIVE_SUM}${run.id}`, archiveRow(summarize(run), { at: now, by: p.by, why: p.why ?? 'deleted', chunks: run.chunks.length }));
  }

  /** The archive's rows, newest first. */
  async archived(): Promise<ArchivedRun[]> {
    const keys = await this.kv.keys(ARCHIVE_SUM);
    const out: ArchivedRun[] = [];
    const queue = [...keys];
    await Promise.all(
      Array.from({ length: Math.min(8, queue.length) }, async () => {
        for (let k = queue.shift(); k; k = queue.shift()) {
          const r = await this.kv.get<ArchivedRun>(k).catch(quiet('store'));
          if (r?.id) out.push(r);
        }
      }),
    );
    return out.sort((a, b) => b.archivedAt - a.archivedAt);
  }

  /** An archived run's whole document. */
  async getArchived(id: string): Promise<Run | undefined> {
    const doc = await this.archiveDocs.read(id);
    return doc ? migrateRun(doc).doc : undefined;
  }

  async deleteArchived(id: string): Promise<void> {
    await this.kv.delete(`${ARCHIVE_SUM}${id}`);
    await this.archiveDocs.remove(id);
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

  // ---- Dataset settings history (1.3.153, Put back) -----------------------------------------------

  /**
   * Keeps a dataset's settings as they were before a save, at `dsconfig/<id>/<ms>`, then prunes to the
   * newest CONFIG_HISTORY_KEEP within CONFIG_HISTORY_DAYS. A record that may hold a credential (or is
   * too big for one KV value) is never kept: only what changed is.
   */
  async keepDatasetConfig(datasetId: string, before: Rec, after: Rec, p: { by?: string; via?: DatasetConfigVersion['via']; now?: number } = {}): Promise<DatasetConfigVersion> {
    const now = p.now ?? Date.now();
    const record = editable(before);
    const ok = keepable(record);
    const v: DatasetConfigVersion = {
      datasetId, at: now, changes: changeLines(before, after),
      ...(p.by ? { by: p.by } : {}), ...(p.via ? { via: p.via } : {}),
      ...(ok.ok ? { record } : { notKept: ok.why }),
    };
    const key = `${datasetConfigPrefix(datasetId)}${now}`;
    try {
      await this.kv.put(key, v);
    } catch (e) {
      if (!v.record) throw e;
      delete v.record;
      v.notKept = `It was too big to keep (${errMsg(e)}), so the app keeps only what changed.`;
      await this.kv.put(key, v);
    }
    await this.pruneDatasetConfigs(datasetId, now);
    return v;
  }

  /** A dataset's kept earlier settings, newest first. */
  async datasetConfigHistory(datasetId: string): Promise<Array<DatasetConfigVersion & { key: string }>> {
    const prefix = datasetConfigPrefix(datasetId);
    const keys = (await this.kv.keys(prefix)).filter((k) => /^\d+$/.test(k.slice(prefix.length)));
    const out: Array<DatasetConfigVersion & { key: string }> = [];
    for (const k of keys.sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length))).slice(0, CONFIG_HISTORY_KEEP * 2)) {
      const v = await this.kv.get<DatasetConfigVersion>(k).catch(quiet('store'));
      if (v && v.datasetId === datasetId) out.push({ ...v, key: k });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  /** Drops kept settings beyond the newest CONFIG_HISTORY_KEEP or older than CONFIG_HISTORY_DAYS. */
  async pruneDatasetConfigs(datasetId: string, now = Date.now()): Promise<number> {
    const prefix = datasetConfigPrefix(datasetId);
    const keys = (await this.kv.keys(prefix)).filter((k) => /^\d+$/.test(k.slice(prefix.length)));
    const ms = (k: string) => Number(k.slice(prefix.length));
    const sorted = keys.sort((a, b) => ms(b) - ms(a));
    const old = now - CONFIG_HISTORY_DAYS * 86_400_000;
    const gone = sorted.filter((k, i) => i >= CONFIG_HISTORY_KEEP || ms(k) < old);
    for (const k of gone) await this.kv.delete(k).catch(quiet('store'));
    return gone.length;
  }

  /** The latest Diagnose slowness result for a run (shared/app/flow.ts). */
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
    const jobs = await Promise.all(keys.map((k) => this.kv.get<TrackedJob>(k).catch(quiet('store'))));
    return jobs.filter((j): j is TrackedJob => !!j?.id).sort((a, b) => b.at - a.at);
  }

  async untrackJob(id: string): Promise<void> {
    await this.kv.delete(`jobs/${id}`);
  }

  async queueCommand(cmd: Command): Promise<void> {
    await this.commands.put(cmd.runId, cmd.id, cmd);
  }

  /**
   * Reads queued commands, oldest first, without removing them. Remove them with `ackCommands`
   * once the run they changed is saved; `appliedCommands` stops one being applied twice.
   * A command that could not be read stays queued for the next pass.
   */
  async peekCommands(runId: string): Promise<{ commands: Command[]; keys: string[] }> {
    const { commands, keys } = await this.commands.peek(runId);
    return { commands: commands.map((c) => c.command), keys };
  }


  /**
   * The alert ledger, kept apart from the run so it holds even when the run can't be saved:
   * `alertsent/<runId>/<key>/<ms>` (`:` in the key becomes `_`: KV keys allow only KV_KEY characters), written before an alert is sent. One list and one write.
   */
  async claimAlert(runId: string, key: string, at: number, max: number, windowMs = 3_600_000, group?: string): Promise<'new' | 'seen' | 'cap'> {
    const prefix = `${ALERT_LEDGER_PREFIX}${runId}/`;
    const keys = await this.kv.keys(prefix);
    const safe = kvSafe(key);
    if (keys.some((k) => k.slice(prefix.length).replace(/\/\d+$/, '') === safe)) return 'seen';
    const recent = keys.filter((k) => at - Number(k.match(/\/(\d+)$/)?.[1] ?? 0) < windowMs).length;
    if (recent >= max) return 'cap';
    // 1.3.134: a copy's or a schedule's runs share one limit, so a window every few minutes can't alert
    // every few minutes: count the group's alerts too (`alertgroup/<group>/<ms>_<run>`).
    let gkeys: string[] = [];
    const gprefix = group ? `${ALERT_GROUP_PREFIX}${kvSafe(group)}/` : '';
    if (group) {
      gkeys = await this.kv.keys(gprefix);
      const times = gkeys.map((k) => Number(k.slice(gprefix.length).split('_')[0]));
      if (times.filter((t) => at - t < windowMs).length >= max) return 'cap';
    }
    await this.kv.put(`${prefix}${safe}/${at}`, { at });
    if (group) {
      await this.kv.put(`${gprefix}${at}_${kvSafe(runId)}`, { at }).catch(quiet('store'));
      await pruneOld(this.kv, gkeys, gprefix, at, windowMs * 2);
    }
    return 'new';
  }

  /**
   * 1.3.134 The workspace's alert flood gate: every alert notification and System Message the app sends
   * (all runs, copies and schedules together) takes one slot of `max` in any `windowMs`
   * (`alertflood/<ms>_<rand>`). Full: nothing is taken, and `notice` is true the first time in that clock
   * window (`alertflood-notice/<window>`), so the caller posts one "holding back" message, never more.
   * No CAS in the KV store, so two engines at the same instant can overshoot by one each; never by more.
   */
  async claimFlood(at: number, max: number, windowMs = 3_600_000): Promise<{ ok: boolean; notice: boolean; count: number }> {
    const keys = await this.kv.keys(ALERT_FLOOD_PREFIX);
    const times = keys.map((k) => Number(k.slice(ALERT_FLOOD_PREFIX.length).split('_')[0]));
    const recent = times.filter((t) => at - t < windowMs).length;
    await pruneOld(this.kv, keys, ALERT_FLOOD_PREFIX, at, windowMs * 2);
    if (recent >= max) {
      const nk = `${ALERT_FLOOD_NOTICE_PREFIX}${Math.floor(at / windowMs)}`;
      const seen = await this.kv.get(nk).catch(quiet('store'));
      if (!seen) await this.kv.put(nk, { at, count: recent }).catch(quiet('store'));
      if (!seen) {
        const old = await this.kv.keys(ALERT_FLOOD_NOTICE_PREFIX).catch(quiet('store', [] as string[]));
        for (const k of old.filter((k) => k !== nk).slice(0, 5)) await this.kv.delete(k).catch(quiet('store'));
      }
      return { ok: false, notice: !seen, count: recent };
    }
    await this.kv.put(`${ALERT_FLOOD_PREFIX}${at}_${Math.random().toString(36).slice(2, 7)}`, { at });
    return { ok: true, notice: false, count: recent + 1 };
  }

  async ackCommands(keys: string[]): Promise<void> {
    await this.commands.ack(keys);
  }

  /** Reads and removes queued commands, oldest first. */
  async takeCommands(runId: string): Promise<Command[]> {
    const { commands, keys } = await this.peekCommands(runId);
    await this.ackCommands(keys);
    return commands;
  }

  // ---- Audit log (shared/run/audit.ts) ----

  saveAudit(e: AuditEntry): Promise<void> {
    return this.kv.put(`audit/${e.id}`, e);
  }

  async audit(): Promise<AuditEntry[]> {
    const keys = await this.kv.keys('audit/');
    const all = await Promise.all(keys.map((k) => this.kv.get<AuditEntry>(k).catch(quiet('store'))));
    return all.filter((e): e is AuditEntry => !!e?.id).sort((a, b) => b.at - a.at);
  }

  // ---- Schedules (see shared/schedule/schedules.ts) ----

  getSchedule(id: string): Promise<Schedule | undefined> {
    return this.kv.get<Schedule>(`schedules/doc/${id}`);
  }

  async schedules(): Promise<Schedule[]> {
    const keys = await this.kv.keys('schedules/doc/');
    const all = await Promise.all(keys.map((k) => this.kv.get<Schedule>(k).catch(quiet('store'))));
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
    const all = await Promise.all(keys.map((k) => this.kv.get<RunTemplate>(k).catch(quiet('store'))));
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
    const cur = await this.kv.get<{ holder: string; until: number }>(key).catch(quiet('store'));
    if (cur && cur.until > now && cur.holder !== holder) return false;
    await this.kv.put(key, { holder, until: now + ttlMs });
    const check = await this.kv.get<{ holder: string }>(key).catch(quiet('store'));
    return check?.holder === holder;
  }

  /**
   * Gives the lease up. `held` (1.3.58): the caller knows it still holds it (it ran well inside the
   * TTL), so one delete is enough and saves a read of the call budget.
   */
  async releaseLease(name: string, holder: string, held = false): Promise<void> {
    const key = `lease/${name}`;
    if (!held) {
      const cur = await this.kv.get<{ holder: string }>(key).catch(quiet('store'));
      if (cur?.holder !== holder) return;
    }
    await this.kv.delete(key);
  }
}
