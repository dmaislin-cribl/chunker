// New run sections. Step 1, Sources: the time range, the search or the Collector source, history, event time.
import ComputeStatusLine from '../../components/ComputeStatusLine';
import { Alert, Button, Collapse, NumberField, SelectField, Text, TextArea, TextField, Toast, ToggleButtonGroup, type Key } from '@capra/core';
import { EventList } from '../../components/EventList';
import { Copilot, Search, Table as TableIcon } from '@capra/icons';
import { PROVISIONING_TEXT } from '../../../shared/api';
import { CUSTOM_URL_GROUP, withDatasets } from '../../../shared/plan/query';
import FieldsDrawer from '../../components/FieldsDrawer';
import EventTimePanel from '../../components/newrun/EventTimePanel';
import EventSizeCheck from '../../components/newrun/EventSizeCheck';
import { METHOD_TEXT } from '../../../shared/sources/dataExtent';
import { rangeAdviceText } from '../../../shared/sources/objectsRange';
import BillyDrawer from '../../components/BillyDrawer';
import { CollectSourcePanel } from '../../components/newrun/CollectPanel';
import ApproachAdvice from '../../components/newrun/ApproachAdvice';
import { floorToHour, fmtDuration, fmtNum, fmtTime, toInputSeconds, toInputValue, tzLabel } from '../../lib/format';
import { TimeRangePicker } from '../../components/TimeRangePicker';
import SectionHead, { KeptFromExpert } from '../../components/newrun/SectionHead';
import SplunkPanel from '../../components/SplunkPanel';
import { TEST_MAX_EVENTS, TEST_MIN_EVENTS, TEST_SHOWN, testEventsOf, rangeForSpan, testOverItems, type TestOver } from '../../../shared/plan/testWindow';
import VendorPanel from '../../components/VendorPanel';
import { vendorById } from '../../../shared/sources/vendors';
import { QueryTips } from '../../components/newrun/parts';
import { SETTLE_SECONDS, nowSec } from './constants';
import HistoryPanel from '../../components/newrun/HistoryPanel';
import { settledQuickRange, TimeZoneToggle } from '../../lib/useAllTime';
import { LineageNotice } from '../../components/newrun/LineageNotice';
import { reads } from '../../lib/criblData';
import type { View } from './view';


