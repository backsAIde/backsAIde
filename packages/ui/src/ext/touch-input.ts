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
export function createTouchInput(doc: Document, send: (data: string) => void, bracketed: () => boolean = () => false, onFiles?: (files: FileList) => void): HTMLElement {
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
  // 9.1.0 (owner's wish 08.12.): laid out like Claude's own input: "+" for a picture on the left, a round button on the
  // right that sends, and stops Claude (Esc) while it works and the line is empty.
  // 9.1.0: the attached files as small cards above the line, as in Claude's app. The file's path is already in Claude
  // Code's input (the cockpit writes it there); the cross takes it out again with Ctrl+U (delete to the line start).
  const chips = doc.createElement('div');
  chips.className = 'bsa-touch-files';
  chips.hidden = true;
  const list = doc.createElement('span');
  list.className = 'bsa-touch-chips';
  const drop = doc.createElement('button');
  drop.type = 'button';
  drop.className = 'bsa-touch-unattach';
  drop.textContent = '\u00D7';
  drop.setAttribute('aria-label', 'Anhang entfernen');
  drop.title = 'Anhang wieder entfernen';
  chips.append(list, drop);
  let waitTimer: ReturnType<typeof setTimeout> | null = null;
  const clearChips = (): void => {
    list.replaceChildren();
    chips.hidden = true;
    chips.classList.remove('bsa-failed');
    if (waitTimer) clearTimeout(waitTimer);
    waitTimer = null;
  };
  const addChip = (name: string): void => {
    const c = doc.createElement('span');
    c.className = 'bsa-touch-chip';
    c.textContent = name.slice(0, 60);
    c.dataset.state = 'wait';
    list.append(c);
    chips.hidden = false;
    if (waitTimer) clearTimeout(waitTimer);
    // No path on Claude's screen after a while: the file did not arrive (the cockpit names the reason).
    waitTimer = setTimeout(() => {
      waitTimer = null;
      for (const x of list.querySelectorAll<HTMLElement>('[data-state=wait]')) {
        x.dataset.state = 'failed';
        x.title = 'Nicht angehängt, Grund im Hinweis über dem Terminal';
      }
    }, ATTACH_WAIT_MS);
  };
  drop.addEventListener('click', () => {
    if (list.querySelector('[data-state=ok]')) send('\x15');
    clearChips();
  });
  bar.addEventListener('bsa-attached', () => {
    for (const x of list.querySelectorAll<HTMLElement>('[data-state=wait]')) x.dataset.state = 'ok';
  });
  const go = doc.createElement('button');
  go.type = 'button';
  go.className = 'bsa-touch-send';
  const refresh = (): void => {
    const stop = bar.classList.contains('bsa-busy') && field.value === '';
    go.textContent = stop ? '\u25A0' : '\u2191';
    go.classList.toggle('bsa-stop', stop);
    go.setAttribute('aria-label', stop ? 'Stopp' : 'Senden');
    go.title = stop ? 'Claude anhalten (Esc)' : 'Senden';
  };
  bar.addEventListener('bsa-refresh', refresh);
  field.addEventListener('input', refresh);
  // Security review 9.1.0 (L6): a second tap right after "stop" sends nothing (Esc Esc would open Claude's rewind menu).
  let stoppedAt = 0;
  const submit = (): void => {
    const text = field.value;
    if (text === '' && Date.now() - stoppedAt < STOP_PAUSE_MS) return;
    field.value = '';
    clearChips();
    refresh();
    if (text === '' && go.classList.contains('bsa-stop')) {
      stoppedAt = Date.now();
      return send('\x1b');
    }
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
  refresh();
  if (onFiles) {
    const pick = doc.createElement('input');
    pick.type = 'file';
    pick.accept = PICK_ACCEPT;
    pick.hidden = true;
    pick.addEventListener('change', () => {
      const f = pick.files?.[0];
      if (f) {
        addChip(f.name || 'Datei');
        onFiles(pick.files!);
      }
      pick.value = '';
    });
    const add = doc.createElement('button');
    add.type = 'button';
    add.className = 'bsa-touch-add';
    add.textContent = '+';
    add.setAttribute('aria-label', 'Datei anhängen');
    add.title = 'Bild oder Datei anhängen (Bilder, PDF, Office, Text; bis 10 MB)';
    add.addEventListener('click', () => pick.click());
    row.append(add, pick);
  }
  row.append(field, go);
  bar.append(chips, row);
  return bar;
}

/** 9.1.0: how long a picked file may take to show as a path in Claude's input before its card says it failed. */
export const ATTACH_WAIT_MS = 15_000;
/** 9.1.0: after a stop, taps on the empty line wait this long (no Esc Esc, no stray Enter). */
export const STOP_PAUSE_MS = 1_000;
/** 9.1.0: a path of the cockpit's attachment folders on the screen (Linux or the person's Windows computer). */
export const ATTACHED_PATH = /[/\\]arbeit[/\\](bilder|dateien)[/\\]/;

/** 9.1.0: tells the input line that an attachment's path is now in Claude's input (its card turns from waiting to ok). */
export function touchAttached(bar: HTMLElement): void {
  bar.dispatchEvent(new Event('bsa-attached'));
}

/** 9.1.0: what the "+" offers: pictures and the documents the server takes (each checked there by its content). */
export const PICK_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,.pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.txt,.md,.csv,.json';

/** 9.1.0: Claude works (its status line offers "esc to interrupt"); the round button then stops it while the line is empty. */
export function setTouchBusy(bar: HTMLElement, busy: boolean): void {
  if (bar.classList.contains('bsa-busy') === busy) return;
  bar.classList.toggle('bsa-busy', busy);
  bar.dispatchEvent(new Event('bsa-refresh'));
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

/** 9.1.0: one row of the terminal screen for `findPromptBox`: its text and whether the cell at a column holds typed text. */
export interface ScreenRow {
  text: string;
  /** True when the cell holds a visible character that is not dim (Claude's placeholder is dim). */
  typed: (x: number) => boolean;
}

const RULE = /^─{10,}$/;
const MARK = /^\s*[>❯]/;

/**
 * 9.1.0 (phone test 08.12.): where Claude Code's own input box stands at the bottom of the screen while it is empty, as
 * row indexes into `rows` (top rule, prompt line, bottom rule), or null. On a phone the input line of the widget covers
 * it there. Anything else (text in the box, a menu or a question in its place, a box of several lines) gives null, so
 * the cover goes and nothing Claude shows is hidden. Only the last `look` rows are searched.
 */
export function findPromptBox(rows: ScreenRow[], cols: number, look = 12): { top: number; bottom: number } | null {
  const isRule = (r: ScreenRow | undefined): boolean => !!r && RULE.test(r.text.trim()) && r.text.trim().length >= cols / 2;
  for (let b = rows.length - 1; b >= Math.max(2, rows.length - look); b--) {
    if (!isRule(rows[b])) continue;
    const line = rows[b - 1];
    if (!line || !isRule(rows[b - 2]) || !MARK.test(line.text)) return null;
    const start = line.text.search(/[>❯]/) + 1;
    for (let x = start; x < line.text.length; x++) if (line.typed(x)) return null;
    return { top: b - 2, bottom: b };
  }
  return null;
}

/**
 * 9.1.0 (security re-check, L5): the text of Claude Code's current input line (the one-line box between two rules at the
 * bottom), typed or not, or null. Only this line tells that an attachment's path arrived; earlier prompts in the history
 * above also start with ">" and must not count.
 */
export function promptLine(rows: ScreenRow[], cols: number, look = 12): string | null {
  const isRule = (r: ScreenRow | undefined): boolean => !!r && RULE.test(r.text.trim()) && r.text.trim().length >= cols / 2;
  for (let b = rows.length - 1; b >= Math.max(2, rows.length - look); b--) {
    if (!isRule(rows[b])) continue;
    const line = rows[b - 1];
    return line && isRule(rows[b - 2]) && MARK.test(line.text) ? line.text : null;
  }
  return null;
}
