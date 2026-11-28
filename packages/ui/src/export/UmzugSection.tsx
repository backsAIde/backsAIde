import { useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { branded } from '../app/brand.js';
import { exportProblem, serverChoices } from './ExportDialog.js';
import { serverExport, type ServerTarget } from './server.js';

/**
 * "Umzug in anderes Programm" in the vault settings (6.8): the whole vault (what the person may read) as a ready-to-import
 * package for Obsidian, Logseq, Notion, Joplin or Evernote, or as Markdown with attachments. Works in the browser
 * (download) and in the app (system "save as").
 */
export function UmzugSection({ vault }: { vault: { id: string; name: string } }) {
  const [target, setTarget] = useState<ServerTarget>('obsidian');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const choices = serverChoices();
  const hint = choices.find(([k]) => k === target)?.[2] ?? '';
  const run = async (): Promise<void> => {
    setBusy(true);
    setMsg('');
    const r = await serverExport(vault.id, target).catch(() => ({ error: 'network' }));
    setBusy(false);
    if (typeof r === 'object') setMsg(exportProblem(r.error));
    else if (r === 'cancelled') setMsg(t('Die Datei wurde nicht gespeichert.'));
    else setMsg(r === 'started' ? t('Der Download hat begonnen.') : t('Gespeichert.'));
  };
  return (
    <section class="umzug" data-umzug>
      <h3>{t('Umzug in anderes Programm')}</h3>
      <p class="muted">{branded(t('Alle Notizen von „{n}“, die du lesen darfst, als fertiges Paket für ein anderes Programm. backsAIde selbst speichert weiter in seinen eigenen Formaten; die Datei ist nicht verschlüsselt.', { n: vault.name }))}</p>
      <label>{t('Ziel')} <select data-umzug-target value={target} onChange={(e) => setTarget(e.currentTarget.value as ServerTarget)}>
        {choices.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select></label>
      <p class="muted">{hint}</p>
      <div class="row"><button type="button" class="btn" data-umzug-run disabled={busy} onClick={() => void run()}>{busy ? t('Wird erstellt …') : t('Paket erstellen')}</button></div>
      {msg && <p class="muted" role="status">{msg}</p>}
    </section>
  );
}
