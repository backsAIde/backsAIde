/**
 * 9.0.0 (app audit P1.1): on a phone the keyboard took most of the screen and the top bar, banners, tool bar, tab row,
 * note head, status line and footer took the rest: about 60 px were left to write in. While the keyboard is open over a
 * note (the visible height under 70 % of the full height and a text field of the editor focused) the page carries the
 * class `kb-open` on <html>; the CSS then shows only the note and the formatting bar.
 */

/** The share of the full height below which the keyboard counts as open. */
export const KB_SHARE = 0.7;

/** Is the keyboard open? `full` is the largest height seen, `now` the visible height. */
export function keyboardOpen(full: number, now: number, editorFocused: boolean): boolean {
  return editorFocused && full > 0 && now < KB_SHARE * full;
}

const editorFocused = (d: Document): boolean => !!d.activeElement?.closest?.('.cm-content, .cm-editor, .mobile-toolbar');

/** Watches the visible height and the focus; returns the function that stops watching. */
export function watchKeyboard(win: Window = window): () => void {
  const vv = win.visualViewport;
  const d = win.document;
  const height = (): number => vv?.height ?? win.innerHeight;
  let full = height();
  let width = win.innerWidth;
  const check = (): void => {
    // A turned phone has another full height: start again.
    if (win.innerWidth !== width) {
      width = win.innerWidth;
      full = height();
    }
    const now = height();
    if (now > full) full = now;
    d.documentElement.classList.toggle('kb-open', keyboardOpen(full, now, editorFocused(d)));
  };
  // The focus moves before the keyboard has closed: look again a moment later.
  const later = (): void => void win.setTimeout(check, 50);
  vv?.addEventListener('resize', check);
  win.addEventListener('resize', check);
  d.addEventListener('focusin', check);
  d.addEventListener('focusout', later);
  return () => {
    vv?.removeEventListener('resize', check);
    win.removeEventListener('resize', check);
    d.removeEventListener('focusin', check);
    d.removeEventListener('focusout', later);
    d.documentElement.classList.remove('kb-open');
  };
}
