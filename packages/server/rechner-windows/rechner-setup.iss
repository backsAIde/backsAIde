; backsAIde Rechner-Agent for Windows: the installer (Inno Setup 7, https://jrsoftware.org/isinfo.php).
; 9.1.2: a normal installer instead of a program that installs itself, so security suites see an ordinary setup.
; Built by scripts/build-rechner.mjs: ISCC /DAppVer=9.1.2 /DNumVer=9.1.2.0 /DSuffix= /DSrc=<staged folder> /O<out>.
; Installs per user (no administrator password); the program runs with the rights of the person.

#ifndef AppVer
  #error AppVer missing
#endif

[Setup]
AppId={{F0361BE0-6176-4378-86E8-135042970292}
AppName=backsAIde Rechner
AppVersion={#AppVer}
AppVerName=backsAIde Rechner {#AppVer}
AppPublisher=backsAIde
AppPublisherURL=https://github.com/backsAIde/backsAIde
AppSupportURL=https://github.com/backsAIde/backsAIde
DefaultDirName={autopf}\backsAIde Rechner
DisableProgramGroupPage=yes
DisableDirPage=auto
; Per user only: pairing, Autostart and symbol all live in the profile of the person. An admin install would put the
; Autostart shortcut into the profile of whoever typed the admin password, which need not be the person (found 10.12.).
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=backsAIde-Rechner-{#AppVer}{#Suffix}-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=backsAIde Rechner
UninstallDisplayIcon={app}\backsAIde Rechner.exe
CloseApplications=yes
RestartApplications=no
VersionInfoVersion={#NumVer}
VersionInfoCompany=backsAIde
VersionInfoDescription=backsAIde Rechner-Agent Setup
VersionInfoProductName=backsAIde Rechner

[Languages]
Name: "de"; MessagesFile: "compiler:Languages\German.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
de.Autostart=Mit Windows starten (empfohlen)
en.Autostart=Start with Windows (recommended)
de.Group=Weitere Einstellungen:
en.Group=More settings:
de.Unpair=Der backsAIde Rechner-Agent wird entfernt. Deine Kopplung (%APPDATA%\backsAIde-Rechner) und dein Arbeitsordner bleiben.%n%nTipp: Die Schlüssel dieses Rechners widerrufst du in backsAIde unter Menü › Schlüssel › Geräte, oder vorher im Symbol mit „Entkoppeln …“.
en.Unpair=The backsAIde computer agent will be removed. Your pairing (%APPDATA%\backsAIde-Rechner) and your work folder stay.%n%nTip: revoke the keys of this computer in backsAIde under Menu › Keys › Devices, or first with “Entkoppeln …” in the symbol.

de.OldRunning=Eine ältere Fassung des backsAIde Rechner-Agenten läuft noch.%n%nBitte unten rechts Rechtsklick auf das backsAIde-Symbol › „Beenden“ wählen (findest du es nicht: abmelden und wieder anmelden). Dann hier auf OK klicken. Deine Kopplung bleibt erhalten.
en.OldRunning=An older version of the backsAIde computer agent is still running.%n%nPlease right-click the backsAIde symbol at the bottom right › “Beenden” (if you cannot find it: sign out and in again). Then click OK here. Your pairing is kept.
de.OldStill=Die ältere Fassung läuft noch, ihr Ordner ließ sich nicht entfernen. Bitte das alte Symbol beenden (oder Windows neu starten) und die Installation noch einmal starten.
en.OldStill=The older version is still running and its folder could not be removed. Please end the old symbol (or restart Windows) and run the setup again.

[InstallDelete]
; Start menu and Autostart entries of 7.4 to 9.1.1 (wscript + VBS); the new symbol sets its own Autostart entry.
Type: files; Name: "{userstartup}\backsAIde Rechner.lnk"
Type: files; Name: "{userprograms}\backsAIde Rechner.lnk"
Type: files; Name: "{userappdata}\backsAIde-Rechner\Autostart aus\backsAIde Rechner.lnk"

[Tasks]
Name: "autostart"; Description: "{cm:Autostart}"; GroupDescription: "{cm:Group}"

[Files]
Source: "{#Src}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\backsAIde Rechner"; Filename: "{app}\backsAIde Rechner.exe"; WorkingDir: "{app}"
; The Autostart shortcut is made here, not by the symbol: security suites rate a program that writes its own Autostart
; entry as malware (Microsoft Wacatac.B!ml, 9.1.2). Without the box the same shortcut waits in the pairing folder, and
; the symbol's "Mit Windows starten" only moves it between the two places.
Name: "{userstartup}\backsAIde Rechner"; Filename: "{app}\backsAIde Rechner.exe"; WorkingDir: "{app}"; Tasks: autostart
Name: "{userappdata}\backsAIde-Rechner\Autostart aus\backsAIde Rechner"; Filename: "{app}\backsAIde Rechner.exe"; WorkingDir: "{app}"; Tasks: not autostart

[Run]
Filename: "{app}\backsAIde Rechner.exe"; WorkingDir: "{app}"; Flags: nowait runasoriginaluser

[UninstallDelete]
Type: files; Name: "{userstartup}\backsAIde Rechner.lnk"
Type: files; Name: "{userappdata}\backsAIde-Rechner\Autostart aus\backsAIde Rechner.lnk"
Type: dirifempty; Name: "{userappdata}\backsAIde-Rechner\Autostart aus"

[Code]
const
  EVENT_MODIFY_STATE = $0002;

function OpenEvent(Access: Cardinal; Inherit: Boolean; Name: String): THandle;
  external 'OpenEventW@kernel32.dll stdcall';
function SetEvent(Handle: THandle): Boolean;
  external 'SetEvent@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';

{ Asks a running symbol (and with it the agent) to end, the same way its menu "Beenden" does. }
procedure EndSymbol();
var
  H: THandle;
begin
  H := OpenEvent(EVENT_MODIFY_STATE, False, 'Local\backsAIdeRechnerQuit');
  if H <> 0 then
  begin
    SetEvent(H);
    CloseHandle(H);
    Sleep(3000);
  end;
end;

{ 7.4 to 9.1.1 installed themselves per user with VBS and PowerShell in this folder. }
function OldDir(): String;
begin
  Result := ExpandConstant('{localappdata}\Programs\backsAIde-Rechner');
end;

function OldInstalled(): Boolean;
begin
  { 9.1.3: a first attempt that stopped because the old agent still ran already deleted the marker files and left
    only the locked node.exe behind, which the second attempt then kept (93 MB). The folder holds program files only
    (pairing and work folder live elsewhere), so any rest of it counts as the old installation. }
  Result := FileExists(OldDir() + '\rechner-tray.ps1') or FileExists(OldDir() + '\Installieren.vbs') or FileExists(OldDir() + '\backsAIde Rechner.vbs')
    or DirExists(OldDir() + '\node');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  EndSymbol();
  if OldInstalled() then
  begin
    { The old symbol and agent run from that folder; the person ends them, nothing is stopped behind their back. }
    DelTree(OldDir(), True, True, True);
    if DirExists(OldDir()) then
    begin
      if not WizardSilent() then
        MsgBox(ExpandConstant('{cm:OldRunning}'), mbInformation, MB_OK);
      DelTree(OldDir(), True, True, True);
      if DirExists(OldDir()) then Result := ExpandConstant('{cm:OldStill}');
    end;
  end;
end;

function InitializeUninstall(): Boolean;
begin
  Result := UninstallSilent or (MsgBox(ExpandConstant('{cm:Unpair}'), mbInformation, MB_OKCANCEL) = IDOK);
  if Result then EndSymbol();
end;
