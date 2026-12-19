import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 9.1.13 (owner, 18.12.2026): testers of a probe server get a simulated agent (no AI, no Claude): it looks like a chat,
 * fixed words work on the tester's own notes, everything else is kept as a note. The limits stand at the very start,
 * with the thanks to Sebastian Kauffmann.
 */

before(() => {
  const w = installDom();
  Object.defineProperty(globalThis, 'location', { value: w.location, configurable: true });
});

const mounted: HTMLElement[] = [];
afterEach(async () => {
  const { render } = await import('preact');
  for (const r of mounted.splice(0)) render(null, r);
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

test('intents: note, task, search, help, everything else; English words too', async () => {
  const { intentOf } = await import('../src/workspace/ProbeAgent.js');
  assert.deepEqual(intentOf('merke Milch kaufen'), { kind: 'note', text: 'Milch kaufen' });
  assert.deepEqual(intentOf('Notiz: Idee für morgen'), { kind: 'note', text: 'Idee für morgen' });
  assert.deepEqual(intentOf('aufgabe Zahnarzt\nanrufen'), { kind: 'task', text: 'Zahnarzt anrufen' });
  assert.deepEqual(intentOf('suche Garten'), { kind: 'search', text: 'Garten' });
  assert.deepEqual(intentOf('task buy bread'), { kind: 'task', text: 'buy bread' });
  assert.deepEqual(intentOf('Hilfe'), { kind: 'help' });
  assert.deepEqual(intentOf('merke'), { kind: 'other', text: 'merke' });
  assert.deepEqual(intentOf('Schreib mir ein Gedicht'), { kind: 'other', text: 'Schreib mir ein Gedicht' });
  assert.equal((intentOf('x'.repeat(9000)) as { text: string }).text.length, 4000);
});

test('note names stay in the agent folder and hold no path characters', async () => {
  const { noteFor } = await import('../src/workspace/ProbeAgent.js');
  const p = noteFor('Notiz', '../geheim/a:b*?"<>|#^[x]', new Date(2026, 11, 18, 5, 6, 7));
  assert.equal(p.split('/').length, 2);
  assert.match(p, /^Agent-Probe\/Notiz 2026-12-18 05-06-07 [^/\\:*?"<>|#^[\]]+\.md$/);
  // No invisible format characters (a right-to-left override would show the name reversed), security review 9.1.13.
  const rlo = String.fromCharCode(0x202e);
  assert.doesNotMatch(noteFor('Notiz', `ab${rlo}cd`, new Date(2026, 11, 18)), /\p{Cf}/u);
});

async function fakeWs(): Promise<{ ws: import('../src/workspace/state.js').Workspace; saved: { path: string; content: string; base: number | null }[] }> {
  const { Workspace } = await import('../src/workspace/state.js');
  const saved: { path: string; content: string; base: number | null }[] = [];
  const source = {
    vault: { id: 'v1', name: 'Persönlich' },
    save: async (path: string, content: string, base: number | null) => {
      saved.push({ path, content, base });
      const rev = (ws.notes.get(path)?.rev ?? 0) + 1;
      ws.put({ id: path, path, content, rev, updatedAt: new Date().toISOString(), write: true });
      return { ok: true as const, rev, merged: false };
    },
  };
  const ws = new Workspace(source as unknown as import('../src/workspace/source.js').VaultSource);
  ws.put({ id: 'g', path: 'Garten/Beete.md', content: 'Tomaten im Garten pflanzen', rev: 1, updatedAt: new Date().toISOString(), write: true });
  return { ws, saved };
}

async function say(root: HTMLElement, text: string): Promise<void> {
  const ta = root.querySelector('textarea') as HTMLTextAreaElement;
  ta.value = text;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(20);
  (root.querySelector('form.pa-send') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);
}

test('the simulated agent: marked as simulation, notes, tasks, search, the rest kept as a note; nothing in browser storage', async () => {
  const { h } = await import('preact');
  const { ProbeAgentView } = await import('../src/workspace/ProbeAgent.js');
  const { ws, saved } = await fakeWs();
  const opened: string[] = [];
  const root = await mount(h(ProbeAgentView, { ws, delayMs: 0, onOpen: (p: string) => opened.push(p) }));
  assert.match(root.querySelector('[data-probe-sim]')?.textContent ?? '', /Simulation, keine KI/);
  assert.ok(root.querySelector('.probe-agent.pa-agentic'));
  // No logo; 9.1.19 adds the help video button with its play icon.
  assert.equal([...root.querySelectorAll('img, svg')].filter((e) => !e.closest('[data-video-button]')).length, 0, 'no logo');

  await say(root, 'merke Milch und Brot');
  assert.equal(saved.length, 1);
  assert.match(saved[0]!.path, /^Agent-Probe\/Notiz .* Milch und Brot\.md$/);
  assert.equal(saved[0]!.content, 'Milch und Brot\n');
  assert.match(root.textContent ?? '', /Gemerkt/);

  await say(root, 'aufgabe Zahnarzt anrufen');
  await say(root, 'aufgabe - [ ] Rechnung zahlen');
  assert.equal(saved[1]!.path, 'Agent-Probe/Aufgaben.md');
  assert.equal(saved[1]!.base, null);
  assert.equal(saved[2]!.base, 1, 'the second task is added to the note there is');
  assert.equal(ws.notes.get('Agent-Probe/Aufgaben.md')?.content, '- [ ] Zahnarzt anrufen\n- [ ] Rechnung zahlen\n');

  await say(root, 'suche Tomaten');
  assert.match(root.textContent ?? '', /passende Notizen gefunden/);
  const hit = [...root.querySelectorAll('.pa-steps button')].find((b) => b.textContent === 'Garten/Beete') as HTMLButtonElement;
  assert.ok(hit);
  hit.click();
  assert.deepEqual(opened, ['Garten/Beete.md']);

  await say(root, 'Fasse meine Woche zusammen');
  const last = saved[saved.length - 1]!;
  assert.match(last.path, /^Agent-Probe\/Eingabe /);
  assert.match(last.content, /simulierten Agenten/);
  assert.match(root.textContent ?? '', /nur simuliert/);

  (root.querySelector('.pa-look select') as HTMLSelectElement).value = 'cockpit';
  root.querySelector('.pa-look select')!.dispatchEvent(new Event('change', { bubbles: true }));
  await tick(20);
  assert.ok(root.querySelector('.probe-agent.pa-cockpit'));
  const win = document.defaultView!;
  // Nothing of the notes, tasks or the conversation. (9.1.19: look.ts keeps only the display choice "agentic"/"cockpit"
  // in the browser's own storage, which this test window does not see; security review 9.1.19: nothing secret.)
  assert.equal(win.localStorage.length, 0);
  assert.equal(win.sessionStorage.length, 0);
});

test('work area: the agent in front folds both sidebars away and brings them back; testers get the simulation, never the cockpit', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = (await readFile(new URL('../src/workspace/Workspace.tsx', import.meta.url), 'utf8')).replace(/\s+/g, ' ');
  assert.match(src, /if \(agentFront && !beforeAgent\.current\) \{ beforeAgent\.current = \{ left: leftOpen, right: rightOpen \}; setLeftOpen\(false\); setRightOpen\(false\); \}/);
  assert.match(src, /else if \(!agentFront && beforeAgent\.current\) \{ const was = beforeAgent\.current; beforeAgent\.current = null; setLeftOpen\(was\.left\); setRightOpen\(was\.right\); \}/);
  // A tester's agent is always the simulation, even if a cockpit were there; never the cockpit.
  assert.match(src, /= probeAgent \? \{ kind: 'probe-agent'/);
  assert.match(src, /tab\.kind === 'probe-agent'\) return probeAgent \? <ProbeAgentView/);
  const app = (await readFile(new URL('../src/app/App.tsx', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  // 9.1.16 (owner): on a probe server every account gets the simulated agent, in the app too (no real Claude runs there).
  assert.match(app, /probeAgent=\{me\?\.probe !== undefined\}/);
  assert.match(app, /<AgentButton sim=\{me\?\.probe !== undefined\}/);
  // The simulation itself calls no server route of its own: only the note source of the page.
  const agent = await readFile(new URL('../src/workspace/ProbeAgent.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(agent, /api\(|fetch\(|\/v3\/|terminal|claude\.ai|anthropic/i);
});

test('limits at the very start: full rules with the simulation, thanks to Sebastian Kauffmann, reminder after redeeming; all in English too', async () => {
  const { PROBE_RULES, PROBE_THANKS, PROBE_LIMITS_SHORT } = await import('../src/app/probe.js');
  const { HELP } = await import('../src/workspace/ProbeAgent.js');
  const { EN } = await import('../src/i18n-en.js');
  const all = PROBE_RULES.join(' ');
  for (const w of ['E-Mail', 'Claude', 'Agenten-Cockpit', 'Erweiterungen', 'Bewerbungen', 'Umzug', 'teilen', 'Sicherungen', 'Updates', 'Verwaltung', 'Simulation ohne KI']) assert.ok(all.includes(w), w);
  assert.match(PROBE_THANKS, /Sebastian Kauffmann/);
  assert.match(PROBE_LIMITS_SHORT, /Simulation ohne KI/);
  for (const s of [...PROBE_RULES, PROBE_THANKS, PROBE_LIMITS_SHORT, ...HELP]) assert.ok(EN[s], s);
});
