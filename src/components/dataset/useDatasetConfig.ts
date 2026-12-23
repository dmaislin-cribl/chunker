// 1.3.153 Dataset settings: what the Settings tab and Duplicate as… read. The dataset's raw record
// (GET /m/default_search/search/datasets/:id), Search v2 datatypes and v1 rulesets, and the app's
// runs and schedules that read or write it (for the review's warning). Read-only.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { datasetsInQuery } from '../../../shared/plan/query';
import { WRITING_STATUSES } from '../../../shared/sources/datasets';
import { quiet } from '../../../shared/app/bestEffort';
import { errMsg } from '../../../shared/text';
import type { Rec } from '../../../shared/sources/datasetConfig';
import { SEARCH_APP_RULESETS, type RulesetWrite } from '../../../shared/sources/searchRulesets';
import { BenchStore, benchActive } from '../../../shared/bench/benchStore';
import { benchDatasetUse } from '../../../shared/bench/benchModel';
import { api, store } from '../../lib/clients';

const ids = (items: Record<string, unknown>[]) => items.map((x) => (typeof x.id === 'string' ? x.id : '')).filter(Boolean);

export interface DatasetConfigData {
  raw?: Rec;
  error?: string;
  loading: boolean;
  datatypes: string[];
  rulesets: string[];
  /** The rulesets as Cribl lists them (searchRulesetAdvice reads their rules). */
  rulesetItems: Record<string, unknown>[];
  reload: () => Promise<Rec | undefined>;
}

export function useDatasetConfig(id: string, on = true): DatasetConfigData {
  const [raw, setRaw] = useState<Rec>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(on);
  const [datatypes, setDatatypes] = useState<string[]>([]);
  const [rulesetItems, setRulesetItems] = useState<Record<string, unknown>[]>([]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const r = await api.searchDatasetConfig(id);
      setRaw(r);
      if (!r) setError(`Cribl Search has no dataset ${id}.`);
      return r;
    } catch (e) {
      setError(errMsg(e));
      return undefined;
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!on) return;
    void reload();
    // One after the other: the backend refuses reads in parallel at times (502 live).
    void (async () => {
      setDatatypes(ids(await api.searchDatatypes().catch(quiet('datasetConfig', []))));
      setRulesetItems(await api.searchRulesets().catch(quiet('datasetConfig', [])));
    })();
  }, [on, reload]);

  const rulesets = useMemo(() => ids(rulesetItems), [rulesetItems]);
  return { raw, error, loading, datatypes, rulesets, rulesetItems, reload };
}

/** The app's runs (going), benchmarks (going), schedules and Continuous Copies (on) that read or write `datasetId`, as plain lines. */
export async function datasetUsers(datasetId: string): Promise<string[]> {
  const [runs, schedules, benches] = await Promise.all([
    store.summaries().catch(quiet('datasetConfig', [])),
    store.schedules().catch(quiet('datasetConfig', [])),
    new BenchStore(store.kv).list().catch(quiet('datasetConfig', [])),
  ]);
  const out: string[] = [];
  for (const r of runs) {
    if (!WRITING_STATUSES.has(r.status)) continue;
    const writes = (r.writesTo ?? []).includes(datasetId);
    if (writes || datasetsInQuery(r.query ?? '').includes(datasetId)) out.push(`Run "${r.name}" ${writes ? 'writes to' : 'reads'} it`);
  }
  for (const b of benches) {
    const use = benchActive(b) ? benchDatasetUse(b, datasetId) : undefined;
    if (use) out.push(`Benchmark "${b.name}" ${use === 'writes' ? 'writes to' : 'reads'} it`);
  }
  for (const s of schedules) {
    if (s.enabled && datasetsInQuery(s.config.query ?? '').includes(datasetId)) out.push(`${s.copy ? 'Continuous Copy' : 'Schedule'} "${s.name}" reads it`);
  }
  return out;
}

/** Writes the app's large-record rulesets a record needs, then returns. Only on a confirmed review. */
export async function writeRulesets(writes: RulesetWrite[]): Promise<void> {
  for (const w of writes) await api.saveSearchRuleset(w.body);
}

/** The rulesets a record's breakerRulesets still needs written (only the app's own). */
export async function rulesetWritesFor(cfg: Rec): Promise<RulesetWrite[]> {
  const ids = Array.isArray(cfg.breakerRulesets) ? cfg.breakerRulesets.map(String) : [];
  return ids.some((r) => SEARCH_APP_RULESETS.includes(r)) ? api.searchRulesetWrites(ids) : [];
}

