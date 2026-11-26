/**
 * Builds the 6.9 test data folder for the 7.0 open-source tests (packages/server/test/fixtures/v6.9.0/).
 *
 * It runs the real 6.9.0 server code paths, so the fixture is exactly what a 6.9.0 server leaves on disk: a licence
 * state whose trial is over without free seats (6.9 refused every write with 402), a further user, an app device and
 * a Claude connection. It only works against the 6.9.0 source (commit dd011e6): run it in a checkout of that version with
 *   node --import tsx scripts/make-v69-fixture.mts <target folder>
 * The 7.0 source has no licence module any more, so this script is kept as a record of how the committed fixture was
 * made. Every key in the fixture is test material only (made with a throw-away Ed25519 key pair).
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
// @ts-expect-error the licence module exists in 6.9.0 only
import { deviceIdFor } from '../packages/server/src/license/license.ts';
import { Service } from '../packages/server/src/service.ts';

const target = resolve(process.argv[2] ?? 'packages/server/test/fixtures/v6.9.0');
const dataDir = join(target, 'data');
await rm(target, { recursive: true, force: true });
await mkdir(dataDir, { recursive: true });

const pair = generateKeyPairSync('ed25519');
const publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privateKeyPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

// 6.9 only: a trial of 0.5 s and no free seats, so the state on disk is "expired" (writes were refused with 402).
const service = new Service({ dataDir, publicKeyPem, license: { trialMs: 500, freeSeats: 0 } } as ConstructorParameters<typeof Service>[0]);
const ownerToken = 'T3BlblNvdXJjZS03LjAtRml4dHVyZS1Pd25lci1LZXk';
const first = await service.initialize('Erstes Gerät', ownerToken);
if (!first) throw new Error('initialize');
const owner = await service.authenticate(ownerToken, '127.0.0.1');
if (!owner || typeof owner === 'string') throw new Error('owner key does not open the fixture');
const license = (service as unknown as { license: { touch(...a: unknown[]): Promise<unknown>; acknowledge(k: string): Promise<boolean>; server(): { state: string }; serverId: string } }).license;
const ownerDevice = 'a'.repeat(32);
await license.touch(ownerDevice, 'Laptop', owner.tokenId, 'app');
await license.acknowledge('start');

const r = await service.save('Willkommen.md', '# Willkommen\n\nNotiz aus 6.9.\n', null, false);
if (!r.ok) throw new Error('save');

const phone = await service.addToken('Handy');
const phoneDevice = 'b'.repeat(32);
await license.touch(phoneDevice, 'Handy', phone.id, 'app');
const claude = await service.addToken('Claude 2026-11-19', { mcp: true });
await license.touch(deviceIdFor(claude.id), 'Claude (MCP)', claude.id, 'claude', owner.tokenId);

const member = await service.createUser('Erika', 'member');
const memberKey = await service.addToken('Erikas Handy', { userId: member.id });
const memberDevice = 'c'.repeat(32);
await license.touch(memberDevice, 'Erikas Handy', memberKey.id, 'app');

await new Promise((res) => setTimeout(res, 700));
await license.touch(ownerDevice, 'Laptop', owner.tokenId, 'app');
if (license.server().state !== 'expired') throw new Error(`state ${license.server().state}`);
if (!(await license.acknowledge('expiry'))) throw new Error('ack expiry');

const fixture = {
  madeWith: '6.9.0 (commit dd011e6), scripts/make-v69-fixture.mts',
  note: 'Test material only. The keys below open nothing but this folder; the Ed25519 key pair was made for the fixture.',
  licenceState: 'expired (trial over, no free seats): 6.9 refused writes with 402',
  publicKeyPem,
  privateKeyPem,
  serverId: license.serverId,
  ownerVault: service.ownerVault,
  memberId: member.id,
  memberVault: member.vaultId,
  tokens: { owner: ownerToken, phone: phone.token, claude: claude.token, member: memberKey.token },
  keyIds: { owner: owner.tokenId, phone: phone.id, claude: claude.id, member: memberKey.id },
  devices: { owner: ownerDevice, phone: phoneDevice, claude: deviceIdFor(claude.id), member: memberDevice },
};
await service.vaults.flush();
await writeFile(join(target, 'fixture.json'), `${JSON.stringify(fixture, null, 2)}\n`);
// Let the background steps of the first unlock (admin seals, key conversion) finish, then prove the folder opens again.
await new Promise((res) => setTimeout(res, 2000));
const check = new Service({ dataDir, publicKeyPem });
await check.initialize('Erstes Gerät');
const again = await check.authenticate(ownerToken, '127.0.0.1');
if (!again || typeof again === 'string') throw new Error('the fixture does not open again');
console.log(`fixture written to ${target} (server ${fixture.serverId})`);
process.exit(0);
