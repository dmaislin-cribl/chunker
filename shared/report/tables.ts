// 1.3.147: tables in the app's exports, one way: CSV text (csvCell per cell) and Markdown tables
// (cells already formatted by the caller, escaped with mdCell where they hold user text).
import { csvCell } from './escape.js';

export interface CsvOptions {
  /** Line ending: '\n' (default) or '\r\n' (RFC 4180, the Dataset summary and results exports). */
  eol?: '\n' | '\r\n';
  /** End the last row with a line ending too (default true). */
  end?: boolean;
}

/** CSV text from rows (the first is usually the header); every cell through csvCell. */
export function csvText(rows: unknown[][], o: CsvOptions = {}): string {
  const eol = o.eol ?? '\n';
  const text = rows.map((r) => r.map(csvCell).join(',')).join(eol);
  return o.end === false ? text : text + eol;
}

/** One Markdown table row. */
export const mdRow = (cells: string[]): string => `| ${cells.join(' | ')} |`;

/** A Markdown table: header, separator, rows (one line each). */
export function mdTable(head: string[], rows: string[][]): string[] {
  return [mdRow(head), `|${head.map(() => '---').join('|')}|`, ...rows.map(mdRow)];
}
