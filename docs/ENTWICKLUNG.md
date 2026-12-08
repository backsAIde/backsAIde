# Entwicklerhandbuch backsAIde (ab 6.0)

Stand: 19.11.2026, Version 6.9.0 (Pakete „Kerngerüst“, „Neue Oberfläche und Editor“, „Echtzeit-Zusammenarbeit mit Yjs“, „Android auf dem gemeinsamen Kern“, „Suche und Abfrage-Engine“, „Arbeitsbereich, Graph und Darstellung“, „Vorlagen, Tagesnotizen, schnelles Erfassen“ , „Datenbank-Ansichten im Stil von Bases“, „Pinnwand (Canvas)“ und „Erweiterungssystem“ des Fahrplans `.planning/neuansatz/04-fahrplan.md`).
Dieses Dokument beschreibt, wie der Server seit 6.0 aufgebaut ist, wo welche Regel steht und wie man ihn erweitert.
Code, Kommentare und Commits sind englisch, die Doku deutsch.

**Voraussetzung seit 7.5.0: Node.js 22.13 oder neuer** (`engines` in `package.json`). Der Server speichert neue Daten
in SQLite über Nodes eingebautes `node:sqlite` (ohne Flag erst ab 22.13). `serve` prüft das beim Start (`cli.ts`) und
beendet sich auf älterem Node mit einer Meldung auf Deutsch und Englisch (Exit-Code 1, nach einem Update geht der
Start-Wrapper nach drei Fehlstarts auf das vorige Programm zurück). Die Einzeldatei wird weiter für `node20` gebündelt,
damit ein altes Node diese Meldung zeigt statt eines Syntaxfehlers; `mcp` und `rechner` laden `node:sqlite` nie. Die
Installer (Linux, Mac, Windows-Server, Pi) holen ein offizielles Node 22 von nodejs.org, wenn das vorhandene älter als
22.13 ist; das NAS-Abbild ist `node:22-bookworm-slim`, der Rechner-Agent bringt Node 24 mit.

## 1. Schnellstart

```
npm ci
npx tsc -b              # Typen bauen (der Server liest core und importer aus deren dist/)
npm test                # alle Tests (node:test über tsx, mit den JSX-Einstellungen der Oberfläche)
npm run test:e2e        # Browser-Tests (Playwright) gegen dist/backsaide-server.cjs; vorher build:ui und build:server
                        # (x-live.spec.ts läuft als letzte Datei: sie legt einen Tresor „Live“ an)
npx eslint packages     # Lint, kein `any` im Quellcode
npm run build:ui        # Weboberfläche bündeln und in den Server einbetten
npm run build:server    # Einzeldatei dist/backsaide-server.cjs
npm start               # Server aus dem Quelltext (BSA_DATA, BSA_PORT ...)
```

`npm run check` macht UI-Bau, Typen, Lint und Tests in einem Lauf. Tests, die einen Server brauchen, starten ihn
selbst auf einem freien Port und legen ihre Daten in einem Temp-Ordner ab.

## 2. Pakete

| Paket | Inhalt |
|---|---|
| `packages/core` | Gemeinsamer Kern ohne Node-Abhängigkeiten: Eigenschaften (`frontmatter.ts`), Metadaten einer Notiz (`meta.ts`), Link-Auflösung wie Obsidian (`links.ts`), Drei-Wege-Abgleich (`merge.ts`), seit 6.4 die Such- und Abfrage-Engine (`query/`, Abschnitt 20). Wird ab 6.1 auch von der Oberfläche benutzt. |
| `packages/server` | Der Server (siehe Abschnitt 3). |
| `packages/importer` | Import aus Obsidian, Logseq, Notion, HTML, ZIP/TAR (unverändert). |
| `packages/ui` | Preact-Oberfläche, seit 6.1 neu gebaut (Abschnitt 15). |
| `packages/extensions` | seit 6.9: unsere eigenen Erweiterungen (`src/<id>/`), gebaut von `scripts/build-ext.mjs` (Abschnitt 26). |
| `packages/android` | Java-Hülle der App: seit 6.3 nur noch Brücke, Netz, verschlüsselter Blockspeicher, Hintergrunddienst, Pinning, Sperre (Abschnitt 19). |

## 3. Aufbau des Servers

```
src/
  service.ts        Zusammenbau: öffnet alles mit dem Hauptschlüssel, verbindet die Dienste, Zwei-Faktor-Regeln
  app/
    keys.ts         KeyService: Schlüsselprüfung, Sitzungen, Koppelcodes, Reserve- und Notfallschlüssel, Einrichtung
    users.ts        UserService: Benutzer, Geräte, Zwei-Faktor je Benutzer, Einstellungen je Benutzer
    vaults.ts       VaultService: Tresore, Mitglieder, Ausnahmen, Claude-Regeln, Anhänge je Tresor, DIE Rechteprüfung
    notes.ts        NoteService: Lesen und Schreiben von Notizen mit Rechten, Abgleich, Umbenennen mit Links
    migrate.ts      Umstieg 5.x nach 6.0 mit Probelauf und Rückweg
  users/directory.ts  verschlüsselte Ablage von Benutzern, Geräten, Tresoren, Rechten (directory.bin)
  vaults/acl.ts     reine Funktionen der Rechteprüfung (eine einzige Stelle)
  storage/notes.ts  Notizspeicher je Tresor (Notiz-id, Versionen, Papierkorb, Grabsteine)
  storage/crdt.ts   Ablage für den Echtzeit-Stand (Schnappschuss plus gebündeltes Protokoll)
  storage/durable.ts  Schreiben mit fsync (Schlüsselwechsel, Schlüsselbunde, Verzeichnis)
  collab/           seit 6.2: Echtzeit (service.ts WebSocket und Rechte, room.ts eine offene Notiz, updates.ts Prüfung
                    eingehender Yjs-Änderungen, presence.ts Anwesenheit, textdiff.ts Text als Yjs-Änderung)
  index/vault-index.ts  Index je Tresor (Links, Rückverweise, Tags, Eigenschaften, Aufgaben)
  api/rest/         router.ts (Routentabelle, Middleware), v2.ts, v3.ts, util.ts
  api/mcp/tools.ts  Werkzeuge für Claude auf den Diensten und dem Index
  mcp.ts            MCP-Protokollteil (JSON-RPC über POST /mcp)
  reqctx.ts         Kontextobjekt je Anfrage
  http.ts           CORS, HSTS, OAuth, Routentabelle, Zusatz-Handler
  ...               crypto/, license/, mfa.ts, oauth.ts, backup.ts, export.ts usw. wie in 5.x
```

Grundsatz: **Fachlogik steht in `app/`**. REST (`api/rest`), MCP (`api/mcp`) und die Kommandozeile übersetzen nur.
Was ein Mensch über REST darf, darf Claude über MCP mit denselben Rechten, nur weiter eingeschränkt durch die
Claude-Regeln.

## 4. Datenmodell

Alles liegt im Datenordner (`BSA_DATA`). Kein Klartext außer den öffentlichen Impressumsdaten, `server-id.txt`,
`v6.json` und den Schlüsseleinträgen (Namen der Schlüssel sind lesbar).

| Datei | Inhalt | verschlüsselt mit |
|---|---|---|
| `keys.json` | Ein Eintrag je Zugangsschlüssel: seit 6.1 versiegelter **Benutzerschlüssel** (`scope: 'user'`, scrypt), bis 6.0 der Hauptschlüssel; Merkmale (Reserve, Claude, freigegeben), Such-Kennung, `named`. Dazu `admins`: der Hauptschlüssel, je Admin mit dessen Benutzerschlüssel versiegelt | Schlüssel des Eintrags / Benutzerschlüssel |
| `keyrings/<Benutzer>.bin` | seit 6.1: die Datenschlüssel genau der Tresore, in denen der Benutzer Mitglied ist | Benutzerschlüssel |
| `directory.bin`, `meta/directory.copy` | Benutzer, Geräte (Schlüssel zu Benutzer), Tresore mit ihrem versiegelten Datenschlüssel, Mitgliedschaften, Ausnahmen, Claude-Regeln, Zuordnung der Anhänge zu Tresoren. Zwei Kopien mit Zähler, die neuere gewinnt | Hauptschlüssel |
| `vaults/<id>/notes/` | Notizen des Tresors, Dateiname HMAC der Notiz-id, `hist/` mit bis zu 50 Versionen je Notiz | Tresorschlüssel |
| `vaults/<id>/index.bin` | Schnappschuss des Index | Tresorschlüssel |
| `vaults/<id>/crdt/` | seit 6.2: Echtzeit-Stand je Notiz (Schnappschuss mit Epoche, Protokoll gebündelter Änderungen), nie Anwesenheit | Tresorschlüssel |
| `vaults/<id>/chat.sqlite` | seit 7.5.0: Chat eines geteilten Tresors (SQLite, Abschnitt Speicher unten), eine Zeile je Nachricht, jede einzeln verschlüsselt (AAD Tresor und Nachrichten-id), Zähler und Lesemarken verschlüsselt; im Klartext nur die zufälligen Nachrichten-ids und die laufende Nummer. Das `chat.bin` der ersten 7.5-Stände wird einmal übernommen und gelöscht | Tresorschlüssel |
| `vaults/<id>/.index.sqlite` | seit 7.4.5: Index-Zwischenspeicher (256 verschlüsselte Zeilen), nie in der Sicherung, wird bei Bedarf neu gebildet | Tresorschlüssel |
| `files/` | Anhänge, inhaltsadressiert (wie 5.x) | Hauptschlüssel |
| `license.bin`, `meta/license.copy` | Lizenz (wie 5.x) | Hauptschlüssel |
| `mfa.bin` | Zwei-Faktor des ersten Admins (wie 5.x) | Hauptschlüssel |
| `mfa/<id>.bin`, `settings/<id>.bin` | Zwei-Faktor und Einstellungen weiterer Benutzer | Hauptschlüssel |
| `settings.bin` | Einstellungen des ersten Admins | Hauptschlüssel |
| `v6.json` | Kennzeichen „Format 6.0“, Herkunft (neu oder 5.x) | Klartext |
| `v5-archiv/` | nach dem Umstieg: die 5.x-Dateien und die Sicherung `sicherung-vor-6.0.bsa` | wie vorher |

Begriffe:

- **Benutzer**: Person mit Anzeigename und Serverrolle `admin` oder `member`. Der erste Admin („Besitzer“) ist an
  `mfaFile: 'mfa.bin'` erkennbar; er bleibt immer Admin und kann nicht gelöscht werden.
- **Gerät**: ein Zugangsschlüssel, gehört genau einem Benutzer. Art `app`, `claude` oder `reserve`. Reserve- und
  Notfallschlüssel gehören dem ersten Admin.
- **Tresor**: `personal` (genau einer je Benutzer, nur er ist Besitzer) oder `shared`. Jeder Tresor hat einen eigenen
  Datenschlüssel; beim Löschen eines Tresors fällt der Schlüssel aus `directory.bin`, die Dateien werden gelöscht.
- **Mitgliedschaft**: Rolle `owner`, `editor` oder `reader` in einem Tresor.
- **Ausnahme**: für einen Benutzer auf einem Ordner (Pfad-Präfix, ganze Teile) oder einer Notiz (id), Rolle oder `none`.
  Seit 6.2 nur für Mitglieder wirksam; wer den Tresor verlässt, verliert seine Ausnahmen im selben Schritt (IR-3).
- **Claude-Regel**: für einen Claude-Schlüssel auf Tresor und Ordner: `none`, `read`, `append`, `write`.

### Schlüsseltrennung je Person (seit 6.1, Gegenkontrolle 6.0 Fund 4)

- Jeder Benutzer hat einen Benutzerschlüssel (im Verzeichnis mit dem Hauptschlüssel versiegelt, `users[].sealedKey`). Seine
  Zugangsschlüssel versiegeln nur ihn. Den Hauptschlüssel erreichen nur Admins (`keys.json` `admins`).
- `app/keyrings.ts` hält je Benutzer einen Schlüsselbund mit den Datenschlüsseln seiner Tresore aktuell (bei Anlegen,
  Mitgliedschaft, Löschen, Schlüsselwechsel, beim Entsperren für alle).
- Ein Mitglied mit Schlüssel und Kopie des Datenordners öffnet also nur seine Tresore. Verzeichnis, Lizenz,
  Zwei-Faktor-Daten und Anhänge (Hauptschlüssel) bleiben ihm verschlossen, auch die eigenen Anhänge.
- Verlässt jemand einen Tresor (Mitgliedschaft entfernt, Benutzer gelöscht), bekommt der Tresor einen neuen Schlüssel
  (`VaultService.rotate`): alle Notizen und Versionen werden nach `notes.new` neu verschlüsselt, der neue Schlüssel wird
  mit dem alten als Merker (`prevKey`) eingetragen, dann wird getauscht. Ein Abbruch dazwischen wird beim nächsten Öffnen
  beendet. Der CRDT-Stand (ab 6.2) wird dabei verworfen und aus dem Text neu gebildet.
- Rollenwechsel: Befördern gibt dem Benutzerschlüssel den Hauptschlüssel, Zurückstufen nimmt ihn weg. Ein früher
  kopierter Datenordner bleibt für den Ehemaligen mit dem alten Stand offen (Kryptografie kann nichts zurückholen).
- Schlüssel aus 6.0 und 5.x werden beim nächsten erfolgreichen Gebrauch umgestellt (`KeyService.convert`); bis dahin
  versiegeln sie noch den Hauptschlüssel. Wiederherstellen einer Sicherung nimmt nur Schlüssel von Admins an.
- Der fällige Wechsel wird mit der Änderung der Mitglieder vermerkt (`rotatePending`) und beim Start nachgeholt, falls
  er nicht durchlief; je Tresor läuft nur einer zugleich.
- Grenze: Ausnahmen „kein Zugriff“ auf Ordner wirken nur in der Software; ein Mitglied hält den Schlüssel des ganzen
  Tresors. Die Verwaltung zeigt Geräte mit Schlüsseln von vor 6.1 (`legacy`), die noch den Hauptschlüssel öffnen.
- Gesperrter Server: Ein richtiger Mitgliedsschlüssel bekommt `admin_only` und wird bis zum Entsperren gemerkt, ohne
  weiteren scrypt-Lauf (Fund 11).

### Schlüsselwechsel (seit 8.2.1, Sicherheitsprüfung 8.2 B1 bis B3)

- `keys.json` wird dauerhaft geschrieben (Temp-Datei mit Zufallsteil, fsync, Umbenennen, Ordner-fsync).
- **Benutzerschlüssel** (`KeyService.revoke`, `Service.rekeyUserWith`): Sperren eines Zugangsschlüssels vermerkt im selben
  Schreibvorgang den Benutzer in `keys.json` `rekeyUsers`. Dann: neuer Benutzerschlüssel im Verzeichnis (der alte wandert
  nach `users[].prevKeys`), Schlüsselbund neu versiegelt, Admin-Kopien abgeglichen, alle übrigen Einträge des Benutzers
  mit `rewrap: true` markiert, Benutzer aus `rekeyUsers` entfernt. Ein Abbruch wird beim nächsten Entsperren nachgeholt.
  Ein markierter Eintrag wird bei seinem nächsten erfolgreichen Gebrauch mit dem aktuellen Benutzerschlüssel neu
  versiegelt (`KeyService.rewrap`, braucht das Token). Sind keine Einträge mehr markiert, fallen `prevKeys` und deren
  Admin-Kopien weg (`dropFinishedPrev`). Admin-Kopien gibt es für aktuellen und frühere Schlüssel eines Admins, damit ein
  noch nicht umgestellter Schlüssel (auch der Reserveschlüssel auf Papier) einen gesperrten Server weiter öffnet.
- **Admin-Kopien** (`Keystore.syncAdminKeys`): Admins bekommen Kopien für alle ihre Schlüssel, alle anderen Personen
  verlieren sie (Zurückstufen); beim Löschen einer Person gehen ihre Kopien vor dem Austrag aus dem Verzeichnis.
  Kopien, die keinem bekannten Schlüssel gehören, bleiben (lieber eine überzählige Kopie als ein ausgesperrter Admin).
- **Hauptschlüssel** (`Service.stageMasterRotation`, `crypto/rotate-master.ts`): Ein Admin bereitet im Browser einen
  neuen Hauptschlüssel vor (`keys.json` `nextAdmins`, je Admin-Schlüssel versiegelt). Beim nächsten Entsperren wird vor
  dem Öffnen aller Speicher alles Hauptschlüssel-Verschlüsselte neu verschlüsselt (Verzeichnis samt Benutzer- und
  Tresorschlüsseln, Lizenz, Betreiber, Zwei-Faktor, Einstellungen, Vorgänge, Arbeitsbereich, Erweiterungen samt
  Sicherheitsprotokoll, Skills und Anhänge mit neuen Dateinamen, Bewerbungen), jede Datei idempotent („öffnet mit neu:
  fertig; mit alt: neu schreiben; mit keinem: so lassen“). Dabei werden alle Tresore für einen neuen Datenschlüssel
  markiert (`rotatePending`). Erst danach wird `nextAdmins` zu `admins`, im selben Schreibvorgang kommen alle Benutzer
  nach `rekeyUsers` (wer den alten Hauptschlüssel hatte, kannte alle Benutzer- und Tresorschlüssel). Beim weiteren
  Entsperren wechseln so alle Tresor- und Benutzerschlüssel über die vorhandenen Wege. Ein Abbruch wird beim nächsten
  Entsperren fortgesetzt. Abgelehnt, solange Schlüssel aus 6.0 und älter (den Hauptschlüssel selbst versiegelnd)
  bestehen. `/v2/master-key` meldet `waitingKeys`: Admin-Schlüssel, die noch einen früheren Benutzerschlüssel versiegeln.
- Beim Abschluss wird der alte `trial`-Eintrag neu versiegelt, und die früheren Hauptschlüssel (höchstens 10) bleiben mit
  dem aktuellen versiegelt in `keys.json` `retired`, nur für den Rücksicherungs-Test älterer Sicherungen
  (`directory: 'old-key'`; ohne passenden Schlüssel `'other-key'`, kein Fehlschlag). „Jetzt neu starten“
  (`POST /v2/master-key/restart`) gibt es nur mit `BSA_RESTART_AFTER_UPDATE=1` (Dienstverwaltung startet neu); sonst ein Hinweis.
- Anhänge: Name und Zeit des Hochladens je Tresor (`directory.fileInfo`, `VaultService.fileView`); ohne Eintrag bei
  einem geteilten Anhang ein neutraler Name.

## 5. Rechte

Die einzige Prüfstelle ist `vaults/acl.ts` (`accessOf`, `allowed`), aufgerufen über `VaultService.can()`.

0. Seit 6.2: Ohne Mitgliedschaft gibt es keine Rechte in einem Tresor, auch nicht durch Ausnahmen (Gegenkontrolle 6.1, IR-3).
1. Besitzer (`owner`) eines Tresors haben immer alle Rechte darin, keine Ausnahme sperrt sie aus.
2. Sonst gilt die spezifischste Regel: Ausnahme auf der Notiz vor der tiefsten Ordner-Ausnahme vor der Mitgliedschaft.
3. Rollen: `reader` liest, `editor` liest und schreibt, `owner` verwaltet zusätzlich Mitglieder und Ausnahmen.
4. Server-Admins haben **keine** verdeckten Rechte in Tresoren. Sie legen Benutzer und geteilte Tresore an (und sind
   dann deren Besitzer); in fremde Tresore kommen sie nur, wenn ein Besitzer des Tresors sie einträgt. Löscht ein Admin
   einen Benutzer, der einziger Besitzer eines geteilten Tresors war, wird der erste Admin dessen Besitzer.
5. Claude: Rechte des Benutzers, zusätzlich beschnitten durch die Claude-Regeln (tiefster Ordner gewinnt, sonst
   `append` im persönlichen Tresor und seit 6.1 `none` in geteilten Tresoren). Lesen braucht `read`, Anhängen und neue
   Notizen `append`, Ersetzen, Löschen, Umbenennen, Wiederherstellen `write`. Claude verwaltet nie; Claude-Schlüssel
   kommen auf keinen Schlüssel-, Geräte-, Einstellungs-, Lizenz- oder Verwaltungsweg (seit 6.1 auch ohne Zwei-Faktor).
6. Was jemand nicht lesen darf, ist für ihn nicht da: 404 statt 403 bei Notizen und Tresoren, keine Treffer in Suche,
   Tags, Eigenschaften, Aufgaben, Änderungsliste, Export. Ein Link auf eine solche Notiz sieht aus wie ein Link auf eine
   fehlende Notiz (`unresolved`); jeder Schreibversuch auf sie antwortet 404. Abweichung von Fahrplan B.3 („kein Zugriff“),
   weil sonst jeder mit Schreibrecht durch einen Link `[[Vermutung]]` prüfen könnte, welche verborgenen Notizen es gibt.
   Bleibt: Beim Umbenennen kann ein gleichnamiger verborgener Notizname den neuen Link länger machen (der Link muss für
   alle Leser richtig auflösen). Seit 6.1: `/resolve` löst nur unter den lesbaren Notizen auf; Grabsteine von
   Verschieben und endgültigem Löschen tragen `of` (die id der Notiz davor) und sind mit deren Regeln verborgen; der
   Ereignisstrom und die Cursor von v3 zählen nur sichtbare Änderungen; eine neu angelegte Notiz auf dem Pfad einer
   gelöschten bekommt eine neue id (nur Wiederherstellen behält sie); Anhänge löscht nur, wer jede Notiz ändern darf,
   die sie benutzt.
7. Anhänge (seit 6.2, IR-1): Lesen darf einen Anhang, wer den Ordner lesen darf, in den er hochgeladen wurde
   (`?folder=` beim Hochladen, gespeichert in `directory.homes`; ohne Angabe die Tresorwurzel), **und** jede Notiz, die
   ihn benutzt (per Hash oder per Dateiname). Die strengste Antwort gewinnt; eine eigene Notiz, die den Namen nennt,
   öffnet nichts. Hochladen in einen Ordner braucht dort das Recht zum Anlegen.
8. Links für Personen, die nicht alles lesen dürfen (seit 6.2, IR-2): ausgehende Links, offene Links, Rückverweise und
   der neue Linktext beim Umbenennen werden unter den lesbaren Notizen aufgelöst (`VaultIndex.viewFor`), als gäbe es
   die verborgenen nicht. Umbenennen meldet keine Zahl verborgener Notizen mehr.

Rechte-Tests: `test/multiuser.test.ts` (Tabelle der Regeln, Matrix über REST v2/v3, Index, Suche, Änderungsliste,
Export, Anhänge und MCP), `test/mcp.test.ts` (Claude-Regeln).

## 6. Anfrageweg

1. `http.ts`: CORS (nur eigene Herkunft, `BSA_CORS_ORIGINS` für Browser-MCP-Werkzeuge), HSTS, OAuth für Claude.
   WebSocket-Upgrades gehen an `collab/service.ts` (Abschnitt 17), alles andere Upgrades bekommt 404.
2. `router.match()` sucht die Route in der Tabelle (`api/rest/v2.ts`, `api/rest/v3.ts`).
3. `Router.run()` führt die Middleware aus, in dieser Reihenfolge:
   Anmeldung (`signIn`: Cookie oder Schlüssel, Drosselung, Zwei-Faktor; seit 6.2 bei Cookie und ändernder Methode
   eigene `Origin` oder `Sec-Fetch-Site: same-origin` Pflicht, sonst 403 `cross_origin`; JSON-Rümpfe aus dem Browser nur
   mit `content-type: application/json`, sonst 415), Reserve-Sperre, Kontext bauen
   (`setAuth`, danach eingefroren), `noClaude`, `browserOnly`, `admin`, Lizenz-Tor (`device: none|touch|enforce`).
4. Die Route bekommt `Call` mit `session`, `auth` (eingefroren) und `principal` und ruft die Dienste auf.

**Kontextobjekt** (`reqctx.ts`): `auth` enthält Benutzer, Rolle, Schlüssel-id, Art des Zugangs (`browser`, `app`,
`claude`), Reserve und Claude. Es wird genau einmal gesetzt und kann danach nicht ersetzt werden. Header des Clients
(`X-Device`, `X-Device-Label`, `X-Device-Secret`) werden nur einmal in den Lizenzteil des Kontexts gelesen und zählen
nie als Identität.

**Neue Route anlegen**: Eintrag in `v3Routes()` mit `method`, `path` (Text oder RegExp, Gruppen werden zu `params`),
den nötigen Schaltern und `run`. Tresor-Routen beginnen mit `vaultOf(c)` (404, wenn der Tresor nicht sichtbar ist);
jede Notiz-Operation geht durch `NoteService`, das die Rechte ein zweites Mal prüft.

## 7. Schlüssel, Anmeldung, Zwei-Faktor

- **Tokenformat 6.0**: `<16 Hex-Zeichen Schlüssel-id>.<43 Zeichen>`. Die id im Token nennt den einen Eintrag: genau ein
  scrypt-Lauf je Prüfung, keiner bei unbekannter id, und solche Einträge (`named`) werden in der Suchschleife für alte
  Schlüssel nie probiert. Schlüssel im 5.x-Format (43 Zeichen) gehen weiter (Such-Kennung seit 5.6.2, sonst die
  langsame Schleife für Einträge ohne Kennung). Treffer laufen in einer eigenen Bahn (`hitGate`), Fehlversuche in der
  serverweit begrenzten Bahn (`kdfGate`).
- **Entsperren nach Neustart**: nur Geräte von Admins (`Service.mayUnlock`). Ein Mitglied bekommt `503 server_locked`
  mit `adminOnly: true`; der Hauptschlüssel wird dabei nicht übernommen.
- **Weitere Benutzer**: Ein Admin legt sie an (`POST /v3/users`, nur im Browser) und bekommt einen Koppelcode, der an
  den Benutzer gebunden ist (`pairings.json`, Feld `u`). Das Gerät koppelt sich mit `POST /v2/pair`, muss dann die
  Zwei-Faktor-Anmeldung einrichten (`mfa_setup_required` bis dahin). Keine Passwörter.
- **Gerätefreigabe** (Befund 9 der Gegenkontrolle 5.6.2): Eine App gilt nicht mehr als freigegeben, nur weil sie eine
  bekannte `X-Device`-id schickt. Bei der Freigabe (Code, Koppelcode, Einschalten der Zwei-Faktor-Anmeldung) erzeugt
  der Server ein Geräte-Geheimnis, schickt es einmal (`X-Device-Secret` im Antwort-Header, bei `/v2/mfa/verify` auch im
  Rumpf) und speichert nur einen Prüfwert. Die App sendet es danach bei jeder Anfrage als `X-Device-Secret`. Geräte,
  die vor 6.0 freigegeben wurden, brauchen einmal einen Code (Antwort `totp_required` mit `upgrade: true`).
