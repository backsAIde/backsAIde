// 8.4.2: turns an exported source tree into the source of the STANDARD edition (export-public.mjs calls it). backsAIde
// J/A is not published: its surfaces (the chat surfaces and their faces) need the written permission noted
// in docs/RECHTSPRUEFUNG-8.4.0.md first. The public tree is exactly what the standard packages are built from:
// - `x.standard.ts(x)` replaces `x.ts(x)` (the same switch the build makes, see scripts/edition.mjs);
// - the modules only the J/A bundles reach, their tests and the vendored faces are left out;
// - stylesheet blocks `/* bsa-edition:ja */ … /* /bsa-edition:ja */` are cut out;
// - in documents, `<!-- bsa-edition:ja --> … <!-- /bsa-edition:ja -->` is cut out and `<!-- bsa-public … -->` is shown
//   (text meant only for the public tree);
// - the J/A points of the release notes ("de_ja", "en_ja") are dropped;
// - scripts/edition.mjs knows only the standard edition there.
// The generated files (UI bundle, APK, release notes, version) are rebuilt afterwards by export-public.mjs.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { stripJa } from './edition.mjs';

/** Files and folders only the J/A edition uses (bundle comparison of both editions, 29.11.2026). Folders end with /. */
export const JA_ONLY = [
  'packages/extensions/src/agenten-cockpit/aos-view.ts',
  'packages/extensions/src/agenten-cockpit/chats.ts',
  'packages/extensions/src/agenten-cockpit/jarvis-view.ts',
  'packages/extensions/src/agenten-cockpit/markdown.ts',
  'packages/extensions/src/agenten-cockpit/stream.ts',
  'packages/ui/src/ext/frame-face-shim.ts',
  'packages/ui/src/ext/faces.generated.ts',
  'scripts/build-faces.mjs',
  'packages/extensions/vendor/ai-visualizer/',
  'packages/ui/e2e/fixtures/ext/gesicht-probe/',
  // tests of the J/A parts
  'packages/extensions/test/cockpit-8.4-oberflaechen.test.ts',
  'packages/extensions/test/cockpit-8.4-sicherheit.test.ts',
  'packages/extensions/test/cockpit-8.4-ui.test.ts',
  'packages/extensions/test/edition-8.4.test.ts',
  'packages/extensions/test/befehle-8.6.0-ja.test.ts',
  'packages/extensions/test/cockpit-9.1.3.test.ts',
  'packages/extensions/test/cockpit-9.1.3-regeln-gleich.test.ts',
  'packages/extensions/test/cockpit-9.1.8-ton.test.ts',
  'packages/ui/test/face-brand-8.4.test.ts',
  'packages/ui/test/voice-8.4.1.test.ts',
  'packages/extensions/test/public-edition-8.4.2.test.ts', // compares both editions, needs J/A
  'packages/server/test/legal-docs-8.5.0.test.ts', // compares both editions, needs the J/A passages
  'packages/extensions/test/cockpit-9.0-design.test.ts', // strips the J/A stylesheet blocks before measuring
  'packages/ui/test/tokens-9.0.test.ts', // strips the J/A stylesheet blocks before measuring
  'packages/ui/e2e/v-cockpit-oberflaechen.spec.ts',
  'packages/ui/e2e/v-gesicht-8.4.spec.ts',
  'packages/ui/e2e/echt/', // the manual real-world test of the J/A surfaces
  // the legal review of the J/A surfaces (permission, trade marks); the standard parts are in the reviews of 8.4.1 on
  'docs/RECHTSPRUEFUNG-8.4.0.md',
];

const DOC_JA = /<!-- bsa-edition:ja -->[\s\S]*?<!-- \/bsa-edition:ja -->\n?/g;
// `<!-- bsa-public text -->` inline, or `<!-- bsa-public` + lines + `-->` as a block of its own.
const DOC_PUBLIC = /<!-- bsa-public(?: ([^\n]*?) -->|\n([\s\S]*?)-->\n?)/g;

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));

