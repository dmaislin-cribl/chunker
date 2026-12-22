// 1.3.134 Stream Replay in New run: how much data the replay moves, when it should finish, and the
// Worker Group size that gets it there (shared/stream/groupScale.ts replaySizing). The user picks any size
// the app can set (the current one or a bigger managed one); the pick becomes the run's Scale up
// for this run (CollectConfig.scale), which the engine applies and puts back. Reads only: a
// `.show objects` listing (no data read) of the source dataset in the run's range.
import { Alert, NumberField, Pill, SelectField, Table, Text, defineColumns, type Key } from '@capra/core';
import { useEffect, useState } from 'react';
import { FINISH_CHOICES, STORED_EXPANSION, replaySizing, replaySizingText, scaleHoursFor } from '../../../shared/stream/groupScale';
import { objectsQuery, parseObjects } from '../../../shared/sources/objects';
import type { GroupLoad, GroupSize } from '../../../shared/stream/streamLoad';
import { errMsg, fmtBytes } from '../../../shared/text';
import type { CollectConfig } from '../../../shared/types';
import { api } from '../../lib/clients';
import { fmtDuration } from '../../lib/format';
import { useSectionMode } from '../../lib/mode';

type Row = { id: string; size: string; processes: number; time: string; verdict: string; pick: string; [key: string]: unknown };

const columns = defineColumns<Row>([
  { id: 'size', label: 'Size (MB/s)', allowsHiding: false },
  { id: 'processes', label: 'Worker Processes' },
  { id: 'time', label: 'Estimated time' },
  { id: 'verdict', label: 'In time?', render: (v) => <Pill variant="muted" appearance={v === 'Yes' ? 'success' : v === 'No' ? 'warning' : 'info'}>{String(v)}</Pill> },
  { id: 'pick', label: '', render: (v) => (v ? <Pill variant="muted" appearance="info">{String(v)}</Pill> : <span />) },
]);

const GB = 1e9;
/** One listing per source, range and dataset set for the page's life. */
const listed = new Map<string, Promise<number>>();

export interface ReplaySource {
  /** Search datasets behind the Collector (Lake dataset, or the bucket's dataset), when known. */
  ids?: string[];
  earliest: number;
  latest: number;
}

