/**
 * The narrow call channel of extensions (6.9). Each method names the right it needs; a method that is not in this
 * table does not exist. `server` methods are decided by the server (`POST /v3/vaults/<v>/ext/<id>/rpc` from the page,
 * or directly from the sandbox of the server part); `page` methods are carried out by the page itself (they touch only
 * what the person sees). The page checks `page` methods and pre-checks `server` methods; the server checks again.
 *
 * `path` means: the method takes `args.path` and the right must cover that note's folder.
 */

export type Need =
  | { right: 'none' }
  | { right: 'notes:read'; path: boolean }
  | { right: 'notes:write'; path: boolean }
  | { right: 'index:read' | 'ui:view' | 'ui:command' | 'editor:decorate' | 'schedule' | 'agent:config' | 'process:terminal' }
  | { right: 'net' }
  | { right: 'server' };

export interface MethodSpec {
  side: 'server' | 'page';
  need: Need;
  /** May the sandboxed server part call it (the page-only ones it cannot)? */
  guest: boolean;
}

export const RPC_METHODS: Readonly<Record<string, MethodSpec>> = Object.freeze({
  'notes.list': { side: 'server', need: { right: 'notes:read', path: false }, guest: true },
  'notes.read': { side: 'server', need: { right: 'notes:read', path: true }, guest: true },
  'notes.write': { side: 'server', need: { right: 'notes:write', path: true }, guest: true },
  'notes.append': { side: 'server', need: { right: 'notes:write', path: true }, guest: true },
  'index.tags': { side: 'server', need: { right: 'index:read' }, guest: true },
  'index.tasks': { side: 'server', need: { right: 'index:read' }, guest: true },
  'index.backlinks': { side: 'server', need: { right: 'index:read' }, guest: true },
  'storage.get': { side: 'server', need: { right: 'none' }, guest: true },
  'storage.set': { side: 'server', need: { right: 'none' }, guest: true },
  'storage.delete': { side: 'server', need: { right: 'none' }, guest: true },
  'storage.keys': { side: 'server', need: { right: 'none' }, guest: true },
  'settings.get': { side: 'server', need: { right: 'none' }, guest: true },
  'net.fetch': { side: 'server', need: { right: 'net' }, guest: true },
  'server.call': { side: 'server', need: { right: 'server' }, guest: false },
  'agent.list': { side: 'server', need: { right: 'agent:config' }, guest: false },
  'agent.read': { side: 'server', need: { right: 'agent:config' }, guest: false },
  'agent.write': { side: 'server', need: { right: 'agent:config' }, guest: false },
  'schedule.list': { side: 'server', need: { right: 'schedule' }, guest: false },
  'schedule.set': { side: 'server', need: { right: 'schedule' }, guest: false },
  'schedule.runNow': { side: 'server', need: { right: 'schedule' }, guest: false },
  log: { side: 'server', need: { right: 'none' }, guest: true },
  'ui.status': { side: 'page', need: { right: 'ui:view' }, guest: false },
  'ui.notice': { side: 'page', need: { right: 'none' }, guest: false },
  // 7.1: a declared view of the extension in its own browser window.
  'ui.window': { side: 'page', need: { right: 'ui:view' }, guest: false },
  // 8.4.0: the agent's mark next to the app's logo (the page allows it only for the built-in Agenten-Cockpit).
  'ui.brand': { side: 'page', need: { right: 'ui:view' }, guest: false },
  // 8.4.1: a J/A chat surface reads its answers aloud (only the built-in Agenten-Cockpit, J/A edition; the device's own voice).
  'ui.speak': { side: 'page', need: { right: 'ui:view' }, guest: false },
  'ui.openNote': { side: 'page', need: { right: 'notes:read', path: true }, guest: false },
  'editor.reveal': { side: 'page', need: { right: 'ui:view' }, guest: false },
  'editor.active': { side: 'page', need: { right: 'notes:read', path: false }, guest: false },
  'terminal.open': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  'terminal.write': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  'terminal.resize': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  'terminal.close': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  // 7.1 (Agenten-Cockpit): the person's running sessions of this extension, take one again, let one go without ending it.
  'terminal.list': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  'terminal.attach': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  'terminal.detach': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  // 7.1: a new name for one of the frame's sessions (a renamed tab), kept by the server.
  'terminal.rename': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  // 7.2: the image the person just dropped or pasted into the frame's terminal widget goes to one of the frame's sessions.
  'terminal.file': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  // 7.6: the person's projects (folders in their own work folder) where Claude starts now (server or computer).
  'terminal.projects': { side: 'page', need: { right: 'process:terminal' }, guest: false },
  // 8.7.0: which of the person's computers new Claude sessions try first.
  'terminal.machine': { side: 'page', need: { right: 'process:terminal' }, guest: false },
});

export function methodSpec(name: unknown): MethodSpec | null {
  if (typeof name !== 'string' || !Object.hasOwn(RPC_METHODS, name)) return null;
  return RPC_METHODS[name] ?? null;
}

/** Limits of the channel, the same on both ends. */
export const RPC_LIMITS = Object.freeze({
  /** Bytes of one JSON message (call or answer). */
  message: 1024 * 1024,
  /** Calls one extension may have open at a time. */
  concurrent: 16,
  /** Calls per extension per minute (page and sandbox each). */
  perMinute: 600,
  /** Keys and values of the data store. */
  storageKey: 120,
  storageValue: 256 * 1024,
  storageTotal: 4 * 1024 * 1024,
  storageKeys: 1000,
});

/** The events an extension's frames can receive from the page. */
export const FRAME_EVENTS = ['init', 'active', 'terminal.data', 'terminal.exit', 'settings', 'theme'] as const;
