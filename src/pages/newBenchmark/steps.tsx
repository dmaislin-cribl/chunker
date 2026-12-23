// 1.3.147: New benchmark's four steps, each a function of what useNewBenchmark returns (like New run's sections).
import { Alert, Button, Checkbox, IconButton, Link, NumberField, Pill, Radio, RadioGroup, SelectField, Spinner, Table, Text, TextField } from '@capra/core';
import { Plus, Trash } from '@capra/icons';
import type { Key } from 'react';
import { BENCH_MAX_DATASETS, BENCH_TESTS, MAX_TIMEOUT_MINUTES, testOf, windowText, copyLabel, copyQuery, libNeeds, libTestId, searchCount, type BenchShape, type BenchTestId } from '../../../shared/bench/benchmark';
import { sharedWindow, type RunSide } from '../../../shared/bench/benchRuns';
import DatasetPicker from '../../components/DatasetPicker';
import CopyRangeButton from '../../components/CopyRangeButton';
import { datasetKind } from '../../../shared/sources/datasetKinds';
import { HelpHeading } from '../../components/HelpTip';
import { TimeRangePicker } from '../../components/TimeRangePicker';
import { ALL_TIME_KEY, TimeZoneToggle } from '../../lib/useAllTime';
import { fmtNum, fmtTime } from '../../lib/format';
import { templateSummary } from '../../../shared/bench/benchTemplates';
import { type View, SIDE_TEXT } from './useNewBenchmark';

