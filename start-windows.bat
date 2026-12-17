@echo off
chcp 65001 >nul
cd /d "%~dp0"
title My Portfolio - keep this window open

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed, or Windows cannot find it.
  echo   Install the LTS version from https://nodejs.org then restart your computer.
  echo.
  pause
  exit /b 1
)

if not exist ".env" (
  echo   Note: no .env file found in this folder. US prices will be delayed.
)

rem Open the browser 3 seconds later, after the app has started
start "" /min cmd /c "timeout /t 3 >nul & start http://127.0.0.1:3000"

node server.js

echo.
echo   The app stopped. If you see an error above, take a screenshot of this window.
pause
