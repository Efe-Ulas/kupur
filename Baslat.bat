@echo off
cd /d "%~dp0"
set PYTHONUTF8=1
if exist "KUPUR.exe" (
    start "" "KUPUR.exe"
) else if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" -X utf8 desktop_app.py
) else (
    start "" pythonw -X utf8 desktop_app.py
)
