// 1.3.153 Dataset settings: the form for a Cribl Search dataset's record, built from the field model in
// shared/sources/datasetConfig.ts (fieldModel). Each section is a panel; each field is a Capra *Field
// with its label, helper text (or the problem, in danger) and tooltip. Easy hides the Expert-only fields
// and lists any that aren't at their default (Kept from Expert); fields Cribl refuses to change are
// read-only. The version itself is the parent's (switching converts the whole record: toVersion).
import { Button, Checkbox, IconButton, NumberField, SelectField, Text, TextArea, TextField, type Key } from '@capra/core';
import { ArrowDown, ArrowUp, Plus, Trash } from '@capra/icons';
import { useEffect, useState } from 'react';
import {
  fieldModel, getPath, PARTITION_SCHEMES, setPath, SPLUNK_JOURNAL_DATATYPE, SPLUNK_JOURNAL_GLOB, STORAGE_CLASSES, typeOf, versionOf,
  type ConfigField, type ConfigProblem, type Rec, type SearchVersion,
} from '../../../shared/sources/datasetConfig';
import HelpTip, { HelpHeading } from '../HelpTip';
import { KeptFromExpert } from '../newrun/SectionHead';
import type { Mode } from '../../lib/mode';

export interface ConfigFormProps {
  config: Rec;
  onChange: (next: Rec) => void;
  mode: Mode;
  problems: ConfigProblem[];
  /** Search v2 datatype ids (the Filters table) and v1 Event Breaker ruleset ids (Datatypes). */
  datatypes: string[];
  rulesets: string[];
  /** The Search version field: switching is the parent's (it converts the record). Read-only when left out. */
  onVersion?: (v: SearchVersion) => void;
  /** Shown beside the read-only version (Easy): Duplicate as the other version. */
  versionAction?: React.ReactNode;
  /** Fields that are fixed here (Duplicate's id is its own field). */
  hide?: string[];
}

const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const asText = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.join(', ') : JSON.stringify(v));
const label = (f: ConfigField) => f.title;

/** The field's own value, or its default when the record doesn't have it. */
const valueOf = (rec: Rec, f: ConfigField) => {
  const v = getPath(rec, f.key);
  return v === undefined ? f.default : v;
};

const shownByIf = (f: ConfigField, level: Rec) => !f.showIf || (level[f.showIf.key] ?? (f.showIf.key === 'autoDetectRegion' ? true : undefined)) === f.showIf.is;

/** Expert fields set to something other than their default, for Easy's Kept from Expert line. */
function keptLines(fields: ConfigField[], rec: Rec): string[] {
  return fields.filter((f) => f.expert).flatMap((f) => {
    const v = getPath(rec, f.key);
    if (v === undefined || v === '' || JSON.stringify(v) === JSON.stringify(f.default)) return [];
    if (f.kind === 'boolean') return v ? [f.title] : [];
    return [`${f.title} ${asText(v).slice(0, 60)}`];
  });
}

export default function DatasetConfigForm(p: ConfigFormProps) {
  const type = typeOf(p.config);
  const version = versionOf(p.config);
  const sections = fieldModel(type, version);
  const set = (key: string, v: unknown) => p.onChange(setPath(p.config, key, v));
  const problem = (key: string) => p.problems.filter((x) => x.key === key).map((x) => x.text).join(' ') || undefined;
  return (
    <div className="stack-md" data-config-form>
      {sections.map((s) => {
        const fields = s.fields.filter((f) => !p.hide?.includes(f.key) && (p.mode === 'expert' || !f.expert));
        if (!fields.length) return null;
        return (
          <section key={s.id} className="panel stack-md" data-config-section={s.id} aria-label={s.title}>
            <HelpHeading as="h3" help={s.help ?? `The dataset's ${s.title.toLowerCase()} settings, as Cribl Search names them.`}>{s.title}</HelpHeading>
            <div className="config-grid">
              {fields.map((f) => (
                f.key === 'searchVersion'
                  ? <VersionField key={f.key} f={f} value={version} mode={p.mode} onVersion={p.onVersion} action={p.versionAction} />
                  : shownByIf(f, p.config) && (
                    <FieldControl key={f.key} f={f} at={f.key} value={valueOf(p.config, f)} level={p.config} type={type}
                      set={set} problem={problem} problems={p.problems} mode={p.mode} datatypes={p.datatypes} rulesets={p.rulesets} />
                  )
              ))}
            </div>
            {p.mode === 'easy' && <KeptFromExpert lines={keptLines(s.fields, p.config)} />}
          </section>
        );
      })}
    </div>
  );
}

