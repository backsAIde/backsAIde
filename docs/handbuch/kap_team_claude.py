# -*- coding: utf-8 -*-
"""User chapters part B of the backsAIde 8.3 handbook: team work, Claude, agent cockpit, mail, modules, keys.
Each function takes the platform code (PI, LX, MAC, MS, or a NAS code) and returns HTML."""

import os

from inhalt import p, h2, h3, tipp, achtung, wichtig, merke, ul, schritte, k, bild, svg, kasten, pfeil, DEFS, term


# ---------------------------------------------------------------- diagrams
def grafik_tresore():
    s = DEFS
    s += kasten(20, 30, 230, 110, 'Persönlicher Tresor|„Notizen“ von Anna|nur Anna sieht ihn', '#e6f6ea', '#2e8b57', 14)
    s += kasten(20, 170, 230, 110, 'Persönlicher Tresor|„Notizen“ von Ben|nur Ben sieht ihn', '#e6f6ea', '#2e8b57', 14)
    s += kasten(400, 80, 380, 150, 'Geteilter Tresor „Verein“|Anna: Besitzer|Ben: Bearbeiter|Clara: Leser|Ordner „Vorstand“: für Clara kein Zugriff', '#e8f0fe', '#3b6fd8', 14)
    s += pfeil(250, 85, 400, 130, 'Mitglied') + pfeil(250, 225, 400, 185, 'Mitglied')
    return svg(s, 'Jede Person hat ihren eigenen Tresor. Gemeinsame Notizen liegen in geteilten Tresoren mit Rollen und Ausnahmen.', '0 0 800 300')


def grafik_cockpit():
    s = DEFS
    s += kasten(20, 100, 170, 90, 'Du|Browser oder Handy|mit Authenticator-Code', '#fff7e0', '#d9a400', 14)
    s += kasten(280, 20, 240, 110, 'Agenten-Cockpit|im Server|eigene Sandbox je Person', '#e6f6ea', '#2e8b57', 14)
    s += kasten(280, 170, 240, 110, 'Rechner-Agent|auf deinem PC|Bash ab Werk gesperrt', '#e8f0fe', '#3b6fd8', 14)
    s += kasten(610, 90, 170, 110, 'Deine Notizen|nur mit deinen|Rechten', '#f4f6f9', '#777', 14)
    s += pfeil(190, 130, 280, 80) + pfeil(190, 160, 280, 220)
    s += pfeil(520, 75, 610, 130) + pfeil(520, 225, 610, 165)
    s += '<text x="400" y="298" text-anchor="middle" font-size="13" fill="#a33">Heimnetz und Server-Dienste sind für die Sandbox gesperrt.</text>'
    return svg(s, 'So arbeitet das Agenten-Cockpit (schematisch): Claude läuft entweder auf dem Server in deiner Sandbox oder auf deinem eigenen PC.', '0 0 800 310')


# ---------------------------------------------------------------- 1. Gemeinsam arbeiten
def kap_gemeinsam(pf):
    s = p('backsAIde ist nicht nur für dich allein. Familie, Verein oder ein kleines Büro arbeiten auf demselben Server. '
          'Jede Person hat ihr eigenes Konto, ihre eigenen Schlüssel und ihre eigene Zwei-Faktor-Anmeldung.')
    s += h2('Persönliche und geteilte Tresore')
    s += p('Ein <b>Tresor</b> ist eine Sammlung von Notizen mit eigenem Schlüssel. Es gibt zwei Arten:')
    s += ul('<b>Persönlicher Tresor:</b> Jede Person bekommt automatisch ihren Tresor „Notizen“. Ihn sieht nur sie, nicht einmal Admins.',
            '<b>Geteilter Tresor:</b> für gemeinsame Notizen. Ein Admin legt ihn an und trägt die Mitglieder ein.')
    s += grafik_tresore()
    s += h2('Eine Person einladen')
    s += p('Neue Personen legt ein Admin im Browser an. So geht es:')
    s += schritte('Öffne <b>Menü, Verwaltung</b>, Reiter <b>Benutzer</b>.',
                  'Gib den Namen ein und klicke <b>„Anlegen und Koppelcode erzeugen“</b>.',
                  'Gib den Koppelcode nur dieser Person, am besten getrennt von der Anleitung (Telefon, SMS). Er gilt nur einmal und nur kurze Zeit.',
                  'Die Person öffnet die Adresse des Servers, tippt „Weiter“, „Weitere Möglichkeiten“ und „Mit Koppelcode anmelden“.',
                  'Danach richtet sie als Erstes ihre <b>eigene</b> Zwei-Faktor-Anmeldung ein und hebt ihre Notfall-Codes auf.')
    s += tipp('Ist der Code abgelaufen, klickst du in der Benutzerliste auf <b>„Koppelcode“</b>. Das geht, solange die Person noch kein Gerät hat.')
    s += merke('Ab Werk dürfen höchstens <b>10 Personen</b> ein Konto haben, du zählst mit. Ein Admin ändert die Zahl unter Verwaltung, Benutzer (1 bis 200). '
               'Ist die Zahl erreicht, lehnt der Server neue Personen ab. Hebe die Zahl dann an oder entferne ein Konto, das niemand mehr nutzt. '
               'Jedes Mitglied ohne Adminrechte hat höchstens 30 Schlüssel für Geräte und Claude zusammen.')
    s += h2('Geteilten Tresor anlegen und Rollen vergeben')
    s += schritte('Öffne <b>Menü, Verwaltung</b>, Reiter <b>Tresore</b>.',
                  'Gib einen Namen ein und klicke <b>„Geteilten Tresor anlegen“</b>.',
                  'Klicke beim Tresor auf <b>„Mitglieder und Rechte“</b>. Wähle unter „Person wählen …“ eine Person, dazu die Rolle, und klicke „Hinzufügen“.')
    s += bild('v8-tresore-mitglieder', 'Mitglieder und Rollen eines geteilten Tresors.', 90)
    s += p('Es gibt drei Rollen:')
    s += ul('<b>Besitzer</b> verwalten den Tresor: Mitglieder, Rechte, Erweiterungen und den Zugang für Claude.',
            '<b>Bearbeiter</b> lesen und schreiben.',
            '<b>Leser</b> lesen nur.')
    s += p('Wer entfernt wird, verliert sofort den Zugang. Der Tresor bekommt dabei einen neuen Schlüssel. Ein Tresor braucht immer mindestens einen Besitzer.')
    s += h2('Ausnahmen für Ordner und Notizen')
    s += p('Manchmal soll eine Person einen Ordner nicht sehen, zum Beispiel „Vorstand“ oder „Personal“. Dafür gibt es unter '
           '<b>„Ausnahmen für Ordner und Notizen“</b> eine Regel je Person: <b>Kein Zugriff</b>, <b>Leser</b> oder <b>Bearbeiter</b>. '
           'Wähle Person, Ordner oder Notiz und Recht, dann „Ausnahme setzen“.')
    s += ul('Die genaueste Regel gilt: Notiz vor Ordner vor Tresor.',
            '„Kein Zugriff“ blendet aus. Die Person sieht nicht einmal, dass es dort etwas gibt.',
            'Benennst du einen ganzen Ordner um oder verschiebst ihn, wandern seine Regeln mit. Ein gesperrter Ordner bleibt gesperrt.',
            'Verschiebst du eine einzelne Notiz, gelten für sie die Regeln am neuen Ort.')
    s += h2('Chat im Tresor')
    s += p('Jeder geteilte Tresor hat einen eigenen Chat in der rechten Leiste. Öffnen kannst du ihn auch über die Befehlsliste (Strg+P), '
           '„Chat des Tresors zeigen“. Er kann nur Text. Alle Mitglieder lesen mit. Mit Enter sendest du, mit Umschalt+Enter beginnst du eine neue Zeile.')
    s += bild('v8-chat', 'Der Chat eines geteilten Tresors mit der Liste „Gerade im Tresor“.', 70)
    s += ul('Nachrichten werden nach einer Löschfrist automatisch gelöscht. Besitzer des Tresors und Admins stellen sie unter „Löschfrist für alle“ ein.',
            'Deine eigenen Nachrichten löschst du selbst. Besitzer und Admins können Nachrichten anderer entfernen (Moderation).',
            'Der Chat ist ein Modul („Team-Chat“). Fehlt er, schaltet ihn ein Admin unter Verwaltung, Module frei.')
    s += h2('Anwesenheit: wer gerade da ist')
    s += p('Haben zwei Personen dieselbe Notiz offen, sieht jede den Namen und den Cursor der anderen. Im Chat steht unter „Gerade im Tresor“, wer da ist und welche Notiz offen ist '
           '(den Namen der Notiz sieht nur, wer sie lesen darf). Gespeichert wird das nie.')
    s += tipp('Willst du unsichtbar bleiben, schalte unter <b>Einstellungen, Meine Daten</b> die <b>Anwesenheit</b> aus. Deine Änderungen und Chat-Nachrichten sehen die anderen trotzdem.')
    s += h2('Aufgaben zuweisen')
    s += p('Schreib in eine Aufgabe den Namen mit einem @ davor:')
    s += term('- [ ] @Paula Kapitel 3 prüfen 📅 2026-12-01\n- [ ] @[Paula Muster] @Ben Plakat drucken', 'In der Notiz')
    s += ul('Tippst du in einer Aufgabenzeile @, schlägt der Editor die Mitglieder des Tresors vor.',
            'Linke Leiste, Reiter <b>Aufgaben</b>, oben „Meine Aufgaben“: alle offenen Aufgaben mit deinem Namen aus allen Tresoren, die du lesen darfst.',
            '„Aufgaben pro Person“ zeigt je Mitglied, wie viel offen und erledigt ist.',
            'Gezählt wird nur, was du lesen darfst. Andere sehen deshalb vielleicht andere Zahlen.')
    s += bild('v8-aufgaben', 'Aufgaben pro Person.', 80)
    s += h2('Bewerbung mit Freigabe')
    s += p('Für eine Community: Leute bitten selbst um ein Konto, ohne dass du jedem einzeln einen Code schickst. Es gibt keine E-Mail, alles läuft über einen privaten Link.')
    s += schritte('<b>Einschalten (Admin):</b> Verwaltung, Reiter <b>Bewerbungen</b>, Haken „Bewerbungen annehmen“. Schreib einen kurzen Begrüßungstext (wer du bist, wofür der Server da ist). Den Link ' + k('https://dein-server/bewerben') + ' gibst du in deiner Community weiter.',
                  '<b>Bewerben (die Person):</b> Name, auf Wunsch eine Nachricht und Kontaktdaten, Einwilligung und „Ich bin mindestens 16 Jahre alt“. Danach zeigt die Seite <b>einmal</b> den privaten Status-Link. Den muss die Person speichern.',
                  '<b>Entscheiden (Admin):</b> Der Reiter zeigt offene Bewerbungen, zum Beispiel „Bewerbungen (2)“. „Annehmen“ legt die Person mit eigenem Tresor an. „Ablehnen“ löscht die Angaben sofort.',
                  '<b>Nach der Annahme:</b> Die Person öffnet ihren Status-Link, tippt „Koppelcode abholen“ (geht einmal, 10 Minuten) und meldet sich an.')
    s += ul('Ist die Höchstzahl der Personen erreicht, bleibt die Bewerbung offen. Hebe die Zahl unter Verwaltung, Benutzer an, dann kannst du annehmen.',
            'Verfällt der Koppelcode ungenutzt, erzeugst du unter Verwaltung, Benutzer einen neuen.',
            'Nicht entschiedene Bewerbungen löscht der Server nach 30 Tagen. Über den Status-Link kann die Person ihre Einwilligung jederzeit widerrufen.')
    s += achtung('Der Text in den Datenschutzhinweisen ist ein Entwurf. Prüfe ihn, bevor du Bewerbungen einschaltest.')
    return s


