// Easy or Expert, per section of New run (1.3.117). Easy shows what most runs need; Expert adds every
// control. Each section remembers its own choice per user (UserPrefs.sectionModes); a section the user
// never switched follows the default (UserPrefs.mode, Easy unless changed). Pure: New run, Settings,
// Help and the tests read this catalog, so they never disagree about what a switch does.
//
// Two rules hold everywhere:
//  - Easy never hides a choice: a value Expert set that isn't the default is listed in Easy as
//    "Kept from Expert" (easyLines).
//  - Easy never hides a problem: a section shows its own errors in Easy, and one that is about an
//    Expert-only field says so with "Fix in Expert".
import type { UserPrefs } from '../store.js';
import { DEFAULT_TAG_FIELD } from '../plan/tags.js';
import type { RunConfig } from '../types.js';
import { numText } from '../text.js';

export type Mode = 'easy' | 'expert';

export type SectionId =
  | 'search' | 'range' | 'eventTime' | 'connection' | 'collectSource' | 'breaking' | 'collectorGuide' | 'history'
  | 'chunks' | 'howItRuns' | 'limits' | 'validate' | 'tags'
  | 'delivery' | 'target' | 'collectTarget' | 'notify'
  // 1.3.134: dialogs outside New run, with the same switch.
  | 'copy' | 'schedule' | 'benchmark'
  // 1.3.153: a dataset's Settings tab.
  | 'datasetSettings';

export interface Section {
  id: SectionId;
  /** New run's step: 0 Sources, 1 Processing, 2 Destinations; 3 is a dialog outside New run (1.3.134). */
  step: 0 | 1 | 2 | 3;
  title: string;
  /** What Easy shows. */
  easy: string;
  /** What Expert adds. */
  expert: string;
}

export const SECTIONS: readonly Section[] = [
  { id: 'search', step: 0, title: 'Search', easy: 'Datasets, the query, Test query and its results, and the run name as a line with Rename.', expert: 'Simple or KQL, the API limit, Test over, events to read, Fields and every query tip.' },
  { id: 'range', step: 0, title: 'Time range', easy: 'The picker with Quick and Relative, the quick buttons, and Copy and Paste.', expert: 'The Date range and Around tabs.' },
  { id: 'eventTime', step: 0, title: 'Time for each event', easy: 'One line: the time each event already has, or the field Test query suggests with Use.', expert: 'The whole panel: field, unit, Check event time.' },
  { id: 'connection', step: 0, title: 'Connection', easy: 'The connection steps (Splunk or another tool).', expert: 'How the app reads the tool: one search or paged, and its own datasets.' },
  { id: 'collectSource', step: 0, title: 'Where the Collector reads', easy: 'Worker Group, the kind of source and the dataset, Collector or bucket and path.', expert: 'Region, the role to assume and its External ID (shown in Easy when set or needed).' },
  { id: 'breaking', step: 0, title: 'Event breaking', easy: 'The recommended ruleset, picked or made for you, with a sample checked over the first chunk.', expert: 'Check a sample, ruleset picker, Make a JSON Array ruleset, Make a ruleset for large events, Copy a ruleset, Keep each file whole, sample window, Ignore event time, Debug log, Test with the new ruleset.' },
  { id: 'collectorGuide', step: 0, title: 'Collector setup', easy: 'Each check\'s status, and Check access.', expert: 'The Workers\' ARN, the policies and Copy.' },
  { id: 'history', step: 0, title: 'Searches to read back', easy: 'The list of searches.', expert: 'Its extra columns.' },
  { id: 'chunks', step: 1, title: 'Chunks', easy: 'The recommended chunks, measured from your data, with what was chosen and why.', expert: 'Chunk size and unit, Safer, Balanced or Faster, sizing by events, order and the options table.' },
  { id: 'howItRuns', step: 1, title: 'How it runs', easy: 'One line: how many at a time, tuning, and when it starts.', expert: 'Parallel searches, Auto or Manual, when to start, pacing and the safeguards.' },
  { id: 'limits', step: 1, title: 'Limits and retries', easy: 'One line: retries, timeout and the row limit.', expert: 'Every limit, retry and timeout, the smallest chunk a split makes, results per search (Usage Group) and the most events per export chunk for this run.' },
  { id: 'validate', step: 1, title: 'Validate', easy: 'Verify counts, and one sentence on how the run is checked.', expert: 'The late recount, and the Lake arrival check with its wait.' },
  { id: 'tags', step: 1, title: 'Event tags', easy: 'Tag every event with this run.', expert: 'The field name and your own tags.' },
  { id: 'delivery', step: 2, title: 'Delivery', easy: 'The delivery methods and short advice.', expert: 'What each method does, and the full recommendation.' },
  { id: 'target', step: 2, title: 'Where it goes', easy: 'The dataset (existing or new) or the Stream group and Destinations, with the defaults as one line.', expert: 'Retention, format, Lake version, name suffix, tag, Event ID, tee, Pipeline, Route reuse and cleanup, engine size.' },
  { id: 'collectTarget', step: 2, title: 'Stream Replay Destination', easy: 'Where it lands, the dataset, the detected datatype and Try a short window first.', expert: 'Datatype picker, retention, format, engine, Destination, Pipeline, capacity and the tried window.' },
  { id: 'notify', step: 2, title: 'Notify', easy: 'Tell me when it finishes or fails, and where.', expert: 'Every alert event, digests, stage messages and the alert limit.' },
  { id: 'copy', step: 3, title: 'Keep a copy', easy: 'The name, how often, and where to start: the defaults for everything else, as one line.', expert: 'Wait for late data, catch-up windows, the behind alert and the late recount.' },
  { id: 'schedule', step: 3, title: 'Schedule', easy: 'Once or repeating, when, and how often.', expert: 'Wait for late data, the random delay and the end date.' },
  { id: 'datasetSettings', step: 3, title: 'Dataset settings', easy: 'Description, location, path filters and datatypes, partitioning, storage classes, Duplicate as… and Put back.', expert: 'Switching this dataset between Search v1 and v2 in place, the executor, acceleration and scan mode, the Event Breaker buffer timeout, tags and the JSON editor.' },
  { id: 'benchmark', step: 3, title: 'New benchmark', easy: 'The source, the time range, where to copy and the recommended searches.', expert: 'The picked fields, N, repeats, the timeout per search, engine and format choices.' },
];

