# Erweiterungen: Manifest und Rechte (Spezifikation, Stand 6.9.0 mit Gegenkontrolle 6.9c)

Diese Datei ist die verbindliche Beschreibung des Manifests und der Rechte. Der Code dazu steht in
`packages/core/src/ext/` (Prüfung), `packages/server/src/ext/` (Host auf dem Server) und `packages/ui/src/ext/` (Host in
der Seite).

## 1. Aufbau

Eine Erweiterung ist ein Ordner mit `manifest.json` und Einstiegsdateien. In 6.9 gibt es nur die mitgelieferten
Erweiterungen von backsAIde (`packages/extensions/src/<id>/`); fremde Erweiterungen kommen später.

```json
{
  "id": "aufgaben",                       // [a-z][a-z0-9-]{1,39}, eindeutig
  "name": "Aufgaben",                     // bis 80 Zeichen, keine Steuerzeichen, kein < >
  "version": "1.0.0",                     // x.y.z
  "author": "backsAIde",
  "minAppVersion": "6.9.0",               // ältere Server lehnen das Manifest ab
  "description": "…",                     // bis 600 Zeichen
  "entries": { "ui": "ui.js", "style": "style.css", "server": "server.js" },  // nur [a-z0-9_-]+.js/.css
  "permissions": ["notes:read:/", "ui:command"],
  "contributes": { … }
}
```

Unbekannte Felder, doppelte Rechte, doppelte Ids und jeder Wert außerhalb dieser Regeln führen zur Ablehnung des
ganzen Manifests (der Admin sieht abgelehnte Manifeste in der Verwaltung).

## 2. Rechte

| Recht | Bedeutung |
|---|---|
| `notes:read:<Ordner>` | Notizen in diesem Ordner (ganze Pfadteile; `/` ist der ganze Tresor) lesen und auflisten |
| `notes:write:<Ordner>` | dort lesen, anlegen, ändern und anhängen (schließt Lesen desselben Ordners ein) |
| `index:read` | Tags, Aufgaben und Rückverweise, nur aus Notizen, die die Erweiterung lesen darf |
| `ui:view` | Ansichten (Tab, Seitenleiste), Statusleiste, Ansichtsarten für Ansichten |
| `ui:command` | Befehle in der Befehlsliste und in Menüs |
| `ui:codeblock` | Codeblock-Renderer und Ergänzungen der Leseansicht |
| `editor:decorate` | Hervorhebungen (Bereichslisten) und Vorschläge im Editor |
| `net:<host>` | HTTPS-Anfragen an genau diesen Rechnernamen, nur über den Server |
| `secret:<name>@<host>` | der Server setzt das Geheimnis dieses Namens der handelnden Person in Kopfzeilen ein, nur in Anfragen an genau diesen Rechner |
| `schedule` | geplante Läufe |
| `process:terminal` | **besonders:** Terminal-Sitzung auf dem Server |
| `process:run:<programm>` | **besonders:** ein freigegebenes Programm starten |
| `agent:config` | **besonders:** Agenten-Ordner der Person lesen und schreiben (`~/.claude/{skills,commands,agents}`) |

