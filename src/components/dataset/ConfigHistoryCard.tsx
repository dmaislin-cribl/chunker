// 1.3.153 Dataset settings: the earlier settings the app kept before each save (KV dsconfig/<id>/<ms>,
// newest 10 within 90 days), each with what that save changed and Put back. Put back goes through
// the same review as a save; a record the app couldn't keep (it may hold a credential) is listed only.
import { Button, Text } from '@capra/core';
import { Reload } from '@capra/icons';
import type { DatasetConfigVersion } from '../../../shared/sources/datasetConfig';
import { CONFIG_HISTORY_DAYS, CONFIG_HISTORY_KEEP } from '../../../shared/sources/datasetConfig';
import { fmtAgo, fmtStamp } from '../../lib/format';
import { HelpHeading } from '../HelpTip';

const VIA: Record<NonNullable<DatasetConfigVersion['via']>, string> = { save: 'Save', putBack: 'Put back', version: 'Version switch', agent: 'Ask Chunker' };

export type KeptVersion = DatasetConfigVersion & { key: string };

export default function ConfigHistoryCard({ list, onPutBack, disabled }: { list?: KeptVersion[]; onPutBack: (v: KeptVersion) => void; disabled?: boolean }) {
  return (
    <section className="panel stack-md" data-config-history aria-label="Earlier settings">
      <HelpHeading as="h3" help={`Before every save, the app keeps the settings it replaced: the ${CONFIG_HISTORY_KEEP} newest for ${CONFIG_HISTORY_DAYS} days. Put back restores one, after the same review as a save.`}>
        Earlier settings
      </HelpHeading>
      {!list ? <Text variant="body-sm-normal" color="subtle">Reading…</Text> : !list.length ? (
        <Text variant="body-sm-normal" color="subtle">None yet. Each save from this app keeps the settings it replaces here.</Text>
      ) : (
        <ul className="plain-list stack-sm">
          {list.map((v) => (
            <li key={v.key} className="config-item stack-xs" data-config-kept={v.at}>
              <div className="row-between">
                <Text variant="body-sm-semibold">{`${fmtStamp(v.at)} (${fmtAgo(v.at)})${v.by ? ` by ${v.by}` : ''}${v.via ? ` · ${VIA[v.via]}` : ''}`}</Text>
                <Button size="sm" variant="secondary" leadingIcon={Reload} disabled={disabled || !v.record} onClick={() => onPutBack(v)}
                  aria-label={`Put back the settings from ${fmtStamp(v.at)}`}>
                  Put back
                </Button>
              </div>
              <Text variant="body-sm-normal" color="subtle">
                {v.changes.length ? `That save changed: ${v.changes.slice(0, 4).join('; ')}${v.changes.length > 4 ? `; and ${v.changes.length - 4} more` : ''}.` : 'That save changed nothing the app tracks.'}
              </Text>
              {v.notKept && <Text variant="body-sm-normal" color="subtle">{v.notKept}</Text>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
