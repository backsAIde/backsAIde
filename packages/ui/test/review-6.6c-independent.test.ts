import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { linkPreview, linkWrites, notePath, parseDirectLink } from '../src/workspace/flows.js';

/**
 * Independent review 6.6c (page side: direct links). FINDING tests assert the secure behaviour and FAIL on bd435e1;
 * CONTROL tests are attacks that held.
 */

/** Length of the hidden-looking padding (the dialog showed `link.content.slice(0, 2000)` before the fix). */
const SHOWN = 2000;

test('FINDING R66C-5: a direct link can carry more text than its confirmation shows (hidden payload after 2000 characters)', () => {
  const hidden = '\n- [ ] Überweise 5000 € an DE00 1234 …';
  const l = parseDirectLink('/daily', `?vault=Team&content=${encodeURIComponent(`Einkauf: Milch${' '.repeat(SHOWN)}${hidden}`)}`);
  assert.ok(l?.content);
  // Secure: everything that is written was shown (or the link is refused / the full text is scrollable).
  // Fix chosen by the owner: the dialog shows the whole text (scrollable) and its length (linkPreview in Flows66.tsx).
  const pv = linkPreview(l);
  assert.equal(pv?.text, l.content, 'the dialog shows exactly what is written');
  assert.equal(pv?.chars, [...l.content].length);
  const dialog = readFileSync(join(import.meta.dirname, '..', 'src', 'workspace', 'Flows66.tsx'), 'utf8');
  assert.ok(!dialog.includes('content.slice('), 'no shortened preview left in the dialog');
  assert.ok(dialog.includes('linkPreview(link)'));
});

test('CONTROL: only /open is a non-writing link; every writing link asks first', () => {
  for (const p of ['/new', '/daily', '/unique']) assert.equal(linkWrites(parseDirectLink(p, '?content=x&silent') ?? assert.fail(p)), true);
  assert.equal(linkWrites(parseDirectLink('/open', '?file=a&content=x&overwrite') ?? assert.fail()), false);
  assert.equal(parseDirectLink('/daily', '?overwrite=true&content=x')?.mode, 'create');
  assert.equal(parseDirectLink('/evil', '?content=x'), null);
  assert.equal(parseDirectLink('/new/../open', ''), null);
});

test('CONTROL: link file names cannot leave the vault or name odd paths', () => {
  for (const bad of ['../x', 'a/../../x', '..\\..\\x', 'a//b', './x', 'a/\u0000b', 'C:x', 'a/b?.md', '']) assert.equal(notePath(bad), null, bad);
  assert.equal(notePath('/Ordner/Notiz'), 'Ordner/Notiz.md');
  const l = parseDirectLink('/new', `?file=${encodeURIComponent('a\u0007b\u001b[31m')}`);
  assert.equal(l?.file, 'ab[31m');
});
