import { useState } from 'preact/hooks';
import { api, nativeBridge } from '../api.js';
import { Hint, useConfirm } from '../common.js';
import { t, ts } from '../i18n.js';

/** Import of notes from other programs: first a dry run with the full report, then the real import on a second press. */
export function ImportPanel(props: { say(t: string): void; vaultId?: string | null }) {
  type Res = { ok: boolean; dry: boolean; report: string; notes: number; attachments: number; error?: string; clashes?: { existing: string[]; trash: string[] }; summary?: { written: number; same: number; renamed: string[]; failed: string[]; attachmentsSent: number; attachmentsKnown: number } };
  const [file, setFile] = useState<File | null>(null);
  const [dates, setDates] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const MAX = 300 * 1024 * 1024;
  if (nativeBridge()) return (<><h3>{t('Notizen importieren')}</h3><p class="muted">{t('Der Import läuft im Browser: öffne deinen Server dort unter Menü, Einstellungen, Import.')}</p></>);
  const run = async (dry: boolean): Promise<void> => {
    if (!file) return;
    setBusy(true);
    setRes(null);
    try {
      const r = await fetch(`${props.vaultId ? `/v3/vaults/${props.vaultId}/import` : '/v2/import'}?name=${encodeURIComponent(file.name)}${dry ? '&dry=1' : ''}${dates ? '&dates=1' : ''}`, { method: 'POST', credentials: 'same-origin', body: file });
      const data = (await r.json().catch(() => ({}))) as Partial<Res> & { error?: string };
      if (r.status === 413) setRes({ ok: false, dry, report: '', notes: 0, attachments: 0, error: t('Die Datei ist größer als 300 MB. Bitte den Import-Befehl auf dem Server nutzen (siehe Anleitung).') });
      else if (!r.ok && data.report === undefined) setRes({ ok: false, dry, report: '', notes: 0, attachments: 0, error: r.status === 401 ? t('Bitte neu anmelden.') : t('Fehler ({s}).', { s: r.status }) });
      else setRes(data as Res);
    } catch {
      props.say(t('Import nicht möglich: Verbindung unterbrochen.'));
    }
    setBusy(false);
  };
  return (
    <>
      <h3>{t('Notizen importieren')}</h3>
      <Hint more={t('Möglich sind Obsidian, Logseq, Joplin, Evernote, Notion, Google Keep, Roam, Simplenote, Standard Notes, Bear (Markdown/TextBundle) und Markdown- oder HTML-Dateien. Wähle die Exportdatei (ZIP, ENEX, JEX, JSON, HTML, MD) oder einen als ZIP gepackten Ordner, bis 300 MB. Bilder, PDF und andere Dateien werden als Anhänge mitgenommen. Vorhandene Notizen werden nie überschrieben.')}>{t('Zuerst bekommst du einen Bericht (Trockenlauf), erst danach wird geschrieben.')}</Hint>
      <div class="row"><input type="file" aria-label={t('Exportdatei zum Importieren wählen')} accept=".zip,.enex,.jex,.json,.html,.htm,.md,.markdown,.txt,.textpack,.bear2bk" onChange={(e) => { const f = e.currentTarget.files?.[0] ?? null; setFile(f && f.size > MAX ? null : f); setRes(null); if (f && f.size > MAX) props.say(t('Die Datei ist größer als 300 MB.')); }} /></div>
      <label class="check"><input type="checkbox" checked={dates} onChange={(e) => setDates(e.currentTarget.checked)} /> {t('Änderungsdatum der Quelle in die Notiz schreiben')}</label>
      <div class="row"><button disabled={!file || busy} onClick={() => void run(true)}>{busy ? t('Prüfe …') : t('Prüfen (Trockenlauf)')}</button></div>
      {res?.error && <p class="err" role="alert">{res.error}</p>}
      {res && res.report !== '' && <pre class="card" style="white-space:pre-wrap;max-height:18em;overflow:auto">{res.report}</pre>}
      {res?.dry && res.clashes && res.clashes.existing.length + res.clashes.trash.length > 0 && (
        <div class="card" role="status">
          {res.clashes.existing.length > 0 && <p>{t('{n} Notizen gibt es schon mit anderem Inhalt. Sie werden nicht überschrieben, die importierte Fassung bekommt den Zusatz „(Import)“: {list}', { n: res.clashes.existing.length, list: res.clashes.existing.slice(0, 5).join(', ') + (res.clashes.existing.length > 5 ? ' …' : '') })}</p>}
          {res.clashes.trash.length > 0 && <p>{t('{n} Notizen liegen gelöscht im Papierkorb. Damit du sie wiederherstellen kannst, überschreibt backsAIde sie nicht, die importierte Fassung bekommt den Zusatz „(Import)“: {list}', { n: res.clashes.trash.length, list: res.clashes.trash.slice(0, 5).join(', ') + (res.clashes.trash.length > 5 ? ' …' : '') })}</p>}
        </div>
      )}
      {res?.dry && res.ok && res.notes + res.attachments > 0 && <div class="row"><button disabled={busy} onClick={async () => { if (await ask({ text: t('{n} Notizen und {a} Anhänge jetzt importieren?', { n: res.notes, a: res.attachments }), okText: t('Importieren') })) void run(false); }}>{t('Jetzt importieren')}</button></div>}
      {res && !res.dry && res.summary && <p class={res.ok ? 'muted' : 'err'} role="status">{t('Geschrieben: {w} Notizen, {s} schon gleich vorhanden, {r} unter neuem Namen „(Import)“, Anhänge neu {a}.', { w: res.summary.written, s: res.summary.same, r: res.summary.renamed.length, a: res.summary.attachmentsSent })} {res.summary.failed.length > 0 ? t('FEHLER bei {n} Notizen: {list}', { n: res.summary.failed.length, list: res.summary.failed.slice(0, 5).join('; ') }) : t('Gegenprobe bestanden: alles stimmt mit der Umwandlung überein.')}</p>}
      {askEl}
    </>
  );
}

