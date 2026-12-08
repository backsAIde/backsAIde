/**
 * Messages between the page (host) and an extension frame (6.9). They travel over a MessageChannel port that the
 * page hands to its own srcdoc iframe once; nothing else of the page is reachable from the frame. Everything is
 * plain JSON. The page checks every call (`rpc`) against the rights the server gave for this person and vault, and
 * the server checks again.
 */

export type Role = 'background' | 'view' | 'block';

export interface InitMsg {
  type: 'init';
  ext: { id: string; name: string; version: string };
  perms: string[];
  role: Role;
  /** View id (role view) or code block language (role block). */
  view?: string;
  settings: Record<string, unknown>;
  theme: 'light' | 'dark';
  /** Role block: the source and the note of the code block. */
  block?: { lang: string; source: string; path: string };
}

export type RequestKind = 'command' | 'render' | 'postprocess' | 'decorate' | 'complete' | 'baseView';

/** Page → frame. `code` is the extension's script; the frame runtime starts it in a Worker (review 6.9c, R69C-4). */
export type ToFrame =
  | InitMsg
  | { type: 'code'; code: string }
  | { type: 'request'; id: number; kind: RequestKind; name: string; payload: unknown }
  | { type: 'reply'; id: number; ok: boolean; value: unknown }
  | { type: 'event'; name: string; payload: unknown }
  /**
   * 8.8.0: the height in CSS pixels of the part of the page the frame is shown in (the visible pane, smaller when a phone
   * keyboard is open). The runtime only sets it as the CSS variable --bsa-vh; never relayed to the worker.
   */
  | { type: 'viewport'; px: number }
  /**
   * 9.0.0: the theme the page shows now and its design tokens (checked names and values, see theme-tokens.ts). The
   * runtime sets html[data-theme] and the --bsa-* properties; never relayed to the worker.
   */
  | { type: 'theme'; theme: 'light' | 'dark'; tokens: Record<string, string> };

/** Frame → page. */
export type FromFrame =
  | { type: 'ready' }
  | { type: 'rpc'; id: number; method: string; args: unknown }
  | { type: 'response'; id: number; ok: boolean; value: unknown }
  | { type: 'register'; what: 'command' | 'codeBlock' | 'postProcess' | 'decorate' | 'complete' | 'baseView'; name: string }
  | { type: 'height'; px: number }
  /** 7.1: a link clicked in the runtime's terminal widget (never relayed from the worker). */
  | { type: 'link'; url: string }
  /** 7.1: the person typed or clicked in the frame (the page keeps the session; never relayed from the worker). */
  | { type: 'activity' }
  /**
   * 7.2: an image the person dropped or pasted into a terminal widget (a real event, never relayed from the worker).
   * The page keeps it a short while for the worker's `terminal.file` call, which names the session.
   */
  | { type: 'file'; file: Blob; name: string };

/**
 * Between the frame runtime and the extension's Worker (review 6.9c, R69C-4). The worker describes its interface as
 * HTML (cleaned and drawn by the runtime), sets single properties, drives the runtime's terminal widget; the runtime
 * reports interface events back. Everything else is the page protocol above, relayed as it is.
 */
export interface UiSet {
  type: 'ui.set';
  id: string;
  text?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  /** 7.6.0: opens or closes a <details> element (the cockpit folds its overview when a terminal opens). */
  open?: boolean;
}

export type FromWorker =
  | Exclude<FromFrame, { type: 'ready' } | { type: 'link' } | { type: 'activity' } | { type: 'file' }>
  | { type: 'ui.render'; html: string; target?: string }
  | UiSet
  | { type: 'ui.terminal'; name: string; op: 'write' | 'reset' | 'focus' | 'options'; data?: string }
  /** 8.4.0: the state of the runtime's face widget `<div data-face data-id="id">` (checked by the runtime). */
  | { type: 'ui.face'; id: string; state: unknown };

export interface UiEvent {
  type: 'ui.event';
  /**
   * click, input, change; terminal.input and terminal.resize come from the terminal widget. 7.2: terminal.file, a file
   * dropped or pasted into the widget `id` (value: its name, empty when it is no image of a known kind).
   */
  kind: 'click' | 'input' | 'change' | 'terminal.input' | 'terminal.resize' | 'terminal.file' | 'terminal.screen';
  action: string;
  id: string;
  value?: string;
  checked?: boolean;
  cols?: number;
  rows?: number;
}

export type ToWorker = Exclude<ToFrame, { type: 'code' } | { type: 'viewport' } | { type: 'theme' }> | UiEvent;

/** Styles a decoration may ask for; the page maps them to its own classes (an extension brings no CSS into the page). */
export const DECORATION_STYLES = ['highlight', 'muted', 'strong', 'underline', 'error', 'ok', 'due', 'overdue'] as const;
export type DecorationStyle = (typeof DECORATION_STYLES)[number];

export interface Decoration {
  from: number;
  to: number;
  style: DecorationStyle;
  title?: string;
}

export interface CompletionItem {
  label: string;
  insert: string;
  detail?: string;
}

/** A change an editor command hands back (applied by the page if the extension may write the note). */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export const MAX_FRAME_MESSAGE = 1024 * 1024;
