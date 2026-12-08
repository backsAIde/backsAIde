import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installDom, tick } from './dom.js';

/**
 * 8.6.0 (owner, 02.12.2026): one search for everything. The normal search (quick switcher, search pane) finds
 * functions and single settings too, on top under "Funktionen", with everyday words; only what the person can reach.
 */

before(() => {
  installDom();
});

const mounted: HTMLElement[] = [];
afterEach(async () => {
  const { render } = await import('preact');
  for (const r of mounted.splice(0)) render(null, r);
  const { setLang } = await import('../src/i18n.js');
  setLang('de');
});

async function mount(vnode: unknown): Promise<HTMLElement> {
  const { render } = await import('preact');
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(vnode as Parameters<typeof render>[0], root);
  mounted.push(root);
  await tick(60);
  return root;
}

const ADMIN = { admin: true, owner: true, ownsShared: true, native: false, vault: true };
const PERSON = { admin: false, owner: false, ownsShared: false, native: false, vault: true };
const PHONE = { ...PERSON, native: true };

async function finder(ctx: typeof ADMIN, off: string[] = []) {
  const { reachableSettings, settingCommand, findFunctions } = await import('../src/app/find.js');
  const opened: string[] = [];
  const cmds = reachableSettings(ctx, (m) => m === undefined || !off.includes(m)).map((e) => settingCommand(e, (x) => opened.push(x.id)));
  return { find: (q: string) => findFunctions(q, cmds).map((c) => c.id.replace(/^find:/, '')), cmds, opened };
}

test('8.6.0: everyday words find the setting (Handy, QR, Backup, Abmeldezeit, Timer, Passwort)', async () => {
  const { find } = await finder(ADMIN);
  assert.equal(find('Handy')[0], 'pair');
  assert.ok(find('App koppeln').includes('pair'));
  assert.ok(find('qr').includes('pair'));
  assert.equal(find('Backup')[0], 'backup');
  assert.equal(find('Abmeldezeit')[0], 'idle');
  assert.ok(find('timer').includes('idle'));
  assert.ok(find('Passwort').includes('mfa'));
  assert.ok(find('Passwort').includes('reserve'));
  assert.ok(find('zwei faktor').includes('mfa'), 'hyphen and case do not matter');
  assert.ok(find('schlussel').includes('reserve'), 'umlauts do not matter');
  assert.ok(find('Sprache').includes('language'));
  assert.ok(find('Papierkorb').length === 0, 'the trash is a command of the app, not a setting');
  assert.ok(find('Zustand').includes('health'));
  assert.ok(find('Export').includes('handover'));
});

test('8.6.0: a name that starts with the words comes first; search syntax and single letters find no functions', async () => {
  const { find } = await finder(ADMIN);
  assert.equal(find('Zwei-Faktor')[0], 'mfa');
  assert.deepEqual(find('tag:#x'), []);
  assert.deepEqual(find('/regex/'), []);
  assert.deepEqual(find('"Sicherung"'), []);
  assert.deepEqual(find('-Sicherung'), []);
  assert.deepEqual(find('S'), []);
  assert.ok(find('Sicherung').length <= 8, 'at most eight');
});

test('8.6.0: rights: admin entries only for admins, the Verwaltung never in the app, module off: gone', async () => {
  const person = await finder(PERSON);
  assert.deepEqual(person.find('Backup').filter((x) => ['backup', 'backup-second', 'backup-keep'].includes(x)), []);
  assert.ok(!person.find('Benutzer').includes('users'));
  assert.ok(!person.find('Zustand').includes('health'));
  assert.ok(!person.find('Sprachdateien').includes('langfiles'));
  assert.ok(person.find('Handy').includes('pair'), 'pairing is for everyone');
  const owner = await finder({ ...PERSON, ownsShared: true });
  assert.ok(owner.find('Tresore').includes('vaults'), 'owner of a shared vault sees its rights');
  const phone = await finder({ ...ADMIN, native: true });
  assert.deepEqual(phone.cmds.filter((c) => c.where?.startsWith('Verwaltung')).map((c) => c.id), [], 'no Verwaltung in the app');
  assert.ok(!phone.find('Abmeldezeit').includes('idle'), 'the app has no idle sign-out');
  assert.ok(!phone.find('Import').includes('import'));
  assert.ok((await finder(PHONE)).find('Fingerabdruck').includes('app-lock'), 'the app lock only in the app');
  assert.ok(!(await finder(PERSON)).find('Fingerabdruck').includes('app-lock'));
  const noClaude = await finder(ADMIN, ['claude']);
  assert.ok(!noClaude.find('Konnektor').includes('claude'));
  const noVault = await finder({ ...ADMIN, vault: false });
  assert.ok(!noVault.find('Erweiterungen').includes('extensions'), 'the extensions tab needs an open vault');
});

