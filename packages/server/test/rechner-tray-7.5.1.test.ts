import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 7.5.1: after "Koppeln …" the tray only started the agent when none was running, so a running agent kept the old
 * pairing and stayed with the old server. 9.1.2: the symbol is a C# program (RechnerApp.cs) instead of PowerShell;
 * the same rules are checked there, and the pairing text check runs for real (compiled with the C# compiler of Windows).
 */

const SRC = fileURLToPath(new URL('../rechner-windows/RechnerApp.cs', import.meta.url));
const app = readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
const body = (name: string): string => {
  const i = app.indexOf(name);
  assert.ok(i >= 0, name);
  const open = app.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < app.length; j++) {
    if (app[j] === '{') depth++;
    else if (app[j] === '}' && --depth === 0) return app.slice(open + 1, j);
  }
  return '';
};

test('a successful pairing stops the running agent before it starts it again', () => {
  const pair = body('bool Pair(PairText p, bool allowCommands)');
  const ok = pair.slice(pair.indexOf('if (r.Code == 0)'), pair.indexOf('return true;'));
  assert.match(ok, /RestartAgent\(\);/, 'restart after pairing');
  const restart = body('void RestartAgent()');
  const stop = restart.indexOf('StopAgent()');
  const start = restart.indexOf('StartAgent()');
  assert.ok(stop >= 0, 'StopAgent in the restart');
  assert.ok(start > stop, 'StartAgent after StopAgent');
  // 8.2 (D3): commands stay blocked unless the box in the pairing window is ticked (unticked by default).
  assert.match(app, /commands\.Checked = false;/);
  assert.match(body('public static List<string> Args(PairText p, bool allowCommands)'), /if \(allowCommands\) \{ a\.Add\("--erlauben"\); a\.Add\("Bash,PowerShell,Monitor"\); \}/);
});

test('8.2.1: the symbol switches all commands with one change, unchecked unless the stored list allows it', () => {
  assert.match(app, /"rechner", "werkzeuge", allow \? "--erlauben" : "--sperren", "Bash,PowerShell,Monitor"/);
  assert.match(app, /itemCommands\.Checked = p && !CommandsBlocked\(\);/);
  const t = body('public static bool CommandsBlocked(string json)');
  assert.match(t, /return true;\s*$/, 'unreadable or missing list counts as blocked');
});

