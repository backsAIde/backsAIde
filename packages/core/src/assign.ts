/**
 * 7.5 "Aufgaben zuweisen": the people a task is assigned to, written into the task line.
 *
 * Syntax (plain text, so it reads the same in Obsidian):
 * - `@Paula` – one word: letters, digits, `_`, `.` and `-` (a trailing `.`/`-` is punctuation, not part of the name).
 * - `@[Paula Muster]` – a name with spaces (Obsidian shows it as text; `@[Name](url)` is a link and does not count).
 * - `@Paula_Muster` – the same person: `_` stands for a space when names are compared.
 * The `@` must start the line or follow a space or `(`, `,`, `;` (so `paula@example.com` is no assignment); `\@Paula`
 * is escaped. Inline code and code blocks never count (the index already skips them; inline code is blanked here too).
 * Names are compared without case and with runs of spaces as one (`assigneeKey`); a name matches a person when it equals
 * their display name. Several names per task are fine; repeats are dropped.
 */

export const MAX_ASSIGNEES = 20;
const MAX_LEN = 80;

const BARE = /(^|[\s(,;])@([\p{L}\p{N}][\p{L}\p{N}_.\-]*)/gu;
const BRACKET = /(^|[\s(,;])@\[([^[\]\n]{1,80})\](?!\()/gu;

/** The form names are compared in: `_` as space, spaces collapsed, no case. */
export function assigneeKey(name: string): string {
  return name.normalize('NFC').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase('de');
}

/** Only the start of a very long line is looked at (keeps every scan bounded). */
const MAX_SCAN = 4000;

/** Inline code spans as spaces (same length), so names inside them are not seen. One forward scan per tick run. */
function blankCode(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      const next = text.indexOf('`', i);
      const end = next < 0 ? text.length : next;
      out += text.slice(i, end);
      i = end;
      continue;
    }
    let k = 1;
    while (text[i + k] === '`') k++;
    // The closing run must have the same length; the first such run closes it.
    let close = -1;
    for (let j = i + k; j < text.length;) {
      const at = text.indexOf('`', j);
      if (at < 0) break;
      let n = 1;
      while (text[at + n] === '`') n++;
      if (n === k) {
        close = at;
        break;
      }
      j = at + n;
    }
    if (close < 0) {
      out += text.slice(i, i + k);
      i += k;
      continue;
    }
    out += ' '.repeat(close + k - i);
    i = close + k;
  }
  return out;
}

/** The names a task line is assigned to, as written (without `@`, `_` kept), in order, without repeats. */
export function taskAssignees(text: string): string[] {
  const src = blankCode(text.slice(0, MAX_SCAN));
  const hits: { at: number; name: string }[] = [];
  for (const m of src.matchAll(BRACKET)) hits.push({ at: m.index + (m[1]?.length ?? 0), name: (m[2] ?? '').trim() });
  for (const m of src.matchAll(BARE)) {
    const at = m.index + (m[1]?.length ?? 0);
    // `@[` is the bracket form (handled above), never a bare name.
    if (src[at + 1] === '[') continue;
    hits.push({ at, name: (m[2] ?? '').replace(/[.\-]+$/u, '') });
  }
  hits.sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of hits) {
    const key = assigneeKey(h.name);
    if (!key || h.name.length > MAX_LEN || seen.has(key)) continue;
    seen.add(key);
    out.push(h.name);
    if (out.length >= MAX_ASSIGNEES) break;
  }
  return out;
}

/** True when the task line names the person (their display name). */
export function assignedTo(text: string, displayName: string): boolean {
  const want = assigneeKey(displayName);
  return want !== '' && taskAssignees(text).some((n) => assigneeKey(n) === want);
}
