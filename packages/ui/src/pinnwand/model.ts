import type * as YT from 'yjs';
import { deleteField, itemObject, setField, type Json, type YModule } from '@backsaide/core';

/**
 * The Pinnwand in the page (6.8): plain cards and connections read from the live Yjs document of a `.pinnwand` file
 * (core/pinnwand/ydoc), and every change made as one Yjs transaction of this person. Undo and redo use a
 * `Y.UndoManager` that tracks only this person's own changes (`LOCAL`), so nobody undoes somebody else's work.
 */

export type Side = 'oben' | 'rechts' | 'unten' | 'links';
export type End = 'keins' | 'pfeil';

export interface Card {
  id: string;
  art: string;
  x: number;
  y: number;
  w: number;
  h: number;
  farbe: string | null;
  text: string;
  datei: string;
  abschnitt: string;
  url: string;
  titel: string;
  hintergrund: string;
  hintergrundStil: string;
  z: number;
}

export interface Edge {
  id: string;
  von: string;
  nach: string;
  vonSeite: Side | null;
  nachSeite: Side | null;
  vonEnde: End;
  nachEnde: End;
  farbe: string | null;
  beschriftung: string;
  z: number;
}

/** Origin of this person's changes (what the undo manager tracks). */
export const LOCAL = Symbol('pinnwand-local');

/** Order of the fields of a new card and a new connection (as the import writes them). */
export const CARD_ORDER = ['id', 'art', 'text', 'datei', 'abschnitt', 'url', 'x', 'y', 'breite', 'hoehe', 'farbe', 'titel', 'hintergrund', 'hintergrundStil'];
export const EDGE_ORDER = ['id', 'von', 'vonSeite', 'vonEnde', 'nach', 'nachSeite', 'nachEnde', 'farbe', 'beschriftung'];

const SIDES: readonly string[] = ['oben', 'rechts', 'unten', 'links'];
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Colours: a preset "1" to "6" or `#rgb`/`#rrggbb`; anything else is no colour (never reaches CSS). */
export const color = (v: unknown): string | null => (typeof v === 'string' && (/^[1-6]$/.test(v) || /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(v)) ? v : null);

export function newId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function toCard(id: string, m: YT.Map<unknown>): Card {
  const o = itemObject(id, m);
  const z = m.get('z');
  return {
    id,
    art: text(o.art) || 'text',
    x: num(o.x, 0),
    y: num(o.y, 0),
    w: Math.max(20, num(o.breite, 250)),
    h: Math.max(20, num(o.hoehe, 60)),
    farbe: color(o.farbe),
    text: text(o.text),
    datei: text(o.datei),
    abschnitt: text(o.abschnitt),
    url: text(o.url),
    titel: text(o.titel),
    hintergrund: text(o.hintergrund),
    hintergrundStil: text(o.hintergrundStil),
    z: num(z, 0),
  };
}

function toEdge(id: string, m: YT.Map<unknown>): Edge {
  const o = itemObject(id, m);
  const side = (v: unknown): Side | null => (typeof v === 'string' && SIDES.includes(v) ? (v as Side) : null);
  return {
    id,
    von: text(o.von),
    nach: text(o.nach),
    vonSeite: side(o.vonSeite),
    nachSeite: side(o.nachSeite),
    vonEnde: o.vonEnde === 'pfeil' ? 'pfeil' : 'keins',
    nachEnde: o.nachEnde === 'keins' ? 'keins' : 'pfeil',
    farbe: color(o.farbe),
    beschriftung: text(o.beschriftung),
    z: num(m.get('z'), 0),
  };
}

function sameShallow<T extends object>(a: T, b: T): boolean {
  for (const k of Object.keys(a) as (keyof T)[]) if (a[k] !== b[k]) return false;
  return true;
}

export class BoardModel {
  cards: Card[] = [];
  edges: Edge[] = [];
  readonly byId = new Map<string, Card>();
  readonly undo: YT.UndoManager;
  private readonly nodes: YT.Map<unknown>;
  private readonly edgeMap: YT.Map<unknown>;
  private readonly listeners = new Set<() => void>();
  private pending = false;

  constructor(
    private readonly Y: YModule,
    readonly doc: YT.Doc,
  ) {
    this.nodes = doc.getMap('nodes');
    this.edgeMap = doc.getMap('edges');
    this.undo = new Y.UndoManager([this.nodes, this.edgeMap, doc.getMap('canvas')], { trackedOrigins: new Set([LOCAL]), captureTimeout: 500 });
    this.read();
    this.nodes.observeDeep(this.changed);
    this.edgeMap.observeDeep(this.changed);
  }

