# Dateiformat „Ansicht“ (`.ansicht`), Version 1

Stand 19.11.2026 (backsAIde 6.8). Eigenes Format von backsAIde für Datenbank-Ansichten über Notizen (Tabelle, Karten,
Liste, Kanban). Code: `packages/core/src/query/bases/ansicht.ts`. Obsidians `.base` (YAML) wird nur importiert
(`baseToAnsicht`) und exportiert (`ansichtToBase`); neue Ansichten legt die App immer als `.ansicht` an. Eine vorhandene
`.base`-Datei zeigt die App nur an und bietet „In Ansicht umwandeln“ an.

Die Formelsprache in Filtern und Formeln ist dieselbe wie in 6.7 (Abschnitt 23 von `docs/ENTWICKLUNG.md`).

## Aufbau

UTF-8, JSON (zwei Leerzeichen Einrückung beim Schreiben). Oberste Ebene ein Objekt:

| Schlüssel | Pflicht | Inhalt |
|---|---|---|
| `format` | ja | immer `"backsaide-ansicht"` |
| `version` | ja | `1` |
| `filter` | nein | Filter für alle Ansichten (siehe unten) |
| `formeln` | nein | Objekt: Name → Ausdruck (Text) |
| `eigenschaften` | nein | Objekt: Eigenschaft (`status`, `file.name`, `formula.x`) → `{ "anzeigename": "…" }` |
| `zusammenfassungen` | nein | Objekt: Name → Ausdruck über `values` |
| `ansichten` | nein | Liste der Ansichten |
| `zusatz` | nein | Schlüssel, die ein Import mitgebracht hat, unverändert |

**Filter:** ein Ausdruck als Text, oder `{ "und": [Filter, …] }`, `{ "oder": [Filter, …] }`, `{ "nicht": [Filter, …] }`,
beliebig verschachtelt.

**Ansicht:**

| Feld | Inhalt |
|---|---|
| `art` | `tabelle`, `karten`, `liste`, `kanban` (andere Arten bleiben erhalten, werden aber nicht gezeigt) |
| `name` | Name der Ansicht |
| `filter` | zusätzlicher Filter (mit dem obersten durch UND verbunden) |
| `spalten` | Liste der gezeigten Eigenschaften |
| `sortierung` | Liste `{ "eigenschaft": "…", "richtung": "auf" \| "ab" }` |
| `gruppierung` | `{ "eigenschaft": "…", "richtung": "auf" \| "ab" }` |
| `reihenfolgeGruppen` | Reihenfolge der Gruppen (Kanban) |
| `grenze` | höchstens so viele Zeilen |
| `zusammenfassungen` | Spalte → Name einer eingebauten oder eigenen Zusammenfassung |
| `optionen` | weitere Einstellungen der Ansichtsart (Zeilenhöhe, Bild-Eigenschaft, Kartengröße …) |

```json
{
  "format": "backsaide-ansicht",
  "version": 1,
  "filter": { "und": ["file.inFolder(\"Projekte\")"] },
  "formeln": { "doppelt": "budget * 2" },
  "ansichten": [
    { "art": "tabelle", "name": "Tabelle", "spalten": ["file.name", "status", "formula.doppelt"],
      "sortierung": [{ "eigenschaft": "budget", "richtung": "ab" }] }
  ]
}
```

## Grenzen und Sicherheit

Höchstens 256 KB, 40 Ebenen; dieselben Grenzen für Formeln, Rechenzeit und Speicher wie in 6.7. Schlüssel wie `__proto__`
bleiben gewöhnliche Schlüssel. Im Index wird der JSON-Text nicht als Markdown gelesen (keine Tags, keine Links).

## Import und Export von `.base`

Zuordnung `filters`→`filter` (`and`/`or`/`not`→`und`/`oder`/`nicht`), `formulas`→`formeln`, `properties`→`eigenschaften`
(`displayName`→`anzeigename`), `summaries`→`zusammenfassungen`, `views`→`ansichten` mit `type`
(`table`/`cards`/`list`/`kanban`→`tabelle`/`karten`/`liste`/`kanban`), `order`→`spalten`, `sort`→`sortierung`
(`property`/`direction` ASC/DESC→`eigenschaft`/`richtung` auf/ab), `groupBy`→`gruppierung`, `groupOrder`→
`reihenfolgeGruppen`, `limit`→`grenze`; alle übrigen Schlüssel einer Ansicht nach `optionen`, übrige oberste Schlüssel
nach `zusatz`. Der Export schreibt YAML in Blockform; Import und Export ergeben dieselben Daten (Test
`packages/core/test/ansicht.test.ts`). Grundlage war nur die öffentliche Hilfe von Obsidian zum `.base`-Format.