export default function ReplaySizing(p: {
  group: string;
  size?: GroupSize;
  load?: GroupLoad;
  source: ReplaySource;
  scale?: CollectConfig['scale'];
  onScale: (s: CollectConfig['scale']) => void;
}) {
  const ids = (p.source.ids ?? []).filter(Boolean);
  const key = ids.length && p.source.latest > p.source.earliest ? `${ids.join(',')}|${p.source.earliest}|${p.source.latest}` : '';
  const [stored, setStored] = useState<{ key: string; bytes?: number; error?: string }>();
  const [typedGb, setTypedGb] = useState<number>();
  const [finish, setFinish] = useState('4h');
  const [mode] = useSectionMode('collectTarget');

  useEffect(() => {
    if (!key) return;
    let live = true;
    const t = setTimeout(() => {
      let q = listed.get(key);
      if (!q) {
        q = api.runAndWait(objectsQuery(ids), p.source.earliest, p.source.latest, 100, 300_000, 1000).then((r) => parseObjects(r.rows, ids).bytes);
        q.catch(() => listed.delete(key));
        listed.set(key, q);
      }
      q.then((bytes) => live && setStored({ key, bytes }), (e: unknown) => live && setStored({ key, error: errMsg(e) }));
    }, 1500);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = p.size;
  if (!s) return null;
  const listing = key && stored?.key === key ? stored : undefined;
  const storedBytes = typedGb !== undefined ? typedGb * GB : listing?.bytes;
  const bytes = storedBytes !== undefined ? storedBytes * STORED_EXPANSION : undefined;
  const choice = FINISH_CHOICES.find((c) => c.id === finish) ?? FINISH_CHOICES[1]!;
  const load = p.load?.inRate ?? 0;
  const r = bytes && s.estimatedIngestRate ? replaySizing(bytes, choice.seconds, s.estimatedIngestRate, load, s.managed) : undefined;
  const chosen = p.scale?.to ?? s.estimatedIngestRate;
  const pick = (rate: number) => {
    if (rate === s.estimatedIngestRate) return p.onScale(undefined);
    const est = r?.sizes.find((x) => x.rate === rate)?.seconds ?? choice.seconds;
    p.onScale({ to: rate, fill: true, maxHours: scaleHoursFor(est) });
  };
  const rec = r?.sizes.find((x) => x.rate === r.recommended);
  const items = (r?.sizes ?? []).filter((x) => x.pickable).map((x) => ({
    id: String(x.rate),
    label: `${x.mbps} MB/s: about ${fmtDuration(x.seconds * 1000)}${(() => { const t = [x.current ? 'now' : '', x.rate === r?.recommended ? 'recommended' : ''].filter(Boolean); return t.length ? ` (${t.join(', ')})` : ''; })()}`,
  }));
  const rows: Row[] = (r?.sizes ?? []).filter((x) => x.pickable).map((x) => ({
    id: String(x.rate),
    size: String(x.mbps),
    processes: x.processes,
    time: `about ${fmtDuration(x.seconds * 1000)}`,
    verdict: x.meets ? 'Yes' : 'No',
    pick: x.rate === chosen ? 'This run' : x.rate === r?.recommended ? 'Recommended' : '',
  }));

  return (
    <div className="stack-sm" data-replay-sizing>
      <div className="field-pair">
        <SelectField label="Finish within" items={FINISH_CHOICES.map((c) => ({ id: c.id, label: c.label }))} value={finish} onChange={(k: Key | null) => k && setFinish(String(k))}
          helperText="The app recommends the smallest Worker Group size that finishes the replay in that time." />
        <NumberField label="Data to replay (GB, as stored)" min={0} value={storedBytes !== undefined ? Math.round((storedBytes / GB) * 100) / 100 : undefined}
          onChange={(v) => setTypedGb(Number.isFinite(v) ? Math.max(0, v) : undefined)}
          helperText={listing?.bytes !== undefined && typedGb === undefined ? `Listed from the source's files in the range (${fmtBytes(listing.bytes)}), nothing read.` : ids.length ? (listing?.error ? `Couldn't list the files (${listing.error}); type an estimate.` : key ? 'Listing the source\'s files in the range…' : 'Pick the time range first.') : 'This source has no Search dataset to list; type about how much it holds.'} />
      </div>
      {r ? (
        <Alert appearance={r.currentMeets ? 'success' : rec ? 'info' : 'warning'} layout="inline" title={r.currentMeets ? 'Worker Group size: fits the finish time' : rec ? `Worker Group size: ${rec.mbps} MB/s recommended` : 'Worker Group size: no size finishes in time'}
          action={rec && rec.rate !== chosen ? { label: rec.current ? 'Keep the size now' : `Use ${rec.mbps} MB/s for this run`, onClick: () => pick(rec.rate) } : undefined}>
          <div className="stack-xs">
            <Text variant="body-sm-normal">{replaySizingText(p.group, r, choice.label, fmtDuration)}</Text>
            <Text variant="body-sm-normal" color="subtle">
              {`A best case: about ${fmtBytes(bytes!)} as it arrives in Stream (${STORED_EXPANSION}× the stored size, typical for gzip'd JSON), 80% of each size's rating less the ${fmtBytes(load)}/s ${p.group} takes in now, and that the source and the Destination keep up.${s.managed ? ' A bigger size is billed while it is set; the app puts the size back when the run ends.' : ` ${p.group} is sized in its own hosts, so the app can't change it: add Workers in Stream for a faster replay.`}`}
            </Text>
          </div>
        </Alert>
      ) : (
        <Text variant="body-sm-normal" color="subtle">{!s.estimatedIngestRate ? `${p.group} has no Cribl-managed size, so the app can't estimate by size.` : 'The estimate shows once the data size is known.'}</Text>
      )}
      {r && items.length > 1 && (
        <SelectField label="Size for this run" items={items} value={String(chosen)} onChange={(k: Key | null) => k && pick(Number(k))}
          helperText="Any size works: a smaller one takes longer and costs less while it runs." />
      )}
      {r && rows.length > 1 && mode === 'expert' && <div className="table-scroll"><Table aria-label="Replay time by Worker Group size" columns={columns} items={rows} visibleColumns={['size', 'processes', 'time', 'verdict', 'pick']} density="compact" /></div>}
    </div>
  );
}
