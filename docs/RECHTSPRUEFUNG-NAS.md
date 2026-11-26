# Rechtsprüfung NAS-Paket (backsAIde-4.0.0-NAS.zip), Stand 11.11.2026

Ergebnis: **GRÜN für das Paket als Vorabversion.** Die offenen Punkte aus der Prüfung 4.0 (Preise, Widerruf, Lizenztext, CRA, Produkthaftung) gelten unverändert weiter. Keine Rechtsberatung.

## Gegenstand
- Neues Paket für NAS mit Docker: zwei Compose-Dateien, Startprogramm `nas-start.cjs`, unverändertes, signiertes Programm 4.0.0, Anleitungen DE/EN.
- Kein eigenes Container-Abbild. Das NAS lädt `node:22-bookworm-slim` selbst von Docker Hub.

## Befunde
1. **Lizenzen Dritter (grün).** Wir geben kein Container-Abbild weiter, also auch keine GPL-Teile von Debian (z. B. Coreutils, glibc). Die Pflichten zur Quelltext-Bereitstellung entstehen dadurch bei uns nicht. Node.js steht unter MIT und wird nicht mitgeliefert. `LIZENZEN.md` nennt das jetzt ausdrücklich.
2. **Let's Encrypt (grün, Text ergänzt).** Bei Weg B gibt es keinen Installer, der nach der Zustimmung fragt. Die Anleitung sagt jetzt vor dem Eintragen der Domain, dass damit den Bedingungen von Let's Encrypt zugestimmt wird, nennt den Link und weist auf die öffentlichen Zertifikatsprotokolle hin.
3. **Datenschutz (grün, Text ergänzt).** Neu: Docker Hub (Docker, Inc., USA) sieht beim Laden des Abbilds die IP-Adresse des NAS; bei Weg B Let's Encrypt. Steht jetzt in `DATENSCHUTZ.md`. Weitere Datenflüsse entstehen nicht; der Server sendet von sich aus nichts an den Rechteinhaber. Hinweis: Die im Programm 4.0.0 eingebettete Fassung von `DATENSCHUTZ.md` und `LIZENZEN.md` enthält den NAS-Absatz noch nicht; die Dateien im Paket sind aktuell. Mit dem nächsten Programm-Build (`npm run build:ui`) gleicht sich das an.
4. **Marken (grün, ergänzt).** Synology, QNAP, UGREEN, Asustor, TerraMaster, TrueNAS, Unraid, OpenMediaVault, Portainer und Docker werden nur beschreibend genannt. Sammelhinweis in beiden Anleitungen und in `LIZENZEN.md`. Inhaberangaben der NAS-Marken nicht einzeln geprüft, deshalb „ihrer jeweiligen Inhaber“.
5. **Werbeaussagen (grün).** Die Anleitung sagt offen, dass sie auf einem PC bzw. Testserver geprüft ist, nicht auf jedem NAS-Modell. ARM wurde nur nachgebildet (QEMU) geprüft. Die Webseite nennt NAS nur als „Demnächst, auf ausgewählten Modellen“ ohne Herstellernamen. Erst nach Tests auf echter Hardware konkrete Modelle bewerben.
6. **Eingriff in Dateirechte (grün, offengelegt).** Das Startprogramm übergibt die Ordner `programm` und `daten` an den Benutzer 1000 und sperrt `daten`. Das steht in der Anleitung vor dem Start, mit Begründung und Hinweis zum Löschen.

## Nicht geprüft
- Nutzungsbedingungen von Docker Hub (betreffen den Nutzer, der das Abbild lädt).
- Bedingungen der NAS-Hersteller für Container und Reverse-Proxy.
