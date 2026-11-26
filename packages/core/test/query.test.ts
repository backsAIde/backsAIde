import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUERY_LIMITS, QueryError, boundedDistance, explainQuery, foldCase, fuzzyScore, fuzzySearch, parseQuery, runQuery, type QueryDoc } from '../src/index.js';

/**
 * Golden tests of the search syntax. The expected results are derived by hand from Obsidian's documentation
 * (help.obsidian.md/plugins/search, fetched 18.11.2026) on the small vault below; a run against a real Obsidian was not
 * possible here (owner step, see docs/versionen/6.4.0.md). Where the documentation leaves a detail open, the comment
 * names the decision.
 */

const NOTES: Record<string, string> = {
  'Meetings/Work meeting.md': '---\ntags: [work, project/alpha]\nstatus: Draft\nduration: 3\naliases: [Arbeitstreffen]\ndate: 2024-03-01\n---\n# Agenda\nDiscuss the meeting schedule with the team.\n- [ ] call Anna\n- [x] email Bob\n\n## Notes\nHappy cat seen in office. #urgent\n',
  'Meetings/Meetup personal.md': '---\nstatus: Published\nduration: 7\n---\nA personal meetup in the park.\nMix flour and sugar for the cake.\n- [ ] email Carol about the meetup\n',
  'Daily notes/2022-07-15.md': 'Today: meeting at work. Star Wars marathon tonight.\nThey said "hello" to each other.\n',
  'Daily notes/2022-08-01.md': 'Nothing special. The star was bright; wars elsewhere.\n',
  'Recipes/Cake.md': '# Cake\nMix the flour.\nAdd sugar later.\n\n## Baking\nBake at 180 degrees. #recipe/sweet\n',
  'Pets.md': '# Dogs\nThe dog barked.\n\n# Cats\nThe cat slept. A dog walked by.\n',
  'Code.md': 'Some text.\n```js\nconst tag = "#notatag";\n```\nHappyCat in CamelCase.\n',
  'Empty props.md': '---\naliases:\nstatus: ""\n---\nBody with ikea and IKEA.\n',
  'Tasks.md': '- [ ] call the plumber\n- [x] call the bank\n- [/] call mom halfway\n- normal item call\n',
  'Projects/Alpha.md': '---\ntags: work\n---\nProject alpha.\n',
  'Projects/Beta.md': 'Beta has #myjob/work only.\n',
  'Dates.md': 'ISO 2022-01-01 and 1999-12-31 here.\n',
};

const DOCS: QueryDoc[] = Object.entries(NOTES).map(([path, content], i) => ({ path, content, mtime: 1_000 + i, ctime: 10_000 - i }));
const ALL = Object.keys(NOTES).sort();

const find = (q: string, docs: QueryDoc[] = DOCS): string[] => runQuery(q, docs, { limit: 1000 }).hits.map((h) => h.path).sort();
const except = (...p: string[]): string[] => ALL.filter((x) => !p.includes(x));

const W = 'Meetings/Work meeting.md';
const M = 'Meetings/Meetup personal.md';
const D1 = 'Daily notes/2022-07-15.md';
const D2 = 'Daily notes/2022-08-01.md';
const CAKE = 'Recipes/Cake.md';
const PETS = 'Pets.md';
const CODE = 'Code.md';
const EMPTY = 'Empty props.md';
const TASKS = 'Tasks.md';
const ALPHA = 'Projects/Alpha.md';
const BETA = 'Projects/Beta.md';
const DATES = 'Dates.md';

