# Rechtliche Vorprüfung für den nächsten Build (Stand 08.12.2026)

Keine Rechtsberatung, sondern eine strukturierte Risikoprüfung mit Live-Quellen. Geprüft wurden zwei geplante Funktionen, die noch nicht gebaut sind. Die tragenden Aussagen wurden zusätzlich gegen die Originalquelle gehalten (Gegenkontrolle): der Wortlaut von § 5 DDG und die Anthropic-Seite „Legal and compliance“.

## Teil 1: Probe-/Community-Server nur per Einladung

**Ampel: gelb.** Der Plan ist machbar. Vor dem Start braucht es aber wenige kurze Texte und einen Vertrag mit dem Hoster.

- **Impressum.** § 5 DDG gilt nur für „geschäftsmäßige, in der Regel gegen Entgelt angebotene digitale Dienste“ (Wortlaut geprüft). Ein kostenloser Dienst ohne Werbung fällt eher nicht darunter, das ist aber Auslegung. § 18 Abs. 1 MStV gilt trotzdem: Name und ladungsfähige Anschrift sind Pflicht für jedes Angebot, das nicht nur persönlichen oder familiären Zwecken dient. Der Leitfaden der Medienanstalten (Oktober 2026) nennt dabei ausdrücklich Angebote für eine bestimmte Community.
  - To-do: das vorhandene `IMPRESSUM.md` auf jeder Seite des Probe-Servers verlinken, auch auf der Einladungs- und der Anmeldeseite.
- **DSGVO.** Die Haushaltsausnahme greift nicht (Erwägungsgrund 18), Timo ist also Verantwortlicher. Rechtsgrundlagen sind Art. 6 Abs. 1 lit. b DSGVO für Konto und Notizen, lit. f für IP-Adressen in Drosselung und Sicherheitsprotokoll.
  - To-do: einen eigenen Datenschutzhinweis für Testpersonen nach Art. 13 DSGVO.
  - To-do: konkrete Fristen festlegen, zum Beispiel IP-Daten 7 Tage.
  - To-do: Sicherungen auf dem Probe-Server ausschalten oder auf höchstens 7 Tage begrenzen. Sonst stecken gelöschte Konten weiter in den Sicherungen.
  - To-do: ehrlich sagen, dass „verschlüsselt“ hier „verschlüsselt auf der Platte“ heißt und nicht Ende-zu-Ende. Der Betreiber kann technisch mitlesen.
- **Auftragsverarbeitung mit Hetzner (Art. 28 DSGVO).** Der Vertrag wird nicht automatisch geschlossen. Timo schließt ihn selbst im Kundenkonto ab (accounts.hetzner.com, Bereich AV-Vertrag).
- **Mindestalter 18.** Es gilt ein Nutzungsvertrag, und Minderjährige bräuchten dafür die Zustimmung der Eltern. Abhilfe: beim Einlösen der Einladung ein Häkchen „Ich bin mindestens 18“.
- **Digital Services Act.** Unklar ist, ob ein unentgeltlicher Privatdienst überhaupt darunterfällt („in der Regel gegen Entgelt“). Falls ja, ist der Probe-Server ein Hostingdienst, aber keine Online-Plattform. Vorsorglich, weil es kaum Aufwand ist:
  - eine Kontaktstelle nach Art. 11 und 12 DSA ins Impressum, mit E-Mail und den Sprachen Deutsch und Englisch,
  - ein Meldeweg für rechtswidrige Inhalte nach Art. 16 DSA,
  - bei jeder Sperrung eine kurze Begründung an die betroffene Person (Art. 17 DSA).
