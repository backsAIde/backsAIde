# -*- coding: utf-8 -*-
"""User part A of the backsAIde 8.2 handbook (German): working with notes.
Each chapter function takes the platform code pf ('PI', 'LX', 'MAC', 'MS'); the content is the same everywhere.
UI wording checked against packages/ui/src (8.2.2)."""

from inhalt import p, h2, h3, tipp, achtung, wichtig, merke, ul, schritte, code, k, bild, checkliste  # noqa: F401


def kap_oberflaeche(pf):
    s = p('Nach der Anmeldung siehst du den <b>Arbeitsbereich</b>. Er ist ähnlich aufgebaut wie das Notizprogramm Obsidian: links die Ordner, in der Mitte deine Notiz, rechts Hilfen zur Notiz. Alles, was du hier siehst, liegt auf deinem eigenen Server.')
    s += bild('v8-arbeitsbereich', 'Der Arbeitsbereich: links Werkzeugleiste und Dateibaum, in der Mitte die offene Notiz, rechts die Leiste mit den Links.')
    s += h2('Die Teile auf einen Blick')
    s += ul(
        '<b>Oben links: „Menü“.</b> Dort findest du Notizen, Übersicht, Vernetzung, Papierkorb, Skills, Schlüssel, Verwaltung (nur für Admins und Besitzer geteilter Tresore), „Über backsAIde und Export“ und die Einstellungen. Daneben stehen das Logo und dein Tresor; hast du mehrere Tresore, wählst du ihn dort aus der Liste. Diese Kopfzeile ist auf jeder Seite gleich, rechts darin bringt dich „Notizen“ zurück zu deinen Notizen.',
        '<b>Unter der Kopfzeile: Hinweise.</b> Dort steht höchstens ein Hinweis, Warnungen erscheinen immer. Weitere Hinweise warten hinter der <b>Glocke</b> rechts in der Kopfzeile, eine orange Zahl zeigt, wie viele es sind. „Später“ blendet einen Hinweis auf allen deinen Geräten aus, bis sich sein Inhalt ändert.',
        '<b>Ganz links: die Werkzeugleiste.</b> Eine schmale Spalte mit Symbolen für häufige Dinge.',
        '<b>Linke Seitenleiste:</b> der Dateibaum und weitere Reiter.',
        '<b>Mitte:</b> die offenen Notizen als Reiter (Tabs), wie im Browser.',
        '<b>Rechte Seitenleiste:</b> Links, Gliederung und Kalender zur offenen Notiz.',
        '<b>Oben rechts: „Agent“.</b> Dieser Knopf erscheint nur, wenn das Agenten-Cockpit eingeschaltet ist. Er öffnet Claude im Cockpit (eigenes Kapitel).',
    )
    s += h2('Die Werkzeugleiste ganz links')
    s += p('Fährst du mit der Maus über ein Symbol, steht dort, was es tut. Der Pfeil am Ende der Leiste („Beschriftung zeigen“) schreibt die Namen dauerhaft neben die Symbole. Ab Werk sind das unter anderem: Schnellwechsler (Lupe), Graph, Lokaler Graph, Zufällige Notiz, Startseite, Lesezeichen, Zuletzt geöffnet, Arbeitsbereiche, Befehle, Tagesnotiz von heute, Kalender, Schnell erfassen (Stift) und Vorlesen (Lautsprecher). Mit der rechten Maustaste auf die Leiste öffnest du „Werkzeugleiste anpassen“ und blendest Symbole aus oder ein.')
    s += bild('v8-seitenleiste', 'Die Werkzeugleiste ganz links.', 30)
    s += h2('Die linke Seitenleiste')
    s += p('Oben in der linken Leiste stehen sechs Reiter:')
    s += ul(
        '<b>Dateien:</b> alle Ordner und Notizen als Baum, wie im Windows-Explorer.',
        '<b>Suche:</b> in allen Notizen suchen (Kapitel „Finden und Überblick“).',
        '<b>Tags:</b> alle Schlagwörter mit der Zahl der Notizen.',
        '<b>Lesezeichen:</b> Notizen und Suchen, die du dir gemerkt hast.',
        '<b>Zuletzt:</b> die zuletzt geöffneten Notizen.',
        '<b>Aufgaben:</b> alle offenen Aufgaben (Kontrollkästchen) aus allen Notizen.',
    )
    s += h2('Reiter für offene Notizen')
    s += p('Jede Notiz öffnet sich in einem eigenen Reiter. Mit dem × schließt du ihn. Über die drei Punkte (⋯) oben an der Reiterleiste kannst du die Ansicht <b>rechts oder unten teilen</b> und so zwei Notizen nebeneinander sehen. Einen wichtigen Reiter kannst du dort auch <b>anheften</b>, dann bleibt er offen. Mit den Pfeilen ← und → blätterst du wie im Browser zurück und vor. Der Knopf „Vollbild“ (zwei Pfeile nach außen) zeigt nur den Schreibbereich und blendet alles andere aus.')
    s += h2('Die rechte Seitenleiste')
    s += ul(
        '<b>Links:</b> welche Notizen auf die offene Notiz verweisen (Rückverweise). Darunter stehen „Unverlinkte Erwähnungen“: Notizen, die den Namen nur als Text enthalten. Mit „Verlinken“ machst du daraus einen echten Link.',
        '<b>Ausgehend:</b> worauf die offene Notiz selbst verweist.',
        '<b>Gliederung:</b> alle Überschriften der Notiz. Ein Klick springt dorthin.',
        '<b>Kalender:</b> ein Monatskalender für Tagesnotizen.',
        'In geteilten Tresoren kommt noch der <b>Chat</b> dazu (Kapitel „Gemeinsam arbeiten“).',
    )
    s += p('Beide Seitenleisten blendest du mit den Knöpfen „Linke Seitenleiste“ (ganz links) und „Rechte Seitenleiste“ (ganz rechts) in der Reiterleiste aus und ein. Die Breite änderst du, indem du den Rand mit der Maus ziehst.')
    s += h2('Schnellwechsler und Befehle')
    s += p('Zwei Fenster bringen dich ans Ziel, ohne dass du lange mit der Maus suchen musst:')
    s += ul(
        '<b>Schnellwechsler</b> mit ' + k('Strg+O') + ': Tippe ein paar Buchstaben eines Notiznamens und drücke Enter. Gibt es die Notiz noch nicht, legt Enter sie neu an. Mit Strg+Enter öffnet sie sich in einem neuen Reiter.',
        '<b>Befehle</b> mit ' + k('Strg+P') + ': eine Liste aller Befehle mit Suchfeld. Tippe zum Beispiel „Papierkorb“ oder „Tagesnotiz“. Wenn du nicht weißt, wo etwas ist, findest du es hier.',
    )
    s += '<div class="nebeneinander">' + bild('v8-schnellwechsler', 'Der Schnellwechsler (Strg+O).', 48) + bild('v8-befehle', 'Die Befehle (Strg+P).', 48) + '</div>'
    s += h2('Die wichtigsten Tasten')
    s += p('Am Mac nimmst du statt Strg die Taste ⌘ (Cmd).')
    s += ul(
        k('Strg+O') + ' Notiz öffnen (Schnellwechsler), ' + k('Strg+P') + ' Befehle',
        k('Alt+N') + ' neue Notiz, ' + k('Alt+W') + ' Reiter schließen',
        k('Strg+E') + ' zwischen Lesen und Bearbeiten wechseln, ' + k('Strg+Umschalt+E') + ' Quelltext',
        k('Strg+Umschalt+F') + ' in allen Notizen suchen',
        k('F2') + ' Notiz oder Ordner umbenennen',
        k('Alt+←') + ' und ' + k('Alt+→') + ' zurück und vor',
        k('Strg+Umschalt+L') + ' und ' + k('Strg+Umschalt+R') + ' linke und rechte Seitenleiste',
        k('Strg+,') + ' Einstellungen',
    )
    s += p('Die Reiter der Einstellungen und der Verwaltung stehen auf einem breiten Bildschirm als Liste links, auf einem schmaleren oben; am Handy wählst du sie aus einer Auswahlliste.')
    s += p('Alle Kürzel änderst du unter Menü, Einstellungen, Reiter „Tastenkürzel“. Strg+N, Strg+T und Strg+W belegt schon der Browser, deshalb nutzt backsAIde dafür Alt.')
    s += tipp('Fehlt dir ein Knopf oder Reiter, der hier beschrieben ist? Dann ist vielleicht das passende Modul ausgeschaltet. Unter Menü, Einstellungen, Reiter „Module“ schaltest du es wieder ein. Dabei geht nie etwas verloren.')
    return s


