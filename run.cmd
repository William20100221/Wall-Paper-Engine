@echo off
rem Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
rem Double-click this file to start Driftwall from the source code.
rem The first run installs what it needs (Node.js and the app's packages).
setlocal
cd /d "%~dp0"
title Driftwall

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Installing it now with winget...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  echo.
  echo Node.js was installed. Please close this window and double-click run.cmd again.
  pause
  exit /b 1
)

if not exist node_modules\electron\dist\electron.exe (
  echo Installing Driftwall's packages. This takes a minute the first time...
  call npm install
  if errorlevel 1 (
    echo.
    echo Installing failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo Starting Driftwall...
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
exit /b 0
