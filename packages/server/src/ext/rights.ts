import { PermissionSet, isHighPrivilege, parsePermission, permissionString, type Manifest } from '@backsaide/core';
import type { Principal, VaultService } from '../app/vaults.js';
import type { Catalog } from './catalog.js';
import type { ExtStore } from './store.js';

/**
 * The one place that decides what an extension may do for a person in a vault right now (6.9). An extension acts
 * with the intersection of: what its manifest declares, what the vault owner confirmed for exactly this version,
 * what the server admin released for this person (high-privilege rights only), and what the person may do in the
 * vault anyway (rights and Claude rules, checked again by the note service on every note).
 */

export type ExtErrorCode = 'not_found' | 'not_enabled' | 'denied' | 'bad_request' | 'limit' | 'busy' | 'unavailable' | 'conflict' | 'admin_approval_required';

export class ExtError extends Error {
  constructor(readonly code: ExtErrorCode, message?: string) {
    super(message ?? code);
  }
}

export interface Effective {
  manifest: Manifest;
  perms: PermissionSet;
  /** Who confirmed it in this vault (events and schedules act as this person or as the planner). */
  grantedBy: string;
}

/** Are the confirmed rights still exactly the declared ones (a new version with other rights needs a new confirmation)? */
export function grantMatches(manifest: Manifest, grant: { perms: string[]; version: string }): boolean {
  if (grant.version !== manifest.version) return false;
  const a = [...grant.perms].sort();
  const b = [...manifest.permissions].sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export class Rights {
  constructor(
    private readonly catalog: Catalog,
    private readonly store: ExtStore,
    private readonly vaults: VaultService,
    /** 8.0.0: is the module of this extension on for the person (extensions without a module: always)? */
    private readonly moduleOn: (userId: string, extId: string) => boolean = () => true,
  ) {}

  /** The high-privilege rights the admin released of this extension for this person (none: empty). */
  released(extId: string, userId: string): string[] {
    const users = Object.hasOwn(this.store.admin.approvals, extId) ? this.store.admin.approvals[extId] : undefined;
    const list = users && Object.hasOwn(users, userId) ? users[userId] : undefined;
    return Array.isArray(list) ? list : [];
  }

  /**
   * Has the admin released all these high-privilege rights of the extension for this person (review 6.9c, R69C-2: the
   * release is bound to the rights, a version with one more right is not covered)?
   */
  approved(extId: string, userId: string, needed: readonly string[]): boolean {
    const have = new Set(this.released(extId, userId));
    return needed.every((x) => have.has(x));
  }

  /** The effective rights; throws ExtError when the extension does not run here for this person. */
  effective(p: Principal, vaultId: string, extId: string): Effective {
    if (!this.vaults.sees(p, vaultId)) throw new ExtError('not_found');
    const entry = this.catalog.get(extId);
    if (!entry) throw new ExtError('not_found');
    const grant = this.store.grant(vaultId, extId);
    if (!grant || !grantMatches(entry.manifest, grant)) throw new ExtError('not_enabled');
    if (!this.moduleOn(p.userId, extId)) throw new ExtError('not_enabled', 'module_off');
    // A high-privilege right counts only for persons the admin released it for; Claude never gets one.
    const released = new Set(p.claude ? [] : this.released(extId, p.userId));
    const perms = new PermissionSet(entry.manifest.permissions.map(parsePermission).filter((x) => !isHighPrivilege(x) || released.has(permissionString(x))));
    return { manifest: entry.manifest, perms, grantedBy: grant.by };
  }
}