- **Haftung für Inhalte der Testpersonen: grün.** § 7 DDG wendet das Hosting-Privileg auch ohne Entgelt an. Nach Art. 6 DSA haftet der Betreiber nicht, solange er keine Kenntnis hat. Nach einer Meldung muss er zügig sperren.
- **Nutzungsregeln (etwa eine halbe Seite, beim Einlösen bestätigen).** Inhalt:
  - nur zum Testen, Einladung nicht übertragbar
  - keine rechtswidrigen Inhalte und keine sensiblen Daten Dritter
  - das Konto endet nach 7 bzw. 14 Tagen, vorher Hinweis mit Export-Möglichkeit, danach Löschung
  - kein Anspruch auf Verfügbarkeit
  - Haftung nur für Vorsatz und grobe Fahrlässigkeit, unberührt bleiben Leben, Körper, Gesundheit und das Produkthaftungsgesetz. Ein pauschales „keine Haftung“ wäre nach § 309 Nr. 7 BGB unwirksam.
- **Cookies: grün.** Nur notwendige Sitzungs-Cookies, § 25 Abs. 2 Nr. 2 TDDDG. Ein Satz im Datenschutzhinweis genügt, kein Cookie-Banner nötig.
- **AGPL Abschnitt 13.** Auf der Anmeldeseite einen Link „Quellcode“ zur laufenden Version setzen.
- **Offen:**
  - Gilt der DSA für einen unentgeltlichen Privatdienst?
  - Ist der Vertrag rechtlich eine Leihe (Haftungsmilderung)?
  - Welche Aufsichtsbehörde ist zuständig? Vermutlich der LfDI Rheinland-Pfalz.
  - Muss ein Verzeichnis der Verarbeitungstätigkeiten geführt werden? Empfohlen: eine Seite.
  - Werden gemeinsame Tresore unter Testpersonen erlaubt, muss neu geprüft werden.

## Teil 2: Texterkennung über Claude im Agenten-Cockpit

**Ampel: gelb mit Abo, grün mit eigenem API-Schlüssel.**

- **Erlaubt, mit Bedingungen.** Wortlaut auf code.claude.com, Legal and compliance, gegengeprüft: Drittanbieter dürfen kein Claude-Login in eigene Apps einbauen und keine Anfragen über Abo-Zugänge ihrer Nutzer leiten. Sie dürfen keine Zugangsdaten oder Sitzungstoken sammeln, speichern oder vermitteln. Ausdrücklich erlaubt bleibt aber, dass sich „an end user [signs] in to the unmodified Claude Code binary with their own Claude subscription“.
  - backsAIde darf also nur das unveränderte Claude Code starten, und die Person meldet sich selbst darin an. backsAIde fasst keine Zugangsdaten an.
- **Unschärfe 1: Automatisierung mit Abo.** Die Consumer Terms (gültig ab 08.10.2025, Abschnitt 3) verbieten automatisierten Zugriff, außer über einen API-Schlüssel oder „where we otherwise explicitly permit it“. Der Support-Artikel 15036540 nennt `claude -p` mit Abo ausdrücklich als Nutzung, die aufs Abo-Kontingent zählt. Das spricht für eine erlaubte Nutzung, ein wörtliches „auch automatisch ausgelöst“ fehlt aber. Dazu gilt: Die Abo-Grenzen setzen „ordinary, individual usage“ voraus (gegengeprüft).
- **Unschärfe 2: Commercial Terms.** Laut derselben Seite braucht es die Commercial Terms, wenn ein Produkt Claude Code vorinstalliert oder betreibt. Ob ein kostenloses, selbst gehostetes AGPL-Programm darunterfällt, ist offen. Abmildern lässt sich das, wenn backsAIde Claude Code nicht mitliefert und die Person es selbst installiert, wie heute schon im Cockpit.
- **Die Regeln haben sich 2026 mehrfach geändert** (Sperre für Drittanbieter-Agenten im April, Kurswechsel im Mai und Juni). Vor jedem Release mit dieser Funktion die Seite „Legal and compliance“ und den Artikel 15036540 neu prüfen.
- **Datenschutz.**
  - Rein private Nutzung fällt unter die Haushaltsausnahme. Wer die Funktion beruflich nutzt, ist selbst verantwortlich und sollte dann einen API-Schlüssel nehmen: Dafür gelten die Commercial Terms mit Data Processing Addendum, und Anthropic trainiert nicht mit diesen Daten.
  - Beim Abo gilt: Mit der Einstellung „Modelle verbessern“ speichert Anthropic die Daten bis zu 5 Jahre und darf sie zum Training nutzen, ohne diese Einstellung 30 Tage.
  - Claude Code legt lokal Protokolle unter `~/.claude/projects/` ab, standardmäßig 30 Tage lang. Darin steht auch der erkannte Text.
