# Dateiformat „Pinnwand“ (`.pinnwand`), Version 1

Stand 19.11.2026 (backsAIde 6.8). Eigenes Format von backsAIde für eine unendliche Fläche mit Karten und Verbindungen.
Code: `packages/core/src/pinnwand/format.ts`. Obsidians `.canvas` (JSON Canvas 1.0) wird nur importiert und exportiert
(`jsoncanvas.ts`), gespeichert wird immer eine Pinnwand.

## Aufbau

UTF-8, JSON. Oberste Ebene ein Objekt:

| Schlüssel | Pflicht | Inhalt |
|---|---|---|
| `format` | ja | immer `"backsaide-pinnwand"` |
| `version` | ja | `1` (andere Versionen liest 6.8 nicht und ändert sie nicht) |
| `karten` | nein | Liste der Karten; die Reihenfolge ist die Stapelung (erste unten, letzte oben) |
| `verbindungen` | nein | Liste der Verbindungen |
| `zusatz` | nein | Objekt mit Feldern, die ein Import mitgebracht hat (z. B. `metadata` aus Obsidian) |

Weitere Schlüssel sind erlaubt und bleiben beim Lesen und Schreiben erhalten (spätere Versionen).

### Karte

| Feld | Pflicht | Inhalt |
|---|---|---|
| `id` | ja | eindeutige Kennung (Text, höchstens 256 Zeichen; neue Karten: 16 Hex-Zeichen) |
| `art` | ja | `text`, `datei`, `link` oder `gruppe` |
| `x`, `y` | ja | linke obere Ecke in Pixeln (ganze Zahlen, auch negativ) |
| `breite`, `hoehe` | ja | Größe in Pixeln |
| `farbe` | nein | `"1"` bis `"6"` (rot, orange, gelb, grün, cyan, lila; eigene Farbwerte der App) oder `#rgb`/`#rrggbb` |
| `text` | bei `text` | Markdown |
| `datei` | bei `datei` | Pfad im Tresor (Notiz, Ansicht, Pinnwand oder Anhang) |
| `abschnitt` | nein | Unterpfad, beginnt mit `#` (Überschrift oder Block) |
| `url` | bei `link` | Adresse (nur `http`/`https` werden als Link gezeigt) |
| `titel` | nein | Name einer Gruppe |
| `hintergrund` | nein | Bild einer Gruppe (Pfad oder Name eines Anhangs) |
| `hintergrundStil` | nein | `fuellen`, `seitenverhaeltnis` oder `kacheln` |
| `zusatz` | nein | Felder, die ein Import mitgebracht hat (z. B. Plugin-Felder), unverändert |

### Verbindung

| Feld | Pflicht | Inhalt |
|---|---|---|
| `id` | ja | eindeutige Kennung |
| `von`, `nach` | ja | Kennungen der Karten |
| `vonSeite`, `nachSeite` | nein | `oben`, `rechts`, `unten`, `links` (fehlt: die Seite, die zur anderen Karte zeigt) |
| `vonEnde` | nein | `keins` (Vorgabe) oder `pfeil` |
| `nachEnde` | nein | `pfeil` (Vorgabe) oder `keins` |
| `farbe` | nein | wie bei Karten |
| `beschriftung` | nein | Text an der Linie |
| `zusatz` | nein | wie bei Karten |

## Schreibweise

Die App schreibt immer dieselbe Form: zwei Leerzeichen Einrückung, jede Karte und jede Verbindung auf einer Zeile,
Werte mit `JSON.stringify`, Zeilenumbruch am Ende. Was die App so geschrieben hat, kommt Byte für Byte gleich zurück. Eine
Datei in anderer Form (von Hand geschrieben) wird erst bei einer echten Änderung in diese Form gebracht.

```json
{
  "format": "backsaide-pinnwand",
  "version": 1,
  "karten": [
    {"id":"a1","art":"text","text":"# Idee","x":0,"y":0,"breite":260,"hoehe":120,"farbe":"1"},
    {"id":"b2","art":"datei","datei":"Projekte/Alpha.md","x":320,"y":0,"breite":400,"hoehe":400}
  ],
  "verbindungen": [
    {"id":"e1","von":"a1","vonSeite":"rechts","nach":"b2","nachSeite":"links","beschriftung":"führt zu"}
  ]
}
```

## Grenzen

Höchstens 1,5 Mio. Zeichen, 10.000 Karten, 20.000 Verbindungen, 64 Felder je Eintrag, Feldnamen bis 200 Zeichen, Werte
höchstens 20 Ebenen tief. Doppelte Kennungen in einer Liste machen die Datei ungültig (sie wird dann nur als Text
gezeigt, nichts geht verloren).

## Import und Export von JSON Canvas (Obsidian)

Grundlage ist nur die öffentliche Spezifikation JSON Canvas 1.0 (jsoncanvas.org/spec/1.0, MIT). Zuordnung:
`nodes`→`karten`, `edges`→`verbindungen`, `type` (`text`/`file`/`link`/`group`)→`art` (`text`/`datei`/`link`/`gruppe`),
`width`/`height`→`breite`/`hoehe`, `color`→`farbe`, `file`→`datei`, `subpath`→`abschnitt`, `label` (Gruppe)→`titel`,
`background`/`backgroundStyle` (`cover`/`ratio`/`repeat`)→`hintergrund`/`hintergrundStil`
(`fuellen`/`seitenverhaeltnis`/`kacheln`), `fromNode`/`toNode`→`von`/`nach`, `fromSide`/`toSide`
(`top`/`right`/`bottom`/`left`)→`vonSeite`/`nachSeite` (`oben`/`rechts`/`unten`/`links`), `fromEnd`/`toEnd`
(`none`/`arrow`)→`vonEnde`/`nachEnde` (`keins`/`pfeil`), `label` (Verbindung)→`beschriftung`. Alles andere (Felder von
Plugins, Werte, die die Spezifikation nicht kennt, weitere Schlüssel der obersten Ebene) kommt unter `zusatz` und geht
beim Export an seinen Platz zurück. Der Export einer importierten Datei ergibt dasselbe JSON; eine von Obsidian
geschriebene Datei kommt Byte für Byte gleich zurück (Test `packages/core/test/pinnwand.test.ts`).

## Im Live-Dokument (Yjs)

Wurzeln `nodes` (Karte je Kennung ein `Y.Map`), `edges` (Verbindungen) und `canvas` (oberste Ebene). In einer Karte:
`f:<Feld>` für Text, Zahl, wahr/falsch oder null, `j:<Feld>` für Listen und Objekte als JSON-Text, `z` die Stapelung, `o`
die Reihenfolge der Felder. Der Server prüft jede Änderung auf genau diese Form (`packages/server/src/collab/kinds.ts`).
