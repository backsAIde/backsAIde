import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Budget, LimitError, docsFromTexts, makeHost, parseBase, runBase, toCsv, toMarkdown, type BaseResult, type Cell } from '../src/index.js';

/**
 * Golden tests of Bases (6.7). Every base below comes from an example of the Obsidian help (obsidianmd/obsidian-help,
 * en/Bases/*.md and en/Bases/Formulas.md, fetched 19.11.2026); the source section is named per case. The expected rows
 * are derived by hand from what the help says the example does, on the small vault below, not from this engine's output.
 * A run against a real Obsidian was not possible here (owner step, docs/versionen/6.7.0.md). Where the help leaves a
 * detail open, the comment says "inferred".
 */

const at = (y: number, m: number, d: number, h = 10): number => new Date(y, m - 1, d, h, 0, 0).getTime();
const NOW = at(2024, 1, 8, 12);
const OLD = at(2023, 12, 1);

const NOTES: { path: string; content: string; mtime?: number }[] = [
  { path: 'Books/Dune.md', content: '---\ntags: [book]\nauthor: "[[Frank Herbert]]"\npages: 412\nstatus: reading\nprice: 9.99\nage: 3\nfinished_date: 2024-05-01\nrating: 5\n---\nSee [[Textbook]].\n' },
  { path: 'Books/Neuromancer.md', content: '---\ntags:\n  - book\n  - scifi\nauthor: "[[William Gibson]]"\npages: 271\nstatus: done\nprice: 12.5\nage: 2\nfinished_date: 2023-11-12\nrating: 4\n---\nCyberpunk.\n' },
  { path: 'Books/Emma.md', content: '---\ntags: [book]\nstatus: to-read\npages: 474\nprice: 3\nage: 10\n---\n' },
  { path: 'Articles/Bases intro.md', content: '---\ntags: [article]\nstatus: dropped\n---\nRead [[Textbook]].\n' },
  { path: 'Required Reading/Textbook.md', content: '---\ntags: [book]\nstatus: done\nprice: 50\nage: 5\n---\n' },
  { path: 'Required Reading/Paper.md', content: 'A paper. #tag\n' },
  { path: 'Tasks/Write report.md', content: '---\ntags: [task]\nstatus: active\npriority: 1\ndue_date: 2024-01-10\ndone: false\nimpact: 3\nurgency: 2\neffort: 1\n---\n', mtime: at(2024, 1, 7) },
  { path: 'Tasks/Call bank.md', content: '---\ntags: [task]\nstatus: Done\npriority: 2\ndue_date: 2024-01-05\ndone: true\nimpact: 2\nurgency: 2\neffort: 4\n---\n' },
  { path: 'Tasks/Plan trip.md', content: '---\ntags: [task/travel]\nstatus: active\npriority: 3\ndue_date: 2024-01-03\n---\n' },
  { path: 'Daily Notes/2024-01-01.md', content: 'Monday.\n', mtime: at(2024, 1, 1) },
  { path: 'Daily Notes/2024-01-02.md', content: 'Tuesday.\n', mtime: at(2024, 1, 2) },
  { path: 'Daily Notes/notes about days.md', content: 'Not a date.\n' },
  { path: 'People/Frank Herbert.md', content: '---\nborn: 1920\n---\nWrote [[Dune]].\n' },
  { path: 'People/Ada.md', content: '---\nfirst_name: Ada\nlast_name: Lovelace\n---\n' },
  { path: 'Projects/Website.md', content: '---\nstatus: In progress\ntasks:\n  - "[[Design]]"\n  - "[[Build]]"\nstart_date: 2024-01-01\n---\n' },
  { path: 'Projects/Design.md', content: '---\nhours: 5\nstatus: Done\nproject: "[[Website]]"\n---\n' },
  { path: 'Projects/Build.md', content: '---\nhours: 8\nstatus: Planned\nproject: "[[Website]]"\n---\n' },
  { path: 'Projects/Ideas.md', content: 'Later.\n' },
  { path: 'Products/Widget.md', content: '---\nprice: 20\nquantity: 3\n---\n' },
  { path: 'Examples/Sample.md', content: '---\ntags: [example]\n---\n' },
  { path: 'Bases/Books.base', content: 'views:\n  - type: table\n    name: Table\n' },
  { path: 'Attachments/cover.png', content: 'PNG' },
];