const GOLDEN: [string, string[], string][] = [
  // Search terms (help: "Search terms").
  ['meeting', [W, M, D1], 'a word matches the path ("Meetings/") or the text, as a substring'],
  ['meeting work', [W, D1], 'all words, each anywhere in the note'],
  ['meeting OR work', [W, M, D1, ALPHA, BETA], 'either word'],
  ['meeting work OR meetup personal', [W, M, D1], 'OR binds weaker than the implicit AND'],
  ['meeting (work OR meetup) personal', [M], 'parentheses group'],
  ['meeting -work', [M], 'negation'],
  ['meeting -work -meetup', [], 'several negations'],
  ['meeting -(work meetup)', [W, M, D1], 'negated group: not both'],
  ['"star wars"', [D1], 'quoted phrase'],
  ['star wars', [D1, D2], 'words one by one'],
  ['"they said \\"hello\\" to each other"', [D1], 'escaped quotes in a phrase'],
  ['"park"', [M], 'phrase of one word'],
  ['#notatag', [CODE], 'plain text search also looks into code blocks'],
  // Operators (help: "Search operators").
  ['file:2022', [D1, D2], 'file name'],
  ['file:meeting', [W], 'file name only, not the folder'],
  ['file:(2022 OR cake)', [D1, D2, CAKE], 'sub-query in file:'],
  ['path:"Daily notes/2022-07"', [D1], 'path with a phrase'],
  ['path:meetings', [W, M], 'folder in the path'],
  ['content:"happy cat"', [W], 'content only, phrase'],
  ['content:meeting', [W, D1], 'content: ignores the path'],
  ['match-case:HappyCat', [CODE], 'case-sensitive'],
  ['match-case:happy', [], 'case-sensitive, no lower-case "happy" anywhere'],
  ['ignore-case:ikea', [EMPTY], 'case-insensitive'],
  ['match-case:IKEA', [EMPTY], 'case-sensitive upper case'],
  ['tag:#work', [W, ALPHA], 'tag from the tags property; #myjob/work does not count (help)'],
  ['tag:project', [W], 'parent of a nested tag (project/alpha), # optional'],
  ['tag:#recipe', [CAKE], 'nested tag in the text'],
  ['tag:#notatag', [], 'tag: ignores code blocks (help)'],
  ['-tag:#work', except(W, ALPHA), 'negated tag'],
  ['line:(mix flour)', [M, CAKE], 'both words on one line'],
  ['line:(mix sugar)', [M], 'words on different lines do not count'],
  ['-line:(mix sugar)', except(M), '-line: no line matches (help)'],
  ['block:(flour sugar)', [M, CAKE], 'same paragraph'],
  ['block:(dog cat)', [PETS], 'same block'],
  ['block:(barked slept)', [], 'different blocks'],
  ['section:(dog cat)', [PETS], 'same section (text between two headings)'],
  ['section:(barked slept)', [], 'different sections'],
  ['section:(flour degrees)', [], 'the "## Baking" heading starts a new section'],
  ['task:call', [W, TASKS], 'in a task; "- normal item call" is no task'],
  ['task-todo:call', [W, TASKS], 'uncompleted tasks'],
  ['task-done:call', [TASKS], 'completed tasks ([x] and other marks such as [/])'],
  ['task-done:email', [W], 'completed task'],
  ['task:(email meetup)', [M], 'sub-query within one task'],
  ['task:(call OR email)', [W, M, TASKS], 'OR inside task: (help example)'],
  // Properties (help: "Search properties").
  ['[aliases]', [W, EMPTY], 'property exists (also empty)'],
  ['[aliases:null]', [EMPTY], 'empty property'],
  ['[status:null]', [], 'empty quotes are not null (help)'],
  ['[status:Draft]', [W], 'property value'],
  ['[status:Draft OR Published]', [W, M], 'OR in the value (help example)'],
  ['[tags:work]', [W, ALPHA], 'list values: any element'],
  ['[duration:<5]', [W], 'less than (help example)'],
  ['[duration:>5]', [M], 'greater than (help example)'],
  ['meeting [duration:>5]', [M], 'word and comparison (help example)'],
  ['[date:>2024-01-01]', [W], 'dates compare as dates'],
  // Regular expressions (help: "Use regular expressions").
  ['/\\d{4}-\\d{2}-\\d{2}/', [W, D1, D2, DATES], 'ISO date in path, text or front matter (help example)'],
  ['path:/\\d{4}-\\d{2}-\\d{2}/', [D1, D2], 'regex with an operator (help example)'],
  ['/happy\\s?cat/', [W, CODE], 'regex, case-insensitive by default'],
  ['match-case:/Happy\\s?Cat/', [CODE], 'regex with match-case'],
  ['', [], 'empty search finds nothing'],
];

