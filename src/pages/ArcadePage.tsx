// 1.3.125 Run Arcade (/runs/:id/play): games played on a real run while it runs. Every game is fed by
// the run as this page reads it (useRun polls it every 2.5 s): chunks that start, finish, fail, retry
// or get halved (shared/arcade/arcade.ts chunkChanges), and the run's status. The status strip and the run's own
// Pause, Resume, Stop and Re-run failed stay on top, so nothing is hidden while you play; the games never
// change the run. The whole page can pop out into its own window and keeps going there (1.3.124).
import HeaderActions from '../components/HeaderActions';
import { Alert, Breadcrumb, Breadcrumbs, Button, Card, PageHeader, Pill, RadioGroup, RadioTile, Spinner, Text, Toast, ToggleButtonGroup } from '@capra/core';
import { Pause, Play, Reload } from '@capra/icons';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { arcadeChunks, arcadeStatus, chunkChanges, GAMES, GAME_ASPECT, GAME_CONTROLS, type ArcadeChange, type ArcadeChunk, type ArcadeStatus, type GameId, type KitGameId } from '../../shared/arcade/arcade';
import { SIM_SPEEDS, type SimCommand } from '../../shared/arcade/arcadeSim';
import { modelFromRun, flowLabels } from '../../shared/app/flowModel';
import { errMsg } from '../../shared/text';
import type { CommandType, Run } from '../../shared/types';
import { rerunAdvice } from '../../shared/run/validate';
import { GameControls, HighScores, HowToPlay, ScoreEntry, type PendingScore } from '../components/arcade/ArcadeChrome';
import { addHeaderButton } from '../components/arcade/kit/stage';
import { mountBreaker } from '../components/arcade/breaker';
import { mountChunkaga } from '../components/arcade/chunkaga';
import { mountChunkalicious } from '../components/arcade/chunkalicious';
import { mountChunkeroids } from '../components/arcade/chunkeroids';
import { mountChunkman } from '../components/arcade/chunkman';
import { IconHolder, readIcons } from '../components/arcade/kit/GameIcons';
import { ReplayChallenge } from '../components/arcade/ReplayChallenge';
import { PageCrumbs } from '../components/ChunkMascot';
import PopoutHost from '../components/flow/Popout';
import PageIntro from '../components/PageIntro';
import RunSummaryStrip from '../components/RunSummaryStrip';
import { useReducedMotion } from '../components/viz/vizTheme';
import { sendCommand } from '../lib/actions';
import { readScores } from '../lib/arcadeScores';
import { confirmWarning, type Owner } from '../lib/confirm';
import { fmtDuration, fmtNum, fmtTime } from '../lib/format';
import { useCurrentUser, useRun } from '../lib/hooks';
import { usePopout } from '../lib/popout';
import { useLiveCounts } from '../lib/useLiveCounts';
import { usePretendRun } from '../lib/usePretendRun';
import { quiet } from '../../shared/app/bestEffort';

/** What the page hands the kit games each time it reads the run. */
interface RunNews { list: ArcadeChunk[]; changes: ArcadeChange[]; status: ArcadeStatus }
type NewsHub = { latest?: RunNews; subs: Set<(n: RunNews) => void> };

/**
 * 1.3.131: the canvas games on the arcade kit (src/components/arcade/kit; 1.3.133 adds Chunkman,
 * Chunkeroids and Chunkaga): each builds its own arcade screen in `host` and is fed the run's chunks, what
 * changed and the status. The BEST box shows the top of the game's high-score table.
 */
/** The game window: as tall as the screen allows (up to 1,000 px), as wide as the game's shape needs. */
function gameWindowSize(game: GameId): { width: number; height: number } {
  const aspect = game === 'replay' ? 1.6 : GAME_ASPECT[game];
  const avH = typeof screen !== 'undefined' ? screen.availHeight : 900;
  const avW = typeof screen !== 'undefined' ? screen.availWidth : 1440;
  const height = Math.max(600, Math.min(1000, avH - 60));
  const width = Math.max(720, Math.min(avW - 40, Math.round((height - GAME_OUT_CHROME) * aspect) + 48));
  return { width, height };
}
/** What the game window shows besides the stage: the Back row, the game's header and footer, the controls. */
const GAME_OUT_CHROME = 300;

