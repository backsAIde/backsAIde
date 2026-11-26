import { guest } from '../_types/server.js';

/**
 * Server part of the Agenten-Werkbank (QuickJS sandbox): keeps the result of each scheduled Claude run as a section in
 * `Agenten/Läufe.md` (the only folder it may write). The run itself is started by the host from the fixed arguments
 * of the manifest; this part only gets its output.
 */

const b = guest();

export function entry(r: { exitCode?: number | null; timedOut?: boolean; output?: string; params: Record<string, string> }, at: string): string {
  const state = r.timedOut ? 'abgebrochen (Zeitgrenze)' : r.exitCode === 0 ? 'fertig' : `Fehler (Code ${r.exitCode ?? 'unbekannt'})`;
  const out = String(r.output ?? '').trim().slice(0, 20_000);
  return `\n\n## Lauf ${at} – ${state}\n\n**Auftrag:** ${String(r.params.auftrag ?? '').replace(/\s+/g, ' ').slice(0, 300)}\n\n${out ? out.replace(/^/gm, '> ') : '> (keine Ausgabe)'}\n`;
}

if (b) {
  b.onSchedule('claude-lauf', async (r) => {
    await b.notes.append('Agenten/Läufe.md', entry(r, new Date().toISOString().slice(0, 16).replace('T', ' ')));
    return r.exitCode === 0 ? 'gespeichert' : 'mit Fehler gespeichert';
  });
}
