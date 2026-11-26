import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontMatter, renderTemplate } from '@backsaide/core';
import { applyLinkContent, insertTemplate, linkWrites, notePath, parseDirectLink } from '../src/workspace/flows.js';
import { cleanVaultPath, sanitizeFlows } from '../src/workspace/flows-model.js';
import { installDom } from './dom.js';

/**
 * Independent review 6.6 (page side). FINDING tests assert the secure behaviour and fail on the reviewed code; CONTROL
 * tests are attacks that held.
 */

installDom();
const { readShare } = await import('../src/app/App.js');

test('R66-3c FINDING: inserting a template whose (multi-line) prompt answer looks like properties does not add properties to the note', async () => {
  const filled = await renderTemplate("<% tp.system.prompt('Notiz', '', false, true) %>\nRest", { title: 'X', path: 'X.md', now: new Date(2026, 10, 19) }, async () => '---\ncssclasses: evil\naliases: [Gehalt]\n---');
  const r = insertTemplate('---\ntags: [a]\n---\nText', 20, filled);
  const fm = parseFrontMatter(r.text);
  assert.deepEqual(Object.keys(fm.properties), ['tags'], `note properties now: ${JSON.stringify(fm.properties)}`);
});

test('R66-3d FINDING: a direct link with prepend (content from a foreign web page) cannot turn its text into properties', () => {
  const l = parseDirectLink('/new', `?file=Notiz&prepend=true&content=${encodeURIComponent('---\ncssclasses: evil\n---')}`);
  assert.ok(l && linkWrites(l) && l.mode === 'prepend');
  const out = applyLinkContent('Bestehender Text\n', l.content ?? '', 'prepend', null);
  assert.equal(parseFrontMatter(out).present, false, `prepended link text became properties: ${JSON.stringify(out)}`);
});

test('CONTROL: direct links cannot leave the vault or name control characters; every writing action needs the confirmation', () => {
  for (const f of ['../Geheim', 'a/../../b', '..', 'a\u0000b', 'C:x', 'x|y']) assert.equal(notePath(f), null, f);
  assert.equal(notePath('/abs/Notiz'), 'abs/Notiz.md');
  for (const a of ['/new', '/daily', '/unique']) assert.equal(linkWrites(parseDirectLink(a, '?silent=true') ?? ({} as never)), true, a);
  // Odd spellings are no direct link at all (no write without confirmation through a near-miss path).
  for (const p of ['/NEW', '/new/x', '//new', '/new.html', '/daily%2F']) assert.equal(parseDirectLink(p, '?content=x'), null, p);
});

test('CONTROL: shared data from another app is bounded and typed (readShare)', () => {
  const raw = JSON.stringify({
    kind: 'share', subject: 'S\nub', text: 'x'.repeat(200_000),
    images: [{ index: 0, name: '../../etc/passwd', mime: 'image/svg+xml', size: 1 }, { index: 1, name: 'a/b\u0000.png', mime: 'image/png', size: 5 }, ...Array.from({ length: 20 }, (_, i) => ({ index: i + 2, name: 'p.png', mime: 'image/png', size: 1 }))],
  });
  const s = readShare(raw);
  assert.ok(s);
  assert.ok(s.text.length <= 100_000 + 400);
  assert.ok(s.images.every((i) => i.mime === 'image/png' && !/[/\\\u0000]/.test(i.name)));
  assert.ok(s.images.length <= 10);
  assert.equal(readShare('{"__proto__":{"polluted":1},"text":"a"}')?.text, 'a');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(readShare('not json'), null);
});

test('CONTROL: 6.6 settings from the server are sanitised (paths, formats, prototype keys)', () => {
  const f = sanitizeFlows(JSON.parse('{"__proto__":{"polluted":1},"templates":{"folder":"../Geheim","dateFormat":"' + 'x'.repeat(1000) + '"},"daily":{"folder":"a/../../b","template":"Vorlagen/../Geheim/Plan"},"choices":[{"name":"n","id":"__proto__","folder":"..","template":"/x/"}]}'));
  assert.equal(f.templates.folder, '');
  assert.ok(f.templates.dateFormat.length <= 200);
  assert.equal(f.daily.folder, '');
  assert.equal(f.daily.template, '');
  assert.equal(f.choices[0]?.folder, '');
  assert.notEqual(f.choices[0]?.id, '__proto__');
  assert.equal(cleanVaultPath('a\\..\\b'), '');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
