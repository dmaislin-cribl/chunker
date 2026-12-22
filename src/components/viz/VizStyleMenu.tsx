// The Style menu on every panel of the visualization library (1.3.117): pick how this panel draws the
// run. The choice is saved for you (prefs.vizStyle[panel] in the app's KV store) and every panel of the
// same kind follows it; the Visualizations page sets the same choices.
import { Button, Menu } from '@capra/core';
import { Palette } from '@capra/icons';
import { memo } from 'react';
import { VIZ_PANELS, VIZ_STYLES, type VizPanelId, type VizStyleId } from '../../../shared/app/vizStyles';

function VizStyleMenu({ panel, style, onChange }: { panel: VizPanelId; style: VizStyleId; onChange: (s: VizStyleId) => void }) {
  return (
    <Menu
      maxWidth={360}
      trigger={<Button size="sm" variant="tertiary" leadingIcon={Palette} aria-label={`Style: ${VIZ_STYLES[style].label}. Change how ${VIZ_PANELS[panel].label.toLowerCase()} is drawn`}>{`Style: ${VIZ_STYLES[style].label}`}</Button>}
    >
      {VIZ_PANELS[panel].styles.map((s) => (
        <Menu.Item key={s} label={VIZ_STYLES[s].label} description={VIZ_STYLES[s].blurb} active={s === style}
          ariaLabel={`${VIZ_STYLES[s].label}${s === style ? ' (selected)' : ''}`} onPress={() => onChange(s)} />
      ))}
    </Menu>
  );
}

// Memoized: animated panels re-render several times a second, and a re-render between pointer down and
// up keeps the menu from opening with a mouse.
export default memo(VizStyleMenu);