  private readonly changed = (): void => {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      this.read();
      for (const l of this.listeners) l();
    });
  };

  /** Reads everything again; unchanged cards and connections keep their object (cheap redraws). */
  read(): void {
    const old = new Map(this.cards.map((c) => [c.id, c]));
    const cards: Card[] = [];
    for (const [id, m] of this.nodes.entries()) {
      if (!(m instanceof this.Y.Map)) continue;
      const c = toCard(id, m as YT.Map<unknown>);
      const prev = old.get(id);
      cards.push(prev && sameShallow(prev, c) ? prev : c);
    }
    cards.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
    const oldE = new Map(this.edges.map((e) => [e.id, e]));
    const edges: Edge[] = [];
    for (const [id, m] of this.edgeMap.entries()) {
      if (!(m instanceof this.Y.Map)) continue;
      const e = toEdge(id, m as YT.Map<unknown>);
      const prev = oldE.get(id);
      edges.push(prev && sameShallow(prev, e) ? prev : e);
    }
    edges.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
    this.cards = cards;
    this.edges = edges;
    this.byId.clear();
    for (const c of cards) this.byId.set(c.id, c);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** One change of this person (undoable as one step). */
  transact(fn: () => void): void {
    this.doc.transact(fn, LOCAL);
  }

  private maxZ(map: YT.Map<unknown>): number {
    let top = 0;
    for (const m of map.values()) if (m instanceof this.Y.Map) top = Math.max(top, num((m as YT.Map<unknown>).get('z'), 0));
    return top;
  }

  private minZ(map: YT.Map<unknown>): number {
    let low = 0;
    for (const m of map.values()) if (m instanceof this.Y.Map) low = Math.min(low, num((m as YT.Map<unknown>).get('z'), 0));
    return low;
  }

  private write(m: YT.Map<unknown>, order: string[], fields: Record<string, Json | undefined>): void {
    const names = Array.isArray(m.get('o')) ? [...(m.get('o') as string[])] : ['id'];
    let grew = false;
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) {
        deleteField(m, k);
        continue;
      }
      setField(m, k, v);
      if (!names.includes(k)) {
        names.push(k);
        grew = true;
      }
    }
    if (grew) m.set('o', [...order.filter((n) => names.includes(n)), ...names.filter((n) => !order.includes(n))]);
  }

  /** A new card (groups go below everything, other cards on top); returns its id. */
  addCard(fields: Record<string, Json>): string {
    const id = newId();
    this.transact(() => {
      const m = new this.Y.Map<unknown>();
      this.nodes.set(id, m);
      m.set('o', ['id']);
      this.write(m, CARD_ORDER, fields);
      m.set('z', fields.art === 'gruppe' ? this.minZ(this.nodes) - 1 : this.maxZ(this.nodes) + 1);
    });
    return id;
  }

  /** Changes fields of cards (`undefined` removes a field), in one step. */
  updateCards(patches: Map<string, Record<string, Json | undefined>>): void {
    this.transact(() => {
      for (const [id, p] of patches) {
        const m = this.nodes.get(id);
        if (m instanceof this.Y.Map) this.write(m as YT.Map<unknown>, CARD_ORDER, p);
      }
    });
  }

  updateCard(id: string, p: Record<string, Json | undefined>): void {
    this.updateCards(new Map([[id, p]]));
  }

  /** Puts cards on top (dragging a card brings it to the front, groups stay below). */
  toFront(ids: string[]): void {
    const movable = ids.filter((id) => this.byId.get(id)?.art !== 'gruppe');
    if (movable.length === 0) return;
    const top = this.maxZ(this.nodes);
    // Already the top card: nothing to write (a click or a small drag of the front card changes no order).
    if (movable.length === 1 && num((this.nodes.get(movable[0] ?? '') as YT.Map<unknown> | undefined)?.get('z'), 0) === top) return;
    this.transact(() => {
      movable.forEach((id, i) => (this.nodes.get(id) as YT.Map<unknown>).set('z', top + 1 + i));
    });
  }

  /** Removes cards and every connection at them. */
  removeCards(ids: string[]): void {
    const gone = new Set(ids);
    this.transact(() => {
      for (const id of ids) this.nodes.delete(id);
      for (const e of this.edges) if (gone.has(e.von) || gone.has(e.nach)) this.edgeMap.delete(e.id);
    });
  }

  addEdge(fields: Record<string, Json>): string {
    const id = newId();
    this.transact(() => {
      const m = new this.Y.Map<unknown>();
      this.edgeMap.set(id, m);
      m.set('o', ['id']);
      this.write(m, EDGE_ORDER, fields);
      m.set('z', this.maxZ(this.edgeMap) + 1);
    });
    return id;
  }

  updateEdge(id: string, p: Record<string, Json | undefined>): void {
    this.transact(() => {
      const m = this.edgeMap.get(id);
      if (m instanceof this.Y.Map) this.write(m as YT.Map<unknown>, EDGE_ORDER, p);
    });
  }

  removeEdges(ids: string[]): void {
    this.transact(() => {
      for (const id of ids) this.edgeMap.delete(id);
    });
  }

  destroy(): void {
    this.nodes.unobserveDeep(this.changed);
    this.edgeMap.unobserveDeep(this.changed);
    this.undo.destroy();
    this.listeners.clear();
  }
}
