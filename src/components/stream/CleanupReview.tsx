import { Alert, Button, Modal, Spinner, Text, Toast } from '@capra/core';
import { useEffect, useState } from 'react';
import { KIND_FILE, cleanupGroup, cleanupGuard, objLabel, type CleanupResult, type ObjItem } from '../../../shared/stream/streamObjects';
import { shortFiles } from '../../../shared/stream/streamRouting';
import { api, store } from '../../lib/clients';
import { currentUser } from '../../lib/env';
import { errMsg } from '../../../shared/text';

interface Props {
  items: ObjItem[];
  /** Active runs' objects ("group/kind/id" → runs), as the page read them. */
  activeUse: Map<string, Array<{ id: string; name: string }>>;
  onClose: (changed: boolean) => void;
}

interface GroupCheck { group: string; items: ObjItem[]; hold?: string; error?: string }

/**
 * Review, then remove: per Worker Group, exactly which objects go, which files are committed (only
 * the app's), and the one deploy. A group with someone else's change in the way is shown on hold and
 * left out; nothing is written there.
 */
export default function CleanupReview({ items, activeUse, onClose }: Props) {
  const [checks, setChecks] = useState<GroupCheck[]>();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<CleanupResult[]>();

  useEffect(() => {
    const groups = [...new Set(items.map((i) => i.group))].sort();
    void Promise.all(groups.map(async (group): Promise<GroupCheck> => {
      const its = items.filter((i) => i.group === group);
      try {
        const g = await cleanupGuard(api, group, [...new Set(its.map((i) => i.kind))]);
        return { group, items: its, hold: g.hold };
      } catch (e) {
        return { group, items: its, error: errMsg(e) };
      }
    })).then(setChecks);
  }, [items]);

  const ready = (checks ?? []).filter((c) => !c.hold && !c.error);
  const count = ready.reduce((n, c) => n + c.items.filter((i) => !i.blocked).length, 0);

  const go = async () => {
    setBusy(true);
    const by = (await currentUser()) ?? 'user';
    const out: CleanupResult[] = [];
    for (const c of ready) {
      const holder = `ui:${Date.now()}`;
      out.push(await cleanupGroup(api, c.group, c.items.filter((i) => !i.blocked), activeUse, {
        kv: store.kv, by, now: () => Date.now(),
        lock: async (name, ttl) => ((await store.acquireLease(name, holder, ttl)) ? () => store.releaseLease(name, holder) : undefined),
      }));
    }
    setResults(out);
    setBusy(false);
    const removed = out.reduce((n, r) => n + r.removed.length, 0);
    if (removed) Toast.success(`Removed ${removed} ${removed === 1 ? 'object' : 'objects'}${out.some((r) => r.deployed) ? ', committed only the app\'s files and deployed' : ''}.`);
  };

  return (
    <Modal
      isOpen
      size="lg"
      title={results ? 'Cleanup done' : `Remove ${items.length} ${items.length === 1 ? 'object' : 'objects'} from Stream`}
      onIsOpenChange={(v) => { if (!v) onClose(!!results); }}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={() => onClose(!!results)}>{results ? 'Close' : 'Cancel'}</Button>
          {!results && <Button variant="primary" appearance="danger" pending={busy} disabled={!checks || !count} onClick={() => void go()}>{`Remove ${count}, commit and deploy`}</Button>}
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        {!results && (
          <Text variant="body-sm-normal">
            For each Worker Group the app removes these objects, commits only the files they live in, and deploys that one commit. Other uncommitted work in the group stays as it is. A removed Collector, ruleset or Destination can be put back for 7 days, on Removed.
          </Text>
        )}
        {!checks && <Spinner title="Checking each Worker Group's uncommitted and undeployed changes" />}
        {!results && checks?.map((c) => (
          <div key={c.group} className="panel stack-sm">
            <Text variant="body-md-semibold">{`Worker Group ${c.group}`}</Text>
            <ul className="stream-steps">
              {c.items.map((i) => (
                <li key={`${i.kind}/${i.id}`}>
                  <Text variant="body-sm-normal">{`${objLabel(i)} (${KIND_FILE[i.kind]})${i.blocked ? `: left as it is. ${i.blocked}` : ''}${i.edited ? ': changed in Stream since the app saved it; it is removed with those changes' : ''}`}</Text>
                </li>
              ))}
            </ul>
            {c.hold ? (
              <Alert appearance="warning" layout="inline" title="On hold: nothing is written in this group">{c.hold}</Alert>
            ) : c.error ? (
              <Alert appearance="danger" layout="inline" title="Could not check this group">{c.error}</Alert>
            ) : (
              <Text variant="body-sm-normal" color="subtle">{`Commits only ${[...new Set(c.items.filter((i) => !i.blocked).map((i) => KIND_FILE[i.kind]))].join(', ') || 'nothing'}, then one deploy of ${c.group}.`}</Text>
            )}
          </div>
        ))}
        {results?.map((r) => (
          <Alert key={r.group} appearance={r.error ? 'danger' : r.hold ? 'warning' : 'success'} layout="inline" title={`Worker Group ${r.group}`}>
            {[
              r.removed.length ? `Removed ${r.removed.map(objLabel).join(', ')}.` : '',
              r.files?.length ? `Committed only ${shortFiles(r.files, r.group)} (${r.commit?.slice(0, 7)})${r.deployed ? ' and deployed it' : ''}.` : '',
              r.leftAlone?.length ? `Left ${r.leftAlone.length} other uncommitted ${r.leftAlone.length === 1 ? 'file' : 'files'} as ${r.leftAlone.length === 1 ? 'it was' : 'they were'}.` : '',
              ...r.skipped.map((s) => `${objLabel(s)} was left: ${s.why}`),
              r.hold ? `On hold: ${r.hold}` : '',
              r.error ? `Error: ${r.error}` : '',
            ].filter(Boolean).join(' ')}
          </Alert>
        ))}
      </div>
    </Modal>
  );
}
