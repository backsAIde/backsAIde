import { createHash, createPublicKey, verify } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isEdition, type Edition } from '../edition.js';
import { plainCopy } from '../plaincopy.js';

/**
 * Signed updates. A release consists of the server program and a manifest {version, sha256, size, sig}.
 * `sig` is an Ed25519 signature over "backsaide-release:v1\n<version>\n<sha256>\n<size>" made by the rights holder.
 * The download place (GitHub) is not trusted: only a file whose signature fits is ever installed, and the version must be higher.
 *
 * 7.5.0: a manifest may also say which Node.js the program needs (`minNode`, e.g. "22.13.0"). That field is signed on
 * its own (`sig2` over "backsaide-release:v2\n<version>\n<sha256>\n<size>\nnode>=<minNode>"), next to the unchanged
 * `sig`, so older servers and the start wrappers (which only know v1) keep accepting the manifest. This server refuses
 * an update whose signed minimum is higher than the Node.js it runs on, instead of installing a program that cannot start.
 *
 * 8.4.0: two editions with the same version (standard and J/A, see edition.ts). Each edition has its own release files
 * (`releaseAssets`); the standard ones keep the names every older updater asks for, so 8.3.x servers keep getting the
 * standard edition. A manifest may name its edition (`edition`, signed on its own as `sig3` over
 * "backsaide-release:v3\n<version>\n<sha256>\n<size>\nedition=<edition>"); a manifest without it is the standard
 * edition. The updater installs only a release of the edition it asks for: its own, or the one the admin chose with
 * BSA_UPDATE_EDITION (then also at the same version, the deliberate switch).
 */

export const RELEASE_REPO = 'backsAIde/backsAIde';

/** 8.4.0: the names of an edition's release files. */
export function releaseAssets(edition: Edition): { manifest: string; program: string } {
  return edition === 'ja' ? { manifest: 'manifest-JA.json', program: 'backsaide-server-JA.cjs' } : { manifest: 'manifest.json', program: 'backsaide-server.cjs' };
}

/** 8.4.0: the edition the updater asks for: BSA_UPDATE_EDITION (the admin's deliberate switch) or the installed one. */
export function updateEdition(env: Record<string, string | undefined>, installed: Edition): Edition {
  const v = (env.BSA_UPDATE_EDITION ?? '').trim().toLowerCase();
  return isEdition(v) ? v : installed;
}
export const MAX_PROGRAM_BYTES = 64 * 1024 * 1024;
const SEMVER = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

export interface Manifest {
  version: string;
  sha256: string;
  size: number;
  sig: string;
  /** 7.5.0: lowest Node.js the program runs on (x.y.z), signed by `sig2`. */
  minNode?: string;
  sig2?: string;
  /** 8.4.0: the edition of the program, signed by `sig3` (missing: standard). */
  edition?: Edition;
  sig3?: string;
}

export class UpdateError extends Error {}

/** 8.3.0: the downloaded program does not fit its signed manifest (size, checksum or signature): never installed. */
export class IntegrityError extends UpdateError {}

/** 8.4.0: the release belongs to another edition than the one asked for: never installed. */
export class EditionError extends UpdateError {}

/** 7.5.0: the release needs a newer Node.js than the one this server runs on. */
export class NodeTooOldError extends UpdateError {
  constructor(
    readonly version: string,
    readonly required: string,
    readonly running: string,
  ) {
    super(`Version ${version} braucht Node.js ${required} oder neuer, hier läuft Node.js ${running}. Bitte zuerst Node.js aktualisieren (am einfachsten den Installer von backsAIde noch einmal ausführen), dann das Update installieren. Es wurde nichts verändert.`);
  }
}

