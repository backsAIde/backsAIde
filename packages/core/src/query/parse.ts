/**
 * Parser of Obsidian's search syntax (help.obsidian.md/plugins/search): words, "phrases" (with \" escapes), OR (binds
 * weaker than the implicit AND), -negation, parentheses, /regular expressions/, the operators file:, path:, content:,
 * match-case:, ignore-case:, tag:, line:, block:, section:, task:, task-todo:, task-done: (each with a word, a phrase,
 * a regex or a parenthesised sub-query), and property search [name], [name:value], [name:null], [name:<5], with
 * sub-queries in name and value.
 *
 * The parser is total: text it cannot read as syntax becomes plain words (as Obsidian does), except for limits that
 * protect the server (length, number of nodes, nesting, regular expressions) and regular expressions that do not
 * compile; those raise a QueryError.
 */

export type Field = 'all' | 'file' | 'path' | 'content';
export type Unit = 'line' | 'block' | 'section' | 'task' | 'task-todo' | 'task-done';
export type CmpOp = '<' | '>' | '<=' | '>=' | '=';

export type QueryNode =
  | { t: 'and'; c: QueryNode[] }
  | { t: 'or'; c: QueryNode[] }
  | { t: 'not'; c: QueryNode }
  | { t: 'term'; text: string; phrase: boolean }
  | { t: 'regex'; source: string }
  | { t: 'field'; field: Exclude<Field, 'all'>; c: QueryNode }
  | { t: 'case'; sensitive: boolean; c: QueryNode }
  | { t: 'tag'; tag: string }
  | { t: 'unit'; unit: Unit; c: QueryNode | null }
  | { t: 'prop'; name: QueryNode; value: PropValue | null };

export type PropValue = { kind: 'null' } | { kind: 'cmp'; op: CmpOp; value: string } | { kind: 'expr'; c: QueryNode };

export interface ParsedQuery {
  root: QueryNode;
  /** The query uses a regular expression (the page leaves those to the server, which runs them under a time limit). */
  regex: boolean;
  /** The query text was empty (matches nothing). */
  empty: boolean;
}

export type QueryErrorCode = 'too_long' | 'too_complex' | 'too_deep' | 'bad_regex' | 'too_many_regex' | 'timeout' | 'too_large';

export class QueryError extends Error {
  constructor(readonly code: QueryErrorCode, message: string) {
    super(message);
    this.name = 'QueryError';
  }
}

/** Limits that keep one query cheap (also on a Raspberry Pi). */
export const QUERY_LIMITS = {
  maxLength: 1000,
  maxNodes: 120,
  maxDepth: 40,
  maxRegex: 8,
  maxRegexLength: 300,
  maxUnitNesting: 3,
} as const;

const OPERATORS = ['task-todo', 'task-done', 'match-case', 'ignore-case', 'content', 'section', 'block', 'line', 'task', 'file', 'path', 'tag'] as const;
type Operator = (typeof OPERATORS)[number];

const WS = /\s/;

class Parser {
  private i = 0;
  private nodes = 0;
  regexCount = 0;
  private unitLevel = 0;

  constructor(private readonly s: string, private readonly depth0 = 0, private readonly budget: { nodes: number; regex: number } = { nodes: 0, regex: 0 }) {}

  private node<T extends QueryNode>(n: T, depth: number): T {
    if (++this.budget.nodes > QUERY_LIMITS.maxNodes) throw new QueryError('too_complex', 'The search has too many parts.');
    if (depth > QUERY_LIMITS.maxDepth) throw new QueryError('too_deep', 'The search is nested too deeply.');
    this.nodes++;
    return n;
  }

  private skip(): void {
    while (this.i < this.s.length && WS.test(this.s[this.i] ?? '')) this.i++;
  }

  private atOr(): boolean {
    if (!this.s.startsWith('OR', this.i)) return false;
    const before = this.i === 0 || WS.test(this.s[this.i - 1] ?? '');
    const after = this.s[this.i + 2];
    return before && (after === undefined || WS.test(after) || after === '(');
  }

