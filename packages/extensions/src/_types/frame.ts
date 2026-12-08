/**
 * The interface our own extensions see in their page part (6.9): the `bsa` object of packages/ui/src/ext/frame-worker.ts.
 * Since review 6.9c (R69C-4) a page part runs in a Worker: no `window`, no `document`. It describes its interface as
 * HTML (`bsa.ui.render`, cleaned and drawn by the frame runtime) and gets clicks and inputs back (`bsa.ui.onEvent`).
 * Typed here so the page parts are checked like the rest of the code.
 */

export interface ActiveNote {
  path: string | null;
  text?: string;
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export interface CommandContext {
  path: string | null;
  text?: string;
  selection?: { from: number; to: number };
}

export interface FrameInit {
  ext: { id: string; name: string; version: string };
  perms: string[];
  role: 'background' | 'view' | 'block';
  view?: string;
  theme: 'light' | 'dark';
}

/** A click, input or change of an element with `data-action`, or input and size of the terminal widget. */
export interface UiEvent {
  /** 7.2: terminal.file, a file dropped or pasted into the widget `id` (value: its name, empty when it is no image); 8.4.0: also into a box `<div data-filedrop="id">`. A `<textarea data-submit="enter">` reports Enter (without Shift) and Escape as the clicks `enter`/`escape`, like a one-line field. */
  kind: 'click' | 'input' | 'change' | 'terminal.input' | 'terminal.resize' | 'terminal.file' | 'terminal.screen';
  action: string;
  id: string;
  value?: string;
  checked?: boolean;
  cols?: number;
  rows?: number;
}

export interface Bsa {
  ready: Promise<FrameInit>;
  call(method: string, args?: unknown): Promise<unknown>;
  notes: {
    list(folder?: string): Promise<unknown>;
    read(path: string): Promise<unknown>;
    write(path: string, content: string, baseRev?: number | null): Promise<unknown>;
    append(path: string, text: string): Promise<unknown>;
  };
  settings(): Promise<unknown>;
  server(name: string, args?: unknown): Promise<unknown>;
  ui: {
    status(text: string): Promise<unknown>;
    notice(text: string): Promise<unknown>;
    /** 7.1: one of the extension's own views in its own browser window (second screen). */
    window(view: string): Promise<unknown>;
    openNote(path: string): Promise<unknown>;
    /** Draws the frame's interface (or the inside of the element with id `target`). */
    render(html: string, target?: string): void;
    set(id: string, props: { text?: string; value?: string; checked?: boolean; disabled?: boolean; hidden?: boolean; open?: boolean }): void;
    onEvent(fn: (e: UiEvent) => void): void;
    /** The runtime's terminal widget (`<div data-terminal="name">`). */
    /** 7.1: 'options' sets font size (10-28) and colours (#rrggbb) of the widget, data as JSON. */
    terminal(name: string, op: 'write' | 'reset' | 'focus' | 'options', data?: string): void;
    /**
     * 8.4.0: the runtime's face widget (`<div data-face="board|neural|radial|rain" data-id="id">`, J/A only).
     * level 0..1, samples at most 64 numbers (int16 scale), alert a short text, label at most 20 of A-Z a-z 0-9 space dot.
     */
    face(id: string, state: { state: 'idle' | 'listening' | 'thinking' | 'speaking'; level?: number; samples?: number[]; alert?: string; label?: string }): void;
    /** 8.4.0: the agent's mark next to the app's logo; only for the built-in Agenten-Cockpit. */
    brand(kind: 'agentic-os' | 'jarvis' | null): Promise<unknown>;
    /** 8.4.1: reads a text aloud with the device's voice (null stops); only the built-in Agenten-Cockpit (J/A). */
    speak(text: string | null): Promise<unknown>;
  };
  editor: { reveal(line: number): Promise<unknown>; active(): Promise<unknown> };
  terminal: {
    /**
     * 8.4.0: `chat: true` (only with program 'claude', not with `app`) starts Claude Code as a chat session
     * (stream-json): every `terminal.data` then carries one or more whole JSON lines, each ending in "\n" (after a
     * re-attach the kept lines again, without partial tokens), and `write` takes one JSON line per message (a user
     * message, the answer to a `can_use_tool` question, or an interrupt; the server refuses everything else).
     * `resume`: the id (UUID) of one of the person's Claude sessions to go on with (chat only).
     */
    open(o?: { program?: string; cols?: number; rows?: number; title?: string; agent?: string; project?: string; app?: boolean; chat?: boolean; resume?: string }): Promise<unknown>;
    /** 7.6.0: the person's project folders where Claude runs for them now: { place: 'pc' | 'server', names }. */
    projects(): Promise<unknown>;
    /** 8.7.0: which of the person's computers (an id of `projects().machines`) new sessions try first; null: pairing order. */
    machine(id: string | null): Promise<unknown>;
    write(id: string, data: string): Promise<unknown>;
    resize(id: string, cols: number, rows: number): Promise<unknown>;
    close(id: string): Promise<unknown>;
    /** 7.1: the person's running sessions of this extension (id, program, title, since, attached; 8.4.0: chat). */
    list(): Promise<unknown>;
    /** 7.1: takes a running session again; its output so far arrives as terminal.data. */
    attach(id: string): Promise<unknown>;
    /** 7.1: lets go of a session; it keeps running on the server. */
    detach(id: string): Promise<unknown>;
    /** 7.1: a new name for a session (a renamed tab); the server keeps it for the list after a reload. */
    rename(id: string, title: string): Promise<unknown>;
    /** 7.2: the image just dropped or pasted into the frame goes to this session; answers its path on the server. */
    file(id: string): Promise<unknown>;
  };
  /** 7.1: write with `{ create: true }` never replaces a file that is there (refused with conflict). */
  agent: { list(kind: string): Promise<unknown>; read(kind: string, name: string): Promise<unknown>; write(kind: string, name: string, content: string, o?: { create?: boolean }): Promise<unknown> };
  schedule: { list(): Promise<unknown>; set(s: { id: string; on: boolean; every: number; params?: Record<string, string> }): Promise<unknown>; runNow(id: string): Promise<unknown> };
  on(name: string, fn: (payload: unknown) => void): void;
  register: {
    command(id: string, fn: (ctx: CommandContext) => unknown): void;
    codeBlock(lang: string, fn: (p: { lang: string; source: string; path: string }) => unknown): void;
    postProcess(fn: (p: { path: string; text: string | null }) => unknown): void;
    decorate(fn: (p: { path: string; text: string }) => unknown): void;
    complete(fn: (p: { path: string; before: string; trigger: string }) => unknown): void;
  };
  height(px: number): void;
}

export function bsa(): Bsa {
  return (globalThis as unknown as { bsa: Bsa }).bsa;
}

/** Escapes text for HTML the page or the frame runtime sanitizes anyway (code blocks, views, the frame's interface). */
export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
