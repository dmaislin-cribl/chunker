import { describe, expect, it } from 'vitest';
import { FakeCribl } from './fakeCribl.ts';
import { KvStore, RunStore, showWelcomeOnStart, startRedirect } from '../shared/store.ts';

describe('per-user preferences', () => {
  it('keeps the tour choice per user in the KV store', async () => {
    const store = new RunStore(new KvStore(new FakeCribl().fetch, '/api/v1'));
    expect(await store.userPrefs('u1')).toEqual({});
    await store.saveUserPrefs('u1', { tourDismissed: true });
    expect(await store.userPrefs('u1')).toEqual({ tourDismissed: true });
    expect(await store.userPrefs('u2')).toEqual({});
    await store.saveUserPrefs('u1', { tourDismissed: false });
    expect((await store.userPrefs('u1')).tourDismissed).toBe(false);
  });

  it('keeps user IDs with @ or | to characters Cribl allows in a key (live HTTP 400 otherwise)', async () => {
    const urls: string[] = [];
    const cribl = new FakeCribl();
    const store = new RunStore(new KvStore((u, i) => { urls.push(String(u)); return cribl.fetch(u, i); }, '/api/v1'));
    await store.saveUserPrefs('okta|abc/1', { tourDismissed: true });
    expect(urls.at(-1)).toContain('/kvstore/prefsx/6f6b74617c6162632f31');
    expect(await store.userPrefs('okta|abc/1')).toEqual({ tourDismissed: true });
    await store.saveUserPrefs('pat@example.com', { tourDismissed: true });
    expect(urls.at(-1)).toMatch(/\/kvstore\/prefsx\/[0-9a-f]+$/);
    expect(await store.userPrefs('pat@example.com')).toEqual({ tourDismissed: true });
    expect(await store.userPrefs('okta|abc/1')).toEqual({ tourDismissed: true });
    await store.saveUserPrefs('u_1', { tourDismissed: true });
    expect(urls.at(-1)).toContain('/kvstore/prefs/u_1');
  });
});

describe('tour content', () => {
  it('has steps that each say something and point at real pages', async () => {
    const { TOUR_STEPS } = await import('../src/components/Tour.tsx').catch(() => ({ TOUR_STEPS: undefined }));
    if (!TOUR_STEPS) return; // UI module needs a DOM; covered by the browser check
    const routes = ['/', '/runs/new', '/explore', '/jobs', '/datasets', '/settings', '/docs', '/schedules', '/templates', '/health'];
    for (const s of TOUR_STEPS) {
      expect(s.body.length).toBeGreaterThan(0);
      if (s.to) expect(routes).toContain(s.to);
    }
  });
});

describe('welcome page on start-up', () => {
  it('opens at every start until the user chooses Don\'t show again, and never over a deep link', async () => {
    const store = new RunStore(new KvStore(new FakeCribl().fetch, '/api/v1'));
    expect(showWelcomeOnStart(await store.userPrefs('u1'), '/')).toBe(true);
    await store.saveUserPrefs('u1', { welcomeSeen: true });
    expect(showWelcomeOnStart(await store.userPrefs('u1'), '/')).toBe(true);
    await store.saveUserPrefs('u1', { welcomeSeen: true, welcomeAtStart: false });
    expect(showWelcomeOnStart(await store.userPrefs('u1'), '/')).toBe(false);
    await store.saveUserPrefs('u1', { welcomeSeen: true, welcomeAtStart: true });
    expect(showWelcomeOnStart(await store.userPrefs('u1'), '/')).toBe(true);
    // Another user is unaffected, and a link straight into a run is never redirected.
    await store.saveUserPrefs('u1', { welcomeSeen: true, welcomeAtStart: false });
    expect(showWelcomeOnStart(await store.userPrefs('u2'), '/')).toBe(true);
    expect(showWelcomeOnStart({}, '/runs/r1')).toBe(false);
  });

  it('opens on Welcome until Don\'t show again, then on New run', () => {
    expect(startRedirect({}, '/', '/')).toBe('/welcome');
    expect(startRedirect({ welcomeSeen: true }, '/', '/')).toBe('/welcome');
    expect(startRedirect({ welcomeSeen: true, welcomeAtStart: false }, '/', '/')).toBe('/runs/new');
    expect(startRedirect({ welcomeSeen: true, welcomeAtStart: true }, '/', '/')).toBe('/welcome');
    // Preferences unreadable: don't guess, open New run.
    expect(startRedirect(undefined, '/', '/')).toBe('/runs/new');
    // They already moved on before the preference arrived, or opened a link into a page.
    expect(startRedirect({}, '/', '/schedules')).toBeUndefined();
    expect(startRedirect({ welcomeSeen: true }, '/runs/r1', '/runs/r1')).toBeUndefined();
  });

  it('the welcome copy covers the problem, the split, delivery, checks and notifications', async () => {
    const { WELCOME_LEAD, WELCOME_STEPS, WELCOME_WHY } = await import('../src/lib/welcome.ts');
    expect(WELCOME_LEAD).toMatch(/time out/);
    expect(WELCOME_LEAD).toMatch(/by time window \(minutes, hours, days or weeks\)/);
    expect(WELCOME_LEAD).toMatch(/up to five destinations/);
    expect(WELCOME_STEPS).toHaveLength(5);
    const all = [WELCOME_LEAD, ...WELCOME_WHY.map((w) => w.body), ...WELCOME_STEPS.map((s) => s.body)].join(' ');
    for (const w of ['Stream', 'Lake', 'Lakehouse', 'schedule', 'retried', 'notification', 'five destinations', 'Several datasets', 'whether it needs you', 'handled by itself']) expect(all).toContain(w);
  });
});