test('8.6.0: commands are found by their words, and only when they can run', async () => {
  const { findFunctions } = await import('../src/app/find.js');
  const ran: string[] = [];
  const cmds = [
    { id: 'read-aloud', name: 'Vorlesen (Auswahl oder ganze Notiz)', run: () => ran.push('read'), when: () => true },
    { id: 'open-trash', name: 'Papierkorb öffnen', run: () => ran.push('trash') },
    { id: 'rename', name: 'Notiz umbenennen', run: () => ran.push('rename'), when: () => false },
  ];
  assert.deepEqual(findFunctions('Sprachausgabe', cmds).map((c) => c.id), ['read-aloud']);
  assert.deepEqual(findFunctions('gelöscht', cmds).map((c) => c.id), ['open-trash']);
  assert.deepEqual(findFunctions('umbenennen', cmds), [], 'not runnable now: not offered');
});

test('8.6.0: in English the English words and names count, the German ones still do', async () => {
  const { setLang } = await import('../src/i18n.js');
  setLang('en');
  const { find, cmds } = await finder(ADMIN);
  assert.ok(find('two-factor').includes('mfa'));
  assert.ok(find('phone').includes('pair'));
  assert.ok(find('Handy').includes('pair'));
  assert.equal(cmds.find((c) => c.id === 'find:mfa')?.where, 'Keys › Two-factor');
});

test('8.6.0: every text of the search has an English translation', async () => {
  const { EN } = await import('../src/i18n-en.js');
  const { SETTINGS, COMMAND_WORDS, PAGE_NAMES, TAB_NAMES } = await import('../src/app/find.js');
  const texts = [
    ...SETTINGS.flatMap((e) => [e.label, e.words, ...(e.at && e.at !== 'Claude (Web' ? [e.at] : [])]),
    ...Object.values(COMMAND_WORDS), ...Object.values(PAGE_NAMES), ...Object.values(TAB_NAMES),
    'Funktionen', 'Notizen', 'Neue Notiz „{n}“ anlegen',
  ];
  assert.deepEqual(texts.filter((x) => !(x in EN)), []);
});

/** All source files of the page (to check that the search names only what is really there). */
async function sources(): Promise<string> {
  const root = join(import.meta.dirname, '..', 'src');
  const out: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(join(d, e.name));
      else if (/\.tsx?$/.test(e.name) && e.name !== 'find.ts' && !e.name.startsWith('i18n')) out.push(await readFile(join(d, e.name), 'utf8'));
    }
  };
  await walk(root);
  return out.join('\n');
}

test('8.6.0: no invented settings: every place it moves to is a text a page shows, every tab is a tab of its page', async () => {
  const { SETTINGS } = await import('../src/app/find.js');
  const src = await sources();
  const missing = SETTINGS.filter((e) => e.at && !src.includes(`'${e.at}'`) && !src.includes(`>${e.at}`)).map((e) => e.id);
  assert.deepEqual(missing, []);
  const tabs = SETTINGS.filter((e) => e.tab && !src.includes(`id: '${e.tab}'`) && !src.includes(`'${e.tab}' as const`)).map((e) => e.id);
  assert.deepEqual(tabs, []);
});

