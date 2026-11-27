<# : BacksAIde-Installer (Windows) – Batch-Teil, danach folgt PowerShell
@echo off
setlocal
title BacksAIde-Installer
set "BSA_SELF=%~f0"
rem Adminrechte (zum Schreiben der Speicherkarte nötig) – sonst neu mit UAC-Abfrage starten.
fltmc >nul 2>&1
if errorlevel 1 (
    powershell -NoProfile -Command "try { Start-Process -FilePath $env:BSA_SELF -Verb RunAs -ErrorAction Stop } catch { exit 1 }"
    if errorlevel 1 (
        echo Ohne Administratorrechte kann die Speicherkarte nicht beschrieben werden.
        pause
    )
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:BSA_SELF); Invoke-Expression $s"
set "rc=%errorlevel%"
echo.
if not defined BSA_NONINTERACTIVE pause
exit /b %rc%
#>
# ---------------------------------------------------------------------------------------------
# BacksAIde-Installer @@VERSION@@ für Windows 10/11 (ENTWURF der Hinweise, noch nicht anwaltlich geprüft)
#
# Macht aus einer Speicherkarte (oder einem USB-Stick) einen Raspberry Pi mit BacksAIde (Notizen-Server):
# 1. zeigt die Hinweise (Datenschutz, Lizenzen) und verlangt deine Bestätigung,
# 2. lädt das offizielle Raspberry Pi OS Lite (64-bit) und prüft die SHA256-Prüfsumme,
# 3. installiert bei Bedarf den offiziellen Raspberry Pi Imager (Signatur von Raspberry Pi Ltd wird geprüft),
# 4. schreibt das System auf die Karte und legt die Ersteinrichtung an: beim ersten Start richtet sich der Pi
#    selbst ein (Notizen-Server, Internet-Adresse bei ipv64.net, HTTPS-Zertifikat, Chrome, Terminal, Claude optional).
#
# Raspberry Pi is a trademark of Raspberry Pi Ltd. Claude is a trademark of Anthropic, PBC. Google Chrome is a
# trademark of Google LLC. BacksAIde ist ein unabhängiges Projekt und nicht mit diesen Unternehmen verbunden.
#
# Ohne Rückfragen (Tests), Umgebungsvariablen:
#   BSA_NONINTERACTIVE=1  BSA_ACCEPT=JA  BSA_DISK=<Datenträgernummer>  BSA_CONFIRM=JA  BSA_DOMAIN=<name.ipv64.net>
#   BSA_TOKEN=<ipv64-Update-Token der Domain>  BSA_API_KEY=<ipv64-API-Key des Kontos>  BSA_CLAUDE_DESKTOP=yes|no  BSA_DEBMATIC=yes|no  BSA_WIREGUARD=yes|no  [BSA_WIFI_SSID=… BSA_WIFI_PASS=…]  [BSA_SSH_KEY=<öffentlicher Schlüssel>]
#   BSA_PI4=JA  (Bestätigung: Raspberry Pi 4)  BSA_KEY_CONFIRM=JA  (Schlüssel notiert)  [BSA_KEY_DIR=<Ordner für die Schlüsseldatei>]  [BSA_ACCESS_KEY=<43 Zeichen, nur Tests>]
#   BSA_ALLOW_ANY_DISK=1  auch andere Datenträgertypen (z. B. virtuelle Laufwerke im Test)
# Testbetrieb (nur Entwicklung): BSA_TEST_OUT=<ordner> schreibt nur die Ersteinrichtungsdateien.
#   BSA_RELEASE_BASE=<Adresse>  (nur nicht-interaktiv) andere Quelle für kg-src.tgz, manifest.json, backsaide-server.cjs;
#   zusammen mit BSA_TEST_OUT wird auch das Paket geladen, geprüft und nach <ordner>\backsaide-offline gelegt.
# ---------------------------------------------------------------------------------------------
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# Wird beim Bau dieses Installers auf genau diese Version festgelegt.
$Version = '@@VERSION@@'
$ReleaseBase = 'https://github.com/backsAIde/backsAIde/releases/download/@@TAG@@'
$BaseSha = '@@KG_SHA256@@'
$FirstbootB64 = '@@FIRSTBOOT_B64@@'
$OsLatestUrl = 'https://downloads.raspberrypi.com/raspios_lite_arm64_latest'
$ImagerUrl = 'https://downloads.raspberrypi.org/imager/imager_latest.exe'
$ImagerMin = [version]'2.0.11'
$Ipv64Domains = @('ipv64.net', 'ipv64.de', 'any64.de', 'api64.de', 'dns64.de', 'dyndns64.de', 'dynipv6.de', 'eth64.de', 'home64.de', 'iot64.de', 'lan64.de', 'nas64.de', 'root64.de', 'route64.de', 'srv64.de', 'tcp64.de', 'udp64.de', 'vpn64.de', 'wan64.de')
$Work = Join-Path $env:LOCALAPPDATA 'BacksAIde'
$TestOut = $env:BSA_TEST_OUT
$auto = $env:BSA_NONINTERACTIVE -eq '1'

# Console selection mode ("QuickEdit") pauses a running program as soon as the window is clicked: switch it off, otherwise the
# installer looks frozen. Interactive runs only; failing here is harmless.
if (-not $auto) {
    try {
        Add-Type -Namespace Bsa -Name Con -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetStdHandle(int n); [DllImport("kernel32.dll")] public static extern bool GetConsoleMode(System.IntPtr h, out uint m); [DllImport("kernel32.dll")] public static extern bool SetConsoleMode(System.IntPtr h, uint m);'
        $h = [Bsa.Con]::GetStdHandle(-10); $m = 0
        if ([Bsa.Con]::GetConsoleMode($h, [ref]$m)) { [void][Bsa.Con]::SetConsoleMode($h, (($m -bor 0x80) -band (-bnot 0x40))) }
    } catch { }
}

function Say($t) { Write-Host "==> $t" -ForegroundColor Green }
function Warn($t) { Write-Host "    $t" -ForegroundColor Yellow }
function Fail($t) { Write-Host "Fehler: $t" -ForegroundColor Red; exit 1 }

# Text als UTF-8 ohne BOM und mit LF schreiben (sonst ignoriert cloud-init die Datei stillschweigend).
function Write-Unix($path, $text) {
    [IO.File]::WriteAllText($path, ($text -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding($false)))
}

# YAML-Zeichenkette in doppelten Anführungszeichen.
function Q($s) { '"' + ($s -replace '\\', '\\' -replace '"', '\"') + '"' }

function New-RandomText($alphabet, $length) {
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $n = $alphabet.Length
    $limit = 256 - (256 % $n)
    $out = ''
    $bytes = New-Object byte[] 64
    while ($out.Length -lt $length) {
        $rng.GetBytes($bytes)
        foreach ($b in $bytes) {
            if ($b -lt $limit) { $out += $alphabet[$b % $n] }
            if ($out.Length -eq $length) { break }
        }
    }
    return $out
}

