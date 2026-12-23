// 1.3.147: shared/report/tables.ts, the one way the exports write CSV text and Markdown tables.
import { describe, expect, it } from 'vitest';
import { csvText, mdRow, mdTable } from '../shared/report/tables.ts';

describe('report tables', () => {
  it('CSV: every cell escaped, the line ending and the last one as asked', () => {
    const rows = [['a', 'b'], ['x,y', '=1+1'], [undefined, { k: 1 }]];
    expect(csvText(rows)).toBe('a,b\n"x,y",\'=1+1\n,"{""k"":1}"\n');
    expect(csvText(rows, { eol: '\r\n' })).toBe('a,b\r\n"x,y",\'=1+1\r\n,"{""k"":1}"\r\n');
    expect(csvText(rows, { end: false })).toBe('a,b\n"x,y",\'=1+1\n,"{""k"":1}"');
  });
  it('Markdown: header, separator and rows as the reports always wrote them', () => {
    expect(mdRow(['a', ''])).toBe('| a |  |');
    expect(mdTable(['A', 'B'], [['1', '2']])).toEqual(['| A | B |', '|---|---|', '| 1 | 2 |']);
  });
});
