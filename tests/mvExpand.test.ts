// 1.3.150: every query the app builds unrolls an array with `mv-expand x=<path>`. Live on real JSON events
// (CloudTrail_V2, 2026-12-23) `extend x=<path> | mv-expand x` left each event whole, while the assignment
// form gave one row per record (tests/live/smoke.live.test.ts checks it against Cribl).
import { describe, expect, it } from 'vitest';
import { copyQuery } from '../shared/bench/benchCopy.ts';
import { unrollStage } from '../shared/bench/benchTests.ts';
import { unrollExample } from '../shared/stream/breakers.ts';

const EXTEND_THEN_EXPAND = /extend\s+([\w$]+)\s*=[^|]*\|\s*mv-expand\s+\1\b(?!\s*=)/;
const array = { field: 'Records', perEvent: 20, timeField: 'eventTime', keys: ['eventName', 'eventTime'] };

describe('mv-expand form', () => {
  it('no builder extends a path and then expands it', () => {
    const qs = [
      copyQuery({ datasetId: 'ct', array }, 'split'),
      unrollStage(array, ['eventName']),
      unrollStage({ ...array, field: 'odd name' }, []),
      unrollExample('Records', 'ct'),
      unrollExample('odd name', 'ct'),
    ];
    for (const q of qs) {
      expect(q, q).toMatch(/mv-expand\s+[\w$]+\s*=/);
      expect(q, q).not.toMatch(EXTEND_THEN_EXPAND);
    }
    expect('extend r=o.Records | mv-expand r').toMatch(EXTEND_THEN_EXPAND);
  });
});
