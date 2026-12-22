import { Breadcrumb, Breadcrumbs, Button, ButtonLink, Card, Checkbox, PageHeader, Text, Toast } from '@capra/core';
import { Copilot, EyeOutlined, Lightbulb, Plus } from '@capra/icons';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import FlowDemo from '../components/flow/FlowDemo';
import ChunkMascot, { PageCrumbs } from '../components/ChunkMascot';
import { lazy, Suspense } from 'react';

const ChunkGameModal = lazy(() => import('../components/game/ChunkGameModal'));
import { useTour } from '../components/Tour';
import { askStartPreview } from '../components/PreviewMode';
import { previewOn } from '../lib/preview';
import { store } from '../lib/clients';
import { WELCOME_LEAD, WELCOME_STEPS, WELCOME_TITLE, WELCOME_WHY } from '../lib/welcome';
import { currentUserKey } from '../lib/env';
import { startRedirect, type UserPrefs } from '../../shared/store';
import { quiet, noteQuiet } from '../../shared/app/bestEffort';

/** The user's preferences. Throws if they can't be read, so nothing overwrites prefs it never saw. */
async function readPrefs(): Promise<{ user: string; prefs: UserPrefs }> {
  const user = await currentUserKey();
  return { user, prefs: await store.userPrefs(user) };
}

/** One decision per app load: later navigations (and React Router's changing navigate) never redirect. */
let decided = false;

/**
 * Where the app opens (shared/store.ts startRedirect): the welcome page at every start until the user
 * chooses Don't show again (or unticks "Show this page when the app starts"), then New run. Saved per Cribl user in the KV store (prefs/<user>), never in the browser. Decided once
 * per app load, only when it opened on its default page, and only if the user is still there when the
 * preferences arrive, so it never pulls anyone away from where they went.
 */
export function useWelcomeOnStart() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const startPath = useRef(pathname);
  const current = useRef(pathname);
  current.current = pathname;
  const nav = useRef(navigate);
  nav.current = navigate;
  useEffect(() => {
    if (decided) return;
    decided = true;
    if (startPath.current !== '/') return;
    const go = (prefs?: UserPrefs) => {
      const to = startRedirect(prefs, startPath.current, current.current);
      if (to) nav.current(to, { replace: true });
    };
    // Can't read the preference: treat the user as returning and open New run.
    void readPrefs().then(({ prefs }) => go(prefs), () => go(undefined));
  }, []);
}

