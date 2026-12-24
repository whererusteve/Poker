@echo off
rem Double-click this to play. It starts the game and opens it in your browser.
title Poker
if not exist "%~dp0files\node.exe" (
  echo.
  echo This needs its whole folder. Right-click the zip you downloaded, choose
  echo "Extract All", then open "Start Poker" from the new folder.
  echo.
  pause
  exit /b 1
)
cd /d "%~dp0files"
set DESKTOP=1
set STATIC_DIR=.\game
set CONTENT_DIR=.\content
node.exe server.mjs
if errorlevel 1 (
  echo Something went wrong. The message above should say what.
  pause
)
