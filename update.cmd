@echo off
rem Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
rem Double-click to download the newest Driftwall code from GitHub.
rem Warning: this replaces any changes you made to the code in this folder.
setlocal
cd /d "%~dp0"
title Updating Driftwall

where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Installing it now with winget...
  winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
  echo Please close this window and run update.cmd again.
  pause
  exit /b 1
)

rem Files may have been copied in by another tool, so tell Git this folder is OK.
git config --global --add safe.directory "%CD:\=/%" >nul 2>nul
git fetch origin main || goto :fail
git reset --hard origin/main || goto :fail
echo.
echo Driftwall is up to date.
pause
exit /b 0

:fail
echo Update failed. Check your internet connection.
pause
exit /b 1
