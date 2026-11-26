import { LinearRegExp, RegexError } from './regex.js';

/**
 * Parser of the expression language of Bases filters and formulas (help.obsidian.md/bases/syntax, /bases/functions):
 * numbers, 'text' and "text", true/false/null, [lists], {"objects"}, /regex/flags, names, `a.b`, `a[0]`, `a["b"]`,
 * calls `f(x)`, methods `x.f(y)`, unary `!` and `-`, `* / %`, `+ -`, `< <= > >=`, `== !=`, `&&`, `||` (JavaScript's
 * precedence). An own recursive-descent parser: no `eval`, no `Function`, no `vm`. The tree is evaluated by evaluate.ts.
 *
 * Dataview mode (DQL, 6.7): additionally `=` as equality, `and`/`or` as words, `[[links]]`, `date(today)` and
 * `dur(1 day)` with unquoted arguments, and `row["x"]`.
 */

export type Expr =
  | { t: 'lit'; v: null | boolean | number | string }
  | { t: 'list'; items: Expr[] }
  | { t: 'obj'; entries: [string, Expr][] }
  | { t: 'regex'; re: LinearRegExp }
  | { t: 'link'; target: string }
  | { t: 'id'; name: string }
  | { t: 'member'; obj: Expr; name: string }
  | { t: 'index'; obj: Expr; index: Expr }
  | { t: 'call'; name: string; args: Expr[] }
  | { t: 'method'; obj: Expr; name: string; args: Expr[] }
  | { t: 'unary'; op: '!' | '-'; arg: Expr }
  | { t: 'bin'; op: BinOp; a: Expr; b: Expr };

export type BinOp = '+' | '-' | '*' | '/' | '%' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '&&' | '||';

export class ExprError extends Error {
  constructor(
    message: string,
    readonly pos: number,
  ) {
    super(message);
    this.name = 'ExprError';
  }
}

export const EXPR_LIMITS = { chars: 4000, nodes: 3000, depth: 64 } as const;

type Tok =
  | { k: 'num'; v: number; pos: number }
  | { k: 'str'; v: string; pos: number }
  | { k: 'id'; v: string; pos: number }
  | { k: 'op'; v: string; pos: number }
  | { k: 'regex'; src: string; flags: string; pos: number }
  | { k: 'link'; v: string; pos: number }
  | { k: 'raw'; v: string; pos: number }
  | { k: 'end'; pos: number };

const OPS = ['&&', '||', '==', '!=', '<=', '>=', '=>', '<', '>', '+', '-', '*', '/', '%', '!', '(', ')', '[', ']', '{', '}', ',', '.', ':', '='];
const ID_START = /[\p{L}_$]/u;
const ID_PART = /[\p{L}\p{N}_$]/u;

function lex(src: string, dql: boolean): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const operandPos = (): boolean => {
    const last = out[out.length - 1];
    if (!last) return true;
    if (last.k === 'op') return !(last.v === ')' || last.v === ']' || last.v === '}');
    return false;
  };
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const pos = i;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? '') && operandPos())) {
      const m = /^(\d+(?:\.\d*)?|\.\d+)([eE][-+]?\d+)?/.exec(src.slice(i));
      const text = m?.[0] ?? c;
      // "1.round()" style: a trailing dot followed by a name belongs to the method call.
      const trimmed = /\.$/.test(text) && ID_START.test(src[i + text.length] ?? '') ? text.slice(0, -1) : text;
      out.push({ k: 'num', v: Number(trimmed), pos });
      i += trimmed.length;
      continue;
    }
    if (c === '"' || c === "'") {
      let s = '';
      let j = i + 1;
      let closed = false;
      while (j < src.length) {
        const ch = src[j] as string;
        if (ch === '\\') {
          const n = src[j + 1] ?? '';
          if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(j + 2, j + 6))) {
            s += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16));
            j += 6;
            continue;
          }
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n;
          j += 2;
          continue;
        }
        if (ch === c) {
          closed = true;
          break;
        }
        s += ch;
        j++;
      }
      if (!closed) throw new ExprError('unterminated text', pos);
      out.push({ k: 'str', v: s, pos });
      i = j + 1;
      continue;
    }
    if (dql && c === '[' && src[i + 1] === '[') {
      const end = src.indexOf(']]', i + 2);
      if (end < 0) throw new ExprError('unterminated link', pos);
      out.push({ k: 'link', v: src.slice(i + 2, end), pos });
      i = end + 2;
      continue;
    }
    if (c === '/' && operandPos()) {
      // A regular expression literal: up to the next unescaped "/" outside a class.
      let j = i + 1;
      let inClass = false;
      while (j < src.length) {
        const ch = src[j];
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === '\n') break;
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) break;
        j++;
      }
      if (src[j] !== '/') throw new ExprError('unterminated regular expression', pos);
      const flags = /^[A-Za-z]*/.exec(src.slice(j + 1))?.[0] ?? '';
      out.push({ k: 'regex', src: src.slice(i + 1, j), flags, pos });
      i = j + 1 + flags.length;
      continue;
    }
    if (ID_START.test(c)) {
      let j = i + 1;
      while (j < src.length && ID_PART.test(src[j] as string)) j++;
      // Dataview names may contain dashes ("due-date") when no space surrounds them.
      if (dql) while (src[j] === '-' && ID_START.test(src[j + 1] ?? '') && src[j - 1] !== ' ') {
        j++;
        while (j < src.length && ID_PART.test(src[j] as string)) j++;
      }
      out.push({ k: 'id', v: src.slice(i, j), pos });
      i = j;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op || (op === '=' && !dql) || op === '=>') throw new ExprError(`unexpected character "${c}"`, pos);
    out.push({ k: 'op', v: op, pos });
    i += op.length;
  }
  out.push({ k: 'end', pos: src.length });
  return out;
}

