import type { EventName } from '@backsaide/core';
import type { NoteStore, StoredNote } from '../storage/notes.js';

/**
 * Turns the change feed of a vault into extension events (6.9): note created, changed, renamed, deleted, and one
 * `index.changed` per batch. Moves and final deletions leave a tombstone that names the note in `of`; a deletion
 * into the trash leaves the note itself marked deleted.
 */

export interface ExtEvent {
  name: EventName;
  /** The note path the event is about (the new path for a rename). */
  path: string;
  from?: string;
  /** The note's id (rights may name single notes). */
  id?: string;
}

export class ChangeTracker {
  private rev: number;
  private readonly known = new Map<string, string>();

  constructor(private readonly store: NoteStore) {
    this.rev = store.revision;
    for (const n of store.list()) if (!n.deleted) this.known.set(n.id, n.path);
  }

  /** Events since the last call. */
  next(): ExtEvent[] {
    const recs: StoredNote[] = this.store.changes(this.rev);
    const out: ExtEvent[] = [];
    for (const n of recs) {
      this.rev = Math.max(this.rev, n.rev);
      if (n.deleted) {
        const target = n.of ?? n.id;
        const live = this.store.getById(target);
        if (n.of !== undefined && live && !live.deleted) {
          out.push({ name: 'note.renamed', path: live.path, from: n.path, id: live.id });
          this.known.set(live.id, live.path);
        } else if (this.known.has(target)) {
          out.push({ name: 'note.deleted', path: n.path, id: target });
          this.known.delete(target);
        }
        continue;
      }
      const before = this.known.get(n.id);
      if (before === undefined) out.push({ name: 'note.created', path: n.path, id: n.id });
      else if (before === n.path) out.push({ name: 'note.changed', path: n.path, id: n.id });
      this.known.set(n.id, n.path);
    }
    // A rename shows up as the moved note and its tombstone: the plain "changed" of the moved note goes.
    const renamed = new Set(out.filter((e) => e.name === 'note.renamed').map((e) => e.path));
    const events = out.filter((e) => !((e.name === 'note.created' || e.name === 'note.changed') && renamed.has(e.path)));
    if (events.length > 0) events.push({ name: 'index.changed', path: '' });
    return events;
  }
}
