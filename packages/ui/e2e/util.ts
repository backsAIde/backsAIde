import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { totp, type E2EState } from './harness.js';

export function state(): E2EState {
  return JSON.parse(readFileSync(join(import.meta.dirname, '.state.json'), 'utf8')) as E2EState;
}

/**
 * Every page must stay free of console errors (CSP violations show up there too) and of failed requests. A 401 is the
 * normal answer while signing in (no session yet, then "code needed"), so it is not counted.
 */
export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400 && r.status() !== 401 && r.request().resourceType() !== 'other') errors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  return errors;
}

/**
 * 7.2: a code of the owner's authenticator that no earlier spec can have used yet. The server takes every time step
 * only once, and specs that run one after the other within the same 30 seconds collided (v-logo then v-sprache).
 * Waits for the next time step to begin, then returns the code one step ahead (as the other specs do).
 */
export async function freshOwnerCode(): Promise<string> {
  // The specs run one after the other in one worker, so this module remembers the step it handed out last; it only
  // waits when the next code would be the same one again. A new worker (after a failure) waits once to be safe.
  for (;;) {
    const step = Math.floor(Date.now() / 30_000) + 1;
    if (lastOwnerStep !== null && step > lastOwnerStep) {
      lastOwnerStep = step;
      return totp(state().ownerSecret, 1);
    }
    if (lastOwnerStep === null) lastOwnerStep = step;
    await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 200));
  }
}

let lastOwnerStep: number | null = null;

/**
 * The Android back key. 9.2.1: a menu or dialog takes the key over once it has been painted; no person is faster than
 * two frames, a test is.
 */
export async function backKey(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => setTimeout(r, 0));
    (window as unknown as { __bsaBack?: () => boolean }).__bsaBack?.();
  });
}

/** Signs in through the page: access key, then a one-time code (the backup codes of the test users). */
export async function login(page: Page, token: string, code: string): Promise<void> {
  await page.goto(state().base);
  // 7.2: the welcome page comes first in the browser.
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await page.getByLabel('Zugangsschlüssel').fill(token);
  await page.getByRole('button', { name: 'Öffnen' }).click();
  await expect(page.getByLabel('Code aus der Authenticator-App')).toBeVisible();
  await page.getByLabel('Code aus der Authenticator-App').fill(code);
  await page.getByRole('button', { name: 'Öffnen' }).click();
  await expect(page.locator('.ws')).toBeVisible();
}

/**
 * Removes a person a spec made for itself, with the admin session of the page. All specs share one server and its
 * member limit (10 by default, users.spec checks it): people left behind made the later specs fail with member_limit.
 */
export async function removePerson(page: Page, id: string): Promise<void> {
  if (!id) return;
  const r = await page.request.fetch(`${state().base}/v3/users/${id}`, { method: 'DELETE', headers: { origin: state().base } });
  if (r.status() !== 200) throw new Error(`remove person: ${r.status()} ${await r.text()}`);
}

/** Reads a note from the server with the page's own session cookie. */
export async function serverNote(page: Page, vault: string, path: string): Promise<{ status: number; content: string; rev: number }> {
  const r = await page.request.get(`${state().base}/v3/vaults/${vault}/note?path=${encodeURIComponent(path)}`);
  const b = (await r.json().catch(() => ({}))) as { content?: string; rev?: number };
  return { status: r.status(), content: b.content ?? '', rev: b.rev ?? 0 };
}

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = (rgb: number[]): number => 0.2126 * channel(rgb[0] ?? 0) + 0.7152 * channel(rgb[1] ?? 0) + 0.0722 * channel(rgb[2] ?? 0);
export function contrastOf(fg: number[], bg: number[]): number {
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x) as [number, number];
  return (a + 0.05) / (b + 0.05);
}

/** Text and background colour of elements (background: the first non-transparent one up the tree). */
export async function colours(page: Page, selector: string): Promise<{ fg: number[]; bg: number[]; text: string }[]> {
  return page.$$eval(selector, (els) =>
    els.slice(0, 20).map((el) => {
      const parse = (c: string): number[] => (c.match(/[\d.]+/g) ?? []).map(Number);
      let bgEl: Element | null = el;
      let bg = 'rgba(0, 0, 0, 0)';
      while (bgEl) {
        const c = getComputedStyle(bgEl).backgroundColor;
        const alpha = /rgba/.test(c) ? Number((c.match(/[\d.]+/g) ?? [])[3] ?? 1) : 1;
        // Light tints (hover, active line) lie over the real surface: look further up for it.
        if (alpha >= 0.5 && !/transparent/.test(c)) {
          bg = c;
          break;
        }
        bgEl = bgEl.parentElement;
      }
      return { fg: parse(getComputedStyle(el).color), bg: parse(bg), text: (el.textContent ?? '').trim().slice(0, 30) };
    }),
  );
}
