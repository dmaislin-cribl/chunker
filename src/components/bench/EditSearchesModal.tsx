// 1.3.138: Edit searches on a stopped or finished benchmark: change a search's query (an edited copy in
// the library takes its place), how much of the window it reads, or remove it; and the timeout. The
// times of what changed are dropped, and Save and run times them again on the same datasets and copies.
import { Alert, Button, IconButton, Modal, NumberField, Pill, SelectField, Text, Toast } from '@capra/core';
import { EditOutlined, Trash } from '@capra/icons';
import type { Key } from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
  BENCH_TESTS, MAX_TIMEOUT_MINUTES, WINDOW_CHOICES, benchQuery, benchTargets, builtinTemplate, isLibTest, isRecordSearch, libTestId, testOf,
  type BenchTestId, type Benchmark, type BuiltinTestId, type LibSearch,
} from '../../../shared/bench/benchmark';
import type { TestEdits } from '../../../shared/engine/benchmark';
import { errMsg } from '../../../shared/text';
import { quiet } from '../../../shared/app/bestEffort';
import { benchLibrary, editBenchSearches } from '../../lib/benchmarks';
import { currentUser } from '../../lib/env';
import { fmtNum } from '../../lib/format';
import LibSearchModal, { type LibDraft } from './LibSearchModal';

