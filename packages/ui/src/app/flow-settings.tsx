import { formatDate } from '@backsaide/core';
import { useState } from 'preact/hooks';
import { Hint } from '../common.js';
import { t } from '../i18n.js';
import { MAX_CHOICES, sanitizeFlows, type FlowPrefs, type QuickChoice } from '../workspace/flows-model.js';

/**
 * Settings of 6.6 for one vault: Templates (folder, date and time format, Templater), daily notes, weekly notes, unique
 * notes, the calendar and QuickAdd choices. Stored on the server with the vault's other settings, checked by
 * `sanitizeFlows` before they are kept.
 */
export function FlowSettings({ flows, onChange }: { flows: FlowPrefs; onChange(f: FlowPrefs): void }) {
  const [draft, setDraft] = useState<FlowPrefs>(flows);
  const set = (f: FlowPrefs): void => setDraft(f);
  const now = new Date();
  const preview = (fmt: string): string => formatDate(now, fmt);
  const text = (label: string, id: string, value: string, put: (v: string) => void, hint?: string) => (
    <div class="field">
      <label for={id}>{label}</label>
      <input id={id} value={value} onInput={(e) => put(e.currentTarget.value)} autocomplete="off" spellcheck={false} />
      {hint && <p class="tiny muted">{hint}</p>}
    </div>
  );
  const choice = (c: QuickChoice, i: number) => {
    const put = (patch: Partial<QuickChoice>): void => set({ ...draft, choices: draft.choices.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
    return (
      <fieldset key={c.id} class="choice">
        <legend>{c.name || t('Neue Auswahl')}</legend>
        {text(t('Name'), `qa-name-${i}`, c.name, (v) => put({ name: v }))}
        <div class="field"><label for={`qa-kind-${i}`}>{t('Art')}</label>
          <select id={`qa-kind-${i}`} value={c.kind} onChange={(e) => put({ kind: e.currentTarget.value === 'template' ? 'template' : 'capture' })}>
            <option value="capture">{t('Erfassen (Capture)')}</option>
            <option value="template">{t('Neue Notiz aus Vorlage (Template)')}</option>
          </select>
        </div>
        {c.kind === 'capture' ? (
          <>
            {text(t('In Notiz (leer: Tagesnotiz von heute)'), `qa-target-${i}`, c.target, (v) => put({ target: v }), t('Formatsyntax erlaubt, zum Beispiel Eingang/{{DATE:YYYY-MM}}'))}
            {text(t('Format'), `qa-format-${i}`, c.format, (v) => put({ format: v }), t('Leer: {{VALUE}}. Zum Beispiel: - {{DATE:HH:mm}} {{VALUE}}'))}
            <div class="field"><label for={`qa-pos-${i}`}>{t('Position')}</label>
              <select id={`qa-pos-${i}`} value={c.position} onChange={(e) => put({ position: e.currentTarget.value === 'top' ? 'top' : e.currentTarget.value === 'after' ? 'after' : 'bottom' })}>
                <option value="bottom">{t('Unten anhängen')}</option>
                <option value="top">{t('Oben (unter den Eigenschaften)')}</option>
                <option value="after">{t('Nach Zeile …')}</option>
              </select>
            </div>
            {c.position === 'after' && text(t('Nach dieser Zeile (wird angelegt, wenn sie fehlt)'), `qa-after-${i}`, c.after, (v) => put({ after: v }))}
            <label class="check"><input type="checkbox" checked={c.task} onChange={(e) => put({ task: e.currentTarget.checked })} /> {t('Als Aufgabe (- [ ])')}</label>
            {text(t('Vorlage, falls die Notiz neu entsteht'), `qa-tmpl-${i}`, c.template, (v) => put({ template: v }))}
          </>
        ) : (
          <>
            {text(t('Vorlage'), `qa-tmpl-${i}`, c.template, (v) => put({ template: v }))}
            {text(t('Name der neuen Notiz (leer: fragen)'), `qa-file-${i}`, c.fileName, (v) => put({ fileName: v }), t('Formatsyntax erlaubt, zum Beispiel {{DATE}} {{VALUE:Titel}}'))}
            {text(t('Ordner (leer: Ordner für neue Notizen)'), `qa-folder-${i}`, c.folder, (v) => put({ folder: v }))}
          </>
        )}
        <button type="button" onClick={() => set({ ...draft, choices: draft.choices.filter((_, k) => k !== i) })}>{t('Entfernen')}</button>
      </fieldset>
    );
  };
  return (
    <form class="flow-settings" onSubmit={(e) => { e.preventDefault(); const clean = sanitizeFlows(draft); setDraft(clean); onChange(clean); }}>
      <h3>{t('Vorlagen')}</h3>
      {text(t('Vorlagenordner'), 'tp-folder', draft.templates.folder, (v) => set({ ...draft, templates: { ...draft.templates, folder: v } }), t('Alle Notizen in diesem Ordner sind Vorlagen.'))}
      {text(t('Datumsformat'), 'tp-date', draft.templates.dateFormat, (v) => set({ ...draft, templates: { ...draft.templates, dateFormat: v } }), `${t('Vorschau')}: ${preview(draft.templates.dateFormat)}`)}
      {text(t('Zeitformat'), 'tp-time', draft.templates.timeFormat, (v) => set({ ...draft, templates: { ...draft.templates, timeFormat: v } }), `${t('Vorschau')}: ${preview(draft.templates.timeFormat)}`)}
      <label class="check"><input type="checkbox" checked={draft.templates.templater} onChange={(e) => set({ ...draft, templates: { ...draft.templates, templater: e.currentTarget.checked } })} /> {t('Templater-Befehle <% … %> auswerten (sichere Teilmenge, nie Skripte)')}</label>
      <Hint>{t('Variablen: {{title}}, {{date}}, {{time}}, {{date:FORMAT}}. Templater: tp.date.now, tp.date.tomorrow, tp.date.yesterday, tp.date.weekday, tp.file.title, tp.file.folder, tp.file.creation_date, tp.system.prompt, tp.system.suggester. Skript-Befehle <%* … %> bleiben als Text stehen.')}</Hint>

      <h3>{t('Tagesnotizen')}</h3>
      {text(t('Datumsformat'), 'dn-format', draft.daily.format, (v) => set({ ...draft, daily: { ...draft.daily, format: v } }), `${t('Vorschau')}: ${preview(draft.daily.format)}`)}
      {text(t('Ordner für neue Tagesnotizen'), 'dn-folder', draft.daily.folder, (v) => set({ ...draft, daily: { ...draft.daily, folder: v } }))}
      {text(t('Vorlage'), 'dn-tmpl', draft.daily.template, (v) => set({ ...draft, daily: { ...draft.daily, template: v } }))}
      <label class="check"><input type="checkbox" checked={draft.daily.openOnStart} onChange={(e) => set({ ...draft, daily: { ...draft.daily, openOnStart: e.currentTarget.checked } })} /> {t('Tagesnotiz beim Start öffnen')}</label>

      <h3>{t('Wochennotizen')}</h3>
      <label class="check"><input type="checkbox" checked={draft.weekly.enabled} onChange={(e) => set({ ...draft, weekly: { ...draft.weekly, enabled: e.currentTarget.checked } })} /> {t('Wochennotizen im Kalender')}</label>
      {draft.weekly.enabled && (
        <>
          {text(t('Format'), 'wn-format', draft.weekly.format, (v) => set({ ...draft, weekly: { ...draft.weekly, format: v } }), `${t('Vorschau')}: ${preview(draft.weekly.format)}`)}
          {text(t('Ordner'), 'wn-folder', draft.weekly.folder, (v) => set({ ...draft, weekly: { ...draft.weekly, folder: v } }))}
          {text(t('Vorlage'), 'wn-tmpl', draft.weekly.template, (v) => set({ ...draft, weekly: { ...draft.weekly, template: v } }))}
        </>
      )}

      <h3>{t('Eindeutige Notizen')}</h3>
      {text(t('Format des Namens'), 'un-format', draft.unique.format, (v) => set({ ...draft, unique: { ...draft.unique, format: v } }), `${t('Vorschau')}: ${preview(draft.unique.format)}`)}
      {text(t('Ordner'), 'un-folder', draft.unique.folder, (v) => set({ ...draft, unique: { ...draft.unique, folder: v } }))}
      {text(t('Vorlage'), 'un-tmpl', draft.unique.template, (v) => set({ ...draft, unique: { ...draft.unique, template: v } }))}

      <h3>{t('Kalender')}</h3>
      <div class="field"><label for="cal-start">{t('Woche beginnt am')}</label>
        <select id="cal-start" value={draft.calendar.weekStart} onChange={(e) => set({ ...draft, calendar: { ...draft.calendar, weekStart: e.currentTarget.value === 'sunday' ? 'sunday' : e.currentTarget.value === 'monday' ? 'monday' : 'locale' } })}>
          <option value="locale">{t('wie die Sprache')}</option>
          <option value="monday">{t('Montag')}</option>
          <option value="sunday">{t('Sonntag')}</option>
        </select>
      </div>
      <label class="check"><input type="checkbox" checked={draft.calendar.confirmCreate} onChange={(e) => set({ ...draft, calendar: { ...draft.calendar, confirmCreate: e.currentTarget.checked } })} /> {t('Vor dem Anlegen einer neuen Notiz fragen')}</label>
      <label class="check"><input type="checkbox" checked={draft.calendar.weekNumbers} onChange={(e) => set({ ...draft, calendar: { ...draft.calendar, weekNumbers: e.currentTarget.checked } })} /> {t('Kalenderwochen zeigen')}</label>

      <h3>QuickAdd</h3>
      {draft.choices.map(choice)}
      {/* 9.1.0: "+ Auswahl hinzufügen" and "Speichern" in one row of buttons, apart from each other and the heading. */}
      <div class="actions">
        {draft.choices.length < MAX_CHOICES && <button type="button" onClick={() => set({ ...draft, choices: [...draft.choices, { id: Math.random().toString(36).slice(2, 10), name: t('Neue Auswahl'), kind: 'capture', target: '', format: '', position: 'bottom', after: '', task: false, template: '', fileName: '', folder: '' }] })}>{t('+ Auswahl hinzufügen')}</button>}
        <button class="primary" type="submit">{t('Speichern')}</button>
      </div>
    </form>
  );
}
