// New run's state and logic (1.3.134 split of NewRunPage.tsx). The page calls useNewRun() and then
// builds its sections from what it returns (sources.tsx, processing.tsx, destinations.tsx, wizard.tsx),
// in the order they were written, so one draft and one set of rules serve both views.
import { Toast, ToggleButtonGroup } from '@capra/core';
import { suggestEventTime } from '../../../shared/sources/eventTime';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { asHistoryRun, historyChunks } from '../../../shared/sources/historySource';
import { ProvisioningError, type LakeDataset, type LakehouseEngine, type SearchDataset, type WorkerGroup } from '../../../shared/api';
import { countChunks, planChunks, toSeconds, type ChunkUnit } from '../../../shared/run/chunking';
import { chunkLimit, TOO_MANY_CHUNKS } from '../../../shared/run/chunkLimit';
import { CUSTOM_URL_GROUP, checkQuery, fillTimeTokens, hasTimeTokens, httpTimeAdvice, HTTP_DATASET_TYPE, previewQuery, trimTrailingPipe, validateExportTarget, validateSendTarget, withDatasets, datasetsInQuery } from '../../../shared/plan/query';
import { DEFAULT_WRITE_FACTOR, chunkOptions, chunkPresets, evaluateChunkSize, sizeForEvents, fmtEstimate, suggestChunking, type Estimate, type PresetId, type Sample, type SuggestInput } from '../../../shared/plan/suggest';
import { measureWindow } from '../../lib/measure';
import { LAKE_ARRIVAL_MIN_SECONDS, arrivalDelayText, arrivalWaitSeconds, stagedLakeOutputs, waitText } from '../../../shared/run/arrival';
import { rowLimitApplies } from '../../../shared/plan/limits';
import { suggestKeyField, validateKeyField } from '../../../shared/run/resume';
import { datasetIdFromName, lakeNameConflict } from '../../../shared/sources/datasets';
import { newRunId, validateSetup, withDatasetSuffix, type SetupIssue } from '../../../shared/run/runs';
import { DEFAULT_SETTINGS, ENGINE_SIZE_INFO, type AlertEvent, type CacheDestination, type CollectConfig, type ChunkOrder, type EngineSize, type DeliveryMode, type EngineKind, type ExportKind, type EventTimeUnit, type ExtraField, type LakeFormat, type LakeSearchVersion, type HistorySource, type NotifyTarget, type RunAlert, type RunConfig, type StreamRouting, type TimeZoneMode } from '../../../shared/types';
import { listedDataset } from '../../../shared/ids';
import type { RunTemplate } from '../../../shared/schedule/templates';
import { type StillNeededIssue } from '../../components/newrun/StillNeeded';
import { partitionAdvice, partitionSeconds } from '../../../shared/sources/partitions';
import { alertEvents, alertWhenText, describeTarget } from '../../../shared/alerts/notify';
import { describeDestination, validateDestinations } from '../../../shared/plan/deliver';
import { lakeDestinationsOf, lakeStagingText, plannedSetups, planStreamChanges, routedTargets, type StreamChangePlan } from '../../../shared/stream/streamRouting';
import { DEFAULT_ROUTING, loadedRouting } from '../../components/newrun/StreamTargetPanel';
import { scanConfig } from '../../../shared/app/secrets';
import { approvalReasons, costPreview, creditEstimate, fmtCredits, fmtHours, fmtTB, streamCopies } from '../../../shared/plan/cost';
import { findOverlaps, splitIntoParts } from '../../../shared/run/runs';
import { deliveryTarget } from '../../../shared/store';
import { type ObjectsSummary } from '../../../shared/sources/objects';
import { trimStart } from '../../../shared/sources/dataExtent';
import { bucketCheckable, extentOf, rangeAdvice } from '../../../shared/sources/objectsRange';
import type { Schedule } from '../../../shared/schedule/schedules';
import { DEFAULT_TAG_FIELD, suggestTags } from '../../../shared/plan/tags';
import { capacityOf } from '../../../shared/plan/stagger';
import { concurrencyMax, FALLBACK_MAX, overCapacityText } from '../../../shared/plan/searchCapacity';
import { appMemberIds, useSearchCapacity } from '../../lib/useSearchCapacity';
import { effectiveResultsLimit, groupFor, type UsageGroup } from '../../../shared/sources/usageGroups';
import { DEFAULT_COLLECT } from '../../components/newrun/CollectPanel';
import { startText as landStartText } from '../../components/newrun/LandTargetPanel';
import { trialStartText } from '../../../shared/stream/trial';
import { buildCollector, validateCollect, validateCollectTarget } from '../../../shared/stream/collect';
import { collectorAllTimeBlocked, collectorFirstEvent } from '../../../shared/stream/collectExtent';
import { scaleStartText } from '../../../shared/stream/groupScale';
import { cachedFieldNames } from '../../components/FieldsDrawer';
import { queryTips, tipsForDefaultRange } from '../../../shared/plan/optimize';
import { chunkToSeconds, type AdvisorContext, type Recommendation } from '../../../shared/app/billy';
import { projectedFields } from '../../../shared/sources/schema';
import { datasetSource } from '../../../shared/sources/datasetKinds';
import { providerAdvice, stampedWithWindowEnd } from '../../../shared/sources/httpProvider';
import { startPartRuns, startRun } from '../../lib/actions';
import { api, store } from '../../lib/clients';
import { announce, firstProblem, focusQuietly, revealAtTop, stepAnnouncement } from '../../lib/stepFlow';
import { approachAdvice, replaySourceOf, type Advice } from '../../../shared/plan/advice';
import { DEFAULT_LAUNCH_GAP_SECONDS, DEFAULT_STALL_MINUTES, flowStartLimit } from '../../../shared/app/flow';
import { floorToHour, fmtDuration, fmtNum, fmtTime, fromInputValue, isNowText, parseEnd, toInputSeconds, toInputValue, tzLabel } from '../../lib/format';
import { useAppState } from '../../lib/hooks';
import { TEMPLATES, choiceFor, type NewRunState, type TemplateId } from '../../lib/templates';
import { explainChunking, type ExplainSource } from '../../../shared/run/chunkExplain';
import { setAllSections, useModePrefs, useSectionMode } from '../../lib/mode';
import { NEW_RUN_SECTION_IDS, sectionMode } from '../../../shared/app/sectionModes';
import { defaultRunBase, defaultRunName } from '../../../shared/run/runName';
import { draftFromConfig, draftQuery, draftSpl, draftToConfig, type SplunkDraft } from '../../components/SplunkPanel';
import { SPLUNK_ONESHOT_LIMIT, jobTool, oneshotQuery, splunkSizeQuery, testPaged } from '../../../shared/sources/splunk';
import { TEST_OVER_ITEMS, testEventsOf, allTimeAllowed, allTimeQuery, effectiveTestOver, eventSpan, testWindow, type TestOver } from '../../../shared/plan/testWindow';
import { vendorDraftFrom, vendorDraftParts, type VendorDraft } from '../../components/VendorPanel';
import { CUSTOM_ID, resolve as resolveVendor, vendorById } from '../../../shared/sources/vendors';
import { flowSources, type FlowStepId } from '../../../shared/app/flowModel';
import { DEFAULT_START, runStartOf, startLine, type StartChoice } from '../../components/newrun/StartOptions';
import { usePageNote } from '../../lib/pageNote';
import { destinationText, DELIVERY_LABEL, type DeliveryChoice } from '../../components/newrun/parts';
import { useHeight } from '../../lib/useWidth';
import { shownInPreview } from '../../lib/preview';
import { errMsg } from '../../../shared/text';
import { DEFAULT_TARGET_EVENTS, SETTLE_SECONDS, nowSec, splitChunkSize, type TestResult } from './constants';
import { useRunningSummaries } from '../../lib/newRun/useRunningSummaries';
import { useHttpProviders } from '../../lib/newRun/useHttpProviders';
import { useBucketExtent } from '../../lib/newRun/useBucketExtent';
import { ALL_TIME_KEY, datasetsSource, useAllTime, type AllTimeSource } from '../../lib/useAllTime';
import { useLineage } from '../../lib/newRun/useLineage';
import { buildRunConfig } from '../../lib/newRun/buildConfig';
import { estimateRange, startListing } from '../../lib/newRun/estimate';
import { quiet } from '../../../shared/app/bestEffort';
import { reads } from '../../lib/criblData';

export const ALL_TIME_WAITING = new Set(['Pick a dataset first.', 'Loading datasets…', 'Choose the Collector first.', 'Loading the Collector…', 'Enter the bucket first.', 'Choose the dataset first.']);

