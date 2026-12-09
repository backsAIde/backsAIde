import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { cleanMailAccounts, mailAccountView, mailAddressOk, mailProviderFor, mailServerOk, type MailAccount } from '@backsaide/core';
import { SMTPServer } from 'smtp-server';
import { cleanMailHtml } from '../src/mail/html.js';
import { MailService, mailService, ownAddressForTest, privateAddress } from '../src/mail/service.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.1.0 (owner, 25.11.2026): the module E-Mail. Mailboxes of the person's own providers, read live, sent only on a click
 * in the browser; the password never goes back to the page. Tested against a local IMAP server (hoodiecrow) and a local
 * SMTP server, both with TLS.
 */

const require = createRequire(import.meta.url);
const hoodiecrow = require('hoodiecrow-imap') as (o: Record<string, unknown>) => { listen(port: number, host: string, cb: () => void): void; server: { address(): AddressInfo }; close(cb?: () => void): void; getCredentials(): { key: Buffer; cert: Buffer } };

const USER = 'anna@test.example';
const PASS = 'richtig-geheim';
const MAIL1 = [
  'From: Bert <bert@sender.example>',
  'To: Anna <anna@test.example>',
  'Subject: Hallo Anna',
  'Date: Mon, 23 Nov 2026 10:00:00 +0100',
  'Message-ID: <eins@sender.example>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="X"',
  '',
  '--X',
  'Content-Type: multipart/alternative; boundary="Y"',
  '',
  '--Y',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Grüße aus dem Test.',
  '--Y',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p onclick="steal()">Grüße <b>aus</b> dem Test.</p><script>alert(1)</script><img src="https://tracker.example/pixel.gif"><a href="javascript:alert(2)">x</a>',
  '--Y--',
  '--X',
  'Content-Type: text/plain; name="liste.txt"',
  'Content-Disposition: attachment; filename="liste.txt"',
  '',
  'Milch, Brot',
  '--X--',
  '',
].join('\r\n');
const MAIL2 = 'From: Carla <carla@sender.example>\r\nTo: anna@test.example\r\nSubject: Termin\r\nDate: Tue, 24 Nov 2026 09:00:00 +0100\r\n\r\nMorgen um neun?';

