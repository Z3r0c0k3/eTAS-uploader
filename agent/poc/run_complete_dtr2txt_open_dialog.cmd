@echo off
setlocal
if "%~1"=="" (
    echo Usage: %~nx0 path-to-file.DTR
    exit /b 2
)
set "INPUT_FILE=%~f1"
cd /d "%~dp0"
python complete_dtr2txt_open_dialog.py "%INPUT_FILE%" > complete-dtr2txt-open-dialog.txt 2>&1
