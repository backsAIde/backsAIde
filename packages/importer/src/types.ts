/** A file of the source export, as the readers hand it over. Paths use "/" and are relative to the export root. */
export interface SourceFile {
  path: string;
  data: Uint8Array;
  /** Last change in milliseconds since 1970, when the source knows it. */
  mtime?: number;
}

export interface OutNote {
  path: string;
  content: string;
  /** Source file this note came from. */
  from: string;
}

export interface OutAttachment {
  /** SHA-256 of the bytes, lower-case hex: the name the server stores it under. */
  hash: string;
  name: string;
  data: Uint8Array;
  from: string;
}

/** What happened to one source file. Every source file gets exactly one entry. */
export type Fate = 'imported' | 'converted' | 'skipped';

export interface ReportEntry {
  source: string;
  fate: Fate;
  /** Where it went (note path or attachment name), for imported and converted files. */
  target?: string;
  /** Why it was skipped, or what was changed on the way. */
  note?: string;
}

export type Format = 'markdown' | 'obsidian' | 'logseq' | 'joplin' | 'textbundle' | 'evernote' | 'keep' | 'roam' | 'simplenote' | 'standardnotes' | 'jex' | 'html' | 'notion';

export interface ImportResult {
  format: Format;
  notes: OutNote[];
  attachments: OutAttachment[];
  report: ReportEntry[];
  /** Things that did not fully survive, without a file of their own (an unresolved link, an embedded note ...). */
  warnings: string[];
}

export interface ImportOptions {
  /** Force a source type instead of detecting it. */
  format?: Format;
  /** Write the source's last-change date into the front matter as `updated:`. */
  dates?: boolean;
  /** Attachments above this size are skipped (the server refuses them anyway). */
  maxAttachmentBytes?: number;
  /** Notes above this size are skipped (the server refuses them anyway). */
  maxNoteBytes?: number;
  /** Google Keep: also take archived / deleted notes. Simplenote: also take the trash. */
  keepArchived?: boolean;
  keepTrashed?: boolean;
  simplenoteTrash?: boolean;
}

export class ImportError extends Error {}
