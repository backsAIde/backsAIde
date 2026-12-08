# backsAIde Rechner-Agent 7.4: the symbol in the notification area. No console window anywhere: started by
# "backsAIde Rechner.vbs" (wscript, hidden), it starts the agent itself hidden and shows its state.
# Pairing without a console: menu "Koppeln ..." takes the pairing text copied in backsAIde (Menü > Schlüssel > Gerät
# verbinden > Rechner für den Agenten). Review 7.4 (finding 1): no automatic pick-up of files, the address is checked
# strictly and only its host is shown, so a planted text cannot pose as the person's own server.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $env:LOCALAPPDATA 'backsAIde-Rechner.log'
$cfgDir = Join-Path $env:APPDATA 'backsAIde-Rechner'
$bundle = Join-Path $dir 'backsaide-server.cjs'
# The agent of THIS installation (full path), so a test copy or an old version is never taken for it.
$marker = "$bundle`" rechner start"
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'backsAIde Rechner.lnk'
$launcher = Join-Path $dir 'backsAIde Rechner.vbs'
$title = 'backsAIde Rechner'

$created = $false
# One symbol per installation folder (a test copy beside the real one does not block it).
$mutexName = 'Local\backsAIdeRechnerTray-' + [BitConverter]::ToString([Security.Cryptography.SHA1]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($dir.ToLowerInvariant()))).Replace('-', '').Substring(0, 12)
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$created)
if (-not $created) { exit }

function Get-Node {
  $own = Join-Path $dir 'node\node.exe'
  if (Test-Path $own) { return $own }
  $c = Get-Command node -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  return $null
}

function Test-Paired { Test-Path (Join-Path $cfgDir 'rechner.json') }