/** 1. Datasets and time. */
export function datasetsStep(v: View) {
  const { picker, abort, addPicks, allTime, checkAll, chooseSide, datasets, deleteTemplate, ds, fieldColumns, fieldRows, listError, loadError, look, lookError, looking, makeBaseline, openTemplate, own, ownWindows, pickRows, picks, quickKey, restoring, runsError, setLooking, setOwnWindows, setPicks, setTz, sideOf, sides, source, templates, tplFrom, tz } = v;
  return (
      <div className="stack-md" key="s0">
        {templates && templates.length > 0 && (
          <div className="panel stack-sm" data-bench-templates>
            <HelpHeading as="h3" help="A template keeps every choice: datasets, window (a quick range like Last 24 hours is the newest 24 hours whenever it is opened), searches, copies and settings. It opens at the step it was saved at, after checking the datasets again. Everyone who uses the app sees them.">Start from a template</HelpHeading>
            {templates.map((t) => (
              <div key={t.id} className="row-between" data-bench-template={t.id}>
                <div className="stack-xs">
                  <Text variant="body-md-semibold">{t.name}{tplFrom?.id === t.id ? ' (in use)' : ''}</Text>
                  <Text variant="body-sm-normal" color="subtle">{[t.description, templateSummary(t), t.createdBy && `Saved by ${t.createdBy}`].filter(Boolean).join(' ')}</Text>
                </div>
                <div className="row-tight">
                  <Button size="sm" variant="secondary" onClick={() => openTemplate(t)}>Use</Button>
                  <IconButton icon={Trash} aria-label={`Delete the template ${t.name}`} variant="tertiary" size="sm" onClick={() => deleteTemplate(t)} />
                </div>
              </div>
            ))}
          </div>
        )}
        {loadError && <Alert appearance="warning" layout="inline" title="Could not open it">{loadError}</Alert>}
        {restoring && <div className="row-tight"><Spinner size="sm" title="Opening" /><Text variant="body-sm-normal">Checking the datasets again, then opening at the step it was saved at…</Text></div>}
        <Text>{`Pick every dataset to compare, up to ${BENCH_MAX_DATASETS + 1}: they are searched as they are, one search at a time, so none competes with another. The first is the baseline the others are compared with.`}</Text>
        {sides && (
          <div className="panel stack-sm" data-bench-runs>
            <HelpHeading as="h3" help="From Runs: each run can be tested on the dataset it read (its source) or the dataset it wrote (its destination), or both.">{`From ${sides.length} ${sides.length === 1 ? 'run' : 'runs'}`}</HelpHeading>
            {runsError && <Alert appearance="warning" layout="inline">{runsError}</Alert>}
            {sides.map((r) => {
              const items = ([...(r.source ? ['source'] : []), ...(r.destinations.length ? ['destination'] : []), ...(r.source && r.destinations.length ? ['both'] : [])] as RunSide[]).map((k) => ({ id: k, label: SIDE_TEXT[k], description: k === 'source' ? r.source : k === 'destination' ? r.destinations.join(', ') : undefined }));
              return (
                <div key={r.runId} className="row-between bench-run-side">
                  <div className="stack-xs">
                    <Text variant="body-md-semibold">{r.runName}</Text>
                    <span className="row-tight">
                      <Text variant="body-sm-normal" color="subtle">{`${fmtTime(r.earliest, tz).slice(0, 16)} to ${fmtTime(r.latest, tz).slice(0, 16)}`}</Text>
                      <CopyRangeButton earliest={r.earliest} latest={r.latest} tz={r.timeZone ?? tz} label="Copy this run's time range" />
                    </span>
                    {!items.length && <Text variant="body-sm-normal" color="subtle">{`${r.sourceWhy ?? ''} ${r.destWhy ?? ''}`.trim()}</Text>}
                  </div>
                  {items.length > 0 && (
                    <SelectField label="Test" aria-label={`What to test of ${r.runName}`} items={items} value={sideOf[r.runId] ?? null} onChange={(k: Key | null) => k && chooseSide(r.runId, k as RunSide)} />
                  )}
                </div>
              );
            })}
          </div>
        )}
        <DatasetPicker label="Datasets to compare" required multiple datasets={datasets} error={listError} value={picks.map((p) => p.datasetId)}
          onChange={addPicks}
          helperText="Any Cribl Search datasets or Dataset views: S3 and other federated datasets, Lake or Lakehouse. Ones holding the same kind of data compare best: the searches use the baseline's fields." />
        {picks.length > 0 && (
          <div className="panel stack-xs" data-bench-picks>
            {pickRows.map(({ p, i, d, l }) => (
              <div key={p.datasetId} className="row-between bench-pick">
                <div className="stack-xs">
                  <span className="row-tight">
                    <Text variant="body-md-semibold">{p.datasetId}</Text>
                    {i === 0 && <Pill appearance="info">Baseline</Pill>}
                    {p.from && <Pill>{`${p.from.runName ?? p.from.runId}: ${p.from.side}`}</Pill>}
                    {l && !('error' in l) && l.array && <Pill>{`${l.array.field} arrays`}</Pill>}
                  </span>
                  <Text variant="body-sm-normal" color="subtle">{[
                    d ? datasetKind(d) : undefined,
                    own && p.earliest !== undefined ? `own window ${fmtTime(p.earliest, tz).slice(0, 16)} to ${fmtTime(p.latest!, tz).slice(0, 16)}` : undefined,
                    looking === p.datasetId ? 'checking…' : l ? ('error' in l ? `could not read it: ${l.error}` : l.count ? `${fmtNum(l.count.events)} events${l.count.records !== undefined ? `, ${l.count.recordsAbout ? 'about ' : ''}${fmtNum(l.count.records)} records` : ''} in the window` : `sampled ${l.rows} events`) : undefined,
                  ].filter(Boolean).join(' · ')}</Text>
                </div>
                <div className="row-tight">
                  {i > 0 && <Button size="sm" variant="tertiary" onClick={() => makeBaseline(p.datasetId)}>Make baseline</Button>}
                  <Button size="sm" variant="tertiary" onClick={() => setPicks((cur) => cur.filter((x) => x.datasetId !== p.datasetId))}>Remove</Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {picks.some((p) => p.earliest !== undefined) && picks.length > 1 && (
          <Checkbox checked={!ownWindows} onChange={(e) => setOwnWindows(!e.target.checked)}>
            {sharedWindow(picks) ? 'Search every dataset over the same window (recommended: apples to apples)' : 'Search every dataset over the same window (the runs\' ranges don\'t overlap: pick one below)'}
          </Checkbox>
        )}
        {own ? (
          <Text variant="body-sm-normal" color="subtle">Each dataset is searched over its own run's range. More data takes longer, so the report shows the bytes and events each search read too.</Text>
        ) : (
          <>
            <div className="row-between">
              <Text variant="body-sm-semibold">Time range</Text>
              <TimeZoneToggle tz={tz} onChange={setTz} />
            </div>
            <TimeRangePicker {...picker} />
            {allTime.status}
            <Text variant="body-sm-normal" color="subtle">{quickKey === ALL_TIME_KEY
              ? 'All time starts at the first event of the datasets picked. On big datasets the searches take long: an hour is plenty to compare.'
              : look?.array
                ? `Searches that don't unroll ${look.array.field} can read a long window (a day is fine); record searches read only the end of it by themselves, at most an hour, the same on every dataset.`
                : 'An hour is plenty to compare; longer windows make slower searches.'}</Text>
          </>
        )}
        <div className="row-tight">
          <Button variant="secondary" onClick={() => void checkAll()} disabled={!picks.length || !!looking} pending={!!looking}>Check the datasets</Button>
          {looking && <Button variant="tertiary" onClick={() => { abort.current?.abort(); setLooking(undefined); }}>Stop</Button>}
        </div>
        {lookError && <Alert appearance="danger" layout="inline" title="Could not read the baseline">{lookError}</Alert>}
        {look && (
          <div className="panel stack-sm" data-bench-look>
            <HelpHeading as="h3" help="Read from the first events in the window. Cardinality is how many different values a field has in that sample: low ones are good to group by, high ones to look for one value.">{`What is in the baseline, ${source}`}</HelpHeading>
            <Text>{`${ds ? datasetKind(ds) : 'Dataset'}. ${look.count ? `${fmtNum(look.count.events)} events in the window${look.count.records !== undefined ? `, holding ${look.count.recordsAbout ? 'about ' : ''}${fmtNum(look.count.records)} records (from the sample)` : ''}.` : look.countError ? `Could not count the window: ${look.countError}` : 'Counting the window…'} Sampled ${look.rows} events.`}</Text>
            {look.array ? (
              <Alert appearance="info" layout="inline" title={`Each event holds an array of records: ${look.array.field}`}>
                {`About ${look.array.perEvent} records per event${look.array.timeField ? `, each with its own ${look.array.timeField}` : ''}. Next you choose how datasets holding these arrays answer the record questions: reading the ${look.array.field} array as it is, with mv-expand, or both. The fields below are the records'.`}
              </Alert>
            ) : <Text variant="body-sm-normal" color="subtle">No array of records inside the events.</Text>}
            {fieldRows.length > 0 && <div className="table-scroll"><Table aria-label="Fields in the baseline" columns={fieldColumns} items={fieldRows} visibleColumns={['name', 'card', 'distinct', 'coverage', 'top']} density="compact" /></div>}
          </div>
        )}
      </div>
  );
}
/** 2. Searches. */
export function searchesStep(v: View) {
  const { typeFor, addTest, available, expert, fields, libError, library, look, n, own, pickedRow, profileItems, repeats, setFields, setLibOpen, setN, setRepeats, setTimeoutMin, spec, timeout, top } = v;
  return (
      <div className="stack-md" key="s1">
        <Text>{`Each search runs on every dataset, one at a time, over ${own ? 'each dataset\'s window' : 'the same window'}, in the order listed. If Cribl has to spin up compute for a search, it is stopped once compute is up and started again, so spin-up is never timed.`}</Text>
        {look?.array && (
          <div className="panel stack-xs" data-bench-same-search>
            <HelpHeading as="h3" help={`Each search is written once and run as it is on every dataset; only the dataset changes. Datasets holding whole events read each event with its ${look.array.field} array; datasets holding one record per event read records, so their counts and answers differ by design. Count the records is left out by default; add it under Add searches if you need it.`}>Same search on every dataset</HelpHeading>
            <Text variant="body-sm-normal" color="subtle">{`The baseline's events each hold a ${look.array.field} array of about ${look.array.perEvent} records. Every search below runs exactly as written on every dataset, so the times compare like for like; the report compares one whole event with the unrolled ones.`}</Text>
          </div>
        )}
        {expert ? (
        <div className="panel stack-sm">
          <HelpHeading as="h3" help="Suggested from the baseline's sample: group by a field with few values, look for one value of a field with many. Change them to fields your team searches.">Fields the searches use</HelpHeading>
          <div className="grid-2">
            <SelectField label="Count by (few values)" canSearch items={profileItems} value={fields.groupBy ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, groupBy: String(k) }))} />
            <SelectField label="Events over time, split by" canSearch items={profileItems} value={fields.timeBy ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, timeBy: String(k) }))} />
            <SelectField label="High-cardinality field (not _time)" canSearch items={profileItems.filter((p) => p.id !== '_time')} value={fields.needle?.field ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, needle: { field: String(k), value: top(String(k)), ...typeFor(String(k)) } }))} />
            <TextField label="…and the value to find" value={fields.needle?.value ?? ''} onChange={(v: string) => setFields((f) => (f.needle ? { ...f, needle: { ...f.needle, value: v } } : f))} />
            <SelectField label="Filter on" canSearch items={profileItems} value={fields.filter?.field ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, filter: { field: String(k), value: top(String(k)), ...typeFor(String(k)) } }))} />
            <TextField label="…equal to" value={fields.filter?.value ?? ''} onChange={(v: string) => setFields((f) => (f.filter ? { ...f, filter: { ...f.filter, value: v } } : f))} />
          </div>
          <SelectField label="Few columns" selectionMode="multiple" canSearch showSelectAllButton={false} items={profileItems} value={fields.project ?? []} onChange={(keys: Set<Key>) => setFields((f) => ({ ...f, project: [...keys].map(String).slice(0, 5) }))} />
        </div>
        ) : (
          <Text variant="body-sm-normal">{`Fields, picked from the baseline's sample: count by ${fields.groupBy ?? 'none yet'}, over time split by ${fields.timeBy ?? 'none'}, look for ${fields.needle ? `${fields.needle.field} = ${fields.needle.value}` : 'none'}${fields.filter ? `, filter ${fields.filter.field} = ${fields.filter.value}` : ''}. Expert changes them.`}</Text>
        )}
        <div className="stack-sm" data-bench-searches>
          <HelpHeading as="h3" help="The searches run in this order on every dataset. Each one shows the KQL it runs (datasets that run the same text are listed together). Record searches read a shorter window by themselves; Reads changes it for any search, the same on every dataset.">{`Searches to run (${spec.tests.length})`}</HelpHeading>
          {!spec.tests.length && <Text variant="body-sm-normal" color="subtle">{look ? 'None picked. Add some below.' : 'Check the datasets in step 1: the searches are suggested from the baseline.'}</Text>}
          {spec.tests.map((t, i) => pickedRow(t, i))}
        </div>
        <div className="panel stack-sm" data-bench-add>
          <div className="row-between">
            <HelpHeading as="h3" help="Built-in searches not picked yet, and your own from the Search library (kept for every benchmark; each runs as written with {{dataset}} filled in, and the benchmark keeps its own copy).">Add searches</HelpHeading>
            <div className="row-tight">
              <Button variant="tertiary" size="sm" leadingIcon={Plus} onClick={() => setLibOpen({ title: '', query: '{{dataset}} | summarize Count=count()' })}>New search</Button>
              <Link href="/benchmarks/library">Manage the library</Link>
            </div>
          </div>
          {libError && <Alert appearance="warning" layout="inline" title="Could not read the library">{libError}</Alert>}
          {(() => {
            const builtins = BENCH_TESTS.filter((t) => (!t.arrayOnly || look?.array) && !spec.tests.includes(t.id));
            const libs = library.filter((l) => !spec.tests.includes(libTestId(l.id)));
            if (!builtins.length && !libs.length) return <Text variant="body-sm-normal" color="subtle">Every search is picked. New search adds one of your own.</Text>;
            return [
              ...builtins.map((t) => {
                const can = t.id === 'custom' || available.some((a) => a.id === t.id);
                return (
                  <div key={t.id} className="row-between bench-add-row">
                    <div className="stack-xs">
                      <Text variant="body-sm-semibold">{t.title}</Text>
                      <Text variant="body-sm-normal" color="subtle">{can ? t.what : `${t.what} Needs a field chosen under Fields the searches use${expert ? '' : ' (Expert)'}.`}</Text>
                    </div>
                    <Button variant="secondary" size="sm" leadingIcon={Plus} disabled={!can} onClick={() => addTest(t.id)}>Add</Button>
                  </div>
                );
              }),
              ...libs.map((l) => {
                const needs = libNeeds(l.query, fields);
                return (
                  <div key={l.id} className="row-between bench-add-row">
                    <div className="stack-xs">
                      <Text variant="body-sm-semibold">{l.basedOn ? `Your copy: ${l.title}` : l.title}</Text>
                      <Text variant="body-sm-normal" color="subtle">{needs.length ? `Needs ${needs.join(', ')} chosen under Fields the searches use.` : `${l.what ?? 'From your library.'}${l.basedOn ? ` Replaces ${testOf(l.basedOn).title}.` : ''}`}</Text>
                    </div>
                    <Button variant="secondary" size="sm" leadingIcon={Plus} disabled={needs.length > 0} onClick={() => addTest(libTestId(l.id), l.basedOn)}>Add</Button>
                  </div>
                );
              }),
            ];
          })()}
        </div>
        <div className="grid-3" data-bench-new-settings>
          <NumberField label="N (rows to show)" min={1} max={10_000} value={n} onChange={(v) => setN(Number.isFinite(v) ? Math.round(v) : 100)} />
          <NumberField label="Rounds" min={1} max={10} value={repeats} onChange={(v) => setRepeats(Number.isFinite(v) ? Math.round(v) : 1)} helperText="1 to start. More rounds show warm versus cold, and you can add them later." />
          <NumberField label="Timeout per search (minutes)" min={1} max={MAX_TIMEOUT_MINUTES} value={timeout} onChange={(v) => setTimeoutMin(Number.isFinite(v) ? Math.round(v) : 10)} />
        </div>
        {!expert && library.some((l) => !l.basedOn) && <Text variant="body-sm-normal" color="subtle">Your own library searches are picked in Expert.</Text>}
      </div>
  );
}
/** 3. Copies (optional). */
export function copiesStep(v: View) {
  const { copyOn, destsChosen, draft, engine, engineList, engines, expert, format, look, setCopyOn, setDests, setEngine, setFormat, setShapes, shapes, source, spec } = v;
  return (
      <div className="stack-md" key="s2">
        <Text>Already have the data where you want it? Skip this: the benchmark searches the datasets you picked as they are.</Text>
        <Checkbox checked={copyOn} onChange={(e) => setCopyOn(e.target.checked)}>{`Also copy the baseline (${source ?? 'the first dataset'}) into new Lake or Lakehouse datasets and search those too`}</Checkbox>
        {copyOn && (
          <>
            <Text variant="body-sm-normal" color="subtle">Each copy is a new dataset, filled by a Chunker run you can follow on Runs, kept 7 days. The searches start once every copy holds what the baseline holds.</Text>
            {look?.array && (
              <div className="stack-xs">
                <HelpHeading as="h3" help="Whole: each event stays as it is, with its array inside. Split: one event per record, so searches read the records directly.">{`The ${look.array.field} array in the copies`}</HelpHeading>
                <RadioGroup name="bench-shape" aria-label="How to copy the array" value={shapes.length === 2 ? 'both' : shapes[0]} onChange={(e) => setShapes(e.target.value === 'both' ? ['whole', 'split'] : [e.target.value as BenchShape])}>
                  <Radio value="whole">{`Keep each event whole (${fmtNum(look.count?.events)} events, the array inside)`}</Radio>
                  <Radio value="split">{`One event per record (${look.count?.recordsAbout ? 'about ' : ''}${fmtNum(look.count?.records)} events)`}</Radio>
                  <Radio value="both">Both, to see what splitting gives</Radio>
                </RadioGroup>
              </div>
            )}
            <div className="stack-xs">
              <HelpHeading as="h3" help="Cribl Lake keeps the data as files in object storage, searched by Cribl Search. Lakehouse keeps it on an engine that stays running, for fast repeated searches.">Copy into</HelpHeading>
              <Checkbox checked={destsChosen.includes('lake')} onChange={(e) => setDests((d) => (e.target.checked ? [...new Set([...d, 'lake' as const])] : d.filter((x) => x !== 'lake')))}>Cribl Lake</Checkbox>
              {expert && destsChosen.includes('lake') && (
                <RadioGroup name="bench-format" aria-label="Lake format" layout="horizontal" value={format} onChange={(e) => setFormat(e.target.value as 'json' | 'parquet')}>
                  <Radio value="json">JSON</Radio>
                  <Radio value="parquet">Parquet (columns: reads only the fields a search needs)</Radio>
                </RadioGroup>
              )}
              <Checkbox checked={destsChosen.includes('lakehouse')} onChange={(e) => setDests((d) => (e.target.checked ? [...new Set([...d, 'lakehouse' as const])] : d.filter((x) => x !== 'lakehouse')))}>Lakehouse</Checkbox>
              {destsChosen.includes('lakehouse') && (
                <SelectField label="Lakehouse engine" required items={engineList.map((e) => ({ id: e.id, label: e.id, description: `${e.tierSize ?? ''} ${e.status ?? ''}`.trim() }))} value={engine ?? null}
                  onChange={(k: Key | null) => k && setEngine(String(k))} placeholder={engines === undefined ? 'Loading…' : engineList.length ? 'Choose an engine' : 'No engines'}
                  helperText={typeof engines === 'string' ? `Could not list the engines (${engines}).` : 'The engine that holds and searches the copy. Make one on Datasets > New engine.'} />
              )}
            </div>
            <div className="panel stack-xs">
              <Text variant="body-md-semibold">How it copies</Text>
              {draft.copies.map((c) => (
                <div key={c.key} className="stack-xs">
                  <Text variant="body-sm-normal">{`${copyLabel(c, !!look?.array)} into ${c.datasetId}: a Search export, in chunks${c.shape === 'split' ? `, one event per ${look?.array?.field} record. Each record keeps its file's time, so every dataset answers over the same records` : ''}.`}</Text>
                  {expert && <pre className="mono trial-query">{copyQuery(spec.source, c.shape)}</pre>}
                </div>
              ))}
              {!draft.copies.length && <Text color="subtle">Choose at least one place to copy into.</Text>}
            </div>
          </>
        )}
      </div>
  );
}
/** 4. Review and start. */
export function reviewStep(v: View) {
  const { draft, draftTargets, engine, format, look, name, others, problems, repeats, setName, spec, tried, tz, warnings } = v;
  return (
      <div className="stack-md" key="s3" data-step-review>
        <TextField label="Name" value={name} placeholder={spec.name} onChange={setName} />
        <ul className="plain-list">
          <li>{`Baseline: ${spec.source.datasetId}${spec.source.kind ? ` (${spec.source.kind})` : ''}, ${fmtTime(spec.earliest, tz).slice(0, 16)} to ${fmtTime(spec.latest, tz).slice(0, 16)}.`}</li>
          {others.map((o) => <li key={o.key}>{`Also searched as it is: ${o.datasetId}${o.kind ? ` (${o.kind})` : ''}${o.from ? `, ${o.from.side} of ${o.from.runName ?? o.from.runId}` : ''}${o.earliest !== undefined ? `, own window ${fmtTime(o.earliest, tz).slice(0, 16)} to ${fmtTime(o.latest!, tz).slice(0, 16)}` : ''}.`}</li>)}
          {draft.copies.map((c) => <li key={c.key}>{`New ${c.dest === 'lake' ? `Lake dataset (${format.toUpperCase()})` : `Lakehouse dataset on ${engine}`}: ${c.datasetId}, ${copyLabel(c, !!look?.array)}, kept 7 days.`}</li>)}
          <li>{`${draft.copies.length ? 'Then a check that every copy holds what the baseline holds, and ' : ''}${searchCount(spec, draft.copies.length)} searches at most on ${draftTargets.length} ${draftTargets.length === 1 ? 'dataset' : 'datasets'} (${spec.tests.length} tests, ${repeats} ${repeats === 1 ? 'round' : 'rounds'}), one at a time.`}</li>
          {Object.keys(spec.windows ?? {}).length > 0 && <li>{`Shorter windows, the same on every dataset: ${Object.entries(spec.windows!).map(([t, w]) => `${testOf(t as BenchTestId, spec).title} reads the ${windowText(w).replace(/^Last/, 'last')}`).join('; ')}. The other searches read the whole window.`}</li>}
          <li>A search that has to wait for compute to spin up is stopped once it has and started again: spin-up is never timed.</li>
          <li>{draft.copies.length ? 'Nothing is deleted by itself: the benchmark page has Delete copies.' : 'It only reads: nothing is written or changed.'}</li>
        </ul>
        {warnings.map((w) => <Alert key={w} appearance="warning" layout="inline">{w}</Alert>)}
        {tried === 3 && problems.length > 0 && <Alert appearance="danger" layout="inline" title="Before you start">{problems.join(' ')}</Alert>}
      </div>
  );
}
