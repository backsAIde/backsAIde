import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 7.5.1: behind nginx the live connections (WebSocket) of notes and the agent cockpit failed, because the web server
 * blocks of the installers did not pass Upgrade/Connection on. Found in the real installer test on a test VM.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const guide = (service: string): string => {
  const r = spawnSync('bash', ['-c', `. installer/shared/proxy-guide.sh; proxy_guide ${service} notizen.example.de 8484`], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test('nginx block (Linux, Mac) passes WebSocket upgrades on', () => {
  const out = guide('nginx');
  assert.match(out, /map \$http_upgrade \$connection_upgrade \{/);
  assert.match(out, /proxy_set_header Upgrade \$http_upgrade;/);
  assert.match(out, /proxy_set_header Connection \$connection_upgrade;/);
});

test('Apache block (Linux, Mac) passes WebSocket upgrades on', () => {
  const out = guide('apache');
  assert.match(out, /ProxyPass \/ http:\/\/127\.0\.0\.1:8484\/ [^\n]*upgrade=websocket/);
  assert.match(out, /a2enmod [^\n]*proxy_wstunnel/);
});

test('general advice names WebSocket', () => {
  assert.match(guide('other'), /WebSocket/);
});

test('Windows server installer blocks pass WebSocket upgrades on', () => {
  const ps = readFileSync(`${ROOT}installer/windows-server/install.ps1`, 'utf8');
  assert.match(ps, /map `\$http_upgrade `\$connection_upgrade/);
  assert.match(ps, /proxy_set_header Upgrade `\$http_upgrade;/);
  assert.match(ps, /proxy_set_header Connection `\$connection_upgrade;/);
  assert.match(ps, /upgrade=websocket/);
});

test('manual shows the same nginx lines', () => {
  const md = readFileSync(`${ROOT}docs/ANLEITUNG.md`, 'utf8');
  assert.match(md, /proxy_set_header Upgrade \$http_upgrade;/);
  assert.match(md, /proxy_set_header Connection \$connection_upgrade;/);
});

test('a bare IP address gets no certbot command, a domain does (customer path test 9.1.0)', () => {
  const run = (service: string, host: string): string => spawnSync('bash', ['-c', `. installer/shared/proxy-guide.sh; proxy_guide ${service} ${host} 8484`], { cwd: ROOT, encoding: 'utf8' }).stdout;
  for (const service of ['nginx', 'apache']) {
    assert.match(run(service, 'notizen.example.de'), /sudo certbot --(nginx|apache) -d notizen\.example\.de --redirect/);
    const ip = run(service, '192.168.10.20');
    assert.doesNotMatch(ip, /sudo certbot/);
    assert.match(ip, /192\.168\.10\.20 ist eine reine IP-Adresse/);
  }
});
