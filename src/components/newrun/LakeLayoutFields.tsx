import { Radio, RadioGroup, Text } from '@capra/core';
import type { LakeFormat } from '../../../shared/types';

interface Props {
  format: LakeFormat | undefined;
  setFormat: (f: LakeFormat) => void;
  name?: string;
}

/**
 * Format of a new Lake dataset; JSON unless the user picks Parquet (1.3.69; Parquet before). Time partitions (to the hour) are
 * automatic. Lake Partitions on other fields are left out on purpose: many distinct values make
 * Stream Workers keep many files open, which slows writing.
 */
export default function LakeLayoutFields({ format, setFormat, name = 'lake-format' }: Props) {
  return (
    <div className="stack-sm">
      <Text variant="body-sm-semibold">Format</Text>
      <RadioGroup name={name} aria-label="Format" layout="horizontal" value={format ?? 'json'} onChange={(e) => setFormat(e.target.value as LakeFormat)}>
        <Radio value="json">JSON</Radio>
        <Radio value="parquet">Parquet</Radio>
      </RadioGroup>
      <Text variant="body-xs-normal" color="subtle">Cribl Lake files events by _time down to the hour (%Y/%m/%d/%H) automatically.</Text>
    </div>
  );
}
