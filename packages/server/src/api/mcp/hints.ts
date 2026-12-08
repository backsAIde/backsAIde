/**
 * 8.6.0: MCP tool annotations (spec 2025-11-25, `ToolAnnotations`): hints for the client, e.g. which tools it may run
 * without asking. All four are given for every tool, so no client falls back to the spec's defaults (not read-only,
 * destructive, open world). They are hints only; the server checks every right itself.
 */
export interface ToolHints {
  /** The tool does not change anything. */
  readOnlyHint: boolean;
  /** It may replace or remove something (false: it only adds). Meaningful only when not read-only. */
  destructiveHint: boolean;
  /** Calling it again with the same arguments changes nothing more. Meaningful only when not read-only. */
  idempotentHint: boolean;
  /** It talks to something outside this server (a mail provider, an extension's own code). */
  openWorldHint: boolean;
}

const hints = (readOnlyHint: boolean, destructiveHint: boolean, idempotentHint: boolean, openWorldHint: boolean): ToolHints => ({ readOnlyHint, destructiveHint, idempotentHint, openWorldHint });

/** Reads the person's notes, attachments, skills, Vorgänge or the server's own data. */
export const READ = hints(true, false, true, false);
/** Reads the person's mailboxes at their mail provider. */
export const READ_MAIL = hints(true, false, true, true);
/** Adds to the notes or Vorgänge (a new note, a line, an entry); replaces nothing. */
export const ADD = hints(false, false, false, false);
/** Replaces a note (or makes it); the same content again changes nothing more. */
export const REPLACE = hints(false, true, true, false);
/** Changes state at the mail provider that can be set back (read/unread, flags); the same call again changes nothing. */
export const MAIL_FLAGS = hints(false, false, true, true);
/** Adds at the mail provider or from it (a draft, a note from a mail). */
export const MAIL_ADD = hints(false, false, false, true);
/** Moves mails into another folder: the target may be the trash or junk folder, so it counts as removing (8.6.0 review). */
export const MAIL_MOVE = hints(false, true, true, true);
/** Cannot be taken back or may remove (sending a mail, putting mails into the trash, an extension's command). */
export const OUTWARD = hints(false, true, false, true);
