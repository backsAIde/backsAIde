import { deepestRule, inFolder } from './acl.js';

/**
 * Review 8.2 (C5): folder rules (Claude connections and a person's exceptions) are bound to folder paths. When a folder
 * itself is renamed or moved (one call, NotesService.moveFolder), its rules go with it. A single note that is moved
 * gets the rules of its new place, as in a file system. This one helper serves both kinds of rules, for the rules of
 * one subject in one vault.
 */
export interface FolderRuleLike {
  folder: string;
}

/**
 * How one kind of rule is ranked: `rank` orders a rule's right (higher = more), `fallback` is the rank where no rule of
 * the subject covers a place (the vault default or the membership), `lower` makes a copy of a rule with a lower rank.
 */
export interface RuleRanks<R extends FolderRuleLike> {
  rank: (r: R) => number;
  fallback: number;
  lower: (r: R, rank: number) => R;
  /** False for rules the person who moves the folder may set themselves: they travel unchanged (see copyFolderRules). */
  capped: boolean;
}

/** The rank the rules give at a folder: the deepest rule on it or above it wins, else the fallback. */
function rankAt<R extends FolderRuleLike>(rules: readonly R[], folder: string, ranks: RuleRanks<R>): number {
  const best = deepestRule(rules, folder);
  return best ? ranks.rank(best) : ranks.fallback;
}

/**
 * Copies every rule on `from` or below it to the same place below `to`. The rules on `from` stay, so a move that stops
 * half-way leaves every note covered; they go with dropFolderRules once the old folder is empty. A rule that already
 * sits on the new place stays when it is stricter. Null when nothing changes.
 *
 * Review of 8.2.0 (M2): any writer may move a folder, so a copied rule never gives more than the subject has at the
 * new place already (the rules outside the moved folder decide that): a restriction travels freely, a wider right is
 * cut down to what the target allows. Moving /Projekt (Claude: write) into /Privat (Claude: none) thus keeps /Privat
 * closed. Whoever may set rules can widen the right there afterwards, so rules the mover may set themselves are not
 * capped (the same checks as the routes that set them): an owner renaming a folder keeps their own Claude's rights, a
 * vault admin keeps the exceptions of the members. A Claude connection that moves never sets rules.
 */
export function copyFolderRules<R extends FolderRuleLike>(rules: readonly R[], from: string, to: string, ranks: RuleRanks<R>): R[] | null {
  const inside = rules.filter((r) => r.folder !== '' && inFolder(r.folder, from));
  if (inside.length === 0) return null;
  const outside = rules.filter((r) => !inside.includes(r));
  let out = [...rules];
  for (const r of inside) {
    const folder = to + r.folder.slice(from.length);
    const cap = rankAt(outside, folder, ranks);
    const copy = ranks.capped && ranks.rank(r) > cap ? ranks.lower({ ...r, folder }, cap) : { ...r, folder };
    const there = out.find((x) => x.folder === folder);
    if (there && ranks.rank(there) <= ranks.rank(copy)) continue;
    out = [...out.filter((x) => x !== there), copy];
  }
  return out;
}

/** The rules without those on `from` and below it (the folder is gone). Null when nothing changes. */
export function dropFolderRules<R extends FolderRuleLike>(rules: readonly R[], from: string): R[] | null {
  const out = rules.filter((r) => r.folder === '' || !inFolder(r.folder, from));
  return out.length === rules.length ? null : out;
}
