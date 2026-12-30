; One-file installer for the Looper Companion (built by Inno Setup in CI).
; Per-user: no administrator prompt. Installs to the same folder the old
; ZIP/PowerShell installer used, so it upgrades those installs in place.
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6F1E2B7C-3A54-4D0E-9C1B-7E5A2D94C310}
AppName=Looper Companion
AppVersion={#AppVersion}
AppPublisher=The Looper
AppPublisherURL=https://thelooper.golf
DefaultDirName={localappdata}\Looper\Companion
PrivilegesRequired=lowest
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableWelcomePage=yes
OutputDir=.
OutputBaseFilename=LooperCompanionSetup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
UninstallDisplayName=Looper Companion
UninstallDisplayIcon={app}\LooperCompanion.exe

[Messages]
FinishedHeadingLabel=Looper Companion is running
FinishedLabelNoIcons=The companion is installed, running in the background, and will start with Windows.%n%nGo back to thelooper.golf: the page connects on its own.
FinishedLabel=The companion is installed, running in the background, and will start with Windows.%n%nGo back to thelooper.golf: the page connects on its own.

[InstallDelete]
Type: filesandordirs; Name: "{app}\ocr"
Type: filesandordirs; Name: "{app}\voice"

[Files]
Source: "package\LooperCompanion.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "package\ocr\*"; DestDir: "{app}\ocr"; Flags: ignoreversion recursesubdirs createallsubdirs
; EXPERIMENTAL voice commands: the offline speech model.
Source: "package\voice\*"; DestDir: "{app}\voice"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

[Icons]
Name: "{userprograms}\Looper Companion"; Filename: "{app}\LooperCompanion.exe"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "LooperCompanion"; ValueData: """{app}\LooperCompanion.exe"""; Flags: uninsdeletevalue

[Run]
Filename: "{app}\LooperCompanion.exe"; Flags: nowait

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM LooperCompanion.exe"; Flags: runhidden; RunOnceId: "StopLooperCompanion"

[Code]
// Stop a running copy before its files are replaced (upgrade in place).
//
// A copy started "as administrator" ignores a normal taskkill. Setup used to carry on, clear the ocr and
// voice folders, then stop at "DeleteFile failed; code 5" (29 Dec 2026), leaving the old copy without them.
// Now nothing is touched until the old program can really be replaced.
function CanReplaceCompanion: Boolean;
var
  Exe: String;
  Stream: TFileStream;
begin
  Exe := ExpandConstant('{app}\LooperCompanion.exe');
  Result := True;
  if not FileExists(Exe) then exit;
  try
    // Windows refuses to open a running program for writing.
    Stream := TFileStream.Create(Exe, fmOpenReadWrite);
    Stream.Free;
  except
    Result := False;
  end;
end;

function WaitForCompanionToStop(Tries: Integer): Boolean;
var
  I: Integer;
begin
  Result := CanReplaceCompanion;
  for I := 1 to Tries do
  begin
    if Result then exit;
    Sleep(250);
    Result := CanReplaceCompanion;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  TaskKill: String;
begin
  Result := '';
  TaskKill := ExpandConstant('{sys}\taskkill.exe');
  Exec(TaskKill, '/F /IM LooperCompanion.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(400);
  if WaitForCompanionToStop(16) then exit;

  if SuppressibleMsgBox('The Looper Companion is still running, and Windows needs your OK to close it.' + #13#10#13#10 +
    'Click OK, then Yes when Windows asks.', mbInformation, MB_OKCANCEL, IDCANCEL) = IDOK then
  begin
    ShellExec('runas', TaskKill, '/F /IM LooperCompanion.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    if WaitForCompanionToStop(20) then exit;
  end;

  Result := 'The old Looper Companion is still in use, so nothing was changed.' + #13#10#13#10 +
    'Restart your PC, then run this setup again before opening GSPro.';
end;
