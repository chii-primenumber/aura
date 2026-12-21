@echo off
setlocal
cd /d "%~dp0.."
if not defined VCToolsInstallDir (
  for /f "tokens=*" %%i in ('"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath') do set "VSROOT=%%i"
)
if not defined VCToolsInstallDir call "%VSROOT%\VC\Auxiliary\Build\vcvars64.bat"
if not exist src-tauri\target\menu mkdir src-tauri\target\menu
cl /nologo /LD /utf-8 /O2 /EHsc /MT /std:c++17 /DUNICODE /D_UNICODE shell\menu.cpp /Fo:src-tauri\target\menu\menu.obj /link /EXPORT:DllGetClassObject /EXPORT:DllCanUnloadNow /OUT:src-tauri\target\menu\AuraFoldersMenu.dll /IMPLIB:src-tauri\target\menu\menu.lib shlwapi.lib ole32.lib advapi32.lib || exit /b 1
"%WindowsSdkDir%bin\%WindowsSDKVersion%x64\makeappx.exe" pack /o /nv /d shell\identity /p src-tauri\target\menu\AuraFoldersMenu.msix