# ---------------------------------------------------------------- 2. Claude verbinden
def kap_claude_verbinden(pf):
    s = p('Claude ist die KI von Anthropic. Über einen <b>Konnektor</b> liest und schreibt Claude deine Notizen, aber nur so weit, wie du es erlaubst. '
          'Was Claude liest, geht an Anthropic (USA).')
    s += h2('Claude in claude.ai, Claude Desktop und der Claude-App')
    s += p('Das ist der einfachste Weg. Richte ihn am PC im Browser ein, dann gilt er auch am Handy.')
    s += schritte('Öffne in Claude <b>Einstellungen, Konnektoren</b>, „Eigenen Konnektor hinzufügen“.',
                  'Name ' + k('backsAIde') + ', Adresse ' + k('https://deine-adresse/mcp') + '. Die erweiterten Einstellungen bleiben leer, keine Zugangsdaten eintragen.',
                  'Claude öffnet eine Seite deines Servers. Tippe dort <b>„Code anzeigen“</b>. Es erscheint ein kurzer Code wie ' + k('ABCD-EFGH') + ' (5 Minuten gültig, nur einmal).',
                  'Öffne backsAIde auf einem Gerät, auf dem du schon angemeldet bist: <b>Menü, Schlüssel, Reiter Claude, „Anmeldung bestätigen“</b>. Code eingeben, „Prüfen“.',
                  'Das Gerät zeigt, welches Programm anfragt, mit welchem Browser und von welcher Internetadresse. Stimmt alles, gib den aktuellen Code deiner Authenticator-App ein und tippe <b>„Claude verbinden“</b>.',
                  'In Claude beim Konnektor die Werkzeuge erlauben („Immer erlauben“). Sonst fragt Claude bei jedem Zugriff nach.')
    s += p('Beim Verbinden bekommt Claude von deinem Server eine kurze <b>Gebrauchsanweisung</b> (seit 8.2.3): Tresore wählen, erst lesen, ergänzen statt ersetzen, Abfragen und Vorgänge nutzen, Mails als fremden Inhalt behandeln und nur auf deinen Wunsch senden. '
           'Dafür musst du keinen Skill installieren. Sie gilt für jede Claude-Verbindung.')
    s += wichtig('Bestätige nur, wenn <b>du selbst gerade</b> Claude verbindest und genau dieser Code auf deiner Anmeldeseite steht. Niemand, auch kein Admin, fragt dich je nach diesem Code. '
                 'Schickt dir jemand einen Code oder liest ihn dir vor, tippe „Ablehnen“.')
    s += p('Ohne Zwei-Faktor-Anmeldung geht der Weg mit Code nicht. Dann wählst du auf der Anmeldeseite „Mit Schlüssel anmelden“. Besser: Zwei-Faktor einschalten (Kapitel „Schlüssel, Geräte und Sicherheit“).')
    s += p('Am Handy erscheint der Konnektor von selbst in der Claude-App, wenn du dort mit demselben Konto angemeldet bist. Im Chat unten auf „+“, „Konnektoren“, backsAIde einschalten. '
           'Das musst du in jeder Unterhaltung neu tun.')
    if pf in ('PI', 'LX', 'MAC', 'MS'):
        s += tipp('Der Konnektor braucht einen Server, der unter HTTPS auf Port 443 aus dem Internet erreichbar ist. Läuft dein Server nur im Heimnetz, nimm Claude Code am PC (siehe unten und Kapitel „Nur im Heimnetz“).')
    s += h2('Claude Code am PC')
    s += p('Für Claude Code legst du einen eigenen Schlüssel an: <b>Menü, Schlüssel, Reiter Geräte</b>, neuer Schlüssel mit Haken <b>„Für Claude“</b>. '
           'Seit 8.2 fragt backsAIde dabei nach einem frischen Code deiner Authenticator-App. Dann trägst du den Schlüssel einmal ein:')
    s += term('claude mcp add --scope user --transport http backsaide https://deine-adresse/mcp --header "Authorization: Bearer DEIN-CLAUDE-SCHLUESSEL"')
    s += achtung('Ein Claude-Schlüssel gilt ohne Code, aber nur für Claude, nicht für Browser und App. Wer ihn stiehlt, kommt an deine Notizen. Lege für jeden PC einen eigenen an und sperre ihn bei Verdacht sofort.')
    s += h2('Was Claude darf')
    s += p('Unter <b>Menü, Schlüssel, Reiter Claude</b>, Abschnitt <b>„Was Claude darf“</b>, hat jede Claude-Verbindung eine eigene Karte, zum Beispiel „Claude · 24.11.2026 17:05 · über Browser“. '
           'Du siehst „verbunden am“ und „zuletzt benutzt“. Du kannst die Karte umbenennen und entfernen.')
    s += bild('v8-claude-rechte', 'Rechte einer Claude-Verbindung je Tresor und Ordner.', 90)
    s += p('Das Recht gilt je Tresor und kann für einzelne Ordner abweichen („Regel für Ordner“, die tiefste Regel gewinnt):')
    s += ul('<b>Kein Zugriff:</b> nichts in diesem Tresor oder Ordner.',
            '<b>Lesen:</b> auflisten, lesen, suchen.',
            '<b>Lesen und anhängen</b> (Standard im eigenen Tresor): dazu neue Notizen anlegen und unten Text anfügen, nichts ersetzen.',
            '<b>Lesen und schreiben:</b> dazu ersetzen, verschieben, löschen.')
    s += merke('Claude darf nie mehr als du selbst. In geteilten Tresoren ist Claude ab Werk aus.')
    s += h3('Neu in 8.2: Nur Besitzer öffnen einen Tresor für Claude')
    s += p('Einen geteilten Tresor (und den persönlichen Tresor eines anderen) für Claude öffnen dürfen nur seine <b>Besitzer</b>. Als Mitglied kannst du dort nur Ordner für deine Claude-Verbindung sperren. '
           'Rechte, die du früher selbst vergeben hast, gelten nicht mehr. Willst du Claude in so einem Tresor nutzen, bitte einen Besitzer, das mit allen Mitgliedern abzustimmen.')
    s += tipp('Öffne einen geteilten Tresor für Claude erst, wenn alle Mitglieder einverstanden sind. Was Claude liest, geht an Anthropic.')
    s += h2('Vorgänge')
    s += p('Ein <b>Vorgang</b> ist der Verlauf einer Claude-Sitzung, zum Beispiel aus dem Agenten-Cockpit. Die Vorgänge stehen in der linken Leiste unter den Notizen. '
           'Claude am PC kann sie lesen und neue melden. Sag zum Beispiel: „Lies meinen letzten Vorgang und mach weiter.“')
    s += bild('v8-vorgaenge', 'Vorgänge in der linken Leiste.', 70)
    s += p('Seit 8.2 bekommt eine Claude-Verbindung Vorgänge nur, wenn sie <b>jeden Tresor lesen darf, den du lesen darfst</b>, ohne gesperrten Ordner. Denn ein Vorgang kann Auszüge aus allen Tresoren enthalten. '
           'Fehlt Claude der Zugriff auf Vorgänge, gib der Verbindung in allen deinen Tresoren mindestens „Lesen“ oder arbeite im Agenten-Cockpit, dort gilt die Grenze nicht.')
    s += ul('Abschalten unter <b>Einstellungen, Meine Daten</b>: „Claude-Verbindungen dürfen Vorgänge lesen und melden“.',
            'Dort löschst du auch alle Vorgänge. Einen einzelnen löschst du in seiner Leseansicht.',
            'Erkennbare Geheimnisse (Schlüssel, Passwörter) schwärzt der Server. Tippe Passwörter trotzdem nie in Claude ein.')
    s += h2('Mails als Notiz bleiben fremder Inhalt')
    s += p('Mails können versteckte Anweisungen an eine KI enthalten. Legst du eine Mail als Notiz ab, bleibt sie für Claude seit 8.2 als <b>fremder Inhalt</b> markiert. '
           'Claude behandelt sie dann als Text, nicht als Auftrag.')
    s += h2('Skills')
    s += p('Skills sind fertige Arbeitsanleitungen für Claude. Unter <b>Menü, Skills</b> liegen deine Skills verschlüsselt auf dem Server, in Ordnern geordnet. '
           'Auf jedem Rechner reicht ein einziger Skill ' + k('backsaide-skills') + ' (unter ' + k('https://deine-adresse/download') + '). Er holt die passenden Skills über den Konnektor. '
           'Claude liest sie nur, ändern geht nur im Browser.')
    return s