  parseAll(): QueryNode {
    const n = this.orExpr(this.depth0, 0);
    this.skip();
    // A stray ")" at the top level is read as a word; go on with the rest.
    if (this.i < this.s.length) {
      const rest: QueryNode[] = [n];
      while (this.i < this.s.length) {
        this.skip();
        if (this.i >= this.s.length) break;
        if (this.s[this.i] === ')') {
          this.i++;
          rest.push(this.node({ t: 'term', text: ')', phrase: false }, this.depth0 + 1));
          continue;
        }
        rest.push(this.orExpr(this.depth0, 0));
      }
      return this.node({ t: 'and', c: rest }, this.depth0);
    }
    return n;
  }

  /** `level`: how many parentheses are open (a ")" ends a word only inside them). */
  private orExpr(depth: number, level: number): QueryNode {
    const parts: QueryNode[] = [this.andExpr(depth + 1, level)];
    for (;;) {
      this.skip();
      if (!this.atOr()) break;
      const save = this.i;
      this.i += 2;
      this.skip();
      // "a OR" at the end (or before ")"): the OR is a word, not an alternative that would match every note.
      if (this.i >= this.s.length || (this.s[this.i] === ')' && level > 0)) {
        this.i = save + 2;
        const last = parts.pop() as QueryNode;
        const word = this.node({ t: 'term', text: 'OR', phrase: false }, depth + 2);
        parts.push(last.t === 'and' ? { t: 'and', c: [...last.c, word] } : this.node({ t: 'and', c: [last, word] }, depth + 1));
        break;
      }
      parts.push(this.andExpr(depth + 1, level));
    }
    return parts.length === 1 ? (parts[0] as QueryNode) : this.node({ t: 'or', c: parts }, depth);
  }

  private andExpr(depth: number, level: number): QueryNode {
    const parts: QueryNode[] = [];
    for (;;) {
      this.skip();
      if (this.i >= this.s.length) break;
      if (this.s[this.i] === ')' && level > 0) break;
      if (this.atOr()) {
        // "OR" at the start or twice in a row: a word.
        if (parts.length > 0) break;
        this.i += 2;
        parts.push(this.node({ t: 'term', text: 'OR', phrase: false }, depth + 1));
        continue;
      }
      parts.push(this.unary(depth + 1, level));
    }
    // An empty group "()" matches nothing (an empty AND would match every note).
    if (parts.length === 0) return this.node({ t: 'or', c: [] }, depth);
    return parts.length === 1 ? (parts[0] as QueryNode) : this.node({ t: 'and', c: parts }, depth);
  }

  private unary(depth: number, level: number): QueryNode {
    const ch = this.s[this.i];
    const next = this.s[this.i + 1];
    if (ch === '-' && next !== undefined && !WS.test(next) && !(next === ')' && level > 0)) {
      this.i++;
      return this.node({ t: 'not', c: this.unary(depth + 1, level) }, depth);
    }
    return this.primary(depth, level);
  }

  private primary(depth: number, level: number): QueryNode {
    const ch = this.s[this.i];
    if (ch === '(') {
      const save = this.i;
      this.i++;
      const inner = this.orExpr(depth + 1, level + 1);
      this.skip();
      if (this.s[this.i] === ')') {
        this.i++;
        return inner;
      }
      // No closing parenthesis: the rest belongs to the group (Obsidian is as lenient).
      if (this.i >= this.s.length) return inner;
      this.i = save + 1;
      return this.node({ t: 'term', text: '(', phrase: false }, depth);
    }
    if (ch === '"') return this.node({ t: 'term', text: this.phrase(), phrase: true }, depth);
    if (ch === '/') {
      const re = this.regex(depth);
      if (re) return re;
    }
    if (ch === '[') {
      const p = this.property(depth);
      if (p) return p;
    }
    const op = this.operator();
    if (op) return this.operand(op, depth, level);
    return this.node({ t: 'term', text: this.word(level), phrase: false }, depth);
  }

