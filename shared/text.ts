// Small text helpers shared by the app, the engine and Chunker's tools (1.3.108: one copy of each,
// where several files had their own).

/** The message of anything thrown: an Error's message, or the value as text. */
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** "1 chunk", "1,024 chunks"; `many` for irregular plurals ("searches"). */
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
