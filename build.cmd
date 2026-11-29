@echo off
rem Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
rem Double-click to build the Windows installer and a portable .zip.
rem The results appear in the "release" folder.
setlocal
cd /d "%~dp0"
title Building Driftwall

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Installing it now with winget...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  echo Please close this window and run build.cmd again.
  pause
  exit /b 1
)

call npm install || goto :fail
call npm test || goto :fail
rem ARM64 PCs (for example Snapdragon laptops) get a native ARM64 build.
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" (
  call npm run build:arm64 || goto :fail
) else (
  call npm run build || goto :fail
)
echo.
echo Done! Opening the release folder...
start "" "%~dp0release"
pause
exit /b 0

:fail
echo.
echo Something went wrong. Scroll up to see the error.
pause
exit /b 1
