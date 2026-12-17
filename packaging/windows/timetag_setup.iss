#ifndef MyAppVersion
  #define MyAppVersion "2.4.1"
#endif

#define MyAppName "TimeTag Studio"
#define MyAppPublisher "frandj99"
#define MyAppURL "https://github.com/frandj99/TimeTag-Studio"

[Setup]
AppId={{8D6B4F9A-7C12-4F52-9B27-7A9C13A5E4B2}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
DefaultDirName={localappdata}\TimeTagStudio
DisableProgramGroupPage=yes
LicenseFile=..\..\LICENSE
OutputDir=..\..\dist\installer
OutputBaseFilename=TimeTagStudio-Setup-{#MyAppVersion}-Windows
SetupIconFile=..\..\icons\TimeTag_Logo.ico
UninstallDisplayIcon={app}\launcher.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Dirs]
Name: "{app}\slot_b"

[Files]
Source: "..\..\dist\launcher.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\dist\TimeTagStudio\*"; DestDir: "{app}\slot_a"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "default_state.json"; DestDir: "{app}"; DestName: "state.json"; Flags: onlyifdoesntexist

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\launcher.exe"; WorkingDir: "{app}"; IconFilename: "{app}\slot_a\_internal\icons\TimeTag_Logo.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\launcher.exe"; WorkingDir: "{app}"; IconFilename: "{app}\slot_a\_internal\icons\TimeTag_Logo.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\launcher.exe"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
