// 1.3.134: export and import the app's whole setup as one JSON file (Settings > Setup file): Settings,
// run templates, schedules and continuous copies, and the benchmark Search library. No runs, no events,
// and no sign-ins (the app stores none; connections live in Cribl's Dataset Providers). An import never
// overwrites: templates, schedules and library searches get new ids, schedules and copies come in
// turned off with their history cleared (nothing starts until someone turns one on), and Settings are
// applied only when the person importing asks for it.
import type { CopySpec } from '../schedule/copies.js';
import { newScheduleId, type Schedule } from '../schedule/schedules.js';
import { exportTemplates, parseTemplateFile, type RunTemplate } from '../schedule/templates.js';
import type { LibSearch } from '../bench/benchmark.js';
import { validateLibSearch } from '../bench/benchmark.js';
import type { Settings } from '../types.js';
import { scanConfig, type Finding } from './secrets.js';

export const SETUP_KIND = 'chunker-setup';
export const SETUP_FILE_VERSION = 1;
const MAX_SCHEDULES = 200;
const MAX_LIBRARY = 500;

/** Values Cribl reports, which the app keeps current itself: never carried to another workspace. */
const READ_ONLY_SETTINGS = ['criblHistoryMaxJobs', 'criblHistoryTtl', 'engine'] as const;

export interface SetupFile {
  kind: typeof SETUP_KIND;
  v: number;
  exportedAt: string;
  settings?: Partial<Settings>;
  templates: RunTemplate[];
  schedules: Schedule[];
  library: LibSearch[];
}

export interface SetupParts {
  settings?: Settings;
  templates: RunTemplate[];
  schedules: Schedule[];
  library: LibSearch[];
}

/** A schedule as it travels: what to run and when, without its runs, marks and errors. */
function portableSchedule(s: Schedule): Schedule {
  const { lastAt: _a, lastRunId: _r, lastGood: _g, lastError: _e, nextAt: _n, ...rest } = s;
  return { ...rest, runIds: [], ...(s.copy ? { copy: portableCopy(s.copy) } : {}) };
}

function portableCopy(c: CopySpec): CopySpec {
  const { runId: _r, behindWindows: _b, behindAlertedAt: _t, ...rest } = c;
  return { ...rest, copiedUntil: c.startedFrom, history: [] };
}

export function exportSetup(p: SetupParts, now: number): SetupFile {
  const settings: Partial<Settings> | undefined = p.settings ? { ...p.settings } : undefined;
  if (settings) for (const k of READ_ONLY_SETTINGS) delete settings[k];
  return {
    kind: SETUP_KIND,
    v: SETUP_FILE_VERSION,
    exportedAt: new Date(now).toISOString(),
    ...(settings ? { settings } : {}),
    templates: exportTemplates(p.templates, now).templates,
    schedules: p.schedules.map(portableSchedule),
    library: p.library,
  };
}

/** What a file would add, for the import's review, and anything in it worth checking before sharing. */
export interface SetupImport {
  settings?: Partial<Settings>;
  templates: RunTemplate[];
  schedules: Schedule[];
  library: LibSearch[];
  problems: string[];
  /** Possible secrets or personal data in extra fields, tags and URLs (shared/app/secrets.ts). */
  findings: Finding[];
}

export function parseSetupFile(text: string, now: number, taken: { libraryIds?: Iterable<string> } = {}): SetupImport {
  const empty: SetupImport = { templates: [], schedules: [], library: [], problems: [], findings: [] };
  let doc: Partial<SetupFile>;
  try {
    doc = JSON.parse(text) as Partial<SetupFile>;
  } catch {
    return { ...empty, problems: ['The file is not JSON.'] };
  }
  if (doc?.kind !== SETUP_KIND) return { ...empty, problems: ['This isn\'t a Chunker setup file (Settings > Setup file > Export makes one). Templates files import on the Templates page.'] };
  if (typeof doc.v === 'number' && doc.v > SETUP_FILE_VERSION) return { ...empty, problems: [`The file is from a newer version of the app (format ${doc.v}). Upgrade the app to import it.`] };
  const problems: string[] = [];

  const t = Array.isArray(doc.templates) && doc.templates.length ? parseTemplateFile(JSON.stringify({ kind: 'chunker-templates', v: 1, templates: doc.templates }), now) : { templates: [], problems: [] };
  problems.push(...t.problems.filter((p) => !/No templates found/.test(p)));

  const schedules: Schedule[] = [];
  (Array.isArray(doc.schedules) ? doc.schedules : []).slice(0, MAX_SCHEDULES).forEach((raw, i) => {
    const s = raw as Partial<Schedule>;
    if (!s || typeof s !== 'object' || typeof s.name !== 'string' || !s.config || typeof s.config.query !== 'string' || (s.mode !== 'once' && s.mode !== 'repeat') || typeof s.startAt !== 'number') {
      problems.push(`Schedule ${i + 1}: not a schedule (needs a name, a mode, a start and a run).`);
      return;
    }
    schedules.push({ ...portableSchedule(s as Schedule), id: newScheduleId(now + i), enabled: false, createdAt: now, updatedAt: now, createdBy: undefined });
  });
  if (Array.isArray(doc.schedules) && doc.schedules.length > MAX_SCHEDULES) problems.push(`Only the first ${MAX_SCHEDULES} schedules were read.`);

  const used = new Set(taken.libraryIds ?? []);
  const library: LibSearch[] = [];
  (Array.isArray(doc.library) ? doc.library : []).slice(0, MAX_LIBRARY).forEach((raw, i) => {
    const l = raw as LibSearch;
    const bad = l && typeof l === 'object' ? validateLibSearch(l) : ['not a search'];
    if (bad.length) {
      problems.push(`Library search ${i + 1}: ${bad.join(' ')}`);
      return;
    }
    let id = l.id;
    for (let n = 2; used.has(id); n++) id = `${l.id}_${n}`;
    used.add(id);
    library.push({ ...l, id, createdAt: now, updatedAt: now, createdBy: undefined });
  });

  let settings: Partial<Settings> | undefined;
  if (doc.settings && typeof doc.settings === 'object') {
    settings = { ...doc.settings };
    for (const k of READ_ONLY_SETTINGS) delete settings[k];
  }

  const findings = [...t.templates.map((x) => x.config), ...schedules.map((x) => x.config)].flatMap((c) => scanConfig({ extraFields: c.extraFields ?? [], tags: c.tags, send: c.send, alert: c.alert, lake: c.lake }));
  return { settings, templates: t.templates, schedules, library, problems, findings };
}

/** One line per part, for the review before importing. */
export function describeImport(x: SetupImport, applySettings: boolean): string[] {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return [
    x.templates.length ? `${n(x.templates.length, 'template', 'templates')} added as new ones.` : '',
    x.schedules.length ? `${n(x.schedules.length, 'schedule or copy', 'schedules and copies')} added turned off, with no history: nothing starts until someone turns one on.` : '',
    x.library.length ? `${n(x.library.length, 'search', 'searches')} added to the benchmark Search library.` : '',
    x.settings ? (applySettings ? 'Settings replaced with the file\'s, for everyone using the app.' : 'Settings in the file are left out.') : '',
  ].filter(Boolean);
}
