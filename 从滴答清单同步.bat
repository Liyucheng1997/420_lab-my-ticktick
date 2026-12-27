@echo off
chcp 65001 >nul
cd /d "%~dp0"
python tools\export_ticktick.py
echo.
echo Refresh the page to import.
pause
