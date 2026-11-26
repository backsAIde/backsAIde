import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Starts the built server (dist/backsaide-server.cjs, the program that is shipped) on a free port with a fresh data
 * folder and prepares it like a real owner would: operator data, second factor, a shared vault, a second
 * person who may only read there, and a few notes. Test data only (example.org), nothing of the owner.
 */

export interface E2EState {
  base: string;
  ownerToken: string;
  ownerCodes: string[];
  ownerSecret: string;
  readerToken: string;
  readerCodes: string[];
  readerName: string;
  teamId: string;
  personalId: string;
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function unbase32(s: string): Buffer {
  let bits = 0;
  let v = 0;
  const out: number[] = [];
  for (const c of s.replace(/[\s=-]/g, '').toUpperCase()) {
    v = (v << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((v >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** TOTP code (RFC 6238, 30 s, 6 digits) for `step` steps from now. */
export function totp(secret: string, step = 0): string {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + step));
  const h = createHmac('sha1', unbase32(secret)).update(c).digest();
  const o = (h[h.length - 1] ?? 0) & 15;
  const n = (((h[o] ?? 0) & 0x7f) << 24) | ((h[o + 1] ?? 0) << 16) | ((h[o + 2] ?? 0) << 8) | (h[o + 3] ?? 0);
  return String(n % 1_000_000).padStart(6, '0');
}

async function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => (typeof a === 'object' && a ? res(a.port) : rej(new Error('no port'))));
    });
  });
}

export class Client {
  cookie = '';
  secret = '';
  constructor(readonly base: string, readonly token: string | null, readonly device: string) {}
  async call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(this.token && !this.cookie ? { authorization: `Bearer ${this.token}`, 'x-device': this.device } : {}),
        ...(this.secret && !this.cookie ? { 'x-device-secret': this.secret } : {}),
        // Requests with the cookie come from the page itself, as a browser would say (6.2, review 6.1 IR-5).
        ...(this.cookie ? { cookie: this.cookie, origin: this.base } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const s = res.headers.get('x-device-secret');
    if (s) this.secret = s;
    const sc = res.headers.getSetCookie();
    if (sc.length) this.cookie = sc.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as T };
  }
}

export function must<T>(r: { status: number; body: T }, what: string, ok = [200, 201]): T {
  if (!ok.includes(r.status)) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

export async function startServer(): Promise<{ state: E2EState; proc: ChildProcess; dataDir: string }> {
  const root = resolve(import.meta.dirname, '../../..');
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-e2e-'));
  const port = await freePort();
  const ownerToken = randomBytes(32).toString('base64url');
  const presetFile = join(dataDir, '..', `bsa-e2e-key-${port}.txt`);
  await writeFile(presetFile, ownerToken);
  // 7.5.1: a backup folder from the environment (beside the data folder, never inside it), so the e2e server looks like
  // a configured server and its admin sessions show no "no backup folder" banner.
  const backupDir = await mkdtemp(join(tmpdir(), 'bsa-e2e-backup-'));
  const proc = spawn(process.execPath, [join(root, 'dist', 'backsaide-server.cjs'), 'serve'], {
    env: { ...process.env, BSA_DATA: dataDir, BSA_PORT: String(port), BSA_HOST: '127.0.0.1', BSA_PRESET_TOKEN_FILE: presetFile, BSA_BACKUP_DIR: backupDir, BSA_UPDATE_CHECK: '0', BSA_EXTRA_EXTENSIONS: join(import.meta.dirname, 'fixtures', 'ext') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout?.on('data', (d: Buffer) => (log += d.toString()));
  proc.stderr?.on('data', (d: Buffer) => (log += d.toString()));
  const base = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}/v2/health`)).ok) break;
    } catch {
      /* not yet */
    }
    if (i > 100) throw new Error(`server did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const owner = new Client(base, ownerToken, 'e2e0'.repeat(8));
  must(await owner.call('POST', '/v2/operator', { kind: 'person', name: 'Erika Muster', street: 'Musterweg 1', zip: '12345', city: 'Musterstadt', country: 'Deutschland', email: 'erika@example.org', accepted: true, publish: false }), 'operator');
  const begin = must(await owner.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa begin');
  const act = must(await owner.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(begin.secret) }), 'mfa activate');
  // A browser session of the owner for the admin routes (browser only), with one of the backup codes.
  const web = new Client(base, null, '');
  must(await web.call('POST', '/v2/session', { token: ownerToken, code: act.backup[0] }), 'owner session');
  const me = must(await web.call<{ vaults: { id: string; kind: string }[] }>('GET', '/v3/me'), 'me');
  const personalId = me.vaults.find((v) => v.kind === 'personal')?.id ?? '';
  const team = must(await web.call<{ vault: { id: string } }>('POST', '/v3/vaults', { name: 'Team' }), 'team');
  const readerName = 'Rita Leser';
  const made = must(await web.call<{ id: string; pairing: { code: string } }>('POST', '/v3/users', { name: readerName, role: 'member' }), 'user');
  must(await web.call('PUT', `/v3/vaults/${team.vault.id}/members/${made.id}`, { role: 'reader' }), 'member');
  const paired = must(await new Client(base, null, '').call<{ token: string }>('POST', '/v2/pair', { code: made.pairing.code, label: 'Rita Laptop' }), 'pair');
  const reader = new Client(base, paired.token, 'e2e1'.repeat(8));
  const rb = must(await reader.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'reader mfa');
  const ra = must(await reader.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(rb.secret) }), 'reader mfa on');
  const put = (v: string, path: string, content: string) => web.call('PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null });
  must(await put(personalId, 'Start.md', '# Start\n\nWillkommen. Siehe [[Projekte/Plan]] und #idee.\n'), 'note');
  must(await put(personalId, 'Projekte/Plan.md', '---\ntags: [projekt]\nstatus: offen\n---\n# Plan\n\n## Ziele\n\n- [ ] erstes Ziel\n- [x] erledigt\n\nZurück zu [[Start]].\n'), 'note');
  must(await put(personalId, 'Einkauf.md', 'Milch, Brot\n'), 'note');
  must(await put(team.vault.id, 'Teamplan.md', '# Teamplan\n\nNur zum Lesen für Rita.\n'), 'team note');
  return {
    proc,
    dataDir,
    state: { base, ownerToken, ownerCodes: act.backup.slice(1), ownerSecret: begin.secret, readerToken: paired.token, readerCodes: ra.backup, readerName, teamId: team.vault.id, personalId },
  };
}
