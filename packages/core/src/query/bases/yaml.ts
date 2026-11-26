/**
 * YAML for `.base` files and `base` code blocks: the block style Obsidian writes (mappings, sequences, sequences of
 * mappings), flow lists and maps (`[a, b]`, `{a: 1}`), plain, single- and double-quoted scalars, block scalars
 * (`|`, `>`, with `-`/`+`), comments and a leading `---`. Anchors, aliases, tags and multi-document streams are refused
 * (an alias could multiply the data: "billion laughs"). Limits on size, depth and the number of nodes; never throws
 * anything but YamlError.
 */

export type YamlValue = null | boolean | number | string | YamlValue[] | YamlMap;
export interface YamlMap {
  [key: string]: YamlValue;
}

export class YamlError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(`${message} (line ${line + 1})`);
    this.name = 'YamlError';
  }
}

export const YAML_LIMITS = { chars: 256 * 1024, depth: 32, nodes: 20_000 } as const;

interface Line {
  no: number;
  indent: number;
  text: string;
}

/** An object without prototype, so keys like `__proto__` are plain keys. */
export function newMap(): YamlMap {
  return Object.create(null) as YamlMap;
}

export function isYamlMap(v: unknown): v is YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parseYaml(src: string): YamlValue {
  if (src.length > YAML_LIMITS.chars) throw new YamlError('file too large', 0);
  const raw = src.replace(/^﻿/, '').split(/\r?\n/);
  const lines: Line[] = [];
  let started = false;
  raw.forEach((text, no) => {
    if (/\t/.test(/^[ \t]*/.exec(text)?.[0] ?? '')) {
      if (text.trim() !== '') throw new YamlError('tabs are not allowed for indentation', no);
    }
    if (!started && /^---\s*$/.test(text)) {
      started = true;
      return;
    }
    if (/^(---|\.\.\.)\s*$/.test(text)) {
      if (lines.some((l) => !isBlank(l.text))) throw new YamlError('only one document is allowed', no);
      return;
    }
    started = true;
    lines.push({ no, indent: (/^ */.exec(text)?.[0] ?? '').length, text });
  });
  const p = new BlockParser(lines);
  return p.document();
}

