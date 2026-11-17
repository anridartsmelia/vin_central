import { useEffect } from 'react';

/**
 * One owner for the two things every stacked overlay needs: Escape, and the background scroll
 * lock (ported from vin-central's ui/useOverlay.ts, which fixed both bugs below once).
 *
 * Without an owner, two overlays went wrong in opposite directions:
 *  - One Escape fired every listener, so closing an enlarged photo also closed the report and
 *    the drawer underneath it. A person pressing Escape to go back ONE step landed on the list.
 *  - The scroll lock was a single global that overlays fought over: closing one unlocked the
 *    page behind a modal that was still open; closing two at once re-applied `hidden` with
 *    nothing left to lock.
 * The stack below is that owner. Escape is delivered to the topmost layer only, and the lock is
 * on while the stack is not empty and off exactly when it empties.
 */

/** Top of the array is the topmost overlay. */
const stack: symbol[] = [];
let locked = false;

function syncLock() {
  const shouldLock = stack.length > 0;
  if (shouldLock === locked || typeof document === 'undefined') return;
  locked = shouldLock;
  // Both: which element scrolls depends on the page.
  document.body.style.overflow = shouldLock ? 'hidden' : '';
  document.documentElement.style.overflow = shouldLock ? 'hidden' : '';
}

/** How many overlays are open (for tests). */
export function overlayDepth(): number { return stack.length; }

/**
 * Register an open overlay for as long as the component is mounted (or `active` is true).
 * `onEscape` runs only while this layer is the topmost one.
 */
export function useOverlay(onEscape: () => void, active = true): void {
  useEffect(() => {
    if (!active) return;
    const id = Symbol('overlay');
    stack.push(id);
    syncLock();

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (stack[stack.length - 1] !== id) return; // not the top layer
      // One keypress closes exactly one thing, even for listeners outside this hook.
      e.stopPropagation();
      e.preventDefault();
      onEscape();
    };
    // Capture phase: this must win before anything bubbles.
    document.addEventListener('keydown', onKey, true);

    return () => {
      document.removeEventListener('keydown', onKey, true);
      const i = stack.lastIndexOf(id);
      if (i !== -1) stack.splice(i, 1);
      syncLock();
    };
  }, [onEscape, active]);
}
