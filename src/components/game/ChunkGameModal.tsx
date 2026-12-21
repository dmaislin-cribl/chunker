// Chunkalicious (1.3.77): the Welcome page's Easter egg, opened by clicking the big Chunk. The game is
// src/components/arcade/chunkalicious.ts on the arcade kit (1.3.131); this is the pop-up around it. The
// Easter egg is endless and stores nothing; the Run Arcade plays the same game fed by a run.
import { Button, Modal } from '@capra/core';
import { useEffect, useRef } from 'react';
import { mountChunkalicious } from '../arcade/chunkalicious';
import { IconHolder, readIcons } from '../arcade/kit/GameIcons';

export default function ChunkGameModal({ onClose }: { onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const iconHolder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return undefined;
    const g = mountChunkalicious(host.current, readIcons(iconHolder.current));
    return g.stop;
  }, []);
  return (
    <Modal isOpen size="xl" title="Chunkalicious" onIsOpenChange={(o) => !o && onClose()} onClose={onClose}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose}>Close</Button></Modal.FooterActions>}
    >
      <IconHolder holderRef={iconHolder} />
      <div ref={host} />
    </Modal>
  );
}
