// Easy and Expert per section of New run (1.3.117): every section in the catalog has its own switch in
// the source, modes resolve per section then the default, Reset drops the saved choices, and Easy lists
// what Expert set.
import { describe, expect, it } from 'vitest';
import { SECTIONS, SECTION_IDS, easyLines, sectionMode, sectionsSetApart, stepMode, withAllSections, withSectionMode } from '../shared/app/sectionModes.ts';
import type { UserPrefs } from '../shared/store.ts';

const pages = import.meta.glob('../src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const src = Object.values(pages).join('\n');
type Prefs = Pick<UserPrefs, 'mode' | 'sectionModes'>;
const D = { retries: 2, jobTimeoutMinutes: 60, rowLimit: 50_000 };

describe('section modes', () => {
  it('gives every section in the catalog a SectionHead and reads its own mode', () => {
    for (const id of SECTION_IDS) {
      // 1.3.134: dialogs outside New run (step 3) carry the switch alone.
      if (SECTIONS.find((s) => s.id === id)!.step === 3) {
        expect(src, `ModeSwitch for ${id}`).toContain(`ModeSwitch id="${id}"`);
        expect(src, `useSectionMode('${id}')`).toContain(`useSectionMode('${id}')`);
        continue;
      }
      expect(src, `SectionHead for ${id}`).toMatch(new RegExp(`SectionHead id=(?:"${id}"|\\{[^}]*'${id}'[^}]*\\})`));
      expect(src, `useSectionMode('${id}')`).toContain(`useSectionMode('${id}')`);
    }
  });

  it('every step has sections, each with Easy and Expert text', () => {
    for (const step of [0, 1, 2] as const) expect(SECTIONS.some((s) => s.step === step)).toBe(true);
    for (const s of SECTIONS) {
      expect(s.easy.length).toBeGreaterThan(10);
      expect(s.expert.length).toBeGreaterThan(5);
    }
  });

  it('resolves a section: its own choice, then the default, then Easy', () => {
    expect(sectionMode(undefined, 'search')).toBe('easy');
    expect(sectionMode({ mode: 'expert' }, 'search')).toBe('expert');
    const p = withSectionMode<Prefs>({ mode: 'expert' }, 'range', 'easy');
    expect(sectionMode(p, 'range')).toBe('easy');
    expect(sectionMode(p, 'search')).toBe('expert');
    // A choice equal to the default isn't kept, so the default still moves it.
    expect(withSectionMode(p, 'range', 'expert').sectionModes).toBeUndefined();
    expect(stepMode(p, 0)).toBe('mixed');
    expect(stepMode(p, 1)).toBe('expert');
  });

  it('All sections and Reset drop the saved choices', () => {
    const p = withSectionMode(withSectionMode<Prefs>({}, 'breaking', 'expert'), 'eventTime', 'expert');
    expect(sectionsSetApart(p).map((x) => x.section.id)).toEqual(['eventTime', 'breaking']);
    const all = withAllSections(p, 'easy');
    expect(all.sectionModes).toBeUndefined();
    expect(sectionsSetApart(all)).toEqual([]);
  });

  it('lists in Easy what Expert set, and nothing when it is all defaults', () => {
    expect(easyLines('limits', { retries: 2, jobTimeoutMinutes: 60, rowLimit: 50_000 }, D)).toEqual([]);
    expect(easyLines('limits', { retries: 5 }, D)).toEqual(['5 retries per chunk']);
    expect(easyLines('validate', { lakeArrivalCheck: false }, D)).toEqual(['Lake arrival not checked']);
  });

  it('Easy in the Sources sections keeps Expert choices visible', () => {
    // Each Sources component that hides controls in Easy lists them or shows them once set.
    for (const [file, marker] of [
      ['src/components/newrun/EventBreakers.tsx', 'KeptFromExpert'],
      ['src/components/newrun/EventTimePanel.tsx', 'KeptFromExpert'],
      ['src/components/SplunkPanel.tsx', 'KeptFromExpert'],
      ['src/pages/newRun/sources.tsx', "searchMode === 'easy' && <KeptFromExpert"],
      ['src/components/newrun/CollectPanel.tsx', "sourceMode === 'expert' || !!s.region"],
    ] as const) expect(pages[`../${file}`] ?? '', file).toContain(marker);
    // The time picker keeps every tab where there is no mode (Benchmarks, Dataset pages).
    expect(pages['../src/components/TimeRangePicker.tsx']).toMatch(/const easy = p\.mode === 'easy'/);
  });
});

import { datasetIdFromName } from '../shared/sources/datasets.ts';
describe('1.3.133 dataset IDs from the run name', () => {
  it('makes a valid ID', () => {
    expect(datasetIdFromName('Firewall backfill (May)')).toBe('firewall_backfill_may');
    expect(datasetIdFromName('2026 copy')).toBe('run_2026_copy');
    expect(datasetIdFromName('Export_to_a_Lake_dataset_okta_auth_202612212202')).toBe('export_to_a_lake_dataset_okta_auth');
    expect(datasetIdFromName('  ')).toBe('');
    expect(datasetIdFromName('x'.repeat(80))).toHaveLength(48);
  });
  it('lists a changed smallest split in Easy', () => {
    expect(easyLines('limits', { minChunkSeconds: 300 }, D)).toEqual(['splits stop at 300 s chunks']);
  });
});
