/**
 * Copy text, and say whether it worked (fefix1).
 *
 * `navigator.clipboard` exists only on a secure page (https, or localhost). The stage and the office servers are
 * opened over plain http by IP address, where it is undefined: "Copy permanent link" did nothing at all there, and a
 * copy the browser refused was an unhandled rejection. Order: the Clipboard API when there is one, else the older
 * copy command on a hidden text box (works over http when it runs inside the click), else `false`, so the caller can
 * show the text for the reader to copy by hand.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof window !== 'undefined' && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* refused: try the older way */
  }
  return copyWithCommand(text);
}

function copyWithCommand(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.position = 'fixed';
  box.style.top = '-1000px';
  box.style.opacity = '0';
  const before = document.activeElement as HTMLElement | null;
  document.body.appendChild(box);
  let ok = false;
  try {
    box.select();
    box.setSelectionRange(0, text.length);
    ok = typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(box);
    before?.focus?.({ preventScroll: true });
  }
  return ok;
}
