// 1.3.146: the benchmark page's dialogs (run again, rename, add datasets, add searches, delete copies), split out of src/pages/BenchmarkPage.tsx.
import { Alert, Button, Checkbox, Modal, NumberField, SelectField, Spinner, Text, TextField, Toast } from '@capra/core';
import DatasetPicker from '../DatasetPicker';
import { useEffect, useState, type Key } from 'react';
import type { LakehouseEngine, SearchDataset } from '../../../shared/api';
import { inspectSource } from '../../../shared/bench/benchInspect';
import { datasetKind } from '../../../shared/sources/datasetKinds';
import { BENCH_PREFIX, availableTests, benchTargets, builtTargets, isLibTest, libNeeds, libTestId, type BenchTestId, type Benchmark, type LibSearch } from '../../../shared/bench/benchmark';
import { benchActive } from '../../../shared/bench/benchStore';
import { errMsg } from '../../../shared/text';
import { addBenchDatasets, addSearches, benchLibrary, deleteCopies, renameBenchmark, runAgain } from '../../lib/benchmarks';
import { api } from '../../lib/clients';
import { currentUser } from '../../lib/env';
import { fmtNum } from '../../lib/format';
import TypedDeleteModal from '../TypedDeleteModal';
import { quiet } from '../../../shared/app/bestEffort';
import { reads } from '../../lib/criblData';


