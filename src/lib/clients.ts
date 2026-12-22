import { CriblApi } from '../../shared/api';
import { KvStore, RunStore } from '../../shared/store';
import { appFetch } from './appFetch';
import { apiUrl } from './env';
import { noteProvisioning } from './provisioning';

// window.fetch is proxied by the platform (auth, app scoping); preview mode swaps in a made-up Cribl.
/** 1.3.134: called before any write to Cribl outside search jobs and the KV store (criblData.ts clears its lists). */
export const onCriblWrite = new Set<() => void>();
const READ_ONLY_WRITES = /\/kvstore\/|\/search\/jobs|\/system\/capture/;
const f = (input: string, init?: RequestInit): Promise<Response> => {
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET' && !READ_ONLY_WRITES.test(input)) for (const fn of onCriblWrite) fn();
  return appFetch(input, init);
};

export const api = new CriblApi(f, apiUrl());
// Searches waiting for Cribl Search to provision compute show a notice (ProvisioningNotice).
api.onProvisioning = noteProvisioning;
export const store = new RunStore(new KvStore(f, apiUrl()));
