// 1.3.147: Test query's search (New run): one Cribl Search job over the test window, recorded under Jobs and
// logs, run once more when Cribl couldn't provision compute (it read nothing), then its first results.
// Unlike api.runAndWait it never cancels: a test that outlasts the wait keeps running in the background.
import { ProvisioningError, type Provisioning } from '../../../shared/api';
import { quiet } from '../../../shared/app/bestEffort';
import { api, store } from '../clients';

export interface TestSearchOptions {
  /** Shown under Jobs and logs (Started from). */
  source: string;
  /** The query as Cribl runs it, when time tokens were filled in. */
  recorded?: string;
  timeoutMs: number;
  timeoutMessage: (jobId: string) => string;
  onProvisioning?: (p: Provisioning | undefined) => void;
}

export async function runTestSearch(query: string, earliest: number, latest: number, limit: number, o: TestSearchOptions): Promise<{ id: string; rows: Record<string, unknown>[]; total?: number }> {
  let id = '';
  for (let attempt = 1; ; attempt++) {
    id = await api.createJob(query, earliest, latest);
    await store.trackJob({ id, query: o.recorded ?? query, source: o.source, at: Date.now(), earliest, latest }).catch(quiet('NewRunPage'));
    try {
      await api.waitForJob(id, { timeoutMs: o.timeoutMs, timeoutMessage: o.timeoutMessage(id), ...(o.onProvisioning ? { onProvisioning: o.onProvisioning } : {}) });
      break;
    } catch (e) {
      if (e instanceof ProvisioningError && attempt < 2) continue;
      throw e;
    }
  }
  const res = await api.results(id, limit);
  return { id, rows: res.rows, total: res.total };
}
