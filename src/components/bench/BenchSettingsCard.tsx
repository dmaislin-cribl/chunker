// 1.3.143: a benchmark's settings in one place on its page: rounds (and Run the searches again, one round
// unless you choose more), rows shown, the timeout per search, and the canceled searches with Remove.
import { Button, Link, NumberField, Text, Toast } from '@capra/core';
import { useEffect, useState } from 'react';
import { MAX_TIMEOUT_MINUTES, isCanceled, testOf, type Benchmark } from '../../../shared/bench/benchmark';
import { benchActive } from '../../../shared/bench/benchStore';
import { quiet } from '../../../shared/app/bestEffort';
import { errMsg } from '../../../shared/text';
import { removeCanceledSearches, saveBenchTimeout } from '../../lib/benchmarks';
import { confirmWarning } from '../../lib/confirm';
import { currentUser } from '../../lib/env';
import { fmtNum } from '../../lib/format';
import { HelpHeading } from '../HelpTip';

export default function BenchSettingsCard({ b, sample, labelOf, onRunAgain, onChanged }: { b: Benchmark; sample?: boolean; labelOf: (target: string) => string; onRunAgain: () => void; onChanged: () => void }) {
  const active = benchActive(b);
  const [timeout, setTimeoutMin] = useState(b.spec.timeoutMinutes);
  useEffect(() => setTimeoutMin(b.spec.timeoutMinutes), [b.spec.timeoutMinutes]);
  const rounds = new Set(b.execs.map((e) => e.round)).size;
  const canceled = b.execs.filter((e) => isCanceled(e, b));
  const removable = canceled.filter((e) => e.status !== 'running' || b.phase === 'stopped');

  const saveTimeout = async () => {
    try {
      await saveBenchTimeout(b, timeout, await currentUser().catch(quiet('BenchSettingsCard')));
      Toast.success(`Each search can now run up to ${timeout} minutes.`);
      setTimeout(onChanged, active ? 1500 : 0);
    } catch (e) {
      Toast.error(errMsg(e));
    }
  };

  const remove = () => confirmWarning({
    title: `Remove ${removable.length} canceled ${removable.length === 1 ? 'search' : 'searches'}?`,
    content: (
      <div className="stack-sm">
        <Text>Removes them from this benchmark's results: the report, its medians and the exports leave them out. Their cells read as not run yet, and Run what wasn't run can time them again. Nothing in Cribl changes.</Text>
        <ul className="plain-list">
          {removable.slice(0, 12).map((e, i) => <li key={i}><Text variant="body-sm-normal">{`${testOf(e.test, b.spec).title} on ${labelOf(e.target)}, round ${e.round + 1}: ${e.error ?? (e.status === 'running' ? 'stopped while it ran' : 'canceled')}`}</Text></li>)}
          {removable.length > 12 && <li><Text variant="body-sm-normal" color="subtle">{`and ${removable.length - 12} more`}</Text></li>}
        </ul>
      </div>
    ),
    confirmButtonText: 'Remove them',
    onConfirm: async () => {
      try {
        const n = await removeCanceledSearches(b, await currentUser().catch(quiet('BenchSettingsCard')));
        Toast.success(n === undefined ? 'Removing them after the search running now.' : `Removed ${fmtNum(n)} canceled ${n === 1 ? 'search' : 'searches'}.`);
        setTimeout(onChanged, n === undefined ? 1500 : 0);
      } catch (e) {
        Toast.error(errMsg(e));
      }
    },
  });

  return (
    <div className="panel stack-sm" data-bench-settings>
      <HelpHeading as="h2" help="What this benchmark runs with. Rounds and rows are set when it starts; the timeout can change at any time, and more rounds can be added once it has finished or stopped.">Settings</HelpHeading>
      <dl className="bench-settings">
        <div className="bench-setting" data-bench-setting="rounds">
          <dt><Text variant="body-sm-semibold">Rounds</Text></dt>
          <dd className="row-tight">
            <Text variant="body-sm-normal">{`${b.spec.repeats} planned${rounds > b.spec.repeats ? `, ${rounds} run` : ''}. Run the searches again adds 1 round unless you choose more.`}</Text>
            {!active && !sample && <Button size="sm" variant="secondary" onClick={onRunAgain}>Run the searches again…</Button>}
          </dd>
        </div>
        <div className="bench-setting" data-bench-setting="rows">
          <dt><Text variant="body-sm-semibold">Rows shown</Text></dt>
          <dd><Text variant="body-sm-normal">{`${fmtNum(b.spec.n)} where a search shows events. `}{!sample && <Link href={`/benchmarks/new?from=${encodeURIComponent(b.id)}`}>Edit as new</Link>}{!sample && ' to change it.'}</Text></dd>
        </div>
        <div className="bench-setting" data-bench-setting="timeout">
          <dt><Text variant="body-sm-semibold">Timeout per search</Text></dt>
          <dd className="row-tight">
            {sample ? <Text variant="body-sm-normal">{`${b.spec.timeoutMinutes} minutes`}</Text> : <>
              <div className="bench-setting-num"><NumberField aria-label="Timeout per search (minutes)" min={1} max={MAX_TIMEOUT_MINUTES} value={timeout} onChange={(v) => setTimeoutMin(Number.isFinite(v) ? Math.round(v) : b.spec.timeoutMinutes)} /></div>
              <Text variant="body-sm-normal">minutes</Text>
              <Button size="sm" variant="secondary" disabled={timeout === b.spec.timeoutMinutes} onClick={() => void saveTimeout()}>Save</Button>
            </>}
          </dd>
        </div>
        <div className="bench-setting" data-bench-setting="canceled">
          <dt><Text variant="body-sm-semibold">Canceled searches</Text></dt>
          <dd className="row-tight">
            <Text variant="body-sm-normal">{canceled.length ? `${fmtNum(canceled.length)} in the results (timed out, canceled in Cribl, or stopped while running).` : 'None.'}</Text>
            {!sample && removable.length > 0 && <span data-bench-remove-canceled><Button size="sm" variant="secondary" onClick={remove}>{`Remove ${fmtNum(removable.length)}…`}</Button></span>}
          </dd>
        </div>
      </dl>
    </div>
  );
}
