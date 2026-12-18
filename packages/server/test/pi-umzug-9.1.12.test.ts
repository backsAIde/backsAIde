import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropToDataOwner } from '../src/cli.js';

/**
 * 9.1.12 (move back to the Pi, 17.12.2026): `pair` and `emergency-code` run as root (Docker without `-u`) hand their
 * file to the owner of the data folder; the Linux installer does not force the web server way when only port 80 is
 * taken (Homematic on the Pi).
 */

function fakeProc(uid: number | undefined): { calls: string[]; proc: Parameters<typeof dropToDataOwner>[1] } {
  const calls: string[] = [];
  return {
    calls,
    proc: {
      getuid: uid === undefined ? undefined : () => uid,
      setgroups: (g: readonly (string | number)[]) => void calls.push(`groups ${g.length}`),
      setgid: (id: string | number) => void calls.push(`gid ${id}`),
      setuid: (id: string | number) => void calls.push(`uid ${id}`),
    } as Parameters<typeof dropToDataOwner>[1],
  };
}

test('9.1.12: pair and emergency-code give up root for the owner of the data folder before they write', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-drop-'));
  await writeFile(join(dir, 'pairings.json'), '[]');
  const owner = await stat(dir);
  // Not root (or Windows, no uid): nothing changes.
  for (const uid of [1000, undefined]) {
    const f = fakeProc(uid);
    await dropToDataOwner(dir, f.proc);
    assert.deepEqual(f.calls, []);
  }
  const root = fakeProc(0);
  await dropToDataOwner(dir, root.proc);
  if (owner.uid === 0) assert.deepEqual(root.calls, [], 'a folder of root: stays root');
  else assert.deepEqual(root.calls, ['groups 0', `gid ${owner.gid}`, `uid ${owner.uid}`], 'groups, then group, then user');
  const cli = readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8');
  for (const cls of ['Pairings', 'EmergencyCodes']) {
    assert.match(cli, new RegExp(`await dropToDataOwner\\(env\\.BSA_DATA \\?\\? './data'\\);\\s+made = await new ${cls}\\(`), `${cls}: drop before create`);
  }
  assert.doesNotMatch(cli, /chown\(/, 'no chown after writing as root');
});

test('9.1.12: Linux installer: only port 80 taken offers backsAIde on 443 with a DNS certificate', () => {
  const sh = readFileSync(new URL('../../../installer/linux/install.sh', import.meta.url), 'utf8');
  assert.match(sh, /\[ -n "\$users80" \] && \[ -z "\$users443" \]/, 'checks port 80 taken and 443 free');
  assert.match(sh, /if \[ "\$MODE" = home \] \|\| \[ "\$DNS_ONLY" = 1 \]; then/, 'skips the web server questions');
  assert.match(sh, /if \[ "\$DNS_ONLY" = 1 \]; then[\s\S]{0,200}c=2/, 'goes straight to the DNS record');
});
