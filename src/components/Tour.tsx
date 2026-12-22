import { Button, Card, Progress, Text } from '@capra/core';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { previewOn } from '../lib/preview';
import { announce, focusQuietly, pinnedOffset, revealAtTop } from '../lib/stepFlow';
import { cardPlacement, tourStepsFor, type TourStep } from '../lib/tourSteps';
import ChunkMascot, { CHUNK_POSE_LABEL, type ChunkPose } from './ChunkMascot';

export { TOUR_STEPS } from '../lib/tourSteps';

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

interface TourState {
  open: () => void;
}

const TourCtx = createContext<TourState>({ open: () => undefined });

export const useTour = () => useContext(TourCtx);


/** The element a step points at, once it is on the page. */
function findTarget(s: TourStep): HTMLElement | null {
  if (s.target) return document.querySelector<HTMLElement>(`[data-tour="${s.target}"]`);
  if (s.menuItem) {
    const menu = document.querySelector('[data-tour="menu"]');
    const hits = [...(menu?.querySelectorAll<HTMLElement>('a, button, [role="button"], [role="menuitem"]') ?? [])];
    return hits.find((h) => h.textContent?.trim() === s.menuItem) ?? null;
  }
  return null;
}

const inPinned = (el: Element) => !!el.closest('.newrun-pin, .preview-banner-sticky, [data-tour="menu"], .wizard-bar');

/**
 * The tour (1.3.115): a walk on the real screens. Each step opens its page, waits for what it points
 * at, brings it below the pinned header (stepFlow, like New run's steps), dims the rest around it and
 * puts a card beside it: "Step N of M", Back, Next, Skip, Esc. Opens from Take the tour on Welcome,
 * Help and Tour in the menu.
 */
export function TourProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [isOpen, setOpen] = useState(false);
  const [steps, setSteps] = useState<TourStep[]>(() => tourStepsFor(false));
  const [i, setI] = useState(0);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [ready, setReady] = useState(false);
  const [box, setBox] = useState<{ rect?: DOMRect; top: number; left: number }>({ top: 0, left: 0 });
  const card = useRef<HTMLDivElement>(null);
  const preview = useRef(false);

  const open = useCallback(() => {
    preview.current = previewOn();
    setSteps(tourStepsFor(preview.current));
    setI(0);
    setOpen(true);
  }, []);
  const close = useCallback(() => { setOpen(false); setTarget(null); setReady(false); announce('Tour closed.'); }, []);

  const s = steps[Math.min(i, steps.length - 1)];

  // Arrive: open the step's page, do its preview action, wait for its target, place it, focus the card.
  useEffect(() => {
    if (!isOpen || !s) return;
    let stop = false;
    setReady(false);
    if (s.route && pathname !== s.route) { navigate(s.route); return; }
    const t0 = Date.now();
    let acted = false;
    const tick = () => {
      if (stop) return;
      if (!acted && s.route === '/runs/new' && document.querySelector('[data-tour="steps"]')) {
        acted = true;
        if (s.goal && preview.current) {
          const r = document.querySelector<HTMLInputElement>(`input[type="radio"][value="${s.goal}"]`);
          if (r && !r.checked) r.click();
        }
        if (s.wizardStep !== undefined) window.dispatchEvent(new CustomEvent('chunker-tour-step', { detail: s.wizardStep }));
        setTimeout(tick, 250);
        return;
      }
      const el = findTarget(s);
      if (!el && (s.target || s.menuItem) && Date.now() - t0 < 4000) { setTimeout(tick, 100); return; }
      if (el && !inPinned(el)) {
        const r = el.getBoundingClientRect();
        if (r.top < pinnedOffset() || r.top > window.innerHeight * 0.55) revealAtTop(el, 24);
      }
      setTarget(el);
      setReady(true);
      // Again once the page settles: picking a goal or changing step can move focus after we placed it.
      requestAnimationFrame(() => focusQuietly(card.current));
      setTimeout(() => { if (!stop && card.current && !card.current.contains(document.activeElement)) focusQuietly(card.current); }, 600);
      announce(`Tour, step ${i + 1} of ${steps.length}: ${s.title}.`);
    };
    tick();
    return () => { stop = true; };
  }, [isOpen, i, s, pathname, navigate, steps.length]);

  // Follow the target while the page moves (scroll, resize, content loading).
  useLayoutEffect(() => {
    if (!isOpen) return;
    const place = () => {
      const rect = target?.isConnected ? target.getBoundingClientRect() : undefined;
      const c = card.current?.getBoundingClientRect();
      const pos = cardPlacement(rect && rect.height > 0 ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : undefined, { width: window.innerWidth, height: window.innerHeight }, { width: c?.width ?? 400, height: c?.height ?? 260 });
      setBox((b) => (b.rect?.top === rect?.top && b.rect?.left === rect?.left && b.rect?.height === rect?.height && b.top === pos.top && b.left === pos.left ? b : { rect, top: pos.top, left: pos.left }));
    };
    place();
    const id = window.setInterval(place, 150);
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    return () => { window.clearInterval(id); window.removeEventListener('scroll', place); window.removeEventListener('resize', place); };
  }, [isOpen, target, ready]);

  useEffect(() => {
    if (!isOpen) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [isOpen, close]);

  const last = i === steps.length - 1;
  const pad = 6;
  const r = box.rect;

  return (
    <TourCtx.Provider value={{ open }}>
      {children}
      {isOpen && s && (
        <>
          {r && ready ? (
            <div className="tour-spot" aria-hidden="true" style={{ top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 }} />
          ) : (
            <div className="tour-scrim" aria-hidden="true" />
          )}
          <div ref={card} className="tour-card" role="dialog" aria-modal="false" aria-labelledby="tour-title" tabIndex={-1} style={{ top: box.top, left: box.left, visibility: ready ? 'visible' : 'hidden' }}>
            <Card>
              <div className="stack-sm">
                <div className="row-between">
                  <Text variant="body-sm-normal" color="subtle">{`Step ${i + 1} of ${steps.length}`}</Text>
                  <Button size="sm" variant="tertiary" onClick={close}>Skip tour</Button>
                </div>
                <Progress aria-label="Tour progress" value={((i + 1) / steps.length) * 100} />
                <div className="chunk-alert-row">
                  <ChunkMascot key={s.id} pose={s.pose} size={56} clock={s.pose === 'wait' ? '0:10' : undefined} label={i === 0 ? 'Chunk, your guide, waves hello' : CHUNK_POSE_LABEL[s.pose]} />
                  <div className="stack-xs">
                    <Text as="h2" id="tour-title" variant="body-md-semibold">{s.title}</Text>
                    {(s.id === 'sources' && !preview.current ? ['Each step opens by saying what it decides. Sources chooses what to read (a query, datasets, a Collector or another tool) and the time range.', s.body[1] ?? ''].filter(Boolean) : s.body).map((p) => <Text key={p} variant="body-sm-normal">{p}</Text>)}
                  </div>
                </div>
                {s.legend && <ChunkLegend />}
                <div className="row-between">
                  {i > 0 ? <Button size="sm" variant="secondary" onClick={() => setI(i - 1)}>Back</Button> : <span />}
                  {last ? <Button size="sm" variant="primary" onClick={close}>Finish</Button> : <Button size="sm" variant="primary" onClick={() => setI(i + 1)}>Next</Button>}
                </div>
              </div>
            </Card>
          </div>
        </>
      )}
    </TourCtx.Provider>
  );
}
