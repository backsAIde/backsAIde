import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LinkResolver, docsFromTexts, extractMeta, makeHost, parseBase, parseDql, renameTag, runBase, runDql, taskAssignees, toggleTask } from '../src/index.js';

/**
 * 9.1.1 (Sonar S8786, review bericht-redos.md): regular expressions in note indexing, tag rename, Bases/Dataview,
 * assignments, link index and task toggle backtracked quadratically on crafted input, so one note or one query could
 * block the server for minutes to hours. Every case runs on the worst-case input of the review (at least 50k characters
 * in total) and must stay far below the old times (seconds); the expected results on normal input were recorded from
 * the code BEFORE the fix.
 */

const LIMIT_MS = 250;
const fast = (label: string, fn: () => unknown): void => {
  const t0 = performance.now();
  fn();
  const ms = performance.now() - t0;
  assert.ok(ms < LIMIT_MS, `${label}: ${ms.toFixed(1)} ms`);
};
const N = 50_000;

test('9.1.1 heading parser: worst case fast, same headings as before', () => {
  fast('heading', () => extractMeta(`# a${' '.repeat(N)}b`));
  fast('heading tabs', () => extractMeta(`# a${' \t'.repeat(N / 2)}#x`));
  assert.deepEqual(extractMeta(`# a${' '.repeat(N)}b`).headings[0]?.text, `a${' '.repeat(N)}b`);
  const lines = ['# Title', '## Title ##', '#  a  b  ', '#', '# ', '#\t', '###### x #', '   # x', '# a #b', '#nope', '####### seven', '# a\t#\t', '# a ## b', '#   ', '# #', '# x #y #', '## spaced   text \t', '# a\r'];
  const old = [['Title', 1], ['Title', 2], ['a  b', 1], ['', 1], ['', 1], ['', 1], ['x', 6], ['x', 1], ['a #b', 1], null, null, ['a', 1], ['a ## b', 1], ['', 1], ['#', 1], ['x #y', 1], ['spaced   text', 2], ['a', 1]];
  assert.deepEqual(
    lines.map((l) => extractMeta(l).headings.map((h) => [h.text, h.level])[0] ?? null),
    old,
  );
});

test('9.1.1 tags with trailing slashes: worst case fast, same tags as before', () => {
  fast('tag index', () => extractMeta(`#a${'/'.repeat(N)}b`));
  fast('tag rename', () => renameTag(`#a${'/'.repeat(N)}b`, 'a', 'z'));
  const lines = ['#tag/ x', '#a//', 'text #tag/sub/ more', '#x/', 'see #a/b/c', '#/', 'x #b-c_d/ y', '# Heading with #tag/'];
  assert.deepEqual(lines.map((l) => extractMeta(l).tags.map((t) => t.tag)), [['tag'], ['a'], ['tag/sub'], ['x'], ['a/b/c'], [], ['b-c_d'], ['tag']]);
});

test('9.1.1 tag rename in front matter: worst case fast, same result as before', () => {
  fast('key line', () => renameTag(`---\na:${' '.repeat(N)} \n---\n`, 'a', 'z'));
  fast('tags item', () => renameTag(`---\ntags:\n- a${' '.repeat(N)}"\n---\n`, 'a', 'z'));
  fast('tags item tab', () => renameTag(`---\ntags:\n-${' \t'.repeat(N / 2)}x\n---\n`, 'a', 'z'));
  const cases: [string, string, string, { text: string; count: number }][] = [
    ['---\ntags:\n  - a\n  - "a/b"\n  - \'#a\'\n  - b\n---\n#a/ text #a/x/ and #b\n', 'a', 'z', { text: '---\ntags:\n  - z\n  - "z/b"\n  - b\n---\n#z/ text #z/x/ and #b\n', count: 5 }],
    ['---\ntags: [a, b]\ntitle: x\n---\nbody #a\n', 'a', 'q', { text: '---\ntags: [q, b]\ntitle: x\n---\nbody #q\n', count: 2 }],
    ['---\ntag: a\n---\n', 'a', 'n', { text: '---\ntag: n\n---\n', count: 1 }],
    ['---\n"tags": \n  - a  \n  -  a\n  - b\r\n---\n', 'a', 'b', { text: '---\n"tags": \n  - b  \n---\n', count: 2 }],
    ['---\ntags:\n  - "a"\n  - x\n---\n#a//\n', 'a', 'y', { text: '---\ntags:\n  - "y"\n  - x\n---\n#y//\n', count: 2 }],
  ];
  for (const [text, from, to, want] of cases) assert.deepEqual(renameTag(text, from, to), want);
  // Deliberate difference: blank-only items are no tags; before, the second `-  ` was deleted as a "duplicate".
  assert.deepEqual(renameTag('---\ntags:\n  - a\n  -  \n  -  \n---\n', 'a', 'c'), { text: '---\ntags:\n  - c\n  -  \n  -  \n---\n', count: 1 });
});