test('8.6.0: picking a setting moves to it: the field of its label gets the focus and an outline', async () => {
  const { revealSetting } = await import('../src/app/find.js');
  const page = document.createElement('section');
  page.className = 'page';
  page.innerHTML = '<div role="tablist"><button role="tab">Sitzung</button></div><h3>Sitzung</h3><label for="nn">Ordner für neue Notizen (leer: oberste Ebene)</label><input id="nn">';
  document.body.appendChild(page);
  revealSetting('Ordner für neue Notizen (leer: oberste Ebene)');
  assert.equal(document.activeElement?.id, 'nn');
  assert.ok(page.querySelector('label')?.classList.contains('bsa-found'));
  revealSetting('Sitzung');
  assert.equal(document.activeElement?.tagName, 'H3', 'the heading, not the tab of the same name');
  assert.equal(document.activeElement?.getAttribute('tabindex'), '-1');
  // A setting the page shows a moment later (its data loads first) is found as well.
  revealSetting('Zweiter Ort');
  const late = document.createElement('h3');
  late.textContent = 'Zweiter Ort';
  page.appendChild(late);
  await tick(250);
  assert.equal(document.activeElement, late);
  page.remove();
});

test('8.6.0: palette shows the parts of the list with headings; options stay a listbox for screen readers', async () => {
  const { h } = await import('preact');
  const { Palette } = await import('../src/workspace/Palette.js');
  const items = [{ id: 'f', label: 'Zwei-Faktor-Anmeldung', detail: 'Schlüssel › Zwei-Faktor', group: 'Funktionen' }, { id: 'n1', label: 'Notiz', group: 'Notizen' }, { id: 'n2', label: 'Andere', group: 'Notizen' }];
  const picked: string[] = [];
  const root = await mount(h(Palette, { label: 'Schnellwechsler', placeholder: '', items: () => items, empty: () => '', onPick: (it: { id: string }) => picked.push(it.id), onClose: () => undefined }));
  assert.equal(root.querySelectorAll('[role=option]').length, 3);
  assert.deepEqual([...root.querySelectorAll('[role=presentation]')].map((e) => e.textContent), ['Funktionen', 'Notizen']);
  const input = root.querySelector('input') as HTMLInputElement;
  assert.equal(input.getAttribute('aria-activedescendant'), 'pal-0');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.deepEqual(picked, ['f']);
});

function fakeSource() {
  const vault = { id: '0123456789abcdef', name: 'Test', kind: 'personal' as const, role: 'owner' as const, access: 'write' as const };
  return {
    vault, canMove: true, canPurge: true, live: false,
    changes: () => Promise.resolve({ rev: 1, changes: [{ id: 'a', path: 'Sicherung im Keller.md', content: 'Backup der Fotos', rev: 1, updatedAt: '', write: true }] }),
    subscribe: () => () => undefined,
    save: () => Promise.resolve({ ok: true as const, rev: 2, merged: false }),
    remove: () => Promise.resolve(true), move: () => Promise.resolve('conflict' as const), moveFolder: () => Promise.resolve('conflict' as const),
    versions: () => Promise.resolve([]), version: () => Promise.resolve(null), restore: () => Promise.resolve(),
    trash: () => Promise.resolve([]), purge: () => Promise.resolve(), files: () => Promise.resolve([]), fileUrl: (x: string) => `/x/${x}`,
    upload: () => Promise.reject(new Error('no')), exportUrl: () => null, keepCopy: () => Promise.resolve(null), ensure: () => Promise.resolve(null),
  };
}

test('8.6.0: the search pane shows matching functions above the notes; a click runs them', async () => {
  const { h } = await import('preact');
  const { Workspace } = await import('../src/workspace/state.js');
  const { SearchPane } = await import('../src/workspace/Panes.js');
  const { findFunctions, reachableSettings, settingCommand } = await import('../src/app/find.js');
  const ws = new Workspace(fakeSource());
  await ws.refresh();
  const opened: string[] = [];
  const cmds = reachableSettings(ADMIN, () => true).map((e) => settingCommand(e, (x) => opened.push(x.id)));
  const root = await mount(h(SearchPane, { ws, query: 'Backup', onQuery: () => undefined, functions: findFunctions('Backup', cmds), onFunction: (id: string) => cmds.find((c) => c.id === id)?.run() }));
  const fn = root.querySelector('.search-functions');
  assert.ok(fn, 'a part "Funktionen"');
  const first = fn.querySelector<HTMLButtonElement>('button[data-function]');
  assert.equal(first?.textContent, 'Sicherung (Backup)');
  assert.ok(fn.textContent?.includes('Verwaltung › Sicherung'));
  // The notes come after the functions.
  const results = root.querySelector('.results');
  assert.ok(results && fn.compareDocumentPosition(results) & Node.DOCUMENT_POSITION_FOLLOWING);
  first?.click();
  assert.deepEqual(opened, ['backup']);
  const none = await mount(h(SearchPane, { ws, query: 'tag:#x', onQuery: () => undefined, functions: findFunctions('tag:#x', cmds), onFunction: () => undefined }));
  assert.equal(none.querySelector('.search-functions'), null, 'search syntax: notes only, as before');
});

