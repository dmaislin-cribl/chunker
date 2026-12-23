// New run sections. The wizard shell: stepper, the step body, the button bar, and the page itself.
import HeaderActions from '../../components/HeaderActions';
import { PageCrumbs } from '../../components/ChunkMascot';
import PageIntro from '../../components/PageIntro';
import AccessCheck from '../../components/AccessCheck';
import { ACCESS_AREAS } from '../../../shared/app/accessCheck';
import { Alert, Breadcrumb, Breadcrumbs, Button, Card, Collapse, IconButton, Modal, PageHeader, Step, Stepper, Text, TextField, Toast, Tooltip, ToggleButtonGroup } from '@capra/core';
import { Bookmark, ClockOutlined, CopyOutlined, Play } from '@capra/icons';
import { writeClipboard } from '../../lib/clipboard';
import StreamChangesList from '../../components/newrun/StreamChangesList';
import CleanupPreview from '../../components/newrun/CleanupPreview';
import StreamSteps from '../../components/StreamSteps';
import EngineBanner from '../../components/EngineBanner';
import ScheduleModal from '../../components/ScheduleModal';
import CopyModal from '../../components/CopyModal';
import SaveTemplateModal from '../../components/SaveTemplateModal';
import StillNeeded from '../../components/newrun/StillNeeded';
import { PendingEntries } from '../../components/newrun/pending';
import { alertWhenText, describeTarget } from '../../../shared/alerts/notify';
import ChunkQueriesDrawer from '../../components/ChunkQueriesDrawer';
import { stepPosition } from '../../lib/stepFlow';
import { currentUser } from '../../lib/env';
import { fmtDuration, fmtNum, tzLabel } from '../../lib/format';
import { templateRunState } from '../../lib/templates';
import DeliveryExplainer from '../../components/DeliveryExplainer';
import HelpTip, { HelpHeading, WithHelp } from '../../components/HelpTip';
import GoalTiles from '../../components/GoalTiles';
import DraftPreview from '../../components/flow/DraftPreview';
import { PlanRow, destinationText, DELIVERY_LABEL } from '../../components/newrun/parts';
import { errMsg } from '../../../shared/text';
import FormSection from '../../components/newrun/FormSection';
import type { View } from './view';

export function wizardStepperSection(v: View) {
  const { WIZARD, stepDone, stepSub, submitted, triedStep, wstep } = v;
  return <Stepper aria-label="Run setup">
      {WIZARD.map((w, i) => (
        <Step key={w.title} title={w.title} subtitle={stepSub[i]}
          variant={i === wstep ? 'current' : stepDone(i) && (i < wstep || submitted) ? 'complete' : (submitted || triedStep === i) && !stepDone(i) ? 'blocked' : 'waiting'} />
      ))}
    </Stepper>;
}

export function wizardBodySection(v: View) {
  const { WIZARD, alertPanel, blockedHere, collectSourcePanel, collecting, deliveryPanel, eventTimeSource, goStep, hist, historyPanel, processingSections, reviewRows, safeguards, searchPanel, setupIssues, stepIssues, submitted, targetPanel, wstep } = v;
  return <div className="stack-lg">
      {blockedHere && (
        <div data-step-problems tabIndex={-1}>
          <StillNeeded issues={stepIssues(wstep)} steps={WIZARD} current={wstep} blocking />
        </div>
      )}
      {wstep === 0 && (hist ? historyPanel : collecting ? collectSourcePanel : <>{searchPanel}{eventTimeSource}</>)}
      {wstep === 1 && (
        <>
          {processingSections}
        </>
      )}
      {wstep === 2 && (
        <>
          {deliveryPanel}
          {targetPanel}
          {alertPanel}
          <div className="panel stack-md">
            <HelpHeading help="Everything this run will do. Change any step, then start it or save it as a schedule.">Review</HelpHeading>
            <dl className="review-list">
              {[...reviewRows].sort((a, b) => a.step - b.step).map((r) => (
                <div key={r.label} className="review-row">
                  <dt><span className={`flow-steps-n fs-${WIZARD[r.step].flow}`} aria-hidden="true">{r.step + 1}</span>{r.label}</dt>
                  <dd>{r.value}</dd>
                  <dd><Button size="sm" variant="tertiary" onClick={() => goStep(r.step)}>Change</Button></dd>
                </div>
              ))}
            </dl>
            {safeguards}
            <StillNeeded issues={setupIssues} steps={WIZARD} current={wstep} onGo={goStep} submitted={submitted} />
          </div>
        </>
      )}
    </div>;
}


