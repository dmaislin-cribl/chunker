import { AgentPrompt, Alert, Bubble, Button, Conversation, Drawer, GeneratedObject, RecommendedAction, Text } from '@capra/core';
import { Lightbulb, Plus } from '@capra/icons';
import { BillyTitle } from './ChunkMascot';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { NewRunState } from '../lib/templates';
import { newUuid } from '../../shared/api';
import type { BenchmarkSpec } from '../../shared/bench/benchmark';
import { CHAT_AGENTS } from '../../shared/app/billy';
import { pageContext, toolLinks, type AppLink } from '../../shared/agent/context';
import { AgentLoop, CriblCopilotTransport, FallbackTransport, MAX_AGENT_STEPS, TextProtocolTransport, type Approval, type LoopEnd, type LoopEvent } from '../../shared/agent/loop';
import { budgetedToolset, nativeTools, type ToolRequest } from '../../shared/agent/native';
import { areaOf, areasForPage } from '../../shared/agent/toolsets';
import { configFromSpec, type RunSpec } from '../../shared/agent/spec';
import { callTool, findTool, type ToolOutcome } from '../../shared/agent/tools';
import { newRunId } from '../../shared/run/runs';
import { toolContext } from '../lib/actions';
import { api, store } from '../lib/clients';
import { pageNote } from '../lib/pageNote';
import { savePref } from '../lib/collapse';
import { currentUserKey } from '../lib/env';
import { fmtAgo } from '../lib/format';
import { friendlyError, ReplyText } from './BillyDrawer';
import { quiet } from '../../shared/app/bestEffort';

const APP_ID = window.CRIBL_APP_ID ?? 'chunker';
/** The longest one message may keep Billy busy, tool steps included. */
const LOOP_TIMEOUT_MS = 5 * 60_000;

type ApprovalState = 'pending' | 'running' | 'approved' | 'declined' | 'failed';

type Turn =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; streaming?: boolean }
  /** A tool the app ran. */
  | { kind: 'tool'; call: ToolRequest; outcome: ToolOutcome; links: AppLink[] }
  /** A change waiting for the user, bound to the exact arguments shown. */
  | { kind: 'approval'; approval: Approval; state: ApprovalState; error?: string; links: AppLink[] }
  | { kind: 'error'; text: string };

/** "What happened since" is offered when the user was away at least this long. */
const AWAY_MS = 30 * 60_000;

/** 1.3.115: goals, not tasks. Each walks New run's three steps one question at a time (the briefing says how). */
const STARTERS = [
  { label: 'Replay S3 or Lake data through Stream', prompt: 'I want to replay archived data through Cribl Stream (Stream Replay). Guide me one step at a time, starting with where the data is.' },
  { label: 'Copy a dataset to Lakehouse', prompt: 'I want to copy a Lake dataset into a Lakehouse dataset. Guide me one step at a time, starting with which dataset.' },
  { label: 'Send search matches to Stream', prompt: 'I want to search a dataset over a long range and send what matches to a Stream Worker Group. Guide me one step at a time, starting with the data.' },
  { label: 'Schedule a daily run', prompt: 'I want a run that sends yesterday\'s data somewhere every day. Guide me one step at a time.' },
  { label: 'What is running right now?', prompt: 'What runs are going right now, and how far along are they?' },
  { label: 'Why did a run fail?', prompt: 'Look at my most recent failed run and tell me why it failed and what to do.' },
];

const titleOf = (name: string) => findTool(name)?.title ?? name;

function toolLabel(call: ToolRequest, o: ToolOutcome): string {
  const title = titleOf(call.name);
  if (o.status === 'error') return `${title}: ${o.error}`;
  if (o.status === 'ok') return o.message ? `${title}: ${o.message}` : `Looked up: ${title}`;
  return title;
}

