import { mod } from './modules.js';
import { PersonalModules } from './modules-panel.js';
import { cleanLang, locale, t, tl, ts } from '../i18n.js';
import { branded } from './brand.js';
import { useEffect, useState } from 'preact/hooks';
import { api, nativeBridge } from '../api.js';
import { Hint, Tabs, useConfirm, type Say } from '../common.js';
import { prefsOf, type UserSettings, type VaultPrefs } from '../settings-model.js';
import { ACCENTS, DEFAULT_ACCENT, DEFAULT_APPEARANCE, SURFACE, contrast, type Appearance } from '../theme.js';
import { APP_EDITION, APP_INTERN, APP_VERSION, versionLabel } from '../version.js';
import { DEFAULT_HOTKEYS, effectiveHotkeys, eventHotkey, hotkeyLabel, normalizeHotkey } from '../workspace/commands.js';
import type { VaultInfo } from '../workspace/source.js';
import { LockSetting } from './account.js';
import { AutoSignOutSetting } from './auto-signout.js';
import { FlowSettings } from './flow-settings.js';
import { ImportPanel, UpdatePanel } from './settings.js';
import { UmzugSection } from '../export/UmzugSection.js';
import { ExtensionsSettings } from './extensions.js';
import { LanguageSettings } from './languages.js';
import { OcrSetting } from './texterkennung.js';
import { Reader, allowOnlineVoices, chooseVoice, chosenVoice, deviceVoices, onlineVoices, type VoiceChoice } from './speech.js';

export type SettingsTab = 'general' | 'vault' | 'flows' | 'extensions' | 'modules' | 'hotkeys' | 'data' | 'import' | 'update' | 'session';

/** 7.5.1: a banner can open the settings on a given tab (same pattern as requestAdminTab). */
let wantTab: SettingsTab | null = null;
export function requestSettingsTab(tab: SettingsTab): void {
  wantTab = tab;
}

/**
 * Settings of the person (look, hotkeys) and of the open vault (view, new notes, line width), all kept on the server
 * per user (and per vault), never in the browser.
 */
export function Settings(props: { settings: UserSettings; onChange(s: UserSettings): void; vault: VaultInfo | null; onLogout(): void; say: Say; admin?: boolean }) {
  const [tab, setTab] = useState<SettingsTab>(() => {
    const w = wantTab;
    wantTab = null;
    return w === 'extensions' && !props.vault ? 'general' : (w ?? 'general');
  });
  const nb = nativeBridge();
  const tabs: { id: SettingsTab; label: string }[] = [
    { id: 'general', label: t('Aussehen') },
    ...(props.vault ? [{ id: 'vault' as const, label: t('Tresor') }, ...(mod('vorlagen') ? [{ id: 'flows' as const, label: t('Vorlagen') }] : []), { id: 'extensions' as const, label: t('Erweiterungen') }] : []),
    // 8.0.0: the person's own module switches.
    { id: 'modules', label: t('Module') },
    { id: 'hotkeys', label: t('Tastenkürzel') },
    { id: 'data', label: t('Meine Daten') },
    ...(nb || !mod('umzug') ? [] : [{ id: 'import' as const, label: t('Import') }]),
    { id: 'update', label: t('Update') },
    { id: 'session', label: t('Sitzung') },
  ];
  const s = props.settings;
  const vault = props.vault;
  return (
    <section class="page side-tabs">
      <h2>{t('Einstellungen')}</h2>
      <Tabs<SettingsTab> label={t('Einstellungen')} tabs={tabs} value={tab} onChange={setTab} />
      <div class="sub" role="tabpanel">
        {tab === 'general' && (
          <>
            <GeneralSettings appearance={s.appearance} onChange={(a) => props.onChange({ ...s, appearance: a })} />
            <LanguageSettings value={s.language} onChange={(l) => props.onChange({ ...s, language: cleanLang(l) })} admin={props.admin === true} say={props.say} />
          </>
        )}
        {tab === 'vault' && vault && <VaultSettings vault={vault} prefs={prefsOf(s, vault.id)} onChange={(p) => props.onChange({ ...s, vaults: { ...s.vaults, [vault.id]: p } })} />}
        {tab === 'vault' && vault && mod('umzug') && <UmzugSection vault={vault} />}
        {tab === 'modules' && <PersonalModules say={props.say} />}
        {tab === 'flows' && vault && <FlowSettings key={vault.id} flows={prefsOf(s, vault.id).flows} onChange={(f) => props.onChange({ ...s, vaults: { ...s.vaults, [vault.id]: { ...prefsOf(s, vault.id), flows: f } } })} />}
        {tab === 'extensions' && vault && <ExtensionsSettings key={vault.id} vault={vault} say={props.say} admin={props.admin === true} />}
        {tab === 'hotkeys' && <HotkeySettings own={s.hotkeys} onChange={(h) => props.onChange({ ...s, hotkeys: h })} />}
        {tab === 'data' && <MyData vault={vault} say={props.say} />}
        {tab === 'import' && <ImportPanel say={props.say} vaultId={vault?.id ?? null} />}
        {tab === 'update' && <UpdatePanel say={props.say} />}
        {tab === 'session' && (
          <>
            <h3>{t('Sitzung')}</h3>
            <Hint>{t('Meldet dieses Gerät ab. Deine Notizen bleiben auf dem Server.')}</Hint>
            <div class="actions"><button onClick={props.onLogout}>{t('Abmelden')}</button></div>
            {!nb && <AutoSignOutSetting say={props.say} />}
          </>
        )}
      </div>
    </section>
  );
}

