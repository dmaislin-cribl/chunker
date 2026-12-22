import { noteQuiet } from '../../shared/app/bestEffort';
/** Copies text. The app runs in a sandboxed iframe where the Clipboard API can be blocked, so it falls back to a textarea. */
export async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch (quietErr) {
    noteQuiet('clipboard', quietErr);
    // fall through
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  if (!ok) throw new Error('The browser blocked the clipboard.');
}
