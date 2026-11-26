import { noteName } from '@backsaide/core';
import { useState } from 'preact/hooks';
import type { FileInfo } from '../api.js';
import { Dialog } from '../common.js';
import { t } from '../i18n.js';
import type { Workspace } from '../workspace/state.js';
import { serverExport, type ServerTarget } from './server.js';

/**
 * The "Exportieren" dialog of 6.8 for a note, a folder or the whole vault: one list of formats, each a button. Note
 * formats are made in the page (export/note.ts, loaded on use); folder and vault formats by the server (export/server.ts).
 * Pinnwand and Ansicht have their own export menus in their views.
 */

export type ExportWhat = { kind: 'note'; path: string } | { kind: 'folder'; path: string } | { kind: 'vault' };

type NoteChoice = 'md' | 'txt' | 'html' | 'docx' | 'pdf';

export function noteChoices(): [NoteChoice, string, string][] {
  return [
    ['md', t('Markdown (.md)'), t('Der Text der Notiz, wie er gespeichert ist.')],
    ['txt', t('Reiner Text (.txt)'), t('Ohne Formatierungszeichen; eingebettete Notizen stehen mit darin.')],
    ['html', t('Webseite (.html)'), t('Eine Datei mit Bildern, sieht aus wie die Leseansicht.')],
    ['pdf', t('PDF'), t('Über den Druckdialog („Als PDF speichern“).')],
    ['docx', t('Word (.docx)'), t('Für Word, LibreOffice und Google Docs.')],
  ];
}

export function serverChoices(): [ServerTarget, string, string][] {
  return [
    ['markdown', t('Markdown mit Anhängen (ZIP)'), t('Alle Notizen als Markdown-Dateien in ihren Ordnern, Anhänge dabei; Pinnwände und Ansichten in den eigenen Formaten.')],
    ['obsidian', t('Obsidian (ZIP)'), t('Ein fertiger Obsidian-Tresor: Pinnwände als .canvas, Ansichten als .base.')],
    ['logseq', t('Logseq (ZIP)'), t('Seiten und Tagesnotizen im Aufbau von Logseq, Eigenschaften als „name:: wert“.')],
    ['notion', t('Notion (ZIP)'), t('Markdown und CSV für den Import von Notion; Ansichten werden Datenbanken.')],
    ['joplin', t('Joplin (ZIP)'), t('Markdown mit Front Matter; Ordner werden Notizbücher.')],
    ['enex', t('Evernote (.enex)'), t('Eine ENEX-Datei mit Bildern und Anhängen für den Import von Evernote.')],
  ];
}

/** German text of a refusal of the server export. */
export function exportProblem(code: string): string {
  if (code === 'export_busy') return t('Gerade läuft schon ein Export. Bitte gleich noch einmal versuchen.');
  if (code === 'export_too_large') return t('Der Export ist zu groß für eine ZIP-Datei (über 4 GB oder 65.000 Dateien).');
  if (code === 'export_too_large_for_app') return t('Der Export ist zu groß für die App (über 20 MB). Bitte im Browser exportieren.');
  if (code === 'not_found') return t('Dieser Ordner hat keine Notizen, die du lesen darfst.');
  if (code === 'forbidden') return t('Dafür fehlt das Recht.');
  return t('Der Export ist fehlgeschlagen ({c}).', { c: code });
}

export function ExportDialog({ ws, what, files, onPdf, say, onClose }: {
  ws: Workspace; what: ExportWhat; files: FileInfo[]; onPdf(path: string): void; say(text: string): void; onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const title = what.kind === 'note' ? t('„{n}“ exportieren', { n: noteName(what.path) }) : what.kind === 'folder' ? t('Ordner „{n}“ exportieren', { n: what.path }) : t('Tresor „{n}“ exportieren', { n: ws.source.vault.name });
  const isMarkdown = what.kind === 'note' && /\.md$/i.test(what.path);
  const runNote = async (f: NoteChoice): Promise<void> => {
    if (what.kind !== 'note') return;
    if (f === 'pdf') {
      onClose();
      onPdf(what.path);
      return;
    }
    setBusy(true);
    try {
      const { exportNote } = await import('./note.js');
      const ok = await exportNote(ws, what.path, files, f);
      if (!ok) say(t('Die Datei wurde nicht gespeichert.'));
      onClose();
    } catch {
      say(t('Der Export ist fehlgeschlagen.'));
      setBusy(false);
    }
  };
  const runServer = async (target: ServerTarget): Promise<void> => {
    setBusy(true);
    const r = await serverExport(ws.source.vault.id, target, what.kind === 'folder' ? what.path : '').catch(() => ({ error: 'network' }));
    setBusy(false);
    if (typeof r === 'object') return say(exportProblem(r.error));
    if (r === 'cancelled') say(t('Die Datei wurde nicht gespeichert.'));
    onClose();
  };
  return (
    <Dialog label={title} onClose={onClose}>
      <h2>{title}</h2>
      {what.kind === 'note' && !isMarkdown && <p class="muted">{t('Pinnwände und Ansichten exportierst du über ihr eigenes Menü „Exportieren“.')}</p>}
      <ul class="export-list" role="list" aria-busy={busy}>
        {what.kind === 'note' && isMarkdown && noteChoices().map(([f, label, hint]) => (
          <li key={f}><button type="button" data-export-format={f} disabled={busy} onClick={() => void runNote(f)}>{label}</button> <span class="muted">{hint}</span></li>
        ))}
        {what.kind !== 'note' && serverChoices().map(([f, label, hint]) => (
          <li key={f}><button type="button" data-export-format={f} disabled={busy} onClick={() => void runServer(f)}>{label}</button> <span class="muted">{hint}</span></li>
        ))}
      </ul>
      <p class="muted">{t('Exportiert wird nur, was du lesen darfst. Die Datei ist nicht verschlüsselt.')}</p>
      <div class="row"><button type="button" onClick={onClose}>{t('Schließen')}</button></div>
    </Dialog>
  );
}