function Test-Domain($d) {
    if ($d -notmatch '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' -or $d.Length -gt 253) { return $false }
    $parts = $d.Split('.')
    if ($parts.Count -lt 3) { return $false }
    return ($Ipv64Domains -contains ($parts[1..($parts.Count - 1)] -join '.'))
}

# Prueft den API-Key gegen ipv64 (Bearer) und ob die Adresse im Konto liegt. Gibt eine Fehlermeldung oder $null zurueck.
function Test-Ipv64ApiKey($apiKey, $domain) {
    try {
        $cfg = Join-Path $Work 'curl-ipv64.cfg'
        Set-Content -LiteralPath $cfg -Value ('header = "Authorization: Bearer ' + $apiKey + '"') -Encoding ASCII
        $out = & curl.exe --ssl-revoke-best-effort -sS -m 25 -K $cfg -w "`n%{http_code}" 'https://ipv64.net/api?get_domains' 2>$null
        Remove-Item -LiteralPath $cfg -Force -ErrorAction SilentlyContinue
        $lines = @($out)
        $code = "$($lines[-1])".Trim()
        $body = ($lines[0..($lines.Count - 2)] -join "`n")
        if ($code -eq '401' -or $code -eq '403') { return 'ipv64 hat den API-Key abgelehnt. Nimm bitte den API-Key deines Kontos (nicht den Update-Token der Domain).' }
        if ($code -ne '200') { return $null }
        if ($body -notmatch [regex]::Escape($domain)) { return "WARN:Die Adresse $domain wurde in der Domainliste dieses ipv64-Kontos nicht gefunden. Pruefe, ob sie dort angelegt ist." }
        return $null
    } catch { return $null }
}

# Zugangsschluessel fuer den ersten Start: 32 zufaellige Bytes als base64url (43 Zeichen), genau das Format des Servers.
function New-AccessKey {
    $b = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($b)
    return [Convert]::ToBase64String($b).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function New-UserData($domain, $token, $apiKey, $piPassword, $claudeDesktop, $sshKey, $accessKey, $debmatic, $wireguard) {
    $conf = @"
BSA_KG_URL=$ReleaseBase/kg-src.tgz
BSA_KG_SHA256=$BaseSha
BSA_BASE_URL=$ReleaseBase
BSA_EXPECTED_VERSION=$Version
BSA_DOMAIN=$domain
BSA_HOME=$(if ($homeOnly) { 'yes' } else { 'no' })
BSA_CLAUDE_DESKTOP=$claudeDesktop
BSA_DEBMATIC=$debmatic
BSA_WIREGUARD=$wireguard
"@
    $confB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($conf -replace "`r`n", "`n")))
    $ddnsB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('{"token": "' + $token + '"}' + "`n"))
    $apiB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('{"api_key": "' + $apiKey + '"}' + "`n"))
    $accessB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($accessKey + "`n"))
    # Home network only: no ipv64 files at all.
    $ipv64Files = if ($domain) { "  - path: /etc/kistengeist/ddns.json`n    owner: root:root`n    permissions: '0600'`n    encoding: b64`n    content: $ddnsB64`n  - path: /etc/backsaide/ipv64-api.json`n    owner: root:root`n    permissions: '0600'`n    encoding: b64`n    content: $apiB64`n" } else { '' }
    $ssh = if ($sshKey) { "enable_ssh: true`n" } else { "enable_ssh: false`n" }
    $keys = if ($sshKey) { "  ssh_authorized_keys:`n    - $(Q $sshKey)`n" } else { '' }
    return @"
#cloud-config
hostname: backsaide
manage_etc_hosts: true
timezone: Europe/Berlin
keyboard:
  model: pc105
  layout: de
$($ssh)ssh_pwauth: false
user:
  name: claude
  shell: /bin/bash
  lock_passwd: false
  sudo: ALL=(ALL) ALL
  groups: [sudo, video, render, audio, input, plugdev, netdev]
$($keys)chpasswd:
  expire: false
  users:
    - name: claude
      password: $(Q $piPassword)
      type: text
write_files:
  - path: /etc/systemd/system/backsaide-firstboot.service
    owner: root:root
    permissions: '0644'
    content: |
      [Unit]
      Description=BacksAIde first start (installs everything, repeats after a failure)
      After=network-online.target
      Wants=network-online.target
      ConditionPathExists=!/etc/kistengeist/installed
      [Service]
      Type=simple
      ExecStart=/usr/local/sbin/backsaide-firstboot
      Restart=on-failure
      RestartSec=120
      [Install]
      WantedBy=multi-user.target
  - path: /etc/backsaide/install.conf
    owner: root:root
    permissions: '0600'
    encoding: b64
    content: $confB64
$($ipv64Files)  - path: /etc/backsaide/erster-schluessel-vorgabe
    owner: root:root
    permissions: '0600'
    encoding: b64
    content: $accessB64
  - path: /usr/local/sbin/backsaide-firstboot
    owner: root:root
    permissions: '0755'
    encoding: b64
    content: $FirstbootB64
runcmd:
  - [ systemctl, daemon-reload ]
  - [ systemctl, enable, --now, --no-block, backsaide-firstboot.service ]
"@
}

function New-NetworkConfig($ssid, $pass, $country) {
    $auth = if ($pass) { "            password: $(Q $pass)" } else { "            auth:`n              key-management: none" }
    return @"
network:
  version: 2
  ethernets:
    eth0:
      dhcp4: true
      dhcp6: true
      optional: true
  wifis:
    wlan0:
      dhcp4: true
      dhcp6: true
      regulatory-domain: $(Q $country)
      optional: true
      access-points:
        $(Q $ssid):
$auth
"@
}

