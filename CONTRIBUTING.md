# Mitmachen bei backsAIde

Danke, dass du backsAIde verbessern willst. Beiträge sind willkommen: Fehlerberichte, Verbesserungsvorschläge, Übersetzungen, Dokumentation und Code. Es gibt kein Support-Versprechen und keine Zusage, dass ein Beitrag übernommen wird; Updates erscheinen freiwillig, ohne Zusage.

*English summary: Contributions are welcome. Every commit must carry a `Signed-off-by` line (Developer Certificate of Origin 1.1, text below). Write code, comments and commit messages in English, use Conventional Commits, and never copy code from other projects (clean room, public specifications only, in particular no Obsidian code). Contributions are licensed under the AGPL-3.0-or-later. Report security issues privately, see `SECURITY.md`.*

## Lizenz deiner Beiträge

backsAIde steht unter der GNU Affero General Public License, Version 3 oder (nach Wahl) jeder späteren Version (AGPL-3.0-or-later, Datei `LICENSE.txt`). Wer einen Beitrag einreicht, gibt ihn unter derselben Lizenz frei. Eine Rechteübertragung (CLA) verlangen wir nicht; stattdessen bestätigst du mit dem Developer Certificate of Origin, dass du den Beitrag einreichen darfst.

## Developer Certificate of Origin (DCO)

Jeder Commit braucht am Ende eine Zeile

```
Signed-off-by: Vorname Nachname <adresse@example.org>
```

Am einfachsten mit `git commit -s`. Mit dieser Zeile bestätigst du den folgenden Text. Er ist unverändert von https://developercertificate.org/ übernommen und gilt im englischen Original:

```
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.


Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

Datenschutz-Hinweis: Name und E-Mail-Adresse in der `Signed-off-by`-Zeile und im Commit werden mit dem Projekt dauerhaft veröffentlicht (Buchstabe d oben). Nimm eine Adresse, die öffentlich sein darf, zum Beispiel die `noreply`-Adresse deines GitHub-Kontos. Eine nachträgliche Löschung aus der Git-Historie ist praktisch nicht möglich.

## Reinraum (clean room)

- Kein Code aus anderen Projekten, auch nicht in Teilen, auch nicht „nur als Vorlage“. Insbesondere **kein Code, kein CSS, keine Icons und keine Texte von Obsidian** oder Obsidian-Plugins. Obsidian ist nicht quelloffen; sieh dir seinen Programmcode nicht an, wenn du an backsAIde mitarbeitest.
- Erlaubt sind öffentliche Spezifikationen und Beschreibungen: Hilfeseiten, Dateiformat-Beschreibungen (zum Beispiel JSON Canvas, CommonMark, GitHub Flavored Markdown), RFCs und Normen. Nenne die Quelle im Pull Request.
- Fremde Bibliotheken nur mit einer Lizenz, die mit der AGPL-3.0 vereinbar ist (zum Beispiel MIT, ISC, BSD, Apache-2.0, MPL-2.0). Eine neue Abhängigkeit braucht einen Eintrag in `LIZENZEN.md`.
- Testdaten nur selbst erstellt oder aus Quellen mit freier Lizenz, mit Herkunft und Lizenz daneben. Keine echten persönlichen Daten.

## Code und Commits

- Code, Kommentare und Commit-Nachrichten auf **Englisch**. Texte der Oberfläche und der deutschen Dokumentation auf Deutsch, mit richtigen Umlauten.
- TypeScript, strikt, ohne `any`.
- Commit-Nachrichten nach Conventional Commits: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`.
- Vor dem Pull Request: `npm run check` (Typprüfung, Lint und Tests) muss grün sein. Neue Funktionen bringen Tests mit.
- Keine Geheimnisse ins Repository: keine Schlüssel, Passwörter, Tokens, Zertifikate mit privatem Schlüssel und keine `.env`-Dateien.
- Persönliche oder vertrauliche Daten (Zugangsschlüssel, Zwei-Faktor-Daten, Notizinhalte) gehören ins Backend und werden nie im Browser gespeichert.

## Sicherheitslücken

Bitte nicht als öffentliches Issue melden, sondern vertraulich per E-Mail an sicherheit@backsaide.de, siehe `SECURITY.md`.
