/**
 * Three-way merge of texts by lines (diff3). Used when a writer (Claude over MCP, a script over REST) sends a whole new
 * text that was based on an older revision: its changes from that base are put onto the current text. Where both
 * sides changed the same lines differently, there is no merge and the caller rejects the write as a conflict.
 */

export type MergeResult = { ok: true; text: string } | { ok: false; reason: 'conflict' | 'too_large' };

/** Above this many line pairs the comparison is not attempted (it is quadratic); the write is refused instead. */
const MAX_CELLS = 4_000_000;

/** Pairs of equal lines (base index, other index) of a longest common subsequence, in order. */
function lcsPairs(a: string[], b: string[]): [number, number][] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_CELLS) return null;
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  if (n > 0 && m > 0) {
    // dp[i][j] = length of the LCS of a[start+i..endA) and b[start+j..endB)
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = a[start + i] === b[start + j] ? (dp[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(dp[(i + 1) * w + j] ?? 0, dp[i * w + j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if ((dp[(i + 1) * w + j] ?? 0) >= (dp[i * w + j + 1] ?? 0)) i++;
      else j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) pairs.push([endA + k, endB + k]);
  return pairs;
}

const same = (x: string[], y: string[]): boolean => x.length === y.length && x.every((v, i) => v === y[i]);

export function merge3(base: string, ours: string, theirs: string): MergeResult {
  if (ours === theirs) return { ok: true, text: ours };
  if (base === ours) return { ok: true, text: theirs };
  if (base === theirs) return { ok: true, text: ours };
  const O = base.split('\n');
  const A = ours.split('\n');
  const B = theirs.split('\n');
  const pa = lcsPairs(O, A);
  const pb = lcsPairs(O, B);
  if (!pa || !pb) return { ok: false, reason: 'too_large' };
  const matchA = new Int32Array(O.length).fill(-1);
  const matchB = new Int32Array(O.length).fill(-1);
  for (const [o, x] of pa) matchA[o] = x;
  for (const [o, x] of pb) matchB[o] = x;
  const out: string[] = [];
  let i = 0;
  let a = 0;
  let b = 0;
  while (i < O.length || a < A.length || b < B.length) {
    if (i < O.length && matchA[i] === a && matchB[i] === b) {
      out.push(O[i] ?? '');
      i++;
      a++;
      b++;
      continue;
    }
    // The next base line kept by both sides, at or after the current place.
    let i2 = i;
    while (i2 < O.length && !((matchA[i2] ?? -1) >= a && (matchB[i2] ?? -1) >= b)) i2++;
    const a2 = i2 < O.length ? (matchA[i2] ?? A.length) : A.length;
    const b2 = i2 < O.length ? (matchB[i2] ?? B.length) : B.length;
    const o = O.slice(i, i2);
    const x = A.slice(a, a2);
    const y = B.slice(b, b2);
    if (same(x, o)) out.push(...y);
    else if (same(y, o)) out.push(...x);
    else if (same(x, y)) out.push(...x);
    else return { ok: false, reason: 'conflict' };
    i = i2;
    a = a2;
    b = b2;
  }
  return { ok: true, text: out.join('\n') };
}
