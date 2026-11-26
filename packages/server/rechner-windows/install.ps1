# backsAIde Rechner-Agent 7.4: install or remove for this Windows user. No admin rights, no console window
# (started hidden by Installieren.vbs / Deinstallieren.vbs). Installs to %LOCALAPPDATA%\Programs\backsAIde-Rechner,
# starts with Windows (shortcut in the user's Autostart folder, switchable in the symbol's menu) and starts the symbol.
param([switch]$Remove)
Add-Type -AssemblyName System.Windows.Forms
$title = 'backsAIde Rechner'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$target = Join-Path $env:LOCALAPPDATA 'Programs\backsAIde-Rechner'
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'backsAIde Rechner.lnk'
$menuLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'backsAIde Rechner.lnk'
# Review 7.4 (finding 2): the agent is started as "...\backsaide-server.cjs" rechner start (with a quote), the old 7.3
# files started it without one. Both forms are matched; one agent per Windows user is the rule, an older one is replaced.
$marker = 'backsaide-server.cjs*rechner start'

function Stop-All {
  # The symbol and the agent of this user (found by their command lines, nothing else is touched).
  Get-CimInstance Win32_Process -Filter "name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*-File*rechner-tray.ps1*' -and $_.ProcessId -ne $PID } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*$marker*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function New-Link([string]$path) {
  $ws = New-Object -ComObject WScript.Shell
  $s = $ws.CreateShortcut($path)
  $s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $s.Arguments = '"' + (Join-Path $target 'backsAIde Rechner.vbs') + '"'
  $s.WorkingDirectory = $target
  $s.Description = 'backsAIde Rechner-Agent (Symbol im Infobereich)'
  $s.Save()
}

$running = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*$marker*" }
$warn = if ($running) { "`n`nDer Agent läuft gerade: laufende Claude-Sitzungen auf diesem Rechner werden dabei beendet." } else { '' }

if ($Remove) {
  if ([System.Windows.Forms.MessageBox]::Show("Den backsAIde Rechner-Agenten von diesem Rechner entfernen?$warn", $title, 'YesNo', 'Question') -ne 'Yes') { exit }
  Stop-All
  # Review 7.4: offer to unpair first, so the server revokes this computer's keys.
  $node = Join-Path $target 'node\node.exe'
  if ((Test-Path (Join-Path $env:APPDATA 'backsAIde-Rechner\rechner.json')) -and (Test-Path $node)) {
    if ([System.Windows.Forms.MessageBox]::Show('Auch vom backsAIde-Server trennen? Dann widerruft der Server die Schlüssel dieses Rechners (empfohlen).', $title, 'YesNo', 'Question') -eq 'Yes') {
      $out = & $node (Join-Path $target 'backsaide-server.cjs') rechner trennen 2>&1 | Out-String
      [System.Windows.Forms.MessageBox]::Show($out.Trim(), $title, 'OK', 'Information') | Out-Null
    }
  }
  Remove-Item $startup, $menuLink -Force -ErrorAction SilentlyContinue
  # The program folder goes; the pairing (%APPDATA%\backsAIde-Rechner) and the work folder stay with the user.
  Start-Sleep -Milliseconds 800
  if ((Resolve-Path $src -ErrorAction SilentlyContinue).Path -eq (Resolve-Path $target -ErrorAction SilentlyContinue).Path) {
    Start-Process -WindowStyle Hidden -FilePath (Join-Path $env:WINDIR 'System32\cmd.exe') -ArgumentList "/d /c timeout /t 2 /nobreak >nul & rmdir /s /q `"$target`""
  } else {
    Remove-Item $target -Recurse -Force -ErrorAction SilentlyContinue
  }
  [System.Windows.Forms.MessageBox]::Show('Der backsAIde Rechner-Agent ist entfernt.', $title, 'OK', 'Information') | Out-Null
  exit
}

$ask = "Den backsAIde Rechner-Agenten für diesen Windows-Benutzer installieren?`n`nEr läuft unsichtbar im Hintergrund, zeigt sich als Symbol unten rechts und startet mit Windows (abschaltbar im Symbol-Menü). Keine Administratorrechte nötig.$warn"
if ([System.Windows.Forms.MessageBox]::Show($ask, $title, 'YesNo', 'Question') -ne 'Yes') { exit }
try {
  Stop-All
  Start-Sleep -Milliseconds 800
  New-Item -ItemType Directory -Force $target | Out-Null
  if ((Resolve-Path $src).Path -ne (Resolve-Path $target).Path) {
    Copy-Item -Path (Join-Path $src '*') -Destination $target -Recurse -Force
  }
  New-Link $startup
  New-Link $menuLink
  Start-Process -FilePath (Join-Path $env:WINDIR 'System32\wscript.exe') -ArgumentList ('"' + (Join-Path $target 'backsAIde Rechner.vbs') + '"')
  $paired = Test-Path (Join-Path $env:APPDATA 'backsAIde-Rechner\rechner.json')
  $next = if ($paired) { 'Die bestehende Kopplung wird weiter benutzt. Das Symbol unten rechts zeigt, ob der Agent verbunden ist.' } else { 'Jetzt koppeln: In backsAIde unter Menü › Schlüssel › Gerät verbinden auf „Rechner für den Agenten“ und „Koppel-Text kopieren“ klicken. Dann Rechtsklick auf das Symbol unten rechts › „Koppeln …“ und „Verbinden“.' }
  [System.Windows.Forms.MessageBox]::Show("Installiert.`n`n$next", $title, 'OK', 'Information') | Out-Null
} catch {
  [System.Windows.Forms.MessageBox]::Show("Die Installation ging nicht: $($_.Exception.Message)", $title, 'OK', 'Error') | Out-Null
}