// Sections of the page. The step-by-step wizard and the one-page form show the same blocks, so
// both edit one draft and follow the same rules.
// Start, End and quick ranges: set in step 1 (Data), above the query, for Test query and the run; step 2 shows it as one line.
export function rangePickerSection(v: View) {
  const { allTime, applyLineage, bucketAdvice, bucketChecking, changeTz, dropAllTime, earliest, endText, endsNow, extentNow, kept, latest, lineage, lineageUndo, query, quickKey, rangeMode, setEndText, setLineageUndo, setQuery, setQuickKey, setSettledNote, setStartText, setTrimmed, setTz, settledNote, showErr, trimmed, tz } = v;
  return <>
            <SectionHead id="range" help="The whole range the run covers, split into back-to-back chunks with no gaps or overlaps. Click the range to pick it the way Cribl Search does (quick selections, relative times like -7d@d, a calendar). Expert adds the Date range and Around tabs, and Copy and Paste date range in Search's own format." extra={
              <TimeZoneToggle tz={tz} onChange={changeTz} />} />
            <TimeRangePicker
              mode={rangeMode}
              earliest={earliest}
              latest={latest}
              endsNow={endsNow}
              tz={tz}
              nowSec={nowSec}
              quickKey={quickKey}
              label={allTime.picker.label}
              error={showErr(earliest === undefined || latest === undefined) ? 'Choose a time range.' : earliest !== undefined && latest !== undefined && latest <= earliest ? 'The end must be after the start.' : undefined}
              onChange={(r) => {
                dropAllTime();
                const z = r.tz ?? tz;
                if (z !== tz) setTz(z);
                setStartText(toInputSeconds(r.earliest, z));
                setEndText(r.endsNow ? 'now' : toInputSeconds(r.latest, z));
                setSettledNote(false);
                setQuickKey(undefined);
              }}
              onQuick={(sec, key) => {
                dropAllTime();
                // Quick ranges end SETTLE_SECONDS ago (the newest minutes are still arriving); the note below says so.
                const r = settledQuickRange(sec, tz, nowSec());
                setEndText(toInputValue(r.latest, tz));
                setStartText(toInputValue(r.earliest, tz));
                setSettledNote(r.shifted);
                setQuickKey(key.replace(/^-/, ''));
              }}
              allTime={allTime.picker.allTime}
            />
            {allTime.status}
            {lineage && (
              <LineageNotice s={lineage} tz={tz} earliest={earliest} latest={latest} query={query}
                undo={lineageUndo?.datasetId === lineage.datasetId ? () => { setStartText(lineageUndo.start); setEndText(lineageUndo.end); setLineageUndo(undefined); } : undefined}
                onUse={() => { applyLineage(lineage); setLineageUndo(undefined); }}
                onQuery={(q) => { setQuery(q); Toast.success('Query updated. It reads only the final attempt of each chunk.'); }} />
            )}
            {trimmed && earliest === trimmed.to && (
              <Alert appearance="info" layout="inline" title="Starts at the data's first event"
                action={{ label: 'Undo', onClick: () => { kept.current.add(trimmed.key); setStartText(trimmed.from); setTrimmed(undefined); } }}>
                {`The range started well before the data, so it now starts at ${fmtTime(trimmed.to, tz).slice(0, 16)}, the hour of the first event (${extentNow?.x ? METHOD_TEXT[extentNow.x.method] : 'found for these datasets'}). Chunks before it would all be empty. Undo keeps your start.`}
              </Alert>
            )}
            {bucketChecking && <Text variant="body-sm-normal" color="subtle">No objects in the bucket for this range. Looking for where the bucket&apos;s objects are (a listing; nothing is read)…</Text>}
            {bucketAdvice && (() => {
              const words = rangeAdviceText(bucketAdvice, (x) => `${fmtTime(x, tz).slice(0, 16)}`);
              const a = bucketAdvice;
              return (
                <Alert appearance={a.kind === 'narrower' ? 'info' : 'warning'} layout="inline" title={words.title}
                  {...(a.earliest !== undefined && a.latest !== undefined ? { action: { label: 'Use this time range', onClick: () => {
                    setStartText(toInputSeconds(a.earliest!, tz)); setEndText(toInputSeconds(a.latest!, tz)); setSettledNote(false); setQuickKey(undefined);
                    Toast.success(`Time range set to ${fmtTime(a.earliest!, tz).slice(0, 16)} – ${fmtTime(a.latest!, tz).slice(0, 16)}, where the bucket has objects.`);
                  } } } : {})}>
                  {`${words.text} Times are ${tzLabel(tz)}; from when each object was written (lastModified).`}
                </Alert>
              );
            })()}
            {latest !== undefined && earliest !== undefined && latest > earliest && latest > nowSec() - SETTLE_SECONDS ? (
              <Alert appearance="warning" layout="inline" title="The range ends at or near now">
                {`Events indexed after a chunk runs are missed, and the newest minutes are often still arriving. Ending the range ${SETTLE_SECONDS / 60} minutes ago avoids most of that; Recount late data (Processing) reports what was missed.`}
                <div className="row-tight">
                  <Button size="sm" variant="primary" onClick={() => {
                    const end = Math.floor((nowSec() - SETTLE_SECONDS) / 60) * 60;
                    setEndText(toInputValue(end, tz));
                    setSettledNote(true);
                  }}>{`End ${SETTLE_SECONDS / 60} minutes ago`}</Button>
                </div>
              </Alert>
            ) : settledNote && latest !== undefined ? (
              <Alert appearance="info" layout="inline" title={`Ends ${SETTLE_SECONDS / 60} minutes ago`}>
                {`The range now ends at ${latest !== undefined ? fmtTime(latest, tz) : endText.replace('T', ' ')}, ${SETTLE_SECONDS / 60} minutes before you set it, because the newest events are often still arriving and a chunk that runs before they land misses them. To see anything that arrives later anyway, turn on Recount late data (Processing).`}
                <div className="row-tight">
                  <Button size="sm" variant="tertiary" onClick={() => { setEndText(toInputValue(Math.floor(nowSec() / 60) * 60, tz)); setSettledNote(false); }}>End now instead</Button>
                </div>
              </Alert>
            ) : null}
    </>;
}

