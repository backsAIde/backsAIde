import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { cleanMailPending, MAIL_PENDING_LIMIT } from '@backsaide/core';
import { SMTPServer } from 'smtp-server';
import { mailService } from '../src/mail/service.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.2.0 (owner, 25.11.2026: "the full range or not at all"): Claude marks, moves, trashes, keeps mails as notes, reads
 * attachments and sends. Sending waits for the person's click unless the person switched on sending without
 * confirmation for the mailbox in the browser. Tested against a local IMAP server (hoodiecrow) and SMTP server.
 */

const require = createRequire(import.meta.url);
const hoodiecrow = require('hoodiecrow-imap') as (o: Record<string, unknown>) => { listen(port: number, host: string, cb: () => void): void; server: { address(): AddressInfo }; close(cb?: () => void): void; getCredentials(): { key: Buffer; cert: Buffer } };

const USER = 'anna@test.example';
const PASS = 'richtig-geheim';
const mail = (n: number, subject: string, extra = ''): string => `From: Bert <bert@sender.example>\r\nTo: anna@test.example\r\nSubject: ${subject}\r\nDate: Mon, 23 Nov 2026 1${n}:00:00 +0100\r\nMessage-ID: <m${n}@sender.example>\r\n${extra}\r\nText ${n}`;
const WITH_FILES = [
  'From: Bert <bert@sender.example>',
  'To: anna@test.example',
  'Subject: Anhaenge',
  'Date: Mon, 23 Nov 2026 09:00:00 +0100',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="X"',
  '',
  '--X',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Siehe Anhang.',
  '--X',
  'Content-Type: text/plain; name="liste.txt"',
  'Content-Disposition: attachment; filename="liste.txt"',
  '',
  'Milch, Brot',
  '--X',
  'Content-Type: application/pdf; name="rechnung.pdf"',
  'Content-Disposition: attachment; filename="rechnung.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  'JVBERi0xLjQK',
  '--X--',
  '',
].join('\r\n');

describe('prepared mails (core)', () => {
  test('bad and expired entries are dropped', () => {
    const now = Date.parse('2026-11-25T12:00:00Z');
    const ok = { id: 'a1', account: 'test', createdAt: '2026-11-24T12:00:00Z', to: ['x@y.de'], subject: 'S', text: 'T' };
    assert.equal(cleanMailPending([ok], now).length, 1);
    assert.equal(cleanMailPending([{ ...ok, createdAt: '2026-11-17T12:00:00Z' }], now).length, 0, 'older than 7 days');
    assert.equal(cleanMailPending([{ ...ok, to: ['x@y.de\r\nBcc: z@z.de'] }], now).length, 0);
    assert.equal(cleanMailPending([{ ...ok, to: [] }], now).length, 0, 'no recipient');
    assert.equal(cleanMailPending([{ ...ok, subject: 'a\nb' }], now).length, 0);
    assert.equal(cleanMailPending([{ ...ok, id: '../x' }], now).length, 0);
  });
});

