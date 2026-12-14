/**
 * 8.4.0: the output side of a chat session (Claude Code with `--output-format stream-json`). The program's output is
 * cut into whole lines here, so the page only ever gets complete JSON lines (each ending in "\n") and a replay never
 * starts in the middle of one. Every line the page sees is JSON: a line that is not becomes
 * `{"type":"backsaide_text","text":…}`, error output becomes `{"type":"backsaide_stderr","text":…}`, and a line that
 * grows beyond 8 MiB is dropped for `{"type":"backsaide_error","error":"line_too_long"}`.
 *
 * The replay buffer is bounded and line-exact:
 * - `stream_event` lines (partial tokens of `--include-partial-messages`) go out live but are kept only briefly (until
 *   the turn's result, at most 1 MiB), since the complete `assistant` message replaces them;
 * - the newest `system/init` line (session id, model, tools, MCP state) is always kept;
 * - a question about tool use (`control_request` `can_use_tool`) stays until it was answered or Claude cancelled it,
 *   so a page that comes back shows it again;
 * - everything else is kept up to 2 MiB; older lines go first.
 * `seq` counts the characters delivered so far; HTTP rounds read the lines after a position.
 */

import { sessionRules, type OpenAsk } from '../../rechner/protocol.js';

const KEEP_MAX = 2 * 1024 * 1024;
const LIVE_MAX = 1024 * 1024;
const LINE_MAX = 8 * 1024 * 1024;
const ERR_CHUNK = 4096;
const ERR_MAX = 64 * 1024;
const TEXT_MAX = 64 * 1024;

type Kind = 'init' | 'keep' | 'live' | 'ask';

interface Entry {
  /** `seq` after this line. */
  end: number;
  text: string;
  kind: Kind;
  /** The request id of a question (kind 'ask'). */
  req?: string;
}

/** A copy of a line with every base64 image block (also inside tool results) replaced by a placeholder block. */
export function withoutImages(v: unknown, depth = 0): unknown {
  if (depth > 20 || typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) return v.map((x) => withoutImages(x, depth + 1));
  const o = v as Record<string, unknown>;
  const src = o.source as Record<string, unknown> | undefined;
  if (o.type === 'image' && typeof src === 'object' && src !== null && typeof src.data === 'string') return { type: 'image', source: { type: 'backsaide_omitted' } };
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = withoutImages(x, depth + 1);
  return out;
}

export class ChatStream {
  seq = 0;
  /**
   * Questions about tool use Claude asked and nobody answered yet: request id → the tool's input and (9.1.3) the allow
   * rules Claude offered with it, the only ones "für diese Sitzung erlauben" may send back.
   */
  readonly open = new Map<string, OpenAsk>();
  private partial = '';
  private skipping = false;
  private entries: Entry[] = [];
  private keepSize = 0;
  private liveSize = 0;
  private errUsed = 0;

  /** Program output in; answers the complete lines to deliver now ('' while a line is still coming). */
  push(d: string): string {
    if (d === '') return '';
    let out = '';
    let rest = d;
    while (rest !== '') {
      const nl = rest.indexOf('\n');
      if (nl < 0) {
        if (!this.skipping) this.partial += rest;
        if (this.partial.length > LINE_MAX) {
          this.partial = '';
          this.skipping = true;
          out += this.add(JSON.stringify({ type: 'backsaide_error', error: 'line_too_long' }));
        }
        break;
      }
      const piece = rest.slice(0, nl);
      rest = rest.slice(nl + 1);
      if (this.skipping) {
        this.skipping = false;
        continue;
      }
      const line = this.partial + piece;
      this.partial = '';
      if (line.length > LINE_MAX) out += this.add(JSON.stringify({ type: 'backsaide_error', error: 'line_too_long' }));
      else out += this.line(line);
    }
    return out;
  }

  /** Error output in: wrapped into its own lines (at most 4 KiB each, 64 KiB per session; beyond that dropped). */
  pushErr(d: string): string {
    let out = '';
    for (let i = 0; i < d.length && this.errUsed < ERR_MAX; i += ERR_CHUNK) {
      const text = d.slice(i, Math.min(i + ERR_CHUNK, i + ERR_MAX - this.errUsed));
      this.errUsed += text.length;
      out += this.add(JSON.stringify({ type: 'backsaide_stderr', text }));
    }
    return out;
  }

