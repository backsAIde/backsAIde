import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import './frame-terminal.css';
import { ATTACHED_PATH, attachTouchScroll, createTouchInput, findPromptBox, isTouchDevice, pageKeys, promptLine, setTouchBusy, touchAttached } from './touch-input.js';

/**
 * The terminal widget of the frame runtime (review 6.9c, R69C-4), bundled as `ext/_runtime/terminal.js` (+ `.css`) and
 * loaded by frame-runtime.ts with the frame's nonce only when an extension's interface has a `data-terminal` element.
 * It only draws and reports keys and sizes; opening sessions and moving their bytes stays with the extension's worker
 * and the page (which checks every call).
 */
/** 9.0.0: the runtime's own sheet for --bsa-term-top, so the drawn DOM keeps no style attribute. */
let topStyle: HTMLStyleElement | null = null;

/**
 * 9.0.0 (phone test 08.12.): how far down the frame the visible terminal starts, as --bsa-term-top, so a phone can size
 * it to the rest of the pane and the input line under it stays on the screen. A hidden terminal (another tab) reports
 * nothing; the terminal's own height never moves its top, so this cannot feed back into itself.
 */
function watchTop(el: HTMLElement): void {
  const report = (): void => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    const px = Math.round(Math.max(0, Math.min(4000, r.top + window.scrollY)));
    if (!topStyle) (document.head ?? document.documentElement).append((topStyle = document.createElement('style')));
    const css = `:root{--bsa-term-top:${px}px}`;
    if (topStyle.textContent !== css) topStyle.textContent = css;
  };
  new ResizeObserver(report).observe(document.documentElement);
  new ResizeObserver(report).observe(el);
  window.addEventListener('resize', report);
  report();
}

