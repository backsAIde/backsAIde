import type { ModuleId } from '@backsaide/core';
import { t } from '../i18n.js';
import type { Command } from '../workspace/commands.js';
import type { PaletteItem } from '../workspace/Palette.js';

/**
 * 8.6.0 (owner): one search for everything. Typing in the normal search (quick switcher, search pane) also finds
 * functions (the commands) and single settings, shown on top under "Funktionen", the notes below. Picking a setting
 * opens its page and tab and moves the focus to it (scrolled into view, briefly outlined).
 *
 * The entries below name only settings that exist on the pages (settings-page.tsx, account.tsx, admin.tsx, zustand.tsx,
 * about.tsx and what they render); `at` is the visible heading or label the page shows (German, translated with t() when
 * looked for). Every text is German and goes through t(); `words` are everyday words people search with, comma
 * separated, translated like any text (the German ones always count too). `when` mirrors the conditions under which
 * the page shows the setting; what the person cannot reach is never offered.
 */

export type FindPage = 'settings' | 'keys' | 'admin' | 'about' | 'trash' | 'overview' | 'skills';

export interface FindCtx {
  admin: boolean;
  owner: boolean;
  /** Owner of a shared vault (sees the Verwaltung for it). */
  ownsShared: boolean;
  native: boolean;
  vault: boolean;
}

export interface SettingEntry {
  id: string;
  label: string;
  page: FindPage;
  tab?: string;
  /** The heading or label to move to; for a text with a placeholder, its part before the placeholder counts. */
  at?: string;
  words: string;
  module?: ModuleId;
  when?(c: FindCtx): boolean;
}

const notNative = (c: FindCtx): boolean => !c.native;
const admin = (c: FindCtx): boolean => c.admin && !c.native;
const vault = (c: FindCtx): boolean => c.vault;