def kap_schreiben(pf):
    s = p('Eine Notiz ist ein Text mit einem Namen. Sie liegt in einem Ordner oder auf der obersten Ebene. Du schreibst ganz normal, backsAIde speichert von selbst. Oben in der Notiz siehst du „Gespeichert“, sobald alles auf dem Server ist.')
    s += h2('Neue Notiz anlegen')
    s += schritte(
        'Wähle links im Dateibaum den Ordner, in den die Notiz soll (oder keinen, dann landet sie auf der obersten Ebene).',
        'Klicke oben im Dateibaum auf das <b>Plus</b> („Neue Notiz“) oder drücke ' + k('Alt+N') + '.',
        'Gib einen Namen ein, zum Beispiel ' + k('Einkauf') + ', und klicke auf „Anlegen“. Mit Schrägstrich legst du gleich einen Unterordner mit an, zum Beispiel ' + k('Küche/Einkauf') + '.',
    )
    s += p('Noch schneller geht es mit dem Schnellwechsler (' + k('Strg+O') + '): Namen tippen, Enter.')
    s += h2('Drei Ansichten: Bearbeiten, Quelltext, Lesen')
    s += p('Oben rechts in jeder Notiz stehen drei Knöpfe:')
    s += ul(
        '<b>Bearbeiten</b> (Live-Vorschau): Du schreibst, und die Formatierung erscheint gleich. Eine Überschrift sieht sofort wie eine Überschrift aus. Für die meisten ist das die beste Ansicht.',
        '<b>Quelltext:</b> Du siehst alle Zeichen, auch die Formatierungszeichen und die Eigenschaften. Gut zum Prüfen.',
        '<b>Lesen:</b> nur lesen, nichts aus Versehen ändern. Links und Aufgaben lassen sich anklicken.',
    )
    s += '<div class="nebeneinander">' + bild('v8-notiz-bearbeiten', 'Beim Bearbeiten (Live-Vorschau).', 48) + bild('v8-notiz-lesen', 'Dieselbe Notiz in der Leseansicht.', 48) + '</div>'
    s += p('Mit welcher Ansicht sich Notizen öffnen, legst du unter Menü, Einstellungen, Reiter „Tresor“ fest („Ansicht beim Öffnen einer Notiz“).')
    s += h2('Formatieren mit Markdown')
    s += p('backsAIde speichert Notizen im Format <b>Markdown</b>. Das sind ein paar einfache Zeichen im Text. Die Datei bleibt dadurch lesbar, auch in jedem anderen Programm.')
    s += ul(
        k('# Überschrift') + ' große Überschrift, ' + k('## Unterüberschrift') + ' kleinere',
        k('**fett**') + ' für <b>fett</b>, ' + k('*kursiv*') + ' für <i>kursiv</i>',
        k('- Punkt') + ' für eine Liste, ' + k('1. Punkt') + ' für eine nummerierte Liste',
        k('- [ ] Aufgabe') + ' für ein Kontrollkästchen. Ein Klick hakt es ab, dann steht dort ' + k('- [x]') + '.',
        k('#Tag') + ' für ein Schlagwort, zum Beispiel ' + k('#rezept'),
        k('> Text') + ' für ein Zitat',
    )
    s += p('Auf dem Handy erscheint beim Bearbeiten über der Tastatur eine Leiste mit Knöpfen für Fett, Kursiv, Überschrift, Liste, Aufgabe, Link und Tag.')
    s += h2('Notizen verknüpfen')
    s += p('Das Besondere an backsAIde sind Links zwischen Notizen. Tippe zwei eckige Klammern ' + k('[[') + ', dann schlägt backsAIde passende Notizen vor. So entsteht zum Beispiel ' + k('[[Einkauf]]') + '.')
    s += ul(
        k('[[Einkauf|meine Liste]]') + ' zeigt den Text „meine Liste“ an und führt zur Notiz „Einkauf“.',
        k('[[Einkauf#Obst]]') + ' springt direkt zur Überschrift „Obst“.',
        k('![[Einkauf]]') + ' zeigt die ganze andere Notiz an dieser Stelle an (einbetten).',
        'Ein Link auf eine Notiz, die es noch nicht gibt, ist erlaubt. Mit einem Klick darauf legst du sie an.',
        'Benennst du eine Notiz um, passt backsAIde alle Links in anderen Notizen von selbst an.',
    )
    s += h2('Eigenschaften')
    s += p('Ganz oben in einer Notiz können <b>Eigenschaften</b> stehen, zum Beispiel ein Datum, ein Status oder Tags. Sie erscheinen als kleine Tabelle über dem Text; am Handy ist sie zugeklappt, ein Tipp auf „Eigenschaften“ öffnet sie. Über die drei Punkte (⋯) der Notiz wählst du „Eigenschaft hinzufügen“, gibst einen Namen ein und dann den Wert. Mit dem × entfernst du eine Eigenschaft wieder.')
    s += bild('v8-eigenschaften', 'Eigenschaften einer Notiz.', 80)
    s += p('Im Quelltext stehen die Eigenschaften zwischen zwei Zeilen mit ' + k('---') + '. Das ist dasselbe Format wie bei Obsidian. Eigenschaften brauchst du später für Abfragen und Ansichten (Kapitel „Finden und Überblick“).')
    s += h2('Vorlagen')
    s += p('Schreibst du oft ähnliche Notizen (Besprechung, Rezept, Rechnung), lohnt sich eine Vorlage.')
    s += schritte(
        'Lege einen Ordner an, zum Beispiel ' + k('Vorlagen') + ', und schreibe darin eine Notiz als Muster.',
        'Unter Menü, Einstellungen, Reiter „Vorlagen“ trägst du diesen Ordner als <b>Vorlagenordner</b> ein.',
        'In den Befehlen (' + k('Strg+P') + ') wählst du „Vorlagen: Vorlage einfügen“ oder „Vorlagen: Neue Notiz aus Vorlage“.',
    )
    s += p('In einer Vorlage kannst du Platzhalter verwenden: ' + k('{{title}}') + ' wird zum Namen der Notiz, ' + k('{{date}}') + ' zum heutigen Datum, ' + k('{{time}}') + ' zur Uhrzeit.')
    s += h2('Bilder und Dateien anhängen')
    s += p('Ziehe ein Bild oder eine Datei einfach in die Notiz, während du sie bearbeitest, oder füge ein kopiertes Bild mit ' + k('Strg+V') + ' ein. backsAIde legt die Datei verschlüsselt auf dem Server ab. Bilder (PNG, JPEG, GIF, WebP) siehst du in der Notiz. Andere Dateien (PDF, Word und so weiter) erscheinen als Link zum Herunterladen.')
    s += ul(
        'Eine Datei darf bis zu 50 MB groß sein.',
        'Fotos können den Ort enthalten, an dem sie aufgenommen wurden. backsAIde verändert die Bilder nicht. Willst du das nicht, entferne die Ortsangabe vorher am Handy oder PC.',
        'In der Android-App lädst du Bilder über „Teilen“ hoch (Kapitel „Handy-App“), dafür braucht das Handy eine Verbindung zum Server.',
    )
    s += h2('Ordner')
    s += p('Einen neuen Ordner legst du oben im Dateibaum mit dem <b>Ordner-Symbol</b> („Neuer Ordner“) an. Ein Ordner bleibt, sobald die erste Notiz darin liegt. Ein leerer Ordner ohne Notiz verschwindet wieder.')
    s += h3('Notiz verschieben')
    s += p('Ziehe eine Notiz im Dateibaum mit der Maus auf einen anderen Ordner. Oder wähle die Notiz und drücke ' + k('F2') + ' (in der Notiz geht es auch über ⋯, „Umbenennen oder verschieben“). Mit Schrägstrich gibst du den neuen Ordner an, zum Beispiel ' + k('Archiv/Einkauf') + '. backsAIde passt Links in anderen Notizen von selbst an.')
    s += h3('Ganzen Ordner umbenennen oder verschieben')
    s += schritte(
        'Klicke im Dateibaum auf den Ordner.',
        'Drücke ' + k('F2') + ' oder klicke oben im Dateibaum auf den <b>Stift</b> („Ordner umbenennen oder verschieben“).',
        'Gib den neuen Namen ein. Mit Schrägstrich verschiebst du den Ordner in einen anderen, zum Beispiel ' + k('Archiv/2026') + '. Dann „Umbenennen“.',
    )
    s += '<div class="nebeneinander">' + bild('v8-dateibaum', 'Dateibaum mit gewähltem Ordner und Stift-Knopf.', 40) + bild('v8-ordner-umbenennen', 'Der Dialog „Ordner umbenennen oder verschieben“.', 56) + '</div>'
    s += p('Alle Notizen im Ordner gehen mit, und auch die <b>Rechte</b> des Ordners (wer ihn sehen oder ändern darf) wandern mit. Rechte, die du am neuen Ort selbst nicht vergeben dürftest, werden dort begrenzt. Eine einzelne verschobene Notiz bekommt die Rechte ihres neuen Ordners. Zum Umbenennen eines Ordners brauchst du eine Verbindung zum Server. Bist du gerade offline, erledige es, sobald die Verbindung wieder da ist.')
    s += h2('Versionen: frühere Stände zurückholen')
    s += p('backsAIde merkt sich frühere Fassungen jeder Notiz. Hast du aus Versehen etwas gelöscht oder überschrieben:')
    s += schritte(
        'Klicke in der Notiz auf die drei Punkte ⋯ und dann auf <b>„Versionen“</b>.',
        'Wähle eine frühere Version. „Änderungen zeigen“ zeigt dir, was seitdem anders ist.',
        'Mit <b>„Wiederherstellen“</b> holst du diesen Stand zurück. Der jetzige Stand bleibt als Version erhalten, du verlierst also nichts.',
    )
    s += bild('v8-versionen', 'Frühere Versionen einer Notiz.', 80)
    s += h2('Löschen und Papierkorb')
    s += p('Über ⋯, <b>„In den Papierkorb“</b> löschst du eine Notiz. Sie ist damit nicht weg: Unter Menü, Papierkorb findest du alle gelöschten Notizen und holst sie mit <b>„Wiederherstellen“</b> zurück. „Endgültig löschen“ entfernt eine Notiz mit allen Versionen; das lässt sich nicht rückgängig machen. In Sicherungsdateien steckt sie trotzdem noch, bis diese gelöscht werden.')
    s += bild('v8-papierkorb', 'Der Papierkorb.', 80)
    return s