  /** The program ended: a last line without "\n" still counts. */
  flush(): string {
    const rest = this.partial;
    this.partial = '';
    const skipped = this.skipping;
    this.skipping = false;
    return rest === '' || skipped ? '' : this.line(rest);
  }

  /** A line of the server itself (e.g. `{"type":"backsaide_error","error":"helper_update"}`). */
  note(obj: Record<string, unknown>): string {
    return this.add(JSON.stringify(obj));
  }

  /** A question was answered (the answer went through the input check): it leaves the replay. */
  answered(id: string): void {
    this.open.delete(id);
    this.drop((e) => e.kind === 'ask' && e.req === id);
  }

  /** What a page that attaches gets: the kept lines in order (no partial tokens). */
  replay(): string {
    let s = '';
    for (const e of this.entries) if (e.kind !== 'live') s += e.text;
    return s;
  }

  /** HTTP rounds: the lines after position `since` (all of them, partial tokens too); from 0 the replay. */
  since(since: number): string {
    if (since >= this.seq) return '';
    if (since <= 0) return this.replay();
    let s = '';
    for (const e of this.entries) if (e.end > since) s += e.text;
    return s;
  }

  /** One complete line of the program. */
  private line(raw: string): string {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (text.trim() === '') return '';
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      m = undefined;
    }
    if (typeof m !== 'object' || m === null || Array.isArray(m)) return this.add(JSON.stringify({ type: 'backsaide_text', text: text.slice(0, TEXT_MAX) }));
    const o = m as Record<string, unknown>;
    const req = o.request as Record<string, unknown> | undefined;
    if (o.type === 'stream_event') return this.add(text, 'live');
    if (o.type === 'system' && o.subtype === 'init') {
      this.drop((e) => e.kind === 'init');
      return this.add(text, 'init');
    }
    if (o.type === 'control_request' && typeof o.request_id === 'string' && typeof req === 'object' && req !== null && req.subtype === 'can_use_tool') {
      this.open.set(o.request_id, { input: req.input, rules: sessionRules(req.permission_suggestions) });
      return this.add(text, 'ask', o.request_id);
    }
    if (o.type === 'control_cancel_request' && typeof o.request_id === 'string') {
      this.answered(o.request_id);
      return this.add(text, 'live');
    }
    // The person's own messages (`--replay-user-messages`) and tool results can carry images: they go out whole, but
    // the replay keeps them without the image data.
    const out = o.type === 'user' && text.includes('"image"') ? this.add(text, 'keep', undefined, JSON.stringify(withoutImages(o))) : this.add(text);
    // The turn is over: its partial tokens are no longer needed.
    if (o.type === 'result') this.drop((e) => e.kind === 'live');
    return out;
  }

  /** `stored`: what the replay keeps of the line when it differs from what goes out now. */
  private add(text: string, kind: Kind = 'keep', req?: string, stored?: string): string {
    const line = `${text}\n`;
    const kept = stored === undefined ? line : `${stored}\n`;
    this.seq += line.length;
    this.entries.push({ end: this.seq, text: kept, kind, ...(req !== undefined ? { req } : {}) });
    if (kind === 'live') this.liveSize += kept.length;
    else this.keepSize += kept.length;
    this.trim();
    return line;
  }

  private drop(which: (e: Entry) => boolean): void {
    this.entries = this.entries.filter((e) => {
      if (!which(e)) return true;
      if (e.kind === 'live') this.liveSize -= e.text.length;
      else this.keepSize -= e.text.length;
      return false;
    });
  }

  /** Oldest lines first, never the init line, an open question or the newest line. */
  private trim(): void {
    if (this.liveSize > LIVE_MAX) {
      let over = this.liveSize - LIVE_MAX;
      this.drop((e) => {
        if (over <= 0 || e.kind !== 'live' || e === this.entries[this.entries.length - 1]) return false;
        over -= e.text.length;
        return true;
      });
    }
    if (this.keepSize > KEEP_MAX) {
      let over = this.keepSize - KEEP_MAX;
      const last = this.entries[this.entries.length - 1];
      this.drop((e) => {
        if (over <= 0 || e.kind !== 'keep' || e === last) return false;
        over -= e.text.length;
        return true;
      });
    }
  }
}
