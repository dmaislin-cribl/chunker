// 1.3.130: what every Arcade game shows around itself: How to play (what it is, the controls, each
// level's goal, how it scores), the game's high-score table, and the box for your initials when a score
// makes the table. Tables live in the app's KV store (src/lib/arcadeScores.ts), shared by everyone.
import { Alert, Button, Modal, Spinner, Text, TextField } from '@capra/core';
import { useCallback, useEffect, useState } from 'react';
import type { GameInfo } from '../../../shared/arcade';
import { cleanInitials, INITIALS_LEN, qualifies, type HighScore, type ScoreGame } from '../../../shared/arcadeScores';
import { errMsg } from '../../../shared/text';
import { myInitials, readScores, saveScore } from '../../lib/arcadeScores';
import { fmtTime } from '../../lib/format';

export function HowToPlay({ info }: { info: GameInfo }) {
  return (
    <details className="arcade-how" open data-arcade-how>
      <summary><Text as="span" variant="body-md-semibold">How to play</Text></summary>
      <div className="arcade-how-body">
        <Text variant="body-sm-normal">{info.summary}</Text>
        <div className="arcade-how-cols">
          <section className="stack-xs" aria-label="Controls">
            <Text variant="body-xs-semibold" color="subtle">HOW TO PLAY</Text>
            <ul className="arcade-how-list">{info.how.map((h) => <li key={h}><Text variant="body-sm-normal">{h}</Text></li>)}</ul>
          </section>
          <section className="stack-xs" aria-label="Levels and scoring">
            <Text variant="body-xs-semibold" color="subtle">GOAL OF EACH LEVEL</Text>
            <Text variant="body-sm-normal">{info.levels}</Text>
            <Text variant="body-xs-semibold" color="subtle">SCORING</Text>
            <ul className="arcade-how-list">{info.scoring.map((h) => <li key={h}><Text variant="body-sm-normal">{h}</Text></li>)}</ul>
          </section>
        </div>
      </div>
    </details>
  );
}

/** The game's table, newest read; `highlight` marks the score just saved. */
export function HighScores({ game, title, version, highlight }: { game: ScoreGame; title: string; version: number; highlight?: number }) {
  const [list, setList] = useState<HighScore[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    readScores(game).then((l) => live && (setList(l), setError(undefined))).catch((e) => live && setError(errMsg(e)));
    return () => { live = false; };
  }, [game, version]);
  return (
    <section className="arcade-scores stack-xs" aria-label={`${title} high scores`} data-arcade-scores={game}>
      <Text variant="body-md-semibold">{`${title}: high scores`}</Text>
      {error ? <Alert appearance="warning" layout="inline" title="Could not read the high scores">{error}</Alert>
        : !list ? <Spinner size="sm" title="Reading the high scores" />
          : !list.length ? <Text variant="body-sm-normal" color="subtle">No scores yet. Finish a game to put the first one on the table.</Text>
            : (
              <ol className="arcade-score-list">
                {list.map((s, i) => (
                  <li key={`${s.at}-${i}`} className={highlight === s.at ? 'is-new' : undefined}>
                    <span className="arcade-score-rank">{i + 1}</span>
                    <span className="arcade-score-initials">{s.initials}</span>
                    <span className="arcade-score-points">{s.score.toLocaleString('en-US')}</span>
                    <Text as="span" variant="body-xs-normal" color="subtle">{`level ${s.level}${s.pretend ? ' · pretend run' : ''} · ${fmtTime(Math.floor(s.at / 1000), 'utc').slice(0, 10)}`}</Text>
                  </li>
                ))}
              </ol>
            )}
    </section>
  );
}

export interface PendingScore { game: ScoreGame; title: string; score: number; level: number; run?: string; pretend?: boolean }

/**
 * When a game ends: if the score makes its table, ask for initials (filled with the user's own) and
 * save it. `onDone` gets the saved entry's time (to highlight it) or undefined when skipped.
 */
export function ScoreEntry({ pending, onDone }: { pending: PendingScore; onDone: (savedAt?: number) => void }) {
  const [ok, setOk] = useState<boolean>();
  const [initials, setInitials] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    readScores(pending.game).then((l) => live && setOk(qualifies(l, pending.score))).catch(() => live && setOk(pending.score > 0));
    myInitials().then((m) => live && m && setInitials((v) => v || m));
    return () => { live = false; };
  }, [pending]);
  const skip = useCallback(() => onDone(undefined), [onDone]);
  useEffect(() => { if (ok === false) skip(); }, [ok, skip]);
  if (!ok) return null;
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const at = Date.now();
      await saveScore(pending.game, { initials, score: pending.score, level: pending.level, at, ...(pending.run ? { run: pending.run } : {}), ...(pending.pretend ? { pretend: true } : {}) });
      onDone(at);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };
  const clean = cleanInitials(initials);
  return (
    <Modal isOpen size="sm" title="A new high score" onClose={skip} onIsOpenChange={(o) => !o && !busy && skip()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={skip} disabled={busy}>Skip</Button><Button variant="primary" onClick={() => void save()} pending={busy} disabled={!clean}>Save my score</Button></Modal.FooterActions>}>
      <form className="stack-md" onSubmit={(e) => { e.preventDefault(); if (clean) void save(); }}>
        <Text>{`${pending.score.toLocaleString('en-US')} points on ${pending.title}, level ${pending.level}. Enter your initials for the table everyone who uses Chunker sees.`}</Text>
        <div className="arcade-initials">
          <TextField label={`Your initials (${INITIALS_LEN} letters or digits)`} value={initials} autoFocus maxLength={INITIALS_LEN} onChange={(v) => setInitials(cleanInitials(v))} />
        </div>
        {error && <Alert appearance="danger" layout="inline" title="Could not save the score">{error}</Alert>}
      </form>
    </Modal>
  );
}
