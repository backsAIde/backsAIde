# Lizenzen von Fremdsoftware

Stand 19.11.2026 (6.1: CodeMirror und Lezer dazu; 6.5: KaTeX mit Schriften, Mermaid mit seinen Paketen, pdf.js; 6.6: keine neue Fremdsoftware; 7.0: Prüfung der Verträglichkeit mit der AGPL; 8.1.0: Bausteine für E-Mail; 9.0.0: Schriften Source Sans 3 und Source Serif 4, Symbole von Lucide)

backsAIde selbst steht ab 7.0 unter der GNU Affero General Public License, Version 3 oder (nach Wahl) jeder späteren Version (AGPL-3.0-or-later, Datei `LICENSE.txt`, Urheberhinweis in `NOTICE`). Die Bausteine unten behalten ihre eigenen Lizenzen; ihre Urheber- und Lizenzhinweise müssen bei jeder Weitergabe erhalten bleiben.

## Verträglichkeit mit der AGPL-3.0 (Prüfung 19.11.2026)

Geprüft wurden alle Pakete, die in `package-lock.json` nicht als reine Entwicklungsabhängigkeit markiert sind (163 Pakete, Lizenzangabe aus der `package.json` jedes Pakets in `node_modules`, bei fehlender Angabe die Lizenzdatei), dazu die Android-Abhängigkeiten aus `packages/android` (Gradle-Dateien und `gradle/verification-metadata.xml`).

| Lizenz | Pakete | Mit AGPL-3.0 vereinbar |
| --- | --- | --- |
| MIT | 120 (davon khroma ohne Angabe in der `package.json`, Lizenzdatei MIT) | ja |
| ISC | 33 | ja |
| BSD-3-Clause | 6 (d3-array, d3-ease, d3-path, d3-sankey, d3-shape, rw) | ja |
| Apache-2.0 | 2 (pdfjs-dist, @chevrotain/types) | ja (mit GPLv3/AGPLv3 vereinbar, nicht mit GPLv2) |
| MPL-2.0 oder Apache-2.0 | 1 (dompurify; wir wählen Apache-2.0) | ja |
| Unlicense | 1 (robust-predicates) | ja |
| SIL OFL 1.1 | Schriften von KaTeX (im Paket katex); seit 9.0.0 Source Sans 3 und Source Serif 4 von Adobe | ja (Schriften, getrennt lizenziert) |
| ISC und MIT | seit 9.0.0 Symbole von Lucide (lucide-static, nur zum Bauen, die genutzten Symbole stecken in der Oberfläche) | ja |
| Apache-2.0 (Android) | androidx.webkit 1.12.1; beim Gradle-Bau zusätzlich dessen Abhängigkeiten androidx.annotation, annotation-experimental, core, collection, lifecycle, arch core-common, versionedparcelable | ja |

Ergebnis: **keine unverträgliche Lizenz.** Gefunden wurden weder proprietäre Lizenzen noch SSPL, BUSL, Commons Clause, CC-BY-NC oder GPL-2.0-only. Nicht im Programm und deshalb nicht bewertet: die 32 Typbeschreibungen `@types/*` (nur zum Bauen) und die Build- und Testwerkzeuge. `@napi-rs/canvas` (MIT) ist eine optionale Abhängigkeit von pdf.js für Node.js und wird nicht ausgeliefert. `@codemirror/streamparser` 6.0.0 (MIT, Copyright (C) 2018-2021 by Marijn Haverbeke and others) gehört zu CodeMirror und gilt wie dort beschrieben. acme.sh (GPL-3.0) wird nur unverändert und getrennt im Installer mitgeliefert (bloße Zusammenstellung im Sinne von AGPL Abschnitt 5). Die vom Pi-Installer geladenen Programme Google Chrome und Claude Code sind proprietär, werden aber nicht mit backsAIde weitergegeben, sondern auf Wunsch vom Anbieter geladen; sie berühren die AGPL von backsAIde nicht.

## Preact

In der Oberfläche enthalten (Server-Datei und Android-App). Lizenz: MIT.

```
The MIT License (MIT)

Copyright (c) 2015-present Jason Miller

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## qrcode-generator

In der Oberfläche enthalten (Server-Datei und Android-App), erzeugt die QR-Codes für die Authenticator-App und zum Verbinden eines Handys. Lizenz: MIT.

```
QR Code Generator for JavaScript
Copyright (c) 2009 Kazuhiko Arase
URL: http://www.d-project.com/
Licensed under the MIT license: http://www.opensource.org/licenses/mit-license.php

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

Hinweis: „QR Code“ ist eine eingetragene Marke der DENSO WAVE INCORPORATED. backsAIde steht in keiner Verbindung zu ihr.

### fflate

Im Server enthalten, liest ZIP-Dateien beim Import aus anderen Notiz-Programmen und schreibt seit 6.8 die ZIP-Pakete der Exporte (Ordner, Tresor, Umzug) und komprimiert Excel-Dateien. Lizenz: MIT. Die Word- und Excel-Dateien selbst (DOCX, XLSX), ENEX, ENML und der kleine ZIP-Schreiber der Seite sind eigener Code (`packages/core/src/export/`), nach den öffentlichen Spezifikationen geschrieben, ohne weitere Abhängigkeit.

