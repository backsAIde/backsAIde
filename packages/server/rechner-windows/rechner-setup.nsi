; backsAIde Rechner-Agent for Windows: the installer (NSIS, https://nsis.sourceforge.io).
; 9.1.2 to 9.2.0 used Inno Setup 7; since 9.2.1 NSIS, like backsAIde Home: Microsoft's scanner took the Inno installer
; for malware (Wacatac.C!ml, a false alarm).
; Built by scripts/build-rechner.mjs: makensis /DAppVer=9.2.1 /DNumVer=9.2.1.0 /DSrc=<staged folder> /DSetup=<file>
; /DFiles=<generated list of the files to delete when removing> /DLocks=<generated checks of the programs that may run>.
; Installs per user (no administrator password); the program runs with the rights of the person.
Unicode true
ManifestDPIAware true
ManifestSupportedOS Win10
SetCompressor /SOLID lzma
AllowSkipFiles off
RequestExecutionLevel user

!include MUI2.nsh
!include LogicLib.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh

!define EXE "backsAIde Rechner.exe"
!define LNK "backsAIde Rechner.lnk"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\backsAIde Rechner"
; The entry of the Inno Setup installer (9.1.2 to 9.2.0), same folder, same person.
!define INNOKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\{F0361BE0-6176-4378-86E8-135042970292}_is1"
!define PARKED "$APPDATA\backsAIde-Rechner\Autostart aus"
; 7.4 to 9.1.1 installed themselves per user with VBS and PowerShell in this folder.
!define OLDDIR "$LOCALAPPDATA\Programs\backsAIde-Rechner"

Name "backsAIde Rechner"
OutFile "${Setup}"
InstallDir "$LOCALAPPDATA\Programs\backsAIde Rechner"
BrandingText "backsAIde Rechner ${AppVer}"
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${NumVer}"
VIAddVersionKey /LANG=0 "ProductName" "backsAIde Rechner"
VIAddVersionKey /LANG=0 "ProductVersion" "${AppVer}"
VIAddVersionKey /LANG=0 "FileVersion" "${NumVer}"
VIAddVersionKey /LANG=0 "CompanyName" "backsAIde"
VIAddVersionKey /LANG=0 "FileDescription" "backsAIde Rechner-Agent Setup"
VIAddVersionKey /LANG=0 "LegalCopyright" "backsAIde, AGPL-3.0-or-later"

Var Known ; "1": already installed, the folder is not asked for again

!define MUI_ABORTWARNING
!define MUI_COMPONENTSPAGE_NODESC
!define MUI_PAGE_CUSTOMFUNCTION_PRE skipFolder
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE checkFolder
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_PAGE_CUSTOMFUNCTION_SHOW hideBack
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "German"
!insertmacro MUI_LANGUAGE "English"

LangString Autostart ${LANG_GERMAN} "Mit Windows starten (empfohlen)"
LangString Autostart ${LANG_ENGLISH} "Start with Windows (recommended)"
LangString NeedsWin ${LANG_GERMAN} "Der backsAIde Rechner-Agent braucht Windows 10 oder neuer (64 Bit)."
LangString NeedsWin ${LANG_ENGLISH} "The backsAIde computer agent needs Windows 10 or later (64-bit)."
LangString Unpair ${LANG_GERMAN} "Der backsAIde Rechner-Agent wird entfernt. Deine Kopplung (%APPDATA%\backsAIde-Rechner) und dein Arbeitsordner bleiben.$\r$\n$\r$\nTipp: Die Schlüssel dieses Rechners widerrufst du in backsAIde unter Menü › Schlüssel › Geräte, oder vorher im Symbol mit „Entkoppeln …“."
LangString Unpair ${LANG_ENGLISH} "The backsAIde computer agent will be removed. Your pairing (%APPDATA%\backsAIde-Rechner) and your work folder stay.$\r$\n$\r$\nTip: revoke the keys of this computer in backsAIde under Menu › Keys › Devices, or first with “Entkoppeln …” in the symbol."
LangString Running ${LANG_GERMAN} "Der backsAIde Rechner-Agent läuft noch.$\r$\n$\r$\nBitte unten rechts Rechtsklick auf das backsAIde-Symbol › „Beenden“ wählen (findest du es nicht: abmelden und wieder anmelden). Dann hier auf „Wiederholen“ klicken. Deine Kopplung bleibt erhalten."
LangString Running ${LANG_ENGLISH} "The backsAIde computer agent is still running.$\r$\n$\r$\nPlease right-click the backsAIde symbol at the bottom right › “Beenden” (if you cannot find it: sign out and in again). Then click “Retry” here. Your pairing is kept."

LangString Foreign ${LANG_GERMAN} "In diesem Ordner liegen schon andere Dateien:$\r$\n$INSTDIR$\r$\n$\r$\nBitte einen leeren oder neuen Ordner wählen, damit nichts überschrieben wird."
LangString Foreign ${LANG_ENGLISH} "This folder already holds other files:$\r$\n$INSTDIR$\r$\n$\r$\nPlease choose an empty or new folder, so nothing is overwritten."
LangString Partly ${LANG_GERMAN} "Nicht alle Dateien ließen sich schreiben. Bitte Windows neu starten und die Installation noch einmal ausführen. Deine Kopplung bleibt erhalten."
LangString Partly ${LANG_ENGLISH} "Not all files could be written. Please restart Windows and run the setup again. Your pairing is kept."

LangString StartIt ${LANG_GERMAN} "Der Agent ist installiert. Dieser Installer läuft als Administrator, der Agent soll aber nur mit deinen normalen Rechten laufen.$\r$\n$\r$\nBitte öffne ihn jetzt über das Startmenü: „backsAIde Rechner“."
LangString StartIt ${LANG_ENGLISH} "The agent is installed. This setup runs as administrator, but the agent should run with your normal rights only.$\r$\n$\r$\nPlease open it from the Start menu now: “backsAIde Rechner”."

; Asks a running symbol (and with it the agent) to end, the same way its menu "Beenden" does.
!macro EndSymbol
  System::Call 'kernel32::OpenEventW(i 0x0002, i 0, w "Local\backsAIdeRechnerQuit") p .r0'
  ${If} $0 P<> 0
    System::Call 'kernel32::SetEvent(p r0)'
    System::Call 'kernel32::CloseHandle(p r0)'
    Sleep 3000
  ${EndIf}
!macroend

; $1 = "1" while a program in the folder still runs: Windows lets nobody write to a running program.
!macro StillRuns FILE
  ${If} ${FileExists} "${FILE}"
    ClearErrors
    FileOpen $2 "${FILE}" a
    ${If} ${Errors}
      StrCpy $1 "1"
    ${Else}
      FileClose $2
    ${EndIf}
  ${EndIf}
!macroend

; Waits up to ten seconds for the programs to end, then the person ends them; nothing is stopped behind their back.
!macro WaitForEnd UN
Function ${UN}waitForEnd
  StrCpy $3 0
  ${Do}
    StrCpy $1 "0"
    !include "${Locks}"
    ${If} $1 == "0"
      Return
    ${EndIf}
    IntOp $3 $3 + 1
    ${If} $3 > 20
      ${If} ${Silent}
      ${OrIf} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(Running)" IDCANCEL`
        SetErrorLevel 2
        Quit
      ${EndIf}
      StrCpy $3 0
    ${EndIf}
    Sleep 500
  ${Loop}
FunctionEnd
!macroend
!insertmacro WaitForEnd ""
!insertmacro WaitForEnd "un."

Function skipFolder
  ${If} $Known == "1"
    Abort
  ${EndIf}
FunctionEnd

; Without the folder page there is nothing to go back to.
Function hideBack
  ${If} $Known == "1"
    GetDlgItem $0 $HWNDPARENT 3
    ShowWindow $0 ${SW_HIDE}
  ${EndIf}
FunctionEnd

; 9.2.1 (security review): a folder with other files in it (a drive root, another program) is refused: the setup would
; overwrite files of the same name, and removing would delete them. $1 = "1": not ours. The own default folder is always fine.
Function foreignFolder
  StrCpy $1 "0"
  ${If} $INSTDIR == "$LOCALAPPDATA\Programs\backsAIde Rechner"
  ${OrIf} ${FileExists} "$INSTDIR\${EXE}"
    Return
  ${EndIf}
  FindFirst $2 $3 "$INSTDIR\*.*"
  ${DoWhile} $3 != ""
    ${If} $3 != "."
    ${AndIf} $3 != ".."
      StrCpy $1 "1"
      ${ExitDo}
    ${EndIf}
    FindNext $2 $3
  ${Loop}
  FindClose $2
FunctionEnd

Function checkFolder
  Call foreignFolder
  ${If} $1 == "1"
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(Foreign)"
    Abort
  ${EndIf}
FunctionEnd

Section "backsAIde Rechner" SecMain
  SectionIn RO
  Call foreignFolder
  ${If} $1 == "1"
    MessageBox MB_OK|MB_ICONSTOP "$(Foreign)" /SD IDOK
    SetErrorLevel 4
    Quit
  ${EndIf}
  !insertmacro EndSymbol
  Call waitForEnd

  ; The old folder (7.4 to 9.1.1) holds program files only; pairing and work folder live elsewhere. Its symbol is ended by
  ; the person. 9.1.3: a first attempt may have left only the locked node.exe behind, so any rest of it counts.
  ${If} ${FileExists} "${OLDDIR}\rechner-tray.ps1"
  ${OrIf} ${FileExists} "${OLDDIR}\Installieren.vbs"
  ${OrIf} ${FileExists} "${OLDDIR}\backsAIde Rechner.vbs"
  ${OrIf} ${FileExists} "${OLDDIR}\node\*.*"
    ${Do}
      RMDir /r "${OLDDIR}"
      ${IfNot} ${FileExists} "${OLDDIR}\*.*"
        ${ExitDo}
      ${EndIf}
      ${If} ${Silent}
      ${OrIf} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(Running)" IDCANCEL`
        SetErrorLevel 2
        Quit
      ${EndIf}
    ${Loop}
  ${EndIf}

  SetOutPath "$INSTDIR"
  SetOverwrite on
  ClearErrors
  File /r "${Src}\*.*"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "$(Partly)" /SD IDOK
    SetErrorLevel 5
    Quit
  ${EndIf}
  WriteUninstaller "$INSTDIR\Deinstallieren.exe"

  ; The uninstaller and the entry of the Inno Setup installer are replaced by the ones of this installer.
  Delete "$INSTDIR\unins000.exe"
  Delete "$INSTDIR\unins000.dat"
  Delete "$INSTDIR\unins000.msg"
  ; Until 9.2.0 the whole server program lay here; the agent has its own small one now (backsaide-rechner.cjs).
  Delete "$INSTDIR\backsaide-server.cjs"
  DeleteRegKey HKCU "${INNOKEY}"

  WriteRegStr HKCU "${UNKEY}" "DisplayName" "backsAIde Rechner"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${AppVer}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "backsAIde"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "URLInfoAbout" "https://github.com/backsAIde/backsAIde"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Deinstallieren.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Deinstallieren.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" $0

  ; The Autostart shortcut is made here, not by the symbol: security suites rate a program that writes its own Autostart
  ; entry as malware (Microsoft Wacatac.B!ml, 9.1.2). Without the box the same shortcut waits in the pairing folder, and
  ; the symbol's "Mit Windows starten" only moves it between the two places.
  Delete "$SMSTARTUP\${LNK}"
  Delete "${PARKED}\${LNK}"
  CreateShortcut "$SMPROGRAMS\${LNK}" "$INSTDIR\${EXE}"
SectionEnd

Section "$(Autostart)" SecAutostart
  CreateShortcut "$SMSTARTUP\${LNK}" "$INSTDIR\${EXE}"
SectionEnd

Section "-start"
  ${IfNot} ${SectionIsSelected} ${SecAutostart}
    CreateDirectory "${PARKED}"
    CreateShortcut "${PARKED}\${LNK}" "$INSTDIR\${EXE}"
  ${EndIf}
  ; The symbol refuses to run as administrator (Claude would get those rights; RechnerApp.cs Elevated, same check). A setup started
  ; as administrator therefore does not start it, the person opens it from the Start menu. (Not over explorer.exe: Microsoft's
  ; scanner took a setup doing that for malware.)
  UserInfo::GetAccountType
  Pop $0
  ClearErrors
  ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" "EnableLUA"
  ${If} ${Errors}
    StrCpy $1 1
  ${EndIf}
  ${If} $0 == "Admin"
  ${AndIf} $1 <> 0
    MessageBox MB_OK|MB_ICONINFORMATION "$(StartIt)" /SD IDOK
  ${Else}
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
SectionEnd

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "$(NeedsWin)" /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  ; An installation of this person stays where it is (a folder given with /D= wins).
  ReadRegStr $0 HKCU "${UNKEY}" "InstallLocation"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "${INNOKEY}" "Inno Setup: App Path"
  ${EndIf}
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\${EXE}"
  ${AndIf} $INSTDIR == "$LOCALAPPDATA\Programs\backsAIde Rechner"
    StrCpy $INSTDIR $0
    StrCpy $Known "1"
  ${EndIf}
  ; Autostart switched off before (here or in the symbol): the box stays empty.
  ${If} ${FileExists} "${PARKED}\${LNK}"
  ${AndIfNot} ${FileExists} "$SMSTARTUP\${LNK}"
    !insertmacro UnselectSection ${SecAutostart}
  ${EndIf}
FunctionEnd

Function un.onInit
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "$(Unpair)" /SD IDOK IDOK +2
  Quit
FunctionEnd

Section "Uninstall"
  !insertmacro EndSymbol
  Call un.waitForEnd
  ; Only what was installed is deleted, never the whole folder: the person may have chosen it and keep other things in it.
  !include "${Files}"
  Delete "$INSTDIR\Deinstallieren.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${LNK}"
  Delete "$SMSTARTUP\${LNK}"
  Delete "${PARKED}\${LNK}"
  RMDir "${PARKED}"
  DeleteRegKey HKCU "${UNKEY}"
SectionEnd
