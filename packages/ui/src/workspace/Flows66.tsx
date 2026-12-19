import { mod } from '../app/modules.js';
import { addDays, formatDate, noteName, periodicPath, renderFormat, type Ask, type AskRequest, type DateLocale, type RenderResult } from '@backsaide/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError } from '../api.js';
import { Confirm, Dialog, type Say } from '../common.js';
import { t } from '../i18n.js';
import { native } from '../native.js';
import type { EditorHandle } from '../engine/index.js';
import type { Command } from './commands.js';
import {
  adjacentDaily, applyLinkContent, captureText, dailyDateOf, fill, insertCapture, insertTemplate, linkPreview, linkWrites, monthGrid, noNewProperties, notePath, templateNotes, uniquePath, weekOf,
  type DirectLink,
} from './flows.js';
import type { FlowPrefs, QuickChoice } from './flows-model.js';
import { Palette } from './Palette.js';
import { OcrDialog } from '../app/texterkennung.js';
import type { NoteRec, VaultInfo } from './source.js';
import { useWorkspace, type Workspace } from './state.js';

/**
 * 6.6 in the work area: templates (insert, new note from template), daily and weekly notes, the unique note creator,
 * the calendar, QuickAdd choices, quick capture and sharing from Android, and direct links like Obsidian URIs. The
 * dialogs ask with our own UI (Templater's prompt and suggester); nothing a template says is ever run as code.
 */

/** A picture shared to the app (its bytes stay on the native side until it is uploaded). */
export interface SharedImage {
  index: number;
  name: string;
  mime: string;
  size: number;
}

export type FlowIntent =
  | { kind: 'link'; link: DirectLink }
  | { kind: 'capture'; text: string; images: SharedImage[]; from: 'share' | 'capture'; target?: string; seen?: string }
  /** 9.1.0: text recognition from a photo (the menu). */
  | { kind: 'ocr' }
  /** 9.1.20: the mailboxes (Menü, E-Mail). */
  | { kind: 'mail' };

interface AskState {
  q: AskRequest;
  done(answer: string | null): void;
}

type Pick =
  | { kind: 'insert'; path: string }
  | { kind: 'new' }
  | null;

/** Text of an error for the person. */
function why(e: unknown): string {
  if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return t('Hier darfst du keine Notiz anlegen oder ändern.');
  if (e instanceof ApiError && e.status === 402) return t('Der Server lehnt das Schreiben ab (Lizenzsperre eines Servers vor Version 7.0). Bitte den Server aktualisieren.');
  return t('Das ging nicht.');
}

