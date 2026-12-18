import { CONCURRENCY_LIMIT, capacityText } from '../../shared/searchCapacity';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import { Alert, Breadcrumb, Breadcrumbs, Button, Checkbox, NumberField, PageHeader, Radio, RadioGroup, RadioTile, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types';
import { chunkLimit, DEFAULT_HISTORY_MARGIN, MAX_CHUNKS_CAP } from '../../shared/chunkLimit';
import { useAppState } from '../lib/hooks';
import HelpTip, { HelpHeading } from '../components/HelpTip';
import ChangeLog from '../components/ChangeLog';
import { resetModeLocal, useMode, type Mode } from '../lib/mode';
import { factoryPrefs, factorySettings, panelIsDefault, prefsAreFactory, resetPanel, settingsAreFactory, type SettingsPanel } from '../../shared/settingsReset';
import { savePref } from '../lib/collapse';
import { confirmDanger } from '../lib/confirm';
import { currentUserKey } from '../lib/env';
import { store } from '../lib/clients';
import type { UserPrefs } from '../../shared/store';
import { useSearchCapacity } from '../lib/useSearchCapacity';

export default function SettingsPage() {
  const { settings, saveSettings, settingsError, backend, recheckBackend } = useAppState();
  const [mode, setMode] = useMode();
  const capacity = useSearchCapacity();
  const [s, setS] = useState<Settings>(settings);
  const [saving, setSaving] = useState(false);
  useEffect(() => setS(settings), [settings]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));
  const num = (k: keyof Settings, min: number, max: number) => (v: number) => set(k, (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : DEFAULT_SETTINGS[k]) as never);

  const exportErr = s.exportClause.includes('{dataset}') ? undefined : 'Must contain {dataset}.';
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);

  // Reset to defaults (1.3.86): a panel's own fields go back in the form (Save keeps them); Factory
  // defaults saves every setting and the user's own choices at once, after a confirm.
  const [prefs, setPrefs] = useState<UserPrefs>();
  useEffect(() => { void currentUserKey().then((u) => store.userPrefs(u)).then(setPrefs, () => undefined); }, []);
  const panelReset = (panel: SettingsPanel, title: string) => (
    <Button size="sm" variant="tertiary" disabled={panelIsDefault(s, panel)} aria-label={`Reset ${title} to defaults`}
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
          Toast.error(`Could not reset: ${e instanceof Error ? e.message : String(e)}`);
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
      Toast.error(`Could not save settings: ${e instanceof Error ? e.message : String(e)}`);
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

        <div className="span-12 panel stack-md">
          <div className="row-between">
            <HelpHeading help="The mode every New run starts in: Easy unless you change it here. Your own choice, saved for you only (not for everyone using the app). The switch at the top of New run changes one run only.">Easy or Expert mode</HelpHeading>
            <Button size="sm" variant="tertiary" disabled={mode === 'easy'} aria-label="Reset Easy or Expert mode to defaults" onClick={() => { setMode('easy'); Toast.info('Back to Easy mode (saved for you).'); }}>Reset to defaults</Button>
          </div>
          <RadioGroup name="mode" aria-label="Mode" layout="horizontal" FORCE__className="tile-grid" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <RadioTile value="easy" description="New run measures your data and picks the chunk size, parallel searches and safeguards, then shows what it chose and why. Chunk, retry and limit settings stay hidden." FORCE__className="tile-even">Easy (recommended)</RadioTile>
            <RadioTile value="expert" description="New run shows every chunk setting: Safer, Balanced or Faster, sizing by time or by events per search, parallel searches, when to start, retries, timeouts and limits." FORCE__className="tile-even">Expert</RadioTile>
          </RadioGroup>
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
                  {`${s.criblHistoryMaxJobs ? `Cribl Search keeps ${s.criblHistoryMaxJobs.toLocaleString('en-US')} jobs${s.criblHistoryTtl ? ` for ${s.criblHistoryTtl}` : ''} (Search history job limit). ` : 'Cribl Search\'s Search history job limit could not be read yet; it is read each time the app opens. '}A run may have up to ${l.max.toLocaleString('en-US')} chunks${mode === 'fixed' ? '' : `: ${l.why}`}. Longer ranges split into several runs.`}
                </Text>
                {mode === 'fixed' && l.historyJobs && s.maxChunks > l.historyJobs && (
                  <Alert appearance="warning" layout="inline">{`${s.maxChunks.toLocaleString('en-US')} is more than the ${l.historyJobs.toLocaleString('en-US')} jobs Cribl Search keeps. A run that long pushes its first chunks' jobs, and other people's, out of Search history. Raise Cribl's Search history job limit first, or use a smaller number.`}</Alert>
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
        </div>

        <div className="span-12 row-end">
          <Button variant="secondary" disabled={!dirty} onClick={() => setS(settings)}>Cancel</Button>
          <Button variant="primary" disabled={!dirty || !!exportErr} pending={saving} onClick={save}>Save</Button>
        </div>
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
