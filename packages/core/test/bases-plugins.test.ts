import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DqlError, docsFromTexts, inlineFields, makeHost, moveCard, parseBoard, parseDql, parseFrontMatter, parseTasksQuery, runDql, runTasksQuery, setNoteProperty, tasksOf, toggleTask, TasksQueryError } from '../src/index.js';

/**
 * 6.7: property edits, the Tasks plugin subset, the Dataview (DQL) subset and Markdown Kanban boards. Expected values
 * follow the plugins' documentation (Tasks: publish.obsidian.md/tasks; Dataview: blacksmithgu.github.io/obsidian-dataview;
 * Kanban: github.com/mgmeyers/obsidian-kanban), derived by hand.
 */

const NOW = new Date(2024, 0, 8, 12).getTime();

test('setNoteProperty changes only the lines of that property', () => {
  const text = '---\ntitle: A\ntags:\n  - x\n  - y\nstatus: draft # note\n---\nBody\n';
  assert.equal(setNoteProperty(text, 'status', 'done'), '---\ntitle: A\ntags:\n  - x\n  - y\nstatus: done\n---\nBody\n');
  assert.equal(setNoteProperty(text, 'tags', ['z']), '---\ntitle: A\ntags:\n  - z\nstatus: draft # note\n---\nBody\n');
  assert.equal(setNoteProperty(text, 'new key', 3), '---\ntitle: A\ntags:\n  - x\n  - y\nstatus: draft # note\n"new key": 3\n---\nBody\n');
  assert.equal(setNoteProperty(text, 'title', undefined), '---\ntags:\n  - x\n  - y\nstatus: draft # note\n---\nBody\n');
  assert.equal(setNoteProperty('Body\n', 'done', true), '---\ndone: true\n---\nBody\n');
  assert.equal(setNoteProperty('---\r\ntitle: a\r\n---\r\nB', 'title', 'yes'), '---\r\ntitle: "yes"\r\n---\r\nB');
  // Values that YAML would read as something else are quoted; line breaks cannot start a new key.
  const evil = setNoteProperty(text, 'status', 'x\nadmin: true') ?? '';
  assert.equal(parseFrontMatter(evil).properties.admin, undefined);
  assert.equal(setNoteProperty('---\n: broken\n  - [\n---\n', 'a', 1), null);
  assert.equal(setNoteProperty(text, 'bad:key', 1), null);
});

test('toggleTask checks only the expected line and keeps the Tasks done date', () => {
  const text = '# T\n- [ ] Pay rent 📅 2024-01-10\n- [ ] plain\n';
  const on = toggleTask(text, 1, '- [ ] Pay rent 📅 2024-01-10', true, new Date(NOW)) ?? '';
  assert.equal(on, '# T\n- [x] Pay rent 📅 2024-01-10 ✅ 2024-01-08\n- [ ] plain\n');
  assert.equal(toggleTask(on, 1, '- [x] Pay rent 📅 2024-01-10 ✅ 2024-01-08', false), text);
  assert.equal(toggleTask(text, 2, '- [ ] plain', true), '# T\n- [ ] Pay rent 📅 2024-01-10\n- [x] plain\n');
  assert.equal(toggleTask(text, 2, '- [ ] other', true), null);
});

const TASK_NOTES = [
  { path: 'Work/Plan.md', content: '- [ ] Write report 📅 2024-01-10 ⏫ #work\n- [x] Call bank 📅 2024-01-05 ✅ 2024-01-05\n- [ ] Book trip ⏳ 2024-01-07 🔁 every week\n' },
  { path: 'Home.md', content: '- [ ] Fix sink 📅 2024-01-03 🔽\n- [ ] Read [due:: 2024-01-08]\n- [ ] Someday\n' },
];

test('tasks: fields, filters, sort, group and limit as the Tasks plugin documents them', () => {
  const items = tasksOf(docsFromTexts(TASK_NOTES, { tasks: true }));
  const fix = items.find((t) => t.description.startsWith('Fix'));
  assert.equal(fix?.due, '2024-01-03');
  assert.equal(fix?.priority, 1);
  assert.equal(items.find((t) => t.description.startsWith('Book'))?.recurrence, 'every week');
  assert.equal(items.find((t) => t.description === 'Read')?.due, '2024-01-08');
  const q = (s: string): string[][] => runTasksQuery(parseTasksQuery(s, NOW), items).groups.map((g) => [g.name, ...g.tasks.map((t) => t.description)]);
  assert.deepEqual(q('not done\ndue before today'), [['', 'Fix sink 🔽'.replace(' 🔽', '')]]);
  assert.deepEqual(q('not done\nhas due date\nsort by due'), [['', 'Fix sink', 'Read', 'Write report #work']]);
  assert.deepEqual(q('done'), [['', 'Call bank']]);
  assert.deepEqual(q('no due date\nnot done'), [['', 'Someday', 'Book trip']]);
  assert.deepEqual(q('is recurring'), [['', 'Book trip']]);
  assert.deepEqual(q('priority is high'), [['', 'Write report #work']]);
  assert.deepEqual(q('tag includes #work'), [['', 'Write report #work']]);
  assert.deepEqual(q('path includes home\nnot done\nlimit 1'), [['', 'Fix sink']]);
  assert.deepEqual(q('(due on 2024-01-08) OR (scheduled before 2024-01-08)'), [['', 'Read', 'Book trip']]);
  assert.deepEqual(q('not done\ngroup by filename\nsort by description'), [['Home.md', 'Fix sink', 'Read', 'Someday'], ['Plan.md', 'Book trip', 'Write report #work']]);
  assert.throws(() => parseTasksQuery('frobnicate', NOW), TasksQueryError);
});

