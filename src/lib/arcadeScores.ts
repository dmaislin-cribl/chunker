// 1.3.130: reads and writes the Arcade's high-score tables (shared/arcade/arcadeScores.ts) in the app's KV store.
import { addScore, initialsFrom, scoresKey, tidy, type HighScore, type ScoreGame } from '../../shared/arcade/arcadeScores';
import { store } from './clients';
import { quiet } from '../../shared/app/bestEffort';

export async function readScores(game: ScoreGame): Promise<HighScore[]> {
  return tidy(await store.kv.get<unknown>(scoresKey(game)).catch(quiet('arcadeScores')));
}

/** Reads the table again just before writing, so a score saved meanwhile by someone else stays. */
export async function saveScore(game: ScoreGame, entry: HighScore): Promise<{ list: HighScore[]; rank: number }> {
  const out = addScore(await readScores(game), entry);
  await store.kv.put(scoresKey(game), out.list);
  return out;
}

let mine: Promise<string> | undefined;
/** The signed-in user's initials, to fill the box. */
export function myInitials(): Promise<string> {
  mine ??= (window.getCriblUser?.() ?? Promise.resolve(undefined))
    .then((u) => (u?.firstName && u.lastName ? initialsFrom(`${u.firstName} ${u.lastName}`) : initialsFrom(u?.username ?? u?.email)))
    .catch(quiet('arcadeScores', ''));
  return mine;
}
