import { describe, expect, it } from 'vitest';
import { datasetPickerItems, listsViews, pickerDescription, pickerPlaceholder, VIEW_QUERY_CHARS } from '../shared/sources/datasetPicker';
import { CACHE_DATASET_PREFIX } from '../shared/types';

const list = [
  { id: 'cloudtrail_s3', type: 's3', description: 'Archive' },
  { id: 'cloudtrail_lh', type: 'cribl_search', lakehouse: true, engine: 'e1' },
  { id: 'CloudTrail_Expanded', type: 'dataset_view', view: true, query: 'dataset="cloudtrail_s3" | mv-expand Records' },
  { id: `${CACHE_DATASET_PREFIX}abc`, type: 'cribl_lake' },
  { id: 'going', type: 'cribl_lake', deletionStartedAt: 1 },
];

describe('dataset pickers (shared items)', () => {
  it('read pickers list datasets and Dataset views, with their kind', () => {
    const items = datasetPickerItems(list);
    expect(items.map((i) => i.id)).toEqual(['cloudtrail_s3', 'cloudtrail_lh', 'CloudTrail_Expanded']);
    expect(items[0]!.description).toBe('Amazon S3 · Archive');
    expect(items[1]!.description).toBe('Lakehouse');
    expect(items[2]!.description).toBe('Dataset view · dataset="cloudtrail_s3" | mv-expand Records');
  });
  it('write and bucket pickers leave Dataset views out', () => {
    expect(listsViews('read')).toBe(true);
    for (const use of ['write', 'bucket'] as const) {
      expect(datasetPickerItems(list, { use }).some((i) => i.id === 'CloudTrail_Expanded')).toBe(false);
      expect(listsViews(use)).toBe(false);
    }
  });
  it('filters, excludes and keeps the current value', () => {
    expect(datasetPickerItems(list, { only: (d) => !!d.lakehouse }).map((i) => i.id)).toEqual(['cloudtrail_lh']);
    expect(datasetPickerItems(list, { exclude: ['cloudtrail_s3'] }).map((i) => i.id)).toEqual(['cloudtrail_lh', 'CloudTrail_Expanded']);
    expect(datasetPickerItems(list, { use: 'write', keep: 'typed_one' })[0]).toEqual({ id: 'typed_one', label: 'typed_one' });
    expect(datasetPickerItems(list, { keep: 'cloudtrail_s3' }).filter((i) => i.id === 'cloudtrail_s3')).toHaveLength(1);
  });
  it('Lake lists show their own detail; long view queries are cut', () => {
    expect(pickerDescription({ id: 'x', description: 'kept a year' }, { lake: true })).toBe('kept a year');
    const q = 'x'.repeat(200);
    expect(pickerDescription({ id: 'v', type: 'dataset_view', view: true, query: q })!.length).toBe('Dataset view · '.length + VIEW_QUERY_CHARS);
    expect(pickerDescription({ id: 'v', type: 'dataset_view', view: true, query: q, description: 'Mine' })).toBe('Dataset view · Mine');
  });
  it('placeholders', () => {
    expect(pickerPlaceholder({ loaded: false, count: 0 })).toBe('Loading datasets…');
    expect(pickerPlaceholder({ loaded: true, count: 0, empty: 'None yet' })).toBe('None yet');
    expect(pickerPlaceholder({ loaded: true, count: 2, multiple: true })).toBe('Choose one or more datasets');
    expect(pickerPlaceholder({ loaded: true, error: 'x', count: 2 })).toBe('Could not list datasets');
  });
});

describe('every dataset pulldown is DatasetPicker', () => {
  it('no SelectField in src picks a dataset itself, and no picker drops Dataset views by hand', () => {
    const sources = import.meta.glob('../src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const bad: string[] = [];
    for (const [f, src] of Object.entries(sources)) {
      if (f.endsWith('DatasetPicker.tsx')) continue;
      for (let i = src.indexOf('<SelectField'); i >= 0; i = src.indexOf('<SelectField', i + 1)) {
        const label = /(?<![-\w])label=(?:"([^"]*)"|\{`([^`]*)`\})/.exec(src.slice(i, i + 600));
        const text = label?.[1] ?? label?.[2] ?? '';
        if (/dataset/i.test(text) && !/dataset type/i.test(text)) bad.push(`${f}: ${text}`);
      }
      if (/filter\(\(d\) => !d\.view/.test(src)) bad.push(`${f}: filters out Dataset views`);
    }
    expect(bad).toEqual([]);
  });
});