test('8.6.0: with functions on top, a note with exactly the typed name stays what Enter opens', async () => {
  const { h } = await import('preact');
  const { Palette } = await import('../src/workspace/Palette.js');
  const { switcherStart } = await import('../src/app/find.js');
  const items = [{ id: 'pair', kind: 'fn' as const, label: 'Gerät verbinden (Handy, QR-Code)', group: 'Funktionen' }, { id: 'Alt/Handyvertrag.md', kind: 'note' as const, label: 'Handyvertrag', group: 'Notizen' }, { id: 'Handy.md', kind: 'note' as const, label: 'Handy', group: 'Notizen' }];
  const picked: string[] = [];
  const root = await mount(h(Palette, { label: 'Schnellwechsler', placeholder: '', items: () => items, empty: () => '', onPick: (it: { id: string }) => picked.push(it.id), onClose: () => undefined, startAt: switcherStart }));
  const input = root.querySelector('input') as HTMLInputElement;
  input.value = 'handy';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(30);
  assert.equal(input.getAttribute('aria-activedescendant'), 'pal-2');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
  await tick(30);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
  await tick(30);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.deepEqual(picked, ['pair'], 'the arrows still reach the function');
});

test('8.6.0 (review LOW 5): Enter never runs a function the person did not choose', async () => {
  const { h } = await import('preact');
  const { Palette } = await import('../src/workspace/Palette.js');
  const { switcherStart } = await import('../src/app/find.js');
  const enter = async (items: { id: string; kind: 'fn' | 'note' | 'new'; label: string }[], typed: string): Promise<string[]> => {
    const picked: string[] = [];
    const root = await mount(h(Palette, { label: 'Schnellwechsler', placeholder: '', items: () => items, empty: () => '', onPick: (it: { id: string; kind?: string }) => picked.push(`${it.kind ?? ''}:${it.id}`), onClose: () => undefined, startAt: switcherStart }));
    const input = root.querySelector('input') as HTMLInputElement;
    input.value = typed;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(30);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return picked;
  };
  const logout = { id: 'logout', kind: 'fn' as const, label: 'Abmelden' };
  // "abm" + Enter: the best note, not the sign-out on top.
  assert.deepEqual(await enter([logout, { id: 'Abmachung.md', kind: 'note', label: 'Abmachung' }, { id: '', kind: 'new', label: 'Neue Notiz „abm“ anlegen' }], 'abm'), ['note:Abmachung.md']);
  // No note matches: Enter makes the new note, as before the functions came.
  assert.deepEqual(await enter([logout, { id: '', kind: 'new', label: 'Neue Notiz „abm“ anlegen' }], 'abm'), ['new:']);
  // Only functions (a read-only vault): Enter does nothing.
  assert.deepEqual(await enter([logout], 'abm'), []);
});

test('8.6.0 (review LOW 4): a note named like a function marker is opened, never run', async () => {
  const { switcherAction } = await import('../src/app/find.js');
  assert.equal(switcherAction({ id: '\u0001fn:logout', kind: 'note', label: '\u0001fn:logout' }), 'open');
  assert.equal(switcherAction({ id: '\u0001fn:logout', label: '\u0001fn:logout' }), 'open');
  assert.equal(switcherAction({ id: '\u0001new', kind: 'note', label: 'x' }), 'open');
  assert.equal(switcherAction({ id: 'logout', kind: 'fn', label: 'Abmelden' }), 'fn');
  assert.equal(switcherAction({ id: '', kind: 'new', label: 'Neue Notiz' }), 'create');
  assert.equal(switcherAction({ id: '', label: 'typed' }), 'create');
});
