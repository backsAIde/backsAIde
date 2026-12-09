# -*- coding: utf-8 -*-
"""Baut die vier Handbücher (PI, LX, MAC, MS) als PDF mit Inhaltsverzeichnis, Seitenzahlen und Copyright.
   python docs/handbuch/build.py <Ausgabeordner> [de|en] [nas] [--plattform PI,MS] [--kapitel 0,2,5] [--liste]
Zwei Durchläufe: erst drucken, dann mit PyMuPDF die Seiten der Kapitel finden und ins Inhaltsverzeichnis schreiben.
--plattform: only these platforms (PI LX MAC MS, with nas: NASP NASD). --kapitel: only these chapters, numbered as in
the full table of contents (0 = the unnumbered first chapter); the file then gets the suffix "-Auswahl".
--liste: print the chapters of every platform with their numbers and stop."""
import json
import os
import shutil
import subprocess
import sys

import pymupdf

HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HIER)


def _flag(name, wert=True):
    if name not in sys.argv:
        return None
    i = sys.argv.index(name)
    if not wert:
        del sys.argv[i]
        return True
    if i + 1 >= len(sys.argv):
        raise SystemExit(f'{name} braucht einen Wert')
    v = sys.argv[i + 1]
    del sys.argv[i:i + 2]
    return [x.strip() for x in v.split(',') if x.strip()]


NUR_PF = _flag('--plattform')
NUR_KAP = _flag('--kapitel')
LISTE = _flag('--liste', wert=False)
if NUR_KAP is not None:
    try:
        NUR_KAP = sorted({int(x) for x in NUR_KAP})
    except ValueError:
        raise SystemExit('--kapitel erwartet Nummern, z. B. 0,2,5 (siehe --liste)')
SPRACHE = sys.argv[2] if len(sys.argv) > 2 else 'de'
NAS = len(sys.argv) > 3 and sys.argv[3] == 'nas'
if NAS:
    import inhalt_nas  # noqa: E402
    I = inhalt_nas.lade(SPRACHE)
elif SPRACHE == 'en':
    import inhalt_en as I  # noqa: E402
else:
    import inhalt as I  # noqa: E402

T = {
    'de': {'html': 'de', 'hb': 'Handbuch', 'ver': 'Version', 'paket': 'Paket', 'frei': 'Freie Software unter der AGPL-3.0-or-later: für alle kostenlos, auch für Firmen. Keine Telemetrie.', 'kurz': 'Schritt für Schritt: Installation, Handy-App, Claude und alle Funktionen.', 'stand': 'Stand',
           'recht': 'Software und Handbuch stehen unter der GNU Affero General Public License, Version 3 oder (nach deiner Wahl) jeder späteren Version (Datei LICENSE.txt). Ohne Gewährleistung, soweit gesetzlich zulässig (AGPL Abschnitte 15 und 16); die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz bleibt unberührt. Kein Support-Versprechen, Updates freiwillig, ohne Zusage.',
           'kontakt': 'Kontakt', 'inhalt': 'Inhalt', 'seite': 'Seite', 'von': 'von', 'datei': 'Handbuch'},
    'en': {'html': 'en', 'hb': 'Handbook', 'ver': 'Version', 'paket': 'package', 'frei': 'Free software under the AGPL-3.0-or-later: free of charge for everyone, companies included. No telemetry.', 'kurz': 'Step by step: installation, phone app, Claude and all features.', 'stand': 'As of',
           'recht': 'The software and this handbook are licensed under the GNU Affero General Public License, version 3 or (at your option) any later version (file LICENSE.txt). No warranty, to the extent permitted by law (AGPL sections 15 and 16); statutory liability for intent and gross negligence, for injury to life, body or health and under product liability law remains unaffected. No promise of support; updates are voluntary, without commitment.',
           'kontakt': 'Contact', 'inhalt': 'Contents', 'seite': 'Page', 'von': 'of', 'datei': 'Handbook-EN'},
}[SPRACHE]

AUS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HIER, 'pdf')
os.makedirs(AUS, exist_ok=True)

# The full logo (bust, word mark, tagline on its dark tile) as on the sign-in page, embedded so the PDF needs no file.
with open(os.path.join(HIER, '..', '..', 'packages', 'ui', 'assets', 'brand', 'logo.svg'), 'rb') as _f:
    LOGO = 'data:image/svg+xml;base64,' + __import__('base64').b64encode(_f.read()).decode('ascii')

