/**
 * Regular expressions of Bases formulas (`/abc/.matches(x)`, `replace(/a/g, ...)`, `split(/,/)`) on an own engine that
 * runs in linear time: the pattern is compiled to a small program and executed as a Pike VM (all alternatives advance
 * together, each program position at most once per input position). There is no backtracking, so no input can make a
 * pattern take exponential time (no ReDoS), and every step is counted, so the caller's time and step limit stops it.
 *
 * The syntax is JavaScript's, as Obsidian uses JavaScript's own engine: literals, `.`, classes with ranges and
 * negation, `\d \D \w \W \s \S \b \B`, escapes (`\t \n \r \v \f \0 \xHH \uHHHH \u{H…}`), `^ $`, groups (capturing,
 * `(?:…)`, named `(?<n>…)`), `|`, quantifiers `* + ? {n} {n,} {n,m}` greedy and lazy, flags `g i m s u`.
 * Not supported (an error names the feature): back references (`\1`, `\k<n>`), lookahead and lookbehind, the flags
 * `y`, `d`, `v`. Case-insensitive matching compares the upper and lower case of each character (JavaScript's simple
 * case folding for nearly every letter). Without the `u` flag the input is read in UTF-16 code units, as JavaScript does.
 */

export class RegexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegexError';
  }
}

/** Counts steps for the caller's limits; throws when the budget is used up. */
export interface StepMeter {
  step(n: number): void;
  /** Counts characters a replacement or split creates, before they are joined (review 6.7, R67-3). */
  textAlloc?(n: number): void;
}

export const REGEX_LIMITS = { pattern: 500, program: 20_000, repeat: 1000 } as const;

type CharTest = (c: number) => boolean;

type Node =
  | { k: 'char'; test: CharTest }
  | { k: 'seq'; items: Node[] }
  | { k: 'alt'; items: Node[] }
  | { k: 'group'; index: number | null; body: Node }
  | { k: 'repeat'; body: Node; min: number; max: number; lazy: boolean }
  | { k: 'assert'; kind: 'bol' | 'eol' | 'wb' | 'nwb' }
  | { k: 'empty' };

type Inst =
  | { op: 'char'; test: CharTest }
  | { op: 'split'; x: number; y: number }
  | { op: 'jmp'; x: number }
  | { op: 'save'; n: number }
  | { op: 'reset'; from: number; to: number }
  | { op: 'assert'; kind: 'bol' | 'eol' | 'wb' | 'nwb' }
  | { op: 'match' };