- **KI-Verordnung, Art. 50: praktisch kein Handlungsbedarf.** Für die Person ist offensichtlich, dass Claude arbeitet, und bloßes Abschreiben verändert den Sinn nicht. Freiwillig empfohlen: ein Vermerk „von Claude aus Foto erkannt“ an der Notiz.
- **Vorgaben für den Bau:**
  1. Ab Werk aus. Die Person schaltet die Funktion selbst ein und bestätigt dabei den Hinweis.
  2. Nur das unveränderte, selbst installierte und selbst angemeldete Claude Code. Nie Tokens oder Zugangsdaten anfassen (Backend-Pflicht bleibt bestehen).
  3. Eigener API-Schlüssel als empfohlene Variante. Er liegt nur verschlüsselt auf dem Server. Beim Abo der Hinweis „nur für dich persönlich, gewöhnlicher Umfang“.
  4. Jede Person nur mit ihrem eigenen Login und ihren eigenen Fotos. Kein gemeinsamer Zugang über mehrere Konten.
  5. Bremse: höchstens N Fotos pro Stunde.
  6. Im Funktionsnamen kein „Claude Code“-Logo und kein Markenname, nur der Hinweis „läuft mit Claude Code“.
  7. Hinweistext zu Fotos mit Daten anderer Menschen, zur Speicherdauer bei Anthropic und ein Link zu den Datenschutz-Einstellungen.
- **Offen:** Fragen an Anthropic, ob kostenlose, selbst gehostete Programme, die Claude Code starten, die Commercial Terms brauchen. Wörtlich nicht belegt ist, dass es im Consumer-Abo keinen Auftragsverarbeitungsvertrag gibt.

## Quellen (abgerufen am 08.12.2026)

- § 5 DDG: https://www.gesetze-im-internet.de/ddg/__5.html (Wortlaut gegengeprüft); § 7 DDG: https://www.gesetze-im-internet.de/ddg/__7.html
- § 18 MStV: https://www.gesetze-bayern.de/Content/Document/MStV-18; Leitfaden der Medienanstalten zur Impressumspflicht (Oktober 2026): https://www.lfk.de/fileadmin/PDFs/Dokumente_und_Rechtsgrundlagen/Leitfaeden/Leitfaden_Impressumspflicht_im_Internet_die_medienanstalten_Stand_Oktober_2026.pdf
- DSGVO: https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:32016R0679; Erwägungsgrund 18: https://dsgvo-gesetz.de/erwaegungsgruende/nr-18/
- DSA: https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:32022R2065
- § 25 TDDDG: https://www.gesetze-im-internet.de/ttdsg/__25.html; BGB §§ 309, 521, 599 auf gesetze-im-internet.de
- Hetzner Datenschutz-FAQ: https://docs.hetzner.com/de/general/general-terms-and-conditions/data-privacy-faq
- Anthropic: https://code.claude.com/docs/en/legal-and-compliance (gegengeprüft), https://www.anthropic.com/legal/consumer-terms, https://www.anthropic.com/legal/aup, https://www.anthropic.com/legal/commercial-terms, https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan, https://code.claude.com/docs/en/data-usage
- KI-Verordnung Art. 50 (nicht amtliche Fassung): https://artificialintelligenceact.eu/article/50/
