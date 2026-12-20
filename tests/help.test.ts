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
  it('walks real pages and points at elements that exist in the code', async () => {
    const { TOUR_STEPS, TOUR_PREVIEW_RUN, tourStepsFor } = await import('../src/lib/tourSteps.ts');
    const src = import.meta.glob(['../src/**/*.tsx', '../shared/preview.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const code = Object.values(src).join('\n');
    const app = src['../src/App.tsx']!;
    const routes = ['/', '/runs/new', TOUR_PREVIEW_RUN];
    expect(new Set(TOUR_STEPS.map((s) => s.id)).size).toBe(TOUR_STEPS.length);
    for (const s of TOUR_STEPS) {
      expect(s.body.length, s.id).toBeGreaterThan(0);
      for (const p of s.body) expect(p.length, s.id).toBeLessThan(330); // short: Help has the detail
      if (s.route) expect(routes, s.id).toContain(s.route);
      if (s.target) expect(code, `data-tour="${s.target}"`).toContain(`data-tour="${s.target}"`);
      if (s.menuItem) expect(app, s.menuItem).toContain(`label="${s.menuItem}"`);
      if (s.goal || s.wizardStep !== undefined) expect(s.route, s.id).toBe('/runs/new');
    }
    expect(src['../shared/preview.ts']).toContain(`'${TOUR_PREVIEW_RUN.split('/').pop()}'`);
    // Preview walks a run's page; real data skips it and never picks a goal.
    expect(tourStepsFor(true).some((s) => s.route === TOUR_PREVIEW_RUN)).toBe(true);
    expect(tourStepsFor(false).some((s) => s.route === TOUR_PREVIEW_RUN)).toBe(false);
  });

  it('puts the card beside the target when it fits, else below, else centered', async () => {
    const { cardPlacement } = await import('../src/lib/tourSteps.ts');
    const view = { width: 1440, height: 900 }, card = { width: 400, height: 260 };
    expect(cardPlacement({ top: 100, left: 0, width: 240, height: 700 }, view, card).side).toBe('right');
    expect(cardPlacement({ top: 100, left: 1100, width: 300, height: 40 }, view, card).side).toBe('left');
    expect(cardPlacement({ top: 100, left: 100, width: 1300, height: 60 }, view, card)).toMatchObject({ side: 'below', top: 176 });
    expect(cardPlacement(undefined, view, card)).toEqual({ side: 'center', top: 320, left: 520 });
    const big = cardPlacement({ top: 80, left: 60, width: 1360, height: 800 }, view, card);
    expect(big.top + card.height).toBeLessThanOrEqual(view.height);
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