const PREC: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

class P {
  private i = 0;
  private nodes = 0;

  constructor(
    private readonly toks: Tok[],
    private readonly src: string,
    private readonly dql: boolean,
  ) {}

  private peek(): Tok {
    return this.toks[this.i] as Tok;
  }

  private next(): Tok {
    return this.toks[this.i++] as Tok;
  }

  private isOp(v: string): boolean {
    const t = this.peek();
    return t.k === 'op' && t.v === v;
  }

  private expect(v: string): void {
    const t = this.next();
    if (t.k !== 'op' || t.v !== v) throw new ExprError(`expected "${v}"`, t.pos);
  }

  private node<T extends Expr>(e: T, pos: number): T {
    if (++this.nodes > EXPR_LIMITS.nodes) throw new ExprError('expression too long', pos);
    return e;
  }

  parse(): Expr {
    const e = this.binary(0, 0);
    const t = this.peek();
    if (t.k !== 'end') throw new ExprError(t.k === 'op' ? `unexpected "${t.v}"` : 'unexpected text after the expression', t.pos);
    return e;
  }

  private binOp(): string | null {
    const t = this.peek();
    if (t.k === 'op') {
      if (this.dql && t.v === '=') return '==';
      return PREC[t.v] !== undefined ? t.v : null;
    }
    if (this.dql && t.k === 'id') {
      const w = t.v.toLowerCase();
      if (w === 'and') return '&&';
      if (w === 'or') return '||';
    }
    return null;
  }

  private binary(min: number, depth: number): Expr {
    if (depth > EXPR_LIMITS.depth) throw new ExprError('expression nested too deeply', this.peek().pos);
    let left = this.unary(depth + 1);
    while (true) {
      const op = this.binOp();
      if (!op) return left;
      const prec = PREC[op] as number;
      if (prec <= min) return left;
      const pos = this.next().pos;
      const right = this.binary(prec, depth + 1);
      left = this.node({ t: 'bin', op: op as BinOp, a: left, b: right }, pos);
    }
  }

  private unary(depth: number): Expr {
    if (depth > EXPR_LIMITS.depth) throw new ExprError('expression nested too deeply', this.peek().pos);
    const t = this.peek();
    if (t.k === 'op' && (t.v === '!' || t.v === '-')) {
      this.next();
      const arg = this.unary(depth + 1);
      if (t.v === '-' && arg.t === 'lit' && typeof arg.v === 'number') return this.node({ t: 'lit', v: -arg.v }, t.pos);
      return this.node({ t: 'unary', op: t.v, arg }, t.pos);
    }
    return this.postfix(this.primary(depth), depth);
  }

  private args(depth: number): Expr[] {
    const out: Expr[] = [];
    if (this.isOp(')')) {
      this.next();
      return out;
    }
    while (true) {
      out.push(this.binary(0, depth + 1));
      const t = this.next();
      if (t.k === 'op' && t.v === ')') return out;
      if (t.k !== 'op' || t.v !== ',') throw new ExprError('expected "," or ")"', t.pos);
    }
  }

  private postfix(e: Expr, depth: number): Expr {
    while (true) {
      const t = this.peek();
      if (t.k !== 'op') return e;
      if (t.v === '.') {
        this.next();
        const n = this.next();
        if (n.k !== 'id') throw new ExprError('expected a name after "."', n.pos);
        if (this.isOp('(')) {
          this.next();
          e = this.node({ t: 'method', obj: e, name: n.v, args: this.args(depth) }, n.pos);
        } else e = this.node({ t: 'member', obj: e, name: n.v }, n.pos);
        continue;
      }
      if (t.v === '[') {
        this.next();
        const index = this.binary(0, depth + 1);
        this.expect(']');
        e = this.node({ t: 'index', obj: e, index }, t.pos);
        continue;
      }
      return e;
    }
  }

