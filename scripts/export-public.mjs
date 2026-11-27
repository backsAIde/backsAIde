// Exports the public source tree: git archive of HEAD into <outdir>, minus internal files, then a leak scan.
// Usage: node scripts/export-public.mjs <outdir> [tree-ish, default HEAD]
// Exit 1 when the leak scan finds private data (IP addresses of the home network, own domains, machine names,
// personal drive paths, private keys, tokens). Dangling Markdown links to excluded files are listed, not fatal.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const out = process.argv[2];
const ref = process.argv[3] ?? 'HEAD';
if (!out) {
  console.error('Usage: node scripts/export-public.mjs <outdir> [tree-ish, default HEAD]');
  process.exit(2);
}
const dest = resolve(out);
if (existsSync(dest) && readdirSync(dest).length > 0) {
  console.error(`Stop: ${dest} exists and is not empty.`);
  process.exit(2);
}
mkdirSync(dest, { recursive: true });

/** Internal paths that never go public (directories end with /). */
const EXCLUDE = [
  '.planning/', // internal planning, reviews with attack details, home network addresses
  'handoffs/', // internal session handoffs
  '.agents/', // internal agent rules (name private key folders)
  'docs/Pi4-Homematic-VPN-SD-flashen.md', // the owner's own Pi setup with his domain
  'website/VEROEFFENTLICHEN.md', // internal runbook for the own website
  'docs/RECHTSCHECK.md', // legal drafts of the abandoned licence/customer-code model (emergency code "Hintertür")
  /^docs\/RECHTSPRUEFUNG-2\.[^/]*\.md$/,
];
const excluded = (p) => EXCLUDE.some((e) => (e instanceof RegExp ? e.test(p) : e.endsWith('/') ? p.startsWith(e) : p === e));

// 1. git archive of the ref, unpacked by tar (Windows 10+, macOS and Linux all ship one).
const tarFile = join(dest, '.export.tar');
execFileSync('git', ['archive', '--format=tar', '-o', tarFile, ref], { stdio: 'inherit' });
execFileSync('tar', ['-xf', '.export.tar'], { cwd: dest, stdio: 'inherit' });
rmSync(tarFile);

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
const rel = (f) => relative(dest, f).split(sep).join('/');

// 2. Remove the excluded paths.
const removed = [];
for (const f of walk(dest)) {
  if (!excluded(rel(f))) continue;
  removed.push(rel(f));
  rmSync(f);
}
for (const d of ['.planning', 'handoffs', '.agents']) rmSync(join(dest, d), { recursive: true, force: true });
const removedGroups = new Map();
for (const p of removed) {
  const key = EXCLUDE.find((e) => typeof e === 'string' && e.endsWith('/') && p.startsWith(e)) ?? p;
  removedGroups.set(key, (removedGroups.get(key) ?? 0) + 1);
}
console.log(`Exported ${ref} to ${dest}. Excluded:`);
for (const [k, n] of removedGroups) console.log(`  - ${k}${n > 1 ? ` (${n} files)` : ''}`);

