/**
 * Permissions of extensions (6.9, roadmap B.7). An extension declares every right it needs in its manifest as a
 * string; the vault owner confirms them per vault, the high-privilege ones need the server admin first. These pure
 * functions are used by the server (the one place that decides) and by the page (which only shows and pre-checks).
 *
 * Grammar (exact, nothing else is a permission):
 *   notes:read:<folder>    notes:write:<folder>     folder "/" is the whole vault, else a folder path
 *   index:read  ui:view  ui:command  ui:codeblock  editor:decorate  schedule
 *   net:<host>             a DNS host name (lower case, no port, no wildcard, no IP address)
 *   secret:<name>@<host>   [a-z0-9_-], 1 to 40 characters, bound to one DNS host (as net:); review 6.9c R69C-3
 *   process:terminal  agent:config                         high privilege
 *   process:run:<program>  [a-z0-9._-], 1 to 40 characters  high privilege
 */

export type SimpleKind = 'index:read' | 'ui:view' | 'ui:command' | 'ui:codeblock' | 'editor:decorate' | 'schedule' | 'process:terminal' | 'agent:config';

export type Permission =
  | { kind: 'notes:read' | 'notes:write'; folder: string }
  | { kind: SimpleKind }
  | { kind: 'net'; host: string }
  | { kind: 'secret'; name: string; host: string }
  | { kind: 'process:run'; program: string };

export const SIMPLE_KINDS: readonly SimpleKind[] = ['index:read', 'ui:view', 'ui:command', 'ui:codeblock', 'editor:decorate', 'schedule', 'process:terminal', 'agent:config'];

/** Rights only the server admin can release (and then the vault owner confirms them as well). */
export const HIGH_PRIVILEGE: readonly string[] = ['process:terminal', 'process:run', 'agent:config'];

export const MAX_PERMISSIONS = 40;
const SECRET = /^[a-z0-9_-]{1,40}$/;
const PROGRAM = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

export class PermissionError extends Error {
  constructor(readonly permission: string, reason: string) {
    super(`${reason}: ${permission.slice(0, 80)}`);
  }
}

/**
 * A folder scope as rules use it: NFC, no leading or trailing slash, no empty, "." or ".." parts, no backslash or
 * control character. "/" (or "") is the whole vault and comes back as ''. Null when the folder is not acceptable.
 */
export function cleanScope(raw: string): string | null {
  if (raw === '/' || raw === '') return '';
  const f = raw.normalize('NFC');
  if (f.length > 200 || f.startsWith('/') || f.endsWith('/')) return null;
   
  if (/[\u0000-\u001f\u007f\\]/.test(f)) return null;
  if (f.split('/').some((s) => s === '' || s === '.' || s === '..' || s.trim() !== s)) return null;
  return f;
}

/** A DNS host name: lower case labels, at least one dot, no IP address, no port, nothing else. */
export function cleanHost(raw: string): string | null {
  const h = raw.toLowerCase();
  if (h.length > 253 || h !== raw) return null;
  const labels = h.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  // The last label of a real name is never all digits (rules out 127.0.0.1 and other address forms).
  if (/^[0-9]+$/.test(labels[labels.length - 1] ?? '')) return null;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return null;
  return h;
}

/** Parses one declared permission; throws PermissionError when it is not exactly in the grammar. */
export function parsePermission(raw: unknown): Permission {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 260) throw new PermissionError(String(raw), 'not a permission');
  for (const kind of ['notes:read', 'notes:write'] as const) {
    if (raw.startsWith(`${kind}:`)) {
      const folder = cleanScope(raw.slice(kind.length + 1));
      if (folder === null || raw.length === kind.length + 1) throw new PermissionError(raw, 'bad folder');
      return { kind, folder };
    }
  }
  if ((SIMPLE_KINDS as readonly string[]).includes(raw)) return { kind: raw as SimpleKind };
  if (raw.startsWith('net:')) {
    const host = cleanHost(raw.slice(4));
    if (!host) throw new PermissionError(raw, 'bad host');
    return { kind: 'net', host };
  }
  if (raw.startsWith('secret:')) {
    // Review 6.9c (R69C-3): a secret is bound to the host it may go to. An old declaration without host is refused, so
    // the extension has to declare it again (and the owner confirms the binding).
    const at = raw.indexOf('@');
    if (at < 0) throw new PermissionError(raw, 'secret needs its host (secret:<name>@<host>)');
    const name = raw.slice(7, at);
    if (!SECRET.test(name)) throw new PermissionError(raw, 'bad secret name');
    const host = cleanHost(raw.slice(at + 1));
    if (!host) throw new PermissionError(raw, 'bad host');
    return { kind: 'secret', name, host };
  }
  if (raw.startsWith('process:run:')) {
    const program = raw.slice(12);
    if (!PROGRAM.test(program)) throw new PermissionError(raw, 'bad program');
    return { kind: 'process:run', program };
  }
  throw new PermissionError(raw, 'unknown permission');
}

/** The canonical string of a permission (what is stored and compared). */
export function permissionString(p: Permission): string {
  switch (p.kind) {
    case 'notes:read':
    case 'notes:write':
      return `${p.kind}:${p.folder === '' ? '/' : p.folder}`;
    case 'net':
      return `net:${p.host}`;
    case 'secret':
      return `secret:${p.name}@${p.host}`;
    case 'process:run':
      return `process:run:${p.program}`;
    default:
      return p.kind;
  }
}

export function isHighPrivilege(p: Permission): boolean {
  return HIGH_PRIVILEGE.includes(p.kind);
}

/** Is the note path inside the folder scope? Whole path segments only (`Projekte` never covers `Projekte-Privat/x`). */
export function scopeCovers(folder: string, path: string): boolean {
  const p = path.normalize('NFC');
  if (folder === '') return true;
  return p === folder || p.startsWith(`${folder}/`);
}

/** The set of rights an extension holds in a vault, with quick questions on it. */
export class PermissionSet {
  readonly list: readonly Permission[];
  private readonly simple = new Set<string>();

  constructor(perms: readonly Permission[]) {
    this.list = perms;
    for (const p of perms) this.simple.add(permissionString(p));
  }

  static parse(raw: readonly string[]): PermissionSet {
    return new PermissionSet(raw.map(parsePermission));
  }

  has(kind: SimpleKind): boolean {
    return this.simple.has(kind);
  }

  canRead(path: string): boolean {
    return this.list.some((p) => (p.kind === 'notes:read' || p.kind === 'notes:write') && scopeCovers(p.folder, path));
  }

  canWrite(path: string): boolean {
    return this.list.some((p) => p.kind === 'notes:write' && scopeCovers(p.folder, path));
  }

  /** Does any declared read scope reach into this folder at all (for listing)? */
  readsAny(): boolean {
    return this.list.some((p) => p.kind === 'notes:read' || p.kind === 'notes:write');
  }

  net(host: string): boolean {
    return this.simple.has(`net:${host.toLowerCase()}`);
  }

  /** May the secret `name` go into a request to `host`? */
  secret(name: string, host: string): boolean {
    return this.simple.has(`secret:${name}@${host.toLowerCase()}`);
  }

  run(program: string): boolean {
    return this.simple.has(`process:run:${program}`);
  }

  strings(): string[] {
    return this.list.map(permissionString);
  }

  highPrivilege(): string[] {
    return this.list.filter(isHighPrivilege).map(permissionString);
  }
}
