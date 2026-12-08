/**
 * 8.8.0 (field test in Docker, 06.12.2026): `docker stop` sends SIGTERM to the start script, which runs as root and passes
 * the signal on to backsAIde under its own user. With `cap_drop: ALL` and no KILL capability that kill() failed with
 * EPERM, the start script crashed with an unhandled error and the server ended without a clean shutdown.
 * Every compose file must keep KILL, and the start script must not crash when the signal cannot be passed on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const NAS = join(import.meta.dirname, '..', '..', '..', 'installer', 'nas');

test('every NAS compose file adds the KILL capability next to the dropped ones', () => {
  const files = readdirSync(NAS).filter((f) => /^compose.*\.yaml$/.test(f));
  assert.ok(files.length >= 4, `compose files found: ${files.join(', ')}`);
  for (const f of files) {
    const text = readFileSync(join(NAS, f), 'utf8');
    const block = /cap_add:\s*\r?\n((?:\s+(?:-\s*\w+|#[^\n]*)\r?\n)+)/.exec(text);
    assert.ok(block, `${f}: cap_add block missing`);
    assert.match(block[1] ?? '', /-\s*KILL\b/, `${f}: KILL missing under cap_add`);
    assert.match(text, /cap_drop:\s*\r?\n\s+-\s*ALL/, `${f}: cap_drop ALL must stay`);
    // What keeps KILL harmless: own PID namespace, no new privileges for the uid-61000 child, read-only image.
    assert.match(text, /no-new-privileges:true/, `${f}: no-new-privileges must stay`);
    assert.match(text, /read_only:\s*true/, `${f}: read_only must stay`);
    assert.doesNotMatch(text, /^\s*(pid:\s*["']?host|privileged:\s*true)/m, `${f}: no host PID namespace, not privileged`);
  }
});

test('the start script reports a failed signal instead of crashing', () => {
  const src = readFileSync(join(NAS, 'system', 'nas-start.cjs'), 'utf8');
  const handler = /process\.on\(s, \(\) => \{([\s\S]*?)\}\);/.exec(src);
  assert.ok(handler, 'signal handler not found');
  assert.match(handler[1] ?? '', /try\s*\{\s*child\.kill\(s\);\s*\}\s*catch/, 'child.kill(s) must be wrapped in try/catch');
});