export function useFlows(o: {
  ws: Workspace;
  prefs: FlowPrefs;
  newFolder: string;
  locale: DateLocale;
  canWrite: boolean;
  say: Say;
  editors: Map<string, EditorHandle>;
  vaults: VaultInfo[];
  intent: FlowIntent | null;
  onIntentDone(): void;
  onSwitchVault(id: string, intent: FlowIntent): void;
  /** 9.0.0 (design audit P3.7): a link names a note that is not there; the work area offers to create it. */
  onMissing?(name: string): void;
}) {
  const { ws, prefs, locale, say } = o;
  const [asking, setAsking] = useState<AskState | null>(null);
  const [pick, setPick] = useState<Pick>(null);
  const [confirm, setConfirm] = useState<{ text: string; ok(): void } | null>(null);
  const [capture, setCapture] = useState<Extract<FlowIntent, { kind: 'capture' }> | null>(null);
  /** 9.1.0: the dialog of the text recognition (Text aus Foto). */
  const [ocr, setOcr] = useState(false);
  const [link, setLink] = useState<DirectLink | null>(null);
  const [choice, setChoice] = useState<QuickChoice | null>(null);

  const ask: Ask = (q) => new Promise<string | null>((resolve) => setAsking({ q, done: (a) => { setAsking(null); resolve(a); } }));
  const tell = (r: RenderResult): void => {
    if (r.warnings.length) say(r.warnings.slice(0, 3).join(' '));
  };
  const findNote = (path: string): NoteRec | null => ws.notes.get(path) ?? [...ws.notes.values()].find((n) => n.path.toLowerCase() === path.toLowerCase()) ?? null;
  const templateText = (path: string): string | null => (path ? findNote(path.endsWith('.md') ? path : `${path}.md`)?.content ?? null : null);

  /** A note made from a template once (the server makes it only once, also from two devices at the same moment). */
  const ensureNote = async (path: string, template: string, date?: Date): Promise<string | null> => {
    const had = findNote(path);
    if (had) return had.path;
    if (!o.canWrite) {
      say(t('Du kannst in diesem Tresor nur lesen.'));
      return null;
    }
    let content = '';
    const src = templateText(template);
    if (template && src === null) say(t('Die Vorlage „{n}“ gibt es nicht; die Notiz bleibt leer.', { n: template }));
    if (src !== null) {
      const r = await fill(src, { path, now: new Date(), ...(date ? { date } : {}), locale, prefs }, ask);
      if (r.cancelled) return null;
      tell(r);
      content = r.text;
    }
    try {
      const r = await ws.source.ensure(path, content);
      if (!r) {
        say(t('„{n}“ lässt sich hier nicht anlegen.', { n: noteName(path) }));
        return null;
      }
      ws.put(r.note);
      await ws.refresh().catch(() => undefined);
      if (r.queued) say(t('„{n}“ ist offline angelegt und wird übertragen, sobald der Server erreichbar ist.', { n: noteName(path) }));
      return r.note.path;
    } catch (e) {
      say(why(e));
      return null;
    }
  };

  const openPeriodic = async (date: Date, kind: 'daily' | 'weekly', newTab = false): Promise<string | null> => {
    const s = kind === 'daily' ? prefs.daily : prefs.weekly;
    const path = periodicPath(kind === 'weekly' ? weekOf(date, locale) : date, s, locale);
    if (!path) {
      say(t('Das Datumsformat ergibt keinen gültigen Namen. Bitte in den Einstellungen ändern.'));
      return null;
    }
    const made = await ensureNote(path, s.template, date);
    if (made) ws.open(made, newTab);
    return made;
  };

  const openAdjacent = (dir: -1 | 1): void => {
    const from = dailyDateOf(ws.current, prefs.daily, locale, new Date());
    const p = adjacentDaily(ws.notes.keys(), from, dir, prefs.daily, locale);
    if (p) ws.open(p);
    else say(dir < 0 ? t('Keine frühere Tagesnotiz.') : t('Keine spätere Tagesnotiz.'));
  };

  const uniqueNote = async (content?: string): Promise<string | null> => {
    if (!o.canWrite) return null;
    const path = uniquePath(new Date(), prefs.unique, (p) => findNote(p) !== null, locale);
    if (!path) {
      say(t('Das Format für eindeutige Notizen ergibt keinen gültigen Namen.'));
      return null;
    }
    let text = content ?? '';
    const src = templateText(prefs.unique.template);
    if (src !== null && content === undefined) {
      const r = await fill(src, { path, now: new Date(), locale, prefs }, ask);
      if (r.cancelled) return null;
      tell(r);
      text = r.text;
    }
    try {
      const r = await ws.source.save(path, text, null);
      if (!r.ok) {
        say(t('„{n}“ gibt es schon.', { n: noteName(path) }));
        return null;
      }
      ws.put({ id: null, path, content: text, rev: r.rev, updatedAt: new Date().toISOString(), write: true });
      await ws.refresh().catch(() => undefined);
      ws.open(path);
      return path;
    } catch (e) {
      say(why(e));
      return null;
    }
  };

  /** Writes a whole new text into a note: into its open editor (the live document), else over REST with its base. */
  const writeNote = async (path: string, next: (cur: string) => string): Promise<boolean> => {
    const ed = o.editors.get(path);
    if (ed) {
      ed.replace(next(ed.text()));
      return true;
    }
    const n = findNote(path);
    if (!n) return false;
    try {
      const r = await ws.source.save(n.path, next(n.content), n.rev);
      if (!r.ok) {
        say(t('„{n}“ wurde gerade geändert. Bitte noch einmal versuchen.', { n: noteName(path) }));
        return false;
      }
      await ws.refresh().catch(() => undefined);
      return true;
    } catch (e) {
      say(why(e));
      return false;
    }
  };

  const insertTemplateInto = async (target: string, tmpl: string): Promise<void> => {
    const src = templateText(tmpl);
    const n = findNote(target);
    if (src === null || !n) return;
    const r = await fill(src, { path: n.path, now: new Date(), locale, prefs, ...(n.createdAt ? { created: n.createdAt } : {}), modified: n.updatedAt }, ask);
    if (r.cancelled) return;
    tell(r);
    const ed = o.editors.get(n.path);
    if (ed) {
      const at = ed.view.state.selection.main.head;
      const res = insertTemplate(ed.text(), at, r);
      ed.replace(res.text);
      ed.view.dispatch({ selection: { anchor: Math.min(res.cursor, ed.view.state.doc.length) } });
      ed.focus();
      return;
    }
    await writeNote(n.path, (cur) => insertTemplate(cur, cur.length, r).text);
  };

  const newFromTemplate = async (tmpl: string): Promise<void> => {
    const src = templateText(tmpl);
    if (src === null) return;
    const name = await ask({ kind: 'prompt', label: t('Name der neuen Notiz'), initial: '', multiline: false });
    if (!name) return;
    const path = notePath(name, o.newFolder);
    if (!path) return say(t('Dieser Name geht nicht.'));
    if (findNote(path)) return say(t('„{n}“ gibt es schon.', { n: noteName(path) }));
    const r = await fill(src, { path, now: new Date(), locale, prefs }, ask);
    if (r.cancelled) return;
    tell(r);
    try {
      const w = await ws.source.save(path, r.text, null);
      if (!w.ok) return say(t('„{n}“ gibt es schon.', { n: noteName(path) }));
      ws.put({ id: null, path, content: r.text, rev: w.rev, updatedAt: new Date().toISOString(), write: true });
      await ws.refresh().catch(() => undefined);
      ws.open(path);
    } catch (e) {
      say(why(e));
    }
  };

  const insertNow = (kind: 'date' | 'time'): void => {
    const p = ws.current;
    const ed = p ? o.editors.get(p) : undefined;
    if (!ed) return say(t('Bitte die Notiz zum Bearbeiten öffnen.'));
    ed.insert(formatDate(new Date(), kind === 'date' ? prefs.templates.dateFormat : prefs.templates.timeFormat, locale));
    ed.focus();
  };

  /** A QuickAdd capture: format the value, put it into the target note (created from the choice's template if needed). */
  const runCapture = async (c: QuickChoice, value: string): Promise<boolean> => {
    const text = await captureText(c, value, new Date(), locale, ws.current, ask);
    if (!text) return false;
    if (text.warnings.length) say(text.warnings.slice(0, 2).join(' '));
    let path: string | null;
    if (!c.target.trim()) path = await openPeriodicPath(new Date());
    else {
      const name = await renderFormat(c.target, { now: new Date(), locale, value, ...(ws.current ? { current: ws.current } : {}) }, ask);
      if (name.cancelled) return false;
      const p = notePath(name.text);
      if (!p) {
        say(t('Das Ziel „{n}“ ist kein gültiger Notizname.', { n: name.text }));
        return false;
      }
      path = await ensureNote(p, c.template);
    }
    if (!path) return false;
    const ok = await writeNote(path, (cur) => insertCapture(cur, text.text, c.position, c.after));
    if (ok) say(t('Erfasst in „{n}“.', { n: noteName(path) }));
    return ok;
  };

  /** The daily note's path, created (with its template) when it is missing; not opened. */
  const openPeriodicPath = async (date: Date): Promise<string | null> => {
    const path = periodicPath(date, prefs.daily, locale);
    if (!path) return null;
    return ensureNote(path, prefs.daily.template, date);
  };

  const runTemplateChoice = async (c: QuickChoice): Promise<void> => {
    const src = templateText(c.template);
    if (src === null) return say(t('Die Vorlage „{n}“ gibt es nicht.', { n: c.template }));
    let name = '';
    if (c.fileName.trim()) {
      const r = await renderFormat(c.fileName, { now: new Date(), locale, ...(ws.current ? { current: ws.current } : {}) }, ask);
      if (r.cancelled) return;
      name = r.text;
    } else name = (await ask({ kind: 'prompt', label: t('Name der neuen Notiz'), initial: '', multiline: false })) ?? '';
    const path = notePath(name, c.folder || o.newFolder);
    if (!path) return say(t('Dieser Name geht nicht.'));
    if (findNote(path)) {
      ws.open(findNote(path)?.path ?? path);
      return say(t('„{n}“ gibt es schon; sie ist jetzt offen.', { n: noteName(path) }));
    }
    const r = await fill(src, { path, now: new Date(), locale, prefs }, ask);
    if (r.cancelled) return;
    tell(r);
    try {
      const w = await ws.source.save(path, r.text, null);
      if (!w.ok) return say(t('„{n}“ gibt es schon.', { n: noteName(path) }));
      ws.put({ id: null, path, content: r.text, rev: w.rev, updatedAt: new Date().toISOString(), write: true });
      await ws.refresh().catch(() => undefined);
      ws.open(path);
    } catch (e) {
      say(why(e));
    }
  };

  const runChoice = (c: QuickChoice): void => {
    if (c.kind === 'template') void runTemplateChoice(c);
    else setChoice(c);
  };

  /** A direct link after the person confirmed it (writes) or at once (`open`). */
  const followLink = async (l: DirectLink): Promise<void> => {
    if (l.action === 'open') {
      const p = l.file ? notePath(l.file) : null;
      const n = p ? findNote(p) ?? findNote(l.file ?? '') : null;
      if (n) ws.open(n.path);
      else if (l.file && o.onMissing && o.canWrite) o.onMissing(l.file);
      else if (l.file) say(t('„{n}“ gibt es nicht (oder du siehst sie nicht).', { n: l.file }));
      return;
    }
    let path: string | null = null;
    if (l.action === 'daily') path = await openPeriodicPath(new Date());
    else if (l.action === 'unique') path = await uniqueNote(l.content ?? '');
    else {
      const p = notePath(l.file ?? t('Unbenannt'), l.file?.includes('/') ? '' : o.newFolder);
      if (!p) return say(t('Dieser Name geht nicht.'));
      const had = findNote(p);
      if (had && l.mode === 'create') {
        ws.open(had.path);
        return say(t('„{n}“ gibt es schon; sie ist jetzt offen und unverändert.', { n: noteName(p) }));
      }
      if (!had) {
        try {
          // Text from a link never becomes the new note's properties (review 6.6, R66-3).
          const r = await ws.source.ensure(p, noNewProperties('', l.content ?? ''));
          if (!r) return say(t('„{n}“ lässt sich hier nicht anlegen.', { n: noteName(p) }));
          ws.put(r.note);
          await ws.refresh().catch(() => undefined);
          path = r.note.path;
          if (r.created) {
            if (!l.silent) ws.open(path);
            return;
          }
        } catch (e) {
          return say(why(e));
        }
      } else path = had.path;
      if (l.mode === 'overwrite') {
        await writeNote(path, () => noNewProperties('', l.content ?? ''));
        if (!l.silent) ws.open(path);
        return;
      }
    }
    if (!path) return;
    if (l.content && l.action !== 'unique') await writeNote(path, (cur) => applyLinkContent(cur, l.content ?? '', l.mode === 'prepend' ? 'prepend' : 'append', l.heading));
    if (!l.silent) ws.open(path);
  };

  // Intents from the app (direct links, sharing, quick capture), once the notes are there.
  useEffect(() => {
    const i = o.intent;
    if (!i || !ws.loaded) return;
    o.onIntentDone();
    if (i.kind === 'capture') setCapture(i);
    else if (i.kind === 'ocr') setOcr(true);
    else if (i.kind === 'mail') ws.openView('mail');
    else if (linkWrites(i.link)) {
      if (!o.canWrite) say(t('Du kannst in diesem Tresor nur lesen.'));
      else setLink(i.link);
    } else void followLink(i.link);
  }, [o.intent, ws.loaded]);

  // Open today's daily note on start (Obsidian's "Open daily note on startup"), once per page load.
  const started = useRef(false);
  useEffect(() => {
    // 8.0.0 (review N2): not with the module Vorlagen und Tagesnotizen off (its setting is hidden then).
    if (started.current || !ws.loaded || !prefs.daily.openOnStart || o.intent || !mod('vorlagen')) return;
    started.current = true;
    void openPeriodic(new Date(), 'daily');
  }, [ws.loaded]);

  const templates = (): NoteRec[] => templateNotes(ws.notes.values(), prefs.templates.folder);

  // 8.0.0: all of them belong to the module Vorlagen und Tagesnotizen.
  const commands: Command[] = ([
    { id: 'template-insert', name: t('Vorlagen: Vorlage einfügen'), run: () => (templates().length ? ws.current && setPick({ kind: 'insert', path: ws.current }) : say(t('Keine Vorlagen. Lege in den Einstellungen unter „Vorlagen“ den Vorlagenordner fest.'))), when: () => ws.current !== null && o.canWrite },
    { id: 'template-new', name: t('Vorlagen: Neue Notiz aus Vorlage'), run: () => (templates().length ? setPick({ kind: 'new' }) : say(t('Keine Vorlagen. Lege in den Einstellungen unter „Vorlagen“ den Vorlagenordner fest.'))), when: () => o.canWrite },
    { id: 'insert-date', name: t('Vorlagen: Aktuelles Datum einfügen'), run: () => insertNow('date'), when: () => ws.current !== null && o.canWrite },
    { id: 'insert-time', name: t('Vorlagen: Aktuelle Uhrzeit einfügen'), run: () => insertNow('time'), when: () => ws.current !== null && o.canWrite },
    { id: 'daily-today', name: t('Tagesnotiz von heute öffnen'), run: () => void openPeriodic(new Date(), 'daily') },
    { id: 'daily-prev', name: t('Vorherige Tagesnotiz öffnen'), run: () => openAdjacent(-1) },
    { id: 'daily-next', name: t('Nächste Tagesnotiz öffnen'), run: () => openAdjacent(1) },
    { id: 'daily-tomorrow', name: t('Tagesnotiz von morgen öffnen'), run: () => void openPeriodic(addDays(new Date(), 1), 'daily') },
    { id: 'weekly-this', name: t('Wochennotiz dieser Woche öffnen'), run: () => void openPeriodic(new Date(), 'weekly'), when: () => prefs.weekly.enabled },
    { id: 'unique-note', name: t('Neue eindeutige Notiz'), run: () => void uniqueNote(), when: () => o.canWrite },
    { id: 'quick-capture', name: t('Schnell erfassen'), run: () => setCapture({ kind: 'capture', text: '', images: [], from: 'capture' }), when: () => o.canWrite },
    // 9.1.0: with the Agenten-Cockpit (Claude Code on the person's computer reads the photo).
    { module: 'cockpit', id: 'texterkennung', name: t('Text aus Foto erkennen'), words: t('Foto Kamera Bild Handschrift Texterkennung OCR'), run: () => setOcr(true), when: () => o.canWrite },
    ...prefs.choices.map((c) => ({ id: `quickadd-${c.id}`, name: `QuickAdd: ${c.name}`, run: () => runChoice(c), when: () => o.canWrite })),
  ] as Command[]).map((c) => ({ ...c, module: 'vorlagen' as const }));

  const tmplItems = (q: string) => templates().filter((n) => n.path.toLowerCase().includes(q.toLowerCase().trim())).map((n) => ({ id: n.path, label: noteName(n.path), detail: n.path }));

  const dialogs = (
    <>
      {pick && (
        <Palette label={t('Vorlage wählen')} placeholder={t('Vorlage suchen …')} items={tmplItems} empty={() => t('Keine Vorlage gefunden')} onClose={() => setPick(null)}
          onPick={(it) => {
            const p = pick;
            setPick(null);
            if (!it.id) return;
            if (p.kind === 'insert') void insertTemplateInto(p.path, it.id);
            else void newFromTemplate(it.id);
          }} />
      )}
      {asking && <AskDialog q={asking.q} onDone={asking.done} />}
      {confirm && <Confirm text={confirm.text} okText={t('Anlegen')} onClose={() => setConfirm(null)} onOk={() => { const c = confirm; setConfirm(null); c.ok(); }} />}
      {link && (
        <Dialog label={t('Direktlink bestätigen')} onClose={() => setLink(null)}>
          <h3>{t('Direktlink bestätigen')}</h3>
          <p>{linkSummary(link, ws.source.vault.name)}</p>
          {(() => {
            // The whole text that will be written, scrollable, with its length (review 6.6c, R66C-5).
            const pv = linkPreview(link);
            return pv && (
              <>
                <pre class="link-content" tabIndex={0} aria-label={t('Text des Links')}>{pv.text}</pre>
                <p class="tiny muted link-count">{t('{n} Zeichen werden geschrieben. Der ganze Text steht oben; bei langem Text bis zum Ende scrollen.', { n: pv.chars })}</p>
              </>
            );
          })()}
          <p class="tiny muted">{t('Ein Link darf nichts ändern, ohne dass du zustimmst. Stammt er nicht von dir, brich ab.')}</p>
          <div class="row">
            <button class="primary" onClick={() => { const l = link; setLink(null); void followLink(l); }}>{t('Ausführen')}</button>
            <button onClick={() => setLink(null)}>{t('Abbrechen')}</button>
          </div>
        </Dialog>
      )}
      {choice && (
        <CaptureDialog title={`QuickAdd: ${choice.name}`} initial="" images={[]} vaults={[]} vault={ws.source.vault.id} targets={[]} onClose={() => setChoice(null)}
          onSave={async (text) => {
            const c = choice;
            setChoice(null);
            await runCapture(c, text);
          }} />
      )}
      {ocr && (
        <OcrDialog vaultId={ws.source.vault.id} folder={o.newFolder || ''} say={say} onClose={() => setOcr(false)} onSaved={(path) => {
          setOcr(false);
          void ws.refresh().catch(() => undefined).then(() => ws.open(path));
        }} />
      )}
      {capture && (
        <CaptureDialog
          title={capture.from === 'share' ? t('Geteilt: in backsAIde speichern') : t('Schnell erfassen')}
          initial={capture.text}
          images={capture.images}
          vaults={o.vaults.filter((v) => v.access === 'write' || v.access === 'admin')}
          vault={ws.source.vault.id}
          targets={[{ id: 'daily', label: t('Tagesnotiz (unten anhängen)') }, { id: 'new', label: t('Neue Notiz') }, ...prefs.choices.filter((c) => c.kind === 'capture').map((c) => ({ id: `c:${c.id}`, label: `QuickAdd: ${c.name}` }))]}
          {...(capture.target ? { target: capture.target } : {})}
          onClose={() => setCapture(null)}
          onVault={(id, text, target) => {
            const i = { ...capture, text, target };
            setCapture(null);
            o.onSwitchVault(id, i);
          }}
          onSave={async (text, target, name) => {
            const c = capture;
            const ok = await saveCapture(c, text, target, name);
            if (ok) setCapture(null);
          }}
        />
      )}
    </>
  );

  /** Saves a quick capture or a share: pictures first (through the app), then the text to the target. */
  const saveCapture = async (c: Extract<FlowIntent, { kind: 'capture' }>, text: string, target: string, name: string): Promise<boolean> => {
    let body = text;
    if (c.images.length) {
      const folder = target === 'new' ? (o.newFolder || '') : '';
      const links: string[] = [];
      for (const img of c.images) {
        const r = await native.shareUpload(img.index, ws.source.vault.id, folder).catch(() => ({ status: 599, body: '' }));
        if (r.status === 599) {
          say(t('Bilder brauchen eine Verbindung zum Server. Das Geteilte bleibt auf dem Handy; bitte später erneut öffnen.'));
          return false;
        }
        if (r.status !== 200 && r.status !== 201) {
          say(r.status === 413 ? t('„{n}“ ist zu groß für den Server.', { n: img.name }) : t('„{n}“ konnte nicht hochgeladen werden.', { n: img.name }));
          return false;
        }
        try {
          const f = (JSON.parse(r.body) as { file?: { hash?: string; name?: string } }).file;
          if (f?.hash && /^[0-9a-f]{64}$/.test(f.hash)) links.push(`![${(f.name ?? img.name).replace(/[[\]\r\n]+/g, ' ').trim() || 'Bild'}](bsa:${f.hash})`);
        } catch {
          /* answered without a file: left out */
        }
      }
      if (links.length) body = `${body.trimEnd()}${body.trim() ? '\n\n' : ''}${links.join('\n')}`;
    }
    // Shared text never becomes properties of a note (review 6.6, R66-3).
    body = noNewProperties('', body);
    if (!body.trim()) {
      say(t('Nichts zu speichern.'));
      return false;
    }
    let ok = false;
    if (target === 'new') {
      const path = notePath(name.trim() || `${t('Erfasst')} ${formatDate(new Date(), 'YYYY-MM-DD HHmmss')}`, o.newFolder);
      if (!path) {
        say(t('Dieser Name geht nicht.'));
        return false;
      }
      try {
        const w = await ws.source.save(findNote(path) ? path.replace(/\.md$/, ` ${formatDate(new Date(), 'HHmmss')}.md`) : path, body, null);
        ok = w.ok;
        await ws.refresh().catch(() => undefined);
        if (ok) say(w.ok && w.queued ? t('Offline gespeichert; wird übertragen, sobald der Server erreichbar ist.') : t('Gespeichert in „{n}“.', { n: noteName(path) }));
      } catch (e) {
        say(why(e));
      }
    } else if (target.startsWith('c:')) {
      const ch = prefs.choices.find((x) => `c:${x.id}` === target);
      ok = ch ? await runCapture(ch, body) : false;
    } else {
      const path = await openPeriodicPath(new Date());
      ok = path ? await writeNote(path, (cur) => insertCapture(cur, body, 'bottom')) : false;
      if (ok && path) say(t('Erfasst in „{n}“.', { n: noteName(path) }));
    }
    if (ok && c.from === 'share') await native.clearShare(c.seen).catch(() => undefined);
    return ok;
  };

  return {
    commands,
    dialogs,
    openPeriodic,
    /** Calendar: a click on a day opens its note, or (after a question, when set) creates it. */
    openDay: (date: Date, kind: 'daily' | 'weekly', newTab: boolean): void => {
      const s = kind === 'daily' ? prefs.daily : prefs.weekly;
      const path = periodicPath(kind === 'weekly' ? weekOf(date, locale) : date, s, locale);
      if (path && findNote(path)) {
        ws.open(findNote(path)?.path ?? path, newTab);
        return;
      }
      if (!o.canWrite) return say(t('Für diesen Tag gibt es keine Notiz.'));
      const go = (): void => void openPeriodic(date, kind, newTab);
      if (prefs.calendar.confirmCreate) setConfirm({ text: t('Notiz „{n}“ anlegen?', { n: path ? noteName(path) : '' }), ok: go });
      else go();
    },
  };
}

