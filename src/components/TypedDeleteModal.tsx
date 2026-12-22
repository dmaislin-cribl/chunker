// 1.3.134: the one type-to-confirm delete dialog (datasets, benchmark copies). Nothing is deleted until
// the user types one of `words` (the name, or DELETE) and presses the button; Enter works once it matches.
// `onConfirm` throws, or returns an error text, to keep the dialog open with the error shown.
import { Alert, Button, IconButton, Modal, Text, TextField, Toast, Tooltip } from '@capra/core';
import { CopyOutlined } from '@capra/icons';
import { useState, type ReactNode } from 'react';
import { errMsg } from '../../shared/text';
import { writeClipboard } from '../lib/clipboard';

interface Props {
  title: string;
  /** What will be deleted and what it means. */
  children: ReactNode;
  /** Any of these, typed exactly (trimmed), confirms. The first is offered with a Copy button when it isn't DELETE. */
  words: string[];
  button: string;
  errorTitle: string;
  onClose: () => void;
  onConfirm: () => Promise<string | void>;
}

export const typedMatches = (typed: string, words: string[]) => words.includes(typed.trim());

export default function TypedDeleteModal({ title, children, words, button, errorTitle, onClose, onConfirm }: Props) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const match = typedMatches(typed, words);
  const name = words[0] !== 'DELETE' ? words[0] : undefined;
  const prompt = words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}` : words[0]!;

  const go = async () => {
    if (!match || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const problem = await onConfirm();
      if (problem) setError(problem);
      else onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen size="md" title={title} onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button appearance="danger" onClick={() => void go()} disabled={!match} pending={busy}>{button}</Button></Modal.FooterActions>}>
      <div className="stack-md">
        {children}
        <div className="row-tight">
          <Text variant="body-md-semibold">{`Type ${prompt} to confirm`}</Text>
          {name && (
            <Tooltip title="Copy the name">
              <IconButton icon={CopyOutlined} aria-label="Copy the name" size="sm" variant="tertiary"
                onClick={() => void writeClipboard(name).then(() => Toast.success('Name copied. Paste it below to confirm.'), (e) => Toast.error(`Could not copy: ${errMsg(e)}`))} />
            </Tooltip>
          )}
        </div>
        <TextField label={words.length > 1 ? 'Name or DELETE' : `Type ${words[0]}`} value={typed} onChange={setTyped} autoFocus onKeyDown={(e) => { if (e.key === 'Enter') void go(); }} />
        {error && <Alert appearance="danger" layout="inline" title={errorTitle}>{error}</Alert>}
      </div>
    </Modal>
  );
}