const isLineTerm = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isWord = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const SPACE = new Set([9, 10, 11, 12, 13, 32, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);
const isSpace = (c: number): boolean => SPACE.has(c) || (c >= 0x2000 && c <= 0x200a);

/**
 * ECMAScript's Canonicalize for case-insensitive matching (review 6.7, R67-6): without "u" the upper case of a single
 * character, but never from outside ASCII into ASCII; with "u" simple case folding (approximated by the lower case of
 * the upper case, which gives the folding of every letter Obsidian notes use, e.g. LONG S to "s", KELVIN SIGN to "k").
 */
function canon(c: number, unicode: boolean): number {
  const ch = String.fromCodePoint(c);
  if (unicode) {
    const f = ch.toUpperCase().toLowerCase();
    const cp = f.codePointAt(0);
    return cp !== undefined && String.fromCodePoint(cp) === f ? cp : c;
  }
  const u = ch.toUpperCase();
  if (u.length !== 1) return c;
  const cu = u.charCodeAt(0);
  return c >= 128 && cu < 128 ? c : cu;
}

/** Characters that may have the same canonical form as `c` (for classes with ranges). */
function caseVariants(c: number, unicode: boolean): number[] {
  const want = canon(c, unicode);
  const ch = String.fromCodePoint(c);
  const out = new Set<number>([c]);
  for (const v of [ch.toLowerCase(), ch.toUpperCase(), ch.toUpperCase().toLowerCase(), ch.toLowerCase().toUpperCase()]) {
    const cp = v.codePointAt(0);
    if (cp !== undefined && String.fromCodePoint(cp) === v && canon(cp, unicode) === want) out.add(cp);
  }
  if (unicode) for (const extra of [0x17f, 0x212a, 0x212b]) if (canon(extra, true) === want) out.add(extra);
  return [...out];
}

class Parser {
  private i = 0;
  groups = 0;
  names: string[] = [];

  constructor(
    private readonly src: string,
    private readonly flags: { i: boolean; m: boolean; s: boolean; u: boolean },
  ) {}

  parse(): Node {
    const n = this.alt();
    if (this.i < this.src.length) throw new RegexError(this.src[this.i] === ')' ? 'unmatched ")" in regular expression' : 'invalid regular expression');
    return n;
  }

  private peek(): string | undefined {
    return this.src[this.i];
  }

  private alt(): Node {
    const items = [this.seq()];
    while (this.peek() === '|') {
      this.i++;
      items.push(this.seq());
    }
    return items.length === 1 ? (items[0] as Node) : { k: 'alt', items };
  }

  private seq(): Node {
    const items: Node[] = [];
    while (this.i < this.src.length && this.peek() !== '|' && this.peek() !== ')') items.push(this.quantified());
    return items.length === 1 ? (items[0] as Node) : items.length === 0 ? { k: 'empty' } : { k: 'seq', items };
  }

  private quantified(): Node {
    const atom = this.atom();
    let min = -1;
    let max = -1;
    const c = this.peek();
    if (c === '*') [min, max] = [0, Infinity];
    else if (c === '+') [min, max] = [1, Infinity];
    else if (c === '?') [min, max] = [0, 1];
    else if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(this.src.slice(this.i));
      if (m) {
        min = Number(m[1]);
        max = m[2] === undefined ? min : m[3] === '' ? Infinity : Number(m[3]);
        if (max < min) throw new RegexError('numbers out of order in {} quantifier');
        if (min > REGEX_LIMITS.repeat || (max !== Infinity && max > REGEX_LIMITS.repeat)) throw new RegexError('repetition count too large');
        this.i += m[0].length - 1;
      } else if (this.flags.u) throw new RegexError('incomplete quantifier');
    }
    if (min < 0) return atom;
    if (atom.k === 'assert' || atom.k === 'empty') throw new RegexError('nothing to repeat');
    this.i++;
    let lazy = false;
    if (this.peek() === '?') {
      lazy = true;
      this.i++;
    }
    const after = this.peek();
    if (after === '*' || after === '+' || after === '?' || (after === '{' && /^\{\d+(,\d*)?\}/.test(this.src.slice(this.i)))) throw new RegexError('nothing to repeat');
    return { k: 'repeat', body: atom, min, max, lazy };
  }

  private atom(): Node {
    const c = this.src[this.i++] ?? '';
    switch (c) {
      case '.':
        return { k: 'char', test: this.flags.s ? () => true : (x) => !isLineTerm(x) };
      case '^':
        return { k: 'assert', kind: 'bol' };
      case '$':
        return { k: 'assert', kind: 'eol' };
      case '(':
        return this.group();
      case '[':
        return this.cls();
      case '\\':
        return this.escape(false) as Node;
      case '*': case '+': case '?':
        throw new RegexError('nothing to repeat');
      case '{':
        if (this.flags.u) throw new RegexError('lone quantifier brackets');
        return this.lit('{'.charCodeAt(0));
      case ')':
        throw new RegexError('unmatched ")" in regular expression');
      default: {
        if (this.flags.u) {
          const cp = this.src.codePointAt(this.i - 1) ?? 0;
          if (cp > 0xffff) this.i++;
          return this.lit(cp);
        }
        return this.lit(c.charCodeAt(0));
      }
    }
  }

  private lit(code: number): Node {
    if (this.flags.i) {
      const u = this.flags.u;
      const want = canon(code, u);
      return { k: 'char', test: (x) => x === code || canon(x, u) === want };
    }
    return { k: 'char', test: (x) => x === code };
  }

  private group(): Node {
    let index: number | null = null;
    if (this.src.startsWith('?:', this.i)) this.i += 2;
    else if (this.src.startsWith('?=', this.i) || this.src.startsWith('?!', this.i) || this.src.startsWith('?<=', this.i) || this.src.startsWith('?<!', this.i)) {
      throw new RegexError('lookahead and lookbehind are not supported');
    } else if (this.src.startsWith('?<', this.i)) {
      const m = /^\?<([A-Za-z_$][\w$]*)>/.exec(this.src.slice(this.i));
      if (!m) throw new RegexError('invalid capture group name');
      this.i += m[0].length;
      index = ++this.groups;
      this.names[index] = m[1] ?? '';
    } else if (this.peek() === '?') throw new RegexError('invalid group');
    else index = ++this.groups;
    const body = this.alt();
    if (this.peek() !== ')') throw new RegexError('unterminated group');
    this.i++;
    return { k: 'group', index, body };
  }

  /** `\…` outside (or, with `inClass`, inside) a class: a char test, an assertion, or a code point. */
  private escape(inClass: boolean): Node | number | CharTest {
    const c = this.src[this.i++];
    if (c === undefined) throw new RegexError('\\ at end of pattern');
    switch (c) {
      case 'd': return this.test(isDigit, inClass);
      case 'D': return this.test((x) => !isDigit(x), inClass);
      case 'w': return this.test(isWord, inClass);
      case 'W': return this.test((x) => !isWord(x), inClass);
      case 's': return this.test(isSpace, inClass);
      case 'S': return this.test((x) => !isSpace(x), inClass);
      case 'b':
        if (inClass) return 8;
        return { k: 'assert', kind: 'wb' };
      case 'B':
        if (inClass) throw new RegexError('invalid escape \\B in class');
        return { k: 'assert', kind: 'nwb' };
      case 't': return this.code(9, inClass);
      case 'n': return this.code(10, inClass);
      case 'r': return this.code(13, inClass);
      case 'v': return this.code(11, inClass);
      case 'f': return this.code(12, inClass);
      case '0':
        if (isDigit(this.src.charCodeAt(this.i))) throw new RegexError('octal escapes are not supported');
        return this.code(0, inClass);
      case 'x': {
        const m = /^[0-9a-fA-F]{2}/.exec(this.src.slice(this.i));
        if (!m) return this.code('x'.charCodeAt(0), inClass);
        this.i += 2;
        return this.code(parseInt(m[0], 16), inClass);
      }
      case 'u': {
        const braced = this.flags.u ? /^\{([0-9a-fA-F]{1,6})\}/.exec(this.src.slice(this.i)) : null;
        if (braced) {
          this.i += braced[0].length;
          const cp = parseInt(braced[1] ?? '0', 16);
          if (cp > 0x10ffff) throw new RegexError('invalid unicode escape');
          return this.code(cp, inClass);
        }
        const m = /^[0-9a-fA-F]{4}/.exec(this.src.slice(this.i));
        if (!m) return this.code('u'.charCodeAt(0), inClass);
        this.i += 4;
        return this.code(parseInt(m[0], 16), inClass);
      }
      case 'c': {
        const l = this.src.charCodeAt(this.i);
        if ((l >= 65 && l <= 90) || (l >= 97 && l <= 122)) {
          this.i++;
          return this.code(l % 32, inClass);
        }
        return this.code('\\'.charCodeAt(0), inClass);
      }
      case 'k':
        if (this.flags.u || this.names.length > 0 || /\(\?</.test(this.src)) throw new RegexError('back references are not supported');
        return this.code('k'.charCodeAt(0), inClass);
      default:
        if (/[1-9]/.test(c)) {
          if (inClass) throw new RegexError('octal escapes are not supported');
          throw new RegexError('back references are not supported');
        }
        return this.code(c.codePointAt(0) ?? 0, inClass);
    }
  }

  private test(t: CharTest, inClass: boolean): Node | CharTest {
    return inClass ? t : { k: 'char', test: t };
  }

  private code(cp: number, inClass: boolean): Node | number {
    return inClass ? cp : this.lit(cp);
  }

  private cls(): Node {
    let negate = false;
    if (this.peek() === '^') {
      negate = true;
      this.i++;
    }
    const ranges: [number, number][] = [];
    const tests: CharTest[] = [];
    const item = (): number | CharTest => {
      const ch = this.src[this.i++];
      if (ch === undefined) throw new RegexError('unterminated character class');
      if (ch === '\\') {
        const e = this.escape(true);
        if (typeof e === 'number' || typeof e === 'function') return e;
        throw new RegexError('invalid escape in class');
      }
      if (this.flags.u) {
        const cp = this.src.codePointAt(this.i - 1) ?? 0;
        if (cp > 0xffff) this.i++;
        return cp;
      }
      return ch.charCodeAt(0);
    };
    while (this.peek() !== ']') {
      if (this.i >= this.src.length) throw new RegexError('unterminated character class');
      const a = item();
      if (this.peek() === '-' && this.src[this.i + 1] !== ']' && this.src[this.i + 1] !== undefined) {
        this.i++;
        const b = item();
        if (typeof a === 'number' && typeof b === 'number') {
          if (b < a) throw new RegexError('range out of order in character class');
          ranges.push([a, b]);
          continue;
        }
        if (this.flags.u) throw new RegexError('invalid character class range');
        for (const x of [a, '-'.charCodeAt(0), b]) {
          if (typeof x === 'number') ranges.push([x, x]);
          else tests.push(x);
        }
        continue;
      }
      if (typeof a === 'number') ranges.push([a, a]);
      else tests.push(a);
    }
    this.i++;
    const ci = this.flags.i;
    const inSet = (x: number): boolean => {
      for (const [lo, hi] of ranges) if (x >= lo && x <= hi) return true;
      for (const t of tests) if (t(x)) return true;
      return false;
    };
    const u = this.flags.u;
    const has: CharTest = ci ? (x) => caseVariants(x, u).some(inSet) : inSet;
    return { k: 'char', test: negate ? (x) => !has(x) : has };
  }
}

/** The lowest and highest capture group number inside a node, or null. */
function groupsIn(n: Node): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  const walk = (x: Node): void => {
    switch (x.k) {
      case 'group':
        if (x.index !== null) {
          lo = Math.min(lo, x.index);
          hi = Math.max(hi, x.index);
        }
        walk(x.body);
        return;
      case 'seq': case 'alt': x.items.forEach(walk); return;
      case 'repeat': walk(x.body); return;
      default: return;
    }
  };
  walk(n);
  return lo === Infinity ? null : [lo, hi];
}