def kap_finden(pf):
    s = p('Je mehr Notizen du hast, desto wichtiger wird das Finden. backsAIde bietet dafür mehrere Wege, von der einfachen Suche bis zur Tabelle über alle Notizen.')
    s += h2('Suchen')
    s += p('Klicke links auf den Reiter <b>„Suche“</b> oder drücke ' + k('Strg+Umschalt+F') + '. Tippe einfach Wörter ein, die Treffer erscheinen sofort, mit Ordner und der passenden Textstelle.')
    s += bild('v8-suche', 'Der Reiter „Suche“ mit Treffern.', 80)
    s += p('Für genauere Suchen gibt es kleine Zusätze:')
    s += ul(
        k('tag:#rezept') + ' nur Notizen mit diesem Tag',
        k('file:Einkauf') + ' nur im Namen der Notiz suchen',
        k('[status:offen]') + ' nur Notizen, deren Eigenschaft „status“ den Wert „offen“ hat',
        k('"genau so"') + ' in Anführungszeichen sucht genau diese Wortfolge',
        'Der Knopf <b>Aa</b> beachtet Groß- und Kleinschreibung. Mit „Unscharf suchen“ findest du auch Wörter mit Tippfehlern.',
    )
    s += p('Wer sich auskennt, kann mit Schrägstrichen nach einem Muster suchen (regulärer Ausdruck), zum Beispiel ' + k('/[0-9]{5}/') + ' für fünfstellige Zahlen wie Postleitzahlen. Diese Suche läuft auf dem Server und braucht deshalb eine Verbindung; offline funktioniert die normale Suche weiterhin. „Suche erklären“ zeigt dir, wie backsAIde deine Eingabe verstanden hat. Eine Suche, die du oft brauchst, speicherst du mit ☆ als Lesezeichen.')
    s += h2('Tags')
    s += p('Der Reiter <b>„Tags“</b> links zeigt alle Schlagwörter mit der Zahl der Notizen. Ein Klick sucht alle Notizen mit diesem Tag. Tags können Unterebenen haben, zum Beispiel ' + k('#haus/garten') + '. Ein Tag lässt sich dort auch umbenennen; backsAIde ändert ihn dann in allen Notizen, in denen du schreiben darfst.')
    s += h2('Lesezeichen und Zuletzt geöffnet')
    s += ul(
        '<b>Lesezeichen:</b> Über ⋯ in der Notiz oder den Befehl „Lesezeichen setzen“ merkst du dir eine Notiz. Auch Suchen und Überschriften lassen sich merken. Im Reiter „Lesezeichen“ ordnest du sie in Gruppen.',
        '<b>Zuletzt:</b> Dieser Reiter zeigt die Notizen, die du zuletzt offen hattest.',
    )
    s += h2('Graph: deine Notizen als Netz')
    s += p('Der <b>Graph</b> zeigt jede Notiz als Punkt und jeden Link als Linie. So siehst du, was zusammengehört und welche Notizen allein stehen. Du öffnest ihn mit dem Symbol „Graph öffnen“ in der Werkzeugleiste oder über Menü, Vernetzung.')
    s += bild('v8-graph', 'Der Graph: Notizen als Punkte, Links als Linien.')
    s += ul(
        'Ein Klick auf einen Punkt öffnet die Notiz. Mit dem Mausrad zoomst du.',
        'Über das Zahnrad („Graph-Einstellungen“) filterst du, zum Beispiel nur bestimmte Ordner oder Tags, blendest Tags, Anhänge oder Notizen ohne Links ein und aus und färbst Gruppen ein.',
        'Der <b>lokale Graph</b> (Symbol „Lokalen Graph öffnen“, oder in der Notiz ⋯, „Verknüpfte Ansicht: Lokaler Graph“) zeigt nur die offene Notiz und ihre Nachbarn. Er folgt dir, wenn du eine andere Notiz öffnest. Mit „Tiefe“ legst du fest, wie viele Schritte weit er reicht.',
    )
    s += h2('Kalender und Tagesnotiz')
    s += p('Eine <b>Tagesnotiz</b> ist eine Notiz pro Tag, mit dem Datum als Namen. Sie eignet sich für ein Tagebuch, Telefonnotizen oder eine Liste für heute.')
    s += ul(
        'Das Symbol „Tagesnotiz von heute öffnen“ in der Werkzeugleiste öffnet die Tagesnotiz von heute. Gibt es sie noch nicht, legt backsAIde sie an.',
        'Rechts im Reiter <b>„Kalender“</b> siehst du den Monat. Tage mit einer Notiz sind markiert. Ein Klick auf einen Tag öffnet dessen Notiz.',
        'Unter Menü, Einstellungen, Reiter „Vorlagen“ legst du Ordner, Datumsformat und eine Vorlage für Tagesnotizen fest. Dort schaltest du auch Wochennotizen ein, dann führt ein Klick auf die Kalenderwoche zur Wochennotiz.',
    )
    s += bild('v8-kalender', 'Der Kalender rechts mit Tagesnotizen.', 50)
    s += p('Für schnelle Gedanken gibt es <b>„Schnell erfassen“</b> (Stift in der Werkzeugleiste): Text eintippen, und backsAIde hängt ihn unten an die Tagesnotiz von heute an.')
    s += h2('Abfragen und Ansichten')
    s += p('Eine <b>Abfrage</b> sammelt Notizen automatisch an einer Stelle. Schreibe dafür in eine Notiz einen Block wie diesen:')
    s += code('```query\ntag:#rezept\n```')
    s += p('In der Leseansicht steht an dieser Stelle dann die aktuelle Liste aller Notizen mit dem Tag „rezept“. Kommt ein neues Rezept dazu, erscheint es von selbst. In der Abfrage gilt dieselbe Schreibweise wie in der Suche.')
    s += p('Eine <b>Ansicht</b> geht noch weiter: Sie zeigt Notizen als Tabelle, mit ihren Eigenschaften als Spalten, zum Beispiel alle Bücher mit Autor, Jahr und Bewertung. Über die Befehle (' + k('Strg+P') + ') wählst du „Neue Ansicht erstellen“. Es entsteht eine Datei mit der Endung ' + k('.ansicht') + '. Spalten, Filter und Sortierung legst du über „Quelltext bearbeiten“ fest. Neben der Tabelle gibt es auch eine Liste und ein Kanban-Board.')
    s += bild('v8-abfrage', 'Eine Ansicht als Tabelle über mehrere Notizen.')
    s += p('Kommst du von Obsidian: Base-Dateien (' + k('.base') + ') zeigt backsAIde an. Mit „In Ansicht umwandeln“ machst du daraus eine Ansicht, die du in backsAIde weiter bearbeitest.')
    s += h2('Pinnwand')
    s += p('Eine <b>Pinnwand</b> ist eine freie Fläche, auf der du Karten anordnest und mit Pfeilen verbindest, zum Beispiel für eine Ideensammlung, einen Ablaufplan oder ein Projekt. In Obsidian heißt so etwas Leinwand (Canvas).')
    s += schritte(
        'Öffne die Befehle (' + k('Strg+P') + ') und wähle „Neue Pinnwand erstellen“.',
        'Über die Knöpfe der Pinnwand fügst du Karten hinzu: eine Textkarte, eine vorhandene Notiz, ein Bild (Medien), einen ganzen Ordner oder eine Webseite.',
        'Ziehe die Karten an ihren Platz. Vom Rand einer Karte ziehst du eine Verbindung zu einer anderen Karte.',
        'Mehrere Karten markierst du und fasst sie mit „Gruppieren“ zusammen. Die Knöpfe zum Ausrichten bringen sie in eine Reihe.',
    )
    s += bild('v8-pinnwand', 'Eine Pinnwand mit Karten und Verbindungen.')
    s += p('Obsidian-Leinwände (' + k('.canvas') + ') öffnet backsAIde ebenfalls. Wie du eine Pinnwand als Bild oder PDF speicherst, steht im nächsten Kapitel.')
    return s


