// Prints one local HTML file to PDF with headless Chrome: node pdf.mjs <in.html> <out.pdf> <printToPDF options as JSON>
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const [src, out, opts] = process.argv.slice(2);
const page = await launch(9400 + Math.floor(Math.random() * 500));
try {
  await page.goto(pathToFileURL(resolve(src)).href, 800);
  // wait until every picture is loaded
  await page.eval(`Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })))`);
  await sleep(300);
  await page.pdf(out, JSON.parse(opts));
} finally {
  await page.close();
}
