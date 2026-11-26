import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ManifestError, PermissionError, parseManifest, type Manifest } from '@backsaide/core';
import { BUNDLED_EXTENSIONS } from './bundled.generated.js';
import { VERSION } from '../version.generated.js';

/**
 * The extensions this server knows (6.9). Only our own, bundled list ("community plugins" are this list for now;
 * third-party extensions come later, roadmap 7.x). A development or test directory can add more
 * (`BSA_EXTRA_EXTENSIONS`, one folder per extension with `manifest.json` and its entry files); they are treated
 * exactly like bundled ones and still need the admin and the vault owner.
 */

export interface CatalogEntry {
  manifest: Manifest;
  /** Compiled server part (one script), or null. */
  server: string | null;
  /** Files of the page part (`ui.js`, `style.css`), for an extra directory only; bundled ones are UI assets. */
  files: Record<string, string>;
  bundled: boolean;
}

export class Catalog {
  private readonly byId = new Map<string, CatalogEntry>();
  /** Manifests that did not pass the check, with the reason (shown to the admin). */
  readonly refused: { id: string; reason: string }[] = [];

  constructor(entries: { manifest: unknown; server: string | null; files?: Record<string, string>; bundled?: boolean }[]) {
    for (const e of entries) {
      try {
        const manifest = parseManifest(e.manifest, VERSION);
        if (this.byId.has(manifest.id)) throw new ManifestError('duplicate id');
        if (manifest.entries.server && e.server === null) throw new ManifestError('server entry missing');
        this.byId.set(manifest.id, { manifest, server: manifest.entries.server ? e.server : null, files: e.files ?? {}, bundled: e.bundled ?? true });
      } catch (err) {
        if (!(err instanceof ManifestError || err instanceof PermissionError)) throw err;
        const raw = e.manifest as { id?: unknown } | null;
        this.refused.push({ id: typeof raw?.id === 'string' ? raw.id.slice(0, 40) : '?', reason: err.message });
      }
    }
  }

  get(id: string): CatalogEntry | null {
    return this.byId.get(id) ?? null;
  }

  list(): CatalogEntry[] {
    return [...this.byId.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  }
}

/** Reads an extra directory of extensions (development and tests). */
export function readExtraExtensions(dir: string): { manifest: unknown; server: string | null; files: Record<string, string>; bundled: boolean }[] {
  const out: { manifest: unknown; server: string | null; files: Record<string, string>; bundled: boolean }[] = [];
  for (const name of readdirSync(dir)) {
    const root = join(dir, name);
    if (!statSync(root).isDirectory()) continue;
    let manifest: unknown;
    try {
      manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as unknown;
    } catch {
      continue;
    }
    const files: Record<string, string> = {};
    let server: string | null = null;
    for (const f of readdirSync(root)) {
      if (!/^[a-z0-9][a-z0-9_-]{0,39}\.(js|css)$/.test(f)) continue;
      const text = readFileSync(join(root, f), 'utf8');
      files[f] = text;
    }
    const entries = (manifest as { entries?: { server?: unknown } } | null)?.entries;
    if (typeof entries?.server === 'string' && Object.hasOwn(files, entries.server)) server = files[entries.server] ?? null;
    out.push({ manifest, server, files, bundled: false });
  }
  return out;
}

export function defaultCatalog(env: NodeJS.ProcessEnv = process.env): Catalog {
  const extra = env.BSA_EXTRA_EXTENSIONS ? readExtraExtensions(env.BSA_EXTRA_EXTENSIONS) : [];
  return new Catalog([...BUNDLED_EXTENSIONS.map((b) => ({ ...b, bundled: true })), ...extra]);
}