function linkSummary(l: DirectLink, vault: string): string {
  return `${linkAction(l)} ${t('Tresor: „{v}“.', { v: vault })}`;
}

function linkAction(l: DirectLink): string {
  const what = l.action === 'daily' ? t('die Tagesnotiz von heute') : l.action === 'unique' ? t('eine neue eindeutige Notiz') : `„${l.file ?? t('Unbenannt')}“`;
  if (l.action === 'unique') return t('Neue eindeutige Notiz anlegen.');
  // `/daily?content=…` without a mode appends too (followLink does): said so (review 6.6, O-3).
  if (l.mode === 'append' || (l.action === 'daily' && l.content)) return t('Text an {w} anhängen{h}.', { w: what, h: l.heading ? t(' unter „{h}“', { h: l.heading }) : '' });
  if (l.mode === 'prepend') return t('Text vorn in {w} einfügen.', { w: what });
  if (l.mode === 'overwrite') return t('{w} mit dem Text ersetzen.', { w: what });
  return l.action === 'daily' ? t('Die Tagesnotiz von heute öffnen (und anlegen, falls es sie noch nicht gibt).') : t('{w} anlegen.', { w: what });
}

/** Templater's prompt and suggester as dialogs of the page. */
export function AskDialog({ q, onDone }: { q: AskRequest; onDone(answer: string | null): void }) {
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  if (q.kind === 'suggest') {
    return (
      <Palette label={q.label || t('Auswahl')} placeholder={q.label || t('Auswählen …')} empty={() => t('Nichts gefunden')} onClose={() => onDone(null)}
        items={(s) => q.items.map((label, i) => ({ id: String(i), label })).filter((x) => x.label.toLowerCase().includes(s.toLowerCase().trim()))}
        onPick={(it) => onDone(it.id === '' ? null : it.id)} />
    );
  }
  return (
    <Dialog label={q.label || t('Eingabe')} onClose={() => onDone(null)}>
      <form onSubmit={(e) => { e.preventDefault(); onDone(input.current?.value ?? ''); }}>
        <label for="ask-input"><strong>{q.label || t('Eingabe')}</strong></label>
        {q.multiline ? <textarea id="ask-input" ref={input} rows={5} defaultValue={q.initial} /> : <input id="ask-input" ref={input} type="text" defaultValue={q.initial} autocomplete="off" />}
        <div class="row"><button class="primary" type="submit">OK</button><button type="button" onClick={() => onDone(null)}>{t('Abbrechen')}</button></div>
      </form>
    </Dialog>
  );
}