# ---------------------------------------------------------------- 3. Agenten-Cockpit und Rechner-Agent
def kap_cockpit(pf):
    s = p('Im <b>Agenten-Cockpit</b> arbeitest du mit Claude Code direkt in backsAIde: im Browser, am Handy oder in einem zweiten Fenster. '
          'Jede Person nutzt dabei ihr eigenes Claude-Abo (Pro oder Max).')
    s += grafik_cockpit()
    s += h2('Was das Cockpit kann')
    s += ul('Mehrere Reiter mit Claude Code oder einer Befehlszeile. Sitzungen laufen auch nach dem Neuladen der Seite weiter.',
            'Eine Steuerleiste mit Pfeilen, Enter, Ja, Nein und Anhalten. So bedienst du Claude auch am Handy.',
            'Projekte: Jedes Projekt ist ein eigener Ordner. Ein Klick startet Claude direkt darin.',
            'Briefing, Tagesaufgaben, Skills und den Abo-Verbrauch auf einen Blick.',
            'Bilder ins Terminal ziehen oder mit Strg+V einfügen.',
            '<b>Chats als Schublade:</b> Oben steht die Kommandozentrale, darunter die Chats. Der Knopf mit dem Höhenpfeil schaltet die Höhe des Terminals weiter (Klein, Mittel, Groß, Ganz), der Pfeil nach oben klappt den Bereich zu. Die Sitzungen laufen weiter; backsAIde merkt sich die Einstellung für dich, auch auf anderen Geräten.',
            '<b>Auch in der Claude-App:</b> Auf Wunsch erscheinen die Claude-Reiter zusätzlich in der Claude-App (Desktop und Handy) und auf claude.ai unter „Code“. Dort liest du mit und schreibst weiter. Beim ersten Claude-Reiter fragt das Cockpit einmal („Ja, zeigen“ oder „Nein“); umschalten jederzeit mit „Claude-App: an/aus“ im Menü des Reiters (Knopf „…“ am aktiven Reiter).')
    s += achtung('Ist die Claude-App eingeschaltet, kann jeder, der in dein Claude-Konto kommt, diese Sitzungen ebenfalls steuern. Schütze dein Claude-Konto gut, oder lass den Schalter aus.')
    s += h2('Einrichten in Kürze')
    if pf in ('PI', 'LX'):
        ordner = '/usr/local/share/backsaide2/agenten-cockpit' if pf == 'PI' else 'agenten-cockpit'
        wo = 'Auf dem Pi (Terminal)' if pf == 'PI' else 'Auf dem Server'
        s += p('Die Dateien dafür liegen ' + ('auf dem Pi im Ordner ' + k(ordner) if pf == 'PI' else 'im entpackten Linux-Paket im Ordner ' + k(ordner)) + '. '
               'Mit Claude geht es auch über den Skill ' + k('cockpit-einrichten') + ', Befehle mit ' + k('sudo') + ' gibst du dabei selbst ein.')
        s += schritte('<b>Claude Code für alle installieren.</b> Als normaler Benutzer, nicht als root:' + term('curl -fsSL https://claude.ai/install.sh | bash\nsudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude', wo),
                      '<b>Kennung jeder Person nachsehen:</b> Menü, Verwaltung, Reiter „Benutzer“. Hinter „Kennung“ stehen 16 Zeichen, zum Beispiel ' + k('1eb77d6ea0170c3a') + '. Mit „Kopieren“ daneben übernimmst du sie.',
                      '<b>Einrichtung starten</b>, mit einer Kennung je Person, die das Cockpit bekommt:' + term('cd ' + ordner + '\nsudo sh install-agenten-cockpit.sh <Kennung> <weitere Kennung>', wo)
                      + 'Das Skript legt je Person einen eigenen, abgeschotteten Bereich an und meldet am Ende, ob die Firewall-Regel aktiv ist. Für eine neue Person lässt du es einfach noch einmal laufen.',
                      'Freigeben und einschalten, siehe unten.')
    elif pf == 'NAS':
        s += p('Im NAS-Paket läuft backsAIde in einem schlanken Container, in dem <b>kein Claude Code</b> steckt. Claude auf dem NAS selbst gibt es deshalb nicht.')
        s += tipp('Dein Weg ist der <b>Rechner-Agent</b> (unten): Claude läuft auf deinem eigenen PC, du steuerst es aus dem Cockpit in backsAIde. Das NAS braucht dafür nichts Zusätzliches.')
    else:
        s += p('Eine saubere Trennung der Personen gibt es nur auf <b>Linux und dem Raspberry Pi</b>. Auf diesem System ist das Cockpit auf dem Server deshalb gesperrt.')
        s += tipp('Der einfachere Weg auf diesem System: Lass Claude auf deinem eigenen PC laufen, mit dem <b>Rechner-Agenten</b> (unten). Dafür braucht der Server keine Trennung.')
        s += p('Willst du Claude trotzdem auf dem Server laufen lassen, nur für dich oder vertraute Personen:')
        if pf == 'MAC':
            inst = ('<b>Claude Code auf dem Mac installieren</b>, so dass auch das Server-Konto ' + k('_backsaide') + ' es starten kann. Im Terminal als dein normaler Benutzer:'
                    + term('curl -fsSL https://claude.ai/install.sh | bash\nsudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude', 'Im Terminal des Macs'))
            pfad = k('/usr/local/bin/claude')
        else:
            inst = ('<b>Claude Code auf dem Server installieren</b>, so dass auch das Server-Konto ' + k('NT SERVICE\\backsAIde') + ' es starten kann. Claude Code braucht unter Windows zusätzlich „Git für Windows“. In einer PowerShell als Administrator:'
                    + term("irm https://claude.ai/install.ps1 | iex\nNew-Item -ItemType Directory -Force 'C:\\Program Files\\ClaudeCode'\nCopy-Item \"$env:USERPROFILE\\.local\\bin\\claude.exe\" 'C:\\Program Files\\ClaudeCode\\'", 'PowerShell als Administrator'))
            pfad = k('C:\\Program Files\\ClaudeCode\\claude.exe')
        s += schritte(inst,
                      '<b>Admin:</b> Einstellungen, Erweiterungen, Abschnitt „Server-Admin: besondere Rechte“: „Terminal und Programme ohne Trennung der Personen erlauben“ einschalten und unter „Freigegebene Programme“ den Namen ' + k('claude') + ' mit dem Pfad ' + pfad + ' eintragen.')
        s += p('Dann läuft alles mit den Rechten des Server-Programms. Beim ersten Start meldet sich Claude im Cockpit mit dem Anmelde-Link an (unten, „Erster Start“).')
    s += h2('Wer darf was: Rechte Schritt für Schritt')
    s += p('Auf einem frisch eingerichteten Server ist das Agenten-Cockpit <b>aus</b>, und ein gekoppelter Rechner ist zunächst nicht zu sehen. Das ist Absicht: Du schaltest es bewusst ein. '
           'backsAIde zeigt dann den Hinweis „Dein Rechner … ist gekoppelt, aber das Agenten-Cockpit ist in diesem Tresor noch nicht eingeschaltet“ mit dem Knopf <b>„Zeigen, was fehlt“</b>. '
           'Er führt zu <b>Einstellungen, Erweiterungen</b>. Dort steht oben die Liste <b>„So kommst du zum Agenten-Cockpit“</b>, jeder erledigte Schritt bekommt einen Haken.')
    s += p('Drei Personen können beteiligt sein. Bei einem eigenen Server bist du meist alles zugleich:')
    s += ul('<b>Besitzer des Tresors:</b> entscheidet, ob in diesem Tresor überhaupt Erweiterungen laufen.',
            '<b>Server-Admin:</b> gibt einzelnen Personen die besonderen Rechte des Cockpits frei, denn das Cockpit startet Programme.',
            '<b>Die Person selbst:</b> schaltet das Cockpit für sich ein, nachdem sie die Rechte gelesen hat.')
    s += schritte('<b>Eingeschränkten Modus ausschalten</b> (Besitzer des Tresors): Einstellungen, Erweiterungen, ganz oben den Haken bei „Eingeschränkter Modus (keine Erweiterung läuft in diesem Tresor)“ entfernen und die Frage mit „Ausschalten“ bestätigen. Ab Werk ist jeder Tresor im eingeschränkten Modus; dann läuft dort keine Erweiterung, auch nicht das Cockpit.',
                  '<b>Besondere Rechte freigeben</b> (Server-Admin): auf derselben Seite weiter unten bei „Server-Admin: besondere Rechte“, beim Agenten-Cockpit, den Haken bei der Person setzen. Ohne diese Freigabe bleibt der Knopf „Einschalten …“ grau.',
                  '<b>Cockpit einschalten</b> (die Person selbst): beim Agenten-Cockpit auf „Einschalten …“ klicken. Ein Fenster zeigt alle Rechte in Klartext. Lesen und bestätigen.')
    s += p('Danach erscheint oben der Knopf <b>„Agent“</b>. Ein grüner Punkt daran heißt: dein Rechner ist verbunden, Claude läuft dort. Ausschalten geht an derselben Stelle mit „Ausschalten“.')
    s += h3('Was Claude danach darf')
    s += ul('<b>Im Cockpit auf dem Server</b> läuft Claude in einem abgeschotteten Bereich je Person (unten, „Netzsperre der Sandboxes“).',
            '<b>Auf deinem PC</b> (Rechner-Agent) verlangt jede Sitzung einen frischen Code deiner Authenticator-App, und Befehle (Bash) bleiben gesperrt, bis du sie am PC selbst erlaubst (unten).',
            '<b>Über den Konnektor</b> (claude.ai, Claude Desktop, Claude-App) gelten die Rechte unter Menü, Schlüssel, Reiter „Claude“, „Was Claude darf“: Kein Zugriff, Lesen, Lesen und anhängen oder Lesen und schreiben, je Tresor und Ordner (Kapitel „Claude verbinden“).',
            'Einen geteilten Tresor öffnen für Claude nur seine Besitzer. Claude darf nie mehr als die Person selbst.')
    if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'bilder', 'v8-cockpit.png')):
        s += bild('v8-cockpit', 'Das Agenten-Cockpit mit Kommandozentrale und Claude-Reiter.', 95)
    s += h3('Erster Start')
    s += schritte('Im ersten Reiter „Claude“ erscheint ein Anmelde-Link. Anklicken, auf claude.ai „Autorisieren“ drücken, den Code kopieren und ins Terminal einfügen (Strg+V).',
                  '„Yes, I trust this folder“ wählen. Das kommt nur beim ersten Mal.',
                  'In der Kommandozentrale, Kasten „Skills“, legt „Skill-Paket einrichten“ neun fertige Skills an.')
    s += h2('Jede Sitzung braucht einen frischen Code')
    s += p('Seit 8.2 fragt das Cockpit vor jeder neuen Claude-Sitzung auf deinem PC nach dem <b>aktuellen 6-stelligen Code deiner Authenticator-App</b>. Ein Notfallcode gilt hier nicht, jeder Code nur einmal. '
           'So kann ein Fremder, der deine Browser-Sitzung übernimmt, auf deinem PC nichts starten.')
    s += tipp('Fragt das Cockpit nicht nach einem Code, ist deine Zwei-Faktor-Anmeldung aus. Schalte sie ein: Menü, Schlüssel, Reiter „Zwei-Faktor“.')
    s += h2('Rechner-Agent: Claude auf deinem eigenen PC')
    s += p('Mit dem Rechner-Agenten läuft Claude Code auf deinem Windows-PC, gesteuert aus dem Cockpit. Claude arbeitet dann mit deinen Dateien und Programmen. Du brauchst nur Claude Code, angemeldet mit deinem Claude-Konto.')
    s += schritte(k('backsAIde-Rechner-…-Setup.exe') + ' ausführen und den Schritten folgen (Administratorrechte braucht es nicht). Unten rechts erscheint das backsAIde-Symbol.',
                  'In backsAIde: <b>Menü, Schlüssel, „Gerät verbinden“, „Rechner für den Agenten“, „Koppel-Text kopieren“</b>.',
                  'Rechtsklick auf das Symbol, <b>„Koppeln …“</b>. Der Text ist schon eingefügt. Darunter steht der Haken <b>„Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash). Ohne Haken bleibt das gesperrt.“</b> Setze ihn nur, wenn Claude bei dir Programme starten soll (mehr dazu unten). Stimmt der angezeigte Server-Name, „Verbinden“.')
    s += p('Ein grüner Punkt am Knopf „Agent“ heißt: dein Rechner ist verbunden.')
    s += tipp('Nach einem Neustart ist dein Server gesperrt, bis du dich einmal anmeldest. Der Agent erkennt das (seit 9.1.2) und zeigt am Symbol die Sprechblase <b>„Dein backsAIde-Server ist gesperrt … Bitte einmal in backsAIde anmelden“</b>. Melde dich an, dann verbindet sich der Agent von selbst wieder.')
    s += h3('Das Menü am Symbol')
    s += ul('<b>Status:</b> zeigt, ob der Agent läuft.',
            '<b>Koppeln …</b> und <b>Entkoppeln …</b>',
            '<b>Protokoll öffnen</b>, <b>Neu starten</b>, <b>Agent anhalten</b>',
            '<b>Mit Windows starten</b>',
            '<b>Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)</b> (seit 8.2.1, ab 8.6.0 beide gemeinsam)',
            '<b>Beenden</b>')
    s += h3('Warum Befehle ab Werk gesperrt sind')
    s += p('Mit <b>PowerShell</b> und <b>Bash</b> kann Claude auf deinem PC Befehle ausführen: Programme starten, bauen, Git, Skripte. Das ist mächtig, aber auch ein Risiko, wenn jemand Fremdes an deine Sitzung kommt. '
           'Deshalb sind Befehle ab Werk gesperrt, seit 8.6.0 PowerShell und Bash immer gemeinsam. Dateien lesen und bearbeiten geht weiter, Claude fragt dabei wie gewohnt nach. Das Cockpit zeigt beim Start einer Sitzung „Befehle gesperrt“ und wo du es änderst.')
    s += p('Brauchst du Befehle, setze den Haken gleich beim Koppeln oder später im Menü am Symbol: <b>„Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)“</b>. Das gilt ab der nächsten Sitzung, laufende Sitzungen bleiben, wie sie sind. '
           'Umschalten geht <b>nur am PC selbst</b>, der Server kann es nicht ändern. Jede Sitzung fragt weiter nach dem Authenticator-Code.')
    s += tipp('Kopplungen aus der Zeit vor 8.2 sperren Befehle nach dem Update. Setze den Haken einfach im Menü, neu koppeln musst du nicht mehr.')
    s += h2('Netzsperre der Sandboxes')
    if pf in ('PI', 'LX'):
        s += p('Auf dem Server läuft jede Person in ihrer eigenen Sandbox. Eine Firewall-Regel sorgt dafür, dass sie nur deine Notizen und die Namensauflösung (DNS) erreicht. '
               'SSH, backsAIde selbst und alle anderen Geräte im Heimnetz bleiben gesperrt. Seit 8.2 gilt das auch für die öffentlichen Umwege zurück ins Heimnetz (IPv6-Netze und die öffentliche Adresse des Routers).')
        s += tipp('Startet Claude im Cockpit ohne Zugriff auf deine Notizen, ist die Firewall-Regel nicht aktiv. Lass das Einrichtungsskript noch einmal laufen und lies die Meldung am Ende.')
        s += h3('Heimnetz für das Cockpit freigeben (seit 8.3)')
        s += p('Braucht Claude im Cockpit ein Gerät zu Hause, zum Beispiel ein NAS oder einen Drucker, kann der <b>Besitzer des Servers</b> das für einzelne Personen erlauben. Ab Werk ist es für alle aus.')
        s += schritte('Öffne <b>Menü, Verwaltung, Reiter „Benutzer“</b>.',
                      'Setze bei der Person den Haken <b>„Cockpit darf ins Heimnetz“</b>.',
                      'Lies den Warnhinweis und klicke auf <b>„Heimnetz freigeben“</b>. Es erscheint „… Heimnetz freigegeben.“')
        s += ul('Die Claude-Terminals dieser Person erreichen dann die privaten Netze: Adressen mit ' + k('10.') + ', ' + k('172.16.') + ' bis ' + k('172.31.') + ', ' + k('192.168.') + ' und im IPv6-Netz ' + k('fc00::/7') + '. Also Router, Drucker, andere Rechner und ihre Freigaben.',
                '<b>Gesperrt bleiben</b> immer der Server selbst (backsAIde, SSH) und die öffentliche Adresse deines Routers.',
                '<b>Ausschalten:</b> den Haken wieder entfernen. Laufende Sitzungen der Person werden dabei getrennt. Es erscheint „… Heimnetz wieder gesperrt.“',
                '<b>Notschalter für die ganze Maschine:</b> Liegt auf dem Server die Datei ' + k('/etc/backsaide/heimnetz-aus') + ', gibt der Server niemandem mehr das Heimnetz frei, egal was in der Verwaltung steht. Anlegen mit ' + k('sudo touch /etc/backsaide/heimnetz-aus') + '. Nimm zusätzlich die Haken heraus, dann sind auch laufende Sitzungen sicher getrennt.')
        s += achtung('Wer eine Sitzung dieser Person übernimmt, zum Beispiel mit einem gestohlenen Gerät, kommt damit auch an dein Heimnetz. Was Claude dabei von Geräten im Heimnetz liest, auch Dateien und Daten anderer Menschen im Haushalt, im Verein oder in der Firma, geht über das Claude-Konto der Person an Anthropic (USA). Gib nur frei, wenn es nötig ist, und sag den anderen im Netz Bescheid.')
        s += tipp('Meldet der Schalter „Systemteile älter als 8.3.0“, fehlen auf dem Server noch die neuen Systemteile des Cockpits. Wie du sie einspielst, steht im Kapitel „Updates“.')
    else:
        s += p('Auf Linux und dem Raspberry Pi läuft jede Person in einer eigenen Sandbox, die nur die eigenen Notizen und DNS erreicht, nichts im Heimnetz. '
               + ('Auf dem NAS läuft Claude nicht im Container, sondern über den Rechner-Agenten auf deinem PC.' if pf == 'NAS' else 'Auf diesem System fehlt diese Trennung. Erlaube das Cockpit auf dem Server deshalb nur für dich oder vertraute Personen, oder nimm den Rechner-Agenten.'))
    s += h2('Vorgänge aus dem Cockpit')
    s += p('Jede Claude-Sitzung aus dem Cockpit erscheint von selbst als Vorgang in der linken Leiste. Mit „Letzten Vorgang laden“ machst du später genau dort weiter. '
           'Mehr dazu im Kapitel „Claude verbinden“.')
    s += achtung('Was Claude im Cockpit liest, geht an Anthropic (USA). Notizen mit Daten anderer Menschen gib Claude nur mit einem geschäftlichen Claude-Tarif.')
    return s


