// New run sections. Step 2, Processing: chunks, run controls, validation, pacing and limits.
import { Alert, Button, Checkbox, Collapse, IconButton, NumberField, Radio, RadioGroup, RadioTile, SelectField, Text, TextField, type Key } from '@capra/core';
import { Lightbulb, Plus, Trash } from '@capra/icons';
import { type ChunkUnit } from '../../../shared/run/chunking';
import { DEFAULT_WRITE_FACTOR, FULL_COUNT_MAX_SECONDS, fmtBytes, fmtEstimate, sizeAdjective, stepChunkSize, type PresetId } from '../../../shared/plan/suggest';
import { LATE_RECOUNT_MAX_MINUTES } from '../../../shared/run/countCheck';
import { LAKE_ARRIVAL_MAX_SECONDS, LAKE_ARRIVAL_MIN_SECONDS, arrivalDelayText, arrivalWaitSeconds, waitText } from '../../../shared/run/arrival';
import { type ChunkOrder } from '../../../shared/types';
import ResultsLimitPanel from '../../components/ResultsLimitPanel';
import { describeObjects } from '../../../shared/sources/objects';
import { capacityText, overCapacityText } from '../../../shared/plan/searchCapacity';
import { appMemberIds } from '../../lib/useSearchCapacity';
import { revealAtTop } from '../../lib/stepFlow';
import { flowStartLimit } from '../../../shared/app/flow';
import { fmtNum, fmtTime, tzLabel } from '../../lib/format';
import HelpTip, { HelpHeading, WithHelp } from '../../components/HelpTip';
import EasyChunks, { ExplainSteps } from '../../components/newrun/EasyChunks';
import { easyLines } from '../../../shared/app/sectionModes';
import SectionHead, { FixInExpert, KeptFromExpert } from '../../components/newrun/SectionHead';
import StartOptions from '../../components/newrun/StartOptions';
import { EstimateSummary, ChunkOptionsTable } from '../../components/newrun/parts';
import { DEFAULT_TARGET_EVENTS, UNITS } from './constants';
import { ALL_TIME_KEY } from '../../lib/useAllTime';
import type { View } from './view';

