/**
 * Vorgänge (7.2): the shared work state of one person. Every participant (the person in the browser, Claude Code in
 * the agent cockpit, Claude Code on a PC over the MCP connector) sees the same list. Kept by the server per person,
 * encrypted at rest; the page only shows what the server answers and never stores it.
 */

export type VorgangQuelle = 'cockpit' | 'pc' | 'andere';
export type VorgangWer = 'du' | 'claude' | 'werkzeug';
/**
 * Where the server got a Vorgang from (set by the server, never by the caller): the person's browser or app, the
 * cockpit's reading of Claude Code's session log, or a report of a Claude connection over MCP.
 */
export type VorgangHerkunft = 'browser' | 'cockpit-protokoll' | 'mcp';

export const VORGANG_QUELLEN: readonly VorgangQuelle[] = ['cockpit', 'pc', 'andere'];
export const VORGANG_WER: readonly VorgangWer[] = ['du', 'claude', 'werkzeug'];

/** One line of the history: who said or did what, when (ISO time). */
export interface VorgangEintrag {
  zeit: string;
  wer: VorgangWer;
  text: string;
}

/** What the list shows: source, title, start/end, whether it still runs, the last commands. */
export interface VorgangKurz {
  id: string;
  quelle: VorgangQuelle;
  titel: string;
  /** ISO time. */
  start: string;
  /** ISO time, null while it runs. */
  ende: string | null;
  laeuft: boolean;
  /** The last (at most 5) inputs of the person, each at most 200 characters. */
  befehle: string[];
  /** Set by the server (7.2, review); missing for Vorgänge stored before it. */
  herkunft?: VorgangHerkunft;
}

export interface Vorgang extends VorgangKurz {
  eintraege: VorgangEintrag[];
}

/** Limits the server keeps (the page may use them for its texts). */
export const VORGANG_LIMITS = {
  /** Vorgänge per person; the oldest go first. */
  maxVorgaenge: 50,
  /** Bytes per Vorgang (JSON); the oldest entries go first. */
  maxBytes: 256 * 1024,
  maxBefehle: 5,
  maxBefehlChars: 200,
  maxTitelChars: 200,
  maxEintragChars: 32_000,
  maxEintraege: 5000,
} as const;
