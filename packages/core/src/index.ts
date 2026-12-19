/** Product name and protocol version shared by server and clients. */
export const PRODUCT = 'backsAIde' as const;
export const PROTOCOL_VERSION = 2 as const;
/** REST API generation of 6.x (v2 stays readable for older clients until 6.4). */
export const API_VERSION = 3 as const;
/** Free software since 7.0: the licence and where its source code is (AGPL-3.0 § 13). The one place to change them. */
export const LICENSE_ID = 'AGPL-3.0-or-later' as const;
export const SOURCE_URL = 'https://github.com/backsAIde/backsAIde' as const;
/** 8.8.0: where people rate the project and give feedback (GitHub Discussions; the app only opens the link, sends nothing). */
export const FEEDBACK_URL = `${SOURCE_URL}/discussions` as const;
/** 8.8.0: the answers of the rating prompt ("Gefällt dir backsAIde?"), shared by page and server. */
export const RATING_CHOICES = ['jetzt', 'spaeter', 'nie'] as const;
export type RatingChoice = (typeof RATING_CHOICES)[number];
/** Source code of one release (tag `v<version>`); the repository root for anything that is not a plain version ("dev"). */
export function sourceUrlFor(version: string): string {
  return /^\d+\.\d+\.\d+$/.test(version) ? `${SOURCE_URL}/tree/v${version}` : SOURCE_URL;
}
/** Default of the highest number of people (user accounts, the owner included) on one server; the admin may change it. */
export const DEFAULT_MAX_MEMBERS = 10 as const;

export { parseFrontMatter, propertyType, type FrontMatter, type PropertyType, type PropertyValue } from './frontmatter.js';
export { cleanTagName, extractMeta, renameTag, splitLink, tagPrefixes, type Heading, type LinkRef, type NoteMeta, type Task } from './meta.js';
export { LinkResolver, aliasCandidates, baseOf, dirOf, joinPath, noteName, resolveSubpath, stripHeading, type Subpath } from './links.js';
export { merge3, type MergeResult } from './merge.js';
export * from './query/index.js';
export { MAX_SNIPPET, MAX_SNIPPETS, allowedCssUrl, cleanCssClass, sanitizeCss, unescapeCss, unescapeCssFully, type SanitizedCss } from './css.js';
export { MAX_FORMAT, addDays, addDuration, addUnit, formatDate, parseDate, parseDuration, setWeekday, startOfDay, weekOfYear, weekStart, type DateLocale, type Duration } from './datefmt.js';
export {
  DEFAULT_DAILY, DEFAULT_UNIQUE, DEFAULT_WEEKLY, TEMPLATE_LIMITS, insertCapture, noNewProperties, periodicDate, periodicPath, renderFormat, renderTemplate, uniquePath,
  type Ask, type AskRequest, type CapturePosition, type FormatContext, type PeriodicSettings, type RenderResult, type TemplateContext,
} from './template.js';
export {
  CANVAS_LIMITS, CanvasError, EMPTY_PINNWAND, LIST, PINNWAND_FORMAT, PINNWAND_VERSION, canonicalPinnwand, canvasOutline, emptyPinnwand, fieldOf, fileRefs, isPinnwandText,
  parsePinnwand, renameFileRefs, serializePinnwand, type CanvasDoc, type CanvasItem, type Json,
} from './pinnwand/format.js';
export { EXTRA, exportJsonCanvas, importJsonCanvas, isJsonCanvasPath } from './pinnwand/jsoncanvas.js';
export { NOTE_FILE, isPinnwandPath, jsonCanvasMeta, pinnwandMeta, textCards } from './pinnwand/meta.js';
export { CANVAS_ROOTS, FIELD, JSON_FIELD, applyCanvasToY, canvasFromY, deleteField, entryValue, fieldName, itemObject, setField, type YModule } from './pinnwand/ydoc.js';
export * from './export/index.js';
export * from './ext/index.js';
export { MAX_ASSIGNEES, assignedTo, assigneeKey, taskAssignees } from './assign.js';
export { VORGANG_LIMITS, VORGANG_QUELLEN, VORGANG_WER, type Vorgang, type VorgangEintrag, type VorgangHerkunft, type VorgangKurz, type VorgangQuelle, type VorgangWer } from './vorgaenge.js';
export * from './modules.js';
export * from './mcp-servers.js';
export * from './mail.js';
export { HELP_BUILTIN, HELP_SLOTS, HELP_STILL_MAX, HELP_VIDEO_MAX, isHelpSlot, type HelpSlot } from './hilfe.js';
