import { noteName } from '@backsaide/core';
import { ApiError, api } from '../api.js';
import { deletedNotes, native, nativeStore } from '../native.js';
import type { VaultInfo } from './source.js';
import { t } from '../i18n.js';

/**
 * What the Android app keeps when the server does not take it (6.4), in one place for both kinds of kept changes:
 * the queue of notes created, renamed and deleted offline (`ops:<vault>`, applied by NativeSource) and the outboxes of
 * live documents the server refused (collab.ts, Java parks them). One rule for both: keep, copy once, show the state.
 * Nothing the person wrote leaves the phone before its text is on the server, as the note itself, as a conflict copy
 * next to it, or (without the right there) in the person's own vault under `Gerettet/<vault>/`. When none of this is
 * possible it stays on the phone, marked, until it works or the person signs out.
 */

/** One step made offline, applied in order once the server is reachable. */
export type Op =
  | { kind: 'create'; path: string; content: string; at: string; failed?: boolean }
  | { kind: 'move'; id: string; from: string; to: string; failed?: boolean }
  | { kind: 'delete'; id: string; path: string; baseRev: number; failed?: boolean }
  /** Text typed into a note created offline while its create was on the way, not saved yet (review 6.4b, R64B-7). */
  | { kind: 'update'; id: string; path: string; content: string; baseRev: number; failed?: boolean };

const ID = /^[0-9a-f]{16}$/;

/** The queue of a vault from the store; damaged entries are skipped. */
export async function readOps(vaultId: string): Promise<Op[]> {
  const raw = await nativeStore.get(`ops:${vaultId}`);
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: Op[] = [];
  for (const o of list as Record<string, unknown>[]) {
    if (!o || typeof o !== 'object') continue;
    const failed = o.failed === true ? { failed: true } : {};
    if (o.kind === 'create' && typeof o.path === 'string' && typeof o.content === 'string') out.push({ kind: 'create', path: o.path, content: o.content, at: typeof o.at === 'string' ? o.at : new Date().toISOString(), ...failed });
    else if (o.kind === 'move' && typeof o.id === 'string' && ID.test(o.id) && typeof o.from === 'string' && typeof o.to === 'string') out.push({ kind: 'move', id: o.id, from: o.from, to: o.to, ...failed });
    else if (o.kind === 'delete' && typeof o.id === 'string' && ID.test(o.id) && typeof o.path === 'string' && typeof o.baseRev === 'number') out.push({ kind: 'delete', id: o.id, path: o.path, baseRev: o.baseRev, ...failed });
    else if (o.kind === 'update' && typeof o.id === 'string' && ID.test(o.id) && typeof o.path === 'string' && typeof o.content === 'string' && typeof o.baseRev === 'number') out.push({ kind: 'update', id: o.id, path: o.path, content: o.content, baseRev: o.baseRev, ...failed });
  }
  return out;
}

export async function writeOps(vaultId: string, ops: Op[]): Promise<void> {
  await nativeStore.put(`ops:${vaultId}`, JSON.stringify(ops));
}

const stamp = (): string => new Date().toLocaleString('de-DE').replace(/[/:]/g, '-');

/** "Ordner/Plan (Konflikt 18.11.2026, 14-03-12).md" next to the note. */
export const conflictPath = (path: string): string => `${path.replace(/\.md$/, '')} (Konflikt ${stamp()}).md`;

/** Where a text goes in the personal vault when its own vault does not take it any more. */
export const rescuePath = (vaultName: string, path: string): string => `Gerettet/${vaultName.replace(/[\\/:*?"<>|#^[\]]+/g, '-').trim() || 'Tresor'}/${path}`;

export type PutResult = { ok: true; path: string; id: string; rev: number } | { ok: false; status: number; copy?: string };

/**
 * A new note over REST v3 with `merge: 'copy'`: when the name is taken the server keeps the text as a conflict copy
 * next to it and names it (`copy`). Never throws.
 */
