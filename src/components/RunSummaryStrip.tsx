// 1.3.97: the run at a glance under its status: Source → Time range → Destination, in full.
import { Tag, Text } from '@capra/core';
import { ArrowRight, ClockOutlined, DatabaseOutlined, Destinations } from '@capra/icons';
import type { ReactNode } from 'react';
import { runSummary } from '../../shared/runSummary';
import type { Run } from '../../shared/types';
import { fmtTime } from '../lib/format';
import CopyRangeButton from './CopyRangeButton';

const KIND: Record<string, string> = { stream: 'Stream', lake: 'Cribl Lake', search: 'Lakehouse', history: 'Search history' };

function Part({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <section className="run-summary-part" aria-label={label}>
      <span className="run-summary-head">
        <span className="run-summary-icon" aria-hidden="true">{icon}</span>
        <Text variant="body-xs-semibold" color="subtle">{label.toUpperCase()}</Text>
      </span>
      {children}
    </section>
  );
}

export default function RunSummaryStrip({ run }: { run: Run }) {
  const s = runSummary(run, (sec) => fmtTime(sec, run.config.timeZone));
  const arrow = <span className="run-summary-arrow" aria-hidden="true"><ArrowRight /></span>;
  return (
    <div className="run-summary" role="group" aria-label="What this run moves">
      <Part icon={<DatabaseOutlined />} label="Source">
        <span className="run-summary-values">
          {s.source.names.map((n) => <span key={n} className="run-summary-value" title={n}><Text variant="body-md-semibold">{n}</Text></span>)}
        </span>
        <Text variant="body-xs-normal" color="subtle">{s.source.note}</Text>
        {s.source.query && <span className="mono run-summary-query" title={s.source.query}>{s.source.query}</span>}
      </Part>
      {arrow}
      <Part icon={<ClockOutlined />} label="Time range">
        <span className="run-summary-range">
          <Text variant="body-md-semibold">{`${s.range.from} – ${s.range.to}`}</Text>
          <Tag size="sm">{s.range.tz}</Tag>
          <CopyRangeButton earliest={run.config.earliest} latest={run.config.latest} tz={run.config.timeZone ?? 'utc'} label="Copy this run's time range" />
        </span>
        <Text variant="body-xs-normal" color="subtle">{`${s.range.span} · ${s.range.chunks}`}</Text>
      </Part>
      {arrow}
      <Part icon={<Destinations />} label={s.destination.items.length > 1 ? 'Destinations' : 'Destination'}>
        <span className="run-summary-values">
          {s.destination.items.map((d) => {
            const name = d.label.replace(/^(Lake|Lakehouse): /, '');
            return (
              <span key={d.label} className="run-summary-dest">
                <span className="run-summary-value" title={name}><Text variant="body-md-semibold">{name}</Text></span>
                <Tag size="sm">{KIND[d.kind] ?? d.kind}</Tag>
              </span>
            );
          })}
        </span>
        <Text variant="body-xs-normal" color="subtle">{s.destination.note}</Text>
      </Part>
    </div>
  );
}
