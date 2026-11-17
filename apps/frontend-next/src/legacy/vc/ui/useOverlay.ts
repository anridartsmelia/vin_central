import { useEffect } from 'react';

/**
 * One owner for the two things every stacked overlay needs: Escape, and the
 * background scroll lock.
 *
 * Before this, the drawer, the report modal and the lightbox each added their
 * own `document` keydown listener and each wrote `document.body.style.overflow`
 * directly. Both went wrong in opposite directions:
 *
 *  - One Escape fired all three listeners, so closing an enlarged photo also
 *    closed the report and the vehicle drawer underneath it. The user pressed
 *    Escape to go back one step and landed on the vehicle list.
 *  - The lock was a single global that three components fought over. Closing
 *    the lightbox set `overflow: ''` while the report was still open, unlocking
 *    the page behind a modal; and when the modal and drawer closed together the
 *    modal's restore re-applied `hidden` with nothing left to lock, leaving the
 *    page unable to scroll.
 *
 * Both are the same bug: shared state with no owner. The stack below is that
 * owner. Escape is delivered to the topmost layer only, and the lock is on
 * whenever the stack is non-empty and off exactly when it empties.
 */

/** Top of the array is the topmost overlay. */
const stack: symbol[] = [];
let locked = false;

function syncLock() {
  const shouldLock = stack.length > 0;
  if (shouldLock === locked) return;
  locked = shouldLock;
  // Both, because which element scrolls depends on the page: `html` is the
  // scroller today, but a future `height: 100%` on body would silently move it.
  document.body.style.overflow = shouldLock ? 'hidden' : '';
  document.documentElement.style.overflow = shouldLock ? 'hidden' : '';
}

/**
 * Register an open overlay.
 *
 * `onEscape` runs only while this layer is the topmost one. Pass `false` for
 * `active` to keep the hook's position in the render tree while the overlay is
 * closed — the layer is registered on mount and released on unmount.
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
      // Stop the same keypress reaching any other listener — including ones
      // outside this hook — so a single Escape closes exactly one thing.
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
