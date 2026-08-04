@echo off
setlocal
cd /d "%~dp0"

echo ========================================
echo   Job Submit - Install and Build
echo ========================================
echo.
echo Folder: %cd%
echo.
echo Starting PowerShell installer...
echo.
echo Tip: If a window flashes and closes, right-click install.ps1
echo      -^> Run with PowerShell
echo.

where powershell >nul 2>&1
if errorlevel 1 (
  echo [ERROR] PowerShell not found.
  echo Please install PowerShell, then run:
  echo   powershell -ExecutionPolicy Bypass -File "%~dp0install.ps1"
  echo.
  pause
  exit /b 1
)

powershell -NoLogo -NoExit -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to start install.ps1
  echo Try:
  echo   powershell -ExecutionPolicy Bypass -File "%~dp0install.ps1"
  echo.
  pause
  exit /b 1
)

endlocal