def kap_import_export(pf):
    s = p('Du kannst Notizen aus anderen Programmen nach backsAIde holen und umgekehrt jederzeit alles mitnehmen. Deine Notizen gehören dir.')
    s += h2('Notizen übernehmen (Import)')
    s += p('backsAIde liest die Exporte dieser Programme: <b>Obsidian, Logseq, Joplin, Evernote, Notion, Google Keep, Roam, Simplenote, Standard Notes, Bear</b> (als Markdown oder TextBundle) sowie gewöhnliche Markdown- und HTML-Dateien. Bilder, PDF und andere Dateien kommen als Anhänge mit.')
    s += schritte(
        'Erstelle im alten Programm einen Export. Einen Ordner (zum Beispiel einen Obsidian-Tresor) packst du vorher als ZIP-Datei.',
        'Öffne in backsAIde Menü, Einstellungen, Reiter <b>„Import“</b>.',
        'Wähle die Datei (ZIP, ENEX, JEX, JSON, HTML oder MD, bis 300 MB).',
        'Klicke zuerst auf <b>„Prüfen (Trockenlauf)“</b>. Dabei wird noch nichts geschrieben. Du bekommst einen Bericht, was übernommen, umgewandelt oder übersprungen würde.',
        'Lies den Bericht. Stimmt alles, klicke auf <b>„Jetzt importieren“</b>.',
        'Am Ende vergleicht backsAIde jede Notiz noch einmal mit der Umwandlung. „Gegenprobe bestanden“ heißt: Alles ist richtig angekommen.',
    )
    s += bild('v8-import', 'Import mit Trockenlauf und Bericht.', 80)
    s += ul(
        'Vorhandene Notizen werden <b>nie überschrieben</b>. Gibt es eine Notiz schon mit anderem Inhalt, kommt die importierte als „Name (Import)“ daneben. Du kannst also ohne Sorge mehrmals importieren.',
        'Deine Originale bleiben unverändert. Behalte sie, bis du alles geprüft hast.',
        'Nicht übernommen werden zum Beispiel Plugin-Einstellungen, Logseq-Whiteboards und Bear-Sicherungen mit Datenbank. Für Bear wählst du dort den Export als Markdown oder TextBundle. Apple Notes und Word-Dateien liest backsAIde nicht; exportiere sie vorher als Markdown oder HTML, zum Beispiel mit einem Export-Werkzeug für Apple Notes oder mit „Speichern unter, Webseite“ in Word.',
        'Mit dem Haken „Änderungsdatum der Quelle in die Notiz schreiben“ bleibt das alte Datum als Eigenschaft erhalten.',
    )
    s += tipp('Ist dein Export größer als 300 MB, teile ihn in mehrere ZIP-Dateien auf (zum Beispiel je Ordner) und importiere sie nacheinander.')
    s += h2('Exportieren')
    s += p('Was du exportierst, ist <b>nicht verschlüsselt</b>. Exportiert wird immer nur, was du lesen darfst.')
    s += h3('Eine Notiz')
    s += p('Klicke in der Notiz auf ⋯, <b>„Exportieren …“</b>. Zur Wahl stehen Markdown (' + k('.md') + '), reiner Text (' + k('.txt') + '), Webseite (' + k('.html') + '), PDF und Word (' + k('.docx') + '). Für PDF öffnet sich der Druckdialog, dort wählst du „Als PDF speichern“.')
    s += h3('Eine Pinnwand oder Ansicht')
    s += ul(
        '<b>Pinnwand:</b> Knopf „Exportieren“ (⇩) der Pinnwand: Bild (PNG), Vektorbild (SVG), PDF, Obsidian-Canvas (' + k('.canvas') + ') oder Markdown-Gliederung.',
        '<b>Ansicht:</b> Knopf „Exportieren“ über der Tabelle: CSV, Excel (' + k('.xlsx') + '), Markdown-Tabelle, JSON, HTML-Tabelle, PDF oder Obsidian-Base (' + k('.base') + '). Exportiert werden die Zeilen, die du gerade siehst (höchstens 5.000).',
    )
    s += h3('Ein Ordner')
    s += p('Wähle den Ordner im Dateibaum und klicke oben auf das <b>Download-Symbol</b> („Ordner exportieren“). Ohne gewählten Ordner exportierst du so den ganzen Tresor. Schneller geht es mit einem Rechtsklick auf den Ordner bei gedrückter Umschalttaste.')
    s += h2('Umzug in ein anderes Programm')
    s += p('Für den ganzen Tresor: Menü, Einstellungen, Reiter „Tresor“, Abschnitt <b>„Umzug in anderes Programm“</b>. Wähle das Ziel und klicke auf „Paket erstellen“.')
    s += bild('v8-export', 'Umzug in ein anderes Programm.', 80)
    s += ul(
        '<b>Obsidian:</b> ZIP entpacken, in Obsidian „Ordner als Tresor öffnen“. Pinnwände werden Leinwände, Ansichten werden Bases.',
        '<b>Logseq:</b> ZIP in einen leeren Ordner entpacken und in Logseq als Graph öffnen („Add a graph“).',
        '<b>Notion:</b> In Notion „Importieren“ und die ZIP-Datei wählen. Ansichten werden Datenbanken.',
        '<b>Joplin:</b> ZIP entpacken, in Joplin „Datei, Importieren, MD - Markdown + Front Matter“ und den Ordner wählen.',
        '<b>Evernote:</b> eine ' + k('.enex') + '-Datei; in Evernote „Datei, Notizen importieren“. Links zwischen Notizen bleiben dort nur als Text stehen.',
        '<b>Markdown mit Anhängen:</b> alle Notizen als Dateien in ihren Ordnern, mit allen Anhängen. Das ist auch eine gute zusätzliche Sicherung zum Mitnehmen.',
    )
    s += p('In der Android-App öffnet sich zum Speichern der Dialog „Speichern unter“ des Handys. Ein Paket über 20 MB erstellst du im Browser am PC.')
    s += achtung('Eine Exportdatei ist nicht verschlüsselt. Wer sie hat, kann alles lesen. Lege sie nicht in einen geteilten Cloud-Ordner und lösche sie, wenn du sie nicht mehr brauchst. Prüfe den Umzug am besten zuerst mit einem kleinen Ordner.')
    return s


