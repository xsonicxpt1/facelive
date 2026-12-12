; Instalador do FB Live Streamer (Inno Setup 6).
; O build_windows.py chama este ficheiro automaticamente.
; Instala na pasta do utilizador, sem pedir Administrador, para a app poder
; gravar config.json, fblive.log e alerta_atual.txt ao lado do .exe.

#define AppName "FB Live Streamer"
#define AppVersion "1.0.0"
#define AppExe "FB Live Streamer.exe"

[Setup]
AppId={{B7E4C1D2-5A3F-4E8B-9C6D-2F1A0B7C3D4E}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=installer
OutputBaseFilename=Instalador_FB_Live_Streamer_{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#AppExe}
CloseApplications=yes

[Tasks]
Name: "desktopicon"; Description: "Criar atalho no Ambiente de Trabalho"; Flags: unchecked

[Files]
Source: "dist\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "dist\ffmpeg.exe"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "dist\GUIA_TESTE_WINDOWS.md"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "dist\EMPACOTAR_WINDOWS.md"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "Abrir {#AppName}"; Flags: nowait postinstall skipifsilent