CSS = """
@page { size: A4; margin: 18mm 17mm 20mm 17mm; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11pt; line-height: 1.5; color: #1d2433; margin: 0; }
h1 { font-size: 22pt; color: #1f3d8a; margin: 0 0 10pt; padding-bottom: 6pt; border-bottom: 3px solid #3b6fd8; page-break-before: always; }
h1 .nr { color: #3b6fd8; margin-right: 8pt; }
h2 { font-size: 14pt; color: #1f3d8a; margin: 16pt 0 6pt; page-break-after: avoid; }
h3 { font-size: 12pt; margin: 12pt 0 4pt; page-break-after: avoid; }
p { margin: 0 0 7pt; }
code { font-family: Consolas, 'Courier New', monospace; font-size: 9.5pt; background: #eef1f6; padding: 1pt 3pt; border-radius: 3pt; word-break: break-all; }
pre { white-space: pre-wrap; word-break: break-all; margin: 0; }
pre.code { font-family: Consolas, monospace; font-size: 8.8pt; background: #f4f6f9; border: 1px solid #d5dbe5; border-radius: 6pt; padding: 8pt 10pt; margin: 6pt 0 10pt; page-break-inside: avoid; }
.term { margin: 6pt 0 10pt; border-radius: 6pt; overflow: hidden; page-break-inside: avoid; border: 1px solid #222; }
.term-kopf { background: #2b2f3a; color: #cfd6e4; font-size: 8.5pt; padding: 3pt 8pt; }
.term pre { background: #12151c; color: #e8edf5; font-family: Consolas, monospace; font-size: 9pt; padding: 8pt 10pt; }
.box { border-radius: 6pt; padding: 7pt 10pt; margin: 8pt 0 10pt; page-break-inside: avoid; }
.tipp { background: #fff8db; border-left: 5pt solid #e0b400; }
.achtung { background: #fde8e8; border-left: 5pt solid #d33; }
.wichtig { background: #e8effd; border-left: 5pt solid #3b6fd8; }
.merke { background: #e8f6ec; border-left: 5pt solid #2e8b57; }
ol.schritte { counter-reset: s; list-style: none; padding-left: 0; margin: 4pt 0 10pt; }
ol.schritte > li { counter-increment: s; position: relative; padding-left: 30pt; margin-bottom: 6pt; min-height: 20pt; page-break-inside: avoid; }
ol.schritte > li::before { content: counter(s); position: absolute; left: 0; top: 0; width: 20pt; height: 20pt; border-radius: 50%; background: #3b6fd8; color: #fff; font-weight: 700; text-align: center; line-height: 20pt; font-size: 10pt; }
ul { margin: 4pt 0 10pt; padding-left: 16pt; } ul li { margin-bottom: 3pt; }
ul.check { list-style: none; padding-left: 0; } ul.check li { padding-left: 22pt; position: relative; margin-bottom: 5pt; }
ul.check li::before { content: ''; position: absolute; left: 0; top: 2pt; width: 12pt; height: 12pt; border: 1.5pt solid #3b6fd8; border-radius: 2pt; }
figure.bild { margin: 8pt auto 12pt; page-break-inside: avoid; text-align: center; }
figure.bild img { width: 100%; border: 1px solid #c8cfdb; border-radius: 6pt; box-shadow: 0 1pt 4pt rgba(0,0,0,.15); }
figure.handy img { border-radius: 14pt; border: 3px solid #333; }
figure.bild svg.grafik { width: 100%; height: auto; font-family: 'Segoe UI', Arial, sans-serif; }
figcaption { font-size: 9pt; color: #555; margin-top: 4pt; font-style: italic; }
.nebeneinander { display: flex; gap: 4%; justify-content: center; align-items: flex-start; page-break-inside: avoid; }
.nebeneinander figure.bild { margin: 8pt 0 12pt; }
dl.begriffe dt, dl.faq dt { font-weight: 700; color: #1f3d8a; margin-top: 7pt; page-break-after: avoid; }
dl.begriffe dd, dl.faq dd { margin: 1pt 0 4pt 14pt; }
.titel { height: 255mm; display: flex; flex-direction: column; justify-content: space-between; padding: 12mm 5mm 5mm; }
.titel .logo { width: 82mm; height: auto; display: block; border-radius: 6mm; }
.titel .ver { font-size: 9.5pt; color: #666; margin-top: 6pt; }
.titel .art { font-size: 26pt; font-weight: 700; margin-top: 12mm; color: #1d2433; }
.titel .unter { font-size: 13pt; color: #444; margin-top: 6pt; max-width: 150mm; }
.titel .frei { font-size: 13pt; font-weight: 700; color: #1e5b34; background: #eaf6ee; border-left: 4pt solid #2e8b57; padding: 8pt 12pt; margin-top: 14mm; max-width: 150mm; }
.titel .info { font-size: 10pt; color: #555; border-top: 1px solid #ccc; padding-top: 8pt; }
.toc h1 { page-break-before: always; }
.toc table { width: 100%; border-collapse: collapse; font-size: 11.5pt; }
.toc td { padding: 4pt 0; border-bottom: 1px dotted #bbb; }
.toc td.nr { width: 12mm; color: #3b6fd8; font-weight: 700; }
.toc td.s { width: 14mm; text-align: right; }
"""