/** Documents with J/A passages: J/A cut out, public text shown. An unclosed marker stops the export. */
export function publicDoc(text) {
  const open = (text.match(/<!-- bsa-edition:ja -->/g) ?? []).length;
  const close = (text.match(/<!-- \/bsa-edition:ja -->/g) ?? []).length;
  if (open !== close) throw new Error('bsa-edition:ja block without its end marker');
  return text.replace(DOC_JA, '').replace(DOC_PUBLIC, (_m, inline, block) => inline ?? block);
}

/**
 * 8.5.0: a document as an edition ships it. Standard: J/A passages cut out, public text shown (like the public tree).
 * J/A: everything kept, only the markers and the public-only text go. Packages copy NOTICE, LIZENZEN.md and
 * DATENSCHUTZ.md through this, so a standard package never carries J/A text (found before the release of 8.5.0).
 */
export function editionDoc(text, edition) {
  const t = text.replace(/\r\n/g, '\n');
  if (edition !== 'ja') return publicDoc(t);
  publicDoc(t); // the same check of the markers
  return t.replace(/<!-- \/?bsa-edition:ja -->\n?/g, '').replace(DOC_PUBLIC, '');
}

/** The bytes of a file for a package of this edition (documents processed, everything else as it is). */
export function legalFileFor(file, edition) {
  const raw = readFileSync(file);
  return /\.(md|txt)$/.test(file) || file.endsWith('NOTICE') ? Buffer.from(editionDoc(raw.toString('utf8'), edition), 'utf8') : raw;
}

/** Release notes without the J/A points. */
export function publicNews(json) {
  const e = JSON.parse(json);
  delete e.de_ja;
  delete e.en_ja;
  return `${JSON.stringify(e, null, 2)}\n`;
}

export function toStandard(dest) {
  const rel = (f) => relative(dest, f).split(sep).join('/');
  const done = { replaced: [], removed: 0, css: [], docs: [], news: [] };
  // 1. The standard modules take the place of the J/A ones.
  for (const f of walk(dest)) {
    const m = /^(.*)\.standard\.(tsx?)$/.exec(f);
    if (!m) continue;
    for (const ext of ['ts', 'tsx']) rmSync(`${m[1]}.${ext}`, { force: true });
    renameSync(f, `${m[1]}.${m[2]}`);
    done.replaced.push(rel(`${m[1]}.${m[2]}`));
  }
  // 2. J/A-only files.
  for (const p of JA_ONLY) {
    const full = join(dest, p);
    if (!existsSync(full)) continue;
    rmSync(full, { recursive: true, force: true });
    done.removed++;
  }
  // 3. Stylesheets, documents, release notes.
  for (const f of walk(dest)) {
    const p = rel(f);
    if (p.endsWith('.css')) {
      const t = readFileSync(f, 'utf8');
      if (!t.includes('bsa-edition:ja')) continue;
      writeFileSync(f, stripJa(t, 'standard'));
      done.css.push(p);
    } else if (/\.(md|txt)$/.test(p) || p === 'NOTICE') {
      const t = readFileSync(f, 'utf8');
      if (!t.includes('bsa-edition:ja') && !t.includes('<!-- bsa-public')) continue;
      writeFileSync(f, publicDoc(t));
      done.docs.push(p);
    } else if (/^docs\/neuigkeiten\/[^/]+\.json$/.test(p)) {
      const t = readFileSync(f, 'utf8');
      if (!t.includes('"de_ja"') && !t.includes('"en_ja"')) continue;
      writeFileSync(f, publicNews(t));
      done.news.push(p);
    }
  }
  // 4. Only the standard edition can be built from the public tree.
  const ed = join(dest, 'scripts/edition.mjs');
  const src = readFileSync(ed, 'utf8');
  const one = src.replace("export const EDITIONS = ['standard', 'ja'];", "export const EDITIONS = ['standard']; // public source tree: standard only");
  if (one === src) throw new Error('scripts/edition.mjs: EDITIONS line not found');
  writeFileSync(ed, one);
  return done;
}