test(`golden: ${GOLDEN.length} search expressions give the results derived from Obsidian's documentation`, () => {
  assert.ok(GOLDEN.length >= 40);
  const wrong: string[] = [];
  for (const [q, want, why] of GOLDEN) {
    const got = find(q);
    if (JSON.stringify(got) !== JSON.stringify([...want].sort())) wrong.push(`${q} (${why}): got ${JSON.stringify(got)}, want ${JSON.stringify([...want].sort())}`);
  }
  assert.deepEqual(wrong, []);
});

test('parser: structure of typical searches', () => {
  const e = (q: string): string => explainQuery(parseQuery(q).root);
  assert.equal(e('meeting work OR meetup personal'), '((meeting AND work) OR (meetup AND personal))');
  assert.equal(e('meeting -(work meetup)'), '(meeting AND NOT (work AND meetup))');
  assert.equal(e('task:(call OR email)'), 'task:(call OR email)');
  assert.equal(e('[status:Draft OR Published]'), '[status:(Draft OR Published)]');
  assert.equal(e('[duration:<5]'), '[duration:<5]');
  assert.equal(e('[my prop:x]'), '[my prop:x]');
  assert.equal(e('-line:x'), 'NOT line:x');
  assert.equal(e('or OR'), '(or AND OR)', 'lower-case or is a word; a trailing OR too');
  assert.equal(e('a-b'), 'a-b', 'a hyphen inside a word is no negation');
  assert.equal(e('foo:bar'), 'foo:bar', 'unknown operator is text');
  assert.equal(e('/unclosed'), '/unclosed', 'unclosed regex is a word');
  assert.equal(e('[unclosed'), '[unclosed');
  assert.equal(e('task:'), 'task:ANY');
  assert.equal(e('()'), '()', 'an empty group matches nothing');
  assert.equal(e('(a OR)'), '(a AND OR)');
  assert.equal(parseQuery('/a+/').regex, true);
  assert.equal(parseQuery('a').regex, false);
});

test('limits: length, parts, nesting, regexes and invalid regexes raise QueryError', () => {
  const code = (q: string): string => {
    try {
      parseQuery(q);
      return 'ok';
    } catch (e) {
      return e instanceof QueryError ? e.code : 'other';
    }
  };
  assert.equal(code('a'.repeat(QUERY_LIMITS.maxLength + 1)), 'too_long');
  assert.equal(code(Array.from({ length: 200 }, (_, i) => `w${i}`).join(' ')), 'too_complex');
  assert.equal(code(`${'('.repeat(40)}a${')'.repeat(40)}`), 'too_deep');
  assert.equal(code(Array.from({ length: 9 }, () => '/a/').join(' ')), 'too_many_regex');
  assert.equal(code('/(/'), 'bad_regex');
  assert.equal(code(`/${'a'.repeat(QUERY_LIMITS.maxRegexLength + 1)}/`), 'too_long');
  assert.equal(code('[a:(b OR (c OR (d)))]'), 'ok');
});