export const SECTION_IDS = SECTIONS.map((s) => s.id);
/** New run's own sections (its "All sections" switch). */
export const NEW_RUN_SECTION_IDS = SECTIONS.filter((s) => s.step < 3).map((s) => s.id);
export const sectionOf = (id: SectionId): Section => SECTIONS.find((s) => s.id === id)!;

type Prefs = Pick<UserPrefs, 'mode' | 'sectionModes'>;

/** A section's mode: its own choice, else the default (UserPrefs.mode), else Easy. */
export function sectionMode(prefs: Prefs | undefined, id: SectionId): Mode {
  return prefs?.sectionModes?.[id] ?? prefs?.mode ?? 'easy';
}

/** Saving one section's choice: dropped when it equals the default, so the default can still move it. */
export function withSectionMode<P extends Prefs>(prefs: P, id: SectionId, mode: Mode): P {
  const next = { ...prefs.sectionModes };
  if (mode === (prefs.mode ?? 'easy')) delete next[id];
  else next[id] = mode;
  const out: Prefs = { ...prefs, sectionModes: next };
  if (!Object.keys(next).length) delete out.sectionModes;
  return out as P;
}

/** "All sections": the default changes and every section follows it again. */
export function withAllSections<P extends Prefs>(prefs: P, mode: Mode): P {
  const out = { ...prefs, mode };
  delete out.sectionModes;
  return out;
}

/** Sections set differently from the default (Settings lists them, with Reset). */
export function sectionsSetApart(prefs: Prefs | undefined): Array<{ section: Section; mode: Mode }> {
  return SECTIONS.flatMap((s) => {
    const m = prefs?.sectionModes?.[s.id];
    return m && m !== (prefs?.mode ?? 'easy') ? [{ section: s, mode: m }] : [];
  });
}

/** One mode for the whole step when every switch on it agrees, else 'mixed'. */
export function stepMode(prefs: Prefs | undefined, step: 0 | 1 | 2, ids: readonly SectionId[] = SECTION_IDS): Mode | 'mixed' {
  const modes = new Set(SECTIONS.filter((s) => s.step === step && ids.includes(s.id)).map((s) => sectionMode(prefs, s.id)));
  return modes.size === 1 ? [...modes][0]! : 'mixed';
}

/** What New run would set with nothing changed (from Settings). */
export interface SectionDefaults {
  retries: number;
  jobTimeoutMinutes: number;
  rowLimit: number;
  /** New run's own starting values (shared/app/flow.ts DEFAULT_STALL_MINUTES, DEFAULT_LAUNCH_GAP_SECONDS). */
  stallMinutes?: number;
  launchGapSeconds?: number;
  /** One chunk at a time is the default for exports (Settings, Export pacing). */
  waitForEach?: boolean;
}

/**
 * Easy's "Kept from Expert" lines for one section: every value Easy doesn't show that differs from what
 * a new run would have, so switching to Easy never hides a choice (and never changes one).
 */