  private word(level: number): string {
    const start = this.i;
    while (this.i < this.s.length) {
      const c = this.s[this.i] ?? '';
      if (WS.test(c) || (c === ')' && level > 0)) break;
      this.i++;
    }
    return this.s.slice(start, this.i);
  }

  private phrase(): string {
    this.i++;
    let out = '';
    while (this.i < this.s.length) {
      const c = this.s[this.i] ?? '';
      if (c === '\\' && (this.s[this.i + 1] === '"' || this.s[this.i + 1] === '\\')) {
        out += this.s[this.i + 1];
        this.i += 2;
        continue;
      }
      if (c === '"') {
        this.i++;
        return out;
      }
      out += c;
      this.i++;
    }
    return out;
  }

  /** `/.../` with escapes and character classes; null (read as a word) when it does not close. */
  private regex(depth: number): QueryNode | null {
    let j = this.i + 1;
    let inClass = false;
    while (j < this.s.length) {
      const c = this.s[j];
      if (c === '\\') {
        j += 2;
        continue;
      }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) break;
      else if (c === '\n') return null;
      j++;
    }
    if (j >= this.s.length || j === this.i + 1) return null;
    const source = this.s.slice(this.i + 1, j);
    if (source.length > QUERY_LIMITS.maxRegexLength) throw new QueryError('too_long', 'The regular expression is too long.');
    if (++this.budget.regex > QUERY_LIMITS.maxRegex) throw new QueryError('too_many_regex', 'The search has too many regular expressions.');
    try {
      new RegExp(source);
    } catch {
      throw new QueryError('bad_regex', 'The regular expression is not valid.');
    }
    this.regexCount++;
    this.i = j + 1;
    return this.node({ t: 'regex', source }, depth);
  }

  private operator(): Operator | null {
    for (const op of OPERATORS) {
      if (this.s.slice(this.i, this.i + op.length + 1).toLowerCase() === `${op}:`) {
        this.i += op.length + 1;
        return op;
      }
    }
    return null;
  }

  /** The value of an operator: (sub-query), "phrase", /regex/, a word, or nothing. */
  private operandValue(depth: number, level: number): QueryNode | null {
    const c = this.s[this.i];
    if (c === undefined || WS.test(c) || (c === ')' && level > 0)) return null;
    if (c === '(') {
      this.i++;
      const inner = this.orExpr(depth + 1, level + 1);
      this.skip();
      if (this.s[this.i] === ')') this.i++;
      return inner;
    }
    if (c === '"') return this.node({ t: 'term', text: this.phrase(), phrase: true }, depth);
    if (c === '/') {
      const re = this.regex(depth);
      if (re) return re;
    }
    return this.node({ t: 'term', text: this.word(level), phrase: false }, depth);
  }

  private operand(op: Operator, depth: number, level: number): QueryNode {
    if (op === 'tag') {
      const c = this.s[this.i];
      const text = c === '"' ? this.phrase() : this.word(level);
      return this.node({ t: 'tag', tag: text.replace(/^#/, '') }, depth);
    }
    const isUnit = op !== 'file' && op !== 'path' && op !== 'content' && op !== 'match-case' && op !== 'ignore-case';
    // Units inside units multiply the work; three levels are more than any real search needs (review 6.4 R64-4).
    if (isUnit && ++this.unitLevel > QUERY_LIMITS.maxUnitNesting) throw new QueryError('too_deep', 'Too many operators like line: inside each other.');
    const value = this.operandValue(depth + 1, level);
    if (isUnit) this.unitLevel--;
    switch (op) {
      case 'file': case 'path': case 'content':
        return this.node({ t: 'field', field: op, c: value ?? this.node({ t: 'and', c: [] }, depth + 1) }, depth);
      case 'match-case': case 'ignore-case':
        return this.node({ t: 'case', sensitive: op === 'match-case', c: value ?? this.node({ t: 'and', c: [] }, depth + 1) }, depth);
      default:
        return this.node({ t: 'unit', unit: op, c: value }, depth);
    }
  }

  /** `[name]`, `[name:value]`; null (read as a word) when the bracket does not close. */
  private property(depth: number): QueryNode | null {
    let j = this.i + 1;
    let colon = -1;
    let paren = 0;
    while (j < this.s.length) {
      const c = this.s[j];
      if (c === '\\') {
        j += 2;
        continue;
      }
      if (c === '"') {
        j++;
        while (j < this.s.length && this.s[j] !== '"') j += this.s[j] === '\\' ? 2 : 1;
      } else if (c === '(') paren++;
      else if (c === ')') paren--;
      else if (c === ':' && colon < 0 && paren === 0) colon = j;
      else if (c === ']' && paren <= 0) break;
      j++;
    }
    if (j >= this.s.length) return null;
    const nameText = this.s.slice(this.i + 1, colon >= 0 ? colon : j).trim();
    const valueText = colon >= 0 ? this.s.slice(colon + 1, j).trim() : null;
    if (!nameText) return null;
    this.i = j + 1;
    // A plain name (also with spaces) is one name; quotes, a regex, OR or parentheses make it a sub-query.
    const plain = !/^["/(]/.test(nameText) && !/\sOR\s/.test(nameText);
    const name = plain ? this.node({ t: 'term', text: nameText, phrase: false }, depth + 1) : this.sub(nameText, depth + 1);
    let value: PropValue | null = null;
    if (valueText !== null) {
      const cmp = /^(<=|>=|<|>|=)\s*(.*)$/s.exec(valueText);
      if (valueText.toLowerCase() === 'null') value = { kind: 'null' };
      else if (cmp) value = { kind: 'cmp', op: cmp[1] as CmpOp, value: (cmp[2] ?? '').trim().replace(/^"(.*)"$/s, '$1') };
      else value = { kind: 'expr', c: valueText ? this.sub(valueText, depth + 1) : this.node({ t: 'and', c: [] }, depth + 1) };
    }
    return this.node({ t: 'prop', name, value }, depth);
  }

  private sub(text: string, depth: number): QueryNode {
    const p = new Parser(text, depth, this.budget);
    const n = p.parseAll();
    this.regexCount += p.regexCount;
    return n;
  }
}

/** Parses a search. Throws QueryError for queries over the limits and for regular expressions that do not compile. */
export function parseQuery(text: string): ParsedQuery {
  if (text.length > QUERY_LIMITS.maxLength) throw new QueryError('too_long', 'The search is too long.');
  const trimmed = text.trim();
  if (!trimmed) return { root: { t: 'and', c: [] }, regex: false, empty: true };
  const p = new Parser(trimmed);
  const root = p.parseAll();
  return { root, regex: p.regexCount > 0, empty: false };
}

/** A readable form of the parsed query, for "explain search term" and the tests. */
export function explainQuery(n: QueryNode): string {
  switch (n.t) {
    case 'and': return n.c.length === 0 ? 'ALL' : `(${n.c.map(explainQuery).join(' AND ')})`;
    case 'or': return `(${n.c.map(explainQuery).join(' OR ')})`;
    case 'not': return `NOT ${explainQuery(n.c)}`;
    case 'term': return n.phrase ? JSON.stringify(n.text) : n.text;
    case 'regex': return `/${n.source}/`;
    case 'field': return `${n.field}:${explainQuery(n.c)}`;
    case 'case': return `${n.sensitive ? 'match-case' : 'ignore-case'}:${explainQuery(n.c)}`;
    case 'tag': return `tag:#${n.tag}`;
    case 'unit': return `${n.unit}:${n.c ? explainQuery(n.c) : 'ANY'}`;
    case 'prop': {
      const v = n.value;
      const val = !v ? '' : v.kind === 'null' ? ':null' : v.kind === 'cmp' ? `:${v.op}${v.value}` : `:${explainQuery(v.c)}`;
      return `[${explainQuery(n.name)}${val}]`;
    }
  }
}