// 3. Leak scan over every text file.
/** Files whose test secrets are made up on purpose (fixtures and the redaction tests). */
const FIXTURES = new Set([
  'packages/server/test/fixtures/v5.6.2/fixture.json',
  'packages/server/test/fixtures/v6.9.0/fixture.json',
  'packages/server/test/vorgaenge-7.2.test.ts',
]);
/** Example addresses for the ipv64 dynamic DNS service used in the docs and the UI. */
const IPV64_EXAMPLES = new Set(['dein-name', 'your-name', 'meinpi', 'meinmac', 'name']);
/** The example backup paths shown to Windows users ("E:\Sicherung"), in all spellings. */
const DRIVE_EXAMPLE = /E:(?:\\\\|\\|\/)(?:Sicherung|Backup)\b/g;
const RULES = [
  { name: 'home network address', re: /192\.168\.179\./ },
  { name: 'own domain', re: /\b([a-z0-9-]+)\.ipv64\.(?:de|net)\b/gi, allow: (m) => IPV64_EXAMPLES.has(m[1].toLowerCase()) },
  { name: 'own name', re: /ktegermany|seurfa|psycho(?!log)/i },
  { name: 'name with umlaut (write Kaepplinger)', re: /Käpplinger/ },
  { name: 'internal wording', re: /Meisters?|linux7/ },
  { name: 'street address outside the legal notice', re: /Raiffeisenstr/, skip: new Set(['IMPRESSUM.md', 'DATENSCHUTZ.md', 'website/impressum.html', 'website/datenschutz.html']) },
  { name: 'user profile path', re: /C:[\\/]+Users[\\/]/i },
  { name: 'personal drive path', re: /(?<![A-Za-z0-9])E:[\\/]/, strip: DRIVE_EXAMPLE },
  { name: 'private key', re: /BEGIN [A-Z ]*PRIVATE KEY/, fixture: true },
  { name: 'GitHub token', re: /\bghp_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{20,}/, fixture: true },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{16,}/, fixture: true },
  { name: 'AWS key', re: /\bAKIA[0-9A-Z]{16}\b/, fixture: true },
];
const hits = [];
for (const f of walk(dest)) {
  const p = rel(f);
  if (p === 'scripts/export-public.mjs') continue; // the patterns themselves
  const buf = readFileSync(f);
  if (buf.subarray(0, 8000).includes(0)) continue; // binary
  const lines = buf.toString('utf8').split(/\r?\n/);
  lines.forEach((raw, i) => {
    for (const r of RULES) {
      if (r.fixture && FIXTURES.has(p)) continue;
      if (r.skip?.has(p)) continue;
      const line = r.strip ? raw.replace(r.strip, '') : raw;
      const found = r.re.global ? [...line.matchAll(r.re)].filter((m) => !r.allow?.(m)) : r.re.test(line) ? [line.match(r.re)] : [];
      for (const m of found) {
        const at = Math.max(0, m.index - 40);
        hits.push(`${p}:${i + 1} [${r.name}] …${line.slice(at, at + 120)}…`);
      }
    }
  });
}

// 4. Markdown links to files that are not in the export (listed only).
const dangling = [];
for (const f of walk(dest).filter((x) => x.endsWith('.md'))) {
  const text = readFileSync(f, 'utf8').replace(/`[^`\n]*`/g, ''); // links inside code spans are examples
  for (const m of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
    const target = decodeURI(m[1]);
    if (/^[a-z]+:/i.test(target) || target.startsWith('/')) continue;
    if (!existsSync(join(dirname(f), target))) dangling.push(`${rel(f)} -> ${target}`);
  }
}
// Mentions of excluded files in the entry documents (no link, but a reader may look for them).
const mentions = [];
for (const doc of ['README.md', 'README.en.md', 'README.fr.md', 'README.es.md', 'CHANGELOG.md']) {
  const file = join(dest, doc);
  if (!existsSync(file)) continue;
  readFileSync(file, 'utf8').split(/\r?\n/).forEach((l, i) => {
    if (/\.planning\/|handoffs\/|\.agents\/|Pi4-Homematic|VEROEFFENTLICHEN|RECHTSCHECK|RECHTSPRUEFUNG-2\./.test(l)) mentions.push(`${doc}:${i + 1}`);
  });
}

const files = walk(dest).length;
console.log(`${files} files in the export (${(walk(dest).reduce((s, x) => s + statSync(x).size, 0) / 1e6).toFixed(1)} MB).`);
console.log(dangling.length ? `Dangling Markdown links (${dangling.length}):\n${dangling.map((d) => `  - ${d}`).join('\n')}` : 'Dangling Markdown links: none.');
console.log(mentions.length ? `Mentions of excluded files in README/CHANGELOG: ${mentions.join(', ')}` : 'Mentions of excluded files in README/CHANGELOG: none.');
if (hits.length) {
  console.error(`LEAK SCAN FAILED, ${hits.length} hit(s):\n${hits.map((h) => `  - ${h}`).join('\n')}`);
  process.exit(1);
}
console.log('Leak scan: no hits.');