export const signedText = (version: string, sha256: string, size: number): string => `backsaide-release:v1\n${version}\n${sha256}\n${size}`;
/** 7.5.0: the text `sig2` signs: the v1 data and the minimum Node.js. */
export const signedTextV2 = (version: string, sha256: string, size: number, minNode: string): string => `backsaide-release:v2\n${version}\n${sha256}\n${size}\nnode>=${minNode}`;
/** 8.4.0: the text `sig3` signs: the v1 data and the edition. */
export const signedTextV3 = (version: string, sha256: string, size: number, edition: Edition): string => `backsaide-release:v3\n${version}\n${sha256}\n${size}\nedition=${edition}`;
const NODE_VERSION = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Is Node.js `running` older than `required` (both x.y.z; a leading "v" is ignored)? */
export function nodeOlder(running: string, required: string): boolean {
  const a = NODE_VERSION.exec(running.replace(/^v/, ''));
  const b = NODE_VERSION.exec(required);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) < Number(b[i]);
  return false;
}

/** Compares two x.y.z versions numerically (negative, 0, positive); anything else counts as 0.0.0. */
export function compareVersions(a: string, b: string): number {
  const p = (v: string): number[] => (SEMVER.exec(v)?.slice(1) ?? ['0', '0', '0']).map(Number);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

export function isNewer(candidate: string, current: string): boolean {
  return SEMVER.test(candidate) && SEMVER.test(current) && compareVersions(candidate, current) > 0;
}

export function parseManifest(raw: unknown): Manifest {
  const m = raw as Partial<Manifest> | null;
  if (!m || typeof m !== 'object' || typeof m.version !== 'string' || !SEMVER.test(m.version) || typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256) || typeof m.size !== 'number' || !Number.isInteger(m.size) || m.size <= 0 || m.size > MAX_PROGRAM_BYTES || typeof m.sig !== 'string' || !/^[A-Za-z0-9+/=]{20,200}$/.test(m.sig)) throw new UpdateError('Manifest ungültig.');
  // 7.5.0: minNode and sig2 come together or not at all.
  const hasMin = m.minNode !== undefined;
  if (hasMin !== (m.sig2 !== undefined) || (hasMin && (typeof m.minNode !== 'string' || !NODE_VERSION.test(m.minNode) || typeof m.sig2 !== 'string' || !/^[A-Za-z0-9+/=]{20,200}$/.test(m.sig2)))) throw new UpdateError('Manifest ungültig.');
  // 8.4.0: edition and sig3 come together or not at all.
  const hasEd = m.edition !== undefined;
  if (hasEd !== (m.sig3 !== undefined) || (hasEd && (!isEdition(m.edition) || typeof m.sig3 !== 'string' || !/^[A-Za-z0-9+/=]{20,200}$/.test(m.sig3)))) throw new UpdateError('Manifest ungültig.');
  return { version: m.version, sha256: m.sha256, size: m.size, sig: m.sig, ...(hasMin ? { minNode: m.minNode as string, sig2: m.sig2 as string } : {}), ...(hasEd ? { edition: m.edition as Edition, sig3: m.sig3 as string } : {}) };
}

/** 8.4.0: the edition a manifest belongs to (a manifest without the field is the standard edition). */
export const manifestEdition = (m: Manifest): Edition => m.edition ?? 'standard';

function signatureOk(text: string, sig: string, publicKeyPem: string): boolean {
  try {
    return verify(null, Buffer.from(text), createPublicKey(publicKeyPem), Buffer.from(sig, 'base64'));
  } catch {
    return false;
  }
}

/**
 * Throws unless manifest and program belong together, the signature is valid and the version is higher than `current`.
 * 7.5.0: a signed minimum Node.js higher than `node` (this process) refuses the update (`NodeTooOldError`).
 * 8.4.0: `edition` is the edition asked for (default standard): a release of another one is refused (`EditionError`).
 * `sameVersion` allows the same version as `current` (only for the admin's deliberate switch to the other edition).
 */
