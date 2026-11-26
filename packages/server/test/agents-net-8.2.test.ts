import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

/**
 * Review 8.2 (C2): the cockpit sandbox must not reach this machine or the home network over global IPv6 or the router's
 * public IPv4 (hairpin). deploy/linux/backsaide-agents-addr finds those addresses and fills the nftables sets of
 * agents.nft; here its parsing runs on recorded `ip` output (with a POSIX shell: /bin/sh, or Git's sh on Windows), also
 * for a machine without any IPv6.
 */

const HELPER = resolve('deploy/linux/backsaide-agents-addr');
const SH = ['/bin/sh', 'C:\\Program Files\\Git\\bin\\sh.exe', 'C:\\Program Files\\Git\\usr\\bin\\sh.exe'].find((p) => existsSync(p));
const dir = mkdtempSync(join(tmpdir(), 'bsa-c2-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string, text: string): string => {
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
};
const render = (a4: string, a6: string, r6: string, w4: string) => spawnSync(SH ?? 'sh', [HELPER, 'render', a4, a6, r6, w4], { encoding: 'utf8' });

const A4 = [
  '2: eth0    inet 192.168.1.20/24 brd 192.168.1.255 scope global dynamic noprefixroute eth0\\       valid_lft 80000sec preferred_lft 80000sec',
  '3: ppp0    inet 85.1.2.3/32 scope global ppp0\\       valid_lft forever preferred_lft forever',
].join('\n');
const A6 = [
  '2: eth0    inet6 2003:E1:4F00:12AB:0dea:beef:1:2/64 scope global dynamic mngtmpaddr noprefixroute \\       valid_lft 7000sec preferred_lft 3000sec',
  '2: eth0    inet6 2003:e1:4f00:12ab::5/128 scope global dynamic noprefixroute \\       valid_lft 7000sec preferred_lft 3000sec',
  '2: eth0    inet6 fd00::5/64 scope global dynamic noprefixroute \\       valid_lft 7000sec preferred_lft 3000sec',
].join('\n');
const R6 = [
  '2003:e1:4f00:12ab::/64 dev eth0 proto ra metric 100 pref medium',
  '2003:e1:4f00:1200::/56 via fe80::1 dev eth0 proto ra metric 100 pref medium',
  'fd00::/64 dev eth0 proto ra metric 100 pref medium',
  '2000::/3 via fe80::1 dev eth0 metric 1024',
  'fe80::/64 dev eth0 proto kernel metric 256 pref medium',
  'default via fe80::1 dev eth0 proto ra metric 100',
].join('\n');

test('C2: own addresses, the global IPv6 networks and the public IPv4 of the router go into the sets', { skip: SH ? false : 'no POSIX shell here' }, () => {
  const r = render(file('a4', A4), file('a6', A6), file('r6', R6), file('w4', '85.1.2.3\n192.168.1.1\n100.64.1.1\n93.184.216.34\nnot-an-address\n'));
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout;
  for (const s of ['own4', 'own6', 'home6', 'wan4']) assert.match(out, new RegExp(`^flush set inet backsaide_agents ${s}$`, 'm'));
  assert.match(out, /^add element inet backsaide_agents own4 \{ 192\.168\.1\.20, 85\.1\.2\.3 \}$/m);
  assert.match(out, /^add element inet backsaide_agents own6 \{ 2003:e1:4f00:12ab:0:0:0:5, 2003:e1:4f00:12ab:dea:beef:1:2 \}$/m);
  // The /64 of the addresses and the routed /56, once each, in one spelling; not 2000::/3, ULA or link-local.
  assert.match(out, /^add element inet backsaide_agents home6 \{ 2003:e1:4f00:1200:0:0:0:0\/56, 2003:e1:4f00:12ab:0:0:0:0\/64 \}$/m);
  // Only public IPv4 (private and shared ranges are closed by private4 already).
  assert.match(out, /^add element inet backsaide_agents wan4 \{ 85\.1\.2\.3, 93\.184\.216\.34 \}$/m);
});

test('C2: without any IPv6 (and without a public name) the IPv6 sets stay empty and nothing fails', { skip: SH ? false : 'no POSIX shell here' }, () => {
  const empty = file('empty', '');
  const r = render(file('a4only', A4), empty, empty, empty);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.match(r.stdout, /^flush set inet backsaide_agents home6$/m);
  assert.doesNotMatch(r.stdout, /add element inet backsaide_agents (own6|home6|wan4)/);
  // Nothing at all (no ip, no address): only the flushes.
  const none = render(empty, empty, empty, empty);
  assert.equal(none.status, 0, none.stderr);
  assert.doesNotMatch(none.stdout, /add element/);
  // An error text of `ip -6` (IPv6 off on the kernel command line) is not taken for an address.
  const err = render(empty, file('err6', 'RTNETLINK answers: Address family not supported by protocol\n'), file('err6r', 'Error: IPv6 is disabled.\n'), empty);
  assert.equal(err.status, 0, err.stderr);
  assert.doesNotMatch(err.stdout, /add element/);
  // `list` never fails either (no ip found or IPv6 off: an empty or IPv4-only line), so a session always starts.
  const list = spawnSync(SH ?? 'sh', [HELPER, 'list'], { encoding: 'utf8' });
  assert.equal(list.status, 0, list.stderr);
});

test('C2: the filter has the sets and rules, the sandbox and the installer use the helper', () => {
  const nft = readFileSync('deploy/linux/agents.nft', 'utf8');
  for (const s of ['own4', 'own6', 'home6', 'wan4']) assert.match(nft, new RegExp(`set ${s} \\{`));
  for (const rule of ['ip daddr @own4 reject', 'ip6 daddr @own6 reject', 'ip daddr @wan4 reject', 'ip6 daddr @home6 meta l4proto { tcp, udp } th dport 53 accept', 'ip6 daddr @home6 reject']) assert.ok(nft.includes(rule), rule);
  // Own and public addresses are closed before any name server rule could let them through.
  assert.ok(nft.indexOf('ip daddr @own4 reject') < nft.indexOf('ip daddr @private4 meta l4proto'));
  const term = readFileSync('deploy/linux/backsaide-term', 'utf8');
  assert.match(term, /backsaide-agents-addr list 2>\/dev\/null \|\| true/);
  const net = readFileSync('deploy/linux/backsaide-agents-net.service', 'utf8');
  assert.match(net, /^ExecStartPost=-\/usr\/local\/libexec\/backsaide-agents-addr update-local local$/m);
  const svc = readFileSync('deploy/linux/backsaide-agents-addr.service', 'utf8');
  assert.match(svc, /^ExecStart=\/usr\/local\/libexec\/backsaide-agents-addr watch$/m);
  const inst = readFileSync('deploy/linux/install-agenten-cockpit.sh', 'utf8');
  assert.ok(inst.includes('"$here/backsaide-agents-addr.service" /etc/systemd/system/backsaide-agents-addr.service'));
  assert.ok(inst.includes('"$here/backsaide-agents-addr" /usr/local/libexec/backsaide-agents-addr'));
});

test('C2: address events are collapsed (one update per 3 s at most) and unchanged rules are not applied again', () => {
  const helper = readFileSync(HELPER, 'utf8');
  // The reader of `ip monitor` only marks the state dirty (no update, no process per line) ...
  assert.match(helper, /"\$IP" monitor address route 2>\/dev\/null \| while IFS= read -r _; do : > "\$dirty"; done/);
  // ... and one worker runs the update for all marks of the last 3 seconds (the mark is taken before the update runs,
  // so a change during an update is not lost).
  assert.match(helper, /while :; do sleep 3; if \[ -e "\$dirty" \]; then rm -f "\$dirty"; locked_update \|\| true; fi; done/);
  // The same rules into the same table (its handle is part of the compared file) leave the sets alone; at the table's
  // load (`local`) they always go in; a failed apply forgets the last state.
  const upd = helper.slice(helper.indexOf('update() {'), helper.indexOf('\ncase "${1:-}" in'));
  assert.match(upd, /printf '# table handle %s\\n' "\$handle" >> "\$STATE\/nft\.new"/);
  assert.match(upd, /if \[ "\$\{1:-\}" != local \] && cmp -s "\$STATE\/nft\.new" "\$STATE\/nft\.applied" 2>\/dev\/null; then return 0; fi/);
  assert.ok(upd.indexOf('cmp -s') < upd.indexOf('"$NFT" -f'));
  assert.match(upd, /mv -f "\$STATE\/nft\.new" "\$STATE\/nft\.applied"/);
  assert.match(upd, /\|\| \{ rm -f "\$STATE\/nft\.applied"; return 0; \}/);
});

test('8.2.0 review L1: only IPv4 networks with a prefix of 8 to 32 reach nft (as network address); bad lines are skipped and named', { skip: SH ? false : 'no POSIX shell here' }, () => {
  const empty = file('emptyL1', '');
  const r = render(empty, empty, empty, file('w4L1', '93.184.216.34/33\n93.184.216.34/0\n1.2.3.4/7\n1.2.3.4/008\n300.1.1.1\n85.1.2.3/24\n8.8.8.8/32\n93.184.216.34\n'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^add element inet backsaide_agents wan4 \{ 8\.8\.8\.8\/32, 85\.1\.2\.0\/24, 93\.184\.216\.34 \}$/m);
  for (const bad of ['93.184.216.34/33', '93.184.216.34/0', '1.2.3.4/7', '1.2.3.4/008', '300.1.1.1']) assert.ok(r.stderr.includes(`skipped invalid address ${bad} `), bad);
});

test('8.2.0 review L2: every update (boot hook, command, watcher) runs under the same lock', () => {
  const helper = readFileSync(HELPER, 'utf8');
  assert.match(helper, /^FLOCK=\$\(find_bin flock \|\| true\)$/m);
  assert.match(helper, /BSA_AGENTS_LOCKED=1 "\$FLOCK" "\$STATE\/\.lock" "\$0" update-local "\$@"/);
  const cases = helper.slice(helper.indexOf('\ncase "${1:-}" in'));
  assert.match(cases, /update\)\n {4}locked_update dns\n/);
  assert.match(cases, /update-local\)\n {4}locked_update "\$\{2:-\}"\n/);
  assert.match(cases, /watch\)\n {4}locked_update dns \|\| true\n/);
  assert.match(cases, /sleep 600; locked_update dns \|\| true/);
  assert.doesNotMatch(cases, /^\s+update (dns|"\$)/m, 'no update outside the lock');
});