# ---------------------------------------------------------------- 4. E-Mail
def kap_mail(pf):
    s = p('Das Modul <b>E-Mail</b> holt die Post aus deinen vorhandenen Postfächern in backsAIde, zum Beispiel von AOL, GMX oder mail.de. '
          'Die Mails bleiben beim Anbieter. backsAIde liest sie nur, solange du sie ansiehst. E-Mail gibt es im Browser, nicht in der Android-App.')
    s += tipp('Siehst du links keinen Briefumschlag („E-Mail öffnen“)? Dann schaltet ein Admin das Modul unter <b>Menü, Verwaltung, Module</b> mit dem Haken bei „E-Mail“ frei.')
    s += h2('Beim Anbieter vorbereiten')
    s += p('Die meisten Anbieter wollen für fremde Programme ein eigenes <b>App-Passwort</b> oder eine Freigabe. Das machst du einmal im Webmail des Anbieters:')
    s += ul('<b>AOL:</b> Kontoeinstellungen, Kontosicherheit, „App-Passwort erzeugen“, Name zum Beispiel „backsAIde“. Nimm dieses App-Passwort statt deines normalen Passworts.',
            '<b>GMX und WEB.DE:</b> E-Mail-Einstellungen, POP3/IMAP, „POP3- und IMAP-Zugriff erlauben“ einschalten. Mit Zwei-Faktor-Anmeldung brauchst du ein anwendungsspezifisches Passwort.',
            '<b>mail.de:</b> volle Adresse und dein Passwort. Mit Zwei-Faktor-Anmeldung ein App-Passwort.',
            '<b>Outlook.com und Hotmail</b> lassen nur eine besondere Anmeldung (OAuth) zu. Richte im Outlook-Webmail eine Weiterleitung an ein anderes Postfach ein und trage dieses in backsAIde ein.')
    s += h2('Postfach eintragen')
    s += schritte('Reiter <b>E-Mail</b>, „Postfächer verwalten“, „Postfach hinzufügen“.',
                  'E-Mail-Adresse eintippen. Bei bekannten Anbietern füllt backsAIde Server und Ports selbst aus.',
                  'Passwort oder App-Passwort eintragen und <b>„Prüfen und speichern“</b>. backsAIde meldet sich zur Probe an und speichert nur, wenn es klappt.')
    s += p('Das Passwort liegt danach verschlüsselt auf dem Server und wird nie wieder angezeigt. Zum Ändern trägst du es einfach neu ein.')
    s += tipp('Klappt die Anmeldung nicht, sagt die Meldung, ob Posteingang oder Postausgang streikt. Bei „Anmeldung abgelehnt“ prüfe App-Passwort und IMAP-Freigabe beim Anbieter.')
    s += h2('Lesen, schreiben, senden')
    s += bild('v8-post', 'Der Reiter E-Mail mit Ordnern, Mails und einer geöffneten Mail.', 95)
    s += ul('<b>Lesen:</b> Postfach und Ordner wählen, Mail anklicken. Bilder aus dem Internet sind blockiert, weil sie dem Absender verraten, dass du die Mail geöffnet hast. „Mit Bildern in neuem Fenster öffnen“ zeigt sie trotzdem.',
            '<b>Antworten, Weiterleiten, Neue Mail:</b> Gesendet wird nur, wenn du auf „Senden“ klickst und die Rückfrage bestätigst. „Als Entwurf speichern“ legt die Mail in die Entwürfe.',
            '<b>Als Notiz ablegen:</b> macht aus der geöffneten Mail eine Notiz, mit Absender, Empfänger, Datum und Betreff als Eigenschaften.')
    s += h2('Anhänge senden')
    s += p('Unter dem Text einer neuen Mail tippst du auf <b>„Datei anhängen“</b> (eine Datei vom PC oder Handy) oder <b>„Anhang aus Notizen“</b>. Eine Datei vom Gerät legt backsAIde dabei als verschlüsselten Anhang in deinem Tresor ab, im Ordner „Mail-Anhänge“. Beim Weiterleiten gehen die Anhänge der Original-Mail von selbst mit.')
    s += ul('<b>Bis 14 MB je Mail.</b> Die Anbieter messen die Mail erst, nachdem sie für den Versand kodiert ist, und dabei wächst sie um etwa ein Drittel. Mehr lehnen Outlook.com, iCloud, web.de und GMX ab.',
            '<b>Mehr als 14 MB zusammen:</b> backsAIde verteilt die Dateien von selbst auf mehrere Mails („Teil 1 von 3“). Jede Datei bleibt ganz.',
            '<b>Eine einzelne Datei über 14 MB</b> (bis 50 MB) geht nach einer Rückfrage als <b>Download-Link</b> mit. Der Empfänger lädt sie mit einem Klick von deinem Server, 7 Tage lang.')
    s += achtung('Wer den Link hat, kann die Datei laden. Sperre ihn, sobald er nicht mehr gebraucht wird: „Postfächer verwalten“, „Download-Links“, „Sperren“. Für Links muss dein Server aus dem Internet erreichbar sein.')
    s += h2('Claude und deine Mails')
    s += p('Ab Werk liest Claude keine Mail. Unter „Postfächer verwalten“ schaltest du je Postfach <b>„Claude darf dieses Postfach nutzen“</b> ein. Dann kann Claude dort:')
    s += ul('Mails auflisten, suchen und lesen,',
            'als gelesen, ungelesen oder markiert kennzeichnen, in andere Ordner verschieben, in den Papierkorb legen,',
            'Mails als Notiz ablegen, Text- und Bild-Anhänge lesen,',
            'Entwürfe anlegen und Mails zum Senden vorbereiten.')
    s += bild('v8-post-postfaecher', 'Postfächer verwalten mit den beiden Schaltern für Claude.', 85)
    s += h3('Von Claude vorbereitet')
    s += p('Eine Mail, die Claude senden soll, geht ab Werk <b>nicht</b> sofort raus. Sie erscheint links unter <b>„Von Claude vorbereitet“</b>. '
           'Prüfe Empfänger und Text, dann wähle <b>„Senden“</b>, <b>„Bearbeiten“</b> oder <b>„Verwerfen“</b>. Vorbereitete Mails verfallen nach 7 Tagen, höchstens 20 warten gleichzeitig.')
    s += bild('v8-post-von-claude', 'Eine von Claude vorbereitete Mail wartet auf deine Freigabe.', 85)
    s += h3('Ohne meine Bestätigung senden')
    s += p('Wenn du willst, schaltest du je Postfach zusätzlich <b>„Claude darf ohne meine Bestätigung senden“</b> ein. Dann sendet Claude direkt. Dafür gelten feste Grenzen:')
    s += ul('höchstens <b>10 Mails je Stunde</b>,',
            'höchstens <b>5 Empfänger</b> je Mail,',
            '<b>keine Blindkopie</b> (BCC).')
    s += p('Mails mit mehr Empfängern oder mit Blindkopie warten immer unter „Von Claude vorbereitet“ auf dich. '
           'Den Schalter legst du nur im angemeldeten Browser um, nie per Anweisung im Chat. Er geht von selbst aus, wenn du „nutzen“ ausschaltest oder Server oder Anmeldung des Postfachs änderst.')
    s += achtung('Eine gefälschte Mail mit versteckten Anweisungen könnte Claude zum Versenden oder Weiterleiten bringen. Gesendetes lässt sich nicht zurückholen. '
                 'Lass den Schalter aus, wenn du nicht sicher bist. Mit der Freigabe unter „Von Claude vorbereitet“ hast du denselben Nutzen und behältst die Kontrolle.')
    s += h2('Für Firmen und Vereine')
    s += ul('Mails enthalten Daten Dritter. Schalte Claude für Postfächer mit Kunden- oder Mitgliederpost nur nach eigener Datenschutzprüfung ein (Vertrag mit Anthropic, Grundlage für die Übermittlung).',
            'Admins sehen in backsAIde weder fremde Postfächer noch Mails. Wer den Server öffnet, kommt technisch aber an alle Daten.',
            'Erlaubt ihr private Mails am Arbeitsplatz, regelt das schriftlich.',
            '„Ohne meine Bestätigung senden“ lasst ihr für solche Postfächer besser aus. Eine Mail an falsche Empfänger kann eine meldepflichtige Datenpanne sein.')
    return s


