# Real Windows copy for the cockpit test: Ctrl+C as a real key press, then the clipboard's text as base64.
# Same guard as real-paste.ps1: keys go only to Playwright's browser showing the test page (marker in the title),
# checked right before the key press; otherwise it stops (exit 3). The clipboard's old text is put back afterwards.
param(
  [Parameter(Mandatory = $true)][string]$Marker,
  [ValidateSet('^c', '^+c')][string]$Keys = '^c'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class BsaFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@
function Get-FrontInfo {
  $h = [BsaFg]::GetForegroundWindow()
  $fgPid = [uint32]0
  [void][BsaFg]::GetWindowThreadProcessId($h, [ref]$fgPid)
  $title = New-Object System.Text.StringBuilder 512
  [void][BsaFg]::GetWindowText($h, $title, 512)
  $p = Get-Process -Id $fgPid -ErrorAction SilentlyContinue
  return "$($p.ProcessName) | $($title.ToString())"
}
function Send-Chord([byte[]]$Vks) {
  # Key by key with short pauses: SendKeys sends Ctrl and the key back to back, and Chrome then sometimes missed the Ctrl.
  foreach ($k in $Vks) { [BsaFg]::keybd_event($k, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
  [array]::Reverse($Vks)
  foreach ($k in $Vks) { [BsaFg]::keybd_event($k, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
}
function Test-Front {
  $h = [BsaFg]::GetForegroundWindow()
  $fgPid = [uint32]0
  [void][BsaFg]::GetWindowThreadProcessId($h, [ref]$fgPid)
  $title = New-Object System.Text.StringBuilder 512
  [void][BsaFg]::GetWindowText($h, $title, 512)
  $path = (Get-Process -Id $fgPid).Path
  return ($path -match 'ms-playwright') -and $title.ToString().Contains($Marker)
}
# Windows keeps a background window from taking the front by itself: activate the test's own browser window (found by
# the marker in its title, Playwright's browser only), then check again.
if (-not (Test-Front)) {
  $own = Get-Process | Where-Object { $_.Path -match 'ms-playwright' -and $_.MainWindowTitle.Contains($Marker) } | Select-Object -First 1
  if ($own) {
    # A lone Shift press (Alt would open Chrome's menu) lifts Windows' foreground lock for this process; only our own test window is raised.
    [BsaFg]::keybd_event(0x10, 0, 0, [UIntPtr]::Zero); [BsaFg]::keybd_event(0x10, 0, 2, [UIntPtr]::Zero)
    [void][BsaFg]::ShowWindow($own.MainWindowHandle, 9); [void][BsaFg]::SetForegroundWindow($own.MainWindowHandle)
    Start-Sleep -Milliseconds 500
  }
}
if (-not (Test-Front)) { Write-Output ('WRONG_WINDOW: ' + (Get-FrontInfo)); exit 3 }
$old = $null
try { $old = Get-Clipboard -Raw } catch { $old = $null }
try {
  Set-Clipboard -Value 'bsa-empty'
  if (-not (Test-Front)) { Write-Output 'WRONG_WINDOW'; exit 3 }
  if ($Keys -eq '^+c') { Send-Chord @(0x11, 0x10, 0x43) } else { Send-Chord @(0x11, 0x43) }
  Start-Sleep -Milliseconds 800
  $got = Get-Clipboard -Raw
  if ($null -eq $got) { $got = '' }
  Write-Output ('CLIP:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($got)))
} finally {
  if ($null -ne $old) { Set-Clipboard -Value $old } else { [System.Windows.Forms.Clipboard]::Clear() }
}