export function verifyRelease(manifest: Manifest, program: Uint8Array, publicKeyPem: string, current: string, node: string = process.versions.node, o: { edition?: Edition; sameVersion?: boolean } = {}): void {
  const same = o.sameVersion === true && SEMVER.test(manifest.version) && compareVersions(manifest.version, current) === 0;
  if (!same && !isNewer(manifest.version, current)) throw new UpdateError(`Version ${manifest.version} ist nicht neuer als ${current}.`);
  if (program.length !== manifest.size) throw new IntegrityError('Größe stimmt nicht.');
  if (createHash('sha256').update(program).digest('hex') !== manifest.sha256) throw new IntegrityError('Prüfsumme stimmt nicht.');
  if (!signatureOk(signedText(manifest.version, manifest.sha256, manifest.size), manifest.sig, publicKeyPem)) throw new IntegrityError('Signatur ungültig. Das Update wird nicht installiert.');
  if (manifest.minNode !== undefined) {
    if (!manifest.sig2 || !signatureOk(signedTextV2(manifest.version, manifest.sha256, manifest.size, manifest.minNode), manifest.sig2, publicKeyPem)) throw new IntegrityError('Signatur ungültig. Das Update wird nicht installiert.');
    if (nodeOlder(node, manifest.minNode)) throw new NodeTooOldError(manifest.version, manifest.minNode, node.replace(/^v/, ''));
  }
  if (manifest.edition !== undefined && (!manifest.sig3 || !signatureOk(signedTextV3(manifest.version, manifest.sha256, manifest.size, manifest.edition), manifest.sig3, publicKeyPem))) throw new IntegrityError('Signatur ungültig. Das Update wird nicht installiert.');
  // G3 (cross-check 8.4.0): from 8.4.0 on every release names its edition (signed as sig3). Without it a J/A program
  // stripped of edition and sig3 would pass as standard; so a manifest of 8.4.0 or newer without the field is refused.
  if (manifest.edition === undefined && compareVersions(manifest.version, '8.4.0') >= 0) throw new IntegrityError('Das Update nennt seine Fassung nicht. Es wird nicht installiert.');
  const want = o.edition ?? 'standard';
  if (manifestEdition(manifest) !== want) throw new EditionError(`Das Update gehört zur Fassung ${manifestEdition(manifest) === 'ja' ? 'J/A' : 'Standard'}, gewünscht ist ${want === 'ja' ? 'J/A' : 'Standard'}. Es wird nicht installiert.`);
}

export interface Available {
  version: string;
  manifestUrl: string;
  programUrl: string;
  /** 8.3.0: when the release was published (ISO time from GitHub), for the waiting time of the automatic update. */
  publishedAt?: string;
  /** 8.4.0: the edition of these files. */
  edition?: Edition;
  /** 8.4.0: same version, other edition (the admin's deliberate switch with BSA_UPDATE_EDITION). */
  sameVersion?: boolean;
}

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

const HOST = /^https:\/\/(github\.com|api\.github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)\//;

/**
 * Asks the release place for the newest release; returns null if there is nothing newer. Sends no data besides the request itself.
 * 8.4.0: `installed` is the edition of this program, `target` the edition to update to (default: the same). Only the
 * target's release files count; a release without them is an error, never a silent change of edition. With another
 * target the same version counts as well (the deliberate switch).
 */
export async function checkForUpdate(current: string, fetchFn: Fetch = fetch as unknown as Fetch, repo = RELEASE_REPO, o: { installed?: Edition; target?: Edition } = {}): Promise<Available | null> {
  const installed = o.installed ?? 'standard';
  const target = o.target ?? installed;
  const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'backsaide-server' } });
  if (!res.ok) throw new UpdateError(`Versionsabfrage fehlgeschlagen (HTTP ${res.status}).`);
  const rel = (await res.json()) as { tag_name?: string; published_at?: string; assets?: { name: string; browser_download_url: string }[] };
  const version = (rel.tag_name ?? '').replace(/^v/, '');
  const sameVersion = target !== installed && SEMVER.test(version) && SEMVER.test(current) && compareVersions(version, current) === 0;
  if (!sameVersion && !isNewer(version, current)) return null;
  const names = releaseAssets(target);
  const manifest = rel.assets?.find((a) => a.name === names.manifest)?.browser_download_url;
  const program = rel.assets?.find((a) => a.name === names.program)?.browser_download_url;
  if (!manifest || !program || !HOST.test(manifest) || !HOST.test(program)) throw new UpdateError(target === 'ja' ? 'Release enthält nicht die erwarteten Dateien der Fassung J/A (manifest-JA.json, backsaide-server-JA.cjs). Zum Wechsel auf die Standard-Fassung: BSA_UPDATE_EDITION=standard.' : 'Release enthält nicht die erwarteten Dateien.');
  const publishedAt = typeof rel.published_at === 'string' && !Number.isNaN(Date.parse(rel.published_at)) ? rel.published_at : undefined;
  return { version, manifestUrl: manifest, programUrl: program, ...(publishedAt ? { publishedAt } : {}), edition: target, ...(sameVersion ? { sameVersion: true } : {}) };
}

