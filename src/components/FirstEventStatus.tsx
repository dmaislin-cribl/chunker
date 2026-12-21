// Where the data starts, shown under New run's time range (1.3.87): while the app finds the first
// event (with how and for how long), what it found, or why it couldn't, so Migrate to Lakehouse and
// Re-partition by hour say they start at All time without the picker being opened.
import { Alert, Button, Spinner, Text } from '@capra/core';
import { useEffect, useState } from 'react';
import { METHOD_TEXT, type DataExtent } from '../../shared/dataExtent';

interface Props {
  running: boolean;
  /** Epoch ms the find started. */
  since?: number;
  /** What the find does (findingText). */
  how: string;
  /** The goal starts at All time once it is found. */
  wantAllTime: boolean;
  found?: DataExtent;
  /** The listing couldn't tell (no hour in the paths, a Lakehouse dataset without statistics). */
  needsSearch: boolean;
  error?: string;
  fmt: (sec: number) => string;
  /** The find was stopped (Stop, or another range picked). */
  stopped?: boolean;
  /** Stops the find and its search; the time range stays as it is. */
  onStop: () => void;
  onSearch: () => void;
}

export default function FirstEventStatus(p: Props) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!p.running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [p.running]);
  if (p.running) {
    const secs = p.since ? Math.max(0, Math.round((now - p.since) / 1000)) : 0;
    return (
      <div className="row-between" role="status" aria-label="Finding the first event">
        <span className="row-start grow">
          <Spinner size="sm" />
          <Text variant="body-sm-normal" color="subtle">
            {`Finding the first event${secs ? ` (${secs} s)` : ''}: ${p.how}.${p.wantAllTime ? ' The time range starts there (All time) as soon as it is found.' : ''}`}
          </Text>
        </span>
        <Button size="sm" variant="tertiary" onClick={p.onStop}>Stop</Button>
      </div>
    );
  }
  if (p.stopped) return <Text variant="body-sm-normal" color="subtle">Stopped finding the first event; the time range is yours. Pick All time to look again.</Text>;
  if (p.error) return <Alert appearance="warning" layout="inline" title="Couldn't find the first event">{`${p.error} Set the time range yourself, or pick All time to try again.`}</Alert>;
  if (p.needsSearch && p.wantAllTime) {
    return (
      <Alert appearance="info" layout="inline" title="Where does the data start?" action={{ label: 'Find it with a search', onClick: p.onSearch }}>
        These datasets don&apos;t say where their data starts without a search (a Lakehouse dataset without statistics, or Lake objects in custom folders). Find it with a search reads every event&apos;s time once; or set the time range yourself.
      </Alert>
    );
  }
  if (p.found && !p.found.empty && p.found.first !== undefined) {
    return <Text variant="body-sm-normal" color="subtle">{`The data starts ${p.fmt(p.found.first)} (${METHOD_TEXT[p.found.method]}). All time starts at that hour.`}</Text>;
  }
  if (p.found?.empty) return <Text variant="body-sm-normal" color="subtle">{p.found.method === 'collector' ? 'The Collector lists no files yet.' : 'These datasets hold no events yet.'}</Text>;
  return null;
}
