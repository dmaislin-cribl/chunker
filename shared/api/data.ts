// Cribl REST client, part of shared/api.ts (1.3.109: split by area; CriblApi in shared/api.ts
// extends these in turn, so every method is still on CriblApi). Every path used here must be declared
// in config/policies.yml (policiesOnly / Strict mode).
import { isEdgeDataset } from '../sources/datasetKinds.js';
import type { UsageGroup } from '../sources/usageGroups.js';
import { cpusOf, type SearchLimits } from '../plan/searchCapacity.js';
import type { LakeLayout, LakeSearchVersion } from '../types.js';
import { APP_PREFIX, isAlertSearchId } from '../ids.js';
import { readProvider, type HttpProvider } from '../sources/httpProvider.js';
import type { StoredNotification, SystemMessage } from '../alerts/notify.js';
import { ApiError, SEARCH_GROUP, type LakeDataset, type LakehouseEngine, toEngine, type SearchDataset, DATASET_VIEW_TYPE, LAKEHOUSE_TYPES, MIGRATABLE_TYPES, toError } from './core.js';
import { CriblStream } from './stream.js';
import { quiet, noteQuiet } from '../app/bestEffort.js';
import { configHash, configProblems, forSave, isLakehouseRecord, typeOf, type Rec } from '../sources/datasetConfig.js';
import { editability } from '../sources/datasets.js';
import { rulesetWrites, SEARCH_APP_RULESETS, type RulesetWrite } from '../sources/searchRulesets.js';
import { assertAppId } from '../ids.js';
import { sameRuleset } from '../stream/breakers.js';

/** 1.3.153: Save stopped because the dataset changed in Cribl since the page read it. */
export class ChangedSinceError extends Error {
  readonly current: Rec;
  constructor(id: string, current: Rec) {
    super(`${id} changed in Cribl since you opened it. Reload to see its settings now, then make your change again.`);
    this.name = 'ChangedSinceError';
    this.current = current;
  }
}

const editCheck = (raw: Rec, what: string) => {
  const e = editability({ id: String(raw.id ?? ''), type: typeOf(raw) || undefined, provider: typeof raw.provider === 'string' ? raw.provider : undefined, lakehouse: isLakehouseRecord(raw) });
  if (!e.ok) throw new Error(`Refusing to ${what} ${String(raw.id)}: ${e.reason}`);
};

export class CriblData extends CriblStream {
  // ---- Notification targets and saved searches (run alerts, shared/alerts/notify.ts) --------------------

  /** Every notification target (all types; pickableTargets filters them). Empty when none exist. */
  async notificationTargets(): Promise<Array<{ id: string; type: string }>> {
    const res = await this.call('/notification-targets');
    if (res.status === 404) return [];
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items.filter((t) => t.id).map((t) => ({ id: String(t.id), type: String(t.type ?? '') }));
  }

  /** Creates a notification target. Throws when Cribl refuses it; 409 means the ID is taken. */
  async createNotificationTarget(body: Record<string, unknown>): Promise<void> {
    const res = await this.call('/notification-targets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409) throw new ApiError(409, `A notification target named ${String(body.id)} already exists.`);
    if (!res.ok) return toError(res);
  }

  /** A saved search, or undefined when it doesn't exist. Includes its notifications under
   * schedule.notifications.items. */
  async getSavedSearch(id: string): Promise<{ id: string; schedule?: { notifications?: { items?: StoredNotification[] } } } | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const body = await res.json();
    return (body?.items ?? [body])[0];
  }

