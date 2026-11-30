# backsAIde installer for Windows Server 2016 or newer (also Windows 10/11) as a server with its own domain, or without a
# domain for the home network only (own certificate, apps trust its fingerprint; BSA_HOME=1 without asking).
# Start with BacksAIde-Server-Installer.cmd (asks for administrator rights).
#
# It checks whether a web server already uses port 80/443 (IIS, nginx, Apache, Caddy ...):
#  - none:  backsAIde answers on 443 itself and gets its certificate from Let's Encrypt on its own (check over port 80).
#  - found: backsAIde listens on 127.0.0.1 only; the installer prints a filled-in block for that web server.
# The server runs as the Windows service "backsAIde" under its own virtual account NT SERVICE\backsAIde (no password, used by
# nothing else), starts with Windows and is restarted after a crash. The service program is compiled here from its source.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$F = Join-Path $Here 'files'
$BaseUrl = if ($env:BSA_BASE_URL) { $env:BSA_BASE_URL } else { 'https://github.com/backsAIde/backsAIde/releases/latest/download' }
# 8.4.0: the release files of the edition ("-JA" in the packages of backsAIde J/A, set by build-server-installers.mjs).
$AssetSuffix = ''
$InternalPort = 8484
$Root = Join-Path $env:ProgramData 'backsAIde2'
$Bin = Join-Path $Root 'bin'
$ProgDir = Join-Path $Root 'program'
$Data = Join-Path $Root 'data'
$Backup = Join-Path $Root 'sicherung'
$Logs = Join-Path $Root 'logs'
$TaskName = 'backsAIde'      # scheduled task of the first 4.0.0 build; removed when found
$SvcName = 'backsAIde'
$SvcAccount = "NT SERVICE\$SvcName"

function Say([string]$t) { Write-Host $t }
function Step([string]$t) { Write-Host ''; Write-Host "== $t ==" -ForegroundColor Cyan }
function Die([string]$t) { Write-Host ''; Write-Host "FEHLER: $t" -ForegroundColor Red; Read-Host 'Enter zum Beenden'; exit 1 }
function YesNo([string]$q) { $a = Read-Host "$q [j/n]"; return @('j', 'J', 'ja', 'Ja', 'y', 'Y') -contains $a }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Die 'Bitte mit Administratorrechten starten (BacksAIde-Server-Installer.cmd).' }
# Not $f: PowerShell names ignore case, a loop variable $f would overwrite the package folder $F.
foreach ($name in @('backsaide-service.cs', 'verify-release.cjs', 'update-public-key.pem')) {
  if (-not (Test-Path (Join-Path $F $name))) { Die "Datei files\$name fehlt. Bitte das ganze Paket entpacken." }
}
# The program folder is made and locked first of all: under ProgramData normal users may create folders, and anything
# they put there before the lock (a node.exe, a program file, an update marker) would later run as admin or as the service.
$AdminsSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-544')
$SystemSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18')
function NoLinks([string]$path) {
  # Junctions and symbolic links could send admin actions (rights, overwriting, deleting) to other places.
  if (-not (Test-Path -LiteralPath $path)) { return }
  if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { Die "$path ist eine Verknüpfung (Junction/Link). Aus Sicherheitsgründen abgebrochen." }
  $link = Get-ChildItem -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1
  if ($link) { Die "$($link.FullName) ist eine Verknüpfung (Junction/Link). Aus Sicherheitsgründen abgebrochen." }
}
if (Test-Path -LiteralPath $Root) {
  NoLinks $Root
  $owner = (Get-Acl -LiteralPath $Root).GetOwner([System.Security.Principal.SecurityIdentifier])
  if ($owner -ne $AdminsSid -and $owner -ne $SystemSid) {
    Die "Den Ordner $Root hat nicht ein Administrator angelegt (Besitzer: $owner). Bitte prüfen, löschen und den Installer neu starten."
  }
}
New-Item -ItemType Directory -Force $Root | Out-Null
$rootAcl = New-Object System.Security.AccessControl.DirectorySecurity
$rootAcl.SetOwner($AdminsSid)
$rootAcl.SetAccessRuleProtection($true, $false)
foreach ($sid in @($SystemSid, $AdminsSid)) {
  $rootAcl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
}
Set-Acl -LiteralPath $Root -AclObject $rootAcl
# The install log stays in the admin-only part, never in a folder the service may change.
Start-Transcript -Append -Path (Join-Path $Root 'install.log') | Out-Null
Say 'backsAIde für Windows-Server.'

