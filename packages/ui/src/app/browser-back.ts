/**
 * 9.1.0 (security review, "Zurück-Taste als Stapel"): the browser's back button takes the same steps as the Android
 * back key (`window.__bsaBack`: menu, dialogs, drawers, the note history, a page back to the notes). Without it, back
 * left backsAIde at once.
 *
 * One guard entry with the same address (no path, token or content in it) lies on top of the page's own entry. Back
 * pops it: when a step was taken the guard is laid on again (the number of entries stays the same); when nothing is
 * left, the page goes back once more and the browser leaves as usual, so nobody is trapped. The guard is laid on with
 * a click or key press, as browsers skip entries made without one. Not in the Android app: there the native back key
 * calls `__bsaBack` itself and the page history is not used.
 */

const GUARD = 'bsa-back';

const isGuard = (state: unknown): boolean => (state as { bsa?: unknown } | null)?.bsa === GUARD;

export function installBrowserBack(): () => void {
  /** The page went back past its own entry; a popstate that still arrives (an entry of the same page) is let be. */
  let leaving = false;
  const arm = (): void => {
    leaving = false;
    if (!isGuard(history.state)) history.pushState({ bsa: GUARD }, '');
  };
  const pop = (e: PopStateEvent): void => {
    if (isGuard(e.state)) return;
    if (leaving) {
      leaving = false;
      return;
    }
    if (window.__bsaBack?.() === true) {
      history.pushState({ bsa: GUARD }, '');
      return;
    }
    leaving = true;
    history.back();
  };
  window.addEventListener('pointerdown', arm, true);
  window.addEventListener('keydown', arm, true);
  window.addEventListener('popstate', pop);
  return () => {
    window.removeEventListener('pointerdown', arm, true);
    window.removeEventListener('keydown', arm, true);
    window.removeEventListener('popstate', pop);
  };
}