const DV = docsFromTexts([
  { path: 'Books/Dune.md', content: '---\ntags: [book]\nrating: 5\nauthor: Herbert\n---\nSee [[Ideas]].\nmood:: great\n- [ ] reread [due:: 2024-02-01]\n' },
  { path: 'Books/Emma.md', content: '---\ntags: [book]\nrating: 3\nauthor: Austen\n---\n- [x] finish\n' },
  { path: 'Ideas.md', content: 'Ideas. [[Dune]]\n' },
  { path: 'Journal/2024-01-02.md', content: 'Day. #log\n' },
], { tasks: true, fields: true });

test('dataview: TABLE with FROM, WHERE, SORT, AS and inline fields', () => {
  const r = runDql(parseDql('TABLE rating, author AS "Who", mood\nFROM #book\nWHERE rating > 2\nSORT rating DESC'), makeHost(DV, { now: NOW }));
  assert.equal(r.kind, 'table');
  if (r.kind !== 'table') return;
  assert.deepEqual(r.result.columns.map((c) => c.label), ['File', 'rating', 'Who', 'mood']);
  assert.deepEqual(r.result.rows.map((x) => x.cells.map((c) => c.text)), [['Dune', '5', 'Herbert', 'great'], ['Emma', '3', 'Austen', '']]);
});

test('dataview: LIST from a folder, links, outgoing, negation, file.name without extension', () => {
  const list = (q: string, thisPath?: string): string[] => {
    const r = runDql(parseDql(q), makeHost(DV, { now: NOW, thisPath: thisPath ?? null }));
    return r.kind === 'list' ? r.result.rows.map((x) => x.path) : [];
  };
  assert.deepEqual(list('LIST FROM "Journal"'), ['Journal/2024-01-02.md']);
  assert.deepEqual(list('LIST FROM [[Ideas]]'), ['Books/Dune.md']);
  assert.deepEqual(list('LIST FROM outgoing([[Ideas]])'), ['Books/Dune.md']);
  assert.deepEqual(list('LIST FROM #book and -"Books/Emma"'), ['Books/Dune.md']);
  assert.deepEqual(list('LIST WHERE file.name = "Ideas"'), ['Ideas.md']);
  assert.deepEqual(list('LIST WHERE contains(file.outlinks, this.file.link)', 'Ideas.md'), ['Books/Dune.md']);
  assert.deepEqual(list('LIST WHERE file.day = date(2024-01-02)'), ['Journal/2024-01-02.md']);
  const r = runDql(parseDql('LIST rating FROM #book LIMIT 1'), makeHost(DV, { now: NOW }));
  assert.equal(r.kind === 'list' ? r.result.rows[0]?.cells[1]?.text : null, '5');
});

test('dataview: TASK lists tasks per file and filters on task fields', () => {
  const r = runDql(parseDql('TASK FROM #book WHERE !completed'), makeHost(DV, { now: NOW }));
  assert.equal(r.kind, 'task');
  if (r.kind !== 'task') return;
  assert.deepEqual(r.tasks.groups.map((g) => [g.name, g.tasks.map((t) => t.description)]), [['Books/Dune.md', ['reread']]]);
});

test('dataview: grouped TABLE uses rows.x per row; unsupported parts are errors', () => {
  const r = runDql(parseDql('TABLE rows.rating FROM #book GROUP BY author'), makeHost(DV, { now: NOW }));
  assert.equal(r.kind === 'table' ? r.result.groups?.map((g) => g.value).join(',') : null, 'Austen,Herbert');
  for (const q of ['TABLE x FLATTEN y', 'CALENDAR file.ctime', 'SELECT * FROM x', 'TABLE a FROM ((#x']) assert.throws(() => parseDql(q), DqlError, q);
});

test('inline fields: line and bracket forms, not inside code', () => {
  assert.deepEqual(inlineFields('a:: 1\n- [ ] t [due:: 2024-01-01] (x:: y)\n```\nb:: 2\n```\n'), { a: '1', due: '2024-01-01', x: 'y' });
});

test('kanban boards: lanes, cards with continuation lines, moving a card', () => {
  const board = '---\nkanban-plugin: board\n---\n\n## Todo\n\n- [ ] A\n  more\n- [ ] B\n\n## Done\n\n- [x] C\n\n%% kanban:settings\n```\n{}\n```\n%%\n';
  const lanes = parseBoard(board);
  assert.deepEqual(lanes?.map((l) => [l.title, l.cards.map((c) => c.text)]), [['Todo', ['A\nmore', 'B']], ['Done', ['C']]]);
  assert.equal(moveCard(board, { lane: 0, index: 0 }, { lane: 1, index: 1 }), '---\nkanban-plugin: board\n---\n\n## Todo\n\n- [ ] B\n\n## Done\n\n- [x] C\n- [ ] A\n  more\n\n%% kanban:settings\n```\n{}\n```\n%%\n');
  assert.equal(moveCard(board, { lane: 1, index: 0 }, { lane: 0, index: 0 }), '---\nkanban-plugin: board\n---\n\n## Todo\n\n- [x] C\n- [ ] A\n  more\n- [ ] B\n\n## Done\n\n\n%% kanban:settings\n```\n{}\n```\n%%\n');
  assert.equal(parseBoard('# not a board\n'), null);
  assert.equal(moveCard(board, { lane: 5, index: 0 }, { lane: 0, index: 0 }), null);
});