Grammatik: Ordner ohne führenden oder abschließenden `/`, ohne leere, `.`- oder `..`-Teile, ohne `\` und Steuerzeichen,
NFC. Host: Kleinbuchstaben, mindestens ein Punkt, keine IP-Adresse, kein Port, kein `localhost`, `.local`,
`.internal`. Geheimnis- und Programmnamen `[a-z0-9_-]` bzw. `[a-z0-9._-]`. Ein Geheimnis wird immer mit seinem
Rechner erklärt (`secret:<name>@<host>`, Host wie bei `net:`); soll es an mehrere Rechner gehen, wird es für jeden
erklärt. Eine Erklärung ohne Rechner (`secret:<name>`, so bis 6.9-Kandidat) lehnt die Prüfung ab: das Manifest muss
neu erklärt und neu bestätigt werden.

**Was eine Erweiterung tatsächlich darf**, entscheidet nur der Server, bei jedem Aufruf neu, als Schnittmenge aus:

1. den erklärten Rechten des Manifests,
2. der Bestätigung durch einen Besitzer des Tresors für genau diese Version und genau diese Rechte
   (eine neue Version mit anderen Rechten ist bis zur neuen Bestätigung aus),
3. bei besonderen Rechten zusätzlich der Freigabe durch den Server-Admin für die handelnde Person. Die Freigabe nennt
   die besonderen Rechte, für die sie gilt; eine Version mit einem weiteren besonderen Recht braucht eine neue Freigabe,
   sonst `admin_approval_required` (Claude bekommt nie ein besonderes Recht),
4. den Rechten der handelnden Person im Tresor (Mitgliedschaft, Ausnahmen, bei Claude dessen Regeln).

Eine Notiz außerhalb der Ordner der Erweiterung ist für sie „nicht vorhanden“ (wie eine Notiz, die die Person nicht
lesen darf). Der **eingeschränkte Modus** ist für jeden Tresor der Anfang: Solange er an ist, läuft dort keine
Erweiterung.

## 3. Beiträge (`contributes`)

| Feld | braucht | Inhalt |
|---|---|---|
| `commands` | `ui:command` | `[{ id, title, menu?: ["file"\|"editor"], editor?: bool }]`; `editor: true` bekommt Text und Auswahl der offenen Notiz und darf Änderungen zurückgeben |
| `views` | `ui:view` | `[{ id, title, location: "tab"\|"sidebar" }]` |
| `statusBar` | `ui:view` | `true`: ein Text in der Statusleiste |
| `settings` | – | deklarative Einstellungen `boolean`, `string` (maxLength), `number` (min, max), `choice` (options), je Person |
| `codeBlocks` | `ui:codeblock` | Sprachen, deren Codeblöcke die Erweiterung in der Leseansicht zeichnet |
| `postProcess` | `ui:codeblock` | Ergänzung am Ende der Leseansicht |
| `decorations` | `editor:decorate` | Bereichslisten `{from, to, style}` mit `style` aus `highlight, muted, strong, underline, error, ok, due, overdue` |
| `completions` | `editor:decorate` | `{ triggers: [bis 4 Zeichen] }`, Vorschläge `{label, insert, detail?}` |
| `events` | `notes:read`/`notes:write` (bzw. `index:read` für `index.changed`) und `entries.server` | `note.created`, `note.changed`, `note.renamed`, `note.deleted`, `index.changed` |
| `baseViews` | `ui:view` | Ansichtsarten für Ansichten (`type: ext:<id>:<view>`); die Zeilen rechnet der Server mit den Rechten der Person **und** den Ordnern der Erweiterung (Zellen, Links, Rückverweise, Formeln) |
| `mcp`, `cli` | `entries.server` | Befehle für Claude (MCP) und die Kommandozeile, Handler `mcp.<name>` bzw. `cli.<name>` |
| `schedules` | `schedule` | `[{ id, title, run? }]`; `run: { program, args, params, timeout }` braucht `process:run:<program>`; `{name}` füllt nur ein ganzes Argument, ein Wert darf nicht mit `-` beginnen; Abstand 15 Minuten bis 7 Tage, „jetzt ausführen“ höchstens einmal je Minute |

## 4. Seitenteil (`entries.ui`)

**Worker-Modell (seit der Gegenkontrolle 6.9c, R69C-4):** Der Code eines Seitenteils läuft nie in einem Dokument.

- Rahmen: ein `srcdoc`-iframe mit `sandbox="allow-scripts"` (ohne `allow-same-origin`): undurchsichtige Herkunft,
  kein Cookie, kein Speicher, kein Zugriff auf die Seite, die Android-Brücke oder den Server. Sein einziges Skript ist
  unsere Laufzeit `ext/_runtime/frame.js`, freigegeben über eine Nonce, die die Seite je Rahmen neu erzeugt.
- Die Seite lädt `ext/<id>/<entries.ui>` als Text und gibt ihn über den Port an die Laufzeit. Die Laufzeit startet ihn
  in einem **dedizierten Worker** aus einem Blob, mit `bsa` davor (`packages/ui/src/ext/frame-worker.ts`). Ein Worker
  hat kein DOM, keine Rahmen und kein WebRTC; er erbt die CSP des Rahmens (kein Netz, keine Skript-Adressen, kein
  `eval`). Für eine Erweiterung gibt es also weder `window` noch `document`.
- CSP des Rahmens: `default-src 'none'`, `script-src 'nonce-…'`, `worker-src blob:`, Stile aus `ext/<id>/`,
  `ext/_runtime/` und inline, Bilder nur `data:`, kein Netz, keine Formulare, keine Rahmen. Dazu gilt die CSP der
  Seite (`worker-src 'self' blob:`, `frame-src 'none'`: der Rahmen kann nirgendwohin navigieren).
- Oberfläche: `bsa.ui.render(html, ziel?)` beschreibt sie als HTML; die Laufzeit bereinigt es (Modus `frame`:
  Formatierung, Eingabefelder, Knöpfe, eigene Klassen und Ids, `data-action`, `data-id`, `data-terminal`; nie Rahmen
  jeder Art, `portal`, `srcdoc`, Skripte, Stile, Adressen oder Ereignis-Attribute, auch nicht tief im Baum) und
  zeichnet es. `bsa.ui.set(id, {text, value, checked, disabled, hidden})` ändert einzelne Elemente,
  `bsa.ui.onEvent(fn)` bekommt Klicks, Eingaben und Änderungen an Elementen mit `data-action`. `attachShadow` ist im
  Rahmen gesperrt. Die Höhe misst die Laufzeit selbst (`bsa.height` bleibt möglich).
- Terminal: `<div data-terminal="name">` bekommt das Terminal-Bauteil der Laufzeit (xterm.js, `ext/_runtime/terminal.js`,
  mit der Nonce nachgeladen); `bsa.ui.terminal(name, 'write'|'reset'|'focus', daten?)`, Tasten und Größe kommen als
  Ereignisse `terminal.input` und `terminal.resize`. Sitzungen öffnet weiter nur `bsa.terminal.*`.
- Kanal: ein `MessageChannel`-Port, den die Seite einmal übergibt; die Laufzeit reicht die Nachrichten zwischen Port und
  Worker weiter. Jeder Aufruf wird von der Seite gegen die Rechte geprüft und, wenn er Daten betrifft, über
  `POST /v3/vaults/<v>/ext/<id>/rpc` vom Server erneut geprüft.
- HTML, das eine Erweiterung der Seite gibt (Codeblöcke, Ergänzungen), wird strenger bereinigt (Modus `page`): nur
  Formatierung, keine Links außer `data-link` auf Notizen, Klassen nur `bsa-x-*`. CSS einer Erweiterung wirkt nur in
  ihrem eigenen Rahmen.

## 5. Serverteil (`entries.server`)

- Läuft in QuickJS (WebAssembly) in einem eigenen Worker, eine Instanz je Erweiterung, Tresor und handelnder Person.
  Kein Dateisystem, kein Netz, keine Zeitgeber, kein `require`/`import`. Grenzen: 32 MB Heap je Sandbox (QuickJS
  12 MB, V8-Heap des Workers 16 + 4 MB; 24 Sandboxes also höchstens 768 MB Heap, dazu Stapel und Code der Threads),
  512 KB Stapel, 50 ms je Runde, 2 s Rechenzeit und 30 s Wanduhr je Aufruf, 500 Host-Aufrufe je Aufruf, 1 MB je
  Nachricht; ein Wachhund (monotone Uhr) beendet den Worker, wenn eine Runde nicht unterbrochen wird. Reißt ein
  Serverteil dreimal hintereinander eine Grenze, kühlt er ab (5 s, dann doppelt so lang, höchstens 5 min) statt bei jedem
  Aufruf neu zu starten.
- API: das eingefrorene Objekt `bsa` (`packages/server/src/ext/sandbox/prelude.ts`): `notes`, `index`, `storage`,
  `settings`, `net.fetch`, `log`, `on`, `handle`, `onSchedule`.
- Ereignisse und Zeitpläne laufen mit den Rechten der Person, die die Erweiterung bestätigt bzw. den Zeitplan gesetzt
  hat; Seitenaufrufe, MCP und Kommandozeile mit der aufrufenden Person.
- Datenablage: je Erweiterung, Tresor **und Person** (höchstens 1000 Schlüssel, 256 KB je Wert, 4 MB je Person); eine
  Claude-Verbindung hat einen eigenen Teil (ihre Regeln sind enger als die der Person).
- `bsa.log` schreibt nirgendwohin außer in die Entwicklerkonsole (`BSA_EXT_DEBUG=1`), nie in das Protokoll des Admins.
- Höchstens 24 Sandboxes zugleich: ist der Vorrat voll, geht die am längsten unbenutzte **ruhende**; eine Sandbox mit
  laufendem Aufruf wird nie verdrängt, der neue Aufruf wartet (höchstens die Wanduhr eines Aufrufs). 600 Aufrufe des
  Seitenteils je Person, Erweiterung und Minute auf dem Server, 8 MB Argumente aller Host-Aufrufe je Aufruf. Ereignisse
  laufen in einer Warteschlange je Tresor.

## 6. Netz und Geheimnisse

Nur `https`, Port 443, keine Zugangsdaten in der URL, keine Weiterleitungen (die Antwort sagt, wohin), Antwort höchstens
1 MB. Der Server löst den Namen selbst auf; hat er eine Adresse aus Loopback, privaten Netzen, link-local, CGNAT,
Multicast oder reservierten Bereichen, wird abgelehnt; verbunden wird genau mit der geprüften Adresse.
`{{secret:<name>}}` ist nur in Kopfzeilen erlaubt und wird nur eingesetzt, wenn die Erweiterung das Geheimnis für den
Rechner dieser Anfrage erklärt hat (`secret:<name>@<host>`); sonst wird die Anfrage abgelehnt und nichts gesendet. Der
Wert wird aus allem entfernt, was die Antwort zurückbringt: wörtlich, JSON-maskiert, URL-kodiert, Hex (groß und klein),
Base64 und Base64url, beide an jedem der drei Byte-Versätze (eine Erweiterung kann Text vor das Geheimnis setzen). Bei
verschobenen Formen werden nur Zeichen ersetzt, die allein aus dem Geheimnis kommen; kürzer als 4 Zeichen werden sie
nicht ersetzt (sonst zerfiele gewöhnlicher Text). Ein bösartiger erklärter Rechner bekommt das Geheimnis natürlich, aber
nur dieser eine.

Claude: Ruft Claude (MCP `run_extension_command`) einen Befehl auf, darf dessen Anfrage die Geheimnisse der Person nur
tragen, wenn die Person für diese Erweiterung „Claude darf Geheimnisse dieser Erweiterung nutzen“ eingeschaltet hat
(Vorgabe aus, nur im Browser, steht im Sicherheitsprotokoll).

## 7. Besondere Rechte (Terminal, Programme, Agenten-Ordner)

- Unter Linux startet der Server nur `sudo -n /usr/local/libexec/backsaide-term <modus> bsu-<id>`; das Hilfsskript
  prüft alles selbst und startet als eigener Systembenutzer der Person in einer abgeschotteten systemd-Einheit
  (`deploy/linux/`). Programme nur aus `/etc/backsaide/allowed-programs`.
- Ohne dieses Skript (Windows, Container) ist alles gesperrt, außer der Admin schaltet ausdrücklich „ohne Trennung der
  Personen“ ein; dann laufen Sitzungen als Server-Benutzer mit eigenem HOME je Person und Programme nur aus der Liste
  des Admins.
- Terminal: Öffnen per REST (Rechte, Freigabe, Grenzen), danach genau einmal binnen 30 s anhängen, von derselben Person
  mit demselben Schlüssel bzw. derselben Browsersitzung: WebSocket `/v3/ext/terminal` (eigene Origin Pflicht) oder
  HTTP-Runden `POST /v3/ext/terminal/<id>/io`. Sitzungen enden sofort, wenn ein Recht wegfällt.
- Laufende geplante Programme enden sofort (erst SIGTERM, nach 2 s SIGKILL), wenn die Freigabe entzogen oder enger
  wird, die Erweiterung aus ist oder der Tresor eingeschränkt wird.
- Protokoll in zwei Teilen (Gegenkontrolle 6.9c, R69C-1): **Sicherheitsprotokoll** `ext/security.log` (Ein- und
  Ausschalten, eingeschränkter Modus, Freigaben des Admins, Terminal-Sitzungen, Programmläufe, Änderungen an
  Geheimnissen (nur Name), Claude-Schalter): nur anhängen, je Eintrag eine verschlüsselte Zeile, nie gekürzt; ab 64 MB
  warnt die Admin-Ansicht. **Ablehnungen und verworfene Ereignisse** werden je Person, Erweiterung, Tresor und Grund je
  Minute gezählt (ein Eintrag mit Zähler, höchstens 20 verschiedene je Person und Minute, darüber ein Sammelzähler) und
  liegen in einem Ring von 2000 Einträgen. Nie der Inhalt.