const DOCS = docsFromTexts(NOTES.map((n) => ({ ...n, ctime: OLD, mtime: n.mtime ?? OLD })));
const MD = NOTES.filter((n) => n.path.endsWith('.md')).map((n) => n.path);

function run(yaml: string, opts: { view?: string | number; thisPath?: string } = {}): BaseResult {
  return runBase(parseBase(yaml), makeHost(DOCS, { now: NOW, thisPath: opts.thisPath ?? null }), opts.view !== undefined ? { view: opts.view } : {});
}
const paths = (r: BaseResult): string[] => r.rows.map((x) => x.path);
const sorted = (r: BaseResult): string[] => paths(r).sort();
const col = (r: BaseResult, id: string): Record<string, string> => {
  const i = r.columns.findIndex((c) => c.id === id);
  return Object.fromEntries(r.rows.map((x) => [x.path, (x.cells[i] as Cell).text]));
};

// 1. Bases syntax, "Example" (the full example file).
const SYNTAX_EXAMPLE = `filters:
  or:
    - file.hasTag("tag")
    - and:
        - file.hasTag("book")
        - file.hasLink("Textbook")
    - not:
        - file.hasTag("book")
        - file.inFolder("Required Reading")
formulas:
  kosten: 'if(price, "ca. " + price.round(1) + " Euro")'
  seiten_pro_jahr: "(pages / age).toFixed(1)"
properties:
  status:
    displayName: Status
  formula.kosten:
    displayName: "Kosten"
  file.ext:
    displayName: Extension
summaries:
  customAverage: 'values.mean().round(3)'
views:
  - type: table
    name: "My table"
    limit: 10
    groupBy:
      property: note.age
      direction: DESC
    filters:
      and:
        - 'status != "done"'
        - or:
            - "formula.seiten_pro_jahr > 100"
            - "price > 2.1"
    order:
      - file.name
      - file.ext
      - note.age
      - formula.seiten_pro_jahr
      - formula.kosten
    summaries:
      formula.seiten_pro_jahr: Average
`;

test('1 syntax example: global or/and/not, view filters, group by age DESC, display names', () => {
  const r = run(SYNTAX_EXAMPLE);
  // Global: Paper (#tag), Dune (book linking Textbook), every file that is neither a book nor in Required Reading.
  // View: status is not "done" and (pages per year > 100 or price > 2.1): only Dune (137 pages a year) and Widget (price 20).
  assert.deepEqual(sorted(r), ['Books/Dune.md', 'Products/Widget.md']);
  assert.deepEqual(r.columns.map((c) => c.label), ['file name', 'Extension', 'age', 'seiten_pro_jahr', 'Kosten']);
  // Groups by age, descending; a row without age goes to the group without value (shown last: inferred).
  assert.deepEqual(r.groups?.map((g) => [g.value, g.rows.map((i) => r.rows[i]?.path)]), [['3', ['Books/Dune.md']], [null, ['Products/Widget.md']]]);
  assert.equal(col(r, 'formula.kosten')['Books/Dune.md'], 'ca. 10 Euro');
  assert.equal(col(r, 'formula.seiten_pro_jahr')['Books/Dune.md'], '137.3');
});

test('2 syntax "Filters", simple filter: and with file.hasTag("tag")', () => {
  assert.deepEqual(sorted(run('filters:\n  and:\n    - file.hasTag("tag")\n')), ['Required Reading/Paper.md']);
});

test('3 syntax "Filters", complex filter without view filters', () => {
  const r = run('filters:\n  or:\n    - file.hasTag("tag")\n    - and:\n        - file.hasTag("book")\n        - file.hasLink("Textbook")\n    - not:\n        - file.hasTag("book")\n        - file.inFolder("Required Reading")\n');
  const books = ['Books/Dune.md', 'Books/Neuromancer.md', 'Books/Emma.md', 'Required Reading/Textbook.md'];
  const expected = NOTES.map((n) => n.path).filter((p) => !books.includes(p) && !p.startsWith('Required Reading/')).concat(['Books/Dune.md', 'Required Reading/Paper.md']).sort();
  assert.deepEqual(sorted(r), expected);
});

