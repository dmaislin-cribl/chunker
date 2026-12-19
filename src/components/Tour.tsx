import { Button, Modal, Progress, Text } from '@capra/core';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import ChunkMascot, { CHUNK_POSE_LABEL, type ChunkPose } from './ChunkMascot';

interface TourStep {
  title: string;
  body: string[];
  /** Chunk's pose beside the step (1.3.82): every step has one. */
  pose: ChunkPose;
  /** The step that shows every pose with what it means. */
  legend?: boolean;
  /** Page the step describes; "Show me" opens it after the tour closes. */
  to?: string;
}

/** Every pose with what it means (1.3.82): the tour's Meet Chunk step and Help's Chunk's poses. */
export const CHUNK_LEGEND: Array<{ pose: ChunkPose; title: string; text: string }> = [
  { pose: 'hello', title: 'Waving', text: 'Waiting to start, or saying hello: a chunk that hasn\'t started, an empty page, and every page title.' },
  { pose: 'running', title: 'Munching', text: 'Running: the chunk\'s search (or Collector job) is going.' },
  { pose: 'wait', title: 'Stopwatch', text: 'The pause before the next chunk starts, counting down (Starts in 0:07).' },
  { pose: 'sleep', title: 'Asleep', text: 'The run is paused; Chunk sleeps in the chunk Resume picks up at (Paused here).' },
  { pose: 'done', title: 'Arms up', text: 'Done: the chunk finished, or every chunk did and the totals match.' },
  { pose: 'failed', title: 'Sheepish', text: 'Failed or stopped: the chunk needs a retry.' },
];

