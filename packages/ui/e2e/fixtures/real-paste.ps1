# Real Windows paste for the cockpit test (like Wispr Flow: clipboard, then Ctrl+V as a real key press).
# Sends the keys only when the window in front is Playwright's browser showing the test page (its title carries the
# marker the test set), checked right before the key press; otherwise it stops (exit 3), so a key press never lands
# in another program. The clipboard's text is put back afterwards, also on an error (other content, e.g. an image,
# is not kept: a test machine only).
param(
  [Parameter(Mandatory = $true)][string]$TextBase64,
  [Parameter(Mandatory = $true)][string]$Marker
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
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextBase64))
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
if (-not (Test-Front)) { Write-Output 'WRONG_WINDOW'; exit 3 }
$old = $null
try { $old = Get-Clipboard -Raw } catch { $old = $null }
try {
  Set-Clipboard -Value $text
  if (-not (Test-Front)) { Write-Output 'WRONG_WINDOW'; exit 3 }
  Send-Chord @(0x11, 0x56)
  Start-Sleep -Milliseconds 1000
  Write-Output 'OK'
} finally {
  if ($null -ne $old) { Set-Clipboard -Value $old } else { [System.Windows.Forms.Clipboard]::Clear() }
}
