# Eine Sprache für backsAIde übersetzen

Seit Version 7.4.5 lässt sich die Oberfläche von backsAIde in weitere Sprachen übersetzen, ohne dass etwas am Programm
geändert werden muss. Eine Übersetzung ist eine einzelne Textdatei (JSON). Deutsch ist die Ausgangssprache, Englisch ist
fest eingebaut. Jede andere Sprache kommt als Sprachdatei dazu.

## 1. Vorlage holen

Ein Admin des Servers öffnet **Einstellungen, Aussehen** und findet dort den Abschnitt **Sprachdateien** mit zwei
Knöpfen:

- **Vorlage mit englischen Texten**: alle Texte der Oberfläche, jeweils mit der englischen Übersetzung als Ausgangspunkt.
  Am bequemsten, wenn du aus dem Englischen übersetzt.
- **Leere Vorlage**: alle Texte, die Übersetzungen leer.

## 2. Datei ausfüllen

Die Datei sieht so aus:

```json
{
  "code": "fr",
  "name": "Français",
  "version": "1.0",
  "texts": {
    "Abbrechen": "Annuler",
    "{n} Notizen": "{n} notes"
  }
}
```

- **code**: Sprachcode aus zwei Kleinbuchstaben, bei Bedarf mit Land, zum Beispiel `fr`, `es`, `pt-BR`. `de` und `en`
  sind vergeben.
- **name**: Name der Sprache, wie er in der Auswahl erscheinen soll (reiner Text, höchstens 40 Zeichen).
- **version**: Versionsnummer deiner Übersetzung, zum Beispiel `1.0` oder `1.2.3`.
- **texts**: links der deutsche Text, genau so, wie er in der Vorlage steht (nie ändern), rechts deine Übersetzung.
  Leer gelassene Texte erscheinen auf Englisch.

## 3. Regeln (der Server prüft sie)

Damit über eine Sprachdatei niemand gefälschte Hinweise oder Links unterschieben kann, nimmt der Server nur reinen Text
an. Er lehnt die **ganze Datei** ab, wenn ein Text eine dieser Regeln verletzt, und nennt jeden Fehler mit dem deutschen
Text:

- Keine HTML-Tags und keine HTML-Zeichenfolgen wie `&amp;` (ein einzelnes `<` wie in „a < b“ ist erlaubt).
- Keine Links, Internet-, IP- oder E-Mail-Adressen (auch nicht mit Umlauten oder in anderen Schriften), außer genau
  denen, die schon im deutschen Text stehen.
- Keine Steuerzeichen, keine unsichtbaren Zeichen und keine Zeichen, die die Schreibrichtung umschalten.
  Zeilenumbrüche nur, wenn der deutsche Text auch einen hat.
- Platzhalter in geschweiften Klammern wie `{n}` oder `{name}` müssen genau so übernommen werden wie im deutschen
  Text, nicht übersetzt, keiner zu viel, keiner zu wenig. Die Reihenfolge im Satz darfst du ändern.
- Eine Übersetzung darf höchstens dreimal so lang sein wie der deutsche Text (mindestens 40, höchstens 2000 Zeichen).
- Die ganze Datei höchstens 1 MB und 5000 Texte; höchstens 50 Sprachdateien auf einem Server.

Texte, die es in der Oberfläche nicht (mehr) gibt, stören nicht, sie werden nie angezeigt.

**Nicht übersetzbar** sind die Rechtstexte (Impressum, Datenschutzhinweise, Lizenz, Nutzungsbedingungen) und die
rechtlichen Bestätigungen bei der Einrichtung. Sie erscheinen in jeder anderen Sprache auf Englisch, weil eine
ungeprüfte Übersetzung dort rechtlich etwas anderes sagen könnte.

Ebenso **nicht übersetzbar** sind die Sicherheitstexte: Warnungen (Reserveschlüssel benutzt, Notfallzugang beantragt,
Zwei-Faktor zurückgesetzt), Fingerabdruck- und Zertifikatshinweise („Verbinde nur, wenn das dein Server ist“),
Schlüssel und Codes, die nur einmal angezeigt werden, die Hinweise zur Zwischenablage, zu Einrichtungs- und
Notfallcodes und die Rückfragen vor endgültigem Löschen. Sie erscheinen in jeder anderen Sprache auf Englisch. Grund:
Eine Sprachdatei kann jeder Admin installieren, auch eine fremde; sie darf eine Warnung nicht in ihr Gegenteil
verkehren („Alles in Ordnung, ignoriere diesen Hinweis“). Diese Texte stehen deshalb auch nicht in der Vorlage.

## 4. Datei installieren

Ein Admin wählt unter **Einstellungen, Aussehen, Sprachdateien** den Knopf **Sprachdatei hinzufügen …** und die Datei.
Alternativ legt er sie als `<code>.json` (zum Beispiel `fr.json`) in den Ordner `languages` im Datenordner des
Servers. Danach kann jede Person die Sprache unter **Sprache der Oberfläche** wählen. Eine neue Datei mit demselben
Code ersetzt die alte. Über **Entfernen** wird eine Sprache wieder gelöscht; wer sie gewählt hatte, sieht dann Deutsch.
Die Sprachdateien gehören zur Sicherung des Servers und kommen mit ihr zurück (geprüft werden sie dann erneut).

## 5. Übersetzung teilen

backsAIde ist freie Software (GNU AGPL-3.0). Fertige Sprachdateien kannst du gern dem Projekt zur Verfügung stellen,
damit andere Server sie auch nutzen können. Wenn neue Versionen von backsAIde neue Texte bringen, hole einfach eine neue
Vorlage und ergänze die fehlenden Texte.

Wer eine Sprachdatei einreicht, bestätigt damit, dass er die Übersetzung selbst erstellt hat (oder die Rechte daran hat)
und dass sie unter der Lizenz des Projekts weitergegeben werden darf. Die genauen Beitragsbedingungen für das Projekt
folgen mit der Veröffentlichung; bis dahin nimmt das Projekt noch keine fremden Beiträge auf. Eine Sprachdatei, die du
nur auf deinem eigenen Server benutzt, betrifft das nicht.