- **Claude-Konnektor (OAuth, `oauth.ts`)**: OAuth 2.1 mit PKCE (S256), feste Rücksprungadressen von Claude, dynamische
  Registrierung (seit 7.5.1 merkt sich der Server nur im Arbeitsspeicher Name und Zeitpunkt je `client_id`, höchstens 300,
  für die Anzeige beim Bestätigen; nach einem Neustart „unbekanntes Programm“). Anmeldeseite `GET /oauth/authorize`, danach Zustimmung `POST /oauth/consent`, Tausch
  `POST /oauth/token` gegen einen neuen Claude-Schlüssel (`makeClaudeKey`, ersetzt die ältere Claude-Verbindung desselben
  Zugangsschlüssels, jederzeit sperrbar). Seiten ohne Skript (CSP `default-src 'none'`). Zwei Anmeldewege:
  - **Mit Schlüssel** (`POST /oauth/login`): Zugangsschlüssel plus Zwei-Faktor-Code wie bei der Web-Anmeldung; Reserve- und
    Claude-Schlüssel werden abgelehnt.
  - **Mit angemeldetem Gerät bestätigen** (seit 7.5): `POST /oauth/device` legt zur offenen Anfrage einen Code an (8 Zeichen
    aus `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, 40 Bit, 5 Minuten, einmalig, im Speicher unter seinem SHA-256) und setzt das
    Cookie `bsa_oauth_dev` (HttpOnly, SameSite=Strict, Path=/oauth), das nur dieser Browser hat. Die Warteseite fragt per
    `<meta http-equiv="refresh">` alle 3 s `GET /oauth/device?req=…`. Bestätigt wird über REST:
    `POST /v3/claude-connect/check {code}` (zeigt Browser, Internetadresse, `sameNetwork`, Startzeit, `ageSeconds` nach
    Serveruhr und `client: {name, registeredAt} | null`, den Namen aus der dynamischen Registrierung) und
    `POST /v3/claude-connect/confirm {code, allow, totp}`; beide angemeldet über die normale Middleware, `noClaude`, ohne
    `reserve` (Reserve- und Claude-Schlüssel also nie), gedrosselt je Person (10/min) und Adresse (30/min); falscher,
    abgelaufener oder schon entschiedener Code: `404 unknown_code`. Erst wenn der Browser mit seinem Cookie wieder fragt,
    entsteht die Anmeldung (`addFlow`) für genau diese Anfrage (und damit deren PKCE-Challenge) mit dem Schlüssel des
    bestätigenden Geräts; danach kommt die gewohnte Zustimmungsseite. „Ablehnen“ schickt Claude `access_denied`.
    **Seit 7.5.1 (Sicherheitsprüfung) braucht „Erlauben“ immer einen frischen TOTP-Code** der Authenticator-App der Person
    (`totp`, 6 Ziffern; Notfallcodes nicht): ohne `400 totp_required`, falsch oder schon benutzt `401 totp_invalid`
    (jeder Zeitschritt gilt nur einmal, `lastStep` in `mfa.ts`, gedrosselt wie jede Code-Prüfung über `mfaCheck`), der
    Code wartet dann weiter. Wer keinen zweiten Faktor hat (Server ohne Pflicht), bekommt `403 mfa_required` und meldet
    sich auf der Anmeldeseite mit Schlüssel an. Ablehnen braucht keinen Code. Grund: Eine gestohlene Browser-Sitzung oder
    ein entsperrtes Handy allein dürfen keinen dauerhaften Claude-Schlüssel erzeugen, und ein Angreifer, der im eigenen
    Claude-Konto eine Verbindung zum Server des Opfers startet und ein Mitglied bittet, „den Code zu bestätigen“, braucht
    jetzt dessen App-Code (Fernphishing). Wer sich einen fremden Code und den eigenen App-Code aufschwatzen lässt, verbindet
    trotzdem ein fremdes Claude (Restrisiko wie beim Geräte-Code-Verfahren RFC 8628); dagegen steht die deutliche Warnung
    im Dialog (`ts()`: nur bestätigen, wenn man selbst gerade Claude verbindet; niemand, auch kein Admin, fragt je nach dem
    Code). Wer sich noch einrichten muss, wird von `signIn` gestoppt (`mfa_setup_required`).
    **Internetadresse hinter einem Proxy:** angezeigt wird `clientAddress()` (`netinfo.ts`). Nur mit `BSA_TRUST_PROXY=1`
    (Proxy auf demselben Rechner) bzw. zusätzlich `BSA_TRUSTED_PROXIES=<Adressen/Netze>` (Proxy anderswo, z. B. Docker)
    nimmt der Server den letzten Eintrag aus `X-Forwarded-For`; sonst steht dort die Adresse des Proxys, für beide Seiten
    gleich (`sameNetwork` dann wertlos). Tests:
    `test/oauth.test.ts`, `test/claude-connect-7.5.test.ts`, E2E `packages/ui/e2e/claude-connect-7.5.spec.ts`.
- **Displaysperre statt Code im Agenten-Cockpit (seit 8.6.0, nur Android-App):** Mit eingeschalteter
  Zwei-Faktor-Anmeldung braucht jede Claude-Sitzung auf dem Rechner der Person einen frischen Code
  (`rechnerStepUp`, Sicherheitsprüfung 8.2, D3). In der App darf stattdessen die Displaysperre des Handys bestätigen
  (Finger, Gesicht oder PIN/Muster/Passwort des Handys). Im Browser bleibt es beim Code.
  - **Schlüssel:** `FingerKey.java` erzeugt im Android-Keystore ein EC-Schlüsselpaar P-256 (Alias `bsa-finger`), nur
    zum Signieren, `setUserAuthenticationRequired(true)`, `setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG |
    AUTH_DEVICE_CREDENTIAL)` (jede einzelne Signatur verlangt eine Entsperrung) und seit der Sicherheitsprüfung 8.6.0
    `setUnlockedDeviceRequired(true)` (signiert nur bei entsperrtem Handy). Erst ab Android 11 (API 30); darunter geht
    ein solcher Schlüssel mit Geräte-PIN über `BiometricPrompt` nicht, die App fragt dort weiter nach dem Code. Die
    Abfrage ist das `BiometricPrompt` der Plattform (`android.hardware.biometrics`), keine neue Abhängigkeit;
    Berechtigung `USE_BIOMETRIC`. Laut Android-Doku macht ein neu angelegter Finger den Schlüssel nicht ungültig, sobald
    die Geräte-PIN erlaubt ist; Entfernen oder Zurücksetzen der Displaysperre schon (`KeyPermanentlyInvalidatedException`,
    die App löscht ihn dann auf dem Handy und auf dem Server). Wer die PIN des Handys kennt, kann bestätigen: so gewollt
    („Finger, sonst Gesicht/PIN“).
  - **Server (`finger.ts`, `mfa.ts`):** Der öffentliche Schlüssel (SPKI, Base64) steht als Feld `fk` am Freigabe-Eintrag
    des Geräts in der Zwei-Faktor-Datei der Person (`bound`), `fa` ist der Zeitpunkt des Einrichtens. Er gilt
    `FINGER_MAX_AGE_MS` = 90 Tage (danach `enrolled: false`, die App richtet ihn mit einem Code neu ein; ein Zeitpunkt in
    der Zukunft gilt nicht). Er lebt und stirbt mit der Freigabe: neue Freigabe des Geräts, Gerät sperren oder entfernen
    (`afterRevoke` → `mfa.forget`), Zwei-Faktor aus oder zurückgesetzt löschen ihn. Keine Änderung an Notizen oder
    anderen Datenformaten; ein älterer Server liest die Felder nicht.
  - **Wege** (alle `noClaude`, nur App: Bearer-Schlüssel mit Geräte-Geheimnis, Gerät gehört zu genau diesem Schlüssel,
    Zwei-Faktor an; Reserve-, Claude- und Agenten-Schlüssel und der Browser nie; seit der Sicherheitsprüfung 8.6.0 nur
    mit der Kopfzeile `X-BSA-Native: 1`, sonst `403 finger_unavailable`, siehe unten):
    `GET /v3/me/finger` → `{ available, enrolled, since? }`;
    `POST /v3/me/finger {publicKey, code}` richtet ein und verlangt **einen frischen Code** der Authenticator-App (sonst
    könnte eine gestohlene Sitzung ihren eigenen Schlüssel anmelden), nur P-256, sonst `400 bad_key`;
    `DELETE /v3/me/finger` entfernt (ohne Code, nimmt nur einen Weg weg);
    `POST /v3/me/finger/challenge {purpose: "rechner"}` → `{ challenge }` (`v1.rechner.<32 Zufallsbytes base64url>`, nur
    im Speicher unter SHA-256, 2 Minuten, einmalig, gebunden an Person, Zugangsschlüssel, Gerät und Zweck, höchstens 5
    offene je Person).
  - **Im Browser (Sicherheitsprüfung 8.6.0, M2):** Die Geräteliste (`GET /v2/tokens`, Feld `finger`) zeigt bei eigenen
    Geräten „Displaysperre eingerichtet seit …“; `DELETE /v3/devices/<id>/finger` entfernt sie (nur eigene Geräte, auch
    ein Admin nicht für andere, ohne Code). Jedes Einrichten und Entfernen schreibt `fingerNote` als Vorgang der Person
    („Sicherheit: Displaysperre am Handy“); ein voller oder gesperrter Speicher verliert nur die Notiz, nie die Aktion.
  - **Start:** `POST /v3/vaults/<v>/ext/<e>/terminal` nimmt statt `code` auch `finger: {challenge, signature}`. Die App
    signiert `"backsAIde-finger-v1\n" + challenge` (SHA-256 mit ECDSA, DER). `rechnerStepUp` prüft das nur für den Start
    auf dem Rechner, für keinen anderen Schritt mit frischem Code (Claude-Schlüssel, Koppelcodes bleiben beim Code).
    Jeder Fehlschlag (falsche Signatur, unbekannte, verbrauchte oder abgelaufene Challenge) zählt wie ein falscher Code
    in derselben Drossel (`mfaCheck`): `403 finger_invalid`, gesperrt `429 too_many_attempts`.
  - **App:** Nur die Java-Seite ruft die Wege unter `/v3/me/finger` (`Net.requestOwn`, setzt `X-BSA-Native: 1`); die
    Seite in der WebView erreicht sie nicht (`Net.pathAllowed`) und kann keine Kopfzeilen setzen. Brücken-Operationen
    `fingerInfo`, `fingerEnrol {code}`, `fingerProof {purpose}` (`FingerOps.java`). Java signiert nur
    eine Challenge, die es selbst beim Server geholt hat und die genau die Form des Servers hat; die Seite bekommt
    Challenge und Signatur zum Mitsenden, den privaten Schlüssel nie. Abmelden löscht den Schlüssel mit den anderen
    Keystore-Schlüsseln.
  - **Seite (`ext/terminal.ts`, `startInApp`):** In der App mit eingerichtetem Schlüssel erscheint statt des Code-Felds
    die Abfrage des Handys. Abgebrochen oder abgelehnt: der gewohnte Code-Dialog. Ohne Schlüssel bietet der Code-Dialog
    „Ab jetzt in dieser App mit Finger bestätigen …“ an (Haken vorbelegt): derselbe eine Code richtet ein, danach
    startet die Sitzung gleich mit dem Finger. Ein Server vor 8.6.0 kennt den Weg nicht: nur Code.
  - **Restrisiko:** keine Schlüssel-Bestätigung (Key Attestation). Der Server prüft nicht, dass der Schlüssel aus dem
    Hardware-Keystore eines echten Geräts mit Bindung an die Displaysperre stammt. Entwurf (Challenge über
    `setAttestationChallenge`, Kette bis zu den Google-Wurzeln, Sperrliste, Erweiterung 1.3.6.1.4.1.11129.2.1.17; zuerst
    nur protokollieren) in `.planning/agent-fingerabdruck.md`.
  - **Testbau:** `BSA_SIGNING=C:/gibt-es-nicht.json BSA_ALLOW_DEV_SIGNING=1 BSA_APK_TEST_APP=1 node scripts/build-apk.mjs`
    baut `dist/backsAIde-<v>-dev-testapp.apk` mit der Kennung `de.backsaide.app.test` und dem Namen „backsAIde Test“
    (nur mit dem Entwicklerschlüssel; lässt die APKs der Version in Ruhe, auch die echt signierte).
  - **Tests:** `packages/server/test/finger-8.6.test.ts`, `packages/ui/test/finger-8.6.test.ts`,
    `packages/ui/test/displaysperre-8.6.test.ts`, `FingerOpsTest.java`, `NetTest.java`, `apk-signing.test.ts`.
  - **Datenschutz:** Biometrische Daten verlassen das Handy nie; Android prüft Finger oder Gesicht selbst. Der Server
    speichert nur einen öffentlichen Schlüssel und einen Zeitpunkt je Gerät und sieht nur Signaturen
    (`docs/RECHTSPRUEFUNG-8.6.0.md`).
- **Pfade mit Punkt- und Leerabschnitten (seit 8.6.0, Sicherheitsprüfung 8.6.0 H1):** `http.ts` lehnt einen rohen
  Anfragepfad (bis `?` oder `#`) mit einem `.`- oder `..`-Abschnitt (auch prozentkodiert), einem leeren inneren
  Abschnitt oder einem Backslash für alle mit `400 bad_path` ab, bevor `new URL` ihn faltet. Vorher wurde etwa
  `/v2/./tokens` zu `/v2/tokens`, ein Weg, den der Filter der App für die Seite nie erlaubt; `Net.pathAllowed` lehnt
  solche Pfade jetzt ebenfalls ab. Tests: `test/raw-path-8.5.2.test.ts`, `NetTest.java`.

## 8. Notizen, Versionen, Echtzeit-Vorbereitung

- Jede Notiz hat eine stabile id (16 Hex-Zeichen). Umbenennen ändert nur den Pfad; der alte Pfad bekommt einen
  Grabstein, damit Clients, die nach Pfad abgleichen (v2, App), ihn entfernen.
- Änderungsnummern je Tresor wie in 5.x (`/v2/changes`, `/v3/vaults/<id>/changes?since=N`).
- **Schreiben ganzer Texte braucht die Basis-Revision** (`baseRev`). Ist die Notiz inzwischen anders, wird die
  Änderung drei Wege abgeglichen (Text bei `baseRev` aus den Versionen, aktueller Text, neuer Text, zeilenweise,
  `core/merge.ts`). Überschneiden sich die Änderungen, wird mit 409 abgelehnt; der Client liest neu. Anhängen
  (`append`) braucht keine Basis. MCP `write_note` verlangt zum Ersetzen `overwrite: true` und `baseRev`.
- **Yjs (seit 6.2)**: siehe Abschnitt 17. Der Markdown-Text bleibt die Wahrheit; `storage/crdt.ts` hält den Echtzeit-Stand
  je Notiz. `crdtRev` im Notizdatensatz wird nicht benutzt (der Raum gleicht beim Öffnen per Text-Diff ab).
  `NoteStore.put(..., version)`: `false` schreibt ohne neue Version (Zwischenstände einer offenen Notiz).

## 9. Index und Link-Auflösung

`index/vault-index.ts` hält je Tresor die Metadaten aller Notizen im Arbeitsspeicher und aktualisiert bei jeder
Änderung nur die geänderte Notiz sowie die Notizen, deren Links denselben Namen nennen. Ein verschlüsselter
Schnappschuss (`index.bin`) erspart beim Start das erneute Lesen unveränderter Notizen. Messung (Windows-PC, 18.11.2026):
10.000 Notizen in 0,5 s aufgebaut, Rückverweise 0,008 ms je Abfrage. Auf dem Pi 4 noch nicht gemessen.

Erfasst werden (`core/meta.ts`): Wiki-Links, Markdown-Links, Einbettungen, Links in Eigenschaften, Überschriften,
Block-IDs `^id`, Tags (Text und Eigenschaft `tags`, verschachtelt), Eigenschaften mit Typ, Aliase, Aufgaben, Fußnoten,
Anhänge `bsa:HASH`. Nicht ausgewertet wird Text in Codeblöcken, Inline-Code und `%%Kommentaren%%`.

Regeln der Link-Auflösung (`core/links.ts`), so wie Obsidian sie beschreibt und zeigt:

1. Leeres Ziel (`[[#Überschrift]]`) ist die Notiz selbst.
2. Führender `/` heißt Tresor-Wurzel (nur genauer Pfad). Backslash zählt als Schrägstrich. `.md` ist optional.
3. `./x` und `../x` gelten nur relativ zum Ordner der verlinkenden Notiz.
4. Sonst: alle Dateien, deren Pfad (ohne `.md`, Groß/Klein egal) gleich dem Ziel ist oder an einer Ordnergrenze damit
   endet. Genaue Schreibweise vor anderer Schreibweise, dann gleicher Ordner wie die verlinkende Notiz, dann die
   wenigsten Ordner, dann der kürzere Pfad, dann alphabetisch.
5. Namen mit Punkt (`Punkt.im.Namen`) werden erst als Datei mit dieser Endung, dann als Notiz gesucht.
6. **Aliase lösen keine Links auf** (wie in Obsidian; `[[Alias]]` bleibt offen, Obsidian schreibt beim Auswählen
   `[[Notiz|Alias]]`). Aliase dienen Vorschlägen und unverlinkten Erwähnungen.
7. Unterpfade: `#Überschrift` (Satzzeichen der Link-Syntax werden zu Leerzeichen, Groß/Klein egal), verschachtelt
   `#A#B` (B muss im Abschnitt von A liegen), `#^block` (Block-ID, Groß/Klein egal).
8. Neue Links beim Umbenennen: kürzester Text, der wieder auf die Notiz zeigt (Name, sonst voller Pfad).

Tests: `packages/core/test/links.test.ts` (70 Tests: 51 Auflösungsfälle, 16 Unterpfade, 3 weitere). **Nicht** gegen ein laufendes Obsidian geprüft (geplant: goldene
Tests mit der Obsidian-CLI, Fahrplan B.3). Unsicher ist vor allem Regel 4 bei gleichnamigen Notizen in verschiedenen
Ordnern ohne gleichen Ordner (Obsidian dokumentiert die Reihenfolge nicht).

## 10. REST v3 (Überblick)

Alle Pfade unter `/v3`, Antwort JSON, Rechte wie in Abschnitt 5.

- `GET /me`, `GET /license`
- Benutzer (Admins): `GET|POST /users`, `PATCH|DELETE /users/<id>`, `POST /users/<id>/pairing`
- Geräte: `GET /devices[?all=1]`, `PATCH|DELETE /devices/<keyId>`, `GET|PUT /devices/<keyId>/claude`
- Tresore: `GET|POST /vaults`, `PATCH|DELETE /vaults/<v>`, `GET /vaults/<v>/members`, `PUT /vaults/<v>/members/<user>`,
  `GET|PUT /vaults/<v>/rules`
- Notizen: `GET /vaults/<v>/notes`, `GET /vaults/<v>/note?path=`, `GET|DELETE /vaults/<v>/notes/<id>`,
  `PUT /vaults/<v>/notes` (`path`, `content`, `baseRev` Pflicht, `merge` optional), `POST /vaults/<v>/append`,
  `POST /vaults/<v>/notes/<id>/move`, seit 6.6 `POST /vaults/<v>/notes/ensure` und `POST /vaults/<v>/notes/<id>/extract`
  (Abschnitt 22), Versionen, `POST /vaults/<v>/restore`, Papierkorb (`DELETE /trash?path=` löscht
  endgültig), `GET /vaults/<v>/changes?since=`, `GET /vaults/<v>/events`
- Index: `/notes/<id>/backlinks`, `/notes/<id>/links`, `/notes/<id>/meta`, `/tags[?tag=]`, `/properties[?name=]`,
  `/tasks[?status=]`, `/unresolved`, `/resolve?link=&from=`, `/search?q=`, seit 6.4 `/query?q=&sort=&limit=&case=1` (Abschnitt 20)
- Anhänge: `GET /vaults/<v>/files`, `GET|PUT|DELETE /vaults/<v>/files/<hash>` (`PUT ...?folder=` seit 6.2), `POST /admin/files/gc` (`dry`)
- Echtzeit (seit 6.2): WebSocket `/vaults/<v>/notes/<id>/collab` (Abschnitt 17); `GET /vaults/<v>/members` nicht für Claude
- `GET /vaults/<v>/export` (Obsidian-Ordner als ZIP), `POST /vaults/<v>/import`

Seit 6.1: `GET /me/export` (Auskunftsdatei), `GET /users/<id>/export` (Admins, Browser), `GET|DELETE /admin/archive`
(Besitzer), Feld `write` an Notizen, `defaults` bei den Claude-Regeln; `POST /v2/operator/reconfirm` (neue Bedingungen).

REST v2 arbeitet auf dem persönlichen Tresor des Aufrufers. Seit 6.4 liest der Notizteil nur noch (`GET /v2/notes`,
`/v2/changes`, `/v2/notes/<Pfad>`, `/v2/files`, `/v2/files/<Hash>`) für Apps von vor 6.3; deren Schreibwege antworten
410 `app_update_required` mit dem Hinweis „Bitte die App aktualisieren“. Versionen, Wiederherstellen, Papierkorb und
Ereignisstrom von v2 sind entfernt. Die Konto- und Verwaltungswege unter `/v2` (Sitzung, Codes, Schlüssel, Lizenz,
Einstellungen, Sicherung, Update, Skills, Export, Import) bleiben die Schnittstelle der Seite, bis sie nach v3 ziehen.

## 11. MCP

Werkzeugnamen aus 5.x bleiben (`list_notes`, `read_note`, `write_note`, `append_note`, `search_notes`, `backlinks`
usw.); neu sind `list_vaults`, `outgoing_links`, `tags`, `properties`, `tasks`, seit 6.4 `query` (Obsidian-Suchsyntax, Abschnitt 20). Jedes Werkzeug nimmt optional
`vault`. `read_note` liefert einen zweiten Textteil mit der Revision für `write_note`. Lesende Werkzeuge tragen
`readOnlyHint`. Der eigene Protokollteil (`mcp.ts`) passt für die Grundfunktionen zu den Versionen 2024-11-05 bis
2025-11-25; ein Umstieg auf das offizielle SDK brächte in 6.0 kein klares Weniger an Risiko und unterbleibt.

## 12. Umstieg von 5.x

`app/migrate.ts`, Kommandozeile `backsaide migrate --check | migrate | migrate --rollback` (Schlüssel aus der Datei in
`BSA_MIGRATE_KEY_FILE`). Der Server führt den Umstieg beim ersten Entsperren eines 5.x-Ordners auch selbst aus.

1. Probelauf liest alles und ändert nichts (Test vergleicht jede Datei vorher und nachher).
2. Sicherung `v5-archiv/sicherung-vor-6.0.bsa`, geschrieben und zurückgelesen; ohne sie kein Umstieg.
3. Kopie aller 5.x-Dateien, die 6.0 benutzt oder ändert, nach `v5-archiv/`.
4. Neuer Aufbau: Besitzer als erster Admin, jeder Schlüssel ein Gerät von ihm, persönlicher Tresor „Notizen“ mit allen
   Notizen, Grabsteinen, Versionen (gleiche Revisionen), alle Anhänge diesem Tresor zugeordnet, Lizenz-Altstände
   ausdrücklich umgeschrieben (gleiche Server-id, eingelöste Codes bleiben).
5. Alter Notizordner ins Archiv, als Letztes `v6.json`. Schlägt vorher etwas fehl, wird alles Neue entfernt.
6. Rückweg stellt die 5.x-Dateien Byte für Byte wieder her und parkt die 6.0-Dateien in `v6-zurueckgestellt-<Zeit>/`.

Testdaten: `packages/server/test/fixtures/v5.6.2/` (erzeugt mit `scripts/make-v5-fixture.mts` aus dem Code von 5.6.2).

Seit 6.3 ist das der echte Weg für die laufenden Pis: `migration-cli.test.ts` führt mit dem ausgelieferten Programm
(`dist/backsaide-server.cjs`) `migrate --check`, `migrate`, `serve` (Anmelden mit dem alten Handy-Schlüssel, ein Code, Notizen,
Live-Runde der App) und `migrate --rollback` (5.x-Dateien Byte für Byte zurück) auf einer Kopie des Fixtures aus. Ablauf
für den Besitzer: `docs/versionen/6.3.0.md`.

## 13. Lizenz

**Seit 7.0:** backsAIde ist freie Software (GNU AGPL-3.0-or-later). Testzeit, Plätze und Lizenzcodes sind ausgebaut,
nichts wird aus Lizenzgründen gesperrt (`docs/versionen/7.0.0.md`). Geräteliste und Server-ID stecken in
`devices/registry.ts`. Grenzen sind nur noch die Mitglieder-Höchstzahl (ab Werk 10, `maxMembers`) und höchstens 30
Schlüssel je Mitglied (`MAX_DEVICES_PER_MEMBER`, nicht für Admins; geprüft in `Service.addToken` hintereinander, damit parallele Anfragen sie nicht überholen, vorab auch beim Koppelcode und auf der Claude-Zustimmungsseite; eine ersetzte Claude-Verbindung zählt nicht). Die Geräteliste fasst 300 Einträge; bei mehr als etwa 10 aktiven Mitgliedern schützt die Grenze die anderen also nicht mehr vollständig. Der folgende Stand bis 6.9 bleibt als Geschichte.

Seit 6.1 (Entscheidung zu Fund 5 der Gegenkontrolle 6.0): Der Browser des Besitzers bleibt frei. Der Browser-Zugang
jedes anderen Benutzers ist ein Gerät dieses Benutzers (`web:<Benutzer>`, Gerätekennung `webUserDevice`), ein Platz je
Person, gleich wie viele Browser. Er wird mit dem Benutzer gelöscht.

Unverändert in der Wirkung: 5 freie Plätze, mehr über signierte Codes, gezählt je Gerät serverweit, Browser frei.
Aus `license.ts` entfernt: Rückfall der Geräteart über Beschriftungen, „fehlende Sitzzahl heißt unbegrenzt“, das
alte Testfenster und die Umwandlung der Gerätelizenz vor 3.0. Diese Altstände schreibt die Migration ausdrücklich um
(`migrateLicenseState`), unbegrenzte Altlizenzen tragen danach `unlimited: true`.

## 14. Altdaten aus 5.x

`data/v5-archiv` (Stand vor dem Umstieg, auch inzwischen endgültig gelöschte Daten) soll nach 30 Tagen weg:
`backsaide migrate --purge-archive --yes` oder Verwaltung, Altdaten (`GET|DELETE /v3/admin/archive`, nur Besitzer).
Der Rückweg zu 5.x warnt, dass seitdem gelöschte Daten zurückkommen.

## 15. Oberfläche (seit 6.1)

```
packages/ui/src/
  main.tsx          Einstieg (App oder Koppel-Seite)
  app/              Rahmen: App.tsx (Phasen, Hinweise, Seiten), auth.tsx (Anmeldung, Einrichtung, Koppeln),
                    account.tsx (Schlüssel, Zwei-Faktor, Reserve), claude.tsx (Claude-Rechte), admin.tsx (Benutzer,
                    Geräte, Tresore, Mitglieder, Ausnahmen, Altdaten), about.tsx, settings-page.tsx, views.tsx
  workspace/        Arbeitsbereich: state.ts (Notizen im Arbeitsspeicher, Tabs, Verlauf), source.ts (REST v3, in der
                    Android-App REST v2), derived.ts (Rückverweise, Links, Tags, Schnellwechsler mit @backsaide/core),
                    Workspace.tsx, FileExplorer.tsx, NoteView.tsx, Properties.tsx, Panes.tsx, Palette.tsx, commands.ts
  engine/           nachgeladen: editor.ts (CodeMirror 6), livepreview.ts, syntax.ts (Obsidian-Syntax für lezer),
                    render.ts (Leseansicht)
  settings-model.ts Einstellungen je Person und je Tresor (Server, nie Browser-Speicher)
```

- **Leseansicht** (`engine/render.ts`): HTML aus dem lezer-Baum; jeder Text wird maskiert, es entstehen nur eigene Tags,
  rohes HTML wird Text (außer wenigen Formatierungs-Tags ohne Attribute), URLs nur http(s)/mailto, Anhänge über den Hash,
  Dateien über den Namen. Der XSS-Testsatz steht in `test/render.test.ts` und `e2e/workspace.spec.ts`.
- **Live-Vorschau** (`engine/livepreview.ts`): ViewPlugin für Markierungen im sichtbaren Bereich, StateField für ganze
  Zeilen (Einbettungen, Bilder, Tabellen, Linien, Eigenschaften-Kopf). Widgets bekommen HTML nur von `render.ts`.