# ---------------------------------------------------------------- 5. Module und Erweiterungen
def kap_module(pf):
    s = p('backsAIde besteht aus einem <b>Kern</b> (Notizen, Tresore, Teilen, Verschlüsselung, Sicherung, Anmeldung) und <b>15 Modulen</b>. '
          'Du schaltest nur ein, was du brauchst. So bleibt die Oberfläche übersichtlich.')
    s += h2('Module')
    s += p('Die Module sind: Graph, Formeln und Diagramme, PDF-Betrachter, Vorlagen und Tagesnotizen, Ansichten, Pinnwand, Import und Umzug, Aufgaben, Kleine Helfer, '
           'Claude-Zugang, Skill-Bibliothek, Agenten-Cockpit, Team-Chat, Bewerbungen und E-Mail. Alle stecken schon im Programm, nichts wird nachgeladen.')
    s += bild('v8-module', 'Verwaltung, Module: ein Haken je Modul.', 85)
    s += ul('<b>Neuer Server:</b> Nach der Einrichtung fragt backsAIde einmal, wie du es nutzen willst: „Nur Notizen“, „Mit KI-Agent“, „Team“ oder „Selbst zusammenstellen“.',
            '<b>Für den ganzen Server (Admin):</b> Menü, Verwaltung, Module. Ein Haken gibt ein Modul für alle frei.',
            '<b>Für dich selbst:</b> Menü, Einstellungen, Module. Freigegebene Module schaltest du für dich aus und wieder ein. Claude-Zugang und Bewerbungen entscheidet der Admin für alle.')
    s += merke('„Aus“ heißt: Das Modul verschwindet aus Menü, Leiste und Befehlen, und Claude sieht seine Werkzeuge nicht mehr. <b>Gelöscht wird nichts.</b> Einschalten bringt alles zurück.')
    s += p('Der <b>Claude-Zugang</b> ist der Konnektor für claude.ai, Claude Desktop und die App. Claude im Agenten-Cockpit gehört zum Modul Agenten-Cockpit und läuft auch, wenn der Konnektor aus ist.')
    s += h3('Weitere MCP-Server für das Cockpit')
    s += p('Unter Einstellungen, Module, ganz unten, trägst du weitere Dienste für Claude im Cockpit ein: Name, Webadresse (https) und, falls nötig, den Schlüssel. '
           'Der Schlüssel liegt verschlüsselt auf dem Server und wird nicht wieder angezeigt. Was Claude über diese Dienste liest, geht an Anthropic und an den Dienst.')
    s += h2('Erweiterungen')
    s += p('Erweiterungen fügen kleine Funktionen hinzu, ohne die Sicherheit aufzugeben. Jede läuft in einem eigenen, abgeschotteten Rahmen ohne Zugriff auf deine Anmeldung. Eine Erweiterung darf nie mehr als du selbst.')
    s += bild('v8-erweiterungen', 'Einstellungen, Erweiterungen.', 85)
    s += schritte('Öffne <b>Einstellungen, Erweiterungen</b>.',
                  'Ab Werk ist jeder Tresor im <b>eingeschränkten Modus</b>, dann läuft keine Erweiterung. Nur Besitzer eines Tresors schalten ihn aus.',
                  'Bei der gewünschten Erweiterung „Einschalten …“ wählen. Ein Dialog zeigt alle Rechte in Klartext. Du bestätigst genau diese.')
    s += p('Mitgeliefert sind:')
    s += ul('<b>Wortzahl</b> in der Statusleiste,',
            '<b>Fußnoten</b> in der rechten Leiste, ein Klick springt zur Stelle,',
            '<b>Aufgaben</b> mit Fälligkeit 📅, Start 🛫, Wiederholung 🔁 wie „jede Woche“ und Listen fälliger Aufgaben,',
            '<b>Tabellen bearbeiten</b>: ausrichten, Zeilen und Spalten einfügen, sortieren,',
            '<b>Agenten-Cockpit</b> (besondere Rechte, siehe eigenes Kapitel).')
    s += p('Die Befehle der Erweiterungen findest du in der Befehlsliste (Strg+P) und im Menü einer Notiz.')
    s += ul('Kommt eine neue Version mit anderen Rechten, ist sie aus, bis du sie neu bestätigst.',
            'Unter „Meine Geheimnisse“ hinterlegst du zum Beispiel einen API-Schlüssel. Die Erweiterung kennt nur den Namen, nie den Wert.',
            'Claude darf deine Geheimnisse nur nutzen, wenn du unter der Erweiterung „Claude darf Geheimnisse dieser Erweiterung nutzen“ einschaltest. Ab Werk ist das aus.')
    s += tipp('Siehst du „Nur Besitzer dieses Tresors können Erweiterungen ein- und ausschalten“? Dann bitte einen Besitzer des Tresors darum, oder nutze die Erweiterung in deinem persönlichen Tresor.')
    return s


