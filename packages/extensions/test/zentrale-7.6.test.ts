import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefDates, briefsHtml, categoryOf, countsHtml, parseTasks, skillDescription, skillMatrixHtml, standText, taskLine, tasksHtml, toggleTask } from '../src/agenten-cockpit/zentrale.js';
import { COCKPIT_HTML } from '../src/agenten-cockpit/view.js';

/** 7.6.0: the Kommandozentrale of the Agenten-Cockpit (overview), its pure parts. */

test('the cockpit carries the overview above the steering keys', () => {
  const z = COCKPIT_HTML.indexOf('id="zentrale"');
  const keys = COCKPIT_HTML.indexOf('aria-label="Steuern"');
  assert.ok(z > 0 && keys > z);
  for (const id of ['z-stand', 'z-counts', 'z-tasks', 'z-briefs', 'z-skills']) assert.ok(COCKPIT_HTML.includes(`id="${id}"`), id);
});

test('count tiles; an unreadable list shows a dash with the reason', () => {
  const h = countsHtml({ skills: 12, agents: 0, commands: null }, 'nicht verfügbar');
  assert.match(h, /<span class="n">12<\/span><span class="l">Skills<\/span>/);
  assert.match(h, /<span class="n">0<\/span><span class="l">Agenten<\/span>/);
  assert.match(h, /title="nicht verfügbar"><span class="n">–<\/span>/);
});

test('"Stand vor …" in plain German', () => {
  const t = 1_000_000;
  assert.equal(standText(t, t + 3000), 'Stand: gerade eben');
  assert.equal(standText(t, t + 45_000), 'Stand: vor 45 Sekunden');
  assert.equal(standText(t, t + 60_000), 'Stand: vor 1 Minute');
  assert.equal(standText(t, t + 7 * 60_000), 'Stand: vor 7 Minuten');
  assert.equal(standText(t, t + 2 * 3_600_000), 'Stand: vor 2 Stunden');
});

test('categories: by name first, then by description, else "Sonstiges"', () => {
  assert.equal(categoryOf('council'), 'Entscheiden');
  assert.equal(categoryOf('tagesplan'), 'Planen');
  assert.equal(categoryOf('tiefe-recherche'), 'Recherche');
  assert.equal(categoryOf('vault-notiz'), 'Notizen');
  assert.equal(categoryOf('ffmpeg'), 'Medien');
  assert.equal(categoryOf('code-review'), 'Code');
  assert.equal(categoryOf('xyz', 'Schreibt Social-Media-Posts'), 'Schreiben');
  assert.equal(categoryOf('xyz', 'nichts davon'), 'Sonstiges');
});

test('skill description from the front matter, quoted or not, without control characters', () => {
  assert.equal(skillDescription("---\nname: a\ndescription: 'Er sagt ''hallo'''\n---\n# A"), "Er sagt 'hallo'");
  assert.equal(skillDescription('---\nname: a\ndescription: Plain text\n---\n'), 'Plain text');
  assert.equal(skillDescription('# no front matter'), '');
  assert.equal(skillDescription('---\ndescription: "x\u0007y"\n---'), 'x y');
});

