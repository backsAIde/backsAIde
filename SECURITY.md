# Sicherheit

## Sicherheitslücke melden

Hast du eine Sicherheitslücke in backsAIde gefunden, melde sie bitte **vertraulich** per E-Mail an **sicherheit@backsaide.de**. Bitte nicht als öffentliches Issue, nicht im Diskussionsforum und nicht in sozialen Netzwerken, solange es keine Lösung gibt.

Hilfreich sind:

- betroffene Version und Plattform (Raspberry Pi, Linux, NAS, Mac, Windows, Android-App),
- eine Beschreibung der Lücke und ihrer Folgen,
- die Schritte, mit denen sie sich nachvollziehen lässt.

Schicke bitte **keine echten Zugangsschlüssel, Reserveschlüssel, Zwei-Faktor-Codes oder Notizinhalte** mit, auch nicht auf Nachfrage. Teste nur auf deinem eigenen Server, nie auf fremden.

## Was du erwarten kannst

- backsAIde ist ein freies Projekt ohne Support-Versprechen. Es gibt **keine zugesagte Antwort- oder Behebungszeit**.
- Gemeldete Lücken werden nach Möglichkeit geprüft und behoben. **Updates erscheinen freiwillig, ohne Zusage.**
- Auf Wunsch nennen wir dich nach der Behebung als Finder; ohne deine Zustimmung nennen wir deinen Namen nicht.
- Wir bitten dich, eine Lücke erst zu veröffentlichen, wenn eine behobene Version erschienen ist oder wir gemeinsam einen Zeitpunkt vereinbart haben.

## Unterstützte Versionen

Sicherheitskorrekturen gibt es, wenn überhaupt, **nur für die jeweils neueste veröffentlichte Version**. Ältere Versionen werden nicht nachgebessert; bitte aktualisiere vor einer Meldung auf die neueste Version und prüfe, ob die Lücke dort noch besteht.

| Version | Sicherheitskorrekturen |
| --- | --- |
| neueste Version | nach Möglichkeit, ohne Zusage |
| alle älteren | nein |

## Schlüssel: was ein Wechsel schützt und wo die Grenzen liegen