/** 1.3.142: the game's own header button: pop the game out into its own window, or bring it back. */
interface GamePop { text: string; title: string; data: string; onClick: () => void }

function KitGame({ game, hub, dataset, hold, best, onOver, pop }: { game: KitGameId; hub: NewsHub; dataset: string; hold: boolean; best?: number; onOver: (points: number, level: number) => void; pop?: GamePop }) {
  const popRef = useRef(pop);
  popRef.current = pop;
  const hasPop = !!pop;
  const host = useRef<HTMLDivElement>(null);
  const icons = useRef<HTMLDivElement>(null);
  const paused = useRef(hold);
  paused.current = hold;
  const over = useRef(onOver);
  over.current = onOver;
  const handle = useRef<{ setBest(n: number): void }>(undefined);
  useEffect(() => {
    if (!host.current) return undefined;
    const ic = readIcons(icons.current);
    const end = (p: number, l: number) => over.current(p, l);
    const hold = () => paused.current;
    const g = game === 'chunkalicious' ? mountChunkalicious(host.current, ic, { dataset: () => dataset, onOver: end }, hold)
      : game === 'chunkman' ? mountChunkman(host.current, ic, { dataset: () => dataset, onOver: end }, hold)
      : game === 'chunkeroids' ? mountChunkeroids(host.current, ic, { onOver: end }, hold)
      : game === 'chunkaga' ? mountChunkaga(host.current, ic, { onOver: end }, hold)
      : mountBreaker(host.current, ic, { onOver: end }, hold);
    handle.current = g;
    const p = popRef.current;
    if (p) addHeaderButton(host.current, { text: p.text, title: p.title, data: p.data, onClick: () => popRef.current?.onClick() });
    const take = (n: RunNews) => {
      g.chunks(n.list);
      g.status(n.status);
      if (n.changes.length) g.feed(n.changes);
    };
    if (hub.latest) take({ ...hub.latest, changes: [] });
    hub.subs.add(take);
    return () => {
      hub.subs.delete(take);
      handle.current = undefined;
      g.stop();
    };
  }, [game, hub, dataset, hasPop]);
  useEffect(() => { if (best !== undefined) handle.current?.setBest(best); }, [best]);
  return (
    <div className="arcade-kit" data-arcade-kit={game}>
      <IconHolder holderRef={icons} />
      <div ref={host} />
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
          <HeaderActions>
            <ToggleButtonGroup aria-label="Feed the games with" disallowEmptySelection selectedKeys={new Set([feed])} onSelectionChange={(k) => setFeed(([...k][0] as Feed) ?? feed)}
              items={[{ key: 'run', text: 'This run' }, { key: 'sim', text: 'Simulated data' }]} />
            <Button variant="secondary" onClick={() => navigate(`/runs/${run.id}`)}>Back to the run</Button>
          </HeaderActions>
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

/** 1.3.129: the Arcade menu item's pretend run (shared/arcade/arcadeSim.ts): its own controls, no Cribl calls. */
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
  const reduce = useReducedMotion();
  const [game, setGame] = useState<GameId>('chunkalicious');
  const [pending, setPending] = useState<PendingScore>();
  const [scoresVersion, setScoresVersion] = useState(0);
  const [savedAt, setSavedAt] = useState<number>();
  const [best, setBest] = useState<number>();
  const [hold, setHold] = useState(reduce);
  const [busy, setBusy] = useState<string>();
  const me = useCurrentUser();
  const own = (verb: string): Owner => ({ createdBy: run.createdBy, me, verb });
  const pop = usePopout(`chunker-arcade-${id}`, `${run.config.name || 'Run'}: Run Arcade · Chunker`, { width: 1100, height: 900 });
  // 1.3.142: the game alone in its own window, sized to the game's shape (GAME_ASPECT).
  const gameWin = gameWindowSize(game);
  const gamePop = usePopout(`chunker-arcade-game-${id}`, `${GAMES.find((g) => g.id === game)?.title ?? 'Game'}: ${run.config.name || 'Run'} · Chunker`, gameWin);

  const model = useMemo(() => modelFromRun(run, flowLabels(run.config)), [run]);
  const sourceName = (model.allSources ?? [])[0] ?? 'Source';

  // Every read of the run goes to the kit games: the chunks, what changed since the last read, the status.
  const hub = useRef<NewsHub>({ subs: new Set() }).current;
  const prev = useRef<ArcadeChunk[]>(undefined);
  useEffect(() => {
    const list = arcadeChunks(run);
    const changes = chunkChanges(prev.current, list, { earliest: run.config.earliest, latest: run.config.latest });
    prev.current = list;
    const news: RunNews = { list, changes, status: arcadeStatus(run, isPretend ? run.updatedAt : Date.now()) };
    hub.latest = news;
    for (const f of hub.subs) f(news);
  }, [run, hub, isPretend]);
  const liveSoFar = Object.values(liveCounts).reduce((a, l) => a + (l.events ?? 0), 0);

  // A pretend run keeps its own game time (it runs at 1×, 2× or 4×); a real run, the wall clock.
  const now = pretend ? run.updatedAt : Date.now();
  const st = arcadeStatus(run, now);
  const paused = run.status === 'paused';
  const tz = run.config.timeZone;
  const failedNow = arcadeChunks(run).filter((c) => c.status === 'failed' || c.status === 'canceled').map((c) => c.id);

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
    owner: own('Stopping it'),
    content: `Running searches are canceled and waiting chunks are skipped. You can retry the unfinished chunks later. The games stop getting news once it has stopped.`,
    confirmButtonText: 'Stop run',
    onConfirm: () => command('stop', 'Stop', 'Stop requested.'),
  });
  const confirmPause = () => confirmWarning({
    title: 'Pause this run?',
    owner: own('Pausing it'),
    content: `No new chunks start; running chunks finish normally. Choose Resume to carry on.`,
    confirmButtonText: 'Pause',
    onConfirm: () => command('pause', 'Pause', 'Pausing: no new chunks will start.'),
  });
  const rerunFailed = () => {
    const a = rerunAdvice(run, failedNow);
    if (!a.allowed) { confirmWarning({ title: a.title, content: a.text, confirmButtonText: 'Close', onConfirm: () => undefined }); return; }
    confirmWarning({ title: a.title, content: a.text, confirmButtonText: a.ids.length === 1 ? 'Re-run chunk' : `Re-run ${a.ids.length} chunks`, onConfirm: () => act('Re-run failed', () => sendCommand(run, 'rerunChunks', { chunkIds: a.ids }), `Re-running ${a.ids.join(', ')}.`) });
  };

  const holdButton = <Button variant="tertiary" leadingIcon={hold ? Play : Pause} onClick={() => setHold(!hold)} aria-pressed={hold}>{hold ? 'Play the game' : 'Pause the game'}</Button>;
  const pretendControls = pretend && (
    <div className="row-wrap">
      {run.status === 'running' && <Button variant="secondary" leadingIcon={Pause} onClick={() => pretend.command('pause')}>Pause pretend run</Button>}
      {paused && <Button variant="primary" leadingIcon={Play} onClick={() => pretend.command('resume')}>Resume pretend run</Button>}
      {failedNow.length > 0 && <Button variant="secondary" leadingIcon={Reload} onClick={() => pretend.command('rerunFailed')}>{`Re-run failed (${failedNow.length})`}</Button>}
      {(run.status === 'running' || paused) && <Button variant="secondary" onClick={() => pretend.command('stop')}>Stop pretend run</Button>}
      <Button variant={st.live ? 'tertiary' : 'primary'} leadingIcon={Reload} onClick={pretend.restart}>New pretend run</Button>
      <ToggleButtonGroup aria-label="Speed" size="sm" disallowEmptySelection selectedKeys={new Set([String(pretend.speed)])} onSelectionChange={(k) => pretend.setSpeed(Number([...k][0] ?? pretend.speed))} items={SIM_SPEEDS.map((n) => ({ key: String(n), text: `${n}×` }))} />
      {game !== 'replay' && holdButton}
    </div>
  );
  const controls = pretendControls || (
    <div className="row-wrap">
      {run.status === 'running' && <Button variant="secondary" leadingIcon={Pause} onClick={confirmPause} pending={busy === 'Pause'}>Pause run</Button>}
      {paused && <Button variant="primary" leadingIcon={Play} onClick={() => command('resume', 'Resume', 'Resuming.')} pending={busy === 'Resume'}>Resume run</Button>}
      {st.live && failedNow.length > 0 && <Button variant="secondary" leadingIcon={Reload} onClick={rerunFailed} pending={busy === 'Re-run failed'}>{`Re-run failed (${failedNow.length})`}</Button>}
      {(run.status === 'running' || paused) && <Button appearance="danger" onClick={confirmStop} pending={busy === 'Stop'}>Stop run</Button>}
      {game !== 'replay' && holdButton}
    </div>
  );

  const meta = GAMES.find((g) => g.id === game)!;
  // The top of the game's table, for the BEST box.
  useEffect(() => {
    let live = true;
    setBest(undefined);
    readScores(game).then((l) => live && setBest(l[0]?.score ?? 0)).catch(quiet('ArcadePage'));
    return () => { live = false; };
  }, [game, scoresVersion]);
  const ended = (g: GameId) => (points: number, level: number) => {
    if (points > 0) setPending({ game: g, title: GAMES.find((x) => x.id === g)!.title, score: points, level, run: run.config.name, ...(isPretend ? { pretend: true } : {}) });
  };

  // The game's own shape (GAME_ASPECT), as big as fits the window, its controls as wide: kit/stage.css .arcade-play.
  const kitGame = (p: GamePop | undefined, chrome?: number) => game !== 'replay' && (
    <div className="stack-sm arcade-play" style={{ '--cg-aspect': String(GAME_ASPECT[game]), ...(chrome ? { '--cg-chrome': `${chrome}px` } : {}) } as CSSProperties}>
      <KitGame key={`kit-${game}`} game={game} hub={hub} dataset={sourceName} hold={hold} {...(best !== undefined ? { best } : {})} onOver={ended(game)} {...(p ? { pop: p } : {})} />
      <GameControls controls={GAME_CONTROLS[game]} />
    </div>
  );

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
            </div>
          </div>
        </Card.Header>
        <Card.Content>
          <div className="stack-sm">
            <StatusStrip run={run} now={now} soFar={liveSoFar} />
            {controls}
            {/* 1.3.132: the run's own summary and highlights, so nothing in the games needs the run page. */}
            <div data-arcade-run-facts><RunSummaryStrip run={run} /></div>
          </div>
        </Card.Content>
      </Card>

      <RadioGroup name="arcade-game" aria-label="Pick a game" layout="horizontal" FORCE__className="tile-grid tile-grid-3" value={game} onChange={(e) => setGame(e.target.value as GameId)}>
        {GAMES.map((g) => <RadioTile key={g.id} value={g.id} FORCE__className="tile-even" description={g.kind}>{g.title}</RadioTile>)}
      </RadioGroup>

      <Card>
        <Card.Header>
          <div className="stack-xs">
            <Card.Title>{meta.title}</Card.Title>
            <Card.Description>{meta.blurb}</Card.Description>
          </div>
        </Card.Header>
        <Card.Content>
          <div className="stack-md">
            {game !== 'replay' && (
              <PopoutHost pop={gamePop} note={`${meta.title} is in its own window. Closing that window brings it back here.`}
                inline={kitGame(pop.container ? undefined : { text: '⧉ POP OUT', title: 'Pop the game out into its own window', data: 'out', onClick: gamePop.open })}
                out={<div className="stack-sm arcade-game-out">{kitGame({ text: '⤓ BACK', title: 'Bring the game back into the app', data: 'back', onClick: gamePop.close }, GAME_OUT_CHROME)}</div>} />
            )}
            {game === 'replay' && <ReplayChallenge run={run} label={(c) => chunkText(c, tz)} onFinish={(n) => ended('replay')(n, 1)} />}
            <HowToPlay key={`how-${game}`} info={meta} />
            <HighScores game={game} title={meta.title} version={scoresVersion} {...(savedAt ? { highlight: savedAt } : {})} />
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
