import type * as Y from 'yjs';

/**
 * Applies `next` to a Y.Text with the smallest prefix/suffix change, in one transaction. Used for writers without an
 * editor (REST v2 and v3, MCP, import, restore): their change goes through Yjs, so open editors keep their cursors and
 * see it without reloading. Never splits a UTF-16 surrogate pair (emoji).
 */
export function applyTextDiff(ytext: Y.Text, next: string, origin: unknown = 'text-diff'): { deleted: number; inserted: number } {
  const prev = ytext.toString();
  if (prev === next) return { deleted: 0, inserted: 0 };
  let start = 0;
  const maxStart = Math.min(prev.length, next.length);
  while (start < maxStart && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev.charCodeAt(endPrev - 1) === next.charCodeAt(endNext - 1)) {
    endPrev--;
    endNext--;
  }
  if (start > 0 && isHigh(prev.charCodeAt(start - 1))) start--;
  if (endPrev < prev.length && isLow(prev.charCodeAt(endPrev))) {
    endPrev++;
    endNext++;
  }
  const deleted = endPrev - start;
  const insertText = next.slice(start, endNext);
  const run = (): void => {
    if (deleted > 0) ytext.delete(start, deleted);
    if (insertText.length > 0) ytext.insert(start, insertText);
  };
  if (ytext.doc) ytext.doc.transact(run, origin);
  else run();
  return { deleted, inserted: insertText.length };
}

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;
