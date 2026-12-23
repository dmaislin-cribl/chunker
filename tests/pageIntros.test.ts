// 1.3.89: every main page opens with an intro: its value, the job without Chunker, what Chunker does.
import { describe, expect, it } from 'vitest';
import { PAGE_INTROS, type IntroId } from '../src/lib/pageIntros.ts';

import Runs from '../src/pages/RunsPage.tsx?raw';
import Schedules from '../src/pages/SchedulesPage.tsx?raw';
import Copies from '../src/pages/CopiesPage.tsx?raw';
import Benchmarks from '../src/pages/BenchmarksPage.tsx?raw';
import Explore from '../src/pages/ExplorePage.tsx?raw';
import Jobs from '../src/pages/JobsPage.tsx?raw';
import Logs from '../src/pages/LogsPage.tsx?raw';
import Cleanup from '../src/pages/CleanupPage.tsx?raw';
import StreamMap from '../src/pages/StreamMapPage.tsx?raw';
import Health from '../src/pages/HealthPage.tsx?raw';
import Settings from '../src/pages/SettingsPage.tsx?raw';
import Templates from '../src/pages/TemplatesPage.tsx?raw';
import Archive from '../src/pages/ArchivePage.tsx?raw';
import Docs from '../src/pages/DocsPage.tsx?raw';
import Viz from '../src/pages/VizPage.tsx?raw';
import Arcade from '../src/pages/ArcadePage.tsx?raw';
import BenchLibrary from '../src/pages/BenchLibraryPage.tsx?raw';
import ArcadeHome from '../src/pages/ArcadeHomePage.tsx?raw';
import CompareRuns from '../src/pages/CompareRunsPage.tsx?raw';
import NewBenchmark from '../src/pages/NewBenchmarkPage.tsx?raw';
import DatasetSummary from '../src/pages/DatasetSummaryPage.tsx?raw';
import Accelerate from '../src/pages/AccelerationPage.tsx?raw';
import DatasetSettings from '../src/pages/dataset/SettingsTab.tsx?raw';
// 1.3.134: New run's markup is split; its intro is in the wizard shell.
const NewRun = Object.values(import.meta.glob('../src/pages/newRun/wizard.tsx', { query: '?raw', import: 'default', eager: true }))[0] as string;

const PAGES: Record<IntroId, string> = {
  runs: Runs, newrun: NewRun, schedules: Schedules, copies: Copies, benchmarks: Benchmarks, datasets: Explore, jobs: Jobs,
  logs: Logs, cleanup: Cleanup, stream: StreamMap, health: Health, settings: Settings, templates: Templates, archive: Archive, help: Docs, viz: Viz, arcade: Arcade, benchLibrary: BenchLibrary, arcadeHome: ArcadeHome, compareRuns: CompareRuns, newBenchmark: NewBenchmark, datasetSummary: DatasetSummary, accelerate: Accelerate, datasetSettings: DatasetSettings,
};

describe('page intros', () => {
  for (const [id, intro] of Object.entries(PAGE_INTROS) as [IntroId, (typeof PAGE_INTROS)[IntroId]][]) {
    it(`${id} is complete and shown on its page`, () => {
      for (const k of ['title', 'value', 'without', 'with'] as const) expect(intro[k].trim().length, `${id}.${k}`).toBeGreaterThan(20);
      expect(PAGES[id]).toContain(`<PageIntro id="${id}" />`);
      const all = Object.values(intro).join(' ');
      expect(all).not.toMatch(/\bBilly\b|SPL ?V?2/i);
      expect(all).not.toMatch(/\bCopies page\b/);
    });
  }
  it('names the copy page Continuous Copy', () => {
    expect(PAGE_INTROS.copies.value).toContain('Continuous Copy');
  });
});
