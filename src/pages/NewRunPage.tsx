
// 1.3.134: the page is split. newRun/useNewRun.tsx holds the state and logic; newRun/sources.tsx,
// processing.tsx, destinations.tsx and wizard.tsx build its sections from one View, in this order.

import { useNewRun } from './newRun/useNewRun';
import type { View } from './newRun/view';
import { rangePickerSection, searchBodySection, collectSourcePanelSection, searchPanelSection, historyPanelSection, eventTimePanelSection, eventTimeSourceSection } from './newRun/sources';
import { timeASection, historyTimePanelSection, runControlsSection, timeBSection, verifyBasicSection, verifyMoreSection, pacingBodySection, limitsBodySection, howItRunsSectionSection, limitsSectionSection, validateSectionSection, easyChunksSection, rangeLineSection, chunksSectionSection, processingSectionsSection } from './newRun/processing';
import { safeguardsSection, deliveryPanelSection, targetPanelSection, tagsPanelSection, alertPanelSection } from './newRun/destinations';
import { wizardStepperSection, wizardBodySection, wizardNavSection, pageSection } from './newRun/wizard';
export type { NewRunState } from '../lib/templates';

export default function NewRunPage() {
  const v = { ...useNewRun() } as View;
  v.safeguards = safeguardsSection(v);
  v.rangePicker = rangePickerSection(v);
  v.searchBody = searchBodySection(v);
  v.collectSourcePanel = collectSourcePanelSection(v);
  v.searchPanel = searchPanelSection(v);
  v.timeA = timeASection(v);
  v.historyPanel = historyPanelSection(v);
  v.historyTimePanel = historyTimePanelSection(v);
  v.runControls = runControlsSection(v);
  v.timeB = timeBSection(v);
  v.deliveryPanel = deliveryPanelSection(v);
  v.targetPanel = targetPanelSection(v);
  v.eventTimePanel = eventTimePanelSection(v);
  v.tagsPanel = tagsPanelSection(v);
  v.alertPanel = alertPanelSection(v);
  v.verifyBasic = verifyBasicSection(v);
  v.verifyMore = verifyMoreSection(v);
  v.pacingBody = pacingBodySection(v);
  v.limitsBody = limitsBodySection(v);
  v.wizardStepper = wizardStepperSection(v);
  v.howItRunsSection = howItRunsSectionSection(v);
  v.limitsSection = limitsSectionSection(v);
  v.validateSection = validateSectionSection(v);
  v.easyChunks = easyChunksSection(v);
  v.rangeLine = rangeLineSection(v);
  v.chunksSection = chunksSectionSection(v);
  v.processingSections = processingSectionsSection(v);
  v.eventTimeSource = eventTimeSourceSection(v);
  v.wizardBody = wizardBodySection(v);
  v.wizardNav = wizardNavSection(v);
  return pageSection(v);
}
