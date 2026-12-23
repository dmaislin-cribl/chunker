import { Alert, Button, Modal, Toast } from '@capra/core';
import { errMsg } from '../../shared/text';
import { type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { othersRunNote } from '../../shared/run/ownership';

interface ConfirmOptions {
  title: string;
  content?: ReactNode;
  confirmButtonText?: string;
  cancelButtonText?: string;
  onConfirm?: () => unknown;
  onClose?: () => void;
  /**
   * 1.3.134: whose run this changes. When someone else started it, the dialog says so above the text
   * (shared/run/ownership.ts othersRunNote). It never refuses: the person can still go ahead.
   */
  owner?: Owner;
}

export interface Owner {
  createdBy?: string;
  me?: string;
  /** "Stopping it", "Deleting it"… */
  verb: string;
}

type Tone = 'warning' | 'danger';

/**
 * Capra's Modal.warning / Modal.danger have no close X and no Cancel, so Escape was the only way out.
 * These open the full Capra Modal instead: a close X in the header, Cancel, Escape, and the confirm
 * button in the warning or danger tone. The confirm button shows a pending state while onConfirm runs.
 */
function open(tone: Tone, o: ConfirmOptions): { close: () => void } {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const root = createRoot(mount);
  let done = false;
  const unmount = () => {
    if (done) return;
    done = true;
    o.onClose?.();
    // Let the close animation finish before removing the tree.
    setTimeout(() => {
      root.unmount();
      mount.remove();
    }, 200);
  };
  let closeRef = () => {};

  const note = o.owner ? othersRunNote(o.owner.createdBy, o.owner.me, o.owner.verb) : '';
  const body = typeof o.content === 'string' || o.content === undefined ? <Alert appearance={tone} layout="inline">{o.content}</Alert> : o.content;

  function Confirm() {
    const [isOpen, setOpen] = useState(true);
    const [pending, setPending] = useState(false);
    const close = () => {
      setOpen(false);
      unmount();
    };
    closeRef = close;
    const confirm = async () => {
      setPending(true);
      try {
        await o.onConfirm?.();
      } catch (e) {
        // 1.3.152: an action that fails says so (it used to close silently with an unhandled rejection).
        Toast.error(`${o.title.replace(/\?$/, '')} failed: ${errMsg(e)}`);
      } finally {
        setPending(false);
        close();
      }
    };
    return (
      <Modal
        isOpen={isOpen}
        onIsOpenChange={(v) => { if (!v) close(); }}
        title={o.title}
        footer={
          <Modal.FooterActions>
            <Button variant="secondary" onClick={close}>{o.cancelButtonText ?? 'Cancel'}</Button>
            <Button variant="primary" appearance={tone === 'danger' ? 'danger' : 'default'} pending={pending} onClick={confirm}>
              {o.confirmButtonText ?? 'OK'}
            </Button>
          </Modal.FooterActions>
        }
      >
        {note ? <div className="stack-sm"><Alert appearance="warning" layout="inline" title="Someone else's run">{note}</Alert>{body}</div> : body}
      </Modal>
    );
  }

  root.render(<Confirm />);
  return { close: () => closeRef() };
}

export const confirmWarning = (o: ConfirmOptions) => open('warning', o);
export const confirmDanger = (o: ConfirmOptions) => open('danger', o);
