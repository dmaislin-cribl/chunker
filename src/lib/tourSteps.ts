// The Tour (1.3.115) walks the real screens: each step opens its page, points at one thing on it
// (a `data-tour` target, or a menu item by its text), and says in a sentence or two what it is for.
// In preview mode it fills in a Stream Replay run in New run and opens the made-up run's page; with
// real data it skips the run page (there may be no run) and never touches a draft.
import type { ChunkPose } from '../components/ChunkMascot';

export interface TourStep {
  id: string;
  title: string;
  /** One or two short paragraphs. */
  body: string[];
  pose: ChunkPose;
  /** Page to open first (the step waits for its target there). */
  route?: string;
  /** `data-tour` value of the element to point at. No target (or not found) = a centered card. */
  target?: string;
  /** Or a menu item, found by its visible text. */
  menuItem?: string;
  /** Preview mode only: pick this New run goal, or show this wizard step (0-2), on arrival. */
  goal?: string;
  wizardStep?: number;
  /** Only in preview mode, or only with real data. */
  when?: 'preview' | 'real';
  /** Shows every Chunk pose with its meaning. */
  legend?: boolean;
}

/** The made-up run preview mode seeds (shared/preview.ts). */
export const TOUR_PREVIEW_RUN = '/runs/preview_flow_run';

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome', title: 'Welcome to Chunker', pose: 'hello',
    body: [
      'Chunker searches or copies a long time range as many small pieces, called chunks, so nothing hits a limit and nothing is missed or copied twice.',
      'This tour shows you around on the real screens. It takes about a minute; Esc ends it, and Tour in the menu opens it again.',
    ],
  },
  {
    id: 'menu', title: 'Everything is in the menu', pose: 'hello', target: 'menu',
    body: ['Runs shows what is going on, New run starts one, and Schedules, Continuous Copy, Benchmarks, Datasets, Jobs and logs, Stream map, Visualizations, Arcade and Cleanup are here too. Help is at the bottom.'],
  },
  {
    id: 'goals', title: 'Start from a goal', pose: 'hello', route: '/runs/new', target: 'goals',
    body: ['Pick what you want to do. A goal chooses where the data goes for you, and you can change anything afterwards.'],
  },
  {
    id: 'steps', title: 'Three steps, always on screen', pose: 'running', route: '/runs/new', target: 'steps', goal: 'replay', wizardStep: 0,
    body: [
      'Sources, Processing and Destinations: the same three as the run\'s diagram. They stay pinned at the top, and a step is ticked only once it is complete.',
    ],
  },
  {
    id: 'sources', title: 'Step 1 of 3: Sources', pose: 'running', route: '/runs/new', target: 'step-head', wizardStep: 0,
    body: ['Each step opens by saying what it decides. Here we picked Stream Replay: the Sources step chooses the Worker Group, the Collector that reads your S3 bucket or Lake dataset, and the time range.', 'Each section has its own Easy | Expert switch at its top right. Easy shows what most runs need; Expert adds every control, and the app remembers your choice per section.'],
  },
  {
    id: 'preview', title: 'See the run before it starts', pose: 'running', route: '/runs/new', target: 'preview', wizardStep: 0,
    body: ['The diagram draws your run as you fill it in. Steps you haven\'t reached yet are dashed; click any box to go to its step.'],
  },
  {
    id: 'processing', title: 'Step 2 of 3: Processing', pose: 'running', route: '/runs/new', target: 'step-head', wizardStep: 1,
    body: ['How the work is split: one Collector run (or search) per chunk of time, how many at once, and how the app checks that every event arrived. Chosen so far, under the title, shows the earlier steps with Change.'],
  },
  {
    id: 'destinations', title: 'Step 3 of 3: Destinations', pose: 'running', route: '/runs/new', target: 'step-head', wizardStep: 2,
    body: ['Where the events go and who hears about it. Then the review lists every choice, each with Change, above Start run.'],
  },
  {
    id: 'where', title: 'You always know where you are', pose: 'done', route: '/runs/new', target: 'wizard-bar', wizardStep: 1,
    body: ['The bar at the bottom says which step you are on. If Next can\'t go on yet, the step shows why at its top and puts you on the field to fix.'],
  },
  {
    id: 'run', title: 'Following a run', pose: 'running', route: TOUR_PREVIEW_RUN, target: 'run-status', when: 'preview',
    body: ['Run status says what is happening and what to do next, with its button. Runs keep going on Cribl when you close the browser.'],
  },
  {
    id: 'run-tabs', title: 'Every detail in a tab', pose: 'done', route: TOUR_PREVIEW_RUN, target: 'run-tabs', when: 'preview',
    body: ['Chunks, Activity, Validation, Flow and more. While a run goes, Controls at the top holds Pause, Resume, Stop and its pace; once it ends, Run status offers Retry for anything left.'],
  },
  {
    id: 'run-flow', title: 'The live diagram', pose: 'running', route: TOUR_PREVIEW_RUN, target: 'run-flow', when: 'preview',
    body: ['Running chunks pulse and each destination fills as data arrives. Click a step to open its tab.'],
  },
  {
    id: 'runs', title: 'Your runs', pose: 'done', route: '/', when: 'real',
    body: ['The Runs page shows what is running, what needs you, and what is ready to send. Open a run for its status, its chunks and a live diagram; click a step in the diagram to open its details.'],
  },
  {
    id: 'ask', title: 'Ask Chunker', pose: 'hello', menuItem: 'Ask Chunker',
    body: ['Say what you want in plain words, such as "replay last week\'s CloudTrail through Stream". Chunker asks one question at a time, then starts the run once you approve, or opens New run filled in for you to check.'],
  },
  {
    id: 'chunk', title: 'Meet Chunk', pose: 'hello', legend: true,
    body: ['Chunk shows the state of a chunk or a run wherever you see one: the chunk table, the timeline, the diagram and page titles.'],
  },
  {
    id: 'help', title: 'Help is always close', pose: 'done', menuItem: 'Help',
    body: ['Point at any ? for a short tip, and Help explains every setting. Preview mode, in the menu, lets you try everything with made-up data.'],
  },
];