export function useNewRun() {
  const navigate = useNavigate();
  const initial = (useLocation().state ?? {}) as NewRunState;
  const from = initial.from;
  const template = TEMPLATES.find((t) => t.id === initial.template);
  const { settings, backend } = useAppState();
  const fromChunk = from ? splitChunkSize(from.chunkSeconds) : undefined;
  const initialTz = from?.timeZone ?? settings.defaultTimeZone;
  const [name, setName] = useState(initial.name ?? from?.name ?? '');
  // Until you type a name, New run fills one in: <goal or dataset>_<YYYYMMDDHHmm> (shared/run/runName.ts).
  const [nameTyped, setNameTyped] = useState(!!(initial.name ?? from?.name));
  const nameStamp = useMemo(() => new Date(), []);
  const [query, setQuery] = useState(initial.query ?? from?.query ?? template?.query ?? '');
  const [tz, setTz] = useState<TimeZoneMode>(initialTz);
  // New runs default to -2h@h to -1h@h: one whole hour that ended at least an hour ago, so its
  // events have arrived (no near-now warning). Both stay editable.
  const [startText, setStartText] = useState(() => toInputValue(from?.earliest ?? floorToHour(nowSec(), initialTz) - 7_200, initialTz));
  const [endText, setEndText] = useState(() => toInputValue(from?.latest ?? floorToHour(nowSec(), initialTz) - 3_600, initialTz));
  // The range a fresh page starts with (none for a copy): while it stands, the user hasn't picked one.
  const startRange = useRef(from ? undefined : `${startText}|${endText}`);
  /** The end was moved back SETTLE_SECONDS for the user (quick range or End 5 minutes ago): say so. */
  const [settledNote, setSettledNote] = useState(false);
  const [quickKey, setQuickKey] = useState<string | undefined>();
  const [chunkAmount, setChunkAmount] = useState(fromChunk?.amount ?? 1);
  const [unit, setUnit] = useState<ChunkUnit>(fromChunk?.unit ?? 'hours');
  const [order, setOrder] = useState<ChunkOrder>(from?.order ?? 'newest');
  const [concurrency, setConcurrency] = useState(from?.concurrency ?? settings.defaultConcurrency);
  const [startChoice, setStartChoice] = useState<StartChoice>(DEFAULT_START);
  // The goal picked under "Start from a goal" (two goals can share a delivery, so track the goal itself).
  const [goalId, setGoalId] = useState<TemplateId | undefined>(template?.id);
  // Send history results (Export results > Send to a destination, or Run again of such a run).
  const [hist, setHist] = useState<HistorySource | undefined>(initial.history ?? (from?.source?.kind === 'history' ? from.source : undefined));
  const [choice, setChoice] = useState<DeliveryChoice>(() => {
    const c: DeliveryChoice = initial.exportTo ? `export-${initial.exportTo.kind}` : from ? choiceFor(from) : template?.delivery ?? 'direct';
    return hist && c === 'search' ? 'export-lake' : c;
  });
  // A goal stays picked only while the delivery is still the one it chose. A migration stays picked
  // whatever the delivery: it chooses where the data comes from, and you choose where it goes.
  const goal = TEMPLATES.find((t) => t.id === goalId && (t.migrate || t.delivery === choice || (t.id === 'copy' && choice.startsWith('export-'))));
  /** Keep a copy (1.3.88): Start saves a copy (CopyModal) instead of starting one run. */
  const keepCopy = goal?.id === 'copy';
  /** The goal tiles collapse to one line once a goal is picked; Change opens them again. */
  const goalPicked = TEMPLATES.find((t) => t.id === goalId);
  const [goalOpen, setGoalOpen] = useState(false);
  /** Splunk: the SPL built from What to copy shows as one line until Edit SPL. */
  const [splEdit, setSplEdit] = useState(false);
  /** Delivery collapses to one line while it is still what the goal picked; Change shows every method. */
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const delivery: DeliveryMode = choice.startsWith('export-') ? 'export' : (choice as DeliveryMode);
  const exportKind: ExportKind = choice === 'export-search' ? 'search' : 'lake';
  const [exportDataset, setExportDataset] = useState(initial.exportTo?.datasetId ?? from?.export?.create?.baseId ?? from?.export?.datasetId ?? '');
  // New export datasets get _YYYYmmddHH (UTC) by default; Run again keeps the old run's choice.
  const [exportSuffix, setExportSuffix] = useState(from?.export?.create ? !!from.export.create.suffix : true);
  const repartition = initial.template === 'repartition';
  const [exportCreate, setExportCreate] = useState(repartition);
  // 1.3.133: a new dataset starts named after the run (Easy never shows an empty box), until the user types one.
  const datasetTyped = useRef(!!exportDataset);
  const typeDataset = useCallback((v: string) => { datasetTyped.current = !!v.trim(); setExportDataset(v); }, []);
  const [exportRetention, setExportRetention] = useState(from?.export?.create?.retentionDays ?? 30);
  const [exportTag, setExportTag] = useState(from?.export?.tag ?? true);
  // tee=true by default so each chunk's events show in its search job; older runs without it were off.
  const [exportTee, setExportTee] = useState(from?.export ? from.export.tee ?? false : true);
  // New Lake datasets are Search v2 unless the user picks v1.
  const [lakeVersion, setLakeVersion] = useState<LakeSearchVersion>(from?.export?.create?.searchVersion ?? from?.lake?.searchVersion ?? 'v2');
  // Lakehouse exports: an existing dataset, or a new one on an existing or new engine.
  const fromCreate = from?.export?.kind === 'search' ? from.export.create : undefined;
  const [lhMode, setLhMode] = useState<'existing' | 'new'>(fromCreate ? 'new' : 'existing');
  const [engineChoice, setEngineChoice] = useState<string>(fromCreate?.engineId ?? '');
  const [newEngineId, setNewEngineId] = useState(fromCreate?.newEngine ? fromCreate.engineId ?? '' : '');
  const [newEngineSize, setNewEngineSize] = useState<EngineSize>(fromCreate?.newEngine?.tierSize ?? '3xsmall');
  const [engines, setEngines] = useState<LakehouseEngine[]>();
  const [enginesError, setEnginesError] = useState<string>();
  const [lakeDatasets, setLakeDatasets] = useState<LakeDataset[]>();
  const [searchDatasets, setSearchDatasets] = useState<SearchDataset[]>();
  const [datasetsError, setDatasetsError] = useState<string>();
  const [groups, setGroups] = useState<WorkerGroup[]>();
  const [groupsError, setGroupsError] = useState<string>();
  const [group, setGroup] = useState<string>(from?.send?.group ?? settings.sendGroup);
  const [url, setUrl] = useState(from?.send?.url ?? '');
  // How Stream handles a direct run's events (shared/stream/streamRouting.ts). Copied runs keep their choice.
  const [routing, setRouting] = useState<StreamRouting>(() => loadedRouting(from?.send?.routing));
  const [tee, setTee] = useState(from?.send?.tee ?? true);
  const [deleteAfter, setDeleteAfter] = useState(from?.lake?.deleteAfterSend ?? true);
  const [autoSend, setAutoSend] = useState(from?.lake?.autoSend ?? false);
  // Lake cache: where the verified cache goes. Older runs had one Stream target.
  const [destinations, setDestinations] = useState<CacheDestination[]>(
    from?.lake?.destinations ?? [{ id: 'd1', kind: 'stream', send: { group: from?.send?.group ?? settings.sendGroup, url: from?.send?.url, tee: false, routing: { ...DEFAULT_ROUTING } } }],
  );
  const [rowLimit, setRowLimit] = useState(from?.rowLimit ?? settings.defaultRowLimit);
  // Generic HTTP API sources: most events the API returns per call (Exabeam: 3,000, no paging). 0 = none.
  const [sourceLimit, setSourceLimit] = useState(from?.sourceLimit ?? 0);
  const [autoSplit, setAutoSplit] = useState(from?.autoSplit ?? true);
  // 1.3.133: Expert can set how small a split goes (was always one minute).
  const [minChunkSec, setMinChunkSec] = useState(from?.minChunkSeconds ?? 60);
  const [retries, setRetries] = useState(from?.retries ?? settings.retries);
  const [timeoutMin, setTimeoutMin] = useState(from?.jobTimeoutMinutes ?? settings.jobTimeoutMinutes);
  const [verifyCounts, setVerifyCounts] = useState(!!from?.verifyCounts);
  // 1.3.134: approve the planned Stream cleanup now (Start review); off = it waits for approval after the run.
  const [approveCleanup, setApproveCleanup] = useState(from?.cleanupApproval === 'approved');
  const [lateRecount, setLateRecount] = useState(from?.lateRecountMinutes ?? 0);
  // Lake arrival check (routed Lake Destinations only): on unless Run again turned it off.
  const [lakeArrival, setLakeArrival] = useState(from?.lakeArrivalCheck !== false);
  const [lakeWait, setLakeWait] = useState(arrivalWaitSeconds({ lakeArrivalWaitSeconds: from?.lakeArrivalWaitSeconds }));
  const [fields, setFields] = useState<ExtraField[]>(from?.extraFields ?? []);
  // Event tags (off unless Run again had them) and the run's own results limit.
  const [tagsOn, setTagsOn] = useState(!!from?.tags?.templates.length);
  // Re-partition by hour: _time from the event's own field, and the new Lake dataset's layout.
  const [eventTimeOn, setEventTimeOn] = useState(!!from?.eventTime || repartition);
  const [eventField, setEventField] = useState(from?.eventTime?.field ?? '');
  const [eventUnit, setEventUnit] = useState<EventTimeUnit>(from?.eventTime?.unit ?? 'auto');
  const [eventZone, setEventZone] = useState(from?.eventTime?.zoneMinutes ?? 0);
  const [eventKeepSource, setEventKeepSource] = useState(!!from?.eventTime?.keepSource);
  const [lakeFormat, setLakeFormat] = useState<LakeFormat | undefined>(from?.export?.create?.format ?? 'json');
  const [tagField, setTagField] = useState(from?.tags?.field ?? DEFAULT_TAG_FIELD);
  const [tagTemplates, setTagTemplates] = useState<string[]>(from?.tags?.templates ?? ['ss_{YYmmddHH}']);
  const [maxResults, setMaxResults] = useState<number | undefined>(from?.maxResults);
  const [sizeBy, setSizeBy] = useState<'time' | 'events'>(from?.targetEvents ? 'events' : 'time');
  const [targetEvents, setTargetEvents] = useState(from?.targetEvents ?? DEFAULT_TARGET_EVENTS);
  const [adaptive, setAdaptive] = useState(from ? !!from.adaptive : true);
  // Coordinator safeguards (shared/app/flow.ts): on for new runs; Run again keeps the earlier run's choice.
  const [stallMin, setStallMin] = useState(from ? from.stallMinutes ?? 0 : DEFAULT_STALL_MINUTES);
  // Auto (1.3.98, Settings > Run control): throughput tuning on; Manual: off. Run again keeps the earlier run's.
  const [tune, setTune] = useState(from ? (from.control ?? (from.tuneConcurrency ? 'auto' : 'manual')) === 'auto' : settings.runControl !== 'manual');
  // Search sharing (1.3.90): this run never slows or pauses for other searches.
  const [noSharing, setNoSharing] = useState(!!from?.noSharing);
  const [sharingMode, setSharingMode] = useState<'advise' | 'ask' | 'auto' | undefined>(from?.sharingMode);
  // 1.3.134: Expert can use another Lake, and another cache retention, for this run than Settings'.
  const [runLakeId, setRunLakeId] = useState<string | undefined>(from?.export?.lakeId ?? from?.lake?.lakeId);
  const [cacheRetention, setCacheRetention] = useState<number | undefined>(from?.lake?.retentionDays);
  const [streamPressure, setStreamPressure] = useState(from?.streamPressure !== false);
  /** Stream Replay: the Collector and where Stream sends what it reads. */
  const [collect, setCollect] = useState<CollectConfig>(from?.collect ?? DEFAULT_COLLECT);
  const [launchGap, setLaunchGap] = useState(from ? from.launchGapSeconds ?? 0 : DEFAULT_LAUNCH_GAP_SECONDS);
  // 1.3.73 Pacing: exports wait for each chunk, with a pause after it, unless you change it (Settings has the defaults).
  const [waitPick, setWaitPick] = useState<boolean | undefined>(from?.waitForEach);
  const [pausePick, setPausePick] = useState<number | undefined>(from?.pauseSeconds);
  /** Resume a failed export: the field unique per event (undefined = the one Test query suggests). */
  const [keyPick, setKeyPick] = useState<string | undefined>(from?.export ? from.export.keyField ?? '' : undefined);
  const waitForEach = waitPick ?? (delivery === 'export' && settings.exportWaitForEach !== false);
  const pauseSeconds = pausePick ?? settings.exportPauseSeconds ?? DEFAULT_SETTINGS.exportPauseSeconds!;
  const settingsExportMax = settings.exportMaxEvents ?? DEFAULT_SETTINGS.exportMaxEvents!;
  // 1.3.134: Expert Limits can change it for this run (sizing only; nothing is saved with the run).
  const [runExportMax, setRunExportMax] = useState<number>();
  const exportMaxEvents = runExportMax ?? settingsExportMax;
  const [alertEvs, setAlertEvs] = useState<AlertEvent[]>(alertEvents(from?.alert));
  const [alertCadence, setAlertCadence] = useState<Pick<RunAlert, 'progressEveryJobs' | 'progressEveryMinutes' | 'limit'>>({ progressEveryJobs: from?.alert?.progressEveryJobs, progressEveryMinutes: from?.alert?.progressEveryMinutes, limit: from?.alert?.limit });
  const [stageMsgs, setStageMsgs] = useState(from?.stageMessages ?? true);
  const [alertNotify, setAlertNotify] = useState<NotifyTarget[]>(from?.alert?.notify ?? []);
  const [ackSecrets, setAckSecrets] = useState(false);
  const [ackOverlap, setAckOverlap] = useState(false);
  const [queriesOpen, setQueriesOpen] = useState(false);
  const [storage, setStorage] = useState<{ key: string; s?: ObjectsSummary; error?: string }>();
  const [editing, setEditing] = useState<Schedule>();
  // The Start dialog: plain confirm, or Approve and start when the run is over the approval thresholds.
  const [approve, setApprove] = useState<{ lines: string[]; changes: StreamChangePlan[]; splitParts: boolean; typed: string }>();
  const [usageGroups, setUsageGroups] = useState<UsageGroup[]>();
  const [usageError, setUsageError] = useState<string>();
  const [rowLimitTouched, setRowLimitTouched] = useState(!!from);
  // Runs always execute on Cribl (server-side). The browser engine only finishes older runs.
  const engine: EngineKind = 'backend';
  const [submitted, setSubmitted] = useState(false);
  /** Next was pressed on this step while it still had problems: show them as errors there. */
  const [triedStep, setTriedStep] = useState<number>();
  /** Entries filled in but not added (PendingEntries): block Next until added or cleared. */
  const [pendingEntries, setPendingEntries] = useState<Record<string, string>>({});
  const reportPending = useCallback((key: string, message: string | undefined) => {
    setPendingEntries((p) => {
      if ((p[key] ?? undefined) === message) return p;
      const next = { ...p };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
  }, []);
  const [starting, setStarting] = useState(false);
  const [test, setTest] = useState<TestResult>();
  /** What the count or the samples found; sizing is worked out from it below. */
  const [estimate, setEstimate] = useState<{ est?: Estimate; note?: string; sampled: boolean; key: string }>();
  const [suggesting, setSuggesting] = useState(false);
  /** You set tee yourself, so recommendations leave it alone. */
  const [teeTouched, setTeeTouched] = useState(!!from);
  const [teeNote, setTeeNote] = useState<string>();
  // Recommended chunks are on by default for a new run. Run again keeps the earlier run's sizing until
  // you turn them back on. Changing the size, unit or parallel searches at a time yourself turns them off.
  const [autoSize, setAutoSize] = useState(!from);
  const [preset, setPreset] = useState<PresetId>('balanced');
  const sizeGen = useRef(0);
  // 1.3.108: leaving New run makes any estimate in flight stale, so its loops stop starting sample searches.
  const sizeAbort = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { sizeGen.current++; sizeAbort.current?.abort(); }, []);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [saved, setSaved] = useState<RunTemplate[]>([]);
  const [billyOpen, setBillyOpen] = useState(false);
  const [allTips, setAllTips] = useState(false);
  // Step by step (the default) or every setting on one page.
  const [view, setView] = useState<'wizard' | 'form'>('wizard');
  // 1.3.117: Easy or Expert per section, remembered per user (src/lib/mode.ts, shared/app/sectionModes.ts).
  // The header's "All sections" sets the default (Settings has it too) and every section follows it.
  const [chunksMode, setChunksMode] = useSectionMode('chunks');
  const [runMode] = useSectionMode('howItRuns');
  const [limitsMode] = useSectionMode('limits');
  const [validateMode] = useSectionMode('validate');
  const [searchMode] = useSectionMode('search');
  const [rangeMode] = useSectionMode('range');
  const [renaming, setRenaming] = useState(false);
  const modePrefs = useModePrefs();
  const [wstep, setWstep] = useState(() => Math.min(2, Math.max(0, Math.round(initial.step ?? 0))));
  // The furthest wizard step reached: the preview draws later steps as not chosen yet.
  const [reached, setReached] = useState(0);
  useEffect(() => setReached((r) => Math.max(r, wstep)), [wstep]);
  const wizardTop = useRef<HTMLDivElement>(null);
  /** The step's own header (title, what it decides, what's chosen so far): where every step change lands. */
  const stepHead = useRef<HTMLDivElement>(null);
  // The page header (and, step by step, the stepper) stay pinned at the top; its height places the
  // pinned Summary column below it and gives each step at least the window's height, so the step's
  // button bar (pinned at the bottom) sits in the same place on every step (1.3.60).
  const [pinRef, pinH = 0] = useHeight<HTMLDivElement>();
  // Preview mode's banner is pinned at the top too: the header pins just below it.
  const [bannerH, setBannerH] = useState(0);
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.preview-banner-sticky');
    if (!el || typeof ResizeObserver === 'undefined') { setBannerH(0); return; }
    const ro = new ResizeObserver(() => setBannerH(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const topH = pinH + bannerH;
  // The step's button bar, pinned at the bottom: the pinned Summary column stops above it.
  const [barRef, barH = 0] = useHeight<HTMLDivElement>();
  const bottomH = view === 'wizard' ? barH : 0;
  const fresh = !from && !initial.template && !initial.exportTo && !initial.query;
  useEffect(() => {
    if (!fresh) return;
    let live = true;
    store.templates().then((t) => live && setSaved(t), () => undefined);
    return () => {
      live = false;
    };
  }, [fresh]);


  // Search datasets feed the Dataset picker (and the Lakehouse export targets).
  const [sourceError, setSourceError] = useState<string>();
  useEffect(() => {
    reads.searchDatasets().then(setSearchDatasets, (e: unknown) => setSourceError(errMsg(e)));
  }, []);
  const sourceItems = useMemo(
    () =>
      (searchDatasets ?? [])
        .filter((d) => listedDataset(d.id) && shownInPreview(d.id))
        .map((d) => ({ id: d.id, label: d.id, description: [datasetSource(d), d.description].filter(Boolean).join(' · ') })),
    [searchDatasets],
  );

  // Load export targets the first time an export option is chosen.
  useEffect(() => {
    if (delivery !== 'export' && delivery !== 'lake') return;
    const fail = (e: unknown) => setDatasetsError(errMsg(e));
    if (delivery === 'lake') {
      if (!lakeDatasets && destinations.some((d) => d.kind === 'lake')) reads.lakeDatasets(settings.lakeId).then(setLakeDatasets).catch(fail);
      if (destinations.some((d) => d.kind === 'search')) {
        if (!searchDatasets) reads.searchDatasets().then(setSearchDatasets).catch(fail);
        if (!engines && !enginesError) reads.engines().then(setEngines, (e: unknown) => setEnginesError(errMsg(e)));
      }
      return;
    }
    if (exportKind === 'lake' && !lakeDatasets) reads.lakeDatasets(settings.lakeId).then(setLakeDatasets).catch(fail);
    if (exportKind === 'search' && !searchDatasets) reads.searchDatasets().then(setSearchDatasets).catch(fail);
    if (exportKind === 'search' && !engines && !enginesError)
      reads.engines().then(setEngines, (e: unknown) => setEnginesError(errMsg(e)));
  }, [delivery, exportKind, lakeDatasets, searchDatasets, settings.lakeId, engines, enginesError, destinations]);
  const watchingRuns = view === 'form' || wstep === 1;
  const { summaries, summariesAt, summariesBusy, outside, refreshSummaries } = useRunningSummaries(watchingRuns);
  useEffect(() => {
    refreshSummaries();
    if (initial.scheduleId) store.getSchedule(initial.scheduleId).then(setEditing, () => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    reads.workerGroups().then(setGroups).catch((e) => setGroupsError(errMsg(e)));
    reads.usageGroups().then(setUsageGroups, (e: unknown) => setUsageError(errMsg(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The row limit follows the results limit chunks really run under, until you set it yourself.
  // Concurrent-search limit from the Usage Group, when it is a plain count (shared/plan/stagger.ts).
  // What Cribl Search allows (Usage Groups, dynamic concurrency, CPUs) and what is free now.
  // Read again when the app's own sizing searches finish (1.3.70): while they run they take slots.
  const [capNonce, setCapNonce] = useState(0);
  const capacity = useSearchCapacity(true, capNonce);
  const searchCap = useMemo(() => capacity?.now ?? (usageGroups ? capacityOf(usageGroups, appMemberIds()) : undefined), [capacity, usageGroups]);
  const concurrencyCeiling = concurrencyMax(settings.maxConcurrency, capacity ?? undefined);
  const usageLimit = usageGroups ? effectiveResultsLimit(usageGroups, groupFor(usageGroups, appMemberIds())).effective : undefined;
  useEffect(() => {
    if (rowLimitTouched) return;
    const n = maxResults ?? usageLimit;
    if (n) setRowLimit(n);
  }, [usageLimit, maxResults, rowLimitTouched]);
  // Events per search goes up to the Usage Group's results limit (1.3.76), the most one search keeps.
  const eventsMax = usageLimit;
  useEffect(() => {
    if (eventsMax && targetEvents > eventsMax) setTargetEvents(eventsMax);
  }, [eventsMax, targetEvents]);

  // Re-express the times when the zone changes so the instants stay the same.
  const changeTz = (next: TimeZoneMode) => {
    const s = fromInputValue(startText, tz);
    const e = isNowText(endText) ? undefined : fromInputValue(endText, tz);
    if (s !== undefined) setStartText(toInputSeconds(s, next));
    if (e !== undefined) setEndText(toInputSeconds(e, next));
    setTz(next);
  };
  const earliest = fromInputValue(startText, tz);
  const endsNow = isNowText(endText);
  const latest = parseEnd(endText, tz, nowSec());
  const chunkSeconds = toSeconds(chunkAmount || 0, unit);
  const runIdPreview = useMemo(() => newRunId(), []);

  // Migrate from Splunk: the goal's panel builds the query and RunConfig.splunk (components/SplunkPanel).
  const [splunkDraft, setSplunkDraft] = useState<SplunkDraft>(() => draftFromConfig(from?.splunk));
  const splunkOn = !hist && (goalId === 'splunk' || (goalId === undefined && !!from?.splunk));
  // Migrate from another tool (Exabeam, Grafana, … or any API): components/VendorPanel and shared/sources/vendors.ts.
  const goalVendor = TEMPLATES.find((t) => t.id === goalId)?.vendor;
  const [vendorDraft, setVendorDraft] = useState<VendorDraft>(() => vendorDraftFrom(from?.vendor, goalVendor));
  const vendorOn = !hist && !splunkOn && (!!goalVendor || (goalId === undefined && !!from?.vendor));
  useEffect(() => {
    // A different tool's goal: start its panel afresh (any API keeps the tool picked inside it).
    if (goalVendor && goalVendor !== 'api' && vendorDraft.vendor !== goalVendor) setVendorDraft(vendorDraftFrom(undefined, goalVendor));
    if (goalVendor === 'api' && !vendorById(vendorDraft.vendor)?.generic) setVendorDraft(vendorDraftFrom(undefined, 'api'));
  }, [goalVendor]); // eslint-disable-line react-hooks/exhaustive-deps
  const vendorParts = useMemo(() => (vendorOn ? vendorDraftParts(vendorDraft, (searchDatasets ?? []).map((d) => d.id)) : undefined), [vendorOn, vendorDraft, searchDatasets]);
  const vendorName = vendorOn ? vendorById(vendorDraft.vendor)?.name : undefined;
  /** The tool whose panel builds the query (it is read-only then). */
  const builtBy = splunkOn ? 'Splunk' : vendorName;
  const splunkCfg = splunkOn ? draftToConfig(splunkDraft) : vendorParts?.splunk;
  const splunkPaged = splunkCfg?.mode === 'paged';
  // Migrating: the Search box shows the tool's own query (Simple) and the KQL built around it (Advanced).
  const [queryView, setQueryView] = useState<'simple' | 'advanced'>('simple');
  const vendorStream = vendorOn ? resolveVendor({ vendor: vendorDraft.vendor, backend: vendorDraft.backend, stream: vendorDraft.stream, custom: vendorDraft.vendor === CUSTOM_ID ? vendorDraft.custom : undefined }).stream : undefined;
  const sourceQuery: { label: string; value: string; placeholder: string; help: string; required: boolean; set: (v: string) => void } | undefined =
    splunkOn && splunkDraft.source !== 'archive'
      ? {
          label: 'Splunk search (SPL)', value: draftSpl(splunkDraft), placeholder: 'index=main sourcetype=access_combined status>=500', required: true,
          help: 'Type it as in Splunk\'s search bar: index=…, sourcetype=…, | stats … Leave out earliest= and latest=: each chunk sends Splunk its own window. Advanced shows the KQL the app wraps around it.',
          set: (v: string) => setSplunkDraft((d) => ({ ...d, ownSpl: true, spl: v })),
        }
      : vendorOn && vendorStream?.query
        ? {
            label: vendorStream.query.label, value: vendorDraft.query, placeholder: vendorStream.query.placeholder, required: !vendorStream.query.default,
            help: `${vendorStream.query.help}${vendorStream.query.default ? ` Empty means ${vendorStream.query.default}.` : ''} No time range: each chunk sends its own window. Advanced shows the KQL the app wraps around it.`,
            set: (v: string) => setVendorDraft((d) => ({ ...d, query: v })),
          }
        : undefined;
  const simpleQuery = !!builtBy && !!sourceQuery && queryView === 'simple';
  // Test query's window (Step 1): the first chunk's by default, or a recent span, or one you type.
  const [testOver, setTestOver] = useState<TestOver>('all');
  /** Events Test query reads (1.3.76), 20 by default since 1.3.80. */
  const [testEventsIn, setTestEvents] = useState<number | undefined>(undefined);
  const testN = testEventsOf(testEventsIn);
  const [testShowAll, setTestShowAll] = useState(false);
  // Stream Replay names itself after what the Collector reads (its dataset, bucket or Collector id).
  const replayFrom = delivery === 'collect' ? (collect.source.kind === 'lake' ? collect.source.dataset : collect.source.kind === 's3' ? collect.source.bucket : collect.source.id) : undefined;
  const nameBase = defaultRunBase(TEMPLATES.find((t) => t.id === goalId)?.title, delivery === 'collect' ? (replayFrom ? [replayFrom] : []) : datasetsInQuery(query));
  useEffect(() => {
    if (!nameTyped) setName(defaultRunName(nameBase, nameStamp));
  }, [nameTyped, nameBase, nameStamp]);
  useEffect(() => {
    if (!splunkOn) return;
    const q = draftQuery(splunkDraft);
    if (q !== undefined) setQuery((old) => (old === q ? old : q));
    if (splunkDraft.source === 'oneshot') setSourceLimit((v) => v || SPLUNK_ONESHOT_LIMIT);
  }, [splunkOn, splunkDraft]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!vendorParts) return;
    setQuery((old) => (old === vendorParts.query ? old : vendorParts.query));
    setSourceLimit(vendorParts.sourceLimit ?? 0);
  }, [vendorParts?.query, vendorParts?.sourceLimit]); // eslint-disable-line react-hooks/exhaustive-deps

  // A Generic HTTP API dataset in the query: its time arguments and limit per call need care (SEARCH-15283).
  const httpSource = !hist && datasetsInQuery(query).some((id) => searchDatasets?.find((d) => d.id === id)?.type === HTTP_DATASET_TYPE);
  // Resume (1.3.73): a field unique per event, from the test events (CloudTrail's eventID).
  const keySuggestion = useMemo(() => (test?.state === 'done' && test.rows?.length ? suggestKeyField([...new Set(test.rows.slice(0, 50).flatMap((r) => Object.keys(r)))]) : undefined), [test]);
  const keyField = (keyPick ?? keySuggestion ?? '').trim();
  const keyProblem = keyField ? validateKeyField(keyField) : undefined;
  const creatingDataset = delivery === 'export' && (exportKind === 'lake' ? exportCreate : lhMode === 'new');
  useEffect(() => {
    if (datasetTyped.current || !creatingDataset) return;
    const id = datasetIdFromName(name);
    if (id) setExportDataset(id);
  }, [creatingDataset, name]);
  const collecting = delivery === 'collect';
  const baseConfig: RunConfig = buildRunConfig({
    name, collecting, query, earliest, latest, chunkSeconds, chunkAmount, unit, order, concurrency, delivery, group, url, tee, routing, collect,
    exportKind, exportDataset, settings, exportCreate, exportRetention, lakeVersion, exportSuffix, lakeFormat, lhMode, engineChoice, newEngineId,
    newEngineSize, exportTag, exportTee, keyField, runIdPreview, deleteAfter, autoSend, destinations, rowLimit, httpSource, splunkPaged, sourceLimit,
    splunkCfg, vendorParts, autoSplit, minChunkSeconds: minChunkSec, retries, timeoutMin, tz, fields, tagsOn, tagTemplates, tagField, eventTimeOn, eventField, eventUnit, eventZone,
    eventKeepSource, maxResults, sizeBy, targetEvents, adaptive, stallMin, tune, noSharing, sharingMode, runLakeId, cacheRetention, streamPressure, launchGap, waitForEach, pauseSeconds,
    alertEvs, alertNotify, alertCadence, stageMsgs, verifyCounts, lateRecount, approveCleanup,
  });
  const config = hist ? asHistoryRun(baseConfig, hist.jobs, hist.from) : baseConfig;
  // Only runs routed to a Cribl Lake Destination carry the Lake arrival settings.
  const stagedLake = stagedLakeOutputs(config);
  if (stagedLake.length) {
    if (!lakeArrival) config.lakeArrivalCheck = false;
    else if (lakeWait !== LAKE_ARRIVAL_MIN_SECONDS) config.lakeArrivalWaitSeconds = lakeWait;
  }
  const issues = hist || (builtBy && !query.trim()) ? [] : checkQuery(query, delivery);
  // Each problem with the step it is fixed on, so Still needed can say where (no step: not yours to fix).
  const queryDatasets = useMemo(() => datasetsInQuery(query), [query]);
  const queryDataset = queryDatasets[0];
  // How the source is partitioned (shared/sources/partitions.ts): a day-partitioned source is offered Event
  // time once, and chunks are aligned to whole days. New Lake datasets are JSON by default; this goal picks Parquet.
  const srcDataset = searchDatasets?.find((d) => d.id === queryDataset);
  // Generic HTTP API datasets don't get the time range (SEARCH-15283); others need no advice.
  const queryHttp = useMemo(() => (hist ? [] : (searchDatasets ?? []).filter((d) => d.type === HTTP_DATASET_TYPE && queryDatasets.includes(d.id))), [hist, searchDatasets, queryDatasets]);
  // Generic HTTP providers' endpoints, read once each, so the advice can name the API's own arguments.
  const providers = useHttpProviders(queryHttp);
  const provAdvice = useMemo(() => {
    for (const d of queryHttp) {
      const pv = d.provider ? providers[d.provider] : undefined;
      if (pv) return { ...providerAdvice(query, d, pv), datasetId: d.id };
    }
    return undefined;
  }, [queryHttp, providers, query]);
  // The provider takes time arguments the query doesn't pass: add them as {{earliest}}/{{latest}} by
  // itself, once per dataset (removing them again is the user's call), with Undo in the advice.
  const autoTimeArgs = useRef(new Set<string>());
  const [timeArgsUndo, setTimeArgsUndo] = useState<{ before: string; after: string }>();
  useEffect(() => {
    if (!provAdvice?.fix || autoTimeArgs.current.has(provAdvice.datasetId)) return;
    autoTimeArgs.current.add(provAdvice.datasetId);
    setTimeArgsUndo({ before: query, after: provAdvice.fix });
    setQuery(provAdvice.fix);
  }, [provAdvice]); // eslint-disable-line react-hooks/exhaustive-deps
  const undoable = timeArgsUndo && timeArgsUndo.after === query ? timeArgsUndo : undefined;
  const setupIssues: Array<Omit<SetupIssue, 'step'> & { step?: SetupIssue['step'] }> = validateSetup(config, settings);
  // Every other variable the provider uses must be set in the query: Cribl fails the search otherwise
  // ("must be set to exact values by Provider", live 2026-12-09). Only the user knows the value.
  // (A Splunk job + pages run fills sid, offset and count itself.)
  const unsetProviderArgs = provAdvice && !splunkPaged ? provAdvice.missing.filter((m) => !provAdvice.params.some((x) => x.name === m && x.time)) : [];
  if (unsetProviderArgs.length) setupIssues.push({ step: 0, message: `Set ${unsetProviderArgs.join(' and ')} in the query (for example ${unsetProviderArgs.map((n) => `${n}='…'`).join(' ')}): the ${provAdvice?.datasetId} provider uses ${unsetProviderArgs.length > 1 ? 'them' : 'it'}, and Cribl fails the search without ${unsetProviderArgs.length > 1 ? 'them' : 'it'}.` });
  if (eventTimeOn && !eventField.trim()) setupIssues.push({ step: 1, message: 'Partition time: choose the event\'s time field (Load an example event lists them), or use _time.' });
  if (earliest === undefined && !hist) setupIssues.unshift({ step: 1, message: 'Enter a valid start date and time.' });
  if (latest === undefined && !hist) setupIssues.unshift({ step: 1, message: 'Enter a valid end date and time.' });
  // The name the new dataset gets if the run starts now (with the suffix, the current UTC hour).
  const newDatasetName = withDatasetSuffix(config, Date.now()).export?.datasetId ?? exportDataset.trim();
  const nameConflict =
    delivery === 'export' && exportKind === 'lake' && exportCreate && lakeDatasets && exportDataset.trim()
      ? lakeNameConflict(newDatasetName, lakeDatasets)
      : undefined;
  if (nameConflict) setupIssues.push({ step: 2, message: nameConflict });
  for (const m of Object.values(pendingEntries)) setupIssues.push({ step: 2, message: m });
  const engineBlockers = !backend
    ? ['Checking that the server-side engine is available…']
    : !backend.available
      ? [`Runs execute on Cribl, and the server-side engine is not available: ${backend.reason}`]
      : [];
  setupIssues.push(...engineBlockers.map((message) => ({ message })));
  const findings = useMemo(() => scanConfig(config), [JSON.stringify(config.extraFields), JSON.stringify(config.tags?.templates), config.send?.url, config.alert?.send?.url]); // eslint-disable-line react-hooks/exhaustive-deps
  if (findings.length && !ackSecrets) setupIssues.push({ step: 2, message: 'Check the possible secrets or personal data in that warning, then tick its box.' });
  const target = deliveryTarget(config);
  const overlaps = useMemo(
    () => (summaries && earliest !== undefined && latest !== undefined ? findOverlaps(config, summaries, target) : []),
    [summaries, target, earliest, latest, query, delivery], // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (overlaps.length && !ackOverlap) setupIssues.push({ step: 2, message: 'Earlier runs delivered this time range to the same destination. To deliver it again, tick "Deliver them anyway" in that warning.' });
  const errors = setupIssues.map((i) => i.message);
  const n = hist ? historyChunks(hist).length : earliest !== undefined && latest !== undefined ? countChunks(earliest, latest, chunkSeconds) : 0;
  // The most chunks a run may have: 10% under Cribl Search's Search history job limit by default (1.3.67).
  const limit = chunkLimit(settings);
  const maxChunks = limit.max;
  const parts = n > maxChunks ? splitIntoParts(config, maxChunks) : undefined;
  const plan = useMemo(
    () => (hist ? historyChunks(hist).slice(0, maxChunks) : n > 0 && n <= maxChunks ? planChunks(earliest!, latest!, chunkSeconds) : []),
    [earliest, latest, chunkSeconds, n, maxChunks, hist],
  );

  // Section status for the progress stepper and the summary.
  const queryOk = hist ? hist.jobs.length > 0 : collecting ? !validateCollect(collect).length : !!query.trim() && !issues.some((i) => i.level === 'error');
  const timeOk = hist ? n > 0 : earliest !== undefined && latest !== undefined && latest > earliest && n > 0 && n <= maxChunks;
  const deliveryOk =
    collecting
      ? !validateCollectTarget(collect).length
      : delivery === 'export'
      ? !!config.export && !validateExportTarget(config.export)
      : delivery === 'search'
        ? true
        : delivery === 'lake'
          ? !validateDestinations(config.lake?.destinations ?? []).length
          : !!config.send && !validateSendTarget(config.send);
  const timeAdvice = hist || splunkPaged ? undefined : (provAdvice ?? httpTimeAdvice(query, queryDatasets.map((id) => ({ id, type: searchDatasets?.find((d) => d.id === id)?.type }))));
  const srcAdvice = useMemo(() => (srcDataset ? partitionAdvice(srcDataset) : undefined), [srcDataset]);
  const prefilledFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!srcAdvice?.coarse || !srcDataset || prefilledFor.current === srcDataset.id || from) return;
    prefilledFor.current = srcDataset.id;
    if (!eventField.trim() && srcAdvice.eventTime) { setEventField(srcAdvice.eventTime.field); setEventUnit(srcAdvice.eventTime.unit); }
  }, [srcAdvice, srcDataset]); // eslint-disable-line react-hooks/exhaustive-deps
  const tagSuggestions = useMemo(
    () => suggestTags({ datasets: queryDatasets, delivery, exportKind, sourceKinds: queryDatasets.map((d) => searchDatasets?.find((x) => x.id === d)?.type ?? '') }),
    [queryDatasets, delivery, exportKind, searchDatasets],
  );
  const rawTips = useMemo(
    () => queryTips({ query, delivery, tee: delivery === 'direct' ? tee : undefined, estimate: estimate?.est, rangeSeconds: earliest !== undefined && latest !== undefined ? latest - earliest : undefined }),
    [query, delivery, tee, estimate?.est, earliest, latest],
  );
  const projected = useMemo(() => projectedFields(query), [query]);
  const waves = Math.ceil(n / Math.max(1, concurrency));
  const estimateMs = test?.state === 'done' && test.ms ? waves * test.ms : undefined;
  const stepVariant = (ok: boolean, touched: boolean) => (ok ? 'complete' : touched || submitted ? 'current' : 'waiting');
  function countBy(field: string) {
    setQuery((q) => `${trimTrailingPipe(q)} | summarize count() by ${/^[A-Za-z_][A-Za-z0-9_]*$/.test(field) ? field : `["${field}"]`}`);
    setFieldsOpen(false);
  }

  // Ctrl/Cmd+Enter starts the run from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('start-run')?.click();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const exportItems =
    exportKind === 'lake'
      ? (lakeDatasets ?? []).filter((d) => listedDataset(d.id) && !d.deletionStartedAt).map((d) => ({ id: d.id, label: d.id, description: d.description }))
      : (searchDatasets ?? []).filter((d) => d.lakehouse).map((d) => ({ id: d.id, label: d.id, description: d.description }));
  if (exportDataset && !exportItems.some((i) => i.id === exportDataset)) exportItems.unshift({ id: exportDataset, label: exportDataset, description: undefined });
  const groupItems = [
    { id: 'default', label: 'default' },
    ...(groups ?? []).filter((g) => g.id !== 'default').map((g) => ({ id: g.id, label: g.name === g.id ? g.id : `${g.name} (${g.id})` })),
    { id: CUSTOM_URL_GROUP, label: 'Custom URL (IP or DNS name of an HTTP Source)…' },
  ];

  // All time (the default since 1.3.61) only for Cribl datasets; elsewhere the run's range.
  // The field that holds each event's own time, from Test query's events (1.3.65, shared/sources/eventTime.ts).
  const timeSuggestion = useMemo(() => (test?.state === 'done' && test.rows?.length && !splunkCfg ? suggestEventTime(test.rows) : undefined), [test, splunkCfg]);
  const testSpan = useMemo(() => (test?.state === 'done' && test.all && test.rows ? eventSpan(test.rows) : undefined), [test]);
  const allTimeOk = allTimeAllowed({ builtBy, httpSource, timeTokens: hasTimeTokens(query) });
  const testOn = effectiveTestOver(testOver, allTimeOk);
  function currentTestWindow() {
    const firstChunk = plan.length ? (order === 'newest' ? plan[plan.length - 1] : plan[0]) : undefined;
    return testWindow(testOn, firstChunk, Math.floor(Date.now() / 1000), { earliest, latest });
  }
  const testLabel = testOn === 'all' ? 'all time' : testOn === 'first' ? "the first chunk's window" : testOn === 'range' ? "the run's time range" : (TEST_OVER_ITEMS.find((i) => i.id === testOn)?.label ?? '').toLowerCase();
  // The Fields panel: a dataset whose provider needs arguments is sampled through the built query.
  const fieldsSample = (() => {
    if (!builtBy || splunkPaged || !query.trim()) return undefined;
    const w = currentTestWindow();
    if ('error' in w) return undefined;
    const q = splunkOn && splunkCfg ? oneshotQuery({ ...splunkCfg, spl: `${splunkCfg.spl} | head 500` }) : `${query} | limit 500`;
    return { query: q, earliest: w.earliest, latest: w.latest, label: `in ${testLabel}` };
  })();
  async function runTest() {
    if (!query.trim()) return;
    const w = currentTestWindow();
    if ('error' in w) return setTest({ state: 'error', message: w.error });
    const first = w;
    setTest({ state: 'running' });
    setTestShowAll(false);
    const t0 = Date.now();
    try {
      if (splunkCfg?.mode === 'paged') {
        // Job + pages: start the Splunk job for the first window, wait for it, read the first 20 events.
        const window = `${fmtTime(first.earliest, tz)} to ${fmtTime(first.latest, tz)} (${tzLabel(tz)})`;
        const r = await testPaged(api, splunkCfg, first.earliest, first.latest, 20);
        setTest({ state: 'done', rows: r.rows, total: r.expected ?? r.rows.length, ms: Date.now() - t0, window: `${window}; ${jobTool(splunkCfg)} ${splunkCfg.api === 'xsiam' ? 'query' : 'job'} ${r.sid}${r.expected !== undefined ? `, ${fmtNum(r.expected)} events in this window` : ''}` });
        return;
      }
      // All time: the first events Cribl finds (Events to read), unsorted, so it stops early instead of sorting everything.
      const all = testOn === 'all';
      const q = all ? allTimeQuery(query, trimTrailingPipe, testN) : previewQuery(query, 'first', testN);
      const filled = hasTimeTokens(q) ? fillTimeTokens(q, first.earliest, first.latest) : undefined;
      const window = all ? `all time, the first ${fmtNum(testN)} events Cribl finds (in no particular order)` : `${fmtTime(first.earliest, tz)} to ${fmtTime(first.latest, tz)} (${tzLabel(tz)})`;
      let id = '';
      // A test that failed because Cribl couldn't provision compute never read anything: run it once more.
      for (let attempt = 1; ; attempt++) {
        id = await api.createJob(q, first.earliest, first.latest);
        await store.trackJob({ id, query: filled ?? q, source: 'New run · Test query', at: Date.now(), earliest: first.earliest, latest: first.latest }).catch(quiet('NewRunPage'));
        try {
          await api.waitForJob(id, {
            timeoutMs: 120_000,
            timeoutMessage: `The test search is taking longer than 2 minutes. It keeps running in the background as job ${id}; open it from Jobs and logs.`,
            onProvisioning: (p) => setTest((t) => (t?.state === 'running' ? { state: 'running', provisioning: p } : t)),
          });
          break;
        } catch (e) {
          if (e instanceof ProvisioningError && attempt < 2) continue;
          throw e;
        }
      }
      const res = await api.results(id, testN);
      const ds = datasetsInQuery(query);
      setTest({ state: 'done', all, rows: res.rows, total: res.total, ms: Date.now() - t0, window, range: { earliest: first.earliest, latest: first.latest }, ...(ds.length === 1 && !httpSource ? { dataset: ds[0] } : {}), ...(filled ? { filled } : {}), ...(httpSource && stampedWithWindowEnd(res.rows, first.latest) ? { stamped: true } : {}) });
    } catch (e) {
      setTest({ state: 'error', message: errMsg(e) });
    }
  }

  // Migrate from Splunk, oneshot: Splunk counts the window (a oneshot call stops at 50,000).
  const measure = (e: number, l: number, my: number): Promise<Sample> => measureWindow(api, query, e, l, () => my === sizeGen.current, splunkCfg?.mode === 'oneshot' ? splunkSizeQuery(splunkCfg) : undefined);

  /**
   * Estimates the data cheaply. Ranges up to a day are counted in full (one search). Longer ranges are
   * sampled: six 10-minute windows spread across the range, three at a time, scaled up to the whole
   * range. The samples also time the searches, which says how hard the data is to search.
   * A newer estimate supersedes an older one; its searches are canceled and its answer ignored.
   */
  // Fit the range to a bucket's objects (1.3.69, shared/sources/objectsRange.ts). The estimate's listing says what
  // the range holds; when it holds nothing, one listing over all time (canceled if the query or range
  // changes) finds where the bucket's objects are. Only S3, Azure Blob, GCS and Security Lake datasets.
  const bucketOk = !splunkCfg && !vendorOn && !collecting && !hist && bucketCheckable(queryDatasets.map((id) => searchDatasets?.find((d) => d.id === id)?.type));
  const storageNow = storage?.s && earliest !== undefined && latest !== undefined && storage.key === `${query}|${earliest}|${latest}` ? storage.s : undefined;
  const inRange = bucketOk && storageNow ? extentOf(storageNow) : undefined;
  const bucketKey = inRange && !inRange.objects ? `${query}|${earliest}|${latest}` : undefined;
  const bucketAll = useBucketExtent(bucketKey, queryDatasets);
  const bucketAdvice = inRange && earliest !== undefined && latest !== undefined
    ? rangeAdvice(inRange, bucketAll?.key === bucketKey ? bucketAll?.x : undefined, earliest, latest, Math.floor(Date.now() / 1000),
      (x) => fromInputValue(`${toInputValue(x, tz).slice(0, 10)}T00:00`, tz) ?? Math.floor(x / 86_400) * 86_400, SETTLE_SECONDS)
    : undefined;
  const bucketChecking = !!bucketKey && bucketAll?.key === bucketKey && bucketAll.running;

  // All time and the data's first event (1.3.83, shared/sources/dataExtent.ts). Lakehouse datasets carry their
  // first and last event; Lake datasets list their objects' hours and buckets their oldest object (both
  // read no data), found as soon as the datasets are picked. A range that starts well before the data is
  // trimmed to the first event's hour, with Undo. Migrate to Lakehouse and Re-partition start at All time.
  // 1.3.120: Stream Replay has All time too. A Lake dataset, a Search dataset copied into an S3
  // Collector, or a saved Cribl Lake Collector use that dataset's extent (as a search would); a saved or
  // S3 Collector whose path holds the date finds it from the folders it lists (shared/stream/collectExtent.ts).
  const cs = collect.source;
  const savedKey = collecting && cs.kind === 'saved' && cs.id ? `${collect.group}|${cs.id}` : undefined;
  const [savedJob, setSavedJob] = useState<{ key: string; job?: Record<string, unknown> }>();
  useEffect(() => {
    if (!savedKey || savedJob?.key === savedKey || cs.kind !== 'saved') return;
    let live = true;
    api.savedCollector(collect.group, cs.id).then((job) => { if (live) setSavedJob({ key: savedKey, job }); }, () => { if (live) setSavedJob({ key: savedKey }); });
    return () => { live = false; };
  }, [savedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const savedNow = savedKey && savedJob?.key === savedKey ? savedJob : undefined;
  const savedLake = (savedNow?.job?.collector as { type?: string; conf?: { dataset?: unknown } } | undefined);
  const collectIds = !collecting ? undefined
    : cs.kind === 'lake' ? (cs.dataset ? [cs.dataset] : [])
    : cs.kind === 's3' && cs.fromDataset ? [cs.fromDataset]
    : savedLake?.type === 'cribl_lake' && typeof savedLake.conf?.dataset === 'string' ? [savedLake.conf.dataset] : undefined;
  const listJob = useMemo(() => !collecting || collectIds ? undefined
    : cs.kind === 'saved' ? savedNow?.job
    : cs.kind === 's3' && cs.bucket ? buildCollector({ ...cs, newRuleset: undefined }, 'First event (not saved)') : undefined,
  [collecting, collectIds, cs, savedNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const extentIds = collectIds ?? queryDatasets;
  const collectorWhy = !collecting || collectIds ? undefined
    : cs.kind === 'saved' ? (!cs.id ? 'Choose the Collector first.' : savedNow ? (savedNow.job ? collectorAllTimeBlocked(savedNow.job) : 'Could not read the saved Collector.') : 'Loading the Collector…')
    : cs.kind === 's3' && !cs.bucket ? 'Enter the bucket first.' : collectorAllTimeBlocked(listJob);
  const listKey = collecting && !collectIds && listJob ? `collector|${collect.group}|${cs.kind === 'saved' ? cs.id : JSON.stringify((listJob.collector as { conf?: unknown }).conf)}` : undefined;
  const listFinder = useMemo(() => listKey && listJob
    ? (signal: AbortSignal) => collectorFirstEvent(api, collect.group, listJob, { saved: cs.kind === 'saved', signal })
    : undefined, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 1.3.127: All time is the shared useAllTime (New benchmark uses it too). A Collector without a
  // Search dataset is found by listing its folders; everything else by its datasets.
  const allTimeSrc: AllTimeSource = collecting && !collectIds
    ? { key: collectorWhy ? undefined : listKey, sets: [], finder: listFinder, why: collectorWhy, waiting: !!collectorWhy && ALL_TIME_WAITING.has(collectorWhy), noun: 'source',
      how: 'Stream lists the Collector\'s oldest folders (read-only: no files are read, nothing is saved, and each list job is cancelled once it answers)' }
    : datasetsSource(extentIds, searchDatasets, { blocked: splunkCfg || vendorOn || hist ? 'All time is for Cribl Lake, Lakehouse and bucket datasets.' : undefined, noun: collecting ? 'source' : 'dataset' });
  const allTime = useAllTime(allTimeSrc, {
    tz, quickKey, earliest, latest,
    // Goals that copy a whole dataset start at All time once the first event is known.
    initialWant: !from && (initial.template === 'migrate' || initial.template === 'repartition' || initial.template === 'copy'),
    onApply: (r) => {
      setStartText(toInputSeconds(r.earliest, tz));
      setEndText(toInputSeconds(r.latest, tz));
      setSettledNote(true);
      // 1.3.122: the button reads All time while this range stands (any other pick clears it).
      setQuickKey(ALL_TIME_KEY);
      setTrimmed(undefined);
    },
  });
  const extentKey = allTimeSrc.key;
  const { extentNow, want: wantAllTime, setWant: setWantAllTime, stop: stopFind, drop: dropAllTime } = allTime;
  const allTimeWaiting = !!allTimeSrc.why && !!allTimeSrc.waiting;
  // 1.3.123: the find goes on in the other steps (it lives on this page). Until it is found the range
  // isn't the data's, so Start waits for it and Processing says so.
  const findingAllTime = wantAllTime && !!extentNow?.running;
  if (findingAllTime) setupIssues.push({ step: 2, message: 'Still finding where the data starts (All time): Start waits for it, and the range and the chunks update when it is found.' });
  else if (wantAllTime && !extentKey && allTimeWaiting) setupIssues.push({ step: 0, message: collecting ? 'All time: choose the source, so the app can find where its data starts.' : 'All time: pick the dataset, so the app can find where its data starts.' });
  // Trim a range that starts well before the data; Undo puts it back and keeps it.
  const [trimmed, setTrimmed] = useState<{ from: string; to: number; key: string }>();
  const kept = useRef(new Set<string>());
  const trimKey = extentKey && earliest !== undefined && latest !== undefined ? `${extentKey}|${earliest}|${latest}` : undefined;
  useEffect(() => {
    if (!trimKey || kept.current.has(trimKey) || wantAllTime || earliest === undefined || latest === undefined) return;
    const start = trimStart(extentNow?.x, earliest, latest);
    if (start === undefined) return;
    const was = startText;
    setStartText(toInputSeconds(start, tz));
    setTrimmed({ from: was, to: start, key: trimKey });
  }, [trimKey, extentNow?.x]); // eslint-disable-line react-hooks/exhaustive-deps
  // 1.3.135: the range New run starts with isn't the user's choice; no warning about it while the first
  // event is being found, and afterwards a note on where the data is (tipsForDefaultRange).
  const tips = useMemo(
    () => tipsForDefaultRange(rawTips, { defaultRange: startRange.current === `${startText}|${endText}`, finding: !!extentNow?.running, extent: extentNow?.x, fmt: (t) => fmtTime(t, tz).slice(0, 16) }),
    [rawTips, startText, endText, extentNow?.running, extentNow?.x, tz],
  );
  // 1.3.110: the range earlier runs wrote into this dataset (shared/run/lineage.ts). A new run (not a copy)
  // that reads one dataset an earlier run filled starts with that range, once per dataset, with Undo.
  const lineageId = !splunkCfg && !vendorOn && !collecting && !hist && queryDatasets.length === 1 ? queryDataset : undefined;
  const lineage = useLineage(lineageId);
  const lineageDone = useRef(new Set<string>());
  const [lineageUndo, setLineageUndo] = useState<{ datasetId: string; start: string; end: string }>();
  const applyLineage = (s: NonNullable<typeof lineage>) => {
    dropAllTime();
    setStartText(toInputSeconds(s.earliest, tz));
    setEndText(toInputSeconds(s.latest, tz));
    setSettledNote(false);
    setQuickKey(undefined);
    setTrimmed(undefined);
  };
  useEffect(() => {
    if (!lineage || from || lineageDone.current.has(lineage.datasetId)) return;
    lineageDone.current.add(lineage.datasetId);
    setLineageUndo({ datasetId: lineage.datasetId, start: startText, end: endText });
    applyLineage(lineage);
  }, [lineage]); // eslint-disable-line react-hooks/exhaustive-deps
  // The app's own searches that size the run: the estimate (samples or a count), the object listing and
  // the all-time listing. How it runs says so while they run, and reads the free searches again after.
  const listingRunning = !!storage && !storage.s && !storage.error && storage.key === `${query}|${earliest}|${latest}`;
  const evaluating = !!(suggesting || listingRunning || bucketChecking);
  const wasEvaluating = useRef(false);
  useEffect(() => {
    if (wasEvaluating.current && !evaluating) setCapNonce((x) => x + 1);
    wasEvaluating.current = evaluating;
  }, [evaluating]);
  async function recommend() {
    if (earliest === undefined || latest === undefined || latest <= earliest) return;
    const my = ++sizeGen.current;
    sizeAbort.current?.abort();
    const sizing = (sizeAbort.current = new AbortController());
    const key = `${query}|${earliest}|${latest}`;
    // Job + pages: a results page needs a Splunk job first, so nothing can be counted up front.
    if (!query.trim() || splunkPaged || checkQuery(query, delivery).some((i) => i.level === 'error')) {
      setSuggesting(false);
      return setEstimate({ sampled: false, key });
    }
    setSuggesting(true);
    const isCurrent = () => my === sizeGen.current;
    const listing = startListing({ query, earliest, latest, key, splunkCfg, vendorOn, signal: sizing.signal, isCurrent, onStorage: setStorage });
    try {
      await estimateRange({ query, earliest, latest, key, splunkCfg, bucketOk, tz, listing, isCurrent, measure: (e, l) => measure(e, l, my), onEstimate: setEstimate });
    } finally {
      if (my === sizeGen.current) setSuggesting(false);
    }
  }

  // Keep the estimate current: re-estimate once you stop editing the query or range.
  useEffect(() => {
    if (!autoSize && sizeBy !== 'events') return;
    if (estimate?.key === `${query}|${earliest}|${latest}`) return;
    const t = setTimeout(() => void recommend(), 1500);
    return () => clearTimeout(t);
  }, [autoSize, sizeBy, query, earliest, latest]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sizing from the estimate. The row limit only matters where Cribl can cut events off
  // (shared/plan/limits.ts); writing chunks are assumed to take twice as long as a count.
  const writes = delivery !== 'search';
  const sizingInput = useMemo<SuggestInput | undefined>(() => {
    if (earliest === undefined || latest === undefined || latest <= earliest) return undefined;
    const est = estimate?.est;
    return {
      earliest,
      latest,
      rowLimit,
      maxChunks,
      maxChunksWhy: limit.why,
      // Suggest no more than Cribl Search allows now.
      maxConcurrency: Math.min(concurrencyCeiling, searchCap ?? FALLBACK_MAX),
      estimatedEvents: est?.events,
      rowBound: rowLimitApplies({ delivery, export: delivery === 'export' ? { kind: exportKind, datasetId: '', tag: false, tee: exportTee } : undefined }),
      peakFactor: est?.peak,
      // An API call's time follows what it returns, not the window, so the sampled cost per second of
      // data doesn't scale for Generic HTTP sources: no time estimate for them.
      searchCost: httpSource ? undefined : est?.cost,
      writeFactor: writes ? DEFAULT_WRITE_FACTOR : 1,
      ...(delivery === 'export' && exportMaxEvents > 0 ? { maxEvents: exportMaxEvents } : {}),
      timeoutSeconds: timeoutMin * 60,
      ...(httpSource && sourceLimit > 0 ? { sourceLimit } : {}),
      partitionSeconds: srcAdvice?.coarse ? (srcAdvice.layout ? partitionSeconds(srcAdvice.layout.timeUnit) : 86_400) : undefined,
    };
  }, [earliest, latest, rowLimit, maxChunks, limit.why, concurrencyCeiling, searchCap, estimate, delivery, exportKind, exportTee, writes, timeoutMin, srcAdvice, httpSource, sourceLimit, exportMaxEvents]);
  const presets = useMemo(() => (sizingInput ? chunkPresets(sizingInput) : []), [sizingInput]);
  const suggestion = useMemo(
    () => presets.find((p) => p.id === preset)?.suggestion ?? presets.find((p) => p.id === 'balanced')?.suggestion ?? (sizingInput ? suggestChunking(sizingInput) : undefined),
    [presets, preset, sizingInput],
  );
  const options = useMemo(() => (sizingInput && suggestion && estimate ? chunkOptions(sizingInput, concurrency, suggestion) : []), [sizingInput, suggestion, estimate, concurrency]);
  // 1.3.79: a size you set yourself that isn't one of the options gets its own row, in order, so the table always shows the current choice.
  const optionsShown = useMemo(() => {
    if (!sizingInput || !suggestion || !options.length || !(chunkSeconds > 0) || options.some((o) => o.seconds === chunkSeconds)) return options;
    const mine = evaluateChunkSize(sizingInput, { amount: Number(chunkAmount), unit, seconds: chunkSeconds }, concurrency, suggestion);
    return [...options, mine].sort((a, b) => a.seconds - b.seconds);
  }, [options, sizingInput, suggestion, chunkSeconds, chunkAmount, unit, concurrency]);

  // How the chunks were chosen, in plain words (Easy shows it; Expert has it under the estimate).
  const explainSource: ExplainSource = splunkCfg?.mode === 'paged'
    ? { kind: 'paged', name: jobTool(splunkCfg) }
    : splunkCfg?.mode === 'oneshot' ? { kind: 'splunk-oneshot' } : httpSource ? { kind: 'http', name: vendorName } : { kind: 'cribl' };
  const explanation = useMemo(
    () => (sizingInput ? explainChunking({ input: sizingInput, suggestion: estimate || splunkPaged ? suggestion : undefined, source: explainSource, concurrency, events: estimate?.est?.events, sampled: estimate?.sampled }) : { headline: 'Set a time range first.', steps: [] }),
    [sizingInput, suggestion, estimate, splunkPaged, explainSource.kind, vendorName, concurrency], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Easy mode keeps a new run on the recommended, Balanced, time-sized chunks. A copied run keeps its own.
  const easy = chunksMode === 'easy' && !hist;
  useEffect(() => {
    if (!easy || from) return;
    setSizeBy('time');
    setPreset('balanced');
    setAutoSize(true);
  }, [easy]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sized by events per chunk: the chunk size follows the estimated event rate.
  const bySize = useMemo(
    () => (sizeBy === 'events' && estimate?.est && earliest !== undefined && latest !== undefined ? sizeForEvents(targetEvents, estimate.est.rate, latest - earliest, estimate.est.peak) : undefined),
    [sizeBy, targetEvents, estimate, earliest, latest],
  );
  useEffect(() => {
    if (!bySize) return;
    setAutoSize(false);
    setChunkAmount(bySize.amount);
    setUnit(bySize.unit);
  }, [bySize?.seconds]); // eslint-disable-line react-hooks/exhaustive-deps

  // Apply the recommendation while Recommended chunks is on.
  useEffect(() => {
    if (!autoSize || !suggestion || suggesting) return;
    setChunkAmount(suggestion.amount);
    setUnit(suggestion.unit);
    setConcurrency(suggestion.concurrency);
  }, [autoSize, suggestion?.seconds, suggestion?.concurrency, suggesting]); // eslint-disable-line react-hooks/exhaustive-deps

  // Big chunks and tee don't mix: the job keeps at most the row limit of results (so counts become
  // minimums), and a Lakehouse export with tee is cut off there. Turn tee off unless you chose it.
  const perChunkNow = estimate?.est ? Math.ceil(estimate.est.rate * chunkSeconds) : undefined;
  useEffect(() => {
    if (teeTouched || perChunkNow === undefined || rowLimit <= 0 || perChunkNow <= rowLimit * 0.5) return;
    if (delivery === 'export' && exportTee) {
      setExportTee(false);
      setTeeNote(`Turned off tee: each chunk averages ${fmtNum(perChunkNow)} events, more than a search job keeps (${fmtNum(rowLimit)}). ${exportKind === 'search' ? 'A Lakehouse export with tee is cut off at that limit.' : 'With tee the counts would stop at that limit.'}`);
    } else if (delivery === 'lake' && tee) {
      setTee(false);
      setTeeNote(`Turned off tee: each chunk averages ${fmtNum(perChunkNow)} events, more than a search job keeps (${fmtNum(rowLimit)}).`);
    }
  }, [perChunkNow, delivery, exportKind, rowLimit, teeTouched]); // eslint-disable-line react-hooks/exhaustive-deps
  const advisorContext: AdvisorContext = {
    query,
    datasets: queryDatasets,
    availableDatasets: sourceItems.map((i) => String(i.id)),
    fields: cachedFieldNames(queryDataset),
    earliestIso: earliest !== undefined ? new Date(earliest * 1000).toISOString() : undefined,
    latestIso: latest !== undefined ? new Date(latest * 1000).toISOString() : undefined,
    delivery: choice,
    destination: destinationText(config),
    chunk: config.chunkLabel,
    chunks: n,
    rowLimit,
    estimate: estimate?.est,
    tips,
  };
  usePageNote(
    `Their New run draft (not started): query ${query.trim() ? `\`${query.trim().slice(0, 300)}\`` : '(empty)'}; ${advisorContext.earliestIso && advisorContext.latestIso ? `${advisorContext.earliestIso} to ${advisorContext.latestIso}` : 'no time range yet'}; ${DELIVERY_LABEL[choice] ?? choice} (${advisorContext.destination}); ${n} chunks of ${config.chunkLabel}, ${concurrency} at a time.`,
  );

  /** Applies settings Billy recommended. Each change is one the user could make by hand. */
  function applyRecommendation(rec: Recommendation) {
    const changed: string[] = [];
    if (rec.query) {
      setQuery(rec.datasets?.length ? withDatasets(rec.query, rec.datasets) : rec.query);
      changed.push('query');
    } else if (rec.datasets?.length) {
      setQuery((q) => withDatasets(q, rec.datasets!));
      changed.push('datasets');
    }
    if (rec.delivery) {
      setChoice(rec.delivery);
      changed.push('delivery');
    }
    const sec = rec.chunk ? chunkToSeconds(rec.chunk) : undefined;
    if (sec) {
      if (sec % 86_400 === 0) applySize(sec / 86_400, 'days');
      else if (sec % 3600 === 0) applySize(sec / 3600, 'hours');
      else applySize(Math.max(1, Math.round(sec / 60)), 'minutes');
      changed.push('chunk size');
    }
    if (rec.tee !== undefined) {
      setTeeTouched(true);
      setTeeNote(undefined);
      if ((rec.delivery ?? choice).startsWith('export-')) setExportTee(rec.tee);
      else setTee(rec.tee);
      changed.push('tee');
    }
    if (changed.length) Toast.success(`Applied Chunker's ${changed.join(', ')}. Check them, then use Test query.`);
  }

  /** You chose a size yourself, so stop replacing it. */
  function manualSize() {
    if (sizeBy === 'events') setSizeBy('time');
    if (!autoSize) return;
    setAutoSize(false);
  }
  function applySize(amount: number, u: ChunkUnit) {
    manualSize();
    setChunkAmount(amount);
    setUnit(u);
  }

  // What the run is expected to cost, and whether Settings require an approval for it.
  const cost = costPreview(config, {
    events: estimate?.est?.events,
    bytes: estimate?.est?.bytes ?? (storage?.s?.bytes || undefined),
    searchCost: estimate?.est?.cost,
    writeFactor: writes ? DEFAULT_WRITE_FACTOR : 1,
    chunks: n,
    streamCopies: streamCopies(config),
    extraFields: config.extraFields,
    totalSeconds: suggestion && suggestion.seconds === chunkSeconds ? suggestion.totalSeconds : options.find((o) => o.seconds === chunkSeconds)?.totalSeconds,
  });
  const approval = approvalReasons(cost, settings);

  // Recommended approach (shared/plan/advice.ts): suggested from the size and the query, applied only
  // when the user chooses it. "Keep my choice" is remembered for this form only.
  const advice = useMemo(
    () => approachAdvice({
      delivery, exportKind, query, events: estimate?.est?.events, bytes: estimate?.est?.bytes,
      rangeSeconds: earliest !== undefined && latest !== undefined ? latest - earliest : undefined,
      concurrency, tuneConcurrency: tune, destinations: delivery === 'lake' ? destinations.length : undefined,
      partition: srcAdvice?.coarse
        ? { summary: srcAdvice.summary, daySeconds: srcAdvice.layout ? partitionSeconds(srcAdvice.layout.timeUnit) : 86_400, eventTimeSet: eventTimeOn && !!eventField.trim(), field: srcAdvice.eventTime?.field }
        : undefined,
      chunkSeconds, earliest,
      // 1.3.127: a plain bulk move from one Lake or S3 dataset is pointed at Stream Replay first.
      replay: hist || splunkOn || vendorOn ? undefined : replaySourceOf(query, searchDatasets),
    }),
    [delivery, exportKind, query, estimate?.est?.events, estimate?.est?.bytes, earliest, latest, concurrency, tune, destinations.length, srcAdvice, eventTimeOn, eventField, chunkSeconds, hist, splunkOn, vendorOn, searchDatasets],
  );
  const [keptAdvice, setKeptAdvice] = useState<Set<string>>(new Set());
  const replayAdvice = advice.find((a) => a.id === 'use-replay');
  const applyAdvice = (a: Advice) => {
    const replay = a.action?.replay;
    if (a.action?.kind === 'use-replay' && replay) {
      setGoalId('replay');
      setGoalOpen(false);
      setDeliveryOpen(false);
      setChoice('collect');
      setCollect((c) => ({ ...c, source: replay.kind === 'lake' ? { kind: 'lake', dataset: replay.dataset } : { kind: 's3', bucket: '', path: '', fromDataset: replay.dataset } }));
      Toast.info(`Switched to Stream Replay from ${replay.dataset}. Pick the Worker Group and where the events go.`);
    } else if (a.action?.kind === 'use-send') {
      setChoice('direct');
      Toast.info('Switched to Direct to Stream. Pick the Worker Group, and check it has a route to where the events should land.');
    } else if (a.action?.kind === 'drop-sort' && a.action.query) {
      setQuery(a.action.query);
      Toast.info('Removed the stage that kept send on one node. Check the results with Test query.');
    } else if (a.action?.kind === 'event-time') {
      setEventTimeOn(true);
      if (!eventField.trim() && srcAdvice?.eventTime) { setEventField(srcAdvice.eventTime.field); setEventUnit(srcAdvice.eventTime.unit); }
      Toast.info('Event time is on. Use Check event time to see the hours the events land in.');
    } else if (a.action?.kind === 'align-day') {
      setChunkAmount(1);
      setUnit('days');
      Toast.info('Chunks are one day each.');
    } else if (a.action?.kind === 'tune-on') {
      setTune(true);
      Toast.info('Throughput tuning is on.');
    }
  };
  const credits = creditEstimate(cost, settings);
  // Stream Replay has no search to estimate from: Stream reports what each Collector run read.
  const costLine = collecting ? '' : [
    cost.events !== undefined ? `about ${fmtNum(cost.events)} events` : undefined,
    cost.bytes !== undefined ? `${fmtTB(cost.bytes)} read` : undefined,
    cost.chunks ? `${fmtNum(cost.chunks)} ${cost.chunks === 1 ? 'search' : 'searches'}` : undefined,
    cost.searchSeconds !== undefined ? `${fmtHours(cost.searchSeconds)} of search time in total` : undefined,
    cost.streamBytes !== undefined ? `about ${fmtTB(cost.streamBytes)} sent to Stream (estimate)` : undefined,
    cost.totalSeconds !== undefined ? `about ${fmtEstimate(cost.totalSeconds)} start to finish` : undefined,
    // 1.3.134: only with the user's own rates in Settings.
    credits !== undefined ? `about ${fmtCredits(credits)} credits at your rates in Settings` : undefined,
  ].filter(Boolean).join(', ');
  async function doStart(approvedBy?: string) {
    setStarting(true);
    try {
      const extras = {
        estimate: { totalSeconds: cost.totalSeconds, events: cost.events, bytes: cost.bytes, searchSeconds: cost.searchSeconds, searches: cost.chunks, streamBytes: cost.streamBytes },
        approval: approval.length ? { by: approvedBy, at: Date.now(), reasons: approval } : undefined,
        // 1.3.74: the limit New run read, so the engine holds even the first launches to it.
        searchCap: capacity ? { at: Date.now(), limit: capacity.now, setBy: capacity.setBy } : undefined,
        start: parts ? undefined : runStartOf(startChoice),
        partsMode: startChoice.partsMode,
        staggerMinutes: startChoice.staggerMinutes,
      };
      // The data's first event (1.3.83): the engine marks chunks before it as done with no data.
      const first = extentNow?.x && !extentNow.x.empty ? extentNow.x.first : undefined;
      const withFirst = (c: RunConfig): RunConfig => (first !== undefined && first > c.earliest ? { ...c, dataFirst: first } : c);
      if (parts) {
        const ids = await startPartRuns(parts.map(withFirst), engine, extras);
        Toast.success(`${parts.length} runs created. ${startLine(startChoice, parts.length, () => undefined)}`);
        navigate(`/runs/${ids[0]}`);
        return;
      }
      const id = await startRun(withFirst(config), engine, runIdPreview, extras);
      Toast.success(`Run "${config.name}" started on Cribl. You can close the app; it keeps going.`);
      navigate(`/runs/${id}`);
    } catch (e) {
      Toast.error(`Could not start the run: ${errMsg(e)}`);
    } finally {
      setStarting(false);
    }
  }
  function onStart(splitParts = false) {
    setSubmitted(true);
    // Keep a copy (1.3.88): Start saves a copy instead of one run.
    if (keepCopy) {
      if (!errors.filter((e) => !TOO_MANY_CHUNKS.test(e) && !/end time|in the future/.test(e)).length) setCopyOpen(true);
      return;
    }
    const blocking = splitParts ? errors.filter((e) => !TOO_MANY_CHUNKS.test(e)) : errors;
    if (blocking.length) return;
    if (!splitParts && parts) return;
    const lines = [
      ...(splitParts && parts ? [`${parts.length} runs of up to ${fmtNum(maxChunks)} chunks each, covering the whole range with no gaps or overlaps.`] : []),
      ...[startLine(startChoice, splitParts ? parts?.length : undefined, (id) => summaries?.find((x) => x.id === id)?.name)].filter((l): l is string => !!l),
      ...(costLine ? [`Expected: ${costLine}.`] : []),
      hist ? `${fmtNum(n)} saved ${n === 1 ? 'search' : 'searches'} from Search history, each read with $vt_results (not searched again) and delivered as one chunk, ${concurrency} at a time, run by Cribl (you can close the browser).` : `${fmtNum(n)} ${n === 1 ? 'search' : 'searches'} of ${config.chunkLabel}, ${concurrency} at a time, run by Cribl (you can close the browser).`,
    ];
    if (delivery === 'direct') lines.push(`Each chunk sends its events to Stream with: ${config.send && group === CUSTOM_URL_GROUP ? `send "${url}"` : `send${tee ? ' tee=true' : ''}${group !== 'default' ? ` group=${group}` : ''}`}.`);
    if (delivery === 'lake') {
      lines.push(`A temporary Lake dataset "${config.lake!.datasetId}" will be created (kept for up to ${settings.cacheRetentionDays} days if not deleted).`);
      lines.push(`Then it delivers the cache to ${destinations.map(describeDestination).join(', ')}, in batches of chunks, ${concurrency} ${concurrency === 1 ? 'search' : 'searches'} at a time. The source is read only once.`);
      for (const d of destinations) {
        const c = d.export?.create;
        if (!c?.newEngine) continue;
        const info = ENGINE_SIZE_INFO[c.newEngine.tierSize];
        lines.push(`The run first asks for the lakehouse engine "${c.engineId}" (${info.label}, up to ${info.perDay} a day) for ${describeDestination(d)}. Engines are billed by size until you delete them; the app never deletes one. It provisions while the chunks run, and delivery to that destination waits until it is Ready.`);
      }
      const created = destinations.filter((d) => d.export?.create);
      if (created.length) lines.push(`${created.map((d) => `${describeDestination(d)}${d.kind === 'search' ? ` (on engine ${d.export!.create!.engineId})` : ''}`).join(', ')} ${created.length === 1 ? 'is' : 'are'} created before the first batch if missing.`);
      lines.push(autoSend ? 'Deliver automatically is on: delivery starts once the cache is complete and its totals check out, with no further confirmation.' : 'Deliver automatically is off: when the cache is complete the run waits, and the run page asks you to confirm before anything is delivered.');
    }
    if (delivery === 'search') lines.push('Results stay in Cribl Search; nothing is sent.');
    // 1.3.116: Stream Replay into one dataset: what is created or changed first.
    if (config.collect?.land) lines.push(landStartText(config.collect.land, config.collect));
    if (config.collect?.scale) lines.push(scaleStartText(config.collect.group, config.collect.scale));
    const tried = trialStartText(config.collect, config.chunkSeconds);
    if (tried) lines.push(tried);
    if (config.eventTime) lines.push(`Each event's _time is set from ${config.eventTime.field} before it is written, so it is filed under its own hour.`);
    if (delivery === 'export') {
      const c = config.export?.create;
      if (c?.newEngine) {
        const info = ENGINE_SIZE_INFO[c.newEngine.tierSize];
        lines.push(`The run first creates the lakehouse engine "${c.engineId}" (${info.label}, up to ${info.perDay} a day). Engines are billed by size until you delete them, and provisioning can take several minutes; the run waits for it to be Ready.`);
      }
      const created = exportKind === 'lake' ? exportCreate : !!c;
      lines.push(`Each chunk writes its events to the ${exportKind === 'lake' ? 'Lake' : 'Search'} dataset "${created ? newDatasetName : exportDataset}"${created ? `, which is created first${c?.engineId ? ` on engine ${c.engineId}` : ''} with ${exportRetention} days retention if it does not exist` : ''}. Written events are not removed if you stop the run.`);
      if (created && exportKind === 'lake' && (c?.format || c?.partitions?.length)) lines.push(`The new Lake dataset is stored as ${c.format === 'parquet' ? 'Parquet' : 'JSON'}, partitioned by hour.`);
      if (exportTag) lines.push('Every event gets sc_run and sc_try fields, so the app can count each chunk exactly afterwards.');
    }
    const changes = planStreamChanges(plannedSetups(runIdPreview, config), (x) => routedTargets(config).find((t) => t.key === x.key)?.send.routing);
    if (changes.length && splitParts) lines.push('Each part adds and cleans up its own Route; a reusable Route is shared by every part.');
    if (changes.length) {
      const groups = [...new Set(changes.map((c) => c.group))].join(', ');
      lines.push(`The app adds these to Stream, then the run waits on hold until Worker Group ${groups} is committed and deployed: on the run page, Review, commit and deploy shows the exact files and diff and commits only the app's files after you confirm (or do it in Stream). It starts sending by itself once ${groups} runs that version. The cleanup at the end needs another commit and deploy.`);
    }
    const toLake = routedTargets(config).flatMap((t) => (t.send.routing ? lakeDestinationsOf(t.send.routing) : []));
    if (toLake.length) lines.push(lakeStagingText(toLake));
    if (toLake.length) lines.push(lakeArrival ? arrivalDelayText(config) : `The Lake arrival check is off, so nothing confirms the events reached Lake; search the dataset ${waitText(LAKE_ARRIVAL_MIN_SECONDS)} or more after the run ends. The Stream cleanup still waits ${waitText(LAKE_ARRIVAL_MIN_SECONDS)} after the last send.`);
    if (verifyCounts) lines.push(`Afterwards it counts the source for each chunk (${fmtNum(n)} count searches) and compares with what was delivered. That takes a while; the run page shows a dialog while it checks.`);
    if (lateRecount > 0) lines.push(`${lateRecount} minutes after it finishes, it counts each chunk again (${fmtNum(n)} more count searches) and reports any data that arrived late. Nothing is resent.`);
    if (delivery === 'export') {
      lines.push(exportTee ? 'Each chunk keeps its events in its search job (tee=true), so you can open them in the job viewer or Cribl Search.' : 'Each chunk keeps only export statistics in its search job (tee=false).');
    }
    setApprove({ lines, changes, splitParts, typed: '' });
  }
  const showErr = (cond: boolean) => (submitted || triedStep === wstep) && cond;
  const [deliveryMode] = useSectionMode('delivery');
  const [targetMode] = useSectionMode('target');
  // Easy's one line for an export's settings, and what Expert must fix (1.3.117).
  const exportDefaults = [
    exportKind === 'lake' && exportCreate ? `New dataset: retention ${exportRetention} days, ${lakeFormat === 'parquet' ? 'Parquet' : 'JSON'}, Search ${lakeVersion}` : '',
    creatingDataset && exportSuffix ? 'its name ends with the date and hour the run starts' : '',
    exportTag ? `events tagged with sc_run and sc_try${keyField ? `, a failed chunk resumed by ${keyField}` : ''}` : 'events not tagged',
    `Search history ${exportTee ? 'keeps' : 'doesn\'t keep'} the events (tee ${exportTee ? 'on' : 'off'})`,
  ].filter(Boolean).join('; ').replace(/^./, (c) => c.toUpperCase()) + '. Expert changes any of these.';
  const exportExpertProblems = [
    exportTag && keyProblem ? keyProblem : '',
    exportTee && exportKind === 'search' ? 'Tee is on: Cribl Search can cap what a Lakehouse export writes at max results per search.' : '',
  ].filter(Boolean);
  // The example event and Check event time read Test query's window (1.3.66), not the range's first day.
  const eventWindow = (() => {
    const w = currentTestWindow();
    return 'error' in w ? undefined : { earliest: w.earliest, latest: w.latest, label: testLabel };
  })();

  // ---- Step-by-step wizard (Capra Setup template: Stepper, then one section per step).
  const WIZARD: Array<{ title: string; flow: FlowStepId; intro: string }> = [
    { title: 'Sources', flow: 'data', intro: collecting ? 'Where the data comes from: the Worker Group, the Collector that reads it in Stream, and the time range. Each chunk is one Collector run over its own window.' : splunkOn ? 'Where the data comes from: connect to Splunk once, pick the indexes to copy and the time range, then check it with Test query.' : vendorOn ? `Where the data comes from: connect to ${vendorName ?? 'the tool'} once, write the query in its own language and pick the time range, then check it with Test query.` : 'Where the data comes from: the datasets, the time range and the query each chunk runs. Check it with Test query.' },
    { title: 'Processing', flow: 'plan', intro: collecting ? 'How the replay is split: one Collector run per chunk of time, how many run at once, and how the app checks what each run sent.' : hist ? 'How the saved searches are run: how many at once, retries and limits.' : 'How the work is split and checked: the chunks, how many searches run at once, when it starts, and how the app proves every event arrived.' },
    { title: 'Destinations', flow: 'deliver', intro: collecting ? 'Where the Worker Group sends the events (into a Lakehouse or Cribl Lake dataset, one Destination, or the group\'s own Routes) and who hears about it. Then review everything and start.' : 'Where the events go and who hears about it. Then review everything and start.' },
  ];
  const stepOfFlow: Record<FlowStepId, number> = { data: 0, plan: 1, run: 1, check: 1, deliver: 2, notify: 2 };
  /**
   * 1.3.115: every step change lands the same way: the step's header just below the pinned header,
   * focus on it, and the live region says where you are. A blocked Next shows why inside the step
   * and focuses the first thing to fix, instead of looking dead.
   */
  const placeStep = (problem: boolean) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const p = problem ? firstProblem(wizardTop.current) : undefined;
    if (p) {
      // Show why (the step's list) with the field under it when both fit; else the field itself.
      const list = wizardTop.current?.querySelector('[data-step-problems]');
      const fits = list && p.getBoundingClientRect().bottom - list.getBoundingClientRect().top < window.innerHeight - 260;
      revealAtTop(fits ? list : p, 16);
      focusQuietly(p);
      return;
    }
    revealAtTop(stepHead.current);
    focusQuietly(stepHead.current);
  }));
  const goStep = (i: number) => {
    // Forward only past steps that are filled in properly: stop at the first one that isn't.
    if (i > wstep) {
      const stuck = Array.from({ length: i - wstep }, (_, k) => wstep + k).find((k) => stepBlocked(k));
      if (stuck !== undefined) {
        setWstep(stuck);
        setTriedStep(stuck);
        announce(stepAnnouncement(stuck, WIZARD.length, WIZARD[stuck].title, Math.max(1, stepIssues(stuck).length)));
        placeStep(true);
        return;
      }
    }
    const to = Math.max(0, Math.min(WIZARD.length - 1, i));
    setWstep(to);
    announce(stepAnnouncement(to, WIZARD.length, WIZARD[to].title));
    placeStep(false);
  };
  // The Tour shows a step without checking it (it only looks; nothing is tried or marked to fix).
  useEffect(() => {
    const on = (e: Event) => { const n = Number((e as CustomEvent).detail); if (n >= 0 && n < WIZARD.length) { setView('wizard'); setWstep(n); } };
    window.addEventListener('chunker-tour-step', on);
    return () => window.removeEventListener('chunker-tour-step', on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const goStepRef = useRef(goStep);
  goStepRef.current = goStep;
  // Stable, so the memoized preview doesn't redraw on every page render.
  // A click on the diagram (at the bottom of the page) moves the step like Next does, so it lands in view.
  const onPreviewSelect = useCallback((f: FlowStepId) => {
    goStepRef.current(stepOfFlow[f]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const stepOk = [queryOk, timeOk, deliveryOk && !errors.length];
  /** Step k still has something to fill in (its own problems, or its section isn't complete). */
  function stepBlocked(k: number): boolean {
    return setupIssues.some((x) => x.step === k) || (k < WIZARD.length - 1 && !stepOk[k]);
  }
  /** What blocks step k, always with words: a section that isn't complete gets its own line (1.3.115). */
  function stepIssues(k: number): StillNeededIssue[] {
    const own = setupIssues.filter((x) => x.step === k);
    if (own.length || k >= WIZARD.length - 1 || stepOk[k]) return own;
    const text = k === 0
      ? collecting ? 'Choose where the data comes from: a saved Collector, a Cribl Lake dataset, an S3 bucket or a Cribl Search dataset.' : hist ? 'Pick the saved searches to run.' : 'Choose the data and enter the query each chunk runs.'
      : 'Set the time range and the chunk size.';
    return [{ step: k, message: text }];
  }
  /** A step counts as done only when nothing blocks it (it used to show done as soon as you passed it). */
  const stepDone = (k: number) => (k < WIZARD.length - 1 ? !stepBlocked(k) : stepOk[k] && !setupIssues.some((x) => x.step === k));
  // Migrations name the source (Splunk: index=fw), not the app's connection dataset.
  const sourceSub = splunkOn || vendorOn ? flowSources(config) : undefined;
  const stepSub = [
    collecting ? (queryOk ? flowSources(config).detail ?? 'Collector' : 'Choose the Collector') : hist ? `${fmtNum(n)} saved ${n === 1 ? 'search' : 'searches'}` : queryOk ? (sourceSub ? (config.splunk && config.splunk.api !== 'xsiam' && !config.vendor ? `Splunk: ${sourceSub.sources.join(', ')}` : sourceSub.detail ?? sourceSub.sources.join(', ')) : queryDatasets.length > 1 ? `${queryDatasets.length} datasets` : queryDataset ?? 'Query ready') : splunkOn || vendorOn ? 'Connect and pick the data' : 'Pick datasets and a query',
    timeOk ? `${fmtNum(n)} ${n === 1 ? 'chunk' : 'chunks'} of ${config.chunkLabel}, ${concurrency} at a time` : 'Set a range and size',
    errors.length ? `${DELIVERY_LABEL[choice]} · ${errors.length} to fix` : `${DELIVERY_LABEL[choice]} · ready to start`,
  ];
  const howItRuns = collecting
    ? `${fmtNum(n)} Collector ${n === 1 ? 'run' : 'runs'} in Worker Group ${collect.group}, ${concurrency} at a time. A Collector run that fails having sent nothing runs again (up to ${retries} ${retries === 1 ? 'time' : 'times'}); one that sent part of its window is left for you to check and Retry, so nothing is sent twice.`
    : `${fmtNum(n)} ${n === 1 ? 'search' : 'searches'} run on Cribl, ${waitForEach ? `one at a time, each after the last has finished plus a ${pauseSeconds}-second pause (Settings, Export pacing)` : `${concurrency} at a time${tune ? ' (tuned to throughput, starting at ' + flowStartLimit(concurrency) + ')' : ''}`}. Failed chunks retry ${retries} ${retries === 1 ? 'time' : 'times'}${stallMin > 0 ? `, a chunk with no progress for ${stallMin} minutes restarts` : ''}, and you can pause, resume or change the pacing while it goes.`;
  const evalParts = [suggesting ? 'the event count' : '', listingRunning ? 'the object listing' : '', bucketChecking ? 'the search for where the bucket\'s objects are' : ''].filter(Boolean);
  const evaluatingText = `Evaluating the source: ${evalParts.length > 1 ? `${evalParts.slice(0, -1).join(', ')} and ${evalParts[evalParts.length - 1]}` : evalParts[0] ?? 'its searches'} ${evalParts.length === 1 ? 'is' : 'are'} still running as Cribl searches. The number of searches, the chunks and the searches free update here by themselves when they finish.`;
  // 1.3.117: Processing is five sections, each with its own Easy | Expert switch. The wizard and the
  // form view show the same ones, so nothing is reachable in one layout only.
  const sectionDefaults = { retries: settings.retries, jobTimeoutMinutes: settings.jobTimeoutMinutes, rowLimit: settings.defaultRowLimit, stallMinutes: DEFAULT_STALL_MINUTES, launchGapSeconds: DEFAULT_LAUNCH_GAP_SECONDS, waitForEach: delivery === 'export' && settings.exportWaitForEach !== false };
  const overCapacity = capacity && !evaluating ? overCapacityText(concurrency, capacity) : undefined;
  const limitsLine = collecting ? `${retries} ${retries === 1 ? 'retry' : 'retries'} per Collector run, each canceled after ${timeoutMin} minutes.` : `${retries} ${retries === 1 ? 'retry' : 'retries'} per chunk, each canceled after ${timeoutMin} minutes; row limit ${fmtNum(rowLimit)}${fields.length ? `; ${fields.length} extra ${fields.length === 1 ? 'field' : 'fields'} on every event` : ''}.`;
  const limitsProblems = stallMin > 0 && stallMin >= timeoutMin ? [`Restart after no progress (${stallMin} minutes) is not below the ${timeoutMin}-minute chunk timeout.`] : [];
  /** The wizard's last step: its Review lists everything, so the Summary card doesn't repeat it. */
  const reviewing = view === 'wizard' && wstep === WIZARD.length - 1;
  // Wizard steps not reached yet (fresh runs only: a copied run has every choice made already).
  const previewPending = useMemo(() => {
    if (view !== 'wizard' || !fresh) return undefined;
    const out: Partial<Record<FlowStepId, string>> = {};
    for (const [s, k] of Object.entries(stepOfFlow) as Array<[FlowStepId, number]>) if (k > reached) out[s] = `Chosen in step ${k + 1}, ${WIZARD[k].title}`;
    return out;
  }, [view, fresh, reached]); // eslint-disable-line react-hooks/exhaustive-deps
  // The goal and template pickers belong to step 1 (Data); later steps show only the stepper.
  const onFirst = view === 'form' || wstep === 0;
  const reviewRows: Array<{ step: number; label: string; value: string }> = [
    { step: 0, label: 'Sources', value: collecting ? `${flowSources(config).detail ?? 'No Collector chosen yet'}` : `${queryDatasets.length ? queryDatasets.join(', ') : 'Your query'}: ${query.trim().slice(0, 140)}${query.trim().length > 140 ? '…' : ''}` },
    { step: 1, label: 'Chunks', value: timeOk ? `${fmtNum(n)} ${n === 1 ? 'chunk' : 'chunks'} of ${config.chunkLabel}, ${tzLabel(tz)}${costLine ? `; ${costLine}` : ''}` : 'Not set yet' },
    { step: 1, label: 'How it runs', value: `${waitForEach ? `One at a time, ${pauseSeconds} s pause after each` : `${concurrency} at a time${tune ? ', throughput tuning on' : ''}`}, ${retries} ${retries === 1 ? 'retry' : 'retries'} per chunk, timeout ${timeoutMin} minutes${!collecting && stallMin > 0 ? `, restart after ${stallMin} minutes without progress` : ''}` },
    { step: 2, label: 'Destinations', value: `${destinationText(config)}${verifyCounts ? '; counts verified against the source' : ''}${lateRecount > 0 ? `; late data recounted after ${lateRecount} minutes` : ''}${stagedLake.length ? (lakeArrival ? `; Lake arrival checked ${waitText(lakeWait)}+ after the last send` : '; Lake arrival not checked') : ''}${tagsOn ? `; tags in ${tagField}` : ''}` },
    { step: 1, label: 'Estimate', value: collecting ? 'Each Collector run reports what it read and sent; Stream Replay has no estimate before it runs.' : costLine ? `${costLine.charAt(0).toUpperCase()}${costLine.slice(1)}` : estimateMs !== undefined ? `At least ${fmtDuration(estimateMs)}, from the test search` : 'Run Test query for an estimate' },
    { step: 2, label: 'Notify', value: config.alert ? `${alertWhenText(config.alert, !!config.lake)}, ${config.alert.notify?.length ? `in the app and to ${config.alert.notify.map(describeTarget).join(', ')}` : 'in the app'}` : 'In the app only' },
  ];
  // Partition time sits in Sources under Test query (1.3.66), where its events are. It is open for
  // day-partitioned sources, the re-partition goal, or when Test query suggests a field; else under Advanced.
  const showEventTime = view === 'form' || goalId === 'repartition' || eventTimeOn || !!srcAdvice?.coarse || !!timeSuggestion;
  const blockedHere = triedStep === wstep && stepBlocked(wstep);

  /** "All sections" (page header, 1.3.117): one mode for every section; shows none while they differ. */
  function modeSwitch(label: string) {
    const all = new Set(NEW_RUN_SECTION_IDS.map((id) => sectionMode(modePrefs, id)));
    return <ToggleButtonGroup aria-label={label} size="sm" selectedKeys={new Set(all.size === 1 ? [...all] : [])}
      onSelectionChange={(k) => { const m = [...k][0] as 'easy' | 'expert' | undefined; if (m) setAllSections(m); }}
      items={[{ key: 'easy', text: 'Easy' }, { key: 'expert', text: 'Expert' }]} />;
  }
  return { WIZARD, ackOverlap, ackSecrets, adaptive, advice, advisorContext, alertCadence, alertEvs, alertNotify, allTime, allTimeOk, allTimeWaiting, allTips, applyAdvice, applyLineage, applyRecommendation, applySize, approval, approve, approveCleanup, autoSend, autoSize, autoSplit, bannerH, barRef, billyOpen, blockedHere, bottomH, bucketAdvice, bucketChecking, builtBy, bySize, cacheRetention, capacity, changeTz, choice, chunkAmount, chunkSeconds, collect, collectIds, collecting, concurrency, concurrencyCeiling, config, copyOpen, cost, costLine, countBy, creatingDataset, datasetsError, deleteAfter, delivery, deliveryMode, deliveryOpen, destinations, doStart, dropAllTime, earliest, easy, editing, endText, endsNow, engineBlockers, engineChoice, engines, enginesError, estimate, estimateMs, evaluating, evaluatingText, eventField, eventKeepSource, eventTimeOn, eventUnit, eventWindow, eventZone, eventsMax, explanation, exportCreate, exportDataset, exportDefaults, exportExpertProblems, exportItems, exportKind, exportMaxEvents, exportRetention, exportSuffix, exportTag, exportTee, extentKey, extentNow, fields, fieldsOpen, fieldsSample, findingAllTime, findings, fresh, from, goStep, goal, goalOpen, goalPicked, goalVendor, group, groupItems, groupsError, hist, howItRuns, httpSource, initial, issues, keepCopy, kept, keptAdvice, keyField, keyPick, keyProblem, keySuggestion, lakeArrival, lakeDatasets, lakeFormat, lakeVersion, lakeWait, lateRecount, latest, launchGap, lhMode, limit, limitsLine, limitsMode, limitsProblems, lineage, lineageUndo, manualSize, maxChunks, maxResults, minChunkSec, modeSwitch, n, name, nameConflict, nameTyped, navigate, newDatasetName, newEngineId, newEngineSize, noSharing, onFirst, onPreviewSelect, onStart, optionsShown, order, outside, overCapacity, overlaps, parts, pauseSeconds, perChunkNow, pinRef, plan, preset, presets, previewPending, projected, provAdvice, queriesOpen, query, queryDataset, queryDatasets, queryOk, queryView, quickKey, rangeMode, refreshSummaries, renaming, replayAdvice, reportPending, retries, reviewRows, reviewing, routing, rowLimit, runIdPreview, runLakeId, runMode, runTest, saved, scheduleOpen, searchCap, searchDatasets, searchMode, sectionDefaults, setAckOverlap, setAckSecrets, setAdaptive, setAlertCadence, setAlertEvs, setAlertNotify, setAllTips, setApprove, setApproveCleanup, setAutoSend, setAutoSize, setAutoSplit, setBillyOpen, setCacheRetention, setChoice, setChunkAmount, setChunksMode, setCollect, setConcurrency, setCopyOpen, setDeleteAfter, setDeliveryOpen, setDestinations, setEndText, setEngineChoice, setEngines, setEnginesError, setEventField, setEventKeepSource, setEventTimeOn, setEventUnit, setEventZone, setExportCreate, setExportDataset, setExportRetention, setExportSuffix, setExportTag, setExportTee, setFields, setFieldsOpen, setGoalId, setGoalOpen, setGroup, setHist, setKeptAdvice, setKeyPick, setLakeArrival, setLakeFormat, setLakeVersion, setLakeWait, setLateRecount, setLaunchGap, setLhMode, setLineageUndo, setMaxResults, setMinChunkSec, setName, setNameTyped, setNewEngineId, setNewEngineSize, setNoSharing, setOrder, setPausePick, setPreset, setQueriesOpen, setQuery, setQueryView, setQuickKey, setRenaming, setRetries, setRouting, setRowLimit, setRowLimitTouched, setRunExportMax, setRunLakeId, setScheduleOpen, setSearchDatasets, setSettledNote, setSharingMode, setSizeBy, setSourceLimit, setSplEdit, setSplunkDraft, setStageMsgs, setStallMin, setStartChoice, setStartText, setStreamPressure, setSuggesting, setTagField, setTagTemplates, setTagsOn, setTargetEvents, setTee, setTeeNote, setTeeTouched, setTemplateOpen, setTestEvents, setTestOver, setTestShowAll, setTimeArgsUndo, setTimeoutMin, setTrimmed, setTune, setTz, setUnit, setUrl, setUsageGroups, setVendorDraft, setVerifyCounts, setView, setWaitPick, setWantAllTime, settings, settingsExportMax, settledNote, setupIssues, sharingMode, showErr, showEventTime, simpleQuery, sizeBy, sizeGen, sizingInput, sourceError, sourceItems, sourceLimit, sourceQuery, splEdit, splunkDraft, splunkOn, splunkPaged, srcAdvice, stageMsgs, stagedLake, stallMin, startChoice, starting, stepDone, stepHead, stepIssues, stepSub, stepVariant, stopFind, storage, streamPressure, submitted, suggesting, suggestion, summaries, summariesAt, summariesBusy, tagField, tagSuggestions, tagTemplates, tagsOn, targetEvents, targetMode, tee, teeNote, templateOpen, test, testEventsIn, testLabel, testN, testOn, testOver, testShowAll, testSpan, timeAdvice, timeOk, timeSuggestion, timeoutMin, tips, topH, triedStep, trimmed, tune, typeDataset, tz, undoable, unit, url, usageError, usageGroups, validateMode, vendorDraft, vendorOn, vendorParts, verifyCounts, view, waitForEach, wantAllTime, wizardTop, writes, wstep };
}

export type NewRun = ReturnType<typeof useNewRun>;
