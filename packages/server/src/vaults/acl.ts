import type { ClaudeAccess, ClaudeRule, DirectoryState, RuleRole, VaultRole } from '../users/directory.js';

/**
 * The one place that decides rights (risk 5 of the roadmap: rights live in software, so they are decided here and
 * nowhere else). Pure functions over the directory state, tested as a table.
 *
 * Order: an exception on the note wins over one on its folder (the deepest folder wins), which wins over the vault
 * membership. The owner of a vault always keeps full rights (an exception cannot lock them out). Server admins have
 * no hidden access to vaults they are not a member of: they create users and shared vaults (and own those), but get
 * into another vault only when one of its owners adds them.
 */

export type Access = 'none' | 'read' | 'write' | 'admin';
export const RANK: Readonly<Record<Access, number>> = { none: 0, read: 1, write: 2, admin: 3 };

export const atLeast = (have: Access, need: Access): boolean => RANK[have] >= RANK[need];

export function roleAccess(role: RuleRole | VaultRole | undefined): Access {
  if (role === 'owner') return 'admin';
  if (role === 'editor') return 'write';
  if (role === 'reader') return 'read';
  return 'none';
}

/** Is `path` inside `folder` ('' = everything)? Folders compare whole parts: "Pro" does not contain "Projekte/x.md". */
export function inFolder(path: string, folder: string): boolean {
  if (folder === '') return true;
  return path === folder || path.startsWith(`${folder}/`);
}

/**
 * The folder rule that decides at `path`: the deepest folder on it or above it wins ('' = the whole vault). Rules
 * without a folder (on a note) do not count. Undefined when no folder rule covers the path.
 */
export function deepestRule<R extends { folder?: string }>(rules: readonly R[], path: string): R | undefined {
  let best: { depth: number; rule: R } | undefined;
  for (const r of rules) {
    if (r.folder === undefined || !inFolder(path, r.folder)) continue;
    const depth = r.folder === '' ? 0 : r.folder.split('/').length;
    if (!best || depth > best.depth) best = { depth, rule: r };
  }
  return best?.rule;
}

/** The rights of a user on a note (path and id) or a folder (path only) of a vault. */
export function accessOf(dir: Readonly<DirectoryState>, userId: string, vaultId: string, path: string, noteId?: string): Access {
  const member = dir.memberships.find((m) => m.vaultId === vaultId && m.userId === userId);
  if (member?.role === 'owner') return 'admin';
  // Exceptions refine a membership; without one they give nothing (review 6.1, IR-3).
  if (!member) return 'none';
  const rules = dir.rules.filter((r) => r.vaultId === vaultId && r.userId === userId);
  if (noteId !== undefined) {
    const onNote = rules.find((r) => r.noteId === noteId);
    if (onNote) return roleAccess(onNote.role);
  }
  const best = deepestRule(rules, path);
  if (best) return roleAccess(best.role);
  return roleAccess(member?.role);
}

/** Can the user see anything at all in this vault? Only members can (review 6.1, IR-3: exceptions alone give nothing). */
export function seesVault(dir: Readonly<DirectoryState>, userId: string, vaultId: string): boolean {
  return dir.memberships.some((m) => m.vaultId === vaultId && m.userId === userId);
}

/** The default for a Claude connection without own rules in a personal vault (owner decision: read and append). */
export const CLAUDE_DEFAULT: ClaudeAccess = 'append';
/**
 * The default in a shared vault: none (legal check 6.0): Claude reading notes of other people is a transfer to
 * Anthropic that needs their consent, so the person grants it per vault or folder after the members agreed.
 */
export const CLAUDE_DEFAULT_SHARED: ClaudeAccess = 'none';
export const CLAUDE_RANK: Record<ClaudeAccess, number> = { none: 0, read: 1, append: 2, write: 3 };
/** The Claude rights ordered by rank (index = rank). */
export const CLAUDE_BY_RANK: readonly ClaudeAccess[] = byRank(CLAUDE_RANK);

/** The roles a folder exception gives, ranked like the access they give (see RANK). */
const RULE_RANK: Readonly<Record<'none' | 'reader' | 'editor', number>> = { none: RANK.none, reader: RANK.read, editor: RANK.write };
/** The roles of a folder exception ordered by rank (index = rank). */
export const ROLE_BY_RANK: readonly (keyof typeof RULE_RANK)[] = byRank(RULE_RANK);

