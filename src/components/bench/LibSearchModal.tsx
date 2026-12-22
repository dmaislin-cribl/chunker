// 1.3.128: add or change a search in the Search library (shared/bench/benchLibrary.ts). Used by the library
// page and by New benchmark's Edit a copy (a built-in search as the starting text, `basedOn`).
import { Alert, Button, Checkbox, Modal, Text, TextArea, TextField } from '@capra/core';
import { useMemo, useState } from 'react';
import { LIB_TOKENS, fillLibQuery, validateLibSearch, type BenchFields, type BuiltinTestId, type LibSearch } from '../../../shared/bench/benchmark';
import { libIdFor } from '../../../shared/bench/benchLibrary';
import { errMsg } from '../../../shared/text';
import { benchLibrary } from '../../lib/benchmarks';
import { currentUser } from '../../lib/env';
import { quiet } from '../../../shared/app/bestEffort';

export interface LibDraft {
  title: string;
  what?: string;
  query: string;
  compare?: boolean;
  basedOn?: BuiltinTestId;
}

interface Props {
  /** A search to change; left out: a new one from `draft`. */
  editing?: LibSearch;
  draft?: LibDraft;
  /** Ids already in the library (a new search gets one of its own). */
  taken: string[];
  /** To show what the search becomes: a dataset and the benchmark's fields. */
  preview?: { datasetId: string; fields: BenchFields; n: number; seconds: number };
  onClose: () => void;
  onSaved: (s: LibSearch) => void;
}

export default function LibSearchModal({ editing, draft, taken, preview, onClose, onSaved }: Props) {
  const start = editing ?? draft;
  const [title, setTitle] = useState(start?.title ?? '');
  const [what, setWhat] = useState(start?.what ?? '');
  const [query, setQuery] = useState(start?.query ?? '{{dataset}} | summarize Count=count()');
  const [compare, setCompare] = useState(!!start?.compare);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const id = editing?.id ?? libIdFor(title || 'search', taken);
  const problems = validateLibSearch({ id, title, query });
  const shown = useMemo(() => {
    if (!preview || problems.length) return undefined;
    try {
      return { q: fillLibQuery(query, { dataset: preview.datasetId, stored: 'flat', fields: preview.fields, n: preview.n, seconds: preview.seconds }) };
    } catch (e) {
      return { error: errMsg(e) };
    }
  }, [preview, query, problems.length]);

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const now = Date.now();
      const by = await currentUser().catch(quiet('LibSearchModal'));
      const s: LibSearch = {
        id, title: title.trim(), ...(what.trim() ? { what: what.trim() } : {}), query: query.trim(), ...(compare ? { compare: true } : {}),
        ...((editing?.basedOn ?? draft?.basedOn) ? { basedOn: editing?.basedOn ?? draft?.basedOn } : {}),
        createdAt: editing?.createdAt ?? now, ...((editing?.createdBy ?? by) ? { createdBy: editing?.createdBy ?? by } : {}), updatedAt: now,
      };
      await benchLibrary.save(s);
      onSaved(s);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen size="lg" title={editing ? `Change ${editing.title}` : draft?.basedOn ? 'Edit a copy of this search' : 'New search'} onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void save()} pending={busy} disabled={problems.length > 0}>{editing ? 'Save changes' : 'Save to the library'}</Button></Modal.FooterActions>}>
      <div className="stack-md">
        {draft?.basedOn && <Text variant="body-sm-normal" color="subtle">{'Your copy runs as written on every dataset; the built-in search stays as it is. New benchmark offers your copy in its place.'}</Text>}
        <TextField label="Title" required value={title} onChange={setTitle} placeholder="Failed console logins by user" />
        <TextArea label="What it shows (one sentence, for the report)" autoSize={{ minRows: 1, maxRows: 3 }} value={what} onChange={setWhat} />
        <div className="bench-lib-editor"><TextArea label="Search (KQL)" required autoSize={{ minRows: 3, maxRows: 10 }} value={query} onChange={setQuery} /></div>
        <Checkbox checked={compare} onChange={(e) => setCompare(e.target.checked)}>Check the answers agree across datasets that store the data the same way</Checkbox>
        <details className="stack-xs">
          <summary><Text as="span" variant="body-sm-semibold">Tokens you can use</Text></summary>
          <ul className="plain-list">
            {LIB_TOKENS.map((t) => <li key={t.token}><Text variant="body-sm-normal"><span className="mono">{t.token}</span>{` ${t.means}`}</Text></li>)}
          </ul>
        </details>
        {problems.length > 0 && <Alert appearance="warning" layout="inline" title="Before you save">{problems.join(' ')}</Alert>}
        {shown?.q && <div className="stack-xs"><Text variant="body-sm-semibold">{`On ${preview!.datasetId} it runs:`}</Text><pre className="mono trial-query">{shown.q}</pre></div>}
        {shown?.error && <Alert appearance="info" layout="inline" title="Not runnable here yet">{shown.error}</Alert>}
        {error && <Alert appearance="danger" layout="inline" title="Could not save">{error}</Alert>}
      </div>
    </Modal>
  );
}
