// Exports the public source tree: git archive of HEAD into <outdir>, minus internal files, then a leak scan.
// Usage: node scripts/export-public.mjs <outdir> [tree-ish, default HEAD] --apk <signed standard APK of that version>
// 8.4.2: the export is the source of the STANDARD edition only (scripts/public-edition.mjs), with its generated files
// (UI bundle, release notes, legal texts, APK) rebuilt in the standard edition; J/A is not published.
// Exit 1 when the leak scan finds private data (IP addresses of the home network, own domains, machine names,
// personal drive paths, private keys, tokens). Dangling Markdown links to excluded files are listed, not fatal.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { toStandard } from './public-edition.mjs';

const args = process.argv.slice(2);
const apkAt = args.indexOf('--apk');
const apk = apkAt >= 0 ? args.splice(apkAt, 2)[1] : null;
const [out, ref = 'HEAD'] = args;
if (!out || !apk || !existsSync(apk)) {
  console.error('Usage: node scripts/export-public.mjs <outdir> [tree-ish, default HEAD] --apk <signed standard APK>');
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

// 2b. 8.4.2: the standard edition only, its generated files rebuilt from the exported tree itself.
const std = toStandard(dest);
console.log(`Standard edition: ${std.replaced.length} modules replaced, ${std.removed} J/A paths removed, stylesheets ${std.css.join(', ') || '-'}, documents ${std.docs.length}, release notes ${std.news.length}.`);
const version = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8')).version;
symlinkSync(resolve('node_modules'), join(dest, 'node_modules'), 'junction');
mkdirSync(join(dest, 'dist'), { recursive: true });
copyFileSync(apk, join(dest, 'dist', `backsAIde-${version}.apk`));
const env = { ...process.env, BACKSAIDE_EDITION: 'standard' };
try {
  for (const s of ['embed-legal.mjs', 'embed-neuigkeiten.mjs', 'build-ui.mjs', 'embed-apk.mjs']) execFileSync(process.execPath, [join('scripts', s)], { cwd: dest, env, stdio: 'inherit' });
} finally {
  rmSync(join(dest, 'node_modules'), { force: true });
  rmSync(join(dest, 'dist'), { recursive: true, force: true });
}
rmSync(join(dest, 'packages/ui/dist-web'), { recursive: true, force: true });
rmSync(join(dest, 'packages/ui/bundle-size.json'), { force: true });
if (!readFileSync(join(dest, 'packages/server/src/version.generated.ts'), 'utf8').includes('= "standard"')) throw new Error('version.generated.ts is not the standard edition');
if (!readFileSync(join(dest, 'packages/server/src/version.generated.ts'), 'utf8').includes('INTERN: boolean = false')) throw new Error('version.generated.ts is an internal build (BACKSAIDE_INTERN=1), never publish it');
// The embedded page and extension files (base64) must hold nothing of the J/A surfaces.
const JA_MARKS = ['.aos-', '.jv-', 'Kauffmann', 'Rhodenizer', 'ai-visualizer', 'Agentic OS', 'Jarvis'];
// 9.1.13 (approved by the owner on 18.12.2026): only these texts of the probe server's simulated agent may name them
// in the standard page: the thanks to Sebastian Kauffmann (German and English) and the name of the look in its menu.
// Security review 9.1.13: whole string literals only (closing quote, bounded length), and each exactly as often as the
// page holds it (the German thanks as text and as key of its English text); any other count fails the export.
const APPROVED = [
  { re: /"Danke an Sebastian Kauffmann, der uns die Oberfl[^"\n]{0,160}"/g, n: 2 },
  { re: /"Thanks to Sebastian Kauffmann, who let us use the [^"\n]{0,120}"/g, n: 1 },
  { re: /\{value:"agentic",children:"Agentic OS"\}/g, n: 1 },
];
const approvedOut = (s) => APPROVED.reduce((x, a) => x.replace(a.re, ''), s);
const approvedSeen = APPROVED.map(() => 0);
for (const f of ['packages/server/src/ui-assets.generated.ts', 'packages/server/src/ext/bundled.generated.ts']) {
  const t = readFileSync(join(dest, f), 'utf8');
  const raw = [t, ...[...t.matchAll(/"([A-Za-z0-9+/=]{200,})"/g)].map((m) => Buffer.from(m[1], 'base64').toString('utf8'))];
  for (const s of raw) APPROVED.forEach((a, i) => (approvedSeen[i] += (s.match(a.re) ?? []).length));
  const texts = raw.map(approvedOut);
  const found = JA_MARKS.filter((w) => texts.some((x) => x.includes(w)));
  if (found.length) throw new Error(`${f} still holds J/A parts: ${found.join(', ')}`);
}
APPROVED.forEach((a, i) => {
  if (approvedSeen[i] !== a.n) throw new Error(`approved text ${a.re} found ${approvedSeen[i]} times, expected ${a.n}: check the allowlist`);
});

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
  { name: 'home network address', re: /192\.168\.179\b/ },
  { name: 'own domain', re: /\b([a-z0-9-]+)\.ipv64\.(?:de|net)\b/gi, allow: (m) => IPV64_EXAMPLES.has(m[1].toLowerCase()) },
  { name: 'own name', re: /ktegermany|seurfa|psycho(?!log)/i },
  { name: 'name with umlaut (write Kaepplinger)', re: /Käpplinger/ },
  { name: 'internal wording', re: /\bMeisters?\b|\blinux7\b/ },
  // 8.8.0 (release security check): the owner's machines by folder name or short address. The rule above had
  // backspace characters instead of word boundaries from 27.11.2026 on and never matched.
  { name: 'owner machine', re: /Zweigstelle|(?:Server|Testserver) \.7\b/ },
  { name: 'street address outside the legal notice', re: /Raiffeisenstr/, skip: new Set(['IMPRESSUM.md', 'DATENSCHUTZ.md', 'website/impressum.html', 'website/datenschutz.html']) },
  { name: 'user profile path', re: /C:[\\/]+Users[\\/]/i },
  { name: 'personal drive path', re: /(?<![A-Za-z0-9])E:[\\/]/, strip: DRIVE_EXAMPLE },
  { name: 'private key', re: /BEGIN [A-Z ]*PRIVATE KEY/, fixture: true },
  { name: 'GitHub token', re: /\bghp_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{20,}/, fixture: true },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{16,}/, fixture: true },
  { name: 'AWS key', re: /\bAKIA[0-9A-Z]{16}\b/, fixture: true },
  // 8.4.2: nothing of the unpublished J/A edition. Names alone are fine (the cockpit's history names its models since
  // 7.1); what must not go out are the J/A modules, their markers and the stylesheet classes of the J/A surfaces.
  { name: 'J/A edition', re: /bsa-edition:ja|bsa-public|aos-view|jarvis-view|vendor\/ai-visualizer|\.(?:aos|jv)-[a-z]/ , skip: new Set(['scripts/edition.mjs', 'scripts/embed-legal.mjs', 'docs/versionen/8.4.0.md']) },
];
const hits = [];
for (const f of walk(dest)) {
  const p = rel(f);
  if (p === 'scripts/export-public.mjs' || p === 'scripts/public-edition.mjs') continue; // the patterns and the J/A list themselves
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
