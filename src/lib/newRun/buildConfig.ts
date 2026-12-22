// New run's draft as a RunConfig: a plain function of the form's values (the page keeps the state).
import type { CollectConfig, CacheDestination, ChunkOrder, DeliveryMode, EngineSize, EventTimeUnit, ExportKind, ExtraField, LakeFormat, LakeSearchVersion, AlertEvent, NotifyTarget, RunAlert, RunConfig, Settings, StreamRouting, TimeZoneMode } from '../../../shared/types';
import type { SplunkConfig } from '../../../shared/sources/splunk';
import type { VendorConfig } from '../../../shared/sources/vendors';
import { chunkLabel, type ChunkUnit } from '../../../shared/run/chunking';
import { CUSTOM_URL_GROUP } from '../../../shared/plan/query';
import { cacheDatasetId } from '../../../shared/run/runs';
import { NEW_ENGINE } from '../../components/LakehouseTarget';
import { alertFrom } from '../../components/RunAlertPanel';

/** Everything on the New run form that goes into the run's config. */
export interface RunConfigInputs {
  name: string;
  collecting: boolean;
  query: string;
  earliest: number | undefined;
  latest: number | undefined;
  chunkSeconds: number;
  chunkAmount: number;
  unit: ChunkUnit;
  order: ChunkOrder;
  concurrency: number;
  delivery: DeliveryMode;
  group: string;
  url: string;
  tee: boolean;
  routing: StreamRouting;
  collect: CollectConfig;
  exportKind: ExportKind;
  exportDataset: string;
  settings: Pick<Settings, 'lakeId' | 'cacheRetentionDays' | 'exportClause'>;
  exportCreate: boolean;
  exportRetention: number;
  lakeVersion: LakeSearchVersion;
  exportSuffix: boolean;
  lakeFormat: LakeFormat | undefined;
  lhMode: 'existing' | 'new';
  engineChoice: string;
  newEngineId: string;
  newEngineSize: EngineSize;
  exportTag: boolean;
  exportTee: boolean;
  keyField: string;
  runIdPreview: string;
  deleteAfter: boolean;
  autoSend: boolean;
  destinations: CacheDestination[];
  rowLimit: number;
  httpSource: boolean;
  splunkPaged: boolean;
  sourceLimit: number;
  splunkCfg: SplunkConfig | undefined;
  vendorParts: { config: VendorConfig } | undefined;
  autoSplit: boolean;
  /** 1.3.133: the smallest chunk a split may make, in seconds (Expert, Limits). */
  minChunkSeconds?: number;
  retries: number;
  timeoutMin: number;
  tz: TimeZoneMode;
  fields: ExtraField[];
  tagsOn: boolean;
  tagTemplates: string[];
  tagField: string;
  eventTimeOn: boolean;
  eventField: string;
  eventUnit: EventTimeUnit;
  eventZone: number;
  eventKeepSource: boolean;
  maxResults: number | undefined;
  sizeBy: 'time' | 'events';
  targetEvents: number;
  adaptive: boolean;
  stallMin: number;
  tune: boolean;
  noSharing: boolean;
  sharingMode?: 'advise' | 'ask' | 'auto';
  /** 1.3.134 Expert overrides of Settings for this run (absent = Settings'). */
  runLakeId?: string;
  cacheRetention?: number;
  streamPressure: boolean;
  launchGap: number;
  waitForEach: boolean;
  pauseSeconds: number;
  alertEvs: AlertEvent[];
  alertNotify: NotifyTarget[];
  alertCadence: Pick<RunAlert, 'progressEveryJobs' | 'progressEveryMinutes' | 'limit'>;
  stageMsgs: boolean;
  verifyCounts: boolean;
  lateRecount: number;
  /** 1.3.134: the Stream cleanup was approved at Start (else it waits for approval after the run). */
  approveCleanup?: boolean;
}