/** Program update of the server: nothing is asked or installed until the owner presses a button. */
export function UpdatePanel(props: { say(t: string): void }) {
  type St = { enabled: boolean; current: string; available: string | null; restartsItself: boolean; pending: string | null; error?: string; requiresNode?: string; nodeTooOld?: boolean; node?: string };
  const [st, setSt] = useState<St | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const [done, setDone] = useState<{ version: string; restartsItself: boolean } | null>(null);
  return (
    <>
      <h3>{t('Programm-Update')}</h3>
      <Hint more={t('Beim Suchen fragt der Server bei GitHub nach der neuesten Version; GitHub sieht dabei die Adresse deines Servers. Installiert wird nur eine Datei mit gültiger Signatur der Entwickler der Software. Deine Notizen bleiben unberührt. Das Suchen lässt sich beim Betreiber des Servers abschalten.')}>{t('Installiert wird nur nach deiner Bestätigung.')}</Hint>
      <div class="row"><button disabled={busy} onClick={async () => { setBusy(true); try { setSt(await api<St>('GET', '/v2/update')); } catch { props.say(t('Update-Abfrage nicht möglich.')); } setBusy(false); }}>{busy ? t('Suche …') : t('Nach Update suchen')}</button></div>
      {st && !st.enabled && <p class="muted">{t('Die Update-Funktion ist auf diesem Server abgeschaltet.')}</p>}
      {st?.enabled && st.error && <p class="err" role="alert">{t('Suche fehlgeschlagen: {e}', { e: st.error })}</p>}
      {st?.enabled && !st.error && !st.available && <p class="muted">{t('Version {v} ist aktuell.', { v: st.current })}</p>}
      {st?.pending && <p class="muted">{t('Ein Update auf {v} wird gerade geprüft; startet es nicht sauber, kehrt der Server selbst zur alten Version zurück.', { v: st.pending })}</p>}
      {/* 7.5.0: the release needs a newer Node.js than the server runs on: a warning instead of the button. */}
      {st?.available && st.nodeTooOld && <p class="err" role="alert">{ts('Version {v} braucht Node.js {r} oder neuer, dieser Server läuft mit Node.js {n}. Bitte zuerst Node.js aktualisieren (am einfachsten den Installer von backsAIde noch einmal ausführen), dann das Update installieren.', { v: st.available, r: st.requiresNode ?? '', n: st.node ?? '' })}</p>}
      {st?.available && !st.nodeTooOld && !done && (
        <div class="card">
          <p><strong>{t('Version {v} ist verfügbar', { v: st.available })}</strong> {t('(installiert: {c}).', { c: st.current })}</p>
          <button disabled={busy} onClick={async () => {
            if (!(await ask({ text: t('Version {v} jetzt installieren? Der Server ist danach etwa eine Minute nicht erreichbar.', { v: st.available ?? '' }), okText: t('Installieren') }))) return;
            setBusy(true);
            try { const r = await api<{ version: string; restartsItself: boolean }>('POST', '/v2/update/apply', {}); setDone(r); } catch { props.say(t('Update abgelehnt oder fehlgeschlagen. Es wurde nichts verändert.')); }
            setBusy(false);
          }}>{t('Jetzt installieren')}</button>
        </div>
      )}
      {done && <p class="muted">{t('Version {v} ist installiert.', { v: done.version })} {done.restartsItself ? t('Der Server startet jetzt neu, melde dich in etwa einer Minute wieder an.') : t('Bitte starte den Server-Dienst neu.')}</p>}
      {askEl}
    </>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange(t: T): void }) {
  return (
    <div class="tabs" role="tablist">
      {tabs.map((t) => <button key={t.id} role="tab" aria-selected={value === t.id} class={`tab ${value === t.id ? 'on' : ''}`} onClick={() => onChange(t.id)}>{t.label}</button>)}
    </div>
  );
}