- **Android (seit 6.3)**: dieselbe Oberfläche mit REST v3 über die App (`NativeSource`, Offline-Kopie) und Live-Bearbeitung
  über HTTP-Runden (`engine/native-link.ts`), siehe Abschnitt 19. Seit 6.4 gibt es keinen Weg über REST v2 mehr (`V2Source`
  entfernt); scheitert `/v3/me`, zeigt die Seite „Erneut versuchen“.
- **Live (seit 6.2)**: `engine/collab.ts` (`CollabSession`, im nachgeladenen Editor-Teil, also nicht in `app.js`) hält je
  offener Notiz ein Y.Doc und die Verbindung; `editor.ts` bindet es mit `y-codemirror.next` (fremde Cursor, Undo nur der
  eigenen Änderungen). `NoteView.tsx` zeigt in der Statusleiste Verbindung und Anwesende, holt nach einem Wiederverbinden
  per Änderungsnummer nach (`ws.refresh()`), und fällt auf Speichern über REST zurück, wenn nach 6 s keine Verbindung
  zustande kommt (Proxy ohne WebSocket). Hochladen schickt den Ordner der Notiz mit.
- **CSP**: `script-src 'self'`; `style-src` erlaubt `'unsafe-inline'`, weil CodeMirror sein `<style>`-Element selbst
  schreibt (eine Nonce bräuchte eine vom Server erzeugte Seite).
- **Bündel** (Messung 18.11.2026, 6.2): `app.js` 226 KB (gzip 75 KB), Editor-Teil 696 KB (gzip 236 KB, mit Yjs und y-codemirror), `app.css` 28 KB.
  6.5: `app.js` 250 KB (gzip 81 KB); Graph, KaTeX, Mermaid und pdf.js sind eigene, nachgeladene Teile (Abschnitt 21).
  `build-ui` schreibt die Zahlen nach `packages/ui/bundle-size.json`.
- **Tests**: Komponenten mit happy-dom (`test/components.test.ts`), Modell (`test/workspace-model.test.ts`),
  Browser-Tests mit Playwright gegen den gebauten Server (`e2e/`, Testdaten nur example.org).
- **Öffentliche Adresse beim Koppeln (seit 8.6.0):**
  - **Regel:** Hat der Server eine bestätigte öffentliche Adresse, nehmen QR-Code, Koppel-Link (Android, iPhone,
    anderes Gerät), der Koppel-Text des Rechner-Agenten, der Koppel-Link für neue Benutzer (Verwaltung), die
    Konnektor-Adresse für Claude, der Bewerbungslink und die Statusadresse für Überwachungsprogramme immer diese, egal
    über welche Adresse der Browser am PC den Server geöffnet hat. Heimnetz-Server (eigenes Zertifikat, `pin`) bleiben
    wie bisher (LAN-IP für das Handy).
  - **Woher:** `publicOrigin(env, certFile, tlsPort, probe)` in `server/src/zustand/probes.ts`: `BSA_PUBLIC_URL` (nur
    https) so wie eingetragen, sonst ein DNS-Name (ohne Platzhalter und Heimnetz-Namen wie `.local`, `.lan`,
    `fritz.box`, höchstens die ersten 5) eines nicht selbst signierten Zertifikats (`BSA_TLS_CERT`/Let's Encrypt, sonst
    `BSA_TLS_CERT_PUBLIC` hinter einem Proxy), aber **nur, wenn die Domain-Selbstprüfung (`probeDomain`) unter diesem
    Namen genau diesen Prozess erreicht** (Sicherheitsprüfung 8.6.0, LOW 3: ein Proxy-Zertifikat kann mehrere Namen
    tragen). Bedient der Server sein Zertifikat selbst auf einem anderen Port als 443, kommt dieser Port dazu.
    Berechnet beim Start, nach jedem Neuladen des Zertifikats (`watchTls`, Parameter `onReload`) und einmal pro Stunde
    (`cli.ts`, `setPublicOrigin` in `http.ts`). Nie aus Kopfzeilen der Anfrage.
  - **Weg zur Seite:** Feld `publicUrl` in `GET /v2/health` (`"https://host[:port]"` oder `null`). Begründung für diesen
    Ort: Die Adresse steht ohnehin im öffentlichen Zertifikat (und in den CT-Logs) bzw. ist die vom Betreiber als
    öffentlich eingetragene Adresse; `/v2/health` liefert schon öffentlich Fingerabdruck und LAN-Adressen, und die
    Koppel-Seite liest es bereits. Eine angemeldete Stelle hätte nichts geschützt, nur einen zweiten Abruf gebraucht.
  - **Seite:** `packages/ui/src/public-origin.ts` (`publicUrlOf` prüft das Format streng, `shareOrigin`, Hook
    `useShareOrigin`), benutzt in `account.tsx` (PairTab, Rechner, Claude), `admin.tsx` (PairingCard), `apply.tsx`
    (Bewerbungslink), `zustand.tsx` (Statusadresse und `PairingAddress`: Verwaltung › Zustand zeigt unter „Adresse zum
    Koppeln“, welche Adresse gilt, oder warum keine bestätigt ist).
  - **Tests:** `server/test/koppeln-oeffentlich-8.6.0.test.ts` (mit `fixtures/multi-san-cert.pem`),
    `ui/test/koppeln-8.6.0.test.ts`.
  - **Hinweis/Risiko:** Ein Rechner-Agent im selben Heimnetz bekommt nun die öffentliche Adresse. Leitet der Router die
    eigene Domain nicht nach innen zurück (kein „NAT-Loopback“), erreicht er den Server darüber nicht; dann den
    Koppel-Text von Hand auf die interne Adresse ändern (oder im Router NAT-Loopback einschalten). Das gilt nur für
    Server mit öffentlicher Adresse.

## 16. Regeln für Beiträge

- TypeScript strict, kein `any`, keine neuen Abhängigkeiten ohne Lizenz- und Sicherheitsprüfung.
- Sensible Daten nur im Backend, nie im Browser-Speicher.
- Jede Verhaltensänderung bekommt einen Test, Rechte immer als Tabellen- oder Matrixtest.
- Konventionelle Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `build:`), englisch, ohne KI-Hinweise.
- Jede Version: `package.json` erhöhen, `docs/versionen/<Version>.md`, Sicherheitscheck mit unabhängiger Gegenkontrolle,
  Rechtsprüfung bei Lizenz-, Preis- oder Datenthemen.
- **Reinraum (seit 6.8, Herkunftsprüfung):** Wer etwas baut, das ein anderes Programm oder Plugin nachbildet (Obsidian,
  Moment.js, Kanban, Templater, Dataview …), schaut sich **nie** dessen Quelltext an, auch nicht bei freier Lizenz. Grundlage
  sind nur öffentliche Dokumentation, Hilfeseiten und Spezifikationen (z. B. jsoncanvas.org, ISO 8601). Kein Code, kein
  CSS, keine Icons, keine Texte und keine Beispiele werden übernommen; Tests prüfen das Verhalten mit eigenen Beispielen.
  Lehnt sich doch etwas an fremden Code an, wird die Quelle sofort in `LIZENZEN.md` vermerkt (nicht erst bei der
  nächsten Prüfung). GPL-, AGPL-, EPL- und SSPL-Code ist ganz ausgeschlossen.
- **Eigene Formate (seit 6.8):** backsAIde speichert in eigenen Formaten (`.pinnwand`, Abschnitt 24; `docs/formate/`).
  Formate anderer Programme (Obsidians `.canvas`, `.base`) sind nur Import- und Exportziele.

## 17. Echtzeit-Zusammenarbeit (seit 6.2)

```
GET /v3/vaults/<tresor>/notes/<notiz>/collab   (WebSocket, binär, Protokoll wie y-websocket)
  0 Sync (Step1, Step2, Update)   1 Awareness (Anwesenheit)   100 Hallo (nur Server an Client, JSON)
```

- **Anmeldung:** Sitzungs-Cookie (dann muss `Origin` die eigene Adresse sein, gegen Cross-Site-WebSocket-Hijacking) oder
  Gerätetoken in `Authorization: Bearer` (eine fremde `Origin` wird auch dort abgelehnt). Dieselbe Middleware wie REST
  (`signIn`, Zwei-Faktor, `buildAuth`, `deviceGate`). Claude- und Reserveschlüssel: 403. Notiz nicht lesbar: 404.
  Gesperrter Server: 503.
- **Rechte je Änderung:** Jede Sync-Nachricht mit Inhalt wird vor dem Anwenden geprüft (`updates.ts`: nur Text im
  Wurzeltyp `body`, keine anderen Wurzeln, keine verschachtelten Typen, Formate oder Einbettungen). Leser oder wer das
  Schreibrecht gerade verloren hat: Trennen mit 4403. Lücken in Änderungen (`pendingStructs`/`pendingDs`): 4400.
  Seit der Gegenkontrolle 6.2: Eine Verbindung schreibt nur unter eigenen Yjs-Client-Kennungen (`Room.claim`: höchstens
  4, keine, die eine andere Person in diesem Raum benutzt hat, nie die des Servers, je Person höchstens 20 neue in 10
  Minuten), höchstens 20.000 Strukturen je Änderung. Nur ein bewegter Cursor zählt als Aktivität der Browser-Sitzung.
- **Entzug:** `CollabService.sweep` läuft sofort bei jeder Änderung des Verzeichnisses, bei Widerruf und Abmelden und
  zusätzlich alle 200 ms; er prüft jede Verbindung (Schlüssel widerrufen oder Sitzung beendet 4401,
  Notiz oder Tresor weg 4404, kein Lesen mehr 4403, Rolle geändert 4409, dann verbindet der Client neu).
- **Grenzen:** Nachricht höchstens 1 MiB (`maxPayload` etwas darüber), 60 Nachrichten und 1 MiB je Sekunde je
  Verbindung (Bursts 300 und 4 MiB, sonst 4429), Notiz höchstens 1,5 Mio. Zeichen (4413), 500 Verbindungen, 40 je
  Person, 50 je Notiz, Ping alle 30 s, Rückstau über 16 MiB trennt. Werte in `DEFAULT_COLLAB`, Tests setzen eigene
  (`ServiceOptions.collab`).
- **Anwesenheit:** `presence.ts` schreibt Name, Farbe und Benutzer-Kennung selbst; vom Client zählt nur die
  Cursorstelle (streng geprüft). Höchstens 4 Awareness-Kennungen je Verbindung, keine fremden. Nie auf der Platte.
- **Raum (`room.ts`):** ein Y.Doc je Notiz-id. Beim Öffnen: Schnappschuss (`BSY1`, 16 Byte Epoche, Yjs-Stand) und
  Protokoll laden (erst auf einem Probe-Dokument), Unterschiede zum Markdown-Text als Text-Diff einspielen. Kein
  brauchbarer Stand: neue Epoche. Die Epoche steht im Hallo; ein Client mit anderer Epoche verwirft sein Dokument und
  sichert Offline-Änderungen als Konfliktkopie.
- **Schreiben in den Notizspeicher:** nach 800 ms Ruhe (spätestens 3 s) ohne neue Version; eine Version entsteht, wenn
  eine Bearbeitung nach mindestens 60 s Pause beginnt, und während langen Schreibens alle 10 min.
- **Schreiber ohne Editor** (MCP, REST v2/v3, Import, Wiederherstellen, Link-Anpassung): schreiben den Notizspeicher wie
  bisher; der Raum sieht den Eintrag (`onCommit`) und spielt die Änderung als Yjs-Änderung auf einer Kopie des Stands
  ein, aus dem der Text stammt, den der Schreiber kannte (`base`). Yjs führt das mit Getipptem zusammen; offene Editoren
  zeigen es ohne Neuladen. Lesende REST- und MCP-Zugriffe sehen den Stand des letzten Schreibens (bis etwa 3 s alt).
- **Speicher:** Änderungen werden 300 ms gesammelt, mit `Y.mergeUpdates` zusammengefasst und als ein Rahmen angehängt;
  nach 500 Rahmen, beim Schließen des Raums (15 s nach der letzten Verbindung) und nach einem Schlüsselwechsel des
  Tresors wird verdichtet. Löschen (Papierkorb) schließt den Raum ohne Schreiben (4404), endgültiges Löschen entfernt den
  Stand, auch bei Notizen im Papierkorb.
- **Yjs** 13.6.33 fest, eine Kopie (`overrides` in `package.json`); `npm ls yjs` muss überall `deduped` zeigen, die
  Bündel enthalten den Hinweistext „Yjs was already imported“ je genau einmal.
- **Tests:** `test/collab.test.ts` (Einheiten, Abgleich, MCP und v2 in offene Notiz, Leser, Beitritt, Entzug unter 1 s,
  Grenzen, 10.000 Änderungen mit Verdichtung, Versionen, Zufallstest mit Netzabbrüchen, Schlüsselwechsel, Löschen),
  `e2e/x-live.spec.ts` (zwei und fünf Browser, MCP, Leser, Entzug).
- **HTTP-Weg (seit 6.3):** `POST /v3/vaults/<v>/notes/<id>/sync` mit `{ epoch?, m: [base64-Nachrichten] }`, Antwort
  `{ m: [...] }`. `CollabService.syncOnce` lässt die Nachrichten als kurze Verbindung (`OneShot`) durch denselben
  `Room.handle` laufen (Rechte je Änderung, Kennungen, Grenzen, je Person ein eigener Takt), Anwesenheit des Aufrufers
  wird nicht übernommen. Höchstens 64 Nachrichten und 4 MiB je Runde. Passt `epoch` nicht zum Raum: 409 mit nur dem Hallo,
  nichts wird zusammengeführt. Änderungen (alles außer Sync Step 1) nur mit `epoch`, sonst 409 `epoch_required`. Je Runde
  bis zu 16 Client-Kennungen (Ausgang mehrerer App-Starts); je Person höchstens `maxConnsPerUser` Räume über HTTP in der
  Gnadenzeit, keine Räume über `maxConns`. Abgelehnte Änderung: Status nach Schließcode (403 bei 4403 usw.) mit `close` im Rumpf.
  Kennungen, die eine Person im Raum schon benutzt hat, zählen nicht als neu (sonst wäre jede Runde eine neue).
- **Anwesenheit abschaltbar (seit 6.3):** `User.presence === false` (Verzeichnis), `PUT /v3/me/presence { on }`,
  `GET /v3/me` liefert `presence`. `Conn.hidden()`: Awareness dieser Person wird angenommen, aber nicht angewendet; der
  Sweep (sofort bei jeder Verzeichnisänderung) entfernt sichtbare Zustände.
- **Gegenkontrolle 6.2 (in 6.3 behoben, `.planning/neuansatz/10-gegenkontrolle-6.2.md`):** Handshake vor dem Reservieren
  prüfen, Warten endet bei Abbruch oder nach 10 s (IND-1); Text über `maxChars` von außen beendet den Raum mit 4413, solche
  Notizen nur über REST (IND-2); Schnappschuss `BSY2` mit Store-Revision und Protokoll-Marker `BSR1` nach jedem
  Zurückschreiben, Rahmen `BSU1`: geloggte, noch nicht zurückgeschriebene Änderungen überstehen einen Absturz (IND-3);
  höchstens `min(4 × maxChars, 2 Mio.)` Strukturen, sonst und bei vielen Grabsteinen beim Schließen Neuaufbau aus dem Text mit
  neuer Epoche (IND-4); nur Unbekanntes zählt (`Y.diffUpdate` gegen den Raum, Löschmengen nur, wenn sie etwas löschen),
  erstes 4400 im Client baut neu auf (IND-6); Schreiben während des Öffnens wird übernommen (IND-7); Anhänge aus dem Import
  bekommen den Ordner ihrer Notizen (IND-8); Verschieben prüft die Verbindungen sofort (IND-9).
- **Offen:** eine Verbindung je offener Notiz (kein Bündeln mehrerer Notizen über eine Verbindung); nicht auf dem Pi 4
  gemessen.

## 18. Alte Schlüssel (seit 6.2, IR-7)

Schlüssel aus 6.0 und älter versiegeln den Hauptschlüssel, bis sie einmal benutzt werden. `Service.sweepStaleKeys`
(beim Entsperren und täglich) merkt sich in `keys.json` (`staleSince`), seit wann 6.2 einen solchen Schlüssel kennt, und
widerruft ihn nach 30 Tagen, wenn er einem Mitglied gehört. Schlüssel von Admins und Reserveschlüssel bleiben (ein Admin
erreicht den Hauptschlüssel ohnehin). Die Verwaltung zeigt „alt“ und das Datum. Zurückgestufte Admins: siehe
`docs/versionen/6.2.0.md` (kein Wechsel des Hauptschlüssels, mit Begründung).

## 19. Android-App (seit 6.3)

```
packages/android/app/src/main/java/de/backsaide/app/
  MainActivity.java   WebView, Brücke anmelden, Bilder holen, Sperre, FLAG_SECURE, QR-Link
  Bridge.java         Nachrichtenkanal (androidx.webkit addWebMessageListener), Anmelden, Koppeln
  BridgeGate.java     nur Herkunft https://appassets.androidplatform.net und nur Hauptrahmen; erlaubte Speichernamen
  Net.java            Anfragen mit Schlüssel, Geräte-Kennung, Geräte-Geheimnis und Installationsnachweis; nur /v2 und
                      /v3, nie die Wege, die Schlüssel ausgeben (/v2/pair, /v2/pairings, /v2/mfa/verify, POST /v2/tokens)
  BlockStore.java     verschlüsselte Einträge und Listen (Sealer), Index der Namen
  KeystoreSealer.java AES-256-GCM und HMAC-SHA-256 mit Schlüsseln im Android-Keystore
  BlockSync.java      Sync-Runden (Ausgang dazu, bei Erfolg weg), Hintergrund, Aufräumen (prune)
  SyncService.java    Vordergrunddienst, jede Minute BlockSync.background
  LocalStore.java     Anmeldedaten (cfg2.bin, mit Geräte-Geheimnis), Betreiber, Übernahme der alten Kopie; seit 6.4
                      AAD je Datei und device.bin (Geräte-Kennung und Nachweis der Installation, bleibt beim Abmelden)
  Pinning.java        Heimnetz-Server: genau ein Schlüssel (Fingerabdruck aus dem QR-Code)
packages/ui/src/native.ts             Gegenstück der Brücke in der Seite
packages/ui/src/engine/native-link.ts HTTP-Runden und DocStore der App
packages/ui/src/workspace/source.ts   NativeSource (REST v3 über die App, Offline-Kopie)
```

- **Grundsatz:** Java versteht keine Notizen und kein Yjs. Die Seite (gleicher Code wie im Browser) entscheidet alles;
  Java verschlüsselt, speichert und reicht Bytes weiter. Schlüssel und Geräte-Geheimnis kennt nur Java.
- **Brücke:** `window.bsaBridge.postMessage(JSON)` mit `{ id, op, ... }`, Antwort mit gleicher `id`; Ereignisse ohne `id`
  (`changed`, `resumed`). Operationen: `request` (REST über `Net`), `sync`, `get|put|del` (Einträge),
  `append|list|clear` (Listen), `prune`, `login`, `pair`, `logout`, `status`, `setLock`, `operator`, `setOperator`,
  `pendingPair`. Speicher- und Sync-Operationen laufen nacheinander, Anfragen parallel. Ohne
  `WEB_MESSAGE_LISTENER` (WebView älter als 82) zeigt die App einen Hinweis; kein Rückfall auf `addJavascriptInterface`.
  Die CSP der Seite hat `frame-src 'none'`. Seit 8.6.0 dazu `fingerInfo`, `fingerEnrol`, `fingerProof`
  (`FingerOps.java`, `FingerKey.java`: Displaysperre statt Code im Agenten-Cockpit, Abschnitt 7); `Net.requestOwn` setzt
  für die Wege der nativen Seite die Kopfzeile `X-BSA-Native: 1`, und `Net.pathAllowed` lehnt Pfade mit Punkt- oder
  Leerabschnitten ab. Seit 9.0.0 dazu `theme` (`{ op: 'theme', mode: 'light'|'dark' }`: das Thema, das die Seite zeigt;
  Systemleisten folgen ihm; `Palette.parseMode` nimmt nur genau diese zwei Werte, sonst 400), und `status` meldet
  `night` (Nachtmodus des Handys). Die App ruft `window.__bsaTheme(mode)` beim Laden der eigenen Seite und bei jedem
  Tag/Nacht-Wechsel (`Palette.themeScript`, nur für die eigene Herkunft). Abschnitt 35.
- **App-Sperre (seit 9.0.0, `LockState.java`):** reiner Zustandsautomat ohne Android-Typen (`OPEN`, `COVER`, `PROMPT`),
  `MainActivity` füttert ihn mit den Lebenszyklus-Ereignissen. Start gesperrt, nur ein OK einer offenen Abfrage öffnet;
  über `GRACE_MS` (30 s) weg sperrt wieder, die Zeit in der eigenen Entsperr-Abfrage zählt nicht; nach Abbrechen kein
  neuer Prompt von selbst; Tipps bei offener Abfrage zählen erst nach `STALE_MS` (60 s); monotone Uhr
  (`SystemClock.elapsedRealtime`). Gesperrt verliert die WebView den Fokus und ist für Bedienhilfen verborgen. Farben
  der nativen Teile in `Palette.java` und `res/values(-night)/colors.xml`.
- **Speichernamen** (`BridgeGate.entry/list`): `boot` (Einstellungen, `/v3/me`), `legacy` (ungesendete Notizen der alten
  App), `vault:<v>` (Offline-Kopie `{ rev, notes }`), `cursor:<v>` (Änderungsnummer der Kopie), `y:<v>:<n>` (Dokument
  `{ v, cid, epoch, role, state, path }`), `s1:<v>:<n>` (Sync Step 1), `ep:<v>:<n>` (Epoche), seit 6.4 `ops:<v>`
  (Warteschlange offline) und `park:<v>:<n>` (abgelehnter Ausgang); Listen `out:<v>:<n>` (eigene
  Änderungen, noch nicht beim Server), `in:<v>:<n>` (Antwort des Hintergrund-Abgleichs), `chg:<v>` (Änderungslisten).
- **Live in der App:** `pollConnect` schickt je Runde Step 1, Antworten und (über Java) den Ausgang; alle 2 s, nach einer
  Änderung nach 300 ms, im Hintergrund seltener. Antworten: erst Änderungen, dann Anwesenheit (fremde Cursor auf noch
  unbekannte Änderungen ließen den Editor scheitern; deshalb wartet Anwesenheit auch im Browser bis zur ersten
  Sync-Antwort). Die App sendet keine eigene Anwesenheit.
- **Offline:** `CollabSession` mit `DocStore` lädt Zustand, Eingang und Ausgang und schreibt seit 6.4 unter derselben
  Client-Kennung weiter (Zustand mit `v: 2`; ein Zustand aus 6.3 bekommt wie bisher eine neue, R63-UI-1). Eine zweite
  Sitzung derselben Notiz arbeitet ohne Speicher. Änderungen gehen nur mit ihrer Epoche: ohne `ep:` schickt Java keinen
  Ausgang, der Server lehnt Änderungen ohne `epoch` mit 409 ab; beim Leeren geht der Ausgang zuerst. Notizen, die nie in der App geöffnet wurden, sind offline nur
  lesbar. Versionen, Papierkorb und Hochladen brauchen eine Verbindung.
- **Offline anlegen, umbenennen, löschen (seit 6.4):** `NativeSource` legt den Schritt in `ops:<v>` ab
  (`workspace/offline.ts`) und zeigt ihn sofort (neue Notiz ohne id, ohne Yjs bearbeitet, Text in der Warteschlange).
  Mit der nächsten erfolgreichen Runde gehen die Schritte der Reihe nach über REST v3: Anlegen mit `merge: 'copy'`
  (Name vergeben: Konfliktkopie; kein Recht oder Tresor weg: in den persönlichen Tresor unter `Gerettet/<Tresor>/`),
  Umbenennen ohne `baseRev` (Ziel vergeben: „ (2)“ bis „ (5)“), Löschen mit der Revision der Kopie (inzwischen geändert:
  nicht gelöscht). Jede Folge steht im Hinweisbalken.
- **Behalten, einmal kopieren, Zustand zeigen (seit 6.4):** Nur ein 200 löscht gesendeten Ausgang. Eine Ablehnung (400,
  402, 403, 404, 413) parkt ihn (`park:<v>:<n>`, der Hintergrund sendet ihn nicht mehr); die Seite sichert den Text einmal
  als Kopie und leert erst dann. 4402 (Lizenz) behält alles. Eine Notiz hat eine Yjs-Client-Kennung je Installation:
  der Zustand wird vor seinen Änderungen gespeichert (erst `y:`, dann ein zusammengefasster Eintrag in `out:`).
- **Hintergrund:** `BlockSync.background`: alle Ausgänge senden; ist die App nicht vorn, für jede `cursor:<v>` die
  Änderungsliste holen (an `chg:<v>`) und für geänderte Notizen mit `s1:` die Antwort (ersetzt `in:`). Höchstens 50
  Notizen je Runde, höchstens 200 Änderungslisten.
- **Aufräumen:** Beim Start mit Verbindung löscht die Seite Kopien von Tresoren, die die Person nicht mehr sieht, und nach
  jeder vollständigen Liste die Dokumente verborgener Notizen (`prune`); seit 6.4 auch der Hintergrund (403/404). Nie
  Ungesendetes: Notizen mit Ausgang werden geparkt und beim Start als Kopie gesichert, `ops:` rettet die Seite in den
  persönlichen Tresor. Bei 401 hält der Hintergrund an. Abmelden fragt bei Ungesendetem und löscht dann alles und die
  Keystore-Schlüssel, außer `device.bin` (eine Installation, ein Gerät).
- **Bauen:** Gradle (AGP 9.4.1, Gradle 9.8.1, JDK 21, compileSdk 36, targetSdk 34, androidx.webkit 1.12.1):
  `cd packages/android && gradle testDebugUnitTest assembleDebug` mit `JAVA_HOME`, `ANDROID_HOME`,
  `GRADLE_USER_HOME=<Pfad>/gradle-home` (die Abhängigkeiten liegen seit 18.11.2026 im Cache, `--offline` geht). Ohne
  Gradle: `node scripts/build-apk.mjs` (androidx.webkit aus dem Gradle-Cache oder von Google Maven, SHA-256 fest).
  **Achtung:** `build-apk.mjs` signiert mit dem echten Schlüssel, sobald die Datei in `BSA_SIGNING` (sonst `~/.backsaide/signing.json`)
  existiert, auch wenn `BSA_ALLOW_DEV_SIGNING=1` gesetzt ist. Für einen Testbau deshalb immer
  `BSA_SIGNING=C:/gibt-es-nicht.json BSA_ALLOW_DEV_SIGNING=1` setzen.
- **Tests:** JVM (`packages/android/app/src/test`): `BlockStoreTest` (verschlüsselt, Namen unlesbar, anderer Schlüssel,
  Manipulation, prune), `BridgeGateTest` (Herkunft, Rahmen, Namen, Pfade), `NetTest` (Geräte-Geheimnis),
  `BlockSyncServerTest` (gegen einen echten Server, `test/support/engine-server.ts`), `PinningTest` (falsches
  Zertifikat), seit 9.0.0 `LockStateTest` (Zustandsfolgen, Grenzen 30/60 s, Zufallsläufe) und `PaletteTest` (Java-Farben
  gleich `colors.xml`, strenges `parseMode`). Seite: `e2e/x-app.spec.ts` mit `e2e/fake-native.ts` (bildet die Java-Seite nach). Server:
  `collab-http.test.ts`, `migration-cli.test.ts`.

## 20. Suche und Abfrage-Engine (seit 6.4)