export function ChunkLegend() {
  return (
    <ul className="chunk-legend">
      {CHUNK_LEGEND.map((l) => (
        <li key={l.pose}>
          <ChunkMascot pose={l.pose} size={56} still clock={l.pose === 'wait' ? '0:07' : undefined} />
          <span className="stack-xs"><Text variant="body-sm-semibold">{l.title}</Text><Text variant="body-sm-normal" color="subtle">{l.text}</Text></span>
        </li>
      ))}
    </ul>
  );
}

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to Chunker',
    pose: 'hello',
    body: [
      'Chunker runs one KQL query over a long time range as many smaller searches, called chunks. Each chunk stays under the row limit, so nothing is cut off, and chunks sit back to back with no gaps or overlaps.',
      'This tour takes about a minute. You can open it again from Tour in the menu, Welcome explains what the app is for, and every page has Help and small ? tips.',
    ],
  },
  {
    title: 'Runs: everything in one place',
    pose: 'done',
    to: '/',
    body: [
      'The Runs page shows what is running, what needs attention, what is ready to send and how many events have moved.',
      'Start from a goal (for example, Stream Replay, Send to Stream or migrate to Lakehouse), or migrate from another tool (Splunk, Exabeam, Datadog, Elastic and more), to open New run with the delivery already chosen; New run explains what that delivery does, why to pick it and what it leaves behind. Select runs to delete them, or open one to follow it.',
    ],
  },
  {
    title: 'New run, step by step',
    pose: 'running',
    to: '/runs/new',
    body: [
      'New run walks through three steps: Sources (where the data comes from), Processing (the chunks, timing and checks) and Destinations (where it goes and who hears about it, then review and start). Once you pick a goal it folds to one line with Change, and so does the delivery it chose. Show diagram, below the step, draws your run with your dates and destinations and plays it as an animation; it fills in as you go (steps you haven\'t reached are dashed, Not chosen yet), and click any box to jump to its step. Start from a goal, or Migrate from another tool, then pick the tool on the next step: Splunk, Exabeam, Grafana, Elastic, Datadog, Databricks, Cortex XSIAM or any API; you connect once and the app sets up the Cribl side. All on one page, at the top right, shows every setting at once.',
      'In the Data step, write the KQL query, or pick one or more datasets and the app sets dataset="…" for you. Pick several to send all their events to the same destination in one run. Open Fields to choose which fields to keep with | project.',
      'Query tips suggest faster syntax with one-click fixes, Ask Chunker writes a query from plain English, and Test query checks the results over the window you pick in Test over: for Cribl datasets all time by default (20 events, 5 shown, Show all for the rest), with when they start and end and Use this time range; when migrating, the run\'s time range. Under the test events, New run checks their size against the dataset\'s datatype (Max Event Bytes) and offers Raise the limit when events are cut or longer than it. Migrating, the Search box\'s Simple tab takes the tool\'s own query, such as Splunk SPL; Advanced shows the KQL built around it. For a Generic HTTP API dataset, the app reads its provider and adds the API\'s time arguments as {{earliest}} and {{latest}} (Undo takes them out): every search fills in its own window.',
    ],
  },
  {
    title: 'Time range and chunks: Easy or Expert',
    pose: 'wait',
    to: '/runs/new',
    body: [
      'Click the time range to pick it the way Cribl Search does (quick selections, relative times, a calendar, or around a time), use a quick range, or paste a range copied in Search. Recommended chunks is on by default: the app measures the data (sampling long ranges, so even a year costs a few small searches) and picks a chunk size where each search takes about 10 minutes and stays clear of the row limit and timeout.',
      'Easy mode, the default, stops there: it shows one line with what it chose and How the app chose this, each limit it checked (the results limit, an API\'s most events per request, the size of a retry, search time), with Set the size on the one that decided.',
      'Expert, at the top right of New run (or in Settings), shows every setting: Safer, Balanced or Faster, a table of smaller and larger sizes (the recommended one is purple), sizing by events per search, parallel searches, retries and limits. Use Smaller chunks, Larger chunks or Use to pick another; Use recommended chunks goes back.',
    ],
  },
  {
    title: 'Delivery: where the events go',
    pose: 'running',
    to: '/runs/new',
    body: [
      'Stream Replay runs no search: each chunk is one Collector run in a Worker Group (a saved Collector, a Cribl Lake dataset, an S3 bucket or an S3 dataset copied from Cribl Search, with a setup guide for the AWS trust and permissions and Check access), sending to one Destination or through the group\'s Routes. For a Lake dataset or bucket the app saves its own Collector (and a ruleset, if you ask it to make one), commits only those files and deploys the group at Start. When someone else\'s changes are pending in those files, or the group has commits not deployed yet, the run waits on hold and carries on by itself once they are committed or deployed in Stream.',
      'Direct to Stream sends each chunk to a Worker Group, and its Route takes them on to Lake, Lakehouse or any other Destination. The Stream capacity card says whether the replay fits the group (its Workers, its last 15 minutes of load) and offers fewer searches at a time when it won\'t; while the run sends, it slows down when Stream backs up so live data keeps flowing. Lake cache saves everything first and sends once you confirm. Export writes to a Lake or Lakehouse (Search) dataset you keep. Search only leaves the results in Cribl Search.',
      'For Stream, Route to Destinations uses a reusable Route by default (one commit and deploy the first time, none after), or a Route just for this run; either sends only the app\'s events, through passthru or a Pipeline you pick, to the Destinations or Cribl Lake datasets you pick. Start lists exactly what changes in each Worker Group. The run holds until its changes are committed and deployed: press Review, commit and deploy on the run page (it shows the exact files and diff and commits only the app\'s files) or do it in Stream. Then it starts by itself. A Route just for this run is taken out when the run ends, and you commit and deploy once more.',
      'Exports and sends keep their results in Cribl Search history (tee=true) by default. New Lake datasets are type v2 unless you choose v1. For big exports a Recommended approach card explains when Direct to Stream would be faster; nothing changes unless you choose it.',
    ],
  },
  {
    title: 'Runs execute on Cribl',
    pose: 'done',
    body: [
      'A server-side engine runs every run on Cribl with the app\'s approved permissions. Close the browser and the run keeps going. You can run several at once; each keeps its own parallel searches at a time.',
      'Because the app starts the searches, Cribl Search History lists them under All History with the user chunker.',
    ],
  },
  {
    title: 'Following a run',
    pose: 'running',
    body: [
      'Run status, at the top, shows the whole run on one screen: one line saying what is happening and what to do next (with its button, such as Deliver when the cache is ready), the progress, events, time and engine, and one tile per stage (Pick the data, Plan the chunks, Run the searches, Validate, Deliver, Notify, plus Stream and the latest activity). Slow steps such as counting the source show a progress bar and the time left. Click a tile for its detail. The timeline and the tab you open come next, so they are on screen without scrolling; How the data is moving, at the bottom, draws the same run as a live diagram, and its Notify box lists each alert target and what it gets. The timeline shows every chunk, so failures stand out. The Chunks tab has each chunk\'s status, events and search job. Results searches what the run wrote, Validation checks coverage and counts, and Activity has the log.',
      'The Chunks tab scrolls inside a window of about 20 rows, with the header kept in view. While a run goes it opens on Running and Waiting; press any pill (Failed, Done, Retried and more) to choose your own, several at once, or All chunks for every one. A running chunk\'s Events cell counts up (N so far, or about N so far with tee off). While a run that waits for each chunk is in its pause (10 seconds by default), the next chunk\'s Status shows Chunk holding a stopwatch counting down to its start.',
      'Controls, at the top of a running or paused run, opens a panel beside the page: Auto or Manual, Pause and Resume, Stop run, parallel searches, pacing, Why this speed and the other searches in Cribl Search. Re-run failed (N), or Re-run failed and skipped (N), runs the chunks that didn\'t finish again while the run goes. A chunk that runs Cribl Search out of memory is split in half by itself.',
      'Run again copies the settings to a new run. If a run is slow, Diagnose slowness in its … menu tells you whether reading or delivering the data is the slow part. If a run still hasn\'t stopped a minute after Stop, Force stop ends it.',
    ],
  },
  {
    title: 'Pause, Stop and where a run picks up',
    pose: 'sleep',
    body: [
      'Pause lets the running searches finish and starts no new ones, so nothing is cut off. Chunk falls asleep in the Paused notice and in the next chunk\'s Status (Paused here) until you choose Resume, on the run page or in the Runs list. Resume starts the next chunk straight away. The notice names the chunk Resume picks up at; Activity and Validation confirm nothing ran twice or was skipped.',
      'Stop cancels running searches part-way. Retry (also in the Runs list) picks an export with event tags up exactly, writing only the events the stopped search missed. For Direct to Stream, untagged exports and Stream Replay it asks first: run the stopped chunks again (some events may arrive twice) or leave them stopped and re-run them from Validation.',
    ],
  },
  {
    title: 'Schedules: runs that start themselves',
    pose: 'wait',
    to: '/schedules',
    body: [
      'In New run, choose Schedule… to start the run later, or repeat it every few hours, days or weeks. Each repeat covers the period that just ended, so the destination gets every event once.',
      'The Schedules page lists them all. Turn one off or on, Edit it, change its run settings with Edit run settings, or delete it; the runs it started stay. Continue from the last good chunk makes the next run cover what a failed run missed.',
    ],
  },
  {
    title: 'Templates, Health and Logs',
    pose: 'done',
    to: '/templates',
    body: [
      'Save as template, in New run or a run\'s … menu, keeps every setting under a name. New run lists them under Start from a template; Manage templates exports and imports them as JSON.',
      'Health shows whether the server-side engine is working, its errors by area, and what each waiting run is waiting for. Jobs and logs has two tabs: Logs shows every search the app started, its errors and its alert notifications, and nothing else.',
    ],
  },
  {
    title: 'Datasets, search jobs and caches',
    pose: 'hello',
    to: '/explore',
    body: [
      'Datasets lists every Search dataset you can read (Cribl\'s own cribl_internal_logs and cribl_lookups are left out): see its fields, build a summary, search it, set up Dataset Intelligence, migrate it to Lakehouse, re-partition a day-partitioned source (such as Amazon Security Lake) by hour, or delete one you made. Delete asks you to type the name (the copy button pastes it in), and a dataset a running or paused run is sending to shows In use and can\'t be deleted until the run stops.',
      'Jobs and logs, Search jobs tab, lists the searches you started in the app. Stream map shows the app\'s Collectors, rulesets, Routes and Lake Destinations in each Worker Group, and removes left-over ones. Cleanup gathers what else the app may leave behind: the Lake datasets it created (with a link to delete each in Datasets), cache datasets, alert searches, and Sources a run turned on.',
    ],
  },
  {
    title: 'Ask Chunker',
    pose: 'hello',
    body: [
      'Ask Chunker, in the menu, is the app\'s assistant (Cribl AI). Ask it about your runs, schedules, templates, datasets and settings, or have it plan, start, pause, resize, retry or schedule a run. It looks things up on its own and changes nothing until you approve its card.',
      'On New run, Ask Chunker beside the query writes KQL from plain English and can suggest the settings for the run. It can be wrong: check its query with Test query.',
    ],
  },
  {
    title: 'Meet Chunk',
    pose: 'hello',
    legend: true,
    body: [
      'Chunk, the app\'s mascot, shows the state of a chunk or a run wherever you see one: in the chunk table, the timeline, the run diagram, the status line and every page title. Help explains each pose too.',
    ],
  },
  {
    title: 'Help is always close',
    pose: 'done',
    to: '/docs',
    body: [
      'Point at any ? to see what an area does. Preview mode, in the menu, lets you try everything with made-up data: nothing runs in Cribl or Splunk. Help, in the menu, explains every feature, setting and permission, with answers to common questions.',
      'Settings holds the defaults for new runs: parallel searches at a time, retries, the row limit, the time zone, the Worker Group and the Lake cache.',
    ],
  },
];