export function easyLines(id: SectionId, cfg: Partial<RunConfig>, d: SectionDefaults): string[] {
  const out: string[] = [];
  const add = (on: unknown, text: string) => { if (on) out.push(text); };
  switch (id) {
    case 'limits':
      add(cfg.retries !== undefined && cfg.retries !== d.retries, `${cfg.retries} ${cfg.retries === 1 ? 'retry' : 'retries'} per chunk`);
      add(cfg.jobTimeoutMinutes !== undefined && cfg.jobTimeoutMinutes !== d.jobTimeoutMinutes, `timeout ${cfg.jobTimeoutMinutes} minutes`);
      add(cfg.rowLimit !== undefined && cfg.rowLimit !== d.rowLimit, `row limit ${numText(cfg.rowLimit)}`);
      add(cfg.autoSplit === false, 'chunks at the row limit are not split');
      add(cfg.minChunkSeconds !== undefined && cfg.minChunkSeconds !== 60, `splits stop at ${cfg.minChunkSeconds} s chunks`);
      add((cfg.stallMinutes ?? 0) !== (d.stallMinutes ?? 0), (cfg.stallMinutes ?? 0) > 0 ? `restart after ${cfg.stallMinutes} minutes without progress` : 'no restart when a chunk stops moving');
      add(cfg.maxResults, `results per search raised to ${numText(cfg.maxResults)}`);
      break;
    case 'howItRuns':
      add(cfg.control === 'manual', 'Manual: the run keeps its speed');
      add(!!cfg.waitForEach !== !!d.waitForEach, cfg.waitForEach ? `one at a time, ${cfg.pauseSeconds ?? 0} s pause after each` : 'several at a time');
      add((cfg.launchGapSeconds ?? 0) !== (d.launchGapSeconds ?? 0), `${cfg.launchGapSeconds ?? 0} s between launches`);
      add(cfg.noSharing, 'doesn\'t make room for other searches');
      add(cfg.sharingMode, `search sharing for this run: ${cfg.sharingMode === 'advise' ? 'tell me only' : cfg.sharingMode === 'ask' ? 'ask first' : 'slow down by itself'}`);
      add(cfg.streamPressure === false, 'doesn\'t slow down when Stream backs up');
      break;
    case 'validate':
      add((cfg.lateRecountMinutes ?? 0) > 0, `late data recounted after ${cfg.lateRecountMinutes} minutes`);
      add(cfg.lakeArrivalCheck === false, 'Lake arrival not checked');
      add(cfg.lakeArrivalWaitSeconds !== undefined, `Lake arrival checked after ${Math.round((cfg.lakeArrivalWaitSeconds ?? 0) / 60)} minutes`);
      break;
    case 'tags':
      add(cfg.tags && cfg.tags.field !== DEFAULT_TAG_FIELD, `tags in ${cfg.tags?.field}`);
      add(cfg.tags && cfg.tags.templates.length > 1, `${cfg.tags?.templates.length} tags`);
      break;
    case 'notify':
      add(cfg.alert?.progressEveryJobs || cfg.alert?.progressEveryMinutes, 'progress digests');
      add(cfg.alert?.limit, `at most ${cfg.alert?.limit?.count} alerts in ${cfg.alert?.limit?.minutes} minutes`);
      add(cfg.stageMessages, 'a message at each stage');
      break;
    case 'target': {
      const x = cfg.export;
      add(x?.create?.retentionDays !== undefined && x.create.retentionDays !== 30, `retention ${x?.create?.retentionDays} days`);
      add(x?.create && x.create.suffix === false, 'dataset name used exactly as typed');
      add(x && x.tag === false, 'events not tagged');
      add(x && x.tee === false, 'tee off');
      add(cfg.send?.routing?.pipeline, `Pipeline ${cfg.send?.routing?.pipeline}`);
      add(cfg.send?.routing && cfg.send.routing.reuse === false, 'a Route of its own for this run');
      add(cfg.send?.routing?.mode === 'manual', 'you set up Stream yourself (the app changes nothing there)');
      add(cfg.send?.routing?.reuse !== false && cfg.send?.routing?.reuseCleanup && cfg.send.routing.reuseCleanup !== 'keep', `the shared Route is ${cfg.send?.routing?.reuseCleanup === 'remove' ? 'removed' : 'disabled'} after the run`);
      break;
    }
    case 'collectTarget': {
      const c = cfg.collect;
      add(c?.pipeline, `Pipeline ${c?.pipeline}`);
      add(c?.land?.create?.retentionDays !== undefined && c.land.create.retentionDays !== 30, `retention ${c?.land?.create?.retentionDays} days`);
      add(c?.land?.kind === 'lake' && c.land.create?.format === 'parquet', 'Parquet');
      add(c?.trial?.seconds !== undefined && c.trial.seconds !== 900, c?.trial?.seconds ? `tried window ${Math.round(c.trial.seconds / 60)} minutes` : 'tried window: the first chunk');
      break;
    }
    default:
      break;
  }
  return out;
}
