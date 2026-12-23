// Small text helpers shared by the app, the engine and Chunker's tools (1.3.108: one copy of each,
// where several files had their own).

/** The message of anything thrown: an Error's message, or the value as text. */
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** "1 chunk", "1,024 chunks"; `many` for irregular plurals ("searches"). */
/** 1.3.134: a count with thousands separators, the same on every machine ('en-US'); '—' when unknown. The UI's fmtNum uses the browser's locale. */
export function numText(n: number | undefined): string {
  return n === undefined ? '—' : n.toLocaleString('en-US');
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** Bytes as KB, MB, GB, TB (powers of 1,024, as Cribl shows them): 512 B, 1.5 KB, 120 MB. */
export function fmtBytes(n: number): string {
  if (n < 1024) return `${Math.round(n)} B`;
  const u = ['KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

/**
 * 1.3.134: the one duration formatter. Styles: `short` "1h 5m" / "4m 2s" / "9s" (tables), `units`
 * "45 s" / "12 min" / "2.5 h" (reports), `words` "1 second" / "12 minutes" / "3.5 hours" / "4 days"
 * (explanations), `precise` "250 ms" / "1.25 s" / "2 min 5 s" (benchmark timings).
 */
export type DurationStyle = 'short' | 'units' | 'words' | 'precise';
export function durationText(ms: number | undefined, style: DurationStyle = 'short'): string {
  if (ms === undefined || (style === 'short' && ms < 0)) return '—';
  if (style === 'precise') {
    if (ms < 1000) return `${Math.round(ms)} ms`;
    // 1.3.152: round first, so 59,990 ms isn't "60.0 s" and 119,600 ms isn't "1 min 60 s".
    if (ms < 9_995) return `${(ms / 1000).toFixed(2)} s`;
    if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)} min ${s % 60} s`;
  }
  if (style === 'words') {
    const seconds = ms / 1000;
    if (seconds < 90) { const v = Math.max(1, Math.round(seconds)); return `${v} ${v === 1 ? 'second' : 'seconds'}`; }
    if (seconds < 5400) return `${Math.round(seconds / 60)} minutes`;
    if (seconds < 172_800) return `${(seconds / 3600).toFixed(seconds < 36_000 ? 1 : 0).replace(/\.0$/, '')} hours`;
    return `${Math.round(seconds / 86_400)} days`;
  }
  const s = Math.round(ms / 1000);
  if (style === 'units') {
    if (s < 90) return `${s} s`;
    const m = Math.round(s / 60);
    return m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}