  private primary(depth: number): Expr {
    const t = this.next();
    switch (t.k) {
      case 'num': return this.node({ t: 'lit', v: t.v }, t.pos);
      case 'str': return this.node({ t: 'lit', v: t.v }, t.pos);
      case 'link': return this.node({ t: 'link', target: t.v }, t.pos);
      case 'regex':
        try {
          return this.node({ t: 'regex', re: new LinearRegExp(t.src, t.flags) }, t.pos);
        } catch (e) {
          if (e instanceof RegexError) throw new ExprError(e.message, t.pos);
          throw e;
        }
      case 'id': {
        if (t.v === 'true' || (this.dql && t.v.toLowerCase() === 'true')) return this.node({ t: 'lit', v: true }, t.pos);
        if (t.v === 'false' || (this.dql && t.v.toLowerCase() === 'false')) return this.node({ t: 'lit', v: false }, t.pos);
        if (t.v === 'null' || (this.dql && t.v.toLowerCase() === 'null')) return this.node({ t: 'lit', v: null }, t.pos);
        if (this.isOp('(')) {
          this.next();
          // Dataview: date(today), date(2024-01-01), dur(1 day) take their argument as plain text.
          const name = this.dql ? t.v.toLowerCase() : t.v;
          if (this.dql && (name === 'date' || name === 'dur') && this.peek().k !== 'str') {
            const raw = this.rawUntilParen(t.pos);
            if (raw !== null) return this.node({ t: 'call', name, args: [{ t: 'lit', v: raw }] }, t.pos);
          }
          return this.node({ t: 'call', name, args: this.args(depth) }, t.pos);
        }
        return this.node({ t: 'id', name: t.v }, t.pos);
      }
      case 'op':
        if (t.v === '(') {
          const e = this.binary(0, depth + 1);
          this.expect(')');
          return e;
        }
        if (t.v === '[') {
          const items: Expr[] = [];
          if (this.isOp(']')) {
            this.next();
            return this.node({ t: 'list', items }, t.pos);
          }
          while (true) {
            items.push(this.binary(0, depth + 1));
            const n = this.next();
            if (n.k === 'op' && n.v === ']') break;
            if (n.k !== 'op' || n.v !== ',') throw new ExprError('expected "," or "]"', n.pos);
          }
          return this.node({ t: 'list', items }, t.pos);
        }
        if (t.v === '{') {
          const entries: [string, Expr][] = [];
          if (this.isOp('}')) {
            this.next();
            return this.node({ t: 'obj', entries }, t.pos);
          }
          while (true) {
            const k = this.next();
            if (k.k !== 'str' && k.k !== 'id') throw new ExprError('expected a key', k.pos);
            this.expect(':');
            entries.push([k.v, this.binary(0, depth + 1)]);
            const n = this.next();
            if (n.k === 'op' && n.v === '}') break;
            if (n.k !== 'op' || n.v !== ',') throw new ExprError('expected "," or "}"', n.pos);
          }
          return this.node({ t: 'obj', entries }, t.pos);
        }
        throw new ExprError(`unexpected "${t.v}"`, t.pos);
      case 'raw':
        return this.node({ t: 'lit', v: t.v }, t.pos);
      default:
        throw new ExprError('expression ends too early', t.pos);
    }
  }

  /** The source text up to the matching ")" (Dataview's unquoted date and duration literals). */
  private rawUntilParen(pos: number): string | null {
    const startTok = this.peek();
    let depth = 1;
    let j = this.i;
    while (j < this.toks.length) {
      const tk = this.toks[j] as Tok;
      if (tk.k === 'end') return null;
      if (tk.k === 'op' && tk.v === '(') depth++;
      if (tk.k === 'op' && tk.v === ')' && --depth === 0) {
        const text = this.src.slice(startTok.pos, tk.pos).trim();
        this.i = j + 1;
        return text;
      }
      j++;
    }
    throw new ExprError('expected ")"', pos);
  }
}

/** Parses one expression; throws ExprError with the position of the problem. */
export function parseExpr(src: string, opts: { dql?: boolean } = {}): Expr {
  if (src.length > EXPR_LIMITS.chars) throw new ExprError('expression too long', 0);
  const dql = opts.dql === true;
  return new P(lex(src, dql), src, dql).parse();
}

/** The names of formulas an expression refers to (`formula.x`, `formula["x"]`), for cycle checks. */
export function formulaRefs(e: Expr, out: Set<string> = new Set()): Set<string> {
  const walk = (x: Expr): void => {
    switch (x.t) {
      case 'member':
        if (x.obj.t === 'id' && x.obj.name === 'formula') out.add(x.name);
        walk(x.obj);
        return;
      case 'index':
        if (x.obj.t === 'id' && x.obj.name === 'formula' && x.index.t === 'lit' && typeof x.index.v === 'string') out.add(x.index.v);
        walk(x.obj);
        walk(x.index);
        return;
      case 'list': x.items.forEach(walk); return;
      case 'obj': x.entries.forEach(([, v]) => walk(v)); return;
      case 'call': x.args.forEach(walk); return;
      case 'method': walk(x.obj); x.args.forEach(walk); return;
      case 'unary': walk(x.arg); return;
      case 'bin': walk(x.a); walk(x.b); return;
      default: return;
    }
  };
  walk(e);
  return out;
}