// The step's buttons: one bar pinned to the bottom of the window, below everything, so it stays in
// view however long the step is or wherever the page is scrolled (1.3.60).
export function wizardNavSection(v: View) {
  const { WIZARD, barRef, blockedHere, editing, goStep, keepCopy, navigate, onStart, queryOk, setScheduleOpen, setTemplateOpen, starting, stepIssues, submitted, wstep } = v;
  return <div className="wizard-nav wizard-bar" data-tour="wizard-bar" ref={barRef}>
        <div className="wizard-where">
          {wstep > 0 && <Button variant="secondary" onClick={() => goStep(wstep - 1)}>Previous</Button>}
          <Text variant="body-sm-normal" color="subtle">{stepPosition(wstep, WIZARD.length, WIZARD[wstep].title, blockedHere || submitted ? stepIssues(wstep).length : 0)}</Text>
        </div>
        <div className="row-end">
          <Button variant="secondary" onClick={() => navigate('/')}>Cancel</Button>
          {wstep < WIZARD.length - 1 ? (
            <Button variant="primary" onClick={() => goStep(wstep + 1)}>{`Next: ${WIZARD[wstep + 1].title}`}</Button>
          ) : (
            <>
              <Button variant="tertiary" leadingIcon={Bookmark} onClick={() => setTemplateOpen(true)} disabled={!queryOk}>Save as template</Button>
              {!keepCopy && <Button variant="secondary" leadingIcon={ClockOutlined} onClick={() => setScheduleOpen(true)} disabled={!queryOk}>{editing ? 'Update schedule…' : 'Schedule…'}</Button>}
              <Button id="start-run" variant="primary" leadingIcon={Play} onClick={() => onStart()} pending={starting}>{keepCopy ? 'Start copy…' : 'Start run'}</Button>
            </>
          )}
        </div>
      </div>;
}