export function searchBodySection(v: View) {
  const { advisorContext, allTimeOk, allTips, applyRecommendation, billyOpen, builtBy, countBy, delivery, earliest, fieldsOpen, fieldsSample, hist, httpSource, issues, latest, name, nameTyped, plan, projected, provAdvice, query, queryDataset, queryDatasets, queryView, rangePicker, renaming, runTest, searchDatasets, searchMode, setAllTips, setBillyOpen, setEndText, setFieldsOpen, setName, setNameTyped, setQuery, setQueryView, setQuickKey, setRenaming, setSettledNote, setSourceLimit, setSplEdit, setStartText, setTestEvents, setTestOver, setTestShowAll, setTimeArgsUndo, showErr, simpleQuery, sourceError, sourceItems, sourceLimit, sourceQuery, splEdit, splunkDraft, splunkOn, splunkPaged, test, testEventsIn, testLabel, testN, testOn, testOver, testShowAll, testSpan, timeAdvice, tips, tz, undoable, vendorOn, vendorParts, view } = v;
  return <>
            <SectionHead id="search" help="The query each chunk runs. Pick a dataset to set dataset=, and Test query to check results before starting. Don't add export or send yourself; Delivery adds them. Expert adds Simple or KQL, the API limit, Test over, events to read, Fields and every query tip.">{splunkOn ? 'Time range, name and search' : 'Search'}</SectionHead>
            <div className="stack-sm">{rangePicker}</div>
            {!builtBy && <SelectField
              label="Datasets"
              selectionMode="multiple"
              canSearch
              showSelectAllButton={false}
              placeholder={searchDatasets ? 'Choose one or more datasets' : sourceError ? 'Type it in the query instead' : 'Loading datasets…'}
              items={sourceItems}
              value={queryDatasets.filter((d) => sourceItems.some((i) => i.id === d))}
              onChange={(keys: Set<Key>) => setQuery((q) => withDatasets(q, [...keys].map(String)))}
              helperText={
                sourceError
                  ? `Could not list datasets: ${sourceError}`
                  : queryDatasets.length > 1
                    ? `Reads all ${queryDatasets.length} in one search, to the same destination.`
                    : 'Sets dataset="…" in the query. Pick several to read them together.'
              }
            />}
            {!hist && <ComputeStatusLine v2={queryDatasets.filter((id) => searchDatasets?.find((d) => d.id === id)?.searchVersion === 'v2')} />}
            {searchMode === 'easy' && !renaming && name.trim() ? (
              <div className="row-tight">
                <Text variant="body-sm-normal">{`Run name: ${name}`}</Text>
                <Button size="sm" variant="tertiary" onClick={() => setRenaming(true)}>Rename</Button>
              </div>
            ) : <TextField label="Run name" value={name} onChange={(v) => { setName(v); setNameTyped(true); }} placeholder="Backfill firewall logs" helperText={nameTyped ? 'Shown in Runs and in the cache dataset description.' : 'Filled in for you (what it does, the datasets it reads, then YYYYMMDDHHmm). Type over it to rename.'} />}
            {sourceQuery && searchMode === 'expert' && (
              <div className="row-between">
                <Text variant="body-sm-semibold">Query</Text>
                <ToggleButtonGroup aria-label="Query view" size="sm" disallowEmptySelection selectedKeys={new Set([queryView])}
                  onSelectionChange={(k) => setQueryView(([...k][0] as 'simple' | 'advanced') ?? queryView)}
                  items={[{ key: 'simple', text: builtBy === 'Splunk' ? 'Simple (SPL)' : 'Simple' }, { key: 'advanced', text: 'Advanced (KQL)' }]} />
              </div>
            )}
            {simpleQuery && splunkOn && !splunkDraft.ownSpl && !splEdit && sourceQuery!.value.trim() ? (
              <div className="row-between">
                <div className="stack-xs grow">
                  <Text variant="body-sm-semibold">Splunk search (SPL)</Text>
                  <div className="mono">{sourceQuery!.value}</div>
                  <Text variant="body-sm-normal" color="subtle">Built from What to copy.</Text>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setSplEdit(true)}>Edit SPL</Button>
              </div>
            ) : simpleQuery ? (
              <TextArea
                label={sourceQuery!.label}
                required={sourceQuery!.required}
                autoSize={{ minRows: 3, maxRows: 14 }}
                value={sourceQuery!.value}
                onChange={sourceQuery!.set}
                placeholder={sourceQuery!.placeholder}
                appearance={showErr(sourceQuery!.required && !sourceQuery!.value.trim()) ? 'danger' : 'default'}
                helperText={sourceQuery!.help}
              />
            ) : (
              <TextArea
              label="KQL query"
              required
              autoSize={{ minRows: 4, maxRows: 14 }}
              value={query}
              onChange={setQuery}
              readOnly={!!builtBy}
              placeholder={builtBy ? `Built from the ${builtBy} settings above${vendorOn && !vendorParts?.connected ? ', once you connect' : ''}` : 'dataset="my_dataset" | where status >= 500'}
              appearance={showErr(!query.trim()) && !builtBy ? 'danger' : 'default'}
              helperText={splunkOn
                ? (sourceQuery ? 'Read-only: built from your SPL (Simple) and the Splunk connection. It passes the SPL and each chunk\'s window to Splunk, gives each event its own time and drops Splunk\'s internal fields.' : 'Built from the Splunk settings above (change them there). It passes your SPL to Splunk, gives each event its own time and drops Splunk\'s internal fields.')
                : builtBy
                ? `Built from the ${builtBy} settings above (change them there). It passes your query and each chunk's window to ${builtBy}'s API, gives each event its own time and drops the call's arguments.`
                : "Don't add a time range (each chunk supplies its own) or a send operator (Delivery adds it). For a Generic HTTP API dataset, pass the range as arguments with startTime='{{earliest}}' endTime='{{latest}}': each search fills in its own window."}
            />
            )}
            {issues.map((i) => (
              <Alert key={i.message} layout="inline" appearance={i.level === 'error' ? 'danger' : 'warning'}>{i.message}</Alert>
            ))}
            {httpSource && !splunkPaged && !vendorOn && !simpleQuery && searchMode === 'expert' && (
              <div className="field-pair">
                <NumberField label="API limit per request (optional)" min={0} value={sourceLimit}
                  onChange={(v) => setSourceLimit(Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0)}
                  helperText="Most events per call when the API can't page (Exabeam: 3,000). Chunks stay at half of it; 0 = no limit." />
              </div>
            )}
            {timeAdvice && !builtBy && (
              <Alert layout="inline" appearance={timeAdvice.level}
                {...(undoable && !timeAdvice.fix ? { action: { label: 'Undo', onClick: () => { setQuery(undoable.before); setTimeArgsUndo(undefined); } } } : {})}
                {...(timeAdvice.fix ? { action: { label: provAdvice ? 'Add the time arguments' : 'Use time tokens', onClick: () => { setQuery(timeAdvice.fix!); Toast.success(provAdvice ? 'Added the API\'s time arguments with {{earliest}} and {{latest}}. Check it with Test query.' : 'Replaced the fixed dates with {{earliest}} and {{latest}}. Check it with Test query.'); } } } : {})}>
                {undoable ? `Added ${provAdvice?.params.filter((x) => x.time && !x.reserved).map((x) => x.name).join(' and ') ?? 'the time arguments'} to the query, so each chunk asks the API for its own window. ` : ''}{timeAdvice.message}
              </Alert>
            )}
            {tips.length > 0 && (
              <QueryTips tips={allTips && searchMode === 'expert' ? tips : tips.slice(0, 3)} more={allTips || searchMode === 'easy' ? 0 : Math.max(0, tips.length - 3)} onMore={() => setAllTips(true)} onFix={(q) => setQuery(q)} />
            )}
            <div className="row">
              <Button leadingIcon={Search} onClick={runTest} disabled={!query.trim() || (testOn === 'first' && !plan.length) || (testOn === 'range' && (earliest === undefined || latest === undefined || latest <= earliest))} pending={test?.state === 'running'}>
                Test query
              </Button>
              <Button variant="secondary" leadingIcon={Copilot} onClick={() => setBillyOpen(true)}>Ask Chunker</Button>
              {searchMode === 'expert' && <Button variant="secondary" leadingIcon={TableIcon} onClick={() => setFieldsOpen(true)} disabled={!queryDataset || (!!builtBy && !fieldsSample)}>
                {builtBy ? (projected ? `Fields: ${projected.length} kept` : 'Fields') : queryDataset ? (projected ? `Fields: ${projected.length} kept` : queryDatasets.length > 1 ? `Fields in ${queryDatasets.length} datasets` : `Fields in ${queryDataset}`) : 'Fields'}
              </Button>}
            </div>
            {searchMode === 'easy' && <KeptFromExpert lines={[
              ...(sourceQuery && queryView === 'advanced' ? ['the query shown as KQL'] : []),
              ...(sourceLimit > 0 && httpSource ? [`API limit ${fmtNum(sourceLimit)} per request`] : []),
              ...(testOver !== 'all' ? [`Test over: ${testOverItems(allTimeOk).find((i) => i.id === testOver)?.label ?? testOver}`] : []),
              ...(testEventsIn !== undefined && testN !== testEventsOf(undefined) ? [`Test query reads ${fmtNum(testN)} events`] : []),
              ...(projected ? [`${projected.length} fields kept`] : []),
            ]} />}
            {searchMode === 'expert' && <div className="row">
              <SelectField label="Test over" items={testOverItems(allTimeOk)} value={testOn} onChange={(k: Key | null) => setTestOver((k ?? 'range') as TestOver)} />
              {!splunkPaged && (
                <NumberField label="Events to read" min={TEST_MIN_EVENTS} max={TEST_MAX_EVENTS} step={10} value={testN}
                  helperText={`${TEST_MIN_EVENTS} to ${fmtNum(TEST_MAX_EVENTS)}; 20 by default.`} onChange={(n: number) => setTestEvents(Number.isFinite(n) ? n : undefined)} />
              )}
            </div>}
            <Text variant="body-sm-normal" color="subtle">{testOn === 'all' ? `Test query runs it over all time with | limit ${fmtNum(testN)} and no sort, so Cribl stops at the first ${fmtNum(testN)} events it finds, and says when they start and end: use that to set the time range. Nothing is sent or copied.` : `Test query runs it with | limit ${fmtNum(testN)} over ${testLabel}${builtBy ? `, asking ${builtBy} for that window` : ", with {{earliest}} and {{latest}} filled from it"}. Nothing is sent or copied. ${testOver === 'range' ? (view === 'wizard' ? 'That is the Time range above, which the run covers too.' : 'The time range is set below.') : 'The run itself covers the Time range above.'}${builtBy && !splunkPaged ? ' Fields samples the same window.' : ''}`}</Text>
            {!allTimeOk && testOver === 'all' && <Text variant="body-sm-normal" color="subtle">{`All time isn't offered here: ${builtBy ? `${builtBy} would be asked for everything it holds` : httpSource ? 'a Generic HTTP API dataset would be asked for everything it holds' : '{{earliest}} and {{latest}} would be filled with 1970'}, so the test uses the run's time range.`}</Text>}
            <FieldsDrawer datasetIds={queryDatasets} v2Datasets={queryDatasets.filter((id) => searchDatasets?.find((d) => d.id === id)?.searchVersion === 'v2')} query={query} isOpen={fieldsOpen} onClose={() => setFieldsOpen(false)} onCountBy={countBy} {...(fieldsSample ? { sample: fieldsSample } : {})}
              onProject={(q) => setQuery(q)} />
            <BillyDrawer
              isOpen={billyOpen}
              onClose={() => setBillyOpen(false)}
              context={advisorContext}
              delivery={delivery}
              onApplyQuery={(q) => { setQuery(q); Toast.success('Query updated. Check it with Test query.'); }}
              onApply={applyRecommendation}
            />
            {test?.state === 'running' && test.provisioning && (
              <Text variant="body-sm-normal" color="subtle">{`Cribl Search: ${PROVISIONING_TEXT[test.provisioning]} The first search on a dataset after a quiet spell waits for compute to start; the test carries on by itself.`}</Text>
            )}
            {test?.state === 'error' && <Alert appearance="danger" title="Test search failed">{test.message ?? 'Unknown error'}</Alert>}
            {test?.state === 'done' && (
              <div className="stack-sm">
                <Text variant="body-sm-semibold">
                  {test.rows?.length ? (test.all ? `${fmtNum(test.rows.length)} events${test.rows.length >= testN ? ` (the first ${fmtNum(testN)} found; there may be more)` : ' (all there are)'}` : `${test.rows.length} sample events`) : test.all ? 'No events match, over all time' : builtBy ? `${builtBy} found no events in the test window` : 'No events matched in the test window'} · {fmtDuration(test.ms)}
                </Text>
                {test.window && <Text variant="body-sm-normal" color="subtle">Window: {test.window}</Text>}
                {test.all && testSpan && (() => {
                  const r = rangeForSpan(testSpan, (x) => floorToHour(x, tz));
                  const same = earliest === r.earliest && latest === r.latest;
                  return (
                    <Alert layout="inline" appearance="info" title={`These events run from ${fmtTime(testSpan.earliest, tz)} to ${fmtTime(testSpan.latest, tz)} (${tzLabel(tz)})`}>
                      {test.rows!.length >= testN ? `That is where the first ${fmtNum(testN)} events Cribl found fall; the data can reach further either side. ` : 'That is all the data the query matches. '}
                      {same ? 'The time range is set to it.' : `Set the time range to ${fmtTime(r.earliest, tz).slice(0, 16)} – ${fmtTime(r.latest, tz).slice(0, 16)} (whole hours) to cover them.`}
                      {!same && <div className="row-tight"><Button size="sm" variant="secondary" onClick={() => { setStartText(toInputSeconds(r.earliest, tz)); setEndText(toInputSeconds(r.latest, tz)); setSettledNote(false); setQuickKey(undefined); }}>Use this time range</Button></div>}
                    </Alert>
                  );
                })()}
                {!test.rows?.length && builtBy && <Text variant="body-sm-normal" color="subtle">{`The search ran and ${builtBy} answered; it holds nothing for that window. Try a wider Test over (for example Last 24 hours) or check the query.`}</Text>}
                {simpleQuery && sourceQuery && <div className="mono">{sourceQuery.value}</div>}
                {test.filled && (simpleQuery ? <Collapse title="The full query Cribl ran" headingLevel={4}><div className="mono">{test.filled}</div></Collapse> : <div className="mono">{test.filled}</div>)}
                {test.stamped && (
                  <Alert layout="inline" appearance="warning">
                    These events carry no time of their own: Cribl stamped each with the window&apos;s end. Unless the API gets each chunk&apos;s time range, every chunk returns these same events again and delivers another copy.
                  </Alert>
                )}
                {!!test.rows?.length && (
                  <>
                    {test.dataset && test.range && <EventSizeCheck datasetId={test.dataset} rows={test.rows} earliest={test.range.earliest} latest={test.range.latest} />}
                    <EventList rows={testShowAll ? test.rows : test.rows.slice(0, TEST_SHOWN)} tz={tz} label="Sample events" />
                    {test.rows.length > TEST_SHOWN && !testShowAll ? (
                      <div className="row-tight">
                        <Text variant="body-sm-normal" color="subtle">{`Showing ${TEST_SHOWN} of ${fmtNum(test.rows.length)} events.`}</Text>
                        <Button size="sm" variant="tertiary" onClick={() => setTestShowAll(true)}>{`Show all ${fmtNum(test.rows.length)}`}</Button>
                      </div>
                    ) : test.rows.length > 3 && <Text variant="body-sm-normal" color="subtle">{`All ${fmtNum(test.rows.length)} events. Click one to see its fields.`}</Text>}
                  </>
                )}
              </div>
            )}
    </>;
}

