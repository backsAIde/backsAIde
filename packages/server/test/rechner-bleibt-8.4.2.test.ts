import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

/**
 * 8.4.2 (Linux test server, 29.11.2026): the server restarted for an update; the Rechner-Agent wrote "Server nicht erreichbar,
 * neuer Versuch läuft …" and was gone, without an error. Its retry timer was unref'd, so an agent without running
 * sessions had nothing that kept Node alive. A real agent process with no server must stay alive and keep trying.
 */

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

test('an agent without sessions stays alive while the server is away and keeps trying', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-agent-bleibt-'));
  const port = await freePort();
  const agentUrl = pathToFileURL(join(import.meta.dirname, '../src/rechner/agent.ts')).href;
  const script = join(dir, 'run.mts');
  await writeFile(
    script,
    `import { RechnerAgent } from ${JSON.stringify(agentUrl)};
const cfg = { url: 'http://127.0.0.1:${port}', pin: null, ausweis: null, name: 'Test', device: 'a'.repeat(32), workdir: ${JSON.stringify(join(dir, 'arbeit'))}, max: 1, blocked: ['Bash'] };
const a = new RechnerAgent(cfg, { token: 'x', deviceSecret: null }, ${JSON.stringify(dir)}, { log: (l) => console.log(l), retryMs: () => 300 });
void a.start();
`,
  );
  const child = spawn(process.execPath, ['--import', 'tsx', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
  let gone = false;
  void exited.then(() => (gone = true));
  // 8.5.0: wait for the first failed try (starting tsx takes long under load), then the agent must still run 3 s later.
  for (let i = 0; i < 300 && !out.includes('neuer Versuch') && !gone; i++) await new Promise((r) => setTimeout(r, 100));
  const alive = await Promise.race([exited.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), 3000))]);
  child.kill();
  await exited;
  assert.ok(out.includes('neuer Versuch'), out);
  assert.equal(alive, true, `the agent ended by itself:\n${out}`);
});