export function GeneralSettings({ appearance: a, onChange }: { appearance: Appearance; onChange(a: Appearance): void }) {
  const set = (patch: Partial<Appearance>): void => onChange({ ...a, ...patch });
  // 7.4.2 (UI review): resetting throws away every own choice of this page, so it asks first.
  const [askReset, askResetEl] = useConfirm();
  const reset = async (): Promise<void> => {
    if (await askReset({ text: t('Helligkeit, Akzentfarbe, Schrift, Abstände und Rundung auf die Standardwerte zurücksetzen?'), okText: t('Zurücksetzen') })) onChange(DEFAULT_APPEARANCE);
  };
  const [serverVersion, setServerVersion] = useState('');
  // 8.4.0: with the server's edition ("8.4.0 J/A").
  useEffect(() => void api<{ version?: string; edition?: string; intern?: boolean }>('GET', '/v2/health').then((r) => setServerVersion(r.version ? versionLabel(r.version, r.edition, r.intern) : t('älter als 2.0.6'))).catch(() => setServerVersion(t('nicht erreichbar'))), []);
  const custom = a.accent ?? DEFAULT_ACCENT.light;
  const light = contrast(custom, SURFACE.light);
  // 9.0.0: the default has its own dark shade; measure the colour that is really shown there.
  const dark = contrast(a.accent ?? DEFAULT_ACCENT.dark, SURFACE.dark);
  // 7.4.4: decimal mark of the person's language instead of a fixed comma.
  const ratio = (n: number): string => n.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (
    <>
      <p class="muted">{t('App-Version {a} · Server-Version {s}', { a: versionLabel(APP_VERSION, APP_EDITION, APP_INTERN), s: serverVersion || '…' })}</p>
      <h3>{t('Aussehen')}</h3>
      <div class="field"><span id="lbl-mode">{t('Helligkeit')}</span>
        <div class="seg" role="group" aria-labelledby="lbl-mode">{(['auto', 'light', 'dark'] as const).map((m) => <button key={m} class={a.mode === m ? 'on' : ''} aria-pressed={a.mode === m} onClick={() => set({ mode: m })}>{{ auto: t('Automatisch'), light: t('Hell'), dark: t('Dunkel') }[m]}</button>)}</div></div>
      <div class="field"><span id="lbl-accent">{t('Akzentfarbe')}</span>
        <div class="swatches" role="group" aria-labelledby="lbl-accent">
          <button class={`sw sw-default ${a.accent === null ? 'on' : ''}`} title={t('Violett (Standard)')} aria-label={t('Violett (Standard)')} aria-pressed={a.accent === null} onClick={() => set({ accent: null })} />
          {ACCENTS.map((c) => <button key={c.value} class={`sw sw-${c.value.slice(1).toLowerCase()} ${a.accent === c.value ? 'on' : ''}`} title={t(c.name)} aria-label={t(c.name)} aria-pressed={a.accent === c.value} onClick={() => set({ accent: c.value })} />)}
          <input type="color" aria-label={t('Eigene Farbe')} value={custom} onChange={(e) => set({ accent: e.currentTarget.value })} />
        </div>
        <p class="tiny muted" role="status">{t('Kontrast der gewählten Farbe auf Hell {l}:1, auf Dunkel {d}:1.', { l: ratio(light), d: ratio(dark) })} {light < 4.5 || dark < 4.5 ? branded(t('Unter 4,5:1 hellt backsAIde die Farbe für Text und Knöpfe so weit auf oder dunkelt sie ab, dass sie lesbar bleibt.')) : t('Gut lesbar.')}</p>
      </div>
      <div class="field"><span id="lbl-font">{t('Schrift der Notizen')}</span>
        <div class="seg" role="group" aria-labelledby="lbl-font">{(['serif', 'sans', 'mono'] as const).map((f) => <button key={f} class={a.noteFont === f ? 'on' : ''} aria-pressed={a.noteFont === f} onClick={() => set({ noteFont: f })}>{{ serif: t('Mit Serifen'), sans: t('Serifenlos'), mono: t('Schreibmaschine') }[f]}</button>)}</div></div>
      <div class="field"><label for="note-size">{t('Schriftgröße der Notizen: {n} px', { n: a.noteSize })}</label>
        <input id="note-size" type="range" min="13" max="24" value={a.noteSize} onInput={(e) => set({ noteSize: Number(e.currentTarget.value) })} /></div>
      <div class="field"><label for="ui-size">{t('Schriftgröße der Oberfläche: {n} px', { n: a.uiSize })}</label>
        <input id="ui-size" type="range" min="13" max="18" value={a.uiSize} onInput={(e) => set({ uiSize: Number(e.currentTarget.value) })} /></div>
      <div class="field"><span id="lbl-dens">{t('Abstände')}</span>
        <div class="seg" role="group" aria-labelledby="lbl-dens">{(['cozy', 'compact'] as const).map((d) => <button key={d} class={a.density === d ? 'on' : ''} aria-pressed={a.density === d} onClick={() => set({ density: d })}>{{ cozy: t('Luftig'), compact: t('Kompakt') }[d]}</button>)}</div></div>
      <div class="field"><label for="radius">{t('Rundung der Ecken: {n} px', { n: a.radius })}</label>
        <input id="radius" type="range" min="0" max="20" value={a.radius} onInput={(e) => set({ radius: Number(e.currentTarget.value) })} /></div>
      <div class="actions"><button class="link" onClick={() => void reset()}>{t('Auf Standardwerte zurücksetzen')}</button></div>
      {askResetEl}
      <LockSetting />
      <VoiceSetting />
    </>
  );
}