test('4 syntax "Formulas": if() with a number method and text (own example)', () => {
  const r = run('filters: file.hasTag("book")\nformulas:\n  netto: \'if(price, (price / 1.07).toFixed(2) + " ohne MwSt.")\'\nviews:\n  - type: table\n    order: [file.name, formula.netto]\n');
  assert.deepEqual(col(r, 'formula.netto'), { 'Books/Dune.md': '9.34 ohne MwSt.', 'Books/Emma.md': '2.80 ohne MwSt.', 'Books/Neuromancer.md': '11.68 ohne MwSt.', 'Required Reading/Textbook.md': '46.73 ohne MwSt.' });
});

test('5 syntax "Formulas": arithmetic of two properties with toFixed() (own example)', () => {
  const r = run('filters: file.hasTag("book")\nformulas:\n  je_seite: "(price * 100 / pages).toFixed(1)"\nviews:\n  - type: table\n    order: [formula.je_seite]\n');
  // Cent per page; the Textbook has no page count: no value (inferred).
  assert.deepEqual(col(r, 'formula.je_seite'), { 'Books/Dune.md': '2.4', 'Books/Emma.md': '0.6', 'Books/Neuromancer.md': '4.6', 'Required Reading/Textbook.md': '' });
});

test('6 syntax "Properties": display names used as column headers, not in filters', () => {
  const r = run('properties:\n  status:\n    displayName: Status\n  file.ext:\n    displayName: Extension\nfilters: \'status == "done"\'\nviews:\n  - type: table\n    order: [file.name, status, file.ext]\n');
  assert.deepEqual(r.columns.map((c) => c.label), ['file name', 'Status', 'Extension']);
  assert.deepEqual(sorted(r), ['Books/Neuromancer.md', 'Required Reading/Textbook.md']);
});

test('7 syntax "Summaries": customAverage = values.mean().round(3)', () => {
  const r = run('filters: file.hasTag("book")\nsummaries:\n  customAverage: \'values.mean().round(3)\'\nviews:\n  - type: table\n    order: [file.name, pages]\n    summaries:\n      pages: customAverage\n');
  // (412 + 271 + 474) / 3 = 385.666…; Textbook has no pages.
  assert.equal(r.summaries?.[1]?.text, '385.667');
});

test('8 syntax "Views": kanban with groupOrder shows only the listed groups in that order', () => {
  const r = run('filters: file.inFolder("Projects")\nviews:\n  - type: kanban\n    name: Projects\n    groupBy:\n      property: note.status\n      direction: ASC\n    groupOrder:\n      - Planned\n      - In progress\n      - Done\n');
  assert.deepEqual(r.groups?.map((g) => [g.value, g.rows.map((i) => r.rows[i]?.path)]), [['Planned', ['Projects/Build.md']], ['In progress', ['Projects/Website.md']], ['Done', ['Projects/Design.md']]]);
});

test('9 syntax "Views": null in groupOrder includes files without the property', () => {
  const r = run('filters: file.inFolder("Projects")\nviews:\n  - type: kanban\n    groupBy:\n      property: note.status\n    groupOrder:\n      - Planned\n      - null\n');
  assert.deepEqual(r.groups?.map((g) => [g.value, g.rows.map((i) => r.rows[i]?.path)]), [['Planned', ['Projects/Build.md']], [null, ['Projects/Ideas.md']]]);
});

test('10 syntax "File properties": file.ext == "md" is true for Markdown files only', () => {
  assert.deepEqual(sorted(run("filters: 'file.ext == \"md\"'\n")), [...MD].sort());
});

test('11 syntax "this": in the main area this is the base file (this.file.folder)', () => {
  const r = run('filters: file.inFolder(this.file.folder)\n', { thisPath: 'Bases/Books.base' });
  assert.deepEqual(sorted(r), ['Bases/Books.base']);
});

test('12 syntax "this": embedded, file.hasLink(this.file) lists the backlinks of the embedding note', () => {
  assert.deepEqual(sorted(run('filters: file.hasLink(this.file)\n', { thisPath: 'Books/Dune.md' })), ['People/Frank Herbert.md']);
});