/** Applies one loop event to the conversation. */
function applyEvent(turns: Turn[], e: LoopEvent): Turn[] {
  const last = turns[turns.length - 1];
  switch (e.type) {
    case 'text':
      return last?.kind === 'assistant' && last.streaming ? [...turns.slice(0, -1), { ...last, text: last.text + e.text }] : [...turns, { kind: 'assistant', text: e.text, streaming: true }];
    case 'turn': {
      const rest = last?.kind === 'assistant' && last.streaming ? turns.slice(0, -1) : turns;
      return e.text.trim() ? [...rest, { kind: 'assistant', text: e.text }] : rest;
    }
    case 'tool': {
      const i = turns.findIndex((t) => t.kind === 'approval' && t.approval.callId === e.call.id);
      if (i >= 0) {
        const t = turns[i] as Extract<Turn, { kind: 'approval' }>;
        const state: ApprovalState = t.state === 'declined' ? 'declined' : e.outcome.status === 'ok' ? 'approved' : 'failed';
        const links = toolLinks(e.call.name, e.call.args, e.outcome);
        return turns.map((x, j) => (j === i ? { ...t, state, error: e.outcome.status === 'error' && state === 'failed' ? e.outcome.error : undefined, links } : x));
      }
      return [...turns, { kind: 'tool', call: e.call, outcome: e.outcome, links: toolLinks(e.call.name, e.call.args, e.outcome) }];
    }
    case 'approval':
      return [...turns, { kind: 'approval', approval: e.approval, state: 'pending', links: toolLinks(e.approval.name, e.approval.args) }];
    default:
      return turns;
  }
}

/**
 * Billy with the app's tools (shared/agent/tools.ts) through the app's own loop
 * (shared/agent/loop.ts): native tool calls over cribl_copilot, streamed, with the older ```tool
 * text protocol as the fallback. Read-only tools run straight away; a change is an approval card
 * with the exact arguments, and the app runs exactly those only when the user approves.
 */