test('snippets: the matching lines with highlighted ranges; no highlight from negated terms', () => {
  const r = runQuery('cat -dog', [{ path: 'x.md', content: 'line one\nthe cat sat\nno more', mtime: 0, ctime: 0 }], { limit: 10 });
  assert.equal(r.total, 1);
  const s = r.hits[0]?.snippets ?? [];
  assert.deepEqual(s, [{ line: 1, text: 'the cat sat', ranges: [[4, 7]] }]);
  const r2 = runQuery('sat -cat', [{ path: 'x.md', content: 'a cat sat', mtime: 0, ctime: 0 }]);
  assert.equal(r2.total, 0);
  // Path highlight for a file-name match.
  const r3 = runQuery('file:sat', [{ path: 'a/sat.md', content: '', mtime: 0, ctime: 0 }]);
  assert.deepEqual(r3.hits[0]?.pathRanges, [[2, 5]]);
  // A long line is cut around the match.
  const long = `${'x'.repeat(500)} needle ${'y'.repeat(500)}`;
  const r4 = runQuery('needle', [{ path: 'l.md', content: long, mtime: 0, ctime: 0 }]);
  const sn = r4.hits[0]?.snippets[0];
  assert.ok(sn && sn.text.length < 200 && sn.text.startsWith('…'));
  const [a, b] = sn?.ranges[0] ?? [0, 0];
  assert.equal(sn?.text.slice(a, b), 'needle');
});

test('case folding keeps offsets (İ lower-cases to two units elsewhere)', () => {
  const t = 'İstanbul ist schön';
  assert.equal(foldCase(t).length, t.length);
  const r = runQuery('schön', [{ path: 'x.md', content: t, mtime: 0, ctime: 0 }]);
  const s = r.hits[0]?.snippets[0];
  assert.equal(s?.text.slice(s.ranges[0]?.[0], s.ranges[0]?.[1]), 'schön');
});

test('sort orders: name, modified, created, relevance', () => {
  const docs: QueryDoc[] = [
    { path: 'b/Zebra.md', content: 'apfel', mtime: 3, ctime: 1 },
    { path: 'a/apfel 10.md', content: 'apfel apfel apfel', mtime: 1, ctime: 3 },
    { path: 'c/Apfel 9.md', content: 'nichts davon ausser apfel einmal und viel anderer Text '.repeat(40), mtime: 2, ctime: 2 },
  ];
  const order = (sort: Parameters<typeof runQuery>[2] extends infer O ? O extends { sort?: infer S } ? S : never : never): string[] => runQuery('apfel', docs, { sort }).hits.map((h) => h.path);
  assert.deepEqual(order('name-asc'), ['c/Apfel 9.md', 'a/apfel 10.md', 'b/Zebra.md'], 'file name A to Z, numbers in order');
  assert.deepEqual(order('name-desc'), ['b/Zebra.md', 'a/apfel 10.md', 'c/Apfel 9.md']);
  assert.deepEqual(order('mtime-desc'), ['b/Zebra.md', 'c/Apfel 9.md', 'a/apfel 10.md']);
  assert.deepEqual(order('mtime-asc'), ['a/apfel 10.md', 'c/Apfel 9.md', 'b/Zebra.md']);
  assert.deepEqual(order('ctime-desc'), ['a/apfel 10.md', 'c/Apfel 9.md', 'b/Zebra.md']);
  assert.deepEqual(order('ctime-asc'), ['b/Zebra.md', 'c/Apfel 9.md', 'a/apfel 10.md']);
  // Relevance: name match plus three hits beats one hit in a long text.
  assert.equal(order('relevance')[0], 'a/apfel 10.md');
});

test('relevance and totals depend only on the notes passed in (hidden notes leave no trace)', () => {
  const visible: QueryDoc[] = [
    { path: 'a.md', content: 'alpha beta', mtime: 0, ctime: 0 },
    { path: 'b.md', content: 'beta beta', mtime: 0, ctime: 0 },
  ];
  const hidden: QueryDoc[] = Array.from({ length: 50 }, (_, i) => ({ path: `geheim/${i}.md`, content: 'alpha alpha alpha', mtime: 0, ctime: 0 }));
  const a = runQuery('alpha OR beta', visible, { sort: 'relevance' });
  const again = runQuery('alpha OR beta', visible, { sort: 'relevance' });
  assert.deepEqual(a, again);
  const withHidden = runQuery('alpha OR beta', [...visible, ...hidden], { sort: 'relevance' });
  assert.notDeepEqual(a.hits.map((h) => h.score), withHidden.hits.filter((h) => !h.path.startsWith('geheim/')).map((h) => h.score), 'the scores would differ if hidden notes were counted');
  assert.equal(a.total, 2);
});

