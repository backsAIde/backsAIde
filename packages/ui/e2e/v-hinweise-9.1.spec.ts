import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 9.1.0 (owner 06.12.2026): a banner the person has seen goes away and comes back only when its content changes. Seen
 * means a few seconds in sight while the page is visible; the server keeps it with the person (GET/POST
 * /v3/me/hinweise), never the browser.
 */

test.describe.configure({ mode: 'serial' });

const HINTS = ['zustand', 'cockpit', 'mfa', 'backup', 'offer', 'reserve', 'renew', 'update', 'probe'];
const base = (): string => state().base;

async function shownHints(page: Page): Promise<string[]> {
  return page.locator('.banners [data-hint]').evaluateAll((els) => els.map((e) => e.getAttribute('data-hint') ?? ''));
}

async function seenOnServer(page: Page): Promise<{ id: string; fingerprint: string; until: string | null }[]> {
  const r = await page.request.get(`${base()}/v3/me/hinweise`, { headers: { origin: base() } });
  return ((await r.json()) as { seen: { id: string; fingerprint: string; until: string | null }[] }).seen;
}

test('a banner seen once stays away at the next sign-in; with another content it shows again', async ({ browser }) => {
  test.setTimeout(150_000);
  const s = state();
  const first = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = watchConsole(first);
  await login(first, s.ownerToken, await freshOwnerCode());
  // Earlier specs may have seen these banners already: an older fingerprint on the server shows them again.
  for (const id of HINTS) await first.request.post(`${base()}/v3/me/hinweise`, { headers: { origin: base(), 'content-type': 'application/json' }, data: JSON.stringify({ id, fingerprint: 'older-content', days: null }) });
  await first.reload();
  await expect(first.locator('.ws')).toBeVisible();
  // Opening the bell shows every banner, so whatever the test server warns about is in sight.
  const bell = first.locator('.bell-btn');
  if (await bell.isVisible().catch(() => false)) await bell.click();
  await expect.poll(async () => (await shownHints(first)).filter((h) => HINTS.includes(h)).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const before = (await shownHints(first)).filter((h) => HINTS.includes(h));
  // Still in sight for the rest of this visit, so it can be read.
  await first.waitForTimeout(4000);
  expect((await shownHints(first)).filter((h) => HINTS.includes(h))).toEqual(before);
  // Recorded as seen on the server, until the content changes (no end date; mfa and reserve remind again after 30 days).
  const REMIND = ['mfa', 'reserve'];
  await expect.poll(async () => (await seenOnServer(first)).filter((x) => before.includes(x.id) && (REMIND.includes(x.id) ? x.until !== null : x.until === null)).map((x) => x.id).sort(), { timeout: 10_000 }).toEqual([...before].sort());
  const stored = await seenOnServer(first);
  // Nothing about it in browser storage.
  expect(await first.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toMatch(/hinweis|fingerprint/i);
  expect(errors).toEqual([]);
  await first.close();

  // Second sign-in (a new browser session): the same content does not show again.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const second = await ctx.newPage();
  const errors2 = watchConsole(second);
  await login(second, s.ownerToken, await freshOwnerCode());
  await second.waitForTimeout(5000);
  const bell2 = second.locator('.bell-btn');
  if (await bell2.isVisible().catch(() => false)) await bell2.click();
  const again = (await shownHints(second)).filter((h) => before.includes(h));
  expect(again).toEqual([]);

  // The content changes (the server holds another fingerprint than what the banner says now): it shows again.
  const one = before[0] as string;
  const old = stored.find((x) => x.id === one);
  expect(old).toBeTruthy();
  const r = await second.request.post(`${base()}/v3/me/hinweise`, { headers: { origin: base(), 'content-type': 'application/json' }, data: JSON.stringify({ id: one, fingerprint: 'older-content', days: null }) });
  expect(r.status()).toBe(200);
  await second.reload();
  await expect(second.locator('.ws')).toBeVisible();
  const bell3 = second.locator('.bell-btn');
  await expect.poll(async () => {
    if (await bell3.isVisible().catch(() => false) && (await bell3.getAttribute('aria-expanded')) !== 'true') await bell3.click();
    return shownHints(second);
  }, { timeout: 15_000 }).toContain(one);
  // Seen again after a few seconds: back to the content in sight.
  await expect.poll(async () => (await seenOnServer(second)).find((x) => x.id === one)?.fingerprint, { timeout: 15_000 }).toBe(old?.fingerprint);
  expect(errors2).toEqual([]);
  await ctx.close();
});
