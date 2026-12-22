// 1.3.130: the Arcade's high-score tables. Pure. One table per game in the app's KV store
// (`arcade/scores/<game>`), shared by everyone who uses the app, like an arcade cabinet: the ten best
// scores with three-letter initials, the level reached, when, and whether it was on a pretend run.
export type ScoreGame = 'chunkalicious' | 'bricks' | 'chunkman' | 'chunkeroids' | 'chunkaga' | 'replay';

export interface HighScore {
  initials: string;
  score: number;
  level: number;
  /** Epoch ms. */
  at: number;
  /** The run's name (a pretend run says so). */
  run?: string;
  pretend?: boolean;
}

export const TOP_N = 10;
export const INITIALS_LEN = 3;

export const scoresKey = (game: ScoreGame) => `arcade/scores/${game}`;

/** Initials as an arcade takes them: letters and digits, upper case, at most three. */
export function cleanInitials(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, INITIALS_LEN);
}

/** Initials from a name ("Ada Lovelace" → "AL", "ada.lovelace@x" → "AL", "grace" → "GRA"). */
export function initialsFrom(name?: string): string {
  if (!name) return '';
  const words = name.split('@')[0]!.split(/[\s._-]+/).filter(Boolean);
  const out = words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '');
  return cleanInitials(out);
}

/** Best first; a tie keeps the earlier score above. Bad entries are dropped. */
export function tidy(list: unknown): HighScore[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((x): x is HighScore => !!x && typeof x === 'object' && typeof (x as HighScore).score === 'number' && Number.isFinite((x as HighScore).score) && typeof (x as HighScore).initials === 'string')
    .map((x) => ({ ...x, initials: cleanInitials(x.initials) || '???' }))
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, TOP_N);
}

/** Would this score make the table? */
export function qualifies(list: HighScore[], score: number): boolean {
  if (!(score > 0)) return false;
  const t = tidy(list);
  return t.length < TOP_N || score > t[t.length - 1]!.score;
}

/** The table with the new score in it, and its place (1-based; 0 when it didn't make it). */
export function addScore(list: HighScore[], entry: HighScore): { list: HighScore[]; rank: number } {
  const e = { ...entry, initials: cleanInitials(entry.initials) || '???' };
  const next = tidy([...tidy(list), e]);
  const rank = next.indexOf(next.find((x) => x.at === e.at && x.score === e.score && x.initials === e.initials)!) + 1;
  return { list: next, rank };
}