/** The steps for this session. */
export function tourStepsFor(preview: boolean): TourStep[] {
  return TOUR_STEPS.filter((s) => !s.when || s.when === (preview ? 'preview' : 'real'));
}

/** Where to put the card beside a target: right, left, below, above, or centered when none fits. */
export function cardPlacement(t: { top: number; left: number; width: number; height: number } | undefined, view: { width: number; height: number }, card: { width: number; height: number }, gap = 16): { top: number; left: number; side: 'right' | 'left' | 'below' | 'above' | 'center' } {
  const clampTop = (y: number) => Math.max(gap, Math.min(y, view.height - card.height - gap));
  const clampLeft = (x: number) => Math.max(gap, Math.min(x, view.width - card.width - gap));
  if (!t) return { top: clampTop((view.height - card.height) / 2), left: clampLeft((view.width - card.width) / 2), side: 'center' };
  const right = t.left + t.width + gap;
  if (right + card.width + gap <= view.width) return { top: clampTop(t.top), left: right, side: 'right' };
  if (t.left - gap - card.width >= gap) return { top: clampTop(t.top), left: t.left - gap - card.width, side: 'left' };
  if (t.top + t.height + gap + card.height + gap <= view.height) return { top: t.top + t.height + gap, left: clampLeft(t.left), side: 'below' };
  if (t.top - gap - card.height >= gap) return { top: t.top - gap - card.height, left: clampLeft(t.left), side: 'above' };
  // A big target (a whole panel): sit over its bottom-right corner, inside the window.
  return { top: clampTop(view.height - card.height - gap), left: clampLeft(view.width - card.width - gap), side: 'center' };
}
