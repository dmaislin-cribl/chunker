// 1.3.145: escaping for every export the app writes (Markdown, HTML, CSV), in one place. Run reports,
// results exports, the Stream inventory and benchmark reports all use these.

/** A Markdown table cell: pipes escaped, line breaks as spaces. */
export const mdCell = (v: unknown): string => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Text for HTML, also safe inside a double-quoted attribute. */
export const htmlEscape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const RISKY_START = /^[=+@\t\r]|^-(?![\d.])/;

/** One CSV cell: objects as JSON, quoted when needed. Text that a spreadsheet would run as a formula
 * (starting with =, +, @, or - not followed by a number) gets a leading ' so opening the file is safe. */
export function csvCell(v: unknown): string {
  if (v === undefined || v === null) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (typeof v === 'string' && RISKY_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
