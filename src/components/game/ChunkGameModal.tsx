// Chunkalicious (1.3.77): the Welcome page's Easter egg, opened by clicking the big
// Chunk. The game itself is chunkGame.ts; this is the pop-up around it. It renders the Capra icons the game
// draws (hidden), reads each one's path and viewBox, and hands them to the game, so the Goat and the
// dataset icons are Capra's own and follow any change to them.
import { Button, Modal } from '@capra/core';
import { ApiOutlined, CriblOutlined, Eye, GoatSolid, Lake, Lakehouse, Metrics } from '@capra/icons';
import { useEffect, useRef } from 'react';
import { mountChunkGame, type GameIcon } from './chunkGame';
import './chunkGame.css';

const ICONS = { GoatSolid, Lake, Lakehouse, Metrics, ApiOutlined, Eye, CriblOutlined };

/** Each hidden icon's outline, read from its rendered svg. */
function readIcons(holder: HTMLElement): Record<string, GameIcon> {
  const out: Record<string, GameIcon> = {};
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

export default function ChunkGameModal({ onClose }: { onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const iconHolder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return undefined;
    return mountChunkGame(host.current, iconHolder.current ? readIcons(iconHolder.current) : {});
  }, []);
  return (
    <Modal isOpen size="xl" title="Chunkalicious" onIsOpenChange={(o) => !o && onClose()} onClose={onClose}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose}>Close</Button></Modal.FooterActions>}
    >
      <div ref={iconHolder} hidden aria-hidden="true">
        {Object.entries(ICONS).map(([name, Icon]) => (
          <span key={name} data-icon={name}><Icon /></span>
        ))}
      </div>
      <div ref={host} />
    </Modal>
  );
}
