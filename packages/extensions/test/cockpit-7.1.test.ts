import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chipIndex, chipsHtml, errorText, namesOf, noteRef, tabsHtml, termOptions, termsHtml, type Tab } from '../src/agenten-cockpit/view.js';

/** 7.1 (Agenten-Cockpit): pure view functions: names from the agent folder, chips by index (never a name in an id), escaped titles, terminal options in range, readable errors. */

test('cockpit names: commands and agents are .md files, skills folders; hidden or odd names go', () => {
  assert.deepEqual(namesOf('commands', ['b.md', 'a.md', '.secret.md', 'x.txt', 'a b.md', 'ok-1.md']), ['a', 'b', 'ok-1']);
  assert.deepEqual(namesOf('skills', ['tiefe-recherche', '.git', 'vault-notiz']), ['tiefe-recherche', 'vault-notiz']);
  assert.deepEqual(namesOf('agents', ['helfer.md', '../x.md']), ['helfer']);
});

test('cockpit chips carry an index, not the name; text is escaped', () => {
  const html = chipsHtml('c', ['a<b', 'zwei']);
  assert.match(html, /data-id="c0"/);
  assert.match(html, /data-id="c1"/);
  assert.match(html, /\/a&lt;b/);
  assert.equal(chipIndex('c12', 'c'), 12);
  assert.equal(chipIndex('a1', 'c'), null);
  assert.equal(chipIndex('c1x', 'c'), null);
  assert.match(chipsHtml('a', ['helfer']), /data-action="agent"/);
  // 9.0.0 (design audit P1.4): an empty list draws nothing; the counts of the Kommandozentrale say 0.
  assert.equal(chipsHtml('s', []), '');
});

test('cockpit tabs and widgets: escaped titles, state marks, one widget per tab', () => {
  const tabs: Tab[] = [
    { key: 't1', id: 'x', title: 'Claude <1>', program: 'claude', agent: null, state: 'läuft', note: '' },
    { key: 't2', id: null, title: 'Terminal', program: null, agent: null, state: 'fehler', note: '' },
  ];
  const bar = tabsHtml(tabs, 't1');
  assert.match(bar, /class="tab on"/);
  assert.match(bar, /Claude &lt;1&gt;/);
  assert.match(bar, /tabbtn live/);
  assert.match(bar, /tabbtn off/);
  // 7.4.4: named sections; the close button of an armed tab asks before it ends the session.
  assert.equal(termsHtml(tabs), '<section id="term-t1" class="term" data-terminal="t1" aria-label="Terminal Claude &lt;1&gt;"></section><section id="term-t2" class="term" data-terminal="t2" aria-label="Terminal"></section>');
  assert.match(tabsHtml(tabs, 't1', 't2'), /id="x-t2"[^>]*>Wirklich beenden\?</);
  assert.doesNotMatch(tabsHtml(tabs, 't1'), /Wirklich beenden/);
});

test('cockpit terminal options stay in range; the note reference cannot break out of its quotes', () => {
  assert.deepEqual(JSON.parse(termOptions({ schrift: 99, farben: 'Hell' })).fontSize, 28);
  assert.equal(JSON.parse(termOptions({ schrift: 'x', farben: '__proto__' })).theme.background, '#111014');
  assert.equal(noteRef('Projekte/"Plan"\nneu.md'), 'die backsAIde-Notiz "Projekte/Planneu.md" ');
  assert.match(errorText('Error: low_memory'), /zu wenig freien Speicher/);
  assert.match(errorText('terminal_helper_missing'), /install-agenten-cockpit/);
  assert.match(errorText('popup_blocked'), /Pop-ups/);
});

