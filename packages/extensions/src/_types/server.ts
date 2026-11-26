/**
 * The interface the server parts of our own extensions see inside the QuickJS sandbox (6.9): the frozen `bsa` object
 * of packages/server/src/ext/sandbox/prelude.ts. Nothing else exists there (no require, no fetch, no timers).
 */

export interface NoteRef {
  path: string;
  rev: number;
  updatedAt: string;
}

export interface GuestBsa {
  notes: {
    list(folder?: string): Promise<NoteRef[]>;
    read(path: string): Promise<{ path: string; content: string; rev: number }>;
    write(path: string, content: string, baseRev?: number | null): Promise<{ path: string; rev: number }>;
    append(path: string, text: string): Promise<{ path: string; rev: number }>;
  };
  index: {
    tags(): Promise<{ tag: string; count: number }[]>;
    tasks(): Promise<{ path: string; line: number; status: string; done: boolean; text: string }[]>;
    backlinks(path: string): Promise<{ path: string; lines: number[] }[]>;
  };
  storage: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> };
  settings(): Promise<Record<string, unknown>>;
  log(...parts: unknown[]): Promise<unknown>;
  on(event: string, fn: (p: { path?: string; from?: string }) => unknown): void;
  handle(name: string, fn: (args: unknown) => unknown): void;
  onSchedule(id: string, fn: (r: { id: string; params: Record<string, string>; exitCode?: number | null; timedOut?: boolean; output?: string }) => unknown): void;
}

export function guest(): GuestBsa {
  return (globalThis as unknown as { bsa: GuestBsa }).bsa;
}