/** Compiles the tree to Pike VM instructions (Russ Cox, "Regular Expression Matching: the Virtual Machine Approach"). */
function compile(root: Node): Inst[] {
  const prog: Inst[] = [];
  const emit = (i: Inst): number => {
    if (prog.length >= REGEX_LIMITS.program) throw new RegexError('regular expression too complex');
    prog.push(i);
    return prog.length - 1;
  };
  const gen = (n: Node): void => {
    switch (n.k) {
      case 'empty': return;
      case 'char': emit({ op: 'char', test: n.test }); return;
      case 'assert': emit({ op: 'assert', kind: n.kind }); return;
      case 'seq': for (const x of n.items) gen(x); return;
      case 'group':
        if (n.index === null) {
          gen(n.body);
          return;
        }
        emit({ op: 'save', n: n.index * 2 });
        gen(n.body);
        emit({ op: 'save', n: n.index * 2 + 1 });
        return;
      case 'alt': {
        const jumps: number[] = [];
        n.items.forEach((item, idx) => {
          if (idx < n.items.length - 1) {
            const split = emit({ op: 'split', x: 0, y: 0 });
            (prog[split] as { x: number }).x = prog.length;
            gen(item);
            jumps.push(emit({ op: 'jmp', x: 0 }));
            (prog[split] as { y: number }).y = prog.length;
          } else gen(item);
        });
        for (const j of jumps) (prog[j] as { x: number }).x = prog.length;
        return;
      }
      case 'repeat': {
        const groups = groupsIn(n.body);
        // JavaScript clears the captures of the repeated part before each repetition (review 6.7, R67-6).
        const body = (): void => {
          if (groups) emit({ op: 'reset', from: groups[0] * 2, to: groups[1] * 2 + 1 });
          gen(n.body);
        };
        for (let k = 0; k < n.min; k++) body();
        if (n.max === Infinity) {
          const split = emit({ op: 'split', x: 0, y: 0 });
          body();
          emit({ op: 'jmp', x: split });
          const s = prog[split] as { x: number; y: number };
          if (n.lazy) [s.x, s.y] = [prog.length, split + 1];
          else [s.x, s.y] = [split + 1, prog.length];
          return;
        }
        const ends: number[] = [];
        for (let k = n.min; k < n.max; k++) {
          const split = emit({ op: 'split', x: 0, y: 0 });
          ends.push(split);
          const s = prog[split] as { x: number; y: number };
          if (n.lazy) s.y = split + 1;
          else s.x = split + 1;
          body();
        }
        for (const e of ends) {
          const s = prog[e] as { x: number; y: number };
          if (n.lazy) s.x = prog.length;
          else s.y = prog.length;
        }
        return;
      }
    }
  };
  gen(root);
  emit({ op: 'match' });
  return prog;
}