# Icons: the violet of the logo when connected, grey when off. Drawn here, no extra files.
function New-DotIcon([System.Drawing.Color]$color) {
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.FillEllipse((New-Object System.Drawing.SolidBrush $color), 0, 0, 15, 15)
  $f = New-Object System.Drawing.Font 'Segoe UI', 7.5, ([System.Drawing.FontStyle]::Bold)
  $g.DrawString('b', $f, [System.Drawing.Brushes]::White, 2.5, 0.5)
  $g.Dispose()
  [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}
$iconOn = New-DotIcon ([System.Drawing.Color]::FromArgb(110, 86, 207))
$iconOff = New-DotIcon ([System.Drawing.Color]::FromArgb(140, 138, 148))

$script:agentPid = $null
$script:stopping = $false
$script:fails = 0

function Find-Agent {
  Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*$marker*" } | Select-Object -First 1
}

function Invoke-Node([string[]]$arguments) {
  $node = Get-Node
  if (-not $node) { return @{ code = -1; text = 'Node.js fehlt.' } }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $node
  $psi.Arguments = (@("`"$bundle`"") + ($arguments | ForEach-Object { '"' + ($_ -replace '"', '') + '"' })) -join ' '
  $psi.WorkingDirectory = $dir
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $p = [System.Diagnostics.Process]::Start($psi)
  $out = $p.StandardOutput.ReadToEnd() + $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  return @{ code = $p.ExitCode; text = $out.Trim() }
}

function Start-Agent {
  $found = Find-Agent
  if ($found) { $script:agentPid = $found.ProcessId; return }
  if (-not (Test-Paired)) { return }
  $node = Get-Node
  if (-not $node) {
    $tray.ShowBalloonTip(8000, $title, 'Node.js fehlt. Bitte das Paket neu installieren.', 'Error')
    return
  }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $env:ComSpec
  # cmd only appends the output to the log; CreateNoWindow keeps everything invisible.
  $psi.Arguments = "/d /c `"`"$node`" `"$bundle`" rechner start >> `"$log`" 2>&1`""
  $psi.WorkingDirectory = $dir
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  [System.Diagnostics.Process]::Start($psi) | Out-Null
  Start-Sleep -Milliseconds 1500
  $found = Find-Agent
  if ($found) { $script:agentPid = $found.ProcessId }
}

function Stop-Agent {
  $found = Find-Agent
  if ($found) { Stop-Process -Id $found.ProcessId -Force -ErrorAction SilentlyContinue }
  $script:agentPid = $null
}

function Get-LastStatus {
  if (-not (Test-Paired)) { return 'Noch nicht gekoppelt.' }
  if (-not (Test-Path $log)) { return 'Startet …' }
  $line = Get-Content $log -Tail 40 -Encoding UTF8 | Where-Object { $_ -match 'Verbunden|getrennt|Fehler|Sitzung|abgelehnt|nimmt|nicht erreichbar' } | Select-Object -Last 1
  if ($line) { $line } else { 'Läuft.' }
}

function Confirm-Box([string]$text) {
  [System.Windows.Forms.MessageBox]::Show($text, $title, 'YesNo', 'Question') -eq 'Yes'
}

# The pairing text from backsAIde: "backsAIde-Rechner <address> <code> [<fingerprint>] [ausweis:<identity>]" (the
# identity since 8.5.0). Returns $null when anything
# looks wrong. The address is reduced to scheme://host[:port]: no user part before "@" (a host could hide behind it),
# no path, query or fragment, https only (http only on this computer, for tests).
function ConvertFrom-PairText([string]$text) {
  if (-not $text) { return $null }
  if ($text -match '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]') { return $null }
  $parts = @($text.Trim() -split '\s+')
  if ($parts.Count -lt 3 -or $parts.Count -gt 5 -or $parts[0] -ne 'backsAIde-Rechner') { return $null }
  $u = $null
  if (-not [Uri]::TryCreate($parts[1], [UriKind]::Absolute, [ref]$u)) { return $null }
  $local = $u.Host -eq 'localhost' -or $u.Host -eq '127.0.0.1' -or $u.Host -eq '[::1]'
  if (-not ($u.Scheme -eq 'https' -or ($u.Scheme -eq 'http' -and $local))) { return $null }
  if ($u.UserInfo -or $u.AbsolutePath -ne '/' -or $u.Query -or $u.Fragment -or $parts[1] -match '[\@]') { return $null }
  $code = $parts[2]
  if ($code -notmatch '^[A-Za-z0-9][A-Za-z0-9-]{3,19}$') { return $null }
  $pin = ''; $ausweis = ''
  foreach ($w in @($parts | Select-Object -Skip 3)) {
    if ($w -match '^ausweis:([A-Za-z0-9_-]{43})$') { if ($ausweis) { return $null }; $ausweis = $Matches[1] }
    elseif ($w -match '^[A-Za-z0-9_-]{43}$') { if ($pin) { return $null }; $pin = $w }
    else { return $null }
  }
  return @{ url = "$($u.Scheme)://$($u.Authority)"; host = $u.Authority; code = $code; pin = $pin; ausweis = $ausweis; text = $text.Trim() }
}

function Invoke-Pair($p, [bool]$allowBash = $false) {
  $a = @('rechner', 'koppeln', $p.url, $p.code)
  if ($p.pin) { $a += @('--pin', $p.pin) }
  if ($p.ausweis) { $a += @('--ausweis', $p.ausweis) }
  # 8.2 (security review 8.2, D3): commands on this PC stay blocked for Claude unless allowed here. 8.6.0: PowerShell,
  # Bash and Monitor (background commands) always together.
  if ($allowBash) { $a += @('--erlauben', 'Bash,PowerShell,Monitor') }
  $r = Invoke-Node $a
  if ($r.code -eq 0) {
    $script:fails = 0; $script:stopping = $false
    # The code is used up, but it should not stay in the clipboard either.
    try { if ([System.Windows.Forms.Clipboard]::GetText().Trim() -eq $p.text) { [System.Windows.Forms.Clipboard]::Clear() } } catch { }
    $tray.ShowBalloonTip(6000, $title, 'Gekoppelt. Claude-Sitzungen aus dem Cockpit laufen jetzt auf diesem Rechner.', 'Info')
    # 7.5.1: a running agent still holds the old pairing (and its open connection to the old server); restart it, or
    # it stays with the old server until that connection breaks. Found in the installer test on a test VM.
    Restart-Agent
    return $true
  }
  [System.Windows.Forms.MessageBox]::Show($r.text, $title, 'OK', 'Warning') | Out-Null
  return $false
}

function Show-PairDialog {
  $f = New-Object System.Windows.Forms.Form
  $f.Text = 'backsAIde Rechner koppeln'; $f.StartPosition = 'CenterScreen'; $f.FormBorderStyle = 'FixedDialog'
  $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.ClientSize = New-Object System.Drawing.Size(480, 290); $f.TopMost = $true
  $f.Font = New-Object System.Drawing.Font 'Segoe UI', 9.5
  $hint = New-Object System.Windows.Forms.Label
  $hint.Text = 'In backsAIde: Menü › Schlüssel › Gerät verbinden › „Rechner für den Agenten“ und „Koppel-Text kopieren“. Dann hier einfügen (Strg+V).'
  $hint.SetBounds(14, 10, 452, 40)
  $box = New-Object System.Windows.Forms.TextBox; $box.SetBounds(14, 54, 452, 24)
  $who = New-Object System.Windows.Forms.Label; $who.SetBounds(14, 92, 452, 64)
  $who.Font = New-Object System.Drawing.Font 'Segoe UI', 11, ([System.Drawing.FontStyle]::Bold)
  $warn = New-Object System.Windows.Forms.Label; $warn.SetBounds(14, 158, 452, 40)
  $warn.Text = 'Nur verbinden, wenn das genau die Adresse deines eigenen backsAIde-Servers ist. Dieser Server kann danach Claude auf diesem Rechner starten.'
  $bash = New-Object System.Windows.Forms.CheckBox; $bash.SetBounds(14, 202, 452, 36); $bash.Checked = $false
  $bash.Text = 'Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash). Ohne Haken bleibt das gesperrt.'
  $ok = New-Object System.Windows.Forms.Button; $ok.Text = 'Verbinden'; $ok.SetBounds(286, 248, 86, 30); $ok.DialogResult = 'OK'; $ok.Enabled = $false
  $no = New-Object System.Windows.Forms.Button; $no.Text = 'Abbrechen'; $no.SetBounds(380, 248, 86, 30); $no.DialogResult = 'Cancel'
  $update = {
    $p = ConvertFrom-PairText $box.Text
    if ($p) { $who.Text = "Server: $($p.host)"; $who.ForeColor = [System.Drawing.Color]::FromArgb(85, 64, 185); $ok.Enabled = $true }
    elseif ($box.Text.Trim()) { $who.Text = 'Das ist kein gültiger Koppel-Text.'; $who.ForeColor = [System.Drawing.Color]::FromArgb(180, 40, 50); $ok.Enabled = $false }
    else { $who.Text = ''; $ok.Enabled = $false }
  }
  $box.add_TextChanged($update)
  $f.Controls.AddRange(@($hint, $box, $who, $warn, $bash, $ok, $no)); $f.AcceptButton = $ok; $f.CancelButton = $no
  # A copied pairing text is filled in, but still only used after "Verbinden".
  try { $clip = [System.Windows.Forms.Clipboard]::GetText(); if ($clip -and $clip.Trim().StartsWith('backsAIde-Rechner ') -and $clip.Length -lt 300) { $box.Text = $clip.Trim() } } catch { }
  & $update
  if ($f.ShowDialog() -eq 'OK') {
    $p = ConvertFrom-PairText $box.Text
    if ($p) { Invoke-Pair $p $bash.Checked | Out-Null }
  }
  $f.Dispose()
}

# 8.2.1: are commands blocked for Claude on this computer? Read only for the menu's check mark (the file holds no secret
# in clear text); a missing list means the default (blocked), like the agent's own loader. 8.6.0: one of Bash,
# PowerShell, Monitor in the list means blocked (a list from before 8.6.0 holds only Bash).
function Test-BashBlocked {
  try {
    $j = Get-Content (Join-Path $cfgDir 'rechner.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($null -ne $j.blocked) { return [bool](@($j.blocked) | Where-Object { @('Bash', 'PowerShell', 'Monitor') -contains $_ }) }
  } catch { }
  return $true
}

# 8.2.1: allow or block commands on this PC (8.6.0: PowerShell, Bash and Monitor together) here, without pairing again. The agent reads the list at every
# session start: running sessions stay as they were started, nothing is restarted.
function Set-Bash([bool]$allow) {
  $q = if ($allow) { 'Claude darf dann auf diesem PC Befehle ausführen (Programme starten, bauen, Git, Skripte), sobald eine Sitzung aus dem Cockpit läuft. Jede Sitzung fragt weiter nach dem Code deiner Authenticator-App. Einschalten?' } else { 'Befehle für Claude auf diesem PC wieder sperren?' }
  if (-not (Confirm-Box $q)) { return }
  $r = Invoke-Node @('rechner', 'werkzeuge', $(if ($allow) { '--erlauben' } else { '--sperren' }), 'Bash,PowerShell,Monitor')
  if ($r.code -ne 0) { [System.Windows.Forms.MessageBox]::Show($r.text, $title, 'OK', 'Warning') | Out-Null; return }
  $tray.ShowBalloonTip(5000, $title, $(if ($allow) { 'Claude darf ab der nächsten Sitzung auf diesem PC Befehle ausführen.' } else { 'Befehle für Claude auf diesem PC sind ab der nächsten Sitzung gesperrt.' }), 'Info')
}

function Restart-Agent {
  $script:stopping = $true; Stop-Agent; Start-Sleep -Milliseconds 800; $script:stopping = $false; $script:fails = 0; Start-Agent
}

function Set-Autostart([bool]$on) {
  if ($on) {
    $ws = New-Object -ComObject WScript.Shell
    $s = $ws.CreateShortcut($startup)
    $s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
    $s.Arguments = "`"$launcher`""
    $s.WorkingDirectory = $dir
    $s.Description = 'backsAIde Rechner-Agent (Symbol im Infobereich)'
    $s.Save()
  } else {
    Remove-Item $startup -Force -ErrorAction SilentlyContinue
  }
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $iconOff
$tray.Text = $title
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$itemStatus = $menu.Items.Add('Status wird geprüft …'); $itemStatus.Enabled = $false
$menu.Items.Add('-') | Out-Null
$itemPair = $menu.Items.Add('Koppeln …')
$itemLog = $menu.Items.Add('Protokoll öffnen')
$itemRestart = $menu.Items.Add('Neu starten')
$itemStop = $menu.Items.Add('Agent anhalten')
$itemAuto = New-Object System.Windows.Forms.ToolStripMenuItem 'Mit Windows starten'
$itemAuto.CheckOnClick = $true
$itemAuto.Checked = Test-Path $startup
$menu.Items.Add($itemAuto) | Out-Null
# 8.2.1: commands on/off here (the menu reads the stored list each time it opens).
$itemBash = New-Object System.Windows.Forms.ToolStripMenuItem 'Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)'
$menu.Items.Add($itemBash) | Out-Null
$itemUnpair = $menu.Items.Add('Entkoppeln …')
$menu.Items.Add('-') | Out-Null
$itemExit = $menu.Items.Add('Beenden')
$tray.ContextMenuStrip = $menu

$warnEnd = 'Laufende Claude-Sitzungen auf diesem Rechner werden dabei beendet. Fortfahren?'
$itemPair.add_Click({ Show-PairDialog })
$itemLog.add_Click({ if (Test-Path $log) { Start-Process notepad.exe $log } })
$itemRestart.add_Click({ if (Confirm-Box $warnEnd) { Restart-Agent } })
$itemStop.add_Click({ if (Confirm-Box $warnEnd) { $script:stopping = $true; Stop-Agent } })
$itemAuto.add_CheckedChanged({ Set-Autostart $itemAuto.Checked })
$menu.add_Opening({ $p = Test-Paired; $itemBash.Enabled = $p; $itemBash.Checked = $p -and -not (Test-BashBlocked) })
$itemBash.add_Click({ Set-Bash (-not $itemBash.Checked) })
$itemUnpair.add_Click({
  if (Confirm-Box "Diesen Rechner von backsAIde trennen? Der Server widerruft seine Schlüssel. $warnEnd") {
    $script:stopping = $true; Stop-Agent
    $r = Invoke-Node @('rechner', 'trennen')
    [System.Windows.Forms.MessageBox]::Show($r.text, $title, 'OK', 'Information') | Out-Null
  }
})
$itemExit.add_Click({
  if (Confirm-Box "Agent und Symbol beenden? $warnEnd") { $script:stopping = $true; Stop-Agent; $tray.Visible = $false; [System.Windows.Forms.Application]::Exit() }
})
$tray.add_MouseClick({ param($s, $e) if ($e.Button -eq 'Left') { $tray.ShowBalloonTip(5000, $title, (Get-LastStatus), 'Info') } })

# Every 5 seconds: icon and status, restart a crashed agent (at most three tries).
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({
  $alive = $script:agentPid -and (Get-Process -Id $script:agentPid -ErrorAction SilentlyContinue)
  if (-not $alive) {
    $found = Find-Agent
    if ($found) { $script:agentPid = $found.ProcessId; $alive = $true }
  }
  $itemUnpair.Enabled = Test-Paired
  if ($alive) {
    $tray.Icon = $iconOn
    $tray.Text = 'backsAIde Rechner: läuft'
    $st = Get-LastStatus
    $itemStatus.Text = $st
    $itemStop.Enabled = $true
    $script:fails = 0
    # 8.5.0: the agent woke the server and it still does not answer: say it once (until it is back).
    if ($st -match 'nicht nach dem Aufwecken') {
      if (-not $script:offShown) { $script:offShown = $true; $tray.ShowBalloonTip(10000, $title, 'Dein backsAIde-Server antwortet nicht, auch nicht nach dem Aufwecken. Er ist vermutlich ganz aus oder ohne Netz. Der Agent versucht es weiter.', 'Warning') }
    } else { $script:offShown = $false }
    return
  }
  $tray.Icon = $iconOff
  $tray.Text = 'backsAIde Rechner: aus'
  $itemStop.Enabled = $false
  if (-not (Test-Paired)) { $itemStatus.Text = 'Noch nicht gekoppelt: „Koppeln …“ wählen.'; return }
  if ($script:stopping) { $itemStatus.Text = 'Angehalten. „Neu starten“ startet ihn wieder.'; return }
  $script:fails++
  # 7.4.3: after a server restart the server stays locked until someone signs in, and the agent ends at once. Three
  # quick tries, then one try a minute, never give up for good.
  if ($script:fails -gt 3) {
    $itemStatus.Text = 'Server nicht erreichbar. Neuer Versuch jede Minute.'
    if ($script:fails -eq 4) { $tray.ShowBalloonTip(8000, $title, 'Der Server ist nicht erreichbar (nach einem Neustart erst einmal in backsAIde anmelden). Der Agent versucht es jede Minute neu.', 'Warning') }
    if (($script:fails % 12) -ne 0) { return }
  }
  Start-Agent
})

if (-not (Test-Paired)) { $tray.ShowBalloonTip(8000, $title, 'Noch nicht gekoppelt. In backsAIde „Rechner für den Agenten“ wählen, Koppel-Text kopieren, dann hier Rechtsklick › Koppeln …', 'Info') }
Start-Agent
$timer.Start()
[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex()
