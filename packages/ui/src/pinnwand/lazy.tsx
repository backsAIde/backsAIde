import { useEffect, useState } from 'preact/hooks';
import type { BoardProps } from './Board.js';

/** The Pinnwand loads on first use (its own part of the bundle), like the views of 6.7. */
type Mod = typeof import('./Board.js');
let loading: Promise<Mod> | null = null;
export const loadBoard = (): Promise<Mod> => (loading ??= import('./Board.js'));

export function LazyBoard(props: BoardProps) {
  const [m, setM] = useState<Mod | null>(null);
  useEffect(() => {
    let live = true;
    void loadBoard().then((x) => live && setM(() => x));
    return () => {
      live = false;
    };
  }, []);
  return m ? <m.Board {...props} /> : <p class="muted">…</p>;
}
