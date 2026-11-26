/** Splits the inner text of a wiki link: `Note#Heading|Text` (no parser needed, so the start page can use it). */
export function splitWiki(inner: string): { target: string; subpath: string; display: string | null } {
  const bar = inner.indexOf('|');
  const head = bar < 0 ? inner : inner.slice(0, bar);
  const display = bar < 0 ? null : inner.slice(bar + 1);
  const hash = head.indexOf('#');
  return { target: (hash < 0 ? head : head.slice(0, hash)).trim(), subpath: hash < 0 ? '' : head.slice(hash), display };
}
