// The run's Controls panel (1.3.98): every speed control in one place beside the page, with what else is
// searching in Cribl Search and why the run goes at the speed it does. A non-blocking Capra Drawer
// (mode="overlay"), so the page stays usable while it is open.
import { Alert, Button, Drawer, NumberField, Tag, Text, ToggleButtonGroup } from '@capra/core';
import { Pause, Play, Reload } from '@capra/icons';
import { useEffect, useState } from 'react';
import type { Run } from '../../shared/types';
import { controlMode, runSpeed, type ControlMode } from '../../shared/run/runControl';
import { KIND_LABEL } from '../../shared/plan/searchKinds';
import { capacityText } from '../../shared/plan/searchCapacity';
import { pauseAfterEach, waitsForEach } from '../../shared/plan/pacing';
import { fmtAgo, fmtDuration } from '../lib/format';
import type { RunRoom } from '../lib/useRunRoom';

interface Props {
  run: Run;
  isOpen: boolean;
  onClose: () => void;
  room: RunRoom;
  maxConcurrency: number;
  busy?: string;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onConcurrency: (n: number) => Promise<void>;
  onControl: (mode: ControlMode) => Promise<void>;
  onPacing: () => void;
}

const MODE_TEXT: Record<ControlMode, string> = {
  auto: 'The app sets the speed: it tunes parallel searches to throughput and makes room for other searches as Settings says. A number you set becomes its new starting point.',
  manual: 'Your numbers stand. The app only suggests changes. Cribl throttling, dropped searches, Cribl Search’s cap and Stream backing up still slow it down in both modes.',
};

export default function RunControlsDrawer({ run, isOpen, onClose, room, maxConcurrency, busy, onPause, onResume, onStop, onConcurrency, onControl, onPacing }: Props) {
  const mode = controlMode(run.config);
  const live = run.status === 'running' || run.status === 'paused';
  const [n, setN] = useState(run.config.concurrency);
  useEffect(() => setN(run.config.concurrency), [run.config.concurrency, isOpen]);
  const speed = runSpeed(run, room.mix ?? undefined, room.cap ?? undefined);
  const pace = waitsForEach(run.config)
    ? `One chunk at a time${pauseAfterEach(run.config) ? `, ${pauseAfterEach(run.config)} s between them` : ''}`
    : `${run.config.launchGapSeconds ? `Searches start at least ${run.config.launchGapSeconds} s apart` : 'Searches start as slots free up'}`;
  const others = (room.mix?.kinds ?? []).filter((k) => k.kind !== 'this');
  const mine = room.mix?.kinds.find((k) => k.kind === 'this');

  return (
    <Drawer isOpen={isOpen} onClose={onClose} mode="overlay" width={440} title="Run controls">
      <div className="stack-lg run-controls">
        <section className="stack-sm" aria-label="Who sets the speed">
          <Text variant="body-sm-semibold">Who sets the speed</Text>
          <ToggleButtonGroup aria-label="Who sets the speed" size="sm" disallowEmptySelection selectedKeys={new Set([mode])}
            disabled={!live || busy === 'Run control'}
            onSelectionChange={(k) => { const m = [...k][0] as ControlMode | undefined; if (m && m !== mode) void onControl(m); }}
            items={[{ key: 'auto', text: 'Auto' }, { key: 'manual', text: 'Manual' }]} />
          <Text variant="body-sm-normal">{MODE_TEXT[mode]}</Text>
        </section>

        <Alert layout="inline" appearance={run.status === 'paused' ? 'warning' : speed.limit < speed.set ? 'info' : 'success'} title="Why this speed">
          {speed.text}
        </Alert>

        {live && (
          <section className="row" aria-label="Run actions">
            {run.status === 'running' && <Button variant="secondary" leadingIcon={Pause} onClick={onPause} pending={busy === 'Pause'}>Pause</Button>}
            {run.status === 'paused' && <Button variant="primary" leadingIcon={Play} onClick={onResume} pending={busy === 'Resume'}>Resume</Button>}
            <Button appearance="danger" onClick={onStop} pending={busy === 'Stop'}>Stop run</Button>
          </section>
        )}

        <section className="stack-sm" aria-label="Parallel searches">
          <div className="row align-end">
            <NumberField label="Parallel searches at a time" min={1} max={maxConcurrency} value={n} onChange={(v) => Number.isFinite(v) && setN(v)} disabled={!live} />
            <Button variant="secondary" disabled={!live || n === run.config.concurrency} pending={busy === 'Change parallel searches'} onClick={() => void onConcurrency(n)}>Apply</Button>
          </div>
          <Text variant="body-sm-normal">{`${speed.running} running now${speed.limit < speed.set ? `; the app allows ${speed.limit} at the moment` : ''}. At most ${maxConcurrency} (Settings and Cribl Search’s limit).`}</Text>
        </section>

        <section className="stack-sm" aria-label="Pacing">
          <Text variant="body-sm-semibold">Pacing</Text>
          <Text variant="body-sm-normal">{`${pace}. Chunks of ${run.config.chunkLabel || fmtDuration(run.config.chunkSeconds * 1000)}.`}</Text>
          <div><Button variant="secondary" size="sm" onClick={onPacing} disabled={!live}>Change pacing…</Button></div>
        </section>

        <section className="stack-sm" aria-label="Room in Cribl Search">
          <Text variant="body-sm-semibold">Room in Cribl Search</Text>
          {room.cap === undefined ? <Text variant="body-sm-normal">Reading…</Text>
            : room.cap === null ? <Text variant="body-sm-normal">Couldn’t read Cribl Search’s limits.</Text>
              : <Text variant="body-sm-normal">{capacityText(room.cap)}</Text>}
        </section>

        <section className="stack-sm" aria-label="Other searches">
          <div className="row-between">
            <Text variant="body-sm-semibold">Other searches</Text>
            <Button variant="tertiary" size="sm" leadingIcon={Reload} onClick={room.refresh}>Refresh</Button>
          </div>
          {room.mix === undefined ? <Text variant="body-sm-normal">Reading Search history…</Text>
            : room.mix === null ? <Text variant="body-sm-normal">Couldn’t read Search history.</Text>
              : (
                <ul className="run-controls-kinds">
                  {mine && <KindRow label={KIND_LABEL.this} running={mine.running} queued={mine.queued} />}
                  {others.map((k) => <KindRow key={k.kind} label={KIND_LABEL[k.kind]} running={k.running} queued={k.queued} who={k.who} />)}
                  {!others.length && <li><Text variant="body-sm-normal">Nothing else is searching right now.</Text></li>}
                </ul>
              )}
          {room.at && <Text variant="body-sm-normal">{`Read ${fmtAgo(room.at)}; refreshed every 30 seconds while this panel is open. API and MCP clients look alike in Search history.`}</Text>}
        </section>
      </div>
    </Drawer>
  );
}

function KindRow({ label, running, queued, who }: { label: string; running: number; queued: number; who?: string[] }) {
  return (
    <li className="run-controls-kind">
      <span className="run-controls-kind-name"><Text variant="body-sm-normal">{label}</Text></span>
      <span className="row-tight">
        <Tag size="sm">{`${running} running`}</Tag>
        {queued > 0 && <Tag size="sm">{`${queued} queued`}</Tag>}
      </span>
      {!!who?.length && <span className="run-controls-kind-who"><Text variant="body-sm-normal">{who.join(', ')}</Text></span>}
    </li>
  );
}
