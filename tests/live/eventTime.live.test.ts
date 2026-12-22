// Live check of each event's own time (1.3.65) against a real Cribl.Cloud workspace: read-only searches.
// Skipped unless LIVE=1 (same variables as cribl.live.test.ts). LIVE_TIME_DATASET (default
// CloudTrail_Expanded) is a dataset whose _time is per file and whose eventTime is ISO 8601 text.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { suggestEventTime, suggestionText } from '../../shared/sources/eventTime.ts';
import { eventTimeCheckQuery, explainEventTimeCheck } from '../../shared/sources/partitions.ts';
import { eventTimeStage } from '../../shared/plan/query.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';
const log = (...a: unknown[]) => console.log('[live]', ...a);

async function connect(): Promise<CriblApi> {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  });
  if (!tok.ok) throw new Error(`OAuth token request failed: HTTP ${tok.status}`);
  const token = (await tok.json()).access_token as string;
  const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const f = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: `Bearer ${token}` } });
  return new CriblApi(f as never, base);
}

describe.skipIf(!live)('live event time', () => {
  it('suggests eventTime, checks it, and the stage sets _time from the text', async () => {
    const api = await connect();
    const query = `dataset="${env.LIVE_TIME_DATASET ?? 'CloudTrail_Expanded'}"`;
    const latest = Math.floor(Date.now() / 1000);
    const earliest = latest - 3 * 86_400;
    const sample = await api.runAndWait(`${query} | limit 1000`, earliest, latest, 1000);
    const s = suggestEventTime(sample.rows);
    log('suggestion', s && suggestionText(s));
    expect(s?.field).toBe('eventTime');

    const et = { field: 'eventTime', unit: 'auto' as const };
    const check = await api.runAndWait(eventTimeCheckQuery(query, et), earliest, earliest + 86_400, 1);
    log('check row', JSON.stringify(check.rows[0]));
    const words = explainEventTimeCheck(check.rows[0], et, earliest, latest);
    log('check says', words.level, words.text);
    expect(Number(check.rows[0]?.parsed)).toBeGreaterThan(0);
    expect(check.rows[0]?.parsed).toBe(check.rows[0]?.with_field);
    expect(words.level).not.toBe('danger');

    // Over all time (1.3.66: the panel reads Test query's window, all time by default), so a range that
    // starts before the data still finds events.
    const now = Math.floor(Date.now() / 1000);
    const allTime = await api.runAndWait(eventTimeCheckQuery(query, et), 0, now, 1);
    const allWords = explainEventTimeCheck(allTime.rows[0], et, 0, now, 'all time');
    log('all-time check says', allWords.level, allWords.text);
    expect(Number(allTime.rows[0]?.parsed)).toBeGreaterThan(0);
    expect(allWords.level).toBe('success');

    // As each chunk runs it: every event's _time equals its eventTime; the source's is kept.
    const stage = eventTimeStage({ ...et, keepSource: true });
    const set = await api.runAndWait(`${query} | limit 2000 | ${stage} | extend want=todouble(todatetime(eventTime)) | summarize events=count(), exact=countif(_time == want), kept=countif(isnotnull(_time_source)), changed=countif(_time != _time_source)`, earliest, latest, 1);
    log('stage', JSON.stringify(set.rows[0]));
    expect(set.rows[0]?.exact).toBe(set.rows[0]?.events);
    expect(set.rows[0]?.kept).toBe(set.rows[0]?.events);

    // A zone for zoneless text moves it; text that names its zone (eventTime ends in Z) is not moved.
    const zoned = eventTimeStage({ ...et, zoneMinutes: -300 });
    const z = await api.runAndWait(`${query} | limit 200 | extend local=strcat(substring(eventTime, 0, 10), " ", substring(eventTime, 11, 19)) | extend orig=_time | ${zoned.replace(/\['eventTime'\]/g, "['local']")} | extend a=_time | extend _time=orig | ${zoned} | extend b=_time | extend want=todouble(todatetime(eventTime)) | summarize events=count(), localShifted=countif(a == want + 18000), isoKept=countif(b == want)`, earliest, latest, 1);
    log('zone', JSON.stringify(z.rows[0]));
    expect(z.rows[0]?.localShifted).toBe(z.rows[0]?.events);
    expect(z.rows[0]?.isoKept).toBe(z.rows[0]?.events);
  }, 300_000);
});
