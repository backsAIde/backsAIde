import { useCallback, useEffect, useState } from 'preact/hooks';
import { ApiError, api, nativeBridge } from './api.js';
import { useConfirm, usePrompt } from './common.js';
import { fmtDate, t, tl, ts } from './i18n.js';
import { branded } from './app/brand.js';

/**
 * Skill library (menu "Skills"): table of all skills with what they are for, import with preview,
 * view, switch on/off, trash and restore. Changing the library works only in the browser (key + second factor);
 * Claude only reads it through the connector.
 */

interface SkillFile { path: string; size: number; sha256: string; script: boolean }
interface SkillMeta { name: string; description: string; license: string; source: string; version: string; files: SkillFile[]; size: number; hasScripts: boolean; enabled: boolean; folder?: string; createdAt: string; updatedAt: string; deletedAt?: string }
interface Candidate { name: string; folder: string; target: string; description: string; license: string; files: number; size: number; hasScripts: boolean; exists: boolean; inTrash: boolean; unchanged: boolean; warnings: string[]; error?: string }
interface ImportRes { ok: boolean; dry: boolean; candidates: Candidate[]; imported: string[]; skipped: string[]; ignoredFiles: number; error?: string }

const kb = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const date = (s: string): string => fmtDate(s, { dateStyle: 'medium' }); // 7.4.4: language of the person
const MAX = 300 * 1024 * 1024;
const ALL = '\u0000all';

/** Every folder that holds a skill, with its parent folders, sorted ("Recht", "Recht/DSGVO", …). */
function folderList(skills: SkillMeta[]): string[] {
  const set = new Set<string>();
  for (const s of skills) {
    const parts = (s.folder ?? '').split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join('/'));
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'de'));
}
const inFolder = (s: SkillMeta, f: string): boolean => f === ALL || (s.folder ?? '') === f || (f !== '' && (s.folder ?? '').startsWith(`${f}/`));
const folderLabel = (f: string): string => (f === '' ? t('Oberste Ebene') : f.split('/').pop() ?? f);
const errText = (e: unknown): string => {
  if (!(e instanceof ApiError)) return t('Das hat nicht geklappt.');
  if (e.code === 'browser_only') return t('Ändern geht nur im Browser.');
  if (e.code === 'skill_error' && typeof e.body.message === 'string') {
    return /Ordner/.test(e.body.message) ? `${e.body.message} ${t('Erlaubt: bis 5 Ebenen, je bis 40 Buchstaben, Ziffern, Leerzeichen oder . _ - & + ( ).')}` : e.body.message;
  }
  return t('Das hat nicht geklappt.');
};