test('13 syntax "Date arithmetic": file.mtime > now() - "1 week"', () => {
  // now 2024-01-08 12:00; a week earlier is 2024-01-01 12:00.
  assert.deepEqual(sorted(run('filters: \'file.mtime > now() - "1 week"\'\n')), ['Daily Notes/2024-01-02.md', 'Tasks/Write report.md']);
});

test('14 syntax "Date arithmetic": date("2024-12-01") + "1M" + "4h" + "3m" is 2025-01-01 04:03:00', () => {
  const r = run('filters: \'file.name == "Ada.md"\'\nformulas:\n  d: \'date("2024-12-01") + "1M" + "4h" + "3m"\'\n  f: \'(date("2024-12-01") + "1M" + "4h" + "3m").format("YYYY-MM-DD HH:mm:ss")\'\nviews:\n  - type: table\n    order: [formula.f]\n');
  assert.equal(col(r, 'formula.f')['People/Ada.md'], '2025-01-01 04:03:00');
});

test('15 formulas "Look up a value": project.asFile().properties.status', () => {
  const r = run('filters: file.hasProperty("project")\nformulas:\n  ps: project.asFile().properties.status\nviews:\n  - type: table\n    order: [formula.ps]\n');
  assert.deepEqual(col(r, 'formula.ps'), { 'Projects/Build.md': 'In progress', 'Projects/Design.md': 'In progress' });
});

test('16 formulas "Roll up values": tasks.map(…hours).reduce(acc + value, 0)', () => {
  const r = run('filters: file.hasProperty("tasks")\nformulas:\n  hours: tasks.map(value.asFile().properties.hours).reduce(acc + value, 0)\nviews:\n  - type: table\n    order: [formula.hours]\n');
  assert.deepEqual(col(r, 'formula.hours'), { 'Projects/Website.md': '13' });
});

test('17 formulas "Roll up values": count linked notes whose status is not Done', () => {
  const r = run('filters: file.hasProperty("tasks")\nformulas:\n  open: tasks.filter(value.asFile().properties.status != "Done").length\nviews:\n  - type: table\n    order: [formula.open]\n');
  assert.deepEqual(col(r, 'formula.open'), { 'Projects/Website.md': '1' });
});

test('18 formulas "Roll up values": statuses of linked notes without duplicates', () => {
  const r = run('filters: file.hasProperty("tasks")\nformulas:\n  s: tasks.map(value.asFile().properties.status).unique()\nviews:\n  - type: table\n    order: [formula.s]\n');
  assert.deepEqual(col(r, 'formula.s'), { 'Projects/Website.md': 'Done, Planned' });
});

test('19 formulas "Roll up values from notes that link here": file.backlinks…reduce', () => {
  const r = run('filters: \'file.name == "Website.md"\'\nformulas:\n  h: file.backlinks.map(value.asFile().properties.hours).reduce(acc + value, 0)\nviews:\n  - type: table\n    order: [formula.h]\n');
  assert.deepEqual(col(r, 'formula.h'), { 'Projects/Website.md': '13' });
});

test('20 formulas: a date plus a duration (own example)', () => {
  const r = run('filters: file.hasProperty("start_date")\nformulas:\n  abnahme: start_date + "10d"\nviews:\n  - type: table\n    order: [formula.abnahme]\n');
  assert.deepEqual(col(r, 'formula.abnahme'), { 'Projects/Website.md': '2024-01-11' });
});

test('21 formulas: a date compared with now() and a text condition (own example)', () => {
  const r = run('filters: file.inFolder("Tasks")\nformulas:\n  hinweis: \'if(status == "Done", "erledigt", if(due_date < now(), "verpasst", "kommt noch"))\'\nviews:\n  - type: table\n    order: [formula.hinweis]\n');
  assert.deepEqual(col(r, 'formula.hinweis'), { 'Tasks/Call bank.md': 'erledigt', 'Tasks/Plan trip.md': 'verpasst', 'Tasks/Write report.md': 'kommt noch' });
});

test('22 formulas: a number as text with a unit (own example)', () => {
  const r = run('filters: file.inFolder("Products")\nformulas:\n  gesamt: \'(price * quantity).toFixed(2) + " EUR"\'\nviews:\n  - type: table\n    order: [formula.gesamt]\n');
  assert.deepEqual(col(r, 'formula.gesamt'), { 'Products/Widget.md': '60.00 EUR' });
});

