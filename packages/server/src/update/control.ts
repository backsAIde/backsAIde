import type { Edition } from '../edition.js';
import { applyUpdate, checkForUpdate, IntegrityError, nodeOlder, NodeTooOldError, pendingUpdate, releaseMinNode, type Available } from './update.js';

/** What the web page and the API see of the update function. */
export interface UpdateControl {
  /** 7.5.0: `requiresNode` the minimum Node.js of the available release, `nodeTooOld` when this server runs an older one. */
  /** 8.4.0: `edition` of this program, `updateEdition` the one updates come in (differs only after the admin's switch), `availableEdition` that of the release. */
  status(): Promise<{ enabled: boolean; current: string; available: string | null; restartsItself: boolean; pending: string | null; error?: string; requiresNode?: string; nodeTooOld?: boolean; node?: string; publishedAt?: string; edition?: Edition; updateEdition?: Edition; availableEdition?: Edition }>;
  apply(): Promise<string>;
  /** 8.2.1: the service manager starts the server again after it ended itself (BSA_RESTART_AFTER_UPDATE=1). */
  readonly restartsItself?: boolean;
  /** 8.2.1: ends the process for the service manager to start it again (only where it does). */
  restartNow?(): void;
  /** 8.3.0: the update function is on (BSA_UPDATE_CHECK is not "off"). */
  readonly enabled?: boolean;
  /** 8.3.0: the automatic update (set by the server start, see auto.ts). */
  auto?: import('./auto.js').AutoUpdate;
}

export interface ControlOptions {
  current: string;
  publicKeyPem: string;
  programFile: string;
  stateDir: string;
  /** BSA_UPDATE_CHECK=off turns the version query (and with it the whole function) off. */
  enabled: boolean;
  /** The service manager starts the server again after it ended itself. */
  restartsItself: boolean;
  /** Called after a successful apply, once the answer is sent. */
  restart: () => void;
  now?: () => number;
  check?: typeof checkForUpdate;
  apply?: typeof applyUpdate;
  /** 7.5.0: reads the minimum Node.js of a release (tests). */
  minNode?: typeof releaseMinNode;
  /** Node.js of this process (tests). */
  node?: string;
  /** 8.3.1: how long the answer of GitHub is kept (default one day; shorter only on a test server). */
  cacheMs?: number;
  /** 8.3.0: an update failed while downloading or checking (`signature`: the signature or checksum did not match). */
  onFailure?: (signature: boolean) => void;
  /** 8.4.0: the edition of this program (default standard). */
  edition?: Edition;
  /** 8.4.0: the edition updates come in (BSA_UPDATE_EDITION; default: `edition`). */
  updateEdition?: Edition;
}

const CACHE_MS = 24 * 60 * 60 * 1000;

/**
 * The version query happens only when the owner opens the update page, or (8.3.0) at night when the owner switched on
 * the automatic update, and at most once per day. An update is installed only after the owner confirmed it, or
 * switched on the automatic update with consent.
 */
export function createUpdateControl(o: ControlOptions): UpdateControl {
  const now = o.now ?? Date.now;
  const check = o.check ?? checkForUpdate;
  const apply = o.apply ?? applyUpdate;
  // A test that stubs the version query never reaches the network for the manifest either.
  const minNodeOf = o.minNode ?? (o.check ? async (): Promise<string | null> => null : releaseMinNode);
  const node = (o.node ?? process.versions.node).replace(/^v/, '');
  let cached: { at: number; av: Available | null; minNode?: string | null } | null = null;
  let busy = false;
  const installed: Edition = o.edition ?? 'standard';
  const target: Edition = o.updateEdition ?? installed;
  const query = (): Promise<Available | null> => check(o.current, undefined, undefined, { installed, target });
  return {
    restartsItself: o.restartsItself,
    enabled: o.enabled,
    restartNow: () => o.restart(),
    async status() {
      const base = { enabled: o.enabled, current: o.current, restartsItself: o.restartsItself, pending: await pendingUpdate(o.stateDir), edition: installed, updateEdition: target };
      if (!o.enabled) return { ...base, available: null };
      try {
        if (!cached || now() - cached.at > (o.cacheMs ?? CACHE_MS)) cached = { at: now(), av: await query() };
        // 7.5.0: the release names the Node.js it needs; a server on an older one shows a warning instead of the button.
        if (cached.av && cached.minNode === undefined) cached.minNode = await minNodeOf(cached.av).catch(() => null);
        const req = cached.minNode ?? null;
        return { ...base, available: cached.av?.version ?? null, ...(cached.av ? { availableEdition: cached.av.edition ?? target } : {}), ...(cached.av?.publishedAt ? { publishedAt: cached.av.publishedAt } : {}), ...(req ? { requiresNode: req, nodeTooOld: nodeOlder(node, req), node } : {}) };
      } catch (e) {
        return { ...base, available: null, error: e instanceof Error ? e.message : String(e) };
      }
    },
    async apply() {
      if (!o.enabled) throw new Error('Updates sind abgeschaltet.');
      if (busy) throw new Error('Ein Update läuft bereits.');
      busy = true;
      try {
        const av = cached?.av ?? (await query());
        if (!av) throw new Error('Es gibt kein neueres Update.');
        // 7.5.0: refused before the download when the release already said so (applyUpdate checks the signed value anyway).
        if (cached?.minNode && nodeOlder(node, cached.minNode)) throw new NodeTooOldError(av.version, cached.minNode, node);
        const v = await apply(av, { current: o.current, publicKeyPem: o.publicKeyPem, programFile: o.programFile, stateDir: o.stateDir, node }).catch((e: unknown) => {
          // A too old Node.js is not a fault of the update; everything else is reported (heartbeat alert).
          if (!(e instanceof NodeTooOldError)) o.onFailure?.(e instanceof IntegrityError);
          throw e;
        });
        cached = null;
        setTimeout(o.restart, 1500).unref();
        return v;
      } finally {
        busy = false;
      }
    },
  };
}