```
packages/core/src/query/
  parse.ts     Parser der Obsidian-Suchsyntax (Grenzen, QueryError), explainQuery
  evaluate.ts  Auswertung über Notizen, Ausschnitte mit Markierungen, Sortierungen, Relevanz
  fuzzy.ts     unscharfe Suche (Tippfehler, Präfixe, BM25), Bewertung für den Schnellwechsler
packages/server/src/app/query.ts     QueryService: Rechtefilter, Zeitgrenze (vm), Zeitbudget je Person
packages/ui/src/workspace/search.ts  Suche in der Seite, Regex über den Server, Ergebnisse der query-Blöcke
```

- **Syntax** (Quelle: help.obsidian.md/plugins/search, abgerufen 18.11.2026): Wörter (alle müssen vorkommen, jedes für
  sich, als Teilzeichenkette in Pfad oder Text), `"Phrase"` mit `\"`, `OR` (bindet schwächer als das UND), `-` zum
  Ausschließen, Klammern, `/Regex/` (JavaScript), `file:`, `path:`, `content:`, `match-case:`, `ignore-case:`, `tag:`,
  `line:`, `block:`, `section:`, `task:`, `task-todo:`, `task-done:` (je mit Wort, Phrase, Regex oder Unterabfrage in
  Klammern), `[eigenschaft]`, `[eigenschaft:wert]` (Unterabfragen, `OR`, Phrase, Regex), `[eigenschaft:null]`,
  `[eigenschaft:<5]` sowie `>`, `<=`, `>=`, `=` (Zahlen als Zahlen, Daten als Daten).
- **Eigene Festlegungen**, wo die Hilfe schweigt: Regex ohne „Groß/Klein beachten“ mit Schalter `i`; `task-done:` zählt
  jede Aufgabe, deren Zeichen kein Leerzeichen ist (`[x]`, `[/]`, `[-]`); `tag:#a` findet auch `#a/b`, nicht aber
  `#x/a`; ein Block ist wie im Abschnittsspeicher von Obsidian ein Absatz, eine ganze Liste, ein Zitat, eine Tabelle, ein
  Codeblock, eine Überschriftszeile oder der Kopf mit den Eigenschaften; ein Abschnitt beginnt mit seiner Überschrift.
  Leere Klammern `()` finden nichts, `OR` am Ende ist ein Wort, unbekannte Operatoren (`foo:bar`) sind Text.
- **Grenzen** (`QUERY_LIMITS`): 1.000 Zeichen, 120 Teile, Schachtelung 40, höchstens 8 Regex mit je 300 Zeichen. Regex,
  die sich nicht übersetzen lassen, sind ein Fehler (`bad_regex`); alles andere Unlesbare wird Text.
- **Rechte:** `QueryService.run` bekommt nur die Notizen, die die Person lesen darf (`NoteService.list`, für Claude mit
  dessen Regeln). Treffer, Ausschnitte, Gesamtzahl und Relevanz entstehen nur aus diesen Notizen. Test:
  `test/query.test.ts` (verborgener Ordner und verborgene Einzelnotiz in jedem Operator, Relevanz gleich wie in einem
  Tresor nur mit den sichtbaren Notizen). In der Seite gilt dasselbe, weil sie nur lesbare Notizen hält.
- **ReDoS (seit 6.5, Gegenkontrolle 6.4c F2/F3):** JavaScripts eigene Regex-Maschine bleibt (gleiche Syntax wie
  Obsidian). Suchen mit regulären Ausdrücken laufen in einem Worker-Thread (`app/query-worker.ts`; in der Einzeldatei des
  Servers ist die Datei selbst der Worker, `main.ts` startet dort kein Programm), nach `timeMs` wird er beendet
  (`timeout`). Der Hauptthread blockiert nie, deshalb verrät die Laufzeit einer Suche anderen nichts und friert niemand den
  Server ein. Eine Regex-Suche zugleich, Warteschlange 3 (darüber 429). Budget je Person über alle Schlüssel, die volle
  Zeitgrenze wird vor dem Start reserviert und nicht Verbrauchtes zurückgegeben, dazu 20 s je Minute für alle Personen.
  Suchen ohne Regex sind linear und laufen weiter im Hauptthread unter dem `vm`-Wächter. Je Regex-Suche werden die
  lesbaren Notizen in den Worker kopiert (Speicher auf dem Pi: nicht gemessen). Die Seite führt Regex nie selbst aus, und
  ein Regex-`query`-Block läuft erst nach Klick auf „Ausführen“.
- **Schnittstellen:** REST `GET /v3/vaults/<v>/query?q=&sort=&limit=&case=1&snippets=` antwortet
  `{ total, hits: [{ path, score, pathRanges, snippets: [{ line, text, ranges }], matches, mtime, ctime }] }`; Fehler 400
  `bad_query` (mit `reason`), 422 `query_timeout`, 429 `query_budget`. `/search` (6.0) läuft jetzt als eine Phrase auf
  derselben Maschine. MCP-Werkzeug `query` (nur lesen, Claude-Regeln gelten). Kommandozeile
  `backsaide search <Suche> [--vault Name] [--sort …] [--limit n] [--case] [--json]` gegen einen laufenden Server
  (`BACKSAIDE_URL`, `BACKSAIDE_TOKEN`, `BACKSAIDE_PIN`).
- **Sortierungen:** `name-asc` (Standard wie in Obsidian), `name-desc`, `mtime-desc`, `mtime-asc`, `ctime-desc`,
  `ctime-asc`, `relevance` (tf-idf über die passenden Notizen, Dateiname dreifach, kurze Notizen leicht bevorzugt).
  Namen werden „natürlich“ verglichen (ohne Groß/Klein und Akzente, Zahlen nach Wert).
- **Oberfläche:** Suchansicht links (Groß/Klein, Sortierung, unscharf, „Suche erklären“, Treffer mit markierten Zeilen;
  ein Klick springt zur Zeile). `query`-Codeblock in Lese- und Live-Ansicht (`render.ts` `queryHtml`, alles maskiert,
  Links über `data-link="/Pfad"`), nur auf oberster Ebene, nicht in Einbettungen. Schnellwechsler mit Tippfehlern.
- **Leistung** (Windows-PC, 4 Kerne, 18.11.2026, 10.000 Notizen, bestes von drei Läufen, warme Zwischenspeicher):
  einfache Suchen 25 bis 60 ms, `line:` und `block:` 45 bis 70 ms, `section:` und `ipsum OR dolor` mit Relevanz (alle
  Notizen passen) gut 100 ms; Grenze im Test 300 ms. Die erste Suche nach dem Start baut die Zwischenspeicher auf
  (kleingeschriebener Text, Einheiten). **Pi 4 nicht gemessen;** geschätzt vier- bis sechsmal langsamer: einfache Suchen
  100 bis 300 ms, die teuersten 0,5 bis 0,7 s.
- **Tests:** `packages/core/test/query.test.ts` (59 goldene Ausdrücke, Parser, Grenzen, Ausschnitte, Sortierungen,
  Relevanz, unscharf), `packages/server/test/query.test.ts`, `packages/ui/test/search.test.ts`, `e2e/workspace.spec.ts`
  (Suchansicht, `query`-Blöcke). **Nicht gegen ein laufendes Obsidian geprüft** (Schritt des Besitzers, siehe
  `docs/versionen/6.4.0.md`).
- **Funktionen in der Suche (seit 8.6.0):**
  - **Was:** Die normale Suche findet auch Funktionen (die Befehle der Befehlsliste) und einzelne Einstellungen. Sie
    stehen oben unter „Funktionen“, die Notizen darunter wie bisher. Gilt im Schnellwechsler (Lupe ⌕ oben, Strg+O) und
    in der Suchansicht links (Reiter „Suche“), im Browser und in der Android-App (gleiche Oberfläche). Die Befehlsliste
    (Strg+P) zeigt einzelne Einstellungen zusätzlich, sobald etwas getippt ist.
  - **Dateien:** `packages/ui/src/app/find.ts` (Verzeichnis `SETTINGS`, Suchwörter `COMMAND_WORDS`, `findFunctions`,
    `matchScore`, `revealSetting`, Auswahl im Schnellwechsler), `App.tsx` (`findCommands`, `openFound`),
    `Workspace.tsx` (`functionsFor`, Schnellwechsler mit Gruppen), `Panes.tsx` (`SearchPane` mit Teil „Funktionen“),
    `Palette.tsx` (Gruppenüberschriften), `commands.ts` (`Command.words`, `Command.where`).
  - **Verzeichnis der Einstellungen:** Jeder Eintrag nennt Seite, Reiter, die sichtbare Überschrift oder Beschriftung
    (`at`), Alltagswörter (`words`) und die Bedingung (`when`, `module`). Nur was es auf den Seiten wirklich gibt; der
    Test `suche-8.6.0.test.ts` prüft, dass jede Überschrift im Quelltext einer Seite steht und jeder Reiter existiert.
  - **Treffer:** Alle getippten Wörter müssen im Namen, in den Alltagswörtern oder im Ort („Einstellungen › Sitzung“)
    vorkommen, ohne Groß/Klein, Akzente und Bindestriche („zwei faktor“ = „Zwei-Faktor“, „schlussel“ = „Schlüssel“).
    Reihenfolge: Name beginnt mit der Eingabe, dann Name enthält alle Wörter, dann Treffer über Alltagswörter. Höchstens
    8. Keine Funktionen bei Suchsyntax (`:`, `[`, `]`, `/`, `"`, `(`, `)`, `#`, führendes `-`) und unter 2 Zeichen.
  - **Sprachen:** Namen und Alltagswörter laufen über `t()`, Englisch in `i18n-en.ts`; Sprachdateien können sie
    übersetzen. Die deutschen Wörter zählen in jeder Sprache mit.
  - **Rechte:** Nur was die Person gerade erreichen kann: Admin-Einträge nur für Admins und nie in der App (die
    Verwaltung gibt es dort nicht), „Tresore und Rechte“ auch für Besitzer geteilter Tresore, „Altdaten“ nur für den
    Besitzer, App-Sperre nur in der App, automatische Abmeldung und Import nur im Browser, Module, die aus sind, fallen
    weg; Befehle nur, wenn ihr `when` gerade wahr ist.
  - **Auswahl:** Ein Befehl läuft wie aus der Befehlsliste. Eine Einstellung öffnet Seite und Reiter
    (`requestSettingsTab`, `requestAdminTab`, Schlüssel-Reiter), die Seite wird dafür neu aufgebaut (`key={jump}`), dann
    sucht `revealSetting` die Überschrift oder Beschriftung (bis 5 s, weil Seiten ihre Daten nachladen), scrollt sie in
    die Mitte, umrandet sie 2,5 s (`.bsa-found`) und setzt den Fokus: auf das Feld einer Beschriftung, sonst auf die
    Überschrift (Bildschirmleser liest sie vor). Reiterknöpfe gleichen Namens werden übergangen. Hängt eine Einstellung
    von Daten ab (etwa „Längere Zeit bis zur Abmeldung“ nur bei eingeschalteter Abmeldung), öffnet die Suche den Reiter.
  - **Schnellwechsler (Sicherheitsprüfung 8.6.0, LOW 4 und 5):** Die Art eines Eintrags (Notiz, Funktion, neue Notiz)
    ist ein eigenes Feld, nie aus dem Notizpfad gelesen (ein Pfad darf Steuerzeichen enthalten und hätte sonst eine
    Funktion vortäuschen können). Nach dem Tippen nimmt Enter die beste Notiz oder „Neue Notiz „…“ anlegen“ (am Ende der
    Liste, solange keine Notiz genau so heißt); eine Funktion läuft nur, wenn sie mit Pfeiltasten oder Maus gewählt wurde.
  - **Barrierefreiheit:** Liste bleibt Combobox mit Listbox; Gruppenüberschriften sind `role="presentation"`, der Ort
    steht als Text in jeder Option. In der Suchansicht ein eigener Abschnitt mit Überschrift und normalen Knöpfen.
  - **AdminTab** liegt jetzt in `app/types.ts`; `requestAdminTab` nimmt jeden Reiter, die Verwaltung nimmt die Anfrage
    immer ab und fällt bei einem Reiter, den die Person nicht hat, auf den ersten zurück.
  - **Tests:** `packages/ui/test/suche-8.6.0.test.ts`, `packages/ui/e2e/v-suche-8.6.0.spec.ts`.

## 21. Arbeitsbereich, Graph und Darstellung (seit 6.5)

```
packages/ui/src/
  workspace/state.ts       Tab-Gruppen (groups, g, split), Tabs mit Art (note, graph, local-graph, outline, backlinks, pdf),
                           anheften, stapeln, verschieben, wieder öffnen; `focused` = letzte Notiz mit Fokus (verknüpfte Ansichten)
  workspace/workstate.ts   Arbeitsbereich auf dem Server: lesen/prüfen (readLayout, readWorkState), schreiben (writeLayout),
                           WorkStateSaver (gebündelt nach 800 ms, offline wird nachgeholt)
  workspace/Workspace.tsx  Ribbon, Seitenleisten mit Breite, Gruppen, Dialoge, Befehle
  workspace/Panes65.tsx    Lesezeichen, Zuletzt, Ausgehend (unverlinkte Erwähnungen)
  workspace/Dialogs65.tsx  Dateiwiederherstellung, Arbeitsbereiche, Startseite, CSS-Snippets, Tag Wrangler, PDF-Export, Ribbon
  workspace/Preview.tsx    Seitenvorschau
  workspace/tools65.ts     Zeilenvergleich, Composer-Text, Erwähnungen, Snippet-CSS, cssclasses
  workspace/print.ts       PDF-Export (Druckbereich, @page, Browser-Druck oder App-Brücke `print`)
  graph/                   model.ts (Graph aus dem Index, Kräfte auf Typed Arrays), render.ts (WebGL, 2D), GraphView.tsx
  pdf/                     pdf.ts (pdf.js, Worker ./pdf.worker.js), PdfView.tsx
  engine/rich.ts           KaTeX, Mermaid (mit cleanSvg), PDF-Einbettungen nachzeichnen (hydrate)
  i18n.ts, i18n-en.ts      Sprache (t('Deutscher Text') → englisch, wenn gewählt)
  session-end.ts           Sitzungsende: Zwischenspeicher leeren, neu laden (Gegenkontrolle 6.4c, F5)
packages/core/src/css.ts   CSS-Filter für Snippets (Server und Seite), cleanCssClass
packages/core/src/meta.ts  renameTag, cleanTagName (Tag Wrangler)
packages/server/src/app/workspace.ts  WorkspaceStore
packages/server/src/app/query-worker.ts  Worker der Regex-Suche
```

- **Arbeitsbereich auf dem Server:** `GET/PUT /v3/vaults/<v>/workspace` (Teile `layout`, `bookmarks`, `workspaces`,
  `homepage`, `recent`, `snippets`; PUT ersetzt nur die gesendeten Teile). Datei `workspace/<Benutzer>/<Tresor>.bin`,
  Hauptschlüssel, AAD `backsaide:workspace:v1:<Benutzer>:<Tresor>`, höchstens 256 KB, Tiefe 12, Texte 70.000 Zeichen.
  Jedes Objekt mit einem Feld `note` ist ein Notizverweis: beim Schreiben Pfad → `id:<Notiz-id>` nur für lesbare
  Notizen (sonst fällt das Objekt weg), beim Lesen zurück zum aktuellen Pfad, unlesbare und gelöschte fallen weg.
  Löschen mit dem Tresor (`dropVault`) und dem Benutzer (`dropUser`). Kein Claude (`noClaude`).
- **Tag Wrangler:** `POST /v3/vaults/<v>/tags/rename { from, to, dry }` → `{ notes, updated, skipped, merge }`.
  `NoteService.renameTag` geht über `index.withTag` mit dem Leserecht, ändert nur Notizen mit Schreibrecht
  (`NoteService.write` mit Basis, zweiter Versuch bei gleichzeitiger Änderung). Ziel darf kein Unter-Tag der Quelle sein.
- **Note Composer:** `POST /v3/vaults/<v>/notes/<id>/merge { into, at: 'end' | 'start' }`: Text anhängen (ohne den
  Eigenschaftskopf der Quelle), Rückverweise auf die Quelle wie beim Umbenennen umschreiben (nur mit Schreibrecht, sonst
  `skipped`), Quelle in den Papierkorb. Auslagern läuft in der Seite (neue Notiz oder Zielnotiz speichern, dann die
  Auswahl im Editor durch einen Link ersetzen).
- **Konfliktkopie:** `POST /v3/vaults/<v>/conflict-copy { path, content }` (Gegenkontrolle 6.4c, F1), siehe
  `docs/versionen/6.5.0.md`.
- **Graph:** `buildGraph` (Notizen, Geister, Tags, Anhänge, Filter), `localGraph` (Tiefe, Richtungen, Nachbarlinks),
  `Layout.step` (Raster mit Zählsortierung, Abstoßung nur in Nachbarzellen, bei mehr als 16 Knoten je Zelle eine
  Stichprobe mit Gewicht, Federn, Zug zur Mitte, Dämpfung 0,6, Abkühlung 0,985 je Schritt). Zeichnen: WebGL 1,
  `gl.LINES` und `gl.POINTS` (runde Punkte im Fragment-Shader), Namen ab einer Zoomstufe (höchstens 300, die am stärksten
  verlinkten), Pfeile bis 4000 Links. Adaptive Auflösung (0,5 oder 0,34) bei langsamen Bildern, in Ruhe wieder voll.
  `canvas.graph-gl` trägt `data-frames`, `data-nodes`, `data-links`, `data-cost` (Messung in den Tests).
- **Mathe/Mermaid/PDF:** `render.ts` schreibt nur Platzhalter (`.math[data-tex]`, `.mermaid-block[data-mermaid]`,
  `.pdf-embed[data-pdf]`, Quelltext maskiert); `rich.ts` `hydrate(el)` zeichnet nach, in der Leseansicht, in Widgets
  der Live-Vorschau, in der Seitenvorschau und im Druck. KaTeX-CSS `./katex.css` mit Schriften `./fonts/KaTeX_*.woff2`
  (build-ui schreibt sie, nur woff2, prüft, dass das CSS nichts anderes lädt). Mathe-Syntax in `syntax.ts`
  (`MathInline`, `MathBlock`).
- **CSS-Snippets:** `sanitizeCss` (core/css.ts) auf dem Server beim Speichern und in der Seite beim Anwenden
  (`<style id="bsa-snippets">`). `cssclasses`: `noteClasses` ohne Klassen der App (`internalClasses` liest die Stylesheets
  der Seite außer dem Snippet-Element).
- **Sprache:** `UserSettings.language` (`de`/`en`, Server). Neue Texte immer mit `t('…')` schreiben und in
  `i18n-en.ts` übersetzen; `test/workspace-6.5.test.ts` findet fehlende.
- **Sprachdateien (seit 7.4.5):** Weitere Sprachen kommen als JSON-Datei `{ code, name, version, texts: { "Deutsch":
  "Übersetzung" } }` auf den Server, Ordner `<data>/languages/<code>.json` (Admin lädt sie unter Einstellungen,
  Aussehen, Sprachdateien hoch oder legt sie von Hand ab). Prüfung nur auf dem Server (`server/src/langpacks.ts`,
  Routen `server/src/api/rest/languages.ts`: `GET /v3/languages`, `GET /v3/languages/<code>`, `PUT /v3/languages` und
  `DELETE /v3/languages/<code>` nur Admin, keine Claude-Schlüssel). Regeln: Code `^[a-z]{2}(-[A-Z]{2})?$`, nicht
  `de`/`en`; Werte reiner Text (keine Tags/Entitäten, keine Links/Adressen außer denselben wie im deutschen Text, keine
  Steuer-, Bidi- oder unsichtbaren Zeichen, Zeilenumbruch nur wenn der deutsche Text einen hat), Länge höchstens
  3 × deutscher Text (mindestens 40, höchstens 2000 Zeichen), Platzhalter `{x}` genau wie im deutschen Text; Datei
  höchstens 1 MB und 5000 Texte. Ein Fehler lehnt die ganze Datei ab; schlechte Dateien im Ordner werden nie
  ausgeliefert (Admins sehen den Grund). Die Seite holt die Texte der gewählten Sprache und hält sie nur im Speicher;
  Reihenfolge Sprachdatei → Englisch → Deutsch. Rechtliche Formulierungen laufen über `tl('…')` (Englisch in
  `EN_LEGAL`), nie über eine Sprachdatei; die Rechtstexte selbst gar nicht über i18n. Vorlage: `langTemplate()` (alle
  Schlüssel aus `EN`, mit Englisch oder leer), Download in derselben Einstellung. Anleitung für Übersetzer:
  `docs/SPRACHEN.md`. Tests: `server/test/langpacks-7.4.5.test.ts`, `ui/test/langpacks-7.4.5.test.ts`, e2e
  `e2e/v-sprachdatei.spec.ts`.
- **Android:** `MainActivity.passThrough` (Bilder und PDF), `assetMime` (woff2), `Bridge` Befehl `print`
  (`Host.print`, `PrintManager` mit `createPrintDocumentAdapter`). Der App-Nachbau der Tests (`e2e/fake-native.ts`)
  bildet `passThrough` nach.
- **Tests:** siehe `docs/versionen/6.5.0.md`, Abschnitt „Wie getestet wurde“. Die Graph-Messung startet Chromium mit
  Grafikkarte (`--use-angle=d3d11`); `BSA_E2E_SOFTWARE_GL=1` misst ohne.

## 22. Vorlagen, Tagesnotizen, schnelles Erfassen (seit 6.6)

```
packages/core/src/
  datefmt.ts     Moment-kompatible Formate: formatDate, parseDate (streng, Hin- und Rückweg gleich), ISO-8601-Dauern,
                 addDuration/addUnit/setWeekday (Moment-Reihenfolge), Locale en (Woche ab Sonntag) und de (ab Montag)
  template.ts    renderTemplate (Kern-Variablen und sichere Templater-Teilmenge), renderFormat (QuickAdd-Format),
                 insertCapture, periodicPath/periodicDate/uniquePath
packages/server/src/app/notes.ts      NoteService.ensure (einmal anlegen), extract (Auslagern mit Leser-Prüfung)
packages/ui/src/workspace/
  flows-model.ts  Einstellungen je Person und Tresor (VaultPrefs.flows), sanitizeFlows
  flows.ts        reine Funktionen: Vorlagenordner, Eigenschaften zusammenführen, insertTemplate, Kalender-Monat,
                  vorige/nächste Tagesnotiz, Notizpfade, captureText, Direktlinks (parseDirectLink, applyLinkContent)
  Flows66.tsx     useFlows (Befehle, Dialoge, Schreiben), AskDialog, CaptureDialog, CalendarPane
packages/ui/src/app/flow-settings.tsx  Einstellungen „Vorlagen und Tagesnotizen“
packages/ui/src/engine/editor.ts       slashCompletions
packages/android/.../ShareInbox.java   Teilen und Schnell erfassen auf der App-Seite
```

- **Vorlagen-Engine (`core/template.ts`):** ein einziger Durchlauf über den Text der Vorlage; was eingesetzt wird
  (Titel, Antworten, Daten), wird nie erneut gelesen (keine rekursive Ersetzung). Kern-Variablen wie Obsidian
  (`{{title}}`, `{{date}}`, `{{time}}`, mit `:FORMAT`), dazu wie Calendar/Periodic Notes `{{date+1d:…}}`,
  `{{yesterday}}`, `{{tomorrow}}`, `{{monday:…}}`. Templater nur als Ausdruck in `<% %>` mit eigenem Tokenizer und
  Parser (Literale, Listen, `+`, Pfade `tp.…`, Aufrufe); Liste der Funktionen in `call()`. Alles andere, auch
  `<%* … %>`, bleibt als Text mit Warnung. Kein `eval`, kein `Function`, kein `vm` (ein Test prüft den Quelltext und
  3000 Zufallsausdrücke). Im Eigenschaftskopf der Vorlage werden Zeilenumbrüche eingesetzter Werte zu Leerzeichen.
  Grenzen `TEMPLATE_LIMITS` (200.000 Zeichen Vorlage, 500 Befehle, 20 Fragen).
- **Eigenschaften:** `insertTemplate` führt den Eigenschaftskopf der Vorlage in den der Notiz (fehlend oder leer:
  aus der Vorlage; Listen: Einträge ergänzt; sonst gilt die Notiz, die dokumentierte Regel von QuickAdd, weil Obsidian
  seine nicht beschreibt), der Rest kommt an die Schreibmarke, nie in den Kopf.
- **Einmal anlegen:** `POST /v3/vaults/<v>/notes/ensure { path, content }` → 201 angelegt, 200 schon da (mit Text
  und `write`), 409 an einem Pfad, den die Person nicht sehen darf. Seit der Gegenkontrolle 6.6c wird zuerst das Recht
  zum Anlegen geprüft (403 wie bei `PUT /notes`, auch für Leser bei einer vorhandenen Notiz und für Claude-Schlüssel
  nur zum Lesen); ein Zwilling einer verborgenen Notiz in anderer Schreibweise ergibt ebenfalls 403. `NoteService.ensure` hält je Tresor und Pfad
  (Kleinschreibung) eine Warteschlange, sucht vorher auch eine gleichnamige Notiz in anderer Schreibweise, schreibt
  mit `base null` (der Notizspeicher schreibt ohnehin nacheinander). Rechte wie beim Schreiben. Die Seite benutzt das
  für Tages- und Wochennotizen, QuickAdd-Ziele und `/new`; in der App ohne Verbindung geht das Anlegen in die
  Warteschlange von 6.4 (gibt es die Notiz inzwischen, wird der eigene Text als Konfliktkopie daneben gesichert).
- **Tagesnotizen, Wochennotizen, eindeutige Notizen:** `periodicPath` (Ordner plus Format, Schrägstriche im Format
  sind Unterordner, `..` und verbotene Zeichen ergeben null), `periodicDate` (streng zurückgelesen), `adjacentDaily`
  (vorige/nächste vorhandene), `uniquePath` (bei Belegung die nächste Minute). Der Kalender rechnet die Pfade der
  angezeigten 42 Tage aus, statt alle Notizen zu lesen.
- **Slash-Befehle:** eine zweite Quelle der CodeMirror-Vervollständigung; dieselben Befehle wie die Befehlspalette
  (nur die, die gerade gehen), unscharf gefiltert; Leertaste oder Escape schließen.
- **Direktlinks:** `/open`, `/new`, `/daily`, `/unique` mit `vault` (Name oder Kennung), `file`/`name`/`path`,
  `content` (höchstens 20.000 Zeichen), `append`, `prepend`, `overwrite` (nur `/new`), `heading`, `silent`. Der
  Server liefert für diese Pfade nur die Seite (GET ändert nichts). Die Seite nimmt den Link sofort aus der Adresse
  (`history.replaceState`), wartet die Anmeldung ab und zeigt bei allem außer `/open` einen Bestätigungsdialog;
  geschrieben wird erst danach über die normalen REST-Wege (Cookie, eigene `Origin`, JSON). `frame-ancestors 'none'`
  verhindert, dass eine fremde Seite den Dialog unterschiebt.
- **Android:** `ShareInbox` prüft Text (100.000 Zeichen, ohne Steuerzeichen), Bilder (nur `content:`-Adressen, Typ nach
  den ersten Bytes, PNG/JPEG/GIF/WebP, höchstens 4 zu je 10 MB) und legt alles im verschlüsselten Speicher unter
  `share` ab (über die Brücke nicht lesbar). Brücke: `pendingShare` (Text, Namen, Typen, Größen), `shareUpload { index,
  vault, folder }` (Java lädt die Bytes mit `Net.upload` nur an `/v3/vaults/<v>/files/<hash>`), `clearShare` (nach dem
  Speichern). Ereignis `share` bei neuem Teilen. Startbildschirm-Kurzbefehl „Schnell erfassen“ (`res/xml/shortcuts.xml`,
  Aktion `de.backsaide.app.CAPTURE`). Die Seite (`readShare` in `App.tsx`) prüft das JSON noch einmal.