- **Gerät gesperrt (seit 8.2.1):** Beim Sperren eines Zugangsschlüssels bekommt die Person einen neuen Benutzerschlüssel; ihr Schlüsselbund wird damit neu versiegelt. Wer den gesperrten Schlüssel und eine alte Kopie des Datenordners hat, öffnet in späteren Kopien den Schlüsselbund nicht mehr. Die übrigen Schlüssel der Person werden bei ihrer nächsten Benutzung umgestellt (der Server kennt ihre Geheimnisse nicht). **Grenze:** Ist die Person Admin, behält ihr alter Benutzerschlüssel seine Kopie des Hauptschlüssels, bis jeder ihrer übrigen Schlüssel einmal benutzt wurde, auch der Reserveschlüssel. Sonst könnte ein noch nicht umgestellter Schlüssel nach einem Neustart den Server nicht mehr öffnen. Empfehlung nach dem Sperren eines Admin-Geräts: jedes übrige Gerät einmal anmelden, einen neuen Reserveschlüssel erzeugen und bestätigen, danach den Hauptschlüssel erneuern. Seit 8.2.2 wechselt der Benutzerschlüssel nur bei Sperren, die zählen (eine Person oder ein Admin sperrt ein Gerät oder einen App-Schlüssel, ein Gerät ist verloren, ein Anmeldecode wurde doppelt eingelöst), nicht wenn der Server eigene Schlüssel ersetzt (Claude neu verbunden, Schlüssel des Agenten-Cockpits oder des Rechner-Agenten erneuert). Frühere Benutzerschlüssel hebt der Server höchstens fünf auf; darüber behält er nur den jüngsten und die, die ein noch nicht umgestellter Schlüssel braucht (etwa ein Reserveschlüssel auf Papier). Die Admin-Seite zeigt deutlich „Reserveschlüssel wartet auf Umstellung“, solange das so ist.
- **Hauptschlüssel erneuern (seit 8.2.1, Verwaltung › Geräte):** Ein Admin bereitet einen neuen Hauptschlüssel vor; beim nächsten Neustart (erste Anmeldung eines Admins) wird alles damit Verschlüsselte neu verschlüsselt, erst danach gilt der neue Schlüssel. Ein Abbruch wird bei der nächsten Anmeldung fortgesetzt. Weil ein Inhaber des alten Hauptschlüssels auch alle damaligen Tresor- und Benutzerschlüssel kennt, bekommen dabei auch alle Tresore neue Datenschlüssel (alle Notizen werden neu verschlüsselt) und alle Personen neue Benutzerschlüssel. Danach öffnet der alte Hauptschlüssel neue Kopien der Daten nicht mehr. **Grenzen:** Ältere Sicherungen und früher kopierte Datenordner bleiben mit dem alten Schlüssel lesbar (Kryptografie holt nichts zurück). Bis jeder Schlüssel eines Admins einmal benutzt wurde, gilt die Grenze aus dem vorigen Punkt; die Verwaltung zeigt, wie viele noch warten. Schlüssel aus Version 6.0 und älter müssen vorher benutzt oder gesperrt sein.
- **Admin zurückgestuft oder gelöscht (seit 8.2.1):** Alle Kopien des Hauptschlüssels für ihre Benutzerschlüssel werden entfernt. Was die Person vorher kopiert hat, bleibt für sie lesbar; dagegen hilft nur das Erneuern des Hauptschlüssels.
- **Merkmale in keys.json:** Werte wie „wartender Notfallschlüssel ab“, „Claude-Schlüssel“ oder „erstes Gerät freigegeben“ werden beim Laden streng auf ihren Typ geprüft; eine Datei mit falschen Typen gilt als beschädigt. Sie sind nicht signiert: Wer keys.json schreiben kann, kann die Datei ohnehin ganz ersetzen. Schütze den Datenordner deshalb mit den Rechten des Betriebssystems.
- **Zurückgesetzte Verzeichniskopien:** Das Benutzerverzeichnis liegt in zwei Kopien mit Zähler; die neuere gewinnt, eine beschädigte wird aus der anderen ersetzt. Ersetzt jemand mit Schreibzugriff auf den Datenordner **beide** Kopien durch einen älteren, gültigen Stand (etwa um eine entzogene Rolle zurückzuholen), erkennt der Server das nicht, weil es außerhalb des Datenordners keinen Vergleichswert gibt. Auch hier gilt: Schreibzugriff auf den Datenordner ist Vollzugriff.

## Haftung

backsAIde wird unentgeltlich und ohne Gewährleistung überlassen, soweit gesetzlich zulässig (GNU AGPL-3.0, Abschnitte 15 und 16). Die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz bleibt unberührt.

---

## English

**Reporting a vulnerability:** Please report security issues **privately** by email to **info@backsaide.de** with the subject "Security". Do not open a public issue. Include the affected version and platform, a description and steps to reproduce. Never send real access keys, recovery keys, two-factor codes or note contents. Only test against your own server.

**What to expect:** backsAIde is a free project without any support promise. There is **no guaranteed response or fix time**. Reports are reviewed and fixed where possible; **updates are voluntary, without commitment**. Please do not disclose a vulnerability publicly before a fixed version has been released or a date has been agreed.

**Key rotation and its limits (since 8.2.1):** Revoking an access key gives its person a new user key and re-seals their keyring; their other keys are re-sealed on their next use. For an admin, the old user key keeps its copy of the master key until every remaining key (the reserve key included) has been used once, so that nothing locks the server out after a restart. Admins can stage a new master key (Administration › Devices); everything sealed with it is re-encrypted at the next start before the new key takes effect, resumable after a crash, and every vault and user key changes with it. Until every key of an admin has been used once, the limit above applies (the admin page shows how many wait). Older backups and earlier copies of the data folder stay readable with the old keys. Demoted or deleted admins lose their copies of the master key. Flags in keys.json are type-checked strictly but not signed, and replacing both directory copies with an older valid state is not detected: write access to the data folder is full access.

**Supported versions:** Only the **latest released version** may receive security fixes. Older versions are not patched.

**Liability:** The software is provided without warranty to the extent permitted by law (AGPL-3.0 sections 15 and 16). Statutory liability for intent and gross negligence, for injury to life, body or health and under the German Product Liability Act remains unaffected.
