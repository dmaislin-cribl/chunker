import { describe, expect, it } from 'vitest';
import { datasetKind, datasetSource, kindCounts } from '../shared/sources/datasetKinds';

const ds = (type?: string, extra: { lakehouse?: boolean; provider?: string } = {}) => ({ type, lakehouse: false, ...extra });

describe('dataset kinds', () => {
  it('names every type seen on a live org', () => {
    expect(datasetKind(ds('api_http'))).toBe('Generic HTTP API');
    expect(datasetKind(ds('amazon_security_lake'))).toBe('Amazon Security Lake');
    expect(datasetKind(ds('azure_blob'))).toBe('Azure Blob Storage');
    expect(datasetKind(ds('snowflake'))).toBe('Snowflake');
    expect(datasetKind(ds('cribl_edge'))).toBe('Cribl Edge');
    expect(datasetKind(ds('cribl_lake'))).toBe('Cribl Lake');
    expect(datasetKind(ds('s3'))).toBe('Amazon S3');
    expect(datasetKind(ds('cribl_search', { lakehouse: true }))).toBe('Lakehouse');
  });
  it('reads unknown types', () => {
    expect(datasetKind(ds('api_crowd_strike'))).toBe('Crowd Strike API');
    expect(datasetKind(ds('some_store'))).toBe('Some Store');
    expect(datasetKind(ds(undefined))).toBe('Federated');
  });
  it('names the provider for Generic HTTP API datasets only', () => {
    expect(datasetSource(ds('api_http', { provider: 'NIST' }))).toBe('Generic HTTP API · provider NIST');
    expect(datasetSource(ds('s3', { provider: 'my_s3' }))).toBe('Amazon S3');
  });
  it('counts kinds, most first', () => {
    expect(kindCounts([ds('s3'), ds('api_http'), ds('s3')])).toEqual([{ kind: 'Amazon S3', count: 2 }, { kind: 'Generic HTTP API', count: 1 }]);
  });
});

describe('Cribl Edge datasets are hidden (1.3.75)', () => {
  it('drops them from the dataset list, by type or provider', async () => {
    const { isEdgeDataset } = await import('../shared/sources/datasetKinds');
    const { CriblApi } = await import('../shared/api');
    const { FakeCribl } = await import('./fakeCribl');
    expect(isEdgeDataset({ type: 'cribl_edge' })).toBe(true);
    expect(isEdgeDataset({ type: 'x', provider: 'Cribl_Edge' })).toBe(true);
    expect(isEdgeDataset({ type: 'cribl_lake', provider: 'cribl_lake' })).toBe(false);
    const cribl = new FakeCribl();
    cribl.searchDatasetList = [
      { id: 'cribl_edge_logs', type: 'cribl_edge', provider: 'cribl_edge' },
      { id: 'cribl_edge_metrics', type: 'cribl_edge', provider: 'cribl_edge' },
      { id: 'fw', type: 'cribl_lake', provider: 'cribl_lake' },
    ];
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    expect((await api.searchDatasets()).map((d) => d.id)).toEqual(['fw']);
  });
});