export function SkillsView({ say }: { say(t: string): void }) {
  const [tab, setTab] = useState<'list' | 'import' | 'trash'>('list');
  const [skills, setSkills] = useState<SkillMeta[] | null>(null);
  const [trash, setTrash] = useState<SkillMeta[] | null>(null);
  const [used, setUsed] = useState(0);
  const [q, setQ] = useState('');
  const [folder, setFolder] = useState<string>(ALL);
  const [open, setOpen] = useState<{ skill: SkillMeta; text: string } | null>(null);
  const [ask, askEl] = useConfirm();
  const [askText, askTextEl] = usePrompt();
  const native = Boolean(nativeBridge());

  const load = useCallback(() => {
    void api<{ skills: SkillMeta[]; usedBytes: number }>('GET', '/v2/skills').then((r) => { setSkills(r.skills); setUsed(r.usedBytes); }).catch(() => say(t('Skills konnten nicht geladen werden.')));
    void api<{ skills: SkillMeta[] }>('GET', '/v2/skills?trash=1').then((r) => setTrash(r.skills)).catch(() => undefined);
  }, [say]);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string): Promise<void> => {
    try { await fn(); say(ok); } catch (e) { say(errText(e)); }
    load();
  };
  const moveSkill = async (s: SkillMeta): Promise<void> => {
    const to = await askText({ label: t('Ordner für „{n}“', { n: s.name }), hint: t('Zum Beispiel Recht/DSGVO, leer = oberste Ebene.'), initial: s.folder ?? '', okText: t('Verschieben') });
    if (to === null) return;
    void act(() => api('POST', `/v2/skills/${s.name}/folder`, { folder: to }), to.trim() ? t('{n} liegt jetzt in {f}.', { n: s.name, f: to.trim() }) : t('{n} liegt jetzt auf der obersten Ebene.', { n: s.name }));
  };
  const renameFolder = async (f: string): Promise<void> => {
    const to = await askText({ label: t('Ordner „{f}“ umbenennen oder verschieben', { f }), hint: t('Neuer Pfad, zum Beispiel Arbeit/{f}.', { f: folderLabel(f) }), initial: f, okText: t('Ändern') });
    if (to === null || to.trim() === f) return;
    void act(async () => { await api('POST', '/v2/skills/folder-move', { from: f, to }); setFolder(to.trim() || ALL); }, t('Ordner geändert.'));
  };

  if (open) return <SkillDetail data={open} onBack={() => setOpen(null)} />;
  const ql = q.toLowerCase();
  const folders = folderList(skills ?? []);
  const shown = (skills ?? [])
    .filter((s) => inFolder(s, folder) && (!q || s.name.includes(ql) || s.description.toLowerCase().includes(ql) || (s.folder ?? '').toLowerCase().includes(ql)))
    .sort((a, b) => (a.folder ?? '').localeCompare(b.folder ?? '', 'de') || a.name.localeCompare(b.name));
  const count = (f: string): number => (skills ?? []).filter((s) => inFolder(s, f)).length;

  return (
    <section class="page">
      <h2>Skills <span class="beta-tag">Beta</span></h2>
      <p class="beta-note" role="note">{branded(t('Diese Funktion ist noch in der Beta-Phase und wird zuletzt fertig getestet. Verlässlich sind schon jetzt die Kernfunktionen von backsAIde: Notizen speichern und mit anderen teilen.'))}</p>
      <p class="muted">{t('Deine Skill-Bibliothek für Claude. Auf jedem Rechner brauchst du nur den einen Skill')} <code>backsaide-skills</code> ({t('unter')} <a href="/download" target="_blank" rel="noopener">/download</a>){branded(t('; er holt diese Skills bei Bedarf über den backsAIde-Connector. Claude kann sie nur lesen. Die Ordner sind nur deine Ordnung: Claude sieht immer alle eingeschalteten Skills aus allen Ordnern.'))}</p>
      <div class="tabs" role="tablist">
        {([['list', t('Alle ({n})', { n: skills?.length ?? 0 })], ['import', t('Import')], ['trash', t('Papierkorb ({n})', { n: trash?.length ?? 0 })]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} class={`tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'list' && (
        <>
          <input type="search" placeholder={t('Skills durchsuchen …')} aria-label={t('Skills durchsuchen')} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          {skills?.length === 0 && <p class="muted">{t('Noch keine Skills. Unter „Import“ lädst du deine vorhandenen Skills hoch.')}</p>}
          {skills && skills.length > 0 && <p class="muted">{t('{n} Skills, {s} belegt.', { n: skills.length, s: kb(used) })}</p>}
          {folders.length > 0 && (
            <nav class="skill-folders" aria-label={t('Skill-Ordner')}>
              <button class={folder === ALL ? 'on' : ''} aria-pressed={folder === ALL} onClick={() => setFolder(ALL)}>{t('Alle ({n})', { n: skills?.length ?? 0 })}</button>
              {count('') > 0 && (skills ?? []).some((s) => !s.folder) && <button class={folder === '' ? 'on' : ''} aria-pressed={folder === ''} onClick={() => setFolder('')}>{t('Ohne Ordner ({n})', { n: (skills ?? []).filter((s) => !s.folder).length })}</button>}
              {folders.map((f) => (
                <button key={f} class={folder === f ? 'on' : ''} aria-pressed={folder === f} style={`padding-left:${0.6 + (f.split('/').length - 1) * 1.1}em`} title={f} onClick={() => setFolder(f)}><span aria-hidden="true">📁 </span>{folderLabel(f)} ({count(f)})</button>
              ))}
            </nav>
          )}
          {folder !== ALL && folder !== '' && !native && <div class="row"><span class="muted">{t('Ordner:')} {folder}</span><button onClick={() => void renameFolder(folder)}>{t('Ordner umbenennen oder verschieben')}</button></div>}
          <div style="overflow-x:auto">
            <table class="skills">
              <thead><tr><th>{t('Name')}</th><th>{t('Ordner')}</th><th>{t('Wofür')}</th><th>{t('Lizenz')}</th><th>{t('Größe')}</th><th>{t('Aktiv')}</th><th><span class="sr-only">{t('Aktionen')}</span></th></tr></thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.name} class={s.enabled ? '' : 'off'}>
                    <td><button class="link" onClick={async () => { try { setOpen(await api<{ skill: SkillMeta; text: string }>('GET', `/v2/skills/${s.name}`)); } catch { say(t('Skill nicht lesbar.')); } }}>{s.name}</button>{s.hasScripts && <span class="badge" title={t('Enthält Skripte. Claude muss vor jeder Ausführung fragen.')}>{t('Skripte')}</span>}</td>
                    <td>{s.folder ? <button class="link" title={t('Diesen Ordner zeigen')} onClick={() => setFolder(s.folder ?? ALL)}>{s.folder}</button> : <span class="muted">–</span>}</td>
                    <td>{s.description.length > 220 ? `${s.description.slice(0, 220)} …` : s.description}</td>
                    <td>{s.license || <span class="muted">–</span>}</td>
                    <td>{kb(s.size)}<br /><small class="muted">{s.files.length === 1 ? t('1 Datei') : t('{n} Dateien', { n: s.files.length })}</small></td>
                    <td><input type="checkbox" aria-label={t('{n} aktiv', { n: s.name })} checked={s.enabled} disabled={native} onChange={(e) => void act(() => api('POST', `/v2/skills/${s.name}/enabled`, { enabled: e.currentTarget.checked }), e.currentTarget.checked ? t('{n} eingeschaltet.', { n: s.name }) : t('{n} ausgeschaltet.', { n: s.name }))} /></td>
                    <td>{!native && <button aria-label={t('Ordner von {n} ändern', { n: s.name })} onClick={() => void moveSkill(s)}>{t('Ordner …')}</button>}{!native && <button aria-label={t('{n} löschen', { n: s.name })} onClick={async () => { if (await ask({ text: t('Skill „{n}“ in den Papierkorb legen? Er bleibt 30 Tage wiederherstellbar.', { n: s.name }), okText: t('In den Papierkorb'), danger: true })) void act(() => api('DELETE', `/v2/skills/${s.name}`), t('{n} liegt im Papierkorb.', { n: s.name })); }}>{t('Löschen')}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'import' && (native ? <p class="muted">{t('Der Import läuft im Browser: öffne deinen Server dort unter Menü, Skills.')}</p> : <SkillImport say={say} folders={folders} start={folder === ALL ? '' : folder} onDone={() => { load(); setTab('list'); }} />)}

      {tab === 'trash' && (
        <>
          {trash?.length === 0 && <p class="muted">{t('Der Papierkorb für Skills ist leer. Gelöschte Skills bleiben hier 30 Tage.')}</p>}
          {trash?.map((s) => (
            <div class="row" key={s.name}>
              <span>{s.name}<small class="muted"> · {t('gelöscht')} {s.deletedAt ? date(s.deletedAt) : ''}</small></span>
              {!native && <span style="display:flex;gap:8px">
                <button onClick={() => void act(() => api('POST', `/v2/skills/${s.name}/restore`, {}), t('{n} ist wieder da.', { n: s.name }))}>{t('Wiederherstellen')}</button>
                <button onClick={async () => { if (await ask({ text: ts('„{n}“ endgültig löschen? Das lässt sich nicht rückgängig machen.', { n: s.name }), okText: ts('Endgültig löschen'), danger: true })) void act(() => api('DELETE', `/v2/skills/${s.name}?purge=1`), t('{n} ist endgültig gelöscht.', { n: s.name })); }}>{ts('Endgültig löschen')}</button>
              </span>}
            </div>
          ))}
        </>
      )}
      {askEl}
      {askTextEl}
    </section>
  );
}

function SkillDetail({ data, onBack }: { data: { skill: SkillMeta; text: string }; onBack(): void }) {
  const s = data.skill;
  return (
    <section class="page">
      <div class="row"><h2>{s.name}</h2><button onClick={onBack}>{t('← Alle Skills')}</button></div>
      <p>{s.description}</p>
      <p class="muted">{t('Lizenz:')} {s.license || t('keine Angabe')} · {t('Quelle:')} {s.source} · {t('geändert')} {date(s.updatedAt)} · {t('Version')} {s.version.slice(0, 12)}</p>
      {s.hasScripts && <p class="err">{branded(t('Enthält Skripte. backsAIde führt sie nie aus; Claude muss vor jeder Ausführung bei dir nachfragen.'))}</p>}
      <h3>{t('Dateien')}</h3>
      {s.files.map((f) => (
        <div class="row" key={f.path}>
          <span><code>{f.path}</code>{f.script && <span class="badge">{t('Skript')}</span>}<small class="muted"> · {kb(f.size)}</small></span>
          <a href={`/v2/skills/${s.name}/file?path=${encodeURIComponent(f.path)}`} download>{t('Laden')}</a>
        </div>
      ))}
      <h3>SKILL.md</h3>
      <pre class="card" style="white-space:pre-wrap;max-height:28em;overflow:auto">{data.text}</pre>
    </section>
  );
}

function SkillImport({ say, onDone, folders, start }: { say(t: string): void; onDone(): void; folders: string[]; start: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [into, setInto] = useState(start);
  const [res, setRes] = useState<ImportRes | null>(null);
  const [replace, setReplace] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const run = async (dry: boolean): Promise<void> => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await fetch(`/v2/skills/import?name=${encodeURIComponent(file.name)}${dry ? '&dry=1' : `&replace=${encodeURIComponent([...replace].join(','))}`}`, { method: 'POST', credentials: 'same-origin', headers: { 'x-skill-folder': encodeURIComponent(into) }, body: file });
      const data = (await r.json().catch(() => ({}))) as Partial<ImportRes> & { error?: string };
      if (r.status === 413) setRes({ ok: false, dry, candidates: [], imported: [], skipped: [], ignoredFiles: 0, error: t('Die Datei ist größer als 300 MB.') });
      else if (r.status === 400 && data.error === 'bad_folder') setRes({ ok: false, dry, candidates: [], imported: [], skipped: [], ignoredFiles: 0, error: t('Dieser Ordnername geht nicht: bis 5 Ebenen, je bis 40 Buchstaben, Ziffern, Leerzeichen oder . _ - & + ( ).') });
      else if (!r.ok) setRes({ ok: false, dry, candidates: [], imported: [], skipped: [], ignoredFiles: 0, error: r.status === 403 ? t('Ändern geht nur im Browser.') : r.status === 401 ? t('Bitte neu anmelden.') : t('Fehler ({n}).', { n: r.status }) });
      else {
        setRes(data as ImportRes);
        if (!dry && data.ok) { say(t('{n} Skills importiert, {k} übersprungen.', { n: data.imported?.length ?? 0, k: data.skipped?.length ?? 0 })); onDone(); }
      }
    } catch {
      say(t('Import nicht möglich: Verbindung unterbrochen.'));
    }
    setBusy(false);
  };
  const good = res?.candidates.filter((c) => !c.error) ?? [];
  const todo = good.filter((c) => !c.unchanged && (!c.exists || replace.has(c.name)));
  return (
    <>
      <p>{t('Lade eine')} <b>{t('ZIP-Datei')}</b> {t('mit einem oder vielen Skill-Ordnern hoch (zum Beispiel deinen ganzen Ordner')} <code>.claude\skills</code> {t('als ZIP) oder eine einzelne')} <code>SKILL.md</code>{t('. Zuerst siehst du eine Vorschau, erst danach wird gespeichert.')}</p>
      <p class="muted">{tl('Importiere nur Skills, die du selbst erstellt hast oder deren Lizenz das Kopieren erlaubt. Lizenzangaben bleiben erhalten. Skripte werden gespeichert und markiert, aber nie vom Server ausgeführt. Was Claude aus Skills liest, geht an Anthropic.')}</p>
      <div class="row">
        <label>{t('In Ordner (leer = oberste Ebene)')} <input type="text" list="skill-folder-list" placeholder={t('z. B. Recht/DSGVO')} value={into} onInput={(e) => { setInto(e.currentTarget.value); setRes(null); }} /></label>
        <datalist id="skill-folder-list">{folders.map((f) => <option key={f} value={f} />)}</datalist>
      </div>
      <p class="muted">{t('Unterordner in der ZIP-Datei werden übernommen:')} <code>skills/Recht/dsgvo-check/SKILL.md</code> {t('landet im Ordner „Recht“. Skills, die schon in der Bibliothek sind, bleiben in ihrem Ordner.')}</p>
      <div class="row"><input type="file" accept=".zip,.md" onChange={(e) => { const f = e.currentTarget.files?.[0] ?? null; setFile(f && f.size > MAX ? null : f); setRes(null); setReplace(new Set()); if (f && f.size > MAX) say(t('Die Datei ist größer als 300 MB.')); }} /></div>
      <div class="row"><button disabled={!file || busy} onClick={() => void run(true)}>{t('Prüfen')}</button></div>
      {res?.error && <p class="err" role="alert">{res.error}</p>}
      {res?.dry && res.ok && (
        <div class="card">
          <p><b>{res.candidates.length}</b> {t('Skills gefunden')}{res.ignoredFiles > 0 ? t(', {n} Dateien außerhalb von Skill-Ordnern übersprungen', { n: res.ignoredFiles }) : ''}.</p>
          {res.candidates.map((c) => (
            <div class="row" key={c.folder}>
              <span>
                <b>{c.name}</b> <small class="muted">{t('{n} Dateien', { n: c.files })}, {kb(c.size)}{c.license ? ` · ${c.license}` : ''} · {t('Ordner:')} {c.target || t('oberste Ebene')}</small>{c.hasScripts && <span class="badge">{t('Skripte')}</span>}
                {c.error && <><br /><span class="err">{t('Nicht importierbar:')} {c.error}</span></>}
                {!c.error && c.unchanged && <><br /><small class="muted">{t('Schon gleich vorhanden.')}</small></>}
                {!c.error && c.inTrash && <><br /><small class="muted">{t('Liegt im Papierkorb; der Import holt ihn zurück.')}</small></>}
                {c.warnings.length > 0 && <><br /><small class="muted">{t('Hinweis:')} {c.warnings.join(' ')}</small></>}
              </span>
              {!c.error && c.exists && !c.unchanged && <label class="check"><input type="checkbox" checked={replace.has(c.name)} onChange={(e) => { const n = new Set(replace); if (e.currentTarget.checked) n.add(c.name); else n.delete(c.name); setReplace(n); }} /> {t('vorhandenen ersetzen')}</label>}
            </div>
          ))}
          <div class="row"><button disabled={busy || todo.length === 0} onClick={async () => { if (await ask({ text: t('{n} Skills jetzt importieren?', { n: todo.length }), okText: t('Importieren') })) void run(false); }}>{t('{n} Skills importieren', { n: todo.length })}</button></div>
        </div>
      )}
      {askEl}
    </>
  );
}