def kap_handy(pf):
    s = p('Für Android gibt es eine eigene App. Sie speichert deine Notizen verschlüsselt auf dem Handy, funktioniert ohne Internet und gleicht von selbst mit dem Server ab. Auf dem iPhone nutzt du backsAIde im Browser Safari.')
    s += h2('App laden und installieren (Android)')
    s += schritte(
        'Öffne am Handy in Chrome deine Adresse mit ' + k('/download') + ' am Ende, zum Beispiel ' + k('https://notizen.meine-firma.de/download') + '.',
        'Tippe auf den Knopf zum Herunterladen und öffne danach die Datei.',
        'Android fragt beim ersten Mal, ob Chrome Apps installieren darf. Tippe auf „Einstellungen“, schalte <b>„Dieser Quelle vertrauen“</b> ein und gehe zurück. Danach kannst du den Schalter wieder ausschalten.',
        'Tippe auf <b>„Installieren“</b>. Fragt Google Play Protect nach, wähle „Trotzdem installieren“. Die App kommt von deinem eigenen Server, deshalb kennt Google sie nicht.',
    )
    s += h2('Das Handy verbinden (mit QR-Code)')
    s += schritte(
        'Am PC im Browser: Menü, Schlüssel, Reiter <b>„Gerät verbinden“</b>, dann auf <b>„Android-Handy“</b> klicken.',
        'Ist die Zwei-Faktor-Anmeldung eingeschaltet (auf neuen Servern immer), fragt backsAIde jetzt nach einem <b>frischen Code aus deiner Authenticator-App</b>. Ein Notfall-Code gilt hier nicht. Das schützt dich, falls jemand kurz an deinen angemeldeten PC kommt.',
        'Es erscheint ein QR-Code. Er gilt 10 Minuten und nur einmal.',
        'Scanne ihn mit der Kamera des Handys und öffne den Link. Die backsAIde-App öffnet sich.',
        'Tippe in der App auf „Anmelden“. Das Handy bekommt dabei seinen eigenen Schlüssel.',
    )
    s += bild('v8-koppeln-code', 'Neues Gerät verbinden: Zuerst fragt backsAIde nach dem Code aus der Authenticator-App.', 80)
    s += achtung('Solange der QR-Code nicht eingelöst ist, öffnet er jedem den Zugang zu deinen Notizen. Zeige ihn niemandem und lass ihn nicht fotografieren.')
    s += p('<b>Ohne Kamera:</b> Wähle am PC statt „Android-Handy“ den Knopf „Anderes Gerät (Code)“. Du bekommst einen Koppelcode wie ' + k('ABCD-EFGH') + '. In der App trägst du unter „Mit dem PC verbinden“ die Serveradresse (ohne ' + k('/download') + ') und den Koppelcode ein und tippst auf „Koppeln“.')
    s += p('Klappt die Verbindung nicht, prüfe zuerst die Adresse: Sie muss im Browser des Handys die Anmeldeseite von backsAIde zeigen. Dann einen neuen QR-Code erzeugen, denn der alte ist nach 10 Minuten abgelaufen.')
    s += h2('So arbeitest du in der App')
    s += p('Die App sieht aus wie backsAIde im Browser, nur schmaler. Die Seitenleisten gleiten als Schublade vom Rand herein: das Ordner-Symbol links in der Reiterleiste für Dateien, Suche und Tags, das Symbol ganz rechts („Rechte Seitenleiste“) für Links, Gliederung und Kalender.')
    s += bild('v8-handy-start', 'backsAIde auf dem Handy.', 35, True)
    s += ul(
        '<b>Offline:</b> Ohne Internet schreibst du einfach weiter. Neue und geänderte Notizen merkt sich die App und schickt sie zum Server, sobald wieder Verbindung besteht. Einige Dinge brauchen den Server: Ordner umbenennen, die Suche mit regulären Ausdrücken und das Hochladen von Bildern. Die erledigst du, wenn du wieder online bist.',
        '<b>Abgleich im Hintergrund:</b> Die App gleicht etwa alle 30 Sekunden ab. Die Benachrichtigung „Abgleich aktiv“ ist gewollt. Bremst dein Handy die App, erlaube ihr in den Android-Einstellungen unter Apps, backsAIde, Akku „Nicht eingeschränkt“.',
        '<b>Teilen:</b> Text oder Bilder aus einer anderen App (zum Beispiel ein Foto aus der Galerie) schickst du über „Teilen“ an backsAIde. Ein Fenster fragt, in welche Notiz es kommt. Bilder werden als Anhang gespeichert.',
        '<b>Diktieren:</b> Tippe in die Notiz und nutze das Mikrofon der Tastatur.',
    )
    s += h2('App-Sperre')
    s += p('Die App kann sich mit der Displaysperre deines Handys schützen. Schalte sie in der App unter Menü, Einstellungen, Reiter „Aussehen“, bei <b>„App-Sperre“</b> ein. Nach 30 Sekunden im Hintergrund verlangt backsAIde dann deine PIN, dein Muster oder deinen Fingerabdruck, bevor die Notizen sichtbar werden. Hat dein Handy noch keine Displaysperre, richte zuerst in den Android-Einstellungen eine ein.')
    s += h2('iPhone und iPad')
    s += p('Eine eigene App für iPhone und iPad gibt es nicht. Du nutzt backsAIde in <b>Safari</b> mit allen Funktionen, solange du online bist.')
    s += schritte(
        'Am PC: Menü, Schlüssel, Reiter „Gerät verbinden“, Knopf <b>„iPhone“</b> (mit frischem Code aus der Authenticator-App).',
        'QR-Code mit der Kamera des iPhones scannen und den Link öffnen. backsAIde öffnet sich in Safari und meldet sich an.',
        'Für ein Symbol wie bei einer App: in Safari auf <b>„Teilen“</b> (Quadrat mit Pfeil nach oben), dann <b>„Zum Home-Bildschirm“</b>.',
    )
    s += p('Ein Browser bleibt höchstens 30 Tage angemeldet und meldet sich ab Werk nach 10 Minuten ohne Eingabe ab. Danach meldest du dich mit Zugangsschlüssel und Code aus der Authenticator-App wieder an, oder du verbindest das iPhone mit einem neuen QR-Code.')
    s += merke('Das Handy kann verloren gehen. Sperre seinen Schlüssel dann am PC unter Menü, Schlüssel, Reiter „Geräte“. Die Notizen liegen weiter sicher auf deinem Server.')
    return s