// 1.3.119: Stream Replay's time range comes first in Sources: the Collector checks (access, sample)
// run over its first chunk, so the range is set before them.
export function collectSourcePanelSection(v: View) {
  const { chunkSeconds, collect, earliest, groupItems, latest, rangePicker, setCollect, settings, showErr } = v;
  return <>
    <div className="panel stack-sm">{rangePicker}</div>
    <CollectSourcePanel value={collect} onChange={setCollect} groupItems={groupItems.filter((g) => g.id !== CUSTOM_URL_GROUP)} lakeId={settings.lakeId} showErr={showErr} firstChunk={{ earliest: earliest ?? 0, latest: Math.min(latest ?? 0, (earliest ?? 0) + (chunkSeconds || 3600)) }} />
    </>;
}

export function searchPanelSection(v: View) {
  const { applyAdvice, earliest, goalVendor, keptAdvice, latest, replayAdvice, searchBody, searchDatasets, setEndText, setKeptAdvice, setSearchDatasets, setSplunkDraft, setStartText, setVendorDraft, splunkDraft, splunkOn, submitted, triedStep, tz, vendorDraft, vendorOn } = v;
  return <>
          {vendorOn ? (
            <VendorPanel
              goal={goalVendor ?? (vendorById(vendorDraft.vendor)?.generic ? 'api' : vendorDraft.vendor)}
              draft={vendorDraft}
              onChange={setVendorDraft}
              datasets={searchDatasets}
              showErrors={submitted || triedStep === 0}
              onDatasetsChanged={() => reads.searchDatasets(true).then(setSearchDatasets)}
            />
          ) : null}
          {splunkOn && (
            <SplunkPanel
              draft={splunkDraft}
              onChange={setSplunkDraft}
              datasets={searchDatasets}
              showErrors={submitted || triedStep === 0}
              onDatasetsChanged={() => reads.searchDatasets(true).then(setSearchDatasets)}
              onUseRange={(e, l) => { setStartText(toInputValue(e, tz)); setEndText(toInputValue(l, tz)); }}
              range={{ earliest, latest }}
            >
              <div className="stack-md">{searchBody}</div>
            </SplunkPanel>
          )}
          {!splunkOn && <div className="panel stack-md">{searchBody}</div>}
          {/* 1.3.127: said here, on the first step, so a bulk move doesn't get set up as a search first. */}
          {replayAdvice && !keptAdvice.has('use-replay') && (
            <div data-replay-advice>
              <ApproachAdvice advice={[replayAdvice]} kept={keptAdvice} onApply={applyAdvice} onKeep={(id) => setKeptAdvice((k) => new Set(k).add(id))} onReconsider={() => undefined} />
            </div>
          )}
        </>;
}