export interface RegexMatch {
  /** Start and end (code unit offsets in the original string). */
  index: number;
  end: number;
  /** Capture groups as [start, end] pairs of code unit offsets, -1 when the group did not take part. */
  caps: number[];
}

/** A compiled regular expression with JavaScript's syntax and linear running time. */
export class LinearRegExp {
  readonly global: boolean;
  private readonly prog: Inst[];
  private readonly ncap: number;
  readonly names: string[];
  private readonly flagSet: { i: boolean; m: boolean; s: boolean; u: boolean };

  constructor(
    readonly source: string,
    readonly flags: string,
  ) {
    if (source.length > REGEX_LIMITS.pattern) throw new RegexError('regular expression too long');
    if (!/^[gimsu]*$/.test(flags) || new Set(flags).size !== flags.length) throw new RegexError(`unsupported regular expression flags "${flags}"`);
    this.flagSet = { i: flags.includes('i'), m: flags.includes('m'), s: flags.includes('s'), u: flags.includes('u') };
    this.global = flags.includes('g');
    const p = new Parser(source, this.flagSet);
    const tree = p.parse();
    this.ncap = (p.groups + 1) * 2;
    this.names = p.names;
    this.prog = compile({ k: 'group', index: 0, body: tree });
  }

  toString(): string {
    return `/${this.source}/${this.flags}`;
  }

