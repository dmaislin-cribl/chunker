// Baby Ruth Toss (1.3.76): the Welcome page's Easter egg, opened by clicking the big Chunk. The game
// itself is chunkGame.ts (a port of the standalone chunker.html); this is only the pop-up around it.
import { Button, Modal } from '@capra/core';
import { useEffect, useRef } from 'react';
import { mountChunkGame } from './chunkGame';
import './chunkGame.css';

export default function ChunkGameModal({ onClose }: { onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return undefined;
    return mountChunkGame(host.current);
  }, []);
  return (
    <Modal isOpen size="xl" title="Baby Ruth Toss" onIsOpenChange={(o) => !o && onClose()} onClose={onClose}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose}>Close</Button></Modal.FooterActions>}
    >
      <div ref={host} />
    </Modal>
  );
}
