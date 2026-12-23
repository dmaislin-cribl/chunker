// 1.3.153 Dataset settings: the one review before anything is written (Save, Put back, Duplicate as…).
// Lists what changes (changeLines), the problems Cribl would refuse (they disable the button), the
// app's Event Breaker rulesets it writes first, and the app's runs and schedules that read the
// dataset. A Modal (not Modal.confirm): the list can be long and scrolls. When Cribl's copy changed
// since the page read it, the save is refused (ChangedSinceError) and Reload is offered.
import { Alert, Button, Modal, Text } from '@capra/core';
import { useState } from 'react';
import { changeLines, configProblems, type Rec } from '../../../shared/sources/datasetConfig';
import type { RulesetWrite } from '../../../shared/sources/searchRulesets';
import { errMsg } from '../../../shared/text';

export interface ConfigReview {
  title: string;
  /** What the dataset is now, and what it becomes (for Duplicate: the source and the copy). */
  before: Rec;
  after: Rec;
  /** Lines to show instead of the field-by-field diff (Duplicate lists what the copy is). */
  intro?: string[];
  notes?: string[];
  writes: RulesetWrite[];
  inUse: string[];
  confirmText: string;
  /** Problems checked against `before` (a save) or alone (a new dataset). */
  checkAgainstBefore?: boolean;
  run: () => Promise<void>;
}

const isChangedSince = (e: unknown) => e instanceof Error && e.name === 'ChangedSinceError';

export default function ConfigReviewModal({ review, onClose, onReload }: { review: ConfigReview; onClose: () => void; onReload?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; changed: boolean }>();
  const lines = changeLines(review.before, review.after);
  const problems = configProblems(review.after, review.checkAgainstBefore === false ? undefined : review.before);
  const nothing = !lines.length && !review.intro?.length;

  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await review.run();
      onClose();
    } catch (e) {
      setError({ text: errMsg(e), changed: isChangedSince(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen size="lg" title={review.title} onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={(
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={() => void go()} pending={busy} disabled={nothing || problems.length > 0 || !!error?.changed}>
            {nothing ? 'Nothing to change' : review.confirmText}
          </Button>
        </Modal.FooterActions>
      )}>
      <div className="stack-md" data-config-review>
        {review.intro && review.intro.length > 0 && (
          <ul className="plain-list stack-xs" data-config-intro>{review.intro.map((l) => <li key={l}><Text variant="body-sm-normal">{l}</Text></li>)}</ul>
        )}
        <div className="stack-xs">
          <Text variant="body-md-semibold">What changes</Text>
          {lines.length ? (
            <ul className="rows-window plain-list stack-xs mono" data-config-changes>
              {lines.map((l, i) => <li key={`${i}:${l}`}><Text variant="body-sm-normal">{l}</Text></li>)}
            </ul>
          ) : <Text variant="body-sm-normal" color="subtle">No setting differs.</Text>}
        </div>
        {review.writes.length > 0 && (
          <div className="stack-xs" data-config-writes>
            <Text variant="body-md-semibold">Also written first</Text>
            <ul className="plain-list stack-xs">{review.writes.map((w) => <li key={w.id}><Text variant="body-sm-normal">{w.line}</Text></li>)}</ul>
          </div>
        )}
        {review.notes?.map((n) => <Alert key={n} layout="inline" appearance="info">{n}</Alert>)}
        {problems.map((p) => <Alert key={`${p.key}:${p.text}`} layout="inline" appearance="danger">{p.text}</Alert>)}
        {review.inUse.length > 0 && (
          <div data-config-in-use>
            <Alert appearance="warning" title="The app reads this dataset">
              {`${review.inUse.join('; ')}. Searches that start after the change read the new settings.`}
            </Alert>
          </div>
        )}
        {error && (
          <Alert appearance="danger" title={error.changed ? 'Changed in Cribl since you opened it' : 'Could not save'}>
            <div className="stack-sm">
              <span>{error.text}</span>
              {error.changed && onReload && <div><Button size="sm" variant="secondary" onClick={() => { onReload(); onClose(); }}>Reload</Button></div>}
            </div>
          </Alert>
        )}
      </div>
    </Modal>
  );
}