# ---------------------------------------------------------------- 6. Schlüssel, Geräte und Sicherheit
def kap_sicherheit(pf):
    s = p('Deine Notizen sind mit deinen Schlüsseln verschlüsselt. Dieses Kapitel zeigt, wie du Geräte verwaltest, dich schützt und im Notfall wieder hineinkommst.')
    s += h2('Geräte und Schlüssel')
    s += p('Jedes Gerät und jede Claude-Verbindung hat einen <b>eigenen Schlüssel</b>. Unter <b>Menü, Schlüssel, Reiter Geräte</b> siehst du alle mit Art und „zuletzt benutzt“.')
    s += bild('v8-geraete', 'Geräte und Schlüssel mit „zuletzt benutzt“.', 90)
    s += h3('Neues Gerät verbinden')
    s += p('Unter <b>Menü, Schlüssel, „Gerät verbinden“</b> wählst du „Android-Handy“ oder „iPhone“ (QR-Code) oder „Anderes Gerät (Code)“ (Koppelcode wie ' + k('ABCD-EFGH') + ', 10 Minuten gültig, nur einmal). '
           'Seit 8.2 fragt backsAIde dabei nach einem frischen Code deiner Authenticator-App, ebenso beim Erzeugen eines Claude-Schlüssels. So reicht eine fremde, offene Browser-Sitzung allein nicht.')
    s += bild('v8-koppeln-code', 'Koppelcode erzeugen mit Abfrage des Authenticator-Codes.', 75)
    s += h3('Ein Gerät sperren')
    s += p('Handy verloren oder PC verkauft? Klicke beim Gerät auf <b>„Sperren“</b>. Das Gerät verliert sofort den Zugang. '
           'Seit 8.2 bekommst du dabei einen <b>neuen Benutzerschlüssel</b>. Deine übrigen Geräte stellen bei ihrer nächsten Nutzung von selbst um, du musst nichts tun.')
    s += h2('Zwei-Faktor-Anmeldung')
    s += p('Zusätzlich zum Schlüssel fragt backsAIde nach einem 6-stelligen Code aus einer Authenticator-App (zum Beispiel Google Authenticator, Microsoft Authenticator, Aegis, 2FAS). '
           'Ein gestohlener Schlüssel allein reicht dann nicht. Auf neuen Servern ist sie Pflicht.')
    s += ul('Ein <b>Browser</b> braucht bei jeder neuen Sitzung einen Code. Die Sitzung hält höchstens 30 Tage und endet bei einem Neustart des Servers.',
            'Die <b>App</b> und Claude-Schlüssel gelten nach der ersten Freigabe ohne neuen Code.',
            'Jeder Code gilt nur einmal. Nach fünf falschen Codes wartet der Server zunehmend länger.',
            'Die Codes hängen an der Uhrzeit. Die Uhr von Handy und Server muss stimmen.')
    s += p('Auf einem älteren Server schaltest du sie unter <b>Menü, Schlüssel, Reiter „Zwei-Faktor“</b> ein: QR-Code scannen, ersten Code eingeben.')
    s += h2('Notfall-Codes und Reserveschlüssel')
    s += p('Beim Einrichten der Zwei-Faktor-Anmeldung zeigt backsAIde <b>10 Notfall-Codes</b>, nur ein einziges Mal. Jeder ersetzt einmal den Code aus der App, falls dein Handy weg ist. '
           'Schreib sie auf und bewahre sie getrennt vom Handy auf.')
    s += p('Der <b>Reserveschlüssel</b> hilft, wenn alle Geräte weg sind. Erzeugen unter <b>Menü, Schlüssel, Reiter Reserveschlüssel</b>, aufschreiben oder ausdrucken, dann „Aufgeschrieben“ bestätigen. '
           'Erst dann gilt er, ein älterer wird ungültig. Er zeigt keine Notizen, kann aber verlorene Geräte sperren und ein neues Gerät verbinden. Er funktioniert nur im Browser.')
    s += achtung('Der Reserveschlüssel ist ein Generalschlüssel: Wer ihn hat, kann auch die Zwei-Faktor-Anmeldung zurücksetzen. Bewahre ihn auf wie einen Tresorschlüssel, nicht als Datei im Download-Ordner oder in einer Cloud.')
    s += tipp('Auch den Reserveschlüssel verloren? Dann erzeugt jemand mit Zugang zur Konsole des Servers einen Notfallcode (Kapitel „Hilfe bei Problemen“). Daraus entsteht ein Reserveschlüssel, der nach 48 Stunden gilt.')
    s += h2('Hauptschlüssel erneuern (Admin)')
    s += p('Der <b>Hauptschlüssel</b> schützt die Daten des ganzen Servers. Erneuere ihn, wenn ein Admin gegangen ist oder ein Admin-Gerät abhandenkam. '
           'Dann kann jemand mit dem alten Hauptschlüssel und einer alten Kopie der Daten spätere Kopien nicht mehr lesen.')
    s += bild('v8-hauptschluessel', 'Verwaltung, Geräte: Hauptschlüssel erneuern.', 85)
    s += schritte('Öffne <b>Menü, Verwaltung, Reiter Geräte</b>, Bereich „Hauptschlüssel“, und klicke <b>„Hauptschlüssel erneuern“</b>.',
                  'Der neue Schlüssel gilt nach dem nächsten Neustart. Klicke <b>„Jetzt neu starten“</b>. Kann sich der Server nicht selbst neu starten, sagt backsAIde, wie du ihn neu startest.',
                  'Beim Neustart verschlüsselt der Server alles neu und bleibt so lange gesperrt. Bei vielen Anhängen dauert das einige Minuten. Wähle eine ruhige Zeit.',
                  'Melde danach jedes Admin-Gerät einmal an und erzeuge einen neuen Reserveschlüssel.',
                  'Mach gleich eine <b>neue Datensicherung</b>. Ältere Sicherungen spielst du nur mit einem Gerät oder Reserveschlüssel zurück, die es damals schon gab.')
    s += h2('Server-Ausweis: Ist das wirklich mein Server?')
    s += p('Jeder backsAIde-Server hat einen eigenen <b>Ausweis</b>, einen Schlüssel, der den Server nie verlässt. Die Handy-App und der Rechner-Agent bekommen ihn beim Koppeln mit und prüfen ihn <b>vor jedem Senden</b>. Antwortet unter deiner Adresse ein anderer Server, etwa in einem fremden WLAN, schicken sie nichts, weder Schlüssel noch Notizen, und zeigen eine rote Warnung.')
    s += schritte('Den Ausweis siehst du unter Menü, „Über backsAIde und Export“, „Server-Ausweis“. Die Zeichenfolge ist auf allen deinen Geräten gleich.',
                  'Für Claude legst du dort ein <b>Kontrollwort</b> fest (6 bis 60 Zeichen, kein Passwort von dir) und kopierst den angezeigten Text in die Anweisungen von Claude: auf claude.ai unter Einstellungen, Profil; in Claude Code in die CLAUDE.md.',
                  'Claude fragt dann zu Beginn jeder Sitzung den Server mit dem Werkzeug „server_ausweis“ und vergleicht. Ein fremder Server kennt das Kontrollwort nicht.')
    s += p('Zusätzlich schaut der Server zweimal am Tag in die öffentlichen Zertifikatslisten. Hat jemand ein Zertifikat für deine Adresse bekommen, das dein Server nie gezeigt hat, wird Verwaltung, Zustand, „Fremde Zertifikate“ rot, und der Alarm meldet es.')
    s += wichtig('Im normalen Browser kann sich backsAIde nicht selbst prüfen: Eine gefälschte Seite würde einfach „alles in Ordnung“ zeigen. Unterwegs nimm darum die App.')
    s += h2('Aufwecken aus dem Standby')
    s += p('Läuft dein Server auf einem PC, Mac oder NAS, der schlafen geht, wecken ihn der Rechner-Agent und die App im Heimnetz von selbst (Wake-on-LAN). Antwortet er nach 90 Sekunden immer noch nicht, kommt die Warnung, dass er vermutlich ganz aus oder ohne Netz ist. In der App warten deine Änderungen auf dem Handy. Ein Raspberry Pi schläft nie.')
    s += ul('<b>Weckbar machen (Windows):</b> Verwaltung, Zustand zeigt, ob eine Netzwerkkarte das Wecken erlaubt. Sonst im Geräte-Manager bei der Netzwerkkarte unter Energieverwaltung und Erweitert „Wake on Magic Packet“ einschalten, dazu im BIOS „Wake on LAN“. Über Kabel klappt es fast immer, über WLAN oft nicht.',
            '<b>Unterwegs</b> erreicht ein Weckpaket dein Heimnetz nicht. Dann hilft der Router (FRITZ!Box: „Diesen Computer automatisch starten, sobald aus dem Internet darauf zugegriffen wird“ oder die MyFRITZ!App) oder ein <b>Weckposten</b>: ein zweites backsAIde-Gerät, das immer läuft, zum Beispiel ein Pi. Beides richtest du unter Verwaltung, Zustand, „Aufwecken aus dem Standby“ ein.')
    s += h2('Automatische Abmeldung')
    s += p('Nach <b>10 Minuten</b> ohne Eingabe meldet der Browser dich ab, mit verbundenem Claude im Agenten-Cockpit nach 30 Minuten. Eine Minute vorher kommt eine Warnung mit „Angemeldet bleiben“. '
           'Hintergrund-Abrufe verlängern die Sitzung nicht. Die App und Claude sind nicht betroffen.')
    s += ul('<b>Ausschalten</b> unter Einstellungen, Sitzung, „Automatische Abmeldung bei Untätigkeit“, mit einem deiner Schlüssel und einem frischen Authenticator-Code. Nur auf einem Gerät, das nur du benutzt und das eine eigene Bildschirmsperre hat.',
            '<b>Wieder einschalten</b> geht jederzeit mit einem Klick.',
            '<b>Admins</b> können das Ausschalten unter Verwaltung, Benutzer für den ganzen Server verbieten. Für Verein oder Firma ist das zu empfehlen.')
    if pf in ('LX', 'MAC', 'MS'):
        s += h2('Mit vorhandenem Webserver: Proxy-Geheimnis')
        s += p('Läuft backsAIde hinter nginx oder einem anderen Webserver, schützt seit 8.2 ein <b>Proxy-Geheimnis</b> vor gefälschten Absenderadressen. Wie du es einrichtest, steht im Kapitel „Mit vorhandenem Webserver“.')
    elif pf not in ('PI',):
        s += h2('Proxy-Geheimnis')
        s += p('Läuft backsAIde hinter einem Webserver, schützt seit 8.2 ein <b>Proxy-Geheimnis</b> vor gefälschten Absenderadressen. Wie du es einrichtest, steht im Kapitel zur Installation.')
    return s


KAPITEL = [
    ('Gemeinsam arbeiten', kap_gemeinsam),
    ('Claude verbinden', kap_claude_verbinden),
    ('Agenten-Cockpit und Rechner-Agent', kap_cockpit),
    ('E-Mail', kap_mail),
    ('Module und Erweiterungen', kap_module),
    ('Schlüssel, Geräte und Sicherheit', kap_sicherheit),
]
