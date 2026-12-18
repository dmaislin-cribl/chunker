// Chunk with a stopwatch, counting down the pause before the next chunk starts, and Chunk asleep
// while a run is paused (1.3.80). The countdown ticks on its own once a second, so the page around
// it doesn't re-render; it hides itself at zero, when the engine starts the chunk.
import { Pill, Text } from '@capra/core';
import { useEffect, useState } from 'react';
import { clockText } from '../../shared/pickUp';
import ChunkMascot from './ChunkMascot';

function useNow(until?: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === undefined || until <= Date.now()) return undefined;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [until]);
  return now;
}

/** "Starts in 0:07" with Chunk holding the stopwatch. `text` picks the words: a pill (the chunk table) or a line. */
export function ChunkStopwatch({ at, size = 26, text = 'pill' }: { at: number; size?: number; text?: 'pill' | 'line' | 'none' }) {
  const now = useNow(at);
  const left = at - now;
  if (left <= 0) return null;
  const clock = clockText(left);
  const label = `Next chunk starts in ${clock}`;
  return (
    <span className="chunk-inline" title={label}>
      <ChunkMascot pose="wait" size={size} clock={clock} label={text === 'none' ? label : undefined} className={left <= 3000 ? 'is-soon' : undefined} />
      {text === 'pill' && <span className="tabular"><Pill variant="muted" appearance="info" inline>{`Starts in ${clock}`}</Pill></span>}
      {text === 'line' && <Text variant="body-sm-semibold"><span className="tabular">{`Next chunk in ${clock}`}</span></Text>}
    </span>
  );
}

/** Chunk asleep until Resume; "Finishing…" while the running chunks finish first. */
export function ChunkAsleep({ size = 26, finishing = 0, text = true }: { size?: number; finishing?: number; text?: boolean }) {
  const words = finishing ? `Finishing ${finishing} running ${finishing === 1 ? 'chunk' : 'chunks'}, then sleeping` : 'Paused here';
  return (
    <span className="chunk-inline" title={words}>
      <ChunkMascot pose={finishing ? 'hello' : 'sleep'} size={size} still={!!finishing} label={text ? undefined : words} />
      {text && <Pill variant="muted" appearance="warning" inline>{words}</Pill>}
    </span>
  );
}