export const SETTINGS: readonly SettingEntry[] = [
  // Einstellungen › Aussehen
  { id: 'appearance', label: 'Aussehen', page: 'settings', tab: 'general', at: 'Aussehen', words: 'Design, Farbe, Akzentfarbe, dunkel, hell, Nachtmodus, Dark Mode, Schrift, Schriftgröße, Abstände, Theme' },
  { id: 'dark', label: 'Helligkeit (hell, dunkel, automatisch)', page: 'settings', tab: 'general', at: 'Helligkeit', words: 'Nachtmodus, Dark Mode, dunkel, hell, schwarz' },
  { id: 'font-size', label: 'Schriftgröße der Notizen', page: 'settings', tab: 'general', at: 'Schriftgröße der Notizen: {n} px', words: 'größer, kleiner, Schrift, lesen, Zoom' },
  { id: 'language', label: 'Sprache der Oberfläche', page: 'settings', tab: 'general', at: 'Sprache', words: 'Language, Englisch, Deutsch, Übersetzung, English' },
  { id: 'langfiles', label: 'Sprachdateien', page: 'settings', tab: 'general', at: 'Sprachdateien', words: 'Übersetzung, weitere Sprachen, Französisch, Spanisch', when: (c) => c.admin },
  { id: 'app-lock', label: 'App-Sperre', page: 'settings', tab: 'general', at: 'App-Sperre', words: 'Fingerabdruck, PIN, sperren, Displaysperre, Muster, Handy sperren', when: (c) => c.native },
  // Einstellungen › Tresor
  { id: 'vault-view', label: 'Ansicht beim Öffnen einer Notiz', page: 'settings', tab: 'vault', at: 'Ansicht beim Öffnen einer Notiz', words: 'Lesen, Bearbeiten, Live-Vorschau, Quelltext, Modus, Leseansicht', when: vault },
  { id: 'new-folder', label: 'Ordner für neue Notizen', page: 'settings', tab: 'vault', at: 'Ordner für neue Notizen (leer: oberste Ebene)', words: 'Eingang, Standardordner, neue Notiz, Ablage', when: vault },
  { id: 'width', label: 'Lesbare Zeilenlänge', page: 'settings', tab: 'vault', at: 'Lesbare Zeilenlänge (schmale Spalte)', words: 'Breite, schmale Spalte, Zeilenbreite', when: vault },
  { id: 'spell', label: 'Rechtschreibprüfung', page: 'settings', tab: 'vault', at: 'Rechtschreibprüfung des Browsers', words: 'Rechtschreibung, Tippfehler, Korrektur', when: vault },
  { id: 'props', label: 'Eigenschaften über dem Text zeigen', page: 'settings', tab: 'vault', at: 'Eigenschaften über dem Text zeigen', words: 'Frontmatter, YAML, Metadaten', when: vault },
  { id: 'umzug', label: 'Umzug in anderes Programm', page: 'settings', tab: 'vault', at: 'Umzug in anderes Programm', words: 'Export, Obsidian, Markdown, wechseln, mitnehmen', module: 'umzug', when: vault },
  // Einstellungen › Vorlagen
  { id: 'templates', label: 'Vorlagen', page: 'settings', tab: 'flows', at: 'Vorlagen', words: 'Template, Muster, Vorlage', module: 'vorlagen', when: vault },
  { id: 'daily', label: 'Tagesnotizen', page: 'settings', tab: 'flows', at: 'Tagesnotizen', words: 'Tagebuch, täglich, Journal, Datum', module: 'vorlagen', when: vault },
  { id: 'weekly', label: 'Wochennotizen', page: 'settings', tab: 'flows', at: 'Wochennotizen', words: 'Woche, wöchentlich', module: 'vorlagen', when: vault },
  { id: 'calendar', label: 'Kalender', page: 'settings', tab: 'flows', at: 'Kalender', words: 'Wochenbeginn, Montag, Datum', module: 'vorlagen', when: vault },
  // Einstellungen › Erweiterungen
  { id: 'extensions', label: 'Erweiterungen', page: 'settings', tab: 'extensions', at: 'Erweiterungen', words: 'Plugins, Add-ons, Agenten-Cockpit, Agent, Claude Code, einschalten', when: vault },
  { id: 'ext-secrets', label: 'Meine Geheimnisse für Erweiterungen', page: 'settings', tab: 'extensions', at: 'Meine Geheimnisse für Erweiterungen', words: 'API-Schlüssel, Token, Passwort, Geheimnis', when: vault },
  // Einstellungen › Module, Tastenkürzel
  { id: 'modules', label: 'Module ein- und ausschalten', page: 'settings', tab: 'modules', at: 'Module', words: 'Funktionen, ausblenden, abschalten, einschalten' },
  { id: 'mcp', label: 'Weitere MCP-Server für das Cockpit', page: 'settings', tab: 'modules', at: 'Weitere MCP-Server für das Cockpit', words: 'MCP, Claude, Konnektor, Dienst' },
  { id: 'hotkeys', label: 'Tastenkürzel', page: 'settings', tab: 'hotkeys', at: 'Tastenkürzel', words: 'Shortcut, Tastatur, Kürzel, Taste, Hotkey' },
  // Einstellungen › Meine Daten
  { id: 'presence', label: 'Anwesenheit in gemeinsamen Notizen', page: 'settings', tab: 'data', at: 'Anwesenheit in gemeinsamen Notizen', words: 'Cursor, sichtbar, Name, Präsenz, online' },
  { id: 'vorgaenge', label: 'Vorgänge aus dem Agenten-Cockpit', page: 'settings', tab: 'data', at: 'Vorgänge aus dem Agenten-Cockpit', words: 'Verlauf, Protokoll, Claude, Agent', module: 'cockpit' },
  { id: 'texterkennung', label: 'Text aus Foto', page: 'settings', tab: 'data', at: 'Text aus Foto', words: 'Foto, Kamera, Handschrift, Texterkennung, OCR, Claude', module: 'cockpit' },
  { id: 'my-data', label: 'Auskunft über meine Daten', page: 'settings', tab: 'data', at: 'Auskunft über meine Daten', words: 'DSGVO, Datenschutz, Auskunft, meine Daten' },
  { id: 'vault-export', label: 'Export des Tresors', page: 'settings', tab: 'data', at: 'Export des Tresors „{n}“', words: 'ZIP, herunterladen, Download, Markdown, sichern', when: vault },
  // Einstellungen › Import, Update, Sitzung
  { id: 'import', label: 'Notizen importieren', page: 'settings', tab: 'import', at: 'Notizen importieren', words: 'Import, Obsidian, Logseq, Notion, einlesen, übernehmen', module: 'umzug', when: notNative },
  { id: 'update', label: 'Programm-Update', page: 'settings', tab: 'update', at: 'Programm-Update', words: 'Aktualisierung, neue Version, aktualisieren, Update' },
  { id: 'auto-update', label: 'Automatisches Update', page: 'settings', tab: 'update', at: 'Automatisches Update', words: 'automatisch aktualisieren, nachts' },
  { id: 'signout', label: 'Abmelden (dieses Gerät)', page: 'settings', tab: 'session', at: 'Sitzung', words: 'ausloggen, Logout, abmelden' },
  { id: 'idle', label: 'Automatische Abmeldung (Abmeldezeit)', page: 'settings', tab: 'session', at: 'Automatische Abmeldung bei Untätigkeit', words: 'Abmeldezeit, Timer, Timeout, Untätigkeit, abmelden, 10 Minuten, Zeit, ausloggen', when: notNative },
  { id: 'idle-long', label: 'Längere Zeit bis zur Abmeldung (30 Minuten)', page: 'settings', tab: 'session', at: 'Längere Zeit bis zur Abmeldung', words: 'Abmeldezeit, Timer, 30 Minuten, länger angemeldet', when: notNative },
  // Schlüssel
  { id: 'devices', label: 'Geräte und Zugangsschlüssel', page: 'keys', tab: 'devices', at: 'Geräte und Zugangsschlüssel', words: 'Gerät sperren, verloren, gestohlen, Handy entfernen, Schlüssel, Token' },
  { id: 'new-key', label: 'Neuen Schlüssel erzeugen', page: 'keys', tab: 'devices', at: 'Neuen Schlüssel erzeugen', words: 'Token, API-Schlüssel, Zugangsschlüssel', when: notNative },
  { id: 'pair', label: 'Gerät verbinden (Handy, QR-Code)', page: 'keys', tab: 'pair', at: 'Neues Gerät verbinden', words: 'Handy, App koppeln, QR, QR-Code, Smartphone, iPhone, Android, Tablet, koppeln, Koppelcode, verbinden, App einrichten' },
  { id: 'pair-rechner', label: 'Rechner für den Agenten koppeln', page: 'keys', tab: 'pair', at: 'Neues Gerät verbinden', words: 'Rechner-Agent, PC, Computer, Laptop, Agent, koppeln', when: notNative },
  { id: 'reserve', label: 'Reserveschlüssel', page: 'keys', tab: 'reserve', at: 'Reserveschlüssel', words: 'Notfall, Passwort vergessen, Wiederherstellung, Recovery, verloren, Schlüssel' },
  { id: 'emergency', label: 'Notfallcode', page: 'keys', tab: 'reserve', at: 'Notfallcode', words: 'Notfall, Notfallzugang' },
  { id: 'mfa', label: 'Zwei-Faktor-Anmeldung', page: 'keys', tab: 'mfa', at: 'Zwei-Faktor-Anmeldung', words: '2FA, Authenticator, TOTP, Code, Sicherheit, Passwort, Zwei-Faktor, Bestätigungscode' },
  { id: 'claude', label: 'Claude verbinden (Konnektor)', page: 'keys', tab: 'claude', at: 'Claude (Web', words: 'Konnektor, MCP, KI, Anthropic, Claude-App, verbinden', module: 'claude' },
  { id: 'claude-rules', label: 'Was Claude darf', page: 'keys', tab: 'claude', at: 'Was Claude darf', words: 'Rechte, KI, Zugriff, erlauben, sperren', module: 'claude' },
  // Verwaltung (nur im Browser)
  { id: 'admin-overview', label: 'Server-Übersicht', page: 'admin', tab: 'overview', words: 'Speicherplatz, Arbeitsspeicher, Version, Server', when: admin },
  { id: 'admin-rechner', label: 'Verbundene Rechner', page: 'admin', tab: 'overview', at: 'Verbundene Rechner', words: 'Agent, PC, Rechner-Agent, verbunden', when: admin },
  { id: 'users', label: 'Benutzer', page: 'admin', tab: 'users', at: 'Benutzer', words: 'Personen, Konto, einladen, Nutzer, hinzufügen, Mitglied', when: admin },
  { id: 'idle-policy', label: 'Automatische Abmeldung für alle', page: 'admin', tab: 'users', at: 'Automatische Abmeldung', words: 'Abmeldezeit, Timer, Untätigkeit, erlauben', when: admin },
  { id: 'all-devices', label: 'Geräte aller Benutzer', page: 'admin', tab: 'devices', at: 'Geräte aller Benutzer', words: 'Gerät sperren, Schlüssel, Handy', when: admin },
  { id: 'master-key', label: 'Hauptschlüssel', page: 'admin', tab: 'devices', at: 'Hauptschlüssel', words: 'Verschlüsselung, neu verschlüsseln', when: admin },
  { id: 'applications', label: 'Bewerbungen', page: 'admin', tab: 'applications', words: 'Anmeldung, Konto beantragen, Link zur Bewerbung', when: admin },
  { id: 'backup', label: 'Sicherung (Backup)', page: 'admin', tab: 'backup', at: 'Letzte Sicherung', words: 'Backup, sichern, Datensicherung, wiederherstellen', when: admin },
  { id: 'backup-second', label: 'Zweiter Ort für die Sicherung', page: 'admin', tab: 'backup', at: 'Zweiter Ort', words: 'Backup, NAS, USB-Stick, Kopie, extern', when: admin },
  { id: 'backup-keep', label: 'Aufbewahrung der Sicherungen', page: 'admin', tab: 'backup', at: 'Aufbewahrung', words: 'Backup, behalten, Anzahl', when: admin },
  { id: 'health', label: 'Zustand des Servers', page: 'admin', tab: 'health', words: 'Status, Gesundheit, Speicher, Festplatte, Überwachung, Fehler, Temperatur', when: admin },
  { id: 'status-url', label: 'Statusadresse für Überwachungsprogramme', page: 'admin', tab: 'health', at: 'Statusadresse für Überwachungsprogramme', words: 'Monitoring, Uptime, Überwachung', when: admin },
  { id: 'wake', label: 'Aufwecken aus dem Standby', page: 'admin', tab: 'health', at: 'Aufwecken aus dem Standby', words: 'Wake on LAN, WOL, Schlaf, Standby, aufwecken', when: admin },
  { id: 'alarm', label: 'Lebenszeichen und Alarm', page: 'admin', tab: 'health', at: 'Lebenszeichen und Alarm', words: 'Alarm, Heartbeat, Benachrichtigung, Meldung', when: admin },
  { id: 'server-modules', label: 'Module des Servers', page: 'admin', tab: 'modules', at: 'Module des Servers', words: 'freigeben, Funktionen, Module', when: admin },
  { id: 'vaults', label: 'Tresore', page: 'admin', tab: 'vaults', words: 'teilen, Freigabe, Mitglieder, Berechtigungen, geteilt, Tresor anlegen', when: (c) => !c.native && (c.admin || c.ownsShared) },
  { id: 'archive', label: 'Altdaten aus Version 5.x', page: 'admin', tab: 'archive', at: 'Altdaten aus Version 5.x', words: 'alte Version, Altdaten', when: (c) => !c.native && c.owner },
  // Über backsAIde und Export, weitere Seiten
  { id: 'whats-new', label: 'Was ist neu', page: 'about', at: 'Was ist neu', words: 'Neuigkeiten, Änderungen, Version, Changelog' },
  { id: 'ausweis', label: 'Server-Ausweis', page: 'about', at: 'Server-Ausweis', words: 'Fingerabdruck, Kontrollwort, Echtheit' },
  { id: 'operator', label: 'Betreiber (Impressum)', page: 'about', at: 'Betreiber', words: 'Impressum, Anschrift, Betreiber', when: admin },
  { id: 'my-backup', label: 'Sicherung herunterladen', page: 'about', at: 'Sicherung', words: 'Backup, herunterladen, sichern', when: notNative },
  { id: 'handover', label: 'Übergabe (Export aller Notizen)', page: 'about', at: 'Übergabe (Export)', words: 'Export, ZIP, herunterladen, Markdown, alle Notizen' },
  { id: 'overview', label: 'Übersicht', page: 'overview', words: 'Statistik, Anzahl, Notizen zählen' },
  { id: 'skills', label: 'Skills', page: 'skills', words: 'Fähigkeiten, Anleitungen, Claude', module: 'skills' },
];