# --- 1. address ------------------------------------------------------------------------------------------
Step '1. Adresse'
Say 'Für den Zugriff aus dem Internet braucht backsAIde eine eigene (Sub-)Domain, die auf diesen Server zeigt, zum Beispiel'
Say 'notizen.meine-firma.de. Ohne Domain (einfach Enter) läuft backsAIde nur im Heimnetz mit eigenem Zertifikat.'
$Domain = if ($env:BSA_DOMAIN) { $env:BSA_DOMAIN } elseif ($env:BSA_HOME -eq '1') { '' } else { Read-Host 'Domain für backsAIde (Enter = nur Heimnetz)' }
$Domain = ($Domain.Trim().ToLowerInvariant() -replace '^https?://', '' -replace '/.*$', '')
$HomeOnly = -not $Domain
if ($HomeOnly) {
  # The computer name; Windows, Mac and most phones find it in the home network as <name>.local or by the IP address.
  $Domain = "$($env:COMPUTERNAME.ToLowerInvariant()).local"
  Say 'Nur Heimnetz: kein Let''s Encrypt, keine Portfreigabe. Der Claude-Konnektor in claude.ai geht so nicht, Claude am PC schon.'
} elseif ($Domain -notmatch '^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$') { Die "Ungültige Domain: $Domain" }