  /** The leftmost match at or after `from` (JavaScript's leftmost, first-alternative-wins rule). */
  exec(input: string, from: number, meter: StepMeter): RegexMatch | null {
    const units = !this.flagSet.u;
    const prog = this.prog;
    const n = prog.length;
    type Thread = { pc: number; caps: number[] };
    let clist: Thread[] = [];
    let nlist: Thread[] = [];
    const mark = new Int32Array(n).fill(-1);
    let gen = 0;
    let matched: number[] | null = null;
    const at = (pos: number): number => (pos >= input.length ? -1 : units ? input.charCodeAt(pos) : (input.codePointAt(pos) ?? -1));
    const width = (pos: number): number => (units ? 1 : (input.codePointAt(pos) ?? 0) > 0xffff ? 2 : 1);
    const prev = (pos: number): number => {
      if (pos <= 0) return -1;
      if (units) return input.charCodeAt(pos - 1);
      const lo = input.charCodeAt(pos - 1);
      if (lo >= 0xdc00 && lo <= 0xdfff && pos >= 2) {
        const cp = input.codePointAt(pos - 2) ?? lo;
        if (cp > 0xffff) return cp;
      }
      return lo;
    };
    const assertOk = (kind: 'bol' | 'eol' | 'wb' | 'nwb', pos: number): boolean => {
      switch (kind) {
        case 'bol': return pos === 0 || (this.flagSet.m && isLineTerm(input.charCodeAt(pos - 1)));
        case 'eol': return pos === input.length || (this.flagSet.m && isLineTerm(input.charCodeAt(pos)));
        default: {
          const a = pos > 0 && isWord(prev(pos));
          const b = pos < input.length && isWord(at(pos));
          return kind === 'wb' ? a !== b : a === b;
        }
      }
    };
    // Adds a thread and follows its jumps, splits, saves and assertions (in priority order, iteratively).
    const add = (list: Thread[], pc0: number, caps0: number[], pos: number): void => {
      const stack: { pc: number; caps: number[] }[] = [{ pc: pc0, caps: caps0 }];
      while (stack.length) {
        const { pc, caps } = stack.pop() as { pc: number; caps: number[] };
        if (mark[pc] === gen) continue;
        mark[pc] = gen;
        meter.step(1);
        const ins = prog[pc] as Inst;
        switch (ins.op) {
          case 'jmp': stack.push({ pc: ins.x, caps }); break;
          case 'split': stack.push({ pc: ins.y, caps }, { pc: ins.x, caps }); break;
          case 'save': {
            const c = caps.slice();
            c[ins.n] = pos;
            stack.push({ pc: pc + 1, caps: c });
            break;
          }
          case 'reset': {
            const c = caps.slice();
            for (let k = ins.from; k <= ins.to; k++) c[k] = -1;
            stack.push({ pc: pc + 1, caps: c });
            break;
          }
          case 'assert': if (assertOk(ins.kind, pos)) stack.push({ pc: pc + 1, caps }); break;
          default: list.push({ pc, caps });
        }
      }
    };
    const empty = new Array<number>(this.ncap).fill(-1);
    let pos = from;
    gen++;
    add(clist, 0, empty, pos);
    while (true) {
      gen++;
      const c = at(pos);
      const w = c < 0 ? 0 : width(pos);
      for (let t = 0; t < clist.length; t++) {
        const th = clist[t] as Thread;
        const ins = prog[th.pc] as Inst;
        meter.step(1);
        if (ins.op === 'match') {
          matched = th.caps;
          // Lower-priority threads lose to this match.
          break;
        }
        if (ins.op === 'char' && c >= 0 && ins.test(c)) add(nlist, th.pc + 1, th.caps, pos + w);
      }
      if (c < 0) break;
      pos += w;
      if (matched === null) add(nlist, 0, empty, pos);
      [clist, nlist] = [nlist, clist];
      nlist.length = 0;
      if (clist.length === 0 && matched !== null) break;
    }
    if (!matched) return null;
    return { index: matched[0] ?? 0, end: matched[1] ?? 0, caps: matched };
  }