def kap_aussehen(pf):
    s = p('Wie backsAIde aussieht, stellst du selbst ein. Deine Einstellungen liegen auf dem Server und gelten deshalb auf jedem Gerät, an dem du dich anmeldest.')
    s += h2('Aussehen einstellen')
    s += p('Öffne Menü, Einstellungen (oder ' + k('Strg+,') + '), Reiter <b>„Aussehen“</b>.')
    s += bild('v8-einstellungen', 'Die Einstellungen, Reiter „Aussehen“.', 80)
    s += ul(
        '<b>Helligkeit:</b> Hell, Dunkel oder Automatisch (folgt deinem Gerät).',
        '<b>Akzentfarbe:</b> die Farbe von Knöpfen und Links. Ab Werk Violett wie im Logo, außerdem Grün, Türkis, Blau und Schiefer. Mit „Eigene Farbe“ wählst du jede Farbe. backsAIde zeigt dir dann den Kontrast an und passt die Farbe so an, dass Text lesbar bleibt.',
        '<b>Schrift der Notizen:</b> Mit Serifen, Serifenlos oder Schreibmaschine.',
        '<b>Schriftgröße</b> der Notizen und der Oberfläche, jeweils mit einem Schieberegler. Wenn du schlecht siehst, fang am besten hier an.',
        '<b>Abstände</b> (Luftig oder Kompakt) und <b>Rundung der Ecken</b>.',
        '<b>Sprache der Oberfläche:</b> Deutsch oder English. Weitere Sprachen kann ein Admin auf dem Server installieren.',
    )
    s += p('Gefällt dir etwas nicht mehr, bringt „Auf Standardwerte zurücksetzen“ alles in den Ausgangszustand.')
    s += p('Im Reiter <b>„Tresor“</b> stehen Einstellungen, die nur für dich und nur in diesem Tresor gelten: mit welcher Ansicht sich Notizen öffnen, der Ordner für neue Notizen, eine schmale Spalte für bessere Lesbarkeit, die Rechtschreibprüfung des Browsers und ob die Eigenschaften über dem Text stehen.')
    s += h2('Logo und Farbe')
    s += p('Das Logo zeigt eine Büste mit Fingerabdruck und den Schriftzug „backsAIde · your private Second Brain“. Oben links neben „Menü“ steht es klein (Symbol und Name), groß auf den Seiten für Anmeldung und Einrichtung und unter „Über backsAIde und Export“. Ein Klick darauf bringt dich zurück zu den Notizen. Die Akzentfarbe ist ab Werk Violett, passend zum Logo. Wer lieber Blau mag, wählt es bei „Akzentfarbe“.')
    s += h2('Diktieren')
    s += p('Diktierter Text kommt in backsAIde genauso an wie getippter. Klicke in die Notiz und sprich los:')
    s += ul(
        '<b>Windows:</b> ' + k('Win+H') + ' oder ein Diktierprogramm wie Wispr Flow.',
        '<b>Mac:</b> die Diktierfunktion von macOS (Systemeinstellungen, Tastatur, Diktat).',
        '<b>Handy:</b> das Mikrofon auf der Tastatur (zum Beispiel Gboard).',
    )
    s += p('backsAIde selbst hört nicht mit und schickt keine Aufnahme weg. Was mit deiner Stimme passiert, regelt das Diktierprogramm deines Geräts. Lies bei Bedarf dessen Datenschutzhinweise.')
    s += h2('Vorlesen')
    s += p('backsAIde liest dir Notizen vor. Klicke in der Werkzeugleiste links auf den <b>Lautsprecher</b> („Vorlesen“) oder wähle in den Befehlen den Eintrag „Vorlesen (Auswahl oder ganze Notiz)“. Hast du Text markiert, liest backsAIde nur diesen, sonst die ganze Notiz. Formatierungszeichen, Eigenschaften, Link-Adressen und Code lässt es dabei weg. Ein zweiter Klick auf den Lautsprecher oder „Vorlesen stoppen“ beendet das Vorlesen. Ein eigenes Tastenkürzel legst du unter Einstellungen, Reiter „Tastenkürzel“ fest.')
    s += p('backsAIde nutzt nur Stimmen, die auf deinem Gerät installiert sind. Online-Stimmen nimmt es bewusst nicht, weil der Text dafür an Google oder Microsoft ginge. Meldet backsAIde, dass keine deutsche Stimme da ist:')
    s += ul(
        '<b>Windows:</b> Einstellungen, Zeit und Sprache, Sprache und Region, Deutsch, „Sprachoptionen“, dort die Sprachausgabe hinzufügen. Danach gibt es Stimmen wie Hedda, Katja oder Stefan.',
        '<b>Android:</b> Einstellungen, Sprachausgabe (bei manchen Handys unter Bedienungshilfen), dort Deutsch herunterladen.',
        '<b>Mac:</b> Systemeinstellungen, Bedienungshilfen, Gesprochene Inhalte, Systemstimme, dort eine deutsche Stimme laden.',
    )
    return s


KAPITEL = [
    ('Die Oberfläche', kap_oberflaeche),
    ('Notizen schreiben', kap_schreiben),
    ('Finden und Überblick', kap_finden),
    ('Import und Export', kap_import_export),
    ('Handy-App', kap_handy),
    ('Aussehen, Diktat und Vorlesen', kap_aussehen),
]