export function historyPanelSection(v: View) {
  const { choice, hist, setChoice, setHist, tz } = v;
  return hist && (
    <HistoryPanel hist={hist} tz={tz} onChange={setHist} onSearchInstead={() => { setHist(undefined); if (choice === 'search') setChoice('direct'); }} />
  );
}

export function eventTimePanelSection(v: View) {
  const { collecting, delivery, eventField, eventKeepSource, eventTimeOn, eventUnit, eventWindow, eventZone, query, setEventField, setEventKeepSource, setEventTimeOn, setEventUnit, setEventZone, srcAdvice, test, timeSuggestion } = v;
  return <EventTimePanel
            on={eventTimeOn} setOn={setEventTimeOn}
            field={eventField} setField={setEventField}
            unit={eventUnit} setUnit={setEventUnit}
            zoneMinutes={eventZone} setZoneMinutes={setEventZone}
            keepSource={eventKeepSource} setKeepSource={setEventKeepSource}
            suggestion={collecting ? undefined : timeSuggestion}
            advice={srcAdvice} writes={delivery !== 'search'}
            query={query}
            {...(eventWindow ? { window: eventWindow } : {})}
            {...(test?.state === 'done' && test.rows?.length && !test.stamped ? { testRows: test.rows } : {})}
          />;
}

export function eventTimeSourceSection(v: View) {
  const { collecting, eventTimePanel, hist, showEventTime } = v;
  return hist || collecting ? null : showEventTime ? eventTimePanel : (
    <div className="panel">
      <Collapse title="Advanced: time for each event (partition time)" headingLevel={2}>{eventTimePanel}</Collapse>
    </div>
  );
}
