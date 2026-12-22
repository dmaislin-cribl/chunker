// What every New run section gets: the hook's values plus the sections built before it.
import type { ReactNode } from 'react';
import type { NewRun } from './useNewRun';

export type SectionName = 'safeguards' | 'rangePicker' | 'searchBody' | 'collectSourcePanel' | 'searchPanel' | 'timeA' | 'historyPanel' | 'historyTimePanel' | 'runControls' | 'timeB' | 'deliveryPanel' | 'targetPanel' | 'eventTimePanel' | 'tagsPanel' | 'alertPanel' | 'verifyBasic' | 'verifyMore' | 'pacingBody' | 'limitsBody' | 'wizardStepper' | 'howItRunsSection' | 'limitsSection' | 'validateSection' | 'easyChunks' | 'rangeLine' | 'chunksSection' | 'processingSections' | 'eventTimeSource' | 'wizardBody' | 'wizardNav';
export type View = NewRun & Record<SectionName, ReactNode>;
