// Fallback engine for when backend functions are unavailable. Drives runs whose engine is
// 'browser' while any tab has the app open. Unlike the original app, a reload or a second visit
// resumes the run from its saved state instead of marking it Interrupted.
//
// Timers come from a dedicated worker where the sandbox allows it, because browsers throttle
// main-thread timers in hidden tabs to about once a minute.

import { driveRun } from '../../shared/app/driver';
import { isSearching } from '../../shared/engine/sharing';
import { SHARING_JOBS, SharingPeers, sharingSettings, type SharingSettings } from '../../shared/plan/sharing';
import { appMemberIds } from './useSearchCapacity';
import { api, store } from './clients';
import { quiet } from '../../shared/app/bestEffort';

const TAB_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

type Listener = () => void;

function makeTicker(): { every: (ms: number, fn: () => void) => void; stop: () => void } {
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  // The worker's script URL, revoked when the worker stops (1.3.108; it leaked on every start before).
  let url: string | undefined;
  return {
    every(ms, fn) {
      this.stop();
      // A blob worker keeps ticking in a background tab. 1.3.108: a page that blocks blob workers (CSP)
      // reports that as an error event rather than a throw, so both fall back to a timer.
      const fallback = () => {
        worker?.terminate();
        worker = undefined;
        if (!timer) timer = setInterval(fn, ms);
      };
      try {
        const src = `let t;onmessage=e=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data)}`;
        url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = fn;
        worker.onerror = fallback;
        worker.postMessage(ms);
      } catch {
        fallback();
      }
    },
    stop() {
      worker?.terminate();
      worker = undefined;
      if (url) URL.revokeObjectURL(url);
      url = undefined;
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}

class BrowserEngine {
  private ticker = makeTicker();
  private busy = false;
  private warnedAt = 0;
  private listeners = new Set<Listener>();
  private intervalMs = 3000;
  /** Run ids this tab drove on its last pass, for the UI. */
  driving = new Set<string>();

  start(intervalSeconds: number): void {
    this.intervalMs = Math.max(1, intervalSeconds) * 1000;
    this.ticker.every(this.intervalMs, () => void this.pass());
    void this.pass();
  }

  /** Run a pass now (after the user starts a run or queues a command). */
  wake(): void {
    void this.pass();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Search sharing (1.3.90): the settings read at most once a minute, and one Search history read.
  private peers = new SharingPeers(() => api.listJobs({ limit: SHARING_JOBS }).then((r) => r.items), appMemberIds());
  private sharing?: { at: number; value: SharingSettings };
  private async sharingNow(): Promise<SharingSettings | undefined> {
    if (!this.sharing || Date.now() - this.sharing.at > 60_000) {
      const s = await store.settings().catch(quiet('browserEngine'));
      if (s) this.sharing = { at: Date.now(), value: sharingSettings(s) };
    }
    return this.sharing?.value;
  }

  private async pass(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const ids = await store.activeRunIds('browser');
      const driving = new Set<string>();
      for (const id of ids) {
        // One tab drives a run at a time; others just watch.
        const ok = await store.acquireLease(`run-${id}`, TAB_ID, this.intervalMs * 3 + 10_000);
        if (!ok) continue;
        driving.add(id);
        const run = await driveRun(id, { api, store, engine: 'browser', memberIds: appMemberIds(), sharing: await this.sharingNow(), otherSearches: this.peers.otherSearches, peers: this.peers.peers });
        if (run) this.peers.seen(run.id, isSearching(run), ids);
      }
      this.driving = driving;
      if (ids.length) this.listeners.forEach((l) => l());
    } catch (e) {
      // 1.3.108: once a minute at most, so a throttled KV doesn't fill the console every pass.
      if (Date.now() - this.warnedAt > 60_000) {
        this.warnedAt = Date.now();
        console.warn('Chunker: browser engine pass failed', e);
      }
    } finally {
      this.busy = false;
    }
  }
}

export const browserEngine = new BrowserEngine();
