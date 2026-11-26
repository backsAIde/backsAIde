import { useEffect, useState } from 'preact/hooks';
import type { BaseViewProps } from './BaseView.js';
import { setBaseMounter } from './mount.js';
import type { Workspace } from '../workspace/state.js';

/** The views of 6.7 load on first use, so the start page stays small. */
type Mod = typeof import('./BaseView.js');
type BoardMod = typeof import('./Board.js');

let loading: Promise<Mod> | null = null;
const load = (): Promise<Mod> => (loading ??= import('./BaseView.js'));

function useMod<T>(get: () => Promise<T>): T | null {
  const [m, setM] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    void get().then((x) => live && setM(() => x));
    return () => {
      live = false;
    };
  }, []);
  return m;
}

export function LazyBaseView(props: BaseViewProps) {
  const m = useMod(load);
  return m ? <m.BaseView {...props} /> : <p class="muted">…</p>;
}

export function LazyTasksPane(props: { ws: Workspace; say(s: string): void }) {
  const m = useMod(load);
  return m ? <m.TasksPane {...props} /> : <p class="muted">…</p>;
}

export function LazyBoardView(props: { text: string; canWrite: boolean; onChange(next: string): void }) {
  const m = useMod<BoardMod>(() => import('./Board.js'));
  return m ? <m.BoardView {...props} /> : <p class="muted">…</p>;
}

/** Registers the mounter of the placeholders; the views load when the first placeholder appears. */
export function registerBases(ws: Workspace, say: (s: string) => void): () => void {
  let real: ReturnType<Mod['baseMounter']> | null = null;
  const pending = new Set<HTMLElement>();
  setBaseMounter({
    mount(el) {
      if (real) return real.mount(el);
      pending.add(el);
      void load().then((m) => {
        real ??= m.baseMounter(ws, say);
        for (const p of pending) real.mount(p);
        pending.clear();
      });
    },
    unmount(el) {
      pending.delete(el);
      real?.unmount(el);
    },
  });
  return () => setBaseMounter(null);
}
