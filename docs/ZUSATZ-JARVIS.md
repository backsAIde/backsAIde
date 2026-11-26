# Zusatz: „Jarvis“ – Sprachsteuerung und Animation für Claude mit backsAIde (inoffiziell)

> **Spielerei, kein Teil von backsAIde.** Jarvis setzt sich aus vier Projekten von Jared Rhodenizer zusammen
> (github.com/jaredrhod: ai-memory-vault, backtalk, ai-visualizer, barehands; Lizenzen CC BY-SA 4.0 bzw. AGPL-3.0).
> backsAIde unterstützt sie nicht und prüft sie nicht. Für ernsthafte Arbeit ist das
> [Agenten-Cockpit](AGENTEN-ANLEITUNG.md) empfohlen: Es ist sicherer und ausbaufähiger.
> Erprobt am 22.11.2026 auf einem Windows-11-PC mit backsAIde 7.2.0 als Server auf demselben Rechner.
> Schlüssel, Token und PINs gehören in keine Anleitung und in keine Notiz.

## Was man bekommt

- **Gedächtnis und Persönlichkeit:** Claude Code mit einer `CLAUDE.md` („Jarvis“). Das Gedächtnis liegt im
  backsAIde-Tresor statt in einem Obsidian-Ordner und wird nur über die backsAIde-Werkzeuge gelesen und geschrieben.
- **Stimme (backtalk):** Sprechen per Taste mit deutscher Stimme (Piper „thorsten“).
- **Gesicht (ai-visualizer):** Eine Animation im Browser, die auf die Stimme reagiert.
- **Hände (barehands):** Webcam-Handsteuerung, nur mit Webcam. **Nicht empfohlen**, siehe Risiken.

## Risiken vorab (bitte lesen)

1. **Der Notizen-Spiegel für die Hände hebt die Verschlüsselung auf.** barehands braucht Dateien auf der Platte. Das
   Hilfsskript `sync-vault` schreibt dafür eine **unverschlüsselte Kopie** aller Notizen in einen Ordner und liest den
   Schlüssel aus `.claude.json`.
   - Am besten ganz weglassen.
   - Falls doch gewünscht: einen eigenen Schlüssel „Für Claude“ nur mit „Lesen“ und nur für einen harmlosen Ordner
     nehmen.
2. **Ohne Rückfrage plus Schreibrecht ist gefährlich.** Jarvis gibt die backsAIde-Werkzeuge ohne Rückfrage frei, und
   backtalk kennt den Sprachbefehl „stop asking for permission“. Mit „Lesen und schreiben“ kann ein
   Erkennungsfehler Notizen überschreiben. Empfehlung:
   - `permission_mode` auf `ask` lassen.
   - Schreibrecht nur für einen eigenen Jarvis-Ordner geben.
3. **Der Schlüssel steht im Klartext** in `claude_desktop_config.json` bzw. `%USERPROFILE%\.claude.json`. Dafür
   einen eigenen Schlüssel „Für Claude“ nehmen und ihn sperren, sobald du Jarvis nicht mehr nutzt.
4. **Eigene Änderungen am Fremdcode** (deutsche Stimme in `backtalk\mouth.py`) gehen bei `git pull` gegebenenfalls
   verloren oder führen zu Konflikten.
5. **Was Claude liest, geht an Anthropic (USA).** Spracherkennung und Stimme laufen dagegen lokal.

## Voraussetzungen

- **backsAIde-Server**, im Heimnetz oder auf demselben PC.
- **Claude Code CLI** mit backsAIde verbunden, wie in der [Agenten-Anleitung](AGENTEN-ANLEITUNG.md), Abschnitt 4b
  (`claude mcp add-json --scope user backsaide …`).
  - Ist der Server auf demselben PC, als Adresse `https://127.0.0.1` nehmen.
  - Prüfen mit `claude mcp get backsaide`; erwartet wird „Connected“.
- **Werkzeuge**, alles für den aktuellen Benutzer:

```powershell
winget install --id Git.Git -e --scope user
winget install --id Python.Python.3.12 -e --scope user
winget install --id astral-sh.uv -e --scope user
winget install --id eSpeak-NG.eSpeak-NG -e
```

