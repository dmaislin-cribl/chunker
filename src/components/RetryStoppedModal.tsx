// Retry after Stop cut chunks off part-way (1.3.80). When running those chunks again could deliver
// events twice (Direct to Stream, untagged exports, Stream Replay), the user chooses: run them again
// from the start, or leave them stopped and re-run them later from Validation. A tagged export never
// gets here: Retry picks up exactly (it counts what the stopped search wrote and writes only the rest).
import { Button, Modal, Radio, RadioGroup, Text } from '@capra/core';
import { useState } from 'react';
import type { Run } from '../../shared/types';
import { stoppedChunks } from '../../shared/plan/pickUp';

const WHERE: Record<string, string> = {
  direct: 'sent to Stream',
  export: 'written to the dataset',
  collect: 'replayed through Stream',
};

export default function RetryStoppedModal({ run, unfinished, onClose, onRetry }: {
  run: Run;
  unfinished: number;
  onClose: () => void;
  onRetry: (skipStopped: boolean) => void;
}) {
  const [choice, setChoice] = useState<'rerun' | 'skip'>('skip');
  const stopped = stoppedChunks(run);
  const ids = stopped.map((c) => c.id);
  const list = ids.length > 4 ? `${ids.slice(0, 4).join(', ')} and ${ids.length - 4} more` : ids.join(', ');
  const where = WHERE[run.config.delivery] ?? 'delivered';
  const others = unfinished - stopped.length;
  return (
    <Modal
      isOpen
      size="md"
      title={`Run the ${stopped.length === 1 ? 'chunk' : `${stopped.length} chunks`} Stop cut off again?`}
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => onRetry(choice === 'skip')}>Retry</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        <Text>
          {`Stop canceled ${list} while ${stopped.length === 1 ? 'its search was' : 'their searches were'} running. Some of ${stopped.length === 1 ? 'its' : 'their'} events may already have been ${where}, and Cribl can't tell which, so running ${stopped.length === 1 ? 'it' : 'them'} again from the start can deliver those events a second time to the destination.`}
        </Text>
        <RadioGroup name="retry-stopped" aria-label="What to do with the stopped chunks" value={choice} onChange={(e) => setChoice(e.target.value as 'rerun' | 'skip')}>
          <Radio value="skip">{`Leave ${stopped.length === 1 ? 'it' : 'them'} stopped for now (no duplicates)`}</Radio>
          <Radio value="rerun">{`Run ${stopped.length === 1 ? 'it' : 'them'} again from the start (may duplicate)`}</Radio>
        </RadioGroup>
        <Text variant="body-sm-normal" color="subtle">
          {choice === 'skip'
            ? `${others > 0 ? `The other ${others} unfinished ${others === 1 ? 'chunk runs' : 'chunks run'}. ` : ''}Validation shows the stopped ${stopped.length === 1 ? 'window' : 'windows'} as not completed; check the destination, then re-run ${stopped.length === 1 ? 'it' : 'them'} from Validation if anything is missing. To pick up exactly next time, use Pause (it lets running searches finish), or export with event tags and an event ID field.`
            : 'Each chunk runs its whole window again. Check the destination for duplicates afterwards; Validation compares the counts.'}
        </Text>
      </div>
    </Modal>
  );
}
