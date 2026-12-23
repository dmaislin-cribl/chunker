import { CONCURRENCY_LIMIT, capacityText } from '../../shared/plan/searchCapacity';
import { ALERT_FLOOD_DEFAULT, ALERT_FLOOD_RANGE, alertFloodLimit } from '../../shared/alerts/flood';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import { Alert, Breadcrumb, Breadcrumbs, Button, Checkbox, NumberField, PageHeader, Pill, Radio, RadioGroup, RadioTile, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types';
import { chunkLimit, DEFAULT_HISTORY_MARGIN, MAX_CHUNKS_CAP } from '../../shared/run/chunkLimit';
import { useAppState } from '../lib/hooks';
import HelpTip, { HelpHeading } from '../components/HelpTip';
import ChangeLog from '../components/ChangeLog';
import SetupFilePanel from '../components/SetupFilePanel';
import { resetModeLocal, resetSections, setSectionMode, useMode, useModePrefs, type Mode } from '../lib/mode';
import { sectionsSetApart } from '../../shared/app/sectionModes';
import type { SharingMode } from '../../shared/plan/sharing';
import { factoryPrefs, factorySettings, panelIsDefault, prefsAreFactory, resetPanel, settingsAreFactory, type SettingsPanel } from '../../shared/app/settingsReset';
import { savePref } from '../lib/collapse';
import { confirmDanger } from '../lib/confirm';
import { currentUserKey } from '../lib/env';
import { store } from '../lib/clients';
import type { UserPrefs } from '../../shared/store';
import { useSearchCapacity } from '../lib/useSearchCapacity';
import { errMsg } from '../../shared/text';
import { fmtNum } from '../lib/format';
import { rebaseSettings } from '../lib/settingsRebase';

export default function SettingsPage() {
  const { settings, saveSettings, settingsError, backend, recheckBackend } = useAppState();
  const [mode, setMode] = useMode();
  const apart = sectionsSetApart(useModePrefs());
  const capacity = useSearchCapacity();
  const [s, setS] = useState<Settings>(settings);
  const [saving, setSaving] = useState(false);
  // 1.3.152: settings that arrive while the page is open fill only the fields the user hasn't edited
  // (setting the whole form wiped edits in progress); an edited field that changed elsewhere is named.
  const loaded = useRef(settings);
  const [changedElsewhere, setChangedElsewhere] = useState<(keyof Settings)[]>([]);
  useEffect(() => {
    if (loaded.current === settings) return;
    const base = loaded.current;
    loaded.current = settings;
    setS((form) => {
      const { next, conflicts } = rebaseSettings(base, form, settings);
      setChangedElsewhere(conflicts);
      return next;
    });
  }, [settings]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));
  const num = (k: keyof Settings, min: number, max: number) => (v: number) => set(k, (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : DEFAULT_SETTINGS[k]) as never);

  const exportErr = s.exportClause.includes('{dataset}') ? undefined : 'Must contain {dataset}.';
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);

  // Reset to defaults (1.3.86): a panel's own fields go back in the form (Save keeps them); Factory
  // defaults saves every setting and the user's own choices at once, after a confirm.
  const [prefs, setPrefs] = useState<UserPrefs>();
  useEffect(() => { void currentUserKey().then((u) => store.userPrefs(u)).then(setPrefs, () => undefined); }, []);
  const panelReset = (panel: SettingsPanel, title: string) => (
    <Button size="sm" variant="tertiary" disabled={panelIsDefault(s, panel)} aria-label={`Reset to defaults: ${title}`}
      onClick={() => { setS((p) => resetPanel(p, panel)); Toast.info(`${title}: back to the defaults. Save to keep them.`); }}>
      Reset to defaults
    </Button>
  );
  const head = (panel: SettingsPanel, title: string, heading: React.ReactNode) => (
    <div className="row-between">{heading}{panelReset(panel, title)}</div>
  );
  const factory = settingsAreFactory(settings) && mode === 'easy' && (!prefs || prefsAreFactory(prefs));
  function factoryReset() {
    confirmDanger({
      title: 'Reset everything to factory defaults?',
      content: 'Every setting on this page goes back to how the app ships, for everyone using the app (parallel searches, retries, limits, export pacing, maximum chunks, Lake cache, approval thresholds, and the engine and runs-kept settings this page doesn\'t show). Your own choices go back too: Easy mode, every minimized panel and diagram size, and Welcome at start. Runs, schedules, templates, datasets and connections are not touched, and runs already started keep their own settings.',
      confirmButtonText: 'Reset to factory defaults',
      onConfirm: async () => {
        try {
          await saveSettings(factorySettings(settings));
          await savePref(factoryPrefs);
          resetModeLocal();
          setPrefs(factoryPrefs(prefs ?? {}));
          Toast.success('Back to factory defaults. Panels show at their default size the next time each page opens.');
        } catch (e) {
          Toast.error(`Could not reset: ${errMsg(e)}`);
        }
      },
    });
  }

  async function save() {
    if (exportErr) return;
    setSaving(true);
    try {
      await saveSettings({ ...s, defaultConcurrency: Math.min(s.defaultConcurrency, s.maxConcurrency) });
      Toast.success('Settings saved.');
    } catch (e) {
      Toast.error(`Could not save settings: ${errMsg(e)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Settings</Breadcrumb></Breadcrumbs></PageCrumbs>} actions={<HelpTip placement="bottom" label="Settings" text="Defaults for new runs, shared by everyone using the app. Runs already started keep their own settings." />} />
      <div className="content">
        <PageIntro id="settings" />
        {settingsError && <div className="span-12"><Alert appearance="warning" title="Using default settings">{`Saved settings could not be read: ${settingsError}`}</Alert></div>}
        {changedElsewhere.length > 0 && dirty && <div className="span-12" data-settings-changed-elsewhere><Alert appearance="warning" title="Settings changed elsewhere">{`Settings were saved or updated while you were editing. Fields you didn't edit now show the saved values. You edited ${changedElsewhere.join(', ')}, which also changed; Save keeps your values, Cancel takes the saved ones.`}</Alert></div>}

        <div className="span-12 panel stack-md">
          <div className="row-between">
            <HelpHeading help="Every section of New run has its own Easy | Expert switch, remembered for you only (not for everyone using the app). This is the default for every section you haven't switched; New run's All sections switch sets it too.">Easy or Expert mode</HelpHeading>
            <Button size="sm" variant="tertiary" disabled={mode === 'easy' && !apart.length} aria-label="Reset to defaults: Easy or Expert mode" onClick={() => { setMode('easy'); resetSections(); Toast.info('Every section back to Easy (saved for you).'); }}>Reset to defaults</Button>
          </div>
          <RadioGroup name="mode" aria-label="Mode" layout="horizontal" FORCE__className="tile-grid" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <RadioTile value="easy" description="Each section shows what most runs need: New run measures your data and picks the chunks, parallel searches and safeguards, then shows what it chose and why. Anything set in Expert is still listed." FORCE__className="tile-even">Easy (recommended)</RadioTile>
            <RadioTile value="expert" description="Each section shows every control: chunk sizes and order, parallel searches, when to start, retries, timeouts, limits, delivery and notification details." FORCE__className="tile-even">Expert</RadioTile>
          </RadioGroup>
          {apart.length ? (
            <div className="stack-xs">
              <div className="row-between">
                <Text variant="body-sm-semibold">{`Set differently on New run (${apart.length})`}</Text>
                <Button size="sm" variant="tertiary" onClick={() => { resetSections(); Toast.info(`Every section follows the default (${mode === 'easy' ? 'Easy' : 'Expert'}) again.`); }}>Follow the default</Button>
              </div>
              <ul className="plain-list stack-xs">
                {apart.map(({ section, mode: m }) => (
                  <li key={section.id} className="row-tight">
                    <Text variant="body-sm-normal">{`${['Sources', 'Processing', 'Destinations'][section.step]}: ${section.title}`}</Text>
                    <Pill variant="muted" appearance="info">{m === 'easy' ? 'Easy' : 'Expert'}</Pill>
                    <Button size="sm" variant="tertiary" aria-label={`Follow the default: ${section.title}`} onClick={() => setSectionMode(section.id, mode)}>Follow the default</Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <Text variant="body-sm-normal" color="subtle">Every section follows the default. Switch one on New run and it is listed here.</Text>
          )}
        </div>

        <div className="span-6 panel stack-md">
          {head('engine', 'Engine', <HelpHeading help="Runs execute on Cribl with a backend function every minute. Shows whether it is available.">Engine</HelpHeading>)}
          <Text variant="body-sm-normal" color="subtle">
            Runs execute on Cribl (server-side) with the app&apos;s approved permissions, and keep going when the app is closed.
          </Text>
          <div className="row-between">
            <Text variant="body-sm-normal" color="subtle">
              {backend === undefined ? 'Checking the server-side engine…' : backend.available ? 'Server-side engine: available.' : `Server-side engine: not available. ${backend.reason}`}
            </Text>
            <Button size="sm" variant="tertiary" onClick={recheckBackend}>Check again</Button>
          </div>
          <div className="field-pair">
            <NumberField label="Server status check interval (s)" min={5} max={50} value={s.backendPollSeconds} onChange={num('backendPollSeconds', 5, 50)}
              helperText="Within each one-minute tick. Lower is faster but uses more of the app's API budget." />
            <NumberField label="Browser status check interval (s)" min={1} max={60} value={s.pollIntervalSeconds} onChange={num('pollIntervalSeconds', 1, 60)} />
          </div>
        </div>

        <div className="span-6 panel stack-md">
          {head('runDefaults', 'Run defaults', <HelpHeading help="Starting values for New run: parallel searches at a time, retries, time limits, the row limit, the time zone and the Worker Group.">Run defaults</HelpHeading>)}
          <div className="field-pair">
            <NumberField label="Parallel searches at a time (default)" min={1} max={s.maxConcurrency} value={s.defaultConcurrency} onChange={num('defaultConcurrency', 1, s.maxConcurrency)} />
            <NumberField label="Parallel searches at a time (maximum)" min={1} max={CONCURRENCY_LIMIT} value={s.maxConcurrency} onChange={num('maxConcurrency', 1, CONCURRENCY_LIMIT)}
              helperText={`An app-wide limit for any run (3 by default, up to 1,000). Whatever this says, a run never starts more searches at once than Cribl Search allows the app (Usage Groups and dynamic concurrency): New run holds it to that, and the engine reads it again while the run goes.${capacity ? ` ${capacityText(capacity)}` : ''}`} />
            <NumberField label="Automatic retries per chunk" min={0} max={10} value={s.retries} onChange={num('retries', 0, 10)} />
            <NumberField label="Cancel a chunk after (minutes)" min={1} max={1440} value={s.jobTimeoutMinutes} onChange={num('jobTimeoutMinutes', 1, 1440)} />
            <NumberField label="Row limit to watch for" min={0} value={s.defaultRowLimit} onChange={num('defaultRowLimit', 0, 10_000_000)}
              helperText="New runs use the Usage Group's results limit when Cribl reports one." />
          </div>
          <div className="field-pair">
            <SelectField label="Time zone" items={[{ id: 'local', label: 'Local' }, { id: 'utc', label: 'UTC' }]} value={s.defaultTimeZone}
              onChange={(k: Key | null) => k && set('defaultTimeZone', k as Settings['defaultTimeZone'])} />
            <TextField label="Default Worker Group" value={s.sendGroup} onChange={(v) => set('sendGroup', v.trim() || 'default')} />
          </div>
        </div>

        <div className="span-6 panel stack-md">
          {head('exportPacing', 'Export pacing', <HelpHeading help="Starting values for New run when it exports to a Lake or Lakehouse dataset. Several heavy exports at once can make Cribl Search drop searches (Unable to connect to host). Each run can change them, also while it runs (Pacing on the run page).">Export pacing</HelpHeading>)}
          <Checkbox checked={s.exportWaitForEach !== false} onChange={(e) => set('exportWaitForEach', e.target.checked)}>Wait for each chunk to finish before starting the next</Checkbox>
          <div className="field-pair">
            <NumberField label="Pause after each chunk (seconds)" min={0} max={3600} value={s.exportPauseSeconds ?? DEFAULT_SETTINGS.exportPauseSeconds!} onChange={num('exportPauseSeconds', 0, 3600)} disabled={s.exportWaitForEach === false} />
            <NumberField label="Most events per export chunk" min={0} max={100_000_000} value={s.exportMaxEvents ?? DEFAULT_SETTINGS.exportMaxEvents!} onChange={num('exportMaxEvents', 0, 100_000_000)}
              helperText="Recommended chunks for exports stay under this. 0 = no cap." />
          </div>
        </div>

        <div className="span-6 panel stack-md">
          {head('maxChunks', 'Maximum chunks per run', <HelpHeading help={'Every chunk is one Cribl Search job, and Cribl Search keeps only its newest jobs: the Search history job limit (Cribl Search > Settings > Search > Limits, 1,000 by default) and only for the Search history TTL (7 days by default). A run with more chunks than that pushes its own first jobs, and everyone else\'s, out of Search history, with their results. So a run stays a margin under Cribl\'s limit. Raise Cribl\'s limit there to allow longer runs.'}>
            Maximum chunks per run
          </HelpHeading>)}
          {(() => {
            const l = chunkLimit(s);
            const mode = s.maxChunksMode ?? 'history';
            return (
              <div className="stack-md">
                <RadioGroup name="max-chunks" aria-label="Maximum chunks per run" layout="vertical" value={mode}
                  onChange={(e) => set('maxChunksMode', e.target.value as Settings['maxChunksMode'])}>
                  <Radio value="history">Stay under Cribl Search&apos;s Search history job limit (recommended)</Radio>
                  <Radio value="fixed">A fixed number</Radio>
                </RadioGroup>
                {mode === 'history' ? (
                  <NumberField label="Margin under Cribl's limit (%)" min={0} max={90} value={s.historyMarginPct ?? DEFAULT_HISTORY_MARGIN}
                    onChange={num('historyMarginPct', 0, 90)}
                    helperText="Room left for everyone else's searches, so theirs aren't purged from Search history while a run goes." />
                ) : (
                  <NumberField label="Chunks per run (at most)" min={1} max={MAX_CHUNKS_CAP} value={s.maxChunks} onChange={num('maxChunks', 1, MAX_CHUNKS_CAP)} />
                )}
                <Text variant="body-sm-normal" color="subtle">
                  {`${s.criblHistoryMaxJobs ? `Cribl Search keeps ${fmtNum(s.criblHistoryMaxJobs)} jobs${s.criblHistoryTtl ? ` for ${s.criblHistoryTtl}` : ''} (Search history job limit). ` : 'Cribl Search\'s Search history job limit could not be read yet; it is read each time the app opens. '}A run may have up to ${fmtNum(l.max)} chunks${mode === 'fixed' ? '' : `: ${l.why}`}. Longer ranges split into several runs.`}
                </Text>
                {mode === 'fixed' && l.historyJobs && s.maxChunks > l.historyJobs && (
                  <Alert appearance="warning" layout="inline">{`${fmtNum(s.maxChunks)} is more than the ${fmtNum(l.historyJobs)} jobs Cribl Search keeps. A run that long pushes its first chunks' jobs, and other people's, out of Search history. Raise Cribl's Search history job limit first, or use a smaller number.`}</Alert>
                )}
              </div>
            );
          })()}
        </div>

        <div className="span-6 panel stack-md">
          {head('lakeCache', 'Lake cache', <HelpHeading help="Where Lake cache runs stage their events, how long Lake keeps a cache as a safety net, and the operator that writes it.">Lake cache</HelpHeading>)}
          <div className="field-pair">
            <TextField label="Lake ID" value={s.lakeId} onChange={(v) => set('lakeId', v.trim() || 'default')} />
            <NumberField label="Dataset retention (days)" min={1} max={365} value={s.cacheRetentionDays} onChange={num('cacheRetentionDays', 1, 365)}
              helperText="A safety net if a dataset is never deleted." />
          </div>
          <TextField label="Operator that saves results" value={s.exportClause} onChange={(v) => set('exportClause', v)}
            appearance={exportErr ? 'danger' : 'default'} helperText={exportErr ?? '{dataset} is replaced with the cache dataset name.'} />
        </div>

        <div className="span-6 panel stack-md">
          {head('approval', 'Approval for big runs', <HelpHeading help="Big runs ask whoever starts them to approve by typing the run name. The run records who approved it and why. Estimates come from New run's count or samples; set a value to 0 to turn that check off.">Approval for big runs</HelpHeading>)}
          <div className="field-pair">
            <NumberField label="Data read more than (TB)" min={0} max={100_000} step={0.1} value={s.approvalBytes / 1e12}
              onChange={(v) => set('approvalBytes', Number.isFinite(v) ? Math.max(0, v) * 1e12 : DEFAULT_SETTINGS.approvalBytes)} />
            <NumberField label="Total search time more than (hours)" min={0} max={100_000} value={s.approvalSearchHours} onChange={num('approvalSearchHours', 0, 100_000)} />
          </div>
          <HelpHeading as="h3" help="The app knows no price. Enter your own contract's rates and New run shows an estimate in credits next to the search time and data read. 0 leaves it off.">Credit estimate (your rates)</HelpHeading>
          <div className="field-pair">
            <NumberField label="Credits per search hour" min={0} max={1_000_000} step={0.01} value={s.creditsPerSearchHour ?? 0} onChange={(v) => set('creditsPerSearchHour', Number.isFinite(v) ? Math.max(0, v) : 0)} />
            <NumberField label="Credits per TB read" min={0} max={1_000_000} step={0.01} value={s.creditsPerTB ?? 0} onChange={(v) => set('creditsPerTB', Number.isFinite(v) ? Math.max(0, v) : 0)} />
          </div>
        </div>

        <div className="span-12 panel stack-md" id="alert-flood">
          {head('alertFlood', 'Alert flood guard', <HelpHeading help="However many runs, copies and schedules alert at once, Chunker sends at most this many alert notifications and System Messages in any hour, all together. Past it, the rest of that hour is held back (each run's log says so) and one System Message, at most one an hour, says Chunker is holding alerts back. Each run also keeps its own limit (20 an hour by default), shared by the runs of one copy or schedule.">Alert flood guard</HelpHeading>)}
          <NumberField label="Most alerts and System Messages in any hour, all runs together" min={ALERT_FLOOD_RANGE[0]} max={ALERT_FLOOD_RANGE[1]} value={alertFloodLimit(s)}
            onChange={num('alertFloodLimit', ALERT_FLOOD_RANGE[0], ALERT_FLOOD_RANGE[1])}
            helperText={`${ALERT_FLOOD_RANGE[0]} to ${ALERT_FLOOD_RANGE[1]}; ${ALERT_FLOOD_DEFAULT} by default. Test alerts and test messages count too.`} />
        </div>

        <div className="span-12 panel stack-md" id="stream-cleanup">
          {head('streamCleanup', 'Stream cleanup', <HelpHeading help="What happens to the Collectors, Event Breaker rulesets, Routes and Destinations the app made in Stream once no run uses them. A cleanup removes them, commits only the files they live in (jobs.yml, breakers.yml, pipelines/route.yml, outputs.yml) and deploys that commit. It waits, writing nothing, while someone else's change is in one of those files or the group has commits not yet deployed. Objects changed in Stream since the app saved them, kept ones and anything in use are never removed by a rule. Nothing is removed without approval: approve it on the Stream map or on the run that made it, or at Start. See and remove them yourself on the Stream map.">Stream cleanup</HelpHeading>)}
          <Text variant="body-sm-normal" color="subtle">The rules below only propose: an object is removed once someone approves it (on the Stream map, on the run that made it, or at Start). These choices set when an approved cleanup runs.</Text>
          <RadioGroup name="objectCleanupMode" aria-label="When an approved cleanup runs" layout="horizontal" FORCE__className="tile-grid" value={s.objectCleanupMode ?? 'quiet'} onChange={(e) => set('objectCleanupMode', e.target.value as 'press' | 'auto' | 'quiet')}>
            <RadioTile value="press" description="The Stream map shows what is due and approved; nothing is removed, committed or deployed until you press Clean up." FORCE__className="tile-even">When you press it</RadioTile>
            <RadioTile value="auto" description="The server-side engine removes what is due and approved, one Worker Group every 10 minutes, and commits and deploys only those files." FORCE__className="tile-even">Automatic</RadioTile>
            <RadioTile value="quiet" description="As Automatic, but only between the hours below (UTC), when a deploy disturbs least. Each sweep removes what is due and approved in one Worker Group with one deploy." FORCE__className="tile-even">Automatic in quiet hours (default)</RadioTile>
          </RadioGroup>
          {(() => {
            const rule = (k: 'cleanupCollectors' | 'cleanupRulesets' | 'cleanupRoutes', label: string, d: 'keep' | 'unused') => (
              <SelectField label={label} value={s[k] ?? d} onChange={(v: Key | null) => v && set(k, String(v) as 'keep' | 'after_run' | 'unused')}
                items={[{ id: 'unused', label: `Remove after ${s.cleanupUnusedDays ?? 7} days unused` }, { id: 'after_run', label: 'Remove once no run uses it' }, { id: 'keep', label: 'Keep until I remove it' }]} />
            );
            return (
              <>
                <div className="field-pair">{rule('cleanupCollectors', 'Collectors', 'unused')}{rule('cleanupRulesets', 'Event Breaker rulesets', 'keep')}</div>
                <div className="field-pair">
                  {rule('cleanupRoutes', 'Routes and Destinations left over', 'keep')}
                  <NumberField label="Unused for (days)" min={1} max={365} value={s.cleanupUnusedDays ?? 7} onChange={num('cleanupUnusedDays', 1, 365)} helperText="Counted from the end of the last run that used it (or from when the app first saw it)." />
                </div>
                <div className="field-pair">
                  <NumberField label="Quiet hours from (UTC hour)" min={0} max={23} value={s.cleanupQuietStart ?? 22} onChange={num('cleanupQuietStart', 0, 23)} disabled={s.objectCleanupMode !== 'quiet'} />
                  <NumberField label="Quiet hours until (UTC hour)" min={0} max={23} value={s.cleanupQuietEnd ?? 6} onChange={num('cleanupQuietEnd', 0, 23)} disabled={s.objectCleanupMode !== 'quiet'} />
                </div>
              </>
            );
          })()}
          <Text variant="body-sm-normal" color="subtle">Event Breaker rulesets are kept by default: one ruleset serves every run with the same settings, so keeping it saves a deploy (and a Worker restart) at the next run. Routes and Destinations are kept by default too: each run already removes its own when it ends, as its Stream setup says. Rules act only for objects the app made (chunker_*).</Text>
        </div>

        <div className="span-12 panel stack-md" id="run-archive">
          {head('runArchive', 'Run archive', <HelpHeading help="When a run is deleted in the app, a copy of it is kept on the Runs page's Archive: its settings, time range, chunks, counts, errors, Stream setup and activity. No events are kept, and runs hold no sign-ins. From there you can run it again, restore it, download its report, save it as a template, or export the archive as a file. Runs a schedule or a continuous copy removes are not archived.">Run archive</HelpHeading>)}
          <Checkbox checked={s.archiveRuns !== false} onChange={(e) => set('archiveRuns', e.target.checked)}>Keep a copy of each run deleted in the app</Checkbox>
          <div className="field-pair">
            <NumberField label="Keep the newest" min={1} max={5000} value={s.archiveKeep ?? 500} onChange={num('archiveKeep', 1, 5000)} disabled={s.archiveRuns === false} helperText="Archived runs; older ones go first." />
            <NumberField label="Keep for (days)" min={1} max={3650} value={s.archiveDays ?? 90} onChange={num('archiveDays', 1, 3650)} disabled={s.archiveRuns === false} helperText="Counted from when the run was deleted." />
          </div>
        </div>

        <div className="span-12 row-end">
          <Button variant="secondary" disabled={!dirty} onClick={() => { setS(settings); setChangedElsewhere([]); }}>Cancel</Button>
          <Button variant="primary" disabled={!dirty || !!exportErr} pending={saving} onClick={save}>Save</Button>
        </div>
        <div className="span-12 panel stack-md" id="sharing">
          {head('sharing', 'Search sharing', <HelpHeading help="A workspace runs only so many searches at once. While a run has chunks to start, the engine reads Search history every 2 minutes and counts the searches from outside this app that haven't finished: people, dashboards, scheduled searches. When they run, the run starts half as many at once; when one waits in Cribl's queue, the run starts nothing new until it starts. Running chunks always finish, so nothing is lost or searched twice. It is not Pause: the run stays running and goes back to full speed after a quiet spell. Applies to every run on Cribl Search, from the next check; a run can opt out in New run.">Search sharing</HelpHeading>)}
          <Text variant="body-sm-semibold">Run control for new runs</Text>
          <RadioGroup name="runControl" aria-label="Run control for new runs" layout="horizontal" FORCE__className="tile-grid" value={s.runControl ?? 'auto'} onChange={(e) => set('runControl', e.target.value as 'auto' | 'manual')}>
            <RadioTile value="auto" description="The app sets parallel searches (up to the number you give) and makes room for other searches by itself. Change it per run in the run's Controls panel." FORCE__className="tile-even">Auto (default)</RadioTile>
            <RadioTile value="manual" description="Your numbers stand. The app only suggests changes; Cribl throttling, dropped searches and Stream backing up still slow a run down." FORCE__className="tile-even">Manual</RadioTile>
          </RadioGroup>
          <Text variant="body-sm-semibold">When other searches need room (Auto runs)</Text>
          <RadioGroup name="sharingMode" aria-label="When other searches need room" layout="horizontal" FORCE__className="tile-grid" value={s.sharingMode ?? 'ask'} onChange={(e) => set('sharingMode', e.target.value as SharingMode)}>
            <RadioTile value="off" description="Runs never slow down or pause for other searches, and runs of this app don't share." FORCE__className="tile-even">Off</RadioTile>
            <RadioTile value="advise" description="The run page says when other searches need room and offers to slow down or pause. Nothing changes unless someone chooses it." FORCE__className="tile-even">Advise</RadioTile>
            <RadioTile value="ask" description="Anyone with the app open is asked first. Unless someone chooses Not now in time, it applies by itself, also when no one has the app open." FORCE__className="tile-even">Ask first (default)</RadioTile>
            <RadioTile value="auto" description="Runs slow down or pause at once, and go back to full speed by themselves." FORCE__className="tile-even">Automatic</RadioTile>
          </RadioGroup>
          <div className="field-pair">
            <NumberField label="Slow down when this many other searches run" min={1} max={100} value={s.sharingBusyAt ?? 1} onChange={num('sharingBusyAt', 1, 100)} disabled={s.sharingMode === 'off'}
              helperText="Searches from outside this app that haven't finished. A search waiting in Cribl's queue always pauses new chunks." />
            <NumberField label="Back to full speed after quiet for (minutes)" min={1} max={120} value={s.sharingQuietMinutes ?? 5} onChange={num('sharingQuietMinutes', 1, 120)} disabled={s.sharingMode === 'off'} />
            <NumberField label="Ask first: applies by itself after (seconds)" min={10} max={600} value={s.sharingAskSeconds ?? 30} onChange={num('sharingAskSeconds', 10, 600)} disabled={s.sharingMode !== 'ask'} />
          </div>
          <Checkbox checked={s.sharingFairShare !== false} disabled={s.sharingMode === 'off'} onChange={(e) => set('sharingFairShare', e.target.checked)}>Share fairly between this app&apos;s runs: when several search at once, each starts an equal part of what Cribl allows the app (at least one)</Checkbox>
        </div>

        <SetupFilePanel settings={settings} saveSettings={saveSettings} />
        <div className="span-12 panel stack-md">
          <div className="row-between">
            <HelpHeading help="Puts every setting on this page back to how the app ships, for everyone using the app, and your own choices (Easy mode, minimized panels and diagram sizes, Welcome at start) back for you. Runs, schedules, templates, datasets and connections are kept.">Factory defaults</HelpHeading>
            <Button variant="secondary" appearance="danger" disabled={factory} onClick={factoryReset}>Reset everything to factory defaults</Button>
          </div>
          <Text variant="body-sm-normal" color="subtle">
            {factory ? 'Everything is at the factory defaults.' : 'Clears every customization: all settings on this page (for everyone using the app) and your own mode, panel and Welcome choices. Runs, schedules, templates, datasets and connections are kept. Each panel above also has its own Reset to defaults.'}
          </Text>
        </div>
        <ChangeLog />
      </div>
    </>
  );
}