FOOT = ('<div style="font-family:Segoe UI,Arial,sans-serif;font-size:7.5pt;color:#666;width:100%;padding:0 17mm;display:flex;justify-content:space-between;">'
        '<span>{copy} · backsAIde {ver} · {hb} {titel}</span><span>{seite} <span class="pageNumber"></span> {von} <span class="totalPages"></span></span></div>')


def auswahl(pf):
    """The chapters of one platform, cut down to --kapitel when given."""
    kaps = I.kapitel(pf)
    if NUR_KAP is None:
        return kaps
    falsch = [n for n in NUR_KAP if n >= len(kaps)]
    if falsch:
        raise SystemExit(f'{pf}: Kapitel {falsch} gibt es nicht (0 bis {len(kaps) - 1}, siehe --liste)')
    return [kaps[n] for n in NUR_KAP]


def html(pf, seiten):
    P = I.PLATTFORMEN[pf]
    kaps = auswahl(pf)
    teile = [f'<!doctype html><html lang="{T["html"]}"><head><meta charset="utf-8"><title>backsAIde {I.VERSION} {T["hb"]} {P["titel"]}</title><style>{CSS}</style></head><body>']
    teile.append(f'''<section class="titel"><div><img class="logo" src="{LOGO}" alt="Logo"><div class="ver">{T["ver"]} {I.VERSION} · {T["paket"]} {P["paket"]}</div>
      <div class="art">{T["hb"]}: {P["titel"]}</div><div class="unter">{P["unter"]}. {T["kurz"]}</div><div class="frei">{T["frei"]}</div></div>
      <div class="info">{T["stand"]} {I.STAND}<br>{I.COPYRIGHT}<br>{T["recht"]}<br>{T["kontakt"]}: info@backsaide.de</div></section>''')
    zeilen = ''
    for i, (titel, _) in enumerate(kaps):
        nr = '' if i == 0 else str(i)
        zeilen += f'<tr><td class="nr">{nr}</td><td>{titel}</td><td class="s">{seiten.get(titel, "")}</td></tr>'
    teile.append(f'<section class="toc"><h1>{T["inhalt"]}</h1><table>{zeilen}</table></section>')
    for i, (titel, body) in enumerate(kaps):
        nr = '' if i == 0 else f'<span class="nr">{i}</span>'
        teile.append(f'<section><h1 data-kap="{titel}">{nr}{titel}</h1>{body}</section>')
    teile.append('</body></html>')
    return ai_farbig(''.join(teile)), kaps


def ai_farbig(doc):
    """Colours the "AI" in every visible "backsAIde" (rule of the rights holder). Text inside code, pre, title,
    style and SVG stays as it is; attributes are never touched."""
    import re
    teile = re.split(r'(<[^>]+>)', doc)
    tiefe = 0
    for i, s in enumerate(teile):
        if s.startswith('<'):
            m = re.match(r'<(/?)(code|pre|title|style|svg)\b', s)
            if m:
                tiefe += -1 if m.group(1) else 1
        elif tiefe == 0 and 'backsAIde' in s:
            teile[i] = s.replace('backsAIde', 'backs<span style="color:#3b6fd8">AI</span>de')
    return ''.join(teile)