# --- 2. web server already there? ------------------------------------------------------------------------
Step '2. Läuft hier schon ein Webserver?'
$busy = @()
$found = ''
foreach ($p in 80, 443) {
  foreach ($c in @(Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue)) {
    $name = if ($c.OwningProcess -eq 4) { 'http.sys (IIS oder ein anderer Windows-Webdienst)' } else { (Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue).ProcessName }
    $busy += "Port ${p}: $name"
  }
}
$old = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$oldSvc = Get-Service -Name $SvcName -ErrorAction SilentlyContinue
if ($old -or $oldSvc) {
  # A backsAIde from an earlier run is no web server of the owner: stop it first.
  if ($old) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }
  if ($oldSvc) { Stop-Service -Name $SvcName -Force -ErrorAction SilentlyContinue }
  $progFile = Join-Path $ProgDir 'backsaide-server.cjs'
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($progFile) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
  $busy = @($busy | Where-Object { $_ -notmatch 'node' })
}
$busy = @($busy | Select-Object -Unique)
$HomePort = 443
if ($HomeOnly) {
  # Home network: no web server question. Port 443 when free (after an earlier backsAIde was stopped above), otherwise 8443.
  if (@(Get-NetTCPConnection -State Listen -LocalPort 443 -ErrorAction SilentlyContinue).Count -gt 0) { $HomePort = 8443 }
  if (@(Get-NetTCPConnection -State Listen -LocalPort $HomePort -ErrorAction SilentlyContinue).Count -gt 0) { Die 'Port 443 und 8443 sind belegt. Bitte erst klären, welches Programm sie benutzt: netstat -abno' }
  Say "backsAIde nimmt Port $HomePort."
} elseif ($busy.Count -gt 0) {
  Say ('Belegt: ' + ($busy -join '; '))
  if ($busy -match 'http.sys') { $found = 'iis' } elseif ($busy -match 'nginx') { $found = 'nginx' } elseif ($busy -match 'httpd') { $found = 'apache' } elseif ($busy -match 'caddy') { $found = 'caddy' }
} else {
  Say 'Port 80 und 443 sind frei. Es läuft kein Webserver.'
}
$Mode = if ($HomeOnly) { 'home' } else { 'direct' }
$Service = ''
if ($Mode -eq 'home') {
  # nothing to choose
} elseif ($busy.Count -gt 0 -or (YesNo 'Soll backsAIde trotzdem hinter einem Webserver laufen, den du selbst betreibst?')) {
  if ($busy.Count -gt 0 -and -not (YesNo 'Läuft auf diesem Server ein Webserver (zum Beispiel IIS für deine Webseite)?')) {
    Die 'Port 80/443 ist belegt, aber nicht von einem Webserver. Bitte erst klären, welches Programm den Port benutzt: netstat -abno'
  }
  $Mode = 'proxy'
  Say 'Welcher Webserver?'
  Say '  1) IIS   2) nginx   3) Apache   4) Caddy   5) anderer   6) weiß nicht'
  $def = switch ($found) { 'iis' { '1' } 'nginx' { '2' } 'apache' { '3' } 'caddy' { '4' } default { '6' } }
  $choice = Read-Host "Auswahl [$def]"
  if (-not $choice) { $choice = $def }
  $Service = switch ($choice) { '1' { 'iis' } '2' { 'nginx' } '3' { 'apache' } '4' { 'caddy' } '5' { 'other' } default { 'unknown' } }
}
$Email = ''
if ($Mode -eq 'direct') {
  Say ''
  Say "backsAIde holt sein HTTPS-Zertifikat selbst bei Let's Encrypt. Damit stimmst du den Nutzungsbedingungen von"
  Say "Let's Encrypt zu: https://letsencrypt.org/repository/"
  if (-not (YesNo 'Einverstanden?')) { Die 'Ohne Zertifikat geht es nur hinter einem eigenen Webserver. Installer neu starten und diese Möglichkeit wählen.' }
  $Email = (Read-Host "E-Mail für Hinweise von Let's Encrypt (leer lassen geht auch)").Trim()
  if ($Email -and $Email -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { Die "Ungültige E-Mail: $Email" }
}

# --- 3. Node.js ------------------------------------------------------------------------------------------
Step '3. Node.js'
# 7.5.0: the server needs Node.js 22.13 or newer (its built-in SQLite, node:sqlite); an older own Node is replaced.
function NodeOk([string]$exe) { try { return [bool]((& $exe -p "const [a,b]=process.versions.node.split('.').map(Number);a>22||(a===22&&b>=13)") -eq 'true') } catch { return $false } }
# Only a Node.js of its own in the locked folder: a Node on the PATH (for example nvm in a user profile) could be replaced
# by a normal user and would then run as the service.
$Node = ''
$own = Join-Path $Root 'node\node.exe'
if ((Test-Path $own) -and (NodeOk $own)) { $Node = $own }
if (-not $Node) {
  # The official Node 22 (LTS) from nodejs.org, checked against its SHA256 list; only for backsAIde.
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  Say "Ich installiere ein eigenes Node.js 22 (LTS) von nodejs.org nach $Root\node (nur für backsAIde)."
  $nd = Join-Path $env:TEMP ('bsa-node-' + [guid]::NewGuid())
  New-Item -ItemType Directory $nd | Out-Null
  Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt' -OutFile "$nd\SHASUMS256.txt"
  $line = Select-String -Path "$nd\SHASUMS256.txt" -Pattern "  (node-v22\.\d+\.\d+-win-$arch\.zip)$" | Select-Object -First 1
  if (-not $line) { Die 'Kein passendes Node.js-Paket gefunden.' }
  $file = $line.Matches[0].Groups[1].Value
  $sum = ($line.Line -split '\s+')[0]
  Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/latest-v22.x/$file" -OutFile "$nd\$file"
  if ((Get-FileHash -Algorithm SHA256 "$nd\$file").Hash.ToLowerInvariant() -ne $sum) { Die 'Prüfsumme von Node.js stimmt nicht.' }
  Expand-Archive -Force "$nd\$file" "$nd\x"
  $dirN = Join-Path $Root 'node'
  if (Test-Path $dirN) { Remove-Item -Recurse -Force $dirN }
  New-Item -ItemType Directory -Force $Root | Out-Null
  Move-Item (Get-ChildItem "$nd\x" | Select-Object -First 1).FullName $dirN
  Remove-Item -Recurse -Force $nd
  $Node = $own
  if (-not (NodeOk $Node)) { Die 'Node.js 22 ließ sich nicht einrichten.' }
}
Say "Node.js $(& $Node -v) ($Node)."

# --- 4. program: signed release --------------------------------------------------------------------------
Step '4. Programm laden und Signatur prüfen'
$tmp = Join-Path $env:TEMP ('bsa-' + [guid]::NewGuid())
New-Item -ItemType Directory $tmp | Out-Null
# The package may carry the signed program itself (files\); it is checked exactly like a download. BSA_BASE_URL wins.
$bundled = (-not $env:BSA_BASE_URL) -and (Test-Path (Join-Path $F 'manifest.json')) -and (Test-Path (Join-Path $F 'backsaide-server.cjs'))
if ($bundled) { Say 'Das Programm liegt dem Paket bei.' }
try {
  foreach ($name in @('manifest.json', 'backsaide-server.cjs')) {
    if ($bundled) { Copy-Item -LiteralPath (Join-Path $F $name) -Destination "$tmp\$name"; continue }
    # BSA_BASE_URL may also be a folder on this computer or in the network (tests before a release); the signature check below stays the same.
    $remote = $name -replace '\.(json|cjs)$', ($AssetSuffix + '.$1')
    if ($BaseUrl -match '^[A-Za-z]:\\' -or $BaseUrl.StartsWith('\\')) { Copy-Item -LiteralPath (Join-Path $BaseUrl $remote) -Destination "$tmp\$name" }
    else { Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/$remote" -OutFile "$tmp\$name" }
  }
} catch { Die "Programm nicht ladbar ($BaseUrl): $($_.Exception.Message)" }
$expected = if ($env:BSA_EXPECTED_VERSION) { $env:BSA_EXPECTED_VERSION } else { '' }
$Version = (& $Node (Join-Path $F 'verify-release.cjs') "$tmp\manifest.json" "$tmp\backsaide-server.cjs" (Join-Path $F 'update-public-key.pem') $expected | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or $Version -notmatch '^\d{1,4}\.\d{1,4}\.\d{1,4}$') { Die 'Signatur oder Prüfsumme des Programms stimmt nicht. Installation abgebrochen.' }

# The C# compiler of the .NET Framework is part of Windows (Server 2016+, Windows 10/11).
$csc = @((Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'), (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { Die 'Der C#-Übersetzer des .NET Framework 4 fehlt (csc.exe). Bitte .NET Framework 4.8 installieren.' }

# The service with its own virtual account. It must exist before the folder rights, because the account comes with it.
$svcExe = Join-Path $Bin 'backsaide-service.exe'
$binPath = if ($svcExe.Contains(' ')) { '\"' + $svcExe + '\"' } else { $svcExe }
if (-not (Get-Service -Name $SvcName -ErrorAction SilentlyContinue)) {
  & sc.exe create $SvcName binPath= $binPath start= delayed-auto obj= $SvcAccount DisplayName= 'backsAIde' | Out-Null
  if ($LASTEXITCODE -ne 0) { Die "Der Dienst $SvcName ließ sich nicht anlegen (sc.exe create)." }
} else {
  & sc.exe config $SvcName binPath= $binPath start= delayed-auto obj= $SvcAccount | Out-Null
  if ($LASTEXITCODE -ne 0) { Die "Der Dienst $SvcName ließ sich nicht umstellen (sc.exe config)." }
}
& sc.exe description $SvcName 'backsAIde notes server' | Out-Null
# After a crash: start again after 5 seconds, 5 seconds, then 30 seconds; the counter resets after a day.
& sc.exe failure $SvcName reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
try { $ServiceSid = (New-Object System.Security.Principal.NTAccount($SvcAccount)).Translate([System.Security.Principal.SecurityIdentifier]) } catch { Die "Das Dienstkonto $SvcAccount ist nicht bekannt." }

# Folders: only SYSTEM, administrators and the service account (NT SERVICE\backsAIde) get in. bin stays read-only for the service.
function Lock([string]$path, [string]$serviceRights) {
  NoLinks $path
  New-Item -ItemType Directory -Force $path | Out-Null
  # A folder made earlier by a normal user would stay theirs (the owner may always change the rights): owner becomes
  # Administrators for the folder and everything in it, and the contents only inherit the rights set here.
  & icacls.exe $path /setowner '*S-1-5-32-544' /T /C /Q | Out-Null
  $acl = New-Object System.Security.AccessControl.DirectorySecurity
  $acl.SetOwner((New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-544')))
  $acl.SetAccessRuleProtection($true, $false)
  $inh = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
  $none = [System.Security.AccessControl.PropagationFlags]::None
  foreach ($sid in @('S-1-5-18', 'S-1-5-32-544')) {
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule((New-Object System.Security.Principal.SecurityIdentifier($sid)), 'FullControl', $inh, $none, 'Allow')))
  }
  $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($ServiceSid, $serviceRights, $inh, $none, 'Allow')))
  Set-Acl -Path $path -AclObject $acl
  if (Get-ChildItem -Force $path) { & icacls.exe (Join-Path $path '*') /reset /T /C /Q | Out-Null }
}
# bin holds only what this installer writes: always made anew, so nothing planted there survives.
# 8.2 (security review 8.2, D5): a rerun keeps the proxy secret switched on if it was before (bin is made anew below).
$SecretOn = $false
$oldConf = Join-Path $Bin 'service.conf'
if ($Mode -eq 'proxy' -and (Test-Path $oldConf) -and (Select-String -Quiet -Path $oldConf -Pattern '^env\.BSA_PROXY_SECRET_FILE=')) { $SecretOn = $true }
if (Test-Path $Bin) { Remove-Item -Recurse -Force $Bin }
Lock $Root 'ReadAndExecute'
Lock $Bin 'ReadAndExecute'
Lock $ProgDir 'Modify'
Lock $Data 'Modify'
# Folder of the daily backup: the same rights as the data.
Lock $Backup 'Modify'
Lock $Logs 'Modify'
# 8.2 (D5): the secret the web server sends as X-Backsaide-Proxy, so no other program on this computer can fake visitor
# addresses. It lies in the root folder and inherits its rights: SYSTEM and administrators, the service may only read.
$ProxySecretFile = Join-Path $Root 'proxy-secret.txt'
$ProxySecret = ''
if ($Mode -eq 'proxy') {
  NoLinks $ProxySecretFile
  if (Test-Path $ProxySecretFile) { $ProxySecret = ([IO.File]::ReadAllText($ProxySecretFile)).Trim() }
  if ($ProxySecret -notmatch '^[a-f0-9]{64}$') {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $ProxySecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    [IO.File]::WriteAllText($ProxySecretFile, "$ProxySecret`n", (New-Object System.Text.UTF8Encoding($false)))
  }
  # Only the rights of the root folder (no explicit entries of whoever made the file).
  & icacls.exe $ProxySecretFile /reset /C /Q | Out-Null
}
if (Test-Path (Join-Path $Root 'node')) { Lock (Join-Path $Root 'node') 'ReadAndExecute' }
Copy-Item -Force "$tmp\backsaide-server.cjs" (Join-Path $ProgDir 'backsaide-server.cjs')
Copy-Item -Force "$tmp\manifest.json" (Join-Path $ProgDir 'backsaide-server.cjs.manifest.json')
# The service checks the signature before every start with these two files; bin is read-only for the service.
Copy-Item -Force (Join-Path $F 'verify-release.cjs') (Join-Path $Bin 'verify-release.cjs')
Copy-Item -Force (Join-Path $F 'update-public-key.pem') (Join-Path $Bin 'update-public-key.pem')
# Version floor: no older signed release may start here any more.
[IO.File]::WriteAllText((Join-Path $Bin 'min-version'), "$Version`n", (New-Object System.Text.UTF8Encoding($false)))
# A fresh program: no previous one and no pending update to roll back to.
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $ProgDir 'backsaide-server.cjs.prev'), (Join-Path $ProgDir 'backsaide-server.cjs.prev.manifest.json'), (Join-Path $Data 'meta\update-pending')
# A new installation (no keys yet) starts clean: no previous program and no update marker that could be rolled back to.
if (-not (Test-Path (Join-Path $Data 'keys.json'))) {
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $ProgDir 'backsaide-server.cjs.prev'), (Join-Path $ProgDir 'backsaide-server.cjs.prev.manifest.json'), (Join-Path $Data 'meta\update-pending')
}
Copy-Item -Force (Join-Path $F 'backsaide-service.cs') (Join-Path $Bin 'backsaide-service.cs')
& $csc -nologo -target:exe -optimize+ -r:System.ServiceProcess.dll "-out:$svcExe" (Join-Path $Bin 'backsaide-service.cs') | Out-Null
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $svcExe)) { Die 'Das Dienstprogramm ließ sich nicht übersetzen (csc.exe).' }
Remove-Item -Recurse -Force $tmp

