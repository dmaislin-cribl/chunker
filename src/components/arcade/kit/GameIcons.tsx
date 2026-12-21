// 1.3.131 arcade kit: renders the Capra icons the games draw (hidden) and reads each one's path and
// viewBox, so the Goat and the dataset icons are Capra's own and follow any change to them.
import { ApiOutlined, CriblOutlined, Eye, GoatSolid, Lake, Lakehouse, Metrics } from '@capra/icons';
import type { GameIcon } from './icons';

const CAPRA = { GoatSolid, Lake, Lakehouse, Metrics, ApiOutlined, Eye, CriblOutlined };

/** Each hidden icon's outline, read from its rendered svg. */
export function readIcons(holder: HTMLElement | null): Record<string, GameIcon> {
  const out: Record<string, GameIcon> = {};
  if (!holder) return out;
  for (const el of holder.querySelectorAll<HTMLElement>('[data-icon]')) {
    const svg = el.querySelector('svg');
    // An outlined icon drawn through a mask (CriblOutlined): the mask's path is the solid shape, which is what the game fills.
    const masked = [...(svg?.querySelectorAll('mask path') ?? [])];
    const paths = masked.length ? masked : [...(svg?.querySelectorAll('path') ?? [])];
    const d = paths.map((p) => p.getAttribute('d') ?? '').join(' ').trim();
    if (!svg || !d) continue;
    const rule = paths.some((p) => p.getAttribute('fill-rule') === 'evenodd') ? 'evenodd' : 'nonzero';
    out[el.dataset.icon!] = { d, viewBox: svg.getAttribute('viewBox') ?? '0 0 20 20', rule };
  }
  return out;
}

/** The hidden icons; pass its element to readIcons. */
export function IconHolder({ holderRef }: { holderRef: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={holderRef} hidden aria-hidden="true">
      {Object.entries(CAPRA).map(([name, Icon]) => (
        <span key={name} data-icon={name}><Icon /></span>
      ))}
    </div>
  );
}
