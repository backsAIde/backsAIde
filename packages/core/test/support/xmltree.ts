/**
 * A strict little XML reader for the export tests (6.8): checks well-formedness (balanced tags, quoted unique
 * attributes, only the five entities and character references, no raw `<` or `&` in text) and gives back a tree.
 * Written for the tests from the XML 1.0 rules; it throws on the first problem.
 */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: (XmlNode | string)[];
}

const NAME = /^[A-Za-z_][\w.:-]*$/;
const ENTITY = /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;

function decode(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_m, e: string) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    return String.fromCodePoint(e.startsWith('#x') ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10));
  });
}

export function parseXml(src: string): { root: XmlNode; doctype: string | null } {
  let i = 0;
  let doctype: string | null = null;
  const stack: XmlNode[] = [{ name: '#doc', attrs: {}, children: [] }];
  const top = (): XmlNode => stack[stack.length - 1] as XmlNode;
  while (i < src.length) {
    if (src.startsWith('<?', i)) {
      const end = src.indexOf('?>', i);
      if (end < 0) throw new Error('open processing instruction');
      i = end + 2;
      continue;
    }
    if (src.startsWith('<!DOCTYPE', i)) {
      const end = src.indexOf('>', i);
      doctype = src.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (src.startsWith('<![CDATA[', i)) {
      const end = src.indexOf(']]>', i);
      if (end < 0) throw new Error('open CDATA');
      top().children.push(src.slice(i + 9, end));
      i = end + 3;
      continue;
    }
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i);
      if (end < 0) throw new Error('open comment');
      i = end + 3;
      continue;
    }
    if (src.startsWith('</', i)) {
      const end = src.indexOf('>', i);
      const name = src.slice(i + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name) throw new Error(`closing </${name}> does not match <${open?.name}>`);
      top().children.push(open);
      i = end + 1;
      continue;
    }
    if (src[i] === '<') {
      let j = i + 1;
      let quote: string | null = null;
      for (; j < src.length; j++) {
        const ch = src[j];
        if (quote) {
          if (ch === quote) quote = null;
          else if (ch === '<') throw new Error('raw < in an attribute');
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
      }
      const inner = src.slice(i + 1, j);
      const self = inner.endsWith('/');
      const body = self ? inner.slice(0, -1) : inner;
      const m = /^([^\s/>]+)([\s\S]*)$/.exec(body);
      if (!m || !NAME.test(m[1] as string)) throw new Error(`bad tag <${inner.slice(0, 40)}>`);
      const attrs: Record<string, string> = {};
      const rest = (m[2] as string).trim();
      const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')\s*/y;
      let k = 0;
      while (k < rest.length) {
        re.lastIndex = k;
        const a = re.exec(rest);
        if (!a) throw new Error(`bad attributes in <${m[1]}>: ${rest.slice(k, k + 40)}`);
        const val = a[3] ?? a[4] ?? '';
        if (ENTITY.test(val)) throw new Error('raw & in an attribute');
        if ((a[1] as string) in attrs) throw new Error(`attribute ${a[1]} twice`);
        attrs[a[1] as string] = decode(val);
        k = re.lastIndex;
      }
      const node: XmlNode = { name: m[1] as string, attrs, children: [] };
      if (self) top().children.push(node);
      else stack.push(node);
      i = j + 1;
      continue;
    }
    const end = src.indexOf('<', i);
    const text = src.slice(i, end < 0 ? src.length : end);
    if (ENTITY.test(text)) throw new Error(`raw & in text: ${text.slice(0, 40)}`);
    if (text.includes('>') && text.includes(']]>')) throw new Error(']]> in text');
    if (stack.length > 1) top().children.push(decode(text));
    else if (text.trim() !== '') throw new Error('text outside the root');
    i = end < 0 ? src.length : end;
  }
  if (stack.length !== 1) throw new Error(`unclosed <${top().name}>`);
  const roots = (stack[0] as XmlNode).children.filter((c): c is XmlNode => typeof c !== 'string');
  if (roots.length !== 1) throw new Error('not exactly one root');
  return { root: roots[0] as XmlNode, doctype };
}

/** Every element below (and including) `n`. */
export function elements(n: XmlNode): XmlNode[] {
  return [n, ...n.children.flatMap((c) => (typeof c === 'string' ? [] : elements(c)))];
}

export function textOf(n: XmlNode): string {
  return n.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
}