describe('checks', () => {
  test('providers of the owner (AOL, GMX, mail.de) are known; addresses and servers are checked', () => {
    assert.equal(mailProviderFor('x@aol.com')?.imap.host, 'imap.aol.com');
    assert.equal(mailProviderFor('x@gmx.de')?.smtp.host, 'mail.gmx.net');
    assert.equal(mailProviderFor('x@mail.de')?.id, 'mailde');
    assert.equal(mailProviderFor('x@unbekannt.example'), undefined);
    for (const ok of ['a@b.de', 'vor.name+x@gmx.net']) assert.ok(mailAddressOk(ok), ok);
    for (const bad of ['', 'a', 'a@b', 'a b@c.de', 'a@b.de\r\nBcc: x@y.de', '<a@b.de>', 7]) assert.ok(!mailAddressOk(bad), String(bad));
    assert.ok(mailServerOk({ host: 'imap.gmx.net', port: 993, security: 'tls' }));
    for (const bad of [{ host: '127.0.0.1', port: 993, security: 'tls' }, { host: 'localhost', port: 993, security: 'tls' }, { host: 'imap.gmx.net', port: 0, security: 'tls' }, { host: 'imap.gmx.net', port: 993, security: 'none' }]) assert.ok(!mailServerOk(bad), JSON.stringify(bad));
  });

  test('a list keeps only good entries; the page never sees a password', () => {
    const good = { id: 'privat', label: 'Privat', address: 'a@gmx.de', sender: '', imap: { host: 'imap.gmx.net', port: 993, security: 'tls' }, smtp: { host: 'mail.gmx.net', port: 587, security: 'starttls' }, user: 'a@gmx.de', password: 'x' };
    const list = cleanMailAccounts([good, { ...good }, { ...good, id: 'b', address: 'nix' }, { ...good, id: 'c', imap: { host: '10.0.0.1', port: 993, security: 'tls' } }]);
    assert.equal(list.length, 1);
    const view = mailAccountView(list[0]!);
    assert.equal(view.hasPassword, true);
    assert.ok(!('password' in view));
  });

  test('8.1.1: a service that may not list its network interfaces still saves mailboxes (Pi, error 97)', () => {
    assert.equal(ownAddressForTest('203.0.113.5', () => { throw new Error('uv_interface_addresses returned Unknown system error 97'); }), false);
    assert.equal(ownAddressForTest('203.0.113.5', () => ({ eth0: [{ address: '203.0.113.5' } as never] })), true);
  });

  test('no connection into the own network', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.178.1', '172.20.0.1', '169.254.1.1', '100.64.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0', 'nix', '::7f00:1', '::127.0.0.1', '64:ff9b:1::a00:1', 'fec0::1', '192.88.99.1']) assert.ok(privateAddress(ip), ip);
    for (const ip of ['212.227.17.170', '2a00:1450:4001::1']) assert.ok(!privateAddress(ip), ip);
  });

  test('9.1.1: an IPv4 address inside IPv6 (NAT64, mapped, translated) is judged by that IPv4 address, also in hex form', () => {
    // A DNS64 server answers in hex: 64:ff9b::5db8:d822 is 93.184.216.34 (public), 64:ff9b::a00:1 is 10.0.0.1.
    for (const ip of ['64:ff9b::5db8:d822', '64:ff9b::93.184.216.34', '64:FF9B:0:0:0:0:5DB8:D822', '::ffff:5db8:d822', '::ffff:93.184.216.34', '::ffff:0:5db8:d822', '64:ff9b::d4e3:11aa']) assert.equal(privateAddress(ip), false, ip);
    for (const ip of ['64:ff9b::a00:1', '64:ff9b::10.0.0.1', '64:ff9b:0:0:0:0:a00:1', '64:ff9b::7f00:1', '64:ff9b::c0a8:101', '::ffff:a00:1', '::ffff:0:a00:1', '::ffff:7f00:1', '0:0:0:0:0:ffff:c0a8:101', '64:ff9b::', '::ffff:0:0']) assert.equal(privateAddress(ip), true, ip);
    // Other addresses under these prefixes stay refused.
    for (const ip of ['::ffff:1:2:3', '64:ff9b:5::1', '64:ff9b:1::5db8:d822']) assert.equal(privateAddress(ip), true, ip);
  });

  test('HTML of a mail: no scripts, no event attributes, no javascript links; inline pictures embedded, remote ones noticed', () => {
    const r = cleanMailHtml('<p onclick="x()">a</p><script>alert(1)</script><a href="javascript:alert(2)">l</a><img src="cid:bild1"><img src="https://t.example/p.gif"><iframe src="https://e.example"></iframe><form action="https://e.example"><input></form>', new Map([['bild1', 'data:image/png;base64,AAAA']]));
    assert.ok(!/onclick|<script|javascript:|<iframe|<form|<input/i.test(r.html), r.html);
    assert.match(r.html, /src="data:image\/png;base64,AAAA"/);
    assert.equal(r.remoteImages, true);
    assert.match(r.html, /rel="noopener noreferrer"/);
  });
});

