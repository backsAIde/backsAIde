/**
 * 8.0.0: further MCP servers a person adds for Claude in the Agenten-Cockpit (owner's wish 25.11.2026). Only remote
 * servers by web address (https); servers that run as a program come later and only with the admin's release. The key
 * is kept encrypted on the server and only written into the person's own Claude configuration when a session starts.
 */

export interface McpServerEntry {
  name: string;
  url: string;
  /** A bearer key for the server, or absent. Never sent back to the page. */
  token?: string;
}

export const MCP_SERVER_LIMIT = 10;
const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** Names Claude or backsAIde use themselves. */
const RESERVED = new Set(['backsaide', 'claude', 'anthropic']);

export function mcpNameOk(x: unknown): x is string {
  return typeof x === 'string' && NAME.test(x) && !RESERVED.has(x);
}

/** https only, no user or password in the address, at most 2000 characters. */
export function mcpUrlOk(x: unknown): x is string {
  if (typeof x !== 'string' || x.length > 2000) return false;
  try {
    const u = new URL(x);
    return u.protocol === 'https:' && u.username === '' && u.password === '' && u.hostname !== '';
  } catch {
    return false;
  }
}

/** Printable ASCII without spaces at the ends, at most 4096 characters (it goes into an HTTP header). */
export function mcpTokenOk(x: unknown): x is string {
  return typeof x === 'string' && x.length >= 1 && x.length <= 4096 && /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(x);
}

/** A checked list (bad entries are dropped, at most MCP_SERVER_LIMIT, names unique). */
export function cleanMcpServers(raw: unknown): McpServerEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: McpServerEntry[] = [];
  const names = new Set<string>();
  for (const e of raw) {
    if (out.length >= MCP_SERVER_LIMIT) break;
    if (typeof e !== 'object' || e === null) continue;
    const r = e as Record<string, unknown>;
    if (!mcpNameOk(r.name) || !mcpUrlOk(r.url) || names.has(r.name)) continue;
    if (r.token !== undefined && !mcpTokenOk(r.token)) continue;
    names.add(r.name);
    out.push({ name: r.name, url: r.url, ...(r.token !== undefined ? { token: r.token } : {}) });
  }
  return out;
}

/** The entries as Claude Code's `mcpServers` (remote HTTP servers). */
export function mcpServersConfig(list: readonly McpServerEntry[]): Record<string, unknown> {
  return Object.fromEntries(list.map((s) => [s.name, { type: 'http', url: s.url, ...(s.token ? { headers: { Authorization: `Bearer ${s.token}` } } : {}) }]));
}
