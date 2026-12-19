import type { Handler } from './http.js';
import type { OperatorPublic, OperatorView } from './operator.js';
import { LEGAL_TEXT_VERSION, isHidden } from './operator.js';
import { LICENSE_TEXT, THIRD_PARTY_TEXT } from './legal-text.generated.js';

/**
 * The legal pages of a server: imprint and privacy notice of the OPERATOR (the person or organisation that runs it),
 * plus the licence of the software (GNU AGPL-3.0, 7.0) and the licences of the third-party parts in it (LIZENZEN.md). The operator is responsible for the data on the server, not the software
 * provider, so the texts name the operator. All texts are drafts and say so.
 */

export type LegalDoc = 'impressum' | 'datenschutz' | 'bedingungen' | 'lizenzen';
export const LEGAL_DOCS: readonly LegalDoc[] = ['impressum', 'datenschutz', 'bedingungen', 'lizenzen'];
const LEGAL_NAMES: Record<LegalDoc, string> = { impressum: 'Impressum', datenschutz: 'Datenschutz', bedingungen: 'Lizenz', lizenzen: 'Fremdlizenzen' };
const paragraphsOf = (text: string): string[] => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

export interface LegalText {
  title: string;
  paragraphs: string[];
}

const DRAFT = `Entwurf (Vorlage des Entwicklers der Software, Stand ${LEGAL_TEXT_VERSION.slice(0, 10)}), nicht anwaltlich geprüft. Der Betreiber ist für die Richtigkeit und Vollständigkeit verantwortlich.`;

export function addressLines(o: OperatorPublic): string[] {
  return [o.name, o.street, `${o.zip} ${o.city}`, o.country];
}

export function legalText(doc: LegalDoc, operator: OperatorView | null): LegalText {
  if (doc === 'bedingungen') return { title: 'Lizenz (GNU AGPL-3.0)', paragraphs: paragraphsOf(LICENSE_TEXT) };
  if (doc === 'lizenzen') return { title: 'Lizenzen der verwendeten Bausteine', paragraphs: paragraphsOf(THIRD_PARTY_TEXT) };
  if (!operator) return { title: doc === 'impressum' ? 'Impressum' : 'Datenschutzhinweise', paragraphs: ['Der Betreiber dieses Servers hat die Einrichtung noch nicht abgeschlossen. Die Angaben erscheinen nach der Einrichtung hier.'] };
  if (isHidden(operator)) {
    if (doc === 'impressum') return { title: 'Impressum', paragraphs: [PRIVATE_IMPRINT, SOFTWARE_NOTE] };
    return { title: 'Datenschutzhinweise', paragraphs: privacy(null) };
  }
  if (doc === 'impressum') return { title: 'Impressum', paragraphs: imprint(operator) };
  return { title: 'Datenschutzhinweise', paragraphs: privacy(operator) };
}

const PRIVATE_IMPRINT =
  'Dieser Server wird von einer Privatperson ausschließlich für persönliche oder familiäre Zwecke betrieben und nicht geschäftsmäßig angeboten. Eine Anbieterkennzeichnung nach § 5 DDG oder § 18 Abs. 1 MStV ist dafür nicht vorgeschrieben; Name und Anschrift werden deshalb nicht veröffentlicht. Wer diesen Server mitbenutzt, erhält die Kontaktdaten vom Betreiber direkt.';
const SOFTWARE_NOTE =
  'Die Software backsAIde stammt von Timo Kaepplinger, Hagenbach. Er betreibt diesen Server nicht und hat keinen Zugriff auf die Daten darauf. backsAIde steht in keiner Verbindung zu Anthropic, Obsidian, Raspberry Pi Ltd. oder anderen genannten Herstellern.';

function imprint(o: OperatorPublic): string[] {
  const p: string[] = [`Angaben nach § 5 DDG. ${DRAFT}`, addressLines(o).join('\n'), `Kontakt: ${o.email}${o.phone ? `, Telefon ${o.phone}` : ''}`];
  if (o.representative) p.push(`Vertretungsberechtigt: ${o.representative}`);
  if (o.register) p.push(`Register: ${o.register}`);
  if (o.vatId) p.push(`Umsatzsteuer-Identifikationsnummer oder Wirtschafts-Identifikationsnummer: ${o.vatId}`);
  p.push(SOFTWARE_NOTE);
  return p;
}

