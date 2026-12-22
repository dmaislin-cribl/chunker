// One call for everything the run page's status line and Billy's get_run say about a run: its stages
// (shared/run/runStages.ts, through the same model the diagram draws), NOW, NEXT, NEEDS YOU and what it
// handled by itself. Pure; tested in tests/runStages.test.ts.

import { flowLabels, modelFromRun } from '../app/flowModel.js';
import { handledForYou, runStatusLine, type HandledItem, type RunStage, type RunStatusLine } from './runStages.js';
import { runStats } from './stats.js';
import type { Run } from '../types.js';

export interface RunOutlook extends RunStatusLine {
  stages: RunStage[];
  handled: HandledItem[];
}

export function runOutlook(run: Run, now: number): RunOutlook {
  const stages = modelFromRun(run, { ...flowLabels(run.config), now }).stages;
  const st = runStats(run, now);
  return { ...runStatusLine(run, stages, now, st.fraction < 1 ? st.etaMs : undefined), stages, handled: handledForYou(run) };
}
