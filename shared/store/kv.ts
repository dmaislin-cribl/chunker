// KV store client and key rules (1.3.134: split out of shared/store.ts, which re-exports it).
import { ApiError, type CallBudget, type FetchFn } from '../api.js';
import { quiet } from '../app/bestEffort.js';

/** Alerts a run has sent (claimAlert). */
export const ALERT_LEDGER_PREFIX = 'alertsent/';
/** 1.3.134: a copy's or a schedule's alerts, for their shared limit. */
export const ALERT_GROUP_PREFIX = 'alertgroup/';
/** 1.3.134: every alert and System Message the app sent, workspace-wide (claimFlood). */
export const ALERT_FLOOD_PREFIX = 'alertflood/';
export const ALERT_FLOOD_NOTICE_PREFIX = 'alertflood-notice/';
/** The engine couldn't save a run: `runerr/<runId>` = {count, first, at, message} (shared/app/driver.ts). */
export const SAVE_ERROR_PREFIX = 'runerr/';
/** The characters Cribl's App Platform KV store accepts in a key (anything else answers HTTP 400). */
export const KV_KEY = /^[A-Za-z0-9/_.-]+$/;
/** `s` with every character a KV key can't hold replaced by `_`. */
export const kvSafe = (s: string): string => s.replace(/[^A-Za-z0-9/_.-]/g, '_');

/** Deletes up to 10 `<prefix><ms>_…` keys older than `keepMs` (best effort; the rest go next time). */
export async function pruneOld(kv: Pick<KvStore, 'delete'>, keys: string[], prefix: string, at: number, keepMs: number): Promise<void> {
  const old = keys.filter((k) => at - Number(k.slice(prefix.length).split('_')[0]) > keepMs).slice(0, 10);
  for (const k of old) await kv.delete(k).catch(quiet('store'));
}
/** Throws before the request when Cribl would refuse the key, naming it. */
export function assertKvKey(key: string): void {
  if (!KV_KEY.test(key)) throw new Error(`"${key}" is not a valid app store key: Cribl allows only letters, digits, / _ . and -.`);
}

/** Cribl's limit for one app-store value (MAX_KV_VALUE_SIZE, 100 KiB). */
export const KV_VALUE_MAX_BYTES = 100 * 1024;

export class KvStore {
  private readonly fetchFn: FetchFn;
  private readonly base: string;
  private readonly budget?: CallBudget;

  constructor(fetchFn: FetchFn, base: string, budget?: CallBudget) {
    this.fetchFn = fetchFn;
    this.base = base.replace(/\/$/, '');
    this.budget = budget;
  }

  private url(key: string): string {
    assertKvKey(key);
    return `${this.base}/kvstore/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  async get<T>(key: string): Promise<T | undefined> {
    this.budget?.take();
    const res = await this.fetchFn(this.url(key));
    if (res.status === 404) return undefined;
    if (!res.ok) throw new ApiError(res.status, `Could not read "${key}" from the app store (HTTP ${res.status}).`);
    const text = await res.text();
    if (!text) return undefined;
    let value: unknown = JSON.parse(text);
    // Some KV front ends return the stored string JSON-encoded a second time.
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        /* a genuine string value */
      }
    }
    return value as T;
  }

  async put(key: string, value: unknown): Promise<void> {
    const body = JSON.stringify(value);
    // Cribl refuses a value over 100 KiB with HTTP 413 (MAX_KV_VALUE_SIZE): say so, without the call.
    const bytes = new TextEncoder().encode(body).length;
    if (bytes > KV_VALUE_MAX_BYTES) throw new ApiError(413, `Could not save "${key}" to the app store: it is ${Math.ceil(bytes / 1024)} KB, over Cribl's ${KV_VALUE_MAX_BYTES / 1024} KB limit for one value.`);
    this.budget?.take();
    const res = await this.fetchFn(this.url(key), {
      method: 'PUT',
      headers: { 'content-type': 'text/plain' },
      body,
    });
    if (!res.ok) {
      const why = res.status === 413 ? `: ${(await res.text().catch(quiet('store', ''))).slice(0, 200) || 'the app store is full or the value is too big'}` : '';
      throw new ApiError(res.status, `Could not save "${key}" to the app store (HTTP ${res.status})${why}.`);
    }
  }

  async delete(key: string): Promise<void> {
    this.budget?.take();
    const res = await this.fetchFn(this.url(key), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new ApiError(res.status, `Could not delete "${key}" (HTTP ${res.status}).`);
  }

  async keys(prefix: string): Promise<string[]> {
    this.budget?.take();
    const res = await this.fetchFn(`${this.base}/kvstore/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prefix }),
    });
    if (!res.ok) throw new ApiError(res.status, `Could not list app store keys (HTTP ${res.status}).`);
    return normalizeKeyList(await res.json()).filter((k) => k.startsWith(prefix));
  }

  /** Set once a Leader answers the bulk scan with an error: from then on reads go key by key. */
  private noScan = false;

  /**
   * 1.3.134: every `{key, value}` under a prefix with POST /kvstore/scan (one call per page of up to
   * 1000, following `nextCursor` until it is absent, as Cribl documents), instead of one GET per key.
   * Answers undefined when the Leader refuses the scan, so the caller reads key by key.
   */
  async scan<T>(prefix: string, maxPages = 50): Promise<Array<{ key: string; value: T }> | undefined> {
    if (this.noScan) return undefined;
    const out: Array<{ key: string; value: T }> = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      this.budget?.take();
      const res = await this.fetchFn(`${this.base}/kvstore/scan`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) }),
      }).catch(quiet('store'));
      if (!res?.ok) {
        if (page === 0) { this.noScan = true; return undefined; }
        throw new ApiError(res?.status ?? 0, `Could not read the app store (HTTP ${res?.status ?? 'error'}).`);
      }
      const body = (await res.json().catch(quiet('store'))) as { items?: Array<{ key?: string; value?: unknown }>; nextCursor?: string } | undefined;
      if (!body || !Array.isArray(body.items)) { if (page === 0) { this.noScan = true; return undefined; } break; }
      for (const it of body.items) if (typeof it.key === 'string' && it.key.startsWith(prefix)) out.push({ key: it.key, value: kvValue(it.value) as T });
      if (!body.nextCursor) return out;
      cursor = body.nextCursor;
    }
    return out;
  }
}

/** A scanned value as `get` would return it: JSON text parsed (also when encoded twice). */
function kvValue(v: unknown): unknown {
  for (let i = 0; i < 2 && typeof v === 'string'; i++) {
    try { v = JSON.parse(v); } catch { break; }
  }
  return v;
}

/** The key-list response has been seen as a bare array, `{items}`, or `{keys}`, of strings or `{key}`. */
export function normalizeKeyList(body: unknown): string[] {
  const list = Array.isArray(body)
    ? body
    : ((body as { items?: unknown[]; keys?: unknown[] })?.items ?? (body as { keys?: unknown[] })?.keys ?? []);
  return list
    .map((k) => (typeof k === 'string' ? k : ((k as { key?: string; id?: string })?.key ?? (k as { id?: string })?.id)))
    .filter((k): k is string => typeof k === 'string');
}