export async function putNew(vaultId: string, path: string, content: string): Promise<PutResult> {
  try {
    const r = await api<{ note: { id: string; path: string; rev: number } }>('PUT', `/v3/vaults/${vaultId}/notes`, { path, content, baseRev: null, merge: 'copy' });
    return { ok: true, path: r.note.path, id: r.note.id, rev: r.note.rev };
  } catch (e) {
    if (!(e instanceof ApiError)) return { ok: false, status: 0 };
    const copy = (e.body.copy as { path?: unknown } | null | undefined)?.path;
    return { ok: false, status: e.status, ...(e.status === 409 && typeof copy === 'string' ? { copy } : {}) };
  }
}

export interface Kept {
  vault: VaultInfo;
  path: string;
}

/** "„Plan (Konflikt …)“" or "„Plan“ in „Notizen“" for the messages. */
export const keptName = (k: Kept, from: VaultInfo): string => `„${noteName(k.path)}“${k.vault.id === from.id ? '' : t(' im Tresor „{v}“', { v: k.vault.name })}`;

/** A written-to path where the result went (the note itself, or the copy the server made because the name was taken). */
const landed = (r: PutResult): string | null => (r.ok ? r.path : r.copy ?? null);

/**
 * Saves a text the server would not take as a copy (once; the caller clears what it kept only after this succeeded):
 * next to the note, else in the person's own personal vault under `Gerettet/<vault>/`. Never at another place of the
 * shared vault, where other members could read a text of a folder closed to them (review 6.4b, R64B-3). A 409 without
 * a copy means the server would not place one next to this note (it has rules of its own, R64B-2): personal vault too.
 * Null when none of it worked (offline, licence, server trouble): the caller keeps everything.
 */
export async function keepCopy(vault: VaultInfo, personal: VaultInfo | null, path: string, content: string): Promise<Kept | null> {
  // The server picks the place (review 6.4c, F1): next to the note only when the copy gets the same readers as the
  // note; the page never names a new note in a shared vault itself.
  let status = 0;
  try {
    const r = await api<{ note: { path: string } }>('POST', `/v3/vaults/${vault.id}/conflict-copy`, { path, content });
    return { vault, path: r.note.path };
  } catch (e) {
    if (!(e instanceof ApiError)) return null;
    status = e.status;
  }
  if (status !== 403 && status !== 404 && status !== 400 && status !== 409) return null;
  return rescue(vault, personal, path, content);
}

/** The front matter that marks a personal rescue copy (review 6.4c, F6), in front of the rescued text. */
export function markRescue(content: string, vaultName: string, when = new Date()): string {
  const line = `backsaide-rettung: "Persönliche Rettungskopie aus „${vaultName.replace(/["\\\r\n]/g, ' ')}“ vom ${when.toLocaleString('de-DE')}"`;
  const fm = /^---[ \t]*\r?\n/.exec(content);
  return fm ? `${fm[0]}${line}\n${content.slice(fm[0].length)}` : `---\n${line}\n---\n${content}`;
}

/**
 * Into the personal vault, `Gerettet/<vault>/<path>` (the server makes a copy name when that is taken), marked in its
 * front matter as the person's own rescue copy.
 */
export async function rescue(vault: VaultInfo, personal: VaultInfo | null, path: string, content: string): Promise<Kept | null> {
  if (!personal || personal.id === vault.id) return null;
  const r = await putNew(personal.id, rescuePath(vault.name, path), markRescue(content, vault.name));
  const at = landed(r);
  return at ? { vault: personal, path: at } : null;
}

/**
 * A vault the person no longer sees (App.tsx at start): the notes created there offline go to the personal vault before
 * anything of the vault is deleted. True when the queue is empty afterwards; failed ones stay queued.
 */
