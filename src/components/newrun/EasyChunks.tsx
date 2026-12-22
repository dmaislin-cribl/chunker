// Easy mode's Chunks section: what the app chose and why, with nothing to set. Expert shows every chunk
// control instead (NewRunPage timeA/timeB). 1.3.117: the section's own header (SectionHead) holds the
// heading and the switch; How it runs is a section of its own.
import { Button, Pill, Text } from '@capra/core';
import type { ChunkExplanation } from '../../../shared/run/chunkExplain';
import { WithHelp } from '../HelpTip';

interface Props {
  explanation: ChunkExplanation;
  /** Measuring the data right now. */
  measuring: boolean;
  /** One line on how the run goes, when How it runs isn't shown as its own section. */
  howItRuns?: string;
  /** A copied run (Run again, a template, a schedule) keeps its own chunks: say so instead of recommending. */
  kept?: string;
  onExpert: () => void;
}

export default function EasyChunks({ explanation, measuring, howItRuns, kept, onExpert }: Props) {
  return (
    <div className="stack-md">
      <Text variant="body-md-semibold">{kept ?? (measuring ? 'Measuring your data to choose the chunks…' : explanation.headline)}</Text>
      {howItRuns && <Text variant="body-sm-normal" color="subtle">{howItRuns}</Text>}
      {!kept && !measuring && (
        <div className="stack-sm">
          <Text variant="body-sm-semibold">How the app chose this</Text>
          <ExplainSteps explanation={explanation} />
        </div>
      )}
      <div className="row-tight">
        <WithHelp label="Expert" help="Expert shows every chunk setting: Safer, Balanced or Faster, sizing by time or by events per search, the order and the options table. The switch beside Chunks does the same, and Easy brings this back; nothing you set is lost.">
          <Button size="sm" variant="secondary" onClick={onExpert}>Change the chunks (Expert)</Button>
        </WithHelp>
      </div>
    </div>
  );
}

/** The numbered reasons behind the chunk size; the one that set it is marked. */
export function ExplainSteps({ explanation }: { explanation: ChunkExplanation }) {
  return (
    <ol className="explain-steps">
      {explanation.steps.map((s) => (
        <li key={s.title}>
          <div className="row-tight">
            <Text variant="body-sm-semibold">{s.title}</Text>
            {s.decided && <Pill variant="muted" appearance="info">Set the size</Pill>}
          </div>
          <Text variant="body-sm-normal">{s.text}</Text>
        </li>
      ))}
    </ol>
  );
}