function Find-Imager {
    $keys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    $found = @()
    foreach ($e in (Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Raspberry Pi Imager*' })) {
        $dir = $e.InstallLocation
        if (-not $dir -and $e.DisplayIcon) { $dir = Split-Path ($e.DisplayIcon -replace '"', '' -replace ',\d+$', '') }
        $exe = if ($dir) { Join-Path $dir 'rpi-imager.exe' } else { $null }
        if ($exe -and (Test-Path $exe)) {
            $v = [version]'0.0'
            foreach ($raw in @($e.DisplayVersion, (Get-Item $exe).VersionInfo.ProductVersion, (Get-Item $exe).VersionInfo.FileVersion)) {
                if ("$raw" -match '(\d+(\.\d+){1,3})') { try { $v = [version]$Matches[1]; break } catch { } }
            }
            $found += [pscustomobject]@{ Exe = $exe; Version = $v }
        }
    }
    return ($found | Sort-Object Version -Descending | Select-Object -First 1)
}

function Install-Imager {
    Say 'Raspberry Pi Imager wird installiert (offizielles, signiertes Programm von Raspberry Pi Ltd)'
    $setup = Join-Path $Work 'imager-setup.exe'
    & curl.exe --ssl-revoke-best-effort -fL --retry 3 -o $setup $ImagerUrl
    if ($LASTEXITCODE -ne 0) { Fail 'Raspberry Pi Imager konnte nicht geladen werden.' }
    $sig = Get-AuthenticodeSignature $setup
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '^CN="?Raspberry Pi (Ltd|Limited)\b') {
        Remove-Item $setup -Force
        Fail "Die Signatur des Imagers ist ungültig ($($sig.Status)). Abbruch."
    }
    Warn 'Fragt Windows gleich, ob Gerätesoftware von Raspberry Pi Ltd installiert werden soll: INSTALLIEREN klicken.'
    $p = Start-Process -FilePath $setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru
    if ($p.ExitCode -ne 0) { Fail "Installation des Imagers fehlgeschlagen (Code $($p.ExitCode))." }
}

# Zeigt den Zugangsschluessel einmal, bietet das Speichern als Datei an und verlangt eine Kontrolleingabe.
# Erst danach darf etwas auf die Karte geschrieben werden.
# Pi-Passwort: wählt der Nutzer selbst (für Remotedesktop/Wartung am Pi). Übliche Regeln, erlaubte Sonderzeichen so gewählt,
# dass sie in der Ersteinrichtung (YAML) und beim Tippen im Remotedesktop keine Probleme machen.
$PwSpecials = '!@#$%&*_+=.?-'
function Test-PiPassword($pw, $accessKey) {
    if ($pw.Length -lt 12) { return 'Mindestens 12 Zeichen.' }
    if ($pw.Length -gt 64) { return 'Höchstens 64 Zeichen.' }
    if ($pw -notmatch '^[A-Za-z0-9!@#$%&*_+=.?-]+$') { return "Erlaubt sind Buchstaben ohne Umlaute, Ziffern und diese Sonderzeichen: $PwSpecials (keine Leerzeichen)." }
    if ($pw -cnotmatch '[a-z]') { return 'Mindestens ein Kleinbuchstabe.' }
    if ($pw -cnotmatch '[A-Z]') { return 'Mindestens ein Großbuchstabe.' }
    if ($pw -notmatch '[0-9]') { return 'Mindestens eine Ziffer.' }
    if ($pw -notmatch '[!@#$%&*_+=.?-]') { return "Mindestens ein Sonderzeichen aus: $PwSpecials" }
    if ($pw -match '(.)\1\1') { return 'Kein Zeichen dreimal hintereinander.' }
    if ($pw -imatch 'passwor|backsaide|claude|raspberry|123456|qwert|abcdef') { return 'Zu leicht zu erraten (enthält ein gängiges Wort oder eine Zeichenfolge).' }
    if ($accessKey -and $pw -ceq $accessKey) { return 'Das darf nicht der Zugangsschlüssel sein.' }
    return $null
}
function Read-PiPassword($accessKey) {
    Write-Host ''
    Write-Host '  PASSWORT FÜR DEN PI (für Wartung per Remotedesktop, Benutzer "claude")' -ForegroundColor Cyan
    Write-Host '  Wähle ein eigenes Passwort. Regeln: mindestens 12 Zeichen, Groß- und Kleinbuchstaben, eine Ziffer und' -ForegroundColor Gray
    Write-Host "  ein Sonderzeichen aus $PwSpecials ; keine Umlaute, keine Leerzeichen. Es wird beim Tippen nicht angezeigt." -ForegroundColor Gray
    for ($i = 1; $i -le 5; $i++) {
        $a = Read-Secret '  Passwort'
        $why = Test-PiPassword $a $accessKey
        if ($why) { Warn $why; continue }
        $b = Read-Secret '  Passwort wiederholen'
        if ($a -cne $b) { Warn 'Die beiden Eingaben sind verschieden. Bitte noch einmal.'; continue }
        return $a
    }
    Fail 'Abgebrochen - kein gültiges Passwort gewählt. Es wurde nichts auf die Karte geschrieben.'
}

function Confirm-AccessKey($domain, $key, $piPassword) {
    Write-Host ''
    Write-Host '  DEIN ZUGANGSSCHLÜSSEL (wird nur jetzt angezeigt)' -ForegroundColor Cyan
    Write-Host ''
    Write-Host "     Adresse:    https://$domain" -ForegroundColor White
    Write-Host "     Schlüssel:  $key" -ForegroundColor White
    Write-Host ''
    Write-Host '  Der Schlüssel ist zugleich der Schlüssel zu deinen Notizen. Geht er verloren, sind die Notizen NICHT' -ForegroundColor Yellow
    Write-Host '  wiederherstellbar. Schreibe ihn jetzt auf Papier oder lege ihn in deinen Passwortmanager.' -ForegroundColor Yellow
    $desktop = [Environment]::GetFolderPath('Desktop')
    $dir = if ($auto) { "$env:BSA_KEY_DIR" } else { Read-Host "  Ordner für die Datei mit allen Zugangsdaten (Enter = Desktop: $desktop; Eingabe - = keine Datei)" }
    $dir = "$dir".Trim()
    if (-not $auto -and -not $dir) { $dir = $desktop }
    if ($dir -and $dir -ne '-') {
        if ($dir -match 'OneDrive|Dropbox|Google Drive') { Warn 'Dieser Ordner wird in eine Cloud gesichert. Datei wird dort NICHT gespeichert.' }
        elseif (-not (Test-Path -LiteralPath $dir -PathType Container)) { Warn 'Ordner nicht gefunden. Es wird keine Datei gespeichert.' }
        else {
            $f = Join-Path $dir 'BacksAIde-Zugangsdaten.txt'
            $lines = @(
                'BACKSAIDE - ALLE ZUGANGSDATEN',
                '',
                '1. BacksAIde (Notizen, Browser und App)',
                "   Adresse:    https://$domain",
                "   Schlüssel:  $key",
                '   Der Schlüssel ist zugleich der Schlüssel zu den Notizen. Geht er verloren, sind die Notizen NICHT wiederherstellbar.',
                '',
                '2. Der Pi selbst (nur für Wartung, nicht für BacksAIde nötig)',
                '   Remotedesktop auf:  backsaide.local (klappt das nicht: IP-Adresse aus der Geräteliste des Routers)',
                '   Benutzer:           claude',
                "   Passwort:           $piPassword",
                '',
                'Diese Datei ist nur für dich. Nicht in eine Cloud kopieren, nicht weitergeben, nach dem Sichern im Passwortmanager löschen.')
            [IO.File]::WriteAllText($f, ($lines -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding($true)))
            Write-Host "  Gespeichert: $f" -ForegroundColor Green
            Warn 'Die Datei enthält alle Passwörter. Bitte sicher aufbewahren und nicht in einer Cloud lassen.'
        }
    }
    if ($auto) {
        if ("$env:BSA_KEY_CONFIRM" -ne 'JA') { Fail 'Abgebrochen - Schlüssel nicht bestätigt. Es wurde nichts auf die Karte geschrieben.' }
        return
    }
    $tail = $key.Substring($key.Length - 3)
    for ($i = 1; $i -le 3; $i++) {
        $in = Read-Host '  Zur Kontrolle: Gib die LETZTEN 3 ZEICHEN des Schlüssels ein (so weißt du, dass du ihn aufgeschrieben hast)'
        if ($in.Trim() -ceq $tail) {
            # Der Schluessel soll nicht im Fenster stehen bleiben.
            Clear-Host
            Write-Host '  Schlüssel bestätigt. Der Bildschirm wurde gelöscht, damit der Schlüssel nicht im Fenster stehen bleibt.' -ForegroundColor Green
            return
        }
        Warn 'Das stimmt nicht. Bitte prüfe deine Notiz.'
    }
    Fail 'Abgebrochen - der Schlüssel wurde nicht bestätigt. Es wurde nichts auf die Karte geschrieben.'
}

