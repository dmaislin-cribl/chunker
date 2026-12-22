// 1.3.134 Run ownership (the user chose "record who started it", not role-based locks): every run keeps who
// started it (`Run.createdBy`: the Cribl username, or `schedule "X"` / `copy "X"` for runs a schedule or a
// Continuous Copy started). Nothing is refused: before Stop, Pause, Force stop, Retry or Delete on a run
// someone else started, the confirmation says whose it is.

export type OwnerKind = 'person' | 'schedule' | 'copy' | 'unknown';

/** Who started a run, in words: "alex", "schedule \"Nightly\"", or "someone (not recorded)". */
export function startedByText(createdBy: string | undefined): string {
  return createdBy?.trim() || 'someone (not recorded)';
}

export function ownerKind(createdBy: string | undefined): OwnerKind {
  const by = createdBy?.trim();
  if (!by) return 'unknown';
  if (/^schedule "/.test(by)) return 'schedule';
  if (/^copy "/.test(by)) return 'copy';
  return 'person';
}

/** The signed-in user started it (case-insensitive). Unknown on either side is never "mine". */
export function isMine(createdBy: string | undefined, me: string | undefined): boolean {
  return !!createdBy && !!me && createdBy.trim().toLowerCase() === me.trim().toLowerCase();
}

/**
 * The line a confirmation adds when the run isn't the signed-in user's ('' when it is, or when nobody
 * is recorded on a run from before ownership was shown). `verb` is the action, e.g. "Stopping it".
 */
export function othersRunNote(createdBy: string | undefined, me: string | undefined, verb: string): string {
  const kind = ownerKind(createdBy);
  if (kind === 'unknown' || isMine(createdBy, me)) return '';
  const by = createdBy!.trim();
  if (kind === 'person') return `${by} started this run, not you. ${verb} changes their work: check with them first if you can.`;
  return `This run was started by ${by}. ${verb} doesn't change the ${kind}; its next run starts as usual.`;
}

/** For bulk actions: how many of the runs someone else started, by whom ('' when all are yours or unknown). */
export function othersRunsNote(owners: Array<string | undefined>, me: string | undefined, verb: string): string {
  if (owners.length === 1) return othersRunNote(owners[0], me, verb);
  const counts = new Map<string, number>();
  for (const by of owners) if (ownerKind(by) !== 'unknown' && !isMine(by, me)) counts.set(by!.trim(), (counts.get(by!.trim()) ?? 0) + 1);
  if (!counts.size) return '';
  const n = [...counts.values()].reduce((a, b) => a + b, 0);
  const who = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([b, k]) => `${b} (${k})`).join(', ');
  return `${n} of these ${owners.length} runs ${n === 1 ? 'was' : 'were'} started by someone else: ${who}${counts.size > 5 ? ', and others' : ''}. ${verb} changes their work.`;
}
