import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';

/**
 * The devices that used this server (7.0). Until 6.9 this file was the licence state (trial, seats, licence codes);
 * backsAIde is free software since 7.0, so nothing is counted or locked any more. What stays is what other parts need:
 * the server id, the device ids of the access keys (one key, one device; an app's installation proof lets it move to
 * another key), the kind of each device, its last use (key list, GDPR information), the Claude connections an access
 * key allowed, and the ids of used emergency codes (single use, see emergency.ts).
 *
 * The file is still `license.bin` (with `meta/license.copy`) in the same encrypted format, so a data folder of 6.9 or
 * older opens unchanged. Fields of the former licence (trial start, seats, redeemed codes, acknowledgements) are kept
 * in the file as they are and never read: nothing of an older state is lost, and going back to 6.9 stays possible.
 */

const MAX_DEVICES = 300;
/** Last use is kept in memory on every request and written at most this often. */
const LAST_SEEN_SAVE_MS = 60 * 60 * 1000;
const DEVICE_ID = /^[0-9a-f]{32}$/;
const sameHex = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const CONTROL_CHARS = /[\u0000-\u001f]/g;
const AAD = Buffer.from('backsaide:license:v1');

/** Decided by the server from the way a request came in, never from a header. */
export type DeviceKind = 'app' | 'browser' | 'claude';

interface DeviceRec {
  id: string;
  label: string;
  firstSeen: number;
  /** Id of the access key this device belongs to: one key, one device. */
  owner?: string;
  /** Missing only on devices from before 4.0; the 6.0 migration writes it (see migrateLicenseState). */
  kind?: DeviceKind;
  /** Last request of the device (epoch ms), saved at most once an hour. */
  lastSeen?: number;
  /**
   * SHA-256 of the installation proof the app sends (X-Device-Proof, 6.4). With it the same installation may move to
   * another access key (a new key after re-pairing, another person on the same phone).
   */
  proof?: string;
  /** Claude only: the access key the owner signed in with when allowing Claude. One Claude connection per such key. */
  via?: string;
}

/** A device without kind (only possible in a state the migration did not see) counts as an app. */
function kindOf(d: DeviceRec): DeviceKind {
  return d.kind ?? 'app';
}

/** The browser access of every further user is one device of that user, whose owner is `web:<user id>`. */
export const WEB_USER = 'web:';

/** The one device of the browser access of a further user. */
export function webUserDevice(userId: string): string {
  return deviceIdFor(`${WEB_USER}${userId}`);
}

/** Stable device id of an access key, used for browsers and for Claude (MCP), which cannot keep an id of their own. */
export function deviceIdFor(keyId: string): string {
  return createHash('sha256').update(`bsa-device:${keyId}`).digest('hex').slice(0, 32);
}

/**
 * The state on disk. Only these fields are read; every other field of an older state (licence of 6.9 and before) is
 * written back unchanged.
 */
interface RegistryState {
  v: 1;
  serverId: string;
  devices: DeviceRec[];
  slots: number;
  /** Ids of used codes: emergency codes work once (until 6.9 also the ids of licence codes, kept as they are). */
  usedCodes: string[];
  /** Highest clock value ever seen. */
  clock: number;
  /** Counts every save; the copy with the higher number wins. */
  seq?: number;
}

function copyPathOf(path: string): string {
  return join(dirname(path), 'meta', 'license.copy');
}

export interface DeviceInfo {
  id: string;
  label: string;
  firstSeen: string;
  lastSeen: string | null;
  kind: DeviceKind;
  owner: string | null;
}

export class DeviceRegistry {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;
  /** Clock value of the last save: the clock alone is written at most once an hour (not on every request). */
  private savedClock: number;

  private constructor(
    private readonly path: string,
    private readonly key: Buffer,
    private readonly state: RegistryState,
    now: () => number,
  ) {
    this.now = now;
    this.savedClock = state.clock;
  }

  static async open(path: string, dataKey: Buffer, now: () => number = Date.now): Promise<DeviceRegistry> {
    const copy = copyPathOf(path);
    const load = async (p: string): Promise<RegistryState | 'bad' | null> => {
      try {
        const parsed: unknown = JSON.parse(decrypt(dataKey, await readFile(p), AAD).toString('utf8'));
        return isState(parsed) ? parsed : 'bad';
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        if (e instanceof CryptoError || e instanceof SyntaxError) return 'bad';
        throw e;
      }
    };
    // The state lives in two places with a save counter; deleting or rolling back one file is repaired from the other.
    const a = await load(path);
    const b = await load(copy);
    let state: RegistryState | undefined = [a, b].filter((s): s is RegistryState => s !== null && s !== 'bad').sort((x, y) => (y.seq ?? 0) - (x.seq ?? 0))[0];
    // A damaged file is replaced from the intact one; if nothing intact is left we stop instead of starting over silently
    // (the server id and the device bindings would be lost).
    if (!state && (a === 'bad' || b === 'bad')) throw new CryptoError('device files are damaged');
    state ??= { v: 1, serverId: randomBytes(8).toString('hex'), devices: [], slots: 0, usedCodes: [], clock: 0 };
    const reg = new DeviceRegistry(path, dataKey, state, now);
    await reg.save();
    return reg;
  }