- **Gegenkontrolle 6.5c (in 6.6 behoben):** Versionen nur mit lesbarem Pfad (`NoteService.versions`), Zusammenführen und
  Auslagern vergleichen die Leser (`readersCovered`), Auslagern über `POST …/notes/<id>/extract`, Zusammenführen in
  einem Schritt mit Rücknahme, Linktexte für alle Leser richtig (`VaultIndex.linkTextFor`, sonst bleibt der Link und die
  Notiz zählt als übersprungen), CSS-Escapes bis zum Fixpunkt (`unescapeCssFully`), Diagramm-CSS ohne Verschachtelung,
  `:root`, `body`, `:has(`, `position: fixed/sticky`, Regex-Worker mit Kopie je Tresor (`snapshotChars`, 413
  `too_large`), CSP der App auch für gebündelte Dateien. Einzelheiten in `docs/versionen/6.6.0.md`.
- **Gegenkontrolle 6.6:** `parseDate` lehnt Formate ab, in denen eine Zahl variabler Breite direkt auf eine Zahl folgt
  (sonst exponentielles Zurücksetzen des regulären Ausdrucks), höchstens 24 Gruppen; `noNewProperties` verhindert, dass
  Text von außen (Antwort, Erfassen, Teilen, Direktlink) am Anfang einer Notiz ohne Eigenschaften zu einem
  Eigenschaftskopf wird; `ShareInbox.put` ergänzt ein wartendes Geteiltes statt es zu ersetzen. Bericht
  `.planning/neuansatz/18-gegenkontrolle-6.6.md`.
- **Gegenkontrolle 6.6c (in 6.7 behoben):** `ensure` prüft zuerst das Recht zum Anlegen (kein Hinweis mehr auf
  verborgene Notizen, R66C-1). `parseDate` ist ein Scanner von links nach rechts ohne regulären Ausdruck über das ganze
  Format: Zahlen gierig, ein Format, in dem auf eine Zahl variabler Breite etwas folgt, das mit einer Ziffer beginnen
  kann (auch eine Ziffer als Text wie in `Y1Y`), wird abgelehnt, höchstens 5000 Schritte (R66C-2). `renderTemplate` und
  `renderFormat` suchen jede Markierung nur einmal vorwärts (`nextOf`), höchstens 100 Warnungen, die Ausgabegrenze von
  1 MB gilt nach jedem Wert (R66C-3, O-2). Der CSS-Filter behält nur `@media`, `@supports`, `@font-face` (Adressen wie
  sonst nur vom eigenen Server), `@keyframes` und `@layer` und entfernt jede andere At-Regel samt Block, wiederholt bis
  nichts mehr wegfällt (R66C-4). Der Bestätigungsdialog eines Direktlinks zeigt den ganzen Text scrollbar mit der Zahl
  der Zeichen (`linkPreview`, R66C-5); `heading` bleibt einzeilig (O-5). `ShareInbox` hat eine Sperre für alle
  Instanzen, jedes Teilen ist ein Teil mit eigener Version (`v` in `pendingShare`), `clearShare { v }` löscht nur die
  gezeigten Versionen (ohne `v`, alte Seite: alles), Bilder liegen einzeln unter `share-img:<key>` (R66C-6, O-4).
  `VaultIndex.linkTextFor` baut die Sicht je Leser einmal je Vorgang (O-1). Offen (O-3): Die erste Regex-Suche auf
  einem kalten Worker kann auf einem stark belasteten Rechner mit 422 `query_timeout` enden, weil das Laden des Workers
  in die Suchzeit fällt. Eine Bereitmeldung des Workers würde das beheben, verlängert aber die Abbruchzeit einer bösartigen
  Suche um die Ladezeit (der ReDoS-Test mit 2 s Grenze scheiterte damit unter Last); deshalb nicht umgesetzt. Bericht
  `.planning/neuansatz/19-gegenkontrolle-6.6c.md`.
- **Arbeitsbereich unter Windows (6.6):** `WorkspaceStore` versucht ein ersetzendes Umbenennen oder Lesen, das Windows
  kurz mit EPERM/EACCES/EBUSY ablehnt, bis zu fünfmal erneut (`workspaceIo`, in Tests ersetzbar) und liest unter
  derselben Sperre wie beim Schreiben.
- **Tests:** `core/test/template.test.ts`, `server/test/flows-6.6.test.ts`, `*/test/review-6.6-independent.test.ts`, `server/test/review-6.5c-*.test.ts`,
  `ui/test/flows-6.6.test.ts`, `ui/test/review-6.5c-*.test.ts`, `e2e/wz-66.spec.ts`, JVM `ShareInboxTest`.

## 23. Datenbank-Ansichten im Stil von Bases, Dataview, Tasks, Kanban (seit 6.7)

```
packages/core/src/query/bases/
  yaml.ts      YAML-Teilmenge der .base-Dateien (Block- und Flussform, Zitate, Blocktexte; keine Anker, Aliase, Tags;
               Grenzen YAML_LIMITS 256 KB, Tiefe 32, 20.000 Knoten; Objekte ohne Prototyp)
  regex.ts     eigene Regex-Maschine (Pike-VM, Laufzeit linear in Muster × Text, jeder Schritt gezählt); Syntax wie
               JavaScript, ohne Rückverweise und Lookaround (Fehler), Flags g i m s u
  expr.ts      Parser der Formelsprache (Pratt/rekursiver Abstieg, Grenzen EXPR_LIMITS), Dataview-Modus (`=`, and/or,
               [[Links]], date(today), dur(1 day))
  values.ts    Werte (Datum, Dauer, Liste, Objekt, Link, URL, Datei, Regex, Bild, Icon, HTML), Umwandlung der Eigenschaften
  evaluate.ts  Auswerter mit Funktionsbibliothek, Budget (Zeit, Schritte, Speicher), Dataview-Funktionen
  spec.ts      .base-Format (filters, formulas, properties, summaries, views), Formeln vorab übersetzt
  engine.ts    runBase: Filter, Suche, Sortierung, Limit, Gruppen (groupOrder), Spalten, Zusammenfassungen; toCsv, toMarkdown
  host.ts      Zeilen aus Notiz-Metadaten (toBaseDoc), makeHost (Links nur unter den übergebenen Zeilen), Inline-Felder
  dataview.ts  DQL-Teilmenge (TABLE, LIST, TASK, FROM, WHERE, SORT, GROUP BY, LIMIT)
  tasks.ts     Aufgaben im Format des Tasks-Plugins, Abfragesprache der `tasks`-Blöcke
  kanban.ts    Markdown-Kanban-Boards (parseBoard, moveCard)
  edit.ts      setNoteProperty (nur die Zeilen der Eigenschaft), toggleTask
packages/server/src/app/bases.ts      BaseService: Zeilen mit Rechten, Zwischenspeicher je Notiz-Revision, Budget je Person
packages/ui/src/bases/                BaseView.tsx (Tabelle, Karten, Liste, Kanban, Dataview, Aufgaben), Board.tsx,
                                      client.ts (REST), mount.ts (Platzhalter beleben), lazy.tsx (nachgeladen)
```

- **Kein eval:** Formeln laufen nur im eigenen Interpreter; ein Test prüft den Quelltext von `core/query/bases` auf
  `eval`, `Function`, `vm`, `import()` und `new RegExp`. Reguläre Ausdrücke in Formeln laufen auf `regex.ts`, nie auf
  der Regex-Maschine von JavaScript, deshalb kein ReDoS und keine Auswertung im Worker nötig.
- **Grenzen je Auswertung** (`DEFAULT_BUDGET`): 1,5 s, 30 Mio. Schritte, 64 Mio. Zeichen bzw. Listeneinträge, Text
  höchstens 1 Mio. Zeichen, Liste 100.000 Einträge. Überschreitung: `LimitError` (REST 422 `base_timeout` oder
  `base_too_large`); Typfehler bleiben in der Zelle (`EvalError`). Dazu je Person 10 s Auswertungszeit je Minute
  (429 `base_budget`).
- **Rechte (Zeilen-ACL):** `BaseService.docs` nimmt nur lesbare Notizen (`NoteService.list`, für Claude mit dessen
  Regeln) und nur Anhänge, deren Ordner lesbar ist und die keine verborgene Notiz dieses Tresors benutzt. Links,
  Rückverweise, `file()`, `link().asFile()` und `this` werden nur unter diesen Zeilen aufgelöst. Ergebnis: Eine Person
  bekommt genau das, was ein Tresor nur mit den für sie lesbaren Notizen ergäbe (Test `server/test/bases-6.7.test.ts`
  vergleicht das über Zeilen, Summen, Gruppen, Fehler, Dataview und Aufgaben).
- **REST:** `POST /v3/vaults/<v>/base` (`path` oder `source`, `view`, `this`, `search`, `sort`, `maxRows`, `format`
  json|csv|markdown), `POST …/dql { q, this }`, `POST …/tasks/query { q }`, `POST …/notes/<id>/property { name, value |
  remove }`, `POST …/notes/<id>/task { line, text, done }`. MCP: `base_query` (nur lesen; `path`, `base` oder `dql`).
- **Bearbeiten:** Tabellenzelle und Kanban schicken eine Eigenschaft an den Server; `setNoteProperty` ändert nur deren
  Zeilen, geschrieben wird mit der gelesenen Revision und Drei-Wege-Abgleich. Offene Notizen bekommen die Änderung über
  `onCommit` als Yjs-Änderung (Abschnitt 17), Getipptes bleibt. Markdown-Kanban-Boards ändert die Seite selbst
  (Live-Dokument oder Speichern wie beim Tippen).
- **Seite:** `render.ts` schreibt für ` ```base `, ` ```dataview `, ` ```tasks ` und `![[x.base]]` nur Platzhalter
  (`.base-embed` mit maskierten `data-`Attributen, nur oben, nicht in Einbettungen); `rich.ts hydrate` ruft
  `mountBases`, der Arbeitsbereich belebt sie (`registerBases`). `.base`-Dateien zeigen ihre Ansicht, „Quelltext“
  bearbeitet das YAML. Linke Seitenleiste „Aufgaben“ (Tasks). Befehle „Neue Base erstellen“, „Alle Aufgaben zeigen“.
- **Tests:** `core/test/bases.test.ts` (34 goldene Beispiele aus der Obsidian-Hilfe), `bases-parts.test.ts`
  (Regex gegen JavaScript, YAML, Parser, kein eval), `bases-plugins.test.ts`, `server/test/bases-6.7.test.ts`,
  `server/test/perf/bases.perf.ts` (5.000 Zeilen unter 500 ms), `ui/test/bases-6.7.test.ts`, `e2e/wz-67.spec.ts`.
- **Gegenkontrolle 6.7 (in 6.7 behoben, `.planning/neuansatz/20-gegenkontrolle-6.7.md`):** YAML-Werte über mehrere
  Zeilen in einem Durchlauf (`Scan`, R67-1); `AS`/`ASC`/`DESC` in Dataview ohne zurücksetzende reguläre Ausdrücke
  (R67-2); jedes Ergebnis wird vor dem Bauen gegen das Speicherbudget gezählt, ein Listeneintrag achtfach, Texte über
  `textUpTo` mit Grenze, Zellen höchstens 100.000 Zeichen (R67-3); höchstens 1000 verschachtelte Auswertungen,
  Stapelüberlauf als 422 (R67-4); zahlähnlicher Text wird gequotet (R67-5); Regex wie JavaScript (Canonicalize, Gruppen
  je Wiederholung zurückgesetzt, Quantor nach Quantor ist ein Fehler) (R67-6). Tests `*/test/review-6.7-independent.test.ts`.
- **Gegenkontrolle 6.7c (in 6.8 behoben, `.planning/neuansatz/21-gegenkontrolle-6.7c.md`):** Schlüssel des YAML-Lesers
  in einem Durchlauf statt mit zurücksetzendem Ausdruck, und kein nativer regulärer Ausdruck mit Quantor auf Gruppen oder
  faulem Quantor mehr in Abfrage-, Vorlagen-, Datums- und Eigenschaften-Code (Test `core/test/r67c-fixes.test.ts` prüft
  den Quelltext) (R67C-1); Inline-Felder von Dataview per Handscan mit Arbeitsgrenze je Notiz (R67C-2); jede Zelle der
  Antwort zählt gegen das Budget, Dataview baut nur die gelieferten Zeilen, Antworten über 8 MB: 413 mit deutscher
  Meldung, das Serialisieren läuft in der gemessenen Zeit, Tasks-Abfragen zählen ihre Schritte (R67C-3); `hasTag`,
  `max`, `min` zählen Listenkopien vorher, Schleifen statt Spread (R67C-4); CSV neutralisiert Formelanfänge nach jedem
  Trenner und quotet `;` und TAB (R67C-5); Zeilentrenner U+2028/U+2029/U+0085 werden beim Bearbeiten Leerzeichen und
  stören den Eigenschaftskopf nicht mehr (R67C-6); Android `ShareInbox` bietet einen gespeicherten Teil nach 20 Teilen
  nicht erneut an (Stücke mit eigener Version).

## 24. Pinnwand und Ansicht, eigene Formate (seit 6.8)

```
packages/core/src/pinnwand/
  format.ts      Pinnwand-Format (`.pinnwand`, docs/formate/pinnwand.md): lesen, schreiben in fester Form, Grenzen,
                 Dateiverweise, Umbenennen, Gliederung als Markdown
  jsoncanvas.ts  Import und Export von JSON Canvas 1.0 (Obsidians `.canvas`), nur nach der Spezifikation
  ydoc.ts        Pinnwand als Yjs-Dokument (Wurzeln nodes, edges, canvas; f:/j:-Felder, z, o), Yjs wird übergeben
  meta.ts        Index: Dateikarten mit Notizen sind Einbettungen (genauer Pfad); seit 6.8c auch Links, Einbettungen und
                 bsa:-Anhänge der Textkarten und das Hintergrundbild von Gruppen
packages/core/src/query/bases/ansicht.ts  Ansicht-Format (`.ansicht`, docs/formate/ansicht.md), Import/Export `.base`
packages/server/src/collab/kinds.ts       Art des Live-Dokuments (Text oder Pinnwand) und Prüfung jeder Pinnwand-Änderung
packages/ui/src/pinnwand/                 model.ts, geometry.ts, Cards.tsx, Edges.tsx, Controls.tsx, Board.tsx, export.ts,
                                          lazy.tsx (eigener, nachgeladener Teil)