/** German name of a page and its tabs, shown as "Einstellungen › Sitzung". Labels as on the pages. */
export const PAGE_NAMES: Record<FindPage, string> = { settings: 'Einstellungen', keys: 'Schlüssel', admin: 'Verwaltung', about: 'Über backsAIde und Export', trash: 'Papierkorb', overview: 'Übersicht', skills: 'Skills' };
export const TAB_NAMES: Record<string, string> = {
  'settings:general': 'Aussehen', 'settings:vault': 'Tresor', 'settings:flows': 'Vorlagen', 'settings:extensions': 'Erweiterungen', 'settings:modules': 'Module', 'settings:hotkeys': 'Tastenkürzel', 'settings:data': 'Meine Daten', 'settings:import': 'Import', 'settings:update': 'Update', 'settings:session': 'Sitzung',
  'keys:devices': 'Geräte', 'keys:pair': 'Gerät verbinden', 'keys:reserve': 'Reserveschlüssel', 'keys:mfa': 'Zwei-Faktor', 'keys:claude': 'Claude',
  'admin:overview': 'Übersicht', 'admin:users': 'Benutzer', 'admin:devices': 'Geräte', 'admin:applications': 'Bewerbungen', 'admin:backup': 'Sicherung', 'admin:health': 'Zustand', 'admin:modules': 'Module', 'admin:vaults': 'Tresore', 'admin:archive': 'Altdaten',
};