interface TourState {
  open: () => void;
}

const TourCtx = createContext<TourState>({ open: () => undefined });

export const useTour = () => useContext(TourCtx);

/**
 * The one-minute tour. It opens from Take the tour on the welcome page (which is what a user sees the
 * first time they start the app) and from Tour in the menu.
 */
export function TourProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [isOpen, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  const open = useCallback(() => {
    setStep(0);
    setOpen(true);
  }, []);

  const close = useCallback(
    (goTo?: string) => {
      setOpen(false);
      if (goTo) navigate(goTo);
    },
    [navigate],
  );

  const s = TOUR_STEPS[step];
  const last = step === TOUR_STEPS.length - 1;

  return (
    <TourCtx.Provider value={{ open }}>
      {children}
      <Modal
        isOpen={isOpen}
        size="md"
        title={s.title}
        onIsOpenChange={(o) => !o && close()}
        onClose={() => close()}
        footer={
          <Modal.FooterActions>
              {step > 0 ? (
                <Button variant="secondary" onClick={() => setStep(step - 1)}>Back</Button>
              ) : (
                <Button variant="tertiary" onClick={() => close()}>Skip tour</Button>
              )}
              {s.to && <Button variant="secondary" onClick={() => close(s.to)}>Show me</Button>}
              {last ? (
                <Button variant="primary" onClick={() => close()}>Finish</Button>
              ) : (
                <Button variant="primary" onClick={() => setStep(step + 1)}>Next</Button>
              )}
          </Modal.FooterActions>
        }
      >
        <div className="stack-md">
          <Progress aria-label="Tour progress" value={((step + 1) / TOUR_STEPS.length) * 100} />
          <Text variant="body-sm-normal" color="subtle">{`Step ${step + 1} of ${TOUR_STEPS.length}`}</Text>
          <div className="chunk-alert-row">
            <ChunkMascot key={step} pose={s.pose} size={80} clock={s.pose === 'wait' ? '0:10' : undefined} label={step === 0 ? 'Chunk, your guide, waves hello' : CHUNK_POSE_LABEL[s.pose]} />
            <div className="stack-sm">{s.body.map((p) => <Text key={p}>{p}</Text>)}</div>
          </div>
          {s.legend && <ChunkLegend />}
        </div>
      </Modal>
    </TourCtx.Provider>
  );
}