Danach ein neues Terminal öffnen. Windows hat einen „falschen“ `python`, den Platzhalter aus dem Microsoft Store.
Deshalb immer `uv` oder das echte Python 3.12 verwenden.

## Schritte

**1. Projekte holen**, in einen eigenen Ordner, im Folgenden `<jarvis>`:

```powershell
git clone https://github.com/jaredrhod/ai-memory-vault.git
git clone https://github.com/jaredrhod/backtalk.git
git clone https://github.com/jaredrhod/ai-visualizer.git
git clone https://github.com/jaredrhod/barehands.git
```

**2. Gedächtnis.**
- `<jarvis>\CLAUDE.md` aus `ai-memory-vault\templates\CLAUDE.md` anlegen und anpassen:
  - Name und Sprache Deutsch.
  - Gedächtnis = backsAIde-Tresor, Zugriff nur über `mcp__backsaide__*`.
  - Startablauf: `VAULT-INDEX.md`, gestrige Tagesnotiz, `Active Priorities.md`.
- Die Startnotizen im Tresor anlegen: `VAULT-INDEX.md`, `Active Priorities.md`, `00 - Inbox/`, `01 - Daily Notes/`.
- `<jarvis>` einmal mit `claude` öffnen und „Do you trust the files in this folder?“ bestätigen.

**3. Stimme (backtalk), etwa 1 GB Download:**

```powershell
cd <jarvis>\backtalk
uv venv .venv --python "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe"
uv pip install -e .
uv pip install piper-tts
uv run python -m piper.download_voices de_DE-thorsten-high --download-dir voices
```

- **Deutsche Stimme:** Kokoro kann kein Deutsch. Deshalb muss `backtalk\mouth.py` um eine Piper-Ausgabe ergänzt
  werden. Reihenfolge: Piper, dann Kokoro als Ersatz.
- **Einstellungen in `backtalk.json`:**
  - `agent_dir` = `<jarvis>`
  - `piper.enabled` = `true`, `piper.model` = `voices/de_DE-thorsten-high.onnx`
  - `stt_model` = `small` (mehrsprachig; `small.en` versteht nur Englisch)
  - `permission_mode` = `ask`
- **Umlaute** in dieser Datei als `ü` usw. schreiben, weil backtalk sie unter Windows nicht als UTF-8 liest.
- **Test:** `uv run python -m backtalk.mouth "Alle Systeme online."`

**4. Gesicht:** `ai-visualizer.json` aus der Beispieldatei anlegen, mit `"port": 8792`. In `backtalk.json` bei
`signals_dir` den Ordner `ai-visualizer` eintragen, nur in diese eine Richtung.

**5. Hände** (optional, nicht empfohlen): `barehands.json` mit Port 8794. Orb-Namen ohne Umlaute. Vorher Risiko 1 lesen.

**6. Starten:** Gesicht starten, dann die Stimme. Bedienung: Taste (Standard POS1) halten, sprechen, loslassen.
Beenden mit „Tschüss Jarvis“.

## Ports

- **443:** backsAIde, Heimnetz.
- **8790:** backsAIde-Agenten-Zugang, nur auf diesem PC. Nicht für Jarvis verwenden.
- **8791:** backtalk-Sperre gegen doppelte Starts. Belegt etwas anderes diesen Port, meldet backtalk fälschlich
  „ANOTHER VOICE LINE IS ALREADY RUNNING“ (sinngemäß: „Es läuft schon eine andere Sprachverbindung“).
- **8792:** Gesicht.
- **8794:** Hände.

## Fehlerbehebung

- **`claude` wird nicht gefunden:** `%USERPROFILE%\.local\bin` in den PATH aufnehmen und ein neues Terminal öffnen.
- **Jarvis fragt bei jedem Notiz-Zugriff nach:** Dem Ordner wurde noch nicht vertraut (Schritt 2). Das ist auch die
  sicherere Einstellung.
- **Jarvis kann Notizen nicht ersetzen:** Unter Menü › Schlüssel › Claude steht „Lesen und anhängen“. Erst Risiko 2
  lesen, bevor du es änderst.
- **Stimme klingt englisch:** Piper hat nicht geladen. Im Protokoll von backtalk nach „piper failed“ suchen.