export function timeASection(v: View) {
  const { adaptive, autoSize, bySize, chunkAmount, chunkSeconds, concurrency, delivery, earliest, estimate, eventsMax, explanation, exportMaxEvents, httpSource, latest, manualSize, maxChunks, order, preset, presets, query, rowLimit, setAutoSize, setChunkAmount, setOrder, setPreset, setSizeBy, setSuggesting, setTargetEvents, setUnit, sizeBy, sizeGen, sizingInput, sourceLimit, storage, suggesting, suggestion, targetEvents, unit } = v;
  return <>
            <div className="row">
              <Checkbox checked={autoSize} onChange={(e) => { setAutoSize(e.target.checked); if (!e.target.checked) { sizeGen.current++; setSuggesting(false); } }}>
                Recommended chunks
              </Checkbox>
              <HelpTip label="Recommended chunks" text="Counts matching events (or samples them over a long range) and picks a chunk size that keeps each chunk well under the row limit and under about 1,000,000 events, so a failure never redoes a huge search. Choose Safer, Balanced or Faster below. It updates when the query, range or row limit change. Set the size yourself to turn it off." />
              {!autoSize && (
                <Button size="sm" variant="secondary" leadingIcon={Lightbulb} onClick={() => setAutoSize(true)}
                  disabled={earliest === undefined || latest === undefined || latest <= earliest}>
                  Use recommended chunks
                </Button>
              )}
              <Text variant="body-sm-normal" color="subtle">
                {autoSize
                  ? query.trim()
                    ? 'Measures your data when the query or range changes.'
                    : 'Enter a query to size chunks from your data.'
                  : 'You are setting the chunk size yourself.'}
              </Text>
            </div>
            {suggesting && <Text variant="body-sm-normal" color="subtle">{earliest !== undefined && latest !== undefined && latest - earliest > FULL_COUNT_MAX_SECONDS ? 'Sampling six 10-minute windows across the range to estimate the data…' : 'Counting events over the range…'}</Text>}
            {estimate && !suggesting && presets.length > 1 && (
              <div className="stack-sm">
                <WithHelp label="Recommended chunk sizes" help="Three recommendations from the same estimate. Safer uses small chunks, so a failed chunk redoes little. Faster uses fewer, larger chunks with less overhead, still inside the results limit. Balanced sits between. Choosing one turns on Recommended chunks.">
                  <Text variant="body-sm-semibold">Recommended chunk sizes</Text>
                </WithHelp>
                <RadioGroup name="preset" layout="horizontal" FORCE__className="tile-grid tile-grid-3" value={autoSize ? preset : ''} onChange={(e) => { setPreset(e.target.value as PresetId); setSizeBy('time'); setAutoSize(true); }}>
                  {presets.map((p) => (
                    <RadioTile key={p.id} value={p.id} description={p.blurb} FORCE__className="tile-even">
                      {`${p.title}: ${sizeAdjective(p.suggestion)} chunks, ${fmtNum(p.suggestion.chunks)} ${p.suggestion.chunks === 1 ? 'search' : 'searches'}${p.suggestion.totalSeconds !== undefined ? `, about ${fmtEstimate(p.suggestion.totalSeconds)}` : ''}`}
                    </RadioTile>
                  ))}
                </RadioGroup>
              </div>
            )}
            {estimate && !suggesting && suggestion && (
              <EstimateSummary
                estimate={estimate}
                suggestion={suggestion}
                auto={autoSize}
                rowLimit={rowLimit}
                input={sizingInput!}
                selected={{ amount: chunkAmount, unit, seconds: chunkSeconds }}
                concurrency={concurrency}
                onUseRecommended={() => setAutoSize(true)}
                storage={storage?.s && storage.key === estimate.key && earliest !== undefined && latest !== undefined ? describeObjects(storage.s, latest - earliest, chunkSeconds, fmtBytes) : undefined}
              />
            )}
            {estimate && !suggesting && suggestion && (
              <Collapse title="How the app chose the recommended chunks" headingLevel={3}>
                <ExplainSteps explanation={explanation} />
              </Collapse>
            )}
            <div className="stack-sm">
              <RadioGroup name="size-by" aria-label="Size chunks by" layout="horizontal" value={sizeBy} onChange={(e) => setSizeBy(e.target.value as 'time' | 'events')}>
                <Radio value="time">Size chunks by time</Radio>
                <Radio value="events">Size chunks by events per search</Radio>
              </RadioGroup>
              {sizeBy === 'events' && (
                <div className="field-pair">
                  <NumberField label="Events per search, about" min={1} {...(eventsMax ? { max: eventsMax } : {})} value={targetEvents}
                    onChange={(v) => setTargetEvents(Number.isFinite(v) ? Math.min(eventsMax ?? Infinity, Math.max(1, Math.round(v))) : DEFAULT_TARGET_EVENTS)}
                    appearance={delivery === 'export' && exportMaxEvents > 0 && targetEvents > exportMaxEvents ? 'warning' : 'default'}
                    helperText={delivery === 'export' && exportMaxEvents > 0 && targetEvents > exportMaxEvents
                      ? `More than the ${fmtNum(exportMaxEvents)} events per export chunk set in Settings. Big export chunks are the ones Cribl Search drops (Unable to connect to host).`
                      : `The app picks the chunk length that holds about this many events, from the estimated event rate, so a larger number means fewer, bigger searches. Nothing is dropped.${eventsMax ? ` Up to ${fmtNum(eventsMax)}, the results limit of the app's Usage Group.` : ''}`} />
                  <Text variant="body-sm-normal">
                    {bySize
                      ? `${sizeAdjective(bySize)} chunks hold about ${fmtNum(bySize.perChunk)} events on average${bySize.busiestPerChunk > bySize.perChunk * 1.2 ? ` (up to about ${fmtNum(bySize.busiestPerChunk)} in the busiest period)` : ''}: ${fmtNum(bySize.chunks)} ${bySize.chunks === 1 ? 'search' : 'searches'}.${bySize.chunks > maxChunks ? ` That is over the ${fmtNum(maxChunks)} allowed per run; use more events per search, or split the run.` : ''}${rowLimit > 0 && sizingInput?.rowBound && bySize.busiestPerChunk > rowLimit ? ` The busiest chunks would pass the ${fmtNum(rowLimit)} results limit and be cut off.` : ''}${httpSource && sourceLimit > 0 && bySize.busiestPerChunk >= sourceLimit ? ` The busiest chunks would reach the API's ${fmtNum(sourceLimit)} per request and be cut off: use about ${fmtNum(Math.floor(sourceLimit / 2 / Math.max(1, estimate?.est?.peak ?? 1)))} events per search or fewer.` : ''}${adaptive ? ' Adaptive sizing halves chunks that turn out to hold well over this.' : ''}`
                      : suggesting
                        ? 'Waiting for the estimate…'
                        : query.trim()
                          ? 'Counts the events once you stop editing the query or range.'
                          : 'Enter a query and a time range first.'}
                  </Text>
                </div>
              )}
            </div>
            <div className="field-triple">
              <NumberField label="Chunk size" min={1} value={chunkAmount} onChange={(v) => { const n = Number.isFinite(v) ? v : 1; if (n !== chunkAmount) manualSize(); setChunkAmount(n); }} />
              <SelectField label="Unit" items={UNITS} value={unit} onChange={(k: Key | null) => { if (k && k !== unit) { manualSize(); setUnit(k as ChunkUnit); } }} />
              <SelectField
                label="Run order"
                items={[{ id: 'newest', label: 'Newest first (default)' }, { id: 'oldest', label: 'Oldest first' }]}
                value={order}
                onChange={(k: Key | null) => k && setOrder(k as ChunkOrder)}
              />
            </div>
    </>;
}

export function historyTimePanelSection(v: View) {
  const { hist, n } = v;
  return hist && (
    <div className="panel stack-md">
      <HelpHeading help="$vt_results ignores the time range, so each chunk is one whole saved search and is never split or resized.">Time and chunks</HelpHeading>
      <Text variant="body-sm-normal">{`${fmtNum(n)} ${n === 1 ? 'chunk' : 'chunks'}, one per saved search. Each keeps its own search's window as a label; nothing to set here.`}</Text>
    </div>
  );
}

export function runControlsSection(v: View) {
  const { capacity, concurrency, concurrencyCeiling, delivery, evaluating, manualSize, outside, parts, pauseSeconds, refreshSummaries, searchCap, setConcurrency, setPausePick, setStartChoice, setWaitPick, startChoice, summaries, summariesAt, summariesBusy, usageGroups, waitForEach } = v;
  return <>
            <NumberField
              label="Parallel searches at a time"
              min={1}
              max={concurrencyCeiling}
              value={concurrency}
              onChange={(v) => { const n = Number.isFinite(v) ? Math.min(concurrencyCeiling, v) : 1; if (n !== concurrency) manualSize(); setConcurrency(n); }}
              appearance={capacity && !evaluating && overCapacityText(concurrency, capacity) ? 'warning' : 'default'}
              helperText={capacity && evaluating
                ? `Up to ${fmtNum(concurrencyCeiling)}. Cribl Search allows ${fmtNum(capacity.now)} at a time now. The app's own sizing searches are running, so the searches free for the run are counted again when they finish.`
                : capacity
                ? `Up to ${fmtNum(concurrencyCeiling)}. ${capacityText(capacity)}${overCapacityText(concurrency, capacity) ? ` ${overCapacityText(concurrency, capacity)}` : ''}`
                : searchCap !== undefined && concurrency > searchCap
                  ? `Your Usage Group allows ${searchCap} searches at a time, so Cribl queues or refuses the rest and the run slows down to match. ${searchCap} or fewer is better.`
                  : `Up to ${fmtNum(concurrencyCeiling)}${capacity === null ? " (the app could not read Cribl Search's limits)" : ''}. Lower this if Cribl Search throttles new searches.`}
            />
            <div className="stack-sm">
              <Checkbox checked={waitForEach} onChange={(e) => setWaitPick(e.target.checked)}>Wait for each chunk to finish before starting the next</Checkbox>
              {waitForEach && (
                <NumberField label="Pause after each chunk (seconds)" min={0} max={3600} value={pauseSeconds}
                  onChange={(v) => setPausePick(Number.isFinite(v) ? Math.max(0, Math.min(3600, Math.round(v))) : 0)}
                  helperText="One chunk at a time: the next starts only after the last search has finished, plus this pause. Parallel searches are ignored while this is on. You can change both on the run page (Pacing)." />
              )}
              {!waitForEach && delivery === 'export' && (
                <Text variant="body-sm-normal" color="subtle">Exports put a heavy load on Cribl Search; several at once can make it drop searches (Unable to connect to host). Settings has the default for new exports.</Text>
              )}
            </div>
            <StartOptions
              value={startChoice}
              onChange={setStartChoice}
              parts={parts?.length}
              concurrency={concurrency}
              summaries={summaries}
              onRefresh={refreshSummaries}
              refreshedAt={summariesAt}
              refreshing={summariesBusy}
              outside={outside}
              usageGroups={usageGroups}
              memberIds={appMemberIds()}
              limit={searchCap}
              settingsMax={concurrencyCeiling}
            />
    </>;
}

export function timeBSection(v: View) {
  const { applySize, chunkSeconds, estimate, n, optionsShown, perChunkNow, writes } = v;
  return <>
            <div className="row">
              <Button size="sm" variant="secondary" disabled={chunkSeconds <= 60} onClick={() => { const x = stepChunkSize(chunkSeconds, -1); applySize(x.amount, x.unit); }}>Smaller chunks</Button>
              <Button size="sm" variant="secondary" onClick={() => { const x = stepChunkSize(chunkSeconds, 1); applySize(x.amount, x.unit); }}>Larger chunks</Button>
              <Text variant="body-sm-normal" color="subtle">{`${fmtNum(n)} ${n === 1 ? 'search' : 'searches'}${perChunkNow !== undefined ? `, about ${fmtNum(perChunkNow)} events each` : ''}${estimate?.est?.cost ? `, about ${fmtEstimate(chunkSeconds * estimate.est.cost * (writes ? DEFAULT_WRITE_FACTOR : 1))} per search` : ''}.`}</Text>
            </div>
            {optionsShown.length > 1 && (
              <ChunkOptionsTable options={optionsShown} selected={chunkSeconds} onUse={(o) => applySize(o.amount, o.unit)} />
            )}
    </>;
}

export function verifyBasicSection(v: View) {
  const { concurrency, delivery, exportKind, exportTag, lakeWait, n, setVerifyCounts, stagedLake, verifyCounts } = v;
  return <div className="stack-xs">
                  <Checkbox checked={verifyCounts} onChange={(e) => setVerifyCounts(e.target.checked)}>Verify counts against the source</Checkbox>
                  <Text variant="body-sm-normal" color="subtle">
                    {`After the chunks finish, the app counts what the query matches in each chunk's window and compares it with what the chunk ${
                      delivery === 'direct' ? 'sent to Stream' : delivery === 'lake' ? 'saved in the cache' : delivery === 'export' ? (exportTag ? 'wrote to the dataset (exact, from the event tags)' : 'reported writing (turn on event tags for an exact count from the dataset)') : 'returned'
                    }. Adds one count search per chunk (${fmtNum(n)}), run ${concurrency} at a time.${delivery === 'lake' ? ' It runs before delivery, and a mismatch stops automatic delivery.' : ''} Results are on the Validation tab and in the chunk table.`}
                  </Text>
                  {verifyCounts && (
                    <Alert appearance="info" layout="inline" title="Validation adds a wait after the chunks">
                      {`Each count is a search over that chunk's whole window, so it takes about as long as the chunk's own search: ${fmtNum(n)} ${n === 1 ? 'count' : 'counts'}, ${concurrency} at a time, is about ${fmtNum(Math.ceil(n / Math.max(1, concurrency)))} ${Math.ceil(n / Math.max(1, concurrency)) === 1 ? 'round' : 'rounds'} of searches.${
                        delivery === 'lake' || (delivery === 'export' && exportKind === 'lake')
                          ? ' Before counting what was written, the run waits for Lake to make the events searchable: it counts every 30 seconds until two totals match, usually under 5 minutes, at most 15.'
                          : stagedLake.length
                            ? ` This compares the source with what Stream accepted. Whether the events reached Lake is the separate Lake arrival check below, which waits ${waitText(lakeWait)} or more after the last send.`
                            : ''
                      } The run page shows a progress bar and the time left while this runs, so a long wait is not a stall.`}
                    </Alert>
                  )}
                </div>;
}

export function verifyMoreSection(v: View) {
  const { collecting, config, lakeArrival, lakeWait, lateRecount, n, setLakeArrival, setLakeWait, setLateRecount, stagedLake } = v;
  return <div className="stack-xs">
                  {!collecting && <div className="field-pair">
                    <NumberField
                      label="Recount late data after (minutes)"
                      min={0}
                      max={LATE_RECOUNT_MAX_MINUTES}
                      value={lateRecount}
                      onChange={(v) => setLateRecount(Number.isFinite(v) ? Math.max(0, Math.min(LATE_RECOUNT_MAX_MINUTES, Math.round(v))) : 0)}
                      helperText={lateRecount > 0
                        ? `${lateRecount} minutes after the run finishes, each chunk is counted again (${fmtNum(n)} count searches). Chunks that gained events are listed on the run page; nothing is resent.`
                        : '0 = off. Data indexed after a chunk ran is missed; a recount later says which windows gained events.'}
                    />
                  </div>}
                  {stagedLake.length > 0 && (
                    <div className="stack-xs">
                      <Checkbox checked={lakeArrival} onChange={(e) => setLakeArrival(e.target.checked)}>Check that the events arrived in Lake</Checkbox>
                      <Text variant="body-sm-normal" color="subtle">
                        {`After the last send, the app waits for Stream to close its staged files, then counts the run's events (by sc_route) in each Lake dataset and compares them with what was sent. Adds one count search per Lake dataset (${fmtNum(stagedLake.length)}), repeated once a minute until the events are all there.`}
                      </Text>
                      {lakeArrival ? (
                        <>
                          <div className="field-pair">
                            <NumberField
                              label="Wait after the last send (seconds)"
                              min={LAKE_ARRIVAL_MIN_SECONDS}
                              max={LAKE_ARRIVAL_MAX_SECONDS}
                              step={30}
                              value={lakeWait}
                              onChange={(v) => setLakeWait(arrivalWaitSeconds({ lakeArrivalWaitSeconds: Number.isFinite(v) ? v : LAKE_ARRIVAL_MIN_SECONDS }))}
                              helperText={`At least ${LAKE_ARRIVAL_MIN_SECONDS} (Stream's default Max file open time for a Lake Destination). Raise it if your Destination keeps files open longer; the app also waits longer by itself when it reads a longer Max file open time.`}
                            />
                          </div>
                          <Alert appearance="info" layout="inline" title={`Validation waits at least ${waitText(lakeWait)} after the last send`}>
                            {arrivalDelayText({ ...config, lakeArrivalWaitSeconds: lakeWait, lakeArrivalCheck: true })}
                          </Alert>
                        </>
                      ) : (
                        <Alert appearance="warning" layout="inline" title="Nothing checks that the events reached Lake">
                          {`The run's counts stop at what Stream accepted. Search the Lake dataset yourself ${waitText(LAKE_ARRIVAL_MIN_SECONDS)} or more after the run ends. The Stream cleanup still waits ${waitText(LAKE_ARRIVAL_MIN_SECONDS)} after the last send, so the Lake Destination isn't removed while it holds staged files.`}
                        </Alert>
                      )}
                    </div>
                  )}
                </div>;
}

export function pacingBodySection(v: View) {
  const { collecting, concurrency, launchGap, noSharing, setLaunchGap, setNoSharing, setSharingMode, setTune, sharingMode, tune } = v;
  return <div className="stack-md">
                <div className="field-pair">
                  <div className="stack-sm">
                    <Checkbox checked={tune} onChange={(e) => setTune(e.target.checked)}>Auto: tune parallel searches at a time to throughput (off: Manual)</Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      {`Starts at ${flowStartLimit(concurrency)} of your ${concurrency} and, about every 5 minutes, adds about a quarter more while events per minute keep rising. When more stops helping (often because every export goes through the Search coordinator), it steps back to the last number that helped and tries again later. Never runs more than ${concurrency}; turn it off to run ${concurrency} from the start.`}
                    </Text>
                  </div>
                  {!collecting && (
                    <div className="stack-sm">
                      <SelectField
                        label="When people run searches too"
                        items={[
                          { id: 'settings', label: 'As in Settings', description: 'Search sharing as Settings sets it for every run' },
                          { id: 'none', label: 'Don\'t slow down', description: 'For an urgent run: never slowed or paused for people\'s searches, no fair share' },
                          { id: 'advise', label: 'Tell me only', description: 'Says when people are searching; changes nothing' },
                          { id: 'ask', label: 'Ask first', description: 'Asks before slowing down, and slows down if nobody answers' },
                          { id: 'auto', label: 'Slow down by itself', description: 'Halves, or pauses, while people search; back to full when it\'s quiet' },
                        ]}
                        value={noSharing ? 'none' : sharingMode ?? 'settings'}
                        onChange={(k: Key | null) => {
                          const v = String(k ?? 'settings');
                          setNoSharing(v === 'none');
                          setSharingMode(v === 'advise' || v === 'ask' || v === 'auto' ? v : undefined);
                        }}
                        helperText="It always keeps to what Cribl Search allows the app. If an admin turned search sharing off in Settings, this run doesn't share either."
                      />
                    </div>
                  )}
                  <NumberField label="Start chunks at least (seconds) apart" min={0} max={600} value={launchGap} onChange={(v) => setLaunchGap(Number.isFinite(v) ? v : 0)}
                    helperText="So their searches, and their delivery, don't all begin together. 0 starts them together." />
                </div>
              </div>;
}

export function limitsBodySection(v: View) {
  const { adaptive, autoSplit, collecting, config, delivery, estimate, exportMaxEvents, fields, maxResults, minChunkSec, perChunkNow, retries, rowLimit, setAdaptive, setAutoSplit, setFields, setMaxResults, setMinChunkSec, setRetries, setRowLimit, setRowLimitTouched, setRunExportMax, setStallMin, setTimeoutMin, setUsageGroups, settingsExportMax, sizingInput, stallMin, timeoutMin, usageError, usageGroups } = v;
  return <div className="stack-md">
                {!collecting && (
                  <ResultsLimitPanel
                    groups={usageGroups}
                    error={usageError}
                    onGroups={setUsageGroups}
                    perChunk={perChunkNow}
                    peak={estimate?.est?.peak}
                    applies={sizingInput?.rowBound ?? true}
                    maxResults={maxResults}
                    setMaxResults={(v) => { setMaxResults(v); setRowLimitTouched(false); }}
                  />
                )}
                {!collecting && delivery === 'export' && (
                  <NumberField label="Most events per export chunk" min={0} value={exportMaxEvents} onChange={(v) => setRunExportMax(Number.isFinite(v) ? Math.max(0, Math.round(v)) : undefined)}
                    helperText={`Recommended chunks keep each export chunk under this many events, so a failed chunk redoes less. Settings uses ${fmtNum(settingsExportMax)}; 0 means no cap.`} />
                )}
                {!collecting && <div className="field-pair">
                  <NumberField label="Row limit to watch for" min={0} value={rowLimit} onChange={(v) => { setRowLimitTouched(true); setRowLimit(Number.isFinite(v) ? v : 0); }}
                    helperText="Search only and Direct to Stream chunks reaching this are flagged as possibly truncated. Exports write every event; only tee'd Lakehouse exports are capped." />
                  <div className="stack-sm">
                    <Checkbox checked={autoSplit && delivery === 'search'} disabled={delivery !== 'search'} onChange={(e) => setAutoSplit(e.target.checked)}>
                      Split chunks that hit the limit and run the halves
                    </Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      {delivery === 'search'
                        ? `Down to ${minChunkSec >= 60 && minChunkSec % 60 === 0 ? `${minChunkSec / 60}-minute` : `${minChunkSec}-second`} chunks.`
                        : delivery === 'direct'
                          ? 'Not available when sending directly: the truncated chunk has already sent its events.'
                          : 'Not needed: export writes every event. The row limit only caps the results a search job keeps.'}
                    </Text>
                  </div>
                </div>}
                {!collecting && <NumberField label="Smallest chunk a split makes (seconds)" min={1} max={86400} value={minChunkSec}
                  onChange={(v) => setMinChunkSec(Number.isFinite(v) && v >= 1 ? Math.round(v) : 60)}
                  helperText="Chunks that hit the row limit, run out of memory or time out are halved, but never below this. 60 (one minute) unless you change it." />}
                <div className="field-pair">
                  <div className="stack-sm">
                    <Checkbox checked={adaptive} onChange={(e) => setAdaptive(e.target.checked)}>Adaptive chunk sizing</Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      Once a few chunks finish, chunks that have not started are halved when the finished ones show they would come close to the row limit or the chunk timeout. Only unstarted chunks change, so nothing is redone.{delivery === 'search' ? ' A Search only chunk that times out is split in two instead of retried whole.' : ''}
                    </Text>
                  </div>
                </div>
                {!collecting && <div className="field-pair">
                  <NumberField label="Restart a chunk with no progress after (minutes)" min={0} max={1440} value={stallMin} onChange={(v) => setStallMin(Number.isFinite(v) ? v : 0)}
                    appearance={stallMin > 0 && stallMin >= timeoutMin ? 'warning' : 'default'}
                    helperText={stallMin > 0 && stallMin >= timeoutMin
                      ? `Set it below the ${timeoutMin}-minute chunk timeout, or the timeout cancels the chunk first.`
                      : 'A running search whose read and send counters stop moving is canceled and retried where that cannot duplicate data, and split in half if it stalls again. 0 turns it off.'} />
                </div>}
                <div className="field-pair">
                  <NumberField label="Automatic retries per chunk" min={0} max={10} value={retries} onChange={(v) => setRetries(Number.isFinite(v) ? v : 0)} />
                  <NumberField label="Cancel a chunk after (minutes)" min={1} max={1440} value={timeoutMin} onChange={(v) => setTimeoutMin(Number.isFinite(v) ? v : 60)} />
                </div>
                {!collecting && <>
                <Text variant="body-sm-semibold">Extra fields added to every event</Text>
                {fields.map((f, i) => (
                  <div className="row" key={i}>
                    <div className="grow"><TextField label="Field" value={f.name} onChange={(v) => setFields(fields.map((x, j) => (j === i ? { ...x, name: v } : x)))} /></div>
                    <div className="grow"><TextField label="Value" value={f.value} onChange={(v) => setFields(fields.map((x, j) => (j === i ? { ...x, value: v } : x)))} /></div>
                    <IconButton icon={Trash} aria-label="Remove field" variant="tertiary" onClick={() => setFields(fields.filter((_, j) => j !== i))} />
                  </div>
                ))}
                <div>
                  <Button size="sm" leadingIcon={Plus} onClick={() => setFields([...fields, { name: 'chunker_run', value: config.name }])}>Add field</Button>
                </div>
                </>}
              </div>;
}

export function howItRunsSectionSection(v: View) {
  const { config, evaluating, evaluatingText, howItRuns, overCapacity, pacingBody, runControls, runMode, sectionDefaults } = v;
  return <div className="panel stack-md">
      <SectionHead id="howItRuns" help="Parallel searches at a time, when the run starts, and the safeguards that keep it moving. Easy says what the app chose; Expert sets each one.">How it runs</SectionHead>
      {runMode === 'expert' ? (
        <>
          <Text variant="body-sm-normal" color="subtle">{howItRuns}</Text>
          {evaluating && <Text variant="body-sm-normal">{evaluatingText}</Text>}
          {runControls}
          {pacingBody}
        </>
      ) : (
        <>
          <Text variant="body-sm-normal">{howItRuns}</Text>
          {evaluating && <Text variant="body-sm-normal">{evaluatingText}</Text>}
          <KeptFromExpert lines={easyLines('howItRuns', config, sectionDefaults)} />
          <FixInExpert id="howItRuns" problems={overCapacity ? [overCapacity] : []} />
        </>
      )}
    </div>;
}

export function limitsSectionSection(v: View) {
  const { config, limitsBody, limitsLine, limitsMode, limitsProblems, sectionDefaults } = v;
  return <div className="panel stack-md">
      <SectionHead id="limits" help="Results per search, the row limit to watch for, splitting, retries, timeouts, stall restarts, the most events per export chunk and extra fields on every event.">Limits and retries</SectionHead>
      {limitsMode === 'expert' ? limitsBody : (
        <>
          <Text variant="body-sm-normal">{limitsLine}</Text>
          <KeptFromExpert lines={easyLines('limits', config, sectionDefaults).filter((l) => !/retr|timeout|row limit/.test(l))} />
          <FixInExpert id="limits" problems={limitsProblems} />
        </>
      )}
    </div>;
}

export function validateSectionSection(v: View) {
  const { collecting, config, delivery, exportTag, sectionDefaults, validateMode, verifyBasic, verifyMore } = v;
  return <div className="panel stack-md">
      <SectionHead id="validate" help="How the app proves every event arrived, for the delivery chosen under Destinations.">Validate</SectionHead>
      <Text variant="body-sm-normal" color="subtle">
        {collecting
          ? 'Each Collector run reports what it read and sent.'
          : delivery === 'lake'
          ? 'The Lake cache is counted and compared with what the chunks wrote before anything is delivered.'
          : delivery === 'export'
            ? exportTag ? 'Tagged events are counted exactly in the dataset after the run.' : 'Counts come from each chunk\'s export statistics.'
            : delivery === 'direct' ? 'Each chunk reports what it sent and dropped.' : 'Each chunk is counted, and chunks that reach the row limit are flagged.'}
      </Text>
      {!collecting && verifyBasic}
      {validateMode === 'expert' ? verifyMore : <KeptFromExpert lines={easyLines('validate', config, sectionDefaults)} />}
    </div>;
}

// Easy's Chunks: what was chosen and why, and a way into Expert.
export function easyChunksSection(v: View) {
  const { autoSize, collecting, concurrency, config, explanation, n, query, setChunksMode, splunkPaged, suggesting } = v;
  return <EasyChunks
      explanation={collecting ? {
        headline: `${fmtNum(n)} Collector ${n === 1 ? 'run' : 'runs'} of ${config.chunkLabel}, ${concurrency} at a time, over the time range set in Sources.`,
        steps: [{ title: 'How the size is set', text: 'Stream Replay runs no search first, so nothing is counted before the run. Each chunk is one Collector run over its own window, back to back with no gaps or overlaps; each run reports what it read and sent. Expert sets the size and how many run at once.' }],
      } : query.trim() || splunkPaged ? explanation : { ...explanation, headline: 'Enter a query in step 1, and the app sizes the chunks from your data.' }}
      measuring={suggesting}
      kept={!autoSize ? `Keeps the chunks you copied: ${fmtNum(n)} ${n === 1 ? 'chunk' : 'chunks'} of ${config.chunkLabel}, ${concurrency} at a time. Expert can change them or turn Recommended chunks back on.` : undefined}
      onExpert={() => setChunksMode('expert')}
    />;
}

// Processing shows the range set in Sources as one line, instead of a second set of fields (both views).
export function rangeLineSection(v: View) {
  const { allTimeWaiting, earliest, endsNow, extentKey, findingAllTime, goStep, latest, quickKey, stopFind, tz, view, wantAllTime } = v;
  return <div className="row-between">
      <div className="row-tight">
        <Text variant="body-sm-semibold">Time range</Text>
        <Text variant="body-sm-normal">{findingAllTime
          ? 'All time: still finding where the data starts. The range and the chunks below update when it is found, and Start waits for it.'
          : wantAllTime && !extentKey && allTimeWaiting ? 'All time: found once the source is chosen in Sources.'
          : earliest !== undefined && latest !== undefined && latest > earliest
          ? `${quickKey === ALL_TIME_KEY ? 'All time: ' : ''}${fmtTime(earliest, tz)} to ${endsNow ? 'now' : fmtTime(latest, tz)} (${tzLabel(tz)})`
          : 'Not set yet'}</Text>
        {findingAllTime && <Button size="sm" variant="tertiary" onClick={stopFind}>Stop</Button>}
      </div>
      <Button size="sm" variant="tertiary" onClick={() => view === 'wizard' ? goStep(0) : revealAtTop(document.querySelector('[data-section="range"]'), 16)}>Change</Button>
    </div>;
}

export function chunksSectionSection(v: View) {
  const { easy, easyChunks, hist, historyTimePanel, rangeLine, timeA, timeB } = v;
  return hist ? historyTimePanel : (
    <div className="panel stack-md">
      <SectionHead id="chunks" help="How the range is cut into chunks. Easy measures your data and picks the size, and says why; Expert sets the size, the order and Safer, Balanced or Faster yourself.">Chunks</SectionHead>
      {rangeLine}
      {easy ? easyChunks : <>{timeA}{timeB}</>}
    </div>
  );
}

export function processingSectionsSection(v: View) {
  const { chunksSection, collecting, howItRunsSection, limitsSection, tagsPanel, validateSection } = v;
  return <>
      {chunksSection}
      {howItRunsSection}
      {limitsSection}
      {validateSection}
      {!collecting && tagsPanel}
    </>;
}