test('skill matrix: package skills first, ten on top, the rest by category; ids are indexes', () => {
  const skills = ['zeta', 'council', 'alpha', 'morgen-briefing', 'video-schnitt', ...Array.from({ length: 10 }, (_, i) => `s${i}`)].map((name) => ({ name, description: '' }));
  const m = skillMatrixHtml(skills, ['zeta']);
  assert.equal(m.order[0], 'morgen-briefing');
  assert.equal(m.order[1], 'council');
  assert.equal(m.order[2], 'zeta', 'a used skill comes before the rest');
  assert.equal(m.order.length, 15);
  const top = m.html.split('<details')[0] ?? '';
  assert.equal((top.match(/data-action="z-skill"/g) ?? []).length, 10);
  assert.match(m.html, /Alle Skills nach Bereich \(5 weitere\)/);
  assert.match(m.html, /<span class="lbl">Medien<\/span>/);
  assert.ok(!/data-id="[^z]/.test(m.html.replace(/data-id="z\d+"/g, '')), 'chip ids are z<index> only');
  assert.match(skillMatrixHtml([]).html, /Skill-Paket einrichten/);
});

test('skill names and descriptions are escaped', () => {
  const m = skillMatrixHtml([{ name: 'a"b<i>', description: '<img src=x onerror=alert(1)>' }]);
  assert.ok(!m.html.includes('<img'));
  assert.ok(!m.html.includes('<i>'));
});

test('tasks: parse, tick and untick by line, progress', () => {
  const text = '# T\n\n- [ ] eins\n  - [x] zwei\n* [X] drei\nkein\n+ [ ] vier';
  const t = parseTasks(text);
  assert.deepEqual(t.map((x) => [x.line, x.done, x.text]), [[2, false, 'eins'], [3, true, 'zwei'], [4, true, 'drei'], [6, false, 'vier']]);
  const once = toggleTask(text, 2);
  assert.equal(once?.split('\n')[2], '- [x] eins');
  assert.equal(toggleTask(once ?? '', 2)?.split('\n')[2], '- [ ] eins');
  assert.equal(toggleTask(text, 5), null, 'not a task line');
  assert.equal(toggleTask(text, 99), null);
  const h = tasksHtml(t);
  assert.match(h, /<progress class="bar" max="100" value="50"/);
  assert.match(h, /2 von 4 erledigt \(50 %\)/);
  assert.match(h, /data-id="t2" aria-pressed="false"/);
  assert.match(tasksHtml(null), /z-tasks-new/);
  assert.equal(taskLine('t12'), 12);
  assert.equal(taskLine('x12'), null);
  assert.equal(taskLine('t1e3'), null);
});

test('briefings: dates newest first, at most seven, the shown one marked', () => {
  const d = briefDates(['Agenten/Briefings/2026-11-20.md', 'Agenten/Briefings/2026-11-24.md', 'Agenten/Briefings/notiz.md', 'Agenten/Briefings/2026-11-22.md']);
  assert.deepEqual(d, ['2026-11-24', '2026-11-22', '2026-11-20']);
  assert.equal(briefDates(Array.from({ length: 12 }, (_, i) => `Agenten/Briefings/2026-11-${String(i + 1).padStart(2, '0')}.md`)).length, 7);
  const h = briefsHtml(d, '2026-11-22');
  assert.match(h, /data-id="b1" aria-current="true">22\.11\.2026/);
  assert.match(briefsHtml([], null), /Noch keine Briefings/);
});

test('project names from what the person types: umlauts spelled out, spaces as dashes, the rules of the server', async () => {
  const { projectName, projectOk, projectsHtml, projectsWhere } = await import('../src/agenten-cockpit/zentrale.js');
  assert.equal(projectName('Hundertjähriger Kalender'), 'Hundertjaehriger-Kalender');
  assert.equal(projectName('  Größe & Maß!  '), 'Groesse-Mass');
  assert.equal(projectName('../../etc'), 'etc');
  assert.equal(projectName('...'), '');
  assert.ok(projectOk(projectName('Kalender App 2')));
  for (const bad of ['', 'bilder', 'a..b', '.x', 'con', 'ende.']) assert.ok(!projectOk(bad), bad);
  const h = projectsHtml(['Kalender', '<b>x</b>']);
  assert.match(h, /data-action="z-proj" data-id="p0"/);
  assert.ok(!h.includes('<b>'));
  assert.match(projectsHtml([]), /Noch keine Projekte/);
  assert.match(projectsWhere('pc'), /Rechner/);
  assert.match(projectsWhere('server'), /~\/arbeit/);
});

test('the overview has the project tile with its field', () => {
  for (const id of ['z-projects', 'z-proj-in', 'z-proj-where']) assert.ok(COCKPIT_HTML.includes(`id="${id}"`), id);
  assert.ok(COCKPIT_HTML.includes('data-action="z-proj-new"'));
});