/** Quick capture and the share target: text, pictures, the vault and where it goes. */
export function CaptureDialog({ title, initial, images, vaults, vault, targets, target, onSave, onClose, onVault }: {
  title: string;
  initial: string;
  images: SharedImage[];
  vaults: VaultInfo[];
  vault: string;
  targets: { id: string; label: string }[];
  target?: string;
  onSave(text: string, target: string, name: string): Promise<void>;
  onClose(): void;
  onVault?(id: string, text: string, target: string): void;
}) {
  const [text, setText] = useState(initial);
  const [to, setTo] = useState(target && targets.some((x) => x.id === target) ? target : (targets[0]?.id ?? ''));
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.focus(), []);
  return (
    <Dialog label={title} onClose={onClose} wide>
      <form class="capture" onSubmit={(e) => { e.preventDefault(); if (busy) return; setBusy(true); void onSave(text, to, name).finally(() => setBusy(false)); }}>
        <h3>{title}</h3>
        <label for="cap-text">{t('Text')}</label>
        <textarea id="cap-text" ref={area} rows={6} value={text} onInput={(e) => setText(e.currentTarget.value)} maxLength={100_000} />
        {images.length > 0 && <p class="tiny muted">{t('{n} Bilder werden als Anhang gespeichert: {list}', { n: images.length, list: images.map((i) => i.name).join(', ') })}</p>}
        {vaults.length > 1 && onVault && (
          <div class="field"><label for="cap-vault">{t('Tresor')}</label>
            <select id="cap-vault" value={vault} onChange={(e) => onVault(e.currentTarget.value, text, to)}>
              {vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
        )}
        {targets.length > 0 && (
          <div class="field"><label for="cap-target">{t('Ziel')}</label>
            <select id="cap-target" value={to} onChange={(e) => setTo(e.currentTarget.value)}>
              {targets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </div>
        )}
        {to === 'new' && <div class="field"><label for="cap-name">{t('Name (leer: Datum und Uhrzeit)')}</label><input id="cap-name" value={name} onInput={(e) => setName(e.currentTarget.value)} autocomplete="off" /></div>}
        <div class="row"><button class="primary" type="submit" disabled={busy}>{t('Speichern')}</button><button type="button" onClick={onClose}>{t('Abbrechen')}</button></div>
      </form>
    </Dialog>
  );
}

/** The calendar pane (plugin Calendar): month view, dots for daily notes, click opens or creates, optional weeks. */
export function CalendarPane({ ws, prefs, locale, onDay }: { ws: Workspace; prefs: FlowPrefs; locale: DateLocale; onDay(d: Date, kind: 'daily' | 'weekly', newTab: boolean): void }) {
  useWorkspace(ws);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const now = new Date();
  const lower = new Map<string, NoteRec>();
  for (const n of ws.notes.values()) lower.set(n.path.toLowerCase(), n);
  const weeks = monthGrid(month, now, prefs, locale, (p) => ws.notes.get(p) ?? lower.get(p.toLowerCase()) ?? null);
  const head = weeks[0]?.days.map((d) => formatDate(d.date, 'dd', locale)) ?? [];
  const showWeeks = prefs.calendar.weekNumbers || prefs.weekly.enabled;
  return (
    <div class="calendar" aria-label={t('Kalender')}>
      <div class="cal-head">
        <button class="icon" aria-label={t('Voriger Monat')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
        <strong class="cal-title">{formatDate(month, 'MMMM YYYY', locale)}</strong>
        <button class="tiny" onClick={() => setMonth(new Date(now.getFullYear(), now.getMonth(), 1))}>{t('Heute')}</button>
        <button class="icon" aria-label={t('Nächster Monat')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
      </div>
      <table class="cal-grid" role="grid">
        <thead><tr>{showWeeks && <th>{t('KW')}</th>}{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.start.getTime()}>
              {showWeeks && (
                <td class={`cal-week ${w.weeklyNote ? 'has' : ''}`}>
                  {prefs.weekly.enabled ? <button aria-label={t('Woche {n}', { n: w.week })} onClick={(e) => onDay(w.start, 'weekly', e.ctrlKey || e.metaKey)}>{w.week}</button> : <span>{w.week}</span>}
                </td>
              )}
              {w.days.map((d) => (
                <td key={d.date.getTime()} class={`cal-day ${d.inMonth ? '' : 'other'} ${d.today ? 'today' : ''} ${d.note ? 'has' : ''}`}>
                  <button aria-label={`${formatDate(d.date, 'dddd, LL', locale)}${d.note ? ` (${t('Notiz vorhanden')})` : ''}`} aria-current={d.today ? 'date' : undefined} onClick={(e) => onDay(d.date, 'daily', e.ctrlKey || e.metaKey)}>
                    {d.date.getDate()}
                    <span class="dots" aria-hidden="true">{'•'.repeat(d.dots)}</span>
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