```
MIT License

Copyright (c) 2026 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Hinweis: Obsidian, Logseq, Joplin, Notion, Evernote, Google Keep, Bear und weitere genannte Programme sind Marken ihrer Inhaber. Sie werden nur beschreibend genannt (Dateiformate, die backsAIde lesen kann). backsAIde steht in keiner Verbindung zu den genannten Anbietern.

## Knopf-Gestaltung von Uiverse.io (seit 7.4.2)

Die Gestaltung der Knöpfe (Pillenform, Farbverlauf, der beim Darüberfahren weiterläuft, weicher Schatten) beruht auf
„plastic-quail-42“ von Yaya12085 auf Uiverse.io, angepasst an die Farben von backsAIde (Violett und Indigo statt Pink
und Orange), kleiner und mit kleinerem Schatten. Seit 9.0.0 nur noch im Agenten-Cockpit enthalten (nur CSS); die Oberfläche hat eigene, schlichte Knöpfe ohne Farbverlauf. Lizenz:
MIT, der Lizenztext steht oben bei Preact.

From Uiverse.io by Yaya12085 - https://uiverse.io/Yaya12085/plastic-quail-42
MIT License, Copyright (c) https://uiverse.io/satyamchaudharydev/great-seahorse-44, Yaya12085 (Yaya Mohamed)

## CodeMirror 6 und Lezer (seit 6.1)

In der Oberfläche enthalten (Server-Datei und Android-App), als nachgeladener Teil für den Editor und die Leseansicht. Alle Pakete: Lizenz MIT, Copyright Marijn Haverbeke und weitere. Feste Versionen:
@codemirror/state 6.7.6, @codemirror/view 6.43.15, @codemirror/language 6.13.1, @codemirror/commands 6.11.1, @codemirror/lang-markdown 6.5.2, @codemirror/autocomplete 6.20.4, @codemirror/search 6.7.2, @codemirror/lang-html 6.4.12, @codemirror/lang-css 6.3.1, @codemirror/lang-javascript 6.2.5, @codemirror/lint 6.9.8 (die letzten vier zieht lang-markdown mit), @lezer/markdown 1.8.1, @lezer/highlight 1.2.5, @lezer/common 1.5.5, @lezer/lr 1.4.12, @lezer/html 1.3.13, @lezer/css 1.3.9, @lezer/javascript 1.5.6, style-mod 4.1.5, w3c-keyname 2.2.8, crelt 1.0.7, @marijn/find-cluster-break 1.0.4.
Die Live-Vorschau ist selbst geschrieben; es wurde kein Code anderer Projekte übernommen (insbesondere nichts aus GPL-Projekten wie Zettlr).

```
MIT License

Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Yjs und ws (seit 6.2)

Für das gemeinsame Schreiben in Echtzeit. In der Oberfläche (nachgeladener Editor-Teil) und im Server enthalten. Alle Pakete: Lizenz MIT. Feste Versionen, je genau eine Kopie im Paketbaum (npm overrides):
yjs 13.6.33, y-protocols 1.0.7, lib0 0.2.120, isomorphic.js 0.2.5 (Copyright Kevin Jahns), y-codemirror.next 0.3.6 (Copyright 2024 Kevin Jahns), ws 8.23.0 (nur Server; Copyright 2011 Einar Otto Stangvik, 2013 Arnout Kazemier und Mitwirkende, 2016 Luigi Pinca und Mitwirkende). Geprüft am 18.11.2026 an den mitgelieferten LICENSE-Dateien; keine GPL, keine weiteren Abhängigkeiten. Nur zur Entwicklung: @types/ws 8.18.2 (MIT).

```
The MIT License (MIT)

Copyright (c) 2019-2024 Kevin Jahns <kevin.jahns@protonmail.com>.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

```
Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>
Copyright (c) 2013 Arnout Kazemier and contributors
Copyright (c) 2016 Luigi Pinca and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## androidx.webkit (Android-App, seit 6.3)

In der Android-App enthalten (nicht im Server und nicht in der Weboberfläche): androidx.webkit 1.12.1 (Android Jetpack, Copyright The Android Open Source Project), für den Nachrichtenkanal zwischen Oberfläche und App (`WebViewCompat.addWebMessageListener`). Unverändert übernommen, Prüfsumme der Datei `webkit-1.12.1.aar` (SHA-256) `18a0a51ad129e0c8563f031d46c8a7e61169f56ae84e562a0d75686941262111`. Lizenz: Apache License 2.0; der folgende Text ist der, der der Bibliothek beiliegt (`META-INF/androidx/webkit/webkit/LICENSE.txt`). Eine NOTICE-Datei liegt nicht bei. Nur zum Bauen, nicht in der App: das Android Gradle Plugin 9.4.1 und Gradle 9.8.1 (beide Apache-2.0).

```
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS
```

## Schriften Source Sans 3 und Source Serif 4 (seit 9.0.0)

Schrift der Oberfläche (Source Sans 3, Version 3.052R) und Schrift für Überschriften und Notizen (Source Serif 4,
Version 4.005R), von Adobe. Mitgeliefert werden die offiziellen variablen WOFF2-Dateien aus den Veröffentlichungen von
Adobe auf GitHub (adobe-fonts/source-sans, adobe-fonts/source-serif), **unverändert** (keine Teilmenge, keine
Umwandlung, kein neuer Name): `SourceSans3VF-Upright.ttf.woff2`, `SourceSans3VF-Italic.ttf.woff2`,
`SourceSerif4Variable-Roman.ttf.woff2`, `SourceSerif4Variable-Italic.ttf.woff2`. Sie liegen im Quelltext unter
`packages/ui/assets/fonts/`, jede Familie mit ihrer Lizenzdatei `LICENSE.md`, und werden vom eigenen Server unter
`/fonts/` ausgeliefert (dort auch die Lizenzdateien); kein Abruf bei Google oder einem anderen Dienst.

Copyright 2010 - 2022 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. All Rights Reserved. Source is a
trademark of Adobe in the United States and/or other countries. (Source Sans 3)

Copyright 2014 - 2023 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. All Rights Reserved. Source is a
trademark of Adobe in the United States and/or other countries. (Source Serif 4)

