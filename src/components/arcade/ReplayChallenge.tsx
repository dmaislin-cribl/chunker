// 1.3.125: the Run Arcade's Replay challenge: sixty seconds of questions about what this run really did
// (shared/arcade/arcade.ts replayQuiz, built from runHighlights). 1.3.131: the wait-time puzzles that shared
// MiniGames.tsx with it are gone; this is the quiz on its own.
import { Alert, Button, Pill, Text } from '@capra/core';
import { CircleCheck, CloseOutlined } from '@capra/icons';
import { useEffect, useRef, useState } from 'react';
import { replayQuiz, type ArcadeChunk, type QuizQuestion } from '../../../shared/arcade/arcade';
import type { Run } from '../../../shared/types';

function Choices({ options, picked, answer, onPick }: { options: string[]; picked?: string; answer: string; onPick: (o: string) => void }) {
  return (
    <div className="row-wrap">
      {options.map((o) => (
        <Button key={o} size="sm" variant={picked === o ? 'primary' : 'secondary'} leadingIcon={picked && o === answer ? CircleCheck : picked === o ? CloseOutlined : undefined} disabled={!!picked} onClick={() => onPick(o)}>{o}</Button>
      ))}
    </div>
  );
}

function Verdict({ right, text }: { right: boolean; text: string }) {
  return <Alert appearance={right ? 'success' : 'warning'} layout="inline" title={right ? 'Right' : 'Not quite'}>{text}</Alert>;
}

/** Sixty seconds of questions about what this run really did. */
/** 1.3.130: 100 a right answer, 5 a second left when every question is answered. */
export const replayPoints = (right: number, left: number) => right * 100 + Math.max(0, left) * 5;

function ReplayDone({ points }: { points: number }) {
  return <Text variant="body-sm-normal" color="subtle">{points > 0 ? 'A score good enough for the table asks for your initials.' : 'No points this round.'}</Text>;
}

export function ReplayChallenge({ run, label, onScore, onFinish }: { run: Run; label: (c: ArcadeChunk) => string; onScore?: (n: number) => void; onFinish?: (score: number) => void }) {
  const [seed, setSeed] = useState(1);
  const [qs, setQs] = useState<QuizQuestion[]>();
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number>();
  const [right, setRight] = useState(0);
  const [left, setLeft] = useState(60);
  const finished = useRef(false);
  useEffect(() => {
    if (!qs || finished.current || !(left <= 0 || i >= qs.length)) return;
    finished.current = true;
    onFinish?.(replayPoints(right, left));
  }, [qs, left, i, right, onFinish]);
  useEffect(() => {
    if (!qs || left <= 0 || i >= qs.length) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [qs, left, i]);
  const start = () => {
    finished.current = false;
    const s = seed + 1;
    setSeed(s);
    setQs(replayQuiz(run, s, label));
    setI(0);
    setPicked(undefined);
    setRight(0);
    setLeft(60);
  };
  if (!qs) {
    const n = replayQuiz(run, seed, label).length;
    return (
      <div className="stack-sm">
        <Text>{n ? `${n} questions about this run, one minute on the clock. Every answer comes from the run itself.` : 'The questions come from finished chunks: come back once a couple have finished.'}</Text>
        <div><Button variant="primary" disabled={!n} onClick={start}>Start the challenge</Button></div>
      </div>
    );
  }
  const over = left <= 0 || i >= qs.length;
  if (over) {
    return (
      <div className="stack-sm">
        <Alert appearance={right === qs.length ? 'success' : 'info'} layout="inline" title={`${right} of ${qs.length} right · ${replayPoints(right, left)} points`}>{left <= 0 && i < qs.length ? 'Time is up.' : `With ${left} seconds to spare (${left * 5} bonus points).`}</Alert>
        <ReplayDone points={replayPoints(right, left)} />
        <div><Button onClick={start}>Play again (new order)</Button></div>
      </div>
    );
  }
  const q = qs[i]!;
  return (
    <div className="stack-sm">
      <div className="row-between">
        <Text variant="body-md-semibold">{`${i + 1}. ${q.text}`}</Text>
        <Pill appearance={left <= 10 ? 'warning' : 'info'} inline>{`${left} s`}</Pill>
      </div>
      <Choices options={q.options} picked={picked === undefined ? undefined : q.options[picked]} answer={q.options[q.answer]!} onPick={(o) => {
        const k = q.options.indexOf(o);
        setPicked(k);
        if (k === q.answer) { setRight((r) => r + 1); onScore?.(25); }
      }} />
      {picked !== undefined && (
        <>
          <Verdict right={picked === q.answer} text={q.why} />
          <div><Button variant="primary" onClick={() => { setI(i + 1); setPicked(undefined); }}>{i + 1 < qs.length ? 'Next question' : 'See my score'}</Button></div>
        </>
      )}
    </div>
  );
}