  /** Shown to the owner, e.g. 0DA6-79D4-F0D8-78D7. A backup restored on another computer keeps it. */
  get serverId(): string {
    return formatServerId(this.state.serverId);
  }

  /**
   * Registers the device if unknown and notes its use. The kind only goes up: a device first seen as a browser becomes
   * an app or a Claude connection as soon as its key is used that way.
   *
   * `proof` (6.4, review 6.3b M1): an app's per-installation secret. The device's own key records it once; afterwards
   * the same installation may sign in with another key (re-pairing, another person) and the device moves to that key.
   * Without the matching proof a device of another key is refused.
   */
  touch(deviceId: string, label: string, owner?: string, kind: DeviceKind = 'app', via?: string, proof?: string): Promise<void> {
    return this.serial(async () => {
      if (!DEVICE_ID.test(deviceId)) throw new CryptoError('invalid device id');
      const t = this.tick();
      let changed = t.changed;
      const known = this.state.devices.find((d) => d.id === deviceId);
      if (known) {
        // Kept in memory every time; written only now and then, so reading does not mean a disk write per request.
        const saved = known.lastSeen ?? 0;
        known.lastSeen = t.now;
        if (t.now - saved >= LAST_SEEN_SAVE_MS) changed = true;
        if (kind !== 'browser' && kindOf(known) === 'browser') {
          known.kind = kind;
          if (kind === 'claude' && via !== undefined) known.via = via;
          changed = true;
        }
      }
      const proofHash = proof !== undefined && proof.length >= 32 && proof.length <= 128 ? createHash('sha256').update(`bsa-device-proof:${deviceId}:${proof}`).digest('hex') : undefined;
      if (owner !== undefined) {
        if (known && known.owner !== owner) {
          // The same installation with another key: it proves itself with the secret only it holds, and the key must
          // not have a device of its own already (one key, one device).
          // A device of another key that has no proof yet (6.3) is "unproven": only then may an app take a fresh device
          // id; every other refusal keeps the phone's identity (review 6.4b, R64B-5).
          if (known.proof === undefined && !this.state.devices.some((d) => d.owner === owner)) throw new CryptoError('device unproven');
          const proven = proofHash !== undefined && known.proof !== undefined && sameHex(known.proof, proofHash);
          if (!proven || this.state.devices.some((d) => d.owner === owner)) throw new CryptoError('device belongs to another key');
          known.owner = owner;
          known.label = label.replace(CONTROL_CHARS, '').slice(0, 60);
          changed = true;
        }
        if (!known && this.state.devices.some((d) => d.owner === owner)) throw new CryptoError('key is already bound to a device');
      }
      // The device's own key records the proof once (devices from before 6.4 have none yet).
      if (known && proofHash !== undefined && known.proof === undefined && known.owner === owner) {
        known.proof = proofHash;
        changed = true;
      }
      if (!known) {
        if (this.state.devices.length >= MAX_DEVICES) throw new CryptoError('too many devices');
        this.state.devices.push({
          id: deviceId,
          label: label.replace(CONTROL_CHARS, '').slice(0, 60),
          firstSeen: t.now,
          lastSeen: t.now,
          kind,
          ...(owner !== undefined ? { owner } : {}),
          ...(proofHash !== undefined ? { proof: proofHash } : {}),
          ...(kind === 'claude' && via !== undefined ? { via } : {}),
        });
        changed = true;
      }
      if (changed) await this.save();
    });
  }

  /** Removes the devices of a revoked access key (or of a removed person's browser access). */
  release(owner: string): Promise<void> {
    return this.serial(async () => {
      const before = this.state.devices.length;
      this.state.devices = this.state.devices.filter((d) => d.owner !== owner);
      if (this.state.devices.length !== before) await this.save();
    });
  }

  /** The Claude connections allowed with this access key (their key ids). */
  claudeVia(approver: string): string[] {
    return this.state.devices.filter((d) => kindOf(d) === 'claude' && d.via === approver && d.owner !== undefined).map((d) => d.owner as string);
  }

  /** The device already bound to an access key, if any. */
  deviceOf(owner: string): string | undefined {
    return this.state.devices.find((d) => d.owner === owner)?.id;
  }

  devices(): DeviceInfo[] {
    return this.state.devices.map((d) => ({
      id: d.id,
      label: d.label,
      firstSeen: new Date(d.firstSeen).toISOString(),
      lastSeen: d.lastSeen !== undefined ? new Date(d.lastSeen).toISOString() : null,
      kind: kindOf(d),
      owner: d.owner ?? null,
    }));
  }

