// Dataset views (1.3.63): Cribl lists them at search/dataset/views, apart from datasets; the app lists
// them with the datasets as kind "Dataset view", read only.
import { describe, expect, it } from 'vitest';
import { CriblApi, DATASET_VIEW_TYPE } from '../shared/api.ts';
import { datasetKind } from '../shared/sources/datasetKinds.ts';
import { deletability } from '../shared/sources/datasets.ts';
import { FakeCribl } from '../shared/fakeCribl.ts';
import { partitionAdvice, partitionLabel } from '../shared/sources/partitions.ts';

function setup(views?: Record<string, unknown>[]) {
  const cribl = new FakeCribl();
  cribl.searchDatasetList = [{ id: 'CloudTrail_V2', type: 'cribl_lake', provider: 'cribl_lake' }];
  cribl.datasetViewList = views;
  const api = new CriblApi((input, init) => cribl.fetch(String(input).replace(/^\/api\/v1/, ''), init), '/api/v1');
  return { cribl, api };
}

describe('Dataset views', () => {
  const view = { id: 'CloudTrail_Expanded', query: 'dataset="CloudTrail_V2" | project-away _raw | mv-expand Records' };

  it('lists views with the datasets, sorted, as read-only Dataset views', async () => {
    const { api } = setup([view]);
    const all = await api.searchDatasets();
    expect(all.map((d) => d.id)).toEqual(['CloudTrail_Expanded', 'CloudTrail_V2']);
    const v = all.find((d) => d.id === 'CloudTrail_Expanded')!;
    expect(v).toMatchObject({ type: DATASET_VIEW_TYPE, view: true, query: view.query, lakehouse: false, migratable: false });
    expect(datasetKind(v)).toBe('Dataset view');
  });

  it('has no views where the feature is off (404), and still lists the datasets', async () => {
    const { api } = setup(undefined);
    expect((await api.searchDatasets()).map((d) => d.id)).toEqual(['CloudTrail_V2']);
  });

  it('keeps a withheld query empty, and never lists a view twice over a dataset of the same id', async () => {
    const { api } = setup([{ id: 'v1', query: '', description: 'shared with me' }, { id: 'CloudTrail_V2', query: 'x' }]);
    const all = await api.searchDatasets();
    expect(all.filter((d) => d.id === 'CloudTrail_V2')).toHaveLength(1);
    expect(all.find((d) => d.id === 'CloudTrail_V2')?.view).toBeUndefined();
    expect(all.find((d) => d.id === 'v1')).toMatchObject({ query: '', description: 'shared with me' });
  });

  it('cannot be deleted in the app, and is partitioned as its datasets', () => {
    const v = { id: 'x', type: DATASET_VIEW_TYPE, view: true, lakehouse: false, migratable: false };
    expect(deletability(v, {})).toMatchObject({ ok: false, reason: expect.stringMatching(/Dataset view/) });
    const a = partitionAdvice(v);
    expect(a.coarse).toBe(false);
    expect(partitionLabel(a)).toBe('As its datasets');
  });
});
