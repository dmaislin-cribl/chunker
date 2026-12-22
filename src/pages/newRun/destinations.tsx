// New run sections. Step 3, Destinations: delivery and its target, event tags, alerts, and the Start safeguards.
import { Alert, Button, Checkbox, NumberField, RadioGroup, RadioTile, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { Database, Lakehouse, Search, Stream, Upload } from '@capra/icons';
import { CUSTOM_URL_GROUP } from '../../../shared/plan/query';
import { type RunConfig } from '../../../shared/types';
import LakehouseTarget from '../../components/LakehouseTarget';
import EventTagsPanel from '../../components/EventTagsPanel';
import LakeLayoutFields from '../../components/newrun/LakeLayoutFields';
import RunAlertPanel from '../../components/RunAlertPanel';
import DestinationsPanel from '../../components/newrun/DestinationsPanel';
import StreamTargetPanel from '../../components/newrun/StreamTargetPanel';
import { OverlapWarning, SecretFindings } from '../../components/newrun/Safeguards';
import { CollectTargetPanel } from '../../components/newrun/CollectPanel';
import StreamCapacity from '../../components/newrun/StreamCapacity';
import ApproachAdvice from '../../components/newrun/ApproachAdvice';
import { fmtNum } from '../../lib/format';
import DeliveryExplainer, { DELIVERY_ICON } from '../../components/DeliveryExplainer';
import HelpTip, { HelpHeading } from '../../components/HelpTip';
import SectionHead, { FixInExpert } from '../../components/newrun/SectionHead';
import { LakeVersionField, DELIVERY_LABEL, type DeliveryChoice } from '../../components/newrun/parts';
import type { View } from './view';


// Warnings that need a tick or a choice before Start. The wizard shows them in its Review step,
// next to the list of what still blocks Start; otherwise they are in the Summary card.
export function safeguardsSection(v: View) {
  const { ackOverlap, ackSecrets, approval, delivery, findings, limit, maxChunks, n, onStart, overlaps, parts, setAckOverlap, setAckSecrets, tz } = v;
  return <>
      {approval.length > 0 && (
        <Alert appearance="warning" layout="inline" title="Needs approval to start">
          <ul className="tight-list">{approval.map((a) => <li key={a}>{a}</li>)}</ul>
          <Text variant="body-sm-normal">Start asks you to confirm by typing the run name, and the run records who approved it. Change the thresholds in Settings.</Text>
        </Alert>
      )}
      <SecretFindings findings={findings} ack={ackSecrets} setAck={setAckSecrets} />
      <OverlapWarning overlaps={overlaps} tz={tz} ack={ackOverlap} setAck={setAckOverlap} />
      {parts && (
        <Alert appearance="info" layout="inline" title={`Too many chunks for one run: split it into ${parts.length} runs`}
          action={{ label: `Start ${parts.length} runs`, onClick: () => onStart(true) }}>
          {`${fmtNum(n)} chunks is over the ${fmtNum(maxChunks)} allowed per run (${limit.why}). The app can create ${parts.length} runs of about ${fmtNum(Math.ceil(n / parts.length))} chunks each, with no gaps or overlaps, started as chosen in "How the runs start". Or use a larger chunk size.${delivery === 'search' ? ' Each part\'s searches push the previous part\'s out of Search history, so read or export each part\'s results before the next part runs.' : ''}`}
        </Alert>
      )}
    </>;
}

export function deliveryPanelSection(v: View) {
  const { advice, applyAdvice, builtBy, choice, deliveryMode, deliveryOpen, goal, hist, keptAdvice, replayAdvice, setChoice, setDeliveryOpen, setKeptAdvice, splunkOn, teeNote, vendorOn, view } = v;
  return <div className="panel stack-md">
            <SectionHead id="delivery" help="Where each chunk's events go: straight to Stream, a Lake cache you send from once, a Lake or Lakehouse dataset you keep, or nowhere (Search only). Expert adds what each method does.">Delivery</SectionHead>
            {teeNote && <Alert appearance="info" layout="inline">{teeNote}</Alert>}
            {goal?.migrate && <Text variant="body-sm-normal" color="subtle">{`Choose where the data from ${builtBy ?? 'the other tool'} goes. Export to a Lake dataset is selected to start with; every method below works for a migration.`}</Text>}
            {goal && !goal.migrate && !deliveryOpen && view === 'wizard' ? (
              <div className="row-between">
                <div className="row-tight">
                  <Text variant="body-sm-semibold">{DELIVERY_LABEL[choice]}</Text>
                  <Text variant="body-sm-normal" color="subtle">{`Picked by the goal (${goal.title}).`}</Text>
                  <HelpTip label={DELIVERY_LABEL[choice]} text="Change shows every delivery method with what each is for." />
                </div>
                <Button size="sm" variant="tertiary" onClick={() => setDeliveryOpen(true)}>Change</Button>
              </div>
            ) : (<>
            <RadioGroup name="delivery" value={choice} onChange={(e) => {
              const v = e.target.value as DeliveryChoice;
              // 1.3.134: Stream Replay can be picked here too. It reads with a Collector, so Sources changes.
              if (v === 'collect' && choice !== 'collect') {
                if (replayAdvice) { applyAdvice(replayAdvice); return; }
                setChoice('collect');
                Toast.info('Switched to Stream Replay. Sources now asks where the Collector reads.');
                return;
              }
              setChoice(v);
            }} layout="vertical" FORCE__className="tile-stack">
              {!hist && !splunkOn && !vendorOn && <RadioTile value="collect" icon={DELIVERY_ICON.collect} description="A Collector in a Stream Worker Group reads each chunk's window from S3 or Cribl Lake and sends it to a Destination. No search runs.">Stream Replay</RadioTile>}
              <RadioTile value="direct" icon={<Stream />} description="Each chunk sends its events to a Stream Worker Group as it finishes.">Direct to Stream</RadioTile>
              <RadioTile value="lake" icon={<Database />} description="Collect every chunk in a temporary Lake dataset, check the totals, then deliver once to one or more destinations (Stream, Lake, Lakehouse). Cribl.Cloud only.">Cribl Lake cache</RadioTile>
              <RadioTile value="export-lake" icon={<Upload />} description="Each chunk writes its events to a Cribl Lake dataset that you keep.">Export to a Lake dataset</RadioTile>
              <RadioTile value="export-search" icon={<Lakehouse />} description="Each chunk writes its events to a Search dataset on a lakehouse engine. Use this to migrate Lake or S3 data into Lakehouse.">Export to a Search dataset (Lakehouse)</RadioTile>
              {!hist && <RadioTile value="search" icon={<Search />} description="Run the searches only. Results stay in Cribl Search history.">Search only</RadioTile>}
            </RadioGroup>
            {deliveryMode === 'expert' && <DeliveryExplainer method={choice} />}
            </>)}
            <ApproachAdvice
              advice={advice}
              kept={keptAdvice}
              onApply={applyAdvice}
              onKeep={(id) => setKeptAdvice((k) => new Set(k).add(id))}
              onReconsider={(id) => setKeptAdvice((k) => { const n = new Set(k); n.delete(id); return n; })}
            />

          </div>;
}

export function targetPanelSection(v: View) {
  const { autoSend, cacheRetention, chunkSeconds, collect, collectIds, collecting, concurrency, config, cost, creatingDataset, datasetsError, deleteAfter, delivery, destinations, earliest, engineChoice, engines, enginesError, exportCreate, exportDataset, exportDefaults, exportExpertProblems, exportItems, exportKind, exportRetention, exportSuffix, exportTag, exportTee, group, groupItems, groupsError, keyField, keyPick, keyProblem, keySuggestion, lakeDatasets, lakeFormat, lakeVersion, latest, lhMode, manualSize, name, nameConflict, newDatasetName, newEngineId, newEngineSize, routing, runIdPreview, runLakeId, searchDatasets, setAutoSend, setCacheRetention, setCollect, setConcurrency, setDeleteAfter, setDestinations, setEngineChoice, setEngines, setEnginesError, setExportCreate, setExportDataset, setExportRetention, setExportSuffix, setExportTag, setExportTee, setGroup, setKeyPick, setLakeFormat, setLakeVersion, setLhMode, setNewEngineId, setNewEngineSize, setRouting, setRunLakeId, setSearchDatasets, setStreamPressure, setTee, setTeeNote, setTeeTouched, setUrl, settings, showErr, streamPressure, targetMode, tee, typeDataset, url } = v;
  return delivery === 'search' ? null : (
          <div className="panel stack-md">
            <SectionHead id={collecting ? 'collectTarget' : 'target'} help={collecting ? 'Where the Worker Group sends the events: into a Lakehouse or Cribl Lake dataset, one Destination, or the group\'s own Routes. Expert adds the datatype picker, retention, format, engine, Pipeline and the tried window.' : 'The dataset, Stream group or destinations the run writes to. Easy shows the defaults as one line; Expert sets retention, format, tags, tee and the rest.'}>Where it goes</SectionHead>
            {delivery === 'export' && (
              <div className="stack-md">
                {exportKind === 'search' ? (
                  <LakehouseTarget
                    mode={lhMode} setMode={setLhMode}
                    engines={engines} enginesError={enginesError}
                    datasets={searchDatasets} datasetsError={datasetsError}
                    engineChoice={engineChoice} setEngineChoice={setEngineChoice}
                    newEngineId={newEngineId} setNewEngineId={setNewEngineId}
                    newEngineSize={newEngineSize} setNewEngineSize={setNewEngineSize}
                    dataset={exportDataset} setDataset={typeDataset} createName={newDatasetName}
                    retention={exportRetention} setRetention={setExportRetention}
                    showErr={showErr}
                    onReload={() => { setEngines(undefined); setEnginesError(undefined); setSearchDatasets(undefined); }}
                    sizing={{ runBytes: cost.bytes, runSeconds: cost.totalSeconds, rangeSeconds: earliest !== undefined && latest !== undefined ? latest - earliest : undefined }}
                  />
                ) : (
                  <>
                {exportKind === 'lake' && (
                    <Checkbox checked={exportCreate} onChange={(e) => setExportCreate(e.target.checked)}>Create a new Lake dataset</Checkbox>
                  )}
                  {exportKind === 'lake' && exportCreate ? (
                    <div className="field-pair">
                      <TextField label="New dataset ID" required value={exportDataset} onChange={typeDataset} placeholder="firewall_backfill"
                        appearance={nameConflict || showErr(!exportDataset.trim()) ? 'danger' : 'default'}
                        helperText={nameConflict ?? `Created in Lake ${runLakeId?.trim() || settings.lakeId}. If it already exists, the run exports into it.`} />
                      {targetMode === 'expert' && <NumberField label="Retention (days)" min={1} max={3650} value={exportRetention} onChange={(v) => setExportRetention(Number.isFinite(v) ? v : 30)} />}
                      {targetMode === 'expert' && <LakeVersionField value={lakeVersion} onChange={setLakeVersion} />}
                    </div>
                  ) : null}
                  {exportKind === 'lake' && exportCreate && targetMode === 'expert' && (
                    <LakeLayoutFields format={lakeFormat} setFormat={setLakeFormat} />
                  )}
                  {exportKind === 'lake' && exportCreate && targetMode === 'expert' && (
                    <TextField label="Lake" value={runLakeId ?? settings.lakeId} onChange={(v) => setRunLakeId(v.trim() && v.trim() !== settings.lakeId ? v : undefined)}
                      helperText={`Settings uses ${settings.lakeId}. Another Lake ID creates the new dataset there; the app checks its name again before it creates it.`} />
                  )}
                  {exportKind === 'lake' && exportCreate ? null : (
                    <SelectField
                      label={`Lake dataset (Lake ${settings.lakeId})`}
                      required
                      canSearch
                      items={exportItems}
                      value={exportDataset || null}
                      onChange={(k: Key | null) => setExportDataset(k ? String(k) : '')}
                      placeholder={exportItems.length ? 'Choose a dataset' : 'No datasets found'}
                      appearance={datasetsError ? 'warning' : showErr(!exportDataset) ? 'danger' : 'default'}
                      helperText={datasetsError ? `Could not list datasets (${datasetsError}).` : undefined}
                    />
                  )}
                  </>
                )}
                {targetMode === 'expert' ? (<>
                {creatingDataset && (
                  <div className="stack-xs">
                    <Checkbox checked={exportSuffix} onChange={(e) => setExportSuffix(e.target.checked)}>
                      Add the date and hour to the new dataset&apos;s name (_YYYYmmddHH, UTC)
                    </Checkbox>
                    <Text variant="body-sm-normal" color="subtle">
                      {exportSuffix
                        ? `${exportDataset.trim() ? `Created as ${newDatasetName} if the run starts now.` : 'For example firewall_backfill_2026120509.'} The hour is when the run starts, so each run, including each scheduled run, writes to its own dataset.`
                        : 'The dataset is created with exactly the name above. A later run with the same name exports into the same dataset.'}
                    </Text>
                  </div>
                )}
                <Checkbox checked={exportTag} onChange={(e) => setExportTag(e.target.checked)}>
                  Tag events with sc_run and sc_try (recommended)
                </Checkbox>
                <Text variant="body-sm-normal" color="subtle">
                  {exportTag
                    ? 'After the run, the app counts each chunk exactly in the dataset and reports events left behind by retried attempts, with a query that excludes them. The two fields stay in the dataset.'
                    : 'Without tags, counts come from export statistics and duplicates from retried chunks cannot be found later. A chunk that fails part-way is not retried on its own.'}
                </Text>
                {exportTag && (
                  <TextField
                    label="Event ID field (to resume a failed chunk)"
                    value={keyPick ?? keySuggestion ?? ''}
                    onChange={(v) => setKeyPick(v)}
                    placeholder="eventID"
                    appearance={keyProblem ? 'warning' : 'default'}
                    helperText={keyProblem ?? (keyField
                      ? `A chunk that fails part-way is resumed: Chunker counts what it wrote and the next attempt writes only the events whose ${keyField} isn't in the dataset yet, so nothing is written twice.${keyPick === undefined && keySuggestion ? ' Found in the test events.' : ''} Use a field that is unique per event.`
                      : 'A field unique per event, such as eventID. Without one, a chunk that fails part-way is written again in full and the failed attempt\'s events stay in the dataset (Validation shows a query that leaves them out). Test query suggests one when it can.')}
                  />
                )}
                <Checkbox checked={exportTee} onChange={(e) => { setTeeTouched(true); setTeeNote(undefined); setExportTee(e.target.checked); }}>
                  Keep the results in Cribl Search history (tee=true)
                </Checkbox>
                <Text variant="body-sm-normal" color="subtle">
                  {exportTee
                    ? 'Each chunk\'s search job keeps the events it wrote, so you can open them in the job viewer or Cribl Search. Large chunks take longer and use more Search capacity.'
                    : 'Each chunk\'s search job keeps only the export statistics (two events per worker), not the events.'}
                </Text>
                {exportTee && exportKind === 'search' && (
                  <Alert appearance="warning" layout="inline">
                    Cribl Search can cap what a Lakehouse export writes at the "max results per search" limit when tee=true. For chunks bigger than that limit, turn tee off, or keep tagging on so the app counts what each chunk really wrote.
                  </Alert>
                )}
                </>) : (<>
                  <Text variant="body-sm-normal" color="subtle">{exportDefaults}</Text>
                  <FixInExpert id="target" problems={exportExpertProblems} focus="input" />
                </>)}
                <Text variant="body-sm-normal" color="subtle">
                  Exporting needs the Search Admin or Editor role. A retried chunk that failed part-way can write some events twice.
                </Text>
              </div>
            )}

            {collecting && (
              <div className="stack-md">
                <CollectTargetPanel value={collect} onChange={setCollect} showErr={showErr} lakeId={settings.lakeId} range={{ earliest: earliest ?? 0, latest: latest ?? 0 }} chunk={{ seconds: chunkSeconds, label: config.chunkLabel }} />
                <StreamCapacity
                  group={collect.group || 'default'}
                  collector
                  destinations={1}
                  concurrency={concurrency}
                  onUseConcurrency={(n) => { manualSize(); setConcurrency(n); Toast.info(`${n} Collector runs at a time, so Stream keeps up.`); }}
                  pressure={streamPressure}
                  onPressure={setStreamPressure}
                  scale={collect.scale}
                  onScale={(sc) => setCollect((c) => { const n = { ...c }; if (sc) n.scale = sc; else delete n.scale; return n; })}
                  replay={{ ids: collectIds, earliest: earliest ?? 0, latest: latest ?? 0 }}
                />
              </div>
            )}
            {(delivery === 'direct' || delivery === 'lake') && (
              <div className="stack-md">
                {delivery === 'direct' && (<>
                <SelectField
                  label="Send to Worker Group"
                  items={groupItems}
                  value={group}
                  onChange={(k: Key | null) => {
                    if (!k || String(k) === group) return;
                    setGroup(String(k));
                    // Destinations belong to a group: choose them again for the new one.
                    setRouting((r) => ({ ...r, outputs: [] }));
                  }}
                  canSearch
                  helperText={groupsError ? `Could not list Worker Groups (${groupsError}). default is still available.` : undefined}
                  appearance={groupsError ? 'warning' : 'default'}
                />
                {group === CUSTOM_URL_GROUP && (
                  <TextField label="Ingest URL" required value={url} onChange={setUrl} placeholder="https://10.0.0.5:10200 or https://stream.example.com:10200"
                    helperText="A Cribl HTTP Source on Stream (port 10200), not Splunk HEC: Search sends NDJSON with no auth header. Needs Search Admin."
                    appearance={showErr(!url.trim()) ? 'danger' : 'default'} />
                )}
                <StreamTargetPanel group={group} routing={routing} onChange={setRouting} runId={runIdPreview} targetKey="send" showErr={showErr} />
                {group !== CUSTOM_URL_GROUP && (
                  <StreamCapacity
                    group={group || 'default'}
                    bytes={cost.streamBytes}
                    seconds={cost.totalSeconds}
                    destinations={routing.mode === 'route' ? Math.max(1, routing.outputs.length) : 1}
                    concurrency={concurrency}
                    onUseConcurrency={(n) => { manualSize(); setConcurrency(n); Toast.info(`${n} parallel searches at a time, so Stream keeps up.`); }}
                    pressure={streamPressure}
                    onPressure={setStreamPressure}
                  />
                )}
                </>)}
                {targetMode === 'expert' ? (<>
                <Checkbox checked={tee} onChange={(e) => { setTeeTouched(true); setTeeNote(undefined); setTee(e.target.checked); }}>Keep the results in Cribl Search history (tee=true)</Checkbox>
                <Text variant="body-sm-normal" color="subtle">
                  {delivery === 'lake'
                    ? 'Each chunk\'s export to the cache keeps its events in its search job, so you can open them in the job viewer or Cribl Search. Delivery batches keep only statistics.'
                    : 'Each chunk keeps its events with its search job. Large results take longer and use more Search capacity.'}
                </Text>
                </>) : <Text variant="body-sm-normal" color="subtle">{`Search history ${tee ? 'keeps' : 'doesn\'t keep'} each chunk's events (tee ${tee ? 'on' : 'off'}).`}</Text>}
              </div>
            )}
            {delivery === 'lake' && (
              <div className="stack-sm">
                <HelpHeading help="Deliver the cache to one or more places at once: Stream groups or URLs, Lake datasets and Lakehouse datasets. Each is fed from the cache, so the source is searched only once.">Destinations</HelpHeading>
                <DestinationsPanel
                  runName={name}
                  value={destinations}
                  onChange={setDestinations}
                  groupItems={groupItems}
                  runId={runIdPreview}
                  lakeId={settings.lakeId}
                  lakeDatasets={lakeDatasets}
                  searchDatasets={searchDatasets}
                  datasetsError={datasetsError}
                  engines={engines}
                  enginesError={enginesError}
                  onReloadLakehouse={() => { setEngines(undefined); setEnginesError(undefined); setSearchDatasets(undefined); }}
                  sizing={{ runBytes: cost.bytes, runSeconds: cost.totalSeconds, rangeSeconds: earliest !== undefined && latest !== undefined ? latest - earliest : undefined }}
                  showErr={showErr}
                />
                {targetMode === 'expert' ? (<>
                <Checkbox checked={deleteAfter} onChange={(e) => setDeleteAfter(e.target.checked)}>Delete the cache dataset once every destination has its data</Checkbox>
                <Checkbox checked={autoSend} onChange={(e) => setAutoSend(e.target.checked)}>Deliver automatically when the cache is complete (no confirmation)</Checkbox>
                <Text variant="body-sm-normal" color="subtle">{autoSend
                  ? 'Delivery starts as soon as the cache is complete and its totals check out, with no pop-up. It never starts on its own for an empty cache or one whose counts differ from the source.'
                  : 'Off: the run stops when the cache is complete and waits for you. The run page asks "The cache is complete: deliver it now?" with what will be delivered where, and nothing is delivered until you confirm. Add an alert on "When the cache is complete" below to hear about it.'}</Text>
                <LakeVersionField value={lakeVersion} onChange={setLakeVersion} />
                <div className="field-pair">
                  <TextField label="Lake for the cache" value={runLakeId ?? settings.lakeId} onChange={(v) => setRunLakeId(v.trim() && v.trim() !== settings.lakeId ? v : undefined)}
                    helperText={`Settings uses ${settings.lakeId}. Another Lake ID writes this run's cache there.`} />
                  <NumberField label="Keep the cache for (days)" min={1} max={3650} value={cacheRetention ?? settings.cacheRetentionDays}
                    onChange={(v) => setCacheRetention(Number.isFinite(v) && v >= 1 && v !== settings.cacheRetentionDays ? Math.round(v) : undefined)}
                    helperText={`Settings keeps caches ${settings.cacheRetentionDays} days. A cache is deleted sooner once delivered, when that is on.`} />
                </div>
                </>) : <Text variant="body-sm-normal" color="subtle">{`${autoSend ? 'Delivers by itself once the cache is complete and its totals check out' : 'Waits for you once the cache is complete, and delivers when you confirm'}; ${deleteAfter ? 'the cache is deleted once every destination has its data' : 'the cache is kept'}.`}</Text>}
                <Text variant="body-sm-normal" color="subtle">Dataset: {config.lake?.datasetId} in Lake {config.lake?.lakeId}, Search {lakeVersion}, retention {config.lake?.retentionDays} days.</Text>
              </div>
            )}
          </div>
  );
}

export function tagsPanelSection(v: View) {
  const { setTagField, setTagTemplates, setTagsOn, tagField, tagSuggestions, tagTemplates, tagsOn } = v;
  return <EventTagsPanel
            on={tagsOn} setOn={setTagsOn}
            field={tagField} setField={setTagField}
            templates={tagTemplates} setTemplates={setTagTemplates}
            suggestions={tagSuggestions}
          />;
}

export function alertPanelSection(v: View) {
  const { alertCadence, alertEvs, alertNotify, delivery, exportKind, from, n, name, runIdPreview, setAlertCadence, setAlertEvs, setAlertNotify, setStageMsgs, stageMsgs } = v;
  return <RunAlertPanel events={alertEvs} setEvents={setAlertEvs} cadence={alertCadence} setCadence={setAlertCadence} lakeCache={delivery === 'lake'} stageMessages={stageMsgs} setStageMessages={setStageMsgs} notify={alertNotify} setNotify={setAlertNotify} legacySend={!!from?.alert?.send} sample={{ runId: runIdPreview, name: name.trim() || 'New run', config: { delivery, export: delivery === 'export' ? { kind: exportKind } as RunConfig['export'] : undefined }, chunks: n }} />;
}
