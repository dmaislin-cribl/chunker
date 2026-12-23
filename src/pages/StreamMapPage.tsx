import { Alert, Breadcrumb, Breadcrumbs, Button, Checkbox, Drawer, IconButton, Link, PageHeader, Pill, SelectField, Spinner, TabNav, Table, Text, Toast, defineColumns, type Key } from '@capra/core';
import HeaderActions from '../components/HeaderActions';
import { Plus, Reload } from '@capra/icons';
import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  HISTORY_PREFIX, KIND_FILE, type RunLink, KIND_LABEL, UNDO_DAYS, UNDO_PREFIX, activeUses, cleanupSettings, groupMap, inventoryCsv, inventoryOf, newRecords, objLabel,
  readGroup, readRecords, recordKey, restoreObject, ruleClass, ruleText, runUses, type GroupSnapshot, type ObjItem, type ObjRecord, type UndoEntry, markApprovals, AWAITING_APPROVAL } from '../../shared/stream/streamObjects';
import HelpTip from '../components/HelpTip';
import PageIntro from '../components/PageIntro';
import { PageCrumbs } from '../components/ChunkMascot';
import CleanupReview from '../components/stream/CleanupReview';
import CreateCollectorModal from '../components/stream/CreateCollectorModal';
import StreamMapDiagram from '../components/stream/StreamMapDiagram';
import { api, store } from '../lib/clients';
import { confirmDanger } from '../lib/confirm';
import { streamGroupUrl } from '../lib/criblLinks';
import { currentUser } from '../lib/env';
import { fmtAgo } from '../lib/format';
import { usePolled } from '../lib/hooks';
import { errMsg } from '../../shared/text';
import { saveFile } from '../lib/download';
import { quiet } from '../../shared/app/bestEffort';
import { reads } from '../lib/criblData';
import Empty from '../components/Empty';