export async function rescueQueue(vault: VaultInfo, personal: VaultInfo | null, say: (t: string) => void): Promise<boolean> {
  const ops = await readOps(vault.id);
  const left: Op[] = [];
  for (const op of ops) {
    if (op.kind !== 'create') continue; // renames and deletes of a vault that is gone have nothing left to do
    const at = await rescue(vault, personal, op.path, op.content);
    if (at) say(t('Den Tresor „{v}“ gibt es für dich nicht mehr. Deine dort offline angelegte Notiz „{n}“ ist als {k} gesichert.', { v: vault.name, n: noteName(op.path), k: keptName(at, vault) }));
    else {
      left.push({ ...op, failed: true });
      say(t('Deine offline angelegte Notiz „{n}“ (Tresor „{v}“) ließ sich nicht sichern. Sie bleibt auf diesem Gerät.', { n: noteName(op.path), v: vault.name }));
    }
  }
  await writeOps(vault.id, left);
  return left.length === 0;
}

/**
 * Notes whose outbox the server refused and that are not open (the native side parked them; also the documents of
 * notes the person can no longer see): their text is saved as a copy, then they leave the phone. An outbox parked by a
 * licence refusal of a server of 6.9 or older (402) is not a refusal any more since 7.0 (free software, nothing is
 * locked): its park mark goes, so the background sends it as usual. `textOf` rebuilds the text (the editor part of the page, loaded only when needed).
 */
export async function rescueParked(vaults: VaultInfo[], personal: VaultInfo | null, textOf: (vault: string, note: string) => Promise<{ text: string; path: string | null } | null>, say: (t: string) => void): Promise<void> {
  const parked = await native.parked().catch(() => []);
  for (const entry of parked) {
    const [v = '', n = ''] = entry.split(':');
    if (deletedNotes.has(entry)) continue;
    const code = await nativeStore.get(`park:${entry}`).catch(() => null);
    if (code === '402') {
      await nativeStore.del(`park:${entry}`).catch(() => undefined);
      continue;
    }
    // What the copy holds: these outbox items (and the stored state); anything written after it must stay (R64B-6).
    const items = await nativeStore.list(`out:${entry}`).catch(() => null);
    if (items === null) continue;
    // Nothing unsent of the person: nothing to rescue, the copy of the note just leaves the phone (review 6.4c, F6).
    if (items.length === 0) {
      await native.forgetNote(v, n).catch(() => undefined);
      continue;
    }
    const kept = await textOf(v, n).catch(() => null);
    if (!kept) continue;
    const vault = vaults.find((x) => x.id === v) ?? { id: v, name: 'Tresor', kind: 'shared' as const, role: null, access: 'none' as const };
    const path = kept.path ?? `Notiz ${n}.md`;
    const at = kept.text.trim() === '' ? null : await keepCopy(vault, personal, path, kept.text);
    if (!at && kept.text.trim() !== '') continue;
    await forgetCopied(v, n, items);
    if (at) say(t('Deine Offline-Änderungen an „{n}“ hat der Server nicht übernommen. Sie sind als {k} gesichert.', { n: noteName(path), k: keptName(at, vault) }));
  }
}

/**
 * After the copy: the note leaves the phone only when nothing happened meanwhile. Opened again (the session took the
 * park mark away) or written to (new outbox items): only the items the copy holds go, the rest stays (R64B-6).
 */
async function forgetCopied(v: string, n: string, copied: string[]): Promise<void> {
  const k = `${v}:${n}`;
  const now = await nativeStore.list(`out:${k}`);
  const stillParked = (await nativeStore.get(`park:${k}`)) !== null;
  const same = now.length === copied.length && now.every((x, i) => x === copied[i]);
  if (stillParked && same) {
    await native.forgetNote(v, n);
    return;
  }
  // Drop the copied items from the front of the outbox, keep what came after.
  const prefix = copied.length <= now.length && copied.every((x, i) => x === now[i]) ? copied.length : 0;
  if (prefix === 0) return;
  const rest = now.slice(prefix);
  await nativeStore.clear(`out:${k}`);
  for (const item of rest) await nativeStore.append(`out:${k}`, item);
}