/** "Einstellungen › Sitzung" in the person's language. */
export function whereOf(e: SettingEntry): string {
  const tab = e.tab ? TAB_NAMES[`${e.page}:${e.tab}`] : undefined;
  return tab ? `${t(PAGE_NAMES[e.page])} › ${t(tab)}` : t(PAGE_NAMES[e.page]);
}

/**
 * Everyday words of commands (by command id), German, translated like any text. The command names themselves count
 * as well, so only words people use instead of the name are listed.
 */
export const COMMAND_WORDS: Record<string, string> = {
  'new-note': 'anlegen, erstellen, neue Seite, schreiben',
  'new-folder': 'Verzeichnis anlegen, Ordner erstellen',
  'settings': 'Optionen, Konfiguration, Einstellungen',
  'open-trash': 'gelöscht, wiederherstellen, Mülleimer, Papierkorb',
  'open-keys': 'Gerät, Handy, Schlüssel, koppeln',
  'open-about': 'Version, Impressum, Export',
  'open-admin': 'Benutzer, Rechte, Admin',
  'logout': 'ausloggen, Logout, abmelden',
  'mail': 'Mail, Postfach, E-Mail, IMAP, Nachrichten',
  'read-aloud': 'Sprachausgabe, vorlesen, sprechen, TTS, Stimme',
  'graph': 'Netz, Vernetzung, Verbindungen, Karte',
  'open-graph': 'Netz, Graph, Verbindungen, Karte',
  'export-vault': 'ZIP, herunterladen, Backup, sichern',
  'export-pdf': 'drucken, PDF, ausdrucken',
  'recovery': 'alte Version, Versionen, wiederherstellen, Verlauf',
  'daily-today': 'Tagebuch, heute, Journal',
  'quick-capture': 'Notiz schnell, Idee, festhalten',
  'search': 'finden, Volltext',
  'toggle-full': 'groß, maximieren, Vollbild',
  'tasks': 'Aufgaben, To-do, Todo, erledigen',
};

