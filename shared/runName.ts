// The run name New run fills in until you type your own: <what it does>_<YYYYMMDDHHmm>, local time.

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYYMMDDHHmm in the browser's local time (202612101530). */
export function runNameStamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** Letters, digits and underscores only, at most `max` characters (60). */
export function runNameBase(text: string, max = 60): string {
  return text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, max).replace(/_+$/, '') || 'Search_Splitter';
}

/** At most this many dataset names go in the name; the rest are "and_N_more". */
const NAMED_DATASETS = 3;

/**
 * What the run does and what it reads: the goal's title, then the datasets chosen (up to three, then
 * "and_N_more"), e.g. Backfill_to_Stream_firewall_logs. Either alone when there is only one;
 * Search_Splitter when there is neither.
 */
export function defaultRunBase(goalTitle: string | undefined, datasets: readonly string[]): string {
  const named = datasets.filter((d) => d.trim()).slice(0, NAMED_DATASETS);
  const more = datasets.length - named.length;
  const what = [...named, ...(more > 0 ? [`and ${more} more`] : [])].join(' ');
  return runNameBase([goalTitle ?? '', what].filter(Boolean).join(' '), 90);
}

export function defaultRunName(base: string, d: Date): string {
  return `${base}_${runNameStamp(d)}`;
}
