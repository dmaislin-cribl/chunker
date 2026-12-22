// 1.3.129: the Arcade menu item (/arcade). Every game of the Run Arcade, played on a pretend run made up
// by shared/arcade/arcadeSim.ts (no Cribl calls, clearly marked), or on one of your real runs (each opens the
// run's own arcade at /runs/:id/play). The pretend run is kept for this app visit, so leaving the page
// and coming back carries on where it was.
import { Alert, Breadcrumb, Breadcrumbs, Button, Card, PageHeader, Pill, Spinner, Text, ToggleButtonGroup } from '@capra/core';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Run, RunSummary } from '../../shared/types';
import { errMsg } from '../../shared/text';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import { store } from '../lib/clients';
import { fmtTime } from '../lib/format';
import { usePretendRun } from '../lib/usePretendRun';
import { Arcade } from './ArcadePage';

type Mode = 'pretend' | 'real';
const LIVE: ReadonlySet<Run['status']> = new Set(['running', 'paused', 'waiting_to_send']);

function RealRuns() {
  const navigate = useNavigate();
  const [runs, setRuns] = useState<RunSummary[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    store.summaries().then((s) => setRuns([...s].sort((a, b) => Number(LIVE.has(b.status)) - Number(LIVE.has(a.status)) || b.updatedAt - a.updatedAt).slice(0, 20))).catch((e) => setError(errMsg(e)));
  }, []);
  if (error) return <Alert appearance="danger" layout="inline" title="Could not list your runs">{error}</Alert>;
  if (!runs) return <Spinner title="Reading your runs" />;
  if (!runs.length) return <Text>{'No runs yet. Play on the pretend run, or start a run and press Play on its page.'}</Text>;
  return (
    <ul className="plain-list arcade-run-list">
      {runs.map((r) => (
        <li key={r.id} className="row-between">
          <div className="stack-xs">
            <Text variant="body-sm-semibold">{r.name}</Text>
            <Text variant="body-sm-normal" color="subtle">{`Changed ${fmtTime(Math.floor(r.updatedAt / 1000), 'utc').slice(0, 16)} UTC`}</Text>
          </div>
          <div className="row-tight">
            <Pill appearance={LIVE.has(r.status) ? 'info' : r.status === 'completed' ? 'success' : 'default'} inline>{r.status.replaceAll('_', ' ')}</Pill>
            <Button size="sm" variant={LIVE.has(r.status) ? 'primary' : 'secondary'} onClick={() => navigate(`/runs/${r.id}/play`)}>{LIVE.has(r.status) ? 'Play while it runs' : 'Play'}</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function ArcadeHomePage() {
  const [mode, setMode] = useState<Mode>('pretend');
  const pretend = usePretendRun();
  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Arcade</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <ToggleButtonGroup aria-label="Play on" disallowEmptySelection selectedKeys={new Set([mode])} onSelectionChange={(k) => setMode(([...k][0] as Mode) ?? mode)}
            items={[{ key: 'pretend', text: 'Pretend run' }, { key: 'real', text: 'One of your runs' }]} />
        }
      />
      <div className="content">
        <PageIntro id="arcadeHome" />
        <div className="span-12">
          {mode === 'pretend' ? (
            <div className="stack-sm" data-arcade-pretend>
              <Alert appearance="info" layout="inline" title="A pretend run">
                {'Made-up data: chunks start, finish, fail, get halved and wait like a real run, but nothing runs in Cribl. Pick One of your runs to play on a real one.'}
              </Alert>
              <Arcade run={pretend.run} refresh={async () => undefined} setData={() => undefined}
                pretend={{ live: pretend.live, command: pretend.command, restart: pretend.restart, speed: pretend.speed, setSpeed: pretend.setSpeed }} />
            </div>
          ) : (
            <Card>
              <Card.Header>
                <div className="stack-xs">
                  <Card.Title>Play on one of your runs</Card.Title>
                  <Card.Description>{'Running runs first. Each opens that run\'s own arcade, fed by the run as it goes; its Pause, Resume and Stop are the run\'s own.'}</Card.Description>
                </div>
              </Card.Header>
              <Card.Content><RealRuns /></Card.Content>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
