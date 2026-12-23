// 1.3.145: the shared export escaping (shared/report/escape.ts) and median (shared/math.ts).
import { describe, expect, it } from 'vitest';
import { csvCell, htmlEscape, mdCell } from '../shared/report/escape.ts';
import { median } from '../shared/math.ts';
import { inventoryCsv } from '../shared/stream/streamObjects.ts';
import { csvCell as resultsCsvCell } from '../shared/run/resultsExport.ts';

describe('export escaping', () => {
  it('escapes Markdown cells, HTML and CSV cells', () => {
    expect(mdCell('a | b\nc\r\nd')).toBe('a \\| b c d');
    expect(mdCell(undefined)).toBe('');
    expect(htmlEscape('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-12.5')).toBe('-12.5');
    expect(csvCell(-3)).toBe('-3');
    expect(resultsCsvCell).toBe(csvCell);
  });

  it('keeps formulas out of the benchmark and inventory CSVs', () => {
    const inv = inventoryCsv([{ group: 'default', kind: 'route', id: 'chunker_x', status: 'left_over', detail: '=1+1' } as never]);
    expect(inv.split('\n')[1]).toContain(`'=1+1`);
  });

  it('takes the median', () => {
    expect(median([])).toBeUndefined();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