(window as unknown as { __bsaTerminal: unknown }).__bsaTerminal = Object.freeze({
  open(el: HTMLElement, onInput: (d: string) => void, onResize: (cols: number, rows: number) => void, onLink: (url: string) => void, onScreen: (text: string) => void = () => undefined, onFiles?: (files: FileList) => void) {
    // 7.1: links the program marks (OSC 8, e.g. Claude Code's sign-in link) go to the page; the sandboxed frame may not
    // open windows itself, and xterm's own handler would ask with confirm(), which the sandbox blocks.
    const term = new Terminal({ cursorBlink: true, fontSize: 13, convertEol: false, theme: { background: '#121113' }, linkHandler: { activate: (_e, uri) => onLink(uri) } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // 8.7.0: on a touch device the terminal only shows and scrolls; typing goes through an input line under it
    // (touch-input.ts), because Android keyboards type twice into xterm's hidden text area (xterm.js #3600, #4173).
    const touch = isTouchDevice(window);
    let host = el;
    if (touch) {
      host = document.createElement('div');
      host.className = 'bsa-term-screen';
      el.classList.add('bsa-touch');
      el.append(host, createTouchInput(document, onInput, () => term.modes.bracketedPasteMode, onFiles));
      // No keyboard input into xterm at all (it also makes its text area read-only), so nothing can arrive twice.
      term.options.disableStdin = true;
      // 9.0.0 (phone test 08.12.): a tap on the screen goes to the input line, so the keyboard comes where people tap
      // (a drag that scrolls fires no click).
      const field = el.querySelector<HTMLInputElement>('.bsa-touch-field');
      host.addEventListener('click', () => field?.focus());
      // 9.1.0: the box the input line covers sits at the bottom of the output; typing starts there.
      field?.addEventListener('focus', () => term.scrollToBottom());
      watchTop(el);
    }
    term.open(host);
    const area = term.textarea;
    if (touch && area) {
      // A tap on the screen would focus xterm's text area and raise the keyboard; it must not take the focus.
      area.setAttribute('inputmode', 'none');
      area.tabIndex = -1;
      area.addEventListener('focus', () => area.blur());
      const paging = { rest: 0 };
      // A new touch starts paging afresh, so a rest from an earlier drag never adds a key.
      host.addEventListener('touchstart', () => (paging.rest = 0), { passive: true });
      attachTouchScroll(
        host,
        (lines) => {
          const b = term.buffer.active;
          // 8.8.0: the alternate screen has no history here; the program pages itself (Page Up / Page Down).
          if (b.type === 'alternate') {
            const keys = pageKeys(paging, lines, term.rows);
            if (keys) onInput(keys);
            return true;
          }
          if ((lines < 0 && b.viewportY <= 0) || (lines > 0 && b.viewportY >= b.baseY)) return false;
          term.scrollLines(lines);
          return true;
        },
        () => host.clientHeight / Math.max(1, term.rows),
      );
    }
    // 7.1: Ctrl+V pastes like everywhere else (dictation such as Wispr Flow pastes this way). xterm would send ^V to the
    // program instead, and a program on the server cannot see this device's clipboard. AltGr (Ctrl+Alt) stays typing; on
    // a Mac, where Cmd+V pastes, Ctrl+V still sends ^V.
    // 7.4.2: Ctrl+C with marked text copies it (the browser's copy, which xterm fills with its selection) instead of
    // sending ^C; the mark then goes, so the next Ctrl+C stops the program as before. Without marked text Ctrl+C stays ^C.
    // 7.4.4: Ctrl+Shift+C copies too where the browser hands it over (Chrome keeps it for its developer tools, so the
    // cockpit names Ctrl+C only, 7.4.5). Sessions start Claude Code with the mouse left to the terminal
    // (CLAUDE_CODE_DISABLE_MOUSE), so plain marking works there as well.
    // 7.4.4 (UI review): navigator.platform is deprecated; the client hints name the platform ("macOS", "iOS"), the user
    // agent string stays the fallback (Firefox and Safari have no client hints).
    const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.userAgent;
    const mac = /mac|iphone|ipad|\bios\b/i.test(platform);
    term.attachCustomKeyEventHandler((e) => {
      if (mac || e.type !== 'keydown' || !e.ctrlKey || e.altKey || e.metaKey) return true;
      const k = e.key.toLowerCase();
      if (k === 'v') return false;
      if (k === 'c' && term.hasSelection()) {
        // Run the copy command, which xterm fills with its selection, and keep the key from the browser. Ctrl+Shift+C has
        // no copy of its own (Chrome opens the inspector), and a real Ctrl+C did not reach the clipboard through the
        // browser's own copy in the sandboxed frame (real-key test 7.4.4), so both take this way.
        e.preventDefault();
        document.execCommand('copy');
        setTimeout(() => term.clearSelection(), 0);
        return false;
      }
      return true;
    });
    fit.fit();
    // 9.1.0 (phone test 08.12.): on a phone the input line covers Claude Code's own empty input box, so there is one
    // place to type. It is checked a moment after the screen changes; a menu or text in the box uncovers it at once.
    let coverTimer: ReturnType<typeof setTimeout> | null = null;
    const bar = touch ? el.querySelector<HTMLElement>('.bsa-touch-bar') : null;
    const placeCover = (): void => {
      if (!bar) return;
      const b = term.buffer.active;
      const rows = [];
      for (let y = b.baseY; y < b.baseY + term.rows; y++) {
        const line = b.getLine(y);
        rows.push({ text: line?.translateToString(false) ?? '', typed: (x: number) => { const c = line?.getCell(x); return !!c && c.getChars().trim() !== '' && !c.isDim(); } });
      }
      // Security review 9.1.0 (L5, L6): only the lines at the bottom count, and only Claude Code's own screen (its input
      // box between two rules): "busy" from its status line, "attached" from the path in its input line, never from output.
      const tail = rows.slice(-12);
      const claude = tail.some((r) => /^─{10,}$/.test(r.text.trim()));
      setTouchBusy(bar, claude && tail.some((r) => /esc to interrupt/i.test(r.text)));
      if (ATTACHED_PATH.test(promptLine(rows, term.cols) ?? '')) touchAttached(bar);
      const box = findPromptBox(rows, term.cols);
      if (!box) {
        el.classList.remove('bsa-cover');
        bar.style.removeProperty('top');
        bar.style.removeProperty('min-height');
        return;
      }
      el.classList.add('bsa-cover');
      const screenEl = host.querySelector<HTMLElement>('.xterm-screen');
      const rowH = (screenEl?.clientHeight || host.clientHeight) / Math.max(1, term.rows);
      // Where the box is on the screen now (the history may be scrolled up; then the line sits at the bottom).
      const shown = b.baseY + box.top - b.viewportY;
      const height = (box.bottom - box.top + 1) * rowH;
      const top = shown >= 0 && shown + 3 <= term.rows ? host.offsetTop + shown * rowH : host.offsetTop + host.clientHeight - height;
      bar.style.top = `${Math.round(top)}px`;
      bar.style.minHeight = `${Math.round(height)}px`;
    };
    const checkCover = (): void => {
      if (!bar || coverTimer) return;
      coverTimer = setTimeout(() => {
        coverTimer = null;
        placeCover();
      }, 150);
    };
    if (bar) {
      term.onRender(checkCover);
      term.onScroll(checkCover);
      term.onResize(checkCover);
    }
    term.onData(onInput);
    term.onResize(({ cols, rows }) => onResize(cols, rows));
    new ResizeObserver(() => fit.fit()).observe(host);
    // 7.7.1: the last lines on the screen as text, at most every 1.5 s and only when they changed. Programs like Claude
    // Code redraw only the cells that change, so a status line is never whole in the byte stream; the screen has it.
    let lastScreen = '';
    let screenTimer: ReturnType<typeof setTimeout> | null = null;
    const screen = (): void => {
      if (screenTimer) return;
      screenTimer = setTimeout(() => {
        screenTimer = null;
        const b = term.buffer.active;
        const lines: string[] = [];
        for (let y = Math.max(0, b.baseY + term.rows - 8); y < b.baseY + term.rows; y++) {
          const l = b.getLine(y)?.translateToString(true) ?? '';
          if (l.trim()) lines.push(l.slice(0, 300));
        }
        const text = lines.join('\n').slice(0, 2000);
        if (text !== lastScreen) {
          lastScreen = text;
          onScreen(text);
        }
      }, 1500);
    };
    return {
      write: (d: string) => term.write(d, screen),
      reset: () => term.reset(),
      // 8.7.0: on a touch device a focus request would raise the keyboard unasked; the person taps the input line.
      focus: () => {
        if (!touch) term.focus();
      },
      size: () => ({ cols: term.cols, rows: term.rows }),
      // 7.1: font size and colours (already checked by the runtime: number in range, #rrggbb only).
      options: (o: { fontSize?: number; theme?: Record<string, string> }) => {
        if (o.fontSize !== undefined) term.options.fontSize = o.fontSize;
        if (o.theme) term.options.theme = { background: '#121113', ...o.theme };
        fit.fit();
      },
    };
  },
});
