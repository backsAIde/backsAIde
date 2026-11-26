import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

/**
 * The terminal widget of the frame runtime (review 6.9c, R69C-4), bundled as `ext/_runtime/terminal.js` (+ `.css`) and
 * loaded by frame-runtime.ts with the frame's nonce only when an extension's interface has a `data-terminal` element.
 * It only draws and reports keys and sizes; opening sessions and moving their bytes stays with the extension's worker
 * and the page (which checks every call).
 */
(window as unknown as { __bsaTerminal: unknown }).__bsaTerminal = Object.freeze({
  open(el: HTMLElement, onInput: (d: string) => void, onResize: (cols: number, rows: number) => void, onLink: (url: string) => void, onScreen: (text: string) => void = () => undefined) {
    // 7.1: links the program marks (OSC 8, e.g. Claude Code's sign-in link) go to the page; the sandboxed frame may not
    // open windows itself, and xterm's own handler would ask with confirm(), which the sandbox blocks.
    const term = new Terminal({ cursorBlink: true, fontSize: 13, convertEol: false, theme: { background: '#121113' }, linkHandler: { activate: (_e, uri) => onLink(uri) } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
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
    term.onData(onInput);
    term.onResize(({ cols, rows }) => onResize(cols, rows));
    new ResizeObserver(() => fit.fit()).observe(el);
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
      focus: () => term.focus(),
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
