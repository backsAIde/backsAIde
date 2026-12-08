import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig, rechnerCommand, saveConfig, type AgentConfig } from '../src/rechner/agent.js';

/**
 * 8.2.1 (owner, 26.11.2026): Bash for Claude on the PC is switched on and off here, without pairing again. The change
 * happens only on this computer (the tray menu calls `rechner werkzeuge`), the secrets of the pairing stay as they are.
 */

const cfg = (blocked: string[]): AgentConfig => ({ url: 'https://example.test', pin: null, ausweis: null, name: 'PC', device: 'd'.repeat(32), workdir: tmpdir(), max: 3, blocked });

test('werkzeuge: allow Bash, keep other blocked tools, block it again; secrets unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-werkzeuge-'));
  const env = { ...process.env, BSA_RECHNER_DIR: dir };
  const secrets = { token: 'geheim-token', deviceSecret: 'geheim-geraet' };
  await saveConfig(dir, cfg(['Bash', 'WebFetch']), secrets);

  // Only Bash changes: the extra block chosen at pairing stays (the tray sends just this one switch).
  assert.equal(await rechnerCommand(['werkzeuge', '--erlauben', 'Bash'], env), 0);
  let got = await loadConfig(dir);
  assert.deepEqual(got?.cfg.blocked, ['WebFetch']);
  assert.deepEqual(got?.secrets, secrets);

  assert.equal(await rechnerCommand(['werkzeuge', '--sperren', 'Bash'], env), 0);
  assert.equal(await rechnerCommand(['werkzeuge', '--sperren', 'bash'], env), 0, 'no double entry in another case');
  got = await loadConfig(dir);
  // 8.6.0: one switch for all command tools.
  assert.deepEqual(got?.cfg.blocked, ['Bash', 'PowerShell', 'Monitor', 'WebFetch']);
  assert.equal(got?.cfg.url, 'https://example.test');
});

test('werkzeuge: odd tool names are refused and nothing changes; without a pairing it says so', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-werkzeuge-'));
  const env = { ...process.env, BSA_RECHNER_DIR: dir };
  assert.equal(await rechnerCommand(['werkzeuge', '--erlauben', 'Bash'], env), 1, 'not paired');
  await saveConfig(dir, cfg(['Bash']), { token: 't', deviceSecret: null });
  assert.equal(await rechnerCommand(['werkzeuge', '--sperren', 'Bash;rm -rf'], env), 1);
  assert.deepEqual((await loadConfig(dir))?.cfg.blocked, ['Bash', 'PowerShell', 'Monitor']);
});