function VersionField({ f, value, mode, onVersion, action }: { f: ConfigField; value?: SearchVersion; mode: Mode; onVersion?: (v: SearchVersion) => void; action?: React.ReactNode }) {
  const items = (f.options ?? []).map((o) => ({ id: o.value, label: o.label }));
  if (mode === 'expert' && onVersion) {
    return (
      <div className="config-wide" data-config-version>
        <SelectField label={f.title} labelTooltip={f.help} items={items} value={value ?? 'v1'}
          helperText="Core Search never switches an existing dataset. The app can: its settings are converted and the old ones kept for Put back."
          onChange={(k: Key | null) => k && k !== value && onVersion(String(k) as SearchVersion)} />
      </div>
    );
  }
  return (
    <div className="config-wide row" data-config-version>
      <div className="grow">
        <ReadOnlyValue label={f.title} tip={f.help} value={items.find((i) => i.id === value)?.label ?? value ?? ''}
          help="Fixed when the dataset was made, as in Core Search. Switch it in place in Expert." />
      </div>
      {action}
    </div>
  );
}

interface ControlProps {
  f: ConfigField;
  /** The field's full key from the record (`paths.0.bucket`), for its problems. */
  at: string;
  value: unknown;
  /** The object the field sits in (showIf reads it). */
  level: Rec;
  type: string;
  set: (key: string, v: unknown) => void;
  problem: (key: string) => string | undefined;
  problems: ConfigProblem[];
  mode: Mode;
  datatypes: string[];
  rulesets: string[];
}

function FieldControl(c: ControlProps) {
  const { f, at, value, set } = c;
  const err = c.problem(at);
  const help = err ?? (f.help && f.help.length <= 120 ? f.help : undefined);
  const tip = f.help && f.help.length > 120 ? f.help : undefined;
  const common = {
    label: label(f),
    ...(tip ? { labelTooltip: tip } : {}),
    ...(help ? { helperText: help } : {}),
    ...(err ? { appearance: 'danger' as const } : {}),
    ...(f.required ? { required: true } : {}),
  };
  const ro = f.readOnly || (f.expertEdit && c.mode !== 'expert');
  if (ro) {
    return <div className={f.kind === 'textarea' ? 'config-wide' : undefined}><ReadOnlyValue label={f.title} tip={tip} value={asText(value) || '—'} help={help} /></div>;
  }
  switch (f.kind) {
    case 'text':
      return (
        <div className={f.templated ? 'config-wide' : undefined}>
          <TextField {...common} value={asText(value)}
            onChange={(v: string) => set(at, v === '' && !f.required ? undefined : v)} />
        </div>
      );
    case 'textarea':
      return <div className="config-wide"><TextArea {...common} autoSize={{ minRows: 2, maxRows: 6 }} value={asText(value)} onChange={(v: string) => set(at, v)} /></div>;
    case 'number':
      return (
        <div>
          <NumberField {...common} {...(f.min !== undefined ? { min: f.min } : {})} {...(f.max !== undefined ? { max: f.max } : {})}
            value={typeof value === 'number' ? value : Number(value ?? f.default ?? 0)}
            onChange={(v: number) => set(at, Number.isFinite(v) ? v : undefined)} />
        </div>
      );
    case 'boolean':
      return (
        <div className="config-check">
          <Checkbox checked={value === true} onChange={(e) => set(at, e.target.checked)}>{f.title}</Checkbox>
          {help && <Text variant="body-sm-normal" color={err ? 'attention' : 'subtle'}>{help}</Text>}
        </div>
      );
    case 'enum': {
      const isDatatype = f.key === 'dataTypeId';
      const opts = isDatatype
        ? [...new Set([...c.datatypes, ...(typeof value === 'string' && value ? [value] : [])])].map((d) => ({ id: d, label: d }))
        : (f.key === 'partitioningScheme' ? PARTITION_SCHEMES : f.options ?? []).map((o) => ({ id: o.value, label: o.label }));
      return (
        <div>
          <SelectField {...common} canSearch={opts.length > 8} items={opts} value={typeof value === 'string' ? value : null}
            onChange={(k: Key | null) => k !== null && set(at, String(k))} />
        </div>
      );
    }
    case 'multi':
      if (f.key === 'breakerRulesets') return <RulesetList {...common} value={Array.isArray(value) ? value.map(String) : []} all={c.rulesets} onChange={(v) => set(at, v)} />;
      return <StorageClasses {...common} type={c.type} options={f.options} value={Array.isArray(value) ? value.map(String) : []} onChange={(v) => set(at, v)} />;
    case 'list':
      return <ListEditor {...c} />;
    case 'json':
      return <JsonField {...common} value={value} onChange={(v) => set(at, v)} />;
    default:
      return null;
  }
}