export default function EditSearchesModal({ b, onClose, onDone }: { b: Benchmark; onClose: () => void; onDone: () => void }) {
  const s = b.spec;
  const [remove, setRemove] = useState<BenchTestId[]>([]);
  const [replace, setReplace] = useState<Record<string, LibSearch>>({});
  const [windows, setWindows] = useState<Record<string, number>>({});
  const [timeout, setTimeoutMin] = useState(s.timeoutMinutes);
  const [library, setLibrary] = useState<LibSearch[]>([]);
  const [editing, setEditing] = useState<{ test: BenchTestId; draft?: LibDraft; search?: LibSearch }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { benchLibrary.list().then(setLibrary, quiet('EditSearchesModal')); }, []);

  const span = s.latest - s.earliest;
  const windowItems = WINDOW_CHOICES.filter((c) => c.seconds < span).map((c) => ({ id: String(c.seconds), label: c.label }));
  const baseline = benchTargets(b)[0];
  const timesOf = (t: BenchTestId) => b.execs.filter((e) => e.test === t && e.status !== 'pending').length;

  const edits: TestEdits = useMemo(() => ({
    ...(remove.length ? { remove } : {}),
    ...(Object.keys(replace).length ? { replace: Object.entries(replace).map(([test, search]) => ({ test: test as BenchTestId, search })) } : {}),
    ...(Object.keys(windows).length ? { windows } : {}),
    ...(timeout !== s.timeoutMinutes ? { timeoutMinutes: timeout } : {}),
  }), [remove, replace, windows, timeout, s.timeoutMinutes]);
  const touched = new Set<string>([...remove, ...Object.keys(replace), ...Object.keys(windows).filter((t) => (s.windows?.[t] ?? 0) !== windows[t])]);
  const dropping = [...touched].reduce((a, t) => a + timesOf(t as BenchTestId), 0);
  const left = s.tests.filter((t) => !remove.includes(t)).length;
  const nothing = !touched.size && timeout === s.timeoutMinutes;

  const save = async (run: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await editBenchSearches(b, edits, run, await currentUser().catch(quiet('EditSearchesModal')));
      Toast.success(`${r.changed.length ? `Edited ${r.changed.join(', ')}.` : 'Saved.'}${r.dropped ? ` ${fmtNum(r.dropped)} times dropped.` : ''}${run ? (r.queued ? ' Running them again on the same datasets.' : ' Nothing to run.') : ' Run what wasn\'t run times them again.'}`);
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const title = (t: BenchTestId) => replace[t]?.title ?? testOf(t, s).title;
  const queryOf = (t: BenchTestId) => {
    if (!baseline) return '';
    const r = replace[t];
    const spec = r ? { ...s, tests: [...s.tests, libTestId(r.id)], searches: [...(s.searches ?? []).filter((x) => x.id !== r.id), r] } : s;
    try { return benchQuery({ ...b, spec }, r ? libTestId(r.id) : t, baseline.key); } catch { return ''; }
  };
  const openEdit = (t: BenchTestId) => {
    const lib = replace[t] ?? (isLibTest(t) ? s.searches?.find((l) => libTestId(l.id) === t) ?? library.find((l) => libTestId(l.id) === t) : undefined);
    if (lib) return setEditing({ test: t, search: lib });
    const d = BENCH_TESTS.find((x) => x.id === t);
    if (!d) return;
    setEditing({ test: t, draft: { title: `${d.title} (edited)`, what: d.what, query: builtinTemplate(t as BuiltinTestId, s), compare: d.compare !== 'none', basedOn: t as BuiltinTestId } });
  };

  return (
    <>
      <Modal isOpen={!editing} size="lg" title="Edit searches" onClose={onClose} onIsOpenChange={(o) => !o && !busy && !editing && onClose()}
        footer={(
          <Modal.FooterActions>
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button variant="secondary" onClick={() => void save(false)} disabled={busy || nothing || !left}>Save</Button>
            <Button variant="primary" onClick={() => void save(true)} pending={busy} disabled={nothing || !left}>Save and run</Button>
          </Modal.FooterActions>
        )}>
        <div className="stack-md" data-bench-edit>
          <Text>{`Change what a search asks, how much of the window it reads, or remove it. The datasets, the window and the copies stay. A changed search loses its times${b.phase === 'stopped' && !b.execs.length ? '' : ' and runs again on every dataset'}; the others keep theirs.`}</Text>
          {s.tests.map((t) => {
            const gone = remove.includes(t);
            const w = windows[t] ?? s.windows?.[t] ?? 0;
            const times = timesOf(t);
            return (
              <div key={t} className="bench-test stack-xs" data-bench-edit-row={t}>
                <div className="row-between">
                  <div className="row-tight">
                    <Text variant="body-md-semibold">{title(t)}</Text>
                    {replace[t] && <Pill appearance="info">Edited</Pill>}
                    {gone && <Pill appearance="warning">Removed</Pill>}
                    {!!s.source.array && isRecordSearch(t, s) && <Pill>Records</Pill>}
                  </div>
                  <div className="row-tight">
                    {!gone && <IconButton icon={EditOutlined} aria-label={`Edit ${title(t)}`} variant="tertiary" size="sm" onClick={() => openEdit(t)} />}
                    {gone
                      ? <Button variant="tertiary" size="sm" aria-label={`Keep ${title(t)}`} onClick={() => setRemove((r) => r.filter((x) => x !== t))}>Keep it</Button>
                      : <IconButton icon={Trash} aria-label={`Remove ${title(t)}`} variant="tertiary" size="sm" disabled={left <= 1} onClick={() => setRemove((r) => [...r, t])} />}
                  </div>
                </div>
                {!gone && <span className="bench-job-query" title={queryOf(t)}>{queryOf(t)}</span>}
                {!gone && windowItems.length > 1 && (
                  <div className="bench-window">
                    <SelectField label="Reads" size="sm" items={windowItems} value={String(windowItems.some((x) => x.id === String(w)) ? w : 0)}
                      onChange={(k: Key | null) => k !== null && setWindows((c) => ({ ...c, [t]: Number(k) }))} />
                  </div>
                )}
                <Text variant="body-sm-normal" color="subtle">{times ? `${fmtNum(times)} ${times === 1 ? 'time' : 'times'} so far${touched.has(t) ? ', dropped when you save' : ''}.` : 'Not timed yet.'}</Text>
              </div>
            );
          })}
          <NumberField label="Timeout per search and count (minutes)" min={1} max={MAX_TIMEOUT_MINUTES} value={timeout} onChange={(v) => setTimeoutMin(Number.isFinite(v) ? v : s.timeoutMinutes)} />
          {dropping > 0 && <Alert appearance="warning" layout="inline">{`Saving drops ${fmtNum(dropping)} timed ${dropping === 1 ? 'search' : 'searches'}: the report shows those cells as not run until they run again.`}</Alert>}
          {!left && <Alert appearance="danger" layout="inline">A benchmark needs at least one search.</Alert>}
          {error && <Alert appearance="danger" layout="inline" title="Could not save">{error}</Alert>}
        </div>
      </Modal>
      {editing && baseline && (
        <LibSearchModal editing={editing.search} draft={editing.draft} taken={library.map((l) => l.id)}
          preview={{ datasetId: s.source.datasetId, fields: s.fields, n: s.n, seconds: span }}
          onClose={() => setEditing(undefined)}
          onSaved={(l) => {
            setLibrary((x) => [...x.filter((y) => y.id !== l.id), l]);
            setReplace((r) => ({ ...r, [editing.test]: l }));
            setEditing(undefined);
          }} />
      )}
    </>
  );
}
