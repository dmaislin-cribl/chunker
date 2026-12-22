import { Alert, Breadcrumb, Breadcrumbs, Card, IconButton, Link, PageHeader, Spinner, TabNav, Table, Text, defineColumns } from '@capra/core';
import HeaderActions from '../components/HeaderActions';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import { Reload } from '@capra/icons';
import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { type AppDataset, type GroupInventory, appDatasets, classifyGroup, lakeDestinationFor, runIndex, streamItemLabel } from '../../shared/stream/appInventory';
import { ALERTS_DATASET, CRIBL_HTTP_ID } from '../../shared/ids';
import { checkCriblHttp } from '../../shared/stream/streamRouting';
import type { Run, RunSummary } from '../../shared/types';
import AlertSearchesCard from '../components/AlertSearchesCard';
import HelpTip from '../components/HelpTip';
import { api, store } from '../lib/clients';
import { streamGroupUrl } from '../lib/criblLinks';
import { usePolled } from '../lib/hooks';
import CacheDatasetsTab from './cleanup/CacheDatasetsTab';
import { errMsg } from '../../shared/text';
import { quiet } from '../../shared/app/bestEffort';
import { reads } from '../lib/criblData';

/** Most runs read in full per refresh (newest first), to find what they created. */
const MAX_RUN_READS = 60;
const ACTIVE = new Set<RunSummary['status']>(['running', 'paused', 'waiting_to_send']);
const isActive = (r: Pick<Run, 'status'>) => ACTIVE.has(r.status);

