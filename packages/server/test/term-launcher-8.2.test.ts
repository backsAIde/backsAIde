import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { ChildFailed, helperExec, launchMode, runProgram, terminalCommand } from '../src/ext/term/launch.js';
import { frame, launcherExec, launcherPipe, launcherSpawn } from '../src/ext/term/launcher.js';
import { emptyState } from '../src/ext/store.js';
import { connect } from 'node:net';

/**
 * 8.2 (security review 8.2, finding D1): the server starts the checking helper through the root launcher
 * (deploy/linux/backsaide-term-launcher.cjs) instead of sudo, so its own service keeps NoNewPrivileges=true and no
 * capability to switch users. Here the real launcher runs on a local socket (a named pipe on Windows) with a fake helper.
 */

const LAUNCHER = resolve('deploy/linux/backsaide-term-launcher.cjs');
const dir = mkdtempSync(join(tmpdir(), 'bsa-launcher-'));
const FAKE = join(dir, 'fake-helper.cjs');
writeFileSync(
  FAKE,
  `const a = process.argv.slice(2);
if (a[0] === 'agent-get') { process.stdout.write(JSON.stringify(a)); process.exit(0); }
if (a[0] === 'file-put') { let n = 0; process.stdin.on('data', (b) => { n += b.length; }); process.stdin.on('end', () => { process.stdout.write(String(n)); process.exit(a[2] === 'full' ? 66 : 0); }); }
else if (a[0] === 'run') { process.stdout.write('out:' + a.slice(1).join(',')); process.stderr.write('|err'); process.exit(3); }
else if (a[0] === 'run-in') { process.stderr.write('E1'); process.stdin.on('data', (b) => process.stdout.write('in:' + b)); process.stdin.on('end', () => process.exit(0)); }
else if (a[0] === 'proj-ls') { process.stdout.write('ready'); setInterval(() => {}, 1000); }
else if (a[0] === 'agent-ls') { process.stdout.write('x'.repeat(4096)); process.exit(0); }
else { process.exit(9); }
`,
);
const SOCK = process.platform === 'win32' ? `\\\\.\\pipe\\bsa-launcher-${randomBytes(6).toString('hex')}` : join(dir, 'launcher.sock');
let proc: ChildProcess;

