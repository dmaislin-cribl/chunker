// 1.3.134 Settings > Setup file: export the app's setup (Settings, templates, schedules and copies, the
// benchmark Search library) as one JSON file, or import one from another workspace (shared/app/setupFile.ts).
// Import adds only, after a review: schedules and copies come in turned off, and Settings are replaced
// only when ticked.
import { Alert, Button, Checkbox, Modal, Text, TextArea, Toast } from '@capra/core';
import { Download, Upload } from '@capra/icons';
import { useState } from 'react';
import { describeImport, exportSetup, parseSetupFile, type SetupImport } from '../../shared/app/setupFile';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types';
import { errMsg } from '../../shared/text';
import { benchLibrary } from '../lib/benchmarks';
import { store } from '../lib/clients';
import { saveFile } from '../lib/download';
import { HelpHeading } from './HelpTip';
import { quiet } from '../../shared/app/bestEffort';

export default function SetupFilePanel({ settings, saveSettings }: { settings: Settings; saveSettings: (s: Settings) => Promise<void> }) {
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<SetupImport>();
  const [applySettings, setApplySettings] = useState(false);
  const [busy, setBusy] = useState(false);

  async function doExport() {
    setExporting(true);
    try {
      const [templates, schedules, library] = await Promise.all([store.templates(), store.schedules(), benchLibrary.list()]);
      const file = exportSetup({ settings, templates, schedules, library }, Date.now());
      saveFile(`chunker-setup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(file, null, 2), 'application/json');
      Toast.success(`Exported ${templates.length} templates, ${schedules.length} schedules and copies, ${library.length} library searches and the Settings.`);
    } catch (e) {
      Toast.error(`Could not export: ${errMsg(e)}`);
    } finally {
      setExporting(false);
    }
  }

  async function review() {
    const library = await benchLibrary.list().catch(quiet('SetupFilePanel', []));
    setParsed(parseSetupFile(text, Date.now(), { libraryIds: library.map((l) => l.id) }));
  }

  async function doImport() {
    if (!parsed) return;
    setBusy(true);
    try {
      for (const t of parsed.templates) await store.saveTemplate(t);
      for (const s of parsed.schedules) await store.saveSchedule(s);
      for (const l of parsed.library) await benchLibrary.save(l);
      if (applySettings && parsed.settings) await saveSettings({ ...DEFAULT_SETTINGS, ...parsed.settings, engine: settings.engine, criblHistoryMaxJobs: settings.criblHistoryMaxJobs, criblHistoryTtl: settings.criblHistoryTtl });
      Toast.success(`Imported: ${describeImport(parsed, applySettings).join(' ')}`);
      setOpen(false);
      setText('');
      setParsed(undefined);
    } catch (e) {
      Toast.error(`Could not finish the import (what was saved stays): ${errMsg(e)}`);
    } finally {
      setBusy(false);
    }
  }

  const lines = parsed ? describeImport(parsed, applySettings) : [];
  const nothing = parsed && !parsed.templates.length && !parsed.schedules.length && !parsed.library.length && !(applySettings && parsed.settings);
  return (
    <div className="span-12 panel stack-md" id="setup-file">
      <div className="row-between">
        <HelpHeading help="One JSON file with this app's Settings, run templates, schedules and continuous copies, and the benchmark Search library, to move them to another workspace or keep a copy. No runs, no events and no sign-ins: the app stores none, and connections stay in Cribl's Dataset Providers.">Setup file</HelpHeading>
        <div className="row-tight">
          <Button variant="secondary" leadingIcon={Upload} onClick={() => setOpen(true)}>Import</Button>
          <Button variant="secondary" leadingIcon={Download} pending={exporting} onClick={() => void doExport()}>Export</Button>
        </div>
      </div>
      <Text variant="body-sm-normal" color="subtle">Export saves the setup as a file. Import adds what a file holds, after a review: nothing is overwritten, schedules and copies come in turned off, and Settings change only if you tick it. Check extra fields and URLs before sharing a file: they are exported as saved.</Text>
      <Modal isOpen={open} size="lg" title="Import a setup file" onClose={() => setOpen(false)} onIsOpenChange={(o) => !o && !busy && setOpen(false)}
        footer={<Modal.FooterActions>
          <Button variant="tertiary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          {parsed
            ? <Button variant="primary" pending={busy} disabled={!!nothing} onClick={() => void doImport()}>Import</Button>
            : <Button variant="primary" disabled={!text.trim()} onClick={() => void review()}>Review</Button>}
        </Modal.FooterActions>}>
        <div className="stack-sm">
          <Text variant="body-sm-normal" color="subtle">Paste the file from Export. Review shows what it adds before anything is saved.</Text>
          <TextArea label="Setup JSON" autoSize={{ minRows: 6, maxRows: 16 }} value={text} onChange={(v) => { setText(v); setParsed(undefined); }} />
          {parsed && (
            <div className="stack-sm" data-step-review>
              {lines.length > 0 && <ul className="plain-list">{lines.map((l) => <li key={l}>{l}</li>)}</ul>}
              {parsed.settings && <Checkbox checked={applySettings} onChange={(e) => setApplySettings(e.target.checked)}>Also replace this workspace&apos;s Settings with the file&apos;s (for everyone using the app)</Checkbox>}
              {parsed.findings.length > 0 && (
                <Alert appearance="warning" layout="inline" title="Check these before importing">
                  <ul className="plain-list">{parsed.findings.slice(0, 8).map((f, i) => <li key={i}>{`${f.where}: ${f.kind} (${f.sample})`}</li>)}</ul>
                </Alert>
              )}
              {parsed.problems.length > 0 && (
                <Alert appearance={nothing ? 'danger' : 'warning'} layout="inline" title={nothing ? 'Nothing to import' : 'Some entries are left out'}>
                  <ul className="plain-list">{parsed.problems.slice(0, 10).map((p) => <li key={p}>{p}</li>)}</ul>
                </Alert>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
