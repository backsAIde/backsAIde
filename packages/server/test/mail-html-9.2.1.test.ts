import assert from 'node:assert/strict';
import { test } from 'node:test';
import sanitizeHtml from 'sanitize-html';
import { simpleParser } from 'mailparser';

/**
 * 9.2.1: mailparser, dom-serializer and domutils were updated for the published findings on deeply nested HTML (domutils
 * up to 4.0.2: quadratic time, stack overflow). Mail comes from strangers, so the new parts are tried with such a mail. (The
 * old ones handled this very mail too; the findings themselves were not reproduced here.)
 */
const nested = (n: number): string => '<div>'.repeat(n) + 'Text' + '</div>'.repeat(n);
const mail = (html: string): string => `From: a@example.org\r\nTo: b@example.org\r\nSubject: Test\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`;

test('a mail with deeply nested HTML is read quickly and without an error', { timeout: 60_000 }, async () => {
  const start = Date.now();
  const m = await simpleParser(mail(nested(20_000)), { skipImageLinks: true, skipTextLinks: true });
  assert.match(String(m.html), /Text/);
  assert.match(sanitizeHtml(String(m.html), { allowedTags: ['div'] }), /Text/);
  assert.ok(Date.now() - start < 10_000, `${Date.now() - start} ms`);
});

test('an HTML mail without a text part still gives readable text', async () => {
  const m = await simpleParser(mail('<h1>Einladung</h1><p>Hallo <b>Anna</b>,<br>bis morgen &amp; danke.</p>'), { skipImageLinks: true, skipTextLinks: true });
  assert.match(m.text ?? '', /Einladung/i);
  assert.match(m.text ?? '', /Hallo Anna,\s+bis morgen & danke\./);
});