const isBlank = (t: string): boolean => /^\s*(#.*)?$/.test(t);

class BlockParser {
  private i = 0;
  private nodes = 0;

  constructor(private readonly lines: Line[]) {}

  document(): YamlValue {
    this.skip();
    if (this.i >= this.lines.length) return null;
    const first = this.lines[this.i] as Line;
    const v = this.block(first.indent, 0);
    this.skip();
    if (this.i < this.lines.length) throw new YamlError('unexpected indentation', (this.lines[this.i] as Line).no);
    return v;
  }

  private count(no: number): void {
    if (++this.nodes > YAML_LIMITS.nodes) throw new YamlError('too many entries', no);
  }

  private skip(): void {
    while (this.i < this.lines.length && isBlank((this.lines[this.i] as Line).text)) this.i++;
  }

  /** A block node whose lines start at `indent`. */
  private block(indent: number, depth: number): YamlValue {
    const l = this.lines[this.i] as Line;
    if (depth > YAML_LIMITS.depth) throw new YamlError('nested too deeply', l.no);
    const t = l.text.slice(indent);
    if (/^-(\s|$)/.test(t)) return this.seq(indent, depth);
    if (keyOf(t)) return this.map(indent, depth);
    // A lone scalar (possibly a flow collection spanning lines).
    const text = this.gatherFlow(indent);
    return scalarOrFlow(text, l.no, depth, () => this.count(l.no));
  }

  /** Joins following lines of an unclosed flow collection or a multi-line plain scalar. */
  private gatherFlow(indent: number): string {
    const l = this.lines[this.i] as Line;
    const text = stripComment(l.text.slice(indent)).trim();
    this.i++;
    if (!/^[[{]/.test(text)) return text;
    const scan = new Scan(false);
    scan.feed(text);
    const parts = [text];
    while (this.i < this.lines.length && !scan.closed) {
      const piece = stripComment((this.lines[this.i] as Line).text).trim();
      scan.feed(` ${piece}`);
      parts.push(piece);
      this.i++;
    }
    return parts.join(' ');
  }

  private seq(indent: number, depth: number): YamlValue[] {
    const out: YamlValue[] = [];
    while (this.i < this.lines.length) {
      this.skip();
      if (this.i >= this.lines.length) break;
      const l = this.lines[this.i] as Line;
      if (l.indent < indent) break;
      if (l.indent > indent) throw new YamlError('unexpected indentation', l.no);
      const t = l.text.slice(indent);
      if (!/^-(\s|$)/.test(t)) break;
      this.count(l.no);
      const rest = t.slice(1);
      const inner = (/^ */.exec(rest)?.[0] ?? '').length;
      const body = rest.slice(inner);
      if (isBlank(body)) {
        this.i++;
        this.skip();
        const n = this.lines[this.i];
        if (n && n.indent > indent) out.push(this.block(n.indent, depth + 1));
        else out.push(null);
        continue;
      }
      // "- key: value" opens a mapping whose further keys line up with "key".
      const childIndent = indent + 1 + inner;
      const keyed = keyOf(body);
      if (keyed || /^-(\s|$)/.test(body)) {
        this.lines[this.i] = { no: l.no, indent: childIndent, text: ' '.repeat(childIndent) + body };
        out.push(this.block(childIndent, depth + 1));
        continue;
      }
      out.push(this.inlineValue(body, indent, l, depth + 1));
    }
    return out;
  }

  private map(indent: number, depth: number): YamlMap {
    const out = newMap();
    while (this.i < this.lines.length) {
      this.skip();
      if (this.i >= this.lines.length) break;
      const l = this.lines[this.i] as Line;
      if (l.indent < indent) break;
      if (l.indent > indent) throw new YamlError('unexpected indentation', l.no);
      const t = l.text.slice(indent);
      const k = keyOf(t);
      if (!k) {
        if (/^-(\s|$)/.test(t)) break;
        throw new YamlError('expected "key: value"', l.no);
      }
      this.count(l.no);
      if (Object.prototype.hasOwnProperty.call(out, k.key)) throw new YamlError(`duplicate key "${k.key}"`, l.no);
      const body = t.slice(k.end).trim();
      if (isBlank(body)) {
        this.i++;
        this.skip();
        const n = this.lines[this.i];
        // A sequence may sit at the same indentation as its key.
        if (n && (n.indent > indent || (n.indent === indent && /^-(\s|$)/.test(n.text.slice(indent))))) out[k.key] = this.block(n.indent, depth + 1);
        else out[k.key] = null;
        continue;
      }
      out[k.key] = this.inlineValue(body, indent, l, depth + 1);
    }
    return out;
  }

  /** The value after `key:` or `- ` on the same line: a scalar, a flow collection, or a block scalar header. */
  private inlineValue(body: string, indent: number, l: Line, depth: number): YamlValue {
    if (/^[&*!]/.test(body)) throw new YamlError('anchors, aliases and tags are not supported', l.no);
    const block = /^([|>])([+-]?)(\d?)([+-]?)\s*(#.*)?$/.exec(body);
    if (block) {
      this.i++;
      return this.blockScalar(block[1] === '|', (block[2] || block[4]) ?? '', indent, l.no);
    }
    const first = stripComment(body).trim();
    this.i++;
    let text = first;
    if (/^[[{]/.test(text)) {
      // Each further line is scanned once (review 6.7, R67-1: no re-scan of the growing text).
      const scan = new Scan(false);
      scan.feed(text);
      const parts = [text];
      while (!scan.closed && this.i < this.lines.length) {
        const piece = stripComment((this.lines[this.i] as Line).text).trim();
        scan.feed(` ${piece}`);
        parts.push(piece);
        this.i++;
      }
      text = parts.join(' ');
    } else if (/^["']/.test(text) && !closedQuote(text)) {
      // A quoted scalar over several lines: line breaks fold to spaces.
      const scan = new Scan(true);
      scan.feed(text);
      const parts = [text];
      while (!scan.closed && this.i < this.lines.length) {
        const piece = (this.lines[this.i] as Line).text.trim();
        scan.feed(` ${piece}`);
        parts.push(piece);
        this.i++;
      }
      text = parts.join(' ');
    } else {
      // Plain scalars continue on more-indented lines (folded with spaces).
      while (this.i < this.lines.length) {
        const n = this.lines[this.i] as Line;
        if (isBlank(n.text) || n.indent <= indent) break;
        const nt = n.text.trim();
        if (keyOf(nt) || /^-(\s|$)/.test(nt)) break;
        text += ` ${stripComment(nt).trim()}`;
        this.i++;
      }
    }
    return scalarOrFlow(text, l.no, depth, () => this.count(l.no));
  }

  private blockScalar(literal: boolean, chomp: string, parentIndent: number, no: number): string {
    const body: string[] = [];
    let ind = -1;
    while (this.i < this.lines.length) {
      const n = this.lines[this.i] as Line;
      if (n.text.trim() === '') {
        body.push('');
        this.i++;
        continue;
      }
      if (ind < 0) ind = n.indent;
      if (n.indent < ind || n.indent <= parentIndent) break;
      body.push(n.text.slice(ind));
      this.i++;
    }
    if (ind < 0 && body.length === 0) return '';
    // Trailing empty lines belong to the next node unless kept.
    let trail = 0;
    while (body.length && body[body.length - 1] === '') {
      body.pop();
      trail++;
    }
    if (body.length === 0) throw new YamlError('empty block scalar', no);
    let text: string;
    if (literal) text = body.join('\n');
    else {
      text = '';
      body.forEach((b, idx) => {
        if (idx === 0) text = b;
        else if (b === '' || /^\s/.test(b) || body[idx - 1] === '' || /^\s/.test(body[idx - 1] ?? '')) text += `\n${b}`;
        else text += ` ${b}`;
      });
    }
    if (chomp === '-') return text;
    if (chomp === '+') return text + '\n'.repeat(trail + 1);
    return `${text}\n`;
  }
}

/** `key:` at the start of a line (plain or quoted key), with the offset after the colon. */
function keyOf(t: string): { key: string; end: number } | null {
  if (t.startsWith('"') || t.startsWith("'")) {
    const q = t[0] as string;
    let i = 1;
    let key = '';
    while (i < t.length) {
      const c = t[i] as string;
      if (q === "'" && c === "'" && t[i + 1] === "'") {
        key += "'";
        i += 2;
        continue;
      }
      if (q === '"' && c === '\\') {
        key += unescapeDouble(t.slice(i, i + 2));
        i += 2;
        continue;
      }
      if (c === q) break;
      key += c;
      i++;
    }
    if (i >= t.length) return null;
    const after = t.slice(i + 1);
    const m = /^\s*:(\s|$)/.exec(after);
    return m ? { key, end: i + 1 + m[0].length } : null;
  }
  if (/^[-?:,[\]{}#&*!|>%@`]/.test(t) && !/^[-?:][^\s]/.test(t)) return null;
  // One scan from the left (review 6.7c, R67C-1: the regex it replaces backtracked quadratically on long blank runs):
  // the first ":" followed by white space or the end of the line, with no "#" before it.
  let colon = -1;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 35) return null;
    if (c === 58 && (i + 1 === t.length || isSpace(t.charCodeAt(i + 1)))) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const key = t.slice(0, colon).trim();
  if (key === '' || /^["'[{]/.test(key)) return null;
  return { key, end: colon + 1 < t.length ? colon + 2 : colon + 1 };
}

/** White space as `\s` sees it. */
export function isSpace(c: number): boolean {
  return c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
}

function stripComment(t: string): string {
  let q: string | null = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i] as string;
    if (q) {
      if (q === '"' && c === '\\') i++;
      else if (c === q) {
        if (q === "'" && t[i + 1] === "'") i++;
        else q = null;
      }
      continue;
    }
    if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(t[i - 1] ?? ''))) q = c;
    else if (c === '#' && (i === 0 || /\s/.test(t[i - 1] ?? ''))) return t.slice(0, i);
  }
  return t;
}

function closedQuote(t: string): boolean {
  const q = t[0];
  for (let i = 1; i < t.length; i++) {
    const c = t[i];
    if (q === '"' && c === '\\') {
      i++;
      continue;
    }
    if (c === q) {
      if (q === "'" && t[i + 1] === "'") {
        i++;
        continue;
      }
      return true;
    }
  }
  return false;
}

function unescapeDouble(e: string): string {
  switch (e[1]) {
    case 'n': return '\n';
    case 't': return '\t';
    case 'r': return '\r';
    case '0': return '\0';
    case '"': return '"';
    case '\\': return '\\';
    case '/': return '/';
    case ' ': return ' ';
    default: return e;
  }
}

function scalarOrFlow(text: string, no: number, depth: number, count: () => void): YamlValue {
  if (/^[[{]/.test(text)) {
    const f = new FlowParser(text, no, depth, count);
    const v = f.value();
    f.end();
    return v;
  }
  return scalar(text, no);
}

/** A scalar as YAML 1.2 (core schema) reads it. */
function scalar(raw: string, no: number): YamlValue {
  const s = raw.trim();
  if (s.startsWith('"')) return doubleQuoted(s, no);
  if (s.startsWith("'")) {
    if (!s.endsWith("'") || s.length < 2) throw new YamlError('unterminated quoted text', no);
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^[&*!]/.test(s)) throw new YamlError('anchors, aliases and tags are not supported', no);
  if (s === '' || s === '~' || /^(null|Null|NULL)$/.test(s)) return null;
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  if (/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(s)) return Number(s);
  if (/^0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16);
  return s;
}

function doubleQuoted(s: string, no: number): string {
  let out = '';
  let i = 1;
  while (i < s.length) {
    const c = s[i] as string;
    if (c === '"') {
      if (s.slice(i + 1).trim() !== '') throw new YamlError('text after a quoted value', no);
      return out;
    }
    if (c === '\\') {
      const n = s[i + 1];
      if (n === 'u' || n === 'x' || n === 'U') {
        const len = n === 'x' ? 2 : n === 'u' ? 4 : 8;
        const hex = s.slice(i + 2, i + 2 + len);
        if (hex.length !== len || !/^[0-9a-fA-F]+$/.test(hex)) throw new YamlError('invalid escape', no);
        const cp = parseInt(hex, 16);
        if (cp > 0x10ffff) throw new YamlError('invalid escape', no);
        out += String.fromCodePoint(cp);
        i += 2 + len;
        continue;
      }
      out += unescapeDouble(s.slice(i, i + 2));
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  throw new YamlError('unterminated quoted text', no);
}

class FlowParser {
  private i = 0;

  constructor(
    private readonly s: string,
    private readonly no: number,
    private readonly depth: number,
    private readonly count: () => void,
  ) {}

  private ws(): void {
    while (/\s/.test(this.s[this.i] ?? '')) this.i++;
  }

  end(): void {
    this.ws();
    if (this.i < this.s.length) throw new YamlError('text after a list or map', this.no);
  }

  value(d = this.depth): YamlValue {
    if (d > YAML_LIMITS.depth) throw new YamlError('nested too deeply', this.no);
    this.ws();
    this.count();
    const c = this.s[this.i];
    if (c === '[') {
      this.i++;
      const out: YamlValue[] = [];
      this.ws();
      if (this.s[this.i] === ']') {
        this.i++;
        return out;
      }
      while (true) {
        out.push(this.value(d + 1));
        this.ws();
        const n = this.s[this.i++];
        if (n === ']') return out;
        if (n !== ',') throw new YamlError('expected "," or "]"', this.no);
        this.ws();
        if (this.s[this.i] === ']') {
          this.i++;
          return out;
        }
      }
    }
    if (c === '{') {
      this.i++;
      const out = newMap();
      this.ws();
      if (this.s[this.i] === '}') {
        this.i++;
        return out;
      }
      while (true) {
        this.ws();
        const k = this.atom(true);
        this.ws();
        let v: YamlValue = null;
        if (this.s[this.i] === ':') {
          this.i++;
          v = this.value(d + 1);
        }
        out[String(k ?? '')] = v;
        this.ws();
        const n = this.s[this.i++];
        if (n === '}') return out;
        if (n !== ',') throw new YamlError('expected "," or "}"', this.no);
        this.ws();
        if (this.s[this.i] === '}') {
          this.i++;
          return out;
        }
      }
    }
    return this.atom(false);
  }

  private atom(key: boolean): YamlValue {
    const c = this.s[this.i];
    if (c === '"' || c === "'") {
      const start = this.i;
      this.i++;
      while (this.i < this.s.length) {
        const ch = this.s[this.i];
        if (c === '"' && ch === '\\') {
          this.i += 2;
          continue;
        }
        if (ch === c) {
          if (c === "'" && this.s[this.i + 1] === "'") {
            this.i += 2;
            continue;
          }
          break;
        }
        this.i++;
      }
      if (this.i >= this.s.length) throw new YamlError('unterminated quoted text', this.no);
      this.i++;
      return scalar(this.s.slice(start, this.i), this.no);
    }
    const start = this.i;
    while (this.i < this.s.length) {
      const ch = this.s[this.i] as string;
      if (ch === ',' || ch === ']' || ch === '}') break;
      if (ch === ':' && (key || /[\s,\]}]/.test(this.s[this.i + 1] ?? ' '))) break;
      if (ch === '[' || ch === '{') throw new YamlError('unexpected bracket', this.no);
      this.i++;
    }
    return scalar(this.s.slice(start, this.i), this.no);
  }
}

/**
 * Incremental state of a flow collection or a quoted scalar spread over several lines: every character is looked at
 * once, however many lines follow (review 6.7, R67-1).
 */
class Scan {
  private depth = 0;
  private q: string | null = null;
  private esc = false;
  private started = false;
  /** A `''` in single quotes: the second quote is pending. */
  private quotePending = false;
  closed = false;

  constructor(private readonly quoted: boolean) {}

  feed(s: string): void {
    for (let i = 0; i < s.length && !this.closed; i++) {
      const c = s[i] as string;
      if (this.quotePending) {
        this.quotePending = false;
        if (c === "'") continue;
        this.q = null;
        if (this.quoted) {
          this.closed = true;
          return;
        }
      }
      if (this.q) {
        if (this.esc) this.esc = false;
        else if (this.q === '"' && c === '\\') this.esc = true;
        else if (c === this.q) {
          if (this.q === "'") this.quotePending = true;
          else {
            this.q = null;
            if (this.quoted) this.closed = true;
          }
        }
        continue;
      }
      if (this.quoted) {
        if (!this.started && (c === '"' || c === "'")) {
          this.q = c;
          this.started = true;
        }
        continue;
      }
      if (c === '"' || c === "'") this.q = c;
      else if (c === '[' || c === '{') {
        this.depth++;
        this.started = true;
      } else if (c === ']' || c === '}') {
        this.depth--;
        if (this.started && this.depth <= 0) this.closed = true;
      }
    }
    // A closing quote at the end of the text: the next piece starts with a space, so it was no '' escape.
    if (this.quotePending) {
      this.quotePending = false;
      this.q = null;
      if (this.quoted) this.closed = true;
    }
  }
}