const TABS = [
  { key: 'lake', name: 'Lake datasets' },
  { key: 'cache', name: 'Cache datasets' },
  { key: 'alerts', name: 'Alert searches' },
  { key: 'other', name: 'Other' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

type DatasetRow = {
  id: string;
  why: string;
  run: string;
  runId: string;
  state: string;
  link: string;
};

const datasetColumns = defineColumns<DatasetRow>([
  { id: 'id', label: 'Dataset', allowsHiding: false, allowsSorting: true },
  { id: 'why', label: 'Created for', allowsSorting: true },
  { id: 'run', label: 'Run', allowsSorting: true, render: (v, r) => (r.runId ? <Link href={`/runs/${encodeURIComponent(r.runId)}`}>{String(v)}</Link> : String(v)) },
  { id: 'state', label: 'Status', render: (v) => <Text variant="body-sm-normal">{String(v)}</Text> },
  { id: 'link', label: 'Delete', render: (v, r) => (v ? <Link href={`/explore/${encodeURIComponent(r.id)}`}>Open in Datasets to delete</Link> : <Text variant="body-sm-normal" color="subtle">—</Text>) },
]);

const WHY: Record<AppDataset['why'], string> = {
  lake_destination: 'A Cribl Lake Destination (Stream replay)',
  export: 'Export from a run',
  alerts: 'Run alerts (chunker_alert_* searches read it)',
};

interface Inventory {
  groups: GroupInventory[];
  runs: Run[];
  summaries: RunSummary[];
  datasets: AppDataset[];
  lakeIds: Set<string>;
  sources: Array<{ group: string; on: boolean; byApp: string[] }>;
}

async function loadInventory(): Promise<Inventory> {
  const [summaries, groupList] = await Promise.all([store.summaries(), reads.workerGroups().catch(quiet('CleanupPage', []))]);
  const runs = (await Promise.all(summaries.slice(0, MAX_RUN_READS).map((s) => store.getRun(s.id).catch(quiet('CleanupPage'))))).filter((r): r is Run => !!r);
  const { infos, creators } = runIndex(runs, isActive);
  // Runs not read in full still count for who owns a Route.
  for (const s of summaries) if (!infos.some((i) => i.id === s.id)) infos.push({ id: s.id, name: s.name, active: ACTIVE.has(s.status) });
  const groups = await Promise.all(groupList.map(async (g): Promise<GroupInventory> => {
    try {
      const [table, outputs, status] = await Promise.all([api.routesTable(g.id), api.streamOutputs(g.id), api.versionStatus(g.id).catch(quiet('CleanupPage'))]);
      return classifyGroup(g.id, table, outputs, status, infos, creators);
    } catch (e) {
      return { group: g.id, items: [], pendingFiles: [], error: errMsg(e) };
    }
  }));
  const datasets = appDatasets(runs, isActive);
  // 1.3.134: every Lake the runs wrote to (a run can pick its own), not only Lake default.
  const lakes = new Set(['default', ...runs.flatMap((r) => [r.config.export?.kind === 'lake' ? r.config.export.lakeId : undefined, r.config.lake?.lakeId]).filter((x): x is string => !!x)]);
  const lakeIds = new Set((await Promise.all([...lakes].map((l) => reads.lakeDatasets(l).catch(quiet('CleanupPage', []))))).flat().map((d) => d.id));
  const enabledBy = new Map<string, string[]>();
  for (const r of runs) for (const s of r.streamSetup ?? []) if (s.enabledSource) enabledBy.set(s.group, [...(enabledBy.get(s.group) ?? []), r.config.name]);
  const sources = await Promise.all([...enabledBy].map(async ([group, byApp]) => {
    const input = await api.streamInput(group, CRIBL_HTTP_ID).catch(quiet('CleanupPage'));
    return { group, on: checkCriblHttp(input).state === 'ok', byApp };
  }));
  return { groups, runs, summaries, datasets, lakeIds, sources };
}

/**
 * Cleanup: what the app left behind, in one place. Stream items (Routes, Output Routers, Cribl
 * Lake Destinations) can be deleted here after a confirm, then committed and deployed by you in
 * Stream. Lake datasets are only listed, with a link to delete them on the Datasets page.
 */
export default function CleanupPage() {
  const { tab: raw } = useParams();
  const tab: TabKey = (TABS.find((t) => t.key === raw)?.key ?? 'lake') as TabKey;
  const needsInventory = tab === 'lake' || tab === 'other';
  const { data, error, loading, refresh } = usePolled(() => (needsInventory ? loadInventory() : Promise.resolve(undefined)), 60_000, [needsInventory]);

  const datasetRows: DatasetRow[] = useMemo(() => (data?.datasets ?? []).map((d) => {
    const exists = d.kind === 'search' || data!.lakeIds.has(d.id);
    const writer = lakeDestinationFor(d.id, data!.groups);
    return {
      id: d.id,
      why: WHY[d.why],
      run: d.runName ?? '—',
      runId: d.runId ?? '',
      state: !exists ? 'Already deleted' : d.inUse ? 'A running run writes to it' : writer ? `${streamItemLabel(writer)} (Worker Group ${writer.group}) still writes to it. Delete that first, on Stream items.` : d.id === ALERTS_DATASET ? 'Used by every run alert. Delete it only if you no longer use alerts.' : 'Not used by the app',
      link: exists ? 'yes' : '',
    };
  }), [data]);

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Cleanup</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <HeaderActions>
            <HelpTip placement="bottom" label="Cleanup" text="What the app may leave behind outside Stream: the Lake datasets it created, cache datasets, alert searches and Sources it turned on. Its Stream objects are on the Stream map. The app never deletes a Lake dataset by itself." />
            {needsInventory && <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void refresh()} />}
          </HeaderActions>
        }
        navigation={<TabNav aria-label="Cleanup sections" activeKey={tab} items={TABS.map((t) => ({ key: t.key, name: t.name, href: `/cleanup/${t.key}` }))} />}
      />
      <div className="content">
        <PageIntro id="cleanup" />
        {error && <div className="span-12"><Alert appearance="danger" title="Could not read what the app left behind">{error}</Alert></div>}
        {needsInventory && loading && !data && <div className="span-12"><Spinner title="Reading Stream and Lake" /></div>}

        <div className="span-12">
          <Alert appearance="info" layout="inline" title="Stream objects are on the Stream map">
            {'The app’s Collectors, Event Breaker rulesets, Routes, Output Routers and Cribl Lake Destinations, with what uses them and cleanup that commits and deploys only the app’s files, are on '}
            <Link href="/stream/inventory">Stream map › Inventory</Link>.
          </Alert>
        </div>
        {tab === 'lake' && data && (
          <>
            <div className="span-12">
              <Text variant="body-sm-normal" color="subtle">
                {'Lake and Search datasets the app created: the Lake datasets behind Cribl Lake Destinations (they hold the replayed events), datasets runs exported to, and the alerts dataset. The app never deletes them. Open one in Datasets and choose Delete dataset (you type its name to confirm). Cribl refuses while a Stream Destination still writes to it.'}
              </Text>
            </div>
            <div className="span-12">
              <div className="table-scroll"><Table aria-label="Lake datasets the app created" columns={datasetColumns} items={datasetRows} visibleColumns={['id', 'why', 'run', 'state', 'link']} density="compact" /></div>
            </div>
            {data.runs.length >= MAX_RUN_READS && (
              <div className="span-12"><Text variant="body-sm-normal" color="subtle">{`Only the newest ${MAX_RUN_READS} runs are read; older runs' datasets are on the Datasets page.`}</Text></div>
            )}
          </>
        )}

        {tab === 'cache' && <CacheDatasetsTab />}

        {tab === 'alerts' && <div className="span-12"><AlertSearchesCard /></div>}

        {tab === 'other' && data && (
          <div className="span-12">
            <Card>
              <Card.Header><Text variant="body-md-semibold">Cribl HTTP Sources the app turned on</Text></Card.Header>
              <Card.Content>
                {data.sources.length === 0 ? (
                  <Text variant="body-sm-normal" color="subtle">None: no run read here turned on a Source.</Text>
                ) : (
                  <ul className="stream-steps">
                    {data.sources.map((s) => (
                      <li key={s.group}>
                        <Text variant="body-sm-normal">
                          {`Worker Group ${s.group}: ${CRIBL_HTTP_ID} is ${s.on ? 'on' : 'off now'} (turned on for ${s.byApp.join(', ')}). The app leaves it as it is, because other senders may use it. `}
                          <Link href={streamGroupUrl(s.group)} isExternal>Open the group in Stream</Link>
                        </Text>
                      </li>
                    ))}
                  </ul>
                )}
              </Card.Content>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
