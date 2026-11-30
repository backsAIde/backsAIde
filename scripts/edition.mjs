// 8.4.0: the edition of a build, from ONE switch: BACKSAIDE_EDITION=standard (default) or ja ("backsAIde X J/A", with the
// J/A surfaces of the Agenten-Cockpit). The technical version stays plain x.y.z in both; the edition is
// a build constant (packages/server/src/version.generated.ts, __APP_EDITION__ in the page bundles), shown next to the
// version, and the J/A files carry "-JA" in their names. Dropping an edition later means dropping its value here.
//
// How code leaves the standard build (cleanly, not hidden):
// - a module `x.ts` with a sibling `x.standard.ts` (or .tsx) is replaced by that sibling in the standard bundles
//   (esbuild plugin `editionPlugin`), so the J/A code is not in the files at all;
// - a stylesheet block between `/* bsa-edition:ja */` and `/* /bsa-edition:ja */` is cut out (`stripJa`).
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const EDITIONS = ['standard']; // public source tree: standard only

/** The edition named by BACKSAIDE_EDITION (default standard); anything else stops the build. */
export function editionOf(env = process.env) {
  const v = String(env.BACKSAIDE_EDITION ?? 'standard').trim().toLowerCase();
  if (!EDITIONS.includes(v)) throw new Error(`BACKSAIDE_EDITION must be one of ${EDITIONS.join(', ')} (is "${env.BACKSAIDE_EDITION}")`);
  return v;
}

/** The part of a file name that marks the edition ("-JA", nothing for standard). */
export const editionSuffix = (edition) => (edition === 'ja' ? '-JA' : '');

/** The version as people see it ("8.4.0" or "8.4.0 J/A"). */
export const editionLabel = (version, edition) => (edition === 'ja' ? `${version} J/A` : version);

const JA_BLOCK = /\/\* bsa-edition:ja \*\/[\s\S]*?\/\* \/bsa-edition:ja \*\//g;

/** The text without its J/A blocks in the standard edition (unchanged for J/A). An unclosed block stops the build. */
export function stripJa(text, edition) {
  const open = (text.match(/\/\* bsa-edition:ja \*\//g) ?? []).length;
  const close = (text.match(/\/\* \/bsa-edition:ja \*\//g) ?? []).length;
  if (open !== close) throw new Error('bsa-edition:ja block without its end marker');
  return edition === 'ja' ? text : text.replace(JA_BLOCK, '');
}

/** esbuild plugin: in the standard edition `./x.js` resolves to `./x.standard.ts(x)` when that file exists. */
export function editionPlugin(edition) {
  return {
    name: 'bsa-edition',
    setup(b) {
      if (edition === 'ja') return;
      b.onResolve({ filter: /^\.\.?\/.*\.js$/ }, (args) => {
        for (const ext of ['.standard.ts', '.standard.tsx']) {
          const p = join(args.resolveDir, args.path.replace(/\.js$/, ext));
          if (existsSync(p)) return { path: p };
        }
        return undefined;
      });
    },
  };
}
