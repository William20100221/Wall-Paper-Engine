@echo off
rem Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
rem Double-click to publish the ready-made app (release\Driftwall-*-win.zip)
rem as a GitHub Release, so anyone can download it from the Releases page.
rem Run build.cmd first if the release folder is empty.
setlocal
cd /d "%~dp0"
title Publish Driftwall release

where gh >nul 2>nul
if errorlevel 1 (
  echo Installing the GitHub command line tool...
  winget install --id GitHub.cli -e --accept-source-agreements --accept-package-agreements
  echo Please close this window and run publish-release.cmd again.
  pause
  exit /b 1
)
gh auth status >nul 2>nul
if errorlevel 1 (
  echo Signing in to GitHub - a browser window will open...
  gh auth login --hostname github.com --git-protocol https --web || goto :fail
)

for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set VERSION=%%v
if "%VERSION%"=="" set VERSION=0.1.0
set ZIP=release\Driftwall-%VERSION%-win.zip
if not exist "%ZIP%" (
  echo %ZIP% was not found. Run build.cmd first.
  pause
  exit /b 1
)
set FILES="%ZIP%"
if exist "release\Driftwall Setup %VERSION%.exe" set FILES=%FILES% "release\Driftwall Setup %VERSION%.exe"

gh release view v%VERSION% --repo William20100221/Wall-Paper-Engine >nul 2>nul
if errorlevel 1 (
  gh release create v%VERSION% %FILES% --repo William20100221/Wall-Paper-Engine --title "Driftwall %VERSION%" --notes "Download Driftwall-%VERSION%-win.zip, right-click > Extract All, then double-click Driftwall.exe. If SmartScreen appears, click More info > Run anyway." || goto :fail
) else (
  gh release upload v%VERSION% %FILES% --repo William20100221/Wall-Paper-Engine --clobber || goto :fail
)
echo.
echo Published! https://github.com/William20100221/Wall-Paper-Engine/releases
start "" https://github.com/William20100221/Wall-Paper-Engine/releases
pause
exit /b 0

:fail
echo Publishing failed. Scroll up to see why.
pause
exit /b 1
