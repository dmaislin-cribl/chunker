import { Alert, Button, Text } from '@capra/core';
import { ArrowDownLeftAndArrowUpRightToCenter } from '@capra/icons';
import type { ReactNode } from 'react';
import { UNSAFE_PortalProvider } from 'react-aria';
import { createPortal } from 'react-dom';
import type { PopoutState } from '../../lib/popout';

/**
 * Shows a panel inline, or (while popped out, src/lib/popout.ts) a short note here and the panel
 * in its own window with Back to the app. Used by every flow diagram with size controls (1.3.24).
 */
export default function PopoutHost({ pop, inline, out, note }: { pop: PopoutState; inline: ReactNode; out: ReactNode; note?: string }) {
  if (pop.container) {
    return (
      <>
        <div className="row-between popout-note">
          <Text variant="body-sm-normal" color="subtle">{note ?? 'The diagram is in its own window and keeps updating there. Closing that window brings it back here.'}</Text>
          <div className="row-tight">
            <Button size="sm" variant="secondary" onClick={pop.focus}>Show the window</Button>
            <Button size="sm" variant="primary" leadingIcon={ArrowDownLeftAndArrowUpRightToCenter} onClick={pop.close}>Back to the app</Button>
          </div>
        </div>
        {createPortal(
          // 1.3.126: menus, popovers and dialogs opened in the window open there too (React Aria
          // otherwise portals them into the app's own document, out of sight: the Style menu didn't open).
          <UNSAFE_PortalProvider getContainer={() => pop.container ?? null}>
          <div className="stack-sm">
            <div className="row-end">
              <Button size="sm" variant="secondary" leadingIcon={ArrowDownLeftAndArrowUpRightToCenter} onClick={pop.close}>Back to the app</Button>
            </div>
            {out}
          </div>
          </UNSAFE_PortalProvider>,
          pop.container,
        )}
      </>
    );
  }
  return (
    <>
      {pop.blocked && (
        <div className="popout-blocked">
          <Alert appearance="warning" layout="inline">Your browser didn't open the window. Allow pop-ups for this Cribl page, then choose Pop out again.</Alert>
        </div>
      )}
      {inline}
    </>
  );
}
