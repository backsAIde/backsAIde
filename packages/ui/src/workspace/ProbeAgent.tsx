import { formatDate, insertCapture } from '@backsaide/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { searchLocal } from './search.js';
import type { Workspace } from './state.js';
import { applyLook, storedLook, type AgentLook } from '../app/look.js';
import { VideoButton } from '../app/help-videos.js';

/**
 * 9.1.13 (owner, 18.12.2026): the agent of a probe server for testers, as a simulation. It looks like a chat with
 * Claude (no logo), but no AI and no Claude runs: a few fixed words work on the tester's own notes with the normal
 * note functions of the page (the same rights, limits and reset as typing a note by hand), everything else is kept as
 * a note with a word on what Claude would do on one's own server. Nothing leaves the server, nothing is kept in the
 * browser.
 */

export const PROBE_AGENT_FOLDER = 'Agent-Probe';
const TASKS = `${PROBE_AGENT_FOLDER}/Aufgaben.md`;
const MAX_INPUT = 4000;

export type { AgentLook } from '../app/look.js';

interface Step {
  label: string;
  path?: string;
}

export interface AgentMsg {
  from: 'me' | 'agent';
  text: string;
  steps?: Step[];
}

/** What the simulation makes of one input (pure, tested without a page). */
export type Intent = { kind: 'note'; text: string } | { kind: 'task'; text: string } | { kind: 'search'; text: string } | { kind: 'help' } | { kind: 'other'; text: string };

export function intentOf(input: string): Intent {
  const s = input.trim().slice(0, MAX_INPUT);
  if (/^(hilfe|help|\?)$/i.test(s)) return { kind: 'help' };
  const m = /^(merke|notiz|note|aufgabe|todo|task|suche|such|finde|search|find)\b\s*:?\s*([\s\S]*)$/i.exec(s);
  const rest = m?.[2]?.trim() ?? '';
  if (m && rest) {
    const w = (m[1] ?? '').toLowerCase();
    if (w === 'merke' || w === 'notiz' || w === 'note') return { kind: 'note', text: rest };
    const line = rest.replace(/\n+/g, ' ');
    // A task typed with its own box ("aufgabe - [ ] x") gets only one (as QuickAdd's captureText does).
    if (w === 'aufgabe' || w === 'todo' || w === 'task') return { kind: 'task', text: line.replace(/^- (\[.\] )?/, '') };
    return { kind: 'search', text: line };
  }
  return { kind: 'other', text: s };
}