```
This Font Software is licensed under the SIL Open Font License, Version 1.1.

This license is copied below, and is also available with a FAQ at: http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## Symbole von Lucide (seit 9.0.0)

Die Symbole der Oberfläche stammen aus Lucide (https://lucide.dev), Paket `lucide-static` 1.88.0. Nur die genutzten
Symbole werden in die Oberfläche gebündelt (Datei `packages/ui/src/icons.tsx`), ihre Zeichnung unverändert; Strichstärke
und Größe setzt die Oberfläche. Einige Symbole (darunter calendar, check, chevron-down, chevron-right, clock,
external-link, info, italic, link, lock, plus, power, search, terminal, trash, x) stammen aus Feather und stehen
zusätzlich unter der MIT-Lizenz unten. Lizenztext unverändert aus dem Paket:

```
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## KaTeX, Mermaid und pdf.js (seit 6.5)

In der Oberfläche enthalten (Server-Datei und Android-App), jeweils als eigener Teil, der erst bei Bedarf geladen wird:
KaTeX 0.16.47 für Formeln (MIT, Copyright (c) 2013-2020 Khan Academy and other contributors), Mermaid 11.17.2 für
Diagramme (MIT, Copyright (c) 2014-2022 Knut Sveidqvist) und pdf.js 6.5.438 (`pdfjs-dist`) für den PDF-Betrachter
(Apache License 2.0, Copyright Mozilla Foundation; Lizenztext siehe androidx.webkit oben, eine NOTICE-Datei liegt nicht
bei). Aus `pdf_viewer.css` von pdf.js sind die Regeln der Textebene unverändert übernommen. Alle unverändert, als
gebündelte und verkleinerte Dateien. Die Graph-Ansicht ist eigener Code.

### Schriften von KaTeX (SIL Open Font License 1.1)

20 Schriftdateien `KaTeX_*.woff2`, unverändert, vom eigenen Server geladen. Copyright (c) 2009-2010, Design Science, Inc.
(<www.mathjax.org>); Copyright (c) 2014-2018 Khan Academy (<www.khanacademy.org>). This Font Software is licensed under
the SIL Open Font License, Version 1.1.

```
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide development of collaborative font projects, to
support the font creation efforts of academic and linguistic communities, and to provide a free and open framework in
which fonts may be shared and improved in partnership with others.

The OFL allows the licensed fonts to be used, studied, modified and redistributed freely as long as they are not sold
by themselves. The fonts, including any derivative works, can be bundled, embedded, redistributed and/or sold with any
software provided that any reserved names are not used by derivative works. The fonts and derivatives, however, cannot
be released under any other type of license. The requirement for fonts to remain under this license does not apply to
any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright Holder(s) under this license and clearly marked as
such. This may include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the copyright statement(s).

"Original Version" refers to the collection of Font Software components as distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting, or substituting -- in part or in whole -- any
of the components of the Original Version, by changing formats or by porting the Font Software to a new environment.

"Author" refers to any designer, engineer, programmer, technical writer or other person who contributed to the Font
Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software, to use, study, copy,
merge, embed, modify, redistribute, and sell modified and unmodified copies of the Font Software, subject to the
following conditions:

1) Neither the Font Software nor any of its individual components, in Original or Modified Versions, may be sold by
itself.

2) Original or Modified Versions of the Font Software may be bundled, redistributed and/or sold with any software,
provided that each copy contains the above copyright notice and this license. These can be included either as
stand-alone text files, human-readable headers or in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font Name(s) unless explicit written permission is
granted by the corresponding Copyright Holder. This restriction only applies to the primary font name as presented to
the users.

4) The name(s) of the Copyright Holder(s) and the Author(s) of the Font Software shall not be used to promote, endorse
or advertise any Modified Version, except to acknowledge the contribution(s) of the Copyright Holder(s) and the
Author(s) or with their explicit written permission.

5) The Font Software, modified or unmodified, in part or in whole, must be distributed entirely under this license, and
must not be distributed under any other license. The requirement for fonts to remain under this license does not apply
to any document created using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
ANY WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF COPYRIGHT, PATENT, TRADEMARK,
OR OTHER RIGHT. IN NO EVENT SHALL THE COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, INCLUDING
ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM OTHER DEALINGS IN THE FONT
SOFTWARE.
```

### Pakete, die Mermaid, KaTeX und pdf.js mitbringen

Alle mit der Oberfläche ausgeliefert (soweit Mermaid sie für eine Diagrammart lädt). Lizenz und Rechteinhaber laut
Paket. Für MIT gilt der Text bei Preact oben, für Apache-2.0 der bei androidx.webkit, für ISC und BSD-3-Clause die Texte
darunter. Nicht ausgeliefert: die Typbeschreibungen `@types/*` (32 Pakete, nur für den Bau).

