import { Text } from '@capra/core';
import type { FlowStepId } from '../../../shared/app/flowModel';

/** A section heading on the one-page form, numbered and coloured like the wizard's steps. */
export default function FormSection({ n, step, title, text }: { n: number; step: FlowStepId; title: string; text: string }) {
  return (
    <div className="form-section-head">
      <span className={`flow-steps-n wizard-n fs-${step}`} aria-hidden="true">{n}</span>
      <div className="stack-xs">
        <h2 className="form-section-title"><Text variant="heading-sm">{title}</Text></h2>
        <Text variant="body-sm-normal" color="subtle">{text}</Text>
      </div>
    </div>
  );
}