# Paket 2.9: Grundsystem, Server und Prüfdatei dieser Version werden hier am PC geladen und geprüft und später auf die
# Karte gelegt. So braucht der Pi für sie kein GitHub. (Die Ed25519-Signatur des Servers prüft der Pi selbst.)
function Get-OfflinePackage {
    $base = if ($auto -and $env:BSA_RELEASE_BASE) { $env:BSA_RELEASE_BASE.TrimEnd('/') } else { $ReleaseBase }
    $dir = Join-Path $Work 'offline'
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    foreach ($f in @('kg-src.tgz', 'manifest.json', 'backsaide-server.cjs')) {
        & curl.exe --ssl-revoke-best-effort -fsSL --retry 3 -o (Join-Path $dir $f) "$base/$f"
        if ($LASTEXITCODE -ne 0) { Fail "Die Datei $f dieser Version konnte nicht geladen werden (GitHub erreichbar?). Bitte später erneut versuchen oder eine neuere Version des Installers laden." }
    }
    $kg = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $dir 'kg-src.tgz')).Hash.ToLower()
    if ($kg -ne $BaseSha) { Remove-Item -LiteralPath $dir -Recurse -Force; Fail 'Prüfsumme des Grundsystems stimmt nicht – Dateien verworfen.' }
    try { $m = Get-Content -LiteralPath (Join-Path $dir 'manifest.json') -Raw | ConvertFrom-Json } catch { Fail 'Die Prüfdatei des Servers (manifest.json) ist unlesbar.' }
    if ("$($m.version)" -ne $Version) { Fail "Die Prüfdatei gehört zu Version $($m.version), dieser Installer ist für $Version." }
    $srv = Join-Path $dir 'backsaide-server.cjs'
    $srvHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $srv).Hash.ToLower()
    if ((Get-Item -LiteralPath $srv).Length -ne [int64]$m.size -or $srvHash -ne "$($m.sha256)") {
        Remove-Item -LiteralPath $dir -Recurse -Force
        Fail 'Größe oder Prüfsumme des Servers stimmt nicht zur Prüfdatei – Dateien verworfen.'
    }
    return $dir
}

# Legt das Paket nach <Ziel>\backsaide-offline und vergleicht jede Datei mit dem Original.
function Copy-OfflinePackage($src, $targetRoot) {
    $files = @('kg-src.tgz', 'manifest.json', 'backsaide-server.cjs')
    $need = 0
    foreach ($f in $files) { $need += (Get-Item -LiteralPath (Join-Path $src $f)).Length }
    $free = (New-Object IO.DriveInfo($targetRoot.Substring(0, 1))).AvailableFreeSpace
    if ($free -lt ($need + 5MB)) { Fail 'Auf der Boot-Partition der Karte ist zu wenig Platz für die Programmdateien.' }
    $dst = Join-Path $targetRoot 'backsaide-offline'
    try {
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        foreach ($f in $files) { Copy-Item -LiteralPath (Join-Path $src $f) -Destination (Join-Path $dst $f) -Force }
        try { Write-VolumeCache -DriveLetter $targetRoot.Substring(0, 1) -ErrorAction Stop } catch { }
    } catch { Fail 'Die Programmdateien konnten nicht auf die Karte geschrieben werden (Karte schreibgeschützt oder voll?). Die Karte ist unvollständig, bitte neu beschreiben.' }
    foreach ($f in $files) {
        $a = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $src $f)).Hash
        $b = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $dst $f)).Hash
        if ($a -ne $b) { Fail "Die Datei $f wurde auf der Karte nicht korrekt abgelegt. Bitte die Karte neu beschreiben." }
    }
}

# Sucht die Boot-Partition (Name bootfs) der frisch beschriebenen Karte und gibt ihr Wurzelverzeichnis zurück.
function Find-BootRoot($diskNumber) {
    for ($i = 0; $i -lt 40; $i++) {
        try { Update-Disk -Number $diskNumber -ErrorAction SilentlyContinue } catch { }
        $part = Get-Partition -DiskNumber $diskNumber -PartitionNumber 1 -ErrorAction SilentlyContinue
        if ($part -and -not $part.DriveLetter) {
            try { Add-PartitionAccessPath -DiskNumber $diskNumber -PartitionNumber 1 -AssignDriveLetter -ErrorAction Stop } catch { }
            $part = Get-Partition -DiskNumber $diskNumber -PartitionNumber 1 -ErrorAction SilentlyContinue
        }
        if ($part -and $part.DriveLetter) {
            $vol = Get-Volume -DriveLetter $part.DriveLetter -ErrorAction SilentlyContinue
            $root = "$($part.DriveLetter):\"
            if ($vol -and $vol.FileSystemLabel -eq 'bootfs' -and (Test-Path -LiteralPath (Join-Path $root 'cmdline.txt'))) { return $root }
        }
        Start-Sleep -Seconds 3
    }
    return $null
}

function Read-Secret($prompt) {
    $sec = Read-Host $prompt -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    $text = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    return $text
}