/**
 * A setting that can't be changed here, shown as its label and value. Capra's read-only TextField
 * draws the value at about 1.6:1 contrast (axe fails it), so the value is plain text instead.
 */
function ReadOnlyValue({ label: name, value, help, tip }: { label: string; value: string; help?: string; tip?: string }) {
  return (
    <div className="stack-xs" data-read-only={name}>
      <div className="row-tight">
        <Text variant="body-sm-semibold">{name}</Text>
        {tip && <HelpTip label={name} text={tip} />}
      </div>
      <Text variant="body-md-normal">{value}</Text>
      {help && <Text variant="body-sm-normal" color="subtle">{help}</Text>}
    </div>
  );
}

type Common = { label: string; labelTooltip?: string; helperText?: string; appearance?: 'danger'; required?: boolean };

/** Storage classes: the type's allowed list, at least one. */
export function StorageClasses(p: Common & { type: string; options?: ConfigField['options']; value: string[]; onChange: (v: string[]) => void }) {
  const items = (p.options ?? STORAGE_CLASSES[p.type] ?? []).map((o) => ({ id: o.value, label: o.label }));
  const { type: _t, options: _o, value, onChange, ...field } = p;
  return (
    <div className="config-wide" data-storage-classes>
      <SelectField {...field} selectionMode="multiple" showSelectAllButton={false} items={items} value={value}
        onChange={(keys: Set<Key>) => onChange([...keys].map(String))} />
    </div>
  );
}