/** The keys of a rank table ordered by their rank (the ranks are 0, 1, 2 ...). */
function byRank<K extends string>(ranks: Readonly<Record<K, number>>): K[] {
  const out: K[] = [];
  for (const k in ranks) out[ranks[k]] = k;
  return out;
}

/**
 * The default of a vault: append in a personal vault, none in a shared one. With `userId` (the person of the key):
 * none in every vault the person does not own (review 8.2: a member of somebody else's personal vault does not get
 * "append" there without the owner's consent).
 */
export function claudeDefault(dir: Readonly<DirectoryState>, vaultId: string, userId?: string): ClaudeAccess {
  if (dir.vaults.find((v) => v.id === vaultId)?.kind === 'shared') return CLAUDE_DEFAULT_SHARED;
  return userId === undefined || ownsVault(dir, userId, vaultId) ? CLAUDE_DEFAULT : CLAUDE_DEFAULT_SHARED;
}

/** Is the user an owner of the vault? */
export function ownsVault(dir: Readonly<DirectoryState>, userId: string, vaultId: string): boolean {
  return dir.memberships.some((m) => m.vaultId === vaultId && m.userId === userId && m.role === 'owner');
}

/**
 * Review 8.2 (C4): only owners of a vault may open it to their Claude connection (what Claude reads goes to Anthropic,
 * and an owner answers for the vault): shared vaults and somebody else's personal vault alike. Rules of other members
 * that give more than "none", also ones made before 8.2, do not count (they are kept); their "none" rules still close
 * folders. `userId`: the person of the key.
 */
export function claudeRulesOf(dir: Readonly<DirectoryState>, keyId: string, vaultId: string, userId: string): ClaudeRule[] {
  const owner = ownsVault(dir, userId, vaultId);
  return dir.claude.filter((r) => r.keyId === keyId && r.vaultId === vaultId && (owner || r.access === 'none'));
}

/** The access the given rules (of one key in one vault) give at a path: the deepest folder rule wins, else `def`. */
function claudeAccessIn(rules: readonly ClaudeRule[], path: string, def: ClaudeAccess): ClaudeAccess {
  return deepestRule(rules, path)?.access ?? def;
}

/** What a Claude connection (key) of a person may do at a path of a vault: the deepest folder rule wins, else the default. */
export function claudeAccessOf(dir: Readonly<DirectoryState>, keyId: string, vaultId: string, path: string, userId: string): ClaudeAccess {
  return claudeAccessIn(claudeRulesOf(dir, keyId, vaultId, userId), path, claudeDefault(dir, vaultId, userId));
}

/** Does a Claude connection see the vault at all: it has some right at the top or in at least one folder. */
export function claudeSeesVault(dir: Readonly<DirectoryState>, keyId: string, vaultId: string, userId: string): boolean {
  const rules = claudeRulesOf(dir, keyId, vaultId, userId);
  const rootRule = rules.find((r) => r.folder === '');
  if (rootRule) return rootRule.access !== 'none';
  return claudeDefault(dir, vaultId, userId) !== 'none' || rules.some((r) => r.access !== 'none');
}

export const claudeAtLeast = (have: ClaudeAccess, need: ClaudeAccess): boolean => CLAUDE_RANK[have] >= CLAUDE_RANK[need];

/** What an operation needs. 'append': add text or create a new note; 'overwrite': replace, delete, move, restore. */
export type Operation = 'read' | 'append' | 'overwrite' | 'admin';

/**
 * Decides one operation for one caller. A Claude connection gets the rights of its user, cut down to its own rules:
 * reading needs Claude 'read', appending 'append', overwriting 'write'.
 */
export function allowed(dir: Readonly<DirectoryState>, who: { userId: string; claudeKey?: string }, vaultId: string, path: string, op: Operation, noteId?: string): boolean {
  const user = accessOf(dir, who.userId, vaultId, path, noteId);
  const need: Access = op === 'read' ? 'read' : op === 'admin' ? 'admin' : 'write';
  if (!atLeast(user, need)) return false;
  if (who.claudeKey === undefined) return true;
  if (op === 'admin') return false;
  const c = claudeAccessOf(dir, who.claudeKey, vaultId, path, who.userId);
  return claudeAtLeast(c, op === 'read' ? 'read' : op === 'append' ? 'append' : 'write');
}
