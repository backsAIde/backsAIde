import { splitLink } from '@backsaide/core';

/**
 * Rewrites the links of a note's Markdown for an export target (6.8): wiki links and embeds (`[[x]]`, `![[x]]`) and
 * links to attachments of this server (`[t](bsa:HASH)`, `![t](bsa:HASH)`). Text in fenced code blocks and inline code is
 * left alone (it is no link there). A replacement function returning null keeps the link as written.
 */

export interface WikiRef {
  embed: boolean;
  raw: string;
  target: string;
  subpath: string;
  display: string | null;
}

export interface Rewriter {
  wiki(w: WikiRef): string | null;
  attachment(a: { embed: boolean; text: string; hash: string }): string | null;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BSA_TAIL = /^\(<?bsa:([0-9a-f]{64})>?\)/;

/**
 * One pass over a span (no line breaks): `[[x]]`, `![[x]]` (no `]` inside) and `[t](bsa:HASH)`, `![t](bsa:HASH)`.
 * Linear (review 6.8x, R68X-1: the regular expressions before backtracked quadratically on a long run of `[`): the
 * position of the next `]` is searched once and reused while the scan moves forward.
 */
function rewriteSpan(s: string, r: Rewriter): string {
  let out = '';
  let nextBr = -2;
  // First `]` at or after p; p only grows, so a found position stays valid until the scan passes it.
  const closeFrom = (p: number): number => {
    if (nextBr === -1 || nextBr >= p) return nextBr;
    nextBr = s.indexOf(']', p);
    return nextBr;
  };
  let i = 0;
  while (i < s.length) {
    const bang = s[i] === '!' && s[i + 1] === '[';
    const at = bang ? i + 1 : i;
    if (s[at] !== '[') {
      out += s[i];
      i++;
      continue;
    }
    const c = closeFrom(at + 1);
    if (c < 0) {
      out += s.slice(i);
      break;
    }
    if (s[at + 1] === '[' && c > at + 2 && s[c + 1] === ']') {
      const raw = s.slice(at + 2, c);
      const l = splitLink(raw);
      const rep = r.wiki({ embed: bang, raw, target: l.target, subpath: l.subpath, display: l.display });
      out += rep ?? s.slice(i, c + 2);
      i = c + 2;
      continue;
    }
    const tail = s[c + 1] === '(' ? BSA_TAIL.exec(s.slice(c + 1, c + 80)) : null;
    if (tail) {
      const end = c + 1 + tail[0].length;
      const rep = r.attachment({ embed: bang, text: s.slice(at + 1, c), hash: tail[1] as string });
      out += rep ?? s.slice(i, end);
      i = end;
      continue;
    }
    out += s[i];
    i++;
  }
  return out;
}

/** Rewrites one line outside code blocks, skipping inline code spans. */
function rewriteLine(line: string, r: Rewriter): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const tick = line.indexOf('`', i);
    if (tick < 0) {
      out += rewriteSpan(line.slice(i), r);
      break;
    }
    out += rewriteSpan(line.slice(i, tick), r);
    let n = 1;
    while (line[tick + n] === '`') n++;
    const close = line.indexOf('`'.repeat(n), tick + n);
    if (close < 0) {
      out += line.slice(tick, tick + n);
      i = tick + n;
      continue;
    }
    out += line.slice(tick, close + n);
    i = close + n;
  }
  return out;
}

export function rewriteMarkdown(text: string, r: Rewriter): string {
  const lines = text.split('\n');
  let fence: string | null = null;
  return lines.map((line) => {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]?.[0] === fence[0] && (f[1]?.length ?? 0) >= fence.length) fence = null;
      return line;
    }
    if (f) {
      fence = f[1] ?? null;
      return line;
    }
    return rewriteLine(line, r);
  }).join('\n');
}
