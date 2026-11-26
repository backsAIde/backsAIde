// Copies the final logo (round 11, "f3", dark version) into the repository and renders the icons that need a
// full-bleed background: maskable web app icons and the Android adaptive icon foreground. Run once when the logo
// changes: node scripts/make-brand-assets.mjs [folder with the f3-*.svg and png/f3-icon-*.png files]
// The results are committed; the normal UI build only reads them (no browser needed to build).
import { chromium } from '@playwright/test';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const src = process.argv[2] ?? process.env.BSA_BRAND_SRC;
if (!src) {
  console.error('ABBRUCH: Logo-Ordner fehlt. Aufruf: node scripts/make-brand-assets.mjs <Ordner> (oder BSA_BRAND_SRC setzen).');
  process.exit(1);
}
const out = 'packages/ui/assets/brand';
const res = 'packages/android/app/src/main/res';
await mkdir(out, { recursive: true });

// The dark versions on purpose: the owner wants the logo on its dark tile in light mode, too.
await copyFile(join(src, 'f3-logo-dark.svg'), join(out, 'logo.svg'));
await copyFile(join(src, 'f3-icon.svg'), join(out, 'icon.svg'));
for (const s of [16, 32, 180, 192, 512]) await copyFile(join(src, 'png', `f3-icon-${s}.png`), join(out, `icon-${s}.png`));

/** The icon without rounded corners and with the bust scaled around the centre (for masks that cut the edges). */
const icon = await readFile(join(src, 'f3-icon.svg'), 'utf8');
const tile = '<rect width="512" height="512" rx="96" fill="url(#bgI)"/>';
if (!icon.includes(tile)) throw new Error('f3-icon.svg: background tile not found');
const fullBleed = (scale) => {
  const [head, rest] = icon.split(tile);
  const body = rest.slice(0, rest.lastIndexOf('</svg>'));
  return `${head}<rect width="512" height="512" fill="url(#bgI)"/><g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${body}</g></svg>`;
};

const browser = await chromium.launch();
const page = await browser.newPage();
const render = async (svg, size, file) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg.replace(/width="512" height="512"/, `width="${size}" height="${size}"`)}</body></html>`);
  await writeFile(file, await page.locator('svg').first().screenshot({ omitBackground: true }));
};
// Web app (maskable): the safe zone is a circle of 80 % of the width.
for (const s of [192, 512]) await render(fullBleed(0.8), s, join(out, `icon-maskable-${s}.png`));
// Android adaptive icon: 108 dp layer, the visible part is the inner 72 dp, the safe zone a circle of 66 dp.
await rm(join(res, 'drawable/ic_fg.xml'), { force: true });
await mkdir(join(res, 'drawable-nodpi'), { recursive: true });
await render(fullBleed(0.7), 432, join(res, 'drawable-nodpi/ic_fg.png'));
await browser.close();
console.log(`Brand assets written to ${out} and ${res}/drawable-nodpi/ic_fg.png`);
