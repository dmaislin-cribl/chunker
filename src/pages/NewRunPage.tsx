import ComputeStatusLine from '../components/ComputeStatusLine';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import {
  Alert,
  Breadcrumb,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  Collapse,
  IconButton,
  Modal,
  NumberField,
  PageHeader,
  Radio,
  RadioGroup,
  RadioTile,
  SelectField,
  Step,
  Stepper,
  Text,
  TextArea,
  TextField,
  Toast,
  Tooltip,
  ToggleButtonGroup,
  type Key,
} from '@capra/core';
import { EventList } from '../components/EventList';
import { suggestEventTime } from '../../shared/eventTime';
import { Bookmark, ClockOutlined, Copilot, CopyOutlined, Database, Lakehouse, Lightbulb, Play, Plus, Search, Stream, Table as TableIcon, Trash, Upload } from '@capra/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { asHistoryRun, historyChunks } from '../../shared/historySource';
import { PROVISIONING_TEXT, ProvisioningError, type LakeDataset, type LakehouseEngine, type SearchDataset, type WorkerGroup } from '../../shared/api';
import { countChunks, planChunks, toSeconds, type ChunkUnit } from '../../shared/chunking';
import { chunkLimit, TOO_MANY_CHUNKS } from '../../shared/chunkLimit';
import { writeClipboard } from '../lib/clipboard';
import { CUSTOM_URL_GROUP, checkQuery, fillTimeTokens, hasTimeTokens, httpTimeAdvice, HTTP_DATASET_TYPE, previewQuery, trimTrailingPipe, validateExportTarget, validateSendTarget, withDatasets, datasetsInQuery } from '../../shared/query';
import { DEFAULT_WRITE_FACTOR, FULL_COUNT_MAX_SECONDS, chunkOptions, chunkPresets, evaluateChunkSize, fmtBytes, sizeForEvents, fmtEstimate, sizeAdjective, stepChunkSize, suggestChunking, type Estimate, type PresetId, type Sample, type SuggestInput } from '../../shared/suggest';
import { measureWindow } from '../lib/measure';
import StreamChangesList from '../components/newrun/StreamChangesList';
import StreamSteps from '../components/StreamSteps';
import { LATE_RECOUNT_MAX_MINUTES } from '../../shared/countCheck';
import { LAKE_ARRIVAL_MAX_SECONDS, LAKE_ARRIVAL_MIN_SECONDS, arrivalDelayText, arrivalWaitSeconds, stagedLakeOutputs, waitText } from '../../shared/arrival';
import { rowLimitApplies } from '../../shared/limits';
import { suggestKeyField, validateKeyField } from '../../shared/resume';
import { lakeNameConflict } from '../../shared/datasets';
import { newRunId, validateSetup, withDatasetSuffix, type SetupIssue } from '../../shared/runs';
import { DEFAULT_SETTINGS, ENGINE_SIZE_INFO, type AlertEvent, type CacheDestination, type CollectConfig, type ChunkOrder, type EngineSize, type DeliveryMode, type EngineKind, type ExportKind, type EventTimeUnit, type ExtraField, type LakeFormat, type LakeSearchVersion, type HistorySource, type NotifyTarget, type RunAlert, type RunConfig, type StreamRouting, type TimeZoneMode } from '../../shared/types';
import { listedDataset } from '../../shared/ids';
import EngineBanner from '../components/EngineBanner';
import LakehouseTarget from '../components/LakehouseTarget';
import FieldsDrawer from '../components/FieldsDrawer';
import ScheduleModal from '../components/ScheduleModal';
import CopyModal from '../components/CopyModal';
import SaveTemplateModal from '../components/SaveTemplateModal';
import type { RunTemplate } from '../../shared/templates';
import ResultsLimitPanel from '../components/ResultsLimitPanel';
import EventTagsPanel from '../components/EventTagsPanel';
import EventTimePanel from '../components/newrun/EventTimePanel';
import EventSizeCheck from '../components/newrun/EventSizeCheck';
import LakeLayoutFields from '../components/newrun/LakeLayoutFields';
import StillNeeded, { type StillNeededIssue } from '../components/newrun/StillNeeded';
import { PendingEntries } from '../components/newrun/pending';
import { partitionAdvice, partitionSeconds } from '../../shared/partitions';
import RunAlertPanel from '../components/RunAlertPanel';
import { alertEvents, alertWhenText, describeTarget } from '../../shared/notify';
import ChunkQueriesDrawer from '../components/ChunkQueriesDrawer';
import DestinationsPanel from '../components/newrun/DestinationsPanel';
import { describeDestination, validateDestinations } from '../../shared/deliver';
import { lakeDestinationsOf, lakeStagingText, plannedSetups, planStreamChanges, routedTargets, type StreamChangePlan } from '../../shared/streamRouting';
import StreamTargetPanel, { DEFAULT_ROUTING, loadedRouting } from '../components/newrun/StreamTargetPanel';
import { OverlapWarning, SecretFindings } from '../components/newrun/Safeguards';
import { scanConfig } from '../../shared/secrets';
import { approvalReasons, costPreview, fmtHours, fmtTB, streamCopies } from '../../shared/cost';
import { findOverlaps, splitIntoParts } from '../../shared/runs';
import { deliveryTarget } from '../../shared/store';
import { describeObjects, type ObjectsSummary } from '../../shared/objects';
import { allTimeBlocked, allTimeRange, METHOD_TEXT, trimStart, type DataExtent, findingText } from '../../shared/dataExtent';
import FirstEventStatus from '../components/FirstEventStatus';
import { bucketCheckable, extentOf, rangeAdvice, rangeAdviceText } from '../../shared/objectsRange';
import type { Schedule } from '../../shared/schedules';
import { DEFAULT_TAG_FIELD, suggestTags } from '../../shared/tags';
import { capacityOf } from '../../shared/stagger';
import { capacityText, concurrencyMax, FALLBACK_MAX, overCapacityText } from '../../shared/searchCapacity';
import { appMemberIds, useSearchCapacity } from '../lib/useSearchCapacity';
import { effectiveResultsLimit, groupFor, type UsageGroup } from '../../shared/usageGroups';
import BillyDrawer from '../components/BillyDrawer';
import { CollectSourcePanel, CollectTargetPanel, DEFAULT_COLLECT } from '../components/newrun/CollectPanel';
import { startText as landStartText } from '../components/newrun/LandTargetPanel';
import { trialStartText } from '../../shared/trial';
import { buildCollector, validateCollect, validateCollectTarget } from '../../shared/collect';
import { collectorAllTimeBlocked, collectorFirstEvent } from '../../shared/collectExtent';
import StreamCapacity from '../components/newrun/StreamCapacity';
import { cachedFieldNames } from '../components/FieldsDrawer';
import { queryTips } from '../../shared/optimize';
import { chunkToSeconds, type AdvisorContext, type Recommendation } from '../../shared/billy';
import { projectedFields } from '../../shared/schema';
import { datasetSource } from '../../shared/datasetKinds';
import { providerAdvice, stampedWithWindowEnd } from '../../shared/httpProvider';
import { startPartRuns, startRun } from '../lib/actions';
import { api, store } from '../lib/clients';
import { announce, firstProblem, focusQuietly, revealAtTop, stepAnnouncement, stepPosition } from '../lib/stepFlow';
import { currentUser } from '../lib/env';
import { approachAdvice, type Advice } from '../../shared/advice';
import ApproachAdvice from '../components/newrun/ApproachAdvice';
import { DEFAULT_LAUNCH_GAP_SECONDS, DEFAULT_STALL_MINUTES, flowStartLimit } from '../../shared/flow';
import { floorToHour, quickRange, fmtDuration, fmtNum, fmtTime, fromInputValue, isNowText, parseEnd, toInputSeconds, toInputValue, tzLabel } from '../lib/format';
import { TimeRangePicker } from '../components/TimeRangePicker';
import { useAppState } from '../lib/hooks';
import { TEMPLATES, choiceFor, templateRunState, type NewRunState, type TemplateId } from '../lib/templates';
import DeliveryExplainer from '../components/DeliveryExplainer';
import HelpTip, { HelpHeading, WithHelp } from '../components/HelpTip';
import EasyChunks, { ExplainSteps } from '../components/newrun/EasyChunks';
import { explainChunking, type ExplainSource } from '../../shared/chunkExplain';
import { setAllSections, useModePrefs, useSectionMode } from '../lib/mode';
import { easyLines, SECTION_IDS, sectionMode } from '../../shared/sectionModes';
import SectionHead, { FixInExpert, KeptFromExpert } from '../components/newrun/SectionHead';
import { defaultRunBase, defaultRunName } from '../../shared/runName';
import SplunkPanel, { draftFromConfig, draftQuery, draftSpl, draftToConfig, type SplunkDraft } from '../components/SplunkPanel';
import { SPLUNK_ONESHOT_LIMIT, jobTool, oneshotQuery, splunkSizeQuery, testPaged } from '../../shared/splunk';
import { TEST_MAX_EVENTS, TEST_MIN_EVENTS, TEST_OVER_ITEMS, TEST_SHOWN, testEventsOf, allTimeAllowed, allTimeQuery, effectiveTestOver, eventSpan, rangeForSpan, testOverItems, testWindow, type TestOver } from '../../shared/testWindow';
import GoalTiles from '../components/GoalTiles';
import VendorPanel, { vendorDraftFrom, vendorDraftParts, type VendorDraft } from '../components/VendorPanel';
import { CUSTOM_ID, resolve as resolveVendor, vendorById } from '../../shared/vendors';
import DraftPreview from '../components/flow/DraftPreview';
import { flowSources, type FlowStepId } from '../../shared/flowModel';
import StartOptions, { DEFAULT_START, runStartOf, startLine, type StartChoice } from '../components/newrun/StartOptions';
import { usePageNote } from '../lib/pageNote';
import { PlanRow, EstimateSummary, ChunkOptionsTable, destinationText, LakeVersionField, QueryTips, DELIVERY_LABEL, type DeliveryChoice } from '../components/newrun/parts';
import { useHeight } from '../lib/useWidth';
import { shownInPreview } from '../lib/preview';
import { errMsg } from '../../shared/text';
import { DEFAULT_TARGET_EVENTS, SETTLE_SECONDS, UNITS, nowSec, splitChunkSize, type TestResult } from './newRun/constants';
import FormSection from '../components/newrun/FormSection';
import HistoryPanel from '../components/newrun/HistoryPanel';
import { useRunningSummaries } from '../lib/newRun/useRunningSummaries';
import { useHttpProviders } from '../lib/newRun/useHttpProviders';
import { useBucketExtent } from '../lib/newRun/useBucketExtent';
import { useDataExtent } from '../lib/newRun/useDataExtent';
import { useLineage } from '../lib/newRun/useLineage';
import { LineageNotice } from '../components/newrun/LineageNotice';
import { buildRunConfig } from '../lib/newRun/buildConfig';
import { estimateRange, startListing } from '../lib/newRun/estimate';

export type { NewRunState } from '../lib/templates';

/** The Delivery radio: four modes, with export split by destination. */

/** Why All time can't be applied yet, but will be once the source is chosen or loaded (1.3.121). */
/** quickKey while the range is All time (not one of the quick buttons). */
const ALL_TIME_KEY = 'all';
const ALL_TIME_WAITING = new Set(['Pick a dataset first.', 'Loading datasets…', 'Choose the Collector first.', 'Loading the Collector…', 'Enter the bucket first.', 'Choose the dataset first.']);

