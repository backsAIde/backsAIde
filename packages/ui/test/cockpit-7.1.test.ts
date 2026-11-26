import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSolo } from '../src/ext/solo.js';

/**
 * 7.1 (Agenten-Cockpit): the address of a view in its own window.
 */

test('own window: only ?fenster=<ext>/<view> on the start page, the vault only as a 16-hex id', () => {
  assert.deepEqual(parseSolo('/', '?fenster=agenten-cockpit/cockpit&tresor=0123456789abcdef'), { extId: 'agenten-cockpit', view: 'cockpit', vault: '0123456789abcdef' });
  // under a path prefix (reverse proxy) the relative address keeps the prefix
  assert.deepEqual(parseSolo('/notizen/', '?fenster=agenten-cockpit%2Fcockpit'), { extId: 'agenten-cockpit', view: 'cockpit', vault: null });
  assert.equal(parseSolo('/', '?fenster=agenten-cockpit/cockpit&tresor=../x')?.vault, null);
  for (const q of ['', '?fenster=', '?fenster=x', '?fenster=A/b', '?fenster=ok/../evil', '?fenster=a b/c', '?fenster=a/b/c', '?open=a/b']) assert.equal(parseSolo('/', q), null, q);
  // a path is not a solo window (the page's relative scripts would not load there)
  assert.equal(parseSolo('/fenster/agenten-cockpit/cockpit', ''), null);
  assert.equal(parseSolo('/index.html', '?fenster=agenten-cockpit/cockpit'), null);
});

test('terminal links: only https without credentials opens, everything else is dropped', async () => {
  const { safeHttpsUrl } = await import('../src/ext/host.js');
  assert.equal(safeHttpsUrl('https://claude.ai/oauth/authorize?code=true&x=1'), 'https://claude.ai/oauth/authorize?code=true&x=1');
  for (const bad of ['http://claude.ai/', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://u:p@evil.example/', 'blob:https://x/1', 'not a url', 42, null, `https://x.example/${'a'.repeat(5000)}`]) {
    assert.equal(safeHttpsUrl(bad), null, String(bad).slice(0, 40));
  }
});

test('terminal links to other hosts need the page confirmation (review 7.1, finding 2)', async () => {
  const { linkNeedsConfirm } = await import('../src/ext/host.js');
  for (const ok of ['https://claude.ai/oauth/authorize?x=1', 'https://platform.claude.com/oauth/code', 'https://docs.anthropic.com/x', 'https://claude.com/']) assert.equal(linkNeedsConfirm(ok), false, ok);
  for (const ask of ['https://claude.ai.evil.example/', 'https://evilclaude.ai/', 'https://example.com/', 'https://xn--claud-ira.ai/', 'https://anthropic.com.example/']) assert.equal(linkNeedsConfirm(ask), true, ask);
});