test('23 formulas "Count list items": tasks.length', () => {
  const r = run('filters: file.hasProperty("tasks")\nformulas:\n  n: tasks.length\nviews:\n  - type: table\n    order: [formula.n]\n');
  assert.deepEqual(col(r, 'formula.n'), { 'Projects/Website.md': '2' });
});

test('24 formulas: arithmetic of three properties (own example)', () => {
  const r = run('filters: file.inFolder("Tasks")\nformulas:\n  gewicht: impact + urgency * 2 - effort\nviews:\n  - type: table\n    order: [formula.gewicht]\n');
  // Plan trip has none of the three: no value (inferred: arithmetic with a missing property gives no value).
  assert.deepEqual(col(r, 'formula.gewicht'), { 'Tasks/Call bank.md': '2', 'Tasks/Plan trip.md': '', 'Tasks/Write report.md': '6' });
});

test('25 formulas "Combine text fields": first_name + " " + last_name', () => {
  const r = run('filters: file.hasProperty("first_name")\nformulas:\n  full: \'first_name + " " + last_name\'\nviews:\n  - type: table\n    order: [formula.full]\n');
  assert.deepEqual(col(r, 'formula.full'), { 'People/Ada.md': 'Ada Lovelace' });
});

test('26 formulas "Reference other formulas": formula.price_per_unit * 1.1', () => {
  const r = run('filters: file.inFolder("Products")\nformulas:\n  price_per_unit: price / quantity\n  with_tax: formula.price_per_unit * 1.1\nviews:\n  - type: table\n    order: [formula.with_tax]\n');
  assert.equal(Number(col(r, 'formula.with_tax')['Products/Widget.md']).toFixed(4), (20 / 3 * 1.1).toFixed(4));
});

test('27 table view "Built-in summaries" for numbers, dates, checkboxes and any type', () => {
  const r = run('filters: file.hasTag("book")\nviews:\n  - type: table\n    order: [file.name, pages, finished_date, status, rating]\n    summaries:\n      pages: Sum\n      finished_date: Earliest\n      status: Unique\n      rating: Average\n');
  assert.deepEqual(r.summaries?.map((c) => c?.text ?? null), [null, '1157', '2023-11-12', '3', '4.5']);
  const t = run('filters: file.inFolder("Tasks")\nviews:\n  - type: table\n    order: [done, priority, due_date, status]\n    summaries:\n      done: Checked\n      priority: Median\n      due_date: Range\n      status: Empty\n');
  // Books: reading, done, to-read, done: 3 distinct statuses. Checked counts true values; Range of dates is a duration (2024-01-03 … 2024-01-10 = 7 days); no status is empty.
  assert.deepEqual(t.summaries?.map((c) => c?.text ?? null), ['1', '2', '1w', '0']);
  const u = run('filters: file.inFolder("Tasks")\nviews:\n  - type: table\n    order: [done, priority]\n    summaries:\n      done: Unchecked\n      priority: Range\n');
  // Unchecked: false and missing checkboxes count as off (inferred).
  assert.deepEqual(u.summaries?.map((c) => c?.text ?? null), ['2', '2']);
});

test('28 table view: summaries of grouped results are given per group', () => {
  const r = run('filters: file.hasTag("book")\nviews:\n  - type: table\n    groupBy:\n      property: status\n    order: [file.name, pages]\n    summaries:\n      pages: Max\n');
  const byGroup = Object.fromEntries((r.groups ?? []).map((g) => [g.value, g.summaries?.[1]?.text ?? null]));
  assert.deepEqual(byGroup, { done: '271', reading: '412', 'to-read': '474' });
});

test('29 views "Sort" (several keys) and "Limit results"', () => {
  const r = run('filters: file.hasTag("book")\nviews:\n  - type: table\n    sort:\n      - property: pages\n        direction: DESC\n    limit: 2\n');
  assert.deepEqual(paths(r), ['Books/Emma.md', 'Books/Dune.md']);
  assert.equal(r.total, 4);
  const two = run('filters: file.inFolder("Tasks")\nviews:\n  - type: table\n    sort:\n      - property: status\n        direction: ASC\n      - property: priority\n        direction: DESC\n');
  assert.deepEqual(paths(two), ['Tasks/Plan trip.md', 'Tasks/Write report.md', 'Tasks/Call bank.md']);
});

