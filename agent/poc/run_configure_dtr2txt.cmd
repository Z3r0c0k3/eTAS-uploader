@echo off
setlocal
cd /d "%~dp0"
if "%~2"=="" (
    echo Usage: %~nx0 start-YYYY-MM-DD end-YYYY-MM-DD
    exit /b 2
)
python configure_dtr2txt.py "%~1" "%~2" --vehicle-index 9 > ui-configure-dtr2txt.txt 2>&1