export function pageSection(v: View) {
  const { WIZARD, goalByKeys, advice, alertPanel, approval, approve, approveCleanup, bannerH, bottomH, collectSourcePanel, collecting, concurrency, config, copyOpen, costLine, delivery, deliveryMode, deliveryPanel, doStart, editing, engineBlockers, estimateMs, eventTimeSource, extentNow, fresh, from, goStep, goal, goalOpen, goalPicked, hist, historyPanel, initial, keepCopy, keptAdvice, maxChunks, modeSwitch, n, navigate, onFirst, onPreviewSelect, onStart, parts, perChunkNow, pinRef, plan, previewPending, processingSections, projected, queriesOpen, query, queryOk, reportPending, reviewing, runIdPreview, safeguards, saved, scheduleOpen, searchPanel, setApprove, setApproveCleanup, setChoice, setCopyOpen, setDeliveryOpen, setEventTimeOn, setExportCreate, setGoalId, setGoalOpen, setLakeFormat, setQueriesOpen, setQuery, setScheduleOpen, setTemplateOpen, setView, setWantAllTime, settings, setupIssues, starting, stepDone, stepHead, stepSub, stepVariant, submitted, targetPanel, templateOpen, timeOk, topH, tz, view, wizardBody, wizardNav, wizardStepper, wizardTop, wstep } = v;
  return <PendingEntries.Provider value={reportPending}>
      <div className="newrun-pin" ref={pinRef} style={{ top: bannerH }}>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb>New run</Breadcrumb></Breadcrumbs></PageCrumbs>} actions={
        <HeaderActions tight>
          <Text variant="body-sm-semibold" color="subtle">All sections</Text>
          {modeSwitch('All sections: Easy or Expert')}
          <HelpTip placement="bottom" label="Easy and Expert" text="Every section of New run has its own Easy | Expert switch, and the app remembers each one for you. Easy (the default) shows what most runs need and what the app chose; Expert adds every control. Switching never changes a value, and Easy lists anything Expert set (Kept from Expert) and any problem in a field it hides (Fix in Expert). This switch sets all sections at once and makes it your default; Settings lists the sections you set differently." />
          <ToggleButtonGroup aria-label="Layout" size="sm" disallowEmptySelection selectedKeys={new Set([view])}
            onSelectionChange={(k) => setView(([...k][0] as 'wizard' | 'form') ?? view)}
            items={[{ key: 'wizard', text: 'Step by step' }, { key: 'form', text: 'All on one page' }]} />
          <HelpTip placement="bottom" label="New run" text="Step by step walks through the data, the chunks, how it runs, delivery and notification, with a preview of the run that updates as you go; click any box in the preview to jump to that step. All on one page shows every setting at once. Both edit the same run. Ctrl+Enter (Cmd+Enter) starts the run." />
        </HeaderActions>
      } />
      {view === 'wizard' && <div className="newrun-pin-steps stepper-fit" data-tour="steps">{wizardStepper}</div>}
      </div>
      <div className="content">
        <div className="span-12"><EngineBanner /></div>
        <PageIntro id="newrun" />
        <AccessCheck areas={ACCESS_AREAS} />
        <div className="span-12 panel stack-md">
          {view === 'form' && <div className="stepper-fit">{(
          <Stepper aria-label="Run setup">
            {WIZARD.map((w, i) => <Step key={w.title} title={w.title} subtitle={stepSub[i]} variant={stepVariant(stepDone(i), i === 0 ? !!query : i === 1 ? true : delivery !== 'direct')} />)}
          </Stepper>
          )}</div>}
          {view === 'wizard' && (
            <div className="step-head" data-tour="step-head" ref={stepHead} tabIndex={-1} aria-label={`Step ${wstep + 1} of ${WIZARD.length}: ${WIZARD[wstep].title}`}>
              <Text as="h2" variant="heading-sm">{`Step ${wstep + 1} of ${WIZARD.length}: ${WIZARD[wstep].title}`}</Text>
              <Text variant="body-sm-normal" color="subtle">{WIZARD[wstep].intro}</Text>
              {wstep > 0 && (
                <div className="step-sofar" aria-label="Chosen so far">
                  {WIZARD.slice(0, wstep).map((w, i) => (
                    <span key={w.title} className="row-tight">
                      <span className={`flow-steps-n fs-${w.flow}`} aria-hidden="true">{i + 1}</span>
                      <Text variant="body-sm-semibold">{w.title}</Text>
                      <Text variant="body-sm-normal">{stepSub[i]}</Text>
                      <Button size="sm" variant="tertiary" onClick={() => goStep(i)}>Change</Button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          {fresh && onFirst && goalPicked && !goalOpen && (
            <div className="row-between">
              <div className="row-tight">
                <Text variant="body-sm-semibold" color="subtle">Goal</Text>
                <Text variant="body-sm-normal">{goalPicked.title}</Text>
                <HelpTip label={goalPicked.title} text={goalPicked.migrate ? `${goalPicked.description} Choose where the data goes in step 3, Destinations: a Lake dataset (selected to start with), Lakehouse, Stream, a Lake cache or Search only.` : `${goalPicked.description} It chose ${DELIVERY_LABEL[goalPicked.delivery]} for delivery (step 3); you can change anything.`} />
              </div>
              <Button size="sm" variant="tertiary" onClick={() => setGoalOpen(true)}>Change</Button>
            </div>
          )}
          {fresh && onFirst && (!goalPicked || goalOpen) && (
            <>
              <div className="row">
                <WithHelp label="Start from a goal" help="Pick a common job to choose its delivery for you. You can change anything afterwards."><Text variant="body-sm-semibold" color="subtle">Start from a goal</Text></WithHelp>
              </div>
              <div data-tour="goals"
                onPointerDown={() => { goalByKeys.current = false; }}
                onKeyDown={() => { goalByKeys.current = true; }}
                onBlur={(e) => { if (goalByKeys.current && !e.currentTarget.contains(e.relatedTarget as Node | null)) { goalByKeys.current = false; setGoalOpen(false); } }}><GoalTiles value={goal?.id ?? ''} startMigrating={!!initial.migrate} onChange={(t) => {
                setGoalId(t.id);
                setGoalOpen(goalByKeys.current);
                setDeliveryOpen(false);
                setChoice(t.delivery);
                if (t.id === 'repartition') { setExportCreate(true); setEventTimeOn(true); setLakeFormat('parquet'); }
                if (t.id === 'repartition' || t.id === 'migrate' || t.id === 'copy') setWantAllTime(true);
                if (t.query && !query.trim()) setQuery(t.query);
              }} /></div>
              {goal && !goal.migrate && deliveryMode === 'expert' && <DeliveryExplainer method={goal.delivery} goal={goal} />}
              <div className="row">
                <WithHelp label="Start from a template" help="Templates you saved with Save as template. Picking one fills in every setting; the range becomes the same length of time, ending now. Manage templates imports, exports and deletes them."><Text variant="body-sm-semibold" color="subtle">Start from a template</Text></WithHelp>
                {saved.slice(0, 8).map((t) => (
                  <Button key={t.id} size="sm" variant="secondary" leadingIcon={Bookmark} onClick={() => navigate('/runs/new', { replace: true, state: templateRunState(t, Math.floor(Date.now() / 1000)) })}>{t.name}</Button>
                ))}
                {!saved.length && <Text variant="body-sm-normal" color="subtle">None saved yet (Save as template is on the last step).</Text>}
                <Button size="sm" variant="tertiary" onClick={() => navigate('/templates')}>{saved.length > 8 ? `All ${saved.length} templates` : 'Manage templates'}</Button>
              </div>
            </>
          )}
          {from && <Alert appearance="info" layout="inline">{`Settings copied from "${from.name.replace(/ \(again\)$/, '')}". Change anything before starting.`}</Alert>}
        </div>

        {/* The steps and the Summary share their own grid, so the sticky Summary stops above the run preview. */}
        <div className="span-12 subgrid">
        <div className="span-8 stack-lg" ref={wizardTop}>
          {view === 'form' ? (
            <>
              <div className="section-tone fs-data stack-lg">
                <FormSection n={1} step="data" title="Sources" text={WIZARD[0].intro} />
                {hist ? historyPanel : collecting ? collectSourcePanel : searchPanel}
                {eventTimeSource}
              </div>
              <div className="section-tone fs-plan stack-lg">
                <FormSection n={2} step="plan" title="Processing" text={WIZARD[1].intro} />
                {processingSections}
              </div>
              <div className="section-tone fs-deliver stack-lg">
                <FormSection n={3} step="deliver" title="Destinations" text={WIZARD[2].intro} />
                {deliveryPanel}
                {targetPanel}
                {alertPanel}
              </div>
            </>
          ) : (
            <div className={`section-tone fs-${WIZARD[wstep].flow} stack-lg`}>{wizardBody}</div>
          )}
        </div>

        <div className="span-4 stack-lg sticky sticky-scroll" style={{ top: topH + 16, maxBlockSize: `calc(100dvh - ${topH}px - ${bottomH}px - 32px)` }}>
          {(view === 'form' || wstep === 1) && <Card>
            <Card.Header>
              <WithHelp label="Chunk plan" help="Every window the run will search, in the order chunks start."><Card.Title>Chunk plan</Card.Title></WithHelp>
              <Card.Description>{tzLabel(tz)}</Card.Description>
            </Card.Header>
            <Card.Content>
              {n > 0 && n <= maxChunks ? (
                <div className="stack-md">
                  <Text variant="metric-md">{fmtNum(n)} {n === 1 ? 'chunk' : 'chunks'}</Text>
                  <div className="plan-list">
                    {(plan.length <= 6 ? plan : [...plan.slice(0, 3), ...plan.slice(-3)]).map((c, i) => (
                      <PlanRow key={c.id} index={plan.indexOf(c) + 1} from={c.earliest} to={c.latest} tz={tz} gap={plan.length > 6 && i === 3} />
                    ))}
                  </div>
                  <Text variant="body-sm-normal" color="subtle">
                    Each window starts where the previous one ends: no gaps, no overlaps.
                  </Text>
                </div>
              ) : (
                <Text color="subtle">{n > maxChunks ? `${fmtNum(n)} chunks is over the limit of ${fmtNum(maxChunks)}.` : 'Set a time range and chunk size.'}</Text>
              )}
            </Card.Content>
          </Card>}

          <Card>
            <Card.Header>
              <WithHelp label="Summary" help="What the run will do when you choose Start, and anything that still needs fixing."><Card.Title>Summary</Card.Title></WithHelp>
            </Card.Header>
            <Card.Content>
              <div className="stack-md">
                {reviewing && <Text variant="body-sm-normal" color="subtle">Review, on the left, lists every setting with a Change button for its step.</Text>}
                {!reviewing && <dl className="summary">
                  <dt>{collecting ? 'Collector runs' : 'Searches'}</dt>
                  <dd>{timeOk ? `${fmtNum(n)} × ${config.chunkLabel}, ${concurrency} at a time` : '—'}</dd>
                  <dt>Destination</dt>
                  <dd>{destinationText(config)}</dd>
                  {!collecting && <><dt>Fields</dt>
                  <dd>{projected ? `${fmtNum(projected.length)}: ${projected.slice(0, 4).join(', ')}${projected.length > 4 ? '…' : ''}` : 'All fields'}</dd></>}
                  <dt>Runs on</dt>
                  <dd>Cribl (server-side), with the app&apos;s approved permissions. You can close the app.</dd>
                  <dt>Estimate</dt>
                  <dd>
                    {collecting ? 'Reported by each Collector run' : costLine
                      ? `${costLine.charAt(0).toUpperCase()}${costLine.slice(1)}`
                      : estimateMs !== undefined
                        ? `At least ${fmtDuration(estimateMs)}, from the test search`
                        : 'Run Test query for an estimate'}
                  </dd>
                  {advice.some((a) => a.action) && (
                    <>
                      <dt>Recommended</dt>
                      <dd>{advice.filter((a) => a.action).map((a) => `${a.action!.label}${keptAdvice.has(a.id) ? ' (you kept your choice)' : ''}`).join('; ')}. See Delivery for why.</dd>
                    </>
                  )}
                  {config.alert && (<><dt>Alert</dt><dd>{`${alertWhenText(config.alert, !!config.lake)}, ${config.alert.notify?.length ? `in the app and to ${config.alert.notify.map(describeTarget).join(', ')}` : 'in the app'}`}</dd></>)}
                </dl>}
                {!reviewing && safeguards}
                {!reviewing && <StillNeeded issues={setupIssues} steps={WIZARD} current={view === 'wizard' ? wstep : undefined} onGo={view === 'wizard' ? goStep : undefined} submitted={submitted} />}
                {view === 'form' && (
                <div className="row-end">
                  <Button variant="secondary" onClick={() => navigate('/')}>Cancel</Button>
                  <Button variant="tertiary" leadingIcon={Bookmark} onClick={() => setTemplateOpen(true)} disabled={!queryOk}>Save as template</Button>
              {!keepCopy && <Button variant="secondary" leadingIcon={ClockOutlined} onClick={() => setScheduleOpen(true)} disabled={!queryOk}>{editing ? 'Update schedule…' : 'Schedule…'}</Button>}
                  <Button id="start-run" variant="primary" leadingIcon={Play} onClick={() => onStart()} pending={starting}>{keepCopy ? 'Start copy…' : 'Start run'}</Button>
                </div>
                )}
                {timeOk && !collecting && (
                  <div><Button size="sm" variant="tertiary" onClick={() => setQueriesOpen(true)}>{`Show the query each chunk runs (${fmtNum(n)})`}</Button></div>
                )}
                <ChunkQueriesDrawer isOpen={queriesOpen} onClose={() => setQueriesOpen(false)} config={config} runId={runIdPreview} chunks={plan} tz={tz} />
                <Modal
                  isOpen={!!approve}
                  size="lg"
                  title={approval.length ? 'Approve this run' : approve?.splitParts ? `Start ${parts?.length} runs?` : 'Start this run?'}
                  onIsOpenChange={(o) => !o && setApprove(undefined)}
                  onClose={() => setApprove(undefined)}
                  footer={
                    <Modal.FooterActions>
                      <Button variant="secondary" onClick={() => setApprove(undefined)}>Cancel</Button>
                      {approval.length ? (
                        <Button variant="primary" disabled={approve?.typed.trim() !== config.name} pending={starting}
                          onClick={() => void currentUser().then((by) => { setApprove(undefined); return doStart(by); })}>Approve and start</Button>
                      ) : (
                        <Button variant="primary" pending={starting} onClick={() => { setApprove(undefined); void doStart(); }}>
                          {approve?.splitParts ? 'Start runs' : 'Start run'}
                        </Button>
                      )}
                    </Modal.FooterActions>
                  }
                >
                  <div className="stack-md">
                    {approval.length > 0 && (
                      <Alert appearance="warning" layout="inline" title="This run is over the approval thresholds">
                        <ul className="tight-list">{approval.map((a) => <li key={a}>{a}</li>)}</ul>
                      </Alert>
                    )}
                    {approve?.lines.map((l, i) => <Text key={i} variant="body-sm-normal">{l}</Text>)}
                    {approve && <StreamChangesList plans={approve.changes} runId={runIdPreview} placeholder={approve.splitParts ? '<each part>' : undefined} />}
                    {approve && <CleanupPreview config={config} approved={approveCleanup} onApproved={setApproveCleanup} />}
                    {approve && approve.changes.length > 0 && (
                      <Alert appearance="info" layout="inline" title="After you start: your turn in Stream">
                        <div className="stack-sm">
                          {[...new Map(approve.changes.map((c) => [c.group, c])).values()].map((c) => (
                            <StreamSteps key={c.group} group={c.group} variant="preview" runName={config.name} files={[...new Set(approve.changes.filter((x) => x.group === c.group).flatMap((x) => x.commitFiles))]} />
                          ))}
                          <Text variant="body-sm-normal" color="subtle">{approve.changes.every((c) => c.route.reusable)
                            ? 'Reusable Route: you commit and deploy only the first time. If it is already in place, the run starts at once with nothing to commit, and it stays for later runs (nothing to clean up).'
                            : approve.changes.some((c) => c.route.reusable)
                              ? 'The reusable Routes need this only the first time and stay for later runs. For each Route just for this run, the app takes it out when the run ends and you commit and deploy once more to make that cleanup live. The run page shows the steps.'
                              : 'A Route just for this run: when the run ends the app takes out what it added, and you commit and deploy once more to make that cleanup live (two commits and deploys in all). The run page shows the steps both times.'}</Text>
                        </div>
                      </Alert>
                    )}
                    {approval.length > 0 && (
                      <>
                        <div className="row-tight">
                          <Text variant="body-md-semibold">{`Type the run name to approve: ${config.name}`}</Text>
                          <Tooltip title="Copy the run name">
                            <IconButton icon={CopyOutlined} aria-label="Copy the run name" size="sm" variant="tertiary"
                              onClick={() => void writeClipboard(config.name).then(() => Toast.success('Run name copied. Paste it below to approve.'), (e) => Toast.error(`Could not copy: ${errMsg(e)}`))} />
                          </Tooltip>
                        </div>
                        <TextField label="Run name" value={approve?.typed ?? ''} onChange={(v) => setApprove((a) => (a ? { ...a, typed: v } : a))} />
                        <Text variant="body-sm-normal" color="subtle">Your name, the time and these reasons are saved with the run and shown in its report.</Text>
                      </>
                    )}
                  </div>
                </Modal>
                <CopyModal
                  isOpen={copyOpen}
                  onClose={() => setCopyOpen(false)}
                  config={config}
                  settings={settings}
                  blockers={engineBlockers}
                  firstEvent={extentNow?.x && !extentNow.x.empty ? extentNow.x.first : undefined}
                  onSaved={() => { setCopyOpen(false); navigate('/copies'); }}
                />
                <SaveTemplateModal isOpen={templateOpen} config={config} onClose={() => setTemplateOpen(false)} />
                <ScheduleModal
                  isOpen={scheduleOpen}
                  onClose={() => setScheduleOpen(false)}
                  config={config}
                  settings={settings}
                  blockers={engineBlockers}
                  existing={editing}
                  onSaved={() => { setScheduleOpen(false); navigate('/schedules'); }}
                />
                <Text variant="body-sm-normal" color="subtle">{view === 'form' || wstep === WIZARD.length - 1 ? 'Press Ctrl+Enter (⌘+Enter on Mac) to start.' : 'Start is on the last step, Destinations.'}</Text>
              </div>
            </Card.Content>
          </Card>
        </div>
        </div>

        {/* The run preview, under the step: it matters most once the run starts. */}
        <div className="span-12 panel">
          {view === 'wizard' ? (
            <div data-tour="preview"><DraftPreview config={config} eventsPerChunk={perChunkNow} selected={WIZARD[wstep].flow} onSelect={onPreviewSelect} pending={previewPending} /></div>
          ) : (
            <Collapse title="Preview how this run moves the data" headingLevel={2}>
              <DraftPreview config={config} eventsPerChunk={perChunkNow} />
            </Collapse>
          )}
        </div>
      </div>
      {view === 'wizard' && wizardNav}
    </PendingEntries.Provider>;
}