# --- 5. settings and service -----------------------------------------------------------------------------
Step '5. Dienst einrichten'
$envs = [ordered]@{
  BSA_DATA = $Data
  BSA_PROGRAM_FILE = (Join-Path $ProgDir 'backsaide-server.cjs')
  BSA_RESTART_AFTER_UPDATE = '1'
  BSA_SETUP_CODE_FILE = (Join-Path $Data 'einrichtungscode.txt')
  BSA_BACKUP_DIR = $Backup
}
if ($Mode -eq 'home') {
  # Home network only: own certificate; apps trust it by its fingerprint (QR code).
  $envs.BSA_PORT = [string]$HomePort
  $envs.BSA_SELF_TLS = '1'
  $envs.BSA_SELF_TLS_NAMES = $Domain
} elseif ($Mode -eq 'direct') {
  $envs.BSA_PORT = '443'
  $envs.BSA_ACME_DOMAIN = $Domain
  if ($Email) { $envs.BSA_ACME_EMAIL = $Email }
  if ($env:BSA_ACME_DIRECTORY) { $envs.BSA_ACME_DIRECTORY = $env:BSA_ACME_DIRECTORY }
} else {
  $envs.BSA_HOST = '127.0.0.1'
  $envs.BSA_PORT = [string]$InternalPort
  $envs.BSA_PUBLIC_URL = "https://$Domain"
  $envs.BSA_TRUST_PROXY = '1'
  if ($SecretOn) { $envs.BSA_PROXY_SECRET_FILE = $ProxySecretFile }
}
# One setting per line (key=value); domain and email were checked above and contain no line breaks.
$conf = @('# backsAIde service settings (written by the installer)', "node=$Node", "program=$($envs.BSA_PROGRAM_FILE)", "log=$(Join-Path $Logs 'backsaide2.log')")
foreach ($k in $envs.Keys) { $conf += "env.$k=$($envs[$k])" }
[IO.File]::WriteAllText((Join-Path $Bin 'service.conf'), (($conf -join "`r`n") + "`r`n"), (New-Object System.Text.UTF8Encoding($false)))

