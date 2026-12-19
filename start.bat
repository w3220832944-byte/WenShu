@echo off
cd /d "%~dp0"
set "ELECTRON_EXE=%~dp0packages\overlay\node_modules\electron\dist\electron.exe"
if not exist "%ELECTRON_EXE%" (
  echo [ERROR] Electron binary not found at: %ELECTRON_EXE%
  pause
  exit /b 1
)
start "" "%ELECTRON_EXE%" "%~dp0packages\overlay" --show
exit /b 0