  /** Ids of the saved searches in Search, optionally only those starting with a prefix. */
  async listSavedSearchIds(prefix = ''): Promise<string[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved`);
    if (!res.ok) return toError(res);
    const body = await res.json();
    return ((body?.items ?? []) as { id?: unknown }[]).map((s) => String(s.id ?? '')).filter((id) => id && id.startsWith(prefix));
  }

  /** Deletes one of the app's own alert saved searches (refuses any other id). Gone already is fine. */
  async deleteSavedSearch(id: string): Promise<void> {
    if (!isAlertSearchId(id)) throw new Error(`Refusing to delete saved search ${id}: the app deletes only its own alert searches (${APP_PREFIX}alert_…).`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  /** Creates a saved search. Returns false if it already existed. */
  async createSavedSearch(body: { id: string } & Record<string, unknown>): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409) return false;
    if (!res.ok) return toError(res);
    return true;
  }

  /** Adds a notification to a saved search. Returns false if one with that id already existed. */
  async createSavedSearchNotification(savedId: string, body: { id: string } & Record<string, unknown>): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved/${encodeURIComponent(savedId)}/notifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409) return false;
    if (!res.ok) return toError(res);
    return true;
  }

  /**
   * Sends Cribl's test message through a notification target, like Test Target in Cribl
   * (POST /notification-targets/:id/test). For email targets Cribl sends right away and answers
   * with the delivery error when it fails, so this is how to check a target can deliver.
   */
  async testNotificationTarget(id: string, testEmails: string): Promise<void> {
    const res = await this.call(`/notification-targets/${encodeURIComponent(id)}/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ testEmails }),
    });
    if (!res.ok) return toError(res);
  }

  /** Cribl System Message (the notification bell): POST /system/messages. */
  async postSystemMessage(msg: SystemMessage): Promise<void> {
    const res = await this.call('/system/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(msg),
    });
    if (!res.ok) return toError(res);
  }

  // ---- Lake datasets -----------------------------------------------------------------------------

  protected datasets(lakeId: string, suffix = ''): string {
    return `/products/lake/lakes/${encodeURIComponent(lakeId)}/datasets${suffix}`;
  }

  /** Creates the dataset. Returns false if it already existed (safe to call again). */
  /**
   * Creates a Lake dataset. `searchVersion` sets `searchConfig.searchVersion`; leaving it out lets
   * Cribl pick its default (v1). Cribl answers 403 to v2 when Search v2 is not licensed or enabled.
   */
  async createDataset(lakeId: string, id: string, retentionDays: number, description: string, searchVersion?: LakeSearchVersion, layout?: LakeLayout): Promise<boolean> {
    return (await this.createLakeDataset(lakeId, id, retentionDays, description, searchVersion, layout)).created;
  }

  /**
   * createDataset, saying whether Cribl took the layout. `layout` adds `format` and `acceleratedFields`
   * (Lake Partitions). When Cribl answers 400 to a body with a layout, the dataset is created again
   * without it, so the run still goes ahead, and `layoutRefused` carries Cribl's reason.
   */
  async createLakeDataset(lakeId: string, id: string, retentionDays: number, description: string, searchVersion?: LakeSearchVersion, layout?: LakeLayout, datatypes?: string[]): Promise<{ created: boolean; layoutRefused?: string }> {
    const extras: Record<string, unknown> = {};
    if (layout?.format) extras.format = layout.format;
    if (layout?.partitions?.length) extras.acceleratedFields = layout.partitions.slice(0, 3);
    const post = (withLayout: boolean) => this.call(this.datasets(lakeId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, retentionPeriodInDays: retentionDays, description, ...(searchVersion || datatypes?.length ? { searchConfig: { ...(searchVersion ? { searchVersion } : {}), ...(datatypes?.length ? { datatypes } : {}) } } : {}), ...(withLayout ? extras : {}) }),
    });
    let res = await post(true);
    let layoutRefused: string | undefined;
    if (res.status === 400 && Object.keys(extras).length) {
      layoutRefused = (await res.text().catch(quiet('api/data', ''))).slice(0, 300) || 'HTTP 400';
      res = await post(false);
    }
    const done = (created: boolean) => ({ created, ...(layoutRefused ? { layoutRefused } : {}) });
    if (res.status === 409) return done(false);
    if (res.status === 403 && searchVersion === 'v2') {
      const body = await res.text().catch(quiet('api/data', ''));
      if (/v2|licen/i.test(body)) {
        throw new Error(`Cribl refused a Search v2 dataset (it needs an Enterprise license with Search v2 turned on). Start the run again with dataset type v1. ${body.slice(0, 200)}`.trim());
      }
      throw new Error(`HTTP 403 Forbidden: ${body.slice(0, 300)}`);
    }
    if (!res.ok) return toError(res);
    return done(true);
  }

  async deleteDataset(lakeId: string, id: string): Promise<void> {
    const res = await this.call(this.datasets(lakeId, `/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  async listDatasets(lakeId: string): Promise<LakeDataset[]> {
    const res = await this.call(this.datasets(lakeId));
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items
      .filter((d) => d.id)
      .map((d) => ({
        id: String(d.id),
        description: typeof d.description === 'string' ? d.description : undefined,
        retentionDays: typeof d.retentionPeriodInDays === 'number' ? d.retentionPeriodInDays : undefined,
        deletionStartedAt:
          typeof d.deletionStartedAt === 'number' && d.deletionStartedAt > 0 ? d.deletionStartedAt : undefined,
      }));
  }
  // ---- Lakehouse engines ------------------------------------------------------------------------

  /** Cribl Search's limits, with dynamic concurrency's live cap (shared/plan/searchCapacity.ts). */
  async searchLimits(): Promise<SearchLimits | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/system/search-limits`);
    if (!res.ok) return toError(res);
    const body = await res.json();
    const item = Array.isArray(body?.items) ? body.items[0] : body;
    return item && typeof item === 'object' ? (item as SearchLimits) : undefined;
  }

  /**
   * The workspace's limit on app backend calls a minute per installation (Settings > Global > App
   * Platform > Leader requests limit): GET /system/settings/conf → `apps.appBackendMaxCallbacksPerInstallation`
   * (live 2026-12-15: 100). Undefined when it isn't there.
   */
  async appCallLimit(): Promise<number | undefined> {
    const res = await this.call('/system/settings/conf');
    if (!res.ok) return toError(res);
    const body = (await res.json()) as { items?: Array<{ apps?: { appBackendMaxCallbacksPerInstallation?: unknown } }>; apps?: { appBackendMaxCallbacksPerInstallation?: unknown } };
    const v = (body.items?.[0] ?? body).apps?.appBackendMaxCallbacksPerInstallation;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined;
  }

  /** The Leader's CPU count (GET /system/info), which percentage search limits are shares of. */
  async leaderCpus(): Promise<number | undefined> {
    const res = await this.call('/system/info');
    if (!res.ok) return toError(res);
    return cpusOf(await res.json());
  }

  /** Usage Groups visible to the caller (all of them for a Search Admin, else only their own). */
  async listUsageGroups(): Promise<UsageGroup[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/usage-groups`);
    if (!res.ok) return toError(res);
    const items: UsageGroup[] = (await res.json())?.items ?? [];
    return items.filter((g) => g && typeof g.id === 'string').map((g) => ({ ...g, rules: g.rules ?? {} }));
  }

  /** Replaces a Usage Group (the endpoint takes the complete group). Needs Search Admin. */
  async updateUsageGroup(g: UsageGroup): Promise<UsageGroup | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/usage-groups/${encodeURIComponent(g.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(g),
    });
    if (!res.ok) return toError(res);
    return (await res.json().catch(quiet('api/data')))?.items?.[0];
  }

  /** Every lakehouse engine, with its size and status (provisioning, ready, failed, …). */
  async listEngines(): Promise<LakehouseEngine[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/local_search/engines`);
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items.filter((e) => typeof e.id === 'string' && e.id).map(toEngine).sort((a, b) => a.id.localeCompare(b.id));
  }

  async getEngine(id: string): Promise<LakehouseEngine | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/local_search/engines/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    return item ? toEngine(item) : undefined;
  }

  /** Starts provisioning an engine. Returns false if one with that ID already exists. Billed by size. */
  async createEngine(id: string, tierSize: string, description: string): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/local_search/engines`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, tierSize, description }),
    });
    if (res.status === 409) return false;
    if (!res.ok) {
      // Cribl answers 400 rather than 409 for some duplicates.
      const text = await res.clone().text().catch(quiet('api/data', ''));
      if (res.status === 400 && /already exists/i.test(text)) return false;
      return toError(res);
    }
    return true;
  }

  /** Creates a Lakehouse (Search) dataset on `engine`. Returns false if it already exists. */
  async createSearchDataset(id: string, engine: string, retentionDays: number, description: string, expectedRelativeTimeRange?: { earliest: string; latest: string }): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, provider: 'lakehouse', type: 'cribl_search', engine, retentionPeriod: retentionDays, description, ...(expectedRelativeTimeRange ? { expectedRelativeTimeRange } : {}) }),
    });
    if (res.status === 409) return false;
    if (!res.ok) {
      const text = await res.clone().text().catch(quiet('api/data', ''));
      if (res.status === 400 && /already exists/i.test(text)) return false;
      return toError(res);
    }
    return true;
  }

  // ---- Search datasets and Dataset Intelligence ----------------------------------------------------

  /** Every Search dataset the caller can read, with Dataset Intelligence status where available. */
  async searchDatasets(): Promise<SearchDataset[]> {
    const [res, views] = await Promise.all([this.call(`/m/${SEARCH_GROUP}/search/datasets?datasetIntelligence=1`), this.datasetViews()]);
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    const datasets = items
      .filter((d) => typeof d.id === 'string' && d.id && !isEdgeDataset(d))
      .map((d) => {
        const type = typeof d.type === 'string' ? d.type : undefined;
        return {
          id: String(d.id),
          type,
          provider: typeof d.provider === 'string' ? d.provider : undefined,
          description: typeof d.description === 'string' ? d.description : undefined,
          lakehouse: !!type && LAKEHOUSE_TYPES.test(type),
          migratable: !!type && MIGRATABLE_TYPES.test(type),
          intelligenceEnabled: typeof d.intelligenceEnabled === 'boolean' ? d.intelligenceEnabled : undefined,
          engine: typeof d.engine === 'string' ? d.engine : undefined,
          path: typeof d.path === 'string' && d.path ? d.path : undefined,
          bucket: typeof d.bucket === 'string' && d.bucket ? d.bucket : undefined,
          enabledEndpoints: Array.isArray(d.enabledEndpoints) ? (d.enabledEndpoints as unknown[]).map(String) : undefined,
          searchVersion: typeof d.searchVersion === 'string' ? d.searchVersion : undefined,
          ...(typeof d.minEventTime === 'number' ? { minEventTime: d.minEventTime } : {}),
          ...(typeof d.maxEventTime === 'number' ? { maxEventTime: d.maxEventTime } : {}),
          ...(typeof d.totalEventCount === 'number' ? { totalEventCount: d.totalEventCount } : {}),
          ...(typeof d.retentionPeriod === 'number' ? { retentionDays: d.retentionPeriod } : {}),
          ...(Array.isArray(d.acceleratedFields) ? { acceleratedFields: (d.acceleratedFields as unknown[]).map((f) => (f && typeof f === 'object' ? String((f as { id?: unknown }).id ?? '') : String(f))).filter(Boolean) } : {}),
          ...(typeof d.searchCount30d === 'number' ? { searchCount30d: d.searchCount30d } : {}),
        } as SearchDataset;
      });
    const ids = new Set(datasets.map((d) => d.id));
    return [...datasets, ...views.filter((v) => !ids.has(v.id))].sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Dataset views (1.3.63), as datasets of type DATASET_VIEW_TYPE. Cribl lists them apart from datasets,
   * at search/dataset/views. Where the feature is off (404) or the caller can't read them, there are none.
   */
  async datasetViews(): Promise<SearchDataset[]> {
    let res: Response;
    try {
      res = await this.call(`/m/${SEARCH_GROUP}/search/dataset/views`);
    } catch (quietErr) {
      noteQuiet('api/data', quietErr);
      return [];
    }
    if (!res.ok) return [];
    const body = await res.json().catch(quiet('api/data'));
    const items: Array<Record<string, unknown>> = Array.isArray(body?.items) ? body.items : [];
    return items
      .filter((v) => typeof v.id === 'string' && v.id)
      .map((v) => ({
        id: String(v.id),
        type: DATASET_VIEW_TYPE,
        description: typeof v.description === 'string' && v.description ? v.description : undefined,
        lakehouse: false,
        migratable: false,
        view: true,
        query: typeof v.query === 'string' ? v.query : '',
      }));
  }

  /** A Generic HTTP API provider's endpoints (shared/sources/httpProvider.ts), or undefined if Cribl has none by that id. */
  async httpProvider(id: string): Promise<HttpProvider | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/dataset-providers/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const body = await res.json();
    return readProvider(body?.items?.[0] ?? body);
  }

  /**
   * Creates a Generic HTTP API provider (Connect to Splunk, shared/sources/splunkSetup.ts), or updates it when
   * `update` is set (PATCH takes a partial provider). Only the app's own provider ids are written.
   */
  async saveHttpProvider(body: { id: string } & Record<string, unknown>, update: boolean): Promise<void> {
    if (!body.id.startsWith(APP_PREFIX)) throw new Error(`Refusing to write provider ${body.id}: the app only writes its own (${APP_PREFIX}*).`);
    const path = `/m/${SEARCH_GROUP}/search/dataset-providers${update ? `/${encodeURIComponent(body.id)}` : ''}`;
    const res = await this.call(path, { method: update ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return toError(res);
  }

  /** Creates a Generic HTTP API dataset on a provider. Returns false if it already exists. */
  async createHttpDataset(body: { id: string; provider: string } & Record<string, unknown>): Promise<boolean> {
    if (!body.id.startsWith(APP_PREFIX)) throw new Error(`Refusing to create dataset ${body.id}: the app only creates its own (${APP_PREFIX}*).`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status === 409) return false;
    if (!res.ok) {
      const text = await res.clone().text().catch(quiet('api/data', ''));
      if (res.status === 400 && /already exists/i.test(text)) return false;
      return toError(res);
    }
    return true;
  }

  // ---- Event size (1.3.103, shared/sources/eventSize.ts) ------------------------------------------------

  /** A Search dataset's raw config (paths and their datatypes, breaker rulesets); undefined when it isn't one (a view, a 404). */
  async searchDatasetConfig(id: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    return item && typeof item === 'object' ? item : undefined;
  }

  /** Cribl Search's datatypes (v2), Cribl's own and custom ones. Read-only. */
  async searchDatatypes(): Promise<Record<string, unknown>[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datatypes`);
    if (!res.ok) return toError(res);
    return (await res.json())?.items ?? [];
  }

  /** The Search group's v1 rulesets. Read-only. */
  async searchRulesets(): Promise<Record<string, unknown>[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/lib/breakers`);
    if (!res.ok) return toError(res);
    return (await res.json())?.items ?? [];
  }

  /**
   * Raises the Max Event Bytes of a custom datatype, keeping everything else as it is. Only on the
   * user's confirmed press of Raise the limit (shared/sources/eventSize.ts). Cribl's own datatypes can't be
   * changed: use copySearchDatatype.
   */
  async setDatatypeMaxBytes(id: string, bytes: number): Promise<void> {
    const all = await this.searchDatatypes();
    const dt = all.find((d) => d.id === id);
    if (!dt) throw new Error(`Datatype ${id} wasn't found in Cribl Search.`);
    if (dt.lib !== 'custom') throw new Error(`${id} is one of Cribl's datatypes and can't be changed; a copy is made instead.`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datatypes/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...dt, maxEventBytes: bytes }) });
    if (!res.ok) return toError(res);
  }

  /** Copies one of Cribl's datatypes as a custom one (`copy`) with a higher Max Event Bytes, or raises the copy if it exists. */
  async copySearchDatatype(id: string, copy: string, bytes: number): Promise<void> {
    const all = await this.searchDatatypes();
    if (all.some((d) => d.id === copy)) return this.setDatatypeMaxBytes(copy, bytes);
    const dt = all.find((d) => d.id === id);
    if (!dt) throw new Error(`Datatype ${id} wasn't found in Cribl Search.`);
    const body = { ...dt, id: copy, lib: 'custom', maxEventBytes: bytes, description: `Copy of ${id} with Max Event Bytes ${bytes}, made by Chunker` };
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datatypes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return toError(res);
  }

  /** Points every path filter of a dataset that uses datatype `from` at `to`; nothing else changes. */
  async repointDatasetDatatype(datasetId: string, from: string, to: string): Promise<void> {
    const ds = await this.searchDatasetConfig(datasetId);
    if (!ds) throw new Error(`Dataset ${datasetId} wasn't found in Cribl Search.`);
    const paths = (Array.isArray(ds.paths) ? ds.paths : []).map((p: Record<string, unknown>) => ({
      ...p,
      ...(Array.isArray(p.filters) ? { filters: (p.filters as Record<string, unknown>[]).map((f) => (f.dataTypeId === from ? { ...f, dataTypeId: to } : f)) } : {}),
    }));
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(datasetId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...ds, paths }) });
    if (!res.ok) return toError(res);
  }

  /**
   * 1.3.116: widens a Lakehouse dataset's expected time range (events older than its earliest get
   * today's time), keeping everything else. Only on the user's confirmed choice in New run.
   */
  async setDatasetEarliest(datasetId: string, earliest: string): Promise<void> {
    const ds = await this.searchDatasetConfig(datasetId);
    if (!ds) throw new Error(`Dataset ${datasetId} wasn't found in Cribl Search.`);
    const range = { ...(ds.expectedRelativeTimeRange as Record<string, unknown> | undefined), earliest };
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(datasetId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...ds, expectedRelativeTimeRange: range }) });
    if (!res.ok) return toError(res);
  }

  /**
   * 1.3.141 Accelerate these: sets a Lakehouse dataset's accelerated fields to `ids`, keeping everything
   * else. Sends `{id}` per field: Cribl keeps createdAt for fields it already has and stamps new ones
   * (DatasetMgr). Only on the user's confirmed press (or an approved Ask Chunker card). Returns the
   * fields Cribl reports afterwards.
   */
  async setAcceleratedFields(datasetId: string, ids: string[]): Promise<string[]> {
    const bad = ids.filter((f) => !/^[a-zA-Z0-9][\w-]{0,63}$/.test(f));
    if (bad.length) throw new Error(`Cribl doesn't take ${bad.join(', ')} as accelerated fields.`);
    const ds = await this.searchDatasetConfig(datasetId);
    if (!ds) throw new Error(`Dataset ${datasetId} wasn't found in Cribl Search.`);
    if (ds.provider !== 'lakehouse' && ds.type !== 'cribl_search' && ds.type !== 'cribl_local') throw new Error(`${datasetId} isn't a Lakehouse dataset: only those take accelerated fields.`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(datasetId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...ds, acceleratedFields: ids.map((id) => ({ id })) }) });
    if (!res.ok) return toError(res);
    const item = (await res.json().catch(() => undefined))?.items?.[0] as { acceleratedFields?: unknown } | undefined;
    const back = Array.isArray(item?.acceleratedFields) ? (item!.acceleratedFields as unknown[]).map((f) => (f && typeof f === 'object' ? String((f as { id?: unknown }).id ?? '') : String(f))).filter(Boolean) : undefined;
    return back ?? ids;
  }

  // ---- Dataset settings (1.3.153, shared/sources/datasetConfig.ts) ----------------------------------

  /**
   * Saves a dataset's settings. Reads it fresh first: when its hash isn't `expectedHash` (someone
   * changed it since the page read it) nothing is written and ChangedSinceError carries the record
   * now. Otherwise PATCHes the whole record (`forSave`: Cribl's PATCH replaces it), after
   * `beforeWrite(fresh)` (the caller keeps the old settings for Put back there). Only on the user's
   * confirmed Save, Put back or approved card. Returns the record before and as Cribl saved it.
   */
  async updateSearchDataset(id: string, next: Rec, expectedHash: string, beforeWrite?: (fresh: Rec) => Promise<void>): Promise<{ before: Rec; after: Rec }> {
    const fresh = await this.searchDatasetConfig(id);
    if (!fresh) throw new Error(`Dataset ${id} wasn't found in Cribl Search.`);
    editCheck(fresh, 'change');
    if (configHash(fresh) !== expectedHash) throw new ChangedSinceError(id, fresh);
    const body = forSave(fresh, next);
    const problems = configProblems(body, fresh);
    if (problems.length) throw new Error(`Cribl would refuse these settings: ${problems.map((p) => p.text).join(' ')}`);
    await beforeWrite?.(fresh);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status === 403 && body.searchVersion === 'v2' && fresh.searchVersion !== 'v2') await this.v2Refused(res);
    if (!res.ok) return toError(res);
    const item = (await res.json().catch(quiet('api/data')))?.items?.[0];
    return { before: fresh, after: item && typeof item === 'object' ? item : body };
  }

  /**
   * Creates a Search dataset from a whole record (Duplicate as…). Returns false when the id is taken.
   * Lakehouse datasets are refused (a copy would hold no data); Cribl's 403 to v2 gets the license reason.
   */
  async createSearchDatasetRaw(body: Rec): Promise<boolean> {
    if (typeof body.id !== 'string' || !body.id) throw new Error('A new dataset needs an id.');
    editCheck(body, 'create');
    if (isLakehouseRecord(body)) throw new Error('Refusing to copy a Lakehouse dataset: a copy would hold no data.');
    const problems = configProblems(body);
    if (problems.length) throw new Error(`Cribl would refuse these settings: ${problems.map((p) => p.text).join(' ')}`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status === 409) return false;
    if (res.status === 403 && body.searchVersion === 'v2') await this.v2Refused(res);
    if (!res.ok) {
      const text = await res.clone().text().catch(quiet('api/data', ''));
      if (res.status === 400 && /already exists/i.test(text)) return false;
      return toError(res);
    }
    return true;
  }

  /** Cribl's 403 to a Search v2 dataset: the license reason when it says so. Throws. */
  private async v2Refused(res: Response): Promise<never> {
    const body = await res.text().catch(quiet('api/data', ''));
    if (/v2|licen/i.test(body)) throw new Error(`Cribl refused a Search v2 dataset (it needs an Enterprise license with Search v2 turned on). Use Search v1 instead. ${body.slice(0, 200)}`.trim());
    throw new Error(`HTTP 403 Forbidden: ${body.slice(0, 300)}`);
  }

  /** The app's large-record rulesets (shared/sources/searchRulesets.ts) a dataset using `ids` still needs written. */
  async searchRulesetWrites(ids: readonly string[]): Promise<RulesetWrite[]> {
    if (!ids.some((r) => SEARCH_APP_RULESETS.includes(r))) return [];
    return rulesetWrites(ids, await this.searchRulesets());
  }

  /**
   * Saves one of the app's Search v1 rulesets: POST, or PATCH when it is there but different. Refuses
   * any id not the app's. Returns what it did. Search has no commit or deploy step.
   */
  async saveSearchRuleset(body: Rec): Promise<'created' | 'updated' | 'same'> {
    assertAppId(body.id, 'Event Breaker ruleset', 'change');
    const id = body.id;
    const have = (await this.searchRulesets()).find((r) => r.id === id);
    if (have && sameRuleset(have, body)) return 'same';
    const path = `/m/${SEARCH_GROUP}/lib/breakers${have ? `/${encodeURIComponent(id)}` : ''}`;
    const res = await this.call(path, { method: have ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return toError(res);
    return have ? 'updated' : 'created';
  }

  /** Deletes a Search (Lakehouse) dataset with all of its data. Cannot be undone. */
  async deleteSearchDataset(id: string): Promise<void> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }
}
