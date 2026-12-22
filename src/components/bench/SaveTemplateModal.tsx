// 1.3.138: saves New benchmark's choices (or a benchmark's) as a template, new or in place of the one it
// was opened from. Replacing asks in the dialog itself: the radio names the template it overwrites.
import { Alert, Button, Modal, Radio, RadioGroup, Text, TextArea, TextField, Toast } from '@capra/core';
import { useEffect, useState } from 'react';
import { MAX_TEMPLATE_NAME, templateIdFor, templateSummary, validateTemplate, type BenchDraft, type BenchTemplate } from '../../../shared/bench/benchTemplates';
import { errMsg } from '../../../shared/text';
import { quiet } from '../../../shared/app/bestEffort';
import { benchTemplates } from '../../lib/benchmarks';
import { currentUser } from '../../lib/env';

interface Props {
  draft: BenchDraft;
  /** The step it opens at (0-3). */
  step: number;
  defaultName?: string;
  /** The template the draft was opened from, offered to replace. */
  from?: BenchTemplate;
  onClose: () => void;
  onSaved?: (t: BenchTemplate) => void;
}

const STEP_TEXT = ['Datasets and time', 'Searches', 'Copies', 'Review and start'];

export default function SaveTemplateModal({ draft, step, defaultName, from, onClose, onSaved }: Props) {
  const [name, setName] = useState(from?.name ?? defaultName ?? '');
  const [description, setDescription] = useState(from?.description ?? '');
  const [how, setHow] = useState<'new' | 'replace'>(from ? 'replace' : 'new');
  const [taken, setTaken] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { benchTemplates.list().then((l) => setTaken(l.map((t) => t.id)), quiet('SaveTemplateModal')); }, []);

  const now = Date.now();
  const replacing = how === 'replace' && !!from;
  const t: BenchTemplate = {
    id: replacing ? from!.id : templateIdFor(name, taken),
    name: name.trim(),
    ...(description.trim() ? { description: description.trim() } : {}),
    step,
    draft,
    createdAt: replacing ? from!.createdAt : now,
    ...(replacing && from!.createdBy ? { createdBy: from!.createdBy } : {}),
    updatedAt: now,
  };
  const problems = validateTemplate(t);

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const by = replacing ? undefined : await currentUser().catch(quiet('SaveTemplateModal'));
      const out = by ? { ...t, createdBy: by } : t;
      await benchTemplates.save(out);
      Toast.success(`Template ${out.name} ${replacing ? 'replaced' : 'saved'}.`);
      onSaved?.(out);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen size="md" title="Save as template" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void save()} pending={busy} disabled={problems.length > 0}>{replacing ? `Replace ${from!.name}` : 'Save template'}</Button></Modal.FooterActions>}>
      <div className="stack-md" data-save-template>
        {from && (
          <RadioGroup name="tpl-how" aria-label="New or replace" value={how} onChange={(e) => setHow(e.target.value as 'new' | 'replace')}>
            <Radio value="replace">{`Replace ${from.name} (what it holds now is overwritten)`}</Radio>
            <Radio value="new">Save as a new template</Radio>
          </RadioGroup>
        )}
        <TextField label="Name" required value={name} onChange={setName} maxLength={MAX_TEMPLATE_NAME} />
        <TextArea label="Description (optional)" autoSize={{ minRows: 1, maxRows: 4 }} value={description} onChange={setDescription} />
        <Text variant="body-sm-normal" color="subtle">{`${templateSummary(t)} It opens at step ${step + 1}, ${STEP_TEXT[step]}, and checks the datasets again. Everyone who uses the app sees templates.${draft.range.quick ? ` The window is the newest ${draft.range.quick} whenever it is opened.` : ' The window is kept as it is now.'}`}</Text>
        {error && <Alert appearance="danger" layout="inline" title="Could not save">{error}</Alert>}
      </div>
    </Modal>
  );
}
