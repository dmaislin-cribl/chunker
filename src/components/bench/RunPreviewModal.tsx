// 1.3.140: before a benchmark runs searches on a press, every one is shown: the search, the dataset and the
// exact query, so nothing runs unseen. A Modal (not Modal.confirm): the list can be long and scrolls.
import { Alert, Button, Modal, Text } from '@capra/core';
import { useState } from 'react';
import type { RunPreview } from '../../../shared/bench/benchmark';
import { fmtNum } from '../../lib/format';

export interface RunPreviewAsk {
  title: string;
  intro: string;
  items: RunPreview[];
  confirmText: string;
  onConfirm: () => Promise<void>;
}

export default function RunPreviewModal({ ask, onClose }: { ask: RunPreviewAsk; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const total = ask.items.reduce((a, i) => a + i.rows.reduce((x, r) => x + r.searches, 0), 0);
  const go = async () => {
    setBusy(true);
    try { await ask.onConfirm(); onClose(); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen size="lg" title={ask.title} onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={(
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={() => void go()} pending={busy} disabled={!total}>{ask.confirmText}</Button>
        </Modal.FooterActions>
      )}>
      <div className="stack-md" data-bench-run-preview>
        <Text>{ask.intro}</Text>
        {total
          ? <Text variant="body-sm-semibold">{`${fmtNum(total)} ${total === 1 ? 'search' : 'searches'}, one at a time. Each one runs exactly the query shown:`}</Text>
          : <Alert appearance="info" layout="inline">Nothing to run: every cell already has a time.</Alert>}
        <div className="rows-window stack-sm">
          {ask.items.map((i) => (
            <div key={i.test} className="stack-xs" data-bench-run-preview-test={i.test}>
              <Text variant="body-md-semibold">{i.title}</Text>
              {i.rows.map((r) => (
                <div key={r.target} className="stack-xs">
                  <Text variant="body-sm-normal">{`${r.label}${r.searches > 1 ? ` (${fmtNum(r.searches)} rounds)` : ''}`}</Text>
                  <pre className="mono trial-query">{r.query || '(no query: this dataset can\'t be asked this search)'}</pre>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