def bilder_pruefen(doc, pf):
    """Stops the build when a chapter points to a picture that is not in bilder/ (Chromium would print an empty
    frame without any error)."""
    import re
    fehlen = sorted({b for b in re.findall(r'<img src="(bilder/[^"]+)"', doc) if not os.path.exists(os.path.join(HIER, b))})
    if fehlen:
        raise SystemExit(f'{pf} ({SPRACHE}): Bilder fehlen, erst mit tools/shots.mjs aufnehmen:\n  ' + '\n  '.join(fehlen))


def drucken(html_datei, pdf_datei, titel):
    foot = FOOT.format(copy='© 2026 Timo Kaepplinger', ver=I.VERSION, titel=titel, hb=T['hb'], seite=T['seite'], von=T['von'])
    opts = {'paperWidth': 8.27, 'paperHeight': 11.69, 'marginTop': 0.71, 'marginBottom': 0.79, 'marginLeft': 0.67, 'marginRight': 0.67,
            'printBackground': True, 'displayHeaderFooter': True, 'headerTemplate': '<span></span>', 'footerTemplate': foot, 'preferCSSPageSize': True}
    for versuch in range(3):
        if os.path.exists(pdf_datei):
            os.remove(pdf_datei)
        try:
            r = subprocess.run(['node', os.path.join(HIER, 'tools', 'pdf.mjs'), html_datei, pdf_datei, json.dumps(opts)], capture_output=True, text=True, timeout=120)
        except subprocess.TimeoutExpired:
            continue
        if r.returncode == 0 and os.path.exists(pdf_datei):
            return
    raise SystemExit(f'PDF nicht erzeugt: {pdf_datei}')


def kapitelseiten(pdf_datei, kaps):
    doc = pymupdf.open(pdf_datei)
    seiten = {}
    for i, (titel, _) in enumerate(kaps):
        such = (f'{i}' if i else '') + titel
        for n in range(2, doc.page_count):  # nach Titelblatt und Inhalt
            text = doc[n].get_text().replace('\n', '')
            if text.lstrip().startswith(such) or text.replace(' ', '').startswith(such.replace(' ', '')):
                seiten[titel] = n + 1
                break
    n = doc.page_count
    doc.close()
    return seiten, n


ALLE = ['NASP', 'NASD'] if NAS else ['PI', 'LX', 'MAC', 'MS']
if NUR_PF is not None:
    NUR_PF = [x.upper() for x in NUR_PF]
    falsch = [x for x in NUR_PF if x not in ALLE]
    if falsch:
        raise SystemExit(f'Plattform {falsch} gibt es hier nicht, möglich: {",".join(ALLE)}' + ('' if NAS else ' (NAS mit Argument nas)'))
    ALLE = [x for x in ALLE if x in NUR_PF]
if LISTE:
    for pf in ALLE:
        print(f'{pf} – {I.PLATTFORMEN[pf]["titel"]}:')
        for n, (t, _) in enumerate(I.kapitel(pf)):
            print(f'  {n:2d}  {t}')
    raise SystemExit(0)

for pf in ALLE:
    titel = I.PLATTFORMEN[pf]['titel']
    name = f'backsAIde-{I.VERSION}-{ {"PI": "PI", "LX": "Lx", "MAC": "Mac", "MS": "MS", "NASP": "NAS-Proxy", "NASD": "NAS-Direkt"}[pf] }-{T["datei"]}' + ('-Auswahl' if NUR_KAP is not None else '')
    tmp = os.path.join(HIER, f'_{pf}_{SPRACHE}.html')
    pdf = os.path.join(AUS, name + '.pdf')
    seiten = {}
    for durchlauf in (1, 2):
        text, kaps = html(pf, seiten)
        bilder_pruefen(text, pf)
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(text)
        drucken(tmp, pdf, titel)
        seiten, anzahl = kapitelseiten(pdf, kaps)
    fehlt = [t for t, _ in kaps if t not in seiten]
    os.remove(tmp)
    print(f'{name}.pdf: {anzahl} Seiten' + (f', Kapitel ohne Seite: {fehlt}' if fehlt else ''))
