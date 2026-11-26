# Removes backsAIde from a Windows server: service, firewall rules, program files. The notes (data folder) stay unless
# the owner types LÖSCHEN; they are encrypted and can be used again by a new installation with the old access key.
# Start with BacksAIde-Server-Deinstallieren.cmd (asks for administrator rights).
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:ProgramData 'backsAIde2'
$SvcName = 'backsAIde'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Bitte mit Administratorrechten starten (BacksAIde-Server-Deinstallieren.cmd).' -ForegroundColor Red; Read-Host 'Enter zum Beenden'; exit 1 }

Write-Host ''
Write-Host 'backsAIde vom Server entfernen' -ForegroundColor Cyan
Write-Host 'Entfernt werden: der Dienst „backsAIde“, die Firewall-Regeln und die Programmdateien.'
Write-Host "Deine Notizen bleiben in $Root\data, außer du tippst unten LÖSCHEN."
if ((Read-Host 'Fortfahren? [j/n]') -notin @('j', 'J', 'ja', 'Ja')) { exit 0 }

if (Get-Service -Name $SvcName -ErrorAction SilentlyContinue) {
  Stop-Service -Name $SvcName -Force -ErrorAction SilentlyContinue
  & sc.exe delete $SvcName | Out-Null
  Write-Host 'Dienst entfernt.'
}
if (Get-ScheduledTask -TaskName $SvcName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $SvcName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $SvcName -Confirm:$false
  Write-Host 'Frühere Aufgabe in der Aufgabenplanung entfernt.'
}
$progFile = Join-Path $Root 'program\backsaide-server.cjs'
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($progFile) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
foreach ($r in @('backsAIde HTTPS', 'backsAIde HTTP (Zertifikat)', 'backsAIde Heimnetz')) { Get-NetFirewallRule -DisplayName $r -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
Write-Host 'Firewall-Regeln entfernt.'
Start-Sleep -Seconds 2
foreach ($d in @('bin', 'program', 'node', 'logs')) {
  $p = Join-Path $Root $d
  if (Test-Path $p) { Remove-Item -Recurse -Force $p }
}
Write-Host 'Programmdateien entfernt.'

$data = Join-Path $Root 'data'
if (Test-Path $data) {
  Write-Host ''
  Write-Host 'Sollen auch deine Notizen gelöscht werden? Das lässt sich nicht rückgängig machen.' -ForegroundColor Yellow
  Write-Host 'Mach vorher im Browser einen Export (Menü, Über backsAIde und Export), wenn du sie behalten willst.'
  if ((Read-Host 'Zum endgültigen Löschen LÖSCHEN eintippen, sonst nur Enter') -ceq 'LÖSCHEN') {
    Remove-Item -Recurse -Force $Root
    Write-Host 'Notizen und Ordner gelöscht.'
  } else {
    Write-Host "Notizen bleiben in $data."
  }
}
Read-Host 'Fertig. Enter zum Beenden'
