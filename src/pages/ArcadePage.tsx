// 1.3.125 Run Arcade (/runs/:id/play): games played on a real run while it runs. Every game is fed by
// the run as this page reads it (useRun polls it every 2.5 s): chunks that start, finish, fail, retry
// or get halved (shared/arcade.ts chunkChanges), and the run's status. The status strip and the run's own
// Pause, Resume, Stop and Re-run failed stay on top, so nothing is hidden while you play; the games never
// change the run. The whole page can pop out into its own window and keeps going there (1.3.124).
import { Alert, Breadcrumb, Breadcrumbs, Button, Card, PageHeader, Pill, RadioGroup, RadioTile, Spinner, Text, Toast, ToggleButtonGroup } from '@capra/core';
import { Pause, Play, Reload } from '@capra/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { arcadeChunks, arcadeStatus, chunkChanges, GAMES, TYCOON_UPGRADES, WAIT_TEXT, type ArcadeChunk, type GameId } from '../../shared/arcade';
import { SIM_SPEEDS, type SimCommand } from '../../shared/arcadeSim';
import type { ScoreGame } from '../../shared/arcadeScores';
import { modelFromRun, flowLabels } from '../../shared/flowModel';
import { CAPTURE_EVENTS, CAPTURE_SECONDS, captureFilter, capturedEvent } from '../../shared/liveCapture';
import { errMsg } from '../../shared/text';
import type { CommandType, Run } from '../../shared/types';
import { rerunAdvice } from '../../shared/validate';
import { HighScores, HowToPlay, ScoreEntry, type PendingScore } from '../components/arcade/ArcadeChrome';
import { createBricks } from '../components/arcade/bricks';
import { mountGame, type Game, type GamePhase, type GameRound } from '../components/arcade/canvasGame';
import { createDefend, TOWERS, type Defend } from '../components/arcade/defend';
import { BreakerPuzzle, FieldHunter, ReplayChallenge, TimeStamper, type EventSample } from '../components/arcade/MiniGames';
import { createTycoon, type Tycoon } from '../components/arcade/tycoon';
import { PageCrumbs } from '../components/ChunkMascot';
import PopoutHost from '../components/flow/Popout';
import PageIntro from '../components/PageIntro';
import { useReducedMotion, useVizColors, type VizColors } from '../components/viz/vizTheme';
import { sendCommand } from '../lib/actions';
import { api } from '../lib/clients';
import { confirmWarning } from '../lib/confirm';
import { fmtDuration, fmtNum, fmtTime } from '../lib/format';
import { useRun } from '../lib/hooks';
import { usePopout } from '../lib/popout';
import { useLiveCounts } from '../lib/useLiveCounts';
import { usePretendRun } from '../lib/usePretendRun';

