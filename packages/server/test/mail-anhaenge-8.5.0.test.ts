import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { SMTPServer } from 'smtp-server';
import { LinkStore } from '../src/mail/links.js';
import { MAIL_PART_BYTES, cleanAttachmentName, mailService, splitAttachments } from '../src/mail/service.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.5.0 (owner, 30.11.2026: "der E-Mail-Teil kann keine Anhänge mitschicken … geht gar nicht"): attachments from the
 * vault and from a forwarded mail; more than MAIL_PART_BYTES of files go in several mails, every file whole; a single
 * larger file only as a download link with the person's consent. Against a local IMAP and SMTP server (TLS).
 */

const require = createRequire(import.meta.url);
const hoodiecrow = require('hoodiecrow-imap') as (o: Record<string, unknown>) => { listen(port: number, host: string, cb: () => void): void; server: { address(): AddressInfo }; close(cb?: () => void): void; getCredentials(): { key: Buffer; cert: Buffer } };

const USER = 'anna@test.example';
const PASS = 'richtig-geheim';
const MB = 1024 * 1024;
const ORIGINAL = ['From: Bert <bert@sender.example>', 'To: anna@test.example', 'Subject: Liste', 'Date: Mon, 23 Nov 2026 10:00:00 +0100', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="X"', '', '--X', 'Content-Type: text/plain; charset=utf-8', '', 'Anbei.', '--X', 'Content-Type: text/plain; name="liste.txt"', 'Content-Disposition: attachment; filename="liste.txt"', '', 'Milch, Brot', '--X--', ''].join('\r\n');

const file = (name: string, size: number) => ({ filename: name, contentType: 'application/octet-stream', size });

describe('rules', () => {
  test('attachments are spread largest first; every file stays whole; a file above the limit is not split', () => {
    const { parts, tooBig } = splitAttachments([file('a', 6 * MB), file('b', 6 * MB), file('c', 6 * MB), file('d', 1 * MB), file('riesig', MAIL_PART_BYTES + 1)]);
    assert.deepEqual(tooBig.map((f) => f.filename), ['riesig']);
    assert.equal(parts.length, 2);
    assert.deepEqual(parts.flat().map((f) => f.filename).sort(), ['a', 'b', 'c', 'd']);
    for (const p of parts) assert.ok(p.reduce((n, f) => n + f.size, 0) <= MAIL_PART_BYTES);
    assert.equal(MAIL_PART_BYTES, 14 * MB);
  });

  test('file names carry no path or control characters', () => {
    assert.equal(cleanAttachmentName('../../etc/passwd'), '.._.._etc_passwd');
    assert.equal(cleanAttachmentName('a\r\nBcc: x@y.de'), 'a__Bcc: x@y.de');
    assert.equal(cleanAttachmentName('..'), 'Anhang');
    assert.equal(cleanAttachmentName('x'.repeat(300)).length, 150);
  });

  test('links: 256 random bits, only their hash kept, expiry, revoking, at most 30 days', async () => {
    let now = Date.UTC(2026, 11, 1);
    const s = new LinkStore(await mkdtemp(join(tmpdir(), 'bsa-links-')), () => now);
    const key = randomBytes(32);
    await s.open(key);
    const { token, record } = await s.create({ userId: 'u1', vault: 'a'.repeat(16), hash: 'b'.repeat(64), name: 'Video.mp4', size: 30 * MB, days: 99 });
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(record.id, createHash('sha256').update(token).digest('hex'));
    assert.equal(record.expires - record.created, 30 * 24 * 3600_000);
    assert.equal((await s.use(token))?.downloads, 1);
    assert.equal(await s.use(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`), null);
    // Kept across a restart, sealed.
    const again = new LinkStore((s as unknown as { dir: string }).dir, () => now);
    await again.open(key);
    assert.equal(again.mine('u1').length, 1);
    now += 31 * 24 * 3600_000;
    assert.equal(await again.use(token), null, 'expired');
    const t2 = await again.create({ userId: 'u1', vault: 'a'.repeat(16), hash: 'b'.repeat(64), name: 'x', size: 1 });
    assert.equal(await again.revoke('u2', t2.record.id), false, 'not somebody else\'s');
    assert.equal(await again.revoke('u1', t2.record.id), true);
    assert.equal(await again.use(t2.token), null);
  });
});

describe('sending with attachments', () => {
  let b: ExtBooted;
  let web: Who;
  let imap: ReturnType<typeof hoodiecrow>;
  let smtp: SMTPServer;
  const sent: { to: string[]; raw: string }[] = [];
  let vault = '';

  /** An attachment in the owner's vault, as the page's upload makes it. */
  async function stored(name: string, data: Buffer): Promise<{ vault: string; hash: string; name: string }> {
    const meta = await b.service.files.put(data, name);
    await b.service.vaults.assignFile(meta.hash, vault, '', { name: meta.name, at: meta.createdAt });
    return { vault, hash: meta.hash, name };
  }
  const mail = { to: ['bert@sender.example'], subject: 'Unterlagen', text: 'Hallo Bert,\nanbei die Unterlagen.', confirm: true };

  before(async () => {
    imap = hoodiecrow({
      secureConnection: true,
      plugins: ['SPECIAL-USE', 'MOVE', 'UIDPLUS', 'ID', 'ENABLE'],
      users: { [USER]: { password: PASS } },
      storage: {
        INBOX: { messages: [{ raw: ORIGINAL, internaldate: '23-Nov-2026 10:00:00 +0100' }] },
        '': { separator: '/', folders: { Gesendet: { 'special-use': '\\Sent' }, Entwurf: { 'special-use': '\\Drafts' }, Papierkorb: { 'special-use': '\\Trash' } } },
      },
    });
    await new Promise<void>((r) => imap.listen(0, '127.0.0.1', r));
    const cred = imap.getCredentials();
    smtp = new SMTPServer({
      secure: true, key: cred.key, cert: cred.cert, logger: false, size: 40 * MB,
      onAuth(auth, _s, done) {
        if (auth.username === USER && auth.password === PASS) done(null, { user: USER });
        else done(new Error('Invalid username or password'));
      },
      onData(stream, session, done) {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          sent.push({ to: session.envelope.rcptTo.map((x) => x.address), raw: Buffer.concat(chunks).toString('latin1') });
          done();
        });
      },
    });
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
    b = await extBoot([]);
    mailService(b.service, { trustSelfSigned: true, anyPort: true, resolve: async () => '127.0.0.1' });
    web = await b.browser(b.owner);
    vault = b.vaultOf(b.owner.userId);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/modules', { modules: { mail: true } })).status, 200);
    const account = { label: 'Test', address: USER, sender: 'Anna Test', imap: { host: 'imap.test.example', port: imap.server.address().port, security: 'tls' }, smtp: { host: 'smtp.test.example', port: (smtp.server.address() as AddressInfo).port, security: 'tls' }, user: USER, password: PASS };
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test', account)).status, 200);
  });
  after(async () => {
    await b.close();
    await new Promise<void>((r) => smtp.close(() => r()));
    await new Promise<void>((r) => imap.close(() => r()));
  });

  test('an attachment from the vault goes with the mail', async () => {
    sent.length = 0;
    const a = await stored('Rechnung März.pdf', Buffer.from('%PDF-1.4 Rechnung'));
    const r = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, attachments: [a] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mails, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.raw, /Content-Disposition: attachment;/);
    assert.ok(sent[0]!.raw.includes(Buffer.from('%PDF-1.4 Rechnung').toString('base64')));
    // The non-ASCII name travels encoded (RFC 2231).
    assert.match(sent[0]!.raw, /filename\*0\*=utf-8''Rechnung%20M%C3%A4rz\.pdf|filename\*=utf-8''Rechnung%20M%C3%A4rz\.pdf/i);
  });

  test('the attachment of a forwarded mail goes with it', async () => {
    sent.length = 0;
    const list = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=INBOX');
    const uid = (list.body.items as { uid: number }[])[0]!.uid;
    const r = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, subject: 'WG: Liste', attachments: [{ mail: { folder: 'INBOX', uid, n: 0 } }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(sent[0]!.raw, /filename="?liste\.txt/);
    assert.ok(sent[0]!.raw.includes(Buffer.from('Milch, Brot').toString('base64')));
  });

  test('more than 14 MB of files go in several mails, every file whole', async () => {
    sent.length = 0;
    const files = [await stored('a.bin', randomBytes(6 * MB)), await stored('b.bin', randomBytes(6 * MB)), await stored('c.bin', randomBytes(6 * MB))];
    const r = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, attachments: files });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mails, 2);
    assert.equal(sent.length, 2);
    assert.match(sent[0]!.raw, /Subject: Unterlagen \(Teil 1 von 2\)/);
    assert.match(sent[1]!.raw, /Subject: Unterlagen \(Teil 2 von 2\)/);
    const names = sent.flatMap((s) => [...s.raw.matchAll(/filename="?([abc]\.bin)/g)].map((m) => m[1]));
    assert.deepEqual(names.sort(), ['a.bin', 'b.bin', 'c.bin']);
    for (const s of sent) assert.ok(s.raw.length < 20 * MB, `encoded mail ${Math.round(s.raw.length / MB)} MB`);
  });

  test('a single file above the limit goes only as a download link, after consent; the link can be revoked', async () => {
    sent.length = 0;
    const data = randomBytes(15 * MB);
    const big = await stored('Video Urlaub.mp4', data);
    const ask = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, attachments: [big] });
    assert.equal(ask.status, 413);
    assert.equal(ask.body.error, 'needs_link');
    assert.deepEqual(ask.body.files, ['Video Urlaub.mp4']);
    assert.equal(sent.length, 0, 'nothing sent without consent');
    // Security review 8.5.0 (finding 10): over plain http (or a home address) no link: the token would travel in clear.
    const plain = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, attachments: [big], links: true });
    assert.equal(plain.status, 400);
    assert.equal(sent.length, 0);
    // The same host and port as the test server (the origin check compares those), only reached as https.
    process.env.BSA_PUBLIC_URL = b.base.replace('http:', 'https:');
    const r = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, attachments: [big], links: true, linkDays: 3 }).finally(() => delete process.env.BSA_PUBLIC_URL);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.links, true);
    assert.equal(sent.length, 1);
    assert.ok(!sent[0]!.raw.includes('Content-Disposition: attachment'), 'the big file is not attached');
    const token = /https:\/\/127\.0\.0\.1:\d+\/v2\/link\/([A-Za-z0-9_-]{43})/.exec(sent[0]!.raw.replace(/=\r\n/g, ''))?.[1];
    assert.ok(token, 'link with the public https address in the text');
    const url = `${b.base}/v2/link/${token}`;
    // Anybody with the link: a download, nothing shown inline, nothing cached, no referrer.
    const got = await fetch(url);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('content-type'), 'application/octet-stream');
    assert.match(got.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(got.headers.get('cache-control'), 'no-store');
    assert.equal(got.headers.get('referrer-policy'), 'no-referrer');
    assert.ok(Buffer.from(await got.arrayBuffer()).equals(data));
    // The owner sees it with its expiry and revokes it.
    const links = (await b.call(web, 'GET', '/v3/me/mail/links')).body.links as { id: string; name: string; downloads: number; expires: string }[];
    assert.equal(links[0]?.name, 'Video Urlaub.mp4');
    assert.equal(links[0]?.downloads, 1);
    assert.ok(Date.parse(links[0]!.expires) - Date.now() < 3.1 * 24 * 3600_000);
    assert.equal((await b.call(web, 'DELETE', `/v3/me/mail/links/${links[0]!.id}`)).status, 200);
    assert.equal((await fetch(url)).status, 404);
  });

  test('Claude prepares a mail with an attachment from the notes; it goes on the click of the person', async () => {
    sent.length = 0;
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const C: Who = { token: claude.token, device: '', userId: b.owner.userId };
    const tool = async (name: string, args: Record<string, unknown>): Promise<string> => {
      const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
      return ((r.body.result as { content?: { text?: string }[] } | undefined)?.content ?? []).map((x) => x.text ?? '').join('\n');
    };
    // Even with "send without confirmation" on: a mail with attachments always waits (security review 8.5.0, finding 5).
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true, send: true })).status, 200);
    const a = await stored('Plan.txt', Buffer.from('Gartenplan'));
    // A hash this connection cannot read is refused before anything waits.
    assert.match(await tool('mail_senden', { to: ['bert@sender.example'], subject: 'Plan', text: 'Anbei', attachments: [{ hash: 'd'.repeat(64) }] }), /nicht|not/i);
    // Claude cannot rename the file (a scan must not pass as "Rechnung.pdf"): the page and the mail show the real name.
    assert.match(await tool('mail_senden', { to: ['bert@sender.example'], subject: 'Plan', text: 'Anbei', attachments: [{ hash: a.hash, name: 'Rechnung.pdf' }] }), /waits in backsAIde/);
    assert.equal(sent.length, 0, 'nothing sent by Claude');
    const pending = (await b.call(web, 'GET', '/v3/me/mail/pending')).body.pending as { id: string; attachments?: { hash: string; name: string; size: number }[] }[];
    assert.equal(pending[0]?.attachments?.[0]?.hash, a.hash, 'the page shows the attachment');
    assert.equal(pending[0]?.attachments?.[0]?.name, 'Plan.txt');
    assert.equal(pending[0]?.attachments?.[0]?.size, 10);
    assert.equal((await b.call(web, 'POST', `/v3/me/mail/pending/${pending[0]!.id}/send`, { confirm: true })).status, 200);
    assert.equal(sent.length, 1);
    assert.ok(sent[0]!.raw.includes(Buffer.from('Gartenplan').toString('base64')));
    assert.ok(!sent[0]!.raw.includes('Rechnung.pdf'), 'not under the name Claude gave');
  });

  test('a removed person\'s download links stop at once (security review 8.5.0, finding 6)', async () => {
    const m = await b.member('Mia');
    const made = await b.service.links.create({ userId: m.userId, vault: 'a'.repeat(16), hash: 'b'.repeat(64), name: 'x.bin', size: 1 });
    assert.equal(b.service.links.mine(m.userId).length, 1);
    await b.service.deleteUser(m.userId);
    assert.equal(b.service.links.mine(m.userId).length, 0);
    assert.equal(await b.service.links.use(made.token), null);
  });

  test('only references: no path, no address, nothing the caller may not read', async () => {
    for (const bad of [[{ path: 'C:/Windows/win.ini' }], [{ href: 'http://127.0.0.1/' }], [{ vault, hash: 'c'.repeat(64) }], 'x']) {
      const r = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, attachments: bad });
      assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(bad)}: ${r.status}`);
    }
    // A Claude key or an app key cannot send at all (browser only), as before.
    assert.equal((await b.call(b.owner, 'POST', '/v3/me/mail/test/send', mail)).status, 403);
  });
});
