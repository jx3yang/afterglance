@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if exist "%~dp0..\.tools\node-v22.24.0-win-x64\npm.cmd" set "PATH=%~dp0..\.tools\node-v22.24.0-win-x64;%PATH%"
call npm.cmd run desktop
if errorlevel 1 (
  echo Update failed. Check the build output and rerun after fixing the error.
  pause
  exit /b 1
)
if "%~1"=="" pause
