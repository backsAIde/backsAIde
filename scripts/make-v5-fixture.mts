/**
 * Builds the 5.x test data folder for the 6.0 migration tests (packages/server/test/fixtures/v5.6.2/).
 *
 * It runs the real 5.6.2 server code paths (Service, Keystore, Vault, FileStore, License, MfaStore, SkillStore), so the
 * fixture is exactly what a 5.6.2 server leaves on disk. It only works against the 5.6.2 source (commit 8f9f055 or
 * tag v5.6.2): run it in a checkout of that version with
 *   node --import tsx scripts/make-v5-fixture.mts <target folder>
 * The 6.0 source has a different Service and 7.0 has no licence module (src/license/license.ts) any more, so this script
 * does not run on the current source; it is kept as a record of how the committed fixture was made.
 * Every key and code in the fixture is test material only (made with a throw-away Ed25519 key pair).
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Service } from '../packages/server/src/service.ts';
import { issueLicenseCode } from '../packages/server/src/license/license.ts';
import { hotp, unbase32 } from '../packages/server/src/mfa.ts';
import { checkOperator } from '../packages/server/src/operator.ts';

const target = resolve(process.argv[2] ?? 'packages/server/test/fixtures/v5.6.2');
const dataDir = join(target, 'data');
await rm(target, { recursive: true, force: true });
await mkdir(dataDir, { recursive: true });

const pair = generateKeyPairSync('ed25519');
const publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privateKeyPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let clock = Date.UTC(2026, 10, 10, 9, 0, 0);
const service = new Service({ dataDir, publicKeyPem, mfaNow: () => clock });
const ownerToken = 'Q2xhdWRlLTYuMC1GaXh0dXJlLU93bmVyLUtleS0wMDE';
await service.initialize('Erstes Gerät', ownerToken);

const ownerDevice = 'a'.repeat(32);
const phoneDevice = 'b'.repeat(32);
const owner = await service.authenticate(ownerToken, '127.0.0.1');
if (!owner || typeof owner === 'string') throw new Error('owner key does not open the fixture');
await service.license.touch(ownerDevice, 'Laptop', owner.tokenId, 'app');

const phone = await service.addToken('Handy von Erika');
await service.license.touch(phoneDevice, 'Handy von Erika', phone.id, 'app');
const claude = await service.addToken('Claude 2026-11-10 09:00', { mcp: true });
const { deviceIdFor } = await import('../packages/server/src/license/license.ts');
await service.license.touch(deviceIdFor(claude.id), 'Claude (MCP)', claude.id, 'claude', owner.tokenId);
const reserve = await service.createReserve();
await service.confirmReserve(reserve.id);

const op = checkOperator({ kind: 'person', name: 'Erika Muster', street: 'Hauptstr. 1', zip: '76767', city: 'Hagenbach', country: 'Deutschland', email: 'erika@example.org', accepted: true, publish: false });
if (!op.ok) throw new Error('operator form');
await service.setOperator(op.value, op.publish);

// Second factor on: the owner's laptop is approved, the phone too.
const begin = await service.mfa.begin('Erika');
const code = hotp(unbase32(begin.secret), Math.floor(clock / 30000));
const backup = await service.mfaActivate(code);
if (!backup || backup === 'rate-limited') throw new Error('mfa activation');
await service.mfa.approve(phoneDevice);

const serverId = service.license.serverId;
const licenseCode = issueLicenseCode(privateKeyPem, serverId, 10);
const redeemed = await service.license.redeem(licenseCode);
if (!redeemed.ok) throw new Error('licence code');

// Attachments: one picture, one other file.
const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const pic = await service.files.put(png, 'Skizze.png');
const pdf = await service.files.put(Buffer.from('%PDF-1.4\n% fixture\n'), 'Rechnung März.pdf');

const notes: Record<string, string> = {
  'Willkommen.md': '---\ntags: [start, projekt/alpha]\naliases: [Start]\n---\n# Willkommen\n\nSiehe [[Projekte/Alpha]] und [[Ideen#Liste]].\n',
  'Projekte/Alpha.md': `# Alpha\n\n- [ ] Plan schreiben\n- [x] Treffen\n\n![Skizze](bsa:${pic.hash})\n[Rechnung](bsa:${pdf.hash})\n\nEin Absatz. ^absatz1\n`,
  'Ideen.md': '# Ideen\n\n## Liste\n\n#idee Erste Idee mit Ümlaut.\n',
  'Archiv/Alt.md': 'Alte Notiz, wird gelöscht.\n',
  'Tagebuch/2026-11-10.md': 'Heute: [[Willkommen|Start]] gelesen. #tagebuch\n',
};
for (const [p, c] of Object.entries(notes)) {
  const r = await service.save(p, c, null, false);
  if (!r.ok) throw new Error(`save ${p}`);
  clock += 60_000;
}
// Versions: Ideen.md is changed twice.
for (const extra of ['\n- zweite Idee\n', '\n- dritte Idee\n']) {
  const cur = service.vault.get('Ideen.md');
  if (!cur) throw new Error('Ideen.md');
  const r = await service.save('Ideen.md', cur.content + extra, cur.rev, false);
  if (!r.ok) throw new Error('version');
}
// Trash: Archiv/Alt.md is deleted.
const alt = service.vault.get('Archiv/Alt.md');
if (!alt) throw new Error('Alt.md');
await service.remove('Archiv/Alt.md', alt.rev);

await service.setSettings({ theme: 'dark', editor: { fontSize: 15 } });

const fixture = {
  madeWith: '5.6.2 (commit 8f9f055), scripts/make-v5-fixture.mts',
  note: 'Test material only. The keys below open nothing but this folder; the Ed25519 key pair was made for the fixture.',
  publicKeyPem,
  privateKeyPem,
  serverId,
  tokens: { owner: ownerToken, phone: phone.token, claude: claude.token, reserve: reserve.token },
  keyIds: { owner: owner.tokenId, phone: phone.id, claude: claude.id, reserve: reserve.id },
  devices: { owner: ownerDevice, phone: phoneDevice, claude: deviceIdFor(claude.id) },
  mfaSecret: begin.secret,
  mfaBackup: backup,
  licenseCode,
  attachments: { picture: pic.hash, pdf: pdf.hash },
  liveNotes: Object.keys(notes).filter((p) => p !== 'Archiv/Alt.md').sort(),
  trash: ['Archiv/Alt.md'],
  revision: service.vault.revision,
};
await writeFile(join(target, 'fixture.json'), `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`fixture written to ${target} (rev ${fixture.revision}, server ${serverId})`);
