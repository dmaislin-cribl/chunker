// 1.3.143: a comment on one test's results: shown under the test in the report and every export, with
// Add, Edit and Remove. Without onSave (the sample report) it only shows what is written.
import { Button, Text, TextArea } from '@capra/core';
import { Paragraphs, useTextDraft } from './textDraft';
import { MAX_TEST_NOTE, noteByline, type BenchNote } from '../../../shared/bench/benchmark';

export default function TestComment({ title, comment, onSave }: { title: string; comment?: BenchNote; onSave?: (text: string) => Promise<boolean> }) {
  const { draft, setDraft, busy, save, cancel, remove } = useTextDraft(onSave);
  if (draft !== undefined) {
    return (
      <div className="stack-xs" data-bench-test-comment-edit>
        <TextArea label={`Comment on ${title}`} helperText="What you make of these results: it shows under this test in the report and every export." autoSize={{ minRows: 2, maxRows: 10 }} maxLength={MAX_TEST_NOTE} value={draft} onChange={setDraft} />
        <div className="row-tight">
          <Button variant="primary" size="sm" pending={busy} onClick={() => void save(draft)}>Save comment</Button>
          <Button variant="secondary" size="sm" disabled={busy} onClick={cancel}>Cancel</Button>
          {comment && <Button variant="tertiary" size="sm" disabled={busy} onClick={() => void remove()}>Remove it</Button>}
        </div>
      </div>
    );
  }
  if (!comment) return onSave ? <div data-bench-test-comment><Button variant="tertiary" size="sm" onClick={() => setDraft('')}>Add a comment</Button></div> : null;
  return (
    <div className="bench-comment stack-xs" data-bench-test-comment>
      <div className="row-between">
        <Text variant="body-sm-semibold">Comment</Text>
        {onSave && <Button variant="tertiary" size="sm" onClick={() => setDraft(comment.text)}>Edit comment</Button>}
      </div>
      <Paragraphs text={comment.text} variant="body-sm-normal" />
      <Text variant="body-sm-normal" color="subtle">{noteByline(comment)}</Text>
    </div>
  );
}
