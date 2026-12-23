// 1.3.146: what the benchmark's editable texts share (the executive summary, SummaryEditor; a test's
// comment, TestComment): a draft that is open or not, Save that closes it only when the save worked,
// Cancel, and Remove (saving ''). Shown text keeps the writer's paragraphs.
import { Text } from '@capra/core';
import { useState } from 'react';

export function useTextDraft(onSave?: (text: string) => Promise<boolean>) {
  /** The text being edited; undefined while closed. */
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async (text: string) => {
    if (!onSave) return;
    setBusy(true);
    try {
      if (await onSave(text)) setDraft(undefined);
    } finally {
      setBusy(false);
    }
  };
  return { draft, setDraft, editing: draft !== undefined, busy, save, cancel: () => setDraft(undefined), remove: () => save('') };
}

/** One Text per paragraph the writer typed (blank lines and single line breaks both start one). */
export function Paragraphs({ text, variant }: { text: string; variant?: 'body-sm-normal' }) {
  return <>{text.split(/\n+/).map((x, i) => <Text key={i} variant={variant}>{x}</Text>)}</>;
}
