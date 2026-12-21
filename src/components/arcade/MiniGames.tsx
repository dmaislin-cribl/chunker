// 1.3.125: the Run Arcade's wait-time mini-games and the Replay challenge. Each round is built by
// shared/arcade.ts from the run's own events where there are any (a Live capture of a running Collector
// job, or a finished chunk's results), else from a made-up sample that says so.
import { Alert, Button, Card, Pill, Text } from '@capra/core';
import { CircleCheck, CloseOutlined } from '@capra/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { breakerRound, fieldRound, replayQuiz, sampleCloudTrail, sampleEvents, stamperRound, type ArcadeChunk, type QuizQuestion } from '../../../shared/arcade';
import { profileFields } from '../../../shared/schema';
import type { Run } from '../../../shared/types';
import { fmtTime } from '../../lib/format';

export interface EventSample {
  events: Record<string, unknown>[];
  /** Where they came from, said beside each puzzle. */
  from: string;
  madeUp: boolean;
}

function Choices({ options, picked, answer, onPick }: { options: string[]; picked?: string; answer: string; onPick: (o: string) => void }) {
  return (
    <div className="row-wrap">
      {options.map((o) => (
        <Button key={o} size="sm" variant={picked === o ? 'primary' : 'secondary'} leadingIcon={picked && o === answer ? CircleCheck : picked === o ? CloseOutlined : undefined} disabled={!!picked} onClick={() => onPick(o)}>{o}</Button>
      ))}
    </div>
  );
}

function pretty(raw: string): string {
  try {
    const t = JSON.stringify(JSON.parse(raw), null, 2);
    return t.length > 2500 ? `${t.slice(0, 2500)}\n…` : t;
  } catch {
    return raw.slice(0, 2500);
  }
}

function Verdict({ right, text }: { right: boolean; text: string }) {
  return <Alert appearance={right ? 'success' : 'warning'} layout="inline" title={right ? 'Right' : 'Not quite'}>{text}</Alert>;
}

/** Which field of the file holds the records (and which field is each record's time)? Stream Replay's event breaking asks the same. */
export function BreakerPuzzle({ sample, seed, onScore }: { sample: EventSample; seed: number; onScore: (n: number) => void }) {
  const round = useMemo(() => {
    for (const e of sample.events) {
      const r = typeof e._raw === 'string' ? breakerRound(e._raw, seed) : undefined;
      if (r) return { r, madeUp: sample.madeUp };
    }
    return { r: breakerRound(sampleCloudTrail(seed), seed)!, madeUp: true };
  }, [sample, seed]);
  const [a, setA] = useState<string>();
  const [b, setB] = useState<string>();
  useEffect(() => { setA(undefined); setB(undefined); }, [round]);
  const { r } = round;
  return (
    <div className="stack-sm">
      <Text variant="body-sm-normal" color="subtle">{round.madeUp ? 'A made-up CloudTrail file (this run has no file of records to show yet).' : `A file from ${sample.from}.`}</Text>
      <pre className="arcade-raw">{pretty(r.raw)}</pre>
      <Text variant="body-md-semibold">Which field holds the array of records, one event each?</Text>
      <Choices options={r.fields} picked={a} answer={r.answer} onPick={(o) => { setA(o); if (o === r.answer) onScore(50); }} />
      {a && <Verdict right={a === r.answer} text={`${r.answer} holds ${r.records} records. A JSON Array event breaker on ${r.answer} makes each one its own event.`} />}
      {a && r.time && (
        <>
          <Text variant="body-md-semibold">Which field of each record is its time?</Text>
          <Choices options={r.timeFields} picked={b} answer={r.time} onPick={(o) => { setB(o); if (o === r.time) onScore(30); }} />
          {b && <Verdict right={b === r.time} text={`${r.time}: the breaker reads _time from it, so each record keeps its own time.`} />}
        </>
      )}
    </div>
  );
}