test('30 Functions page examples evaluate as documented', () => {
  const f: Record<string, string> = {
    a: '"a:b:c:d".replace(/:/, "-")',
    b: '"a:b:c:d".replace(/:/g, "-")',
    c: '"John Smith".replace(/(\\w+) (\\w+)/, "$2, $1")',
    d: '[1,2,3,4].filter(value > 2)',
    e: '[1,2,3,4].map(value + 1)',
    f: '[1,2,3].reduce(acc + value, 0)',
    g: '"a,b,c,d".split(",", 3)',
    h: '"a,b,c,d".split(/,/, 3)',
    i: '(2.5).round()',
    j: '(2.3333).round(2)',
    k: '/abc/.matches("abcde")',
    l: '"hello world".title()',
    m: '[1,[2,3]].flat()',
    n: '"hello".slice(1, 4)',
    o: '(3.14159).toFixed(2)',
    p: '[3, 1, 2].sort()',
    q: '["c", "a", "b"].sort()',
    r: '[1,2,2,3].unique()',
    s: '"hello".containsAny("x", "y", "e")',
    t: '"123".repeat(2)',
    u: '(-5).abs()',
    v: '(2.1).ceil()',
    w: '(2.9).floor()',
    x: 'number("3.4")',
    y: '"example".isType("string") && true.isType("boolean")',
    z: '(123).toString()',
    aa: 'list("value")',
    ab: '"hello".reverse()',
    ac: '[1,2,3].containsAll(2,3)',
    ad: '[1,2,3,4].slice(1,3)',
    ae: 'now().date().format("YYYY-MM-DD HH:mm:ss")',
    af: 'file.properties.isEmpty()',
    ag: '[1,2,3].join(",")',
  };
  const yaml = `filters: 'file.name == "Ideas.md"'\nformulas:\n${Object.entries(f).map(([k, v]) => `  ${k}: '${v.replace(/'/g, "''")}'`).join('\n')}\nviews:\n  - type: table\n    order: [${Object.keys(f).map((k) => `formula.${k}`).join(', ')}]\n`;
  const r = run(yaml);
  const got = Object.fromEntries(r.columns.map((c, i) => [c.id.slice(8), r.rows[0]?.cells[i]?.text]));
  assert.deepEqual(got, {
    a: 'a-b:c:d', b: 'a-b-c-d', c: 'Smith, John', d: '3, 4', e: '2, 3, 4, 5', f: '6', g: 'a, b, c', h: 'a, b, c', i: '3', j: '2.33', k: 'true',
    l: 'Hello World', m: '1, 2, 3', n: 'ell', o: '3.14', p: '1, 2, 3', q: 'a, b, c', r: '1, 2, 3', s: 'true', t: '123123', u: '5', v: '3', w: '2', x: '3.4',
    y: 'true', z: '123', aa: 'value', ab: 'olleh', ac: 'true', ad: '2, 3', ae: '2024-01-08 00:00:00', af: 'true', ag: '1,2,3',
  });
});

test('31 daily notes: regex on file.basename and date(file.basename).format("dddd")', () => {
  const r = run("filters:\n  and:\n    - file.inFolder(\"Daily Notes\")\n    - '/^\\d{4}-\\d{2}-\\d{2}$/.matches(file.basename)'\nformulas:\n  day: 'date(file.basename).format(\"dddd\")'\nviews:\n  - type: table\n    order: [formula.day]\n");
  assert.deepEqual(col(r, 'formula.day'), { 'Daily Notes/2024-01-01.md': 'Monday', 'Daily Notes/2024-01-02.md': 'Tuesday' });
});

test('32 create a base, "Embed a base as a code block": hasTag("example")', () => {
  assert.deepEqual(sorted(run('filters:\n  and:\n    - file.hasTag("example")\nviews:\n  - type: table\n    name: Table\n')), ['Examples/Sample.md']);
});