packages/ui/src/download.ts               Dateien an die Person geben (Browser-Download, in der App „Speichern unter“)
packages/android/.../ExportFile.java      Prüfung der Exporte für die Brücke `saveFile`
```

- **Eigene Formate:** Die App speichert Pinnwände als `.pinnwand` und Datenbank-Ansichten als `.ansicht`. Obsidians
  `.canvas` und `.base` sind nur Import- und Exportziele: Der Importer wandelt sie um (`Plan.canvas` → `Plan.pinnwand`,
  `Liste.base` → `Liste.ansicht`); liegt eine solche Datei schon im Tresor, zeigt die App sie nur an und bietet
  „In Pinnwand umwandeln“ bzw. „In Ansicht umwandeln“ an (die alte Datei bleibt). Neue Dateien legen die Befehle „Neue
  Pinnwand erstellen“ und „Neue Ansicht erstellen“ an. In der Oberfläche heißt Canvas „Pinnwand“.
- **Live-Dokument:** Der Raum (`collab/room.ts`) wählt beim Öffnen die Art nach dem Pfad (`kinds.ts`). Für eine Pinnwand
  wird der gespeicherte Text als Karten-Maps geladen, zurückgeschrieben wird in der festen Form; verglichen wird mit der
  kanonischen Form des gespeicherten Textes (`canon`), deshalb schreibt der Raum ohne echte Änderung nie. Jede Änderung wird
  geprüft: nur die drei Wurzeln, in `nodes`/`edges` nur Maps je Kennung, darin nur `z` (Zahl), `o` (Namensliste),
  `f:<Feld>` (Grundwert) und `j:<Feld>` (JSON-Text einer Liste oder eines Objekts); wohin ein Eintrag gehört, wird über
  Eltern oder Ursprung im Raum oder im Update selbst bestimmt. Keine Texttypen, keine verschachtelten Typen, keine Bytes.
  Schreiber ohne Editor (REST, MCP, Umbenennen) gehen wie bei Notizen über einen Fork am Stand ihres Textes. Eine Datei,
  die keine gültige Pinnwand ist, hat kein Live-Dokument (422), die Seite zeigt ihren Text. Wird eine Datei in eine
  andere Art umbenannt, endet der Raum (4409).
- **Rechte:** Die Seite löst Dateikarten nur unter den lesbaren Notizen und Anhängen auf; eine verborgene Datei sieht aus
  wie eine fehlende („Datei nicht gefunden: …“), es wird nichts von ihr geladen. Leser bekommen die Rolle `reader` und
  jede Änderung wird abgelehnt (4403). Die Links einer Pinnwand im Index folgen den Rechten wie alle Links. Beim Umbenennen
  einer Notiz werden Dateikarten nur in Pinnwänden angepasst, die die Person schreiben darf und deren Leser das Ziel
  sehen. MCP `read_pinnwand` (nur lesen) liefert eine Gliederung; fehlend, verborgen und keine Pinnwand antworten gleich.
- **Webseiten-Karten:** bewusst kein iframe. Die CSP der Seite bleibt `frame-src 'none'`; eine Webseite ist eine
  Link-Karte (Adresse, `rel="noopener noreferrer nofollow"`, `referrerpolicy="no-referrer"`), nichts wird von der Seite
  geladen, auch keine Vorschau (kein Abruf fremder Adressen durch den Server, kein Weg für SSRF).
- **Bedienung:** Karten ziehen (Raster 20 px und Einrasten an anderen Karten, Leertaste schaltet ab, Umschalt hält die
  Richtung), Größe ändern, Doppelklick legt eine Textkarte an bzw. bearbeitet, Verbindungen über die vier Griffe (loslassen
  auf leerer Fläche legt eine neue Karte an), Beschriftung, Richtung und Farbe, Gruppen (bewegen ihren Inhalt mit,
  Hintergrundbild), Ausrichten und Verteilen, Rückgängig/Wiederholen nur der eigenen Änderungen (`Y.UndoManager` mit
  eigenem Ursprung), Schwenken (Hintergrund ziehen, mittlere Taste, Leertaste, Mausrad), Zoomen (Strg+Rad, Knöpfe,
  Umschalt+1 alles), Ordner hinzufügen (Dateikarten aller lesbaren Notizen des Ordners). Exporte: PNG, SVG, PDF (Druckweg),
  JSON Canvas, Markdown-Gliederung. Einbetten mit `![[Name.pinnwand]]` (nur lesen).
- **Leistung:** Schwenken und Zoomen setzen nur die Transformation (keine Neuzeichnung der Karten), welche Karten im DOM
  sind, folgt 90 ms später; Karten und Verbindungen zeichnen nur neu, wenn sich ihre Daten ändern. Messung im
  Playwright-Test `e2e/wz-68.spec.ts` (500 Karten, Chromium mit Grafikkarte, Windows-PC): 38 bis 60 Bilder/s je nach Last;
  ohne Grafikkarte (`BSA_E2E_SOFTWARE_GL=1`) gilt die Grenze 15.
- **Ansicht:** `.ansicht` ist JSON mit eigenen Schlüsseln (docs/formate/ansicht.md) und wird auf dieselbe innere Struktur
  abgebildet wie 6.7 (`specOf`). Der Server erkennt eine Ansicht am `{` (sonst YAML eines `base`-Blocks oder einer
  `.base`-Datei, zur Kompatibilität). Codeblöcke ` ```ansicht ` und Einbettungen `![[Name.ansicht]]` laufen wie bei 6.7.
- **Tests:** `core/test/pinnwand.test.ts` (echte `.canvas`-Dateien aus MIT-Projekten unter `core/test/fixtures/canvas/`,
  Import behält alles, Export ergibt dasselbe JSON, Rundreise, Yjs-Zusammenführung), `core/test/ansicht.test.ts`,
  `server/test/pinnwand-6.8.test.ts` (Prüfung der Änderungen, zwei Personen, kein Neuschreiben, REST-Schreiber, Leser,
  Umbenennen, Index, MCP, Ansicht), `ui/test/pinnwand-6.8.test.ts`, `e2e/wz-68.spec.ts`, `e2e/x-app.spec.ts` (App-Ersatz,
  Export über „Speichern unter“), JVM `ExportFileTest`, `ShareInboxR67cTest`.

## 25. Exporte und Umzug (seit 6.8)

Grundsatz: backsAIde speichert in eigenen Formaten (Markdown-Notizen, `.pinnwand`, `.ansicht`). Alle anderen Formate,
auch die von Obsidian, sind nur Exportziele. Exporte entstehen aus genau dem, was die Person sehen darf.

```
packages/core/src/export/
  zip.ts        kleiner ZIP-Schreiber (gespeichert oder mit übergebener DEFLATE-Funktion), CRC-32, sichere Namen
  markdown.ts   eigenes Blockmodell einer Notiz (Überschriften, Absätze, Listen mit Aufgaben, Zitate/Callouts, Code,
                $$-Mathe, Tabellen, Linien; inline Fett/Kursiv/Durchgestrichen/==Mark==, Code, Links, [[Wiki]], ![[Embed]],
                Bilder; %%Kommentare%% entfernt); linear, Verschachtelung begrenzt
  plaintext.ts  Notiz als reiner Text; ExportContext (noteText, image) beantwortet nur Lesbares
  docx.ts       Notiz als DOCX (WordprocessingML): Stile, Nummerierung, Tabellen, Bilder (inline), Links nur http(s)/mailto
  xlsx.ts       Tabellen als XLSX (SpreadsheetML): Inline-Strings, nie <f>, formelähnlicher Text mit quotePrefix-Stil
  table.ts      Ergebnis einer Ansicht als JSON-Zeilen, HTML-Tabelle (eigenständige Datei), Tabellenzeilen, XLSX
  enml.ts       Notiz als ENML (nur Elemente aus enml2.dtd, kein id/class/on*, en-todo, en-media mit MD5)
  xml.ts        Escapen (ungültige XML-Zeichen entfernt), Bildgröße und -typ aus den ersten Bytes
packages/server/src/umzug/
  collect.ts    was ein Sammel-Export enthalten darf (Notizen über NoteService.list, Anhänge mit canReadFileIn)
  paths.ts      sichere Dateinamen (Windows-Gerätenamen, ., .., Steuer- und reservierte Zeichen, 120 Zeichen), PathSet
  rewrite.ts    Links umschreiben ([[x]], ![[x]], bsa:HASH), nicht in Codeblöcken und Inline-Code
  targets.ts    Paketaufbau je Ziel (markdown, obsidian, logseq, notion, joplin)
  enex.ts       Evernote-Export als Strom
  stream.ts     Route, Grenzen, ZIP-Strom (fflate), JSON-Form für die App
packages/ui/src/export/   ExportDialog.tsx (Notiz, Ordner, Tresor), note.ts (Notiz-Formate), server.ts (Server-Exporte,
                          App über as=json), UmzugSection.tsx (Einstellungen, Tresor)
packages/ui/src/bases/    export.ts, ExportMenu.tsx (Menü „Exportieren“ einer Ansicht)
packages/ui/src/pinnwand/export.ts  (schon vor diesem Block: PNG, SVG, PDF, .canvas, Markdown-Gliederung)
```

**Formate je Sicht**

| Sicht | Formate | wo gebaut |
|---|---|---|
| Notiz | Markdown, Text, HTML (eigenständig, Bilder als data:-Adressen, CSP-Meta), PDF (Druckweg), DOCX | Seite |
| Pinnwand | PNG, SVG, PDF, JSON Canvas, Markdown-Gliederung | Seite |
| Ansicht | CSV, Markdown-Tabelle, JSON, HTML-Tabelle, PDF (Druckweg), `.base` | Seite, Zeilen vom Server |
| Ansicht | XLSX | Server (`POST …/base` mit `format: 'xlsx'`, Antwort `{ data: base64 }`) |
| Ordner, Tresor | ZIP für markdown, obsidian, logseq, notion, joplin; ENEX | Server (`GET …/export`) |

`POST /v3/vaults/<v>/base` nimmt zusätzlich `format: 'html' | 'rows' | 'xlsx'` und `title`. HTML wird als `text/plain`
ausgeliefert (Download, nie als Seite dieser Herkunft gezeigt). Höchstens 5.000 Zeilen (Grenze von BaseService).

**Route der Sammel-Exporte:** `GET /v3/vaults/<v>/export?target=markdown|obsidian|logseq|notion|joplin|enex&folder=…&as=json|check`.
Anmeldung wie alle v3-Routen (Cookie oder Schlüssel), `noClaude` (Claude-Schlüssel bekommen 403, auch wenn ihre Regeln
Lesen erlauben: ein Sammel-Export ist kein MCP-Weg), GET ändert nichts. `as=check` macht alle Prüfungen und antwortet
204 (die Seite fragt vor dem Download, damit eine Ablehnung als Text erscheint). `as=json` antwortet `{ name, mime, data }`
(base64) bis 20 MB; die App gibt das an die Brücke `saveFile`. Fehler: 400 `bad_target` oder `bad_folder`, 404 (Ordner
ohne lesbare Notiz, genauso wie ein fehlender Ordner), 413 `export_too_large_for_app`, 429 `export_busy` (je Person einer,
serverweit zwei), 507 `export_too_large` (über 4 GB oder 65.000 Einträge, kein ZIP64). Nach 10 Minuten bricht der Strom
ab (`EXPORT_LIMITS.maxMs`, die Datei ist dann unvollständig). Der ZIP-Strom wartet auf das Netz (`drain`); Anhänge werden
erst beim Schreiben gelesen, Texte erst dann umgewandelt. Ohne Parameter ist es das Markdown-Paket (bisher: Übergabe-ZIP);
`/v2/export` bleibt als Route, benennt seine Einträge seit 6.8c aber mit denselben Reinigern (`umzug/paths.ts`).

**Rechte (ACL wie beim Ansehen):**

- Notizen: `NoteService.list(principal)`. Verborgene Ordner, Einzelnotizen, Versionen, Papierkorb und Rückverweise kommen
  nie hinein.
- Anhänge: `canReadFileIn` prüft strenger als `canReadFile`: im exportierten Tresor muss der Ordner lesbar sein, in den
  der Anhang hochgeladen wurde, **und** jede Notiz dieses Tresors, die ihn benutzt. Ein Bild, das eine verborgene Notiz
  einbettet, geht nie hinaus, auch wenn die Person es über einen anderen Tresor sehen dürfte.
- Links werden unter den exportierten Notizen aufgelöst (`LinkResolver` über die lesbaren Pfade): Ein Link auf eine
  verborgene Notiz wird geschrieben wie ein Link auf eine fehlende (gleicher Text, gleiche Form). Eingebettete Notizen
  setzt nur der Notiz-Export ein, und nur aus `ws.notes` (lesbar). Ansichten in Paketen (Notion-CSV, Tabellen anderswo)
  rechnet `BaseService.run` mit dem Principal (Zeilen-ACL, Budget je Person).
- In der Seite: Notiz-Exporte lesen nur `ws.notes` und `ws.view` und laden Bilder nur, wenn der Anhang in der Liste der
  lesbaren Dateien steht; der Server antwortet für andere 404.
- Tests: `server/test/exports-6.8.test.ts` (jedes Ziel, Ordner, JSON-Form, ENEX; Geheimnisse in keinem Byte; die Zeilen
  mit einem Link auf eine verborgene und auf eine fehlende Notiz gleich), `ui/test/exports-6.8.test.ts`,
  `e2e/wz-68-exports.spec.ts` (Mitglied ohne Ordner), `e2e/x-app.spec.ts` (App über `saveFile`).

**Sicherheit sonst:** CSV setzt vor `= + - @ Tab CR` am Anfang einer Zelle ein Apostroph und setzt jede Zelle mit
`, ; Tab CR LF "` in Anführungszeichen (`csvCell`; eine Zelle in Anführungszeichen teilt keine Tabellenkalkulation, auch
nicht das deutsche Excel am `;`, deshalb seit 6.8c kein Apostroph mehr mitten in der Zelle), XLSX schreibt nie `<f>` und
markiert solchen Text mit `quotePrefix`. Dateinamen in Paketen über `safeSegment` (keine Pfadbestandteile außerhalb,
`CON`, `NUL`, `COM1` … mit Unterstrich davor), der ZIP-Schreiber des Kerns lehnt `..`, absolute Pfade, Backslash,
Steuerzeichen und doppelte Namen ab. `Content-Disposition` mit ASCII-Ersatz und `filename*` (RFC 6266, RFC 8187).
Sensibles bleibt im Backend: Die Seite speichert nichts (kein localStorage, sessionStorage, IndexedDB); in der App gehen die
Bytes nur durch die Brücke an „Speichern unter“ (`ExportFile.check`: Typen, Größe, Name).

**Paketaufbau und Quellen (Reinraum: nur öffentliche Dokumentation, kein fremder Quelltext; abgerufen 19.11.2026)**

- *Obsidian* (obsidian.md/help/data-storage, /manage-vaults, /links, /embeds, /properties, /bases/syntax;
  jsoncanvas.org/spec/1.0): Tresor = Ordner mit Markdown; `.obsidian` legt Obsidian selbst an (die Hilfe verlangt ihn
  nicht, also fehlt er). `.pinnwand` → `.canvas` (`exportJsonCanvas`, Dateikarten auf die exportierten Pfade umgestellt),
  `.ansicht` → `.base` (`ansichtToBase`), Wiki-Links auf Pinnwände und Ansichten auf den neuen Pfad, Anhänge unter
  `Anhänge/` mit ihrem Namen (Obsidian findet `![[name.png]]` überall), `bsa:`-Links als relative, prozentkodierte
  Markdown-Links.
- *Logseq* (Dokumentationsgraph github.com/logseq/docs, Seiten „How to create a Logseq graph using existing Markdown
  files“, „Filename format“, „Properties“, „Built-in Properties“, „setting / preferred journal format“, „Assets“):
  `pages/`, `journals/`, `assets/`; Dateinamen im Format `:triple-lowbar` (`/` → `___`, andere unzulässige Zeichen
  %-kodiert); Seitenname = Notizname, nur bei gleichen Namen (ohne Groß/Klein) mit Ordner als Namensraum; Pinnwände und
  Ansichten bekommen „(Pinnwand)“ bzw. „(Ansicht)“; Eigenschaften als `key:: value` vor dem ersten Block (`aliases` →
  `alias`, Listen mit Komma); jeder Block ein `- `-Punkt, Listen mit Tabs eingerückt. Tagesnotizen `JJJJ-MM-TT` →
  `journals/JJJJ_MM_TT.md`, Links darauf mit dem Standardtitel (`:journal/page-title-format` „MMM do, yyyy“, z. B.
  `[[Nov 19th, 2026]]`). Keine eigene `config.edn` (die Doku sagt nicht, ob eine Teil-Konfiguration mit den Vorgaben
  zusammengeführt wird). **Nicht dokumentiert, nur beobachtet:** Format der Journal-Dateinamen und Tabs als Einrückung.
- *Notion* (notion.com/help/import-data-into-notion): ZIP mit Markdown und CSV („If you want to preserve folder structure,
  zip a folder and import the ZIP“; „CSV files import as a Notion database“). Ansichten → CSV (`toCsv`, Kopfzeile zuerst),
  Pinnwände → Markdown-Gliederung, Eigenschaften als Liste oben, Wiki-Links als relative Markdown-Links. **Nicht
  dokumentiert:** Bilder und Links zwischen Seiten beim Markdown-Import, welche CSV-Spalte der Titel wird.
- *Joplin* (joplinapp.org/help/apps/import_export, /help/dev/spec/interop_with_frontmatter): Verzeichnis-Import, Ordner →
  Notizbücher; Front Matter mit `title`, `created`, `updated` (Form `1970-01-01 00:00:00Z`) und `tags`, Leerzeile danach;
  andere Eigenschaften als Liste im Text. JEX ist nur als „tar of RAW“ beschrieben und nicht spezifiziert, deshalb nicht
  gebaut. **Nicht dokumentiert:** wie verlinkte Bilder beim Markdown-Import zu Ressourcen werden.
- *Evernote* (xml.evernote.com/pub/evernote-export3.dtd, enml2.dtd; dev.evernote.com/doc/articles/enml.php,
  creating_notes.php): `en-export` mit `export-date`, `application`, `version`; Reihenfolge in `note` wie die DTD
  (title, content, created, updated, tag*, resource*); Daten `yyyyMMddTHHmmssZ`; Titel 1–255, Tags 1–100 Zeichen ohne
  Komma; Inhalt als CDATA (`]]>` aufgeteilt), höchstens 5.242.880 Zeichen (sonst gekürzt mit Hinweis); Ressourcen
  base64 in Zeilen zu 76 Zeichen, MIME aus den ersten Bytes, höchstens 25 MB, `en-media hash` = MD5 der Bytes. Links
  zwischen Notizen bleiben Text (Evernote verknüpft über Server-Kennungen). Der Test prüft die Inhaltsmodelle der DTD mit
  eigenem Prüfer (kein DTD-Validator im Projekt; die DTD-Datei selbst liegt nicht im Repo).
- *Office*: ECMA-376 5. Ausgabe Teil 1 (WordprocessingML, SpreadsheetML) und Teil 2 (Open Packaging Conventions); ZIP nach
  PKWARE APPNOTE 6.3.10.

**Offen und bewusst so:** Den echten Import in Obsidian, Logseq, Notion, Joplin und Evernote hat noch niemand mit den
Programmen geprüft (Schritt des Besitzers). Die Office-Dateien sind gegen die Struktur geprüft (wohlgeformt, Reihenfolge
der Elemente), nicht in Word, Excel oder LibreOffice geöffnet. Mathe und Mermaid stehen in HTML und DOCX als Quelltext.

**Gegenkontrolle 6.8x (unabhängig, in eigenem Arbeitsbaum, behoben):** Tests `*/test/review-6.8x-independent.test.ts`.
R68X-1 Link-Umschreiben in den Paketen quadratisch auf langen `[`-Folgen, der Server stand still (jetzt ein Durchlauf,
`rewrite.ts`); dabei gefunden: dieselben Ausdrücke in `core/meta.ts` (Index bei jedem Schreiben) und `[^…]`, ersetzt durch
lineare Scanner mit Zufallsvergleich gegen die alten Ausdrücke (`core/test/meta-linear-6.8.test.ts`); Sammel-Exporte lesen
Anhänge und Tags aus dem Index statt erneut zu parsen. R68X-2 `parseInline` quadratisch (Suchen werden wiederverwendet).
R68X-3 ein Client, der nicht mehr liest, hielt seinen Platz über die Frist hinaus (Warten auf `drain` endet an der
Frist; Belegt-Prüfung vor dem Sammeln). R68X-4 Anhänge, die nur eine verborgene Pinnwand oder `.canvas` zeigt, gingen
hinaus (Dateikarten mit Anhängen zählen jetzt im Index als Nutzung, `.canvas` wird als Brett gelesen; betraf auch die
Anhangliste). R68X-5 doppelte Anhangnamen im Paket. R68X-6 Einbettungen ohne Gesamtbudget (jetzt höchstens 50 je
Export). R68X-7 leeres `<tbody>` in ENML. R68X-8 Apostroph am Ende eines Blattnamens. R68X-9 DOCX langer Notizen
scheiterte am Argument-Spread. R68X-10 ENEX-Inhalt über der Grenze nach dem Escapen. R68X-11 `CONIN$`, `CONOUT$`.

**Gesamtprüfung 6.8b (nach dem Zusammenführen, `.planning/neuansatz/23-gegenkontrolle-6.8b.md`):** R68B-1 der
Notiz-Leser der Exporte (`core/export/markdown.ts`) hatte rückspringende Ausdrücke für Überschrift, Linie,
Tabellentrenner und das Ende von Webadressen; jetzt Handscanner, und `core/test/regex-audit.ts` prüft auch
`src/export/`. Regel: in Exportcode kein `(.*)$` (ein U+2028 lässt `.*` vor dem Zeilenende stehen bleiben), sondern
`([\s\S]*)$`. R68B-2 die Live-Prüfung einer Pinnwand sieht auch die Löschliste (`format`, `version` und die Listen
dürfen nicht gelöscht werden). R68B-3 Tiefe der `j:`-Felder wie im Format. R68B-4 die Größenschätzung zählt Text wie in
der Datei (Escapes), und der Raum meldet nach jeder Änderung deren Zeichen (`DocKind.grew`). R68B-5 `entryValue` macht
Ersatzzeichen-Escapes zu U+FFFD. R68B-6 `/v2/export` nimmt über `claimExport` einen Platz, hat Frist und Leerlaufgrenze
(`EXPORT_LIMITS.idleMs`, 60 s ohne Abnahme gilt für alle Exporte) und prüft Anhänge mit `canReadFileIn`. R68B-7
`safeSegment` entfernt Formatsteuerzeichen.
Nach dem Zusammenführen gefunden (App-Test, zeitabhängig): Ein Yjs-Eintrag einer Karte kann mehrere Werte tragen, wenn
der Client frühere Werte für Rückgängig aufhebt und Yjs sie zusammenfasst; die App schickt so etwas über die HTTP-Runden.
`checkCanvasUpdate` prüft deshalb jeden Wert eines Eintrags, nicht genau einen.

**Gegenkontrolle 6.8c (unabhängig, `.planning/neuansatz/25-gegenkontrolle-6.8c.md`, behoben):** Tests
`server/test/review-6.8c-independent.test.ts`. R68C-1 (hoch) Anhänge, die eine verborgene Pinnwand nur in einer
Textkarte (`![[x]]`, `![](bsa:…)`) oder als Hintergrund einer Gruppe zeigt, gingen in Exporte, Dateiliste und Download,
und ein ausgesperrtes Mitglied konnte sie löschen: `boardMeta` liest jetzt Links, Einbettungen und Anhänge der
Textkarten (auch `.canvas`-Textknoten) und zählt den Hintergrund wie eine Dateikarte. Folge, gewollt: Links in
Textkarten sind Rückverweise und werden beim Umbenennen im Kartentext umgeschrieben (`server/test/pinnwand-6.8c.test.ts`).
R68C-2 (niedrig) `/v2/export` nutzt `safePath`/`safeSegment`/`claimPath` statt eigener Reiniger (Gerätenamen,
Bidi-Steuerzeichen, kein rückspringender Ausdruck). Beobachtungen behoben: ENEX lädt, hasht und kodiert jede Ressource
einmal je Export (Zwischenspeicher bis zur letzten Notiz, höchstens `ENEX_CACHE_CHARS`, `server/test/enex-6.8c.test.ts`);
Dateikarten importierter `.canvas` zeigen auf die Zielpfade (`.txt` → `.md`, `.canvas` → `.pinnwand`, `.base` →
`.ansicht`, oberster Ordner weg); CSV wie oben.

## 26. Erweiterungssystem (seit 6.9)

Spezifikation des Manifests und der Rechte: `docs/erweiterungen/manifest.md` (verbindlich). Spike und Technikwahl:
`.planning/neuansatz/06-spike-sandbox-terminal.md` und `24-spike-6.9.md`. Bedingungen (Entwurf):
`docs/erweiterungen/bedingungen-entwurf.md`.

```
packages/core/src/ext/        manifest.ts (parseManifest), permissions.ts (Grammatik, Ordnerbereiche, PermissionSet), rpc.ts (Methodentabelle)
packages/server/src/ext/
  catalog.ts                  mitgelieferte Erweiterungen (bundled.generated.ts) und BSA_EXTRA_EXTENSIONS (Entwicklung, Tests)
  rights.ts                   DIE Prüfstelle: Manifest × Bestätigung (Version und Rechte gleich) × Admin-Freigabe (mit ihren Rechten) × Person
  rpc-impl.ts                 Server-Methoden des Kanals (Notizen, Index, Ablage je Person, Einstellungen, Netz, Agenten, Zeitpläne)
  net.ts                      Netz nur über den Host: Hostliste, https:443, eigene Namensauflösung, private Adressen gesperrt, Geheimnisse
  store.ts                    ext/state.bin, ext/data/<Tresor>/<Erw>.bin, ext/secrets/<Person>.bin (Hauptschlüssel)
  audit.ts                    ext/security.log (Sicherheitseinträge, nur anhängen) und ext/audit.bin (gezählte Ablehnungen)
  events.ts                   Änderungsliste → note.created/changed/renamed/deleted, index.changed
  scheduler.ts                geplante Läufe (feste Argumente aus dem Manifest, Parameter nur als ganze Argumente)
  service.ts                  ExtensionService: Sandboxes je (Tresor, Erweiterung, Person), Ereignisse, Verwaltung
  sandbox/                    QuickJS-WASM im Worker: worker.ts, prelude.ts (Gast-API), sandbox.ts (Grenzen, Wachhund)
  term/                       launch.ts (Modi linux/unisolated/off), pty.ts (node-pty optional, script, Pipe), service.ts (Sitzungen)
  cli.ts                      backsaide ext
packages/server/src/api/rest/ext.ts   REST (unten); MCP: api/mcp/tools.ts (extension_commands, run_extension_command)
packages/ui/src/ext/          host.ts (Seiten-Host), frame.ts (srcdoc-Rahmen, CSP mit Nonce), frame-runtime.ts (einziges Skript des
                              Rahmens: Worker, Zeichnen, Ereignisse), frame-worker.ts (bsa im Worker), frame-terminal.ts
                              (Terminal-Bauteil), protocol.ts, sanitize.ts (HTML der Erweiterungen, Modi page und frame),
                              terminal.ts (WebSocket bzw. HTTP-Runden), components.tsx
packages/ui/src/engine/ext-editor.ts  Dekorationen und Vervollständigung als CodeMirror-Erweiterung
packages/ui/src/app/extensions.tsx    Einstellungen, Rechtedialog, Geheimnisse, Admin-Freigaben, Protokoll
deploy/linux/                 backsaide-term (root-Hilfsskript), backsaide-term-launcher.cjs/.socket/.service (8.2), allowed-programs.example, bsu-add.sh
```

- **Grundsätze:** Daten und Rechte entscheidet immer der Server, bei jedem Aufruf neu (eine zurückgenommene Bestätigung
  oder Freigabe wirkt sofort, auch für laufende Sandboxes und Terminal-Sitzungen). Die Seite prüft vorher nur für die
  Bedienung. Notizen außerhalb der Ordner einer Erweiterung sind für sie „nicht da“ (404 wie bei verborgenen Notizen).
  Die Ablage einer Erweiterung ist je Person getrennt, und jede Sandbox handelt nur für eine Person.
- **Seitenteil (Worker-Modell seit 6.9c, R69C-4):** `srcdoc`-iframe mit `sandbox="allow-scripts"`; die Seite behält
  `frame-src 'none'` (srcdoc wird davon nicht erfasst, jede Navigation des Rahmens schon), geerbte Seiten-CSP plus eigene
  Meta-CSP ohne Netz. Einziges Skript des Rahmens ist `ext/_runtime/frame.js` mit einer Nonce je Rahmen. Die Seite lädt
  `ext/<id>/ui.js` als Text (im Browser vom Server, in der App aus dem APK) und gibt ihn über den Port; die Laufzeit
  startet ihn in einem dedizierten Worker aus einem Blob (`worker-src blob:`, deshalb steht in der Seiten-CSP
  `worker-src 'self' blob:`, an drei Stellen: `server/src/ui.ts`, `scripts/build-ui.mjs`, `MainActivity.java`). Die
  Erweiterung beschreibt ihre Oberfläche als HTML, die Laufzeit bereinigt (`sanitize.ts`, Modus `frame`) und zeichnet,
  meldet Klicks und Eingaben zurück, sperrt `attachShadow` und lädt das Terminal-Bauteil (`ext/_runtime/terminal.js`)
  mit der Nonce. Keine HTML-Datei einer Erweiterung wird je ausgeliefert. Port per MessageChannel, neu bei jedem Laden.
  Gleich im Browser und in der App; die Android-Brücke gibt es im Rahmen nicht (Ursprungsregel von
  `addWebMessageListener`, nachgebildet in `e2e/fake-native.ts`). Blob-Worker in einem undurchsichtigen Rahmen der
  echten Android-WebView sind noch nicht auf dem Gerät geprüft.
- **Serverteil:** Grenzen in `DEFAULT_SANDBOX` (32 MB Heap: QuickJS 12 MB, V8 des Workers 16 + 4 MB; 512 KB Stapel,
  50 ms je Runde, 2 s CPU und 30 s Wanduhr je Aufruf, Wachhund 300 ms auf `process.hrtime.bigint()`, 500 Host-Aufrufe,
  Warteschlange 32, 2 min Leerlauf, Abkühlen nach 3 Grenzfällen hintereinander). Ein Grenzfall wirft den Worker samt
  Laufzeit weg; auch eine vom Gast abgefangene Unterbrechung zählt. 24 Sandboxes, verdrängt wird nur eine ruhende; sonst
  wartet der Aufruf. Im gebauten Server ist der Worker ein eigenes kleines Skript (`build-server.mjs` legt es als Text
  in die Datei, `__BSA_EXT_WORKER__`): die ganze Serverdatei als Worker brauchte etwa 48 MB Heap allein zum Laden.
  Ereignisse: höchstens 120 je Minute und Erweiterung, eine Warteschlange je Tresor.
- **REST:** `GET /v3/admin/extensions`, `PUT /v3/admin/extensions/settings` (unisolated, programs, maxPerUser, maxSessions),
  `PUT /v3/admin/extensions/<id>/approval` (`{users, perms?}`: gibt die besonderen Rechte der aktuellen Version frei;
  `perms` muss genau diese sein, sonst 409), `GET /v3/admin/extensions/audit?kind=all|security|refusals`
  (`{entries, securityLog: {bytes, alert}}`); `GET /v3/vaults/<v>/extensions`,
  `PUT …/extensions/restricted`, `PUT …/extensions/<id>` (`{enabled, permissions}`, Rechte genau wie erklärt);
  `GET …/ext/contributions`, `POST …/ext/<id>/rpc`, `GET|PUT …/ext/<id>/settings`, `POST …/ext/<id>/cli/<name>`,
  `POST …/ext/<id>/terminal`; `POST /v3/ext/terminal/<id>/io`, `DELETE /v3/ext/terminal/<id>`, WebSocket
  `/v3/ext/terminal`; `GET /v3/me/secrets`, `PUT|DELETE /v3/me/secrets/<name>`,
  `PUT /v3/me/extensions/<id>/claude-secrets` (`{allow}`); `POST /v3/vaults/<v>/base` mit `ext: <id>` rechnet die
  Zeilen einer Ansichtsart mit den Ordnern der Erweiterung. Bestätigen, Freigeben und Geheimnisse nur
  im Browser; für Claude-Schlüssel nur die MCP-Werkzeuge.
- **Terminal:** Modi in `term/launch.ts`. `linux` nur, wenn `/usr/local/libexec/backsaide-term` (oder `BSA_TERM_HELPER`)
  existiert: `<helper> term|run|run-pty|agent-ls|agent-get|agent-put bsu-<12 hex>`, seit 8.2 über den root-Starter
  (`term/launcher.ts`, Socket `/run/backsaide-term/launcher.sock`, root:backsaide 0660, Rahmenprotokoll; der Dienst behält
  NoNewPrivileges), ohne Socket wie früher `sudo -n` (Cockpit vor 8.2 eingerichtet). Sonst `off` mit Grund, außer
  der Admin schaltet `unisolated` ein (Server-Benutzer, HOME `<data>/ext/homes/<Person>`, Programme aus der Liste des
  Admins). Die Umgebung jeder Sitzung ist neu gebaut (nichts vom Server). Sitzung: REST öffnet, einmal binnen 30 s
  anhängen (gleiche Person, gleicher Schlüssel bzw. Browsersitzung), Sweep jede Sekunde und bei Abmelden/Widerruf.
- **Bauen:** `npm run build:ui` ruft `scripts/build-ext.mjs`: Laufzeit und Seitenteile als UI-Dateien (`/ext/…`),
  Serverteile als Zeichenketten in `packages/server/src/ext/bundled.generated.ts`. Neue eigene Erweiterung: Ordner unter
  `packages/extensions/src/<id>/`, Manifest nach der Spezifikation, Logik testbar in eigenen Dateien.
- **Tests:** `packages/core/test/ext-manifest.test.ts`, `packages/server/test/ext-sandbox.test.ts`, `ext-host.test.ts`
  (Angriffs-Erweiterung), `ext-terminal.test.ts`, `ext-term-linux.test.ts` (ohne Linux übersprungen, voller Trennungstest
  nur als root mit `BSA_TEST_ISOLATION=1`), `ext-bundled.test.ts`, `review-6.9-independent.test.ts`,
  `packages/extensions/test/`, `packages/ui/test/ext-6.9.test.ts`, `e2e/ext.spec.ts` (Browser und Fake-App).
- **Was wo geprüft ist:** Windows-PC: alles außer der Trennung der Personen unter Linux. Die Eingabeprüfung des
  Hilfsskripts lief zusätzlich mit der `sh` von Git für Windows (falsche Namen 64, unbekannte Person 77). Nicht geprüft:
  `systemd-run`-Sandbox, sudoers, `IPAddressDeny` (seit 6.9c mit den eigenen globalen Adressen des Rechners, gelesen
  mit `ip -o addr show scope global`), `RestrictAddressFamilies=AF_INET AF_INET6` (ohne `AF_UNIX`; `socketpair()` ist
  laut systemd.exec(5) nicht betroffen), drei PTY-Ebenen auf dem Pi, Claude Code im Terminal, echte Android-WebView.
  Nicht gesperrt: die öffentliche IPv4-Adresse des Routers (NAT-Hairpin auf Dienste des Pi); die kennt der Pi nicht.
- **node-pty** nur aus `<Programmordner>/node_modules/node-pty` oder `BSA_NODE_PTY_DIR` innerhalb des Programmordners,
  nie aus dem Arbeitsordner.

**Gegenkontrolle 6.9c (unabhängig, `.planning/neuansatz/26-gegenkontrolle-6.9c.md`, behoben):** Tests
`server/test/review-6.9c-independent.test.ts`, `ui/test/review-6.9c-independent.test.ts` (Chromium mit echter CSP und
UDP-„Angreifer“). R69C-4 (mittel, bei Fremd-Erweiterungen hoch) ein Kind-Rahmen lud das Skript der Erweiterung ohne
Laufzeit und nutzte WebRTC: Worker-Modell (oben); der Test des Prüfers wurde auf die Worker-API umgestellt (derselbe
Angriff aus dem Worker, dieselben Prüfungen; er schlägt mit dem alten Modell fehl), dazu `ui/test/ext-worker-6.9c.test.ts`.
R69C-1 (mittel) Ablehnungen verdrängten Sicherheitseinträge: getrenntes Sicherheitsprotokoll, Ablehnungen gezählt.
R69C-2 (mittel) die Admin-Freigabe galt pauschal: sie speichert die Rechte; laufende Programme enden bei Entzug.
R69C-3 (niedrig) erzwingbare Schreibweisen des Geheimnisses: Bindung an den Rechner, Base64/Base64url an allen Versätzen,
Hex. R69C-5 (niedrig) Ansichtsarten bekamen Zellen über Notizen außerhalb ihrer Ordner: Rechnung mit den Ordnern der
Erweiterung. Beobachtungen behoben (`server/test/ext-observations-6.9c.test.ts`): Claude und Geheimnisse, Vorrat und
Speicher der Sandboxes, Abkühlen, Warteschlange je Tresor, Linux-Hilfsskript, node-pty, Wachhund-Uhr, laufende
Programme. Bewusst nur dokumentiert: `index.changed` verrät 1 Bit Zeitinformation über Änderungen an Notizen, die die
Erweiterung nicht sehen darf; der Gast kann `__dispatch` mit fremden Aufruf-Ids derselben Sandbox aufrufen (eine Sandbox
dient immer nur einer Person, also keine Rechteausweitung).

## 27. Tresor-Chat und Anwesenheit im Tresor (seit 7.5)

```
GET    /v3/vaults/<v>/chat[?after=N]   Nachrichten (die neuesten 300), lastSeq, unread, retentionDays, maySetRetention, maxChars
POST   /v3/vaults/<v>/chat             { text }  → 201 { message }
DELETE /v3/vaults/<v>/chat/<id>        nur die eigene Nachricht (403 sonst, Hinweise des Servers nie)
POST   /v3/vaults/<v>/chat/read        { seq }   → { unread }
PUT    /v3/vaults/<v>/chat/settings    { days }  1 bis 365, nur Besitzer des Tresors oder Admin, der Mitglied ist
GET    /v3/vaults/<v>/presence         { people: [{ userId, name, notes: [Pfade], elsewhere }] }
```

- **Wer:** nur geteilte Tresore; wer den Tresor sieht (Mitglied, auch Leser), liest und schreibt. Alle Routen `noClaude`;
  Reserveschlüssel kommen auf keine Tresor-Route; `ChatService.allowed` lehnt einen Claude-Principal zusätzlich ab. Kein
  MCP-Werkzeug. Nicht sichtbar: 404 wie überall. Fachlogik in `app/chat.ts`, Speicher in `storage/chat.ts`.
- **Speicher (seit 7.5.0 SQLite):** `vaults/<id>/chat.sqlite` (`ChatLog`, `storage/chat.ts`). Tabellen
  `messages (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, body BLOB)` und `state (k = 1, body BLOB)`. `body` ist je Zeile
  mit dem Tresorschlüssel verschlüsselt (AAD `backsaide:chat:msg:<Tresor>:<id>` bzw. `backsaide:chat:state:<Tresor>`);
  Absender-id, Name, Zeit und Text stehen nur darin (auch die Zeit, damit die Datei nicht zeigt, wann geschrieben wurde),
  im Klartext nur id und laufende Nummer. „Eigene löschen“, Löschfrist und Höchstzahl arbeiten auf den entschlüsselten
  Nachrichten im Speicher. Jede Änderung ist eine kleine Transaktion mit `synchronous = FULL` (eine gesendete
  Nachricht übersteht einen Stromausfall); `secure_delete` überschreibt gelöschte Zeilen mit Nullen, nach jedem Löschen
  (eigene Nachricht, Löschfrist, Höchstzahl) leert `wal_checkpoint(TRUNCATE)` die -wal. Unlesbare, fremde oder zu einem
  anderen Tresor gehörende Datei: wird mit ihrer -wal als `chat.sqlite.bad` beiseitegelegt, der Tresor öffnet trotzdem;
  belegte Datei oder volle Platte legen nichts beiseite. Zeilen, die mit keinem Schlüssel aufgehen, werden gelöscht.
  Höchstens 5000 Nachrichten je Tresor, je Absender höchstens die Hälfte (`CHAT_MAX_PER_SENDER`, seit 7.5.1: darüber gehen
  zuerst seine eigenen ältesten, so kann ein Mitglied nicht den Verlauf aller anderen verdrängen). Moderation (7.5.1):
  Besitzer des Tresors und Admins, die Mitglied sind (`mayModerate`, wie die Löschfrist), entfernen fremde Nachrichten;
  `ChatLog.redact` ersetzt die Zeile an Ort und Stelle durch den Hinweis `sys: {kind: 'removed'}` des Moderators ohne
  Inhalt (kein neuer Platz im Verlauf), danach `wal_checkpoint(TRUNCATE)`. Hinweise selbst sind nicht löschbar. Schlüsselwechsel (`VaultService.rotateNow`): alle Zeilen in einer Transaktion
  mit dem neuen Schlüssel, danach `VACUUM` und Checkpoint, also keine Zeile und keine freie Seite des alten Schlüssels
  mehr in Datei, -wal oder -shm; das geschieht vor dem Löschen von `prevKey`, ein abgebrochener Wechsel wird beim
  Öffnen mit dem alten Schlüssel nachgeholt (anders als Index und CRDT lässt sich der Chat nicht neu bilden).
  Übernahme: liegt beim ersten Öffnen ein `chat.bin` der ersten 7.5-Stände da, kommen seine Nachrichten in derselben
  Transaktion wie die Tabellen (und `user_version`) in die neue Datei, danach wird `chat.bin` gelöscht; ein Absturz
  dazwischen wird beim nächsten Öffnen erkannt (Schema schon gesetzt: `chat.bin` nur noch löschen). Tresor löschen:
  Datei wird geschlossen, Ordner weg, Chat weg. Sicherung: Teil der Sicherung (Tresorordner), als konsistente Kopie, siehe
  SQLite-Grundlage.
- **SQLite-Grundlage (`storage/sqlite.ts`, 7.5.0):** gemeinsam für Chat und Index-Zwischenspeicher. `loadSqlite` lädt
  `node:sqlite` zur Laufzeit (ExperimentalWarning von Node 22/23 unterdrückt), `requireSqlite` wirft mit der
  Node-Meldung. `openSqlite`: Datei vorher mit Modus 0600 anlegen (die -wal/-shm erben ihn), `busy_timeout`, Kennung
  `application_id` „bsai“ und Schema `user_version` prüfen (fremde oder neuere Datei: `ForeignSqliteError`), WAL,
  `synchronous` und `secure_delete` nach Bedarf; `setSchema` in der Transaktion, die die Tabellen anlegt. Dazu
  `transaction` (BEGIN IMMEDIATE … COMMIT/ROLLBACK), `checkpoint`, `compact` (VACUUM + Checkpoint), `removeSqlite`,
  `asideSqlite`, `isBusy`/`isDamaged` und die Zeilen-Verschlüsselung `sealRow`/`openRow` (JSON, AES-256-GCM aus
  `crypto/envelope.ts`, AAD je Ort, `rowAad`). Sicherung: SQLite schreibt in die Datei hinein und hält die neuesten
  Änderungen in der -wal, ein Hardlink wäre also weder fest noch vollständig. `backup.ts` nimmt deshalb für jede
  `*.sqlite` während der Schreibpause `snapshotSqlite`: eine eigene Verbindung schreibt einen festen Stand (mit -wal)
  per `VACUUM INTO` in den Schnappschuss (Modus 0600, ohne freie Seiten, ohne Schlüssel); -wal/-shm/-journal kommen nie
  in eine Sicherung (`validBackupPath`). Für den Fingerabdruck der automatischen Sicherung zählt die spätere Zeit von
  Datei und -wal. Der Index-Zwischenspeicher `.index.sqlite` beginnt mit einem Punkt und bleibt wie bisher draußen.
- **Löschfrist:** `VaultRec.chatDays` (fehlt: 30). Abgelaufenes wird beim Öffnen des Tresors (Start), stündlich
  (`Service.chatTimer`) und beim Ändern der Frist gelöscht und beim Lesen nie gezeigt. Eine geänderte Frist erscheint
  als Hinweis (`sys: { kind: 'retention', days }`), die Seite zeigt ihn abgesetzt.
- **Inhalt:** `cleanChatText`: nur Text, `
` zu `
`, Steuer- und Richtungszeichen entfernt, höchstens drei Leerzeilen,
  höchstens 2000 Zeichen (413), leer 400. Je Person 10 Nachrichten auf einmal, dann eine je 3 s (429). Die Seite zeigt
  Text nur als Textknoten; `[[Notiz]]` wird ein Knopf nur, wenn die Notiz in der Seite ist (also lesbar), sonst bleibt
  es Text; Web-Adressen werden nie Links (`chatParts`, `workspace/chat.ts`).
- **Echtzeit:** kein neuer Kanal. Der Ereignisstrom des Tresors (`/events`, Abschnitt 6) trägt in geteilten Tresoren
  zusätzlich die benannten Ereignisse `chat` (`{ seq }`) und `presence` (`{}`), nur als Signal; die Seite fragt dann die
  REST-Routen (`onVaultSignal` in `workspace/source.ts`). Verliert jemand den Tresor, beendet `ChatService` seinen Strom
  sofort (Verzeichnisänderung). Die Android-App hat keinen Ereignisstrom: `ChatModel` fragt dort alle 4 s (Chat offen)
  bzw. 20 s, im Browser zur Sicherheit alle 60 s.
- **Anwesenheit:** aus vorhandenen Verbindungen, nichts sendet die Seite dafür: offener Ereignisstrom = im Tresor,
  Live-Verbindung einer Notiz (`CollabService.peopleIn`) = diese Notiz offen. Pfad nur, wenn der Betrachter die Notiz
  lesen darf, sonst `elsewhere` („eine Notiz“). `User.presence === false` blendet die Person aus. Nur im Speicher.
  HTTP-Runden der App tragen keine Anwesenheit (wie 6.3).
- **Ungelesen:** Lesemarke je Person auf dem Server (verschlüsselt in der `state`-Zeile von `chat.sqlite`); Zähler am Reiter „Chat“ und am
  Chat-Knopf der Tab-Leiste. Keine Push-Nachrichten.
- **Auskunft (Art. 15):** `personalData` enthält die eigenen Nachrichten (für Admins nur die Anzahl).
- **Tests:** `server/test/chat-7.5.test.ts` (Rechte-Matrix, Verschlüsselung auf der Platte und AAD, Löschfrist,
  Start, Grenzen, Anwesenheit ohne Pfad-Leck, Schlüsselwechsel und Absturz, Tresor löschen, Ereignisstrom endet; seit
  7.5.0 auch: kein Klartext in `.sqlite`/-wal/-shm, gelöschte Nachricht und alter Schlüssel hinterlassen keine Zeile,
  Übernahme von `chat.bin` samt Absturz, Sicherung als konsistente Kopie ohne -wal, Fingerabdruck sieht neue Nachrichten),
  `ui/test/chat-7.5.test.ts` (`chatParts`), `ui/e2e/chat-7.5.spec.ts` (zwei Personen schreiben sich und sehen sich).

## 28. Aufgaben zuweisen (seit 7.5)

```
GET /v3/tasks/mine[?status=all]       { tasks: [AssignedTask], total }  über alle Tresore, die die Person sieht
GET /v3/vaults/<v>/tasks/overview     { people: [{ userId|null, name, open, done, tasks: [offene AssignedTask] }] }
AssignedTask = { vaultId, vaultName, path, line, status, done, text, description, due, assignees }
```

- **Syntax** (`core/src/assign.ts`, `taskAssignees`): in einer Aufgabenzeile `@Paula` (ein Wort aus Buchstaben,
  Ziffern, `_ . -`; ein `.`/`-` am Ende ist Satzzeichen), `@[Paula Muster]` (Name mit Leerzeichen) oder
  `@Paula_Muster` (`_` gilt beim Vergleich als Leerzeichen). Das `@` steht am Zeilenanfang oder nach Leerzeichen,
  `(`, `,`, `;`; `paula@example.com` und `\@Paula` zählen nicht, `@[Name](url)` ist ein Link. Inline-Code und
  Codeblöcke zählen nie. Höchstens 20 Namen je Aufgabe, Namen bis 80 Zeichen, nur die ersten 4000 Zeichen der Zeile.
  Vergleich über `assigneeKey` (NFC, `_` zu Leerzeichen, Leerzeichen zusammengefasst, ohne Groß/klein). Fälligkeit ist
  das vorhandene Tasks-Feld (`📅 2026-12-01` oder `[due:: …]`, `parseTask`).
- **Zuordnung:** ein Name gehört einer Person, wenn er dem Anzeigenamen eines **Mitglieds dieses Tresors** gleicht
  (`VaultService.members`). Zwei Mitglieder mit gleichem Namen bekommen die Aufgabe beide. Namen ohne Mitglied stehen in
  der Übersicht unten, so wie geschrieben (`userId: null`). „Meine Aufgaben“ vergleicht mit dem eigenen Anzeigenamen.
- **Rechte** (`server/src/app/assignments.ts`): beide Routen rechnen nur über `VaultIndex.tasks(reader)`, also nur
  Notizen, die der Aufrufer lesen darf (Mitgliedschaft, Ordner- und Notiz-Ausnahmen). Eine verborgene Notiz trägt
  nichts bei: kein Pfad, kein Text, keine Zahl. Die Übersicht darf jedes Mitglied abrufen (Wunsch: alle sehen den
  Gesamtstand); weil sie nur Lesbares zählt, sieht jeder genau seinen Ausschnitt. Außenstehende: 404. Beide Routen
  `noClaude` (Namen der Mitglieder nicht für das Modell, IR-8). Höchstens 1000 Aufgaben je Antwort (`total` nennt alle).
- **Claude:** das MCP-Werkzeug `tasks` hat den Filter `assignee` (Name wie geschrieben, auch `@[…]`); es schlägt
  nichts im Benutzerverzeichnis nach und gilt mit den Claude-Regeln des Schlüssels.
- **Oberfläche:** linke Seitenleiste, Reiter Aufgaben, Auswahl „Meine Aufgaben“ (offen zuerst, „Erledigte zeigen“)
  und „Aufgaben pro Person“ (`bases/BaseView.tsx`: `MyTasksView`, `PeopleView`). Aufgaben des offenen Tresors sind
  abhakbar und öffnen die Notiz; Aufgaben anderer Tresore zeigen den Tresornamen. Im Editor schlägt `@` in einer
  Aufgabenzeile die Mitglieder vor (`mentionCompletions` in `engine/editor.ts`, Namen aus `GET /members`, je Tresor
  höchstens einmal pro Minute geholt); Namen mit Leerzeichen werden als `@[Name]` eingefügt.
- **Tests:** `core/test/assign-7.5.test.ts` (Syntax, E-Mail, Escape, Links, Code, Grenzen, lange Zeilen),
  `server/test/tasks-assign-7.5.test.ts` (Meine Aufgaben, Notiz- und Ordner-Ausnahme ohne Leck, Außenstehende,
  Claude 403, MCP-Filter mit Claude-Regeln), `ui/test/tasks-assign-7.5.test.ts` (Vorschläge, Listen),
  `ui/e2e/tasks-assign-7.5.spec.ts`.

## 29. Bewerbung mit Freigabe (seit 7.5)

```
GET  /v3/apply                        öffentlich  { available, reason?: 'locked'|'off', intro, consent: { version, de|en: { text, sha256 } }, max }
POST /v3/apply                        öffentlich  { name, message?, contact?, consent: true, consentHash, website (Honigtopf, leer) } → 201 { token }
POST /v3/apply/status|withdraw|pickup öffentlich  { token } → Status | { ok } | 201 { code, expiresAt }
GET  /v3/admin/applications           Admin, Browser   { enabled, intro, open: [...], outcomes, people, maxMembers }
GET  /v3/admin/applications/count     Admin            { enabled, open }  (Zahl für den Reiter, keine Personendaten)
PUT  /v3/admin/applications/settings  Admin, Browser   { enabled?, intro? }
POST /v3/admin/applications/<id>/accept|reject          Admin, Browser
```

- **Dateien:** `server/src/storage/community.ts` (`CommunityStore`, Datei `community.sqlite` im Datenordner, über die
  gemeinsame SQLite-Basis), `server/src/app/applications.ts` (`ApplicationService`: Regeln, Fristen, Drosselung),
  `server/src/api/rest/apply.ts` (Routen), `ui/src/app/apply.tsx` (`/bewerben`, `/bewerben-status#<token>`, Reiter
  „Bewerbungen“ der Verwaltung), Weiche in `ui/src/main.tsx`.
- **Speicher:** Tabellen `applications(id, body)`, `outcomes(id, body)`, `settings(k=1, body)`. Jede Zeile einzeln mit
  dem **Master-Schlüssel** verschlüsselt (wie `directory.bin`), AAD `backsaide:community:<tabelle>:<id>`. Im Klartext
  nur die Zufalls-Ids. `synchronous = FULL`, `secure_delete`, nach jeder Änderung an Personendaten `wal_checkpoint(TRUNCATE)`.
  Eine fremde oder beschädigte Datei wird beiseitegelegt (`.bad`), die Funktion startet dann aus. Geöffnet beim
  Entsperren in `Service.attach`; ein gesperrter Server antwortet auf alles 503 `server_locked` bzw. `available:false`.
- **Sicherung:** `community.sqlite` steht in `BACKUP_INCLUDE` und wird wie die anderen SQLite-Dateien als konsistente
  Kopie (`snapshotSqlite`) gesichert, weiter verschlüsselt. Rücksicherung mit demselben Master-Schlüssel.
- **Einwilligung:** Text fest im Server (`CONSENT_TEXT.de/.en`), Version `LEGAL_TEXT_VERSION`, Prüfwert SHA-256 des
  Wortlauts. Die Seite schickt `consent: true` und den Prüfwert des gezeigten Textes; ein anderer Prüfwert (alte Seite)
  ergibt 409 `consent_changed`. Gespeichert `{ at, text, lang, version, sha256 }`. Bei Annahme an `User.einwilligung`
  (verschlüsseltes Verzeichnis, geht mit dem Konto), in `personalData` als `einwilligungBewerbung`, in `GET /v3/users`
  als `einwilligung: { at, version }`.
- **Status-Link:** 32 Zufallsbytes (base64url, 43 Zeichen) im Fragment der Adresse; gespeichert nur
  `sha256("bsa-apply:" + token)`. Der Token geht immer im Körper, nie in der URL. Falsche Tokens zählen je Absender
  (30/Stunde).
- **Ablauf:** offen → `angenommen` (Benutzer + persönlicher Tresor, Höchstzahl gilt, Einwilligung ans Konto; Nachricht
  und Kontakt weg; Rest-Zeile ohne Personendaten) → Koppelcode genau einmal (`pickedUp` wird vor dem Erzeugen
  gesetzt; Code wie vom Admin erzeugt, also ohne Freigabe am zweiten Faktor vorbei; Zwei-Faktor ist Pflicht). Ablehnen,
  Ablauf (30 Tage, beim Entsperren und stündlich), Widerruf: Personendaten sofort weg, Ergebniszeile
  `{ day, textVersion, outcome }` ein Jahr. Rest-Zeilen entschiedener Bewerbungen 30 Tage. Widerruf nach Annahme
  löscht das Konto nur, solange es kein Gerät hat (sonst 409 `account_active`).
- **Missbrauch:** öffentliche POSTs nur `application/json` und, wenn der Browser einen `Origin` nennt, nur der eigene
  (`publicBase`). Drosselung nur im Speicher mit gepfeffertem Hash des Absenders (`senderOf`, IPv6 je /64): 5 Versuche
  je Absender und Stunde, 50 gespeicherte Bewerbungen je Tag, höchstens 200 offene (`DEFAULT_APPLY_LIMITS`; nach einem
  Neustart beginnt die Zählung neu). Längen: Name 80, Nachricht 1000, Kontakt 200, Begrüßung 500 Zeichen; Steuer-,
  Bidi- und unsichtbare Zeichen sowie einzelne Surrogate werden abgelehnt (`cleanApplyText`), nicht verbogen. Keine Dateien.
- **Rechte:** Admin-Routen `admin`, `noClaude`, nicht `reserve`; alles mit Personendaten `browserOnly`.
- **Tests:** `server/test/apply-7.5.test.ts` (aus/an, Einwilligung Pflicht und gespeichert, Status nur per Token,
  Widerruf, Annahme mit einmaligem Code, Kopplung und Zwei-Faktor, Höchstzahl, Ablehnung, 30-Tage-Frist, Drosselung,
  Honigtopf, Textprüfung, kein Klartext in `.sqlite`/-wal, Sicherung, gesperrter Server, Claude-/Reserveschlüssel,
  Auskunft), `ui/test/apply-7.5.test.ts` (Formular, Häkchen, Link einmal, gesperrt, Code abholen),
  `ui/e2e/apply-7.5.spec.ts` (bewerben → Admin nimmt an → Code abholen → koppeln).

## 30. Sicherung, zweiter Ort, Zustand und Statusadresse (seit 7.5)

Plan 43, Punkt 13. Code: `packages/server/src/zustand/` (`center.ts`, `targets.ts`, `monitor-db.ts`), Routen in `api/rest/zustand.ts`, Oberfläche `packages/ui/src/app/zustand.tsx` (Reiter „Sicherung“ und „Zustand“ der Verwaltung, Hinweis in `App.tsx`).

- **Einstieg:** `Service.zustand` (wird beim ersten Zugriff angelegt). `cli.ts` ruft nach dem TLS-Aufbau `service.zustand.start({ certFile })`; das ersetzt den früheren Aufruf von `scheduleBackups` (die Funktion bleibt in `backup.ts` für ihre Tests). `Service.backupDir` nimmt ohne `BSA_BACKUP_DIR` den vom Besitzer gewählten Ordner (alle v2-Sicherungsrouten sehen ihn dadurch auch).
- **Sicherung:** `runBackup` ruft unverändert `automaticBackup` (Schnappschuss bei angehaltenen Schreibvorgängen, schreiben, `fsync`, zurücklesen und prüfen, umbenennen, die neuesten `keep` behalten). `running` wird vor dem ersten `await` gesetzt, damit nie zwei Läufe überlappen; „Jetzt sichern“ höchstens alle 2 Minuten (`MANUAL_GAP`). Die Routen antworten 202 und die Seite fragt `GET /v3/admin/sicherung` ab.
- **Zweiter Ort:** `copySecond` kopiert die neueste Sicherung unter `.<name>.<16 Hex-Zeichen Zufall>.tmp` (exklusiv angelegt, `wx`; seit 7.5.1, vorher fester Name, dem ein untergeschobener Symlink folgen konnte; dasselbe in `automaticBackup` und `writeBackupFile`, vor dem `rename` prüft `assertPlainTarget` per `lstat`, dass am Zielnamen kein Link und kein Ordner liegt), `fsync`, SHA-256 der Kopie gegen das Original, dann `rename`; eine schon gleiche Kopie bleibt. Gleiche Aufbewahrung wie im ersten Ordner. Fehler sind Warnungen (`kv.second`), nie ein Abbruch der Sicherung. Das Gerät (`stat.dev`) des Ordners wird bei der ersten guten Kopie je Ordner gemerkt (`kv.second_dev` = `{pathHash, dev}`, seit 7.5.1 SHA-256 des Pfads statt des Pfads selbst); ein anderes Gerät heißt `not_mounted` (abgezogener Stick, leerer Einhängeordner auf der Systemplatte), dann wird nicht kopiert.
- **Ordnerwahl:** `targets.ts`, Datei `backup-targets.json` (Modus 0600, unverschlüsselt, weil der Planer auch beim gesperrten Server läuft; nur zwei Pfade; nicht in der Sicherung). `validateTarget`: voller Pfad (Windows: Laufwerksbuchstabe oder UNC, kein `\Ordner` ohne Laufwerk), existiert, Ordner, beschreibbar (Probe-Datei), nicht im Datenordner, nicht gleich oder in/über dem anderen Sicherungsordner (nach `realpath`, unter Windows ohne Groß-/Kleinschreibung). Umgebungswerte (`BSA_BACKUP_DIR`, `BSA_BACKUP_DIR2`) sind fest (409 `from_env`). Ordner setzen nur der Besitzer, im Browser.
- **Rücksicherungs-Test:** `.restore-test-<hex>` im Datenordner (räumt `cleanLeftovers` nach einem Absturz weg), `readArchive` mit Ziel (Prüfsumme je Datei und gesamt), dann `Keystore.load`, jede `*.sqlite` schreibgeschützt mit `integrity_check` und eigener `application_id`, jede `*.bin` mindestens 28 Byte (IV und Tag), bei geöffnetem Server `Directory.open(tmp, masterKey)`. Vorher Platzprüfung (Größe × 1,1 + 64 MB). Ergebnis in `kv.restoretest`.
- **monitor.sqlite:** über die gemeinsame Basis `storage/sqlite.ts` (eigene `application_id`, WAL, `synchronous = NORMAL`). Tabellen `backups`, `checks`, `events`, `kv`, seit Schema 2 (7.5.1) `backup_files (place, name, sha256, size, at)`: die Sicherungen, die der Server selbst geschrieben bzw. kopiert hat (`BackupLedger` in `backup.ts`, Ort `primary`/`second`, kein Pfad). Nur diese zählen als neueste, nur sie prüft der Rücksicherungs-Test (SHA-256 beim Lesen verglichen, `mismatch` sonst) und nur sie löschen `pruneKnown` und das Angebot „alte Sicherungen löschen“; fremde Dateien im Ordner bleiben unberührt (Sicherungen von vor 7.5.1 auch). Ohne nutzbares monitor.sqlite zählt keine Sicherung und es wird nichts gelöscht. Die Sicherungsordner dürfen für andere Benutzer nicht beschreibbar sein. Nach einer Sicherung, einem Rücksicherungs-Test und einer Änderung der Ordner laufen die Prüfungen sofort neu (Statusadresse und Hinweis warten nicht auf die 10-Minuten-Runde). Der Admin-Hinweis nennt nur rote und gelbe Prüfungen, die Handeln brauchen (`zustandBannerChecks`, nicht `pending`). Ausnahme von der Regel „jede Zeile verschlüsselt“: Die Prüfungen laufen auch gesperrt (kein Schlüssel im Speicher), deshalb stehen hier nur Zahlen, Stufen und Fehlercodes (Fehlertexte werden auf `[A-Za-z0-9_.-]` gekürzt, nie Pfade). `purge` löscht alles älter als 30 Tage bei jeder Prüfrunde. Eine beschädigte oder fremde Datei wird beiseitegelegt; eine Datei mit neuerem Schema (Rückkehr von einer neueren Version) wird seit 7.5.1 nie beiseitegelegt (`NewerSqliteError`), dann laufen Sicherung und Prüfungen ohne Verlauf (Meldung im Protokoll, `historyOff` in der Sicherungsübersicht); dasselbe gilt für `chat.sqlite` (Chat dieses Tresors `503 chat_unavailable`, der Tresor öffnet) und `community.sqlite` (Bewerbungen `503 applications_unavailable`, öffentlich „aus“). Geht sie gar nicht, laufen Sicherung und Prüfungen ohne Verlauf weiter.
- **Prüfungen:** `checks()` (alle 10 Minuten und beim Start gespeichert, `report()` für Admins frisch berechnet): `backup`, `second`, `disk` (Datenordner und erster Sicherungsordner, `statfs`), `memory`, `tls` (Zertifikatsdatei aus `BSA_TLS_CERT`, ACME oder Heimnetz-Zertifikat, `X509Certificate.validTo`), `rechner` (Rechner-Agent des Besitzers, nur bei geöffnetem Server bekannt), `signins` (`Throttle.recentFailures()`: Fehlversuche der letzten 24 h ohne folgenden Erfolg), `restarts` (Ereignis `start` beim Start), `restore`. Stufen `off`, `green`, `yellow`, `red`; Gesamt `ok`/`warning`/`critical`. Uhr, Platte und Speicher sind für Tests einspeisbar (`ServiceOptions.zustand`).
- **Statusadresse:** `GET /v3/status/<token>` oder (empfohlen, das Token landet sonst in Proxy-Protokollen) `GET /v3/status` mit Bearer, öffentlich (vor der Anmeldung), 30 Abfragen pro Minute und Absender, sonst 429 (`SenderWindow`, höchstens 5000 Absender; voll: abgelaufene Fenster gehen, ein noch zählender Absender wird nie zurückgesetzt, ein neuer wartet). Token: 32 Zufallsbyte base64url, gespeichert nur als SHA-256 in `kv.status_token`, Vergleich mit `timingSafeEqual`; ohne Token oder falsch: 404. Antwort nur `{status, checks:[{name, state}]}`, 503 bei `critical`. Der Wortlaut ist so gewählt, dass „ok“ nur bei `status: "ok"` vorkommt (Schlüsselwort-Monitor in Uptime Kuma).
- **Rechte:** alle Routen `admin` + `noClaude` (Claude-Schlüssel 403); Reserveschlüssel kommen ohnehin nur an Routen mit `reserve: true`; Änderungen `browserOnly`; Ordner zusätzlich `owner`. Aufbewahrung bleibt `POST /v2/backup/config` (Besitzer).
- **Updates und Node.js:** Das Manifest kann `minNode` tragen. Signiert wird es mit einer zweiten Signatur `sig2` über `backsaide-release:v2\n<version>\n<sha256>\n<size>\nnode>=<minNode>`; `sig` (v1) bleibt unverändert, damit ältere Server und die Startprogramme (`verify-release.cjs`, `nas-start.cjs`, nur v1) das Manifest weiter annehmen. `parseManifest` verlangt `minNode` und `sig2` zusammen. `verifyRelease` prüft `sig2` und wirft `NodeTooOldError`, wenn das laufende Node.js älter ist; `createUpdateControl.status()` liest `minNode` schon bei der Suche und meldet `nodeTooOld`, `apply()` lehnt vor dem Herunterladen ab. `scripts/sign-release.mjs` nimmt `--min-node x.y.z` oder sonst `engines.node` aus `package.json` (`>=22.13` wird `22.13.0`). Grenze: Wer auf dem Weg `minNode` und `sig2` entfernt, macht daraus ein v1-Manifest; der Server installiert es dann, das neue Programm startet auf zu altem Node.js nicht und der Start-Wrapper kehrt nach drei Fehlstarts zur alten Version zurück (Verfügbarkeit, keine Sicherheitslücke: das Programm selbst ist weiter signiert).
- **Lebenszeichen und Alarm (seit 8.3):** `zustand/lebenszeichen.ts`, `Zustand.lebenszeichen`. Standard aus. Nur der Besitzer im Browser (`GET/PUT/DELETE /v3/admin/zustand/lebenszeichen`, `POST …/test`; `owner` + `admin` + `noClaude`, Änderungen `browserOnly`). Speichern nur mit `consent: true` (sonst 400 `consent_required`, nichts gespeichert, nichts gesendet). Datei `lebenszeichen.json` im Datenordner (0600, `{kind, url, consentAt}`), unverschlüsselt, weil das Lebenszeichen auch beim gesperrten Server läuft; nicht in der Sicherung. Die Adresse ist das Geheimnis des Monitors: nie im Protokoll, an die Seite nur maskiert (`maskUrl`: Host und letzte 4 Zeichen). `checkUrl`: https, http nur wenn alle Adressen des Hosts privat sind (`privateAddress` aus `mail/service.ts`), bei http wird bei jedem Senden neu aufgelöst und an die geprüfte Adresse verbunden; keine Zugangsdaten in der Adresse, höchstens 500 Zeichen. Senden (`realSend`): 10 s, keine Weiterleitung (3xx ist Fehler `http_302`), Antwort wird nicht gelesen. Healthchecks: `GET <url>`, Alarm `POST <url>/fail` mit Text; Uptime Kuma: `?status=up&msg=OK&ping=`, Alarm `status=down&msg=<Text>`. Lebenszeichen beim Start und alle 5 Minuten (`unref`). Alarme (höchstens einer je Art und Stunde, Zeiten in `kv.lebenszeichen`): `signins` (Zähler der Drossel stieg in etwa 10 Minuten um 10 oder Prüfung rot), `critical` (rote Prüfungen mit Namen, nach jeder Prüfrunde), `update` (`createUpdateControl({ onFailure })` in `cli.ts`, nicht bei `NodeTooOldError`), `crash` (`kv.running` steht beim Start noch auf 1; gelöscht in `stop()` und bei `exit` mit Code 0). Texte ohne Namen, IP-Adressen und Inhalte. Tests: `packages/server/test/lebenszeichen-8.3.test.ts`.
- **Tests:** `packages/server/test/zustand-7.5.test.ts`, Browser: `packages/ui/e2e/zustand-7.5.spec.ts`.

## 31. Neu in 8.3.0: Heimnetz, Systemteile, automatisches Update, Lebenszeichen, „Was ist neu“

Ausführlich in `docs/versionen/8.3.0.md`. Kurz zum Wiederfinden:

- **Heimnetz fürs Cockpit:** `User.heimnetz` (`users/directory.ts`), Route `PUT /v3/admin/users/<id>/heimnetz`
  (Besitzer, Browser), `TerminalService.syncHeimnetz`/`reconcileHeimnetz` (einmal je Serverlauf vor der ersten
  Sitzung), `launch.ts` `setHomeNetwork` → Helfer `backsaide-term lan-sync <bsu> an|aus` (Markierung
  `/var/lib/backsaide-term/heimnetz/<bsu>`, nft-Satz `lan_uids`), beim Sitzungsstart `IPAddressAllow` für die privaten
  Netze. In `agents.nft` steht `fib daddr type local reject` vor den Heimnetz-Regeln: eigene Adressen der Maschine
  bleiben immer zu. Notschalter `/etc/backsaide/heimnetz-aus`. Test: `heimnetz-8.3.test.ts`; Netzverhalten nur auf
  echtem Linux (Protokoll im Plan).
- **Systemteile:** `deploy/linux` steckt im Programm (`build-server.mjs` → `__BSA_COCKPIT_FILES__`,
  `update/cockpit-files.ts`, Befehl `export-cockpit`). Eingespielt nur durch den Admin mit `sudo backsaide-systemteile`
  (`installer/pi/modules/backsaide2/files/backsaide-systemteile.sh`), nie durch den Server. Stand in
  `/usr/local/lib/backsaide2/cockpit-version` (auch aus `VERSION` im Paketordner `agenten-cockpit`), Prüfung
  `systemteile` in `zustand/center.ts` (`systemteileCheck`).
- **Automatisches Update:** `update/auto.ts` (`AutoUpdate`, hängt an `UpdateControl.auto`), Routen `/v2/update/auto`,
  Datei `meta/auto-update.json`. Runde alle 15 min; Bedingungen siehe Kommentar; Sicherung vorher über
  `Zustand.backupBeforeUpdate`. `status()` liefert `publishedAt`. Fehlerklasse `IntegrityError` in `update/update.ts`.
- **Lebenszeichen und Alarm:** `zustand/lebenszeichen.ts` (siehe Abschnitt 30).
- **„Was ist neu“:** Texte `docs/neuigkeiten/<Version>.json` (nur Klartext, `de`/`en`, `kind`), eingebettet von
  `scripts/embed-neuigkeiten.mjs` in `neuigkeiten.generated.ts` (läuft in `npm run build:ui`), Logik `neuigkeiten.ts`,
  `User.neuigkeiten`. Bei jeder Version eine neue Datei anlegen.
- **Beenden:** `cli.ts` `stop` (keine neuen Verbindungen, 15 s trennen, 60 s Exit 1). Test `shutdown-8.3.test.ts` nur
  unter Linux mit gebautem Programm.
- **Name:** `ui/app/brand.tsx` `Name`, `branded(text)` für übersetzte Texte mit „backsAIde“ (Schlüssel bleiben gleich).

## 32. Neu in 8.7.0: Rechner-Reihenfolge, Eingabezeile auf Touch-Geräten, Test-App

- **Rechner-Reihenfolge (`ext/term/rechner-hub.ts`):** `ordered(userId)` sortiert die verbundenen Agenten nach
  `HubDeps.order` (aus `AgentGate.rechnerOrder`: `rechnerFirst[userId]` vorn, dann `rechnerDevices` in
  Einfügereihenfolge = Kopplungsreihenfolge), Unbekannte zuletzt, neueste zuerst. `answering(list)` pingt alle außer
  dem letzten gleichzeitig (`probe`, `probeMs` = 4000, Pong über `Conn.pongs`); der letzte gilt ohne Ping als
  erreichbar. `open()` probiert die Kandidaten der Reihe nach, wechselt bei Fehlern aus `SWITCH_ON` (offline, timeout,
  full, claude_missing, pty_missing, update, refused), nicht bei Aufruffehlern; `resume` nur auf dem ersten. Ergebnis
  `RemotePty.machine` und `.skipped`, Audit `rechner.switch`. `reachable()` (erster Antwortender) bedient `projects()`,
  `logList()`, `logGet()`; `machines(userId)` liefert `MachineInfo[]` für das Cockpit.
- **Namen:** `nameOf` nimmt den Namen aus dem Hello des Agenten, sonst das Geräte-Label ohne `RECHNER_LABEL_PREFIX`
  (`rechner/protocol.ts`, auch beim Koppeln in `agent.ts` benutzt).
- **Wahl:** `TermService.setFirstMachine` (Rechte über `claudeRights`, gleiche wie `projects()`), Route
  `PUT /v3/vaults/<v>/ext/<ext>/machine` mit `{ id: <16 hex> | null }`, RPC `terminal.machine` (Seite, Recht
  `process:terminal`, nicht für Gäste). Gespeichert in `ExtState.rechnerFirst` (per `Object.defineProperty`), gelöscht in
  `dropUser`.
- **Cockpit (`extensions/src/agenten-cockpit`):** `machinesHtml` (ab zwei Rechnern), `whereNote`, `startNote` (fragt
  `projects()` und `list()` gleichzeitig; klassisch und Chat).
- **Touch-Eingabe (`ui/src/ext/touch-input.ts`, `frame-terminal.ts`):** `isTouchDevice` über `(pointer: coarse)`;
  dann `disableStdin`, verstecktes Textfeld `inputmode="none"`, ohne Fokus, eigene Eingabezeile. Mit
  `bracketedPasteMode` geht die Zeile als `ESC[200~…ESC[201~
` (ESC aus dem Text entfernt), sonst Text und 60 ms später
  `
`. `attachTouchScroll` scrollt per Finger.
- **Android:** `MainActivity.secureWindow(packageName)` ist nur für `de.backsaide.app.test` falsch; `Ausweis.describe`
  schreibt den Grund einer gescheiterten Identitätsprüfung nach `logcat` (Tag `BSA`, ohne Abfrageteil, lange
  schlüsselähnliche Folgen entfernt). Test `App87Test`.
- **Tests:** `server/test/rechner-wechsel-8.7.0.test.ts`, `extensions/test/rechner-wechsel-8.7.0.test.ts`,
  `ui/test/touch-input-8.7.test.ts`, Android `App87Test`.

## 33. Neu in 8.8.0: sichtbare Höhe für Rahmen, Blättern auf dem zweiten Bildschirm, Bewerten, Bewertungs-Einblendung

- **Sichtbare Höhe (`ui/src/ext/frame.ts`, `frame-runtime.ts`, `protocol.ts`):** `ExtFrame.watchViewport()` (nach
  `connect`, nicht für versteckte Rahmen) schickt `{ type: 'viewport', px }` mit `visibleHeight(el)` = min(Höhe des
  nächsten scrollenden Vorfahren `scrollPane`, `visualViewport.height`), bei `resize` von `visualViewport` (sonst `window`) und per
  `ResizeObserver` auf den Bereich; nur bei Änderung. Die Laufzeit setzt `--bsa-vh` in einem eigenen `<style>` (`:root`, 120 bis 4000 px, kein `style`-Attribut) und
  reicht nichts an den Worker (`ToWorker` schließt `viewport` aus). Grund: Der Rahmen wächst mit seinem Inhalt, `vh`
  im Rahmen ist seine eigene Höhe.
- **Cockpit (`extensions/src/agenten-cockpit/style.css`):** unter `@media (pointer: coarse)` `.drawer` als Spalte,
  `.terms` zuerst, `.keys` eine wischbare Zeile, `#drawer-size` aus, `.term` = `max(240px, var(--bsa-vh) - 64px)` für
  alle Höhenstufen.
- **Blättern (`touch-input.ts` `pageKeys`, `frame-terminal.ts`):** auf `buffer.active.type === 'alternate'` schickt
  das Wischen `ESC[5~`/`ESC[6~` über `onInput` (eine Taste je `rows/2` Zeilen, Rest bleibt stehen), sonst Verlauf wie
  8.7.0. Neue NAV-Tasten `kPgUp`/`kPgDn` in `view.ts`.
- **Bewerten:** `FEEDBACK_URL` (`core/src/index.ts`) in Fußzeile (`App.tsx`) und `AboutView` (`about.tsx`),
  Übersetzungen in `i18n-en.ts`.
- **Bewertungs-Einblendung:** Antworten `RATING_CHOICES` in `@backsaide/core`; Logik rein in `server/src/bewertung.ts`
  (`ratingDue`, `nextRating` gibt `null` = nichts speichern, `ratingText`; Endzustand `fertig`;
  `RATING_FIRST_MS` 3 Tage, `RATING_LATER_MS` 14 Tage), Feld `User.bewertung` (`users/directory.ts`),
  `UserService.ratingDue`/`setRating`, Routen `GET`/`POST /v3/me/bewertung` (`noClaude`), Auskunft `bewertung`
  (`service.ts`). Seite: `ui/src/app/bewertung.tsx` (`loadRatingDue`, `RatingDialog`), in `App.tsx` nach
  `loadUnseenNews` nur ohne Neuigkeiten.
- **Tests:** `ui/e2e/v-cockpit-handy-8.8.spec.ts`, `ui/test/ext-worker-6.9c.test.ts` (Höhe im echten Rahmen),
  `ui/test/touch-input-8.7.test.ts` (Blättern), `server/test/bewertung-8.8.test.ts`, `ui/e2e/v-bewertung-8.8.spec.ts`.

## 34. Neu in 9.0.0 (Server)

Serverteile zur Gestaltungsprüfung vom 06.12.2026 (Punkte F1, F2, F3 und F6 aus „Außerhalb der Gestaltung“).

- **Hinweis gesehen (F1):** Logik rein in `server/src/hinweise.ts` (`parseHint`, `nextHints`, `hintView`, `hintsText`),
  Feld `User.hinweise` (`users/directory.ts`, verschlüsselt im Verzeichnis wie `bewertung`, keine Umwandlung alter
  Daten: fehlt das Feld, ist nichts ausgeblendet), `UserService.hintsSeen`/`dismissHint`, Routen `GET`/`POST
  /v3/me/hinweise` (`noClaude`). Ein Eintrag ist `{id, fp, at, until}`: Kennung des Hinweises (`^[a-z][a-z0-9-]{0,31}$`),
  Fingerabdruck des Inhalts, den die Seite bildet (`^[A-Za-z0-9_.:,|=+-]{0,128}$`, z. B. welche Prüfungen warnen),
  und bis wann (`days` 1 bis 365, Vorgabe 14; `null` = bis sich der Inhalt ändert). Ein Hinweis bleibt weg, solange
  ein gültiger Eintrag mit gleicher Kennung und gleichem Fingerabdruck da ist; ein anderer Fingerabdruck bringt ihn
  sofort zurück. Höchstens 32 Einträge je Person (der älteste fällt weg), abgelaufene werden beim nächsten Schreiben
  entfernt. Die gleiche Anfrage (gleicher Fingerabdruck und gleiche Frist) noch einmal schreibt nichts (kein ständiges
  Neuschreiben des Verzeichnisses); eine andere Frist ersetzt den Eintrag, so wird aus „Später“ (14 Tage) ein „nicht
  mehr zeigen“ (`null`) (Prüfung 9.0.0, I7). Jede gespeicherte Änderung schreibt das ganze Verzeichnis neu, deshalb
  höchstens 30 Änderungen je Person in 10 Minuten und mindestens 1 Sekunde Abstand (`HintWriteLimit`, im Speicher,
  je `userId`); darüber 429 `too_many`, ohne zu schreiben (Prüfung 9.0.0, L3). Gilt für alle Geräte der Person; nie
  im Browser gespeichert. In der Auskunft nach Art. 15 als `ausgeblendeteHinweise`.
- **Server neu starten (F2):** `GET`/`POST /v2/server/restart` in `api/rest/v2.ts` (neben `/v2/master-key/restart`,
  weil dort `env.updater` bereitliegt). Nur Admins (`admin`), kein Claude (`noClaude`), Ändern nur im Browser
  (`browserOnly`, damit gilt der Schutz gegen fremde Seiten aus `signIn`: eigene `Origin` und JSON-Pflicht).
  Der Rumpf braucht `{ "confirm": true }`, sonst 400 `confirm_required`. Ohne `BSA_RESTART_AFTER_UPDATE=1` 409
  `no_self_restart` (niemand würde den Server wieder starten). Läuft gerade etwas, das der Neustart abschneiden würde,
  409 `busy` mit `what` (Prüfung 9.0.0, L4): Herunterladen einer Sicherung (`backupBusy`, `backup_download`), Sicherung
  oder Wiederherstellungstest der Sicherungszentrale (`Zustand.busy`, `backup`/`restore_test`), ein Export oder
  Umzug-Paket (`exportsRunning`, `export`), ein Import (`importBusy`, `import`) oder das Vorbereiten eines neuen
  Hauptschlüssels (`Service.restartBlocker`, `master_key`). Das Wiederherstellen aus einer Sicherung gibt es nur vor
  der Einrichtung, dann kann sich noch kein Admin anmelden. Die gleiche Prüfung gilt für `/v2/master-key/restart`;
  beide Routen teilen den Merker `restarting`, so schließt nie zweimal jemand den Dienst. Vor dem Ende muss ein
  Eintrag `server.restart` ins Sicherheitsprotokoll (`ext/audit.ts`, Service `logServerRestart`): Fehlt das Protokoll
  oder scheitert das Schreiben, 503 `audit_unavailable` und kein Neustart (Prüfung 9.0.0, L5). Dann 202, nach 500 ms
  `service.close()` und `restartNow()` (Exit 0), wie beim Neustart nach dem Hauptschlüssel-Tausch. Ein zweiter Aufruf
  in der Zeit: 409 `restarting`. Bewusst ohne frischen Authenticator-Code (Entscheidung des Betreibers zur Prüfung
  9.0.0): Ein Neustart ändert keine Daten, Rechte oder Schlüssel, er betrifft nur die Erreichbarkeit für kurze Zeit; er
  ist schon auf Admins im Browser mit eigener `Origin`, ausdrückliche Bestätigung und Eintrag im Sicherheitsprotokoll
  beschränkt, und wer eine Admin-Sitzung hat, könnte Schlimmeres tun als neu starten. Neu gestartet wird vom Dienstverwalter: systemd `Restart=always`, Windows-Dienst (Schleife in
  `backsaide-service.cs`), Docker `restart: unless-stopped` (NAS-Pakete, `nas-start.cjs` gibt den Exit-Code weiter).
  Danach ist der Server gesperrt, bis sich ein Gerät eines Admins anmeldet (wie nach jedem Neustart).
- **Container (F3):** `wake.ts` `detectContainer` (`/.dockerenv`, `/run/.containerenv`, Variable `container`,
  `/proc/1/cgroup` mit docker/containerd/kubepods/libpod/lxc; nur unter Linux), einmal beim Start. `WakeInfo.container`;
  im Container sind `macs` leer und `standby` `null`, weil die virtuelle Karte des Containers zum Aufwecken nutzlos ist.
  Sichtbar in `GET /v3/admin/wecken` (`own.container`), `GET /v3/me/server-wake` und `GET /v3/me/rechner` (`wake`).
  Die offiziellen NAS-Pakete nutzen das unveränderte Node.js-Abbild, deshalb entscheidet die Datei `/.dockerenv`.
- **Sicherung ohne Widerspruch (F6):** `backupOverview().last.result` ist `none` (noch keine Sicherung), `ok` oder
  `error`. Die Seite zeigt „Ergebnis: in Ordnung“ nur bei `ok`.
- **Tests:** `server/test/server-9.0.0.test.ts`.

## 35. Gestaltungssystem 9.0 (Papier mit Lila)

Grundregel: Farbe nur dort, wo man handeln soll; ein Verlauf (`--brand-grad`) nur im Logo. Alle Farben, Abstände,
Schriftgrößen, Rundungen und Schatten sind Tokens in `ui/src/styles.css` (`:root`, `:root[data-theme='dark']`,
`:root[data-theme='auto']` in `@media (prefers-color-scheme: dark)`). Die Farbwerte stehen gespiegelt in `PALETTE`
(`ui/src/theme.ts`); ein Test hält beide gleich. Neue Stile nehmen nur Tokens, keine festen Farben.

- **Farben (hell / dunkel):** `--bg` #F7F5EC / #111014, `--surface` #FFFCF0 / #1A191E, `--surface-2` #F2F0E5 /
  #232228, `--raised` #FFFDF7 / #2B2A30, `--text` #1C1B1A / #EDEDED, `--muted` #62615C / #AAA5B8, `--line` #DAD8CE /
  #3A3840, `--line-strong` (= `--field-border`) #878580 / #6E6B78, `--accent` #5746AF / #A594F9, `--accent-hover`
  #46378F / #B9AAFF, `--on-accent` #FFFCF0 / #100F0F, `--accent-soft`, `--accent-text`, `--focus`, `--danger(-soft,
  -text)`, `--warn(-soft)`, `--ok(-soft)` und die Füllungen der Abzeichen `--ok-fill` #17784A / #126A40, `--warn-fill`
  #A84F0C / #94450A, `--alarm-fill` #8A1C15 / #7E1A12 (tiefes Rot, Warnzeichen als Scheibe, im Dunkeln mit hellem Rand) mit `--on-*-fill` in Textweiß.
- **Kontraste (WCAG 2.x AA):** jede Schrift (Text, gedämpft, Links, Statustexte) mindestens 4,5 : 1 auf `bg`, `surface`,
  `surface-2` und `raised`; Feld- und Knopfrahmen (`--line-strong`) mindestens 3 : 1 gegen Seite, Karte und graue
  Fläche (gemessen 3,6 hell, 3,4 dunkel); Hauptknopf 7,0 / 7,5; Abzeichen 5,3 bis 6,2. Eine eigene Akzentfarbe wird
  mit `readableAccent` so lange aufgehellt bzw. abgedunkelt, bis sie 4,5 : 1 auf der Karte erreicht; `onAccent` wählt die
  Schrift darauf. Gesperrte Teile sind von WCAG ausgenommen, sehen aber flach grau aus.
- **Abstände:** `--space-1` bis `--space-8` = 4, 8, 12, 16, 24, 32 px (`--gap` = 16 px). Bedienhöhen `--ctl` 32 px,
  `--ctl-sm` 28 px, Leiste `--bar` 44 px, Lesebreite `--line-width` 46rem.
- **Schriftgrößen:** Skala zur eingestellten Textgröße `--ui-size` (Vorgabe 15 px): `--fs-xs` 0,8, `--fs-sm` 0,9,
  `--fs-md` 1, `--fs-lg` 1,15, `--fs-xl` 1,45, `--fs-2xl` 1,8.
- **Rundungen:** `--radius` 6 px (Einstellung „Rundung“), `--radius-sm` die Hälfte, `--radius-lg` +4 px (10 px),
  `--radius-pill` für Abzeichen. Schatten `--shadow`, `--shadow-pop` (dunkel ohne Linienschatten).
- **Knopfstufen:** `button`/`a.btn` ruhig mit Rahmen (Normalfall); `.primary` voll lila, **höchstens einer je Bereich**
  (Dialog, Karte, Formular); `.soft` lila getönt für zweite Schritte; `.link` reiner Text, unterstrichen; `.danger` roter
  Rahmen. `button.on`/`aria-pressed` = getönt mit lila Rahmen. `:disabled` flach grau ohne Hover. Keine Verläufe,
  keine Textschatten. Knopfreihen in `.actions` (Flex, Umbruch, Abstand `--space-2`); Knöpfe hintereinander im Fließtext
  bekommen den Abstand über eine `:where(p, li, td, dd)`-Regel.
- **Felder:** eine Regel für alle Textfelder (auch ohne `type`), `select` und `textarea`: Höhe `--ctl`, Rahmen
  `--field-border`, Fokus in `--accent`; `::placeholder` in `--muted` mit voller Deckkraft; Kästchen, Optionsfelder,
  Regler und `progress` mit `accent-color`. Zahlenfelder 8 Zeichen breit.
- **Abzeichen:** `.badge` grau, `.badge.ok` grün gefüllt, `.badge.warn` orange gefüllt („offen“, Zähler),
  `.badge.alarm` rot gefüllt (Warn-Dreieck, „besondere Rechte“). Statuswerte bleiben grau, nur der Haken ist grün.
- **Hinweiskasten `.info`:** ruhiger Kasten mit lila Kante links, z. B. die Code-Frage bei der Anmeldung (statt Rot).
- **Symbole (`ui/src/icons.tsx`):** `<Icon name label?>` mit Lucide (`lucide-static` 1.88.0, nur zum Bauen,
  Lizenz ISC, von Feather abgeleitete Symbole MIT), 18 px, Strich 1,75, Farbe der Schrift. Jedes Symbol einzeln aus
  `lucide-static/dist/esm/icons/<name>.mjs` eingebunden (`ui/src/lucide.d.ts`); das Markup kommt zur Bauzeit aus dem
  Paket, nie aus Daten. Neben sichtbarem Text ohne `label` (dekorativ), allein mit `label` (zugänglicher Name). Neue
  Symbole in `ICON_NAMES` eintragen; Lizenztexte in `LIZENZEN.md` und `NOTICE`.
- **Schriften:** Source Sans 3 (`--font-ui`) und Source Serif 4 (`--font-read`, Überschriften und Lesetext), die
  Original-Dateien von Adobe als variable WOFF2 (unverändert, `ui/assets/fonts/<familie>/`, je mit `LICENSE.md`, SIL
  OFL 1.1, reservierter Name „Source“). `scripts/build-ui.mjs` legt sie unter `/fonts/<familie>/<datei>` in die Assets
  (`font/woff2`, Lizenz als Text) und bricht ab, wenn `app.css` eine Schrift verlangt, die nicht mitkommt. Keine
  Anfrage an Google oder ein CDN (CSP `font-src 'self' data:`). Ersatz: Systemschriften.
- **Hinweise (`ui/src/app/hinweise.ts`, Server Abschnitt 34):** `orderBanners` (Warnung > Sicherheit > Empfehlung),
  höchstens ein Hinweis sichtbar, der Rest hinter „{n} weitere Hinweise“. `fingerprint(parts)` bildet den Fingerabdruck
  des Inhalts in den Zeichen, die der Server annimmt (höchstens 128, sonst FNV-1a-Hash). `loadSeenHints` (`GET
  /v3/me/hinweise`, ein älterer Server: leer, also alle Hinweise sichtbar), `dismissHint(id, fp)` (`POST`); `seenHint`
  blendet nur bei gleicher Kennung und gleichem Fingerabdruck aus. Nichts im Browser-Speicher.
- **Tastatur offen (`ui/src/app/keyboard.ts`):** `watchKeyboard` setzt `kb-open` an `<html>`, wenn ein Editorfeld
  (`.cm-content`, `.cm-editor`, `.mobile-toolbar`) den Fokus hat und die sichtbare Höhe unter `KB_SHARE` (70 %) der
  größten gesehenen Höhe liegt; Drehen setzt die größte Höhe neu. Die CSS blendet dann Kopfzeile, Hinweise, Fußzeile,
  Seitenleiste, Reiter, Notizkopf, Eigenschaften und Statuszeile aus.
- **Reiter unter 480 px (`Tabs` in `ui/src/common.tsx`):** neben der Reiterzeile eine Auswahlliste `.tabs-select` mit
  denselben Werten und demselben `onChange`; die CSS zeigt unter 480 px nur die Liste (volle Breite).
- **Cockpit-Tokens über den Rahmen (`ui/src/ext/theme-tokens.ts`):** Die Seite gibt Erweiterungsrahmen die Tokens aus
  `TOKEN_NAMES` als `--bsa-<name>`: zuerst als `<style>` im Rahmendokument vor dem Stylesheet der Erweiterung
  (`frameDocument(..., tokens)`), dann bei jeder Änderung (`MutationObserver` auf `data-theme`/`style`/`class` von
  `<html>`, `prefers-color-scheme`) als Nachricht `{ type: 'theme', theme, tokens }`. Nur bekannte Namen, Farben nach
  strengem Muster (Hex, `rgb(a)`), `radius` als Länge; so kommt nie `;`, Klammern, `url(` oder ein Kommentar ins CSS.
  Die Laufzeit (`frame-runtime.ts`) prüft erneut, setzt `html[data-theme]` und schreibt in ihr eigenes `<style>`; die
  Nachricht geht nie an den Worker (`ToWorker` schließt sie aus). Das Cockpit (`extensions/src/agenten-cockpit/
  style.css`) nimmt nur diese Tokens, keine eigenen Farben, keine Verläufe. Die Schrift bleibt die Systemschrift, weil
  die CSP des Rahmens nur `font-src data:` erlaubt.
- **Android-Brücke (Abschnitt 19):** `window.__bsaTheme(mode)` wird beim Laden des Moduls `theme.ts` definiert; die App
  ruft es nach dem Laden und bei jedem Tag/Nacht-Wechsel. Beim Start liest die Seite einmal `status.night`
  (`watchPhoneTheme`); „Automatisch“ folgt in der App diesem Wert statt `prefers-color-scheme` (die WebView meldet den
  Nachtmodus nicht immer). Die Seite antwortet mit `op: 'theme'` und dem Thema, das sie zeigt (nur bei Änderung), damit
  Status- und Navigationsleiste ihre Flächenfarbe tragen. `values-night` (`isLightTheme=false`) und Fenster-Hintergrund
  in der Flächenfarbe verhindern das weiße Aufblitzen. `theme-color` in `index.html` und Manifest: #F7F5EC / #111014.
- **Tests, die das System bewachen:** `ui/test/tokens-9.0.test.ts` (Kontraste hell und dunkel, `auto` gleich dunkel,
  `styles.css` gleich `PALETTE`, festgelegte Farben des Inhabers, Abzeichen und Knöpfe nutzen die Tokens, Verlauf nur im
  Logo, keine Textschatten und Altfarben, Schriften nur vom eigenen Server samt Lizenz, Symbole ohne Skript),
  `ui/test/rahmen-9.0.test.ts` (Hinweise, Reiter-Auswahlliste, `kb-open`, unbekannte Notiz, Thema-Brücke),
  `ui/test/cockpit-theme-9.0.test.ts` (Token-Prüfung, Rahmendokument, Laufzeit gibt `theme` nicht weiter),
  `extensions/test/cockpit-9.0-design.test.ts` (ein Hauptknopf, nur App-Tokens, Gruppen, Handy-Anordnung),
  `ui/test/verwaltung-9.0.test.ts` und `verwaltung-app-9.0.test.ts` (Zustand, Neustart, Container, Sicherung, Knöpfe
  neben Feldern, Klartext statt `browser_only`), `ui/test/theme.test.ts`, `ui/e2e/v-rahmen-9.0.spec.ts` (Handy mit
  offener Tastatur mindestens 250 px zum Schreiben, Schnellwechsler, Reiter), `ui/e2e/v-design-7.4.spec.ts` (angepasst),
  Android `PaletteTest` und `LockStateTest`.