function GameCanvas({ game, title, colors, paused, onOver, tall }: { game: Game; title: string; colors: VizColors; paused: boolean; onOver?: (points: number, level: number) => void; tall?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const c = useRef(colors);
  c.current = colors;
  const p = useRef(paused);
  p.current = paused;
  const over = useRef(onOver);
  over.current = onOver;
  const [score, setScore] = useState(game.score());
  const [round, setRound] = useState<GameRound | undefined>(game.round?.());
  const phase = useRef<GamePhase | undefined>(game.phase?.());
  useEffect(() => (ref.current ? mountGame(ref.current, game, () => c.current, () => p.current) : undefined), [game]);
  useEffect(() => {
    const t = setInterval(() => {
      setScore(game.score());
      setRound(game.round?.());
      const now = game.phase?.();
      // 1.3.130: a game that has just ended may have a score for the table.
      if (now === 'over' && phase.current !== 'over') over.current?.(game.points?.() ?? 0, game.round?.().level ?? 1);
      phase.current = now;
    }, 300);
    return () => clearInterval(t);
  }, [game]);
  return (
    <div className="stack-xs">
      {round && (
        <div className="row-between arcade-round" data-arcade-round>
          <Text variant="body-sm-semibold">{`Level ${round.level} · Goal: ${round.goal}`}</Text>
          {round.progress && <Text variant="body-sm-normal" color="subtle">{round.progress}</Text>}
        </div>
      )}
      <canvas ref={ref} className={`arcade-canvas${tall ? ' is-tall' : ''}`} tabIndex={0} aria-label={`${title}. Click or focus it, then use the arrow keys or the pointer; Space or Enter starts.`} />
      <Text variant="body-sm-normal" color="subtle" aria-live="polite">{score}</Text>
    </div>
  );
}

const SCORE_GAME: Record<GameId, ScoreGame> = { bricks: 'bricks', tycoon: 'tycoon', defend: 'defend', waits: 'puzzles', replay: 'replay' };

/** 1.3.130: the tower shop under Defend the Pipe: pick what to build, upgrade or sell the picked tower. */
function DefendControls({ defend }: { defend: Defend }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 300);
    return () => clearInterval(t);
  }, []);
  const sel = defend.selected();
  const coins = defend.coins();
  return (
    <div className="stack-xs arcade-shop" data-defend-towers>
      <div className="row-wrap" role="group" aria-label="Tower to build">
        {TOWERS.map((t) => (
          <Button key={t.id} size="sm" variant={defend.buildType() === t.id ? 'primary' : 'secondary'} aria-pressed={defend.buildType() === t.id} disabled={coins < t.cost && defend.buildType() !== t.id}
            onClick={() => { defend.pick(t.id); setTick((x) => x + 1); }}>{`${t.key} · ${t.title} · ${t.cost}`}</Button>
        ))}
      </div>
      <Text variant="body-xs-normal" color="subtle">{TOWERS.find((t) => t.id === defend.buildType())?.what}</Text>
      {sel && (
        <div className="row-wrap">
          <Text variant="body-sm-semibold">{`${sel.title}, level ${sel.level}`}</Text>
          <Button size="sm" variant="secondary" disabled={sel.upgradeCost === undefined || coins < sel.upgradeCost} onClick={() => { defend.upgrade(); setTick((x) => x + 1); }}>
            {sel.upgradeCost === undefined ? 'Fully upgraded' : `Upgrade (U) · ${sel.upgradeCost}`}
          </Button>
          <Button size="sm" variant="tertiary" onClick={() => { defend.sell(); setTick((x) => x + 1); }}>{`Sell (X) · +${sel.sellValue}`}</Button>
        </div>
      )}
    </div>
  );
}

function StatusStrip({ run, now, soFar }: { run: Run; now: number; soFar: number }) {
  const s = arcadeStatus(run, now);
  const tiles: Array<[string, string]> = [
    ['Progress', `${s.percent}%`],
    ['Chunks done', `${fmtNum(s.done)} of ${fmtNum(s.total)}`],
    ['Running · waiting', `${fmtNum(s.running)} · ${fmtNum(s.waiting)}`],
    ['Events', s.events === undefined && !soFar ? '—' : `${fmtNum(s.events ?? 0)}${soFar ? ` + ${fmtNum(soFar)} so far` : ''}`],
    ['Events a minute', s.perMinute === undefined || !s.live ? '—' : fmtNum(s.perMinute)],
    ['Failed · retried', `${fmtNum(s.failed)} · ${fmtNum(s.retried)}`],
    ['Time left', s.etaMs === undefined ? (s.live ? 'Estimating…' : '—') : `≈ ${fmtDuration(s.etaMs)}`],
    ['Elapsed', fmtDuration(s.elapsedMs)],
  ];
  return (
    <div className="stack-sm">
      <div className="status-kpis">
        {tiles.map(([k, v]) => (
          <div key={k} className="status-kpi">
            <Text variant="body-sm-normal" color="subtle">{k}</Text>
            <Text variant="metric-sm">{v}</Text>
          </div>
        ))}
      </div>
      <Text variant="body-sm-normal">{`Now: ${s.now}`}</Text>
      {s.storm && <Alert appearance="warning" layout="inline" title="Storm">{`${s.storm} The run slows down by itself and speeds up again when it clears.`}</Alert>}
    </div>
  );
}

const chunkText = (c: ArcadeChunk, tz: Run['config']['timeZone']) => `${c.id} (${fmtTime(c.earliest, tz).slice(5, 16)})`;

type Feed = 'run' | 'sim';

export default function ArcadePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data: run, error, loading, refresh, setData } = useRun(id);
  const [feed, setFeed] = useState<Feed>('run');
  if (loading && !run) return <Spinner title="Reading the run" />;
  if (!run) return <Alert appearance="danger" layout="inline" title="Run not found">{error ? errMsg(error) : `No run ${id}.`}</Alert>;
  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb href={`/runs/${run.id}`}>{run.config.name}</Breadcrumb><Breadcrumb>Run Arcade</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <div className="row">
            <ToggleButtonGroup aria-label="Feed the games with" disallowEmptySelection selectedKeys={new Set([feed])} onSelectionChange={(k) => setFeed(([...k][0] as Feed) ?? feed)}
              items={[{ key: 'run', text: 'This run' }, { key: 'sim', text: 'Simulated data' }]} />
            <Button variant="secondary" onClick={() => navigate(`/runs/${run.id}`)}>Back to the run</Button>
          </div>
        }
      />
      <div className="content">
        <PageIntro id="arcade" />
        <div className="span-12">
          {feed === 'run' ? <Arcade key="run" run={run} refresh={refresh} setData={setData} /> : <SimulatedArcade key="sim" like={run} />}
        </div>
      </div>
    </>
  );
}