/**
 * 9.1.8 (owner, 12.12.: "the voice is terrible"): which of the device's own voices reads aloud, with
 * a sample. Only voices that need no network are listed; the choice stays on this device.
 */
export function VoiceSetting() {
  const [voices, setVoices] = useState<VoiceChoice[] | null>(null);
  const [voice, setVoice] = useState(chosenVoice());
  const [online, setOnline] = useState(onlineVoices());
  const [reader] = useState(() => new Reader(() => undefined));
  useEffect(() => () => reader.stop(), [reader]);
  // 9.1.9: the list follows the switch for online voices.
  useEffect(() => {
    setVoices(null);
    void deviceVoices().then(setVoices, () => setVoices([]));
  }, [online]);
  const switchOnline = (on: boolean): void => {
    reader.stop();
    allowOnlineVoices(on);
    // An online voice chosen before means nothing without the switch: back to automatic.
    if (!on) pick('');
    setOnline(onlineVoices());
  };
  const pick = (name: string): void => {
    chooseVoice(name);
    setVoice(chosenVoice());
  };
  return (
    <>
      <h3>{t('Vorlesestimme')}</h3>
      <Hint>{t('Gilt für das Vorlesen auf diesem Gerät. Ohne Online-Stimmen bleibt der Text auf dem Gerät.')}</Hint>
      <label class="check"><input type="checkbox" checked={online} onChange={(e) => switchOnline(e.currentTarget.checked)} /> {t('Online-Stimmen erlauben (klingen besser)')}</label>
      {online && <p class="tiny muted" role="status">{t('Achtung: Mit einer Online-Stimme geht der vorgelesene Text über das Internet an den Anbieter der Stimme (meist Google). Ohne Internet liest sie nicht.')}</p>}
      <div class="field"><label for="voice-pick">{t('Stimme')}</label>
        <select id="voice-pick" value={voice} disabled={voices === null} onChange={(e) => pick(e.currentTarget.value)}>
          <option value="">{t('Automatisch (Stimme aus den Handy-Einstellungen)')}</option>
          {(voices ?? []).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </div>
      {voices !== null && voices.length === 0 && <p class="tiny muted">{t('Keine deutsche Stimme ohne Internet gefunden. Am Handy: Einstellungen, Text-in-Sprache, „Sprachdienste von Google“ wählen und Deutsch herunterladen.')}</p>}
      <div class="actions">
        <button onClick={() => void reader.read(t('Hallo, ich bin deine Vorlesestimme. So klinge ich, wenn ich dir vorlese.'))}>{t('Hörprobe')}</button>
        <button class="link" onClick={() => reader.stop()}>{t('Stopp')}</button>
      </div>
    </>
  );
}

function VaultSettings({ vault, prefs, onChange }: { vault: VaultInfo; prefs: VaultPrefs; onChange(p: VaultPrefs): void }) {
  const set = (patch: Partial<VaultPrefs>): void => onChange({ ...prefs, ...patch });
  const [folder, setFolder] = useState(prefs.newNoteFolder);
  return (
    <>
      <h3>{t('Tresor „{n}“', { n: vault.name })}</h3>
      <p class="muted">{t('Diese Einstellungen gelten nur für dich und nur in diesem Tresor.')}</p>
      <div class="field"><span id="lbl-view">{t('Ansicht beim Öffnen einer Notiz')}</span>
        <div class="seg" role="group" aria-labelledby="lbl-view">{(['live', 'source', 'read'] as const).map((m) => <button key={m} class={prefs.defaultMode === m ? 'on' : ''} aria-pressed={prefs.defaultMode === m} onClick={() => set({ defaultMode: m })}>{{ live: t('Live-Vorschau'), source: t('Quelltext'), read: t('Lesen') }[m]}</button>)}</div></div>
      <form class="field" onSubmit={(e) => { e.preventDefault(); set({ newNoteFolder: folder.trim().replace(/^\/+|\/+$/g, '') }); }}>
        <label for="nn-folder">{t('Ordner für neue Notizen (leer: oberste Ebene)')}</label>
        <div class="inline-form"><input id="nn-folder" name="ordner" autocomplete="off" value={folder} onInput={(e) => setFolder(e.currentTarget.value)} placeholder={t('zum Beispiel Eingang …')} /><button type="submit">{t('Übernehmen')}</button></div>
      </form>
      <label class="check"><input type="checkbox" checked={prefs.readableWidth} onChange={(e) => set({ readableWidth: e.currentTarget.checked })} /> {t('Lesbare Zeilenlänge (schmale Spalte)')}</label>
      <label class="check"><input type="checkbox" checked={prefs.spellcheck} onChange={(e) => set({ spellcheck: e.currentTarget.checked })} /> {t('Rechtschreibprüfung des Browsers')}</label>
      <label class="check"><input type="checkbox" checked={prefs.showProperties} onChange={(e) => set({ showProperties: e.currentTarget.checked })} /> {t('Eigenschaften über dem Text zeigen')}</label>
    </>
  );
}

/** German names, translated where shown (a t() here would freeze German at import time). */
const COMMAND_NAMES: Record<string, string> = {
  switcher: 'Schnellwechsler', palette: 'Befehle', 'new-note': 'Neue Notiz', 'toggle-mode': 'Lesen und Bearbeiten umschalten', 'source-mode': 'Quelltext umschalten',
  back: 'Zurück', forward: 'Vorwärts', search: 'Suchen', rename: 'Umbenennen', 'close-tab': 'Tab schließen', 'toggle-left': 'Linke Seitenleiste', 'toggle-right': 'Rechte Seitenleiste', settings: 'Einstellungen', 'read-aloud': 'Vorlesen', 'read-aloud-stop': 'Vorlesen stoppen',
};

export function HotkeySettings({ own, onChange }: { own: Record<string, string | null>; onChange(h: Record<string, string | null>): void }) {
  const [rec, setRec] = useState<string | null>(null);
  const eff = effectiveHotkeys(own);
  const clash = (id: string, h: string): string | undefined => Object.entries(eff).find(([k, v]) => k !== id && v === h)?.[0];
  const name = (id: string): string => t(COMMAND_NAMES[id] ?? id);
  return (
    <>
      <h3>{t('Tastenkürzel')}</h3>
      <p class="muted">{t('„Ändern“ wählen und die neue Kombination drücken. Strg+N, Strg+T und Strg+W gehören dem Browser, Strg+C, Strg+V, Strg+X, Strg+A, Strg+Z, Strg+Y und Strg+Umschalt+V (Kopieren, Einfügen, Ausschneiden, Alles markieren, Rückgängig, Wiederholen) dem Textfeld; diese lassen sich nicht belegen. Ist eine Kombination schon vergeben, wird sie dort ausgeschaltet.')}</p>
      <table class="hotkeys">
        <thead><tr><th scope="col">{t('Befehl')}</th><th scope="col">{t('Kürzel')}</th><th scope="col">{t('Ändern')}</th></tr></thead>
        <tbody>
          {Object.keys(DEFAULT_HOTKEYS).map((id) => (
            <tr key={id}>
              <td>{name(id)}</td>
              <td>{rec === id ? <span class="rec" role="status">{t('Drücke die Kombination … (Esc bricht ab)')}</span> : eff[id] ? <kbd>{hotkeyLabel(eff[id] ?? '')}</kbd> : <span class="muted">{t('aus')}</span>}</td>
              {/* 7.4.4: the flex row inside the cell, so the cell stays a table cell */}
              <td><div class="actions">
                {rec === id
                  ? <input class="capture" aria-label={t('Neues Kürzel für {c}', { c: name(id) })} autoFocus readOnly value="" onKeyDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.key === 'Escape') return setRec(null);
                      const h = eventHotkey(e);
                      if (!h || !normalizeHotkey(h)) return;
                      const other = clash(id, h);
                      const next: Record<string, string | null> = { ...own, [id]: h };
                      if (other) next[other] = null;
                      onChange(next);
                      setRec(null);
                    }} onBlur={() => setRec(null)} />
                  : <button onClick={() => setRec(id)} aria-label={t('{c} ändern', { c: name(id) })}>{t('Ändern')}</button>}
                <button aria-label={t('{c}: Standard-Tastenkürzel', { c: name(id) })} onClick={() => { const next = { ...own }; delete next[id]; onChange(next); }} disabled={own[id] === undefined}>{t('Standard')}</button>
                <button aria-label={t('{c}: Tastenkürzel aus', { c: name(id) })} onClick={() => onChange({ ...own, [id]: null })} disabled={!eff[id]}>{t('Aus')}</button>
              </div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * Presence (6.3): whether others who have the same note open see one's name and cursor. Stored on the server per
 * person, so it holds for every device; off takes it away from the others at once.
 */
export function PresenceSetting() {
  const [on, setOn] = useState<boolean | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => void api<{ presence?: boolean }>('GET', '/v3/me').then((r) => setOn(r.presence !== false)).catch(() => setOn(null)), []);
  const set = (v: boolean): void => {
    setMsg('');
    void api('PUT', '/v3/me/presence', { on: v }).then(() => setOn(v)).catch(() => setMsg(t('Das ging nicht. Ohne Verbindung lässt es sich nicht ändern.')));
  };
  if (on === null) return null;
  return (
    <>
      <h3>{t('Anwesenheit in gemeinsamen Notizen')}</h3>
      <Hint more={t('Ist die Anwesenheit an, sehen andere, die dieselbe Notiz gerade offen haben, deinen Namen und wo dein Cursor steht. Im Chat eines geteilten Tresors sehen die Mitglieder außerdem, dass du im Tresor bist und welche Notiz du offen hast (den Namen der Notiz nur, wer sie lesen darf). Gespeichert wird das nie. Ist sie aus, sieht niemand, dass du in der Notiz oder im Tresor bist; deine Änderungen und Chat-Nachrichten erscheinen trotzdem bei allen. Die App zeigt deinen Cursor nie an.')}>{t('Andere sehen deinen Namen und Cursor, wenn ihr dieselbe Notiz offen habt.')}</Hint>
      <div class="seg" role="group" aria-label={t('Anwesenheit')}>
        <button class={on ? 'on' : ''} aria-pressed={on} onClick={() => set(true)}>{t('An')}</button>
        <button class={on ? '' : 'on'} aria-pressed={!on} onClick={() => set(false)}>{t('Aus')}</button>
      </div>
      {msg && <p class="muted" role="status">{msg}</p>}
    </>
  );
}

/**
 * Vorgänge (7.2, review finding 5): whether the server keeps the person's agent cockpit sessions as Vorgänge (default
 * on; stored on the server per person), and deleting all of them. Off: no new reading of the cockpit; what is there
 * stays until deleted.
 */
export function VorgaengeSetting() {
  const [on, setOn] = useState<boolean | null>(null);
  const [claude, setClaude] = useState(true);
  const [ask, askEl] = useConfirm();
  const [msg, setMsg] = useState('');
  useEffect(() => void api<{ ausCockpit?: boolean; fuerClaude?: boolean }>('GET', '/v3/vorgaenge').then((r) => {
    setOn(r.ausCockpit !== false);
    setClaude(r.fuerClaude !== false);
  }).catch(() => setOn(null)), []);
  const set = (v: boolean): void => {
    setMsg('');
    void api('PUT', '/v3/me/vorgaenge-cockpit', { on: v }).then(() => setOn(v)).catch(() => setMsg(t('Das ging nicht. Ohne Verbindung lässt es sich nicht ändern.')));
  };
  const setForClaude = (v: boolean): void => {
    setMsg('');
    void api('PUT', '/v3/me/vorgaenge-claude', { on: v }).then(() => setClaude(v)).catch(() => setMsg(t('Das ging nicht. Ohne Verbindung lässt es sich nicht ändern.')));
  };
  const dropAll = async (): Promise<void> => {
    if (!(await ask({ text: ts('Alle deine Vorgänge endgültig löschen? Das lässt sich nicht rückgängig machen.'), okText: t('Alle löschen'), danger: true }))) return;
    setMsg('');
    void api<{ deleted?: number }>('DELETE', '/v3/vorgaenge').then((r) => setMsg((r.deleted ?? 0) === 1 ? t('Gelöscht: {n} Vorgang.', { n: 1 }) : t('Gelöscht: {n} Vorgänge.', { n: r.deleted ?? 0 }))).catch(() => setMsg(t('Das Löschen ging nicht. Bitte später noch einmal versuchen.')));
  };
  if (on === null) return null;
  return (
    <>
      <h3>{t('Vorgänge aus dem Agenten-Cockpit')}</h3>
      <Hint more={t('Ist das an, liest der Server, während Claude Code im Agenten-Cockpit läuft, dessen Sitzungsprotokoll und speichert es verschlüsselt als Vorgang (höchstens 50, die ältesten fallen weg). Erkennbare Geheimnisse wie Schlüssel und Passwörter werden dabei geschwärzt. Ist es aus, kommt nichts Neues dazu; vorhandene Vorgänge bleiben, bis du sie löschst.')}>{t('Cockpit-Sitzungen als Vorgänge speichern, damit du und andere Claude-Sitzungen sehen, wo ihr steht.')}</Hint>
      <div class="seg" role="group" aria-label={t('Cockpit-Sitzungen als Vorgänge speichern')}>
        <button class={on ? 'on' : ''} aria-pressed={on} data-vg-sync="on" onClick={() => set(true)}>{t('An')}</button>
        <button class={on ? '' : 'on'} aria-pressed={!on} data-vg-sync="off" onClick={() => set(false)}>{t('Aus')}</button>
      </div>
      <h3>{t('Vorgänge für Claude-Verbindungen')}</h3>
      <Hint more={t('Ist das an, dürfen deine Claude-Verbindungen (zum Beispiel Claude am PC über den claude.ai-Konnektor) deine Vorgänge lesen und neue melden. Die Verläufe können Auszüge aus allen Tresoren enthalten, die Claude im Agenten-Cockpit gelesen hat. Ruft Claude sie über den claude.ai-Konnektor ab, gehen diese Texte an Anthropic. Ist es aus, bekommen Claude-Verbindungen keine Vorgänge mehr; nur der eigene Zugang des Agenten-Cockpits, der auf diesem Server bleibt, darf sie weiter nutzen. Auch wenn es an ist, bekommt eine Claude-Verbindung die Vorgänge nur, wenn sie jeden Tresor lesen darf, den du lesen darfst, ohne gesperrten Ordner.')}>{t('Claude-Verbindungen dürfen Vorgänge lesen und melden. Gilt nicht für Claude im eigenen Agenten-Cockpit: Der darf das immer, solange sein Zugang besteht; dafür gilt der Schalter „Cockpit-Sitzungen als Vorgänge speichern“.')}</Hint>
      <div class="seg" role="group" aria-label={t('Claude-Verbindungen dürfen Vorgänge lesen und melden')}>
        <button class={claude ? 'on' : ''} aria-pressed={claude} data-vg-claude="on" onClick={() => setForClaude(true)}>{t('An')}</button>
        <button class={claude ? '' : 'on'} aria-pressed={!claude} data-vg-claude="off" onClick={() => setForClaude(false)}>{t('Aus')}</button>
      </div>
      <div class="actions"><button class="danger" data-vg-drop-all onClick={() => void dropAll()}>{t('Alle Vorgänge löschen')}</button></div>
      {askEl}
      {msg && <p class="muted" role="status">{msg}</p>}
    </>
  );
}

/** What the server keeps about the person, as a file (GDPR Art. 15), and the export of the open vault. */
function MyData({ vault, say }: { vault: VaultInfo | null; say: Say }) {
  const nb = nativeBridge();
  return (
    <>
      <PresenceSetting />
      {mod('cockpit') && <VorgaengeSetting />}
      {mod('cockpit') && <OcrSetting say={say} />}
      <h3>{t('Auskunft über meine Daten')}</h3>
      <Hint more={t('Die Datei enthält dein Konto, deine Geräte und deinen Browser-Zugang, deine Tresore mit Rollen, Ausnahmen, die dich betreffen, die Rechte deiner Claude-Verbindungen, ob die Zwei-Faktor-Anmeldung an ist, deine Einstellungen und deine Vorgänge mit ihrem Verlauf. Geheimnisse (Schlüssel, Codes) stehen nicht darin. Die Notizen selbst bekommst du über den Export des Tresors.')}>{tl('Eine Datei mit allem, was der Server über dich speichert (Auskunft nach Art. 15 DSGVO).')}</Hint>
      {nb ? <p class="muted">{t('Die Datei lädst du im Browser herunter.')}</p> : <div class="actions"><a class="btn" href="/v3/me/export" download>{t('Auskunftsdatei herunterladen')}</a></div>}
      {vault && (
        <>
          <h3>{t('Export des Tresors „{n}“', { n: vault.name })}</h3>
          <p class="muted">{t('Alle Notizen, die du in diesem Tresor sehen darfst, als Obsidian-Ordner mit Anhängen in einer ZIP-Datei. Die Datei ist nicht verschlüsselt.')}</p>
          {nb ? <p class="muted">{t('Den Export erstellst du unter Einstellungen, Tresor, „Umzug in anderes Programm“ (Ziel „Markdown mit Anhängen“).')}</p> : <div class="actions"><a class="btn" href={`/v3/vaults/${vault.id}/export`} download>{t('Export herunterladen')}</a></div>}
        </>
      )}
    </>
  );
}