# ---------------------------------------------------------------------------------------------
Clear-Host
Write-Host ''
Write-Host "  BacksAIde-Installer $Version" -ForegroundColor Cyan
Write-Host '  Macht aus einer Speicherkarte (oder einem USB-Stick) einen BacksAIde-Server NUR für den Raspberry Pi 4.' -ForegroundColor Yellow
Write-Host '  Andere Modelle (Pi 3, Pi 5, Zero, Pi 400) sind nicht unterstützt und nicht getestet.'
Write-Host '  Dauer: ca. 10 Minuten am PC, danach ca. 30-60 Minuten am Pi (mit einer schnellen Speicherkarte eher weniger, ein USB-Stick ist langsamer) (Internet nötig, der Pi startet am Ende neu).'
Write-Host ''
New-Item -ItemType Directory -Force -Path $Work | Out-Null
# Reste eines hart abgebrochenen Laufs (enthalten Token, Schluessel und Passwort) entfernen.
Remove-Item (Join-Path $Work 'user-data'), (Join-Path $Work 'network-config'), (Join-Path $Work 'imager.log') -Force -ErrorAction SilentlyContinue

# --- 0. Hinweise bestätigen -----------------------------------------------------------------------
$notice = @'
HINWEISE VOR DER INSTALLATION (Entwurf, noch nicht anwaltlich geprüft)

NUR FÜR DEN RASPBERRY PI 4: Dieser Installer ist ausschließlich für den Raspberry Pi 4 gebaut und getestet.
Auf anderen Modellen (Pi 3, Pi 5, Pi Zero, Pi 400) oder anderen Computern ist er nicht unterstützt und nicht getestet,
es kann sein, dass nichts oder etwas Falsches läuft. Die Karte wird beim Schreiben komplett überschrieben.

Was passiert: Der Pi richtet sich beim ersten Start selbst ein. Er lädt dazu Programme aus dem Internet:
Raspberry Pi OS und Debian-Pakete (Raspberry Pi Ltd, Debian), Google Chrome (Google), Claude Code und, wenn du es
wählst, Claude Desktop (Anthropic) und das Zertifikatsprogramm acme.sh (GPLv3, Quelltext im Projekt auf GitHub).
Den BacksAIde-Server und das Grundsystem lädt dieser Installer jetzt auf deinem PC (von GitHub) und legt sie mit auf die Karte.
Für jedes dieser Programme gelten die Bedingungen des jeweiligen Anbieters. Claude meldest du selbst an.

Daten, die dabei an Dritte gehen:
 - Nur wenn du "auch unterwegs" wählst: ipv64.net erhält deinen Update-Token und die öffentliche IP-Adresse des Pi, damit deine Adresse erreichbar bleibt, und deinen API-Key, um die Prüfeinträge für das HTTPS-Zertifikat anzulegen.
 - Nur dann stellt Let's Encrypt das HTTPS-Zertifikat aus; deine Adresse wird dabei in öffentlichen Zertifikatsprotokollen sichtbar.
   Bei "nur zu Hause" stellt der Pi sein Zertifikat selbst aus, dafür geht nichts an ipv64 oder Let's Encrypt.
 - GitHub sieht die IP-Adresse deines PCs, wenn dieser Installer die Programmdateien lädt, und später die des Pi nur, wenn du
   in BacksAIde auf "Nach Update suchen" drückst. Updates sind signiert und werden nur nach erfolgreicher Prüfung installiert.
   Die Dateien auf der Karte sind der Stand dieses Installers; der Pi prüft ihre Signatur und löscht sie nach der Einrichtung.
 - Die Notizen selbst bleiben verschlüsselt auf deinem Pi. Der Rechteinhaber der Software hat keinen Zugriff darauf.

Wichtig: Dieser Installer erzeugt den ersten Zugangsschlüssel auf deinem PC und zeigt ihn dir einmal an. Er wird nicht an
den Rechteinhaber oder Dritte gesendet. Bis zum ersten Start des Pi liegt er auf der Speicherkarte (der Pi löscht ihn dann;
auf Flash-Speicher bleiben technisch Spuren möglich, nur wer die Karte besitzt, kommt daran). Der Schlüssel ist zugleich der
Schlüssel zu deinen Notizen. Geht er verloren, sind die Notizen NICHT wiederherstellbar. Sichere ihn selbst, am besten auf
Papier. Sicherungen der Daten (z. B. auf einen USB-Stick) liegen in deiner Verantwortung.