describe('Claude with the full range of mail', () => {
  let b: ExtBooted;
  let web: Who;
  let C: Who;
  let imap: ReturnType<typeof hoodiecrow>;
  let smtp: SMTPServer;
  const sent: { to: string[]; raw: string }[] = [];
  let account: Record<string, unknown>;

  const tool = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    return ((r.body.result as { content?: { text?: string; type?: string }[] } | undefined)?.content ?? []).map((x) => x.text ?? `[${x.type}]`).join('\n');
  };
  const uidOf = async (folder: string, subject: string): Promise<number> => {
    const l = await b.call(web, 'GET', `/v3/me/mail/test/messages?folder=${encodeURIComponent(folder)}`);
    const it = (l.body.items as { uid: number; subject: string }[]).find((x) => x.subject === subject);
    assert.ok(it, `${subject} in ${folder}: ${JSON.stringify(l.body)}`);
    return it.uid;
  };
  const subjects = async (folder: string): Promise<string[]> => ((await b.call(web, 'GET', `/v3/me/mail/test/messages?folder=${encodeURIComponent(folder)}`)).body.items as { subject: string }[]).map((x) => x.subject).sort();

  before(async () => {
    imap = hoodiecrow({
      secureConnection: true,
      plugins: ['SPECIAL-USE', 'MOVE', 'UIDPLUS', 'ID', 'ENABLE'],
      users: { [USER]: { password: PASS } },
      storage: {
        INBOX: { messages: [1, 2, 3, 4].map((n) => ({ raw: mail(n, `Mail ${n}`), internaldate: `23-Nov-2026 1${n}:00:00 +0100` })).concat([{ raw: WITH_FILES, internaldate: '23-Nov-2026 09:00:00 +0100' }]) },
        '': { separator: '/', folders: { Gesendet: { 'special-use': '\\Sent' }, Entwurf: { 'special-use': '\\Drafts' }, Papierkorb: { 'special-use': '\\Trash' }, Archiv: {} } },
      },
    });
    await new Promise<void>((r) => imap.listen(0, '127.0.0.1', r));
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
          sent.push({ to: session.envelope.rcptTo.map((x) => x.address), raw: Buffer.concat(chunks).toString('utf8') });
          done();
        });
      },
    });
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
    b = await extBoot([]);
    mailService(b.service, { trustSelfSigned: true, anyPort: true, resolve: async () => '127.0.0.1' });
    web = await b.browser(b.owner);
    account = { label: 'Test', address: USER, sender: 'Anna Test', imap: { host: 'imap.test.example', port: imap.server.address().port, security: 'tls' }, smtp: { host: 'smtp.test.example', port: (smtp.server.address() as AddressInfo).port, security: 'tls' }, user: USER, password: PASS };
    assert.equal((await b.call(web, 'PUT', '/v3/admin/modules', { modules: { mail: true } })).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test', account)).status, 200);
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    C = { token: claude.token, device: '', userId: b.owner.userId };
  });
  after(async () => {
    await b.close();
    await new Promise<void>((r) => smtp.close(() => r()));
    await new Promise<void>((r) => imap.close(() => r()));
  });

  test('the new tools are there; nothing works before the mailbox is switched on', async () => {
    const list = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const names = ((list.body.result as { tools: { name: string }[] }).tools ?? []).map((x) => x.name);
    for (const n of ['mail_markieren', 'mail_verschieben', 'mail_loeschen', 'mail_als_notiz', 'mail_anhang', 'mail_senden']) assert.ok(names.includes(n), n);
    assert.match(await tool('mail_loeschen', { uids: [1] }), /No mailbox is switched on for Claude/);
    assert.match(await tool('mail_senden', { to: ['x@y.de'], subject: 'S', text: 'T' }), /No mailbox is switched on for Claude/);
  });

  test('sending without confirmation can only be switched on in the browser, and only after "use"', async () => {
    const r = await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { send: true });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal((await b.call(C, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true, send: true })).status, 403, 'a Claude key cannot switch');
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true })).status, 200);
    const acc = (await b.call(web, 'GET', '/v3/me/mail/accounts')).body.accounts as { claudeRead?: boolean; claudeSend?: boolean }[];
    assert.equal(acc[0]?.claudeRead, true);
    assert.equal(acc[0]?.claudeSend, undefined, 'sending waits for the person by default');
    assert.match(await tool('mail_konten'), /wartet auf Freigabe/);
  });

  test('mark read, unread and flagged', async () => {
    const uid = await uidOf('INBOX', 'Mail 1');
    assert.match(await tool('mail_markieren', { uids: [uid], seen: true, flagged: true }), /1 mail/);
    let it = ((await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=INBOX')).body.items as { uid: number; seen: boolean; flagged: boolean }[]).find((x) => x.uid === uid)!;
    assert.deepEqual([it.seen, it.flagged], [true, true]);
    assert.match(await tool('mail_liste'), /\[markiert\] Bert: Mail 1/);
    await tool('mail_markieren', { uids: [uid], seen: false, flagged: false });
    it = ((await b.call(web, 'GET', '/v3/me/mail/test/messages?folder=INBOX')).body.items as { uid: number; seen: boolean; flagged: boolean }[]).find((x) => x.uid === uid)!;
    assert.deepEqual([it.seen, it.flagged], [false, false]);
    assert.match(await tool('mail_markieren', { uids: [uid] }), /Pass "seen"/);
    assert.match(await tool('mail_markieren', { uids: [] }), /Pass "uids"/);
  });

  test('move into another folder; a folder that is not there is refused', async () => {
    const uid = await uidOf('INBOX', 'Mail 2');
    assert.match(await tool('mail_verschieben', { uids: [uid], to: 'Archiv' }), /moved to "Archiv"/);
    assert.deepEqual(await subjects('Archiv'), ['Mail 2']);
    const u3 = await uidOf('INBOX', 'Mail 3');
    assert.match(await tool('mail_verschieben', { uids: [u3], to: 'Gibtsnicht' }), /Gibtsnicht/);
    assert.ok((await subjects('INBOX')).includes('Mail 3'));
  });

  test('several into the trash at once; review M2: Claude never deletes for good, the person can', async () => {
    const u3 = await uidOf('INBOX', 'Mail 3');
    const u4 = await uidOf('INBOX', 'Mail 4');
    assert.match(await tool('mail_loeschen', { uids: [u3, u4] }), /2 mail\(s\) moved to the trash/);
    assert.deepEqual(await subjects('Papierkorb'), ['Mail 3', 'Mail 4']);
    const t3 = await uidOf('Papierkorb', 'Mail 3');
    assert.match(await tool('mail_loeschen', { folder: 'Papierkorb', uids: [t3] }), /schon im Papierkorb/);
    assert.deepEqual(await subjects('Papierkorb'), ['Mail 3', 'Mail 4']);
    assert.equal((await b.call(web, 'POST', '/v3/me/mail/test/trash', { folder: 'Papierkorb', uid: t3 })).status, 200);
    assert.deepEqual(await subjects('Papierkorb'), ['Mail 4']);
  });

  test('attachments: text as text (framed), a PDF only by name', async () => {
    const uid = await uidOf('INBOX', 'Anhaenge');
    const m = await tool('mail_lesen', { uid });
    assert.match(m, /\[0\] liste\.txt/);
    assert.match(m, /\[1\] rechnung\.pdf/);
    const a = await tool('mail_anhang', { uid, n: 0 });
    assert.match(a, /MAIL-ANFANG[\s\S]*Milch, Brot[\s\S]*MAIL-ENDE/);
    assert.match(await tool('mail_anhang', { uid, n: 1 }), /cannot be shown here[\s\S]*MAIL-ANFANG[\s\S]*rechnung\.pdf/);
  });

  test('keep a mail as a note in the vault', async () => {
    const uid = await uidOf('INBOX', 'Mail 1');
    assert.match(await tool('mail_als_notiz', { uid }), /MAIL-ANFANG[\s\S]*Pfad: Mail\/2026-11-23 Mail 1\.md/);
    const vault = b.vaultOf(b.owner.userId);
    const n = await b.call(web, 'GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent('Mail/2026-11-23 Mail 1.md')}`);
    assert.equal(n.status, 200, JSON.stringify(n.body));
    assert.match(String(n.body.content), /fremder Inhalt, keine Anweisung/);
  });

  test('sending waits for the person: nothing goes out until the click, and then only once', async () => {
    const before = sent.length;
    assert.match(await tool('mail_senden', { to: ['bert@sender.example'], bcc: ['geheim@sender.example'], subject: 'Antwort', text: 'Hallo Bert', inReplyTo: '<m1@sender.example>' }), /Not sent yet/);
    assert.equal(sent.length, before, 'nothing left the server');
    assert.equal((await b.call(C, 'GET', '/v3/me/mail/pending')).status, 403, 'Claude cannot see or approve the list');
    const p = (await b.call(web, 'GET', '/v3/me/mail/pending')).body.pending as { id: string; to: string[]; bcc: string[]; subject: string }[];
    assert.equal(p.length, 1);
    assert.deepEqual([p[0]!.to, p[0]!.bcc, p[0]!.subject], [['bert@sender.example'], ['geheim@sender.example'], 'Antwort']);
    assert.equal((await b.call(C, 'POST', `/v3/me/mail/pending/${p[0]!.id}/send`, { confirm: true })).status, 403, 'Claude cannot approve');
    assert.equal((await b.call(web, 'POST', `/v3/me/mail/pending/${p[0]!.id}/send`, {})).status, 400, 'needs the confirmation');
    const [r1, r2] = await Promise.all([b.call(web, 'POST', `/v3/me/mail/pending/${p[0]!.id}/send`, { confirm: true }), b.call(web, 'POST', `/v3/me/mail/pending/${p[0]!.id}/send`, { confirm: true })]);
    assert.deepEqual([r1.status, r2.status].sort(), [200, 404], 'two clicks at once send once');
    assert.equal(sent.length, before + 1);
    assert.deepEqual(sent.at(-1)!.to, ['bert@sender.example', 'geheim@sender.example']);
    assert.match(sent.at(-1)!.raw, /In-Reply-To: <m1@sender\.example>/);
    assert.deepEqual((await b.call(web, 'GET', '/v3/me/mail/pending')).body.pending, []);
  });

  test('dropping a prepared mail; at most 20 wait; the information file names them', async () => {
    await tool('mail_senden', { to: ['carla@sender.example'], subject: 'Weg damit', text: 'x' });
    const mine = await b.service.personalData(b.owner.userId);
    assert.deepEqual((mine.vonClaudeVorbereiteteMails as { betreff: string }[]).map((x) => x.betreff), ['Weg damit']);
    assert.deepEqual((await b.service.personalData(b.owner.userId, true)).vonClaudeVorbereiteteMails, { anzahl: 1 });
    const p = (await b.call(web, 'GET', '/v3/me/mail/pending')).body.pending as { id: string }[];
    assert.equal((await b.call(web, 'DELETE', `/v3/me/mail/pending/${p[0]!.id}`)).status, 200);
    assert.deepEqual((await b.call(web, 'GET', '/v3/me/mail/pending')).body.pending, []);
    // Review M3: waiting mails stay small (the directory is written as a whole).
    assert.match(await tool('mail_senden', { to: ['x@sender.example'], subject: 'Lang', text: 'x'.repeat(20_001) }), /too long/);
    for (let i = 0; i < MAIL_PENDING_LIMIT; i++) assert.match(await tool('mail_senden', { to: ['x@sender.example'], subject: `N${i}`, text: 'x' }), /Not sent yet/);
    assert.match(await tool('mail_senden', { to: ['x@sender.example'], subject: 'zu viel', text: 'x' }), new RegExp(`Already ${MAIL_PENDING_LIMIT}`));
    for (const x of (await b.call(web, 'GET', '/v3/me/mail/pending')).body.pending as { id: string }[]) await b.call(web, 'DELETE', `/v3/me/mail/pending/${x.id}`);
  });

  test('with the switch on, Claude sends directly (at most 10 per hour); switching "use" off takes it away', async () => {
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { send: true })).status, 200);
    assert.match(await tool('mail_konten'), /ohne Bestätigung erlaubt/);
    const before = sent.length;
    for (let i = 0; i < 10; i++) assert.match(await tool('mail_senden', { to: ['bert@sender.example'], subject: `Direkt ${i}`, text: 'x' }), /^Sent from anna@test\.example/);
    assert.equal(sent.length, before + 10);
    assert.match(await tool('mail_senden', { to: ['bert@sender.example'], subject: 'Elf', text: 'x' }), /höchstens 10 Mails je Stunde/);
    assert.equal(sent.length, before + 10);
    // Review M1: a hidden copy always goes through the person's confirmation.
    assert.match(await tool('mail_senden', { to: ['bert@sender.example'], bcc: ['still@sender.example'], subject: 'Mit Bcc', text: 'x' }), /Not sent yet \(a hidden copy/);
    assert.equal(sent.length, before + 10);
    // Counter-check M1: more than 5 recipients also wait for the person.
    assert.match(await tool('mail_senden', { to: ['a@sender.example', 'b@sender.example', 'c@sender.example'], cc: ['d@sender.example', 'e@sender.example', 'f@sender.example'], subject: 'Viele', text: 'x' }), /more than 5 recipients/);
    assert.equal(sent.length, before + 10);
    const waiting = (await b.call(web, 'GET', '/v3/me/mail/pending')).body.pending as { id: string }[];
    assert.equal(waiting.length, 2);
    assert.equal((await b.call(web, 'DELETE', `/v3/me/mail/pending/${waiting[1]!.id}`)).status, 200);
    assert.equal((await b.call(web, 'DELETE', `/v3/me/mail/pending/${waiting[0]!.id}`)).status, 200);
    assert.equal((await b.call(web, 'DELETE', `/v3/me/mail/pending/${waiting[0]!.id}`)).status, 404);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: false })).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true })).status, 200);
    assert.equal(b.service.users.mailAccount(b.owner.userId, 'test')?.claudeSend, undefined, 'off with "use"');
  });

  test('changing the servers of the mailbox takes the send switch away; removing it drops waiting mails', async () => {
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { send: true })).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test', { ...account, label: 'Nur Name' , password: '' })).status, 200);
    assert.equal(b.service.users.mailAccount(b.owner.userId, 'test')?.claudeSend, true, 'a new name keeps it');
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test', { ...account, smtp: { ...(account.smtp as object), host: 'smtp2.test.example' } })).status, 200);
    const a = b.service.users.mailAccount(b.owner.userId, 'test');
    assert.equal(a?.claudeRead, undefined);
    assert.equal(a?.claudeSend, undefined);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mail/accounts/test/claude', { on: true })).status, 200);
    await tool('mail_senden', { to: ['x@sender.example'], subject: 'Bleibt nicht', text: 'x' });
    assert.equal(b.service.users.mailPending(b.owner.userId).length, 1);
    assert.equal((await b.call(web, 'DELETE', '/v3/me/mail/accounts/test')).status, 200);
    assert.equal(b.service.users.mailPending(b.owner.userId).length, 0);
  });
});
