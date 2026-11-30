// Bundles our own extensions (packages/extensions/src/<id>/) and the frame runtime (6.9). Called by build-ui.mjs.
// - page part: packages/extensions/src/<id>/ui.ts (and style.css) -> UI assets /ext/<id>/<entries.ui> and <entries.style>
// - server part: packages/extensions/src/<id>/server.ts -> one script string in packages/server/src/ext/bundled.generated.ts
// - runtime: packages/ui/src/ext/frame-runtime.ts -> /ext/_runtime/frame.js (the only script of a frame document; it
//   starts the page part in a Worker), frame-terminal.ts -> /ext/_runtime/terminal.js + terminal.css
// - 8.4.0: face widget (J/A only, build-faces.mjs) -> /ext/_runtime/face/*, frame-face-shim.ts -> face/shim.js
// - 8.4.0: the edition (scripts/edition.mjs). The standard edition has no face widget, no face files, no surfaces of the
//   cockpit (surfaces.standard.ts instead of surfaces.ts), no J/A blocks of its stylesheet and no J/A settings.
import { build } from 'esbuild';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { editionOf, editionPlugin, stripJa } from './edition.mjs';

const ROOT = 'packages/extensions/src';

/** 8.4.0: settings of our own extensions that exist only in the J/A edition (they leave the standard manifest). */
export const JA_SETTINGS = { 'agenten-cockpit': ['oberflaeche'] };

async function bundle(entry, platform, edition, format = 'iife') {
  const r = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    outdir: 'out-ext',
    format,
    platform,
    target: platform === 'neutral' ? 'es2020' : 'es2022',
    minify: true,
    legalComments: 'none',
    alias: { '@backsaide/core': resolve('packages/core/src/index.ts') },
    loader: { '.css': 'css' },
    define: { __APP_EDITION__: JSON.stringify(edition) },
    plugins: [editionPlugin(edition)],
  });
  const js = r.outputFiles.filter((f) => f.path.endsWith('.js')).map((f) => f.text).join('\n');
  const css = r.outputFiles.filter((f) => f.path.endsWith('.css')).map((f) => f.text).join('\n');
  return { js, css };
}

/**
 * 8.4.0: `url("bsa-vendor:<path>")` in an extension's style.css becomes a data: URL of the font file
 * packages/extensions/vendor/<path> (the frame's CSP allows fonts only as data:). Only .ttf/.woff2 below vendor/.
 */
async function vendorFonts(css) {
  const VENDOR = resolve('packages/extensions/vendor');
  let out = css;
  for (const m of css.matchAll(/url\("bsa-vendor:([A-Za-z0-9_./-]+\.(ttf|woff2))"\)/g)) {
    const file = resolve(VENDOR, m[1]);
    if (!file.startsWith(VENDOR + sep) || m[1].includes('..')) throw new Error(`bsa-vendor path outside vendor/: ${m[1]}`);
    const data = (await readFile(file)).toString('base64');
    out = out.replace(m[0], `url("data:font/${m[2] === 'ttf' ? 'ttf' : 'woff2'};base64,${data}")`);
  }
  return out;
}

/** The manifest as the edition ships it (J/A settings only in J/A). */
export function editionManifest(manifest, edition) {
  const drop = edition === 'ja' ? [] : (JA_SETTINGS[manifest.id] ?? []);
  if (!drop.length || !manifest.contributes?.settings) return manifest;
  return { ...manifest, contributes: { ...manifest.contributes, settings: manifest.contributes.settings.filter((s) => !drop.includes(s.key)) } };
}

/** The assets of the runtime and of our extensions for one edition (build-ui.mjs). */
export async function buildExtensions(edition = editionOf()) {
  return (await buildExtensionsFor(edition, true)).assets;
}

/**
 * Assets and server parts for one edition. `write: false` (tests) leaves the generated source files
 * (faces.generated.ts, bundled.generated.ts) alone.
 */
export async function buildExtensionsFor(edition, write) {
  // 8.4.0: J/A first writes packages/ui/src/ext/faces.generated.ts, which the runtime bundles (frame-face.ts).
  // 8.4.2: loaded only for J/A, so the public source tree of the standard edition can leave build-faces.mjs out.
  const assets = edition === 'ja' ? await (await import('./build-faces.mjs')).buildFaces({ write }) : {};
  if (edition === 'ja') assets['/ext/_runtime/face/shim.js'] = { type: 'text/javascript; charset=utf-8', data: (await bundle('packages/ui/src/ext/frame-face-shim.ts', 'browser', edition)).js };
  const runtime = await bundle('packages/ui/src/ext/frame-runtime.ts', 'browser', edition);
  assets['/ext/_runtime/frame.js'] = { type: 'text/javascript; charset=utf-8', data: runtime.js };
  // Review 6.9c (R69C-4): the terminal widget of the runtime (xterm.js), loaded by the runtime only when needed.
  const term = await bundle('packages/ui/src/ext/frame-terminal.ts', 'browser', edition);
  assets['/ext/_runtime/terminal.js'] = { type: 'text/javascript; charset=utf-8', data: term.js };
  assets['/ext/_runtime/terminal.css'] = { type: 'text/css; charset=utf-8', data: term.css };
  const server = [];
  for (const id of (await readdir(ROOT)).sort()) {
    const dir = join(ROOT, id);
    if (!(await stat(dir)).isDirectory() || id.startsWith('_')) continue;
    const manifest = editionManifest(JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')), edition);
    if (manifest.id !== id) throw new Error(`packages/extensions/src/${id}: manifest id ${manifest.id} differs from the folder name`);
    const entries = manifest.entries ?? {};
    if (entries.ui) {
      const ui = await bundle(join(dir, 'ui.ts'), 'browser', edition);
      assets[`/ext/${id}/${entries.ui}`] = { type: 'text/javascript; charset=utf-8', data: ui.js };
      const own = await vendorFonts(stripJa(await readFile(join(dir, 'style.css'), 'utf8').catch(() => ''), edition));
      if (entries.style) assets[`/ext/${id}/${entries.style}`] = { type: 'text/css; charset=utf-8', data: `${ui.css}\n${own}` };
    }
    let code = null;
    if (entries.server) code = (await bundle(join(dir, 'server.ts'), 'neutral', edition)).js;
    server.push({ manifest, server: code });
  }
  if (write) {
    await writeFile(
      'packages/server/src/ext/bundled.generated.ts',
      `// Generated by scripts/build-ext.mjs from packages/extensions/src. Do not edit.\nexport const BUNDLED_EXTENSIONS: { manifest: unknown; server: string | null }[] = ${JSON.stringify(server, null, 1)};\n`,
    );
  }
  return { assets, server };
}