/** A note name from the time and the first words (no characters a path cannot hold). */
export function noteFor(kind: string, text: string, now: Date): string {
  const stamp = formatDate(now, 'YYYY-MM-DD HH-mm-ss');
  const words = text.replace(/[\\/:*?"<>|#^[\]\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  return `${PROBE_AGENT_FOLDER}/${kind} ${stamp}${words ? ` ${words}` : ''}.md`;
}

export const HELP = [
  'Ich bin eine Simulation ohne KI. Probier diese Wörter am Anfang deiner Nachricht:',
  '„merke …“ legt eine Notiz an.',
  '„aufgabe …“ trägt eine Aufgabe in „Agent-Probe/Aufgaben“ ein.',
  '„suche …“ durchsucht deine Notizen.',
  'Alles andere speichere ich als Notiz und sage dir, was Claude auf deinem eigenen Server damit täte.',
] as const;

const helpText = (): string => HELP.map((h) => t(h)).join('\n');

/** `delayMs`: the short pause before an answer, like one being written (0 in the tests). */
export function ProbeAgentView({ ws, onOpen, delayMs = 500 }: { ws: Workspace; onOpen(path: string): void; delayMs?: number }) {
  // 9.1.19: the look is remembered, and "Agentic OS" gives the whole page red accents (look.ts).
  const [look, setLook] = useState<AgentLook>(() => storedLook() ?? 'agentic');
  useEffect(() => applyLook(look), [look]);
  const [msgs, setMsgs] = useState<AgentMsg[]>(() => [{ from: 'agent', text: helpText() }]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView?.({ block: 'end' }), [msgs.length, busy]);

  const save = async (path: string, content: string): Promise<boolean> => {
    const old = ws.notes.get(path);
    const r = await ws.source.save(path, old ? insertCapture(old.content, content, 'bottom') : content, old ? old.rev : null);
    return r.ok;
  };

  const answer = async (input: string): Promise<AgentMsg> => {
    const it = intentOf(input);
    if (it.kind === 'help') return { from: 'agent', text: helpText() };
    if (it.kind === 'search') {
      const out = searchLocal(ws, it.text, { sort: 'mtime-desc', matchCase: false, limit: 5, snippets: 0 });
      if (out.kind !== 'result') return { from: 'agent', text: t('Diese Suche kann ich hier nicht ausführen. Versuch es mit einfachen Wörtern.') };
      const hits = out.result.hits;
      if (hits.length === 0) return { from: 'agent', text: t('Zu „{q}“ habe ich in deinen Notizen nichts gefunden.', { q: it.text }), steps: [{ label: t('Notizen durchsucht') }] };
      return { from: 'agent', text: t('Ich habe {n} passende Notizen gefunden. Die neuesten:', { n: out.result.total }), steps: hits.map((h) => ({ label: h.path.replace(/\.md$/, ''), path: h.path })) };
    }
    if (it.kind === 'task') {
      const ok = await save(TASKS, `- [ ] ${it.text}\n`);
      return ok
        ? { from: 'agent', text: t('Erledigt. Die Aufgabe steht jetzt in deiner Aufgabenliste.'), steps: [{ label: t('Aufgabe eingetragen'), path: TASKS }] }
        : { from: 'agent', text: t('Die Aufgabe konnte ich nicht speichern. Versuch es gleich noch einmal.') };
    }
    const path = noteFor(it.kind === 'note' ? t('Notiz') : t('Eingabe'), it.text, new Date());
    const body = it.kind === 'note' ? `${it.text}\n` : `${it.text}\n\n> ${t('Gespeichert vom simulierten Agenten des Probe-Servers.')}\n`;
    if (!(await save(path, body))) return { from: 'agent', text: t('Die Notiz konnte ich nicht speichern. Versuch es gleich noch einmal.') };
    if (it.kind === 'note') return { from: 'agent', text: t('Gemerkt. Ich habe dir eine Notiz angelegt.'), steps: [{ label: t('Notiz angelegt'), path }] };
    return {
      from: 'agent',
      text: t('Auf deinem eigenen backsAIde-Server würde jetzt Claude antworten: deine Notizen lesen, zusammenfassen, Aufgaben ableiten oder Texte schreiben. Hier auf dem Probe-Server ist das nur simuliert, deshalb habe ich deine Eingabe als Notiz gespeichert.'),
      steps: [{ label: t('Eingabe als Notiz gespeichert'), path }],
    };
  };

  const send = async (): Promise<void> => {
    const input = draft.trim();
    if (!input || busy) return;
    setDraft('');
    setBusy(true);
    setMsgs((m) => [...m, { from: 'me', text: input }]);
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    const a = await answer(input).catch(() => ({ from: 'agent' as const, text: t('Das hat nicht geklappt. Bitte versuch es noch einmal.') }));
    setMsgs((m) => [...m, a]);
    setBusy(false);
  };

  return (
    <section class={`probe-agent pa-${look}`} aria-label={t('Agent (Simulation)')} data-probe-agent>
      <header class="pa-top">
        <strong class="pa-title">{t('Agent')}</strong>
        <span class="pa-badge" data-probe-sim>{t('Simulation, keine KI')}</span>
        <label class="pa-look">
          <span>{t('Oberfläche:')}</span>
          <select value={look} onChange={(e) => setLook(e.currentTarget.value === 'cockpit' ? 'cockpit' : 'agentic')} aria-label={t('Oberfläche des Agenten')}>
            <option value="agentic">Agentic OS</option>
            <option value="cockpit">{t('Cockpit')}</option>
          </select>
        </label>
      </header>
      <div class="pa-video"><VideoButton id="agent-einschalten" /></div>
      <div class="pa-msgs" role="log" aria-live="polite">
        {msgs.map((m, i) => (
          <div key={i} class={`pa-msg pa-${m.from}`}>
            <div class="pa-text">{m.text}</div>
            {m.steps && (
              <ul class="pa-steps">
                {m.steps.map((s, j) => (
                  <li key={j}>{s.path ? <button type="button" class="link" onClick={() => onOpen(s.path!)}>{s.label}</button> : s.label}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {busy && <div class="pa-msg pa-agent pa-working" role="status">{t('Schreibt …')}</div>}
        <div ref={end} />
      </div>
      <form class="pa-send" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea
          value={draft}
          maxLength={MAX_INPUT}
          rows={2}
          placeholder={t('Schreib dem Agenten, zum Beispiel: merke Einkauf Milch und Brot')}
          aria-label={t('Nachricht an den Agenten')}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
        />
        <button type="submit" class="primary" disabled={busy || !draft.trim()}>{t('Senden')}</button>
      </form>
    </section>
  );
}
