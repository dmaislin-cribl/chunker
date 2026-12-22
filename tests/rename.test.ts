// The app was renamed Chunker in 1.3.57 (app ID chunker, objects chunker_*). What Search Splitter
// (search_splitter_*) left in Stream and Search must still be recognised, listed and deletable.
import { describe, expect, it } from 'vitest';
import { APP_PREFIX, assertAppId, isAlertSearchId, isAppId, isAppLakeOutput, isSharedRouteId, lakeOutputId, stripAppPrefix } from '../shared/ids';
import { classifyGroup, ownerRun } from '../shared/stream/appInventory';
import { idleAlertSearches } from '../shared/alerts/alertCleanup';
import { exportTemplates, parseTemplateFile, templateFromConfig } from '../shared/schedule/templates';
import { config } from './helpers';
import { KV_KEY, kvSafe, prefsKey } from '../shared/store';
import pkg from '../package.json';

describe('rename to Chunker', () => {
  it('names the app chunker', () => {
    expect(pkg.name).toBe('chunker');
    expect(pkg.displayName).toBe('Chunker');
    expect(APP_PREFIX).toBe('chunker_');
    expect(lakeOutputId('fw')).toBe('chunker_lake_fw');
  });

  it('still recognises what Search Splitter made, and nothing else', () => {
    for (const id of ['chunker_r1_send', 'search_splitter_r1_send']) expect(isAppId(id)).toBe(true);
    for (const id of ['splitter_x', 'chunker_', 'search_splitter_', 'my_route', undefined]) expect(isAppId(id)).toBe(false);
    expect(stripAppPrefix('search_splitter_r1_send')).toBe('r1_send');
    expect(isAppLakeOutput('search_splitter_lake_web')).toBe(true);
    expect(isSharedRouteId('search_splitter_shared_abc')).toBe(true);
    expect(isAlertSearchId('search_splitter_alert_r1x')).toBe(true);
    expect(() => assertAppId('search_splitter_r1_send', 'Route', 'delete')).not.toThrow();
    expect(() => assertAppId('main', 'Route', 'delete')).toThrow(/chunker_/);
  });

  it('lists Search Splitter left-overs in Cleanup', () => {
    const table = { id: 'default', routes: [{ id: 'search_splitter_old1_send', output: 'search_splitter_old1_send' }, { id: 'default' }] };
    const outputs = [{ id: 'search_splitter_old1_send', type: 'router' }, { id: 'search_splitter_lake_web', type: 'cribl_lake', destPath: 'web' }, { id: 'devnull', type: 'devnull' }];
    const inv = classifyGroup('default', table as never, outputs, undefined, [], new Map());
    expect(inv.items.map((i) => [i.kind, i.id])).toEqual([['route', 'search_splitter_old1_send'], ['router', 'search_splitter_old1_send'], ['lake', 'search_splitter_lake_web']]);
    expect(inv.items[0].status).toBe('left_over');
    expect(ownerRun('search_splitter_r1_send', [{ id: 'r1', name: 'old', active: false }])?.id).toBe('r1');
    expect(idleAlertSearches(['search_splitter_alert_a', 'chunker_alert_b', 'someone_else'], [], Date.now())).toEqual(['search_splitter_alert_a', 'chunker_alert_b']);
  });

  it('imports template files exported by Search Splitter', () => {
    const now = Date.now();
    const t = templateFromConfig(config({ name: 'fw' }), { name: 'fw', now });
    const file = JSON.stringify({ ...exportTemplates([t], now), kind: 'search-splitter-templates' });
    const r = parseTemplateFile(file, now);
    expect(r.templates.map((x) => x.name)).toEqual(['fw']);
    expect(r.problems).toEqual([]);
  });
});

describe('app store keys (Cribl refuses anything outside [A-Za-z0-9/_.-], HTTP 400)', () => {
  it('keeps every key the app builds valid', () => {
    expect(KV_KEY.test('alertsent/r1/finish:0@1')).toBe(false);
    expect(kvSafe('finish:0')).toBe('finish_0');
    for (const u of ['pat@example.com', 'okta|abc/1', 'José', 'u 1']) expect(KV_KEY.test(prefsKey(u))).toBe(true);
    expect(prefsKey('pat@example.com')).not.toBe(prefsKey('pat_example.com'));
  });
});
