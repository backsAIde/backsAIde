import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { NOTICE_GAP, consentHash } from '../src/app/applications.js';
import type { ApplyNotify } from '../src/storage/community.js';
import { boot, type Booted } from './support/collab-boot.js';

/**
 * 9.1.19 (owner, 19.12.2026): a mail to the admin for every new application, from the admin's own mailbox. The mail
 * names nobody (data minimisation), at most one per 10 minutes, and a failing mail never refuses the application.
 */

const open: Booted[] = [];
after(async () => {
  for (const b of open) await b.close();
});

interface Sent { n: ApplyNotify; subject: string; text: string }

async function start(probe = true): Promise<{ b: Booted; sent: Sent[]; clock: { t: number } }> {
  let clockRef: { t: number } = { t: 0 };
  const b = await boot(undefined, (clock) => {
    clockRef = clock;
    return { probe, probeNow: () => clock.t };
  });
  open.push(b);
  b.service.applications.setSettings({ enabled: true });
  // A mailbox needs the mail module (released by the admin); without it no notice is sent.
  await b.service.users.setServerModules({ mail: true }, { chosen: true });
  const sent: Sent[] = [];
  b.service.applications.sendNotice = async (n, subject, text) => {
    sent.push({ n, subject, text });
  };
  await b.service.users.putMailAccount(b.owner.userId, {
    id: 'privat', label: 'Privat', address: 'betreiber@example.org', sender: '', user: 'betreiber@example.org',
    imap: { host: 'imap.example.org', port: 993, security: 'tls' }, smtp: { host: 'smtp.example.org', port: 465, security: 'tls' },
  } as never);
  return { b, sent, clock: clockRef };
}

const applyAs = (b: Booted, name: string) =>
  b.call(null, 'POST', '/v3/apply', { name, message: 'Hallo, ich heiße Geheim', contact: 'geheim@example.net', consent: true, age16: true, consentHash: consentHash('de') });

describe('9.1.19 notice mail for new applications', () => {
  it('off by default: no mail', async () => {
    const { b, sent } = await start();
    assert.equal((await applyAs(b, 'Anna')).status, 201);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 0);
  });

  it('on: one mail to the chosen address, without any data of the person', async () => {
    const { b, sent } = await start();
    b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }, b.owner.userId);
    assert.equal((await applyAs(b, 'Bertha Beispiel')).status, 201);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 1);
    const m = sent[0];
    assert.ok(m);
    assert.deepEqual(m.n, { userId: b.owner.userId, accountId: 'privat', to: 'ich@example.org' });
    assert.match(m.subject, /Einladung/);
    for (const secret of ['Bertha', 'Beispiel', 'Geheim', 'geheim@example.net']) assert.ok(!`${m.subject}\n${m.text}`.includes(secret), secret);
  });

  it('at most one mail per 10 minutes', async () => {
    const { b, sent, clock } = await start();
    b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }, b.owner.userId);
    await applyAs(b, 'Carl');
    await applyAs(b, 'Dora');
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 1);
    // The applications run on the real clock: the last mail is moved back by the gap instead.
    void clock;
    (b.service.applications as unknown as { lastNotice: number }).lastNotice -= NOTICE_GAP;
    await applyAs(b, 'Emil');
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 2);
  });

  it('nothing is sent from a mailbox that is gone (simplify review 9.1.19)', async () => {
    const { b, sent } = await start();
    b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }, b.owner.userId);
    await b.service.users.deleteMailAccount(b.owner.userId, 'privat');
    assert.equal((await applyAs(b, 'Fritz')).status, 201);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 0);
  });

  it('nothing is sent once the mail module is switched off (security review 9.1.19)', async () => {
    const { b, sent } = await start();
    b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }, b.owner.userId);
    await b.service.users.setServerModules({ mail: false }, { chosen: true });
    assert.equal((await applyAs(b, 'Hanna')).status, 201);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 0);
  });

  it('an address the mail module would refuse is refused here too', async () => {
    const { b } = await start();
    assert.throws(() => b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'a(b)@example.org' } }, b.owner.userId));
  });

  it('a failing mail never refuses the application', async () => {
    const { b } = await start();
    b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }, b.owner.userId);
    b.service.applications.sendNotice = () => Promise.reject(new Error('smtp down'));
    const r = await applyAs(b, 'Fritz');
    assert.equal(r.status, 201);
    assert.ok(b.service.applications.list().open.some((a) => a.name === 'Fritz'));
  });

  it('only an own mailbox and a plain address; null switches it off; the setting survives as a sealed row', async () => {
    const { b } = await start();
    assert.throws(() => b.service.applications.setSettings({ notify: { accountId: 'fremd', to: 'ich@example.org' } }, b.owner.userId), /invalid/);
    assert.throws(() => b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org\r\nBcc: x@y.z' } }, b.owner.userId), /invalid/);
    assert.throws(() => b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'kein-at' } }, b.owner.userId), /invalid/);
    assert.throws(() => b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }), /invalid/, 'nobody named');
    b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }, b.owner.userId);
    assert.equal(b.service.applications.settings.notify?.to, 'ich@example.org');
    b.service.applications.setSettings({ intro: 'Willkommen' }, b.owner.userId);
    assert.equal(b.service.applications.settings.notify?.to, 'ich@example.org', 'other changes keep it');
    b.service.applications.setSettings({ notify: null }, b.owner.userId);
    assert.equal(b.service.applications.settings.notify, undefined);
  });

  it('a normal server says "Bewerbung" in the subject', async () => {
    const { b, sent } = await start(false);
    b.service.applications.setSettings({ notify: { accountId: 'privat', to: 'ich@example.org' } }, b.owner.userId);
    await applyAs(b, 'Gerda');
    await new Promise((r) => setImmediate(r));
    assert.match(sent[0]?.subject ?? '', /Bewerbung/);
  });
});
