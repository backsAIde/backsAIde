import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Regex literals of a TypeScript source (a rough scan: a `/` where an expression may start). */
export function regexLiterals(src: string): string[] {
  const out: string[] = [];
  const code = src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      for (i++; i < code.length && code[i] !== q; i++) if (code[i] === '\\') i++;
      continue;
    }
    if (c !== '/') continue;
    let p = i - 1;
    while (p >= 0 && /\s/.test(code[p] ?? '')) p--;
    if (!/[(,=:[!&|?{};]/.test(code[p] ?? '') && p >= 0 && !/(return|typeof|case)$/.test(code.slice(Math.max(0, p - 6), p + 1))) continue;
    let j = i + 1;
    let cls = false;
    for (; j < code.length && code[j] !== '\n'; j++) {
      const d = code[j];
      if (d === '\\') j++;
      else if (d === '[') cls = true;
      else if (d === ']') cls = false;
      else if (d === '/' && !cls) break;
    }
    if (code[j] !== '/') continue;
    out.push(code.slice(i, j + 1));
    i = j;
  }
  return out;
}

export const auditedFiles = (root: string): string[] => [
  ...readdirSync(join(root, 'query', 'bases')).filter((f) => f.endsWith('.ts') && f !== 'regex.ts').map((f) => join(root, 'query', 'bases', f)),
  join(root, 'datefmt.ts'),
  join(root, 'template.ts'),
  join(root, 'frontmatter.ts'),
  // 6.8 (review 6.8b, R68B-1): the export readers see every note's text.
  ...readdirSync(join(root, 'export')).filter((f) => f.endsWith('.ts')).map((f) => join(root, 'export', f)),
];

export const read = (f: string): string => readFileSync(f, 'utf8');

/** A quantified group or a lazy quantifier: the shapes that can backtrack badly. */
export const RISKY = /\*\?|\+\?|\}\?|\)[*+{]/;
