import * as Y from 'yjs';

/**
 * Checks an incoming Yjs update before it touches a document (risk R4 of the spike): the note is one `Y.Text` named
 * `body` with plain text, nothing else. Updates that create other root types, nested types, formatting, embeds or any
 * other content kind are refused. Also reports whether the update changes anything (readers may only send empty ones)
 * and how many characters it inserts (limit on the size of a note).
 */

export const ROOT = 'body';

export type UpdateCheck = { ok: true; content: boolean; inserted: number; structs: number; clients: number[] } | { ok: false; reason: string };

export function checkUpdate(update: Uint8Array): UpdateCheck {
  let decoded: ReturnType<typeof Y.decodeUpdate>;
  try {
    decoded = Y.decodeUpdate(update);
  } catch {
    return { ok: false, reason: 'undecodable' };
  }
  let inserted = 0;
  let structs = 0;
  const clients = new Set<number>();
  for (const s of decoded.structs) {
    if (s instanceof Y.Skip) continue;
    structs++;
    // Whose changes these are: a connection may only bring changes of its own client ids (review 6.2, F2/F3).
    clients.add(s.id.client);
    if (s instanceof Y.GC) continue;
    if (!(s instanceof Y.Item)) return { ok: false, reason: 'struct' };
    // Root-level items name their parent type; only `body` exists. Items inside nested types (an ID parent) cannot be
    // legitimate, because no nested type is allowed.
    // Decoded without a document, the parent is the name of the root type (a string) or the id of a nested type.
    const parent: unknown = s.parent;
    if (parent !== null && parent !== ROOT) return { ok: false, reason: 'parent' };
    if (s.parentSub !== null) return { ok: false, reason: 'map' };
    if (s.content instanceof Y.ContentString) inserted += s.content.str.length;
    else if (s.content instanceof Y.ContentDeleted) inserted += s.content.len;
    else return { ok: false, reason: 'content' };
  }
  return { ok: true, content: structs > 0 || decoded.ds.clients.size > 0, inserted, structs, clients: [...clients] };
}