  test(input: string, meter: StepMeter): boolean {
    return this.exec(input, 0, meter) !== null;
  }

  /** All matches (or the first without `g`), moving past empty matches like String.prototype.replace. */
  private all(input: string, meter: StepMeter, global: boolean): RegexMatch[] {
    const out: RegexMatch[] = [];
    let from = 0;
    while (from <= input.length) {
      const m = this.exec(input, from, meter);
      if (!m) break;
      out.push(m);
      if (!global) break;
      from = m.end > m.index ? m.end : m.end + (!this.flagSet.u ? 1 : (input.codePointAt(m.end) ?? 0) > 0xffff ? 2 : 1);
    }
    return out;
  }

  /** `String.prototype.replace` with this pattern: `$1`, `$<name>`, `$&`, `` $` ``, `$'`, `$$` in the replacement. */
  replace(input: string, replacement: string, meter: StepMeter): string {
    let out = '';
    let last = 0;
    for (const m of this.all(input, meter, this.global)) {
      const piece = input.slice(last, m.index) + this.expand(replacement, input, m, meter);
      meter.textAlloc?.(piece.length);
      out += piece;
      last = m.end;
    }
    return out + input.slice(last);
  }

  private expand(rep: string, input: string, m: RegexMatch, meter: StepMeter): string {
    const groups = this.ncap / 2 - 1;
    // Every inserted piece is counted before the replacement grows (a "$`" repeated many times).
    return rep.replace(/\$(\$|&|`|'|<([^>]*)>|(\d{1,2}))/g, (all: string, what: string, name: string | undefined, num: string | undefined) => {
      if (what === '$') return '$';
      if (what === '&') return counted(input.slice(m.index, m.end));
      if (what === '`') return counted(input.slice(0, m.index));
      if (what === "'") return counted(input.slice(m.end));
      function counted(x: string): string {
        meter.textAlloc?.(x.length);
        return x;
      }
      const grp = (g: number): string => {
        const a = m.caps[g * 2] ?? -1;
        const b = m.caps[g * 2 + 1] ?? -1;
        return counted(a >= 0 && b >= 0 ? input.slice(a, b) : '');
      };
      if (name !== undefined) {
        const g = this.names.indexOf(name);
        return g > 0 ? grp(g) : this.names.length ? '' : all;
      }
      let g = Number(num);
      if (g >= 1 && g <= groups) return grp(g);
      // "$12" with one group: "$1" then "2", as JavaScript reads it.
      if ((num ?? '').length === 2) {
        g = Number((num ?? '')[0]);
        if (g >= 1 && g <= groups) return grp(g) + (num ?? '').slice(1);
      }
      return all;
    });
  }

  /** `String.prototype.split` with this pattern (captured groups are part of the result, as in JavaScript). */
  split(input: string, limit: number, meter: StepMeter): string[] {
    const out: string[] = [];
    if (limit <= 0) return out;
    if (input === '') return this.exec(input, 0, meter) ? [] : [''];
    // ECMAScript's @@split: p = end of the last piece, q = where the next match is tried.
    let p = 0;
    let q = 0;
    while (q < input.length) {
      const m = this.exec(input, q, meter);
      if (!m || m.index >= input.length) break;
      if (m.end === p) {
        q = m.index + 1;
        continue;
      }
      meter.textAlloc?.(m.index - p);
      out.push(input.slice(p, m.index));
      if (out.length >= limit) return out;
      for (let g = 1; g < this.ncap / 2; g++) {
        const a = m.caps[g * 2] ?? -1;
        const b = m.caps[g * 2 + 1] ?? -1;
        out.push(a >= 0 && b >= 0 ? input.slice(a, b) : '');
        if (out.length >= limit) return out;
      }
      p = m.end;
      q = p;
    }
    out.push(input.slice(p));
    return out;
  }
}