/** Which field has the most distinct values (the one to search for one value of)? */
export function FieldHunter({ sample, seed, onScore }: { sample: EventSample; seed: number; onScore: (n: number) => void }) {
  const round = useMemo(() => {
    const own = sample.events.length >= 5 ? fieldRound(profileFields(sample.events), seed) : undefined;
    if (own) return { r: own, madeUp: sample.madeUp };
    const made = sampleEvents([{ id: 'c', earliest: 1_766_000_000, latest: 1_766_003_600, status: 'completed', attempts: 1 }], seed, 30)
      .map((e, i) => ({ ...e, host: `web-${i % 4}`, action: i % 3 ? 'allow' : 'deny', src_ip: `10.0.${i % 7}.${i}`, region: 'us-east-1' }));
    return { r: fieldRound(profileFields(made), seed) ?? fieldRound(profileFields(made), seed + 1)!, madeUp: true };
  }, [sample, seed]);
  const [p, setP] = useState<string>();
  useEffect(() => setP(undefined), [round]);
  const { r } = round;
  return (
    <div className="stack-sm">
      <Text variant="body-sm-normal" color="subtle">{round.madeUp ? 'Made-up events (this run has none to show yet).' : `${r.sample} events from ${sample.from}.`}</Text>
      <Text variant="body-md-semibold">Which field has the most different values?</Text>
      <Choices options={r.options} picked={p} answer={r.answer} onPick={(o) => { setP(o); if (o === r.answer) onScore(40); }} />
      {p && <Verdict right={p === r.answer} text={`${r.options.map((o) => `${o}: ${r.distinct[o]}`).join(', ')}. A high-cardinality field like ${r.answer} is the one to search for a single value; a low one is good to count by.`} />}
    </div>
  );
}

/** Put each event in the chunk its _time falls in. */
export function TimeStamper({ sample, chunks, seed, tz, onScore }: { sample: EventSample; chunks: ArcadeChunk[]; seed: number; tz: Run['config']['timeZone']; onScore: (n: number) => void }) {
  const round = useMemo(() => {
    const own = stamperRound(sample.events, chunks, seed);
    if (own) return { r: own, madeUp: sample.madeUp };
    const made = stamperRound(sampleEvents(chunks, seed, 20), chunks, seed);
    return made ? { r: made, madeUp: true } : undefined;
  }, [sample, chunks, seed]);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  useEffect(() => { setPicks({}); setChecked(false); }, [round]);
  if (!round) return <Text color="subtle">Time Stamper needs a run with at least two chunks.</Text>;
  const { r } = round;
  const right = r.items.filter((i) => picks[i.key] === i.lane).length;
  const laneText = (l: { id: string; earliest: number; latest: number }) => `${l.id}: ${fmtTime(l.earliest, tz).slice(5, 16)} → ${fmtTime(l.latest, tz).slice(11, 16)}`;
  return (
    <div className="stack-sm">
      <Text variant="body-sm-normal" color="subtle">{round.madeUp ? 'Made-up events placed in this run\'s chunks.' : `Events from ${sample.from}.`}</Text>
      {r.items.map((it) => (
        <Card key={it.key}>
          <Card.Content>
            <div className="stack-xs">
              <code className="arcade-line">{it.text}</code>
              <div className="row-wrap">
                {r.lanes.map((l) => (
                  <Button key={l.id} size="sm" disabled={checked} variant={picks[it.key] === l.id ? 'primary' : 'secondary'} leadingIcon={checked ? (l.id === it.lane ? CircleCheck : picks[it.key] === l.id ? CloseOutlined : undefined) : undefined} onClick={() => setPicks({ ...picks, [it.key]: l.id })}>{laneText(l)}</Button>
                ))}
              </div>
              {checked && <Text variant="body-sm-normal" color="subtle">{`_time ${fmtTime(it.time, tz)}`}</Text>}
            </div>
          </Card.Content>
        </Card>
      ))}
      {!checked
        ? <div><Button variant="primary" disabled={Object.keys(picks).length < r.items.length} onClick={() => { setChecked(true); onScore(right * 20); }}>Check</Button></div>
        : <Verdict right={right === r.items.length} text={`${right} of ${r.items.length} in the right chunk. Each chunk searches only its own window, so an event belongs to exactly one.`} />}
    </div>
  );
}

/** Sixty seconds of questions about what this run really did. */
/** 1.3.130: 100 a right answer, 5 a second left when every question is answered. */
export const replayPoints = (right: number, left: number) => right * 100 + Math.max(0, left) * 5;

function ReplayDone({ points }: { points: number }) {
  return <Text variant="body-sm-normal" color="subtle">{points > 0 ? 'A score good enough for the table asks for your initials.' : 'No points this round.'}</Text>;
}

export function ReplayChallenge({ run, label, onScore, onFinish }: { run: Run; label: (c: ArcadeChunk) => string; onScore: (n: number) => void; onFinish?: (score: number) => void }) {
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
        if (k === q.answer) { setRight((r) => r + 1); onScore(25); }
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
