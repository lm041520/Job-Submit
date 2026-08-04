@echo off
cd /d "%~dp0"
echo ========================================
echo   Job Submit 一键安装与构建
echo ========================================
echo.
echo 目录: %cd%
echo.
echo 正在启动安装程序，请稍候...
echo.

powershell -NoLogo -NoExit -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (
  echo.
  echo [错误] 无法启动 PowerShell 安装脚本。
  echo 请确认本机已安装 PowerShell，或手动运行:
  echo   powershell -ExecutionPolicy Bypass -File "%~dp0install.ps1"
  echo.
  pause
)