describe('mailboxes on a server', () => {
  let b: ExtBooted;
  let web: Who;
  let imap: ReturnType<typeof hoodiecrow>;
  let smtp: SMTPServer;
  let smtpPort = 0;
  let imapPort = 0;
  const sent: { from: string; to: string[]; raw: string }[] = [];
  let account: Record<string, unknown>;

  before(async () => {
    imap = hoodiecrow({
      secureConnection: true,
      plugins: ['SPECIAL-USE', 'MOVE', 'UIDPLUS', 'ID', 'ENABLE'],
      users: { [USER]: { password: PASS } },
      storage: {
        INBOX: { messages: [{ raw: Buffer.from(MAIL1, 'utf8').toString('binary'), internaldate: '23-Nov-2026 10:00:00 +0100' }, { raw: MAIL2, internaldate: '24-Nov-2026 09:00:00 +0100' }] },
        '': { separator: '/', folders: { Gesendet: { 'special-use': '\\Sent' }, Entwurf: { 'special-use': '\\Drafts' }, Papierkorb: { 'special-use': '\\Trash' } } },
      },
    });
    await new Promise<void>((r) => imap.listen(0, '127.0.0.1', r));
    imapPort = imap.server.address().port;
    const cred = imap.getCredentials();
    smtp = new SMTPServer({
      secure: true,
      key: cred.key,
      cert: cred.cert,
      logger: false,
      onAuth(auth, _s, done) {
        if (auth.username === USER && auth.password === PASS) done(null, { user: USER });
        else done(new Error('Invalid username or password'));
      },
      onData(stream, session, done) {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          sent.push({ from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '', to: session.envelope.rcptTo.map((x) => x.address), raw: Buffer.concat(chunks).toString('utf8') });
          done();
        });
      },
    });
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
    smtpPort = (smtp.server.address() as AddressInfo).port;

    b = await extBoot([]);
    mailService(b.service, { trustSelfSigned: true, anyPort: true, resolve: async () => '127.0.0.1' });
    web = await b.browser(b.owner);
    account = { label: 'Test', address: USER, sender: 'Anna Test', imap: { host: 'imap.test.example', port: imapPort, security: 'tls' }, smtp: { host: 'smtp.test.example', port: smtpPort, security: 'tls' }, user: USER, password: PASS };
  });
  after(async () => {
    await b.close();
    await new Promise<void>((r) => smtp.close(() => r()));
    await new Promise<void>((r) => imap.close(() => r()));
  });

  test('the module is not released on a server that never decided (an update switches nothing new on)', async () => {
    const r = await b.call(web, 'PUT', '/v3/me/mail/accounts/test', account);
    assert.equal(r.status, 404);
    assert.equal(r.body.error, 'module_off');
    assert.equal((await b.call(web, 'PUT', '/v3/admin/modules', { modules: { mail: true } })).status, 200);
  });

  test('a wrong password is refused with a plain explanation and nothing is saved', async () => {
    const r = await b.call(web, 'PUT', '/v3/me/mail/accounts/test', { ...account, password: 'falsch' });
    assert.equal(r.status, 502, JSON.stringify(r.body));
    assert.equal(r.body.error, 'mail_auth');
    assert.match(String(r.body.message), /Anmeldung abgelehnt/);
    assert.deepEqual((await b.call(web, 'GET', '/v3/me/mail/accounts')).body.accounts, []);
  });

  test('with the right password it is saved; the password never comes back', async () => {
    const r = await b.call(web, 'PUT', '/v3/me/mail/accounts/test', account);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const res = await fetch(`${b.base}/v3/me/mail/accounts`, { headers: { cookie: web.cookie as string, origin: b.base } });
    const text = await res.text();
    assert.ok(!text.includes(PASS), 'password in the answer');
    const list = (JSON.parse(text) as { accounts: { id: string; hasPassword: boolean; claudeRead?: boolean }[] }).accounts;
    assert.equal(list[0]?.id, 'test');
    assert.equal(list[0]?.hasPassword, true);
    assert.equal(list[0]?.claudeRead, undefined, 'Claude reads nothing unless switched on');
    // Changing without a password keeps the stored one.
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test', { ...account, label: 'Test 2', password: '' })).status, 200);
  });

  test('review L2: only the usual mail ports', async () => {
    const strict = new MailService(b.service, { trustSelfSigned: true, resolve: async () => '127.0.0.1' });
    await assert.rejects(strict.test('someone', { ...(account as unknown as MailAccount), id: 'x', imap: { ...(account.imap as MailAccount['imap']), port: 6379 } }), (e: Error & { code?: string }) => e.code === 'blocked_host');
  });

  test('review M1: the stored password does not go to another server; Claude must be switched on again', async () => {
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true })).status, 200);
    const moved = await b.call(web, 'PUT', '/v3/me/mail/accounts/test', { ...account, imap: { ...(account.imap as MailAccount['imap']), host: 'imap.attacker.example' }, password: '' });
    assert.equal(moved.status, 400, JSON.stringify(moved.body));
    assert.equal(moved.body.field, 'password');
    const otherUser = await b.call(web, 'PUT', '/v3/me/mail/accounts/test', { ...account, user: 'jemand@anders.example', password: '' });
    assert.equal(otherUser.status, 400);
    // With the password typed again the change is allowed, and Claude's permission is gone.
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test', { ...account, smtp: { ...(account.smtp as MailAccount['smtp']), host: 'smtp2.test.example' } })).status, 200);
    const list = (await b.call(web, 'GET', '/v3/me/mail/accounts')).body.accounts as { claudeRead?: boolean }[];
    assert.equal(list[0]?.claudeRead, undefined);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test', account)).status, 200);
  });

  test('review H1: an admin changing a person gets no secrets back', async () => {
    const r = await b.call(web, 'PATCH', `/v3/users/${b.owner.userId}`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const text = JSON.stringify(r.body);
    assert.ok(!text.includes(PASS) && !/password|token|sealedKey|mailAccounts/.test(text), text);
    assert.deepEqual(Object.keys(r.body.user as object).sort(), ['createdAt', 'id', 'name', 'role']);
  });

  test('the information file names the mailbox without the password; an admin copy only counts', async () => {
    const mine = await b.service.personalData(b.owner.userId);
    assert.ok(!JSON.stringify(mine).includes(PASS), 'password in the information file');
    const list = mine.postfaecher as { name: string; adresse: string; passwortHinterlegt: boolean; claudeDarfNutzen: boolean }[];
    assert.equal(list[0]?.adresse, USER);
    assert.equal(list[0]?.passwortHinterlegt, true);
    assert.equal(list[0]?.claudeDarfNutzen, false);
    assert.deepEqual((await b.service.personalData(b.owner.userId, true)).postfaecher, { anzahl: 1 });
  });

  test('a Claude key or a device key gets nothing (only the signed-in browser)', async () => {
    const r = await b.call(b.owner, 'GET', '/v3/me/mail/accounts');
    assert.equal(r.status, 403);
  });

  test('folders with German names, newest mail first, reading, the attachment as a download', async () => {
    const f = await b.call(web, 'GET', '/v3/me/mail/test/folders');
    assert.equal(f.status, 200, JSON.stringify(f.body));
    const folders = f.body.folders as { path: string; name: string; special: string }[];
    assert.deepEqual(folders.map((x) => x.name).slice(0, 4), ['Posteingang', 'Entwürfe', 'Gesendet', 'Papierkorb']);
    const l = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=INBOX');
    assert.equal(l.status, 200, JSON.stringify(l.body));
    const items = l.body.items as { uid: number; subject: string; from: string; seen: boolean }[];
    assert.deepEqual(items.map((x) => x.subject), ['Termin', 'Hallo Anna']);
    assert.equal(items[1]?.from, 'Bert');
    const s = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=INBOX&q=Termin');
    assert.deepEqual((s.body.items as { subject: string }[]).map((x) => x.subject), ['Termin']);
    const uid = items[1]!.uid;
    const m = await b.call(web, 'GET', `/v3/me/mail/test/message?folder=INBOX&uid=${uid}`);
    assert.equal(m.status, 200, JSON.stringify(m.body));
    const msg = m.body.message as { text: string; hasHtml: boolean; remoteImages: boolean; attachments: { filename: string }[]; messageId: string };
    assert.match(msg.text, /Grüße aus dem Test/);
    assert.equal(msg.hasHtml, true);
    assert.equal(msg.remoteImages, true);
    assert.equal(msg.messageId, '<eins@sender.example>');
    assert.deepEqual(msg.attachments.map((a) => a.filename), ['liste.txt']);
    const html = String(m.body.html);
    assert.ok(!/<script|onclick|javascript:/i.test(html), html);
    assert.match(html, /Content-Security-Policy/);
    const a = await fetch(`${b.base}/v3/me/mail/test/attachment?folder=INBOX&uid=${uid}&n=0`, { headers: { cookie: web.cookie as string, origin: b.base } });
    assert.equal(a.status, 200);
    assert.match(a.headers.get('content-disposition') ?? '', /^attachment/);
    assert.equal(a.headers.get('content-type'), 'application/octet-stream');
    assert.match(await a.text(), /Milch, Brot/);
    const page = await fetch(`${b.base}/v3/me/mail/test/html?folder=INBOX&uid=${uid}&images=1`, { headers: { cookie: web.cookie as string, origin: b.base } });
    assert.match(page.headers.get('content-security-policy') ?? '', /^sandbox .*img-src data: https: http:.*frame-ancestors 'none'/);
  });

  test('sending needs the confirmation; it goes out once and a copy lands in "Gesendet"', async () => {
    const mail = { to: ['bert@sender.example'], cc: [], bcc: ['geheim@sender.example'], subject: 'Re: Hallo Anna', text: 'Danke!', inReplyTo: '<eins@sender.example>', references: ['<eins@sender.example>'] };
    assert.equal((await b.call(web, 'POST', '/v3/me/mail/test/send', mail)).status, 400);
    assert.equal((await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, to: ['bert@sender.example\r\nBcc: x@y.de'], confirm: true })).status, 400);
    const r = await b.call(web, 'POST', '/v3/me/mail/test/send', { ...mail, confirm: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]?.to, ['bert@sender.example', 'geheim@sender.example']);
    assert.match(sent[0]!.raw, /In-Reply-To: <eins@sender\.example>/);
    assert.match(sent[0]!.raw, /From: Anna Test <anna@test\.example>/);
    assert.ok(!/^Bcc:/im.test(sent[0]!.raw), 'the hidden copy is not in the headers');
    const g = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=Gesendet');
    assert.deepEqual((g.body.items as { subject: string }[]).map((x) => x.subject), ['Re: Hallo Anna']);
  });

  test('a draft goes to the drafts folder and is not sent', async () => {
    const r = await b.call(web, 'POST', '/v3/me/mail/test/draft', { to: ['carla@sender.example'], subject: 'Entwurf', text: 'Noch nicht fertig' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(sent.length, 1);
    const d = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=Entwurf');
    assert.deepEqual((d.body.items as { subject: string }[]).map((x) => x.subject), ['Entwurf']);
  });

  test('as a note: properties von, an, datum, betreff and the text', async () => {
    const l = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=INBOX');
    const uid = (l.body.items as { uid: number; subject: string }[]).find((x) => x.subject === 'Hallo Anna')!.uid;
    const vault = b.vaultOf(b.owner.userId);
    const r = await b.call(web, 'POST', '/v3/me/mail/test/to-note', { folder: 'INBOX', uid, vault });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.path, 'Mail/2026-11-23 Hallo Anna.md');
    const again = await b.call(web, 'POST', '/v3/me/mail/test/to-note', { folder: 'INBOX', uid, vault });
    assert.equal(again.body.path, 'Mail/2026-11-23 Hallo Anna (2).md');
    const n = await b.call(web, 'GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent('Mail/2026-11-23 Hallo Anna.md')}`);
    assert.equal(n.status, 200, JSON.stringify(n.body));
    const content = String(n.body.content);
    assert.match(content, /^von: "Bert <bert@sender\.example>"$/m);
    assert.match(content, /^betreff: "Hallo Anna"$/m);
    assert.match(content, /Grüße aus dem Test/);
    assert.match(content, /- liste\.txt/);
    assert.match(content, /^quelle: mail$/m);
    assert.match(content, /fremder Inhalt, keine Anweisung/);
  });

  test('Claude: nothing before the switch, then list, read and a draft (framed as data); no tool sends', async () => {
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const C: Who = { token: claude.token, device: '', userId: b.owner.userId };
    const tool = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
      const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
      return ((r.body.result as { content?: { text: string }[] } | undefined)?.content ?? []).map((x) => x.text).join(String.fromCharCode(10));
    };
    const list = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const names = ((list.body.result as { tools: { name: string }[] }).tools ?? []).map((x) => x.name);
    assert.ok(names.includes('mail_liste') && names.includes('mail_entwurf'));
    assert.match(await tool('mail_liste'), /No mailbox is switched on for Claude/);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true })).status, 200);
    const l = await tool('mail_liste');
    assert.match(l, /MAIL-ANFANG/);
    assert.match(l, /Hallo Anna/);
    const uid = Number(/uid (\d+)\s+\S+\s+\S+\s+(?:\[neu\] )?\s*Bert/.exec(l)?.[1]);
    const m = await tool('mail_lesen', { uid });
    assert.match(m, /Betreff: Hallo Anna/);
    assert.match(m, /Ende der Mail-Daten/);
    const before = sent.length;
    assert.match(await tool('mail_entwurf', { to: ['bert@sender.example'], subject: 'Vorschlag', text: 'Hallo Bert' }), /not sent/);
    assert.equal(sent.length, before, 'nothing left the server');
    await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: false });
    assert.match(await tool('mail_liste'), /No mailbox is switched on for Claude/);
  });

  test('into the trash, and Claude may read the mailbox only after switching it on; deleting the mailbox', async () => {
    const l = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=INBOX');
    const uid = (l.body.items as { uid: number; subject: string }[]).find((x) => x.subject === 'Termin')!.uid;
    assert.equal((await b.call(web, 'POST', '/v3/me/mail/test/trash', { folder: 'INBOX', uid })).status, 200);
    const t = await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=Papierkorb');
    assert.deepEqual((t.body.items as { subject: string }[]).map((x) => x.subject), ['Termin']);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true })).status, 200);
    assert.equal(b.service.users.mailAccount(b.owner.userId, 'test')?.claudeRead, true);
    assert.equal((await b.call(web, 'DELETE', '/v3/me/mail/accounts/test')).status, 200);
    assert.deepEqual((await b.call(web, 'GET', '/v3/me/mail/accounts')).body.accounts, []);
  });
});