# The scheduled task of the first 4.0.0 build gives way to the service.
if ($old) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Say 'Die frühere Aufgabe „backsAIde“ in der Aufgabenplanung wurde durch den Dienst ersetzt.'
}

foreach ($r in @('backsAIde HTTPS', 'backsAIde HTTP (Zertifikat)', 'backsAIde Heimnetz')) { Get-NetFirewallRule -DisplayName $r -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
if ($Mode -eq 'home') {
  # Only private (home) networks and only devices of the same subnet: in a public Wi-Fi the port stays closed.
  New-NetFirewallRule -DisplayName 'backsAIde Heimnetz' -Direction Inbound -Protocol TCP -LocalPort $HomePort -Profile Private, Domain -RemoteAddress LocalSubnet -Action Allow | Out-Null
  Say "Windows-Firewall: Port $HomePort nur für das eigene Heimnetz (Netzwerkprofil ""Privat"") geöffnet. Am Router nichts freigeben."
  if (@(Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' }).Count -gt 0) {
    Say 'Hinweis: Dein Netzwerk ist in Windows als "Öffentlich" eingestellt. Für das Heimnetz unter Einstellungen, Netzwerk und Internet, dein WLAN oder Ethernet, auf "Privates Netzwerk" umstellen, sonst erreichen Handy und andere Rechner backsAIde nicht.'
  }
}
if ($Mode -eq 'direct') {
  New-NetFirewallRule -DisplayName 'backsAIde HTTPS' -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow | Out-Null
  New-NetFirewallRule -DisplayName 'backsAIde HTTP (Zertifikat)' -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow | Out-Null
  Say 'Windows-Firewall: 443 und 80 geöffnet (80 nur für die Prüfung von Let''s Encrypt).'
}

Step '6. Server starten'
# Before the setup every start makes a new code: a leftover file of the last start would show an invalid code (second run).
if (-not (Test-Path (Join-Path $Data 'keys.json'))) { Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Data 'einrichtungscode.txt') }
Start-Service -Name $SvcName -ErrorAction SilentlyContinue
if ((Get-Service -Name $SvcName).Status -ne 'Running') { Die "Der Dienst startet nicht. Protokoll: $Logs\backsaide2.log.err und die Windows-Ereignisanzeige (Anwendung)." }
if ($Mode -eq 'direct') { Say 'Das Zertifikat wird geholt. Das dauert meist unter einer Minute (Port 80 muss aus dem Internet erreichbar sein).' }
$src = Join-Path $Data 'einrichtungscode.txt'
for ($i = 0; $i -lt 120; $i++) {
  if ((Test-Path $src) -and (Get-Item $src).Length -gt 0) { break }
  if (Test-Path (Join-Path $Data 'keys.json')) { break }
  Start-Sleep -Seconds 1
}
if ((Test-Path $src) -and (Get-Item $src).Length -gt 0 -and -not (Test-Path (Join-Path $Data 'keys.json'))) {
  # The access key is not made here: the owner types this one-time code in the browser and gets the key there.
  NoLinks $Data
  $code = (Get-Content -LiteralPath $src -TotalCount 1).Trim()
  if ($code -notmatch '^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$') { Die "Die Datei $src enthält keinen gültigen Einrichtungscode." }
  $PortPart = if ($Mode -eq 'home' -and $HomePort -ne 443) { ":$HomePort" } else { '' }
  Say "Einrichtungscode: $code"
  Say "  Öffne https://$Domain$PortPart im Browser und gib den Code ein. Dort bekommst du deinen Zugangsschlüssel:"
  Say '  aufschreiben oder als Datei speichern, dann gleich damit anmelden. Auf dem Server wird er nicht gespeichert.'
  Say "  Nach einem Neustart vor der Einrichtung gilt ein neuer Code, er steht dann in $src."
} elseif (Test-Path (Join-Path $Data 'keys.json')) {
  Say 'backsAIde war schon eingerichtet: der bisherige Schlüssel gilt weiter.'
} else {
  Say "Der Server ist noch nicht bereit. Protokoll: $Logs\backsaide2.log und backsaide2.log.err"
}

# --- 7. instructions for the web server, then the check ---------------------------------------------------
if ($Mode -eq 'proxy') {
  Step '7. Eintrag in deinem Webserver'
  Say "backsAIde läuft jetzt intern auf http://127.0.0.1:$InternalPort. Richte im Webserver für $Domain eine"
  Say 'Weiterleitung dorthin ein. Wichtig: den echten Namen (Host) und die Absenderadresse (X-Forwarded-For) weitergeben,'
  Say 'keine Pufferung (Live-Aktualisierung), lange Zeitlimits und Uploads bis 310 MB erlauben.'
  switch ($Service) {
    'iis' {
      Say @"

--- IIS: einmalig die Erweiterungen "URL Rewrite" und "Application Request Routing" (ARR) von Microsoft installieren. ---
Im IIS-Manager: Server, Application Request Routing Cache, Server Proxy Settings: "Enable proxy" ankreuzen,
"Response buffer threshold" auf 0 und "Time-out (seconds)" auf 3600 setzen. Dann eine eigene Website für $Domain
mit HTTPS-Bindung (Zertifikat) anlegen und in deren Ordner diese web.config ablegen:

<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="backsAIde" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_X_FORWARDED_FOR" value="{REMOTE_ADDR}" />
            <set name="HTTP_X_FORWARDED_PROTO" value="https" />
            <set name="HTTP_X_BACKSAIDE_PROXY" value="$ProxySecret" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:$InternalPort/{R:1}" />
        </rule>
      </rules>
    </rewrite>
    <security>
      <requestFiltering>
        <requestLimits maxAllowedContentLength="325058560" />
      </requestFiltering>
    </security>
  </system.webServer>
</configuration>

Danach einmalig für den ganzen Server (in der web.config einer Website sind die Servervariablen gesperrt, sonst
Fehler 500.19): die drei Servervariablen erlauben (IIS-Manager: Server, URL Rewrite, "Servervariablen anzeigen",
"Hinzufügen") und preserveHostHeader sowie das Zeitlimit setzen, sonst kommt bei backsAIde der falsche Name an.
Am schnellsten in einer Eingabeaufforderung (cmd) als Administrator:
  %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_FOR']" /commit:apphost
  %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_PROTO']" /commit:apphost
  %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_BACKSAIDE_PROXY']" /commit:apphost
  %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/proxy /preserveHostHeader:"True" /timeout:"01:00:00" /commit:apphost
"@
    }
    'nginx' {
      Say @"

--- In die nginx-Konfiguration (nginx.conf, Bereich http) einfügen: ---
map `$http_upgrade `$connection_upgrade {
    default upgrade;
    ''      '';
}
server {
    listen 443 ssl;
    server_name $Domain;
    ssl_certificate     DEIN-ZERTIFIKAT.pem;
    ssl_certificate_key DEIN-SCHLUESSEL.pem;
    client_max_body_size 310m;
    location / {
        proxy_pass http://127.0.0.1:$InternalPort;
        proxy_http_version 1.1;
        proxy_set_header Upgrade `$http_upgrade;
        proxy_set_header Connection `$connection_upgrade;
        proxy_set_header Host `$host;
        proxy_set_header X-Forwarded-For `$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Backsaide-Proxy "$ProxySecret";
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }
}
--- Dann nginx neu laden: nginx -s reload ---
"@
    }
    'apache' {
      Say @"

--- In die Apache-Konfiguration (httpd.conf oder eine Datei in conf\extra) einfügen: ---
<VirtualHost *:443>
    ServerName $Domain
    SSLEngine on
    SSLCertificateFile    DEIN-ZERTIFIKAT.pem
    SSLCertificateKeyFile DEIN-SCHLUESSEL.pem
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:$InternalPort/ flushpackets=on timeout=3600 upgrade=websocket
    ProxyPassReverse / http://127.0.0.1:$InternalPort/
    RequestHeader set X-Forwarded-Proto "https"
    RequestHeader set X-Backsaide-Proxy "$ProxySecret"
    LimitRequestBody 325058560
</VirtualHost>
--- Module mod_proxy, mod_proxy_http, mod_proxy_wstunnel, mod_headers und mod_ssl müssen geladen sein (Apache ab 2.4.47); dann Apache neu starten. ---
"@
    }
    'caddy' {
      Say @"

--- In die Caddyfile einfügen: ---
$Domain {
    request_body {
        max_size 310MB
    }
    reverse_proxy 127.0.0.1:$InternalPort {
        flush_interval -1
        header_up X-Backsaide-Proxy "$ProxySecret"
    }
}
--- Dann Caddy neu laden (caddy reload). Caddy holt das Zertifikat selbst. ---
"@
    }
    default {
      Say @"

Allgemein für jeden Webserver:
- Eigene Seite für $Domain mit HTTPS (gültiges Zertifikat, Port 443).
- Alles an http://127.0.0.1:$InternalPort weiterleiten.
- Kopfzeilen setzen: Host = $Domain, X-Forwarded-For = Adresse des Besuchers, X-Forwarded-Proto = https,
  X-Backsaide-Proxy = $ProxySecret (Nachweis, dass die Anfrage von deinem Webserver kommt).
- Keine Pufferung der Antworten (Live-Aktualisierung über /v2/events), Zeitlimit mindestens 1 Stunde, Uploads bis 310 MB.
Bei "weiß nicht": frag die Person, die deinen Server betreut.
"@
    }
  }
  Say ''
  Say 'Neu seit 8.2: die Zeile mit X-Backsaide-Proxy. Erst damit glaubt backsAIde die weitergegebene Absenderadresse;'
  Say 'andere Programme auf diesem Rechner können sie dann nicht vortäuschen. Die Konfiguration des Webservers nur für Administratoren lesbar halten.'
}

function Check() {
  try { $h = Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 -Uri "https://$Domain/v2/health" } catch { Say "  - https://$Domain/v2/health antwortet nicht. DNS, Router/Firewall (443, 80), Zertifikat und Weiterleitung prüfen."; return $false }
  if ($h.Content -notmatch '"ok":true') { Say "  - https://$Domain/v2/health gibt keine gültige Antwort."; return $false }
  try { $m = Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 -Uri "https://$Domain/.well-known/oauth-protected-resource" } catch { Say '  - Die Anmeldung für Claude ist nicht erreichbar.'; return $false }
  if ($m.Content -notmatch [regex]::Escape("`"https://$Domain/mcp`"")) { Say "  - Die Anmeldung für Claude nennt nicht https://$Domain/mcp. Host-Kopfzeile prüfen (Host = $Domain)."; return $false }
  return $true
}
Step '8. Prüfung'
$Pin = ''
if ($Mode -eq 'home') {
  # Home network: check right here. Windows does not trust the own certificate, so this one request to this computer
  # (127.0.0.1) skips the check; nothing global changes. A PowerShell script block cannot be the callback (it runs on
  # another thread without a runspace), hence the small C# helper.
  if (-not ('BsaLocalHealth' -as [type])) {
    Add-Type -TypeDefinition @'
using System.IO;
using System.Net;
public static class BsaLocalHealth {
  public static string Get(int port) {
    var r = (HttpWebRequest)WebRequest.Create("https://127.0.0.1:" + port + "/v2/health");
    r.Timeout = 15000;
    r.ServerCertificateValidationCallback = delegate { return true; };
    using (var a = r.GetResponse()) using (var s = new StreamReader(a.GetResponseStream())) return s.ReadToEnd();
  }
}
'@
  }
  $ok = $false
  for ($i = 0; $i -lt 20 -and -not $ok; $i++) {
    try {
      $h = [BsaLocalHealth]::Get($HomePort)
      if ($h -match '"pin":"([A-Za-z0-9_-]{43})"') { $Pin = $Matches[1]; $ok = $true }
    } catch { Start-Sleep -Seconds 2 }
  }
  if (-not $ok) { Die "Prüfung fehlgeschlagen. Protokoll: $Logs\backsaide2.log und backsaide2.log.err" }
  Say 'backsAIde antwortet im Heimnetz.'
}
while ($Mode -ne 'home') {
  $a = Read-Host 'Enter drücken für die Prüfung über die Domain (oder s zum Überspringen)'
  if ($a -eq 's' -or $a -eq 'S') { Say "Prüfung übersprungen. Später im Browser: https://$Domain/v2/health"; break }
  if (Check) { Say "backsAIde antwortet unter https://$Domain und die Claude-Anmeldung zeigt die richtige Adresse."; break }
  Say "Noch nicht so weit. Protokoll: $Logs\backsaide2.log und backsaide2.log.err"
}

# 8.2: the secret is required only once the owner says the line is in (otherwise all visitors would look like
# 127.0.0.1 and share one counter of wrong tries).
if ($Mode -eq 'proxy' -and -not $SecretOn) {
  if (YesNo 'Hast du die Zeile mit X-Backsaide-Proxy in deinen Webserver eingetragen (und ihn neu geladen)?') {
    $confFile = Join-Path $Bin 'service.conf'
    [IO.File]::AppendAllText($confFile, "env.BSA_PROXY_SECRET_FILE=$ProxySecretFile`r`n", (New-Object System.Text.UTF8Encoding($false)))
    Restart-Service -Name $SvcName -ErrorAction SilentlyContinue
    if ((Get-Service -Name $SvcName).Status -ne 'Running') { Die "Der Dienst startet nicht. Protokoll: $Logs\backsaide2.log.err" }
    Say 'backsAIde glaubt weitergegebene Absenderadressen jetzt nur noch mit dem Geheimnis des Webservers.'
  } else {
    Say 'Dann vertraut backsAIde dem Webserver wie bisher (Warnung im Protokoll). Später: Zeile eintragen, Installer erneut starten.'
  }
}

Step 'Fertig'
if ($Mode -eq 'home') {
  $PortPart = if ($HomePort -ne 443) { ":$HomePort" } else { '' }
  $Ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -match '^(192\.168|10)\.' } | Select-Object -First 1).IPAddress
  Say ("Adresse:        https://$Domain$PortPart" + $(if ($Ip) { "  oder  https://$Ip$PortPart" } else { '' }))
  Say ("Fingerabdruck:  " + (($Pin.Substring(0, 16) -split '(.{4})' | Where-Object { $_ }) -join ' ') + ' …  (zum Vergleichen, steht auch in backsAIde unter Menü, Schlüssel, Reiter „Gerät verbinden“)')
  Say '  Der Browser warnt beim ersten Aufruf, weil der Server sein Zertifikat selbst ausstellt: Erweitert, Weiter.'
  Say '  Das Handy verbindest du per QR-Code (Menü, Schlüssel, Reiter „Gerät verbinden“). Im Router für diesen Rechner'
  Say '  am besten immer dieselbe IP-Adresse einstellen. Claude geht nur am PC (Claude Code, Claude Desktop), siehe Anleitung.'
} else {
Say "Adresse:        https://$Domain"
Say "Für Claude:     https://$Domain/mcp  (in Claude: Einstellungen, Konnektoren, eigenen Konnektor hinzufügen)"
}
Say "Dienst:         Dienste (services.msc), ""backsAIde"" (startet mit Windows, Konto $SvcAccount)"
Say "Protokoll:      $Logs"
Say 'backsAIde ist freie Software (AGPL-3.0-or-later): kostenlos für alle, ohne Gewährleistung, soweit gesetzlich zulässig. Keine Telemetrie.'
Stop-Transcript | Out-Null
Read-Host 'Enter zum Beenden'