const TABS = [
  { key: 'map', name: 'Map' },
  { key: 'inventory', name: 'Inventory' },
  { key: 'removed', name: 'Removed' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

interface HistoryEntry { at: number; by: string; action: 'remove' | 'restore' | 'create'; group: string; objects: Array<{ kind: ObjItem['kind']; id: string }>; commit?: string; deployed?: boolean }

interface Loaded {
  groups: string[];
  snaps: Map<string, GroupSnapshot>;
  errors: Map<string, string>;
  items: ObjItem[];
  activeUse: Map<string, Array<{ id: string; name: string }>>;
  /** 1.3.118: rulesets active runs use with saved Collectors, in the runs' own copies. */
  links: RunLink[];
  records: Map<string, ObjRecord>;
  undo: UndoEntry[];
  history: HistoryEntry[];
  cleanup: ReturnType<typeof cleanupSettings>;
}

async function load(): Promise<Loaded> {
  const now = Date.now();
  const [groupList, summaries, records, settings] = await Promise.all([reads.workerGroups(), store.summaries(), readRecords(store.kv), store.settings()]);
  const cleanup = cleanupSettings(settings);
  const links: RunLink[] = [];
  const activeUse = await activeUses(store, summaries, links);
  const snaps = new Map<string, GroupSnapshot>();
  const errors = new Map<string, string>();
  await Promise.all(groupList.map(async (g) => {
    try {
      snaps.set(g.id, await readGroup(api, g.id));
    } catch (e) {
      errors.set(g.id, errMsg(e));
    }
  }));
  const items = markApprovals([...snaps.values()].flatMap((s) => inventoryOf(s, records, runUses(summaries), activeUse, cleanup, now)), records, summaries);
  // First sight of an object (made before 1.3.93, or by a run elsewhere): start its record.
  for (const r of newRecords(items, records, now)) {
    await store.kv.put(recordKey(r.group, r.kind, r.id), r).catch(quiet('StreamMapPage'));
    records.set(recordKey(r.group, r.kind, r.id), r);
    const i = items.find((x) => x.group === r.group && x.kind === r.kind && x.id === r.id);
    if (i && i.firstSeen === undefined) i.firstSeen = r.firstSeen;
  }
  const undoKeys = await store.kv.keys(UNDO_PREFIX).catch(quiet('StreamMapPage', [] as string[]));
  const undo = (await Promise.all(undoKeys.slice(0, 60).map((k) => store.kv.get<UndoEntry>(k).catch(quiet('StreamMapPage'))))).filter((u): u is UndoEntry => !!u && now - u.at < UNDO_DAYS * 86_400_000);
  const histKeys = (await store.kv.keys(HISTORY_PREFIX).catch(quiet('StreamMapPage', [] as string[]))).sort().reverse().slice(0, 30);
  const history = (await Promise.all(histKeys.map((k) => store.kv.get<HistoryEntry>(k).catch(quiet('StreamMapPage'))))).filter((h): h is HistoryEntry => !!h);
  return { groups: groupList.map((g) => g.id), snaps, errors, items, activeUse, links, records, undo: undo.sort((a, b) => b.at - a.at), history, cleanup };
}

const itemKey = (i: Pick<ObjItem, 'group' | 'kind' | 'id'>) => `${i.group}/${i.kind}/${i.id}`;

const STATUS: Record<ObjItem['status'], ['info' | 'warning' | 'default', string]> = {
  in_use: ['info', 'In use'],
  left_over: ['warning', 'Left over'],
  kept: ['default', 'Kept'],
};

type Selection = 'all' | Set<Key>;

type Row = { id: string; name: string; onOpen: () => void; kind: string; group: string; status: ObjItem['status']; lastUsed: string; rule: string; flags: string; item: ObjItem };

const columns = defineColumns<Row>([
  { id: 'name', label: 'Object', allowsHiding: false, allowsSorting: true, render: (v, r) => <Link as="button" FORCE__className="link-button" onClick={r.onOpen}>{String(v)}</Link> },
  { id: 'kind', label: 'Type', allowsSorting: true },
  { id: 'group', label: 'Worker Group', allowsSorting: true },
  { id: 'status', label: 'Status', allowsSorting: true, render: (v) => <Pill variant="muted" appearance={STATUS[v as ObjItem['status']][0]}>{STATUS[v as ObjItem['status']][1]}</Pill> },
  { id: 'lastUsed', label: 'Last used', allowsSorting: true, render: (v, r) => (r.item.lastRun ? <Link href={`/runs/${encodeURIComponent(r.item.lastRun.id)}`}>{String(v)}</Link> : <Text variant="body-sm-normal" color="subtle">{String(v)}</Text>) },
  { id: 'rule', label: 'Cleanup', render: (v) => <Text variant="body-sm-normal">{String(v)}</Text> },
  { id: 'flags', label: 'Notes', render: (v) => <Text variant="body-sm-normal" color="subtle">{String(v) || '—'}</Text> },
]);

const flagsOf = (i: ObjItem) => [i.hold ? `On hold: ${i.hold}` : '', i.edited ? 'Edited in Stream' : '', i.uncommitted ? `${KIND_FILE[i.kind]} has uncommitted changes` : '', i.disabled ? 'Disabled' : '', i.reusable ? 'Reusable by runs' : '', i.detail ?? ''].filter(Boolean).join(' · ');

/**
 * Stream map (1.3.93): where the app's Collectors, Event Breaker rulesets, Routes, Output Routers and
 * Cribl Lake Destinations sit among everything else in each Worker Group, an inventory of them, and
 * cleanup that commits and deploys only the app's own files. Capra Tables template: PageHeader with
 * TabNav, full-width content, a Drawer for one object's details.
 */
export default function StreamMapPage() {
  const { tab: raw } = useParams();
  const tab: TabKey = (TABS.find((t) => t.key === raw)?.key ?? 'map') as TabKey;
  const { data, error, loading, refresh } = usePolled(load, 120_000);
  const [group, setGroup] = useState<string>();
  const [onlyMine, setOnlyMine] = useState(false);
  const [open, setOpen] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [review, setReview] = useState<ObjItem[]>();
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<'all' | 'due' | 'left_over' | 'in_use' | 'edited'>('all');

  const g = group ?? data?.groups.find((x) => data.items.some((i) => i.group === x)) ?? data?.groups[0];
  const snap = g ? data?.snaps.get(g) : undefined;
  const map = useMemo(() => (snap ? groupMap(snap, { onlyMine, links: data?.links }) : undefined), [snap, onlyMine, data?.links]);
  const groupItems = useMemo(() => new Map((data?.items ?? []).filter((i) => i.group === g).map((i) => [`${i.kind}/${i.id}`, i])), [data, g]);
  const openItem = open ? data?.items.find((i) => itemKey(i) === open) : undefined;
  const due = (data?.items ?? []).filter((i) => i.due);

  const rows: Row[] = useMemo(() => (data?.items ?? [])
    .filter((i) => filter === 'all' || (filter === 'due' ? i.due : filter === 'edited' ? i.edited : i.status === filter))
    .map((i) => ({
      id: itemKey(i), name: i.id, kind: KIND_LABEL[i.kind], group: i.group, status: i.status,
      lastUsed: i.status === 'in_use' && i.usedByRuns.length ? `Now (${i.usedByRuns.map((r) => r.name).join(', ')})` : i.lastUsed ? `${fmtAgo(i.lastUsed)}${i.lastRun ? ` (${i.lastRun.name})` : ''}` : i.firstSeen ? `Not known; first seen ${fmtAgo(i.firstSeen)}` : 'Not known',
      rule: i.due ? `Due: ${i.dueWhy}` : i.dueWhy ?? ruleText(data!.cleanup.rules[ruleClass(i.kind)], data!.cleanup.days),
      flags: flagsOf(i), item: i, onOpen: () => setOpen(itemKey(i)),
    })), [data, filter]);

  const toggle = (k: string, on: boolean) => setSelected((s) => {
    const n = new Set(s);
    if (on) n.add(k);
    else n.delete(k);
    return n;
  });

  // The record as stored now, read right before a change: a failed read throws, so nothing is overwritten from the old snapshot.
  const currentRecord = async (i: ObjItem): Promise<ObjRecord> =>
    (await store.kv.get<ObjRecord>(recordKey(i.group, i.kind, i.id))) ?? data?.records.get(recordKey(i.group, i.kind, i.id)) ?? { group: i.group, kind: i.kind, id: i.id, firstSeen: Date.now() };

  const setKeep = async (i: ObjItem, keep: boolean) => {
    const key = recordKey(i.group, i.kind, i.id);
    try {
      // 1.3.152: change only Keep on the record as it is now (the engine or someone else may have written it since the page read it).
      const rec = await currentRecord(i);
      await store.kv.put(key, { ...rec, keep: keep || undefined });
      Toast.success(keep ? `${objLabel(i)} is kept: no cleanup rule removes it.` : `Cleanup rules apply to ${objLabel(i)} again.`);
      await refresh();
    } catch (e) {
      Toast.error(`Could not save: ${errMsg(e)}`);
    }
  };

  // 1.3.134: the automatic cleanup removes only what someone approved here (or on the run that made it).
  const approve = async (list: ObjItem[], on: boolean) => {
    try {
      const me = (await currentUser()) ?? 'user';
      for (const i of list) {
        const key = recordKey(i.group, i.kind, i.id);
        const next = { ...(await currentRecord(i)) };
        if (on) { next.approvedAt = Date.now(); next.approvedBy = me; } else { delete next.approvedAt; delete next.approvedBy; }
        if (next.hold === AWAITING_APPROVAL) { delete next.hold; delete next.holdSince; }
        await store.kv.put(key, next);
      }
      Toast.success(on ? `Approved: the automatic cleanup removes ${list.length === 1 ? objLabel(list[0]!) : `${list.length} objects`} ${data?.cleanup.mode === 'press' ? 'when you press Clean up' : data?.cleanup.mode === 'quiet' ? 'in the quiet hours' : 'at its next pass'}, once nothing uses ${list.length === 1 ? 'it' : 'them'}.` : 'Approval taken back: nothing is removed without it.');
      await refresh();
    } catch (e) {
      Toast.error(`Could not save: ${errMsg(e)}`);
    }
  };
  const awaiting = (data?.items ?? []).filter((i) => i.due && !i.approved && !i.blocked);

  const putBack = (u: UndoEntry) => confirmDanger({
    title: `Put back ${objLabel(u)}?`,
    content: `The app saves ${objLabel(u)} in Worker Group ${u.group} again as it was when removed, commits only ${KIND_FILE[u.kind]} and deploys ${u.group}. It waits instead when someone else's change is in that file or the group has commits not yet deployed. It is then marked Keep.`,
    confirmButtonText: 'Put back',
    onConfirm: async () => {
      const holder = `ui:${Date.now()}`;
      const r = await restoreObject(api, u, { kv: store.kv, by: (await currentUser()) ?? 'user', now: () => Date.now(), lock: async (name, ttl) => ((await store.acquireLease(name, holder, ttl)) ? () => store.releaseLease(name, holder) : undefined) });
      if (r.error) Toast.error(r.error);
      else if (r.hold) Toast.error(`On hold: ${r.hold}`);
      else Toast.success(`Put back ${objLabel(u)}${r.deployed ? ', committed only its file and deployed' : r.undeployedOthers?.length ? `, committed only its file; not deployed, because ${u.group} has other commits not deployed yet. Deploy it in Stream` : ''}.`);
      await refresh();
    },
  });

  const download = () => {
    if (!data) return;
    saveFile(`chunker-stream-objects-${new Date().toISOString().slice(0, 10)}.csv`, inventoryCsv(data.items), 'text/csv;charset=utf-8');
  };

  const pickedItems = (data?.items ?? []).filter((i) => selected.has(itemKey(i)));
  const modeText = data ? (data.cleanup.mode === 'press' ? 'Cleanup rules act only when you press Clean up' : data.cleanup.mode === 'auto' ? 'Cleanup rules act by themselves every 10 minutes' : `Cleanup rules act by themselves between ${data.cleanup.quietStart}:00 and ${data.cleanup.quietEnd}:00 UTC`) : '';

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Stream map</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <HeaderActions>
            <HelpTip placement="bottom" label="Stream map" text="Where the app's Collectors, Event Breaker rulesets, Routes, Output Routers and Cribl Lake Destinations (all named chunker_) sit in each Worker Group, and what uses them. Removing one commits only the file it lives in and deploys that commit; when someone else's change is in that file, or the group has commits not deployed yet, it waits and writes nothing. Cleanup rules and when they act are in Settings." />
            <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void refresh()} />
            <Button variant="primary" leadingIcon={Plus} disabled={!data?.groups.length} onClick={() => setCreating(true)}>Create Collector</Button>
          </HeaderActions>
        }
        navigation={<TabNav aria-label="Stream map sections" activeKey={tab} items={TABS.map((t) => ({ key: t.key, name: t.name, href: `/stream/${t.key}` }))} />}
      />
      <div className="content">
        <PageIntro id="stream" />
        {error && <div className="span-12"><Alert appearance="danger" title="Could not read Stream">{error}</Alert></div>}
        {loading && !data && <div className="span-12"><Spinner title="Reading every Worker Group" /></div>}
        {data && (
          <div className="span-12 row-between">
            <Text variant="body-sm-normal" color="subtle">{`${data.items.length} app ${data.items.length === 1 ? 'object' : 'objects'} in ${new Set(data.items.map((i) => i.group)).size} Worker ${new Set(data.items.map((i) => i.group)).size === 1 ? 'Group' : 'Groups'}. ${modeText} (`}<Link href="/settings#stream-cleanup">Settings</Link>{').'}</Text>
            <div className="row">
              {selected.size > 0 && <Button variant="tertiary" onClick={() => setSelected(new Set())}>{`Clear selection (${selected.size})`}</Button>}
              {selected.size > 0 && <Button variant="primary" appearance="danger" onClick={() => setReview(pickedItems)}>{`Remove selected (${selected.size})`}</Button>}
              {selected.size === 0 && awaiting.length > 0 && <Button variant="secondary" onClick={() => void confirmDanger({
                title: `Approve automatic cleanup of ${awaiting.length === 1 ? objLabel(awaiting[0]!) : `${awaiting.length} objects`}?`,
                content: <div className="stack-sm"><Text variant="body-sm-normal">{`Once nothing uses them, the automatic cleanup removes these from Stream, commits only their files and deploys each Worker Group (${data?.cleanup.mode === 'press' ? 'when you press Clean up' : data?.cleanup.mode === 'quiet' ? 'in the quiet hours' : 'at its next pass'}):`}</Text><ul>{awaiting.slice(0, 20).map((i) => <li key={`${i.group}/${i.kind}/${i.id}`}><Text variant="body-sm-normal">{`${objLabel(i)} in ${i.group}`}</Text></li>)}{awaiting.length > 20 && <li><Text variant="body-sm-normal">{`and ${awaiting.length - 20} more`}</Text></li>}</ul></div>,
                confirmButtonText: 'Approve',
                onConfirm: () => approve(awaiting, true),
              })}>{`Approve automatic cleanup (${awaiting.length})`}</Button>}
              {selected.size === 0 && <Button variant="secondary" disabled={!due.length} onClick={() => setReview(due)}>{due.length ? `Clean up what is due (${due.length})` : 'Nothing is due'}</Button>}
            </div>
          </div>
        )}
        {data && [...data.errors].map(([grp, e]) => <div key={grp} className="span-12"><Alert appearance="danger" layout="inline" title={`Could not read Worker Group ${grp}`}>{e}</Alert></div>)}

        {tab === 'map' && data && (
          <>
            <div className="span-12 row">
              <div className="filter-box">
                <SelectField label="Worker Group" items={data.groups.map((x) => ({ id: x, label: `${x} (${data.items.filter((i) => i.group === x).length} app objects)` }))} value={g ?? ''} onChange={(k: Key | null) => k && setGroup(String(k))} />
              </div>
              <Checkbox checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)}>Only the app&apos;s objects and what they connect to</Checkbox>
              {g && <Link href={streamGroupUrl(g)} isExternal>{`Open ${g} in Stream`}</Link>}
            </div>
            {snap?.partial && <div className="span-12"><Alert appearance="warning" layout="inline" title="Part of this group could not be read">{snap.partial.join(' ')}</Alert></div>}
            <div className="span-12 panel stack-sm">
              <Text variant="body-sm-normal" color="subtle">Events come in through Sources and Collectors, are cut into events by Event Breakers, and go through the Routes from the top: each Route&apos;s filter decides, then its Pipeline, then its Destination. Collectors that skip the Routes go straight to their Pipeline. The app&apos;s objects are in colour; select one for details and cleanup. Everyone else&apos;s are greyed and can&apos;t be changed here. A dashed line from a saved Collector is an Event Breaker ruleset only a running Stream Replay uses, in its own copy of that Collector (hover it for the run); the saved Collector itself doesn&apos;t name it.</Text>
              {map && <StreamMapDiagram map={map} items={groupItems} selected={selected} open={open} onOpen={(k) => setOpen(`${g}/${k}`)} />}
            </div>
          </>
        )}

        {tab === 'inventory' && data && (
          <>
            <div className="span-12 row-between">
              <div className="row">
                {(['all', 'due', 'left_over', 'in_use', 'edited'] as const).map((f) => (
                  <Button key={f} size="sm" variant={filter === f ? 'primary' : 'tertiary'} onClick={() => setFilter(f)}>
                    {`${{ all: 'All', due: 'Due', left_over: 'Left over', in_use: 'In use', edited: 'Edited in Stream' }[f]} (${data.items.filter((i) => f === 'all' || (f === 'due' ? i.due : f === 'edited' ? i.edited : i.status === f)).length})`}
                  </Button>
                ))}
              </div>
              <Button size="sm" variant="secondary" disabled={!data.items.length} onClick={download}>Export CSV</Button>
            </div>
            <div className="span-12">
              {!rows.length ? (
                <Empty illustration="EmptyFolder" title="Nothing here" description="No Worker Group has an app object (chunker_*) that matches." />
              ) : (
                <div className="table-scroll">
                  <Table
                    aria-label="The app's Stream objects"
                    columns={columns}
                    items={rows}
                    visibleColumns={['name', 'kind', 'group', 'status', 'lastUsed', 'rule', 'flags']}
                    density="compact"
                    selectionMode="multiple"
                    selectedKeys={new Set([...selected].filter((k) => rows.some((r) => r.id === k)))}
                    onSelectionChange={(k: Selection) => setSelected(k === 'all' ? new Set(rows.map((r) => r.id)) : new Set([...k].map(String)))}
                  />
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'removed' && data && (
          <>
            <div className="span-12 panel stack-sm">
              <Text variant="body-md-semibold">{`Can be put back (${UNDO_DAYS} days)`}</Text>
              {!data.undo.length ? <Text variant="body-sm-normal" color="subtle">Nothing removed in the last {UNDO_DAYS} days. Routes are not kept here: runs add theirs again when they need one.</Text> : (
                <ul className="stream-steps">
                  {data.undo.map((u) => (
                    <li key={`${u.group}/${u.kind}/${u.id}`} className="row-between">
                      <Text variant="body-sm-normal">{`${objLabel(u)}, Worker Group ${u.group}: removed ${fmtAgo(u.at)} by ${u.by}`}</Text>
                      <Button size="sm" variant="secondary" onClick={() => putBack(u)}>Put back</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="span-12 panel stack-sm">
              <Text variant="body-md-semibold">History</Text>
              {!data.history.length ? <Text variant="body-sm-normal" color="subtle">No cleanup yet.</Text> : (
                <ul className="stream-steps">
                  {data.history.map((h) => (
                    <li key={`${h.at}-${h.group}`}>
                      <Text variant="body-sm-normal">{`${new Date(h.at).toLocaleString()}: ${h.by} ${h.action === 'remove' ? 'removed' : h.action === 'create' ? 'created' : 'put back'} ${h.objects.map(objLabel).join(', ')} in ${h.group}${h.commit ? `; commit ${h.commit.slice(0, 7)}${h.deployed ? ', deployed' : ', not deployed'}` : ''}.`}</Text>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>

      <Drawer isOpen={!!openItem} onClose={() => setOpen(undefined)} width={520} mode="overlay" title={openItem ? objLabel(openItem) : ''}>
        {openItem && (
          <div className="stack-md">
            <div className="row">
              <Pill variant="muted" appearance={STATUS[openItem.status][0]}>{STATUS[openItem.status][1]}</Pill>
              {openItem.due && <Pill variant="muted" appearance="danger">Due for cleanup</Pill>}
              {openItem.due && !openItem.approved && <Pill variant="muted" appearance="warning">Needs approval</Pill>}
              {openItem.edited && <Pill variant="muted" appearance="warning">Edited in Stream</Pill>}
              {openItem.uncommitted && <Pill variant="muted" appearance="warning">Uncommitted</Pill>}
            </div>
            <dl className="kv-list">
              <dt>Worker Group</dt><dd>{openItem.group}</dd>
              <dt>File</dt><dd>{`groups/${openItem.group}/local/cribl/${KIND_FILE[openItem.kind]}`}</dd>
              {openItem.detail && <><dt>What it is</dt><dd>{openItem.detail}</dd></>}
              <dt>Used by</dt><dd>{[...openItem.usedByRuns.map((r) => `Run ${r.name} (now)`), ...openItem.usedBy].join(', ') || 'Nothing'}</dd>
              <dt>Last used</dt><dd>{openItem.lastUsed ? `${fmtAgo(openItem.lastUsed)}${openItem.lastRun ? `, by run ${openItem.lastRun.name}` : ''}` : 'Not known'}</dd>
              {openItem.firstSeen && <><dt>First seen by the app</dt><dd>{fmtAgo(openItem.firstSeen)}</dd></>}
              <dt>Cleanup</dt><dd>{`${ruleText(data!.cleanup.rules[ruleClass(openItem.kind)], data!.cleanup.days)}. ${openItem.dueWhy ?? ''}`}</dd>
              {openItem.hold && <><dt>On hold</dt><dd>{openItem.hold}</dd></>}
            </dl>
            {openItem.lastRun && <Link href={`/runs/${encodeURIComponent(openItem.lastRun.id)}`}>{`Open run ${openItem.lastRun.name}`}</Link>}
            <pre className="billy-code">{JSON.stringify(openItem.conf, null, 2)}</pre>
            <div className="row">
              <Button variant="primary" appearance="danger" disabled={!!openItem.blocked} onClick={() => { setReview([openItem]); setOpen(undefined); }}>Remove…</Button>
              <Checkbox checked={selected.has(itemKey(openItem))} disabled={!!openItem.blocked} onChange={(e) => toggle(itemKey(openItem), e.target.checked)}>Select for cleanup</Checkbox>
              <Checkbox checked={!!openItem.keep} onChange={(e) => void setKeep(openItem, e.target.checked)}>Keep (no rule removes it)</Checkbox>
              <Checkbox checked={!!openItem.approved} disabled={!!openItem.keep} onChange={(e) => void approve([openItem], e.target.checked)}>Approve automatic cleanup</Checkbox>
            </div>
            {openItem.blocked && <Text variant="body-sm-normal" color="subtle">{`Can't be removed now: ${openItem.blocked}`}</Text>}
          </div>
        )}
      </Drawer>

      {data && g && (
        <CreateCollectorModal
          isOpen={creating}
          onClose={() => setCreating(false)}
          group={g}
          groups={data.groups.map((x) => ({ id: x, label: x }))}
          onCreated={(_id, grp) => { setGroup(grp); void refresh(); }}
        />
      )}
      {review && data && (
        <CleanupReview items={review} activeUse={data.activeUse} onClose={(changed) => { setReview(undefined); if (changed) { setSelected(new Set()); void refresh(); } }} />
      )}
    </>
  );
}