test('cockpit keys: every button has a unique id and something to send; commands are logged, steering keys not', async () => {
  const v = await import('../src/agenten-cockpit/view.js');
  const all = [...v.NAV, ...v.CMDS];
  assert.equal(new Set(all.map((k) => k.id)).size, all.length, 'unique ids');
  for (const k of all) {
    assert.ok(v.COCKPIT_HTML.includes(`data-id="${k.id}"`), k.id);
    assert.equal(v.KEYS[k.id], k.send);
    assert.ok(k.send.length > 0 && k.send.length < 200, k.id);
  }
  for (const c of v.CMDS) assert.match(c.send, /^\/[a-z]+( [^\r]*)?\r$/, c.id);
  for (const g of v.CMD_GROUPS) assert.ok(v.CMDS.some((c) => c.group === g), g);
  // 9.0.0 (design audit P1.3): the group Konto is gone; a command still logs its label.
  assert.equal(v.cmdLabel('kUsage'), null);
  assert.equal(v.cmdLabel('kModel'), 'Modell');
  assert.equal(v.cmdLabel('kUp'), null);
  assert.equal(v.KEYS.kMode, '\x1b[Z');
  for (const a of ['rename', 'folder', 'ask-ok', 'ask-cancel', 'brief-make', 'brief-go', 'brief-load', 'skills-install']) assert.ok(v.COCKPIT_HTML.includes(`data-action="${a}"`), a);
  for (const id of ['ask', 'ask-in', 'ask-lbl', 'brief-text', 'log']) assert.ok(v.COCKPIT_HTML.includes(`id="${id}"`), id);
});

test('cockpit skill list: the synced folder of Claude Code is not a skill', async () => {
  const v = await import('../src/agenten-cockpit/view.js');
  assert.deepEqual(v.namesOf('skills', ['synced', 'tagesplan']), ['tagesplan']);
  assert.deepEqual(v.namesOf('commands', ['synced.md']), ['synced']);
});

test('cockpit work folder: only plain names, never a way out of ~/arbeit or into the shell', async () => {
  const v = await import('../src/agenten-cockpit/view.js');
  for (const ok of ['Projekt-1', 'buch_2026', 'Übungen', 'a.b']) assert.ok(v.folderOk(ok), ok);
  for (const bad of ['', '..', '../x', 'a/b', '.versteckt', 'a b', 'x;rm -rf ~', '$(id)', 'a`b`', 'x'.repeat(61), 'a..b']) assert.ok(!v.folderOk(bad), bad);
  assert.deepEqual(v.folderSteps('Buch', true), ['!mkdir -p ~/arbeit/Buch\r', '/cd ~/arbeit/Buch\r']);
  assert.deepEqual(v.folderSteps('Buch', false), ['mkdir -p ~/arbeit/Buch && cd ~/arbeit/Buch\r']);
});

test('cockpit briefing and log: today by the local date, log lines without control characters, escaped', async () => {
  const v = await import('../src/agenten-cockpit/view.js');
  assert.equal(v.briefPath(new Date(2026, 0, 5, 23, 59)), 'Agenten/Briefings/2026-01-05.md');
  assert.equal(v.briefPrompt('Agenten/Briefings/2026-01-05.md'), 'Lies die backsAIde-Notiz "Agenten/Briefings/2026-01-05.md" und hilf mir, mit dem wichtigsten Punkt daraus anzufangen.\r');
  const line = v.logLine(new Date(2026, 10, 21, 9, 5), 'Claude 1\n| x', '/usage\r');
  assert.equal(line, '2026-11-21 09:05 · Claude 1   x · /usage');
  assert.equal(v.logHtml(['<b>a</b>']), '<li>&lt;b&gt;a&lt;/b&gt;</li>');
  assert.match(v.logHtml([]), /Noch nichts/);
});

test('cockpit skill package: eight own skills with valid names and front matter, all for the backsAIde tools', async () => {
  const { SKILL_PACK } = await import('../src/agenten-cockpit/skills.js');
  // 7.6.0: council joined the eight of 7.1.
  assert.equal(SKILL_PACK.length, 9);
  assert.equal(new Set(SKILL_PACK.map((s) => s.name)).size, 9);
  for (const s of SKILL_PACK) {
    assert.match(s.name, /^[a-z][a-z0-9-]{1,40}$/);
    // The description is a single-quoted YAML string (it contains quotes and a colon), inner ' doubled.
    const fm = /^---\nname: ([^\n]+)\ndescription: '((?:[^'\n]|'')+)'\n---\n/.exec(s.content);
    assert.ok(fm, s.name);
    assert.equal(fm[1], s.name);
    assert.ok((fm[2] ?? '').length > 40 && (fm[2] ?? '').length < 400, s.name);
    assert.match(s.content, /backsAIde-Werkzeugen/);
    assert.ok(s.content.length < 8000, s.name);
  }
  assert.ok(SKILL_PACK.some((s) => s.name === 'morgen-briefing' && s.content.includes('Agenten/Briefings/')), 'briefing writes where the cockpit reads');
});