export default function WelcomePage({ onAsk }: { onAsk: () => void }) {
  const { open: openTour } = useTour();
  const [atStart, setAtStart] = useState<boolean | undefined>(undefined);
  const [game, setGame] = useState(false);

  // Remember the page was seen; the box shows whether it opens at start (until Don't show again).
  useEffect(() => {
    let live = true;
    void readPrefs()
      .then(async ({ user, prefs }) => {
        if (live) setAtStart(prefs.welcomeAtStart !== false);
        if (!prefs.welcomeSeen) await store.saveUserPrefs(user, { ...prefs, welcomeSeen: true });
      })
      .catch(quiet('WelcomePage')); // unreadable: leave the choice disabled rather than guess
    return () => {
      live = false;
    };
  }, []);

  const navigate = useNavigate();
  /** Saves "Show this page when the app starts". Never writes over preferences it couldn't read. */
  const save = async (v: boolean): Promise<boolean> => {
    try {
      const { user, prefs } = await readPrefs();
      await store.saveUserPrefs(user, { ...prefs, welcomeSeen: true, welcomeAtStart: v });
      return true;
    } catch (quietErr) {
      noteQuiet('WelcomePage', quietErr);
      return false;
    }
  };
  const toggle = async (v: boolean) => {
    const was = atStart;
    setAtStart(v);
    if (!(await save(v))) {
      setAtStart(was);
      Toast.error('Could not save that choice. Try again in a moment.');
    }
  };
  /** Don't show again: from now on the app starts on New run. */
  const hide = async () => {
    setAtStart(false);
    if (!(await save(false))) {
      setAtStart(true);
      Toast.error('Could not save that choice. Try again in a moment.');
      return;
    }
    Toast.success('Chunker now starts on New run. Open Welcome any time from the menu.');
    navigate('/runs/new');
  };

  /** Show at startup (1.3.80): the same spot as Don't show again, once that was chosen. */
  const show = async () => {
    setAtStart(true);
    if (!(await save(true))) {
      setAtStart(false);
      Toast.error('Could not save that choice. Try again in a moment.');
      return;
    }
    Toast.success('Chunker now opens on Welcome when it starts.');
  };

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Welcome</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={atStart === undefined ? undefined : atStart
          ? <Button variant="secondary" onClick={() => void hide()}>Don&apos;t show again</Button>
          : <Button variant="secondary" onClick={() => void show()}>Show at startup</Button>}
      />
      <div className="content">
        <section className="span-12 welcome-hero" aria-labelledby="welcome-title">
          <div className="stack-md">
            <Text variant="body-sm-semibold" color="subtle">CHUNKER</Text>
            <h1 id="welcome-title" className="welcome-title">{WELCOME_TITLE}</h1>
            <Text FORCE__className="welcome-lead">{WELCOME_LEAD}</Text>
            <div className="row">
              <ButtonLink href="/runs/new" variant="primary" leadingIcon={Plus}>Start a run</ButtonLink>
              <Button variant="secondary" leadingIcon={Copilot} onClick={onAsk}>Ask Chunker how</Button>
              <Button variant="tertiary" leadingIcon={Lightbulb} onClick={openTour}>Take the one-minute tour</Button>
              {!previewOn() && <Button variant="tertiary" leadingIcon={EyeOutlined} onClick={askStartPreview}>Try it in preview mode</Button>}
            </div>
          </div>
          <button type="button" className="welcome-chunk-button welcome-chunk" aria-label="Chunk waves hello. Click to play Chunkalicious" title="Psst… click me" onClick={() => setGame(true)}>
            <ChunkMascot pose="hello" size={150} label="Chunk waves hello" />
          </button>
          {game && <Suspense fallback={null}><ChunkGameModal onClose={() => setGame(false)} /></Suspense>}
        </section>

        <div className="span-12"><Card>
          <Card.Header>
            <Card.Title>How it works: try it</Card.Title>
            <Card.Description>Pick a goal, the same ones New run starts from (including migrating, under development, from Splunk, Exabeam, Grafana, Elastic, Datadog, Databricks, Cortex XSIAM or any API), then datasets, a range and a chunk size, and watch an example run move the data. Click any step to see what it does. Nothing here touches your Cribl data.</Card.Description>
          </Card.Header>
          <Card.Content>
            <div className="stack-lg">
              <FlowDemo controls goals collapseKey="flow:welcome" />
              <ol className="welcome-steps">
                {WELCOME_STEPS.map((s, i) => (
                  <li key={s.title} className="stack-sm">
                    <span className="welcome-step-n" aria-hidden="true">{i + 1}</span>
                    <Text variant="body-md-semibold">{s.title}</Text>
                    <Text variant="body-sm-normal" color="subtle">{s.body}</Text>
                  </li>
                ))}
              </ol>
            </div>
          </Card.Content>
        </Card></div>

        {WELCOME_WHY.map((w) => (
          <div key={w.title} className="span-4 welcome-why"><Card>
            <Card.Header>
              <Card.Title>{w.title}</Card.Title>
            </Card.Header>
            <Card.Content>
              <Text>{w.body}</Text>
            </Card.Content>
          </Card></div>
        ))}

        <div className="span-12 row-between">
          <Checkbox disabled={atStart === undefined} checked={!!atStart} onChange={(e) => void toggle(e.target.checked)}>
            Show this page when the app starts
          </Checkbox>
          <Text variant="body-sm-normal" color="subtle">{atStart === false ? 'The app starts on New run. Tick this to see Welcome at start again, or open it any time from Welcome in the menu.' : 'Untick it, or choose Don\'t show again at the top, to start on New run instead. Open Welcome any time from the menu. Help explains every feature in detail.'}</Text>
        </div>
      </div>
    </>
  );
}