/** Lower case without accents, so "Zwei-Faktor" matches "zwei faktor" and "Schlüssel" matches "schlussel". */
export const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[-_›]/g, ' ');

/** True when the query is search syntax (operators, regex, phrases) and not words for a function. */
export const isSyntax = (q: string): boolean => /[:[\]/"()#]|^-/.test(q.trim());

/** Words of a text in German and in the person's language. */
const both = (de: string): string => {
  const tr = t(de);
  return tr === de ? de : `${de} ${tr}`;
};

/**
 * How well a query fits (0: not at all). Every word of the query must occur in the name or the extra words; a name
 * that starts with the query comes first, then names that hold every word, then matches through the extra words.
 */
export function matchScore(q: string, name: string, extra: string): number {
  const n = fold(name);
  return foldedScore(fold(q).split(/\s+/).filter(Boolean), n, `${n} ${fold(extra)}`);
}

/** `matchScore` on folded text: the query's words, the name, and the name with the extra words. */
function foldedScore(words: string[], n: string, all: string): number {
  if (!words.length) return 0;
  if (!words.every((w) => all.includes(w))) return 0;
  if (n.startsWith(words.join(' '))) return 3;
  return words.every((w) => n.includes(w)) ? 2 : 1;
}

/** A command with its name and words folded once (per list and language, not per keystroke). */
export interface FindEntry {
  c: Command;
  i: number;
  name: string;
  all: string;
}

export function findIndex(commands: readonly Command[]): FindEntry[] {
  return commands.map((c, i) => {
    const name = fold(c.name);
    return { c, i, name, all: `${name} ${fold(`${c.words ?? ''} ${c.where ?? ''} ${COMMAND_WORDS[c.id] ? both(COMMAND_WORDS[c.id] ?? '') : ''}`)}` };
  });
}

/** The entries whose words fit the query, with their score, in list order; none for search syntax or under two letters. */
export function findMatches(q: string, index: readonly FindEntry[]): { e: FindEntry; score: number }[] {
  const s = q.trim();
  if (s.length < 2 || isSyntax(s)) return [];
  const words = fold(s).split(/\s+/).filter(Boolean);
  return index.map((e) => ({ e, score: foldedScore(words, e.name, e.all) })).filter((x) => x.score > 0);
}

/** Of the matches, the commands that can run now (`when`), each id once, best first (at most `limit`). */
export function pickFunctions(matches: readonly { e: FindEntry; score: number }[], limit = 8): Command[] {
  const seen = new Set<string>();
  return matches
    .filter((x) => !x.e.c.when || x.e.c.when())
    .filter((x) => !seen.has(x.e.c.id) && seen.add(x.e.c.id))
    .sort((a, b) => b.score - a.score || a.e.i - b.e.i)
    .slice(0, limit)
    .map((x) => x.e.c);
}

/**
 * Functions and settings that fit the query, best first (at most `limit`). Only commands that can run now (`when`);
 * none for search syntax or a query shorter than two letters.
 */
export function findFunctions(q: string, commands: readonly Command[], limit = 8): Command[] {
  return pickFunctions(findMatches(q, findIndex(commands)), limit);
}

/** The settings entries the person can reach right now (rights, modules, phone or browser). */
export function reachableSettings(c: FindCtx, modOn: (m: ModuleId | undefined) => boolean): SettingEntry[] {
  return SETTINGS.filter((e) => modOn(e.module) && (!e.when || e.when(c)));
}

/** A settings entry as a command for the search: `open` goes to its page and tab and to the setting itself. */
export function settingCommand(e: SettingEntry, open: (e: SettingEntry) => void): Command {
  return { id: `find:${e.id}`, name: t(e.label), where: whereOf(e), words: both(e.words), run: () => open(e) };
}

/**
 * Moves to the setting once its page shows it (pages load their data first, so it looks again for up to 5 s): scrolls
 * it into view, outlines it for a moment and gives it the focus (the field of a label, else the heading itself, which
 * a screen reader then reads out).
 */
export function revealSetting(at: string, tries = 50): void {
  const want = fold(t(at).split('{')[0] ?? '').trim();
  if (!want) return;
  const step = (left: number): void => {
    // Headings and labels first; then buttons, but never a tab of the page (its name is often the heading's too).
    const fits = (sel: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(sel)].find((x) => fold(x.textContent ?? '').trim().startsWith(want));
    const el = fits('.page h3, .page h4, .page label, .page .field > span') ?? fits('.page button:not([role="tab"])');
    if (!el) {
      if (left > 0) window.setTimeout(() => step(left - 1), 100);
      return;
    }
    const field = el.tagName === 'LABEL'
      ? (el.querySelector<HTMLElement>('input, select, textarea') ?? (el.getAttribute('for') ? document.getElementById(el.getAttribute('for') ?? '') : null))
      : el.matches('.field > span') ? el.parentElement?.querySelector<HTMLElement>('input, select, textarea, button') ?? null : null;
    const target = field ?? el;
    if (!target.matches('button, input, select, textarea, a[href]')) target.setAttribute('tabindex', '-1');
    el.scrollIntoView?.({ block: 'center' });
    el.classList.add('bsa-found');
    window.setTimeout(() => el.classList.remove('bsa-found'), 2500);
    target.focus({ preventScroll: true });
  };
  step(tries);
}

/**
 * 8.6.0 (security review LOW 5): the item the quick switcher chooses after typing. Functions stand on top, but Enter
 * never runs one unless the arrows or the mouse chose it: the note with exactly the typed name, else the best note
 * (the first), else "Neue Notiz anlegen", else none (-1).
 */
export function switcherStart(list: PaletteItem[], q: string): number {
  const exact = list.findIndex((it) => it.kind === 'note' && it.label.toLowerCase() === q.trim().toLowerCase());
  return exact >= 0 ? exact : list.findIndex((it) => it.kind !== 'fn');
}

/**
 * 8.6.0 (security review LOW 4): what picking a quick-switcher item does, by its `kind` only. A note path may hold any
 * character, so a note named like a marker ("\u0001fn:logout") is still just opened.
 */
export function switcherAction(it: PaletteItem): 'fn' | 'open' | 'create' {
  return it.kind === 'fn' ? 'fn' : it.kind !== 'new' && it.id ? 'open' : 'create';
}