export function AgainModal({ b, onClose, onDone }: { b: Benchmark; onClose: () => void; onDone: () => void }) {
  const [rounds, setRounds] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const n = b.spec.tests.length * (benchTargets(b).length) * rounds;
  const go = async () => {
    setBusy(true);
    try {
      await runAgain(b, rounds, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success('The searches will run again on the same copies.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen size="sm" title="Run the searches again?" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={busy}>Run them</Button></Modal.FooterActions>}>
      <div className="stack-md">
        <Text>Adds rounds on the same copies: nothing is copied again. More rounds show first-round (cold) against later-round (warm) times.</Text>
        <NumberField label="Rounds to add" min={1} max={10} value={rounds} onChange={(v) => setRounds(Number.isFinite(v) ? Math.max(1, Math.min(10, Math.round(v))) : 1)} />
        <Text variant="body-sm-normal" color="subtle">{`${fmtNum(n)} searches, one at a time.`}</Text>
        {error && <Alert appearance="danger" layout="inline" title="Could not start">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** 1.3.130: rename the benchmark and each dataset as the report shows it. Empty = the app's name. */
export function RenameModal({ b, onClose, onDone }: { b: Benchmark; onClose: () => void; onDone: () => void }) {
  const defaults = builtTargets(b);
  const [name, setName] = useState(b.name);
  const [labels, setLabels] = useState<Record<string, string>>(() => ({ ...b.spec.labels }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const go = async () => {
    if (!name.trim()) { setError('Give the benchmark a name.'); return; }
    setBusy(true);
    try {
      const all: Record<string, string> = {};
      for (const t of defaults) all[t.key] = labels[t.key] ?? '';
      await renameBenchmark(b, { name, labels: all }, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(benchActive(b) ? 'The new names apply within a minute.' : 'Renamed.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen size="md" title="Rename the benchmark and its report" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={busy}>Save names</Button></Modal.FooterActions>}>
      <div className="stack-md" data-bench-rename>
        <TextField label="Benchmark name" helperText="Also the title of the report and every export (PDF, HTML, Markdown) and their file names." value={name} maxLength={120} onChange={setName} />
        <Text>The names the report, the charts and every export use for each dataset. Leave one empty for the app's name, shown greyed. The datasets themselves aren't renamed.</Text>
        {defaults.map((t) => (
          <TextField key={t.key} label={t.label} helperText={t.datasetId} placeholder={t.label} maxLength={80}
            value={labels[t.key] ?? ''} onChange={(v) => setLabels((m) => ({ ...m, [t.key]: v }))} />
        ))}
        {error && <Alert appearance="danger" layout="inline" title="Could not rename">{error}</Alert>}
      </div>
    </Modal>
  );
}

/**
 * 1.3.130: more datasets for this benchmark, as new columns of the same report: datasets already in
 * Search (searched as they are), or a new Lake or Lakehouse copy of the baseline. Only they are counted
 * and searched; the times already in the report stay.
 */
export function AddDatasetsModal({ b, lakeId, onClose, onDone }: { b: Benchmark; lakeId: string; onClose: () => void; onDone: () => void }) {
  const s = b.spec;
  const [datasets, setDatasets] = useState<SearchDataset[] | string>();
  const [engines, setEngines] = useState<LakehouseEngine[] | string>();
  const [picked, setPicked] = useState<string[]>([]);
  const [lake, setLake] = useState(false);
  const [lakehouse, setLakehouse] = useState(false);
  const [engine, setEngine] = useState<string | undefined>(s.lakehouse?.engineId);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    reads.searchDatasets().then(setDatasets, (e: unknown) => setDatasets(errMsg(e)));
    reads.engines().then((l) => {
      const ok = l.filter((e) => !e.deleting);
      setEngines(ok);
      setEngine((cur) => cur ?? (ok.find((e) => e.status === 'ready') ?? ok[0])?.id);
    }, (e: unknown) => setEngines(errMsg(e)));
  }, []);
  const inUse = new Set([s.source.datasetId, ...(s.others ?? []).map((o) => o.datasetId), ...b.copies.map((c) => c.datasetId)]);
  const canLake = !s.dests.includes('lake');
  const canLakehouse = !s.dests.includes('lakehouse');
  // Lakehouse keeps an event's own time only inside its expected range (by default the last 30 days).
  const oldWindow = s.earliest < Date.now() / 1000 - 29 * 86_400;
  const nothing = !picked.length && !(lake && canLake) && !(lakehouse && canLakehouse);
  const go = async () => {
    if (lakehouse && canLakehouse && !engine) { setError('Pick a Lakehouse engine for the copy.'); return; }
    setError(undefined);
    try {
      const all = Array.isArray(datasets) ? datasets : [];
      const others = [];
      for (const id of picked) {
        const d = all.find((x) => x.id === id);
        let hasArray = false;
        if (s.source.array) {
          // Only whether each event holds the baseline's array of records (its fields come from the baseline).
          setBusy(`Looking at ${id}…`);
          const l = await inspectSource(api, id, s.earliest, s.latest).catch(quiet('BenchmarkPage'));
          hasArray = !!l?.array && l.array.field === s.source.array.field;
        }
        others.push({ datasetId: id, ...(d ? { kind: datasetKind(d), type: d.type } : {}), ...(hasArray ? { hasArray: true } : {}) });
      }
      setBusy('Adding…');
      const dests = [...(lake && canLake ? ['lake' as const] : []), ...(lakehouse && canLakehouse ? ['lakehouse' as const] : [])];
      const n = await addBenchDatasets(b, {
        others, dests,
        ...(dests.includes('lake') ? { lake: s.lake ?? { lakeId, format: 'json', searchVersion: 'v2' } } : {}),
        ...(dests.includes('lakehouse') && engine ? { lakehouse: { engineId: engine } } : {}),
      }, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(n ? (dests.length ? 'Added. The copies run first, then every test runs on the new datasets.' : 'Added. Counting the new datasets, then every test runs on them.') : 'Nothing new to add.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(undefined);
    }
  };
  const engineList = Array.isArray(engines) ? engines : [];
  return (
    <Modal isOpen size="md" title="Add datasets" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={!!busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={!!busy} disabled={nothing}>Add them</Button></Modal.FooterActions>}>
      <div className="stack-md" data-bench-add-datasets>
        <Text>Each new dataset becomes a column of this report. It is counted over the same window, then every test runs on it, one search at a time. The times already in the report stay.</Text>
        <DatasetPicker label="Datasets already in Search" multiple datasets={Array.isArray(datasets) ? datasets : undefined} error={typeof datasets === 'string' ? datasets : undefined}
          exclude={inUse} value={picked} onChange={setPicked}
          helperText="Datasets and Dataset views, searched as they are, like a Lakehouse or Lake dataset you already have. Ones holding the same kind of data as the baseline compare best: the searches use its fields." />
        {(canLake || canLakehouse) && (
          <div className="stack-sm">
            <Text as="h3" variant="heading-xs">{`Or copy the baseline (${s.source.datasetId}) into`}</Text>
            {canLake && <Checkbox checked={lake} onChange={(e) => setLake(e.target.checked)}>A new Cribl Lake dataset</Checkbox>}
            {canLakehouse && <Checkbox checked={lakehouse} onChange={(e) => setLakehouse(e.target.checked)}>A new Lakehouse dataset</Checkbox>}
            {lakehouse && canLakehouse && (
              <SelectField label="Lakehouse engine" items={engineList.map((e) => ({ id: e.id, label: e.id, description: `${e.tierSize ?? ''} ${e.status ?? ''}`.trim() }))} value={engine ?? null}
                onChange={(k: Key | null) => k && setEngine(String(k))}
                placeholder={engines === undefined ? 'Loading engines…' : typeof engines === 'string' ? 'Could not list engines' : engineList.length ? 'Choose an engine' : 'No Lakehouse engine: create one on Datasets first'} />
            )}
            {(lake || lakehouse) && <Text variant="body-sm-normal" color="subtle">{`The copy is a Chunker run into a new chunker_bench_* dataset, kept ${s.retentionDays} days, made the way this benchmark's copies are${s.source.array ? ` (${s.shapes.join(' and ')} events)` : ''}.`}</Text>}
            {lakehouse && canLakehouse && oldWindow && <Alert appearance="warning" layout="inline" title="This window is older than 30 days">Lakehouse keeps an event&apos;s own time only inside the dataset&apos;s expected range (by default the last 30 days). The copy&apos;s count check will say if events were re-timed.</Alert>}
          </div>
        )}
        {busy && <Text variant="body-sm-normal" color="subtle">{busy}</Text>}
        {error && <Alert appearance="danger" layout="inline" title="Could not add them">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** 1.3.130: more searches for this benchmark. They run on every dataset over the same window, on the same copies. */
export function AddSearchesModal({ b, onClose, onDone }: { b: Benchmark; onClose: () => void; onDone: () => void }) {
  const have = new Set(b.spec.tests);
  const builtins = availableTests(b.spec.source.array, b.spec.fields, b.spec.custom).filter((t) => t.id !== 'custom' && !isLibTest(t.id) && !have.has(t.id));
  const [library, setLibrary] = useState<LibSearch[]>();
  const [picked, setPicked] = useState<BenchTestId[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { benchLibrary.list().then(setLibrary, (e: unknown) => { setLibrary([]); setError(errMsg(e)); }); }, []);
  const lib = (library ?? []).filter((l) => !have.has(libTestId(l.id)));
  const toggle = (id: BenchTestId, on: boolean) => setPicked((p) => (on ? [...new Set([...p, id])] : p.filter((x) => x !== id)));
  const targets = benchTargets(b).length;
  const n = picked.length * targets;
  const go = async () => {
    setBusy(true);
    try {
      const searches = lib.filter((l) => picked.includes(libTestId(l.id)));
      const queued = await addSearches(b, picked, searches, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(queued === undefined ? 'The searches are added within a minute.' : queued ? `${fmtNum(queued)} searches will run on the same copies.` : 'Added: they run with the rest of the plan.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen size="md" title="Add searches" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={busy} disabled={!picked.length}>Add them</Button></Modal.FooterActions>}>
      <div className="stack-md" data-bench-add>
        <Text>Each search runs once on every dataset in this benchmark ({fmtNum(targets)}), over the same window and on the same copies: nothing is copied again. The report adds them beside the others.</Text>
        <Text as="h3" variant="heading-xs">Built-in searches</Text>
        {builtins.length ? builtins.map((t) => (
          <div key={t.id} className="stack-xs">
            <Checkbox checked={picked.includes(t.id)} onChange={(e) => toggle(t.id, e.target.checked)}>{t.title}</Checkbox>
            <Text variant="body-sm-normal" color="subtle">{t.what}</Text>
          </div>
        )) : <Text color="subtle">This benchmark already runs every built-in search its fields allow.</Text>}
        <Text as="h3" variant="heading-xs">From your library</Text>
        {library === undefined ? <Spinner /> : lib.length ? lib.map((l) => {
          const needs = libNeeds(l.query, b.spec.fields);
          const id = libTestId(l.id);
          return (
            <div key={l.id} className="stack-xs">
              <Checkbox checked={picked.includes(id)} disabled={needs.length > 0} onChange={(e) => toggle(id, e.target.checked)}>{l.title}</Checkbox>
              <Text variant="body-sm-normal" color="subtle">{needs.length ? `Needs ${needs.join(', ')}, which this benchmark didn't choose.` : l.what ?? 'Runs as written on every dataset.'}</Text>
            </div>
          );
        }) : <Text color="subtle">No library searches left to add. Save one from New benchmark.</Text>}
        {picked.length > 0 && <Text variant="body-sm-normal" color="subtle">{`${fmtNum(n)} searches, one at a time.`}</Text>}
        {error && <Alert appearance="danger" layout="inline" title="Could not add them">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function DeleteCopiesModal({ b, lakeId, onClose, onDone }: { b: Benchmark; lakeId: string; onClose: () => void; onDone: () => void }) {
  const own = b.copies.filter((c) => c.datasetId.startsWith(BENCH_PREFIX));
  return (
    <TypedDeleteModal title="Delete this benchmark's copies?" words={['DELETE']} button="Delete copies" errorTitle="Some copies were not deleted" onClose={onClose}
      onConfirm={async () => {
        const r = await deleteCopies(b, lakeId);
        if (r.failed.length) return r.failed.map((f) => `${f.id}: ${f.error}`).join('; ');
        Toast.success(`Deleted ${r.deleted.length} ${r.deleted.length === 1 ? 'copy' : 'copies'}. The report stays.`);
        onDone();
      }}>
      <Text>These datasets and every event in them are deleted. The source, the report and the copy runs stay. This can&apos;t be undone.</Text>
      <ul className="plain-list">{own.map((c) => <li key={c.key} className="mono">{`${c.datasetId} (${c.dest === 'lake' ? 'Cribl Lake' : 'Lakehouse'})`}</li>)}</ul>
    </TypedDeleteModal>
  );
}