/** The signed manifest that belongs to a program file (checked by the start wrapper before every start). */
export const manifestPath = (programFile: string): string => `${programFile}.manifest.json`;

/** Downloads, verifies and swaps the program file (old one kept as `.prev`). The caller restarts the service afterwards. */
/**
 * 7.5.0: the minimum Node.js the release's manifest names (null when it names none). Only for showing a warning before
 * anything is installed; the signed value is checked again by `applyUpdate`.
 */
export async function releaseMinNode(av: Available, fetchFn: Fetch = fetch as unknown as Fetch): Promise<string | null> {
  const res = await fetchFn(av.manifestUrl);
  if (!res.ok) throw new UpdateError(`Manifest nicht ladbar (HTTP ${res.status}).`);
  return parseManifest(await res.json()).minNode ?? null;
}

export async function applyUpdate(av: Available, opts: { current: string; publicKeyPem: string; programFile: string; stateDir: string; fetchFn?: Fetch; node?: string }): Promise<string> {
  const f = opts.fetchFn ?? (fetch as unknown as Fetch);
  const mres = await f(av.manifestUrl);
  if (!mres.ok) throw new UpdateError(`Manifest nicht ladbar (HTTP ${mres.status}).`);
  const manifest = parseManifest(await mres.json());
  const pres = await f(av.programUrl);
  if (!pres.ok) throw new UpdateError(`Programm nicht ladbar (HTTP ${pres.status}).`);
  const program = new Uint8Array(await pres.arrayBuffer());
  verifyRelease(manifest, program, opts.publicKeyPem, opts.current, opts.node, { edition: av.edition ?? 'standard', sameVersion: av.sameVersion === true });
  const next = `${opts.programFile}.new`;
  const prev = `${opts.programFile}.prev`;
  // The start wrapper checks the signature again on every start: each program keeps its signed manifest next to it.
  const man = manifestPath(opts.programFile);
  const manPrev = manifestPath(prev);
  await mkdir(dirname(opts.programFile), { recursive: true });
  await writeFile(next, program, { mode: 0o755 });
  await chmod(next, 0o755);
  await writeFile(`${man}.new`, `${JSON.stringify(manifest)}\n`, { mode: 0o644 });
  // Copies, not moves: at every moment a signed program with its manifest exists (the current pair or the previous one),
  // so a crash in the middle never leaves the start check without anything to start.
  // 8.3.1: read and write instead of fs.copyFile. copyFile hands the owner over (fchown), which the hardened service
  // (SystemCallFilter=~@privileged) forbids: on Pi and Linux the process was killed right here and no update ever
  // got installed through the page.
  await plainCopy(opts.programFile, `${prev}.tmp`, 0o755).then(() => rename(`${prev}.tmp`, prev)).catch(() => undefined);
  await plainCopy(man, `${manPrev}.tmp`, 0o644).then(() => rename(`${manPrev}.tmp`, manPrev)).catch(() => undefined);
  await rename(next, opts.programFile);
  await rename(`${man}.new`, man);
  // Start check for the wrapper: the new program has to delete this marker after it ran well; otherwise the wrapper goes back to `.prev`.
  await mkdir(opts.stateDir, { recursive: true });
  await writeFile(join(opts.stateDir, 'update-pending'), `${manifest.version}\n0\n`);
  return manifest.version;
}

/** Called some time after a healthy start: the update counts as successful. */
export async function confirmUpdate(stateDir: string): Promise<void> {
  await rm(join(stateDir, 'update-pending'), { force: true });
}

export async function pendingUpdate(stateDir: string): Promise<string | null> {
  try {
    return (await readFile(join(stateDir, 'update-pending'), 'utf8')).split('\n')[0] ?? null;
  } catch {
    return null;
  }
}
