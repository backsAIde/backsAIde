/**
 * The start of every extension Worker (review 6.9c, R69C-4). The frame runtime turns this function into text
 * (`String(workerMain)`) and puts it in front of the extension's script in one Blob, so it must not use anything from
 * outside its own body. It offers the extension the global `bsa` (the same interface as before 6.9c, plus `bsa.ui`
 * for the frame's interface) and talks only to the frame runtime with postMessage.
 *
 * A dedicated Worker has no DOM, no frames and no WebRTC; its CSP is the frame's (no network, no script URLs, no eval).
 */
export function workerMain(): void {
  type Handler = (payload: unknown) => unknown;
  interface Msg {
    type: string;
    [k: string]: unknown;
  }
  const scope = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null };
  const post = (m: Msg): void => scope.postMessage(m);
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const handlers: Record<string, Map<string, Handler>> = { command: new Map(), render: new Map(), postprocess: new Map(), decorate: new Map(), complete: new Map(), baseView: new Map() };
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const uiListeners = new Set<(e: unknown) => void>();
  let nextId = 1;
  let init: unknown = null;
  let readyResolve: (i: unknown) => void = () => undefined;
  const ready = new Promise<unknown>((r) => (readyResolve = r));

  const call = (method: string, args?: unknown): Promise<unknown> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      post({ type: 'rpc', id, method, args: args ?? null });
    });
  };

  scope.onmessage = (e: MessageEvent): void => {
    const m = e.data as Msg;
    if (!m || typeof m.type !== 'string') return;
    if (m.type === 'init') {
      init = m;
      readyResolve(m);
    } else if (m.type === 'reply') {
      const p = pending.get(m.id as number);
      pending.delete(m.id as number);
      if (p) {
        if (m.ok) p.resolve(m.value);
        else p.reject(new Error(typeof m.value === 'string' ? m.value : 'refused'));
      }
    } else if (m.type === 'event') {
      for (const fn of listeners.get(m.name as string) ?? []) fn(m.payload);
    } else if (m.type === 'ui.event') {
      for (const fn of uiListeners) fn(m);
    } else if (m.type === 'request') {
      const h = handlers[m.kind as string]?.get(m.name as string);
      void (async () => {
        try {
          if (!h) throw new Error('no handler');
          post({ type: 'response', id: m.id, ok: true, value: (await h(m.payload)) ?? null });
        } catch (err) {
          post({ type: 'response', id: m.id, ok: false, value: err instanceof Error ? err.message : 'error' });
        }
      })();
    }
  };

  const reg = (kind: string, what: string) => (name: string, fn: Handler): void => {
    handlers[kind]?.set(name, fn);
    post({ type: 'register', what, name });
  };

  const bsa = Object.freeze({
    ready,
    get init(): unknown {
      return init;
    },
    call,
    notes: Object.freeze({
      list: (folder = '') => call('notes.list', { folder }),
      read: (path: string) => call('notes.read', { path }),
      write: (path: string, content: string, baseRev: number | null = null) => call('notes.write', { path, content, baseRev }),
      append: (path: string, text: string) => call('notes.append', { path, text }),
    }),
    index: Object.freeze({ tags: () => call('index.tags'), tasks: () => call('index.tasks'), backlinks: (path: string) => call('index.backlinks', { path }) }),
    storage: Object.freeze({
      get: (key: string) => call('storage.get', { key }),
      set: (key: string, value: unknown) => call('storage.set', { key, value }),
      delete: (key: string) => call('storage.delete', { key }),
    }),
    settings: () => call('settings.get'),
    server: (name: string, args?: unknown) => call('server.call', { name, args: args ?? null }),
    ui: Object.freeze({
      status: (text: string) => call('ui.status', { text }),
      notice: (text: string) => call('ui.notice', { text }),
      openNote: (path: string) => call('ui.openNote', { path }),
      /** Draws the frame's interface (or the inside of the element with id `target`); the runtime cleans the HTML. */
      render: (html: string, target?: string): void => post({ type: 'ui.render', html: String(html), ...(target ? { target: String(target) } : {}) }),
      /** Changes text, value, checked, disabled or hidden of one element by id. */
      set: (id: string, props: { text?: string; value?: string; checked?: boolean; disabled?: boolean; hidden?: boolean; open?: boolean }): void => post({ type: 'ui.set', id: String(id), ...props }),
      /** Events of elements with `data-action` (click, input, change) and of the terminal widget. */
      onEvent: (fn: (e: unknown) => void): void => void uiListeners.add(fn),
      /** The runtime's terminal widget (`<div data-terminal="name">`). */
      // 7.1: one of the extension's own views in its own browser window (second screen).
      window: (view: string) => call('ui.window', { view }),
      // 7.1: 'options' sets font size and colours of the widget (data: JSON, checked by the runtime).
      terminal: (name: string, op: 'write' | 'reset' | 'focus' | 'options', data?: string): void => post({ type: 'ui.terminal', name: String(name), op, ...(data !== undefined ? { data: String(data) } : {}) }),
      // 8.4.0: the runtime's face widget (`<div data-face="neural" data-id="id">`); the runtime checks the state.
      face: (id: string, state: unknown): void => post({ type: 'ui.face', id: String(id), state }),
      // 8.4.0: the agent's mark next to the app's logo (only the built-in Agenten-Cockpit; a J/A surface or null).
      brand: (kind: unknown) => call('ui.brand', { kind: kind ?? null }),
      // 8.4.1: reads a text aloud with the device's voice (null stops); only the built-in Agenten-Cockpit (J/A).
      speak: (text: unknown) => call('ui.speak', { text: text ?? null }),
    }),
    editor: Object.freeze({ reveal: (line: number) => call('editor.reveal', { line }), active: () => call('editor.active') }),
    terminal: Object.freeze({
      // 8.4.0: `chat` (Claude only): terminal.data then carries whole stream-json lines; `resume`: a session id to go on with.
      open: (o: { program?: string; cols?: number; rows?: number; title?: string; agent?: string; project?: string; app?: boolean; chat?: boolean; resume?: string } = {}) => call('terminal.open', o),
      // 7.6.0: the person's project folders where Claude runs for them now ({ place, names }).
      projects: () => call('terminal.projects'),
      machine: (id: string | null) => call('terminal.machine', { id }),
      write: (id: string, data: string) => call('terminal.write', { id, data }),
      resize: (id: string, cols: number, rows: number) => call('terminal.resize', { id, cols, rows }),
      close: (id: string) => call('terminal.close', { id }),
      // 7.1: running sessions of this person and extension, take one again, let one go (it keeps running).
      list: () => call('terminal.list'),
      attach: (id: string) => call('terminal.attach', { id }),
      detach: (id: string) => call('terminal.detach', { id }),
      rename: (id: string, title: string) => call('terminal.rename', { id, title }),
      // 7.2: the image just dropped or pasted into the frame goes to this session; answers its path on the server.
      file: (id: string) => call('terminal.file', { id }),
    }),
    agent: Object.freeze({
      list: (kind: string) => call('agent.list', { kind }),
      read: (kind: string, name: string) => call('agent.read', { kind, name }),
      // 7.1: `create` never replaces a file that is there (refused with conflict).
      write: (kind: string, name: string, content: string, o: { create?: boolean } = {}) => call('agent.write', { kind, name, content, ...(o.create === true ? { create: true } : {}) }),
    }),
    schedule: Object.freeze({
      list: () => call('schedule.list'),
      set: (s: { id: string; on: boolean; every: number; params?: Record<string, string> }) => call('schedule.set', s),
      runNow: (id: string) => call('schedule.runNow', { id }),
    }),
    on(name: string, fn: (p: unknown) => void): void {
      let s = listeners.get(name);
      if (!s) listeners.set(name, (s = new Set()));
      s.add(fn);
    },
    register: Object.freeze({
      command: reg('command', 'command'),
      codeBlock: reg('render', 'codeBlock'),
      postProcess: (fn: Handler) => reg('postprocess', 'postProcess')('main', fn),
      decorate: (fn: Handler) => reg('decorate', 'decorate')('main', fn),
      complete: (fn: Handler) => reg('complete', 'complete')('main', fn),
      baseView: reg('baseView', 'baseView'),
    }),
    /** Tells the page how high a view or code block wants to be (the runtime also measures after each drawing). */
    height: (px: number): void => post({ type: 'height', px: Math.max(0, Math.min(4000, Math.round(px))) }),
  });
  Object.defineProperty(self, 'bsa', { value: bsa, writable: false, configurable: false, enumerable: false });
}