function privacy(o: OperatorPublic | null): string[] {
  return [
    DRAFT,
    o
      ? `Verantwortlich für die Verarbeitung auf diesem Server ist der Betreiber:\n${addressLines(o).join(', ')}, E-Mail ${o.email}. Bei allen Fragen und für deine Rechte wende dich an ihn.`
      : 'Verantwortlich für die Verarbeitung auf diesem Server ist sein privater Betreiber. Er betreibt ihn ausschließlich für sich und seine Familie; seine Kontaktdaten erhältst du von ihm direkt. Bei allen Fragen und für deine Rechte wende dich an ihn.',
    'Was wird verarbeitet? (1) Notizen, die du oder andere Nutzer dieses Servers anlegen. Sie liegen verschlüsselt (AES-256-GCM) auf dem Server. (2) Zugangsschlüssel, gespeichert nur als Prüfwert. (3) Pro Gerät eine Kennung, ein Gerätename und der Zeitpunkt der ersten Anmeldung, damit der Server Geräte unterscheiden kann. Nutzen mehrere Personen den Server: je Person ein Anzeigename, die Rolle (Admin oder Mitglied), die Tresore, in denen sie Mitglied ist, ihre Rechte, ihre Zwei-Faktor-Daten (Geheimnis der Authenticator-App, Prüfwerte der Notfall-Codes und der Gerätefreigaben) und ihre Einstellungen, alles verschlüsselt. Andere Mitglieder eines geteilten Tresors sehen deinen Anzeigenamen und deine Rolle dort. (4) Bei falschen Anmeldeversuchen die Absenderadresse, aber nur als Prüfwert (pseudonymisiert, nicht anonym) und höchstens 24 Stunden, damit Angreifer ausgebremst werden können (Sicherheit, Art. 6 Abs. 1 Buchst. f und Art. 32 DSGVO). (5) Technische Verbindungsdaten (zum Beispiel IP-Adressen) kann das Betriebssystem oder ein Vorschalt-Dienst des Betreibers kurzzeitig protokollieren. Das Programm selbst schreibt keine Zugriffsprotokolle.',
    'Wozu und auf welcher Grundlage? Zur Bereitstellung des Notiz-Dienstes (Art. 6 Abs. 1 Buchst. b DSGVO, soweit ein Nutzungsverhältnis besteht, sonst Buchst. f, berechtigtes Interesse an einem sicheren Betrieb). Bei rein privater Nutzung durch den Betreiber gilt die DSGVO nicht (Art. 2 Abs. 2 Buchst. c DSGVO).',
    'Cookies: Die Web-Oberfläche setzt zwei Cookies (bsa_session und bsa_dev). Sie sind für die Anmeldung technisch notwendig, vor dem Zugriff durch Skripte geschützt (HttpOnly) und halten bis zu 30 Tage. Dafür ist keine Einwilligung nötig (§ 25 Abs. 2 Nr. 2 TDDDG), deshalb gibt es keinen Cookie-Hinweis. Es gibt keine Werbung, keine Statistik und keine Einbindung fremder Dienste. Notizen und Schlüssel speichert die Oberfläche nicht im Browser-Speicher.',
    'Android-App: Sie speichert Notizen und Zugangsdaten auf dem Handy, verschlüsselt mit einem Schlüssel im Android-Keystore, ohne Android-Backup. Sie braucht Internet, einen Vordergrunddienst für den Abgleich, Benachrichtigungen und den Start nach dem Neustart. Seit 6.3 hält sie für die Arbeit ohne Verbindung eine Kopie auf dem Handy: die Notizen der Tresore, die du in der App geöffnet hast, deine Tresorliste und Einstellungen, den Bearbeitungsstand geöffneter Notizen und noch nicht gesendete Änderungen, nur im privaten Bereich der App und verschlüsselt mit Schlüsseln, die das Handy nie verlassen. Abmelden oder Deinstallieren löscht die Kopie. Notizen geteilter Tresore, die du in der App öffnest, liegen damit auch auf deinem Handy.',
    'Empfänger: Der Betreiber gibt die Daten nicht weiter. Der Entwickler der Software, Timo Kaepplinger, erhält keine Daten von diesem Server, es gibt keine Telemetrie. Betreibt der Betreiber den Server bei einem Hoster, kann dieser technisch mitlesen, solange der Server entsperrt ist. Verbindest du eine KI (zum Beispiel Claude über MCP), fließen die Notizen, die sie liest, an deren Anbieter. Das entscheidest du. In geteilten Tresoren hat Claude ab Werk keinen Zugriff; ihn erlaubt jede Person für ihre eigene Claude-Verbindung je Tresor oder Ordner, und das sollte sie erst tun, wenn alle Mitglieder einverstanden sind. Im Agenten-Cockpit erscheinen Claude-Sitzungen mit eingeschalteter Fernsteuerung (Voreinstellung seit 7.7) zusätzlich in deinem eigenen Claude-Konto bei Anthropic (Claude-App, claude.ai); abschalten kannst du das in den Einstellungen des Cockpits. Weitere MCP-Server, die du im Cockpit einträgst (seit 8.0), speichert der Server mit ihrem Schlüssel verschlüsselt; Claude verbindet sich mit ihnen in deinem Namen, und was Claude dort liest, geht an Anthropic und an den jeweiligen Dienst.',
    'Dauer: Notizen bleiben, bis sie gelöscht werden (gelöschte Notizen liegen im Papierkorb, bis dieser geleert wird). Gerätedaten bleiben, bis der Schlüssel widerrufen wird. Ein Benutzerkonto bleibt, bis ein Admin es löscht; dabei werden die Geräte der Person, ihr persönlicher Tresor mit allen Notizen, Versionen und den Anhängen, die nur dort liegen, ihre Rechte, Zwei-Faktor-Daten und Einstellungen gelöscht. Einzelne Notizen samt Versionen und Anhänge lassen sich ebenfalls endgültig löschen. Prüfwerte zu Fehlversuchen werden nach 24 Stunden ohne neuen Versuch gelöscht.',
    'Deine Rechte gegenüber dem Betreiber: Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit und Widerspruch. Du kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren. Eine Datei mit allem, was der Server über dich speichert (Konto, Geräte, Tresore, Rechte, Einstellungen, ohne Geheimnisse), lädst du selbst unter Einstellungen, Meine Daten herunter; die Notizen über den Export eines Tresors.',
    'Gemeinsam schreiben: Hast du eine Notiz im Browser offen, sehen andere, die dieselbe Notiz gerade offen haben, deine Änderungen sofort sowie deinen Anzeigenamen, eine Farbe und wo dein Cursor steht (Anwesenheit). Das dient der Zusammenarbeit im Tresor (Art. 6 Abs. 1 Buchst. b oder f DSGVO). Die Anwesenheit liegt nur im Arbeitsspeicher, solange die Verbindung besteht, und wird nie gespeichert. Den Bearbeitungsstand speichert der Server verschlüsselt mit der Notiz, ohne Namen. Unter Einstellungen, Meine Daten kannst du deine Anwesenheit ausschalten (seit 6.3); dann gibt der Server Namen und Cursor nicht mehr an andere weiter. Die Android-App sendet keine eigene Anwesenheit.',
    'Tresor-Chat (seit 7.5): Jeder geteilte Tresor hat einen Chat; persönliche Tresore haben keinen. Lesen und schreiben darf, wer Mitglied des Tresors ist, auch mit Leserecht. Gespeichert werden je Nachricht der Text, dein Anzeigename und deine Benutzerkennung, der Zeitpunkt und bis wohin du gelesen hast, verschlüsselt mit dem Schlüssel des Tresors nur auf dem Server, nie im Browser. Nachrichten werden nach einer Löschfrist automatisch gelöscht (Standard 30 Tage, ein Besitzer des Tresors kann 1 bis 365 Tage einstellen); deine eigenen Nachrichten kannst du jederzeit selbst löschen. Ein Besitzer des Tresors (oder ein Admin, der Mitglied ist) kann Nachrichten anderer entfernen (Moderation); dann steht an ihrer Stelle nur noch, dass er eine Nachricht entfernt hat, ohne ihren Inhalt. Ein Tresor hält höchstens 5000 Nachrichten, eine Person davon höchstens die Hälfte; darüber hinaus werden ihre ältesten zuerst gelöscht. Wird der Tresor gelöscht, ist auch der Chat weg; Sicherungen enthalten den Chat wie die Notizen, bis sie gelöscht werden. Wer den Tresor verlässt, liest den Chat nicht mehr; seine Nachrichten bleiben bis zum Ablauf der Löschfrist für die anderen sichtbar. Im Chat sehen die Mitglieder außerdem, wer gerade im Tresor ist und welche Notiz er offen hat (den Namen der Notiz nur, wer sie lesen darf); das liegt nur im Arbeitsspeicher und entfällt, wenn du die Anwesenheit ausschaltest. Claude hat keinen Zugriff auf den Chat. Zweck und Grundlage wie beim gemeinsamen Schreiben (Art. 6 Abs. 1 Buchst. b oder f DSGVO).',
    'Bewerbung um ein Konto (seit 7.5, nur wenn ein Admin sie einschaltet): Über die Seite /bewerben kann man den Betreiber um ein Konto bitten. Gespeichert werden der Name (Pflicht, wird bei Annahme der Anzeigename), freiwillig eine kurze Nachricht und eine Kontaktangabe, dazu deine Einwilligung (Zeitpunkt, genauer Wortlaut, Sprache, Version der Texte und ihr Prüfwert SHA-256) und deine Bestätigung, mindestens 16 Jahre alt zu sein (Art. 8 DSGVO; auf einem Probe-Server seit 9.1.18 mindestens 18 Jahre, wie für den Probezugang) und ein Prüfwert deines privaten Status-Links; keine IP-Adresse. An dich schickt der Server keine Mail. Hat ein Admin es eingeschaltet (seit 9.1.19), bekommt er bei einer neuen Bewerbung höchstens alle 10 Minuten eine kurze Mail aus seinem eigenen Postfach, die nur meldet, dass eine Bewerbung eingegangen ist: ohne deinen Namen, deine Nachricht oder deinen Kontakt. Zweck: Prüfung deiner Bewerbung. Rechtsgrundlage: deine Einwilligung (Art. 6 Abs. 1 Buchst. a DSGVO), freiwillig und jederzeit widerruflich über deinen Status-Link; der Widerruf löscht die Bewerbung sofort (nach einer Annahme auch das noch unbenutzte Konto). Alles liegt verschlüsselt auf dem Server (Datei community.sqlite) und ist nur lesbar, solange der Server entsperrt ist; sehen können es nur die Admins des Servers. Dauer: Nicht entschiedene Bewerbungen werden nach 30 Tagen gelöscht. Bei Ablehnung werden Name, Nachricht und Kontakt sofort gelöscht; der Status-Link zeigt die Entscheidung noch 30 Tage, ohne Personendaten. Bei Annahme werden Nachricht und Kontakt gelöscht, der Name wird dein Anzeigename und die Einwilligung wird bei deinem Konto aufbewahrt, solange es besteht (Nachweis nach Art. 7 Abs. 1 DSGVO; sie steht in deiner Auskunft unter Meine Daten). Für jede entschiedene, abgelaufene oder zurückgezogene Bewerbung bleibt ein Eintrag ohne Personendaten (Tag, Textversion, Ergebnis) ein Jahr lang. Gegen Missbrauch zählt der Server Anfragen je Absender nur im Arbeitsspeicher (als Prüfwert, nie auf der Platte). Sicherungen enthalten die Bewerbungen verschlüsselt, bis sie gelöscht werden.',
    'E-Mail (seit 8.1.0, nur wenn ein Admin das Modul freigibt und du es einschaltest): Du kannst eigene Postfächer bei deinem Mail-Anbieter eintragen (zum Beispiel AOL, GMX, mail.de). Gespeichert werden je Postfach Name, Adresse, Absendername, Server, Benutzername und Passwort, verschlüsselt nur auf dem Server bei deinem Konto, nie im Browser; das Passwort wird nie wieder angezeigt. Die Mails bleiben beim Anbieter: Der Server holt sie nur, solange du sie ansiehst, hält höchstens fünf geöffnete Mails zwei Minuten im Arbeitsspeicher und schreibt sie nicht auf die Platte, außer du legst eine Mail ausdrücklich als Notiz ab. Gesendet wird, wenn du in der Oberfläche auf „Senden“ klickst und bestätigst (zu Claude siehe unten); die Mail geht dann über deinen Anbieter an die Empfänger. Bilder aus dem Internet lädt eine Mail erst nach deinem Klick; dann erfährt der Absender, dass und von welcher Adresse du sie geöffnet hast. Die Oberfläche zeigt Admins weder deine Postfächer noch deine Mails (technisch gilt der Satz unten zum Öffnen des Servers). Claude nutzt ein Postfach nur, wenn du es dafür einzeln einschaltest (ab Werk aus); was Claude liest, geht an Anthropic. Seit 8.2.0 kann Claude dort auch markieren, verschieben, in den Papierkorb legen, Mails als Notiz ablegen und Mails vorbereiten. Eine von Claude vorbereitete Mail speichert der Server verschlüsselt bei deinem Konto, bis du sie sendest oder verwirfst, höchstens 7 Tage; gesendet wird sie erst nach deinem Klick, außer du erlaubst für das Postfach ausdrücklich „Claude darf ohne meine Bestätigung senden“ (höchstens 10 Mails je Stunde). Zweck: Lesen und Beantworten deiner eigenen Post (Art. 6 Abs. 1 Buchst. b oder f DSGVO). Entfernst du ein Postfach, löscht der Server seine Zugangsdaten; die Mails beim Anbieter bleiben unberührt. Sicherungen enthalten die Zugangsdaten verschlüsselt, bis sie gelöscht werden.',
    'Mail-Anhänge (seit 8.5.0): Hängst du einer Mail eine Datei an, geht sie über deinen Anbieter an die Empfänger; eine Datei von deinem Gerät legt der Server dabei als verschlüsselten Anhang in deinem Tresor ab (Ordner „Mail-Anhänge“), wo sie bleibt wie jeder Anhang. Ist eine Datei für eine Mail zu groß, kann der Server nach deiner Rückfrage einen Download-Link anlegen: Gespeichert werden verschlüsselt nur ein Prüfwert des Links, Dateiname, Größe, Ablauf (Standard 7 Tage, höchstens 30) und die Zahl der Abrufe. Wer den Link hat, kann die Datei bis zum Ablauf ohne Anmeldung laden; dabei hält der Server die IP-Adresse des Abrufenden nur kurz im Arbeitsspeicher, um zu viele Abrufe zu bremsen. Du sperrst Links jederzeit; sie enden auch, wenn du keinen Zugriff mehr auf die Datei hast oder dein Konto entfernt wird. Claude kann vorbereiteten Mails Anhänge aus deinen Notizen beilegen; gesendet wird eine solche Mail immer erst nach deinem Klick. Zweck und Grundlage wie bei der E-Mail oben (Art. 6 Abs. 1 Buchst. b oder f DSGVO).',
    'Server-Ausweis und Selbstüberwachung (seit 8.5.0): Der Server hat einen eigenen Ausweis-Schlüssel, mit dem deine Geräte prüfen, dass sie mit diesem Server sprechen. Die App und der Rechner-Agent speichern dazu seinen Fingerabdruck. Legst du ein Kontrollwort für Claude fest, liegt es verschlüsselt bei deinen Einstellungen; Claude bekommt es über deine Claude-Verbindung (und damit Anthropic), wenn es zur Prüfung danach fragt. Zweimal am Tag fragt der Server bei der öffentlichen Zertifikatssuche crt.sh (betrieben von Sectigo) nach Zertifikaten für seine eigene Adresse; dabei gehen nur der Name dieser Adresse und die IP-Adresse des Servers dorthin, keine Daten von dir. Zweck: Schutz vor Umleitung und gefälschten Servern (Art. 6 Abs. 1 Buchst. f, Art. 32 DSGVO). Der Betreiber kann die Abfrage abschalten.',
    'Aufwecken (seit 8.5.0): Damit deine App und dein Rechner-Agent einen schlafenden Server wecken können, sagt der Server ihnen die Hardware-Adressen (MAC) seiner Netzwerkkarten; sie speichern sie zusammen mit den Netzen (die ersten drei Teile der IP-Adresse), in denen der Server geantwortet hat, und schicken Weckpakete nur dorthin. Ein anderer backsAIde-Server, der diesen Server wecken darf (Weckposten), speichert dessen MAC-Adressen; die App schickt ihm nur eine MAC-Adresse, keine Schlüssel und keine Notizen. Zweck: Erreichbarkeit deiner Notizen (Art. 6 Abs. 1 Buchst. b oder f DSGVO).',
    'Probe-Server (seit 9.1.0, nur wenn der Betreiber den Server als Probe-Server startet): Hier kommt nur herein, wer einen persönlichen Einladungslink hat (einmal gültig, 48 Stunden). Beim Einlösen werden gespeichert: dein Anzeigename, der Zeitpunkt, die Version der Regeln, denen du zugestimmt hast, und deine Bestätigung, mindestens 18 Jahre alt zu sein; vom Link nur ein Prüfwert und, für den Betreiber, eine freiwillige Bezeichnung („für wen“). Keine E-Mail-Adresse, keine IP-Adresse im Programm. Zweck: dir das Ausprobieren von backsAIde zu ermöglichen (Art. 6 Abs. 1 Buchst. b DSGVO). Der Server merkt sich, wann du zuletzt etwas bedient hast, nur im Arbeitsspeicher; nach 12 Minuten ohne Bedienung setzt er deinen Tresor auf den Beispielinhalt zurück und löscht dabei alle Notizen darin samt Versionen und Anhängen; Konto, Geräte und Einstellungen bleiben bis zum Ende des Zugangs. Dein Zugang endet nach der angegebenen Zahl von Tagen (höchstens 30); dann löscht der Server dein Konto mit allen Daten. Unbenutzte Einladungen werden nach Ablauf gelöscht, eingelöste spätestens mit dem Konto. E-Mail, Claude, das Agenten-Cockpit und Erweiterungen sind für Testpersonen gesperrt, es fließen also keine Daten an Anthropic oder Mail-Anbieter. Der Agent (seit 9.1.13) ist eine Simulation ohne KI: Was du ihm schreibst, wird als Notiz in deinem Tresor gespeichert (Ordner „Agent-Probe“), mit ihm zurückgesetzt und an niemanden weitergegeben. Lege hier keine echten, vertraulichen oder fremden persönlichen Daten ab. Sicherungen und Protokolle des Hosters hält der Betreiber höchstens 7 Tage.',
    'Einladungslink (seit 9.2.0, nur wenn ein Admin dich per Link einlädt): Der Link gilt einmal und höchstens 7 Tage. Beim Einlösen gibst du nur einen Anzeigenamen ein; gespeichert werden dieser Name (als dein Konto), der Zeitpunkt und vom Link nur ein Prüfwert, für den Admin dazu eine freiwillige Bezeichnung („für wen“). Keine E-Mail-Adresse, keine IP-Adresse; falsche Versuche zählt der Server nur im Arbeitsspeicher mit einem Prüfwert des Absenders. Zweck: dir ein Konto auf diesem Server einzurichten (Art. 6 Abs. 1 Buchst. b DSGVO). Unbenutzte Einladungen löscht der Server nach Ablauf, eingelöste spätestens mit dem Konto. Auf Wunsch des Admins legt der Server in deinem neuen, leeren Tresor einige Beispielnotizen an, die du löschen kannst.',
    'Hilfe-Videos (seit 9.2.0): Kurze Erklärvideos zu den Reitern liefert das Programm mit oder lädt ein Admin hoch. Sie liegen unverschlüsselt im Ordner „hilfe“ des Servers, sind ohne Anmeldung abrufbar und kommen nicht in die Sicherung; sie dürfen deshalb keine persönlichen Inhalte zeigen. Beim Abspielen fließen keine Daten an Dritte.',
    'Text aus Foto (seit 9.1.0, ab Werk aus, nur wenn du es selbst einschaltest): Ein Foto, das du aufnimmst oder wählst, reicht der Server ohne Ortsangaben und andere Zusatzdaten (Exif) an deinen eigenen gekoppelten Rechner weiter. Dort liest Claude Code mit deinem eigenen Claude-Konto den Text; dafür geht das Foto mit allem, was darauf steht, an Anthropic (USA). Auf deinem Rechner liegt das Foto nur während der Erkennung und wird danach gelöscht. Der Server hält das Foto bis zu deiner Entscheidung höchstens 30 Minuten im Arbeitsspeicher; eine Notiz mit dem Foto als Anhang entsteht erst, wenn du bestätigst. Gespeichert wird bei deinem Konto, wann du den Hinweis bestätigt hast; das Protokoll für Admins vermerkt nur Start, Bildart, Bildgröße, den Namen deines Rechners und die Anzahl erkannter Zeichen und Termine, nie Inhalte. Zweck: deine Notizen (Art. 6 Abs. 1 Buchst. b DSGVO). Fotografiere keine Daten anderer Menschen, die du nicht weitergeben darfst.',
    'Schlüssel je Person: Deine Zugangsschlüssel öffnen nur deinen eigenen Schlüssel; mit ihm kommst du an die Tresore, in denen du Mitglied bist, nicht an die anderer Personen. Wirst du aus einem geteilten Tresor entfernt, bekommt er einen neuen Schlüssel. Admins können den Server nach einem Neustart öffnen und damit alle Daten lesen, solange er läuft.',
  ];
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const PAGE_STYLE = `body{font:17px/1.55 system-ui,sans-serif;max-width:42rem;margin:0 auto;padding:1rem;color:#211f26;background:#fdfcfd}
p{white-space:pre-line}a{color:#6550b9}nav{margin:1.5rem 0;font-size:.9rem}
@media (prefers-color-scheme:dark){body{background:#121113;color:#eeeef0}a{color:#a594f9}}`;

export function legalHtml(doc: LegalDoc, operator: OperatorView | null): string {
  const t = legalText(doc, operator);
  const nav = LEGAL_DOCS.map((d) => `<a href="/legal/${d}">${LEGAL_NAMES[d]}</a>`).join(' · ');
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(t.title)}</title><style>${PAGE_STYLE}</style></head><body>
<h1>${esc(t.title)}</h1>
${t.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n')}
<nav><a href="/">Zur App</a> · ${nav}</nav>
</body></html>
`;
}

/** Footer line for server-rendered pages: who runs this server and links to the legal pages. */
export function operatorFooter(operator: OperatorView | null): string {
  const who = operator ? `Betreiber: ${esc(operator.name)} · ` : '';
  return `<p class="small">${who}<a href="/legal/impressum">Impressum</a> · <a href="/legal/datenschutz">Datenschutz</a> · <a href="/legal/bedingungen">Lizenz</a></p>`;
}

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-cache',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

/** Public pages at /legal/<name>. */
export function legalHandler(operator: () => OperatorView | null): Handler {
  return async (req, res, _session, url) => {
    const m = /^\/legal\/(impressum|datenschutz|bedingungen|lizenzen)\/?$/.exec(url.pathname);
    if (!m) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return true;
    }
    const body = Buffer.from(legalHtml(m[1] as LegalDoc, operator()));
    res.writeHead(200, { ...HEADERS, 'content-length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