/** v1 Datatypes: Event Breaker rulesets in the order Cribl tries them. */
function RulesetList(p: Common & { value: string[]; all: string[]; onChange: (v: string[]) => void }) {
  const [add, setAdd] = useState<string | null>(null);
  const left = p.all.filter((r) => !p.value.includes(r));
  const move = (i: number, d: -1 | 1) => {
    const next = [...p.value];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    p.onChange(next);
  };
  return (
    <div className="config-wide stack-xs" data-rulesets>
      <Text variant="body-sm-semibold">{p.label}{p.required ? ' *' : ''}</Text>
      {p.helperText && <Text variant="body-sm-normal" color={p.appearance === 'danger' ? 'attention' : 'subtle'}>{p.helperText}</Text>}
      <ol className="config-order">
        {p.value.map((r, i) => (
          <li key={r} className="row-tight">
            <span className="grow"><Text variant="body-sm-normal">{r}</Text></span>
            <IconButton icon={ArrowUp} size="sm" variant="tertiary" aria-label={`Move ${r} up`} disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon={ArrowDown} size="sm" variant="tertiary" aria-label={`Move ${r} down`} disabled={i === p.value.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon={Trash} size="sm" variant="tertiary" aria-label={`Remove ${r}`} onClick={() => p.onChange(p.value.filter((x) => x !== r))} />
          </li>
        ))}
        {!p.value.length && <li><Text variant="body-sm-normal" color="subtle">None: Cribl Search uses its default ruleset.</Text></li>}
      </ol>
      <div className="row">
        <div className="grow">
          <SelectField label="Add a ruleset" canSearch items={left.map((r) => ({ id: r, label: r }))} value={add} placeholder={left.length ? 'Choose a ruleset' : 'Every ruleset is listed'}
            onChange={(k: Key | null) => setAdd(k === null ? null : String(k))} />
        </div>
        <Button size="sm" leadingIcon={Plus} disabled={!add} onClick={() => { if (add) p.onChange([...p.value, add]); setAdd(null); }}>Add</Button>
      </div>
    </div>
  );
}

/** A JSON value (the executor): edited as text, set when it parses. */
function JsonField(p: Common & { value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(() => (p.value === undefined ? '' : JSON.stringify(p.value, null, 2)));
  const [bad, setBad] = useState<string>();
  useEffect(() => {
    setText(p.value === undefined ? '' : JSON.stringify(p.value, null, 2));
    // Only when the value changes from outside (a reset or a version switch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(p.value)]);
  const { value: _v, onChange, ...field } = p;
  return (
    <div className="config-wide">
      <TextArea {...field} {...(bad ? { helperText: bad, appearance: 'danger' as const } : {})} autoSize={{ minRows: 2, maxRows: 8 }} value={text}
        onChange={(t: string) => {
          setText(t);
          if (!t.trim()) { setBad(undefined); onChange(undefined); return; }
          try { onChange(JSON.parse(t)); setBad(undefined); } catch (e) { setBad(`Not valid JSON: ${(e as Error).message}`); }
        }} />
    </div>
  );
}

/** Paths, More paths, Filters, Buckets: a list of items, each with its own fields. */
function ListEditor(c: ControlProps) {
  const { f, at, set } = c;
  const items = (Array.isArray(c.value) ? c.value : []).map((x) => (isObj(x) ? x : {}));
  const fields = f.item ?? [];
  const err = c.problem(at);
  const blank = (): Rec => Object.fromEntries(fields.filter((x) => x.default !== undefined || x.kind === 'list').map((x) => [x.key, x.kind === 'list' ? [Object.fromEntries((x.item ?? []).map((y) => [y.key, y.default]))] : x.default]));
  const update = (i: number, key: string, v: unknown) => {
    let item = setPath(items[i] ?? {}, key, v);
    // Splunk DDSS and SmartStore read journal files: set the filter Core sets for them.
    if (key === 'partitioningScheme' && (v === 'ddss' || v === 'smart_store') && Array.isArray(item.filters)) {
      item = { ...item, filters: [{ filter: SPLUNK_JOURNAL_GLOB, dataTypeId: SPLUNK_JOURNAL_DATATYPE }] };
    }
    set(at, items.map((x, j) => (j === i ? item : x)));
  };
  const isFilters = f.key === 'filters';
  const canAdd = !f.max || items.length < f.max;
  const name = f.itemName ?? 'item';
  return (
    <div className="config-wide stack-sm" data-config-list={f.key}>
      {f.max !== 1 && (
        <div className="row-between">
          <Text variant="body-md-semibold">{f.title}</Text>
          {canAdd && (
            <Button size="sm" variant="secondary" leadingIcon={Plus}
              onClick={() => set(at, isFilters ? [...items.slice(0, -1), blank(), ...items.slice(-1)] : [...items, blank()])}>
              {`Add a ${name}`}
            </Button>
          )}
        </div>
      )}
      {f.help && f.max !== 1 && <Text variant="body-sm-normal" color="subtle">{f.help}</Text>}
      {err && <Text variant="body-sm-normal" color="attention">{err}</Text>}
      {!items.length && <Text variant="body-sm-normal" color="subtle">{`No ${name}s.`}</Text>}
      {items.map((item, i) => (
        <div key={i} className={isFilters ? 'config-row' : 'config-item stack-sm'} data-config-item={`${f.key}.${i}`}>
          {!isFilters && f.max !== 1 && (
            <div className="row-between">
              <Text variant="body-sm-semibold">{`${name[0]!.toUpperCase()}${name.slice(1)} ${i + 1}`}</Text>
              <IconButton icon={Trash} size="sm" variant="tertiary" aria-label={`Remove ${name} ${i + 1}`} onClick={() => set(at, items.filter((_, j) => j !== i))} />
            </div>
          )}
          <div className={isFilters ? 'config-row-fields' : 'config-grid'}>
            {fields.filter((x) => (c.mode === 'expert' || !x.expert) && shownByIf(x, item)).map((x) => (
              <FieldControl key={x.key} {...c} f={{ ...x, title: isFilters ? `${x.title} ${i + 1}` : x.title }} at={`${at}.${i}.${x.key}`}
                value={item[x.key] === undefined ? x.default : item[x.key]} level={item}
                set={(key, v) => update(i, key.slice(`${at}.${i}.`.length), v)} />
            ))}
          </div>
          {isFilters && (
            <IconButton icon={Trash} size="sm" variant="tertiary" aria-label={`Remove filter ${i + 1}`} disabled={items.length === 1} onClick={() => set(at, items.filter((_, j) => j !== i))} />
          )}
        </div>
      ))}
    </div>
  );
}
