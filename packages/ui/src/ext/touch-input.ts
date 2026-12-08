/**
 * 8.7.0: the input line of the terminal widget on touch devices. Android keyboards (IME) type twice into xterm.js's
 * hidden text area (xterm.js issues #3600 and #4173), so on a coarse pointer the terminal only shows output and scrolls,
 * and typing goes through a plain text field under it: Enter or "Senden" hands the whole line to the session at once,
 * followed by a carriage return like the Enter key in the terminal. Keys a phone keyboard lacks (arrows, Tab, Esc) are
 * in the cockpit's own key row. Nothing typed is kept: the field is emptied after sending, and no storage is used.
 */

/** The part of `window` the detection needs (testable without a browser). */
export interface MediaSource {
  matchMedia?: (query: string) => { matches: boolean };
}

/**
 * Whether the device's primary pointer is a finger. A touchscreen laptop or a desktop with a mouse reports a fine
 * pointer and keeps the terminal exactly as before; phones, tablets and the Android app's WebView report a coarse one.
 */
export function isTouchDevice(win: MediaSource): boolean {
  try {
    return win.matchMedia?.('(pointer: coarse)').matches === true;
  } catch {
    return false;
  }
}

const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** How long after the text its Enter follows when the program did not ask for bracketed paste (see `createTouchInput`). */
export const ENTER_DELAY_MS = 60;

/**
 * Builds the input line (field and "Senden") and returns it; the caller places it under the terminal. An empty line
 * sends "\r" alone (to confirm a prompt). Text and its Enter must reach the program as two things: a terminal program
 * (Claude Code) may take one chunk of text with "\r" in it as a paste and keep the "\r" as a line break. When the
 * program asked for bracketed paste (`bracketed()`), the text goes as a marked paste followed by "\r", which the
 * program tells apart whatever the timing on the way; otherwise the text and, a moment later, "\r".
 */
export function createTouchInput(doc: Document, send: (data: string) => void, bracketed: () => boolean = () => false): HTMLElement {
  const bar = doc.createElement('div');
  bar.className = 'bsa-touch-bar';
  const row = doc.createElement('div');
  row.className = 'bsa-touch-row';
  const field = doc.createElement('input');
  field.type = 'text';
  field.className = 'bsa-touch-field';
  field.placeholder = 'Eingabe für die Sitzung';
  field.setAttribute('aria-label', 'Eingabe für die Sitzung');
  field.setAttribute('autocomplete', 'off');
  field.setAttribute('autocapitalize', 'off');
  // Security review 8.7.0, L2: people paste login codes and passwords here; no spell check or learning keyboard.
  field.setAttribute('autocorrect', 'off');
  field.spellcheck = false;
  field.setAttribute('data-gramm', 'false');
  field.setAttribute('enterkeyhint', 'send');
  const go = doc.createElement('button');
  go.type = 'button';
  go.className = 'bsa-touch-send';
  go.textContent = 'Senden';
  const submit = (): void => {
    const text = field.value;
    field.value = '';
    if (text === '') return send('\r');
    // No control characters inside the marked paste (ESC could end it early; review 8.7.0, I4: no C1 either).
    if (bracketed()) return send(`\x1b[200~${text.replace(CONTROLS, '')}\x1b[201~\r`);
    send(text);
    setTimeout(() => send('\r'), ENTER_DELAY_MS);
  };
  // A form would be simpler, but the sandboxed frame blocks form submission before any submit event fires.
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    submit();
  });
  go.addEventListener('click', submit);
  row.append(field, go);
  bar.append(row);
  return bar;
}

/**
 * 8.7.0: a finger drag on the terminal scrolls its history. xterm.js 6.0.0 lost touch scrolling (issue #5489, fixed only
 * in 7.0), so a vertical pan is turned into whole lines here. `scroll` moves by that many lines (negative = up) and says
 * whether it could; only then is the page's own scrolling held back, so at either end the page scrolls as usual.
 */
export function attachTouchScroll(el: HTMLElement, scroll: (lines: number) => boolean, cellHeight: () => number): void {
  let lastY: number | null = null;
  let rest = 0;
  el.addEventListener('touchstart', (e) => {
    lastY = e.touches.length === 1 ? (e.touches[0]?.clientY ?? null) : null;
    rest = 0;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    const y = e.touches.length === 1 ? e.touches[0]?.clientY : undefined;
    if (lastY === null || y === undefined) return;
    rest += lastY - y;
    lastY = y;
    const cell = Math.max(4, cellHeight() || 16);
    const lines = Math.trunc(rest / cell);
    if (lines === 0) return;
    rest -= lines * cell;
    if (scroll(lines) && e.cancelable) e.preventDefault();
  }, { passive: false });
  el.addEventListener('touchend', () => {
    lastY = null;
  }, { passive: true });
}

/** 8.8.0: Page Up and Page Down as a terminal sends them. */
export const PAGE_UP = '\x1b[5~';
export const PAGE_DOWN = '\x1b[6~';

/**
 * 8.8.0: a program on the alternate screen (Claude Code's full-screen view) keeps no history in the terminal, so a
 * finger drag there is turned into Page Up / Page Down for the program, one key per half screen of drag (Claude Code
 * pages by half a screen). `state.rest` carries the lines not yet used up between calls. Returns the keys to send ('' for none).
 */
export function pageKeys(state: { rest: number }, lines: number, rows: number): string {
  const step = Math.max(2, Math.floor(rows / 2));
  state.rest += lines;
  const n = Math.trunc(state.rest / step);
  state.rest -= n * step;
  return (n < 0 ? PAGE_UP : PAGE_DOWN).repeat(Math.abs(n));
}