test('9.1.1 front matter expressions: same matches as before on random lines', () => {
  const OLD_KEY = /^([^\s#:][^:]*?|"[^"]*"|'[^']*'):(?:[ \t]+(.*))?\r?$/;
  const NEW_KEY = /^([^\s#:][^:]*?|"[^"]*"|'[^']*'):(?:[ \t]+(?![ \t])(.*))?\r?$/;
  const OLD_ITEM = /^(\s*-\s+)(["']?)(#?)([^"'\r]+?)\2(\s*\r?)$/;
  const NEW_ITEM = /^(\s*-\s+)(?!\s)(["']?)(#?)([^"'\r]+?)(?:(?=["'])\2|(?<!\s)\2)(\s*\r?)$/;
  const OLD_HEAD = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
  const NEW_HEAD = /^ {0,3}(#{1,6})(?:[ \t]+(?![ \t])(.*?)(?<![ \t]))?(?:[ \t]+#+)?[ \t]*$/;
  const alphabet = [' ', ' ', '\t', '-', '#', '"', "'", ':', 'a', 'b', '\r', ' '];
  let seed = 911;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let i = 0; i < 5000; i++) {
    let s = '';
    for (let k = rnd(12); k > 0; k--) s += alphabet[rnd(alphabet.length)];
    const key = (re: RegExp): unknown => re.exec(s)?.slice(1, 3) ?? null;
    assert.deepEqual(key(NEW_KEY), key(OLD_KEY), JSON.stringify(s));
    const head = (re: RegExp): unknown => {
      const m = re.exec(s);
      return m ? [m[1], m[2] ?? ''] : null;
    };
    assert.deepEqual(head(NEW_HEAD), head(OLD_HEAD), JSON.stringify(s));
    const old = OLD_ITEM.exec(s);
    // The only intended difference: items made of blanks only.
    if (old && (old[4] ?? '').trim() === '') continue;
    assert.deepEqual(NEW_ITEM.exec(s)?.slice(1) ?? null, old?.slice(1) ?? null, JSON.stringify(s));
  }
});

test('9.1.1 assignees: worst case fast, same names as before', () => {
  // The scan stops at 4000 characters, so the name must end (with 'b') inside that window to hit the slow case.
  const line = `- [ ] @a${'.-'.repeat(1995)}b`;
  fast('assignees x20', () => {
    for (let i = 0; i < 20; i++) taskAssignees(line);
  });
  const lines = ['- [ ] do @bob. and @anna-- @x.y.', '- [ ] @a.b.c- ok', '- [ ] @[Full Name] and @tim...', '- [ ] none', '- [ ] @x-.-.'];
  assert.deepEqual(lines.map(taskAssignees), [['bob', 'anna', 'x.y'], ['a.b.c'], ['Full Name', 'tim'], [], ['x']]);
});

test('9.1.1 link index name key: worst case fast, same keys as before', () => {
  fast('nameKey', () => LinkResolver.nameKey(`a${'/'.repeat(N)}b`));
  assert.deepEqual(['a/b/', 'a//', 'a\\b\\', 'Note', 'Dir/Note.md//', '/', ''].map((t) => LinkResolver.nameKey(t)), ['b', 'a', 'b', 'note', 'note', '', '']);
});

const DOCS = docsFromTexts([
  { path: 'Books/Dune.md', content: 'x' },
  { path: 'Books/Sub/Emma.md', content: 'y' },
  { path: 'Other.md', content: 'z' },
  { path: 'Books.md', content: 'w' },
]);
const HOST = makeHost(DOCS, { now: 0 });

test('9.1.1 Bases inFolder: worst case fast, same rows as before', () => {
  fast('inFolder', () => runBase(parseBase(`filters: 'file.inFolder("a" + "/".repeat(${N}) + "b")'\n`), HOST));
  const want = [['Books/Dune.md', 'Books/Sub/Emma.md'], ['Books/Dune.md', 'Books/Sub/Emma.md'], ['Books.md', 'Books/Dune.md', 'Books/Sub/Emma.md', 'Other.md'], ['Books.md', 'Books/Dune.md', 'Books/Sub/Emma.md', 'Other.md'], ['Books/Sub/Emma.md'], ['Books/Sub/Emma.md'], []];
  assert.deepEqual(['/Books/', 'Books//', '//', '', 'Books/Sub', '/Books/Sub///', 'Nope'].map((f) => runBase(parseBase(`filters: file.inFolder("${f}")\n`), HOST).rows.map((r) => r.path)), want);
});

test('9.1.1 Dataview FROM folder: worst case fast, same rows as before', () => {
  const many = docsFromTexts(Array.from({ length: 20 }, (_, i) => ({ path: `N${i}.md`, content: 'x' })));
  fast('dql', () => runDql(parseDql(`LIST FROM "a${'/'.repeat(7900)}b"`), makeHost(many, { now: 0 })));
  const rows = (f: string): string[] | null => {
    const r = runDql(parseDql(`LIST FROM "${f}"`), HOST);
    return r.kind === 'task' ? null : r.result.rows.map((x) => x.path);
  };
  assert.deepEqual(['/Books/', 'Books//', '/', 'Books/Sub/', 'Books'].map(rows), [['Books.md', 'Books/Dune.md', 'Books/Sub/Emma.md'], ['Books.md', 'Books/Dune.md', 'Books/Sub/Emma.md'], ['Books.md', 'Books/Dune.md', 'Books/Sub/Emma.md', 'Other.md'], ['Books/Sub/Emma.md'], ['Books.md', 'Books/Dune.md', 'Books/Sub/Emma.md']]);
});

test('9.1.1 task toggle (uncheck): worst case fast, same lines as before', () => {
  const now = new Date(2024, 0, 2);
  const big = `- [x] ${' '.repeat(N)}✅`;
  fast('toggle', () => toggleTask(big, 0, big, false, now));
  const lines = ['- [x] task ✅ 2024-01-01', '- [x] a  ✅  2024-01-01 📅 2024-02-01', '- [x] b ✅2024-01-01', '- [x] c ✅ x', '- [x]   ✅ 2024-01-01', '- [x] d\t✅ 2024-01-01 tail'];
  assert.deepEqual(lines.map((t) => toggleTask(t, 0, t, false, now)), ['- [ ] task', '- [ ] a 📅 2024-02-01', '- [ ] b', '- [ ] c ✅ x', '- [ ]', '- [ ] d tail']);
});