backsAIde ist freie Software: Copyright (C) 2026 Timo Kaepplinger (Hagenbach), Lizenz GNU Affero General
Public License, Version 3 oder später (AGPL-3.0-or-later), kostenlos für alle. Lizenz und
Datenschutzerklärung liegen bei (Quellcode: https://github.com/backsAIde/backsAIde). Die Lizenz nimmst du nur
zur Kenntnis; für die Nutzung musst du ihr nicht zustimmen. Die Software wird ohne Gewährleistung überlassen,
soweit gesetzlich zulässig; die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an
Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz bleibt unberührt.
Kein Support-Versprechen, Updates freiwillig, ohne Zusage. Keine Telemetrie.
'@
Write-Host $notice -ForegroundColor Gray
Write-Host ''
$ack = if ($auto) { "$env:BSA_ACCEPT" } else { Read-Host '  Hast du die Hinweise gelesen und bist mit den Datenflüssen an Dritte einverstanden? Zum Fortfahren JA eingeben' }
if ($ack.Trim() -ne 'JA') { Fail 'Abgebrochen - ohne dein JA zu den Datenflüssen wird nichts installiert.' }
$pi4 = if ($auto) { "$env:BSA_PI4" } else { Read-Host '  Hast du einen Raspberry Pi 4? Zum Fortfahren JA eingeben' }
if ($pi4.Trim() -ne 'JA') { Fail 'Abgebrochen - dieser Installer ist nur für den Raspberry Pi 4. Es wurde nichts verändert.' }

# --- 1. Eingaben ---------------------------------------------------------------------------------
Write-Host ''
Write-Host '  Wo willst du BacksAIde nutzen?' -ForegroundColor Cyan
Write-Host '   1. Nur zu Hause im eigenen WLAN (am einfachsten: kein Konto, keine Einstellung am Router).'
Write-Host '      Unterwegs schreibt die Handy-App weiter und gleicht zu Hause ab. Claude geht dann nur am PC.'
Write-Host '   2. Auch unterwegs und mit Claude auf dem Handy (kostenloses ipv64-Konto und Portfreigabe am Router noetig).'
$modeAnswer = if ($auto) { if ("$env:BSA_DOMAIN".Trim()) { '2' } else { '1' } } else { Read-Host '  Auswahl [1]' }
$homeOnly = ($modeAnswer.Trim() -ne '2')
$domain = ''; $token = ''; $apiKey = ''
if (-not $homeOnly) {
Write-Host ''
Write-Host '  Deine Internet-Adresse bei ipv64.net (kostenlos): Lege dort zuerst ein Konto und eine Adresse an,' -ForegroundColor Cyan
Write-Host '  z. B. meinpi.ipv64.net. Du brauchst aus dem ipv64-Konto zwei verschiedene Schluessel:'
Write-Host '   1. den Update-Token der Domain (meldet die IP-Adresse deines Pi)'
Write-Host '   2. den API-Key deines Kontos (legt nur die Pruefeintraege fuers HTTPS-Zertifikat an)'
$domain = if ($auto) { "$env:BSA_DOMAIN" } else { Read-Host '  Deine Adresse (z. B. meinpi.ipv64.net)' }
$domain = $domain.Trim().ToLower()
if (-not (Test-Domain $domain)) { Fail 'Die Adresse muss vollständig sein und auf eine ipv64-Domain enden, z. B. meinpi.ipv64.net.' }
$token = if ($auto) { "$env:BSA_TOKEN" } else { Read-Secret '  ipv64-Token (die Eingabe bleibt unsichtbar)' }
$token = $token.Trim()
if ($token -match '[:/?=&]') { Fail 'Bitte nur den Token einfuegen, nicht die ganze Update-Adresse. Der Token ist der schluesselartige Teil darin.' }
if ($token -notmatch '^[A-Za-z0-9_.-]{8,200}$') { Fail 'Der Token hat nicht das erwartete Format.' }
$apiKey = if ($auto) { "$env:BSA_API_KEY" } else { Read-Secret '  ipv64-API-Key des Kontos (die Eingabe bleibt unsichtbar)' }
$apiKey = $apiKey.Trim()
if ($apiKey -match '[:/?=&]') { Fail 'Bitte nur den API-Key einfuegen, nicht eine ganze Adresse.' }
if ($apiKey -notmatch '^[A-Za-z0-9_.-]{8,200}$') { Fail 'Der API-Key hat nicht das erwartete Format.' }
if ($apiKey -eq $token) { Write-Host '  Hinweis: Update-Token und API-Key sind gleich. Meist sind das zwei verschiedene Schluessel.' -ForegroundColor Yellow }
if (-not $TestOut) {
    Write-Host '  Pruefe den API-Key bei ipv64 ...'
    $apiProblem = Test-Ipv64ApiKey $apiKey $domain
    if ($apiProblem -like 'WARN:*') { Write-Host ('  Hinweis: ' + $apiProblem.Substring(5)) -ForegroundColor Yellow }
    elseif ($apiProblem) { Fail $apiProblem }
    else { Write-Host '  API-Key ist gueltig.' -ForegroundColor Green }
}
}
# What the owner types into the browser: the Pi's own name at home, the ipv64 address otherwise.
$address = if ($homeOnly) { 'backsaide.local' } else { $domain }
$claudeAnswer = if ($auto) { if ("$env:BSA_CLAUDE_DESKTOP" -eq 'yes') { 'j' } else { 'n' } } else { Read-Host '  Claude Desktop zusätzlich installieren? (j/N; Claude Code im Terminal ist immer dabei, du meldest dich selbst an)' }
$claudeDesktop = if ($claudeAnswer.Trim().ToLower() -in @('j', 'ja', 'y', 'yes')) { 'yes' } else { 'no' }
# Homematic-Zentrale (debmatic): nur sinnvoll mit aufgestecktem Funkmodul HM-MOD-RPI-PCB auf einem Pi 4/5.
$debmaticAnswer = if ($auto) { if ("$env:BSA_DEBMATIC" -eq 'yes') { 'j' } else { 'n' } } else { Read-Host '  Homematic-Zentrale (debmatic) mitinstallieren? Nur mit aufgestecktem Funkmodul HM-MOD-RPI-PCB auf einem Pi 4/5 (j/N)' }
$debmatic = if ($debmaticAnswer.Trim().ToLower() -in @('j', 'ja', 'y', 'yes')) { 'yes' } else { 'no' }
# WireGuard-VPN: Zugang ins Heimnetz von unterwegs; am Router muss UDP 51820 auf den Pi zeigen.
$wireguardAnswer = if ($auto) { if ("$env:BSA_WIREGUARD" -eq 'yes') { 'j' } else { 'n' } } else { Read-Host '  WireGuard-VPN für den Zugang von unterwegs einrichten? (j/N; am Router UDP 51820 auf den Pi freigeben)' }
$wireguard = if ($wireguardAnswer.Trim().ToLower() -in @('j', 'ja', 'y', 'yes')) { 'yes' } else { 'no' }
$sshKey = "$env:BSA_SSH_KEY".Trim()

$ud = Join-Path $Work 'user-data'
# Nur Tests (nicht-interaktiv) duerfen den Schluessel vorgeben; sonst immer frisch und zufaellig.
$accessKey = if ($auto -and $env:BSA_ACCESS_KEY) { $env:BSA_ACCESS_KEY.Trim() } else { New-AccessKey }
if ($accessKey -notmatch '^[A-Za-z0-9_-]{43}$') { Fail 'Der Zugangsschlüssel hat nicht das erwartete Format.' }
# Pi-Passwort: der Nutzer wählt es selbst. Nur Tests (nicht-interaktiv) dürfen es vorgeben, sonst wird ein zufälliges erzeugt.
$piPassword = if ($auto) { if ($env:BSA_PI_PASSWORD) { $env:BSA_PI_PASSWORD } else { (New-RandomText 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' 16) } } else { Read-PiPassword $accessKey }
if ($auto -and $env:BSA_PI_PASSWORD) { $why = Test-PiPassword $piPassword $accessKey; if ($why) { Fail "Testpasswort ungültig: $why" } }

if ($TestOut) {
    New-Item -ItemType Directory -Force -Path $TestOut | Out-Null
    Confirm-AccessKey $address $accessKey $piPassword
    Write-Unix (Join-Path $TestOut 'user-data') (New-UserData $domain $token $apiKey $piPassword $claudeDesktop $sshKey $accessKey $debmatic $wireguard)
    if ($env:BSA_WIFI_SSID) { Write-Unix (Join-Path $TestOut 'network-config') (New-NetworkConfig $env:BSA_WIFI_SSID $env:BSA_WIFI_PASS 'DE') }
    # Nur wenn eine Testquelle angegeben ist: Programmdateien laden, prüfen und wie auf der Boot-Partition ablegen.
    if ($env:BSA_RELEASE_BASE) { Copy-OfflinePackage (Get-OfflinePackage) $TestOut; Remove-Item -LiteralPath (Join-Path $Work 'offline') -Recurse -Force -ErrorAction SilentlyContinue }
    Say "Testbetrieb: Dateien in $TestOut"
    exit 0
}

# --- 2. Raspberry Pi Imager --------------------------------------------------------------------
$imager = Find-Imager
if (-not $imager -or $imager.Version -lt $ImagerMin) {
    Install-Imager
    $imager = Find-Imager
    if (-not $imager -or $imager.Version -lt $ImagerMin) { Fail "Raspberry Pi Imager $ImagerMin oder neuer wurde nicht gefunden." }
}
Say "Raspberry Pi Imager $($imager.Version)"

# --- 3. Prüfen, dass die Dateien dieser Version erreichbar sind -----------------------------------
Say 'Lade und prüfe die Programmdateien dieser Version (kommen später mit auf die Karte)'
$offlineDir = Get-OfflinePackage
Say 'Programmdateien geprüft'

# --- 4. Raspberry Pi OS Lite laden und prüfen ----------------------------------------------------
Say 'Neueste Version von Raspberry Pi OS Lite (64-bit) ermitteln'
$url = (& curl.exe --ssl-revoke-best-effort -sSLI -o NUL -w '%{url_effective}' $OsLatestUrl)
if ($LASTEXITCODE -ne 0 -or $url -notmatch '^https://downloads\.raspberrypi\.com/.+\.img\.xz$') {
    Fail 'Download-Adresse von Raspberry Pi OS nicht gefunden (Internet?).'
}
$name = Split-Path $url -Leaf
$img = Join-Path $Work $name
$expected = ((& curl.exe --ssl-revoke-best-effort -fsSL "$url.sha256") -split '\s+')[0].ToLower()
if ($expected -notmatch '^[0-9a-f]{64}$') { Fail 'Prüfsumme von Raspberry Pi OS nicht erhältlich.' }
$have = if (Test-Path $img) { (Get-FileHash -Algorithm SHA256 $img).Hash.ToLower() } else { '' }
if ($have -ne $expected) {
    Say "Lade $name (ca. 500 MB)"
    & curl.exe --ssl-revoke-best-effort -fL --retry 5 -C - -o $img $url
    if ($LASTEXITCODE -ne 0) { Fail 'Download fehlgeschlagen.' }
    $have = (Get-FileHash -Algorithm SHA256 $img).Hash.ToLower()
    if ($have -ne $expected) { Remove-Item $img -Force; Fail 'Prüfsumme stimmt nicht – Datei verworfen.' }
}
Say 'Prüfsumme in Ordnung'
# Das Image muss die Ersteinrichtung per cloud-init lesen. Stellt Raspberry Pi künftig um, würde die Einrichtung still ignoriert.
try {
    $list = (& curl.exe --ssl-revoke-best-effort -fsSL 'https://downloads.raspberrypi.com/os_list_imagingutility_v4.json') -join "`n" | ConvertFrom-Json
    $stack = New-Object System.Collections.Stack
    $stack.Push($list.os_list)
    $entry = $null
    while ($stack.Count -gt 0 -and -not $entry) {
        foreach ($o in @($stack.Pop())) {
            if ($o.url -and ($o.url -like '*raspios_lite_arm64*' -or $o.url -like "*$name")) { $entry = $o; break }
            if ($o.subitems) { $stack.Push($o.subitems) }
        }
    }
    if ($entry -and $entry.init_format -and $entry.init_format -notlike 'cloudinit*') {
        Fail "Raspberry Pi OS nutzt eine neue Art der Ersteinrichtung ($($entry.init_format)). Bitte eine neue Version des Installers laden."
    }
} catch {
    Warn 'Art der Ersteinrichtung konnte nicht geprüft werden (weiter mit cloud-init).'
}
Get-ChildItem $Work -Filter '*raspios*.img.xz' | Where-Object { $_.Name -ne $name } | Remove-Item -Force

# --- 5. Speicherkarte wählen ------------------------------------------------------------------
Write-Host ''
if (-not $auto) {
    Write-Host '  Bitte jetzt die Speicherkarte (bzw. den USB-Stick) für den Pi einstecken.' -ForegroundColor Cyan
    Read-Host '  Danach Enter drücken' | Out-Null
}
$types = if ($env:BSA_ALLOW_ANY_DISK -eq '1') { @('USB', 'SD', 'MMC', 'File Backed Virtual') } else { @('USB', 'SD', 'MMC') }
$disks = @(Get-Disk | Where-Object { "$($_.BusType)" -in $types -and -not $_.IsBoot -and -not $_.IsSystem -and $_.Size -gt 0 })
if ($disks.Count -eq 0) { Fail 'Keine Speicherkarte bzw. kein USB-Stick gefunden.' }
Write-Host ''
foreach ($d in $disks) {
    $gb = [math]::Round($d.Size / 1GB, 1)
    $vols = @(Get-Partition -DiskNumber $d.Number -ErrorAction SilentlyContinue | Get-Volume -ErrorAction SilentlyContinue |
        Where-Object { $_.DriveLetter } | ForEach-Object { "$($_.DriveLetter): $($_.FileSystemLabel)".Trim() })
    $where = if ($vols) { '  [' + ($vols -join ', ') + ']' } else { '' }
    $warn = if ($d.Size -gt 128GB) { '  (groß - ist das wirklich die Speicherkarte?)' } else { '' }
    Write-Host ("   [{0}]  {1}  {2} GB{3}{4}" -f $d.Number, $d.FriendlyName, $gb, $where, $warn)
}
Write-Host ''
$num = if ($auto) { "$env:BSA_DISK" } else { Read-Host '  Nummer des Ziels eingeben' }
$disk = $disks | Where-Object { "$($_.Number)" -eq $num.Trim() }
if (-not $disk) { Fail 'Ungültige Auswahl.' }
if ($disk.Size -lt 14GB) { Fail 'Die Karte ist zu klein (mindestens 16 GB, empfohlen 32 GB).' }
Write-Host ''
Write-Host ("  ALLE DATEN auf '{0}' ({1} GB) werden gelöscht!" -f $disk.FriendlyName, [math]::Round($disk.Size / 1GB, 1)) -ForegroundColor Red
$confirm = if ($auto) { "$env:BSA_CONFIRM" } else { Read-Host '  Zum Fortfahren JA eingeben' }
if ($confirm.Trim() -ne 'JA') { Fail 'Abgebrochen - nichts wurde verändert.' }
if ($disk.Size -gt 128GB -and -not $auto) {
    if ((Read-Host '  Das Ziel ist größer als 128 GB (Festplatte?). Wirklich löschen? Nochmal JA eingeben').Trim() -ne 'JA') {
        Fail 'Abgebrochen - nichts wurde verändert.'
    }
}

# --- 6. WLAN (optional) ------------------------------------------------------------------------
Write-Host ''
Write-Host '  Netzwerk: Am einfachsten ist ein Netzwerkkabel am Pi. Ohne Kabel hier das WLAN eintragen.'
$ssid = if ($auto) { "$env:BSA_WIFI_SSID" } else { Read-Host '  WLAN-Name (leer lassen bei Netzwerkkabel)' }
$nc = $null
if ($ssid) {
    $pass = if ($auto) { "$env:BSA_WIFI_PASS" } else { Read-Secret '  WLAN-Passwort' }
    if ($pass -and ($pass.Length -lt 8 -or $pass.Length -gt 63)) { Fail 'Ein WLAN-Passwort hat 8 bis 63 Zeichen.' }
    if ([Text.Encoding]::UTF8.GetByteCount($ssid) -gt 32) { Fail 'Der WLAN-Name ist zu lang (höchstens 32 Zeichen).' }
    $nc = Join-Path $Work 'network-config'
    Write-Unix $nc (New-NetworkConfig $ssid $pass 'DE')
}
Confirm-AccessKey $address $accessKey $piPassword
Write-Unix $ud (New-UserData $domain $token $apiKey $piPassword $claudeDesktop $sshKey $accessKey $debmatic $wireguard)

# --- 7. Schreiben --------------------------------------------------------------------------------
Write-Host ''
Say 'Schreibe die Speicherkarte (ca. 5-10 Minuten, danach wird geprüft)'
Warn 'Fragt Windows zwischendurch, ob ein Datenträger formatiert werden soll: immer ABBRECHEN!'
$log = Join-Path $Work 'imager.log'
$imgOut = Join-Path $Work 'imager.out.txt'
$imgErr = Join-Path $Work 'imager.err.txt'
# Kein --debug: Der Imager gibt damit die komplette Ersteinrichtung aus (Pi-Passwort, ipv64-Schluessel, Zugangsschluessel).
$imgArgs = @('--cli', '--cloudinit-userdata', $ud)
if ($nc) { $imgArgs += @('--cloudinit-networkconfig', $nc) }
# Nicht auswerfen: Danach kommen noch die Programmdateien auf die Boot-Partition (Paket 2.9).
$imgArgs += '--disable-eject'
if ($env:BSA_ALLOW_ANY_DISK -eq '1') { $imgArgs += '--enable-writing-system-drives' }
$imgArgs += @('--log-file', $log, $img, "\\.\PhysicalDrive$($disk.Number)")
try {
    $p = Start-Process -FilePath $imager.Exe -ArgumentList ($imgArgs | ForEach-Object { '"' + $_ + '"' }) -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $imgOut -RedirectStandardError $imgErr
} finally {
    # Token und WLAN-Daten nicht auf dem PC liegen lassen, auch nicht bei Abbruch
    if ($nc) { Remove-Item $nc -Force -ErrorAction SilentlyContinue }
    Remove-Item $ud -Force -ErrorAction SilentlyContinue
    $token = $null
    $apiKey = $null
    $accessKey = $null
}
if ($p.ExitCode -ne 0) {
    # Zeilen mit der Ersteinrichtung (enthalten Schluessel) nie anzeigen.
    $tail = if (Test-Path $log) { (@(Get-Content $log -Tail 30) + @(Get-Content $imgOut -Tail 30 -ErrorAction SilentlyContinue) | Where-Object { $_ -notmatch 'Cloudinit|cloud-config|password|api_key|token' }) -join "`n" } else { '' }
    Remove-Item $log, $imgOut, $imgErr -Force -ErrorAction SilentlyContinue
    if ($tail -match 'removable') {
        Fail 'Der Imager lehnt dieses Laufwerk ab (kein Wechseldatenträger). Bitte eine Speicherkarte bzw. einen USB-Stick verwenden.'
    }
    if ($tail) { Write-Host $tail }
    Fail "Schreiben fehlgeschlagen (Code $($p.ExitCode))."
}

Remove-Item $log, $imgOut, $imgErr -Force -ErrorAction SilentlyContinue

# --- 7b. Programmdateien auf die Boot-Partition legen (Paket 2.9) -----------------------------------
Say 'Lege die Programmdateien auf die Karte'
$bootRoot = Find-BootRoot $disk.Number
if (-not $bootRoot) { Fail 'Die Boot-Partition der Karte wurde nicht gefunden. Karte kurz herausziehen und wieder einstecken. Wird sie dann nicht gefunden, den Installer neu starten (er schreibt die Karte neu und zeigt einen NEUEN Zugangsschlüssel an; der bisher notierte gilt dann nicht mehr).' }
Copy-OfflinePackage $offlineDir $bootRoot
try { Write-VolumeCache -DriveLetter $bootRoot.Substring(0, 1) -ErrorAction Stop } catch { }
Remove-Item -LiteralPath $offlineDir -Recurse -Force -ErrorAction SilentlyContinue
if ($env:BSA_ALLOW_ANY_DISK -ne '1') {
    # Karte vom System lösen, damit sie sicher entfernt werden kann.
    try { Set-Disk -Number $disk.Number -IsOffline $true -ErrorAction Stop; Say 'Karte ist bereit zum Entfernen' }
    catch { Warn 'Bitte die Karte in Windows über "Hardware sicher entfernen" auswerfen, bevor du sie herausziehst.' }
}

# --- 8. Fertig ---------------------------------------------------------------------------------
Write-Host ''
Write-Host '  Fertig! So geht es weiter:' -ForegroundColor Green
Write-Host '   1. Karte in den Raspberry Pi stecken, Netzwerkkabel (falls kein WLAN) und Strom anschließen.'
Write-Host '   2. 30-60 Minuten warten: Der Pi richtet sich selbst ein und startet am Ende neu. Nicht ausschalten.'
if ($homeOnly) {
Write-Host '   3. Am PC im selben WLAN im Browser  https://backsaide.local  öffnen. Der Browser warnt einmal, weil der Pi'
Write-Host '      sein Zertifikat selbst ausstellt: auf "Erweitert" und "Weiter zu backsaide.local" klicken. Klappt der Name nicht,'
Write-Host '      nimm die IP-Adresse des Pi aus der Geräteliste deines Routers, z. B. https://192.168.178.20'
Write-Host '      Tipp: Im Router für den Pi "immer dieselbe IP-Adresse" einstellen, dann findet das Handy ihn immer wieder.'
Write-Host '   4. Dort deinen notierten Zugangsschlüssel eintragen. Das Handy verbindest du danach per QR-Code (Menü, Schlüssel, Reiter „Gerät verbinden“).'
} else {
Write-Host "   3. Am Router den Port 443 (TCP) zum Pi weiterleiten. Danach erreichst du BacksAIde unter  https://$domain"
Write-Host "   4. Danach im Browser  https://$domain  öffnen und deinen notierten Zugangsschlüssel eintragen."
}
Write-Host '      Als Erstes richtest du dort die Zwei-Faktor-Anmeldung ein (Authenticator-App) und notierst die Notfall-Codes.'
Write-Host '   5. Für Wartung am Pi (nicht für BacksAIde nötig): Remotedesktop auf backsaide.local, Benutzer claude und das Passwort, das du gewählt hast.'
Write-Host ''
exit 0
