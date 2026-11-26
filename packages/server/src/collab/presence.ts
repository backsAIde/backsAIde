import { createHash } from 'node:crypto';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

/**
 * Presence (Yjs awareness) as the server lets it through. The client decides only where its cursor is; who it is
 * (name, colour, user id) the server writes itself from the signed-in person, so nobody can appear under another name
 * and no style text from a client reaches other browsers (the colour ends up in a style attribute there). A
 * connection may control at most a few awareness client ids, and none another connection already holds.
 *
 * Presence is personal data towards the other members (who has which note open); it lives only in memory and is never
 * written to disk (legal check 6.2).
 */

export const MAX_PRESENCE_IDS = 4;
const MAX_STATE_JSON = 2048;

export interface Who {
  userId: string;
  name: string;
}

export interface PresenceOwner {
  /** Awareness client ids this connection controls. */
  readonly ids: Set<number>;
}

const COLORS = ['#b4441f', '#1f6fb4', '#2f8a3b', '#8a2fa0', '#a06a00', '#c0306a', '#13797a', '#5a5fd0'];

export function colorOf(userId: string): string {
  const h = createHash('sha256').update(userId).digest();
  return COLORS[(h[0] ?? 0) % COLORS.length] ?? '#1f6fb4';
}

type RelPos = { type: { client: number; clock: number } | null; tname: string | null; item: { client: number; clock: number } | null; assoc: number };

const isUint = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 0xffffffff * 1024;

function id(x: unknown): { client: number; clock: number } | null | undefined {
  if (x === null || x === undefined) return null;
  if (typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  return isUint(o.client) && isUint(o.clock) ? { client: o.client, clock: o.clock } : undefined;
}

function relPos(x: unknown): RelPos | null {
  if (typeof x !== 'object' || x === null) return null;
  const o = x as Record<string, unknown>;
  const type = id(o.type);
  const item = id(o.item);
  const tname = o.tname === null || o.tname === undefined ? null : o.tname === 'body' ? 'body' : undefined;
  const assoc = o.assoc === undefined ? 0 : typeof o.assoc === 'number' && Number.isInteger(o.assoc) && Math.abs(o.assoc) <= 1 ? o.assoc : undefined;
  if (type === undefined || item === undefined || tname === undefined || assoc === undefined) return null;
  if (type === null && tname === null && item === null) return null;
  return { type, tname, item, assoc };
}

/** The state the server keeps for a client: identity from the server, cursor from the client (or null). */
export function cleanState(raw: unknown, who: Who): Record<string, unknown> {
  let cursor: { anchor: RelPos; head: RelPos } | null = null;
  if (typeof raw === 'object' && raw !== null) {
    const c = (raw as Record<string, unknown>).cursor;
    if (typeof c === 'object' && c !== null) {
      const anchor = relPos((c as Record<string, unknown>).anchor);
      const head = relPos((c as Record<string, unknown>).head);
      if (anchor && head) cursor = { anchor, head };
    }
  }
  const color = colorOf(who.userId);
  return { user: { id: who.userId, name: who.name.slice(0, 60), color, colorLight: `${color}33` }, cursor };
}

/**
 * Rewrites an awareness update of one connection. Returns the update to apply, or 'refuse' when it claims ids of
 * others, too many ids, or is malformed.
 */
export function cleanAwareness(update: Uint8Array, owner: PresenceOwner, takenByOthers: (id: number) => boolean, who: Who): { update: Uint8Array; ids: number[]; cursors: string } | 'refuse' {
  try {
    const dec = decoding.createDecoder(update);
    const n = decoding.readVarUint(dec);
    if (n > MAX_PRESENCE_IDS) return 'refuse';
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, n);
    const ids: number[] = [];
    const cursors: string[] = [];
    for (let i = 0; i < n; i++) {
      const clientId = decoding.readVarUint(dec);
      const clock = decoding.readVarUint(dec);
      const json = decoding.readVarString(dec);
      if (json.length > MAX_STATE_JSON) return 'refuse';
      if (!owner.ids.has(clientId) && !ids.includes(clientId)) {
        const fresh = ids.filter((x) => !owner.ids.has(x)).length;
        if (takenByOthers(clientId) || owner.ids.size + fresh >= MAX_PRESENCE_IDS) return 'refuse';
      }
      ids.push(clientId);
      const parsed: unknown = JSON.parse(json);
      encoding.writeVarUint(enc, clientId);
      encoding.writeVarUint(enc, clock);
      const state = parsed === null ? null : cleanState(parsed, who);
      cursors.push(JSON.stringify(state?.cursor ?? null));
      encoding.writeVarString(enc, JSON.stringify(state));
    }
    if (decoding.hasContent(dec)) return 'refuse';
    return { update: encoding.toUint8Array(enc), ids, cursors: cursors.join('|') };
  } catch {
    return 'refuse';
  }
}
