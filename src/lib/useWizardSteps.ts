// 1.3.146: the one step flow for the app's wizards (New run, New benchmark). Every step change lands the
// same way (src/lib/stepFlow.ts): the step's header just below the pinned header, focus on it, and the
// live region says where you are. Going forward stops at the first step that still has problems, marks
// it tried, shows why inside the step ([data-step-problems]) and focuses the first thing to fix.
import { useEffect, useRef, useState } from 'react';
import { announce, firstProblem, focusQuietly, revealAtTop, stepAnnouncement } from './stepFlow';

export interface WizardStepsOptions {
  /** One title per step, in order. */
  titles: readonly string[];
  /** The step to open at (clamped). */
  initial?: number;
  /** Step k still has something to fill in, so Next can't pass it. */
  blocked: (k: number) => boolean;
  /** How many problems step k has, for the announcement (at least 1 is said when blocked). */
  problemCount?: (k: number) => number;
}

export function useWizardSteps(o: WizardStepsOptions) {
  const count = o.titles.length;
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, Math.round(i)));
  const [step, setStep] = useState(() => clamp(o.initial ?? 0));
  // The furthest step reached: previews draw later steps as not chosen yet.
  const [reached, setReached] = useState(0);
  useEffect(() => setReached((r) => Math.max(r, step)), [step]);
  /** Next was pressed on this step while it still had problems: show them as errors there. */
  const [tried, setTried] = useState<number>();
  /** Wraps the step's body: where the first problem is looked for. */
  const top = useRef<HTMLDivElement>(null);
  /** The step's own header: where every step change lands. */
  const head = useRef<HTMLDivElement>(null);
  const opts = useRef(o);
  opts.current = o;

  const place = (problem: boolean) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const p = problem ? firstProblem(top.current) : undefined;
    if (p) {
      // Show why (the step's list) with the field under it when both fit; else the field itself.
      const list = top.current?.querySelector('[data-step-problems]');
      const fits = list && p.getBoundingClientRect().bottom - list.getBoundingClientRect().top < window.innerHeight - 260;
      revealAtTop(fits ? list : p, 16);
      focusQuietly(p);
      return;
    }
    revealAtTop(head.current);
    focusQuietly(head.current);
  }));

  /** Moves to step i: back always, forward only past steps that are filled in properly. */
  const goStep = (i: number) => {
    const { titles, blocked, problemCount } = opts.current;
    if (i > step) {
      const stuck = Array.from({ length: i - step }, (_, k) => step + k).find((k) => blocked(k));
      if (stuck !== undefined) {
        setStep(stuck);
        setTried(stuck);
        announce(stepAnnouncement(stuck, titles.length, titles[stuck]!, Math.max(1, problemCount?.(stuck) ?? 1)));
        place(true);
        return;
      }
    }
    const to = clamp(i);
    setStep(to);
    announce(stepAnnouncement(to, titles.length, titles[to]!));
    place(false);
  };

  return { step, setStep, reached, tried, setTried, top, head, goStep, place };
}