test('9.1.2: no script chain and no self-installing program: the symbol only starts and watches its own agent', () => {
  const code = app.replace(/^\s*\/\/.*$/gm, '');
  // ("PowerShell" and "Bash" are names of Claude's tools here,.)
  assert.ok(!/powershell\.exe|wscript\.exe|-ExecutionPolicy|cmd\.exe|ComSpec/i.test(code), 'no PowerShell, wscript or cmd program anywhere');
  // Security suites call a program that copies itself, writes the uninstall entry or stops other processes a dropper:
  // installing, removing and cleaning up 7.4 to 9.1.1 is the installer's work (rechner-setup.iss).
  assert.ok(!/CopyTree|File\.Copy|SetValue|CreateSubKey|DeleteSubKey|Win32_Process|ManagementObject|GetProcessesByName|Directory\.Delete/.test(code), 'nothing an installer does');
  assert.match(body('void StartAgent()'), /" --symbol " \+ Process\.GetCurrentProcess\(\)\.Id/, 'the agent ends with the symbol');
  assert.ok(!/DllImport/.test(code), 'no direct system calls');
  // VirusTotal 10.12.2026: Microsoft rated the symbol Wacatac.B!ml only for writing its own Autostart shortcut through
  // WScript.Shell; the installer makes it, the symbol only moves it.
  assert.ok(!/WScript|GetTypeFromProgID|dynamic /.test(code), 'no scripting COM object');
  assert.match(body('void SetAutostart(bool on)'), /File\.Move\(from, to\);/);
  assert.match(body('static void Main(string[] args)'), /if \(Elevated\(\)\)/);
  const start = body('void StartAgent()');
  assert.match(start, /Agent\.Psi\(dir, "rechner start --protokoll "/);
  assert.match(body('public static ProcessStartInfo Psi(string dir, string args)'), /psi\.CreateNoWindow = true;/);
  for (const f of ['rechner-tray.ps1', 'install.ps1', 'Installieren.vbs', 'Deinstallieren.vbs', 'backsAIde Rechner.vbs']) {
    assert.ok(!existsSync(fileURLToPath(new URL(`../rechner-windows/${f}`, import.meta.url))), `${f} is gone`);
  }
});

test('9.1.2: the installer installs as usual, starts the symbol with normal rights and ends it through its event', () => {
  const nsi = readFileSync(fileURLToPath(new URL('../rechner-windows/rechner-setup.nsi', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
  // Per user only: an admin install puts the Autostart shortcut into the profile of whoever typed the admin password.
  assert.match(nsi, /^RequestExecutionLevel user$/m);
  assert.ok(!/SetShellVarContext|(Write|Delete)Reg\w+ HKLM|RequestExecutionLevel (admin|highest)/.test(nsi), 'no install for all users');
  assert.deepEqual(nsi.split('\n').filter((l) => /^\s*Exec(Wait|Shell)? /.test(l)).map((l) => l.trim()), ["Exec '\"$INSTDIR\\${EXE}\"'"], 'starts the symbol and nothing else');
  // Started as administrator (29.12.2026: the symbol refused to run): it is not started, the person is told how.
  assert.match(nsi, /\$\{If\} \$0 == "Admin"\n {2}\$\{AndIf\} \$1 <> 0\n {4}MessageBox [^\n]*"\$\(StartIt\)" \/SD IDOK\n {2}\$\{Else\}\n {4}Exec /);
  const event = (/QuitEvent = "([^"]+)";/.exec(app)?.[1] ?? '').replace(/\\\\/g, '\\');
  assert.equal(event, 'Local\\backsAIdeRechnerQuit');
  assert.ok(nsi.includes(`OpenEventW(i 0x0002, i 0, w "${event}")`), 'the installer sets the same event');
  assert.match(nsi, /^Section "\$\(Autostart\)" SecAutostart\n {2}CreateShortcut "\$SMSTARTUP\\\$\{LNK\}"/m);
  assert.ok(nsi.includes('!define PARKED "$APPDATA\\backsAIde-Rechner\\Autostart aus"'));
  assert.ok(app.includes('Path.Combine(CfgDir, "Autostart aus", "backsAIde Rechner.lnk")'), 'symbol and installer use the same place');
  // 9.2.1: the installation made with Inno Setup is taken over in its folder, only its entry and uninstaller go.
  assert.match(nsi, /DeleteRegKey HKCU "\$\{INNOKEY\}"/);
  // Only the program folder of 7.4 to 9.1.1 is removed as a whole; the uninstaller deletes the installed files, one by one.
  assert.deepEqual(nsi.match(/RMDir \/r .*/g), ['RMDir /r "${OLDDIR}"']);
  assert.ok(!/taskkill|KillProc|nsExec/i.test(nsi), 'the installer does not stop programs behind the back of the person');
});

const csc = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

test('9.1.2: the pairing text is checked as strictly as before (compiled and run)', { skip: process.platform !== 'win32' || !existsSync(csc) ? 'needs the C# compiler of Windows' : false }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bsa-pair-'));
  try {
    writeFileSync(join(dir, 'Check.cs'), [
      'using System;',
      'static class Check {',
      '  [STAThread] static void Main() {',
      '    string line;',
      '    while ((line = Console.In.ReadLine()) != null) {',
      '      var p = BacksAIde.Rechner.Pairing.Parse(line.Replace("<BEL>", "\\u0007"));',
      '      Console.Out.WriteLine(p == null ? "-" : (p.Url + "|" + p.Host + "|" + p.Code + "|" + p.Pin + "|" + p.Ausweis + "|" + string.Join(",", BacksAIde.Rechner.Pairing.Args(p, false))));',
      '    }',
      '  }',
      '}',
    ].join('\n'));
    const exe = join(dir, 'check.exe');
    execFileSync(csc, ['/nologo', '/target:exe', '/codepage:65001', `/out:${exe}`, '/main:Check', '/r:System.Web.Extensions.dll', '/r:System.Core.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', SRC, join(dir, 'Check.cs')]);
    const pin = 'A'.repeat(43);
    const aus = 'b'.repeat(43);
    const cases: [string, string][] = [
      ['backsAIde-Rechner https://notizen.example.de ABCD-1234', 'https://notizen.example.de|notizen.example.de|ABCD-1234|||rechner,koppeln,https://notizen.example.de,ABCD-1234'],
      [`backsAIde-Rechner https://notizen.example.de:8443/ ABCD-1234 ${pin} ausweis:${aus}`, `https://notizen.example.de:8443|notizen.example.de:8443|ABCD-1234|${pin}|${aus}|rechner,koppeln,https://notizen.example.de:8443,ABCD-1234,--pin,${pin},--ausweis,${aus}`],
      ['backsAIde-Rechner http://localhost:4000 ABCD-1234', 'http://localhost:4000|localhost:4000|ABCD-1234|||rechner,koppeln,http://localhost:4000,ABCD-1234'],
      ['backsAIde-Rechner http://notizen.example.de ABCD-1234', '-'], // http only on this computer
      ['backsAIde-Rechner https://user@evil.example ABCD-1234', '-'], // a host hidden behind "@"
      ['backsAIde-Rechner https://evil.example@notizen.example.de ABCD-1234', '-'],
      ['backsAIde-Rechner https://notizen.example.de/pfad ABCD-1234', '-'],
      ['backsAIde-Rechner https://notizen.example.de/?x=1 ABCD-1234', '-'],
      ['backsAIde-Rechner https://notizen.example.de/#a ABCD-1234', '-'],
      ['backsAIde-Rechner https://notizen.example.de AB', '-'], // code too short
      ['backsAIde-Rechner https://notizen.example.de -ABC1234', '-'],
      [`backsAIde-Rechner https://notizen.example.de ABCD-1234 ${pin} ${pin}`, '-'], // two fingerprints
      [`backsAIde-Rechner https://notizen.example.de ABCD-1234 ausweis:${aus} ausweis:${aus}`, '-'],
      ['backsAIde-Rechner https://notizen.example.de ABCD-1234 zu kurz', '-'],
      ['Rechner https://notizen.example.de ABCD-1234', '-'],
      ['backsAIde-Rechner https://notizen.example.de ABCD-1234<BEL>', '-'], // control character
      ['backsAIde-Rechner ftp://notizen.example.de ABCD-1234', '-'],
      ['', '-'],
    ];
    const out = execFileSync(exe, { input: `${cases.map((c) => c[0]).join('\n')}\n` }).toString().replace(/\r/g, '').split('\n');
    cases.forEach(([input, want], i) => assert.equal(out[i], want, input));
    // The stored block list: a missing or damaged list keeps commands blocked.
    writeFileSync(join(dir, 'Blocked.cs'), [
      'using System;',
      'static class Blocked { static void Main() {',
      '  foreach (var j in new[] { "{\\"blocked\\":[]}", "{\\"blocked\\":[\\"Read\\"]}", "{\\"blocked\\":[\\"Monitor\\"]}", "{}", "kaputt", "{\\"blocked\\":\\"Bash\\"}" })',
      '    Console.Out.WriteLine(BacksAIde.Rechner.Pairing.CommandsBlocked(j));',
      '} }',
    ].join('\n'));
    const exe2 = join(dir, 'blocked.exe');
    execFileSync(csc, ['/nologo', '/target:exe', '/codepage:65001', `/out:${exe2}`, '/main:Blocked', '/r:System.Web.Extensions.dll', '/r:System.Core.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', SRC, join(dir, 'Blocked.cs')]);
    assert.deepEqual(execFileSync(exe2).toString().trim().split(/\r?\n/), ['False', 'False', 'True', 'True', 'True', 'True']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('9.1.2 security review: an argument cannot end its quotes early, and Notepad comes from the system folder', { skip: process.platform !== 'win32' || !existsSync(csc) ? 'needs the C# compiler of Windows' : false }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bsa-quote-'));
  try {
    // Quote() builds the command line; the started program must get back exactly the value (without quotes).
    writeFileSync(join(dir, 'Q.cs'), [
      'using System; using System.Diagnostics;',
      'static class Q {',
      '  static void Main(string[] a) {',
      '    if (a.Length > 0 && a[0] == "echo") { for (int i = 1; i < a.Length; i++) Console.Out.WriteLine("[" + a[i] + "]"); return; }',
      '    string line; var self = System.Reflection.Assembly.GetExecutingAssembly().Location;',
      '    while ((line = Console.In.ReadLine()) != null) {',
      '      var psi = new ProcessStartInfo(self, "echo " + BacksAIde.Rechner.Program.Quote(line) + " next");',
      '      psi.UseShellExecute = false; psi.RedirectStandardOutput = true;',
      '      using (var p = Process.Start(psi)) { Console.Out.Write(p.StandardOutput.ReadToEnd()); p.WaitForExit(); }',
      '    }',
      '  }',
      '}',
    ].join('\n'));
    const exe = join(dir, 'q.exe');
    execFileSync(csc, ['/nologo', '/target:exe', '/codepage:65001', `/out:${exe}`, '/main:Q', '/r:System.Web.Extensions.dll', '/r:System.Core.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', SRC, join(dir, 'Q.cs')]);
    const input = [String.raw`C:\Ordner mit Leerzeichen\ `.trimEnd(), String.raw`D:\Daten\Agent\backsAIde-Rechner.log`, 'x"y --pin evil', 'plain'];
    const out = execFileSync(exe, { input: input.join('\n') + '\n' }).toString().trim().split(/\r?\n/);
    assert.deepEqual(out, [
      String.raw`[C:\Ordner mit Leerzeichen\]`, '[next]',
      String.raw`[D:\Daten\Agent\backsAIde-Rechner.log]`, '[next]',
      '[xy --pin evil]', '[next]',
      '[plain]', '[next]',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const app = readFileSync(SRC, 'utf8');
  assert.ok(app.includes('Path.Combine(Environment.SystemDirectory, "notepad.exe")'));
  assert.ok(!/Process\.Start\("notepad/.test(app));
});