export default function AssistantDrawer({ isOpen, onClose }: { isOpen: boolean; onClose: () => void; page?: string }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState<string>();
  const plans = useRef(new Map<string, RunSpec>());
  const benchPlans = useRef(new Map<string, BenchmarkSpec>());
  // 1.3.127: the areas of tools Chunker has in this chat (shared/agent/toolsets.ts).
  const toolset = useRef(budgetedToolset());
  const loopRef = useRef<AgentLoop | undefined>(undefined);
  const abort = useRef<AbortController | undefined>(undefined);
  const latest = useRef<Turn[]>([]);
  latest.current = turns;

  useEffect(() => () => abort.current?.abort(), []);

  // "While you were away": when the drawer opens, the last time this user opened it.
  const [awaySince, setAwaySince] = useState<number>();
  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    void (async () => {
      const prefs = await store.userPrefs(await currentUserKey()).catch(quiet('AssistantDrawer'));
      const seen = prefs?.billySeenAt;
      if (live && seen && Date.now() - seen >= AWAY_MS) setAwaySince((s) => s ?? seen);
      await savePref((p) => ({ ...p, billySeenAt: Date.now() })).catch(quiet('AssistantDrawer'));
    })();
    return () => {
      live = false;
    };
  }, [isOpen]);

  function newLoop(): AgentLoop {
    const session = newUuid();
    const native = new CriblCopilotTransport((body, signal) => api.billyAgent('cribl_copilot', body, APP_ID, signal), session, newUuid, () => nativeTools(undefined, toolset.current));
    const text = new TextProtocolTransport((agent, messages, signal) => api.billyChat(agent, messages, session, APP_ID, signal), CHAT_AGENTS);
    // 1.3.152: events from a loop New conversation replaced (an approved change still finishing) are dropped.
    let loop: AgentLoop | undefined = undefined;
    const stale = () => loop !== undefined && loopRef.current !== loop;
    loop = new AgentLoop({
      transport: new FallbackTransport(native, text),
      readOnly: (name) => findTool(name)?.readOnly ?? true,
      runTool: async (name, args, confirm) => {
        // A tool from an area not loaded yet: load the area, so it is offered from the next step, and run it.
        const area = areaOf(name);
        if (area) toolset.current.load([area]);
        toolset.current.touch(name);
        return callTool({ ...(await toolContext()), toolset: toolset.current, plans: plans.current, benchPlans: benchPlans.current, appId: APP_ID, ui: { openNewRun: (s) => navigate('/runs/new', { state: { from: s.from, step: s.step } satisfies NewRunState }) } }, name, args, confirm);
      },
      onEvent: (e) => {
        if (stale()) return;
        if (e.type === 'status') setBusy(e.text);
        else if (e.type === 'turn' && e.calls.length) setBusy(`Running ${[...new Set(e.calls.map((c) => titleOf(c.name)))].join(', ')}…`);
        else if (e.type === 'turn') setBusy(undefined);
        setTurns((t) => applyEvent(t, e));
      },
    });
    return loop;
  }

  /** Runs one step of the conversation (a message or an answer to a card) until Billy answers or waits. */
  async function drive(step: (loop: AgentLoop, signal: AbortSignal) => Promise<LoopEnd>) {
    const loop = (loopRef.current ??= newLoop());
    const ctl = new AbortController();
    abort.current = ctl;
    const timer = setTimeout(() => ctl.abort(), LOOP_TIMEOUT_MS);
    setBusy('Chunker is thinking…');
    try {
      const end = await step(loop, ctl.signal);
      if (abort.current !== ctl) return; // 1.3.108: New conversation was chosen meanwhile
      if (end === 'budget') setTurns((t) => [...t, { kind: 'error', text: `Chunker took ${MAX_AGENT_STEPS} steps for this message, so the app paused here. Say "go on" to let it continue.` }]);
    } catch (e) {
      loop.stop();
      if (abort.current !== ctl) return;
      const stopped = ctl.signal.aborted && e instanceof DOMException;
      setTurns((t) => [...t.map((x) => (x.kind === 'assistant' && x.streaming ? { ...x, streaming: false } : x)), { kind: 'error', text: stopped ? 'Stopped. Nothing else runs until you write again.' : friendlyError(e) }]);
    } finally {
      clearTimeout(timer);
      if (abort.current === ctl) setBusy(undefined);
    }
  }

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setPrompt('');
    setTurns((t) => [...t.map((x) => (x.kind === 'approval' && x.state === 'pending' ? { ...x, state: 'declined' as const } : x)), { kind: 'user', text: text.trim() }]);
    toolset.current.load(areasForPage(pathname));
    await drive((loop, signal) => loop.send(text.trim(), pageContext(pathname, pageNote()), signal));
  }

  async function decide(index: number, approve: boolean) {
    const t = latest.current[index];
    if (t?.kind !== 'approval' || t.state !== 'pending' || busy) return;
    setTurns((all) => all.map((x, i) => (i === index ? { ...t, state: approve ? ('running' as const) : ('declined' as const) } : x)));
    await drive((loop, signal) => loop.decide(t.approval.key, approve, signal));
  }

  /** start_run cards: open the same run in New run instead, to adjust it there. */
  async function openInNewRun(a: Approval) {
    const spec = (typeof a.args.planId === 'string' ? plans.current.get(a.args.planId) : undefined) ?? (a.args.spec as RunSpec | undefined);
    if (!spec) return;
    const built = configFromSpec(spec, await store.settings(), { runId: newRunId(), nowSec: Math.floor(Date.now() / 1000) });
    if (!built.config) return;
    onClose();
    navigate('/runs/new', { state: { from: built.config } });
  }

  function go(to: string) {
    onClose();
    navigate(to);
  }

  function reset() {
    const was = abort.current;
    abort.current = undefined;
    was?.abort();
    loopRef.current = undefined;
    plans.current = new Map();
    benchPlans.current = new Map();
    toolset.current = budgetedToolset();
    setTurns([]);
    setBusy(undefined);
  }

  const linkRow = (links: AppLink[]) =>
    links.length > 0 && (
      <div className="row-tight">
        {links.map((l) => (
          <Button key={l.to + l.label} size="sm" variant="tertiary" onClick={() => go(l.to)}>{l.label}</Button>
        ))}
      </div>
    );

  return (
    <Drawer isOpen={isOpen} onClose={onClose} width={600} mode="overlay" title={<BillyTitle busy={!!busy} />}>
      <div className="billy-pane">
        <Conversation
          aria-label="Conversation with Chunker"
          footer={
            <div className="stack-sm">
              <AgentPrompt
                aria-label="Message to Chunker"
                autoFocus
                layout="multiline"
                placeholder="Ask about runs, schedules, templates, datasets and settings, or ask Chunker to plan, start, pause, resize or schedule a run"
                state={busy ? 'processing' : 'default'}
                value={prompt}
                onChange={setPrompt}
                onSubmit={(v) => (busy ? abort.current?.abort() : void send(v))}
              />
              <div className="row-between">
                <Text variant="body-sm-normal" color="subtle">Chunker looks things up on its own. It changes nothing until you approve the card.</Text>
                {turns.length > 0 && <Button size="sm" variant="tertiary" onClick={reset}>New conversation</Button>}
              </div>
            </div>
          }
        >
          {turns.length === 0 && (
            <div className="stack-md">
              <Text as="p">
                Chunker can use everything in Chunker: list and explain runs, their chunks, logs and validation; plan a run, start it or run
                one again; pause, resume, resize, retry, re-run chunks or stop it; send a Lake cache and clean up Stream Routes; look at search
                jobs and their results, run a quick search, cancel a job; read the app&apos;s logs and health, and sum up what happened while you
                were away; size and create a Lakehouse engine; and create or change schedules and settings. He knows which page you are on. Every
                change is a card you approve first, and he cannot delete anything.
              </Text>
              {awaySince && (
                <RecommendedAction leadingIcon={Lightbulb} onClick={() => void send(`What happened since ${new Date(awaySince).toISOString()} (my last visit, ${fmtAgo(awaySince)})? Summarize what finished, failed or is waiting on me.`)}>
                  {`What happened since your last visit (${fmtAgo(awaySince)})?`}
                </RecommendedAction>
              )}
              {STARTERS.map((s) => (
                <RecommendedAction key={s.label} leadingIcon={Lightbulb} onClick={() => void send(s.prompt)}>
                  {s.label}
                </RecommendedAction>
              ))}
            </div>
          )}
          {turns.map((t, i) => {
            switch (t.kind) {
              case 'user':
                return <Bubble key={i} side="end">{t.text}</Bubble>;
              case 'assistant':
                return t.text ? <ReplyText key={i} text={t.text} /> : null;
              case 'tool':
                return (
                  <div key={i} className="stack-xs">
                    <Text variant="body-sm-normal" color={t.outcome.status === 'error' ? 'warning' : 'subtle'}>{toolLabel(t.call, t.outcome)}</Text>
                    {linkRow(t.links)}
                  </div>
                );
              case 'error':
                return <Alert key={i} appearance="warning" layout="inline" title="Chunker couldn't go on">{t.text}</Alert>;
              case 'approval': {
                const title = titleOf(t.approval.name);
                const heading = { pending: `Approve: ${title}`, running: `Running: ${title}`, approved: `Done: ${title}`, declined: `Not done: ${title}`, failed: `Didn't work: ${title}` }[t.state];
                return (
                  <div key={i} className="stack-sm">
                    <GeneratedObject leadingIcon={Plus} title={heading} description={t.approval.summary[0]} />
                    {t.approval.summary.length > 1 && (
                      <ul className="tight-list">
                        {t.approval.summary.slice(1).map((l) => <li key={l}><Text variant="body-sm-normal">{l}</Text></li>)}
                      </ul>
                    )}
                    {t.error && <Text variant="body-sm-normal" color="warning">{t.error}</Text>}
                    {(t.state === 'pending' || t.state === 'running') && (
                      <div className="row-tight">
                        <Button size="sm" variant="primary" pending={t.state === 'running'} disabled={!!busy && t.state !== 'running'} onClick={() => void decide(i, true)}>Approve</Button>
                        <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void decide(i, false)}>Decline</Button>
                        {t.approval.name === 'start_run' && <Button size="sm" variant="tertiary" disabled={!!busy} onClick={() => void openInNewRun(t.approval)}>Open in New run</Button>}
                      </div>
                    )}
                    {t.state !== 'pending' && t.state !== 'running' && linkRow(t.links)}
                  </div>
                );
              }
            }
          })}
          {busy && <Text color="subtle">{busy}</Text>}
        </Conversation>
      </div>
    </Drawer>
  );
}