export default function NewRunPage() {
  const navigate = useNavigate();
  const initial = (useLocation().state ?? {}) as NewRunState;
  const from = initial.from;
  const template = TEMPLATES.find((t) => t.id === initial.template);
  const { settings, backend } = useAppState();
  const fromChunk = from ? splitChunkSize(from.chunkSeconds) : undefined;
  const initialTz = from?.timeZone ?? settings.defaultTimeZone;

  const [name, setName] = useState(initial.name ?? from?.name ?? '');
  // Until you type a name, New run fills one in: <goal or dataset>_<YYYYMMDDHHmm> (shared/runName.ts).
  const [nameTyped, setNameTyped] = useState(!!(initial.name ?? from?.name));
  const nameStamp = useMemo(() => new Date(), []);
  const [query, setQuery] = useState(initial.query ?? from?.query ?? template?.query ?? '');
  const [tz, setTz] = useState<TimeZoneMode>(initialTz);
  // New runs default to -2h@h to -1h@h: one whole hour that ended at least an hour ago, so its
  // events have arrived (no near-now warning). Both stay editable.
  const [startText, setStartText] = useState(() => toInputValue(from?.earliest ?? floorToHour(nowSec(), initialTz) - 7_200, initialTz));
  const [endText, setEndText] = useState(() => toInputValue(from?.latest ?? floorToHour(nowSec(), initialTz) - 3_600, initialTz));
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
  // How Stream handles a direct run's events (shared/streamRouting.ts). Copied runs keep their choice.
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
  const [retries, setRetries] = useState(from?.retries ?? settings.retries);
  const [timeoutMin, setTimeoutMin] = useState(from?.jobTimeoutMinutes ?? settings.jobTimeoutMinutes);
  const [verifyCounts, setVerifyCounts] = useState(!!from?.verifyCounts);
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
  // Coordinator safeguards (shared/flow.ts): on for new runs; Run again keeps the earlier run's choice.
  const [stallMin, setStallMin] = useState(from ? from.stallMinutes ?? 0 : DEFAULT_STALL_MINUTES);
  // Auto (1.3.98, Settings > Run control): throughput tuning on; Manual: off. Run again keeps the earlier run's.
  const [tune, setTune] = useState(from ? (from.control ?? (from.tuneConcurrency ? 'auto' : 'manual')) === 'auto' : settings.runControl !== 'manual');
  // Search sharing (1.3.90): this run never slows or pauses for other searches.
  const [noSharing, setNoSharing] = useState(!!from?.noSharing);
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
  const exportMaxEvents = settings.exportMaxEvents ?? DEFAULT_SETTINGS.exportMaxEvents!;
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
  // 1.3.117: Easy or Expert per section, remembered per user (src/lib/mode.ts, shared/sectionModes.ts).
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
    api.searchDatasets().then(setSearchDatasets, (e: unknown) => setSourceError(errMsg(e)));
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
      if (!lakeDatasets && destinations.some((d) => d.kind === 'lake')) api.listDatasets(settings.lakeId).then(setLakeDatasets).catch(fail);
      if (destinations.some((d) => d.kind === 'search')) {
        if (!searchDatasets) api.searchDatasets().then(setSearchDatasets).catch(fail);
        if (!engines && !enginesError) api.listEngines().then(setEngines, (e: unknown) => setEnginesError(errMsg(e)));
      }
      return;
    }
    if (exportKind === 'lake' && !lakeDatasets) api.listDatasets(settings.lakeId).then(setLakeDatasets).catch(fail);
    if (exportKind === 'search' && !searchDatasets) api.searchDatasets().then(setSearchDatasets).catch(fail);
    if (exportKind === 'search' && !engines && !enginesError)
      api.listEngines().then(setEngines, (e: unknown) => setEnginesError(errMsg(e)));
  }, [delivery, exportKind, lakeDatasets, searchDatasets, settings.lakeId, engines, enginesError, destinations]);

  const watchingRuns = view === 'form' || wstep === 1;
  const { summaries, summariesAt, summariesBusy, outside, refreshSummaries } = useRunningSummaries(watchingRuns);
  useEffect(() => {
    refreshSummaries();
    if (initial.scheduleId) store.getSchedule(initial.scheduleId).then(setEditing, () => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.workerGroups().then(setGroups).catch((e) => setGroupsError(errMsg(e)));
    api.listUsageGroups().then(setUsageGroups, (e: unknown) => setUsageError(errMsg(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The row limit follows the results limit chunks really run under, until you set it yourself.
  // Concurrent-search limit from the Usage Group, when it is a plain count (shared/stagger.ts).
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
  // Migrate from another tool (Exabeam, Grafana, … or any API): components/VendorPanel and shared/vendors.ts.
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
  const collecting = delivery === 'collect';
  const baseConfig: RunConfig = buildRunConfig({
    name, collecting, query, earliest, latest, chunkSeconds, chunkAmount, unit, order, concurrency, delivery, group, url, tee, routing, collect,
    exportKind, exportDataset, settings, exportCreate, exportRetention, lakeVersion, exportSuffix, lakeFormat, lhMode, engineChoice, newEngineId,
    newEngineSize, exportTag, exportTee, keyField, runIdPreview, deleteAfter, autoSend, destinations, rowLimit, httpSource, splunkPaged, sourceLimit,
    splunkCfg, vendorParts, autoSplit, retries, timeoutMin, tz, fields, tagsOn, tagTemplates, tagField, eventTimeOn, eventField, eventUnit, eventZone,
    eventKeepSource, maxResults, sizeBy, targetEvents, adaptive, stallMin, tune, noSharing, streamPressure, launchGap, waitForEach, pauseSeconds,
    alertEvs, alertNotify, alertCadence, stageMsgs, verifyCounts, lateRecount,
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
  // How the source is partitioned (shared/partitions.ts): a day-partitioned source is offered Event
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
  const creatingDataset = delivery === 'export' && (exportKind === 'lake' ? exportCreate : lhMode === 'new');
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
  const tips = useMemo(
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
  // The field that holds each event's own time, from Test query's events (1.3.65, shared/eventTime.ts).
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
        setTest({ state: 'done', rows: r.rows, total: r.expected ?? r.rows.length, ms: Date.now() - t0, window: `${window}; ${jobTool(splunkCfg)} ${splunkCfg.api === 'xsiam' ? 'query' : 'job'} ${r.sid}${r.expected !== undefined ? `, ${r.expected.toLocaleString()} events in this window` : ''}` });
        return;
      }
      // All time: the first events Cribl finds (Events to read), unsorted, so it stops early instead of sorting everything.
      const all = testOn === 'all';
      const q = all ? allTimeQuery(query, trimTrailingPipe, testN) : previewQuery(query, 'first', testN);
      const filled = hasTimeTokens(q) ? fillTimeTokens(q, first.earliest, first.latest) : undefined;
      const window = all ? `all time, the first ${testN.toLocaleString()} events Cribl finds (in no particular order)` : `${fmtTime(first.earliest, tz)} to ${fmtTime(first.latest, tz)} (${tzLabel(tz)})`;
      let id = '';
      // A test that failed because Cribl couldn't provision compute never read anything: run it once more.
      for (let attempt = 1; ; attempt++) {
        id = await api.createJob(q, first.earliest, first.latest);
        await store.trackJob({ id, query: filled ?? q, source: 'New run · Test query', at: Date.now(), earliest: first.earliest, latest: first.latest }).catch(() => undefined);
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
  // Fit the range to a bucket's objects (1.3.69, shared/objectsRange.ts). The estimate's listing says what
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

  // All time and the data's first event (1.3.83, shared/dataExtent.ts). Lakehouse datasets carry their
  // first and last event; Lake datasets list their objects' hours and buckets their oldest object (both
  // read no data), found as soon as the datasets are picked. A range that starts well before the data is
  // trimmed to the first event's hour, with Undo. Migrate to Lakehouse and Re-partition start at All time.
  // 1.3.120: Stream Replay has All time too. A Lake dataset, a Search dataset copied into an S3
  // Collector, or a saved Cribl Lake Collector use that dataset's extent (as a search would); a saved or
  // S3 Collector whose path holds the date finds it from the folders it lists (shared/collectExtent.ts).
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
  const extentSets = useMemo(() => extentIds.map((id) => searchDatasets?.find((d) => d.id === id)).filter((d): d is SearchDataset => !!d), [extentIds.join(','), searchDatasets]); // eslint-disable-line react-hooks/exhaustive-deps
  const collectorWhy = !collecting || collectIds ? undefined
    : cs.kind === 'saved' ? (!cs.id ? 'Choose the Collector first.' : savedNow ? (savedNow.job ? collectorAllTimeBlocked(savedNow.job) : 'Could not read the saved Collector.') : 'Loading the Collector…')
    : cs.kind === 's3' && !cs.bucket ? 'Enter the bucket first.' : collectorAllTimeBlocked(listJob);
  const allTimeWhy = splunkCfg || vendorOn || hist
    ? 'All time is for Cribl Lake, Lakehouse and bucket datasets.'
    : collecting && !collectIds ? collectorWhy
    : collecting && !collectIds?.length ? 'Choose the dataset first.'
    : !searchDatasets ? 'Loading datasets…' : extentSets.length < extentIds.length ? (collecting ? `${extentIds.join(', ')} isn't in Cribl Search's dataset list.` : 'Some datasets in the query aren\'t in the list.') : allTimeBlocked(extentSets);
  const listKey = collecting && !collectIds && listJob ? `collector|${collect.group}|${cs.kind === 'saved' ? cs.id : JSON.stringify((listJob.collector as { conf?: unknown }).conf)}` : undefined;
  const extentKey = allTimeWhy ? undefined : listKey ?? [...extentIds].sort().join(',');
  const listFinder = useMemo(() => listKey && listJob
    ? (signal: AbortSignal) => collectorFirstEvent(api, collect.group, listJob, { saved: cs.kind === 'saved', signal })
    : undefined, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { extentNow, runFind, stopFind: endFind } = useDataExtent(extentKey, extentSets, listFinder);
  // 1.3.96: Stop, or picking any other range while it runs, ends the find at once (its search is
  // cancelled in Cribl) and drops All time, so the range picked stays.
  const stopFind = () => {
    if (endFind()) setWantAllTime(false);
  };
  const settledEnd = () => Math.floor((nowSec() - SETTLE_SECONDS) / 60) * 60;
  const applyAllTime = (x: DataExtent | undefined) => {
    const r = x && allTimeRange(x, settledEnd());
    if (!r) {
      Toast.warning(x?.empty ? (x.method === 'collector' ? 'The Collector lists no files, so there is no first event to start from.' : 'These datasets hold no events, so there is no first event to start from.') : 'Could not find where the data starts.');
      return;
    }
    setStartText(toInputSeconds(r.earliest, tz));
    setEndText(toInputSeconds(r.latest, tz));
    setSettledNote(true);
    // 1.3.122: the button reads All time while this range stands (any other pick clears it).
    setQuickKey(ALL_TIME_KEY);
    setTrimmed(undefined);
    Toast.success(`All time: ${fmtTime(r.earliest, tz).slice(0, 16)} (the first event's hour, ${METHOD_TEXT[x!.method]}) to ${SETTLE_SECONDS / 60} minutes ago.`);
  };
  // 1.3.121: All time can be picked before the source is chosen, or while its first event is being
  // found: it is remembered (wantAllTime) and applied as soon as the first event is known.
  const allTimeWaiting = !!allTimeWhy && ALL_TIME_WAITING.has(allTimeWhy);
  const pickAllTime = async () => {
    if (!extentKey) {
      if (allTimeWaiting) setWantAllTime(true);
      return;
    }
    if (extentNow?.x) return applyAllTime(extentNow.x);
    if (extentNow?.running) {
      setWantAllTime(true);
      return;
    }
    const r = await runFind(extentKey, true);
    if (r.current) applyAllTime(r.x);
  };
  // Goals that copy a whole dataset start at All time once the first event is known.
  const [wantAllTime, setWantAllTime] = useState(!from && (initial.template === 'migrate' || initial.template === 'repartition' || initial.template === 'copy'));
  // All time follows the source: choosing another one finds its first event and starts there.
  useEffect(() => {
    if (quickKey === ALL_TIME_KEY && extentKey) setWantAllTime(true);
  }, [extentKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!wantAllTime || !extentNow?.x) return;
    setWantAllTime(false);
    applyAllTime(extentNow.x);
  }, [wantAllTime, extentNow?.x]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // 1.3.110: the range earlier runs wrote into this dataset (shared/lineage.ts). A new run (not a copy)
  // that reads one dataset an earlier run filled starts with that range, once per dataset, with Undo.
  const lineageId = !splunkCfg && !vendorOn && !collecting && !hist && queryDatasets.length === 1 ? queryDataset : undefined;
  const lineage = useLineage(lineageId);
  const lineageDone = useRef(new Set<string>());
  const [lineageUndo, setLineageUndo] = useState<{ datasetId: string; start: string; end: string }>();
  const applyLineage = (s: NonNullable<typeof lineage>) => {
    stopFind();
    setWantAllTime(false);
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
  // (shared/limits.ts); writing chunks are assumed to take twice as long as a count.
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

  // Recommended approach (shared/advice.ts): suggested from the size and the query, applied only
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
    }),
    [delivery, exportKind, query, estimate?.est?.events, estimate?.est?.bytes, earliest, latest, concurrency, tune, destinations.length, srcAdvice, eventTimeOn, eventField, chunkSeconds],
  );
  const [keptAdvice, setKeptAdvice] = useState<Set<string>>(new Set());
  const applyAdvice = (a: Advice) => {
    if (a.action?.kind === 'use-send') {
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
  // Stream Replay has no search to estimate from: Stream reports what each Collector run read.
  const costLine = collecting ? '' : [
    cost.events !== undefined ? `about ${fmtNum(cost.events)} events` : undefined,
    cost.bytes !== undefined ? `${fmtTB(cost.bytes)} read` : undefined,
    cost.chunks ? `${fmtNum(cost.chunks)} ${cost.chunks === 1 ? 'search' : 'searches'}` : undefined,
    cost.searchSeconds !== undefined ? `${fmtHours(cost.searchSeconds)} of search time in total` : undefined,
    cost.streamBytes !== undefined ? `about ${fmtTB(cost.streamBytes)} sent to Stream (estimate)` : undefined,
    cost.totalSeconds !== undefined ? `about ${fmtEstimate(cost.totalSeconds)} start to finish` : undefined,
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

  // Warnings that need a tick or a choice before Start. The wizard shows them in its Review step,
  // next to the list of what still blocks Start; otherwise they are in the Summary card.
  const safeguards = (
    <>
      {approval.length > 0 && (
        <Alert appearance="warning" layout="inline" title="Needs approval to start">
          <ul className="tight-list">{approval.map((a) => <li key={a}>{a}</li>)}</ul>
          <Text variant="body-sm-normal">Start asks you to confirm by typing the run name, and the run records who approved it. Change the thresholds in Settings.</Text>
        </Alert>
      )}
      <SecretFindings findings={findings} ack={ackSecrets} setAck={setAckSecrets} />
      <OverlapWarning overlaps={overlaps} tz={tz} ack={ackOverlap} setAck={setAckOverlap} />
      {parts && (
        <Alert appearance="info" layout="inline" title={`Too many chunks for one run: split it into ${parts.length} runs`}
          action={{ label: `Start ${parts.length} runs`, onClick: () => onStart(true) }}>
          {`${fmtNum(n)} chunks is over the ${fmtNum(maxChunks)} allowed per run (${limit.why}). The app can create ${parts.length} runs of about ${fmtNum(Math.ceil(n / parts.length))} chunks each, with no gaps or overlaps, started as chosen in "How the runs start". Or use a larger chunk size.${delivery === 'search' ? ' Each part\'s searches push the previous part\'s out of Search history, so read or export each part\'s results before the next part runs.' : ''}`}
        </Alert>
      )}
    </>
  );

  const showErr = (cond: boolean) => (submitted || triedStep === wstep) && cond;

  // Sections of the page. The step-by-step wizard and the one-page form show the same blocks, so
  // both edit one draft and follow the same rules.
  // Start, End and quick ranges: set in step 1 (Data), above the query, for Test query and the run; step 2 shows it as one line.
  const rangePicker = (
    <>
            <SectionHead id="range" help="The whole range the run covers, split into back-to-back chunks with no gaps or overlaps. Click the range to pick it the way Cribl Search does (quick selections, relative times like -7d@d, a calendar). Expert adds the Date range and Around tabs, and Copy and Paste date range in Search's own format." extra={
              <ToggleButtonGroup
                aria-label="Time zone"
                size="sm"
                disallowEmptySelection
                selectedKeys={new Set([tz])}
                onSelectionChange={(k) => changeTz(([...k][0] as TimeZoneMode) ?? tz)}
                items={[{ key: 'local', text: 'Local' }, { key: 'utc', text: 'UTC' }]}
              />} />
            <TimeRangePicker
              mode={rangeMode}
              earliest={earliest}
              latest={latest}
              endsNow={endsNow}
              tz={tz}
              nowSec={nowSec}
              quickKey={quickKey}
              label={wantAllTime && (extentNow?.running || (!extentKey && allTimeWaiting))
                ? `All time (${extentNow?.running ? 'finding the first event…' : 'found once the source is chosen'})`
                : quickKey === ALL_TIME_KEY && earliest !== undefined && latest !== undefined ? `All time: ${fmtTime(earliest, tz).slice(0, 16)} - ${fmtTime(latest, tz).slice(0, 16)}` : undefined}
              error={showErr(earliest === undefined || latest === undefined) ? 'Choose a time range.' : earliest !== undefined && latest !== undefined && latest <= earliest ? 'The end must be after the start.' : undefined}
              onChange={(r) => {
                stopFind();
                setWantAllTime(false);
                const z = r.tz ?? tz;
                if (z !== tz) setTz(z);
                setStartText(toInputSeconds(r.earliest, z));
                setEndText(r.endsNow ? 'now' : toInputSeconds(r.latest, z));
                setSettledNote(false);
                setQuickKey(undefined);
              }}
              onQuick={(sec, key) => {
                stopFind();
                setWantAllTime(false);
                // Quick ranges end SETTLE_SECONDS ago (the newest minutes are still arriving); the note below says so.
                const now = nowSec();
                const r = quickRange(sec, now, tz);
                const settled = Math.floor((now - SETTLE_SECONDS) / 60) * 60;
                const shift = Math.max(0, r.latest - settled);
                setEndText(toInputValue(r.latest - shift, tz));
                setStartText(toInputValue(r.earliest - shift, tz));
                setSettledNote(shift > 0);
                setQuickKey(key.replace(/^-/, ''));
              }}
              allTime={{ onPick: () => void pickAllTime(), blocked: allTimeWaiting ? undefined : allTimeWhy, busy: !!extentNow?.running, note: allTimeWaiting ? (collecting ? 'From the first event, found once the source is chosen' : 'From the first event, found once the dataset is chosen') : undefined }}
            />
            {wantAllTime && !extentKey && (
              <Text variant="body-sm-normal" color="subtle">{allTimeWaiting
                ? collecting
                  ? 'All time: once you choose the source below, the app finds where its data starts by itself and the time range starts there.'
                  : 'All time: pick the dataset below and the time range starts at its first event, found without reading the data.'
                : `All time isn't offered for this source: ${allTimeWhy ?? ''} Set the time range yourself.`}</Text>
            )}
            {extentNow && (
              <FirstEventStatus running={!!extentNow.running} since={extentNow.since} how={listKey ? 'Stream lists the Collector\'s oldest folders (read-only: no files are read, nothing is saved, and each list job is cancelled once it answers)' : findingText(extentSets)} wantAllTime={wantAllTime}
                found={extentNow.x} stopped={!!extentNow.stopped} needsSearch={!extentNow.running && !extentNow.error && !extentNow.x && !extentNow.stopped} error={extentNow.error}
                fmt={(t) => fmtTime(t, tz).slice(0, 16)} onStop={stopFind}
                onSearch={() => { if (extentKey) void runFind(extentKey, true); }} />
            )}
            {lineage && (
              <LineageNotice s={lineage} tz={tz} earliest={earliest} latest={latest} query={query}
                undo={lineageUndo?.datasetId === lineage.datasetId ? () => { setStartText(lineageUndo.start); setEndText(lineageUndo.end); setLineageUndo(undefined); } : undefined}
                onUse={() => { applyLineage(lineage); setLineageUndo(undefined); }}
                onQuery={(q) => { setQuery(q); Toast.success('Query updated. It reads only the final attempt of each chunk.'); }} />
            )}
            {trimmed && earliest === trimmed.to && (
              <Alert appearance="info" layout="inline" title="Starts at the data's first event"
                action={{ label: 'Undo', onClick: () => { kept.current.add(trimmed.key); setStartText(trimmed.from); setTrimmed(undefined); } }}>
                {`The range started well before the data, so it now starts at ${fmtTime(trimmed.to, tz).slice(0, 16)}, the hour of the first event (${extentNow?.x ? METHOD_TEXT[extentNow.x.method] : 'found for these datasets'}). Chunks before it would all be empty. Undo keeps your start.`}
              </Alert>
            )}
            {bucketChecking && <Text variant="body-sm-normal" color="subtle">No objects in the bucket for this range. Looking for where the bucket&apos;s objects are (a listing; nothing is read)…</Text>}
            {bucketAdvice && (() => {
              const words = rangeAdviceText(bucketAdvice, (x) => `${fmtTime(x, tz).slice(0, 16)}`);
              const a = bucketAdvice;
              return (
                <Alert appearance={a.kind === 'narrower' ? 'info' : 'warning'} layout="inline" title={words.title}
                  {...(a.earliest !== undefined && a.latest !== undefined ? { action: { label: 'Use this time range', onClick: () => {
                    setStartText(toInputSeconds(a.earliest!, tz)); setEndText(toInputSeconds(a.latest!, tz)); setSettledNote(false); setQuickKey(undefined);
                    Toast.success(`Time range set to ${fmtTime(a.earliest!, tz).slice(0, 16)} – ${fmtTime(a.latest!, tz).slice(0, 16)}, where the bucket has objects.`);
                  } } } : {})}>
                  {`${words.text} Times are ${tzLabel(tz)}; from when each object was written (lastModified).`}
                </Alert>
              );
            })()}
            {latest !== undefined && earliest !== undefined && latest > earliest && latest > nowSec() - SETTLE_SECONDS ? (
              <Alert appearance="warning" layout="inline" title="The range ends at or near now">
                {`Events indexed after a chunk runs are missed, and the newest minutes are often still arriving. Ending the range ${SETTLE_SECONDS / 60} minutes ago avoids most of that; Recount late data (Processing) reports what was missed.`}
                <div className="row-tight">
                  <Button size="sm" variant="primary" onClick={() => {
                    const end = Math.floor((nowSec() - SETTLE_SECONDS) / 60) * 60;
                    setEndText(toInputValue(end, tz));
                    setSettledNote(true);
                  }}>{`End ${SETTLE_SECONDS / 60} minutes ago`}</Button>
                </div>
              </Alert>
            ) : settledNote && latest !== undefined ? (
              <Alert appearance="info" layout="inline" title={`Ends ${SETTLE_SECONDS / 60} minutes ago`}>
                {`The range now ends at ${latest !== undefined ? fmtTime(latest, tz) : endText.replace('T', ' ')}, ${SETTLE_SECONDS / 60} minutes before you set it, because the newest events are often still arriving and a chunk that runs before they land misses them. To see anything that arrives later anyway, turn on Recount late data (Processing).`}
                <div className="row-tight">
                  <Button size="sm" variant="tertiary" onClick={() => { setEndText(toInputValue(Math.floor(nowSec() / 60) * 60, tz)); setSettledNote(false); }}>End now instead</Button>
                </div>
              </Alert>
            ) : null}
    </>
  );

  const searchBody = (
    <>
            <SectionHead id="search" help="The query each chunk runs. Pick a dataset to set dataset=, and Test query to check results before starting. Don't add export or send yourself; Delivery adds them. Expert adds Simple or KQL, the API limit, Test over, events to read, Fields and every query tip.">{splunkOn ? 'Time range, name and search' : 'Search'}</SectionHead>
            <div className="stack-sm">{rangePicker}</div>
            {!builtBy && <SelectField
              label="Datasets"
              selectionMode="multiple"
              canSearch
              showSelectAllButton={false}
              placeholder={searchDatasets ? 'Choose one or more datasets' : sourceError ? 'Type it in the query instead' : 'Loading datasets…'}
              items={sourceItems}
              value={queryDatasets.filter((d) => sourceItems.some((i) => i.id === d))}
              onChange={(keys: Set<Key>) => setQuery((q) => withDatasets(q, [...keys].map(String)))}
              helperText={
                sourceError
                  ? `Could not list datasets: ${sourceError}`
                  : queryDatasets.length > 1
                    ? `Reads all ${queryDatasets.length} in one search, to the same destination.`
                    : 'Sets dataset="…" in the query. Pick several to read them together.'
              }
            />}
            {!hist && <ComputeStatusLine v2={queryDatasets.filter((id) => searchDatasets?.find((d) => d.id === id)?.searchVersion === 'v2')} />}
            {searchMode === 'easy' && !renaming && name.trim() ? (
              <div className="row-tight">
                <Text variant="body-sm-normal">{`Run name: ${name}`}</Text>
                <Button size="sm" variant="tertiary" onClick={() => setRenaming(true)}>Rename</Button>
              </div>
            ) : <TextField label="Run name" value={name} onChange={(v) => { setName(v); setNameTyped(true); }} placeholder="Backfill firewall logs" helperText={nameTyped ? 'Shown in Runs and in the cache dataset description.' : 'Filled in for you (what it does, the datasets it reads, then YYYYMMDDHHmm). Type over it to rename.'} />}
            {sourceQuery && searchMode === 'expert' && (
              <div className="row-between">
                <Text variant="body-sm-semibold">Query</Text>
                <ToggleButtonGroup aria-label="Query view" size="sm" disallowEmptySelection selectedKeys={new Set([queryView])}
                  onSelectionChange={(k) => setQueryView(([...k][0] as 'simple' | 'advanced') ?? queryView)}
                  items={[{ key: 'simple', text: builtBy === 'Splunk' ? 'Simple (SPL)' : 'Simple' }, { key: 'advanced', text: 'Advanced (KQL)' }]} />
              </div>
            )}
            {simpleQuery && splunkOn && !splunkDraft.ownSpl && !splEdit && sourceQuery!.value.trim() ? (
              <div className="row-between">
                <div className="stack-xs grow">
                  <Text variant="body-sm-semibold">Splunk search (SPL)</Text>
                  <div className="mono">{sourceQuery!.value}</div>
                  <Text variant="body-sm-normal" color="subtle">Built from What to copy.</Text>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setSplEdit(true)}>Edit SPL</Button>
              </div>
            ) : simpleQuery ? (
              <TextArea
                label={sourceQuery!.label}
                required={sourceQuery!.required}
                autoSize={{ minRows: 3, maxRows: 14 }}
                value={sourceQuery!.value}
                onChange={sourceQuery!.set}
                placeholder={sourceQuery!.placeholder}
                appearance={showErr(sourceQuery!.required && !sourceQuery!.value.trim()) ? 'danger' : 'default'}
                helperText={sourceQuery!.help}
              />
            ) : (
              <TextArea
              label="KQL query"
              required
              autoSize={{ minRows: 4, maxRows: 14 }}
              value={query}
              onChange={setQuery}
              readOnly={!!builtBy}
              placeholder={builtBy ? `Built from the ${builtBy} settings above${vendorOn && !vendorParts?.connected ? ', once you connect' : ''}` : 'dataset="my_dataset" | where status >= 500'}
              appearance={showErr(!query.trim()) && !builtBy ? 'danger' : 'default'}
              helperText={splunkOn
                ? (sourceQuery ? 'Read-only: built from your SPL (Simple) and the Splunk connection. It passes the SPL and each chunk\'s window to Splunk, gives each event its own time and drops Splunk\'s internal fields.' : 'Built from the Splunk settings above (change them there). It passes your SPL to Splunk, gives each event its own time and drops Splunk\'s internal fields.')
                : builtBy
                ? `Built from the ${builtBy} settings above (change them there). It passes your query and each chunk's window to ${builtBy}'s API, gives each event its own time and drops the call's arguments.`
                : "Don't add a time range (each chunk supplies its own) or a send operator (Delivery adds it). For a Generic HTTP API dataset, pass the range as arguments with startTime='{{earliest}}' endTime='{{latest}}': each search fills in its own window."}
            />
            )}
            {issues.map((i) => (
              <Alert key={i.message} layout="inline" appearance={i.level === 'error' ? 'danger' : 'warning'}>{i.message}</Alert>
            ))}
            {httpSource && !splunkPaged && !vendorOn && !simpleQuery && searchMode === 'expert' && (
              <div className="field-pair">
                <NumberField label="API limit per request (optional)" min={0} value={sourceLimit}
                  onChange={(v) => setSourceLimit(Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0)}
                  helperText="Most events per call when the API can't page (Exabeam: 3,000). Chunks stay at half of it; 0 = no limit." />
              </div>
            )}
            {timeAdvice && !builtBy && (
              <Alert layout="inline" appearance={timeAdvice.level}
                {...(undoable && !timeAdvice.fix ? { action: { label: 'Undo', onClick: () => { setQuery(undoable.before); setTimeArgsUndo(undefined); } } } : {})}
                {...(timeAdvice.fix ? { action: { label: provAdvice ? 'Add the time arguments' : 'Use time tokens', onClick: () => { setQuery(timeAdvice.fix!); Toast.success(provAdvice ? 'Added the API\'s time arguments with {{earliest}} and {{latest}}. Check it with Test query.' : 'Replaced the fixed dates with {{earliest}} and {{latest}}. Check it with Test query.'); } } } : {})}>
                {undoable ? `Added ${provAdvice?.params.filter((x) => x.time && !x.reserved).map((x) => x.name).join(' and ') ?? 'the time arguments'} to the query, so each chunk asks the API for its own window. ` : ''}{timeAdvice.message}
              </Alert>
            )}
            {tips.length > 0 && (
              <QueryTips tips={allTips && searchMode === 'expert' ? tips : tips.slice(0, 3)} more={allTips || searchMode === 'easy' ? 0 : Math.max(0, tips.length - 3)} onMore={() => setAllTips(true)} onFix={(q) => setQuery(q)} />
            )}
            <div className="row">
              <Button leadingIcon={Search} onClick={runTest} disabled={!query.trim() || (testOn === 'first' && !plan.length) || (testOn === 'range' && (earliest === undefined || latest === undefined || latest <= earliest))} pending={test?.state === 'running'}>
                Test query
              </Button>
              <Button variant="secondary" leadingIcon={Copilot} onClick={() => setBillyOpen(true)}>Ask Chunker</Button>
              {searchMode === 'expert' && <Button variant="secondary" leadingIcon={TableIcon} onClick={() => setFieldsOpen(true)} disabled={!queryDataset || (!!builtBy && !fieldsSample)}>
                {builtBy ? (projected ? `Fields: ${projected.length} kept` : 'Fields') : queryDataset ? (projected ? `Fields: ${projected.length} kept` : queryDatasets.length > 1 ? `Fields in ${queryDatasets.length} datasets` : `Fields in ${queryDataset}`) : 'Fields'}
              </Button>}
            </div>
            {searchMode === 'easy' && <KeptFromExpert lines={[
              ...(sourceQuery && queryView === 'advanced' ? ['the query shown as KQL'] : []),
              ...(sourceLimit > 0 && httpSource ? [`API limit ${sourceLimit.toLocaleString('en-US')} per request`] : []),
              ...(testOver !== 'all' ? [`Test over: ${testOverItems(allTimeOk).find((i) => i.id === testOver)?.label ?? testOver}`] : []),
              ...(testEventsIn !== undefined && testN !== testEventsOf(undefined) ? [`Test query reads ${testN.toLocaleString('en-US')} events`] : []),
              ...(projected ? [`${projected.length} fields kept`] : []),
            ]} />}
            {searchMode === 'expert' && <div className="row">
              <SelectField label="Test over" items={testOverItems(allTimeOk)} value={testOn} onChange={(k: Key | null) => setTestOver((k ?? 'range') as TestOver)} />
              {!splunkPaged && (
                <NumberField label="Events to read" min={TEST_MIN_EVENTS} max={TEST_MAX_EVENTS} step={10} value={testN}
                  helperText={`${TEST_MIN_EVENTS} to ${TEST_MAX_EVENTS.toLocaleString()}; 20 by default.`} onChange={(n: number) => setTestEvents(Number.isFinite(n) ? n : undefined)} />
              )}
            </div>}
            <Text variant="body-sm-normal" color="subtle">{testOn === 'all' ? `Test query runs it over all time with | limit ${testN.toLocaleString()} and no sort, so Cribl stops at the first ${testN.toLocaleString()} events it finds, and says when they start and end: use that to set the time range. Nothing is sent or copied.` : `Test query runs it with | limit ${testN.toLocaleString()} over ${testLabel}${builtBy ? `, asking ${builtBy} for that window` : ", with {{earliest}} and {{latest}} filled from it"}. Nothing is sent or copied. ${testOver === 'range' ? (view === 'wizard' ? 'That is the Time range above, which the run covers too.' : 'The time range is set below.') : 'The run itself covers the Time range above.'}${builtBy && !splunkPaged ? ' Fields samples the same window.' : ''}`}</Text>
            {!allTimeOk && testOver === 'all' && <Text variant="body-sm-normal" color="subtle">{`All time isn't offered here: ${builtBy ? `${builtBy} would be asked for everything it holds` : httpSource ? 'a Generic HTTP API dataset would be asked for everything it holds' : '{{earliest}} and {{latest}} would be filled with 1970'}, so the test uses the run's time range.`}</Text>}
            <FieldsDrawer datasetIds={queryDatasets} v2Datasets={queryDatasets.filter((id) => searchDatasets?.find((d) => d.id === id)?.searchVersion === 'v2')} query={query} isOpen={fieldsOpen} onClose={() => setFieldsOpen(false)} onCountBy={countBy} {...(fieldsSample ? { sample: fieldsSample } : {})}
              onProject={(q) => setQuery(q)} />
            <BillyDrawer
              isOpen={billyOpen}
              onClose={() => setBillyOpen(false)}
              context={advisorContext}
              delivery={delivery}
              onApplyQuery={(q) => { setQuery(q); Toast.success('Query updated. Check it with Test query.'); }}
              onApply={applyRecommendation}
            />
            {test?.state === 'running' && test.provisioning && (
              <Text variant="body-sm-normal" color="subtle">{`Cribl Search: ${PROVISIONING_TEXT[test.provisioning]} The first search on a dataset after a quiet spell waits for compute to start; the test carries on by itself.`}</Text>
            )}
            {test?.state === 'error' && <Alert appearance="danger" title="Test search failed">{test.message ?? 'Unknown error'}</Alert>}
            {test?.state === 'done' && (
              <div className="stack-sm">
                <Text variant="body-sm-semibold">
                  {test.rows?.length ? (test.all ? `${test.rows.length.toLocaleString()} events${test.rows.length >= testN ? ` (the first ${testN.toLocaleString()} found; there may be more)` : ' (all there are)'}` : `${test.rows.length} sample events`) : test.all ? 'No events match, over all time' : builtBy ? `${builtBy} found no events in the test window` : 'No events matched in the test window'} · {fmtDuration(test.ms)}
                </Text>
                {test.window && <Text variant="body-sm-normal" color="subtle">Window: {test.window}</Text>}
                {test.all && testSpan && (() => {
                  const r = rangeForSpan(testSpan, (x) => floorToHour(x, tz));
                  const same = earliest === r.earliest && latest === r.latest;
                  return (
                    <Alert layout="inline" appearance="info" title={`These events run from ${fmtTime(testSpan.earliest, tz)} to ${fmtTime(testSpan.latest, tz)} (${tzLabel(tz)})`}>
                      {test.rows!.length >= testN ? `That is where the first ${testN.toLocaleString()} events Cribl found fall; the data can reach further either side. ` : 'That is all the data the query matches. '}
                      {same ? 'The time range is set to it.' : `Set the time range to ${fmtTime(r.earliest, tz).slice(0, 16)} – ${fmtTime(r.latest, tz).slice(0, 16)} (whole hours) to cover them.`}
                      {!same && <div className="row-tight"><Button size="sm" variant="secondary" onClick={() => { setStartText(toInputSeconds(r.earliest, tz)); setEndText(toInputSeconds(r.latest, tz)); setSettledNote(false); setQuickKey(undefined); }}>Use this time range</Button></div>}
                    </Alert>
                  );
                })()}
                {!test.rows?.length && builtBy && <Text variant="body-sm-normal" color="subtle">{`The search ran and ${builtBy} answered; it holds nothing for that window. Try a wider Test over (for example Last 24 hours) or check the query.`}</Text>}
                {simpleQuery && sourceQuery && <div className="mono">{sourceQuery.value}</div>}
                {test.filled && (simpleQuery ? <Collapse title="The full query Cribl ran" headingLevel={4}><div className="mono">{test.filled}</div></Collapse> : <div className="mono">{test.filled}</div>)}
                {test.stamped && (
                  <Alert layout="inline" appearance="warning">
                    These events carry no time of their own: Cribl stamped each with the window&apos;s end. Unless the API gets each chunk&apos;s time range, every chunk returns these same events again and delivers another copy.
                  </Alert>
                )}
                {!!test.rows?.length && (
                  <>
                    {test.dataset && test.range && <EventSizeCheck datasetId={test.dataset} rows={test.rows} earliest={test.range.earliest} latest={test.range.latest} />}
                    <EventList rows={testShowAll ? test.rows : test.rows.slice(0, TEST_SHOWN)} tz={tz} label="Sample events" />
                    {test.rows.length > TEST_SHOWN && !testShowAll ? (
                      <div className="row-tight">
                        <Text variant="body-sm-normal" color="subtle">{`Showing ${TEST_SHOWN} of ${test.rows.length.toLocaleString()} events.`}</Text>
                        <Button size="sm" variant="tertiary" onClick={() => setTestShowAll(true)}>{`Show all ${test.rows.length.toLocaleString()}`}</Button>
                      </div>
                    ) : test.rows.length > 3 && <Text variant="body-sm-normal" color="subtle">{`All ${test.rows.length.toLocaleString()} events. Click one to see its fields.`}</Text>}
                  </>
                )}
              </div>
            )}
    </>
  );
  // 1.3.119: Stream Replay's time range comes first in Sources: the Collector checks (access, sample)
  // run over its first chunk, so the range is set before them.
  const collectSourcePanel = (
    <>
    <div className="panel stack-sm">{rangePicker}</div>
    <CollectSourcePanel value={collect} onChange={setCollect} groupItems={groupItems.filter((g) => g.id !== CUSTOM_URL_GROUP)} lakeId={settings.lakeId} showErr={showErr} firstChunk={{ earliest: earliest ?? 0, latest: Math.min(latest ?? 0, (earliest ?? 0) + (chunkSeconds || 3600)) }} />
    </>
  );
  const searchPanel = (
        <>
          {vendorOn ? (
            <VendorPanel
              goal={goalVendor ?? (vendorById(vendorDraft.vendor)?.generic ? 'api' : vendorDraft.vendor)}
              draft={vendorDraft}
              onChange={setVendorDraft}
              datasets={searchDatasets}
              showErrors={submitted || triedStep === 0}
              onDatasetsChanged={() => api.searchDatasets().then(setSearchDatasets)}
            />
          ) : null}
          {splunkOn && (
            <SplunkPanel
              draft={splunkDraft}
              onChange={setSplunkDraft}
              datasets={searchDatasets}
              showErrors={submitted || triedStep === 0}
              onDatasetsChanged={() => api.searchDatasets().then(setSearchDatasets)}
              onUseRange={(e, l) => { setStartText(toInputValue(e, tz)); setEndText(toInputValue(l, tz)); }}
              range={{ earliest, latest }}
            >
              <div className="stack-md">{searchBody}</div>
            </SplunkPanel>
          )}
          {!splunkOn && <div className="panel stack-md">{searchBody}</div>}
        </>
  );
  const timeA = (
    <>
            <div className="row">
              <Checkbox checked={autoSize} onChange={(e) => { setAutoSize(e.target.checked); if (!e.target.checked) { sizeGen.current++; setSuggesting(false); } }}>
                Recommended chunks
              </Checkbox>
              <HelpTip label="Recommended chunks" text="Counts matching events (or samples them over a long range) and picks a chunk size that keeps each chunk well under the row limit and under about 1,000,000 events, so a failure never redoes a huge search. Choose Safer, Balanced or Faster below. It updates when the query, range or row limit change. Set the size yourself to turn it off." />
              {!autoSize && (
                <Button size="sm" variant="secondary" leadingIcon={Lightbulb} onClick={() => setAutoSize(true)}
                  disabled={earliest === undefined || latest === undefined || latest <= earliest}>
                  Use recommended chunks
                </Button>
              )}
              <Text variant="body-sm-normal" color="subtle">
                {autoSize
                  ? query.trim()
                    ? 'Measures your data when the query or range changes.'
                    : 'Enter a query to size chunks from your data.'
                  : 'You are setting the chunk size yourself.'}
              </Text>
            </div>
            {suggesting && <Text variant="body-sm-normal" color="subtle">{earliest !== undefined && latest !== undefined && latest - earliest > FULL_COUNT_MAX_SECONDS ? 'Sampling six 10-minute windows across the range to estimate the data…' : 'Counting events over the range…'}</Text>}
            {estimate && !suggesting && presets.length > 1 && (
              <div className="stack-sm">
                <WithHelp label="Recommended chunk sizes" help="Three recommendations from the same estimate. Safer uses small chunks, so a failed chunk redoes little. Faster uses fewer, larger chunks with less overhead, still inside the results limit. Balanced sits between. Choosing one turns on Recommended chunks.">
                  <Text variant="body-sm-semibold">Recommended chunk sizes</Text>
                </WithHelp>
                <RadioGroup name="preset" layout="horizontal" FORCE__className="tile-grid tile-grid-3" value={autoSize ? preset : ''} onChange={(e) => { setPreset(e.target.value as PresetId); setSizeBy('time'); setAutoSize(true); }}>
                  {presets.map((p) => (
                    <RadioTile key={p.id} value={p.id} description={p.blurb} FORCE__className="tile-even">
                      {`${p.title}: ${sizeAdjective(p.suggestion)} chunks, ${fmtNum(p.suggestion.chunks)} ${p.suggestion.chunks === 1 ? 'search' : 'searches'}${p.suggestion.totalSeconds !== undefined ? `, about ${fmtEstimate(p.suggestion.totalSeconds)}` : ''}`}
                    </RadioTile>
                  ))}
                </RadioGroup>
              </div>
            )}
            {estimate && !suggesting && suggestion && (
              <EstimateSummary
                estimate={estimate}
                suggestion={suggestion}
                auto={autoSize}
                rowLimit={rowLimit}
                input={sizingInput!}
                selected={{ amount: chunkAmount, unit, seconds: chunkSeconds }}
                concurrency={concurrency}
                onUseRecommended={() => setAutoSize(true)}
                storage={storage?.s && storage.key === estimate.key && earliest !== undefined && latest !== undefined ? describeObjects(storage.s, latest - earliest, chunkSeconds, fmtBytes) : undefined}
              />
            )}
            {estimate && !suggesting && suggestion && (
              <Collapse title="How the app chose the recommended chunks" headingLevel={3}>
                <ExplainSteps explanation={explanation} />
              </Collapse>
            )}
            <div className="stack-sm">
              <RadioGroup name="size-by" aria-label="Size chunks by" layout="horizontal" value={sizeBy} onChange={(e) => setSizeBy(e.target.value as 'time' | 'events')}>
                <Radio value="time">Size chunks by time</Radio>
                <Radio value="events">Size chunks by events per search</Radio>
              </RadioGroup>
              {sizeBy === 'events' && (
                <div className="field-pair">
                  <NumberField label="Events per search, about" min={1} {...(eventsMax ? { max: eventsMax } : {})} value={targetEvents}
                    onChange={(v) => setTargetEvents(Number.isFinite(v) ? Math.min(eventsMax ?? Infinity, Math.max(1, Math.round(v))) : DEFAULT_TARGET_EVENTS)}
                    appearance={delivery === 'export' && exportMaxEvents > 0 && targetEvents > exportMaxEvents ? 'warning' : 'default'}
                    helperText={delivery === 'export' && exportMaxEvents > 0 && targetEvents > exportMaxEvents
                      ? `More than the ${fmtNum(exportMaxEvents)} events per export chunk set in Settings. Big export chunks are the ones Cribl Search drops (Unable to connect to host).`
                      : `The app picks the chunk length that holds about this many events, from the estimated event rate, so a larger number means fewer, bigger searches. Nothing is dropped.${eventsMax ? ` Up to ${fmtNum(eventsMax)}, the results limit of the app's Usage Group.` : ''}`} />
                  <Text variant="body-sm-normal">
                    {bySize
                      ? `${sizeAdjective(bySize)} chunks hold about ${fmtNum(bySize.perChunk)} events on average${bySize.busiestPerChunk > bySize.perChunk * 1.2 ? ` (up to about ${fmtNum(bySize.busiestPerChunk)} in the busiest period)` : ''}: ${fmtNum(bySize.chunks)} ${bySize.chunks === 1 ? 'search' : 'searches'}.${bySize.chunks > maxChunks ? ` That is over the ${fmtNum(maxChunks)} allowed per run; use more events per search, or split the run.` : ''}${rowLimit > 0 && sizingInput?.rowBound && bySize.busiestPerChunk > rowLimit ? ` The busiest chunks would pass the ${fmtNum(rowLimit)} results limit and be cut off.` : ''}${httpSource && sourceLimit > 0 && bySize.busiestPerChunk >= sourceLimit ? ` The busiest chunks would reach the API's ${fmtNum(sourceLimit)} per request and be cut off: use about ${fmtNum(Math.floor(sourceLimit / 2 / Math.max(1, estimate?.est?.peak ?? 1)))} events per search or fewer.` : ''}${adaptive ? ' Adaptive sizing halves chunks that turn out to hold well over this.' : ''}`
                      : suggesting
                        ? 'Waiting for the estimate…'
                        : query.trim()
                          ? 'Counts the events once you stop editing the query or range.'
                          : 'Enter a query and a time range first.'}
                  </Text>
                </div>
              )}
            </div>
            <div className="field-triple">
              <NumberField label="Chunk size" min={1} value={chunkAmount} onChange={(v) => { const n = Number.isFinite(v) ? v : 1; if (n !== chunkAmount) manualSize(); setChunkAmount(n); }} />
              <SelectField label="Unit" items={UNITS} value={unit} onChange={(k: Key | null) => { if (k && k !== unit) { manualSize(); setUnit(k as ChunkUnit); } }} />
              <SelectField
                label="Run order"
                items={[{ id: 'newest', label: 'Newest first (default)' }, { id: 'oldest', label: 'Oldest first' }]}
                value={order}
                onChange={(k: Key | null) => k && setOrder(k as ChunkOrder)}
              />
            </div>
    </>
  );
  const historyPanel = hist && (
    <HistoryPanel hist={hist} tz={tz} onChange={setHist} onSearchInstead={() => { setHist(undefined); if (choice === 'search') setChoice('direct'); }} />
  );
  const historyTimePanel = hist && (
    <div className="panel stack-md">
      <HelpHeading help="$vt_results ignores the time range, so each chunk is one whole saved search and is never split or resized.">Time and chunks</HelpHeading>
      <Text variant="body-sm-normal">{`${fmtNum(n)} ${n === 1 ? 'chunk' : 'chunks'}, one per saved search. Each keeps its own search's window as a label; nothing to set here.`}</Text>
    </div>
  );
  const runControls = (
    <>
            <NumberField
              label="Parallel searches at a time"
              min={1}
              max={concurrencyCeiling}
              value={concurrency}
              onChange={(v) => { const n = Number.isFinite(v) ? Math.min(concurrencyCeiling, v) : 1; if (n !== concurrency) manualSize(); setConcurrency(n); }}
              appearance={capacity && !evaluating && overCapacityText(concurrency, capacity) ? 'warning' : 'default'}
              helperText={capacity && evaluating
                ? `Up to ${fmtNum(concurrencyCeiling)}. Cribl Search allows ${fmtNum(capacity.now)} at a time now. The app's own sizing searches are running, so the searches free for the run are counted again when they finish.`
                : capacity
                ? `Up to ${fmtNum(concurrencyCeiling)}. ${capacityText(capacity)}${overCapacityText(concurrency, capacity) ? ` ${overCapacityText(concurrency, capacity)}` : ''}`
                : searchCap !== undefined && concurrency > searchCap
                  ? `Your Usage Group allows ${searchCap} searches at a time, so Cribl queues or refuses the rest and the run slows down to match. ${searchCap} or fewer is better.`
                  : `Up to ${fmtNum(concurrencyCeiling)}${capacity === null ? " (the app could not read Cribl Search's limits)" : ''}. Lower this if Cribl Search throttles new searches.`}
            />
            <div className="stack-sm">
              <Checkbox checked={waitForEach} onChange={(e) => setWaitPick(e.target.checked)}>Wait for each chunk to finish before starting the next</Checkbox>
              {waitForEach && (
                <NumberField label="Pause after each chunk (seconds)" min={0} max={3600} value={pauseSeconds}
                  onChange={(v) => setPausePick(Number.isFinite(v) ? Math.max(0, Math.min(3600, Math.round(v))) : 0)}
                  helperText="One chunk at a time: the next starts only after the last search has finished, plus this pause. Parallel searches are ignored while this is on. You can change both on the run page (Pacing)." />
              )}
              {!waitForEach && delivery === 'export' && (
                <Text variant="body-sm-normal" color="subtle">Exports put a heavy load on Cribl Search; several at once can make it drop searches (Unable to connect to host). Settings has the default for new exports.</Text>
              )}
            </div>
            <StartOptions
              value={startChoice}
              onChange={setStartChoice}
              parts={parts?.length}
              concurrency={concurrency}
              summaries={summaries}
              onRefresh={refreshSummaries}
              refreshedAt={summariesAt}
              refreshing={summariesBusy}
              outside={outside}
              usageGroups={usageGroups}
              memberIds={appMemberIds()}
              limit={searchCap}
              settingsMax={concurrencyCeiling}
            />
    </>
  );
  const timeB = (
    <>
            <div className="row">
              <Button size="sm" variant="secondary" disabled={chunkSeconds <= 60} onClick={() => { const x = stepChunkSize(chunkSeconds, -1); applySize(x.amount, x.unit); }}>Smaller chunks</Button>
              <Button size="sm" variant="secondary" onClick={() => { const x = stepChunkSize(chunkSeconds, 1); applySize(x.amount, x.unit); }}>Larger chunks</Button>
              <Text variant="body-sm-normal" color="subtle">{`${fmtNum(n)} ${n === 1 ? 'search' : 'searches'}${perChunkNow !== undefined ? `, about ${fmtNum(perChunkNow)} events each` : ''}${estimate?.est?.cost ? `, about ${fmtEstimate(chunkSeconds * estimate.est.cost * (writes ? DEFAULT_WRITE_FACTOR : 1))} per search` : ''}.`}</Text>
            </div>
            {optionsShown.length > 1 && (
              <ChunkOptionsTable options={optionsShown} selected={chunkSeconds} onUse={(o) => applySize(o.amount, o.unit)} />
            )}
            <ResultsLimitPanel
              groups={usageGroups}
              error={usageError}
              onGroups={setUsageGroups}
              perChunk={perChunkNow}
              peak={estimate?.est?.peak}
              applies={sizingInput?.rowBound ?? true}
              maxResults={maxResults}
              setMaxResults={(v) => { setMaxResults(v); setRowLimitTouched(false); }}
            />
    </>
  );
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
  const deliveryPanel = (
          <div className="panel stack-md">
            <SectionHead id="delivery" help="Where each chunk's events go: straight to Stream, a Lake cache you send from once, a Lake or Lakehouse dataset you keep, or nowhere (Search only). Expert adds what each method does.">Delivery</SectionHead>
            {teeNote && <Alert appearance="info" layout="inline">{teeNote}</Alert>}
            {goal?.migrate && <Text variant="body-sm-normal" color="subtle">{`Choose where the data from ${builtBy ?? 'the other tool'} goes. Export to a Lake dataset is selected to start with; every method below works for a migration.`}</Text>}
            {goal && !goal.migrate && !deliveryOpen && view === 'wizard' ? (
              <div className="row-between">
                <div className="row-tight">
                  <Text variant="body-sm-semibold">{DELIVERY_LABEL[choice]}</Text>
                  <Text variant="body-sm-normal" color="subtle">{`Picked by the goal (${goal.title}).`}</Text>
                  <HelpTip label={DELIVERY_LABEL[choice]} text="Change shows every delivery method with what each is for." />
                </div>
                <Button size="sm" variant="tertiary" onClick={() => setDeliveryOpen(true)}>Change</Button>
              </div>
            ) : (<>
            <RadioGroup name="delivery" value={choice} onChange={(e) => setChoice(e.target.value as DeliveryChoice)} layout="vertical" FORCE__className="tile-stack">
              <RadioTile value="direct" icon={<Stream />} description="Each chunk sends its events to a Stream Worker Group as it finishes.">Direct to Stream</RadioTile>
              <RadioTile value="lake" icon={<Database />} description="Collect every chunk in a temporary Lake dataset, check the totals, then deliver once to one or more destinations (Stream, Lake, Lakehouse). Cribl.Cloud only.">Cribl Lake cache</RadioTile>
              <RadioTile value="export-lake" icon={<Upload />} description="Each chunk writes its events to a Cribl Lake dataset that you keep.">Export to a Lake dataset</RadioTile>
              <RadioTile value="export-search" icon={<Lakehouse />} description="Each chunk writes its events to a Search dataset on a lakehouse engine. Use this to migrate Lake or S3 data into Lakehouse.">Export to a Search dataset (Lakehouse)</RadioTile>
              {!hist && <RadioTile value="search" icon={<Search />} description="Run the searches only. Results stay in Cribl Search history.">Search only</RadioTile>}
            </RadioGroup>
            {deliveryMode === 'expert' && <DeliveryExplainer method={choice} />}
            </>)}
            <ApproachAdvice
              advice={advice}
              kept={keptAdvice}
              onApply={applyAdvice}
              onKeep={(id) => setKeptAdvice((k) => new Set(k).add(id))}
              onReconsider={(id) => setKeptAdvice((k) => { const n = new Set(k); n.delete(id); return n; })}
            />

          </div>
  );
  const targetPanel = delivery === 'search' ? null : (
          <div className="panel stack-md">
            <SectionHead id={collecting ? 'collectTarget' : 'target'} help={collecting ? 'Where the Worker Group sends the events: into a Lakehouse or Cribl Lake dataset, one Destination, or the group\'s own Routes. Expert adds the datatype picker, retention, format, engine, Pipeline and the tried window.' : 'The dataset, Stream group or destinations the run writes to. Easy shows the defaults as one line; Expert sets retention, format, tags, tee and the rest.'}>Where it goes</SectionHead>
            {delivery === 'export' && (
              <div className="stack-md">
                {exportKind === 'search' ? (
                  <LakehouseTarget
                    mode={lhMode} setMode={setLhMode}
                    engines={engines} enginesError={enginesError}
                    datasets={searchDatasets} datasetsError={datasetsError}
                    engineChoice={engineChoice} setEngineChoice={setEngineChoice}
                    newEngineId={newEngineId} setNewEngineId={setNewEngineId}
                    newEngineSize={newEngineSize} setNewEngineSize={setNewEngineSize}
                    dataset={exportDataset} setDataset={setExportDataset} createName={newDatasetName}
                    retention={exportRetention} setRetention={setExportRetention}
                    showErr={showErr}
                    onReload={() => { setEngines(undefined); setEnginesError(undefined); setSearchDatasets(undefined); }}
                    sizing={{ runBytes: cost.bytes, runSeconds: cost.totalSeconds, rangeSeconds: earliest !== undefined && latest !== undefined ? latest - earliest : undefined }}
                  />
                ) : (
                  <>
                {exportKind === 'lake' && (
                    <Checkbox checked={exportCreate} onChange={(e) => setExportCreate(e.target.checked)}>Create a new Lake dataset</Checkbox>
                  )}
                  {exportKind === 'lake' && exportCreate ? (
                    <div className="field-pair">
                      <TextField label="New dataset ID" required value={exportDataset} onChange={setExportDataset} placeholder="firewall_backfill"
                        appearance={nameConflict || showErr(!exportDataset.trim()) ? 'danger' : 'default'}
                        helperText={nameConflict ?? `Created in Lake ${settings.lakeId}. If it already exists, the run exports into it.`} />
                      {targetMode === 'expert' && <NumberField label="Retention (days)" min={1} max={3650} value={exportRetention} onChange={(v) => setExportRetention(Number.isFinite(v) ? v : 30)} />}
                      {targetMode === 'expert' && <LakeVersionField value={lakeVersion} onChange={setLakeVersion} />}
                    </div>
                  ) : null}
                  {exportKind === 'lake' && exportCreate && targetMode === 'expert' && (
                    <LakeLayoutFields format={lakeFormat} setFormat={setLakeFormat} />
                  )}
                  {exportKind === 'lake' && exportCreate ? null : (
                    <SelectField
                      label={`Lake dataset (Lake ${settings.lakeId})`}
                      required
                      canSearch
                      items={exportItems}
                      value={exportDataset || null}
                      onChange={(k: Key | null) => setExportDataset(k ? String(k) : '')}
                      placeholder={exportItems.length ? 'Choose a dataset' : 'No datasets found'}
                      appearance={datasetsError ? 'warning' : showErr(!exportDataset) ? 'danger' : 'default'}
                      helperText={datasetsError ? `Could not list datasets (${datasetsError}).` : undefined}
                    />
                  )}
                  </>
                )}
                {targetMode === 'expert' ? (<>
                {creatingDataset && (
                  <div className="stack-xs">
                    <Checkbox checked={exportSuffix} onChange={(e) => setExportSuffix(e.target.checked)}>
                      Add the date and hour to the new dataset&apos;s name (_YYYYmmddHH, UTC)
                    </Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      {exportSuffix
                        ? `${exportDataset.trim() ? `Created as ${newDatasetName} if the run starts now.` : 'For example firewall_backfill_2026120509.'} The hour is when the run starts, so each run, including each scheduled run, writes to its own dataset.`
                        : 'The dataset is created with exactly the name above. A later run with the same name exports into the same dataset.'}
                    </Text>
                  </div>
                )}
                <Checkbox checked={exportTag} onChange={(e) => setExportTag(e.target.checked)}>
                  Tag events with sc_run and sc_try (recommended)
                </Checkbox>
                <Text variant="body-sm-normal" color="subtle">
                  {exportTag
                    ? 'After the run, the app counts each chunk exactly in the dataset and reports events left behind by retried attempts, with a query that excludes them. The two fields stay in the dataset.'
                    : 'Without tags, counts come from export statistics and duplicates from retried chunks cannot be found later. A chunk that fails part-way is not retried on its own.'}
                </Text>
                {exportTag && (
                  <TextField
                    label="Event ID field (to resume a failed chunk)"
                    value={keyPick ?? keySuggestion ?? ''}
                    onChange={(v) => setKeyPick(v)}
                    placeholder="eventID"
                    appearance={keyProblem ? 'warning' : 'default'}
                    helperText={keyProblem ?? (keyField
                      ? `A chunk that fails part-way is resumed: Chunker counts what it wrote and the next attempt writes only the events whose ${keyField} isn't in the dataset yet, so nothing is written twice.${keyPick === undefined && keySuggestion ? ' Found in the test events.' : ''} Use a field that is unique per event.`
                      : 'A field unique per event, such as eventID. Without one, a chunk that fails part-way is written again in full and the failed attempt\'s events stay in the dataset (Validation shows a query that leaves them out). Test query suggests one when it can.')}
                  />
                )}
                <Checkbox checked={exportTee} onChange={(e) => { setTeeTouched(true); setTeeNote(undefined); setExportTee(e.target.checked); }}>
                  Keep the results in Cribl Search history (tee=true)
                </Checkbox>
                <Text variant="body-sm-normal" color="subtle">
                  {exportTee
                    ? 'Each chunk\'s search job keeps the events it wrote, so you can open them in the job viewer or Cribl Search. Large chunks take longer and use more Search capacity.'
                    : 'Each chunk\'s search job keeps only the export statistics (two events per worker), not the events.'}
                </Text>
                {exportTee && exportKind === 'search' && (
                  <Alert appearance="warning" layout="inline">
                    Cribl Search can cap what a Lakehouse export writes at the "max results per search" limit when tee=true. For chunks bigger than that limit, turn tee off, or keep tagging on so the app counts what each chunk really wrote.
                  </Alert>
                )}
                </>) : (<>
                  <Text variant="body-sm-normal" color="subtle">{exportDefaults}</Text>
                  <FixInExpert id="target" problems={exportExpertProblems} focus="input" />
                </>)}
                <Text variant="body-sm-normal" color="subtle">
                  Exporting needs the Search Admin or Editor role. A retried chunk that failed part-way can write some events twice.
                </Text>
              </div>
            )}

            {collecting && (
              <div className="stack-md">
                <CollectTargetPanel value={collect} onChange={setCollect} showErr={showErr} lakeId={settings.lakeId} range={{ earliest: earliest ?? 0, latest: latest ?? 0 }} chunk={{ seconds: chunkSeconds, label: config.chunkLabel }} />
                <StreamCapacity
                  group={collect.group || 'default'}
                  collector
                  destinations={1}
                  concurrency={concurrency}
                  onUseConcurrency={(n) => { manualSize(); setConcurrency(n); Toast.info(`${n} Collector runs at a time, so Stream keeps up.`); }}
                  pressure={streamPressure}
                  onPressure={setStreamPressure}
                />
              </div>
            )}
            {(delivery === 'direct' || delivery === 'lake') && (
              <div className="stack-md">
                {delivery === 'direct' && (<>
                <SelectField
                  label="Send to Worker Group"
                  items={groupItems}
                  value={group}
                  onChange={(k: Key | null) => {
                    if (!k || String(k) === group) return;
                    setGroup(String(k));
                    // Destinations belong to a group: choose them again for the new one.
                    setRouting((r) => ({ ...r, outputs: [] }));
                  }}
                  canSearch
                  helperText={groupsError ? `Could not list Worker Groups (${groupsError}). default is still available.` : undefined}
                  appearance={groupsError ? 'warning' : 'default'}
                />
                {group === CUSTOM_URL_GROUP && (
                  <TextField label="Ingest URL" required value={url} onChange={setUrl} placeholder="https://10.0.0.5:10200 or https://stream.example.com:10200"
                    helperText="A Cribl HTTP Source on Stream (port 10200), not Splunk HEC: Search sends NDJSON with no auth header. Needs Search Admin."
                    appearance={showErr(!url.trim()) ? 'danger' : 'default'} />
                )}
                <StreamTargetPanel group={group} routing={routing} onChange={setRouting} runId={runIdPreview} targetKey="send" showErr={showErr} />
                {group !== CUSTOM_URL_GROUP && (
                  <StreamCapacity
                    group={group || 'default'}
                    bytes={cost.streamBytes}
                    seconds={cost.totalSeconds}
                    destinations={routing.mode === 'route' ? Math.max(1, routing.outputs.length) : 1}
                    concurrency={concurrency}
                    onUseConcurrency={(n) => { manualSize(); setConcurrency(n); Toast.info(`${n} parallel searches at a time, so Stream keeps up.`); }}
                    pressure={streamPressure}
                    onPressure={setStreamPressure}
                  />
                )}
                </>)}
                {targetMode === 'expert' ? (<>
                <Checkbox checked={tee} onChange={(e) => { setTeeTouched(true); setTeeNote(undefined); setTee(e.target.checked); }}>Keep the results in Cribl Search history (tee=true)</Checkbox>
                <Text variant="body-sm-normal" color="subtle">
                  {delivery === 'lake'
                    ? 'Each chunk\'s export to the cache keeps its events in its search job, so you can open them in the job viewer or Cribl Search. Delivery batches keep only statistics.'
                    : 'Each chunk keeps its events with its search job. Large results take longer and use more Search capacity.'}
                </Text>
                </>) : <Text variant="body-sm-normal" color="subtle">{`Search history ${tee ? 'keeps' : 'doesn\'t keep'} each chunk's events (tee ${tee ? 'on' : 'off'}).`}</Text>}
              </div>
            )}
            {delivery === 'lake' && (
              <div className="stack-sm">
                <HelpHeading help="Deliver the cache to one or more places at once: Stream groups or URLs, Lake datasets and Lakehouse datasets. Each is fed from the cache, so the source is searched only once.">Destinations</HelpHeading>
                <DestinationsPanel
                  value={destinations}
                  onChange={setDestinations}
                  groupItems={groupItems}
                  runId={runIdPreview}
                  lakeId={settings.lakeId}
                  lakeDatasets={lakeDatasets}
                  searchDatasets={searchDatasets}
                  datasetsError={datasetsError}
                  engines={engines}
                  enginesError={enginesError}
                  onReloadLakehouse={() => { setEngines(undefined); setEnginesError(undefined); setSearchDatasets(undefined); }}
                  sizing={{ runBytes: cost.bytes, runSeconds: cost.totalSeconds, rangeSeconds: earliest !== undefined && latest !== undefined ? latest - earliest : undefined }}
                  showErr={showErr}
                />
                {targetMode === 'expert' ? (<>
                <Checkbox checked={deleteAfter} onChange={(e) => setDeleteAfter(e.target.checked)}>Delete the cache dataset once every destination has its data</Checkbox>
                <Checkbox checked={autoSend} onChange={(e) => setAutoSend(e.target.checked)}>Deliver automatically when the cache is complete (no confirmation)</Checkbox>
                <Text variant="body-sm-normal" color="subtle">{autoSend
                  ? 'Delivery starts as soon as the cache is complete and its totals check out, with no pop-up. It never starts on its own for an empty cache or one whose counts differ from the source.'
                  : 'Off: the run stops when the cache is complete and waits for you. The run page asks "The cache is complete: deliver it now?" with what will be delivered where, and nothing is delivered until you confirm. Add an alert on "When the cache is complete" below to hear about it.'}</Text>
                <LakeVersionField value={lakeVersion} onChange={setLakeVersion} />
                </>) : <Text variant="body-sm-normal" color="subtle">{`${autoSend ? 'Delivers by itself once the cache is complete and its totals check out' : 'Waits for you once the cache is complete, and delivers when you confirm'}; ${deleteAfter ? 'the cache is deleted once every destination has its data' : 'the cache is kept'}.`}</Text>}
                <Text variant="body-sm-normal" color="subtle">Dataset: {config.lake?.datasetId} in Lake {settings.lakeId}, Search {lakeVersion}, retention {settings.cacheRetentionDays} days.</Text>
              </div>
            )}
          </div>
  );
  // The example event and Check event time read Test query's window (1.3.66), not the range's first day.
  const eventWindow = (() => {
    const w = currentTestWindow();
    return 'error' in w ? undefined : { earliest: w.earliest, latest: w.latest, label: testLabel };
  })();
  const eventTimePanel = (
          <EventTimePanel
            on={eventTimeOn} setOn={setEventTimeOn}
            field={eventField} setField={setEventField}
            unit={eventUnit} setUnit={setEventUnit}
            zoneMinutes={eventZone} setZoneMinutes={setEventZone}
            keepSource={eventKeepSource} setKeepSource={setEventKeepSource}
            suggestion={collecting ? undefined : timeSuggestion}
            advice={srcAdvice} writes={delivery !== 'search'}
            query={query}
            {...(eventWindow ? { window: eventWindow } : {})}
            {...(test?.state === 'done' && test.rows?.length && !test.stamped ? { testRows: test.rows } : {})}
          />
  );
  const tagsPanel = (
          <EventTagsPanel
            on={tagsOn} setOn={setTagsOn}
            field={tagField} setField={setTagField}
            templates={tagTemplates} setTemplates={setTagTemplates}
            suggestions={tagSuggestions}
          />
  );
  const alertPanel = (
          <RunAlertPanel events={alertEvs} setEvents={setAlertEvs} cadence={alertCadence} setCadence={setAlertCadence} lakeCache={delivery === 'lake'} stageMessages={stageMsgs} setStageMessages={setStageMsgs} notify={alertNotify} setNotify={setAlertNotify} legacySend={!!from?.alert?.send} sample={{ runId: runIdPreview, name: name.trim() || 'New run', config: { delivery, export: delivery === 'export' ? { kind: exportKind } as RunConfig['export'] : undefined }, chunks: n }} />
  );
  const verifyBasic = (
                <div className="stack-xs">
                  <Checkbox checked={verifyCounts} onChange={(e) => setVerifyCounts(e.target.checked)}>Verify counts against the source</Checkbox>
                  <Text variant="body-sm-normal" color="subtle">
                    {`After the chunks finish, the app counts what the query matches in each chunk's window and compares it with what the chunk ${
                      delivery === 'direct' ? 'sent to Stream' : delivery === 'lake' ? 'saved in the cache' : delivery === 'export' ? (exportTag ? 'wrote to the dataset (exact, from the event tags)' : 'reported writing (turn on event tags for an exact count from the dataset)') : 'returned'
                    }. Adds one count search per chunk (${fmtNum(n)}), run ${concurrency} at a time.${delivery === 'lake' ? ' It runs before delivery, and a mismatch stops automatic delivery.' : ''} Results are on the Validation tab and in the chunk table.`}
                  </Text>
                  {verifyCounts && (
                    <Alert appearance="info" layout="inline" title="Validation adds a wait after the chunks">
                      {`Each count is a search over that chunk's whole window, so it takes about as long as the chunk's own search: ${fmtNum(n)} ${n === 1 ? 'count' : 'counts'}, ${concurrency} at a time, is about ${fmtNum(Math.ceil(n / Math.max(1, concurrency)))} ${Math.ceil(n / Math.max(1, concurrency)) === 1 ? 'round' : 'rounds'} of searches.${
                        delivery === 'lake' || (delivery === 'export' && exportKind === 'lake')
                          ? ' Before counting what was written, the run waits for Lake to make the events searchable: it counts every 30 seconds until two totals match, usually under 5 minutes, at most 15.'
                          : stagedLake.length
                            ? ` This compares the source with what Stream accepted. Whether the events reached Lake is the separate Lake arrival check below, which waits ${waitText(lakeWait)} or more after the last send.`
                            : ''
                      } The run page shows a progress bar and the time left while this runs, so a long wait is not a stall.`}
                    </Alert>
                  )}
                </div>
  );
  const verifyMore = (
                <div className="stack-xs">
                  <div className="field-pair">
                    <NumberField
                      label="Recount late data after (minutes)"
                      min={0}
                      max={LATE_RECOUNT_MAX_MINUTES}
                      value={lateRecount}
                      onChange={(v) => setLateRecount(Number.isFinite(v) ? Math.max(0, Math.min(LATE_RECOUNT_MAX_MINUTES, Math.round(v))) : 0)}
                      helperText={lateRecount > 0
                        ? `${lateRecount} minutes after the run finishes, each chunk is counted again (${fmtNum(n)} count searches). Chunks that gained events are listed on the run page; nothing is resent.`
                        : '0 = off. Data indexed after a chunk ran is missed; a recount later says which windows gained events.'}
                    />
                  </div>
                  {stagedLake.length > 0 && (
                    <div className="stack-xs">
                      <Checkbox checked={lakeArrival} onChange={(e) => setLakeArrival(e.target.checked)}>Check that the events arrived in Lake</Checkbox>
                      <Text variant="body-sm-normal" color="subtle">
                        {`After the last send, the app waits for Stream to close its staged files, then counts the run's events (by sc_route) in each Lake dataset and compares them with what was sent. Adds one count search per Lake dataset (${fmtNum(stagedLake.length)}), repeated once a minute until the events are all there.`}
                      </Text>
                      {lakeArrival ? (
                        <>
                          <div className="field-pair">
                            <NumberField
                              label="Wait after the last send (seconds)"
                              min={LAKE_ARRIVAL_MIN_SECONDS}
                              max={LAKE_ARRIVAL_MAX_SECONDS}
                              step={30}
                              value={lakeWait}
                              onChange={(v) => setLakeWait(arrivalWaitSeconds({ lakeArrivalWaitSeconds: Number.isFinite(v) ? v : LAKE_ARRIVAL_MIN_SECONDS }))}
                              helperText={`At least ${LAKE_ARRIVAL_MIN_SECONDS} (Stream's default Max file open time for a Lake Destination). Raise it if your Destination keeps files open longer; the app also waits longer by itself when it reads a longer Max file open time.`}
                            />
                          </div>
                          <Alert appearance="info" layout="inline" title={`Validation waits at least ${waitText(lakeWait)} after the last send`}>
                            {arrivalDelayText({ ...config, lakeArrivalWaitSeconds: lakeWait, lakeArrivalCheck: true })}
                          </Alert>
                        </>
                      ) : (
                        <Alert appearance="warning" layout="inline" title="Nothing checks that the events reached Lake">
                          {`The run's counts stop at what Stream accepted. Search the Lake dataset yourself ${waitText(LAKE_ARRIVAL_MIN_SECONDS)} or more after the run ends. The Stream cleanup still waits ${waitText(LAKE_ARRIVAL_MIN_SECONDS)} after the last send, so the Lake Destination isn't removed while it holds staged files.`}
                        </Alert>
                      )}
                    </div>
                  )}
                </div>
  );
  const pacingBody = (
              <div className="stack-md">
                <div className="field-pair">
                  <div className="stack-sm">
                    <Checkbox checked={tune} onChange={(e) => setTune(e.target.checked)}>Auto: tune parallel searches at a time to throughput (off: Manual)</Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      {`Starts at ${flowStartLimit(concurrency)} of your ${concurrency} and, about every 5 minutes, adds about a quarter more while events per minute keep rising. When more stops helping (often because every export goes through the Search coordinator), it steps back to the last number that helped and tries again later. Never runs more than ${concurrency}; turn it off to run ${concurrency} from the start.`}
                    </Text>
                  </div>
                  {!collecting && (
                    <div className="stack-sm">
                      <Checkbox checked={noSharing} onChange={(e) => setNoSharing(e.target.checked)}>Don&apos;t slow down for other searches</Checkbox>
                      <Text variant="body-sm-normal" color="subtle">
                        For an urgent run: search sharing (Settings) never slows or pauses it for people&apos;s searches, and it doesn&apos;t share with the app&apos;s other runs. It still keeps to what Cribl Search allows the app.
                      </Text>
                    </div>
                  )}
                  <NumberField label="Start chunks at least (seconds) apart" min={0} max={600} value={launchGap} onChange={(v) => setLaunchGap(Number.isFinite(v) ? v : 0)}
                    helperText="So their searches, and their delivery, don't all begin together. 0 starts them together." />
                </div>
              </div>
  );
  const limitsBody = (
              <div className="stack-md">
                <div className="field-pair">
                  <NumberField label="Row limit to watch for" min={0} value={rowLimit} onChange={(v) => { setRowLimitTouched(true); setRowLimit(Number.isFinite(v) ? v : 0); }}
                    helperText="Search only and Direct to Stream chunks reaching this are flagged as possibly truncated. Exports write every event; only tee'd Lakehouse exports are capped." />
                  <div className="stack-sm">
                    <Checkbox checked={autoSplit && delivery === 'search'} disabled={delivery !== 'search'} onChange={(e) => setAutoSplit(e.target.checked)}>
                      Split chunks that hit the limit and run the halves
                    </Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      {delivery === 'search'
                        ? 'Down to one-minute chunks.'
                        : delivery === 'direct'
                          ? 'Not available when sending directly: the truncated chunk has already sent its events.'
                          : 'Not needed: export writes every event. The row limit only caps the results a search job keeps.'}
                    </Text>
                  </div>
                </div>
                <div className="field-pair">
                  <div className="stack-sm">
                    <Checkbox checked={adaptive} onChange={(e) => setAdaptive(e.target.checked)}>Adaptive chunk sizing</Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      Once a few chunks finish, chunks that have not started are halved when the finished ones show they would come close to the row limit or the chunk timeout. Only unstarted chunks change, so nothing is redone.{delivery === 'search' ? ' A Search only chunk that times out is split in two instead of retried whole.' : ''}
                    </Text>
                  </div>
                </div>
                <div className="field-pair">
                  <NumberField label="Restart a chunk with no progress after (minutes)" min={0} max={1440} value={stallMin} onChange={(v) => setStallMin(Number.isFinite(v) ? v : 0)}
                    appearance={stallMin > 0 && stallMin >= timeoutMin ? 'warning' : 'default'}
                    helperText={stallMin > 0 && stallMin >= timeoutMin
                      ? `Set it below the ${timeoutMin}-minute chunk timeout, or the timeout cancels the chunk first.`
                      : 'A running search whose read and send counters stop moving is canceled and retried where that cannot duplicate data, and split in half if it stalls again. 0 turns it off.'} />
                </div>
                <div className="field-pair">
                  <NumberField label="Automatic retries per chunk" min={0} max={10} value={retries} onChange={(v) => setRetries(Number.isFinite(v) ? v : 0)} />
                  <NumberField label="Cancel a chunk after (minutes)" min={1} max={1440} value={timeoutMin} onChange={(v) => setTimeoutMin(Number.isFinite(v) ? v : 60)} />
                </div>
                <Text variant="body-sm-semibold">Extra fields added to every event</Text>
                {fields.map((f, i) => (
                  <div className="row" key={i}>
                    <div className="grow"><TextField label="Field" value={f.name} onChange={(v) => setFields(fields.map((x, j) => (j === i ? { ...x, name: v } : x)))} /></div>
                    <div className="grow"><TextField label="Value" value={f.value} onChange={(v) => setFields(fields.map((x, j) => (j === i ? { ...x, value: v } : x)))} /></div>
                    <IconButton icon={Trash} aria-label="Remove field" variant="tertiary" onClick={() => setFields(fields.filter((_, j) => j !== i))} />
                  </div>
                ))}
                <div>
                  <Button size="sm" leadingIcon={Plus} onClick={() => setFields([...fields, { name: 'chunker_run', value: config.name }])}>Add field</Button>
                </div>
              </div>
  );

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
  const wizardStepper = (
    <Stepper aria-label="Run setup">
      {WIZARD.map((w, i) => (
        <Step key={w.title} title={w.title} subtitle={stepSub[i]}
          variant={i === wstep ? 'current' : stepDone(i) && (i < wstep || submitted) ? 'complete' : (submitted || triedStep === i) && !stepDone(i) ? 'blocked' : 'waiting'} />
      ))}
    </Stepper>
  );
  const howItRuns = collecting
    ? `${fmtNum(n)} Collector ${n === 1 ? 'run' : 'runs'} in Worker Group ${collect.group}, ${concurrency} at a time. A Collector run that fails having sent nothing runs again (up to ${retries} ${retries === 1 ? 'time' : 'times'}); one that sent part of its window is left for you to check and Retry, so nothing is sent twice.`
    : `${fmtNum(n)} ${n === 1 ? 'search' : 'searches'} run on Cribl, ${waitForEach ? `one at a time, each after the last has finished plus a ${pauseSeconds}-second pause (Settings, Export pacing)` : `${concurrency} at a time${tune ? ' (tuned to throughput, starting at ' + flowStartLimit(concurrency) + ')' : ''}`}. Failed chunks retry ${retries} ${retries === 1 ? 'time' : 'times'}${stallMin > 0 ? `, a chunk with no progress for ${stallMin} minutes restarts` : ''}, and you can pause, resume or change the pacing while it goes.`;
  const evalParts = [suggesting ? 'the event count' : '', listingRunning ? 'the object listing' : '', bucketChecking ? 'the search for where the bucket\'s objects are' : ''].filter(Boolean);
  const evaluatingText = `Evaluating the source: ${evalParts.length > 1 ? `${evalParts.slice(0, -1).join(', ')} and ${evalParts[evalParts.length - 1]}` : evalParts[0] ?? 'its searches'} ${evalParts.length === 1 ? 'is' : 'are'} still running as Cribl searches. The number of searches, the chunks and the searches free update here by themselves when they finish.`;
  // 1.3.117: Processing is five sections, each with its own Easy | Expert switch. The wizard and the
  // form view show the same ones, so nothing is reachable in one layout only.
  const sectionDefaults = { retries: settings.retries, jobTimeoutMinutes: settings.jobTimeoutMinutes, rowLimit: settings.defaultRowLimit, stallMinutes: DEFAULT_STALL_MINUTES, launchGapSeconds: DEFAULT_LAUNCH_GAP_SECONDS, waitForEach: delivery === 'export' && settings.exportWaitForEach !== false };
  const overCapacity = capacity && !evaluating ? overCapacityText(concurrency, capacity) : undefined;
  const howItRunsSection = (
    <div className="panel stack-md">
      <SectionHead id="howItRuns" help="Parallel searches at a time, when the run starts, and the safeguards that keep it moving. Easy says what the app chose; Expert sets each one.">How it runs</SectionHead>
      {runMode === 'expert' ? (
        <>
          <Text variant="body-sm-normal" color="subtle">{howItRuns}</Text>
          {evaluating && <Text variant="body-sm-normal">{evaluatingText}</Text>}
          {runControls}
          {pacingBody}
        </>
      ) : (
        <>
          <Text variant="body-sm-normal">{howItRuns}</Text>
          {evaluating && <Text variant="body-sm-normal">{evaluatingText}</Text>}
          <KeptFromExpert lines={easyLines('howItRuns', config, sectionDefaults)} />
          <FixInExpert id="howItRuns" problems={overCapacity ? [overCapacity] : []} />
        </>
      )}
    </div>
  );
  const limitsLine = `${retries} ${retries === 1 ? 'retry' : 'retries'} per chunk, each canceled after ${timeoutMin} minutes; row limit ${fmtNum(rowLimit)}${fields.length ? `; ${fields.length} extra ${fields.length === 1 ? 'field' : 'fields'} on every event` : ''}.`;
  const limitsProblems = stallMin > 0 && stallMin >= timeoutMin ? [`Restart after no progress (${stallMin} minutes) is not below the ${timeoutMin}-minute chunk timeout.`] : [];
  const limitsSection = (
    <div className="panel stack-md">
      <SectionHead id="limits" help="The row limit to watch for, splitting, retries, timeouts, stall restarts and extra fields on every event.">Limits and retries</SectionHead>
      {limitsMode === 'expert' ? limitsBody : (
        <>
          <Text variant="body-sm-normal">{limitsLine}</Text>
          <KeptFromExpert lines={easyLines('limits', config, sectionDefaults).filter((l) => !/retr|timeout|row limit/.test(l))} />
          <FixInExpert id="limits" problems={limitsProblems} />
        </>
      )}
    </div>
  );
  const validateSection = (
    <div className="panel stack-md">
      <SectionHead id="validate" help="How the app proves every event arrived, for the delivery chosen under Destinations.">Validate</SectionHead>
      <Text variant="body-sm-normal" color="subtle">
        {collecting
          ? 'Each Collector run reports what it read and sent.'
          : delivery === 'lake'
          ? 'The Lake cache is counted and compared with what the chunks wrote before anything is delivered.'
          : delivery === 'export'
            ? exportTag ? 'Tagged events are counted exactly in the dataset after the run.' : 'Counts come from each chunk\'s export statistics.'
            : delivery === 'direct' ? 'Each chunk reports what it sent and dropped.' : 'Each chunk is counted, and chunks that reach the row limit are flagged.'}
      </Text>
      {verifyBasic}
      {validateMode === 'expert' ? verifyMore : <KeptFromExpert lines={easyLines('validate', config, sectionDefaults)} />}
    </div>
  );
  // Easy's Chunks: what was chosen and why, and a way into Expert.
  const easyChunks = (
    <EasyChunks
      explanation={collecting ? {
        headline: `${fmtNum(n)} Collector ${n === 1 ? 'run' : 'runs'} of ${config.chunkLabel}, ${concurrency} at a time, over the time range set in Sources.`,
        steps: [{ title: 'How the size is set', text: 'Stream Replay runs no search first, so nothing is counted before the run. Each chunk is one Collector run over its own window, back to back with no gaps or overlaps; each run reports what it read and sent. Expert sets the size and how many run at once.' }],
      } : query.trim() || splunkPaged ? explanation : { ...explanation, headline: 'Enter a query in step 1, and the app sizes the chunks from your data.' }}
      measuring={suggesting}
      kept={!autoSize ? `Keeps the chunks you copied: ${fmtNum(n)} ${n === 1 ? 'chunk' : 'chunks'} of ${config.chunkLabel}, ${concurrency} at a time. Expert can change them or turn Recommended chunks back on.` : undefined}
      onExpert={() => setChunksMode('expert')}
    />
  );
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
  // Processing shows the range set in Sources as one line, instead of a second set of fields (both views).
  const rangeLine = (
    <div className="row-between">
      <div className="row-tight">
        <Text variant="body-sm-semibold">Time range</Text>
        <Text variant="body-sm-normal">{findingAllTime
          ? 'All time: still finding where the data starts. The range and the chunks below update when it is found, and Start waits for it.'
          : wantAllTime && !extentKey && allTimeWaiting ? 'All time: found once the source is chosen in Sources.'
          : earliest !== undefined && latest !== undefined && latest > earliest
          ? `${quickKey === ALL_TIME_KEY ? 'All time: ' : ''}${fmtTime(earliest, tz)} to ${endsNow ? 'now' : fmtTime(latest, tz)} (${tzLabel(tz)})`
          : 'Not set yet'}</Text>
        {findingAllTime && <Button size="sm" variant="tertiary" onClick={stopFind}>Stop</Button>}
      </div>
      <Button size="sm" variant="tertiary" onClick={() => view === 'wizard' ? goStep(0) : revealAtTop(document.querySelector('[data-section="range"]'), 16)}>Change</Button>
    </div>
  );
  const chunksSection = hist ? historyTimePanel : (
    <div className="panel stack-md">
      <SectionHead id="chunks" help="How the range is cut into chunks. Easy measures your data and picks the size, and says why; Expert sets the size, the order and Safer, Balanced or Faster yourself.">Chunks</SectionHead>
      {rangeLine}
      {easy ? easyChunks : <>{timeA}{timeB}</>}
    </div>
  );
  const processingSections = (
    <>
      {chunksSection}
      {howItRunsSection}
      {limitsSection}
      {validateSection}
      {tagsPanel}
    </>
  );
  // Partition time sits in Sources under Test query (1.3.66), where its events are. It is open for
  // day-partitioned sources, the re-partition goal, or when Test query suggests a field; else under Advanced.
  const showEventTime = view === 'form' || goalId === 'repartition' || eventTimeOn || !!srcAdvice?.coarse || !!timeSuggestion;
  const eventTimeSource = hist || collecting ? null : showEventTime ? eventTimePanel : (
    <div className="panel">
      <Collapse title="Advanced: time for each event (partition time)" headingLevel={2}>{eventTimePanel}</Collapse>
    </div>
  );
  const blockedHere = triedStep === wstep && stepBlocked(wstep);
  const wizardBody = (
    <div className="stack-lg">
      {blockedHere && (
        <div data-step-problems tabIndex={-1}>
          <StillNeeded issues={stepIssues(wstep)} steps={WIZARD} current={wstep} blocking />
        </div>
      )}
      {wstep === 0 && (hist ? historyPanel : collecting ? collectSourcePanel : <>{searchPanel}{eventTimeSource}</>)}
      {wstep === 1 && (
        <>
          {processingSections}
        </>
      )}
      {wstep === 2 && (
        <>
          {deliveryPanel}
          {targetPanel}
          {alertPanel}
          <div className="panel stack-md">
            <HelpHeading help="Everything this run will do. Change any step, then start it or save it as a schedule.">Review</HelpHeading>
            <dl className="review-list">
              {[...reviewRows].sort((a, b) => a.step - b.step).map((r) => (
                <div key={r.label} className="review-row">
                  <dt><span className={`flow-steps-n fs-${WIZARD[r.step].flow}`} aria-hidden="true">{r.step + 1}</span>{r.label}</dt>
                  <dd>{r.value}</dd>
                  <dd><Button size="sm" variant="tertiary" onClick={() => goStep(r.step)}>Change</Button></dd>
                </div>
              ))}
            </dl>
            {safeguards}
            <StillNeeded issues={setupIssues} steps={WIZARD} current={wstep} onGo={goStep} submitted={submitted} />
          </div>
        </>
      )}
    </div>
  );

  // The step's buttons: one bar pinned to the bottom of the window, below everything, so it stays in
  // view however long the step is or wherever the page is scrolled (1.3.60).
  const wizardNav = (
      <div className="wizard-nav wizard-bar" data-tour="wizard-bar" ref={barRef}>
        <div className="wizard-where">
          {wstep > 0 && <Button variant="secondary" onClick={() => goStep(wstep - 1)}>Previous</Button>}
          <Text variant="body-sm-normal" color="subtle">{stepPosition(wstep, WIZARD.length, WIZARD[wstep].title, blockedHere || submitted ? stepIssues(wstep).length : 0)}</Text>
        </div>
        <div className="row-end">
          <Button variant="secondary" onClick={() => navigate('/')}>Cancel</Button>
          {wstep < WIZARD.length - 1 ? (
            <Button variant="primary" onClick={() => goStep(wstep + 1)}>{`Next: ${WIZARD[wstep + 1].title}`}</Button>
          ) : (
            <>
              <Button variant="tertiary" leadingIcon={Bookmark} onClick={() => setTemplateOpen(true)} disabled={!queryOk}>Save as template</Button>
              {!keepCopy && <Button variant="secondary" leadingIcon={ClockOutlined} onClick={() => setScheduleOpen(true)} disabled={!queryOk}>{editing ? 'Update schedule…' : 'Schedule…'}</Button>}
              <Button id="start-run" variant="primary" leadingIcon={Play} onClick={() => onStart()} pending={starting}>{keepCopy ? 'Start copy…' : 'Start run'}</Button>
            </>
          )}
        </div>
      </div>
  );

  /** "All sections" (page header, 1.3.117): one mode for every section; shows none while they differ. */
  function modeSwitch(label: string) {
    const all = new Set(SECTION_IDS.map((id) => sectionMode(modePrefs, id)));
    return <ToggleButtonGroup aria-label={label} size="sm" selectedKeys={new Set(all.size === 1 ? [...all] : [])}
      onSelectionChange={(k) => { const m = [...k][0] as 'easy' | 'expert' | undefined; if (m) setAllSections(m); }}
      items={[{ key: 'easy', text: 'Easy' }, { key: 'expert', text: 'Expert' }]} />;
  }

  return (
    <PendingEntries.Provider value={reportPending}>
      <div className="newrun-pin" ref={pinRef} style={{ top: bannerH }}>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb>New run</Breadcrumb></Breadcrumbs></PageCrumbs>} actions={
        <div className="row-tight">
          <Text variant="body-sm-semibold" color="subtle">All sections</Text>
          {modeSwitch('All sections: Easy or Expert')}
          <HelpTip placement="bottom" label="Easy and Expert" text="Every section of New run has its own Easy | Expert switch, and the app remembers each one for you. Easy (the default) shows what most runs need and what the app chose; Expert adds every control. Switching never changes a value, and Easy lists anything Expert set (Kept from Expert) and any problem in a field it hides (Fix in Expert). This switch sets all sections at once and makes it your default; Settings lists the sections you set differently." />
          <ToggleButtonGroup aria-label="Layout" size="sm" disallowEmptySelection selectedKeys={new Set([view])}
            onSelectionChange={(k) => setView(([...k][0] as 'wizard' | 'form') ?? view)}
            items={[{ key: 'wizard', text: 'Step by step' }, { key: 'form', text: 'All on one page' }]} />
          <HelpTip placement="bottom" label="New run" text="Step by step walks through the data, the chunks, how it runs, delivery and notification, with a preview of the run that updates as you go; click any box in the preview to jump to that step. All on one page shows every setting at once. Both edit the same run. Ctrl+Enter (Cmd+Enter) starts the run." />
        </div>
      } />
      {view === 'wizard' && <div className="newrun-pin-steps stepper-fit" data-tour="steps">{wizardStepper}</div>}
      </div>
      <div className="content">
        <div className="span-12"><EngineBanner /></div>
        <PageIntro id="newrun" />
        <div className="span-12 panel stack-md">
          {view === 'form' && <div className="stepper-fit">{(
          <Stepper aria-label="Run setup">
            {WIZARD.map((w, i) => <Step key={w.title} title={w.title} subtitle={stepSub[i]} variant={stepVariant(stepDone(i), i === 0 ? !!query : i === 1 ? true : delivery !== 'direct')} />)}
          </Stepper>
          )}</div>}
          {view === 'wizard' && (
            <div className="step-head" data-tour="step-head" ref={stepHead} tabIndex={-1} aria-label={`Step ${wstep + 1} of ${WIZARD.length}: ${WIZARD[wstep].title}`}>
              <Text as="h2" variant="heading-sm">{`Step ${wstep + 1} of ${WIZARD.length}: ${WIZARD[wstep].title}`}</Text>
              <Text variant="body-sm-normal" color="subtle">{WIZARD[wstep].intro}</Text>
              {wstep > 0 && (
                <div className="step-sofar" aria-label="Chosen so far">
                  {WIZARD.slice(0, wstep).map((w, i) => (
                    <span key={w.title} className="row-tight">
                      <span className={`flow-steps-n fs-${w.flow}`} aria-hidden="true">{i + 1}</span>
                      <Text variant="body-sm-semibold">{w.title}</Text>
                      <Text variant="body-sm-normal">{stepSub[i]}</Text>
                      <Button size="sm" variant="tertiary" onClick={() => goStep(i)}>Change</Button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          {fresh && onFirst && goalPicked && !goalOpen && (
            <div className="row-between">
              <div className="row-tight">
                <Text variant="body-sm-semibold" color="subtle">Goal</Text>
                <Text variant="body-sm-normal">{goalPicked.title}</Text>
                <HelpTip label={goalPicked.title} text={goalPicked.migrate ? `${goalPicked.description} Choose where the data goes in step 3, Destinations: a Lake dataset (selected to start with), Lakehouse, Stream, a Lake cache or Search only.` : `${goalPicked.description} It chose ${DELIVERY_LABEL[goalPicked.delivery]} for delivery (step 3); you can change anything.`} />
              </div>
              <Button size="sm" variant="tertiary" onClick={() => setGoalOpen(true)}>Change</Button>
            </div>
          )}
          {fresh && onFirst && (!goalPicked || goalOpen) && (
            <>
              <div className="row">
                <WithHelp label="Start from a goal" help="Pick a common job to choose its delivery for you. You can change anything afterwards."><Text variant="body-sm-semibold" color="subtle">Start from a goal</Text></WithHelp>
              </div>
              <div data-tour="goals"><GoalTiles value={goal?.id ?? ''} startMigrating={!!initial.migrate} onChange={(t) => {
                setGoalId(t.id);
                setGoalOpen(false);
                setDeliveryOpen(false);
                setChoice(t.delivery);
                if (t.id === 'repartition') { setExportCreate(true); setEventTimeOn(true); setLakeFormat('parquet'); }
                if (t.id === 'repartition' || t.id === 'migrate' || t.id === 'copy') setWantAllTime(true);
                if (t.query && !query.trim()) setQuery(t.query);
              }} /></div>
              {goal && !goal.migrate && <DeliveryExplainer method={goal.delivery} goal={goal} />}
              <div className="row">
                <WithHelp label="Start from a template" help="Templates you saved with Save as template. Picking one fills in every setting; the range becomes the same length of time, ending now. Manage templates imports, exports and deletes them."><Text variant="body-sm-semibold" color="subtle">Start from a template</Text></WithHelp>
                {saved.slice(0, 8).map((t) => (
                  <Button key={t.id} size="sm" variant="secondary" leadingIcon={Bookmark} onClick={() => navigate('/runs/new', { replace: true, state: templateRunState(t, Math.floor(Date.now() / 1000)) })}>{t.name}</Button>
                ))}
                {!saved.length && <Text variant="body-sm-normal" color="subtle">None saved yet (Save as template is on the last step).</Text>}
                <Button size="sm" variant="tertiary" onClick={() => navigate('/templates')}>{saved.length > 8 ? `All ${saved.length} templates` : 'Manage templates'}</Button>
              </div>
            </>
          )}
          {from && <Alert appearance="info" layout="inline">{`Settings copied from "${from.name.replace(/ \(again\)$/, '')}". Change anything before starting.`}</Alert>}
        </div>

        {/* The steps and the Summary share their own grid, so the sticky Summary stops above the run preview. */}
        <div className="span-12 subgrid">
        <div className="span-8 stack-lg" ref={wizardTop}>
          {view === 'form' ? (
            <>
              <div className="section-tone fs-data stack-lg">
                <FormSection n={1} step="data" title="Sources" text={WIZARD[0].intro} />
                {hist ? historyPanel : collecting ? collectSourcePanel : searchPanel}
                {eventTimeSource}
              </div>
              <div className="section-tone fs-plan stack-lg">
                <FormSection n={2} step="plan" title="Processing" text={WIZARD[1].intro} />
                {processingSections}
              </div>
              <div className="section-tone fs-deliver stack-lg">
                <FormSection n={3} step="deliver" title="Destinations" text={WIZARD[2].intro} />
                {deliveryPanel}
                {targetPanel}
                {alertPanel}
              </div>
            </>
          ) : (
            <div className={`section-tone fs-${WIZARD[wstep].flow} stack-lg`}>{wizardBody}</div>
          )}
        </div>

        <div className="span-4 stack-lg sticky sticky-scroll" style={{ top: topH + 16, maxBlockSize: `calc(100dvh - ${topH}px - ${bottomH}px - 32px)` }}>
          {(view === 'form' || wstep === 1) && <Card>
            <Card.Header>
              <WithHelp label="Chunk plan" help="Every window the run will search, in the order chunks start."><Card.Title>Chunk plan</Card.Title></WithHelp>
              <Card.Description>{tzLabel(tz)}</Card.Description>
            </Card.Header>
            <Card.Content>
              {n > 0 && n <= maxChunks ? (
                <div className="stack-md">
                  <Text variant="metric-md">{fmtNum(n)} {n === 1 ? 'chunk' : 'chunks'}</Text>
                  <div className="plan-list">
                    {(plan.length <= 6 ? plan : [...plan.slice(0, 3), ...plan.slice(-3)]).map((c, i) => (
                      <PlanRow key={c.id} index={plan.indexOf(c) + 1} from={c.earliest} to={c.latest} tz={tz} gap={plan.length > 6 && i === 3} />
                    ))}
                  </div>
                  <Text variant="body-sm-normal" color="subtle">
                    Each window starts where the previous one ends: no gaps, no overlaps.
                  </Text>
                </div>
              ) : (
                <Text color="subtle">{n > maxChunks ? `${fmtNum(n)} chunks is over the limit of ${fmtNum(maxChunks)}.` : 'Set a time range and chunk size.'}</Text>
              )}
            </Card.Content>
          </Card>}

          <Card>
            <Card.Header>
              <WithHelp label="Summary" help="What the run will do when you choose Start, and anything that still needs fixing."><Card.Title>Summary</Card.Title></WithHelp>
            </Card.Header>
            <Card.Content>
              <div className="stack-md">
                {reviewing && <Text variant="body-sm-normal" color="subtle">Review, on the left, lists every setting with a Change button for its step.</Text>}
                {!reviewing && <dl className="summary">
                  <dt>{collecting ? 'Collector runs' : 'Searches'}</dt>
                  <dd>{timeOk ? `${fmtNum(n)} × ${config.chunkLabel}, ${concurrency} at a time` : '—'}</dd>
                  <dt>Destination</dt>
                  <dd>{destinationText(config)}</dd>
                  {!collecting && <><dt>Fields</dt>
                  <dd>{projected ? `${fmtNum(projected.length)}: ${projected.slice(0, 4).join(', ')}${projected.length > 4 ? '…' : ''}` : 'All fields'}</dd></>}
                  <dt>Runs on</dt>
                  <dd>Cribl (server-side), with the app&apos;s approved permissions. You can close the app.</dd>
                  <dt>Estimate</dt>
                  <dd>
                    {collecting ? 'Reported by each Collector run' : costLine
                      ? `${costLine.charAt(0).toUpperCase()}${costLine.slice(1)}`
                      : estimateMs !== undefined
                        ? `At least ${fmtDuration(estimateMs)}, from the test search`
                        : 'Run Test query for an estimate'}
                  </dd>
                  {advice.some((a) => a.action) && (
                    <>
                      <dt>Recommended</dt>
                      <dd>{advice.filter((a) => a.action).map((a) => `${a.action!.label}${keptAdvice.has(a.id) ? ' (you kept your choice)' : ''}`).join('; ')}. See Delivery for why.</dd>
                    </>
                  )}
                  {config.alert && (<><dt>Alert</dt><dd>{`${alertWhenText(config.alert, !!config.lake)}, ${config.alert.notify?.length ? `in the app and to ${config.alert.notify.map(describeTarget).join(', ')}` : 'in the app'}`}</dd></>)}
                </dl>}
                {!reviewing && safeguards}
                {!reviewing && <StillNeeded issues={setupIssues} steps={WIZARD} current={view === 'wizard' ? wstep : undefined} onGo={view === 'wizard' ? goStep : undefined} submitted={submitted} />}
                {view === 'form' && (
                <div className="row-end">
                  <Button variant="secondary" onClick={() => navigate('/')}>Cancel</Button>
                  <Button variant="tertiary" leadingIcon={Bookmark} onClick={() => setTemplateOpen(true)} disabled={!queryOk}>Save as template</Button>
              {!keepCopy && <Button variant="secondary" leadingIcon={ClockOutlined} onClick={() => setScheduleOpen(true)} disabled={!queryOk}>{editing ? 'Update schedule…' : 'Schedule…'}</Button>}
                  <Button id="start-run" variant="primary" leadingIcon={Play} onClick={() => onStart()} pending={starting}>{keepCopy ? 'Start copy…' : 'Start run'}</Button>
                </div>
                )}
                {timeOk && !collecting && (
                  <div><Button size="sm" variant="tertiary" onClick={() => setQueriesOpen(true)}>{`Show the query each chunk runs (${fmtNum(n)})`}</Button></div>
                )}
                <ChunkQueriesDrawer isOpen={queriesOpen} onClose={() => setQueriesOpen(false)} config={config} runId={runIdPreview} chunks={plan} tz={tz} />
                <Modal
                  isOpen={!!approve}
                  size="lg"
                  title={approval.length ? 'Approve this run' : approve?.splitParts ? `Start ${parts?.length} runs?` : 'Start this run?'}
                  onIsOpenChange={(o) => !o && setApprove(undefined)}
                  onClose={() => setApprove(undefined)}
                  footer={
                    <Modal.FooterActions>
                      <Button variant="secondary" onClick={() => setApprove(undefined)}>Cancel</Button>
                      {approval.length ? (
                        <Button variant="primary" disabled={approve?.typed.trim() !== config.name} pending={starting}
                          onClick={() => void currentUser().then((by) => { setApprove(undefined); return doStart(by); })}>Approve and start</Button>
                      ) : (
                        <Button variant="primary" pending={starting} onClick={() => { setApprove(undefined); void doStart(); }}>
                          {approve?.splitParts ? 'Start runs' : 'Start run'}
                        </Button>
                      )}
                    </Modal.FooterActions>
                  }
                >
                  <div className="stack-md">
                    {approval.length > 0 && (
                      <Alert appearance="warning" layout="inline" title="This run is over the approval thresholds">
                        <ul className="tight-list">{approval.map((a) => <li key={a}>{a}</li>)}</ul>
                      </Alert>
                    )}
                    {approve?.lines.map((l, i) => <Text key={i} variant="body-sm-normal">{l}</Text>)}
                    {approve && <StreamChangesList plans={approve.changes} runId={runIdPreview} placeholder={approve.splitParts ? '<each part>' : undefined} />}
                    {approve && approve.changes.length > 0 && (
                      <Alert appearance="info" layout="inline" title="After you start: your turn in Stream">
                        <div className="stack-sm">
                          {[...new Map(approve.changes.map((c) => [c.group, c])).values()].map((c) => (
                            <StreamSteps key={c.group} group={c.group} variant="preview" runName={config.name} files={[...new Set(approve.changes.filter((x) => x.group === c.group).flatMap((x) => x.commitFiles))]} />
                          ))}
                          <Text variant="body-sm-normal" color="subtle">{approve.changes.every((c) => c.route.reusable)
                            ? 'Reusable Route: you commit and deploy only the first time. If it is already in place, the run starts at once with nothing to commit, and it stays for later runs (nothing to clean up).'
                            : approve.changes.some((c) => c.route.reusable)
                              ? 'The reusable Routes need this only the first time and stay for later runs. For each Route just for this run, the app takes it out when the run ends and you commit and deploy once more to make that cleanup live. The run page shows the steps.'
                              : 'A Route just for this run: when the run ends the app takes out what it added, and you commit and deploy once more to make that cleanup live (two commits and deploys in all). The run page shows the steps both times.'}</Text>
                        </div>
                      </Alert>
                    )}
                    {approval.length > 0 && (
                      <>
                        <div className="row-tight">
                          <Text variant="body-md-semibold">{`Type the run name to approve: ${config.name}`}</Text>
                          <Tooltip title="Copy the run name">
                            <IconButton icon={CopyOutlined} aria-label="Copy the run name" size="sm" variant="tertiary"
                              onClick={() => void writeClipboard(config.name).then(() => Toast.success('Run name copied. Paste it below to approve.'), (e) => Toast.error(`Could not copy: ${errMsg(e)}`))} />
                          </Tooltip>
                        </div>
                        <TextField label="Run name" value={approve?.typed ?? ''} onChange={(v) => setApprove((a) => (a ? { ...a, typed: v } : a))} />
                        <Text variant="body-sm-normal" color="subtle">Your name, the time and these reasons are saved with the run and shown in its report.</Text>
                      </>
                    )}
                  </div>
                </Modal>
                <CopyModal
                  isOpen={copyOpen}
                  onClose={() => setCopyOpen(false)}
                  config={config}
                  settings={settings}
                  blockers={engineBlockers}
                  firstEvent={extentNow?.x && !extentNow.x.empty ? extentNow.x.first : undefined}
                  onSaved={() => { setCopyOpen(false); navigate('/copies'); }}
                />
                <SaveTemplateModal isOpen={templateOpen} config={config} onClose={() => setTemplateOpen(false)} />
                <ScheduleModal
                  isOpen={scheduleOpen}
                  onClose={() => setScheduleOpen(false)}
                  config={config}
                  settings={settings}
                  blockers={engineBlockers}
                  existing={editing}
                  onSaved={() => { setScheduleOpen(false); navigate('/schedules'); }}
                />
                <Text variant="body-sm-normal" color="subtle">{view === 'form' || wstep === WIZARD.length - 1 ? 'Press Ctrl+Enter (⌘+Enter on Mac) to start.' : 'Start is on the last step, Destinations.'}</Text>
              </div>
            </Card.Content>
          </Card>
        </div>
        </div>

        {/* The run preview, under the step: it matters most once the run starts. */}
        <div className="span-12 panel">
          {view === 'wizard' ? (
            <div data-tour="preview"><DraftPreview config={config} eventsPerChunk={perChunkNow} selected={WIZARD[wstep].flow} onSelect={onPreviewSelect} pending={previewPending} /></div>
          ) : (
            <Collapse title="Preview how this run moves the data" headingLevel={2}>
              <DraftPreview config={config} eventsPerChunk={perChunkNow} />
            </Collapse>
          )}
        </div>
      </div>
      {view === 'wizard' && wizardNav}
    </PendingEntries.Provider>
  );
}