test('33 syntax "Files and links": author == this and authors.contains(this)', () => {
  assert.deepEqual(sorted(run('filters: author == this\n', { thisPath: 'People/Frank Herbert.md' })), ['Books/Dune.md']);
  assert.deepEqual(sorted(run('filters: list(author).contains(this)\n', { thisPath: 'People/Frank Herbert.md' })), ['Books/Dune.md']);
});

test('34 functions hasTag includes nested tags; durations need a field', () => {
  assert.deepEqual(sorted(run('filters: file.hasTag("task")\n')), ['Tasks/Call bank.md', 'Tasks/Plan trip.md', 'Tasks/Write report.md']);
  const r = run('filters: file.inFolder("Tasks")\nformulas:\n  days: (date(due_date) - today()).days\nviews:\n  - type: table\n    order: [formula.days]\n');
  assert.deepEqual(col(r, 'formula.days'), { 'Tasks/Call bank.md': '-3', 'Tasks/Plan trip.md': '-5', 'Tasks/Write report.md': '2' });
});

test('views and errors: view by name, formula cycles stay in their cell, unknown view', () => {
  const r = run('formulas:\n  a: formula.b + 1\n  b: formula.a + 1\nviews:\n  - type: table\n    name: One\n  - type: list\n    name: Two\n    filters: \'file.name == "Ada.md"\'\n    order: [formula.a]\n', { view: 'Two' });
  assert.equal(r.view.name, 'Two');
  assert.equal(r.rows[0]?.cells[0]?.t, 'error');
  assert.match(r.rows[0]?.cells[0]?.text ?? '', /refers to itself/);
  assert.throws(() => run('views:\n  - type: table\n    name: One\n', { view: 'Nope' }), /no view/);
});

test('limits: a runaway formula stops with LimitError, a long text is an error in its cell', () => {
  const spec = parseBase('formulas:\n  big: \'"x".repeat(2000000)\'\n  loop: \'[1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map(value))))\'\nviews:\n  - type: table\n    order: [formula.big, formula.loop]\n');
  const r = runBase(spec, makeHost(DOCS.slice(0, 1), { now: NOW }), {});
  assert.equal(r.rows[0]?.cells[0]?.t, 'error');
  assert.throws(() => runBase(spec, makeHost(DOCS, { now: NOW }), { budget: new Budget({ timeMs: 10_000, steps: 5000, memory: 1e9, maxText: 1e6, maxList: 1e5 }) }), LimitError);
});

test('catastrophic regular expression runs in linear time', () => {
  const docs = docsFromTexts([{ path: 'A.md', content: `---\nt: "${'a'.repeat(5000)}b"\n---\n` }]);
  const t0 = Date.now();
  const r = runBase(parseBase("formulas:\n  m: '/^(a+)+$/.matches(t)'\nviews:\n  - type: table\n    order: [formula.m]\n"), makeHost(docs, { now: NOW }), {});
  assert.equal(r.rows[0]?.cells[0]?.text, 'false');
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
});

test('CSV escapes quotes and spreadsheet formulas; Markdown escapes pipes', () => {
  const docs = docsFromTexts([{ path: 'A.md', content: '---\nx: "=HYPERLINK(1)"\ny: \'a "b", c\'\nz: "p|q"\n---\n' }]);
  const r = runBase(parseBase('views:\n  - type: table\n    order: [x, y, z]\n'), makeHost(docs, { now: NOW }), {});
  assert.equal(toCsv(r), `x,y,z\r\n'=HYPERLINK(1),"a ""b"", c",p|q\r\n`);
  assert.match(toMarkdown(r), /p\\\|q/);
});

test('R67-3: a list of many references to one big text is cut in its cell, joining it is refused', () => {
  const r = runBase(parseBase("formulas:\n  big: '\"z\".repeat(1000000)'\n  l: '\"a\".repeat(1000).split(\"\").map(formula.big)'\n  j: 'formula.l.join(\"\")'\nviews:\n  - type: table\n    order: [formula.l, formula.j]\n"), makeHost(DOCS.slice(0, 1), { now: NOW }), {});
  assert.ok((r.rows[0]?.cells[0]?.text.length ?? 0) <= 100_000);
  assert.equal(r.rows[0]?.cells[1]?.t, 'error');
});