/** The run's config from the form (before a history source or the Lake arrival settings are applied). */
export function buildRunConfig(i: RunConfigInputs): RunConfig {
  const {
    name, collecting, query, earliest, latest, chunkSeconds, chunkAmount, unit, order, concurrency, delivery, group, url, tee, routing, collect,
    exportKind, exportDataset, settings, exportCreate, exportRetention, lakeVersion, exportSuffix, lakeFormat, lhMode, engineChoice, newEngineId,
    newEngineSize, exportTag, exportTee, keyField, runIdPreview, deleteAfter, autoSend, destinations, rowLimit, httpSource, splunkPaged, sourceLimit,
    splunkCfg, vendorParts, autoSplit, minChunkSeconds, retries, timeoutMin, tz, fields, tagsOn, tagTemplates, tagField, eventTimeOn, eventField, eventUnit, eventZone,
    eventKeepSource, maxResults, sizeBy, targetEvents, adaptive, stallMin, tune, noSharing, sharingMode, runLakeId, cacheRetention, streamPressure, launchGap, waitForEach, pauseSeconds,
    alertEvs, alertNotify, alertCadence, stageMsgs, verifyCounts, lateRecount, approveCleanup,
  } = i;
  return {
    name: name.trim() || `Run ${new Date().toLocaleString()}`,
    // Stream Replay: a Collector reads the data in Stream, so there is no query (nor fields or tags to add to it).
    query: collecting ? '' : query,
    earliest: earliest ?? 0,
    latest: latest ?? 0,
    chunkSeconds,
    chunkLabel: chunkLabel(chunkAmount, unit),
    order,
    concurrency,
    delivery,
    send: delivery === 'direct' ? { group, url: group === CUSTOM_URL_GROUP ? url : undefined, tee, routing } : undefined,
    collect: collecting ? collect : undefined,
    export:
      delivery === 'export'
        ? {
            kind: exportKind,
            datasetId: exportDataset.trim(),
            lakeId: exportKind === 'lake' ? runLakeId?.trim() || settings.lakeId : undefined,
            create:
              exportKind === 'lake'
                ? exportCreate
                  ? { retentionDays: exportRetention, searchVersion: lakeVersion, suffix: exportSuffix || undefined, format: lakeFormat }
                  : undefined
                : lhMode === 'new'
                  ? {
                      retentionDays: exportRetention,
                      engineId: (engineChoice === NEW_ENGINE ? newEngineId : engineChoice).trim(),
                      newEngine: engineChoice === NEW_ENGINE ? { tierSize: newEngineSize } : undefined,
                      suffix: exportSuffix || undefined,
                    }
                  : undefined,
            tag: exportTag,
            tee: exportTee,
            keyField: exportTag && keyField ? keyField : undefined,
          }
        : undefined,
    lake:
      delivery === 'lake'
        ? {
            lakeId: runLakeId?.trim() || settings.lakeId,
            datasetId: cacheDatasetId(runIdPreview),
            retentionDays: cacheRetention && cacheRetention > 0 ? cacheRetention : settings.cacheRetentionDays,
            exportClause: settings.exportClause,
            tee,
            searchVersion: lakeVersion,
            deleteAfterSend: deleteAfter,
            autoSend,
            destinations: destinations.map((d) => (d.kind === 'stream' && d.send?.group !== CUSTOM_URL_GROUP ? { ...d, send: { group: d.send?.group ?? 'default', tee: false, routing: d.send?.routing } } : d)),
          }
        : undefined,
    rowLimit,
    sourceLimit: httpSource && !splunkPaged && sourceLimit > 0 ? sourceLimit : undefined,
    ...(splunkCfg ? { splunk: splunkCfg } : {}),
    ...(vendorParts ? { vendor: vendorParts.config } : {}),
    autoSplit: autoSplit && delivery === 'search',
    minChunkSeconds: Math.max(1, Math.round(minChunkSeconds ?? 60)),
    retries,
    jobTimeoutMinutes: timeoutMin,
    timeZone: tz,
    extraFields: collecting ? [] : fields.filter((f) => f.name.trim()),
    tags: !collecting && tagsOn && tagTemplates.length ? { field: tagField.trim(), templates: tagTemplates, values: [] } : undefined,
    eventTime: !collecting && eventTimeOn && eventField.trim() ? { field: eventField.trim(), unit: eventUnit, ...(eventZone ? { zoneMinutes: eventZone } : {}), ...(eventKeepSource ? { keepSource: true } : {}) } : undefined,
    maxResults,
    targetEvents: sizeBy === 'events' ? targetEvents : undefined,
    adaptive: adaptive || undefined,
    // Stall detection reads Search job metrics; a Collector job has none, so it is off for Stream Replay.
    stallMinutes: !collecting && stallMin > 0 ? stallMin : undefined,
    tuneConcurrency: tune || undefined,
    control: tune ? 'auto' : 'manual',
    noSharing: !collecting && noSharing ? true : undefined,
    sharingMode: !collecting && !noSharing ? sharingMode : undefined,
    streamPressure: streamPressure ? undefined : false,
    launchGapSeconds: launchGap > 0 ? launchGap : undefined,
    // Exports store an explicit false when turned off: unset means one at a time (shared/plan/pacing.ts).
    waitForEach: delivery === 'export' ? waitForEach : waitForEach || undefined,
    pauseSeconds: waitForEach ? pauseSeconds : undefined,
    alert: alertFrom(alertEvs, delivery === 'lake', alertNotify, alertCadence),
    stageMessages: stageMsgs,
    verifyCounts: (!collecting && verifyCounts) || undefined,
    // 1.3.134: Stream Replay has no query to recount, so the late recount is for searches only.
    lateRecountMinutes: !collecting && lateRecount > 0 ? lateRecount : undefined,
    cleanupApproval: approveCleanup ? 'approved' : 'ask',
  };
}