before(async () => {
  proc = spawn(process.execPath, [LAUNCHER, '--listen', SOCK, '--helper-json', JSON.stringify([process.execPath, FAKE])], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((ok, fail) => {
    proc.stdout?.once('data', () => ok());
    proc.once('exit', () => fail(new Error('launcher did not start')));
  });
});
after(() => {
  proc.kill();
});

test('the launcher starts exactly the helper with the given arguments and answers its output', async () => {
  const out = await launcherExec(SOCK, ['agent-get', 'bsu-0123456789ab', 'skills', 'x'], { maxBuffer: 64 * 1024, timeout: 10_000 });
  assert.deepEqual(JSON.parse(out), ['agent-get', 'bsu-0123456789ab', 'skills', 'x']);
});

test('input reaches the helper, its exit code comes back (66: the image folder is full)', async () => {
  const big = Buffer.alloc(1_500_000, 7);
  const mode = { helper: '/usr/local/libexec/backsaide-term', socket: SOCK };
  assert.equal(await helperExec(mode, ['file-put', 'bsu-0123456789ab', 'a.png'], { maxBuffer: 1024, timeout: 10_000 }, big), String(big.length));
  await assert.rejects(helperExec(mode, ['file-put', 'bsu-0123456789ab', 'full'], { maxBuffer: 1024, timeout: 10_000 }, big), (e: unknown) => e instanceof ChildFailed && e.exitCode === 66);
});

test('scheduled runs: output of both streams and the exit code, through the launcher', async () => {
  const mode = { kind: 'linux' as const, helper: '/usr/local/libexec/backsaide-term', socket: SOCK };
  const r = await runProgram(mode, emptyState().admin, '0123456789abcdef', 'claude', ['-p', 'hallo'], 10, { dataDir: dir, platform: 'linux' });
  assert.equal(r.exitCode, 3);
  assert.match(r.output, /out:bsu-0123456789ab,claude,-p,hallo/);
  assert.match(r.output, /\|err/);
});

test('a stopped run ends at once; too much output is refused', async () => {
  const c = launcherSpawn(SOCK, ['proj-ls', 'bsu-0123456789ab']);
  c.end();
  await new Promise<void>((ok) => c.onOut(() => ok()));
  const code = await new Promise<number | null>((ok) => {
    c.onExit((x) => ok(x));
    c.stop(false);
  });
  assert.notEqual(code, 0);
  await assert.rejects(launcherExec(SOCK, ['agent-ls', 'bsu-0123456789ab', 'skills'], { maxBuffer: 1000, timeout: 10_000 }));
});

test('the launcher refuses anything but a helper mode, bad arguments and frames before the start', async () => {
  const refused = (args: unknown[]): Promise<string | null> =>
    new Promise((ok) => {
      const c = launcherSpawn(SOCK, args as string[]);
      c.end();
      c.onExit((_code, why) => ok(why));
    });
  assert.equal(await refused(['bash', '-c', 'id']), 'bad_mode');
  assert.equal(await refused(['/bin/sh']), 'bad_mode');
  assert.equal(await refused([]), 'bad_args');
  assert.equal(await refused(['run', 'bsu-x', 'a\0b']), 'bad_args');
  assert.equal(await refused(['run', 'x'.repeat(9000)]), 'bad_args');
  assert.equal(await refused([1, 2]), 'bad_args');
  // An input frame first: refused, nothing is started.
  const why = await new Promise<string>((ok) => {
    const s = connect(SOCK);
    let got = Buffer.alloc(0);
    s.on('data', (b: Buffer) => (got = Buffer.concat([got, b])));
    s.on('close', () => ok(JSON.parse(got.subarray(5).toString('utf8')).error as string));
    s.write(frame(0x02, 'hallo'));
  });
  assert.equal(why, 'no_start');
  // A terminal size out of range.
  const size = await new Promise<string | null>((ok) => {
    const c = launcherSpawn(SOCK, ['term', 'bsu-0123456789ab'], { cols: 5000, rows: 1 });
    c.onExit((_code, w) => ok(w));
  });
  assert.equal(size, 'bad_size');
});

test('8.4.0: run-in (chat in a project folder) has pipes: input stays open, stdout and stderr come apart', async () => {
  const p = launcherPipe(SOCK, ['run-in', 'bsu-0123456789ab', 'projekt', 'claude', '-p']);
  let out = '';
  let err = '';
  p.onData((d) => (out += d));
  p.onErr?.((d) => (err += d));
  const code = new Promise<number | null>((ok) => p.onExit(ok));
  p.write('{"type":"user"}\n');
  for (let i = 0; i < 100 && !out.includes('in:{"type":"user"}'); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(out, 'in:{"type":"user"}\n');
  assert.equal(err, 'E1');
  p.write('zwei\n');
  for (let i = 0; i < 100 && !out.includes('zwei'); i++) await new Promise((r) => setTimeout(r, 50));
  p.kill();
  assert.equal(await code, 0, 'closing the input ends it cleanly');
});

test('8.4.0: a launcher from before 8.4.0 refuses run-in; the server sees the helper usage error 64', async () => {
  const old = join(dir, 'old-launcher.cjs');
  const src = readFileSync(LAUNCHER, 'utf8');
  assert.ok(src.includes("'run-in', "));
  writeFileSync(old, src.replace("'run-in', ", ''));
  const sock = process.platform === 'win32' ? `\\\\.\\pipe\\bsa-launcher-old-${randomBytes(6).toString('hex')}` : join(dir, 'old.sock');
  const o = spawn(process.execPath, [old, '--listen', sock, '--helper-json', JSON.stringify([process.execPath, FAKE])], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise<void>((ok) => o.stdout?.once('data', () => ok()));
    const p = launcherPipe(sock, ['run-in', 'bsu-0123456789ab', 'projekt', 'claude']);
    assert.equal(await new Promise<number | null>((ok) => p.onExit(ok)), 64);
  } finally {
    o.kill();
  }
});

test('8.4.0: the Linux helper knows run-in, the same as run-pty-in but with pipes', () => {
  const helper = readFileSync('deploy/linux/backsaide-term', 'utf8');
  assert.match(helper, /^ {2}run-pty-in\|run-in\)$/m);
  assert.match(helper, /\[ "\$mode" = run-in \] && flag=--pipe/);
});

test('an unreachable launcher fails the call (no fallback to anything else)', async () => {
  const gone = process.platform === 'win32' ? `\\\\.\\pipe\\bsa-none-${randomBytes(6).toString('hex')}` : join(dir, 'none.sock');
  await assert.rejects(helperExec({ helper: '/x', socket: gone }, ['proj-ls', 'bsu-0123456789ab'], { maxBuffer: 1024, timeout: 5000 }), (e: unknown) => e instanceof ChildFailed && e.exitCode === null);
});

test('linux mode takes the launcher when its socket is there, sudo only for a cockpit set up before 8.2', async () => {
  const sock = join(dir, 'present.sock');
  writeFileSync(sock, '');
  const withSocket = launchMode(emptyState().admin, { dataDir: dir, platform: 'linux', helper: process.execPath, socket: sock });
  assert.deepEqual(withSocket, { kind: 'linux', helper: process.execPath, socket: sock });
  const old = launchMode(emptyState().admin, { dataDir: dir, platform: 'linux', helper: process.execPath, socket: join(dir, 'missing.sock') });
  assert.deepEqual(old, { kind: 'linux', helper: process.execPath, socket: null });
  const term = await terminalCommand(withSocket, emptyState().admin, '0123456789abcdef', 'claude', { dataDir: dir, platform: 'linux' }, ['--mcp-config', '/home/x'], 'projekt');
  assert.deepEqual(term.launcher, { socket: sock, args: ['run-pty-in', 'bsu-0123456789ab', 'projekt', 'claude', '--mcp-config', '/home/x'] });
});

test('deploy files: the server service keeps NoNewPrivileges, the launcher is only for its group', () => {
  const unit = readFileSync('deploy/backsaide2.service', 'utf8');
  assert.match(unit, /^NoNewPrivileges=true$/m);
  assert.match(unit, /^CapabilityBoundingSet=CAP_NET_BIND_SERVICE$/m);
  const sock = readFileSync('deploy/linux/backsaide-term-launcher.socket', 'utf8');
  assert.match(sock, /^SocketMode=0660$/m);
  assert.match(sock, /^SocketGroup=backsaide$/m);
  assert.match(sock, /^SocketUser=root$/m);
  const inst = readFileSync('deploy/linux/install-agenten-cockpit.sh', 'utf8');
  assert.doesNotMatch(inst, /NoNewPrivileges=false|CAP_SETUID|visudo/);
  assert.match(inst, /rm -f \/etc\/sudoers\.d\/backsaide-term \/etc\/systemd\/system\/backsaide2\.service\.d\/agenten-cockpit\.conf/);
  const helper = readFileSync('deploy/linux/backsaide-term', 'utf8');
  for (const p of ['/var/lib/backsaide2', '/var/backups/backsaide2', '/opt/backsaide2', '/var/lib/backsaide', '/var/backups/backsaide']) assert.ok(helper.includes(`InaccessiblePaths=-${p} `), p);
});

test('8.2.0 review L3: the installer removes the sudo way only after the launcher socket is active', () => {
  const inst = readFileSync('deploy/linux/install-agenten-cockpit.sh', 'utf8');
  const check = inst.indexOf('systemctl is-active --quiet backsaide-term-launcher.socket');
  const restart = inst.indexOf('systemctl restart backsaide-term-launcher.socket');
  const removal = inst.indexOf('rm -f /etc/sudoers.d/backsaide-term');
  assert.ok(restart > 0 && check > restart && removal > check, 'restart, then the check, then the removal');
  assert.match(inst.slice(check, removal), /die "Der Starter-Socket startet nicht[^"]*sudo bleibt unverändert/);
  assert.match(inst.slice(removal), /^systemctl daemon-reload$/m);
});
