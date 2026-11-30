#ifndef PayloadDir
  #error PayloadDir must point to the prepared payload directory
#endif
[Setup]
AppId=RadioLabPro
AppName=RadioLab Pro
AppVersion=0.1.0
DefaultDirName={localappdata}\RadioLabProApp
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
AppMutex=Local\RadioLabPro.Desktop
CloseApplications=no
RestartApplications=no
OutputBaseFilename=RadioLabPro-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=RadioLab Pro
[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{userprograms}\RadioLab Pro"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File ""{app}\Launch-RadioLab.ps1"""; WorkingDir: "{app}"
Name: "{userdesktop}\RadioLab Pro"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File ""{app}\Launch-RadioLab.ps1"""; WorkingDir: "{app}"
[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File ""{app}\Launch-RadioLab.ps1"""; WorkingDir: "{app}"; Description: "Launch RadioLab Pro"; Flags: postinstall nowait skipifsilent
[Code]
function InitializeSetup(): Boolean;
begin
  Result := not DirExists(ExpandConstant('{localappdata}\RadioLabProApp'));
  if not Result then
    MsgBox('Stop and uninstall the existing RadioLab Pro application first. Station data is retained.', mbError, MB_OK);
end;
