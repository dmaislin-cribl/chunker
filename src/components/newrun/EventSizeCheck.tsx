// 1.3.103: under Test query, whether the dataset's datatype lets its events through whole
// (shared/sources/eventSize.ts), with Raise the limit and a check over every event in the test window.
import { Alert, Button, Text, Toast } from '@capra/core';
import { useCallback, useEffect, useState } from 'react';
import { eventLimits, kb, readSizeCheck, sampleSizes, sizeAdvice, sizeCheckQuery, type LimitSource, type SampleSizes, type SizeAdvice } from '../../../shared/sources/eventSize';
import { api, store } from '../../lib/clients';
import { confirmWarning } from '../../lib/confirm';
import { errMsg } from '../../../shared/text';
import { fmtNum } from '../../lib/format';
import { quiet, noteQuiet } from '../../../shared/app/bestEffort';

interface Props {
  datasetId: string;
  rows: Record<string, unknown>[];
  earliest: number;
  latest: number;
}

export default function EventSizeCheck({ datasetId, rows, earliest, latest }: Props) {
  const [limits, setLimits] = useState<LimitSource[]>();
  const [sizes, setSizes] = useState<SampleSizes>();
  const [whole, setWhole] = useState<'running' | 'done'>();
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setLimits(undefined);
    void (async () => {
      try {
        const ds = await api.searchDatasetConfig(datasetId);
        if (!ds) return; // a view, a Lakehouse dataset without datatypes, or not a Search dataset
        const v1 = !(ds.searchVersion === 'v2' || (Array.isArray(ds.paths) && ds.paths.some((p: { filters?: { dataTypeId?: string }[] }) => p.filters?.some((f) => f.dataTypeId))));
        const [types, rulesets] = await Promise.all([v1 ? Promise.resolve([]) : api.searchDatatypes(), v1 ? api.searchRulesets() : Promise.resolve([])]);
        if (live) setLimits(eventLimits(ds, types, rulesets));
      } catch (quietErr) {
        noteQuiet('EventSizeCheck', quietErr);
        // Not readable: say nothing rather than guess.
      }
    })();
    return () => { live = false; };
  }, [datasetId, nonce]);

  const limit = limits?.length ? Math.min(...limits.map((l) => l.bytes)) : undefined;
  useEffect(() => {
    if (limit !== undefined && whole !== 'done') setSizes(sampleSizes(rows, limit));
  }, [rows, limit, whole]);

  const checkAll = useCallback(async () => {
    if (limit === undefined) return;
    setWhole('running');
    try {
      const q = sizeCheckQuery(datasetId, limit);
      const id = await api.createJob(q, earliest, latest);
      await store.trackJob({ id, query: q, source: 'New run · Event size check', at: Date.now(), earliest, latest }).catch(quiet('EventSizeCheck'));
      await api.waitForJob(id, { timeoutMs: 300_000, timeoutMessage: `The event size check is taking longer than 5 minutes. It keeps running as job ${id}.` });
      const got = readSizeCheck((await api.results(id, 5)).rows[0]);
      if (got) setSizes(got);
      setWhole('done');
    } catch (e) {
      setWhole(undefined);
      Toast.error(`Could not check every event: ${errMsg(e)}`);
    }
  }, [datasetId, earliest, latest, limit]);

  if (!limits || !sizes) return null;
  const advice: SizeAdvice = sizeAdvice(datasetId, limits, sizes);
  if (advice.state === 'unknown') return null;

  const raise = () => {
    const fix = advice.fix!;
    const changes = fix.copy
      ? `Chunker creates the datatype ${fix.copy}, a copy of ${fix.source.id} that allows events up to ${kb(fix.to)} (${fmtNum(fix.to)} bytes), and points ${datasetId}'s paths that use ${fix.source.id} at it. Nothing else in the dataset changes, and ${fix.source.id} itself stays as it is.`
      : `Chunker sets Max Event Bytes on your datatype ${fix.source.id} from ${fmtNum(fix.source.bytes)} to ${fmtNum(fix.to)} bytes (${kb(fix.to)}). Nothing else in it changes. Every dataset that uses ${fix.source.id} gets the new limit.`;
    confirmWarning({
      title: `Raise the event size limit for ${datasetId}?`,
      content: `${changes} Searches that start afterwards read whole events; larger events take more memory in Cribl Search, so keep chunks small. You can change it back in Cribl Search (Data > Datatypes).`,
      confirmButtonText: `Raise to ${kb(fix.to)}`,
      onConfirm: async () => {
        setBusy(true);
        try {
          if (fix.copy) {
            await api.copySearchDatatype(fix.source.id, fix.copy, fix.to);
            await api.repointDatasetDatatype(datasetId, fix.source.id, fix.copy);
          } else {
            await api.setDatatypeMaxBytes(fix.source.id, fix.to);
          }
          Toast.success(`${datasetId} now allows events up to ${kb(fix.to)}. Run Test query again to see whole events.`);
          setWhole(undefined);
          setNonce((n) => n + 1);
        } catch (e) {
          Toast.error(`Could not raise the limit: ${errMsg(e)}`);
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const actions = (
    <div className="row-tight">
      {advice.fix && <Button size="sm" variant={advice.state === 'broken' || advice.state === 'over' ? 'primary' : 'secondary'} onClick={raise} pending={busy}>{`Raise the limit to ${kb(advice.fix.to)}`}</Button>}
      {whole !== 'done' && <Button size="sm" variant="tertiary" onClick={() => void checkAll()} pending={whole === 'running'}>Check every event in the test window</Button>}
    </div>
  );
  if (advice.state === 'ok') {
    return (
      <div className="stack-sm">
        <Text variant="body-sm-normal" color="subtle">{`${advice.text}${whole === 'done' ? ` Checked every one of the ${fmtNum(sizes.checked)} events in the test window.` : ''}`}</Text>
        {whole !== 'done' && actions}
      </div>
    );
  }
  return (
    <Alert layout="inline" appearance={advice.state === 'broken' ? 'danger' : 'warning'} title={advice.title}>
      {`${advice.text}${whole === 'done' ? ` (Every one of the ${fmtNum(sizes.checked)} events in the test window was checked.)` : ''}`}
      {actions}
    </Alert>
  );
}