  /** Whether an emergency code (by its id) was already used on this server. */
  codeUsed(id: string): boolean {
    return this.state.usedCodes.includes(id);
  }

  /**
   * Marks an emergency code as used, for good: a copy of the code file from a backup cannot bring it back. Returns
   * false when it was used already. Nothing is marked when the save fails.
   */
  spendCode(id: string): Promise<boolean> {
    return this.serial(async () => {
      if (this.state.usedCodes.includes(id)) return false;
      this.state.usedCodes.push(id);
      try {
        await this.save();
      } catch (e) {
        this.state.usedCodes.pop();
        throw e;
      }
      return true;
    });
  }

  /** Advances the clock in memory; `changed` asks for a save once an hour. */
  private tick(): { now: number; changed: boolean } {
    const now = Math.max(this.now(), this.state.clock);
    this.state.clock = now;
    return { now, changed: now - this.savedClock >= LAST_SEEN_SAVE_MS };
  }

  private async save(): Promise<void> {
    this.state.seq = (this.state.seq ?? 0) + 1;
    this.savedClock = this.state.clock;
    const blob = encrypt(this.key, Buffer.from(JSON.stringify(this.state)), AAD);
    for (const target of [this.path, copyPathOf(this.path)]) {
      await mkdir(dirname(target), { recursive: true });
      const tmp = `${target}.tmp`;
      await writeFile(tmp, blob, { mode: 0o600 });
      await rename(tmp, target);
    }
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

export function formatServerId(hex: string): string {
  return (hex.toUpperCase().match(/.{4}/g) ?? []).join('-');
}

function isState(x: unknown): x is RegistryState {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return o.v === 1 && typeof o.serverId === 'string' && Array.isArray(o.devices) && typeof o.slots === 'number' && Array.isArray(o.usedCodes) && typeof o.clock === 'number';
}

/**
 * The 6.0 migration (5.x data folders) gives every device of the old state its kind (before 4.0 the label said it:
 * "Browser", "Claude (MCP)", else an app), drops the old trial window and writes the licence fields of 3.0 and 4.0 as 6.9
 * did (only for a way back to 6.9). Server id, used codes and devices stay as they are. Returns what changed.
 */
export function migrateLicenseState(raw: Record<string, unknown>, now: number): string[] {
  const changes: string[] = [];
  const devices = Array.isArray(raw.devices) ? (raw.devices as Record<string, unknown>[]) : [];
  // The fields 6.9 expects of a state from before 3.0 and 4.0 are written exactly as 6.9 did, so going back to 6.9 after
  // the move keeps paid places and unlimited licences of that time (7.0 itself never reads them).
  if (raw.startedAt === undefined) {
    raw.startedAt = Math.max(now, typeof raw.clock === 'number' ? raw.clock : 0);
    if (typeof raw.slots === 'number' && raw.slots > 0) raw.licensed = true;
    changes.push(raw.licensed === true ? 'state before 3.0 with paid places: marked licensed (for 6.9)' : 'state before 3.0: start written (for 6.9)');
  }
  if (raw.trialEnds !== undefined) {
    delete raw.trialEnds;
    changes.push('old trial window removed');
  }
  if (raw.licensed === true && raw.seats === undefined && raw.unlimited !== true) {
    raw.unlimited = true;
    changes.push('licence without seat number: marked unlimited (for 6.9)');
  }
  for (const d of devices) {
    if (d.kind !== undefined) continue;
    d.kind = d.label === 'Browser' ? 'browser' : d.label === 'Claude (MCP)' ? 'claude' : 'app';
    changes.push(`device ${String(d.id).slice(0, 6)}: kind ${String(d.kind)}`);
  }
  return changes;
}

/** Reads the device state without changing anything (migration dry run). */
export async function readLicenseState(path: string, dataKey: Buffer): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(decrypt(dataKey, await readFile(path), AAD).toString('utf8'));
    return isState(parsed) ? (parsed as unknown as Record<string, unknown>) : null;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

/** Applies migrateLicenseState to both copies of the device state; the newer copy wins, the counter goes up. */
export async function rewriteLegacyLicense(path: string, dataKey: Buffer, now: number): Promise<string[]> {
  const a = await readLicenseState(path, dataKey).catch(() => null);
  const b = await readLicenseState(copyPathOf(path), dataKey).catch(() => null);
  const state = [a, b].filter((x): x is Record<string, unknown> => x !== null).sort((x, y) => (Number(y.seq) || 0) - (Number(x.seq) || 0))[0];
  if (!state) return [];
  const changes = migrateLicenseState(state, now);
  if (changes.length === 0) return [];
  state.seq = (Number(state.seq) || 0) + 1;
  const blob = encrypt(dataKey, Buffer.from(JSON.stringify(state)), AAD);
  for (const target of [path, copyPathOf(path)]) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(`${target}.tmp`, blob, { mode: 0o600 });
    await rename(`${target}.tmp`, target);
  }
  return changes;
}