/** 1.3.129: Simulated data on a run's arcade: a pretend run shaped like this one; the real run is untouched. */
function SimulatedArcade({ like }: { like: Run }) {
  const p = usePretendRun(`run:${like.id}`, like.config);
  return (
    <div className="stack-sm" data-arcade-pretend>
      <Alert appearance="info" layout="inline" title="Simulated data">
        {`A pretend run shaped like ${like.config.name || 'this run'} (its range, chunk size and parallel searches), with made-up events. Nothing runs in Cribl, and the real run carries on untouched. Pick This run to play on the real one.`}
      </Alert>
      <Arcade run={p.run} refresh={async () => undefined} setData={() => undefined}
        pretend={{ live: p.live, command: p.command, restart: p.restart, speed: p.speed, setSpeed: p.setSpeed }} />
    </div>
  );
}

/** 1.3.129: the Arcade menu item's pretend run (shared/arcadeSim.ts): its own controls, no Cribl calls. */
export interface PretendControls {
  live: Record<string, { events: number }>;
  command: (cmd: SimCommand) => void;
  restart: () => void;
  speed: number;
  setSpeed: (n: number) => void;
}

export function Arcade({ run, refresh, setData, pretend }: { run: Run; refresh: () => Promise<unknown>; setData: (r: Run) => void; pretend?: PretendControls }) {
  const id = run.id;
  const realCounts = useLiveCounts(run);
  const liveCounts: Record<string, { events?: number }> = pretend ? pretend.live : realCounts;
  const isPretend = !!pretend;
  const colors = useVizColors();
  const reduce = useReducedMotion();
  const [game, setGame] = useState<GameId>('bricks');
  const [pending, setPending] = useState<PendingScore>();
  const [scoresVersion, setScoresVersion] = useState(0);
  const [savedAt, setSavedAt] = useState<number>();
  const [hold, setHold] = useState(reduce);
  const [busy, setBusy] = useState<string>();
  const [puzzle, setPuzzle] = useState<'breaker' | 'field' | 'stamper'>('breaker');
  const [seed, setSeed] = useState(1);
  const [points, setPoints] = useState(0);
  const [sample, setSample] = useState<EventSample>({ events: [], from: '', madeUp: true });
  const [capturing, setCapturing] = useState(false);
  const pop = usePopout(`chunker-arcade-${id}`, `${run.config.name || 'Run'}: Run Arcade · Chunker`, { width: 1100, height: 860 });

  const model = useMemo(() => modelFromRun(run, flowLabels(run.config)), [run]);
  const dests = (model.allDestinations ?? []).map((d) => d.label);
  const sourceName = (model.allSources ?? [])[0] ?? 'Source';
  // One instance of each game per page, fed every time the run is read.
  const firstNames = useRef({ source: sourceName, dest: dests[0] ?? 'Destination' });
  const games = useMemo(() => ({ bricks: createBricks(), defend: createDefend(firstNames.current.source, firstNames.current.dest) }), []);
  const tycoonRef = useRef<Tycoon>(undefined);
  if (!tycoonRef.current) tycoonRef.current = createTycoon(sourceName, dests);
  const tycoon = tycoonRef.current;
  const [, setTick] = useState(0);
  const prev = useRef<ArcadeChunk[]>(undefined);
  useEffect(() => {
    const next = arcadeChunks(run);
    const changes = chunkChanges(prev.current, next, { earliest: run.config.earliest, latest: run.config.latest });
    prev.current = next;
    const s = arcadeStatus(run, isPretend ? run.updatedAt : Date.now());
    games.bricks.chunks(next);
    for (const g of [games.bricks, games.defend, tycoon] as Game[]) {
      if (!g) continue;
      g.status(s);
      if (changes.length) g.feed(changes);
    }
  }, [run, games, tycoon, isPretend]);

  // Events read so far by running chunks (live Collector numbers, results held, or job metrics;
  // src/lib/useLiveCounts.ts): what grew since the last read flows through the games as it happens.
  const lastLive = useRef<Record<string, number>>({});
  useEffect(() => {
    const span = Math.max(1, run.config.latest - run.config.earliest);
    for (const c of run.chunks) {
      const job = isPretend ? c.id : c.jobId;
      const n = job ? liveCounts[job]?.events : undefined;
      if (!job || n === undefined) continue;
      const was = lastLive.current[job];
      lastLive.current[job] = n;
      if (was === undefined || n <= was) continue;
      const pos = ((c.earliest + c.latest) / 2 - run.config.earliest) / span;
      for (const g of [games.bricks, games.defend, tycoon] as Game[]) g?.flow?.(n - was, pos);
    }
  }, [liveCounts, run, games, tycoon, isPretend]);
  const liveSoFar = Object.values(liveCounts).reduce((a, l) => a + (l.events ?? 0), 0);

  // Real events for the puzzles: a finished chunk's results (search jobs), once.
  const jobForSample = run.config.delivery !== 'collect' ? run.chunks.find((c) => c.status === 'completed' && (c.jobId || c.lastJobId))?.jobId : undefined;
  useEffect(() => {
    if (!jobForSample || !sample.madeUp || sample.events.length) return;
    let live = true;
    api.resultsPage(jobForSample, 0, 50).then((p) => {
      if (live && p.rows.length) setSample({ events: p.rows, from: `chunk results (job ${jobForSample})`, madeUp: false });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [jobForSample, sample]);

  // A pretend run keeps its own game time (it runs at 1×, 2× or 4×); a real run, the wall clock.
  const now = pretend ? run.updatedAt : Date.now();
  const st = arcadeStatus(run, now);
  const paused = run.status === 'paused';
  const tz = run.config.timeZone;
  const leaves = arcadeChunks(run);
  const failedNow = leaves.filter((c) => c.status === 'failed' || c.status === 'canceled').map((c) => c.id);
  const runningCollect = run.config.delivery === 'collect' ? run.chunks.find((c) => c.status === 'running' && c.jobId)?.jobId : undefined;

  const act = async (label: string, fn: () => Promise<Run | undefined>, done: string) => {
    setBusy(label);
    try {
      const next = await fn();
      if (next) setData(next);
      Toast.success(done);
      await refresh();
    } catch (e) {
      Toast.error(`${label} failed: ${errMsg(e)}`);
    } finally {
      setBusy(undefined);
    }
  };
  const command = (type: CommandType, label: string, done: string) => act(label, () => sendCommand(run, type), done);
  const confirmStop = () => confirmWarning({
    title: 'Stop this run?',
    content: 'Running searches are canceled and waiting chunks are skipped. You can retry the unfinished chunks later. The games stop getting news once it has stopped.',
    confirmButtonText: 'Stop run',
    onConfirm: () => command('stop', 'Stop', 'Stop requested.'),
  });
  const confirmPause = () => confirmWarning({
    title: 'Pause this run?',
    content: 'No new chunks start; running chunks finish normally. Choose Resume to carry on.',
    confirmButtonText: 'Pause',
    onConfirm: () => command('pause', 'Pause', 'Pausing: no new chunks will start.'),
  });
  const rerunFailed = () => {
    const a = rerunAdvice(run, failedNow);
    if (!a.allowed) { confirmWarning({ title: a.title, content: a.text, confirmButtonText: 'Close', onConfirm: () => undefined }); return; }
    confirmWarning({ title: a.title, content: a.text, confirmButtonText: a.ids.length === 1 ? 'Re-run chunk' : `Re-run ${a.ids.length} chunks`, onConfirm: () => act('Re-run failed', () => sendCommand(run, 'rerunChunks', { chunkIds: a.ids }), `Re-running ${a.ids.join(', ')}.`) });
  };
  const capture = async () => {
    if (!runningCollect) return;
    setCapturing(true);
    try {
      const got = await api.captureEvents(run.config.collect?.group ?? 'default', { filter: captureFilter([runningCollect]), level: 0, duration: CAPTURE_SECONDS, maxEvents: CAPTURE_EVENTS });
      if (got.length) setSample({ events: got.map(capturedEvent), from: `a Live capture of Collector job ${runningCollect}`, madeUp: false });
      else Toast.info(`No events in ${CAPTURE_SECONDS} seconds; the job may be listing files. Try again.`);
    } catch (e) {
      Toast.error(`Live capture failed: ${errMsg(e)}`);
    } finally {
      setCapturing(false);
    }
  };
  const score = (n: number) => setPoints((p) => p + n);

  const pretendControls = pretend && (
    <div className="row-wrap">
      {run.status === 'running' && <Button variant="secondary" leadingIcon={Pause} onClick={() => pretend.command('pause')}>Pause pretend run</Button>}
      {paused && <Button variant="primary" leadingIcon={Play} onClick={() => pretend.command('resume')}>Resume pretend run</Button>}
      {failedNow.length > 0 && <Button variant="secondary" leadingIcon={Reload} onClick={() => pretend.command('rerunFailed')}>{`Re-run failed (${failedNow.length})`}</Button>}
      {(run.status === 'running' || paused) && <Button variant="secondary" onClick={() => pretend.command('stop')}>Stop pretend run</Button>}
      <Button variant={st.live ? 'tertiary' : 'primary'} leadingIcon={Reload} onClick={pretend.restart}>New pretend run</Button>
      <ToggleButtonGroup aria-label="Speed" size="sm" disallowEmptySelection selectedKeys={new Set([String(pretend.speed)])} onSelectionChange={(k) => pretend.setSpeed(Number([...k][0] ?? pretend.speed))} items={SIM_SPEEDS.map((n) => ({ key: String(n), text: `${n}×` }))} />
      <Button variant="tertiary" leadingIcon={hold ? Play : Pause} onClick={() => setHold(!hold)} aria-pressed={hold}>{hold ? 'Play the game' : 'Pause the game'}</Button>
    </div>
  );
  const controls = pretendControls || (
    <div className="row-wrap">
      {run.status === 'running' && <Button variant="secondary" leadingIcon={Pause} onClick={confirmPause} pending={busy === 'Pause'}>Pause run</Button>}
      {paused && <Button variant="primary" leadingIcon={Play} onClick={() => command('resume', 'Resume', 'Resuming.')} pending={busy === 'Resume'}>Resume run</Button>}
      {(st.live) && failedNow.length > 0 && <Button variant="secondary" leadingIcon={Reload} onClick={rerunFailed} pending={busy === 'Re-run failed'}>{`Re-run failed (${failedNow.length})`}</Button>}
      {(run.status === 'running' || paused) && <Button appearance="danger" onClick={confirmStop} pending={busy === 'Stop'}>Stop run</Button>}
      <Button variant="tertiary" leadingIcon={hold ? Play : Pause} onClick={() => setHold(!hold)} aria-pressed={hold}>{hold ? 'Play the game' : 'Pause the game'}</Button>
    </div>
  );

  const meta = GAMES.find((g) => g.id === game)!;
  const canvasGame = game === 'bricks' ? games.bricks : game === 'defend' ? games.defend : game === 'tycoon' ? tycoon : undefined;
  const scoreGame = SCORE_GAME[game];
  const ended = (g: GameId) => (points: number, level: number) => {
    if (points > 0) setPending({ game: SCORE_GAME[g], title: GAMES.find((x) => x.id === g)!.title, score: points, level, run: run.config.name, ...(isPretend ? { pretend: true } : {}) });
  };

  const body = (
    <div className="stack-md">
      <Card>
        <Card.Header>
          <div className="row-between">
            <div className="stack-xs">
              <Card.Title>{run.config.name}</Card.Title>
              <Card.Description>{pretend
                ? `${fmtTime(run.config.earliest, tz)} → ${fmtTime(run.config.latest, tz)} · made-up data: nothing runs in Cribl. These buttons drive the pretend run.`
                : `${fmtTime(run.config.earliest, tz)} → ${fmtTime(run.config.latest, tz)} · the games only watch; these buttons are the run's own.`}</Card.Description>
            </div>
            <div className="row-tight">
              {st.live && run.status === 'running' && <span className="live-dot" aria-hidden="true" />}
              {pretend && <Pill appearance="warning" inline>Pretend</Pill>}
              <Pill appearance={st.live ? 'info' : run.status === 'completed' ? 'success' : 'warning'} inline>{run.status.replaceAll('_', ' ')}</Pill>
              <Pill inline>{`${points} puzzle points`}</Pill>
            </div>
          </div>
        </Card.Header>
        <Card.Content>
          <div className="stack-sm">
            <StatusStrip run={run} now={now} soFar={liveSoFar} />
            {controls}
          </div>
        </Card.Content>
      </Card>

      <RadioGroup name="arcade-game" aria-label="Pick a game" layout="horizontal" FORCE__className="tile-grid tile-grid-5" value={game} onChange={(e) => setGame(e.target.value as GameId)}>
        {GAMES.map((g) => <RadioTile key={g.id} value={g.id} FORCE__className="tile-even" description={g.kind}>{g.title}</RadioTile>)}
      </RadioGroup>

      {st.wait && game !== 'waits' && (
        <Alert appearance="info" layout="inline" title="A quiet minute">
          <div className="row-wrap">
            <Text>{`${WAIT_TEXT[st.wait]} A wait-time mini-game fits in while it does.`}</Text>
            <Button size="sm" variant="secondary" onClick={() => setGame('waits')}>Play a mini-game</Button>
          </div>
        </Alert>
      )}

      <Card>
        <Card.Header>
          <div className="stack-xs">
            <Card.Title>{meta.title}</Card.Title>
            <Card.Description>{meta.blurb}</Card.Description>
          </div>
        </Card.Header>
        <Card.Content>
          <div className="stack-md">
          <HowToPlay key={`how-${game}`} info={meta} />
          {canvasGame && <GameCanvas key={`canvas-${game}`} game={canvasGame} title={meta.title} colors={colors} paused={hold} onOver={ended(game)} tall={game === 'defend'} />}
          {game === 'defend' && <DefendControls defend={games.defend} />}
          {game === 'tycoon' && tycoon && (
            <div className="row-wrap arcade-shop">
              {TYCOON_UPGRADES.map((u) => (
                <Button key={u.id} size="sm" variant="secondary" disabled={tycoon.owned().has(u.id) || tycoon.coins() < u.cost} onClick={() => { tycoon.buy(u.id); setTick((x) => x + 1); }}>
                  {tycoon.owned().has(u.id) ? `${u.title} ✓` : `${u.title} · ${u.cost} coins`}
                </Button>
              ))}
              <Button size="sm" variant="tertiary" onClick={() => setTick((x) => x + 1)}>Refresh the shop</Button>
              <Button size="sm" variant="secondary" onClick={() => { tycoon.end(); setTick((x) => x + 1); }}>Cash out and save my score</Button>
            </div>
          )}
          {game === 'waits' && (
            <div className="stack-md">
              <div className="row-wrap">
                {([['breaker', 'Breaker Puzzle'], ['field', 'Field Hunter'], ['stamper', 'Time Stamper']] as const).map(([k, t]) => (
                  <Button key={k} size="sm" variant={puzzle === k ? 'primary' : 'secondary'} onClick={() => setPuzzle(k)} aria-pressed={puzzle === k}>{t}</Button>
                ))}
                <Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={() => setSeed((s) => s + 1)}>New round</Button>
                {runningCollect && <Button size="sm" variant="secondary" pending={capturing} onClick={() => void capture()}>{`Use real events (Live capture, ${CAPTURE_SECONDS} s)`}</Button>}
              </div>
              {st.wait && <Text variant="body-sm-normal" color="subtle">{WAIT_TEXT[st.wait]}</Text>}
              {puzzle === 'breaker' && <BreakerPuzzle sample={sample} seed={seed} onScore={score} />}
              {puzzle === 'field' && <FieldHunter sample={sample} seed={seed} onScore={score} />}
              {puzzle === 'stamper' && <TimeStamper sample={sample} chunks={leaves} seed={seed} tz={tz} onScore={score} />}
            </div>
          )}
          {game === 'replay' && <ReplayChallenge run={run} label={(c) => chunkText(c, tz)} onScore={score} onFinish={(n) => ended('replay')(n, 1)} />}
          {game === 'waits' && (
            <div className="row-wrap">
              <Text variant="body-sm-normal">{`${points} puzzle points this visit.`}</Text>
              <Button size="sm" variant="secondary" disabled={points <= 0} onClick={() => { ended('waits')(points, Math.max(1, Math.floor(points / 100) + 1)); setPoints(0); }}>Save my points to the table</Button>
            </div>
          )}
          <HighScores game={scoreGame} title={meta.title} version={scoresVersion} {...(savedAt ? { highlight: savedAt } : {})} />
          </div>
        </Card.Content>
      </Card>
    </div>
  );

  return (
    <div className="stack-sm">
      <div className="row-end"><Button variant="secondary" onClick={pop.open}>Pop out</Button></div>
      <PopoutHost pop={pop} inline={body} out={body} />
      {pending && <ScoreEntry pending={pending} onDone={(at) => { setPending(undefined); if (at) { setSavedAt(at); setScoresVersion((v) => v + 1); } }} />}
    </div>
  );
}