- @antfu/install-pkg@2.1.0 (MIT): Copyright (c) 2021 Anthony Fu <https://github.com/antfu>
- @braintree/sanitize-url@7.1.2 (MIT): Copyright (c) 2017 Braintree
- @chevrotain/types@11.1.2 (Apache-2.0): Copyright (c) Shahar Soel und Beitragende (Chevrotain)
- @iconify/types@2.0.0 (MIT): Copyright (c) 2021 - 2022 Vjacheslav Trushkin / Iconify OÜ
- @iconify/utils@3.1.7 (MIT): Copyright (c) 2021-PRESENT Vjacheslav Trushkin
- @mermaid-js/parser@1.2.1 (MIT): Copyright (c) 2023 Yokozuna59
- @upsetjs/venn.js@2.0.0 (MIT): Copyright (c) 2013 Ben Frederickson; Copyright (c) 2021 Samuel Gratzl
- commander@7.2.0 (MIT): Copyright (c) 2011 TJ Holowaychuk <tj@vision-media.ca>
- commander@8.3.0 (MIT): Copyright (c) 2011 TJ Holowaychuk <tj@vision-media.ca>
- cose-base@1.0.3 (MIT): Copyright (c) 2019 - present, iVis@Bilkent.
- cose-base@2.2.0 (MIT): Copyright (c) 2019 - present, iVis@Bilkent.
- cytoscape-cose-bilkent@4.1.0 (MIT): Copyright (c) 2016-2018, The Cytoscape Consortium.
- cytoscape-fcose@2.2.0 (MIT): Copyright (c) 2018 - present, iVis-at-Bilkent.
- cytoscape@3.35.0 (MIT): Copyright (c) 2016-2026, The Cytoscape Consortium.
- d3-array@2.12.1 (BSD-3-Clause): Copyright 2010-2020 Mike Bostock
- d3-array@3.2.5 (ISC): Copyright 2010-2026 Mike Bostock
- d3-axis@3.0.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-brush@3.0.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-chord@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-color@3.1.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-contour@4.0.3 (ISC): Copyright 2012-2026 Mike Bostock
- d3-delaunay@6.0.6 (ISC): Copyright 2018-2026 Observable, Inc.; Copyright 2021 Mapbox
- d3-dispatch@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-drag@3.0.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-dsv@3.0.2 (ISC): Copyright 2013-2026 Mike Bostock
- d3-ease@3.0.2 (BSD-3-Clause): Copyright 2010-2026 Mike Bostock; Copyright 2001 Robert Penner
- d3-fetch@3.0.2 (ISC): Copyright 2016-2026 Mike Bostock
- d3-force@3.0.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-format@3.1.3 (ISC): Copyright 2010-2026 Mike Bostock
- d3-geo@3.1.2 (ISC): Copyright 2010-2026 Mike Bostock; Copyright 2008-2012 Charles Karney
- d3-hierarchy@3.1.3 (ISC): Copyright 2010-2026 Mike Bostock
- d3-interpolate@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-path@1.0.9 (BSD-3-Clause): Copyright 2015-2016 Mike Bostock
- d3-path@3.1.1 (ISC): Copyright 2015-2026 Mike Bostock
- d3-polygon@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-quadtree@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-random@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-sankey@0.12.3 (BSD-3-Clause): Copyright 2015, Mike Bostock
- d3-scale-chromatic@3.1.1 (ISC): Copyright 2010-2026 Mike Bostock; Copyright 2002 Cynthia Brewer, Mark Harrower, and The Pennsylvania State University
- d3-scale@4.0.3 (ISC): Copyright 2010-2026 Mike Bostock
- d3-selection@3.0.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-shape@1.3.7 (BSD-3-Clause): Copyright 2010-2015 Mike Bostock
- d3-shape@3.2.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-time-format@4.1.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-time@3.1.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3-timer@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-transition@3.0.2 (ISC): Copyright 2010-2026 Mike Bostock
- d3-zoom@3.0.1 (ISC): Copyright 2010-2026 Mike Bostock
- d3@7.9.2 (ISC): Copyright 2010-2026 Mike Bostock
- dagre-d3-es@7.0.14 (MIT): Copyright (c) 2022-2024 Thibaut Lassalle, David Newell, Alois Klink, Sidharth Vinod and dagre-es contributors
- dayjs@1.11.23 (MIT): Copyright (c) 2018-present, iamkun
- delaunator@5.1.0 (ISC): Copyright (c) 2026, Mapbox
- dompurify@3.4.18 (MPL-2.0 OR Apache-2.0, gewählt: Apache-2.0): Copyright Dr.-Ing. Mario Heiderich, Cure53
- es-toolkit@1.53.2 (MIT): Copyright (c) 2024 Viva Republica, Inc.
- fastdom@1.0.12 (MIT): Autor: Wilson Page
- hachure-fill@0.5.2 (MIT): Copyright (c) 2023 Preet Shihn
- iconv-lite@0.6.3 (MIT): Copyright (c) 2011 Alexander Shtuchkin
- import-meta-resolve@4.2.0 (MIT): Copyright (c) Titus Wormer <mailto:tituswormer@gmail.com>; Copyright Node.js contributors. All rights reserved.
- internmap@1.0.1 (ISC): Copyright 2021 Mike Bostock
- internmap@2.0.3 (ISC): Copyright 2021 Mike Bostock
- katex@0.16.47 (MIT): Copyright (c) 2013-2020 Khan Academy and other contributors
- khroma@2.1.0 (MIT (Lizenzdatei)): Copyright (c) 2019-present Fabio Spampinato, Andrew Maney
- layout-base@1.0.2 (MIT): Copyright (c) 2019 iVis@Bilkent
- layout-base@2.0.1 (MIT): Copyright (c) 2019 iVis@Bilkent
- lodash-es@4.18.1 (MIT): Copyright OpenJS Foundation and other contributors <https://openjsf.org/>
- marked@16.4.2 (MIT): Copyright (c) 2018+, MarkedJS (https://github.com/markedjs/); Copyright (c) 2011-2018, Christopher Jeffrey (https://github.com/chjj/)
- mermaid@11.17.2 (MIT): Copyright (c) 2014 - 2022 Knut Sveidqvist
- package-manager-detector@1.9.0 (MIT): Copyright (c) 2020-PRESENT Anthony Fu <https://github.com/antfu>
- path-data-parser@0.1.0 (MIT): Copyright (c) 2020 Preet Shihn
- pdfjs-dist@6.5.438 (Apache-2.0): Copyright Mozilla Foundation und Beitragende (PDF.js)
- points-on-curve@0.2.0 (MIT): Copyright (c) 2020 Preet Shihn
- points-on-path@0.2.1 (MIT): Copyright (c) 2020 Preet
- robust-predicates@3.0.3 (Unlicense): Autor: Vladimir Agafonkin
- roughjs@4.6.6 (MIT): Copyright (c) 2019 Preet Shihn
- rw@1.3.3 (BSD-3-Clause): Copyright (c) 2014-2016, Michael Bostock
- safer-buffer@2.1.2 (MIT): Copyright (c) 2018 Nikita Skovoroda <chalkerx@gmail.com>
- strictdom@1.0.1 (MIT): Autor: Wilson Page
- stylis@4.4.0 (MIT): Copyright (c) 2016-present Sultan Tarimo
- tinyexec@1.3.1 (MIT): Copyright (c) 2024 Tinylibs
- ts-dedent@2.3.0 (MIT): Copyright (c) 2018 Tamino Martinius
- uuid@14.0.3 (MIT): Copyright (c) 2010-2020 Robert Kieffer and other contributors

ISC License (für die mit ISC gekennzeichneten Pakete, Rechteinhaber wie in der Liste):

```
Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted,
provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

BSD 3-Clause License (für die mit BSD-3-Clause gekennzeichneten Pakete, Rechteinhaber wie in der Liste):

```
Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following
  disclaimer.

* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
  disclaimer in the documentation and/or other materials provided with the distribution.

* Neither the name of the author nor the names of contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

The Unlicense (robust-predicates): gemeinfrei gewidmet („This is free and unencumbered software released into the
public domain“), keine Bedingungen.

NOTICE von es-toolkit: „Parts of the test suite and compatibility layer in es-toolkit/compat are derived from Lodash
(https://github.com/lodash/lodash). Copyright OpenJS Foundation and other contributors; based on Underscore.js,
copyright Jeremy Ashkenas, DocumentCloud and Investigative Reporters & Editors“, Lizenz MIT.

## QuickJS und xterm.js (Erweiterungen, seit 6.9)

Für die Sandbox der Serverteile von Erweiterungen (im Server) und die Terminal-Ansicht der mitgelieferten Erweiterung
„Agenten-Werkbank“ (nur in deren Rahmen). Alle Pakete: Lizenz MIT. Feste Versionen:
quickjs-emscripten-core 0.32.0, @jitl/quickjs-singlefile-cjs-release-sync 0.32.0 (enthält QuickJS, als WebAssembly
übersetzt), @jitl/quickjs-ffi-types 0.32.0 (Copyright (c) 2019-2024 Jake Teton-Landis); QuickJS selbst
(Copyright (c) 2017-2021 Fabrice Bellard, Copyright (c) 2017-2021 Charlie Gordon); @xterm/xterm 6.0.0 (Copyright (c)
2017-2019 The xterm.js authors, 2014-2016 SourceLair Private Company, 2012-2013 Christopher Jeffrey) und
@xterm/addon-fit 0.11.0 (Copyright (c) 2019 The xterm.js authors). Geprüft am 19.11.2026 an den mitgelieferten
LICENSE-Dateien; keine GPL, AGPL, EPL oder SSPL.

Nicht mitgeliefert, nur optional: `node-pty` (MIT, Microsoft) kann der Admin selbst neben dem Server installieren, dann
nutzt das Terminal es; sonst `script` aus util-linux (Teil des Betriebssystems, nicht von uns geliefert).

**Rechner-Agent (seit 7.3, nur im Windows-Paket, seit 9.1.2 `backsAIde-Rechner-<Version>-Setup.exe`):** Dort ist `node-pty` 1.1.0
mitgeliefert, unverändert aus npm, nur die fertigen Windows-x64-Teile (Copyright (c) 2012-2015 Christopher Jeffrey,
(c) 2016 Daniel Imms, (c) 2018 - present Microsoft Corporation; Lizenz MIT, Text in `node_modules/node-pty/LICENSE` im
Paket). Darin enthalten: winpty (MIT, Copyright (c) 2011-2016 Ryan Prichard, Text in
`node_modules/node-pty/deps/winpty/LICENSE`) sowie ConPTY-Dateien (`conpty.dll`, `OpenConsole.exe`) von Microsoft, die
node-pty unter seiner MIT-Lizenz mitliefert. Geprüft am 22.11.2026 an den LICENSE-Dateien des Pakets; keine GPL, AGPL,
EPL oder SSPL. Offen: eine eigene Lizenzdatei für die ConPTY-Dateien liegt dem npm-Paket nicht bei.

**Seit 9.1.2 ist das Paket ein Installer, gebaut mit Inno Setup 7** (Copyright (C) 1997-2026 Jordan Russell,
Portions Copyright (C) 2000-2026 Martijn Laan; https://jrsoftware.org). Die Inno-Setup-Lizenz erlaubt die Nutzung für
jeden Zweck, auch kommerziell, wenn die Urheberhinweise und Webadressen im Installer erhalten bleiben (das tut der
unveränderte Installer von selbst). Eine bezahlte Lizenz erbittet der Hersteller nur von Firmen und Selbstständigen mit
mehr als 5.000 US-Dollar Jahresumsatz aus der Arbeit; backsAIde hat keine Einnahmen. Inno Setup wird nur zum Bauen
benutzt, im Installer steckt sein Installationsteil. Geprüft am 10.12.2026 an `license.txt` und der Seite zu
kommerziellen Lizenzen. Das Symbol `backsAIde Rechner.exe` ist eigener Code unter der AGPL und nutzt nur Bibliotheken
von Windows (.NET Framework), die nicht mitgeliefert werden.

**Seit 7.4 liegt im selben Paket Node.js v24.20.0** (`node/node.exe`, unverändert aus dem offiziellen Archiv
`node-v24.20.0-win-x64.zip` von nodejs.org, SHA-256 im Bauskript festgehalten). Lizenz: MIT (Copyright Node.js
contributors, Joyent); `node.exe` enthält gebündelte Bausteine wie V8 (BSD-3-Clause), libuv (MIT), OpenSSL
(Apache-2.0), ICU (Unicode-Lizenz) und zlib (zlib-Lizenz). Der vollständige Text mit allen Drittlizenzen liegt im Paket
unter `node/LICENSE`. Node.js wird getrennt neben backsAIde ausgeliefert (bloße Zusammenstellung). Geprüft am
22.11.2026 am Paketinhalt.

**Farbwerte (seit 7.4):** Die Grau- und Akzenttöne der Oberfläche sind an Radix Colors angelehnt (WorkOS, Lizenz MIT,
github.com/radix-ui/colors). Übernommen wurden nur einzelne Farbwerte, kein Code; die Nennung ist eine freiwillige
Quellenangabe.

```
The MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

**Eigene Erweiterungen (6.9), Reinraum:** Die Erweiterungen „Aufgaben“ (im Stil des Tasks-Plugins) und „Tabellen
bearbeiten“ (im Stil von Advanced Tables) sind eigener Code nach der öffentlichen Beschreibung dieser Plugins bzw. der
Tabellen-Spezifikation von GitHub Flavored Markdown; kein Quelltext dieser Plugins wurde angesehen oder übernommen. Die
Abfragesprache der Aufgaben-Codeblöcke ist eine eigene (deutsche) Syntax, nicht die des Tasks-Plugins. Wortzahl und
Fußnoten-Ansicht sind eigene kleine Funktionen.



## Agentic OS (Farben des simulierten Agenten auf Probe-Servern, seit 9.1.13)

Der simulierte Agent, den Testpersonen auf einem Probe-Server sehen (`packages/ui/src/workspace/ProbeAgent.tsx`), hat
die Optik „Agentic OS“: Übernommen sind nur die Farbwerte des dunklen Themas aus
`styles.css` von **Agentic OS (Claude-Chat)** von Sebastian Kauffmann (https://github.com/sebaskauf/agentic-os),
Fassung `0.7.3-claude.1`, Lizenz **MIT** (in `packages/ui/src/workspace.css` beim Block `.probe-agent`). Programmcode,
Texte, Symbole und Kursmaterial wurden nicht übernommen; der Agent ist eigener Code und eine Simulation ohne KI. Der Name
„Agentic OS“ steht nur beschreibend da. Danke an Sebastian Kauffmann, der die Oberfläche für den Probe-Server
überlassen hat.

```
MIT License

Copyright (c) 2026 Sebastian Kauffmann

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## E-Mail: ImapFlow, Nodemailer, Mailparser, sanitize-html (seit 8.1.0)

In der Server-Datei enthalten (gebündelt), nur im Server, nicht in der Oberfläche oder der Android-App. Sie holen und
senden Mails über IMAP und SMTP, zerlegen Mails und entschärfen deren HTML. Lizenz und Rechteinhaber laut Paket (Prüfung
25.11.2026, alle Pakete, die diese vier mitbringen). Für MIT gilt der Text bei Preact oben, für ISC und BSD-3-Clause die
Texte weiter oben, für BSD-2-Clause und MIT-0 die Texte darunter. Alle Lizenzen sind mit der AGPL-3.0 vereinbar.

- @pinojs/redact@0.4.0 (MIT): Copyright (c) 2025 pinojs contributors
- @selderee/plugin-htmlparser2@0.12.0 (MIT): Copyright (c) 2021-2026 KillyMXI <killy@mxii.eu.org>
- @zone-eu/mailsplit@5.4.31 (MIT): Copyright (c) Andris Reinman (Lizenz nach Wahl MIT oder EUPL-1.2; wir wählen MIT)
- atomic-sleep@1.0.0 (MIT): Copyright (c) 2020 David Mark Clements
- deepmerge-ts@8.0.2 (BSD-3-Clause): Copyright (c) 2021, Rebecca Stevens
- dom-serializer@2.0.0 (MIT): Copyright (c) 2014 The cheeriojs contributors
- dom-serializer@3.1.1 (MIT): Copyright (c) 2022 The Cheerio contributors
- domelementtype@2.3.0 (BSD-2-Clause): Copyright (c) Felix Böhm
- domelementtype@3.0.0 (BSD-2-Clause): Copyright (c) Felix Böhm
- domhandler@5.0.3 (BSD-2-Clause): Copyright (c) Felix Böhm
- domhandler@6.0.1 (BSD-2-Clause): Copyright (c) Felix Böhm
- domutils@3.2.2 (BSD-2-Clause): Copyright (c) Felix Böhm
- domutils@4.0.2 (BSD-2-Clause): Copyright (c) Felix Böhm
- encoding-japanese@2.5.0 (MIT): Copyright (c) 2012-present polygonplanet
- entities@4.5.0 (BSD-2-Clause): Copyright (c) Felix Böhm
- entities@7.0.1 (BSD-2-Clause): Copyright (c) Felix Böhm
- entities@8.1.0 (BSD-2-Clause): Copyright (c) Felix Böhm
- escape-string-regexp@4.0.0 (MIT): Copyright (c) Sindre Sorhus <sindresorhus@gmail.com>
- he@1.2.0 (MIT): Copyright Mathias Bynens
- html-to-text@10.0.1 (MIT): Portions Copyright (c) 2012-2019 werk85 <malte@werk85.de>
- htmlparser2@10.1.0 (MIT): Copyright 2010, 2011, Chris Winberry <chris@winberry.net>. All rights reserved.
- htmlparser2@12.0.0 (MIT): Copyright 2010, 2011, Chris Winberry <chris@winberry.net>. All rights reserved.
- iconv-lite@0.7.3 (MIT): Copyright (c) 2011 Alexander Shtuchkin
- imapflow@2.12.2 (MIT): Copyright (c) 2020-2024 Postal Systems OÜ
- ip-address@10.7.6 (MIT): Copyright (C) 2011 by Beau Gunderson
- is-plain-object@5.1.0 (MIT): Copyright (c) 2014-2017, Jon Schlinkert.
- launder@1.7.2 (MIT): Copyright (c) 2021 Apostrophe Technologies, Inc.
- libbase64@1.4.1 (MIT): Copyright (c) 2014-2017 Andris Reinman
- libmime@5.6.5 (MIT): Copyright (c) 2014-2016 Andris Reinman
- libqp@3.0.2 (MIT): Copyright (c) 2014-2022 Andris Reinman
- linkify-it@6.1.0 (MIT): Copyright (c) 2015 Vitaly Puzrin.
- mailparser@3.15.0 (MIT): Copyright (c) 2020 - 2025 Andris Reinman
- nanoid@3.3.20 (MIT): Copyright 2017 Andrey Sitnik <andrey@sitnik.ru>
- nodemailer@10.6.1 (MIT-0): Copyright (c) 2011-2023 Andris Reinman
- on-exit-leak-free@2.1.2 (MIT): Copyright (c) 2021 Matteo Collina
- parse-srcset@1.0.2 (MIT): Copyright (c) 2014 Alex Bell
- picocolors@1.1.1 (ISC): Copyright (c) 2021-2024 Oleksii Raspopov, Kostiantyn Denysov, Anton Verinov
- pino-abstract-transport@3.0.0 (MIT): Copyright (c) 2021 pino
- pino-std-serializers@7.1.0 (MIT): Copyright Mateo Collina, David Mark Clements, James Sumners
- pino@10.3.1 (MIT): Copyright (c) 2016-2025 Matteo Collina, David Mark Clements and the Pino contributors listed at <https://github.com/pinojs/pino#the-team> and in the README file.
- postcss@8.5.33 (MIT): Copyright 2013 Andrey Sitnik <andrey@sitnik.es>
- process-warning@5.1.1 (MIT): Copyright (c) 2020-present The Fastify team <https://github.com/fastify/fastify#team>
- punycode.js@2.3.1 (MIT): Copyright Mathias Bynens
- quick-format-unescaped@4.0.4 (MIT): Copyright (c) 2016-2019 David Mark Clements
- real-require@0.2.0 (MIT): Copyright (c) 2021 Paolo Insogna and the real-require contributors
- real-require@1.0.0 (MIT): Copyright (c) 2021 Paolo Insogna and the real-require contributors
- safe-stable-stringify@2.5.0 (MIT): Copyright (c) Ruben Bridgewater
- sanitize-html@2.18.2 (MIT): Copyright (c) 2013, 2014, 2015 P'unk Avenue LLC
- selderee@0.12.0 (MIT): Copyright (c) 2021-2026 KillyMXI <killy@mxii.eu.org>
- smart-buffer@4.2.0 (MIT): Copyright (c) 2013-2017 Josh Glazebrook
- socks@2.8.11 (MIT): Copyright (c) 2013 Josh Glazebrook
- sonic-boom@4.2.1 (MIT): Copyright (c) 2017 Matteo Collina
- source-map-js@1.2.4 (BSD-3-Clause): Copyright (c) 2009-2011, Mozilla Foundation and contributors
- split2@4.2.0 (ISC): Copyright (c) 2014-2018, Matteo Collina <hello@matteocollina.com>
- thread-stream@4.2.1 (MIT): Copyright (c) 2021 Matteo Collina
- tlds@1.261.0 (MIT): Copyright (c) 2013 Stephen Mathieson and 2020 Richie Bendall
- uc.micro@3.0.0 (MIT): Copyright Mathias Bynens

### BSD-2-Clause (domelementtype, domhandler, domutils, entities)

```
Copyright (c) Felix Böhm
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
following conditions are met:

Redistributions of source code must retain the above copyright notice, this list of conditions and the following
disclaimer.

Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
disclaimer in the documentation and/or other materials provided with the distribution.

THIS IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING,
BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO
EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.
```

### MIT-0 (Nodemailer)

```
Copyright (c) 2011-2023 Andris Reinman

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## acme.sh (im Pi- und im Linux-Installer mitgeliefert)

Im Raspberry-Pi-Installer und im Linux-Installer (backsAIde-<Version>-Lx) enthalten als unverändertes Quellarchiv `acme.sh-3.1.6.tar.gz` (Prüfsumme SHA-256 `0d3f9000ac44a6331314742a88c475f79134e24fc991997883652adc59efc486`). Es holt und erneuert das HTTPS-Zertifikat (Let's Encrypt) und wird auf dem Pi nach `/opt/backsaide-acme` entpackt. Es ist ein eigenständiges Programm und nicht Teil des backsAIde-Codes; backsAIde ruft es nur auf.

Lizenz: GNU General Public License, Version 3 (GPL-3.0). Der vollständige Lizenztext liegt im Archiv (`LICENSE.md`) und auf dem Pi unter `/opt/backsaide-acme/LICENSE.md`. Der vollständige Quelltext ist das mitgelieferte Archiv selbst; Projektseite: https://github.com/acmesh-official/acme.sh. Für acme.sh gelten allein die Bedingungen der GPL-3.0, auch das Recht, es zu verändern und weiterzugeben. Die Lizenz von backsAIde berührt das nicht.

## Nicht mitgeliefert, aber vom Installer geladen

Der BacksAIde-Installer lädt beim ersten Start des Raspberry Pi folgende Programme von deren Anbietern und installiert sie auf deinem Pi. Sie gehören nicht zu backsAIde, für sie gelten die Lizenzen der Anbieter:

- **Raspberry Pi OS Lite und Debian-Pakete** (zum Beispiel Node.js, xrdp, tmux): überwiegend freie Lizenzen (GPL, MIT und weitere), siehe /usr/share/doc auf dem Pi.
- **Google Chrome** (proprietär, Nutzungsbedingungen von Google), ersatzweise Chromium (BSD).
- **Claude Code** und, nur auf Wunsch, **Claude Desktop** (proprietär, Anthropic): du meldest dich selbst an; es gelten die Bedingungen von Anthropic.
- **Kistengeist-Grundsystem** (Einrichtung und Oberfläche des Pi): Rechteinhaber Timo Kaepplinger, kostenlose Nutzung.

Marken: Raspberry Pi (Raspberry Pi Ltd), Claude (Anthropic, PBC), Google Chrome (Google LLC), Debian (SPI), Let's Encrypt (ISRG), Node.js (OpenJS Foundation), Microsoft, Windows und IIS (Microsoft Corporation), Apple und macOS (Apple Inc.), nginx (F5, Inc.), Apache (Apache Software Foundation), Caddy (ZeroSSL/Stack Holdings), Traefik (Traefik Labs), Docker (Docker, Inc.), Nginx Proxy Manager, SWAG (LinuxServer.io), Cloudflare (Cloudflare, Inc.) die E-Mail-Anbieter AOL, GMX, WEB.DE, mail.de, T-Online, Gmail, iCloud, Yahoo, Posteo und mailbox.org sowie die NAS-Systeme Synology, QNAP, UGREEN, Asustor, TerraMaster, TrueNAS, Unraid, OpenMediaVault und Portainer (Marken ihrer jeweiligen Inhaber). Sie werden nur beschreibend genannt; backsAIde steht in keiner Verbindung zu diesen Anbietern.

## Nicht enthalten

- **Node.js** (ab Version 20) wird auf dem Pi vom Installer aus Debian installiert. Die Installer für Linux, Mac und Windows-Server laden, wenn es fehlt oder zu alt ist, die offizielle Fassung 22 von nodejs.org und prüfen deren Prüfsumme (SHA-256). Im NAS-Paket lädt das NAS das offizielle Docker-Abbild `node:22-bookworm-slim` selbst von Docker Hub; das Abbild und seine Bestandteile werden von uns nicht mitgeliefert oder weitergegeben. Lizenz: MIT, siehe https://github.com/nodejs/node/blob/main/LICENSE.
- **HTTPS-Zertifikat auf Mac und Windows-Server:** Der Server holt es mit eigenem Code (ACME-Protokoll, RFC 8555) bei Let's Encrypt; es wird keine Fremdsoftware dafür mitgeliefert oder geladen.
- **Android-Systembibliotheken** (WebView) gehören zum Betriebssystem und werden nicht mitgeliefert.
- **Build-Werkzeuge** (esbuild, TypeScript, ESLint und weitere) dienen nur zum Bauen und stecken nicht im Programm.
- **Test-Werkzeuge** (seit 6.1): Playwright 1.65.1 (Apache-2.0) für die Browser-Tests und happy-dom 21.0.4 (MIT) für die Komponententests. Sie stecken nicht im Programm.

Der übrige Code von backsAIde ist selbst geschrieben. Seit 6.6 gehört dazu auch das Formatieren und Lesen von Datumsangaben im Moment.js-Format (Vorlagen, Tagesnotizen): eigener Code nach der öffentlichen Beschreibung der Formatzeichen, ohne Code von Moment.js; Moment.js (MIT) ist nicht enthalten. Ebenso die Auswertung der Vorlagen-Syntax von Obsidian, Templater und QuickAdd (eigener Interpreter, kein Code dieser Plugins).

**Herkunftsprüfung und Neuschrieb (6.8):** Eine Herkunftsprüfung (19.11.2026) fand in `packages/core/src/datefmt.ts` Teile, die Moment.js (MIT) fast wörtlich folgten: die regulären Ausdrücke der Formatzeichen, den Ausdruck für ISO-Dauern und die Wochenberechnung. Sie wurden in 6.8 ohne Blick in den Quelltext von Moment.js neu geschrieben: ein eigener Zerleger der Formatzeichen (ein Durchlauf von links, längstes Zeichen aus der Tabelle der Dokumentation), die Wochen nach ISO 8601 und der üblichen Regel „erster Wochentag, Mindestzahl der Januartage in Woche 1“ (CLDR), ein eigener Leser für ISO-8601-Dauern. Geprüft wird nur das Verhalten (Ausgaben wie in der Dokumentation), nicht der Code. Damit stimmt der Satz „ohne Code von Moment.js“ wieder. Ebenfalls neu geschrieben: der Vergleich von Überschriften in Links (`links.ts`, nach dem dokumentierten Verhalten von Obsidian) und sechs Formelbeispiele der Tests, die aus der Obsidian-Hilfe übernommen waren.

**Pinnwand (6.8):** Das eigene Format `.pinnwand` und die Ansicht sind eigener Code. Für Import und Export von Obsidians `.canvas`-Dateien dient nur die öffentliche Spezifikation JSON Canvas 1.0 (jsoncanvas.org, MIT) als Beschreibung; Code von Obsidian oder von Plugins ist nicht enthalten. Die Testdateien unter `packages/core/test/fixtures/canvas/` sind echte `.canvas`-Dateien aus MIT-lizenzierten Projekten; Herkunft, Urheber und MIT-Text stehen in `packages/core/test/fixtures/canvas/SOURCES.md`. Sie dienen nur den Tests und stecken nicht im Programm.

**Kommandozentrale (7.6):** Die Übersicht im Agenten-Cockpit (Zählkacheln, Skills nach Bereich, Tagesaufgaben, Briefings, Projekte) und der Skill „council“ sind eigener Code und eigener Text. Als Vorlage für die Auswahl der Funktionen diente die Funktionsliste des Obsidian-Plugins „Agentic OS“ von Sebastian Kauffmann (MIT, https://github.com/sebaskauf/agentic-os); aus dem Plugin wurde für die Kommandozentrale weder Code noch Text, Gestaltung, Name oder Kursmaterial übernommen. Danke an Sebastian Kauffmann für die Anregung. Die Idee, eine Entscheidung von mehreren Rollen prüfen zu lassen, geht auf Andrej Karpathys „LLM Council“ zurück; Ideen als solche sind nicht geschützt, der Text des Skills ist eigen.