test('limit cuts the hits, total counts all; a check callback can stop a long query', () => {
  const docs: QueryDoc[] = Array.from({ length: 300 }, (_, i) => ({ path: `n${i}.md`, content: 'wort', mtime: 0, ctime: 0 }));
  const r = runQuery('wort', docs, { limit: 10 });
  assert.equal(r.hits.length, 10);
  assert.equal(r.total, 300);
  let calls = 0;
  assert.throws(() => runQuery('wort', docs, { check: () => { if (++calls > 2) throw new QueryError('timeout', 't'); } }), (e: unknown) => e instanceof QueryError && e.code === 'timeout');
});

test('fuzzy: typo tolerance by word length, prefixes, ranking with the file name', () => {
  assert.equal(boundedDistance('notiz', 'notzi', 1), 1, 'swap of neighbours is one typo');
  assert.equal(boundedDistance('kalender', 'kallender', 2), 1);
  assert.equal(boundedDistance('abc', 'xyz', 1), 2);
  assert.ok(fuzzyScore('einkf', 'Einkaufsliste') > 0, 'characters in order');
  assert.ok(fuzzyScore('einkuaf', 'Einkauf') > 0, 'a typo still finds the note');
  assert.equal(fuzzyScore('xyzq', 'Einkauf'), -1);
  assert.ok(fuzzyScore('Einkauf', 'Einkauf') > fuzzyScore('Einkauf', 'Einkaufsliste'));
  const docs = [
    { path: 'Rezepte/Apfelkuchen.md', content: 'Teig mit Äpfeln und Zimt.' },
    { path: 'Garten.md', content: 'Der Apfelbaum trägt. Kuchen backen später.' },
    { path: 'Sonstiges.md', content: 'Nichts.' },
  ];
  const hits = fuzzySearch(docs, 'apfelkuchn');
  assert.equal(hits[0]?.path, 'Rezepte/Apfelkuchen.md', 'one typo, name weighs more');
  assert.deepEqual(fuzzySearch(docs, 'zimt teig').map((h) => h.path), ['Rezepte/Apfelkuchen.md']);
  assert.deepEqual(fuzzySearch(docs, 'kuch').map((h) => h.path).sort(), ['Garten.md'].sort(), 'prefix of a body word; "Apfelkuchen" is one word');
  assert.deepEqual(fuzzySearch(docs, 'qqq'), []);
  const s = fuzzySearch(docs, 'zimt')[0]?.snippet;
  assert.equal(s?.text.slice(s.ranges[0]?.[0], s.ranges[0]?.[1]), 'Zimt');
});

test('review 6.4: units nest at most three deep; frequent words stay correct beyond the position cap', () => {
  assert.throws(() => parseQuery('line:(block:(section:(line:x)))'), (e: unknown) => e instanceof QueryError && e.code === 'too_deep');
  assert.doesNotThrow(() => parseQuery('section:(block:(line:x))'));
  // 30,000 lines with "a", one line with "a b": the word "a" exceeds the cap of kept positions.
  const content = `${'a\n'.repeat(30_000)}a b\n${'a\n'.repeat(10)}`;
  const doc: QueryDoc = { path: 'gross.md', content, mtime: 0, ctime: 0 };
  assert.equal(runQuery('line:(a b)', [doc]).total, 1);
  assert.equal(runQuery('line:(b a)', [doc]).total, 1);
  assert.equal(runQuery('line:(a c)', [doc]).total, 0);
  const s = runQuery('line:(a b)', [doc]).hits[0]?.snippets[0];
  assert.equal(s?.line, 30_000);
});
