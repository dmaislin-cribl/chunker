// Posts RunConfig.stageMessages System Messages, once per stage (shared/alerts/stageMessages.ts).
import { alertCovers, currentStage, stageMessage } from '../alerts/stageMessages.js';
import type { Run } from '../types.js';
import { floodText } from '../alerts/flood.js';
import { type EngineDeps, errMessage, log } from './core.js';
import { quiet } from '../app/bestEffort.js';

export async function postStageMessage(run: Run, deps: EngineDeps): Promise<void> {
  if (!run.config.stageMessages) return;
  const stage = currentStage(run);
  if (!stage || run.stageMessages?.includes(stage)) return;
  run.stageMessages = [...(run.stageMessages ?? []), stage];
  if (alertCovers(run, stage)) return;
  const now = deps.now();
  // 1.3.134: stage messages take a slot of the workspace's alert flood gate too (shared/alerts/flood.ts).
  if (deps.floodGate && !(await deps.floodGate(now).catch(quiet('engine/stages', false)))) {
    if (!run.log.some((l) => l.message.startsWith('Stage System Messages held back'))) log(run, now, 'info', `Stage System Messages held back: ${floodText()}. The run carries on.`);
    return;
  }
  try {
    await deps.api.postSystemMessage(stageMessage(run, stage, now));
  } catch (e) {
    // Say it once; later stages still try.
    if (!run.log.some((l) => l.message.startsWith('Could not post a System Message'))) log(run, now, 'warn', `Could not post a System Message for this stage: ${errMessage(e)}.`);
  }
}
